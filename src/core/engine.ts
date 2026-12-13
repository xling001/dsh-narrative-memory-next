/**
 * NarrativeEngine — the single portable, zero-host-dependency facade (`src/core/engine.ts`).
 * Any host adapter (DSH plugin, future MCP server, CLI) talks ONLY to this facade.
 */

import { mkdir } from 'node:fs/promises'
import { DigestRunner } from './digest.js'
import { FolioStore, getOpenNotes } from './folio-store.js'
import { readTextIfExists, writeFileAtomic } from './fs-atomic.js'
import { LivingDocStore } from './living-doc.js'
import { MemoryStore } from './memory-store.js'
import { createVaultPaths, resolveVaultRoot, type VaultPaths } from './paths.js'
import {
  buildMemoryNeighborhood,
  createStandingSnapshotManager,
  rankMemoriesBm25,
  renderBorrowedFolio,
  renderRecallPayload,
  type StandingSnapshotEntry,
  type StandingSnapshotManager,
} from './recall.js'
import type {
  DigestResult,
  LlmClient,
  MemoryNeighborhood,
  NarrativeStyle,
  ScenePreset,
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

  async getStandingSnapshot(
    sessionId: string,
    options?: { sealedSnippets?: readonly string[]; now?: Date },
  ): Promise<StandingSnapshotEntry> {
    const folio = await this.folioStore.readFolio(sessionId)
    if (folio === null) throw new Error(`Session not found: "${sessionId}"`)
    const { style } = await this.readStyle()
    const isWork = folio.meta.track === 'work'

    const [us, horizon, portrait, climate, pinned] = await Promise.all([
      this.livingDocs.readUs(),
      isWork ? this.livingDocs.readHorizon() : Promise.resolve(null),
      isWork ? this.livingDocs.readPortrait() : Promise.resolve(null),
      isWork && folio.meta.workspace !== 'unknown'
        ? this.livingDocs.readWorkspaceClimate(folio.meta.workspace, style.userReferenceLabel)
        : Promise.resolve(null),
      this.memoryStore.listPinned(isWork ? ['work'] : ['work', 'companion']),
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
      ...(options?.sealedSnippets === undefined ? {} : { sealedSnippets: options.sealedSnippets }),
      ...(options?.now === undefined ? {} : { now: options.now }),
    })
  }

  async recall(input: {
    sessionId: string
    query: string
    callerPreset: ScenePreset
    includeCold?: boolean
    sealedSnippets?: readonly string[]
  }): Promise<{ text: string; includedCount: number; omittedCount: number }> {
    const q = input.query.trim()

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

    // Mode 2: Cross-session read-only folio borrowing (`session:ns-...`)
    if (q.startsWith('session:')) {
      const targetId = q.slice('session:'.length).trim()
      const targetFolio = await this.folioStore.readFolio(targetId)
      if (targetFolio === null || targetFolio.meta.status === 'sealed') {
        return { text: `未找到可借阅的历史会话 "${targetId}"。`, includedCount: 0, omittedCount: 0 }
      }
      // Track isolation: work sessions never borrow companion sessions' first-hand folios
      if (input.callerPreset !== 'companion' && targetFolio.meta.track === 'companion') {
        return { text: `未找到可借阅的历史会话 "${targetId}"。`, includedCount: 0, omittedCount: 0 }
      }
      return {
        text: renderBorrowedFolio(targetFolio, getOpenNotes(targetFolio.notes)),
        includedCount: 1,
        omittedCount: 0,
      }
    }

    // Mode 3: Zero-model BM25 + 1-hop hard-edge recall
    const [allMemories, sessions] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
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
      ...(input.includeCold === undefined ? {} : { includeCold: input.includeCold }),
      workRecallIncludeCompanion: this.workRecallIncludeCompanion,
      sessionNotesBySession: notesBySession,
    })
    return renderRecallPayload({
      hits,
      ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
    })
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

  async digestSession(input: {
    sessionId: string
    llm: LlmClient
    signal?: AbortSignal
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<DigestResult> {
    const result = await this.digestRunner.digestSession({
      ...input,
      turnsRetentionDays: this.turnsRetentionDays,
    })
    if (!result.skipped) {
      this.snapshotManager.invalidate(input.sessionId, 'post_consolidation')
    }
    return result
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
    this.snapshotManager.clear(sessionId)
    return res
  }
}
