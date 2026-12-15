/**
 * NarrativeEngine — the single portable, zero-host-dependency facade (`src/core/engine.ts`).
 * Any host adapter (DSH plugin, future MCP server, CLI) talks ONLY to this facade.
 */

import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DigestRunner } from './digest.js'
import { extractSealedSnippets, FolioStore, getOpenNotes } from './folio-store.js'
import { readTextIfExists, writeFileAtomic } from './fs-atomic.js'
import { buildGardenGraph } from './graph.js'
import { LivingDocStore } from './living-doc.js'
import { MemoryStore } from './memory-store.js'
import { createVaultPaths, resolveVaultRoot, trackForPreset, type VaultPaths } from './paths.js'
import {
  buildMemoryNeighborhood,
  createStandingSnapshotManager,
  rankMemoriesBm25,
  renderBorrowedFolio,
  renderRecallCatalog,
  renderRecallPayload,
  visibleTracksForRecall,
  type StandingSnapshotEntry,
  type StandingSnapshotManager,
} from './recall.js'
import type {
  DigestResult,
  GardenGraphSnapshot,
  LlmClient,
  MemoryNeighborhood,
  MemoryRecord,
  MemoryTrack,
  NarrativeStyle,
  ScenePreset,
  SessionFolio,
  SessionNoteEntry,
  StyleReadResult,
} from './types.js'
import { readNarrativeStyle, writeNarrativeStyle } from './voice.js'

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

export interface EngineOptions {
  readonly vaultPath: string
  readonly workRecallIncludeCompanion?: boolean
  readonly turnsRetentionDays?: number
}

export class NarrativeEngine {
  readonly paths: VaultPaths
  readonly folioStore: FolioStore
  readonly livingDocs: LivingDocStore
  readonly memoryStore: MemoryStore
  readonly digestRunner: DigestRunner
  readonly snapshotManager: StandingSnapshotManager
  private readonly workRecallIncludeCompanion: boolean
  private readonly turnsRetentionDays: number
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
    this.snapshotManager = createStandingSnapshotManager()
    this.workRecallIncludeCompanion = options.workRecallIncludeCompanion ?? false
    this.turnsRetentionDays = options.turnsRetentionDays ?? 30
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
    const { style } = await this.readStyle()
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

    // Mode 3: Zero-model BM25 + 1-hop hard-edge recall
    const [allMemories, sessions, sealedSnippets] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
      this.getSealedSnippets(input.sealedSnippets),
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
      workRecallIncludeCompanion: this.workRecallIncludeCompanion,
      sessionNotesBySession: notesBySession,
    })
    if (hits.length === 0) {
      const catalog = renderRecallCatalog({
        memories: allMemories,
        visibleTracks: visibleTracksForRecall(resolvedTrack, this.workRecallIncludeCompanion),
        ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
      })
      return { text: catalog.text, includedCount: catalog.includedCount, omittedCount: catalog.omittedCount }
    }
    const payload = renderRecallPayload({
      hits,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    await this.memoryStore.touchRecalled(payload.includedIds).catch(() => undefined)
    return payload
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
    const sealedSnippets = await this.getSealedSnippets(input.sealedSnippets)
    const result = await this.digestRunner.digestSession({
      ...input,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
      turnsRetentionDays: this.turnsRetentionDays,
    })
    if (!result.skipped) {
      this.snapshotManager.invalidate(input.sessionId, 'post_consolidation')
    }
    return result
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
