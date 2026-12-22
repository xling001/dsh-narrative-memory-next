/**
 * NarrativeEngine — the single portable, zero-host-dependency facade (`src/core/engine.ts`).
 * Any host adapter (DSH plugin, future MCP server, CLI) talks ONLY to this facade.
 */

import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DigestRunner } from './digest.js'
import {
  DreamConfirmService,
  type DreamConfirmResult,
  type DreamDeleteResult,
  type DreamDismissResult,
} from './dream-confirm.js'
import { DreamRunner, type DreamRunResult } from './dream-runner.js'
import { DreamStage1Runner } from './dream-stage1.js'
import { DreamStore, dreamRecordFingerprint } from './dream-store.js'
import { extractSealedSnippets, FolioStore, getOpenNotes } from './folio-store.js'
import { readTextIfExists, writeFileAtomic } from './fs-atomic.js'
import { buildGardenGraph } from './graph.js'
import { LivingDocStore } from './living-doc.js'
import { MemoryStore } from './memory-store.js'
import { createVaultPaths, resolveVaultRoot, trackForPreset, type VaultPaths } from './paths.js'
import {
  buildMemoryNeighborhood,
  createStandingSnapshotManager,
  estimateTokens,
  rankMemoriesBm25,
  renderBorrowedFolio,
  renderRecallCatalog,
  renderRecallPayload,
  renderSingleMemoryFull,
  smartRecallExcerpt,
  visibleTracksForRecall,
  type StandingSnapshotEntry,
  type StandingSnapshotManager,
} from './recall.js'
import type {
  DigestResult,
  DreamEcho,
  DreamRecord,
  DreamTombstone,
  GardenGraphSnapshot,
  JournalEntry,
  LlmClient,
  MemoryKind,
  MemoryNeighborhood,
  MemoryRecord,
  MemoryTrack,
  NarrativeStyle,
  ScenePreset,
  SessionFolio,
  SessionNoteEntry,
  StyleReadResult,
} from './types.js'
import {
  resolveRuntimeSettings,
  writeRuntimeSettings,
  type RuntimeSettings,
  type RuntimeSettingsOverrides,
  type RuntimeSettingsSnapshot,
  type RuntimeSettingsWriteInput,
} from './settings.js'
import { detectSealedLeak, readNarrativeStyle, writeNarrativeStyle } from './voice.js'

const VAULT_README = `# NarrativeVault · 叙事与花园记忆库

这是一座纯本地 Markdown 记忆库，可直接用 Obsidian 打开与手改：

- \`Us.md\` —— 「我们」：底盘由你亲手维护，近况在陪伴会话里轻声更新。
- \`Horizon.md\` —— 「视界」：工作常驻底盘（你写）与本季主线（模型写）。
- \`Portrait.md\` —— 「画像」：跨工作区的协作姿态观察。
- \`Workspaces/\` —— 工作区气候：每个工作区一页（这里的坑 / 你的节奏 / 我的语气）。
- \`Sessions/\` —— 会话本：每场会话一页，包含此刻在场、第一现场与页边交织批注。
- \`Memories/Work/\` 与 \`Memories/Companion/\` —— 双轨隔离的决定、现场、手记、习惯与织线。
- \`.narrative/\` —— 机器底稿、风格配置、整代备份与物理封存区（Obsidian 默认隐藏，磁盘透明可查）。
`

/**
 * A session becomes a shelf book only once it bears a trace of real use:
 * a written live page, a first-hand scene, a user annotation, a completed digest,
 * or at least one memory item attributed to it. Sealed sessions always remain as tombstones.
 */
export function sessionQualifiesForShelf(folio: SessionFolio, memoryCount: number): boolean {
  if (folio.meta.status === 'sealed') return true
  if (folio.page.now.trim().length > 0) return true
  if (folio.scenes.length > 0 || folio.meta.sceneCount > 0) return true
  if (folio.notes.length > 0) return true
  if (folio.meta.promotedThroughTurn > 0) return true
  return memoryCount > 0
}

function valueReferencesSealedSession(
  value: unknown,
  sealedSessionIds: ReadonlySet<string>,
  depth = 0,
): boolean {
  if (depth > 4) return false
  if (typeof value === 'string') return sealedSessionIds.has(value)
  if (Array.isArray(value)) {
    return value.some((item) => valueReferencesSealedSession(item, sealedSessionIds, depth + 1))
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((item) =>
      valueReferencesSealedSession(item, sealedSessionIds, depth + 1),
    )
  }
  return false
}

export interface EngineOptions {
  readonly vaultPath: string
  readonly standingBudgetTokens?: number
  readonly recallBudgetTokens?: number
  readonly turnRhythmInterval?: number
  readonly idleConsolidationMs?: number
  readonly workRecallIncludeCompanion?: boolean
  readonly turnsRetentionDays?: number
  readonly dreamEnabled?: boolean
  readonly dreamIntervalMs?: number
  readonly dreamCandidateLimit?: number
  readonly backgroundModel?: string
}

export class NarrativeEngine {
  readonly paths: VaultPaths
  readonly folioStore: FolioStore
  readonly livingDocs: LivingDocStore
  readonly memoryStore: MemoryStore
  readonly digestRunner: DigestRunner
  readonly dreamStore: DreamStore
  readonly dreamStage1Runner: DreamStage1Runner
  readonly dreamRunner: DreamRunner
  readonly dreamConfirm: DreamConfirmService
  readonly snapshotManager: StandingSnapshotManager
  private readonly pluginSettings: RuntimeSettingsOverrides
  private sealedSnippetsCache: readonly string[] | null = null

  constructor(options: EngineOptions) {
    this.paths = createVaultPaths(resolveVaultRoot(options.vaultPath))
    this.folioStore = new FolioStore(this.paths)
    this.livingDocs = new LivingDocStore(this.paths)
    this.memoryStore = new MemoryStore(this.paths)
    this.digestRunner = new DigestRunner(
      this.paths,
      this.folioStore,
      this.livingDocs,
      this.memoryStore,
    )
    this.dreamStore = new DreamStore(this.paths)
    this.dreamStage1Runner = new DreamStage1Runner(
      this.paths,
      this.dreamStore,
      this.memoryStore,
      this.folioStore,
      this.livingDocs,
    )
    this.dreamRunner = new DreamRunner(
      this.paths,
      this.dreamStore,
      this.dreamStage1Runner,
      this.memoryStore,
      this.folioStore,
      this.livingDocs,
    )
    this.dreamConfirm = new DreamConfirmService(
      this.paths,
      this.dreamStore,
      this.memoryStore,
      this.folioStore,
      this.livingDocs,
    )
    this.snapshotManager = createStandingSnapshotManager()
    this.pluginSettings = {
      ...(options.standingBudgetTokens === undefined ? {} : { standingBudgetTokens: options.standingBudgetTokens }),
      ...(options.recallBudgetTokens === undefined ? {} : { recallBudgetTokens: options.recallBudgetTokens }),
      ...(options.turnRhythmInterval === undefined ? {} : { turnRhythmInterval: options.turnRhythmInterval }),
      ...(options.idleConsolidationMs === undefined ? {} : { idleConsolidationMs: options.idleConsolidationMs }),
      ...(options.turnsRetentionDays === undefined ? {} : { turnsRetentionDays: options.turnsRetentionDays }),
      ...(options.workRecallIncludeCompanion === undefined
        ? {}
        : { workRecallIncludeCompanion: options.workRecallIncludeCompanion }),
      ...(options.dreamEnabled === undefined ? {} : { dreamEnabled: options.dreamEnabled }),
      ...(options.dreamIntervalMs === undefined ? {} : { dreamIntervalMs: options.dreamIntervalMs }),
      ...(options.dreamCandidateLimit === undefined
        ? {}
        : { dreamCandidateLimit: options.dreamCandidateLimit }),
      ...(options.backgroundModel === undefined ? {} : { backgroundModel: options.backgroundModel }),
    }
  }

  getRuntimeSettings(): Promise<RuntimeSettingsSnapshot> {
    return resolveRuntimeSettings(this.paths, this.pluginSettings)
  }

  async getEffectiveSettings(): Promise<RuntimeSettings> {
    return (await this.getRuntimeSettings()).effective
  }

  async updateRuntimeSettings(input: RuntimeSettingsWriteInput): Promise<RuntimeSettingsSnapshot> {
    await writeRuntimeSettings(this.paths, input)
    return this.getRuntimeSettings()
  }

  async ensureInitialized(now: Date = new Date()): Promise<void> {
    await mkdir(this.paths.root, { recursive: true })
    await mkdir(this.paths.backstageDir(), { recursive: true })
    if ((await readTextIfExists(this.paths.readmeFile())) === null) {
      await writeFileAtomic(this.paths.readmeFile(), VAULT_README)
    }
    const { style } = await this.readStyle()
    await this.livingDocs.ensureUs(style.userReferenceLabel, now)
  }

  readStyle(): Promise<StyleReadResult> {
    return readNarrativeStyle(this.paths)
  }

  writeStyle(
    style: NarrativeStyle,
    options?: { backupAndResetCorrupted?: boolean; now?: Date },
  ): Promise<NarrativeStyle> {
    return writeNarrativeStyle(this.paths, style, options)
  }

  async getSealedSnippets(extra?: readonly string[]): Promise<readonly string[]> {
    if (this.sealedSnippetsCache === null) {
      const collected = new Set<string>()
      try {
        const dir = this.paths.sealedDir()
        const entries = await readdir(dir, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith('.json')) continue
          try {
            const rawText = await readTextIfExists(join(dir, entry.name))
            if (rawText === null) continue
            const raw = JSON.parse(rawText) as Record<string, unknown> | null
            if (raw === null || typeof raw !== 'object') continue
            if (Array.isArray(raw['snippets'])) {
              for (const s of raw['snippets']) {
                if (typeof s === 'string' && s.trim().length >= 4) collected.add(s.trim())
              }
              continue
            }
            // Fallback for older sealed files without precomputed `snippets`
            const fallbackTexts: string[] = []
            if (typeof raw['originalTitle'] === 'string') fallbackTexts.push(raw['originalTitle'])
            if (Array.isArray(raw['turns'])) {
              for (const t of raw['turns'] as Array<Record<string, unknown>>) {
                if (typeof t?.['userText'] === 'string') fallbackTexts.push(t['userText'])
                if (typeof t?.['assistantText'] === 'string') fallbackTexts.push(t['assistantText'])
              }
            }
            if (Array.isArray(raw['scenes'])) {
              for (const s of raw['scenes'] as Array<Record<string, unknown>>) {
                if (typeof s?.['body'] === 'string') fallbackTexts.push(s['body'])
                if (typeof s?.['quote'] === 'string') fallbackTexts.push(s['quote'])
              }
            }
            if (Array.isArray(raw['notes'])) {
              for (const n of raw['notes'] as Array<Record<string, unknown>>) {
                if (typeof n?.['text'] === 'string') fallbackTexts.push(n['text'])
                if (Array.isArray(n?.['replies'])) {
                  for (const r of n['replies']) {
                    if (typeof r === 'string') fallbackTexts.push(r)
                  }
                }
              }
            }
            for (const s of extractSealedSnippets(fallbackTexts)) collected.add(s)
          } catch {
            // Skip unreadable sealed entry without blocking vault operations
          }
        }
      } catch {
        // .narrative/sealed does not exist yet
      }
      this.sealedSnippetsCache = [...collected]
    }

    if (extra === undefined || extra.length === 0) return this.sealedSnippetsCache
    if (this.sealedSnippetsCache.length === 0) return extra
    return [...new Set([...this.sealedSnippetsCache, ...extra])]
  }

  async getStandingSnapshot(
    sessionId: string,
    options?: { sealedSnippets?: readonly string[]; now?: Date },
  ): Promise<StandingSnapshotEntry> {
    const folio = await this.folioStore.readFolio(sessionId)
    if (folio === null) throw new Error(`Session not found: "${sessionId}"`)
    const [{ style }, effective] = await Promise.all([this.readStyle(), this.getEffectiveSettings()])
    const isWork = folio.meta.track === 'work'

    const [us, horizon, portrait, climate, pinned, sealedSnippets] = await Promise.all([
      this.livingDocs.readUs(),
      isWork ? this.livingDocs.readHorizon() : Promise.resolve(null),
      isWork ? this.livingDocs.readPortrait() : Promise.resolve(null),
      isWork && folio.meta.workspace !== 'unknown'
        ? this.livingDocs.readWorkspaceClimate(folio.meta.workspace, style.userReferenceLabel)
        : Promise.resolve(null),
      this.memoryStore.listPinned(isWork ? ['work'] : ['work', 'companion']),
      this.getSealedSnippets(options?.sealedSnippets),
    ])

    const horizonCombined =
      horizon === null
        ? undefined
        : [horizon.standing, horizon.season].filter((s) => s.trim().length > 0).join('\n\n')

    return this.snapshotManager.getSnapshot(sessionId, {
      style,
      track: folio.meta.track,
      preset: folio.meta.preset,
      ...(us === null ? {} : { us: { standing: us.standing, season: us.season } }),
      pinned,
      ...(horizonCombined === undefined || horizonCombined.length === 0 ? {} : { horizon: horizonCombined }),
      climate,
      ...(portrait === null || portrait.body.length === 0 ? {} : { portrait: portrait.body }),
      sessionPage: folio.page,
      budgetTokens: effective.standingBudgetTokens,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
      ...(options?.now === undefined ? {} : { now: options.now }),
    })
  }

  async recall(input: {
    sessionId: string
    query: string
    callerPreset: ScenePreset
    callerTrack?: MemoryTrack
    includeCold?: boolean
    sealedSnippets?: readonly string[]
  }): Promise<{ text: string; includedCount: number; omittedCount: number }> {
    const q = input.query.trim()
    const resolvedTrack: MemoryTrack = input.callerTrack ?? trackForPreset(input.callerPreset)

    // Mode 1: Current session's facts + open interweaving notes
    if (q === 'session:facts') {
      const folio = await this.folioStore.readFolio(input.sessionId)
      if (folio === null) return { text: '未找到当前会话本。', includedCount: 0, omittedCount: 0 }
      const facts = folio.page.facts.trim()
      const open = getOpenNotes(folio.notes)
      const noteBlock =
        open.length > 0
          ? `\n\n【页边交织：她留了 ${String(open.length)} 条未回批注】\n${open.map((n) => `- [${String(n.index)}] ${n.text}${n.target ? ` 〔指向 ${n.target}〕` : ''}`).join('\n')}`
          : ''
      if (facts.length === 0) {
        return { text: `本场暂无更正记录。${noteBlock}`, includedCount: open.length, omittedCount: 0 }
      }
      return {
        text: `【本场更正与核实】\n${facts}${noteBlock}`,
        includedCount: 1 + open.length,
        omittedCount: 0,
      }
    }

    // Mode 2a: Library catalogue listing (`session:list` or `session:list <workspace/filter>`)
    if (q === 'session:list' || q.startsWith('session:list ')) {
      const filterText = q.slice('session:list'.length).trim().toLowerCase()
      const sessions = await this.folioStore.listSessions()
      const visible = sessions.filter((m) => {
        if (m.status === 'sealed') return false
        if (resolvedTrack !== 'companion' && m.track === 'companion') return false
        if (filterText.length > 0) {
          const hay = `${m.workspace} ${m.title} ${m.id}`.toLowerCase()
          if (!hay.includes(filterText)) return false
        }
        return true
      })
      const top = visible.slice(0, 10)
      if (top.length === 0) {
        return {
          text: filterText.length > 0 ? `未找到匹配「${filterText}」的历史会话目录。` : '当前暂无可借阅的历史会话。',
          includedCount: 0,
          omittedCount: 0,
        }
      }
      const lines = top.map((m) => {
        const date = m.dateStamp.length === 8
          ? `${m.dateStamp.slice(0, 4)}-${m.dateStamp.slice(4, 6)}-${m.dateStamp.slice(6, 8)}`
          : m.updatedAt.slice(0, 10)
        const trackTag = m.track === 'companion' ? '陪伴' : '工作'
        const currentMark = m.id === input.sessionId ? '（本场）' : ''
        return `- ${m.id}｜${m.title}${currentMark}｜${date}｜${m.workspace}｜${trackTag}｜${String(m.turnCount)}轮`
      })
      return {
        text: `【历史会话目录（最近 ${String(top.length)} 场，用 session:<nsId> 可只读借阅）】\n${lines.join('\n')}`,
        includedCount: top.length,
        omittedCount: Math.max(0, visible.length - top.length),
      }
    }

    // Mode 2b: Cross-session read-only folio borrowing (`session:ns-...`)
    if (q.startsWith('session:')) {
      const targetId = q.slice('session:'.length).trim()
      const targetFolio = await this.folioStore.readFolio(targetId)
      if (targetFolio === null || targetFolio.meta.status === 'sealed') {
        return { text: `未找到可借阅的历史会话 "${targetId}"。`, includedCount: 0, omittedCount: 0 }
      }
      // Track isolation: work sessions never borrow companion sessions' first-hand folios
      if (resolvedTrack !== 'companion' && targetFolio.meta.track === 'companion') {
        return { text: `未找到可借阅的历史会话 "${targetId}"。`, includedCount: 0, omittedCount: 0 }
      }
      return {
        text: renderBorrowedFolio(targetFolio, getOpenNotes(targetFolio.notes)),
        includedCount: 1,
        omittedCount: 0,
      }
    }

    // Mode 2c: Lossless single-memory full lookup (`id:<memoryId>`)
    if (q.startsWith('id:')) {
      const targetId = q.slice('id:'.length).trim()
      const [allMemories, sessions, sealedSnippets, effective] = await Promise.all([
        this.memoryStore.listMemories(),
        this.folioStore.listSessions(),
        this.getSealedSnippets(input.sealedSnippets),
        this.getEffectiveSettings(),
      ])
      const visibleTracks = visibleTracksForRecall(resolvedTrack, effective.workRecallIncludeCompanion)
      const target = allMemories.find((m) => m.id === targetId && visibleTracks.has(m.track))
      if (target === undefined) {
        return { text: `未找到可直取的记忆条目 "${targetId}"。`, includedCount: 0, omittedCount: 0 }
      }
      const notesBySession = new Map<string, readonly SessionNoteEntry[]>()
      for (const meta of sessions.slice(0, 30)) {
        const notes = await this.folioStore.readNotes(meta.id)
        if (notes.length > 0) notesBySession.set(meta.id, notes)
      }
      const hood = buildMemoryNeighborhood(target, allMemories, notesBySession)
      const text = renderSingleMemoryFull(target, hood, sealedSnippets)
      await this.memoryStore.touchRecalled([target.id]).catch(() => undefined)
      return { text, includedCount: 1, omittedCount: 0 }
    }

    // Mode 3: Zero-model BM25 + 1-hop hard-edge recall
    const [allMemories, sessions, sealedSnippets, effective] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
      this.getSealedSnippets(input.sealedSnippets),
      this.getEffectiveSettings(),
    ])
    const notesBySession = new Map<string, readonly SessionNoteEntry[]>()
    for (const meta of sessions.slice(0, 30)) {
      const notes = await this.folioStore.readNotes(meta.id)
      if (notes.length > 0) notesBySession.set(meta.id, notes)
    }

    const hits = rankMemoriesBm25({
      query: q,
      allMemories,
      callerPreset: input.callerPreset,
      callerTrack: resolvedTrack,
      ...(input.includeCold === undefined ? {} : { includeCold: input.includeCold }),
      workRecallIncludeCompanion: effective.workRecallIncludeCompanion,
      sessionNotesBySession: notesBySession,
    })
    if (hits.length === 0) {
      const catalog = renderRecallCatalog({
        memories: allMemories,
        visibleTracks: visibleTracksForRecall(resolvedTrack, effective.workRecallIncludeCompanion),
        ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
      })
      return { text: catalog.text, includedCount: catalog.includedCount, omittedCount: catalog.omittedCount }
    }
    const payload = renderRecallPayload({
      hits,
      budgetTokens: effective.recallBudgetTokens,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    await this.memoryStore.touchRecalled(payload.includedIds).catch(() => undefined)
    return payload
  }

  /**
   * Read-only recall sandbox preview for the UI (`02 全库` 模拟召回):
   * runs the exact zero-LLM BM25 + 1-hop scorer without mutating `recallCount` or any file.
   */
  async previewRecall(input: {
    query: string
    track: MemoryTrack
    includeCold?: boolean
  }): Promise<{
    query: string
    track: MemoryTrack
    totalTokens: number
    budgetTokens: number
    includedCount: number
    omittedCount: number
    hits: readonly {
      id: string
      kind: MemoryKind
      title: string
      track: MemoryTrack
      status: string
      score: number
      excerpt: string
      included: boolean
      edges: readonly { relation: string; label: string; excerpt: string }[]
    }[]
  }> {
    const q = input.query.trim()
    const [allMemories, sessions, sealedSnippets, effective] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
      this.getSealedSnippets(),
      this.getEffectiveSettings(),
    ])
    if (q.length === 0) {
      return {
        query: '',
        track: input.track,
        totalTokens: 0,
        budgetTokens: effective.recallBudgetTokens,
        includedCount: 0,
        omittedCount: 0,
        hits: [],
      }
    }
    const notesBySession = new Map<string, readonly SessionNoteEntry[]>()
    for (const meta of sessions.slice(0, 30)) {
      const notes = await this.folioStore.readNotes(meta.id)
      if (notes.length > 0) notesBySession.set(meta.id, notes)
    }
    const hits = rankMemoriesBm25({
      query: q,
      allMemories,
      callerPreset: input.track === 'companion' ? 'companion' : 'general',
      callerTrack: input.track,
      ...(input.includeCold === undefined ? {} : { includeCold: input.includeCold }),
      workRecallIncludeCompanion: effective.workRecallIncludeCompanion,
      sessionNotesBySession: notesBySession,
    })
    const payload = renderRecallPayload({
      hits,
      budgetTokens: effective.recallBudgetTokens,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    const includedSet = new Set(payload.includedIds)
    return {
      query: q,
      track: input.track,
      totalTokens: hits.length > 0 ? estimateTokens(payload.text) : 0,
      budgetTokens: effective.recallBudgetTokens,
      includedCount: payload.includedCount,
      omittedCount: payload.omittedCount,
      hits: hits.map((h) => ({
        id: h.memory.id,
        kind: h.memory.kind,
        title: h.memory.title,
        track: h.memory.track,
        status: h.memory.status,
        score: Number(h.score.toFixed(2)),
        excerpt: smartRecallExcerpt(h.memory.body),
        included: includedSet.has(h.memory.id),
        edges: h.neighborhood.edges
          .filter((e) => e.relation === 'superseded_by' || e.relation === 'supersedes' || e.relation === 'user_note')
          .map((e) => ({ relation: e.relation, label: e.label, excerpt: e.excerpt })),
      })),
    }
  }

  async getMemoryNeighborhood(memoryId: string): Promise<MemoryNeighborhood | null> {
    const all = await this.memoryStore.listMemories()
    const target = all.find((m) => m.id === memoryId)
    if (target === undefined) return null
    const sessions = await this.folioStore.listSessions()
    const notesBySession = new Map<string, readonly SessionNoteEntry[]>()
    for (const meta of sessions.slice(0, 40)) {
      const notes = await this.folioStore.readNotes(meta.id)
      if (notes.length > 0) notesBySession.set(meta.id, notes)
    }
    return buildMemoryNeighborhood(target, all, notesBySession)
  }

  async buildGardenGraph(options?: { includeArchived?: boolean; now?: Date }): Promise<{
    graph: GardenGraphSnapshot
    memories: readonly MemoryRecord[]
  }> {
    const memories = await this.memoryStore.listMemories()
    const graph = buildGardenGraph({
      memories,
      ...(options?.includeArchived === undefined ? {} : { includeArchived: options.includeArchived }),
      ...(options?.now === undefined ? {} : { now: options.now }),
    })
    return { graph, memories }
  }

  async setMemoryArchived(memoryId: string, archived: boolean, reason?: string, now: Date = new Date()): Promise<MemoryRecord | null> {
    const updated = await this.memoryStore.setArchived(memoryId, archived, now)
    if (updated === null) return null
    await this.livingDocs.appendJournal({
      target: 'memory',
      targetId: updated.id,
      actor: 'human',
      reason: reason ?? (archived ? '编辑式代谢：将陈旧条目沉入冷库' : '从冷库重新唤醒记忆'),
      diffSummary: archived ? `将《${updated.title}》沉入冷库` : `将《${updated.title}》从冷库唤醒`,
      now,
    })
    return updated
  }

  async linkMemories(sourceId: string, targetId: string, now: Date = new Date()): Promise<{
    source: MemoryRecord
    target: MemoryRecord
  }> {
    const res = await this.memoryStore.linkMemories(sourceId, targetId, now)
    await this.livingDocs.appendJournal({
      target: 'memory',
      targetId: res.source.id,
      actor: 'human',
      reason: '在谱系图谱中手动牵线关联',
      diffSummary: `将《${res.source.title}》与《${res.target.title}》连为人工关联线`,
      now,
    })
    return res
  }

  async unlinkMemories(sourceId: string, targetId: string, now: Date = new Date()): Promise<boolean> {
    const changed = await this.memoryStore.unlinkMemories(sourceId, targetId, now)
    if (changed) {
      await this.livingDocs.appendJournal({
        target: 'memory',
        targetId: sourceId,
        actor: 'human',
        reason: '在谱系图谱中解除手动关联线',
        diffSummary: `解除 ${sourceId} 与 ${targetId} 之间的人工关联线`,
        now,
      })
    }
    return changed
  }

  async digestSession(input: {
    sessionId: string
    llm: LlmClient
    force?: boolean
    signal?: AbortSignal
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<DigestResult> {
    const [sealedSnippets, effective] = await Promise.all([
      this.getSealedSnippets(input.sealedSnippets),
      this.getEffectiveSettings(),
    ])
    const result = await this.digestRunner.digestSession({
      ...input,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
      turnsRetentionDays: effective.turnsRetentionDays,
    })
    if (!result.skipped) {
      this.snapshotManager.invalidate(input.sessionId, 'post_consolidation')
    }
    return result
  }

  /**
   * Manual dream run facade: stage 1 housekeeping + one bounded LLM call.
   * Never exposed as a model tool; only the human HTTP route / `07 梦` button calls this.
   */
  async runDream(input: {
    readonly track: MemoryTrack
    readonly llm: LlmClient
    readonly signal?: AbortSignal
    readonly now?: Date
    readonly runId?: string
    readonly maxCandidates?: number
  }): Promise<DreamRunResult> {
    const [sealedSnippets, effective] = await Promise.all([
      this.getSealedSnippets(),
      this.getEffectiveSettings(),
    ])
    return this.dreamRunner.run({
      track: input.track,
      llm: input.llm,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(input.now === undefined ? {} : { now: input.now }),
      ...(input.runId === undefined ? {} : { runId: input.runId }),
      maxCandidates: input.maxCandidates ?? effective.dreamCandidateLimit,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
  }

  async confirmDream(input: {
    readonly dreamId: string
    readonly targetKind?: MemoryKind
    readonly mergeSources?: boolean
    readonly now?: Date
  }): Promise<DreamConfirmResult> {
    const sealedSnippets = await this.getSealedSnippets()
    return this.dreamConfirm.confirm({
      dreamId: input.dreamId,
      ...(input.targetKind === undefined ? {} : { targetKind: input.targetKind }),
      ...(input.mergeSources === undefined ? {} : { mergeSources: input.mergeSources }),
      ...(input.now === undefined ? {} : { now: input.now }),
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
  }

  dismissDream(dreamId: string, now?: Date): Promise<DreamDismissResult> {
    return this.dreamConfirm.dismiss(dreamId, now)
  }

  deleteDream(dreamId: string, now?: Date): Promise<DreamDeleteResult> {
    return this.dreamConfirm.deleteDream(dreamId, now)
  }

  removeDreamTombstone(tombstoneId: string, now?: Date): Promise<DreamTombstone | null> {
    return this.dreamConfirm.removeTombstone(tombstoneId, now)
  }

  /**
   * Human-facing dream board projection:
   * hides cards whose source sessions or evidence-memory origin sessions were sealed
   * after the card was written, or whose text matches a sealed excerpt.
   */
  async listDreamCards(options?: {
    readonly track?: MemoryTrack
  }): Promise<{ dreams: DreamRecord[]; warnings: string[] }> {
    const [dreamsRes, sessions, memories, sealedSnippets] = await Promise.all([
      this.dreamStore.listDreams(options?.track === undefined ? undefined : { tracks: [options.track] }),
      this.folioStore.listSessions(),
      this.memoryStore.listMemories(),
      this.getSealedSnippets(),
    ])
    const sealedSessionIds = new Set(
      sessions.filter((session) => session.status === 'sealed').map((session) => session.id),
    )
    const memoryById = new Map(memories.map((memory) => [memory.id, memory]))
    const dreams = dreamsRes.dreams.filter((dream) => {
      if (dream.sourceSessionIds.some((id) => sealedSessionIds.has(id))) return false
      if (
        dream.evidenceMemoryIds.some((id) => {
          const memory = memoryById.get(id)
          return memory !== undefined && sealedSessionIds.has(memory.originSessionId)
        })
      ) {
        return false
      }
      if (detectSealedLeak(dream.title, sealedSnippets) !== null) return false
      if (detectSealedLeak(dream.body, sealedSnippets) !== null) return false
      if (
        dream.suggestedText !== undefined &&
        detectSealedLeak(dream.suggestedText, sealedSnippets) !== null
      ) {
        return false
      }
      return true
    })
    return { dreams, warnings: [...dreamsRes.warnings] }
  }

  /**
   * Human-facing tombstone projection: seals hide tombstones whose source sessions
   * were sealed later or whose title matches a sealed excerpt.
   */
  async listDreamTombstones(options?: {
    readonly track?: MemoryTrack
  }): Promise<{ entries: DreamTombstone[]; warnings: string[] }> {
    const [tombstoneRes, sessions, sealedSnippets] = await Promise.all([
      this.dreamStore.readTombstones(),
      this.folioStore.listSessions(),
      this.getSealedSnippets(),
    ])
    const sealedSessionIds = new Set(
      sessions.filter((session) => session.status === 'sealed').map((session) => session.id),
    )
    const entries = tombstoneRes.entries.filter((entry) => {
      if (options?.track !== undefined && entry.track !== options.track) return false
      if (entry.sourceSessionIds.some((id) => sealedSessionIds.has(id))) return false
      if (detectSealedLeak(entry.title, sealedSnippets) !== null) return false
      return true
    })
    return { entries, warnings: [...tombstoneRes.warnings] }
  }

  /**
   * Read-only dream echo for one session book:
   * active, non-stale, same-track cards whose source sessions are all still usable.
   * Never copied into the session, never counted as session memories.
   */
  async getDreamEcho(sessionId: string): Promise<DreamEcho[]> {
    const folio = await this.folioStore.readFolio(sessionId)
    if (folio === null || folio.meta.status === 'sealed') return []
    const track = folio.meta.track
    const [{ dreams }, sessions, memories, sealedSnippets] = await Promise.all([
      this.dreamStore.listDreams({ tracks: [track], status: 'active' }),
      this.folioStore.listSessions(),
      this.memoryStore.listMemories(),
      this.getSealedSnippets(),
    ])
    const sessionById = new Map(sessions.map((session) => [session.id, session]))
    const memoryById = new Map(memories.map((memory) => [memory.id, memory]))
    const current = sessionById.get(sessionId)
    if (current === undefined || current.track !== track || current.status === 'sealed') return []

    const echoes: DreamEcho[] = []
    for (const dream of dreams) {
      if (dream.status !== 'active' || dream.staleEvidence === true) continue
      if (!dream.sourceSessionIds.includes(sessionId)) continue
      const sourcesUsable = dream.sourceSessionIds.every((sourceId) => {
        const session = sessionById.get(sourceId)
        return session !== undefined && session.track === track && session.status !== 'sealed'
      })
      if (!sourcesUsable) continue
      const evidenceOriginsUsable = dream.evidenceMemoryIds.every((evidenceId) => {
        const memory = memoryById.get(evidenceId)
        if (memory === undefined) return true
        const origin = sessionById.get(memory.originSessionId)
        return origin === undefined || origin.status !== 'sealed'
      })
      if (!evidenceOriginsUsable) continue
      if (
        detectSealedLeak(dream.title, sealedSnippets) !== null ||
        detectSealedLeak(dream.body, sealedSnippets) !== null
      ) {
        continue
      }
      echoes.push({
        id: dream.id,
        kind: dream.kind,
        title: dream.title,
        body: dream.body.length > 160 ? `${dream.body.slice(0, 159)}…` : dream.body,
        sourceMemoryIds: [...dream.evidenceMemoryIds],
        sourceSessionIds: [...dream.sourceSessionIds],
        createdAt: dream.createdAt,
        confidenceHash: dreamRecordFingerprint(dream),
      })
    }
    echoes.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    return echoes
  }

  /**
   * Read-only unified ledger for humans (`07 梦` and `/journal`):
   * newest first, seal events and anything referencing a sealed session are omitted.
   */
  async listLedgerEntries(options?: { limit?: number }): Promise<JournalEntry[]> {
    const entries = await this.livingDocs.listJournalEntries()
    const [sessions, memories] = await Promise.all([
      this.folioStore.listSessions(),
      this.memoryStore.listMemories(),
    ])
    const sealedSessionIds = new Set(
      sessions.filter((session) => session.status === 'sealed').map((session) => session.id),
    )
    let filtered = entries
    if (sealedSessionIds.size > 0) {
      const memoryById = new Map(memories.map((memory) => [memory.id, memory]))
      filtered = entries.filter((entry) => {
        if (entry.targetId !== undefined && sealedSessionIds.has(entry.targetId)) return false
        if (entry.target === 'memory' && entry.targetId !== undefined) {
          const memory = memoryById.get(entry.targetId)
          if (memory !== undefined && sealedSessionIds.has(memory.originSessionId)) return false
        }
        if (entry.meta !== undefined && valueReferencesSealedSession(entry.meta, sealedSessionIds)) {
          return false
        }
        return true
      })
    }
    if (options?.limit === undefined) return filtered
    const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : 0
    return filtered.slice(0, limit)
  }

  /**
   * Physically remove an unformed session book (no page/scenes/notes/digest and zero linked memories).
   * Refuses any session that already carries real content or memories; use "移出书架" or sealing instead.
   */
  async deleteEmptySession(sessionId: string): Promise<{ deleted: boolean; message: string }> {
    const folio = await this.folioStore.readFolio(sessionId)
    if (folio === null) return { deleted: false, message: `未找到会话本 ${sessionId}` }
    const linked = await this.memoryStore.listMemories({ originSessionId: sessionId })
    if (sessionQualifiesForShelf(folio, linked.length)) {
      throw new Error('该会话已有实质内容或沉淀记忆，拒绝物理删除；请改走「移出书架」或「永久封存」')
    }
    await this.folioStore.deleteSessionFiles(sessionId)
    this.snapshotManager.clear(sessionId)
    return { deleted: true, message: `已物理删除空会话本 ${sessionId}` }
  }

  async deleteSupersededMemory(memoryId: string, reason = '人工彻底删除已作废条目', now: Date = new Date()): Promise<boolean> {
    const removed = await this.memoryStore.deleteSupersededMemory(memoryId, now)
    if (removed === null) return false
    await this.livingDocs.appendJournal({
      target: 'memory',
      targetId: memoryId,
      actor: 'human',
      reason,
      diffSummary: `人工彻底移出已作废条目《${removed.title}》`,
      now,
    })
    return true
  }

  async sealSession(
    sessionId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<{ sealedFile: string; scrubbedSnippets: string[] }> {
    const res = await this.folioStore.sealSession(sessionId, { reason, now })
    await this.livingDocs.appendJournal({
      target: 'seal',
      targetId: sessionId,
      actor: 'human',
      reason,
      diffSummary: `已将 ${sessionId} 原文物理移入封存区并擦洗前台`,
      now,
    })
    this.sealedSnippetsCache = null
    this.snapshotManager.clear()
    return res
  }
}
