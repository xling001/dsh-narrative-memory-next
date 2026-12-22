/**
 * DSH Host Session Bridge (`src/adapters/dsh/host-bridge.ts`):
 * Owns host-session probing, persistent hostId <-> nsId mapping, canonical per-session
 * serial queues, turn accumulators, idle timers, and standing snapshot cache.
 *
 * All per-session state (`queues`, `accMap`, `idleTimers`) is keyed by a single canonical
 * key (`canonicalHostId` when mapped/known, else `nsId`) so `session-<uuid>`, bare `<uuid>`,
 * and `ns-*` callers always serialize through the same queue.
 */

import {
  parseSessionId,
  readTextIfExists,
  resolveScenePreset,
  stripHarnessRuntimeBlocks,
  toSafeWorkspaceSlug,
  writeJsonAtomic,
  type NarrativeEngine,
  type RawTurn,
  type ScenePreset,
  type SessionFolio,
  type TrackRules,
} from '../../core/index.js'
import type { CordisLike } from './llm.js'

export interface TurnAcc {
  userParts: string[]
  assistantParts: string[]
  actions: string[]
  synthetic: boolean
  turn: number
}

export function readField(obj: unknown, key: string): unknown {
  return obj !== null && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined
}

export function readStr(obj: unknown, key: string): string | undefined {
  const v = readField(obj, key)
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined
}

export function readNum(obj: unknown, key: string): number | undefined {
  const v = readField(obj, key)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function unwrapHostSession(source: unknown): unknown {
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

export function extractHostSessionId(source: unknown): string | null {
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

export function normalizeHostIdVariants(raw: string): string[] {
  const clean = raw.trim()
  if (clean.startsWith('session-')) return [clean, clean.slice('session-'.length)]
  return [clean, `session-${clean}`]
}

/** Canonicalizes `session-<uuid>` and bare `<uuid>` to a single key for queues, timers, and accumulators. */
export function canonicalHostId(raw: string): string {
  const clean = raw.trim()
  if (clean.startsWith('session-') && clean.length > 'session-'.length) {
    return clean.slice('session-'.length)
  }
  return clean
}

export function extractPlainText(data: unknown): string {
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

export function isPlaceholderTitle(title: string | undefined): boolean {
  if (title === undefined) return true
  return PLACEHOLDER_TITLES.has(title.trim().toLowerCase())
}

export function deriveTitleFromText(text: string): string | null {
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

export async function probeHostTitle(
  ctx: Pick<CordisLike, 'get'>,
  hostSessionOrId: unknown,
): Promise<string | undefined> {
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

export function createHostSessionBridge(deps: {
  readonly ctx: CordisLike
  readonly engine: NarrativeEngine
  readonly trackRules: TrackRules
}) {
  const { ctx, engine, trackRules } = deps

  const hostToNs = new Map<string, string>()
  const canonicalHostByNs = new Map<string, string>()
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
          if (!canonicalHostByNs.has(v)) canonicalHostByNs.set(v, canonicalHostId(k))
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

  const lookupHostIdForNs = (nsId: string): string | null => {
    for (const [k, v] of hostToNs.entries()) {
      if (v === nsId) return k
    }
    return null
  }

  /**
   * Resolves any session identifier (`session-<uuid>`, `<uuid>`, or `ns-*`) to a single
   * canonical key shared by `queues`, `accMap`, and `idleTimers`.
   */
  const sessionKey = (hostOrNsId: string): string => {
    if (parseSessionId(hostOrNsId) !== null) {
      return canonicalHostByNs.get(hostOrNsId) ?? hostOrNsId
    }
    return canonicalHostId(hostOrNsId)
  }

  const enqueue = (hostOrNsId: string, task: () => Promise<void>): void => {
    const key = sessionKey(hostOrNsId)
    const prev = queues.get(key) ?? Promise.resolve()
    let next!: Promise<void>
    next = prev
      .then(task, task)
      .catch((err) => {
        ctx.logger?.warn('dsh-narrative-memory: %s', err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (queues.get(key) === next) queues.delete(key)
      })
    queues.set(key, next)
  }

  const enqueueResult = <T>(hostOrNsId: string, task: () => Promise<T>): Promise<T> => {
    const key = sessionKey(hostOrNsId)
    const prev = queues.get(key) ?? Promise.resolve()
    const resultPromise = prev.then(task, task)
    let tail!: Promise<void>
    tail = resultPromise
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        if (queues.get(key) === tail) queues.delete(key)
      })
    queues.set(key, tail)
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

  const clearIdleTimer = (hostOrNsId: string): void => {
    const key = sessionKey(hostOrNsId)
    const timer = idleTimers.get(key)
    if (timer !== undefined) {
      clearTimeout(timer)
      idleTimers.delete(key)
    }
  }

  const clearAllIdleTimers = (): void => {
    for (const t of idleTimers.values()) clearTimeout(t)
    idleTimers.clear()
  }

  const scheduleIdleTimer = (hostOrNsId: string, idleMs: number, task: () => Promise<void>): void => {
    if (idleMs <= 0) return
    const key = sessionKey(hostOrNsId)
    clearIdleTimer(key)
    const timer = setTimeout(() => {
      idleTimers.delete(key)
      enqueue(key, task)
    }, idleMs)
    idleTimers.set(key, timer)
  }

  const getAcc = (hostOrNsId: string): TurnAcc | undefined => accMap.get(sessionKey(hostOrNsId))

  const ensureAcc = (hostOrNsId: string): TurnAcc => {
    const key = sessionKey(hostOrNsId)
    let acc = accMap.get(key)
    if (acc === undefined) {
      acc = { userParts: [], assistantParts: [], actions: [], synthetic: false, turn: 0 }
      accMap.set(key, acc)
    }
    return acc
  }

  const deleteAcc = (hostOrNsId: string): void => {
    accMap.delete(sessionKey(hostOrNsId))
  }

  const markIgnoredSubagent = (hostId: string): void => {
    ignoredSubagentHostIds.add(canonicalHostId(hostId))
  }

  const isIgnoredSubagent = (hostId: string, source: unknown): boolean => {
    const canon = canonicalHostId(hostId)
    if (ignoredSubagentHostIds.has(canon)) return true
    if (isSubagentHostSession(source)) {
      ignoredSubagentHostIds.add(canon)
      return true
    }
    return false
  }

  const removeHostMapEntries = (nsId: string, hostId?: string): void => {
    for (const [k, v] of [...hostToNs.entries()]) {
      if (v === nsId) hostToNs.delete(k)
    }
    if (hostId !== undefined) {
      for (const v of normalizeHostIdVariants(hostId)) hostToNs.delete(v)
    }
    canonicalHostByNs.delete(nsId)
  }

  const clearSessionRuntimeState = (nsId: string, hostId?: string): void => {
    const key = hostId !== undefined ? canonicalHostId(hostId) : sessionKey(nsId)
    clearIdleTimer(key)
    clearIdleTimer(nsId)
    accMap.delete(key)
    accMap.delete(nsId)
    engine.snapshotManager.clear(nsId)
    snapshotTextByNs.delete(nsId)
    hostSessionRefByNs.delete(nsId)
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
    if (isIgnoredSubagent(hostId, hostSessionOrId)) {
      throw new Error('子代理会话不登记记忆')
    }
    const existing = lookupNsId(hostId)
    if (existing !== null && (await engine.folioStore.hasSession(existing))) {
      if (!canonicalHostByNs.has(existing)) canonicalHostByNs.set(existing, canonicalHostId(hostId))
      if (!snapshotTextByNs.has(existing)) void warmSnapshot(existing)
      await syncSessionTitle(existing, hostSessionOrId, firstUserText).catch(() => undefined)
      return existing
    }

    const unwrapped = unwrapHostSession(hostSessionOrId)
    const meta = await probeHostMetadata(ctx, unwrapped)
    const cwd = meta.cwd ?? readStr(unwrapped, 'cwd') ?? readStr(unwrapped, 'workingDirectory')
    const workspace = cwd !== undefined ? toSafeWorkspaceSlug(cwd) : 'unknown'
    const rawPreset = meta.rawPreset ?? readStr(unwrapped, 'preset') ?? readStr(unwrapped, 'agentPreset')
    const preset: ScenePreset = resolveScenePreset(rawPreset, workspace, trackRules)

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
    canonicalHostByNs.set(folio.meta.id, canonicalHostId(hostId))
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

  const hasSnapshot = (nsId: string): boolean => snapshotTextByNs.has(nsId)
  const dropSnapshot = (nsId: string): void => {
    engine.snapshotManager.clear(nsId)
    snapshotTextByNs.delete(nsId)
  }
  const dropHostRef = (nsId: string): void => {
    hostSessionRefByNs.delete(nsId)
  }
  const mappedNsIds = (): Set<string> => new Set(hostToNs.values())
  const activeQueueCount = (): number => queues.size

  return {
    loadHostMap,
    saveHostMap,
    lookupNsId,
    sessionKey,
    enqueue,
    enqueueResult,
    activeQueueCount,
    warmSnapshot,
    hasSnapshot,
    dropSnapshot,
    dropHostRef,
    mappedNsIds,
    clearIdleTimer,
    clearAllIdleTimers,
    scheduleIdleTimer,
    getAcc,
    ensureAcc,
    deleteAcc,
    markIgnoredSubagent,
    isIgnoredSubagent,
    removeHostMapEntries,
    clearSessionRuntimeState,
    syncSessionTitle,
    ensureMappedSession,
    getStandingSectionText,
  }
}
