/**
 * M7 DSH Bridge — Cordis Plugin Entry (`apply(ctx, config)`).
 *
 * Strictly zero static `@deepseek-ai/*` imports; all host capabilities are
 * dynamically probed via `ctx.get(...)` / `ctx.inject([...], ...)` with
 * graceful degradation.
 *
 * Phase 2.6:
 *  - Registers DSH-compliant tools WITH required `output: { schema, render }`.
 *  - Unwraps `exec.agent.session` & `context.agent.session` cleanly.
 *  - Queries formal DSH host services (`workingDirectory`, `agentPresets`, `sessionTitle`),
 *    honestly degrading unresolved values to `'unknown'` + warning.
 *  - Strips harness runtime blocks before accumulating raw turns and upgrades
 *    fallback titles from the first purified human utterance.
 *  - Feeds curated `pinned` atmosphere anchors (<=3 items, <=300 tokens) into
 *    byte-stable standing opening snapshots.
 */

import { Consolidator } from '../consolidator/consolidator.js'
import { ClaimsStore } from '../global-store/claims-store.js'
import { GlobalStore } from '../global-store/global-store.js'
import { createStandingSnapshotManager } from '../injector/index.js'
import type { PinnedAnchorInput, StandingSnapshotManager } from '../injector/index.js'
import type { ScenePreset } from '../linguistics/types.js'
import {
  createVaultPaths,
  resolveNarrativeVaultRoot,
  trackForPreset,
  visibleTracksForPreset,
} from '../paths.js'
import type { VaultPaths } from '../paths.js'
import { ProjectClimateStore } from '../session-store/climate-store.js'
import { SessionNotes } from '../session-store/notes.js'
import {
  isSyntheticHarnessMessage,
  SessionStore,
  stripHarnessRuntimeBlocks,
} from '../session-store/session-store.js'
import type { LiveTurnCandidate, SessionMeta } from '../session-store/types.js'
import {
  buildFallbackSessionTitle,
  extractHostSessionFacts,
  HostSessionMap,
  isCanonicalNsSessionId,
  queryHostServicesMetadata,
  type TrackRules,
  unwrapHostSessionObject,
} from './host-session-map.js'
import { createNarrativeApiHandler, NARRATIVE_API_PREFIX } from './http.js'
import { createDshHostLlmAdapter } from './llm-adapter.js'
import type { CordisLike, DshHostLlmAdapter } from './llm-adapter.js'
import {
  ContextPressureGuard,
  DEFAULT_IDLE_CONSOLIDATION_MS,
  IDLE_MIN_UNPROMOTED_SCENES,
  IDLE_MIN_UNPROMOTED_TURNS,
} from './pressure-flush.js'
import type { TokenMeterLike } from './pressure-flush.js'
import { redactSecrets } from './redact.js'
import { createNarrativeToolHandlers, NARRATIVE_TOOL_SPECS } from './tools.js'
import type { NarrativeToolHandlers, PageUpdateChapterArg } from './tools.js'

export const name = 'narrative-memory'
export const inject: string[] = []
export const provide: string[] = []
export const STANDING_SECTION_NAME = 'narrative-memory:v2-snapshot'
export const STANDING_SECTION_ORDER = 9500

export interface DshBridgeConfig {
  readonly vaultPath?: string
  readonly enablePromptSection?: boolean
  readonly enableTools?: boolean
  readonly enableTurnCapture?: boolean
  readonly userReferenceLabel?: string
  /** Optional turn-rhythm interval override (default: 12 unpromoted turns). */
  readonly turnRhythmInterval?: number
  /** Optional idle consolidation delay in ms (default: 15 minutes; set 0 to disable). */
  readonly idleConsolidationMs?: number
  /**
   * R5: days to keep a finished session's raw `turns.jsonl` (default 30; 0 = never prune).
   * A session is finished when archived, or fully consolidated and idle. Turns cited by an
   * `original` memory are copied to `Global/Evidence/` first. `local-only` sessions keep 7.
   */
  readonly turnsRetentionDays?: number
  /** R3.2: raw DSH preset ids that always mean companion (e.g. your own companion preset). */
  readonly companionPresets?: readonly string[]
  /** R3.4: workspaces whose sessions count as companion whatever preset they use. */
  readonly companionWorkspaces?: readonly string[]
  /**
   * Opt-in (default false): let a work session find already-consolidated companion
   * memories through the on-demand `memory_recall` search. Deliberately searched-for,
   * already-distilled global memories only — standing injection, pinned anchors,
   * consolidation prompts and borrowing a companion session's page/scenes stay
   * track-filtered regardless of this switch.
   */
  readonly workRecallIncludeCompanion?: boolean
}

export interface DshBridgeCapabilities {
  systemPrompt: boolean
  tools: boolean
  sessionEvents: boolean
  tokenMeter: boolean
  llmAvailable: boolean
}

export interface DshBridgeRuntime {
  readonly paths: VaultPaths
  readonly sessionStore: SessionStore
  readonly climateStore: ProjectClimateStore
  readonly globalStore: GlobalStore
  readonly claimsStore: ClaimsStore
  readonly consolidator: Consolidator
  readonly snapshotManager: StandingSnapshotManager
  readonly pressureGuard: ContextPressureGuard
  readonly toolHandlers: NarrativeToolHandlers
  readonly llmAdapter: DshHostLlmAdapter
  readonly hostSessionMap: HostSessionMap
  readonly capabilities: DshBridgeCapabilities
  /** Resolve or auto-create canonical `ns-...` session for any host UUID or session object. */
  ensureMappedSession(
    hostSessionOrId: unknown,
    options?: { firstUserText?: string },
  ): Promise<string>
  /** Synchronous read of cached standing snapshot (accepts host UUID or canonical `ns-...` ID). */
  getStandingSectionText(sessionIdOrHostId: string): string
  /** Async warm-up of standing snapshot for a session (called on session start / post-compaction). */
  warmStandingSnapshot(input: {
    sessionId: string
    projectSlug?: string
    preset?: ScenePreset
    staleNotice?: string
  }): Promise<string>
}

interface TurnAcc {
  userParts: string[]
  assistantParts: string[]
  actions: string[]
  synthetic: boolean
  turn: number
}

function hasFakeDefaultProject(slug: string): boolean {
  return slug === 'default-project'
}

function hasFakeDefaultTitle(title: string): boolean {
  return title.startsWith('DSH 会话 session-')
}

function needsMetadataBackfill(meta: SessionMeta): boolean {
  return hasFakeDefaultProject(meta.projectSlug) || hasFakeDefaultTitle(meta.title)
}

/** Format any thrown error (including non-Error plain objects) into readable log detail (P0-1). */
export function formatErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message
  }
  if (error !== null && typeof error === 'object') {
    try {
      const ownKeys = Object.getOwnPropertyNames(error)
      const bag: Record<string, unknown> = {}
      for (const k of ownKeys) {
        bag[k] = (error as Record<string, unknown>)[k]
      }
      const serialized = JSON.stringify(bag)
      if (serialized !== '{}') return serialized
    } catch {
      /* fallback below */
    }
  }
  return String(error)
}

function readField(obj: unknown, key: string): unknown {
  if (obj === null || typeof obj !== 'object') return undefined
  return (obj as Record<string, unknown>)[key]
}

function readStr(obj: unknown, key: string): string | undefined {
  const val = readField(obj, key)
  return typeof val === 'string' && val.length > 0 ? val : undefined
}

function readNum(obj: unknown, key: string): number | undefined {
  const val = readField(obj, key)
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined
}

function extractPlainMessageText(data: unknown): string {
  if (typeof data === 'string') return data.trim()
  if (data === null || typeof data !== 'object') return ''
  const rec = data as Record<string, unknown>
  if (typeof rec['text'] === 'string') return rec['text'].trim()
  const content = rec['content'] ?? readField(rec['message'], 'content')
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const item of content) {
    if (typeof item === 'string') parts.push(item)
    else if (item !== null && typeof item === 'object') {
      const b = item as Record<string, unknown>
      if (b['type'] === 'text' && typeof b['text'] === 'string') parts.push(b['text'])
    }
  }
  return parts.join('\n').trim()
}

function parseChapterArg(raw: unknown): PageUpdateChapterArg | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const rec = raw as Record<string, unknown>
  const fromTurn = readNum(rec, 'fromTurn')
  const toTurn = readNum(rec, 'toTurn')
  const title = readStr(rec, 'title')
  const pivot = readStr(rec, 'pivot')
  if (fromTurn === undefined || toTurn === undefined || title === undefined || pivot === undefined) {
    return undefined
  }
  const claimIds = Array.isArray(rec['claimIds'])
    ? rec['claimIds'].map((x) => String(x)).filter((x) => x.length > 0)
    : undefined
  return {
    fromTurn,
    toTurn,
    title,
    pivot,
    ...(claimIds === undefined ? {} : { claimIds }),
  }
}

/**
 * Cordis host entry point `apply(ctx, config)`.
 * Returns the runtime handle for diagnostics and testability.
 */
export function apply(ctx: CordisLike, rawConfig?: DshBridgeConfig): DshBridgeRuntime {
  const config: DshBridgeConfig = rawConfig ?? {}
  const trackRules: TrackRules = {
    ...(config.companionPresets === undefined ? {} : { companionPresets: config.companionPresets }),
    ...(config.companionWorkspaces === undefined ? {} : { companionWorkspaces: config.companionWorkspaces }),
  }
  const extractFacts = (
    source: unknown,
    options?: Omit<NonNullable<Parameters<typeof extractHostSessionFacts>[1]>, 'trackRules'>,
  ): ReturnType<typeof extractHostSessionFacts> => extractHostSessionFacts(source, { ...options, trackRules })
  const vaultRoot = resolveNarrativeVaultRoot(config.vaultPath ?? process.cwd())
  const paths = createVaultPaths(vaultRoot)

  const sessionStore = new SessionStore(paths)
  const notes = new SessionNotes(paths)
  const climateStore = new ProjectClimateStore(paths)
  const globalStore = new GlobalStore(paths)
  const claimsStore = new ClaimsStore(paths)
  const llmAdapter = createDshHostLlmAdapter(ctx)
  const consolidator = new Consolidator({
    sessionStore,
    globalStore,
    claimsStore,
    llm: llmAdapter,
  })
  const snapshotManager = createStandingSnapshotManager()
  const pressureGuard = new ContextPressureGuard({
    ...(config.turnRhythmInterval === undefined
      ? {}
      : { turnRhythmInterval: config.turnRhythmInterval }),
  })
  const hostSessionMap = new HostSessionMap(paths)
  const idleConsolidationMs = config.idleConsolidationMs ?? DEFAULT_IDLE_CONSOLIDATION_MS

  // Same lesson as `webServer`: an undeclared service reads as undefined. Declare
  // `agents` so the live session directory is actually reachable for title lookup.
  let agentsFace: { get?: (id: string) => { session?: unknown } | undefined } | undefined
  try {
    ctx.inject(['agents'], (scoped) => {
      agentsFace = scoped.get('agents') as typeof agentsFace
    })
  } catch {
    /* optional service */
  }

  // Read-only panel API. `ctx.get` alone is not enough: Cordis only materialises
  // declared services, so an undeclared read returns undefined and the route
  // silently never registers (observed: "webServer unavailable" in the host log).
  // Declaring the dependency here keeps it optional — if the host never offers a
  // web server, the callback simply never runs and the panel shows its empty state.
  ctx.inject(['webServer'], (scoped) => {
    const server = scoped.get('webServer') as
      | { register: (route: { kind: 'prefix'; path: string; handler: unknown }) => () => void }
      | undefined
    if (server === undefined || typeof server.register !== 'function') {
      scoped.logger?.warn('dsh-narrative-memory: webServer has no register() — panel api skipped')
      return
    }
    const webServer = server
    const apiHandler = createNarrativeApiHandler({
      hostSessionMap,
      readPage: (nsId) =>
        isCanonicalNsSessionId(nsId)
          ? sessionStore.readPage(nsId).catch(() => null)
          : Promise.resolve(null),
      listScenes: (nsId) =>
        isCanonicalNsSessionId(nsId)
          ? sessionStore.listScenes(nsId).catch(() => [])
          : Promise.resolve([]),
      listClaims: () => claimsStore.listClaims({ includeSuperseded: true, includeCold: true }),
      listMemories: (nsId) =>
        globalStore
          .listMemories({
            originSessionId: nsId,
            includeCold: true,
            includeDigested: true,
            includeSuperseded: true,
          })
          .catch(() => []),
      // The left panel is the only caller: every memory in the vault, no session filter.
      listAllMemories: () =>
        globalStore
          .listMemories({ includeCold: true, includeDigested: true, includeSuperseded: true })
          .catch(() => []),
      readNotes: (nsId) =>
        isCanonicalNsSessionId(nsId) ? notes.read(nsId) : Promise.resolve([]),
      appendNote: (nsId, input) => notes.append(nsId, input),
      removeNote: (nsId, index) => notes.remove(nsId, index),
      // The workspace climate is older and wider than this session: shown here so it
      // can be seen, never edited here.
      readClimate: async (nsId) => {
        if (!isCanonicalNsSessionId(nsId)) return null
        try {
          const meta = await sessionStore.getSessionMeta(nsId)
          const slug = meta.projectSlug
          if (slug.length === 0 || slug === 'unknown' || slug === 'default-project') return null
          const climate = await climateStore.readClimateOrNull(slug)
          if (climate === null) return null
          return {
            projectSlug: climate.projectSlug,
            userReferenceLabel: climate.userReferenceLabel,
            pitfalls: climate.sections.pitfalls,
            rhythm: climate.sections.rhythm,
            tone: climate.sections.tone,
            updatedAt: climate.updatedAt,
          }
        } catch {
          return null
        }
      },
      // The left panel's单 entry point: every workspace, with its climate columns.
      listWorkspaces: async () => {
        const sessions = await sessionStore.listSessions()
        const bySlug = new Map<string, { count: number; lastActiveAt: string }>()
        for (const meta of sessions) {
          const slug = meta.projectSlug
          if (slug.length === 0 || slug === 'unknown' || slug === 'default-project') continue
          const seen = bySlug.get(slug)
          bySlug.set(slug, {
            count: (seen?.count ?? 0) + 1,
            lastActiveAt:
              seen === undefined || meta.updatedAt > seen.lastActiveAt ? meta.updatedAt : seen.lastActiveAt,
          })
        }
        for (const slug of await climateStore.listProjects()) {
          if (!bySlug.has(slug)) bySlug.set(slug, { count: 0, lastActiveAt: '' })
        }
        const workspaces = await Promise.all(
          [...bySlug.entries()].map(async ([slug, stat]) => {
            const climate = await climateStore.readClimateOrNull(slug).catch(() => null)
            return {
              slug,
              sessionCount: stat.count,
              lastActiveAt: stat.lastActiveAt,
              pitfalls: climate?.sections.pitfalls ?? '',
              rhythm: climate?.sections.rhythm ?? '',
              tone: climate?.sections.tone ?? '',
              userReferenceLabel: climate?.userReferenceLabel ?? '她',
              climateUpdatedAt: climate?.updatedAt ?? '',
              climatePath: `Projects/${slug}/climate-${slug}.md`,
            }
          }),
        )
        return workspaces.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      },
      // The one document a human owns outright. Written with the model out of the
      // loop, and journalled so a change of pen stays visible later.
      saveWorkspaceClimate: async (slug, patch) => {
        const safe = slug.trim()
        if (safe.length === 0) return null
        const before = await climateStore.readClimateOrNull(safe)
        const saved = await climateStore.updateClimate(safe, patch)
        const assemble = (sections: { pitfalls: string; rhythm: string; tone: string }): string =>
          [sections.pitfalls, sections.rhythm, sections.tone].join('\n')
        await globalStore
          .appendJournal({
            target: 'climate',
            targetSlug: saved.projectSlug,
            actor: 'human',
            previousText: assemble(before?.sections ?? { pitfalls: '', rhythm: '', tone: '' }),
            nextText: assemble(saved.sections),
            reason: '人在全局面板里手写工作区气候',
          })
          .catch(() => undefined)
        return {
          slug: saved.projectSlug,
          sessionCount: 0,
          lastActiveAt: '',
          pitfalls: saved.sections.pitfalls,
          rhythm: saved.sections.rhythm,
          tone: saved.sections.tone,
          userReferenceLabel: saved.userReferenceLabel,
          climateUpdatedAt: saved.updatedAt,
          climatePath: `Projects/${saved.projectSlug}/climate-${saved.projectSlug}.md`,
        }
      },
      // Her own verdict on one entry: status + reason only, never the body.
      setMemoryVerdict: async (nsId, input) => {
        if (!isCanonicalNsSessionId(nsId)) return null
        const current = async (): Promise<
          { id: string; status: string; supersededReason?: string } | undefined
        > => {
          const found = (
            await globalStore.listMemories({ includeSuperseded: true, includeDigested: true })
          ).find((memory) => memory.id === input.id)
          if (found === undefined) return undefined
          return {
            id: found.id,
            status: found.status,
            ...(found.supersededReason === undefined ? {} : { supersededReason: found.supersededReason }),
          }
        }
        if (input.voided) {
          const reason = input.reason?.trim() ?? ''
          if (reason.length === 0) throw new Error('marking an entry wrong needs a reason')
          await globalStore.markSuperseded({ ids: [input.id], reason })
          return (await current()) ?? null
        }
        await globalStore.restoreSuperseded([input.id])
        return (await current()) ?? null
      },
      // The same verdict on one decision. A claim has no body to edit either — only
      // its status and one line of reason move.
      setClaimVerdict: async (input) => {
        const touched = input.voided
          ? await claimsStore.markSuperseded([input.id], input.reason?.trim() ?? '')
          : await claimsStore.restoreSuperseded([input.id])
        const record =
          touched[0] ??
          (
            await claimsStore.listClaims({ includeSuperseded: true, includeCold: true })
          ).find((claim) => claim.id === input.id)
        return record ?? null
      },
      // 置顶 decides what every later session is handed at the start. The count comes
      // back with the record because the opening snapshot only takes the most recently
      // touched few: saying "pinned" without that number would be a half-truth.
      setMemoryPin: async (input) => {
        const memory = await globalStore.setMemoryPinned(input.id, input.pinned)
        if (memory === null) return null
        const pinnedNow = await globalStore.listPinnedMemories(Number.MAX_SAFE_INTEGER)
        return { memory, pinnedCount: pinnedNow.length }
      },
      // The Horizon is the one document both of us write. `standing` is hers alone —
      // the store refuses actor="model" there — and `season` is what consolidation
      // keeps current. Her edit is journalled as a human diff, which is how the next
      // consolidation learns what moved.
      readHorizon: async () => {
        const doc = await globalStore.readHorizon()
        const history = await globalStore.listHistorySnapshots('horizon').catch(() => [])
        if (doc === null) {
          return { standing: '', season: '', version: 0, updatedAt: '', lastEditedBy: '', history }
        }
        return {
          standing: doc.standing,
          season: doc.season,
          version: doc.version,
          updatedAt: doc.updatedAt,
          lastEditedBy: doc.lastEditedBy,
          history,
        }
      },
      saveHorizon: async (input) => {
        const doc = await globalStore.writeHorizon({
          ...(input.standing === undefined ? {} : { standing: input.standing }),
          ...(input.season === undefined ? {} : { season: input.season }),
          actor: 'human',
          reason: '界面里手写',
        })
        const history = await globalStore.listHistorySnapshots('horizon').catch(() => [])
        return {
          standing: doc.standing,
          season: doc.season,
          version: doc.version,
          updatedAt: doc.updatedAt,
          lastEditedBy: doc.lastEditedBy,
          history,
        }
      },
      readHorizonSnapshot: async (name) => {
        const snapshot = await globalStore.readHistorySnapshot(name)
        if (snapshot === null) return null
        return { name: snapshot.name, standing: snapshot.standing, season: snapshot.season }
      },
      // 「我们」: she owns the base, the model keeps the 近况 paragraph. `writeUsStanding`
      // has no actor parameter, so there is no way for this side to fake one.
      readUs: async () => {
        const doc = await globalStore.readUs()
        if (doc === null) {
          return { standing: '', season: '', updatedAt: '', lastEditedBy: '' }
        }
        return {
          standing: doc.standing,
          season: doc.season,
          updatedAt: doc.updatedAt,
          lastEditedBy: doc.lastEditedBy,
        }
      },
      saveUsStanding: async (standing) => {
        const doc = await globalStore.writeUsStanding({ standing, reason: '界面里手写' })
        return {
          standing: doc.standing,
          season: doc.season,
          updatedAt: doc.updatedAt,
          lastEditedBy: doc.lastEditedBy,
        }
      },
      // Renames never reach the vault, so the panel asks the host for the title it
      // should show. Missing service or unknown id degrades to the stored title.
      resolveHostTitle: async (hostId) => {
        try {
          const lookup = agentsFace?.get
          if (typeof lookup !== 'function') return undefined
          const bare = hostId.startsWith('session-') ? hostId.slice('session-'.length) : hostId
          const agent =
            lookup.call(agentsFace, hostId) ??
            lookup.call(agentsFace, `session-${bare}`) ??
            lookup.call(agentsFace, bare)
          if (agent === undefined) return undefined
          const meta = await queryHostServicesMetadata(ctx, agent.session ?? agent)
          return meta.title
        } catch {
          return undefined
        }
      },
    })
    // Call as a method: the service reads its own state through `this`, so a
    // detached reference throws "Cannot read properties of undefined".
    scoped.effect(
      () => webServer.register({ kind: 'prefix', path: NARRATIVE_API_PREFIX, handler: apiHandler }),
      'dsh-narrative-memory: panel api routes',
    )
    scoped.logger?.info('dsh-narrative-memory: panel api registered at %s', NARRATIVE_API_PREFIX)
  })

  const capabilities: DshBridgeCapabilities = {
    systemPrompt: false,
    tools: false,
    sessionEvents: false,
    tokenMeter: ctx.get('tokenMeter') !== undefined,
    llmAvailable: false,
  }

  // Cached synchronous text map keyed by canonical `ns-...` session ID
  const syncSnapshotTexts = new Map<string, string>()
  const pendingMappings = new Map<string, Promise<string>>()
  const eventChains = new Map<string, Promise<void>>()
  const fallbackTitleSessionIds = new Set<string>()
  // Shared live turn accumulators (also inspected by mid-turn `narrative_capture` for P0-1)
  const accMap = new Map<string, TurnAcc>()
  // Per-session idle consolidation timers (P0-2)
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()

  const clearIdleTimer = (nsId: string): void => {
    const existing = idleTimers.get(nsId)
    if (existing !== undefined) {
      clearTimeout(existing)
      idleTimers.delete(nsId)
    }
  }

  const clearAllIdleTimers = (): void => {
    for (const timer of idleTimers.values()) {
      clearTimeout(timer)
    }
    idleTimers.clear()
  }

  try {
    ctx.effect(() => () => clearAllIdleTimers(), 'dsh-narrative-memory: idle consolidation timers')
  } catch {
    /* optional cleanup effect */
  }

  const enqueueSessionWork = (key: string, work: () => Promise<void>): void => {
    const prev = eventChains.get(key) ?? Promise.resolve()
    const next = prev
      .then(work)
      .catch((error: unknown) => {
        ctx.logger?.warn(
          'dsh-narrative-memory: session work failed for %s: %s',
          key,
          formatErrorDetail(error),
        )
      })
      .finally(() => {
        if (eventChains.get(key) === next) eventChains.delete(key)
      })
    eventChains.set(key, next)
  }

  const warmStandingSnapshot = async (input: {
    sessionId: string
    projectSlug?: string
    preset?: ScenePreset
    staleNotice?: string
  }): Promise<string> => {
    const resolvedId = hostSessionMap.getNsIdSync(input.sessionId) ?? input.sessionId
    const validProject =
      input.projectSlug !== undefined && input.projectSlug !== 'unknown'
        ? input.projectSlug
        : undefined
    // R3: make sure the 「我们」 page exists (wx, never overwrites) so it can be edited in Obsidian.
    const styleForLabel = await globalStore.readNarrativeStyle()
    await globalStore
      .ensureUsPage(config.userReferenceLabel ?? styleForLabel.userReferenceLabel)
      .catch(() => false)
    if (validProject !== undefined) {
      await climateStore
        .ensureClimate(validProject, {
          userReferenceLabel: config.userReferenceLabel ?? styleForLabel.userReferenceLabel,
        })
        .catch(() => false)
    }
    const [horizon, portrait, climate, page, pinnedRecords, narrativeStyle, us] = await Promise.all([
      globalStore.readHorizon(),
      globalStore.readPortrait(),
      validProject !== undefined
        ? climateStore.readClimateOrNull(validProject)
        : Promise.resolve(null),
      isCanonicalNsSessionId(resolvedId)
        ? sessionStore.readPage(resolvedId).catch(() => null)
        : Promise.resolve(null),
      globalStore.listPinnedMemories(3, visibleTracksForPreset(input.preset)),
      globalStore.readNarrativeStyle(),
      globalStore.readUs(),
    ])

    const pinned: PinnedAnchorInput[] = pinnedRecords.map((m) => ({
      id: m.id,
      title: m.title,
      body: m.body,
      kind: m.kind,
    }))

    const effectiveUserLabel = config.userReferenceLabel ?? narrativeStyle.userReferenceLabel

    const snap = snapshotManager.getSnapshot(resolvedId, {
      writingFloor: narrativeStyle.writingFloor,
      // R3: the base goes into every session; the 近况 lines only into companion sessions.
      ...(us === null
        ? {}
        : {
            us: {
              standing: us.standing,
              ...(trackForPreset(input.preset) === 'companion' ? { season: us.season } : {}),
            },
          }),
      ...(pinned.length === 0 ? {} : { pinned }),
      ...(horizon?.body === undefined ? {} : { horizon: horizon.body }),
      // R2: the Portrait describes work posture and is injected on the work track only.
      ...(portrait?.body === undefined || trackForPreset(input.preset) !== 'work'
        ? {}
        : { portrait: portrait.body }),
      ...(climate === null ? {} : { climate: climate.sections }),
      userReferenceLabel: effectiveUserLabel,
      ...(page === null ? {} : { sessionPage: page.sections }),
      ...(input.staleNotice === undefined ? {} : { sessionPageStaleNotice: input.staleNotice }),
      ...(input.preset === undefined ? {} : { preset: input.preset }),
      now: new Date(),
    })
    syncSnapshotTexts.set(resolvedId, snap.text)
    if (snap.refreshed && snap.result.omittedSections.length > 0) {
      ctx.logger?.warn(
        'dsh-narrative-memory: standing snapshot for %s omitted sections over budget: %s',
        resolvedId,
        snap.result.omittedSections.join(','),
      )
    }
    return snap.text
  }

  const logConsolidationOutcome = (
    nsId: string,
    report: Awaited<ReturnType<Consolidator['consolidateSession']>>,
  ): void => {
    const summary = `status=${report.status} throughTurn=${String(report.promotedThroughTurn)} horizon=${report.horizonDecision} claims=${String(report.claimsUpdated)} memories=${String(report.memoriesCreated.length)} warnings=${String(report.warnings.length)} hardGates=${String(report.hardGateRejections.length)}`
    if (report.status === 'failed' || report.hardGateRejections.length > 0) {
      ctx.logger?.warn('dsh-narrative-memory: consolidation %s (%s)', nsId, summary)
    } else {
      ctx.logger?.info('dsh-narrative-memory: consolidation %s (%s)', nsId, summary)
    }
  }

  // R5: retention sweep — at most once a day, piggybacking on a background consolidation
  // (no full-vault scan at startup).
  let lastRetentionSweepMs = 0
  const RETENTION_SWEEP_INTERVAL_MS = 24 * 3_600_000
  const maybeSweepRetention = async (): Promise<void> => {
    const days = config.turnsRetentionDays ?? 30
    if (days === 0) return
    const nowMs = Date.now()
    if (nowMs - lastRetentionSweepMs < RETENTION_SWEEP_INTERVAL_MS) return
    lastRetentionSweepMs = nowMs
    try {
      const res = await consolidator.sweepExpiredTurns(new Date(nowMs), days)
      if (res.purged > 0) {
        ctx.logger?.info(
          'dsh-narrative-memory: retention sweep (checked=%d purged=%d evidence=%d, days=%d)',
          res.checked,
          res.purged,
          res.preservedEvidence,
          days,
        )
      }
    } catch (error) {
      ctx.logger?.warn('dsh-narrative-memory: retention sweep failed (%s)', formatErrorDetail(error))
    }
  }

  const runConsolidationAndRefresh = async (
    nsId: string,
    currentTurn: number,
    refreshStandingSnapshot = true,
  ): Promise<void> => {
    const meta = await sessionStore.getSessionMeta(nsId)
    const report = await consolidator.consolidateSession(nsId)
    logConsolidationOutcome(nsId, report)
    void maybeSweepRetention()
    if (report.status === 'completed' || report.status === 'no_change') {
      const flushedTurn = Math.max(currentTurn, report.promotedThroughTurn, meta.turnCount)
      pressureGuard.noteFlushed(nsId, flushedTurn)
      await sessionStore.advanceLastFlushedTurn(nsId, flushedTurn)
      if (refreshStandingSnapshot && report.status === 'completed') {
        snapshotManager.invalidate(nsId, 'post_consolidation')
        await warmStandingSnapshot({
          sessionId: nsId,
          projectSlug: meta.projectSlug,
          preset: meta.preset,
        })
      }
    }
  }

  const scheduleIdleConsolidation = (hostSessionId: string, nsId: string): void => {
    if (idleConsolidationMs <= 0) return
    clearIdleTimer(nsId)
    const timer = setTimeout(() => {
      idleTimers.delete(nsId)
      enqueueSessionWork(hostSessionId, async () => {
        if (!(await sessionStore.hasSession(nsId))) return
        const meta = await sessionStore.getSessionMeta(nsId)
        if (meta.mode !== 'standard') return
        // Phase 2.8 P0-1: Fork-safe count of authentic unpromoted local turns
        const [localTurns, scenes] = await Promise.all([
          sessionStore.listTurns(nsId),
          sessionStore.listScenes(nsId),
        ])
        const unpromotedTurns = localTurns.filter((t) => t.turn > meta.promotedThroughTurn).length
        const unpromotedScenes = scenes.filter((s) => s.turn > meta.promotedThroughTurn).length
        const latestTurn = localTurns[localTurns.length - 1]?.turn ?? meta.turnCount
        if (
          unpromotedTurns >= IDLE_MIN_UNPROMOTED_TURNS ||
          unpromotedScenes >= IDLE_MIN_UNPROMOTED_SCENES
        ) {
          await runConsolidationAndRefresh(nsId, latestTurn)
        }
      })
    }, idleConsolidationMs)
    if (typeof timer.unref === 'function') timer.unref()
    idleTimers.set(nsId, timer)
  }

  const toolHandlers = createNarrativeToolHandlers({
    sessionStore,
    globalStore,
    claimsStore,
    consolidator,
    notes,
    workRecallIncludeCompanion: config.workRecallIncludeCompanion === true,
    // Phase 2.10: Strict KV Cache preservation — mid-session `narrative_page_update`
    // stays in conversation tool history and NEVER invalidates `systemPrompt.section`!
    onPostConsolidate: async (nsId, promotedThroughTurn) => {
      if (!isCanonicalNsSessionId(nsId) || !(await sessionStore.hasSession(nsId))) return
      const meta = await sessionStore.getSessionMeta(nsId)
      const flushedTurn = Math.max(promotedThroughTurn, meta.turnCount)
      pressureGuard.noteFlushed(nsId, flushedTurn)
      await sessionStore.advanceLastFlushedTurn(nsId, flushedTurn)
      snapshotManager.invalidate(nsId, 'post_consolidation')
      await warmStandingSnapshot({
        sessionId: nsId,
        projectSlug: meta.projectSlug,
        preset: meta.preset,
      })
    },
  })

  /**
   * P1-1 & Phase 2.8 P0-5: Repair fake default metadata (`default-project`,
   * `DSH 会话 session-`) AND backfill `pageUpdatedAtTurn` on existing sessions
   * that already have non-empty `*-page.md` content while `pageUpdatedAtTurn === 0`.
   */
  const maybeBackfillExistingSession = async (
    nsId: string,
    facts?: ReturnType<typeof extractHostSessionFacts>,
  ): Promise<SessionMeta> => {
    const meta = await sessionStore.getSessionMeta(nsId)
    pressureGuard.hydrateLastFlushedTurn(nsId, meta.lastFlushedTurn)

    const shouldRepairFakeDefaults = needsMetadataBackfill(meta)
    const canUpgradeUnknown =
      facts !== undefined &&
      facts !== null &&
      ((meta.projectSlug === 'unknown' && facts.projectSlugResolved) ||
        (meta.preset === 'unknown' && facts.presetResolved))
    const needsPageTurnCheck = meta.pageUpdatedAtTurn === 0

    if (!shouldRepairFakeDefaults && !canUpgradeUnknown && !needsPageTurnCheck) return meta

    const patch: {
      projectSlug?: string
      preset?: ScenePreset
      title?: string
      pageUpdatedAtTurn?: number
    } = {}

    if (hasFakeDefaultProject(meta.projectSlug)) {
      patch.projectSlug =
        facts !== undefined && facts !== null && facts.projectSlugResolved
          ? facts.projectSlug
          : 'unknown'
    } else if (
      meta.projectSlug === 'unknown' &&
      facts !== undefined &&
      facts !== null &&
      facts.projectSlugResolved
    ) {
      patch.projectSlug = facts.projectSlug
    }

    if (facts !== undefined && facts !== null && facts.presetResolved) {
      patch.preset = facts.preset
    } else if (hasFakeDefaultProject(meta.projectSlug) && meta.preset === 'general') {
      patch.preset = 'unknown'
    }

    let cachedRealTurns: Awaited<ReturnType<typeof sessionStore.listTurns>> | undefined
    const loadRealTurns = async () => {
      if (cachedRealTurns === undefined) {
        cachedRealTurns = await sessionStore.listTurns(nsId)
      }
      return cachedRealTurns
    }

    if (hasFakeDefaultTitle(meta.title)) {
      if (facts !== undefined && facts !== null && !facts.titleIsFallback) {
        patch.title = facts.title
      } else {
        const realTurns = await loadRealTurns()
        const firstUtterance = realTurns.find((t) => t.userText.trim().length > 0)?.userText
        const derived = buildFallbackSessionTitle({
          ...(firstUtterance === undefined ? {} : { firstUserText: firstUtterance }),
          sequenceNumber: Math.max(1, hostSessionMap.getMappedCountSync()),
        })
        patch.title = derived.title
      }
    }

    // P0-5: Backfill pageUpdatedAtTurn when *-page.md already has content but meta says 0
    if (needsPageTurnCheck) {
      const page = await sessionStore.readPage(nsId).catch(() => null)
      const hasPageContent =
        page !== null &&
        (page.sections.now.trim().length > 0 ||
          page.sections.facts.trim().length > 0 ||
          page.sections.open.trim().length > 0)
      if (hasPageContent) {
        const realTurns = await loadRealTurns()
        const earliestEffectiveTurn = realTurns[0]?.turn ?? (meta.turnCount > 0 ? 1 : 0)
        if (earliestEffectiveTurn > 0) {
          patch.pageUpdatedAtTurn = earliestEffectiveTurn
        }
      }
    }

    if (Object.keys(patch).length === 0) return meta
    const res = await sessionStore.backfillSessionMetadata(nsId, patch)
    if (res.updated) {
      snapshotManager.invalidate(nsId, 'post_consolidation')
    }
    return res.meta
  }

  // Eagerly load existing host-session-map in background (zero full-vault startup scan!)
  void hostSessionMap.load().catch(() => {
    /* optional warm load */
  })

  /**
   * P0-1 & P0-2: Map any DSH host session UUID (or nested `exec.agent.session`) to a
   * canonical `ns-YYYYMMDD-shortId` session, querying formal DSH services (`workingDirectory`,
   * `agentPresets`, `sessionTitle`) and honestly falling back to `'unknown'` + warning if missing.
   */
  const ensureMappedSession = async (
    hostSessionOrId: unknown,
    options?: { firstUserText?: string },
  ): Promise<string> => {
    const unwrapped = unwrapHostSessionObject(hostSessionOrId)
    const serviceMeta = await queryHostServicesMetadata(ctx, unwrapped)
    await hostSessionMap.load()
    const facts = extractFacts(hostSessionOrId, {
      serviceMeta,
      sequenceNumber: hostSessionMap.getMappedCountSync() + 1,
      ...(options?.firstUserText === undefined ? {} : { firstUserText: options.firstUserText }),
    })
    if (facts === null) {
      throw new Error('Cannot resolve host session ID from empty/invalid hostSession')
    }
    const { hostSessionId, projectSlug, preset, title } = facts

    // Direct canonical `ns-...` ID that already exists on disk
    if (isCanonicalNsSessionId(hostSessionId) && (await sessionStore.hasSession(hostSessionId))) {
      const meta = await maybeBackfillExistingSession(hostSessionId, facts)
      if (!syncSnapshotTexts.has(hostSessionId)) {
        await warmStandingSnapshot({
          sessionId: hostSessionId,
          projectSlug: meta.projectSlug,
          preset: meta.preset,
        })
      }
      return hostSessionId
    }

    const inflight = pendingMappings.get(hostSessionId)
    if (inflight !== undefined) return inflight

    const task = (async (): Promise<string> => {
      const mapped = hostSessionMap.getNsIdSync(hostSessionId)
      if (mapped !== undefined && (await sessionStore.hasSession(mapped))) {
        const meta = await maybeBackfillExistingSession(mapped, facts)
        if (!syncSnapshotTexts.has(mapped)) {
          await warmStandingSnapshot({
            sessionId: mapped,
            projectSlug: meta.projectSlug,
            preset: meta.preset,
          })
        }
        return mapped
      }

      if (!facts.projectSlugResolved) {
        ctx.logger?.warn(
          'dsh-narrative-memory: unable to resolve project cwd for host session %s; recording projectSlug="unknown"',
          hostSessionId,
        )
      }
      if (!facts.presetResolved) {
        ctx.logger?.warn(
          'dsh-narrative-memory: unable to resolve agent preset for host session %s; recording preset="unknown"',
          hostSessionId,
        )
      }

      const created = await sessionStore.createSession({
        title,
        projectSlug,
        preset,
      })
      if (facts.titleIsFallback) {
        fallbackTitleSessionIds.add(created.id)
      }
      await hostSessionMap.setMapping(hostSessionId, created.id)
      await warmStandingSnapshot({
        sessionId: created.id,
        projectSlug: created.projectSlug,
        preset: created.preset,
      })
      return created.id
    })().finally(() => {
      pendingMappings.delete(hostSessionId)
    })

    pendingMappings.set(hostSessionId, task)
    return task
  }

  const getStandingSectionText = (sessionIdOrHostId: string): string => {
    const nsId = hostSessionMap.getNsIdSync(sessionIdOrHostId) ?? sessionIdOrHostId
    return syncSnapshotTexts.get(nsId) ?? ''
  }

  // Eagerly load existing host-session-map in background (zero full-vault startup scan)
  void hostSessionMap.load().catch(() => {
    /* optional warm load */
  })

  // 1. Register byte-stable standing system prompt snapshot
  if (config.enablePromptSection !== false) {
    ctx.inject(['systemPrompt'], (scoped) => {
      const sp = scoped.get('systemPrompt') as { section?: (spec: unknown) => unknown } | undefined
      if (sp === undefined || typeof sp.section !== 'function') return
      try {
        scoped.effect(
          () =>
            sp.section?.({
              name: STANDING_SECTION_NAME,
              order: STANDING_SECTION_ORDER,
              interpolate: false,
              text: (context?: unknown): string => {
                try {
                  const facts = extractFacts(context)
                  if (facts === null) return ''
                  const cached = getStandingSectionText(facts.hostSessionId)
                  if (cached.length === 0) {
                    void ensureMappedSession(context).catch(() => {
                      /* background warm-up on first sight */
                    })
                  }
                  return cached
                } catch {
                  return ''
                }
              },
            }),
          'dsh-narrative-memory: v2 standing snapshot',
        )
        capabilities.systemPrompt = true
      } catch (error) {
        ctx.logger?.warn(
          'dsh-narrative-memory: systemPrompt registration failed: %s',
          formatErrorDetail(error),
        )
      }
    })
  }

  // 2. Register 4 compact DSH-compliant tools (WITH required `output: { schema, render }`)
  if (config.enableTools !== false) {
    ctx.inject(['tools'], (scoped) => {
      const registry = scoped.get('tools') as
        | { register?: (spec: unknown) => unknown }
        | undefined
      if (registry === undefined || typeof registry.register !== 'function') return
      try {
        for (const spec of NARRATIVE_TOOL_SPECS) {
          scoped.effect(
            () =>
              registry.register?.({
                ...spec,
                execute: async (args: Record<string, unknown>, execCtx?: unknown) => {
                  const facts = extractFacts(execCtx)
                  const nsSessionId =
                    facts !== null ? await ensureMappedSession(execCtx) : 'default'
                  const meta = isCanonicalNsSessionId(nsSessionId)
                    ? await sessionStore.getSessionMeta(nsSessionId).catch(() => null)
                    : null
                  const unwrappedExec = unwrapHostSessionObject(execCtx)
                  const acc = facts !== null ? accMap.get(facts.hostSessionId) : undefined
                  const hasInFlightTurn =
                    acc !== undefined &&
                    !acc.synthetic &&
                    (acc.userParts.length > 0 || acc.assistantParts.length > 0 || acc.actions.length > 0)
                  const recordedTurnsForTool =
                    hasInFlightTurn && isCanonicalNsSessionId(nsSessionId)
                      ? await sessionStore
                          .listTurns(nsSessionId, { includeTombstones: true, includeSynthetic: true })
                          .catch(() => [])
                      : []
                  const lastRecordedTurnForTool =
                    recordedTurnsForTool[recordedTurnsForTool.length - 1]?.turn ?? 0
                  const baseTurn = Math.max(acc?.turn ?? 0, lastRecordedTurnForTool, meta?.turnCount ?? 0)
                  const inFlightTurn = baseTurn + 1
                  const liveTurn: LiveTurnCandidate | undefined = hasInFlightTurn
                    ? {
                        turn: inFlightTurn,
                        turnId: `turn-${String(inFlightTurn)}`,
                        userText: acc.userParts.join('\n'),
                        assistantText: acc.assistantParts.join('\n\n'),
                        ...(acc.actions.length > 0 ? { actions: [...acc.actions] } : {}),
                        synthetic: false,
                      }
                    : undefined
                  const resolvedTurn =
                    readNum(execCtx, 'turn') ??
                    readNum(unwrappedExec, 'turn') ??
                    (hasInFlightTurn ? inFlightTurn : (meta?.turnCount ?? 0))
                  const resolvedTurnId =
                    readStr(execCtx, 'turnId') ??
                    (hasInFlightTurn ? `turn-${String(resolvedTurn)}` : undefined)

                  const toolCtx = {
                    sessionId: nsSessionId,
                    turn: resolvedTurn,
                    ...(resolvedTurnId === undefined ? {} : { turnId: resolvedTurnId }),
                    ...(liveTurn === undefined ? {} : { liveTurn }),
                    ...(meta !== null
                      ? { projectSlug: meta.projectSlug, preset: meta.preset }
                      : facts !== null
                        ? { projectSlug: facts.projectSlug, preset: facts.preset }
                        : {}),
                  }
                  if (spec.name === 'narrative_capture') {
                    const res = await toolHandlers.narrative_capture(toolCtx, {
                      title: String(args['title'] ?? ''),
                      body: String(args['body'] ?? ''),
                      ...(typeof args['quote'] === 'string' ? { quote: args['quote'] } : {}),
                      ...(typeof args['toolRef'] === 'string' ? { toolRef: args['toolRef'] } : {}),
                      ...(typeof args['tinted'] === 'boolean' ? { tinted: args['tinted'] } : {}),
                    })
                    if (facts !== null && isCanonicalNsSessionId(nsSessionId)) {
                      scheduleIdleConsolidation(facts.hostSessionId, nsSessionId)
                    }
                    return res
                  }
                  if (spec.name === 'narrative_page_update') {
                    const chapter = parseChapterArg(args['chapter'])
                    return toolHandlers.narrative_page_update(toolCtx, {
                      ...(typeof args['now'] === 'string' ? { now: args['now'] } : {}),
                      ...(typeof args['facts'] === 'string' ? { facts: args['facts'] } : {}),
                      ...(typeof args['open'] === 'string' ? { open: args['open'] } : {}),
                      ...(chapter === undefined ? {} : { chapter }),
                    })
                  }
                  if (spec.name === 'narrative_consolidate') {
                    return toolHandlers.narrative_consolidate(toolCtx, {
                      ...(typeof args['force'] === 'boolean' ? { force: args['force'] } : {}),
                    })
                  }
                  return toolHandlers.memory_recall(toolCtx, {
                    query: String(args['query'] ?? ''),
                    ...(typeof args['include_cold'] === 'boolean'
                      ? { include_cold: args['include_cold'] }
                      : {}),
                  })
                },
              }),
            `dsh-narrative-memory: tool ${spec.name}`,
          )
        }
        capabilities.tools = true
      } catch (error) {
        ctx.logger?.warn(
          'dsh-narrative-memory: tool registration failed: %s',
          formatErrorDetail(error),
        )
      }
    })
  }

  // 3. Subscribe to `session/event` (+ optional lifecycle hooks) with host UUID mapping,
  //    synthetic checkpoint isolation, multi-chunk assistant accumulation & consolidation rhythms
  if (config.enableTurnCapture !== false) {
    const handleSessionLifecycleEnd = (hostSession: unknown, isArchived = false): void => {
      const facts = extractFacts(hostSession)
      if (facts === null) return
      const { hostSessionId } = facts
      enqueueSessionWork(hostSessionId, async () => {
        const mapped =
          hostSessionMap.getNsIdSync(hostSessionId) ??
          (isCanonicalNsSessionId(hostSessionId) ? hostSessionId : undefined)
        if (mapped === undefined || !(await sessionStore.hasSession(mapped))) return
        clearIdleTimer(mapped)
        const meta = await sessionStore.getSessionMeta(mapped)
        if (meta.mode === 'standard') {
          const [localTurns, scenes] = await Promise.all([
            sessionStore.listTurns(mapped),
            sessionStore.listScenes(mapped),
          ])
          const unpromotedTurns = localTurns.filter((t) => t.turn > meta.promotedThroughTurn).length
          const unpromotedScenes = scenes.filter((s) => s.turn > meta.promotedThroughTurn).length
          const latestTurn = localTurns[localTurns.length - 1]?.turn ?? meta.turnCount
          if (unpromotedTurns > 0 || unpromotedScenes > 0) {
            await runConsolidationAndRefresh(mapped, latestTurn, false)
          }
        }
        if (isArchived && meta.status !== 'archived') {
          await consolidator.archiveAndCascade(mapped)
        }
      })
    }

    try {
      ctx.on(
        'session/event',
        ((hostSession: unknown, event: unknown) => {
          try {
            const type = readStr(event, 'type')
            const facts = extractFacts(hostSession)
            if (type === undefined || facts === null) return
            const { hostSessionId } = facts

            if (type === 'session/start') {
              enqueueSessionWork(hostSessionId, async () => {
                await ensureMappedSession(hostSession)
              })
              return
            }

            if (type === 'compaction/start') {
              const acc = accMap.get(hostSessionId)
              enqueueSessionWork(hostSessionId, async () => {
                const nsId = await ensureMappedSession(hostSession)
                const meta = await sessionStore.getSessionMeta(nsId)
                if (meta.mode !== 'standard') return
                const [localTurns, scenes] = await Promise.all([
                  sessionStore.listTurns(nsId),
                  sessionStore.listScenes(nsId),
                ])
                const unpromotedTurns = localTurns.filter(
                  (t) => t.turn > meta.promotedThroughTurn,
                ).length
                const unpromotedScenes = scenes.filter(
                  (s) => s.turn > meta.promotedThroughTurn,
                ).length
                const latestTurn = Math.max(
                  acc?.turn ?? 0,
                  localTurns[localTurns.length - 1]?.turn ?? meta.turnCount,
                )
                if (unpromotedTurns > 0 || unpromotedScenes > 0) {
                  await runConsolidationAndRefresh(nsId, latestTurn)
                }
              })
              return
            }

            if (
              type === 'session/compacted' ||
              type === 'thread/compacted' ||
              type === 'compaction/end'
            ) {
              const acc = accMap.get(hostSessionId)
              enqueueSessionWork(hostSessionId, async () => {
                const nsId = await ensureMappedSession(hostSession)
                const meta = await sessionStore.getSessionMeta(nsId)
                const currentTurn = Math.max(acc?.turn ?? 0, meta.turnCount)
                snapshotManager.invalidate(nsId, 'post_compaction')
                pressureGuard.noteCompacted(nsId, currentTurn)
                await sessionStore.advanceLastFlushedTurn(nsId, currentTurn)
                await warmStandingSnapshot({
                  sessionId: nsId,
                  projectSlug: meta.projectSlug,
                  preset: meta.preset,
                })
              })
              return
            }

            if (type === 'session/disposed' || type === 'session/archived') {
              handleSessionLifecycleEnd(hostSession, type === 'session/archived')
              return
            }

            const ensureAcc = (): TurnAcc => {
              const existing = accMap.get(hostSessionId)
              if (existing !== undefined) return existing
              const fresh: TurnAcc = {
                userParts: [],
                assistantParts: [],
                actions: [],
                synthetic: false,
                turn: 0,
              }
              accMap.set(hostSessionId, fresh)
              return fresh
            }

            if (type === 'user/message') {
              const rawText = extractPlainMessageText(readField(event, 'data'))
              const synthetic = isSyntheticHarnessMessage(rawText)
              const purified = redactSecrets(stripHarnessRuntimeBlocks(rawText))
              const acc = ensureAcc()
              if (synthetic) {
                acc.synthetic = true
                if (purified.length > 0) acc.userParts.push(purified)
                return
              }
              if (purified.length > 0) acc.userParts.push(purified)
              enqueueSessionWork(hostSessionId, async () => {
                const nsId = await ensureMappedSession(
                  hostSession,
                  purified.length > 0 ? { firstUserText: purified } : undefined,
                )
                // Upgrade fallback `第 N 场 · MM-DD` title once the first real human utterance arrives
                if (purified.length > 0 && fallbackTitleSessionIds.has(nsId)) {
                  const derived = buildFallbackSessionTitle({ firstUserText: purified })
                  if (!derived.isFallback) {
                    await sessionStore.updateSessionTitle(nsId, derived.title)
                    fallbackTitleSessionIds.delete(nsId)
                  }
                }
              })
              return
            }
            if (type === 'assistant/message') {
              const rawText = extractPlainMessageText(readField(event, 'data'))
              const purified = redactSecrets(stripHarnessRuntimeBlocks(rawText))
              if (purified.length > 0) {
                const acc = ensureAcc()
                if (!acc.assistantParts.includes(purified)) {
                  acc.assistantParts.push(purified)
                }
              }
              return
            }
            if (type === 'tool/call' || type === 'tool/end') {
              const data = readField(event, 'data')
              const toolName = readStr(data, 'name') ?? readStr(data, 'toolName')
              if (
                toolName !== undefined &&
                !toolName.startsWith('narrative_') &&
                toolName !== 'memory_recall'
              ) {
                const acc = ensureAcc()
                if (!acc.actions.includes(toolName)) acc.actions.push(toolName)
              }
              return
            }
            if (type === 'turn/end') {
              const acc = accMap.get(hostSessionId)
              if (acc === undefined || acc.userParts.length === 0) return
              const eventTurn = readNum(readField(event, 'data'), 'turn')
              const nextTurn = eventTurn ?? acc.turn + 1
              acc.turn = nextTurn
              const userText = acc.userParts.join('\n')
              const assistantText = acc.assistantParts.join('\n\n')
              const actions = [...acc.actions]
              const isSynthetic = acc.synthetic
              acc.userParts = []
              acc.assistantParts = []
              acc.actions = []
              acc.synthetic = false

              const tokenMeter = ctx.get('tokenMeter') as TokenMeterLike | undefined

              enqueueSessionWork(hostSessionId, async () => {
                const nsId = await ensureMappedSession(
                  hostSession,
                  !isSynthetic && userText.length > 0 ? { firstUserText: userText } : undefined,
                )
                const [metaBefore, existingTurnsBefore] = await Promise.all([
                  sessionStore.getSessionMeta(nsId),
                  sessionStore.listTurns(nsId, { includeTombstones: true, includeSynthetic: true }),
                ])
                const lastRecordedTurn = existingTurnsBefore[existingTurnsBefore.length - 1]?.turn ?? 0
                const resolvedTurn =
                  eventTurn !== undefined
                    ? eventTurn
                    : Math.max(nextTurn, lastRecordedTurn + 1, metaBefore.turnCount + 1)
                acc.turn = Math.max(acc.turn, resolvedTurn)
                pressureGuard.hydrateLastFlushedTurn(nsId, metaBefore.lastFlushedTurn)
                if (!isSynthetic) {
                  pressureGuard.recordTurnText(nsId, `${userText}\n${assistantText}`)
                }
                await sessionStore.appendTurn(nsId, {
                  turnId: `turn-${String(resolvedTurn)}`,
                  turn: resolvedTurn,
                  userText,
                  assistantText,
                  ...(actions.length > 0 ? { actions } : {}),
                  ...(isSynthetic ? { synthetic: true } : {}),
                })

                const [meta, localTurns] = await Promise.all([
                  sessionStore.getSessionMeta(nsId),
                  sessionStore.listTurns(nsId),
                ])

                // Phase 2.8 P0-1: Unified fork-safe local turn counts (no systemPrompt KV Cache churn!)
                const unpromotedTurnCount =
                  meta.promotedThroughTurn > 0
                    ? localTurns.filter((t) => t.turn > meta.promotedThroughTurn).length
                    : localTurns.length
                const turnsSinceLastFlushCount =
                  meta.lastFlushedTurn > 0
                    ? localTurns.filter((t) => t.turn > meta.lastFlushedTurn).length
                    : localTurns.length

                // P0-2 & P0-1: Pressure (>=0.78) OR Turn-rhythm (>=12 authentic local unpromoted turns)
                // Note: In-session automatic consolidation preserves prefix KV Cache (does not churn systemPrompt mid-chat)
                await pressureGuard.runIfDue(
                  nsId,
                  resolvedTurn,
                  tokenMeter,
                  hostSession,
                  async () => {
                    await runConsolidationAndRefresh(nsId, resolvedTurn, false)
                  },
                  {
                    promotedThroughTurn: meta.promotedThroughTurn,
                    persistedLastFlushedTurn: meta.lastFlushedTurn,
                    unpromotedTurnCount,
                    turnsSinceLastFlushCount,
                  },
                )

                // P0-2: Reset idle consolidation timer (15 min default)
                if (!isSynthetic) {
                  scheduleIdleConsolidation(hostSessionId, nsId)
                }
              })
            }
          } catch (error) {
            ctx.logger?.warn(
              'dsh-narrative-memory: session/event listener failed: %s',
              formatErrorDetail(error),
            )
          }
        }) as (...args: never[]) => unknown,
      )
      // Gracefully bind optional top-level session lifecycle events if host emits them
      for (const lifecycleEvent of ['session/disposed', 'session/archived'] as const) {
        try {
          ctx.on(
            lifecycleEvent,
            ((hostSession: unknown) => {
              handleSessionLifecycleEnd(hostSession, lifecycleEvent === 'session/archived')
            }) as (...args: never[]) => unknown,
          )
        } catch {
          /* optional host lifecycle event */
        }
      }
      capabilities.sessionEvents = true
    } catch (error) {
      ctx.logger?.warn(
        'dsh-narrative-memory: failed to bind session/event: %s',
        formatErrorDetail(error),
      )
    }
  }

  // 4. Background non-blocking LLM probe
  void llmAdapter
    .init()
    .then(() => {
      capabilities.llmAvailable = llmAdapter.available
    })
    .catch(() => {
      capabilities.llmAvailable = false
    })

  return {
    paths,
    sessionStore,
    climateStore,
    globalStore,
    claimsStore,
    consolidator,
    snapshotManager,
    pressureGuard,
    toolHandlers,
    llmAdapter,
    hostSessionMap,
    capabilities,
    ensureMappedSession,
    getStandingSectionText,
    warmStandingSnapshot,
  }
}

export * from './redact.js'
export * from './llm-adapter.js'
export * from './pressure-flush.js'
export * from './tools.js'
export * from './host-session-map.js'
