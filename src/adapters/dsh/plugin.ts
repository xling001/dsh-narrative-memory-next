/**
 * Ultra-Thin DSH Cordis Plugin Entry (`src/adapters/dsh/plugin.ts`):
 *  - Zero static `@deepseek-ai/*` imports (all host services probed dynamically).
 *  - Delegates host probing, host-map persistence, and canonical per-session queues
 *    to `host-bridge.ts`.
 *  - Leverages harness-owned lifecycle events (compaction/start, compaction/end,
 *    session/disposed) without duplicating context-pressure predictors or chapters.
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  isSyntheticHarnessMessage,
  NarrativeEngine,
  parseBackgroundModelSpec,
  parseSessionId,
  redactSecrets,
  sessionQualifiesForShelf,
  stripHarnessRuntimeBlocks,
  type TrackRules,
} from '../../core/index.js'
import { createAutoDreamController, type AutoDreamController } from './dream-auto.js'
import {
  createHostSessionBridge,
  extractHostSessionId,
  extractPlainText,
  isIdleDigestEligible,
  isPlaceholderTitle,
  isSubagentHostSession,
  readField,
  readNum,
  readStr,
} from './host-bridge.js'
import { createNarrativeHttpHandler, NARRATIVE_API_PREFIX } from './http.js'
import { createDshLlmAdapter, probeHostModelCatalog, type CordisLike, type DshLlmAdapter } from './llm.js'
import { createDshToolHandlers, DSH_TOOL_SPECS } from './tools.js'

export { isIdleDigestEligible, isSubagentHostSession }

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
  const bridge = createHostSessionBridge({ ctx, engine, trackRules: config })

  // Model tools (declared before digest helpers so digest can force-flush buffered page updates)
  const toolHandlers = createDshToolHandlers({
    engine,
    llm,
    onAfterDigest: async (nsId) => {
      await bridge.warmSnapshot(nsId)
    },
  })

  const runDigestAndRefresh = async (
    nsId: string,
    force = false,
  ): Promise<Awaited<ReturnType<typeof engine.digestSession>> | null> => {
    const folioBefore = await engine.folioStore.readFolio(nsId)
    let pageFlushed = false
    if (folioBefore !== null) {
      const flushRes = await toolHandlers.flushPendingPageUpdate(nsId, folioBefore.meta.turnCount, true)
      pageFlushed = flushRes.flushed
    }
    await llm.init()
    if (!llm.available) {
      if (pageFlushed) await bridge.warmSnapshot(nsId)
      return null
    }
    const res = await engine.digestSession({ sessionId: nsId, llm, ...(force ? { force: true } : {}) })
    if (res.warnings.length > 0) {
      const line = `session=${nsId} warnings: ${res.warnings.join(' | ')}`
      if (ctx.logger?.warn !== undefined) ctx.logger.warn('dsh-narrative-memory: %s', line)
      else console.warn(`dsh-narrative-memory: ${line}`)
    }
    if (!res.skipped || pageFlushed) await bridge.warmSnapshot(nsId)
    return res
  }

  // Host session runtime unloaded/disposed (e.g. DSH restart, tab sleep, or close):
  //  - Unformed & memory-less 1-turn drafts are physically cleaned and unmapped.
  //  - Formed or multi-turn sessions flush pending page updates and run a final incremental
  //    digest, while KEEPING their shelf status (`active`) and `host-map.json` binding intact
  //    so reopening the conversation after a restart seamlessly reconnects to the same book.
  const handleDisposedSession = async (hostId: string): Promise<void> => {
    bridge.clearIdleTimer(hostId)
    bridge.deleteAcc(hostId)
    await bridge.loadHostMap()
    const nsId = bridge.lookupNsId(hostId)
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
            ctx.logger?.warn(
              'dsh-narrative-memory: final digest on dispose failed: %s',
              err instanceof Error ? err.message : String(err),
            )
          }
        }
      }
    } catch (err) {
      ctx.logger?.warn(
        'dsh-narrative-memory: dispose cleanup failed: %s',
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      bridge.dropSnapshot(nsId)
      bridge.dropHostRef(nsId)
      if (deletedDraft) {
        bridge.removeHostMapEntries(nsId, hostId)
        await bridge.saveHostMap().catch(() => undefined)
      }
    }
  }

  const scheduleIdleDigest = (hostOrNsId: string, nsId: string, idleMs: number): void => {
    bridge.scheduleIdleTimer(hostOrNsId, idleMs, async () => {
      const folio = await engine.folioStore.readFolio(nsId)
      if (folio === null) return
      const turns = await engine.folioStore.listTurns(nsId)
      if (!isIdleDigestEligible(folio, turns)) return
      await runDigestAndRefresh(nsId)
    })
  }

  ctx.effect(
    () => () => bridge.clearAllIdleTimers(),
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
              const cached = bridge.getStandingSectionText(hostId)
              if (cached.length === 0) void bridge.ensureMappedSession(context).catch(() => undefined)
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
                if (hostId !== null && bridge.isIgnoredSubagent(hostId, execCtx)) {
                  return { ok: false, message: '子代理会话不登记或读取记忆库。' }
                }
                let nsId: string | null = null
                if (hostId !== null) {
                  try {
                    nsId = await bridge.ensureMappedSession(execCtx)
                  } catch {
                    nsId = null
                  }
                }
                if (nsId === null) return { ok: false, message: '无法识别当前会话' }
                const folio = await engine.folioStore.readFolio(nsId)
                const acc = hostId !== null ? bridge.getAcc(hostId) : undefined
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
                  // Serialize tool-triggered consolidation through the same canonical per-session queue
                  return bridge.enqueueResult(nsId, () =>
                    toolHandlers.narrative_consolidate(toolCtx, {
                      ...(typeof args['force'] === 'boolean' ? { force: args['force'] } : {}),
                    }),
                  )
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
        await bridge.loadHostMap()
        return bridge.lookupNsId(id)
      },
      ensureSessionId: async (hostOrNsId) => {
        if (parseSessionId(hostOrNsId) !== null) return null
        try {
          return await bridge.ensureMappedSession(hostOrNsId)
        } catch {
          return null
        }
      },
      getLiveHostTitle: async (hostOrNsId) => {
        await bridge.loadHostMap()
        const nsId = bridge.lookupNsId(hostOrNsId)
        if (nsId === null) return null
        return bridge.syncSessionTitle(nsId, parseSessionId(hostOrNsId) !== null ? undefined : hostOrNsId)
      },
      onManualDigest: async (nsId, force) => {
        await bridge.loadHostMap()
        return bridge.enqueueResult(nsId, async () => {
          const res = await runDigestAndRefresh(nsId, force)
          if (res === null) throw new Error(llm.reason ?? '宿主模型不可用，无法整理本场记忆')
          return res
        })
      },
      onAfterSeal: (nsId) => {
        bridge.dropSnapshot(nsId)
      },
      onAfterSessionDeleted: async (nsId) => {
        await bridge.loadHostMap()
        bridge.clearSessionRuntimeState(nsId)
        bridge.removeHostMapEntries(nsId)
        await bridge.saveHostMap().catch(() => undefined)
      },
      onAfterSessionStatusChanged: (nsId) => {
        bridge.dropSnapshot(nsId)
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
        if (hostId !== null) bridge.markIgnoredSubagent(hostId)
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
      bridge.enqueue(hostId, () => handleDisposedSession(hostId))
    }) as (...args: never[]) => unknown,
    { global: true },
  )

  if (config.enableTurnCapture !== false) {
    ctx.on('session/event', ((hostSession: unknown, event: unknown) => {
      const type = readStr(event, 'type')
      const hostId = extractHostSessionId(hostSession)
      if (type === undefined || hostId === null) return
      if (bridge.isIgnoredSubagent(hostId, hostSession)) return

      if (type === 'session/start') {
        bridge.enqueue(hostId, async () => {
          await bridge.loadHostMap()
          const nsId = bridge.lookupNsId(hostId)
          if (nsId !== null && !bridge.hasSnapshot(nsId)) await bridge.warmSnapshot(nsId)
        })
        return
      }
      if (type === 'session/title' || type === 'session/updated' || type === 'session/renamed') {
        bridge.enqueue(hostId, async () => {
          await bridge.loadHostMap()
          const nsId = bridge.lookupNsId(hostId)
          if (nsId === null) return
          const eventTitle = readStr(readField(event, 'data'), 'title') ?? readStr(event, 'title')
          if (eventTitle !== undefined && !isPlaceholderTitle(eventTitle)) {
            await engine.folioStore.updateMeta(nsId, { title: eventTitle })
          } else {
            await bridge.syncSessionTitle(nsId, hostSession)
          }
        })
        return
      }
      if (type === 'compaction/start') {
        bridge.enqueue(hostId, async () => {
          const nsId = await bridge.ensureMappedSession(hostSession)
          await runDigestAndRefresh(nsId)
        })
        return
      }
      if (type === 'compaction/end' || type === 'session/compacted' || type === 'thread/compacted') {
        bridge.enqueue(hostId, async () => {
          const nsId = await bridge.ensureMappedSession(hostSession)
          engine.snapshotManager.invalidate(nsId, 'post_compaction')
          await bridge.warmSnapshot(nsId)
        })
        return
      }

      if (type === 'user/message') {
        const raw = extractPlainText(readField(event, 'data'))
        const acc = bridge.ensureAcc(hostId)
        if (isSyntheticHarnessMessage(raw)) {
          // Mid-turn harness reminders must never poison a turn that already has real human text.
          if (acc.userParts.length === 0) acc.synthetic = true
          return
        }
        const clean = redactSecrets(stripHarnessRuntimeBlocks(raw))
        if (clean.length > 0) {
          acc.userParts.push(clean)
          acc.synthetic = false
        }
        return
      }
      if (type === 'assistant/message') {
        const raw = extractPlainText(readField(event, 'data'))
        const clean = redactSecrets(stripHarnessRuntimeBlocks(raw))
        if (clean.length > 0) bridge.ensureAcc(hostId).assistantParts.push(clean)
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
          const acc = bridge.ensureAcc(hostId)
          if (!acc.actions.includes(tName)) acc.actions.push(tName)
        }
        return
      }
      if (type === 'turn/end') {
        const acc = bridge.getAcc(hostId)
        if (acc === undefined) return
        if (acc.userParts.length === 0) {
          acc.assistantParts = []
          acc.actions = []
          acc.synthetic = false
          return
        }
        const userText = acc.userParts.join('\n')
        const assistantText = acc.assistantParts.join('\n\n')
        const actions = [...acc.actions]
        const synthetic = acc.synthetic
        const eventTurn = readNum(readField(event, 'data'), 'turn')
        acc.userParts = []
        acc.assistantParts = []
        acc.actions = []
        acc.synthetic = false

        bridge.enqueue(hostId, async () => {
          const nsId = await bridge.ensureMappedSession(hostSession, synthetic ? undefined : userText)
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
    await bridge.loadHostMap()
    const mapped = bridge.mappedNsIds()
    if (mapped.size === 0) return
    const sessions = await engine.folioStore.listSessions()
    const targets = sessions
      .filter((m) => mapped.has(m.id) && m.status !== 'sealed')
      .slice(0, STARTUP_WARM_LIMIT)
    for (const meta of targets) {
      await bridge.warmSnapshot(meta.id)
    }
  })().catch((err) => {
    ctx.logger?.warn('dsh-narrative-memory startup warmup: %s', err instanceof Error ? err.message : String(err))
  })

  return {
    engine,
    llm,
    ensureMappedSession: bridge.ensureMappedSession,
    getStandingSectionText: bridge.getStandingSectionText,
    ready,
  }
}
