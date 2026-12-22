/**
 * Ultra-Thin DSH Cordis Plugin Entry (`src/adapters/dsh/plugin.ts`):
 *  - Zero static `@deepseek-ai/*` imports (all host services probed dynamically).
 *  - Leverages harness-owned lifecycle events (compaction/start, compaction/end,
 *    session/archived) without duplicating context-pressure predictors or chapters.
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  isSyntheticHarnessMessage,
  NarrativeEngine,
  parseBackgroundModelSpec,
  parseSessionId,
  readTextIfExists,
  redactSecrets,
  resolveScenePreset,
  sessionQualifiesForShelf,
  stripHarnessRuntimeBlocks,
  toSafeWorkspaceSlug,
  writeJsonAtomic,
  type RawTurn,
  type ScenePreset,
  type SessionFolio,
  type TrackRules,
} from '../../core/index.js'
import { createNarrativeHttpHandler, NARRATIVE_API_PREFIX } from './http.js'
import { createAutoDreamController, type AutoDreamController } from './dream-auto.js'
import { createDshLlmAdapter, probeHostModelCatalog, type CordisLike, type DshLlmAdapter } from './llm.js'
import { createDshToolHandlers, DSH_TOOL_SPECS } from './tools.js'

export const name = 'narrative-memory'
export const inject: string[] = []
export const provide: string[] = []
export const STANDING_SECTION_NAME = 'narrative-memory:v3-snapshot'
export const STANDING_SECTION_ORDER = 9500

export interface DshPluginConfig extends TrackRules {
  readonly vaultPath?: string
  readonly enablePromptSection?: boolean
  readonly enableTools?: boolean
  readonly enableTurnCapture?: boolean
  readonly standingBudgetTokens?: number
  readonly recallBudgetTokens?: number
  readonly turnRhythmInterval?: number
  readonly idleConsolidationMs?: number
  readonly turnsRetentionDays?: number
  readonly workRecallIncludeCompanion?: boolean
  readonly dreamEnabled?: boolean
  readonly dreamIntervalMs?: number
  readonly dreamCandidateLimit?: number
  readonly backgroundModel?: string
}

export interface DshPluginRuntime {
  readonly engine: NarrativeEngine
  readonly llm: DshLlmAdapter
  readonly ready: Promise<void>
  ensureMappedSession(hostSessionOrId: unknown, firstUserText?: string): Promise<string>
  getStandingSectionText(hostOrNsId: string): string
}

interface TurnAcc {
  userParts: string[]
  assistantParts: string[]
  actions: string[]
  synthetic: boolean
  turn: number
}

function readField(obj: unknown, key: string): unknown {
  return obj !== null && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined
}

function readStr(obj: unknown, key: string): string | undefined {
  const v = readField(obj, key)
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined
}

function readNum(obj: unknown, key: string): number | undefined {
  const v = readField(obj, key)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function unwrapHostSession(source: unknown): unknown {
  if (source === null || typeof source !== 'object') return source
  const agent = readField(source, 'agent')
  const agentSession = readField(agent, 'session')
  if (agentSession !== null && typeof agentSession === 'object') return agentSession
  const session = readField(source, 'session')
  if (session !== null && typeof session === 'object') return session
  return agent !== null && typeof agent === 'object' ? agent : source
}

/**
 * Light idle-digest gate: a session with fewer than 2 real turns and no trace
 * (no live page, no scenes, no user notes) is left untouched until a manual digest.
 */
export function isIdleDigestEligible(folio: SessionFolio, turns: readonly RawTurn[]): boolean {
  const realTurns = turns.filter((t) => !t.sealed && !t.synthetic).length
  if (realTurns >= 2) return true
  if (folio.page.now.trim().length > 0) return true
  if (folio.scenes.length > 0) return true
  if (folio.notes.length > 0) return true
  return false
}

/** DSH subagent sessions carry `origin: "subagent"` on their header; never map them into the garden. */
export function isSubagentHostSession(source: unknown): boolean {
  const seen = new Set<unknown>()
  const visit = (node: unknown, depth: number): boolean => {
    if (depth > 4 || node === null || typeof node !== 'object' || seen.has(node)) return false
    seen.add(node)
    const rec = node as Record<string, unknown>
    if (rec['origin'] === 'subagent' || rec['isSubagent'] === true) return true
    for (const key of ['agent', 'session', 'header', 'raw', 'scope']) {
      if (visit(rec[key], depth + 1)) return true
    }
    return false
  }
  return visit(source, 0)
}

function extractHostSessionId(source: unknown): string | null {
  if (typeof source === 'string' && source.trim().length > 0) return source.trim()
  if (source === null || typeof source !== 'object') return null
  const unwrapped = unwrapHostSession(source)
  const direct =
    readStr(unwrapped, 'id') ??
    readStr(unwrapped, 'sessionId') ??
    readStr(source, 'sessionId') ??
    readStr(source, 'id') ??
    null
  if (direct !== null) return direct
  const scope = readField(source, 'scope')
  if (scope !== undefined && scope !== null && scope !== source) {
    return extractHostSessionId(scope)
  }
  return null
}

function normalizeHostIdVariants(raw: string): string[] {
  const clean = raw.trim()
  if (clean.startsWith('session-')) return [clean, clean.slice('session-'.length)]
  return [clean, `session-${clean}`]
}

function extractPlainText(data: unknown): string {
  if (typeof data === 'string') return data.trim()
  if (data === null || typeof data !== 'object') return ''
  const rec = data as Record<string, unknown>
  if (typeof rec['text'] === 'string') return rec['text'].trim()
  const content = rec['content'] ?? readField(rec['message'], 'content')
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const b of content) {
    if (typeof b === 'string') parts.push(b)
    else if (b !== null && typeof b === 'object' && (b as Record<string, unknown>)['type'] === 'text') {
      const t = (b as Record<string, unknown>)['text']
      if (typeof t === 'string') parts.push(t)
    }
  }
  return parts.join('\n').trim()
}

const PLACEHOLDER_TITLES = new Set(['', '新会话', 'new session', 'untitled', '未命名', '未命名会话'])

function isPlaceholderTitle(title: string | undefined): boolean {
  if (title === undefined) return true
  return PLACEHOLDER_TITLES.has(title.trim().toLowerCase())
}

function deriveTitleFromText(text: string): string | null {
  const clean = stripHarnessRuntimeBlocks(text).replace(/\s+/g, ' ').trim()
  if (clean.length === 0) return null
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean
}

async function probeHostSessionObject(ctx: Pick<CordisLike, 'get'>, hostId: string): Promise<unknown> {
  for (const svcName of ['sessions', 'sessionManager', 'session', 'conversation', 'conversations']) {
    try {
      const svc = ctx.get(svcName) as
        | {
            get?: (id: string) => unknown
            getSession?: (id: string) => unknown
            find?: (id: string) => unknown
            list?: () => unknown
          }
        | undefined
      if (!svc || typeof svc !== 'object') continue
      for (const fn of [svc.get, svc.getSession, svc.find]) {
        if (typeof fn !== 'function') continue
        for (const variant of normalizeHostIdVariants(hostId)) {
          try {
            const found = await Promise.resolve(fn.call(svc, variant))
            if (found !== null && found !== undefined) return found
          } catch {
            // try next variant
          }
        }
      }
    } catch {
      // optional service
    }
  }
  return undefined
}

async function probeHostTitle(ctx: Pick<CordisLike, 'get'>, hostSessionOrId: unknown): Promise<string | undefined> {
  const unwrapped = unwrapHostSession(hostSessionOrId)
  const direct =
    readStr(unwrapped, 'title') ??
    readStr(unwrapped, 'name') ??
    readStr(hostSessionOrId, 'title') ??
    readStr(hostSessionOrId, 'name')
  if (direct !== undefined && !isPlaceholderTitle(direct)) return direct

  const hostId = extractHostSessionId(hostSessionOrId)
  let resolvedObj: unknown = typeof unwrapped === 'object' && unwrapped !== null ? unwrapped : undefined
  if (resolvedObj === undefined && hostId !== null) {
    resolvedObj = await probeHostSessionObject(ctx, hostId)
    const objTitle = readStr(resolvedObj, 'title') ?? readStr(resolvedObj, 'name')
    if (objTitle !== undefined && !isPlaceholderTitle(objTitle)) return objTitle
  }

  try {
    const st = ctx.get('sessionTitle') as
      | { get?: (s: unknown) => unknown; getTitle?: (s: unknown) => unknown; titleForSession?: (s: unknown) => unknown }
      | undefined
    const fn = st?.get ?? st?.getTitle ?? st?.titleForSession
    if (typeof fn === 'function') {
      const argsToTry: unknown[] = []
      if (resolvedObj !== undefined) argsToTry.push(resolvedObj)
      if (unwrapped !== undefined && unwrapped !== resolvedObj) argsToTry.push(unwrapped)
      if (hostId !== null) {
        for (const v of normalizeHostIdVariants(hostId)) {
          if (!argsToTry.includes(v)) argsToTry.push(v)
        }
        argsToTry.push({ id: hostId })
      }
      for (const arg of argsToTry) {
        try {
          const r = await Promise.resolve(fn.call(st, arg))
          const t = typeof r === 'string' ? r.trim() : (readStr(r, 'title') ?? readStr(r, 'name'))
          if (t !== undefined && !isPlaceholderTitle(t)) return t
        } catch {
          // try next arg shape
        }
      }
    }
  } catch {
    // optional
  }
  return undefined
}

async function probeHostMetadata(
  ctx: Pick<CordisLike, 'get'>,
  hostSession: unknown,
): Promise<{ cwd?: string; rawPreset?: string; title?: string }> {
  let cwd: string | undefined
  let rawPreset: string | undefined
  let title: string | undefined

  try {
    const wd = ctx.get('workingDirectory') as { get?: (s: unknown) => unknown } | undefined
    if (typeof wd?.get === 'function') {
      const r = await Promise.resolve(wd.get(hostSession))
      cwd = typeof r === 'string' ? r.trim() : (readStr(r, 'cwd') ?? readStr(r, 'path'))
    }
  } catch {
    // optional
  }
  try {
    const ap = ctx.get('agentPresets') as { presetForSession?: (s: unknown) => unknown } | undefined
    if (typeof ap?.presetForSession === 'function') {
      const r = await Promise.resolve(ap.presetForSession(hostSession))
      rawPreset = typeof r === 'string' ? r.trim() : (readStr(r, 'id') ?? readStr(r, 'presetId') ?? readStr(r, 'name'))
    }
  } catch {
    // optional
  }
  title = await probeHostTitle(ctx, hostSession)

  return {
    ...(cwd ? { cwd } : {}),
    ...(rawPreset ? { rawPreset } : {}),
    ...(title ? { title } : {}),
  }
}

export function apply(ctx: CordisLike, rawConfig?: DshPluginConfig): DshPluginRuntime {
  const config = rawConfig ?? {}
  const defaultVault = join(homedir(), '.dsh', 'narrative-vault')
  const engine = new NarrativeEngine({
    vaultPath: config.vaultPath ?? defaultVault,
    ...(config.standingBudgetTokens === undefined ? {} : { standingBudgetTokens: config.standingBudgetTokens }),
    ...(config.recallBudgetTokens === undefined ? {} : { recallBudgetTokens: config.recallBudgetTokens }),
    ...(config.turnRhythmInterval === undefined ? {} : { turnRhythmInterval: config.turnRhythmInterval }),
    ...(config.idleConsolidationMs === undefined ? {} : { idleConsolidationMs: config.idleConsolidationMs }),
    ...(config.workRecallIncludeCompanion === undefined
      ? {}
      : { workRecallIncludeCompanion: config.workRecallIncludeCompanion }),
    ...(config.turnsRetentionDays === undefined ? {} : { turnsRetentionDays: config.turnsRetentionDays }),
    ...(config.dreamEnabled === undefined ? {} : { dreamEnabled: config.dreamEnabled }),
    ...(config.dreamIntervalMs === undefined ? {} : { dreamIntervalMs: config.dreamIntervalMs }),
    ...(config.dreamCandidateLimit === undefined
      ? {}
      : { dreamCandidateLimit: config.dreamCandidateLimit }),
    ...(config.backgroundModel === undefined ? {} : { backgroundModel: config.backgroundModel }),
  })
  const llm = createDshLlmAdapter(ctx, {
    resolveModelOverride: async () => {
      const runtime = await engine.getEffectiveSettings()
      return parseBackgroundModelSpec(runtime.backgroundModel)
    },
  })

  // Thin persistent hostSessionId -> nsSessionId map + live standing text cache
  const hostToNs = new Map<string, string>()
  const hostSessionRefByNs = new Map<string, unknown>()
  const snapshotTextByNs = new Map<string, string>()
  const accMap = new Map<string, TurnAcc>()
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const queues = new Map<string, Promise<unknown>>()
  const ignoredSubagentHostIds = new Set<string>()
  let mapLoadPromise: Promise<void> | null = null

  const loadHostMap = (): Promise<void> => {
    if (mapLoadPromise !== null) return mapLoadPromise
    mapLoadPromise = (async () => {
      await engine.ensureInitialized()
      const raw = await readTextIfExists(engine.paths.hostMapFile())
      if (raw === null) return
      try {
        const parsed = JSON.parse(raw) as { hostToNs?: Record<string, string> }
        for (const [k, v] of Object.entries(parsed.hostToNs ?? {})) {
          hostToNs.set(k, v)
        }
      } catch {
        // ignore corrupt host-map
      }
    })()
    return mapLoadPromise
  }

  const saveHostMap = async (): Promise<void> => {
    await writeJsonAtomic(engine.paths.hostMapFile(), {
      version: 1,
      updatedAt: new Date().toISOString(),
      hostToNs: Object.fromEntries(hostToNs.entries()),
    })
  }

  const lookupNsId = (hostOrNsId: string): string | null => {
    if (parseSessionId(hostOrNsId) !== null) return hostOrNsId
    for (const v of normalizeHostIdVariants(hostOrNsId)) {
      const hit = hostToNs.get(v)
      if (hit !== undefined) return hit
    }
    return null
  }

  const enqueue = (key: string, task: () => Promise<void>): void => {
    const prev = queues.get(key) ?? Promise.resolve()
    const next = prev.then(task, task).catch((err) => {
      ctx.logger?.warn('dsh-narrative-memory: %s', err instanceof Error ? err.message : String(err))
    })
    queues.set(key, next)
  }

  const enqueueResult = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const prev = queues.get(key) ?? Promise.resolve()
    const resultPromise = prev.then(task, task)
    queues.set(
      key,
      resultPromise.then(
        () => undefined,
        () => undefined,
      ),
    )
    return resultPromise
  }

  const warmSnapshot = async (nsId: string): Promise<string> => {
    try {
      const snap = await engine.getStandingSnapshot(nsId)
      snapshotTextByNs.set(nsId, snap.text)
      return snap.text
    } catch {
      return ''
    }
  }

  const lookupHostIdForNs = (nsId: string): string | null => {
    for (const [k, v] of hostToNs.entries()) {
      if (v === nsId) return k
    }
    return null
  }

  const removeHostMapEntries = (nsId: string, hostId?: string): void => {
    for (const [k, v] of [...hostToNs.entries()]) {
      if (v === nsId) hostToNs.delete(k)
    }
    if (hostId !== undefined) {
      for (const v of normalizeHostIdVariants(hostId)) hostToNs.delete(v)
    }
  }

  const syncSessionTitle = async (
    nsId: string,
    hostSessionOrId?: unknown,
    fallbackUserText?: string,
  ): Promise<string | null> => {
    const folio = await engine.folioStore.readFolio(nsId)
    if (folio === null || folio.meta.status === 'sealed') return null

    if (typeof hostSessionOrId === 'object' && hostSessionOrId !== null) {
      hostSessionRefByNs.set(nsId, hostSessionOrId)
    }
    const probeArg = hostSessionOrId ?? hostSessionRefByNs.get(nsId) ?? lookupHostIdForNs(nsId)
    const liveTitle = probeArg !== null && probeArg !== undefined ? await probeHostTitle(ctx, probeArg) : undefined
    if (liveTitle !== undefined && liveTitle !== folio.meta.title) {
      await engine.folioStore.updateMeta(nsId, { title: liveTitle })
      return liveTitle
    }

    if (isPlaceholderTitle(folio.meta.title)) {
      let fallback = fallbackUserText !== undefined ? deriveTitleFromText(fallbackUserText) : null
      if (fallback === null) {
        const turns = await engine.folioStore.listTurns(nsId)
        const firstReal = turns.find((t) => !t.sealed && !t.synthetic && t.userText.trim().length > 0)
        if (firstReal !== undefined) fallback = deriveTitleFromText(firstReal.userText)
      }
      if (fallback === null && folio.page.now.trim().length > 0) {
        fallback = deriveTitleFromText(folio.page.now)
      }
      if (fallback === null && folio.scenes.length > 0) {
        fallback = deriveTitleFromText(folio.scenes[0]!.title)
      }
      if (fallback !== null && !isPlaceholderTitle(fallback)) {
        await engine.folioStore.updateMeta(nsId, { title: fallback })
        return fallback
      }
    }

    return folio.meta.title
  }

  const ensureMappedSession = async (hostSessionOrId: unknown, firstUserText?: string): Promise<string> => {
    await loadHostMap()
    const hostId = extractHostSessionId(hostSessionOrId)
    if (hostId === null) throw new Error('无法提取宿主会话 ID')
    if (ignoredSubagentHostIds.has(hostId) || isSubagentHostSession(hostSessionOrId)) {
      ignoredSubagentHostIds.add(hostId)
      throw new Error('子代理会话不登记记忆')
    }
    const existing = lookupNsId(hostId)
    if (existing !== null && (await engine.folioStore.hasSession(existing))) {
      if (!snapshotTextByNs.has(existing)) void warmSnapshot(existing)
      await syncSessionTitle(existing, hostSessionOrId, firstUserText).catch(() => undefined)
      return existing
    }

    const unwrapped = unwrapHostSession(hostSessionOrId)
    const meta = await probeHostMetadata(ctx, unwrapped)
    const cwd = meta.cwd ?? readStr(unwrapped, 'cwd') ?? readStr(unwrapped, 'workingDirectory')
    const workspace = cwd !== undefined ? toSafeWorkspaceSlug(cwd) : 'unknown'
    const rawPreset = meta.rawPreset ?? readStr(unwrapped, 'preset') ?? readStr(unwrapped, 'agentPreset')
    const preset: ScenePreset = resolveScenePreset(rawPreset, workspace, config)

    const fallbackTitle = firstUserText !== undefined ? deriveTitleFromText(firstUserText) : null
    const title = meta.title ?? fallbackTitle ?? '新会话'

    const runtime = await engine.getEffectiveSettings()
    const folio = await engine.folioStore.createSession({
      title,
      workspace,
      preset,
      turnsRetentionDays: runtime.turnsRetentionDays,
    })
    if (workspace !== 'unknown') {
      const { style } = await engine.readStyle()
      await engine.livingDocs.ensureWorkspaceClimate(workspace, style.userReferenceLabel)
    }
    for (const v of normalizeHostIdVariants(hostId)) hostToNs.set(v, folio.meta.id)
    if (typeof hostSessionOrId === 'object' && hostSessionOrId !== null) {
      hostSessionRefByNs.set(folio.meta.id, hostSessionOrId)
    }
    await saveHostMap()
    await warmSnapshot(folio.meta.id)
    return folio.meta.id
  }

  const getStandingSectionText = (hostOrNsId: string): string => {
    const nsId = lookupNsId(hostOrNsId)
    if (nsId === null) return ''
    return snapshotTextByNs.get(nsId) ?? ''
  }

  // Model tools (declared before digest helpers so digest can force-flush buffered page updates)
  const toolHandlers = createDshToolHandlers({
    engine,
    llm,
    onAfterDigest: async (nsId) => {
      await warmSnapshot(nsId)
    },
  })

  const runDigestAndRefresh = async (nsId: string, force = false): Promise<Awaited<ReturnType<typeof engine.digestSession>> | null> => {
    const folioBefore = await engine.folioStore.readFolio(nsId)
    let pageFlushed = false
    if (folioBefore !== null) {
      const flushRes = await toolHandlers.flushPendingPageUpdate(nsId, folioBefore.meta.turnCount, true)
      pageFlushed = flushRes.flushed
    }
    await llm.init()
    if (!llm.available) {
      if (pageFlushed) await warmSnapshot(nsId)
      return null
    }
    const res = await engine.digestSession({ sessionId: nsId, llm, ...(force ? { force: true } : {}) })
    if (res.warnings.length > 0) {
      const line = `session=${nsId} warnings: ${res.warnings.join(' | ')}`
      if (ctx.logger?.warn !== undefined) ctx.logger.warn('dsh-narrative-memory: %s', line)
      else console.warn(`dsh-narrative-memory: ${line}`)
    }
    if (!res.skipped || pageFlushed) await warmSnapshot(nsId)
    return res
  }

  // Host session runtime unloaded/disposed (e.g. DSH restart, tab sleep, or close):
  //  - Unformed & memory-less 1-turn drafts are physically cleaned and unmapped.
  //  - Formed or multi-turn sessions flush pending page updates and run a final incremental
  //    digest, while KEEPING their shelf status (`active`) and `host-map.json` binding intact
  //    so reopening the conversation after a restart seamlessly reconnects to the same book.
  const handleDisposedSession = async (hostId: string): Promise<void> => {
    const timer = idleTimers.get(hostId)
    if (timer !== undefined) {
      clearTimeout(timer)
      idleTimers.delete(hostId)
    }
    accMap.delete(hostId)
    await loadHostMap()
    const nsId = lookupNsId(hostId)
    if (nsId === null) return
    engine.snapshotManager.clear(nsId)
    let deletedDraft = false
    try {
      const folio = await engine.folioStore.readFolio(nsId)
      if (folio !== null && folio.meta.status !== 'sealed') {
        const linked = await engine.memoryStore.listMemories({ originSessionId: nsId })
        const formed = sessionQualifiesForShelf(folio, linked.length)
        const turns = await engine.folioStore.listTurns(nsId)
        if (!formed && !isIdleDigestEligible(folio, turns)) {
          await engine.deleteEmptySession(nsId)
          deletedDraft = true
        } else {
          try {
            await toolHandlers.flushPendingPageUpdate(nsId, Math.max(folio.meta.turnCount, 0), true)
            await runDigestAndRefresh(nsId)
          } catch (err) {
            ctx.logger?.warn('dsh-narrative-memory: final digest on dispose failed: %s', err instanceof Error ? err.message : String(err))
          }
        }
      }
    } catch (err) {
      ctx.logger?.warn('dsh-narrative-memory: dispose cleanup failed: %s', err instanceof Error ? err.message : String(err))
    } finally {
      snapshotTextByNs.delete(nsId)
      hostSessionRefByNs.delete(nsId)
      if (deletedDraft) {
        removeHostMapEntries(nsId, hostId)
        await saveHostMap().catch(() => undefined)
      }
    }
  }

  const scheduleIdleDigest = (hostId: string, nsId: string, idleMs: number): void => {
    if (idleMs <= 0) return
    const prev = idleTimers.get(hostId)
    if (prev !== undefined) clearTimeout(prev)
    const timer = setTimeout(() => {
      idleTimers.delete(hostId)
      enqueue(hostId, async () => {
        const folio = await engine.folioStore.readFolio(nsId)
        if (folio === null) return
        const turns = await engine.folioStore.listTurns(nsId)
        if (!isIdleDigestEligible(folio, turns)) return
        await runDigestAndRefresh(nsId)
      })
    }, idleMs)
    idleTimers.set(hostId, timer)
  }

  ctx.effect(
    () => () => {
      for (const t of idleTimers.values()) clearTimeout(t)
      idleTimers.clear()
    },
    'dsh-narrative-memory: clear idle timers',
  )

  // 1. Standing System Prompt Section (byte-stable snapshot)
  if (config.enablePromptSection !== false) {
    ctx.inject(['systemPrompt'], (scoped) => {
      const sp = scoped.get('systemPrompt') as { section?: (spec: unknown) => unknown } | undefined
      if (typeof sp?.section !== 'function') return
      scoped.effect(
        () =>
          sp.section?.({
            name: STANDING_SECTION_NAME,
            order: STANDING_SECTION_ORDER,
            interpolate: false,
            text: (context?: unknown): string => {
              const hostId = extractHostSessionId(context)
              if (hostId === null) return ''
              const cached = getStandingSectionText(hostId)
              if (cached.length === 0) void ensureMappedSession(context).catch(() => undefined)
              return cached
            },
          }),
        'dsh-narrative-memory: standing snapshot',
      )
    })
  }

  // 2. Five Compact Model Tools
  if (config.enableTools !== false) {
    ctx.inject(['tools'], (scoped) => {
      const registry = scoped.get('tools') as { register?: (spec: unknown) => unknown } | undefined
      if (typeof registry?.register !== 'function') return
      for (const spec of DSH_TOOL_SPECS) {
        scoped.effect(
          () =>
            registry.register?.({
              ...spec,
              execute: async (args: Record<string, unknown>, execCtx?: unknown) => {
                const hostId = extractHostSessionId(execCtx)
                if (hostId !== null && (ignoredSubagentHostIds.has(hostId) || isSubagentHostSession(execCtx))) {
                  ignoredSubagentHostIds.add(hostId)
                  return { ok: false, message: '子代理会话不登记或读取记忆库。' }
                }
                let nsId: string | null = null
                if (hostId !== null) {
                  try {
                    nsId = await ensureMappedSession(execCtx)
                  } catch {
                    nsId = null
                  }
                }
                if (nsId === null) return { ok: false, message: '无法识别当前会话' }
                const folio = await engine.folioStore.readFolio(nsId)
                const acc = hostId !== null ? accMap.get(hostId) : undefined
                const hostTurn = readNum(execCtx, 'turn')
                const validHostTurn = hostTurn !== undefined && Number.isInteger(hostTurn) && hostTurn > 0
                const completedTurn = Math.max(acc?.turn ?? 0, folio?.meta.turnCount ?? 0)
                const inProgressTurn = acc !== undefined && acc.userParts.length > 0
                const turn = validHostTurn
                  ? hostTurn
                  : inProgressTurn
                    ? completedTurn + 1
                    : completedTurn
                const toolCtx = {
                  sessionId: nsId,
                  turn,
                  turnId: `turn-${String(turn)}`,
                  preset: folio?.meta.preset ?? 'general',
                  ...(folio?.meta.track === undefined ? {} : { track: folio.meta.track }),
                  ...(acc && acc.userParts.length > 0 ? { liveUserText: acc.userParts.join('\n') } : {}),
                  ...(acc && acc.actions.length > 0 ? { liveActions: acc.actions } : {}),
                }
                if (spec.name === 'narrative_capture') {
                  const r = await toolHandlers.narrative_capture(toolCtx, {
                    title: String(args['title'] ?? ''),
                    body: String(args['body'] ?? ''),
                    ...(typeof args['quote'] === 'string' ? { quote: args['quote'] } : {}),
                    ...(typeof args['toolRef'] === 'string' ? { toolRef: args['toolRef'] } : {}),
                    ...(typeof args['tinted'] === 'boolean' ? { tinted: args['tinted'] } : {}),
                  })
                  if (hostId !== null) {
                    const runtime = await engine.getEffectiveSettings()
                    scheduleIdleDigest(hostId, nsId, runtime.idleConsolidationMs)
                  }
                  return r
                }
                if (spec.name === 'narrative_page_update') {
                  return toolHandlers.narrative_page_update(toolCtx, {
                    ...(typeof args['now'] === 'string' ? { now: args['now'] } : {}),
                    ...(typeof args['facts'] === 'string' ? { facts: args['facts'] } : {}),
                    ...(typeof args['open'] === 'string' ? { open: args['open'] } : {}),
                  })
                }
                if (spec.name === 'narrative_consolidate') {
                  return toolHandlers.narrative_consolidate(toolCtx, {
                    ...(typeof args['force'] === 'boolean' ? { force: args['force'] } : {}),
                  })
                }
                if (spec.name === 'memory_verdict') {
                  const act = args['action'] === 'revisit' ? 'revisit' : 'supersede'
                  return toolHandlers.memory_verdict(toolCtx, {
                    memory_id: String(args['memory_id'] ?? ''),
                    action: act,
                    ...(typeof args['reason'] === 'string' ? { reason: args['reason'] } : {}),
                    ...(typeof args['text'] === 'string' ? { text: args['text'] } : {}),
                  })
                }
                const rn = args['reply_note'] as { index?: unknown; reply?: unknown } | undefined
                return toolHandlers.memory_recall(toolCtx, {
                  ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
                  ...(typeof args['include_cold'] === 'boolean' ? { include_cold: args['include_cold'] } : {}),
                  ...(rn && typeof rn.index === 'number' && typeof rn.reply === 'string'
                    ? { reply_note: { index: rn.index, reply: rn.reply } }
                    : {}),
                })
              },
            }),
          `dsh-narrative-memory: tool ${spec.name}`,
        )
      }
    })
  }

  // 3. Panel HTTP Prefix Route (declare `webServer` via ctx.inject, call register as method!)
  ctx.inject(['webServer'], (scoped) => {
    const webServer = scoped.get('webServer') as { register?: (spec: unknown) => unknown } | undefined
    if (typeof webServer?.register !== 'function') return
    const handler = createNarrativeHttpHandler({
      engine,
      llm,
      getHostModels: () => probeHostModelCatalog(ctx),
      hostConfig: {
        vaultPath: engine.paths.root,
        enablePromptSection: config.enablePromptSection !== false,
        enableTools: config.enableTools !== false,
        enableTurnCapture: config.enableTurnCapture !== false,
        companionPresets: config.companionPresets ?? [],
        companionWorkspaces: config.companionWorkspaces ?? [],
      },
      resolveSessionId: async (id) => {
        await loadHostMap()
        return lookupNsId(id)
      },
      ensureSessionId: async (hostOrNsId) => {
        if (parseSessionId(hostOrNsId) !== null) return null
        try {
          return await ensureMappedSession(hostOrNsId)
        } catch {
          return null
        }
      },
      getLiveHostTitle: async (hostOrNsId) => {
        await loadHostMap()
        const nsId = lookupNsId(hostOrNsId)
        if (nsId === null) return null
        return syncSessionTitle(nsId, parseSessionId(hostOrNsId) !== null ? undefined : hostOrNsId)
      },
      onManualDigest: (nsId, force) => {
        const queueKey = lookupHostIdForNs(nsId) ?? nsId
        return enqueueResult(queueKey, async () => {
          const res = await runDigestAndRefresh(nsId, force)
          if (res === null) throw new Error(llm.reason ?? '宿主模型不可用，无法整理本场记忆')
          return res
        })
      },
      onAfterSeal: (nsId) => {
        engine.snapshotManager.clear(nsId)
        snapshotTextByNs.delete(nsId)
      },
      onAfterSessionDeleted: async (nsId) => {
        const hostId = lookupHostIdForNs(nsId)
        if (hostId !== null) {
          accMap.delete(hostId)
          const timer = idleTimers.get(hostId)
          if (timer !== undefined) {
            clearTimeout(timer)
            idleTimers.delete(hostId)
          }
        }
        removeHostMapEntries(nsId)
        engine.snapshotManager.clear(nsId)
        snapshotTextByNs.delete(nsId)
        hostSessionRefByNs.delete(nsId)
        await saveHostMap().catch(() => undefined)
      },
      onAfterSessionStatusChanged: (nsId) => {
        engine.snapshotManager.clear(nsId)
        snapshotTextByNs.delete(nsId)
      },
    })
    scoped.effect(
      () => webServer.register?.({ kind: 'prefix', path: NARRATIVE_API_PREFIX, handler }),
      'dsh-narrative-memory: panel http api',
    )
  })

  // 4. Lightweight Session Event Coordination (leverages harness compaction & lifecycle)
  ctx.on(
    'session/created',
    ((hostSession: unknown) => {
      if (isSubagentHostSession(hostSession)) {
        const hostId = extractHostSessionId(hostSession)
        if (hostId !== null) ignoredSubagentHostIds.add(hostId)
      }
    }) as (...args: never[]) => unknown,
    { global: true },
  )

  // `session/disposed` is a top-level Cordis event in DSH (not a `session/event` sub-type).
  ctx.on(
    'session/disposed',
    ((hostSession: unknown) => {
      if (isSubagentHostSession(hostSession)) return
      const hostId = extractHostSessionId(hostSession)
      if (hostId === null) return
      enqueue(hostId, () => handleDisposedSession(hostId))
    }) as (...args: never[]) => unknown,
    { global: true },
  )

  if (config.enableTurnCapture !== false) {
    ctx.on('session/event', ((hostSession: unknown, event: unknown) => {
      const type = readStr(event, 'type')
      const hostId = extractHostSessionId(hostSession)
      if (type === undefined || hostId === null) return
      if (ignoredSubagentHostIds.has(hostId) || isSubagentHostSession(hostSession)) {
        ignoredSubagentHostIds.add(hostId)
        return
      }

      if (type === 'session/start') {
        // Lazy creation: a brand-new session book is only written on first real prompt/turn,
        // first plugin tool call, or first user annotation—not on merely opening a session.
        enqueue(hostId, async () => {
          await loadHostMap()
          const nsId = lookupNsId(hostId)
          if (nsId !== null && !snapshotTextByNs.has(nsId)) await warmSnapshot(nsId)
        })
        return
      }
      if (type === 'session/title' || type === 'session/updated' || type === 'session/renamed') {
        enqueue(hostId, async () => {
          await loadHostMap()
          const nsId = lookupNsId(hostId)
          if (nsId === null) return
          const eventTitle = readStr(readField(event, 'data'), 'title') ?? readStr(event, 'title')
          if (eventTitle !== undefined && !isPlaceholderTitle(eventTitle)) {
            await engine.folioStore.updateMeta(nsId, { title: eventTitle })
          } else {
            await syncSessionTitle(nsId, hostSession)
          }
        })
        return
      }
      if (type === 'compaction/start') {
        enqueue(hostId, async () => {
          const nsId = await ensureMappedSession(hostSession)
          await runDigestAndRefresh(nsId)
        })
        return
      }
      if (type === 'compaction/end' || type === 'session/compacted' || type === 'thread/compacted') {
        enqueue(hostId, async () => {
          const nsId = await ensureMappedSession(hostSession)
          engine.snapshotManager.invalidate(nsId, 'post_compaction')
          await warmSnapshot(nsId)
        })
        return
      }
      const ensureAcc = (): TurnAcc => {
        let acc = accMap.get(hostId)
        if (acc === undefined) {
          acc = { userParts: [], assistantParts: [], actions: [], synthetic: false, turn: 0 }
          accMap.set(hostId, acc)
        }
        return acc
      }

      if (type === 'user/message') {
        const raw = extractPlainText(readField(event, 'data'))
        const acc = ensureAcc()
        if (isSyntheticHarnessMessage(raw)) {
          acc.synthetic = true
          return
        }
        const clean = redactSecrets(stripHarnessRuntimeBlocks(raw))
        if (clean.length > 0) acc.userParts.push(clean)
        return
      }
      if (type === 'assistant/message') {
        const raw = extractPlainText(readField(event, 'data'))
        const clean = redactSecrets(stripHarnessRuntimeBlocks(raw))
        if (clean.length > 0) ensureAcc().assistantParts.push(clean)
        return
      }
      if (type === 'tool/call' || type === 'tool/end') {
        const data = readField(event, 'data')
        const tName = readStr(data, 'name') ?? readStr(data, 'toolName')
        if (
          tName !== undefined &&
          !tName.startsWith('narrative_') &&
          tName !== 'memory_recall' &&
          tName !== 'memory_verdict'
        ) {
          const acc = ensureAcc()
          if (!acc.actions.includes(tName)) acc.actions.push(tName)
        }
        return
      }
      if (type === 'turn/end') {
        const acc = accMap.get(hostId)
        if (acc === undefined || acc.userParts.length === 0) return
        const userText = acc.userParts.join('\n')
        const assistantText = acc.assistantParts.join('\n\n')
        const actions = [...acc.actions]
        const synthetic = acc.synthetic
        const eventTurn = readNum(readField(event, 'data'), 'turn')
        acc.userParts = []
        acc.assistantParts = []
        acc.actions = []
        acc.synthetic = false

        enqueue(hostId, async () => {
          const nsId = await ensureMappedSession(hostSession, synthetic ? undefined : userText)
          const folio = await engine.folioStore.readFolio(nsId)
          if (folio === null || folio.meta.status === 'sealed') return
          const nextTurn = eventTurn ?? folio.meta.turnCount + 1
          acc.turn = nextTurn
          await engine.folioStore.appendTurn(nsId, {
            turn: nextTurn,
            turnId: `turn-${String(nextTurn)}`,
            userText,
            assistantText,
            actions,
            synthetic,
          })
          // Auto-flush buffered page updates only once the >=4-turn interval is satisfied.
          await toolHandlers.flushPendingPageUpdate(nsId, nextTurn)
          if (!synthetic) {
            const recordedTurns = await engine.folioStore.listTurns(nsId)
            const unpromoted = recordedTurns.filter(
              (t) => !t.sealed && !t.synthetic && t.turn > folio.meta.promotedThroughTurn,
            ).length
            const runtime = await engine.getEffectiveSettings()
            if (unpromoted >= runtime.turnRhythmInterval) {
              await runDigestAndRefresh(nsId)
            } else {
              scheduleIdleDigest(hostId, nsId, runtime.idleConsolidationMs)
            }
          }
        })
      }
    }) as (...args: never[]) => unknown)
  }

  // Optional low-frequency auto-dream trigger: default off, L2 proposals only, never auto-confirm.
  const autoDream: AutoDreamController = createAutoDreamController({
    engine,
    llm,
    onError: (message) => {
      if (ctx.logger?.warn !== undefined) ctx.logger.warn('dsh-narrative-memory: %s', message)
      else console.warn(`dsh-narrative-memory: ${message}`)
    },
  })
  ctx.effect(
    () => {
      autoDream.start()
      return () => autoDream.stop()
    },
    'dsh-narrative-memory: auto dream timer',
  )

  // Hydrate host-map & pre-warm recent mapped sessions so the very first turn after DSH restart has standing memory
  const STARTUP_WARM_LIMIT = 12
  const ready = (async () => {
    await loadHostMap()
    const mappedNsIds = new Set<string>(hostToNs.values())
    if (mappedNsIds.size === 0) return
    const sessions = await engine.folioStore.listSessions()
    const targets = sessions
      .filter((m) => mappedNsIds.has(m.id) && m.status !== 'sealed')
      .slice(0, STARTUP_WARM_LIMIT)
    for (const meta of targets) {
      await warmSnapshot(meta.id)
    }
  })().catch((err) => {
    ctx.logger?.warn('dsh-narrative-memory startup warmup: %s', err instanceof Error ? err.message : String(err))
  })

  return { engine, llm, ensureMappedSession, getStandingSectionText, ready }
}
