/**
 * Unified Living-Document Store (`src/core/living-doc.ts`):
 * Drives ALL four standing / dual-pane Markdown files (`Us.md`, `Horizon.md`,
 * `Portrait.md`, and `Workspaces/<slug>.md`) with ONE shared implementation of:
 *  - Immutable English comment anchors (survive human heading edits)
 *  - Human-only standing protection (model cannot overwrite human standing)
 *  - Model hard length gate (over-limit refuses rewrite, previous version stays)
 *  - Full-generation `.narrative/history/` backups (20 generations per target)
 *  - `.narrative/journal.jsonl` audit log + external Obsidian human edit diff detection
 */

import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { readTextIfExists, writeFileAtomic } from './fs-atomic.js'
import {
  formatAnchoredSection,
  parseFrontmatterDoc,
  readAnchorSection,
  readFmNumber,
  readFmString,
  replaceAnchorSection,
  serializeFrontmatterDoc,
} from './markdown.js'
import {
  formatTimestampCompact,
  generateShortId,
  toSafeWorkspaceSlug,
  type VaultPaths,
} from './paths.js'
import type {
  HorizonDoc,
  JournalEntry,
  LivingDocTarget,
  PortraitDoc,
  UsDoc,
  WorkspaceClimateDoc,
  WriteActor,
} from './types.js'
import { lintCandidate } from './voice.js'

export const MAX_HISTORY_GENERATIONS = 20

const ANCHORS = {
  usStanding: 'narrative:us-standing',
  usSeason: 'narrative:us-season',
  horizonStanding: 'narrative:horizon-standing',
  horizonSeason: 'narrative:horizon-season',
  climatePitfalls: 'narrative:climate-pitfalls',
  climateRhythm: 'narrative:climate-rhythm',
  climateTone: 'narrative:climate-tone',
} as const

export function defaultUsStanding(label = '她'): string {
  const who = label.trim() || '她'
  return [
    `这是我和${who}共有的底盘：工作时干脆利落、拿证据说话；闲聊陪伴时放慢节奏、留住体温。`,
    `这里只由${who}亲手改写，我每次醒来都会先看这一页。`,
  ].join('\n')
}

/** Compact paragraph-level diff summary for journal & human-edit awareness. */
export function summarizeParagraphDiff(previousText: string, nextText: string): string {
  const prev = previousText
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
  const next = nextText
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)

  const prevSet = new Set(prev)
  const nextSet = new Set(next)
  const lines: string[] = []
  for (const p of prev) {
    if (!nextSet.has(p)) lines.push(`− ${p}`)
  }
  for (const p of next) {
    if (!prevSet.has(p)) lines.push(`+ ${p}`)
  }
  return lines.length > 0 ? lines.join('\n') : '（措辞微调，段落无增减）'
}

export interface LivingDocsSnapshot {
  readonly usRaw: string | null
  readonly horizonRaw: string | null
  readonly portraitRaw: string | null
  readonly journalRaw: string | null
  readonly historyFilesBefore: ReadonlySet<string>
}

export class LivingDocStore {
  constructor(private readonly paths: VaultPaths) {}

  // ── History & Journal ──────────────────────────────────────────────────────

  async listHistorySnapshots(target?: LivingDocTarget): Promise<string[]> {
    try {
      const names = await readdir(this.paths.historyDir())
      const filtered = names.filter((n) => {
        if (!n.endsWith('.md') || n.startsWith('.')) return false
        if (target === undefined) return true
        return n.startsWith(`${target}-`)
      })
      return filtered.sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  async readHistorySnapshot(name: string): Promise<string | null> {
    if (basename(name) !== name || !name.endsWith('.md')) return null
    const existing = await this.listHistorySnapshots()
    if (!existing.includes(name)) return null
    return readTextIfExists(join(this.paths.historyDir(), name))
  }

  private async backupBeforeOverwrite(
    target: LivingDocTarget,
    previousRaw: string | null,
    now: Date,
    workspaceSlug?: string,
  ): Promise<string | undefined> {
    if (previousRaw === null || previousRaw.trim().length === 0) return undefined
    const stamp = `${formatTimestampCompact(now)}-${generateShortId(4)}`
    const dest = this.paths.historySnapshotFile(target, stamp, workspaceSlug)
    await writeFileAtomic(dest, previousRaw)

    // Prune oldest snapshots beyond MAX_HISTORY_GENERATIONS for this prefix
    const prefix =
      target === 'climate' && workspaceSlug !== undefined
        ? `climate-${toSafeWorkspaceSlug(workspaceSlug)}-`
        : `${target}-`
    const all = await this.listHistorySnapshots()
    const matching = all.filter((n) => n.startsWith(prefix)).sort()
    while (matching.length > MAX_HISTORY_GENERATIONS) {
      const oldest = matching.shift()
      if (oldest !== undefined) {
        try {
          await unlink(join(this.paths.historyDir(), oldest))
        } catch {
          // ignore
        }
      }
    }
    return basename(dest)
  }

  async appendJournal(input: {
    target: JournalEntry['target']
    targetId?: string
    actor: WriteActor
    reason: string
    diffSummary: string
    historyFile?: string
    runType?: JournalEntry['runType']
    event?: string
    track?: JournalEntry['track']
    meta?: Readonly<Record<string, unknown>>
    now?: Date
  }): Promise<JournalEntry> {
    const now = input.now ?? new Date()
    const entry: JournalEntry = {
      id: `jrn-${formatTimestampCompact(now).slice(0, 8)}-${generateShortId(6)}`,
      target: input.target,
      ...(input.targetId === undefined ? {} : { targetId: input.targetId }),
      actor: input.actor,
      timestamp: now.toISOString(),
      reason: input.reason,
      diffSummary: input.diffSummary,
      ...(input.historyFile === undefined ? {} : { historyFile: input.historyFile }),
      ...(input.runType === undefined ? {} : { runType: input.runType }),
      ...(input.event === undefined ? {} : { event: input.event }),
      ...(input.track === undefined ? {} : { track: input.track }),
      ...(input.meta === undefined ? {} : { meta: input.meta }),
    }
    const file = this.paths.journalFile()
    await mkdir(this.paths.backstageDir(), { recursive: true })
    await appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8')
    return entry
  }

  async listJournal(target?: JournalEntry['target']): Promise<JournalEntry[]> {
    const raw = await readTextIfExists(this.paths.journalFile())
    if (raw === null) return []
    const entries: JournalEntry[] = []
    for (const line of raw.split('\n')) {
      const trimmed = line.trim()
      if (trimmed.length === 0) continue
      try {
        const parsed = JSON.parse(trimmed) as JournalEntry
        if (target === undefined || parsed.target === target) entries.push(parsed)
      } catch {
        // tolerate corrupt trailing line
      }
    }
    return entries
  }

  /**
   * Unified read-only ledger view across living docs, memory, digest and dream events:
   * newest first (timestamp desc, later-appended first on ties), corrupt lines and
   * unknown targets/fields tolerated, and `seal` events are never exposed.
   */
  async listJournalEntries(options?: { limit?: number }): Promise<JournalEntry[]> {
    const raw = await readTextIfExists(this.paths.journalFile())
    if (raw === null) return []
    const indexed: { entry: JournalEntry; index: number }[] = []
    const lines = raw.split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      const trimmed = lines[index]!.trim()
      if (trimmed.length === 0) continue
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue
        const entry = parsed as JournalEntry
        if (typeof entry.target !== 'string' || typeof entry.timestamp !== 'string') continue
        if (entry.target === 'seal') continue
        indexed.push({ entry, index })
      } catch {
        // tolerate corrupt lines
      }
    }
    indexed.sort(
      (a, b) => b.entry.timestamp.localeCompare(a.entry.timestamp) || b.index - a.index,
    )
    const entries = indexed.map((item) => item.entry)
    if (options?.limit === undefined) return entries
    const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : 0
    return entries.slice(0, limit)
  }

  async getLatestHumanEditDiff(target: LivingDocTarget): Promise<JournalEntry | null> {
    const entries = await this.listJournal(target)
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]!
      if (entry.actor === 'human') return entry
      if (entry.actor === 'model') return null
    }
    return null
  }

  private baselineFile(target: 'us' | 'horizon' | 'portrait'): string {
    return join(this.paths.historyDir(), `.baseline-${target}.md`)
  }

  private async recordBaseline(target: 'us' | 'horizon' | 'portrait', raw: string): Promise<void> {
    await writeFileAtomic(this.baselineFile(target), raw)
  }

  private extractComparableProse(target: 'us' | 'horizon' | 'portrait', raw: string): string {
    if (target === 'horizon') {
      const { standing, season } = this.parseHorizonRaw(raw)
      return [standing.trim(), season.trim()].filter((s) => s.length > 0).join('\n\n')
    }
    const { body } = parseFrontmatterDoc(raw)
    if (target === 'us') {
      const st = readAnchorSection(body, ANCHORS.usStanding)
      const se = readAnchorSection(body, ANCHORS.usSeason)
      if (st !== null || se !== null) {
        return [(st ?? '').trim(), (se ?? '').trim()].filter((s) => s.length > 0).join('\n\n')
      }
    }
    return body.trim()
  }

  /**
   * Detect and record direct Obsidian / external editor modifications on `Horizon.md`,
   * `Us.md`, or `Portrait.md` so the next consolidation sees the human diff and
   * preserves a generational backup before the edit.
   */
  async syncExternalHumanEdit(
    target: 'us' | 'horizon' | 'portrait',
    now: Date = new Date(),
  ): Promise<JournalEntry | null> {
    const filePath =
      target === 'horizon'
        ? this.paths.horizonFile()
        : target === 'us'
          ? this.paths.usFile()
          : this.paths.portraitFile()
    const currentRaw = await readTextIfExists(filePath)
    if (currentRaw === null) return null

    const baselineRaw = await readTextIfExists(this.baselineFile(target))
    if (baselineRaw === null) {
      await this.recordBaseline(target, currentRaw)
      return null
    }

    const prevProse = this.extractComparableProse(target, baselineRaw)
    const nextProse = this.extractComparableProse(target, currentRaw)
    if (prevProse === nextProse) return null

    const historyFile = await this.backupBeforeOverwrite(target, baselineRaw, now)
    const parsed = parseFrontmatterDoc(currentRaw)
    const nextVersion = readFmNumber(parsed.frontmatter, 'version', 1) + 1
    const stampedRaw = serializeFrontmatterDoc(
      {
        ...parsed.frontmatter,
        last_edited_by: 'human',
        updatedAt: now.toISOString(),
        ...(target === 'horizon' ? { consecutiveNoChangeCount: 0 } : {}),
        version: nextVersion,
      },
      parsed.body,
    )
    await writeFileAtomic(filePath, stampedRaw)
    await this.recordBaseline(target, stampedRaw)

    return this.appendJournal({
      target,
      actor: 'human',
      reason: '在外部编辑器（Obsidian）直接手改',
      diffSummary: summarizeParagraphDiff(prevProse, nextProse),
      ...(historyFile === undefined ? {} : { historyFile }),
      now,
    })
  }

  // ── Transaction Snapshots for Digest Rollback ──────────────────────────────

  async takeSnapshot(): Promise<LivingDocsSnapshot> {
    const [usRaw, horizonRaw, portraitRaw, journalRaw, historyNames] = await Promise.all([
      readTextIfExists(this.paths.usFile()),
      readTextIfExists(this.paths.horizonFile()),
      readTextIfExists(this.paths.portraitFile()),
      readTextIfExists(this.paths.journalFile()),
      this.listHistorySnapshots(),
    ])
    return {
      usRaw,
      horizonRaw,
      portraitRaw,
      journalRaw,
      historyFilesBefore: new Set(historyNames),
    }
  }

  async restoreSnapshot(snap: LivingDocsSnapshot): Promise<void> {
    const restoreFile = async (filePath: string, raw: string | null): Promise<void> => {
      if (raw === null) {
        try {
          await unlink(filePath)
        } catch {
          // ENOENT ok
        }
      } else {
        await writeFileAtomic(filePath, raw)
      }
    }
    await restoreFile(this.paths.usFile(), snap.usRaw)
    await restoreFile(this.paths.horizonFile(), snap.horizonRaw)
    await restoreFile(this.paths.portraitFile(), snap.portraitRaw)
    await restoreFile(this.paths.journalFile(), snap.journalRaw)
    await restoreFile(this.baselineFile('us'), snap.usRaw)
    await restoreFile(this.baselineFile('horizon'), snap.horizonRaw)
    await restoreFile(this.baselineFile('portrait'), snap.portraitRaw)

    const currentHistory = await this.listHistorySnapshots()
    for (const name of currentHistory) {
      if (!snap.historyFilesBefore.has(name)) {
        try {
          await unlink(join(this.paths.historyDir(), name))
        } catch {
          // ignore
        }
      }
    }
  }

  // ── Us.md（「我们」：底盘仅人写 + 近况陪伴轨模型写） ───────────────────────

  async ensureUs(userReferenceLabel = '她', now: Date = new Date()): Promise<boolean> {
    const existing = await readTextIfExists(this.paths.usFile())
    if (existing !== null) return false
    const body = [
      formatAnchoredSection('## 我们', ANCHORS.usStanding, defaultUsStanding(userReferenceLabel)),
      '',
      formatAnchoredSection('## 近况', ANCHORS.usSeason, ''),
    ].join('\n')
    const raw = serializeFrontmatterDoc(
      { last_edited_by: 'system', updatedAt: now.toISOString(), version: 1 },
      body,
    )
    await writeFileAtomic(this.paths.usFile(), raw)
    await this.recordBaseline('us', raw)
    return true
  }

  async readUs(): Promise<UsDoc | null> {
    const raw = await readTextIfExists(this.paths.usFile())
    if (raw === null) return null
    const { frontmatter, body } = parseFrontmatterDoc(raw)
    return {
      standing: readAnchorSection(body, ANCHORS.usStanding) ?? '',
      season: readAnchorSection(body, ANCHORS.usSeason) ?? '',
      updatedAt: readFmString(frontmatter, 'updatedAt', ''),
      lastEditedBy: readFmString(frontmatter, 'last_edited_by', 'human') as WriteActor,
      version: readFmNumber(frontmatter, 'version', 1),
    }
  }

  /** Human-only write to `Us.md` standing base (no `actor` parameter by design). */
  async writeUsStanding(input: {
    standing: string
    reason?: string
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<UsDoc> {
    const now = input.now ?? new Date()
    const check = lintCandidate({
      target: 'us',
      body: input.standing,
      isHumanEdit: true,
      ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
    })
    if (!check.passed) throw new Error(check.errors.join('；'))

    const prevRaw = await readTextIfExists(this.paths.usFile())
    const prev = await this.readUs()
    const season = prev?.season ?? ''
    const version = (prev?.version ?? 0) + 1
    const nextStanding = input.standing.trim()

    const nextBody =
      prevRaw !== null && readAnchorSection(prevRaw, ANCHORS.usStanding) !== null
        ? replaceAnchorSection(parseFrontmatterDoc(prevRaw).body, ANCHORS.usStanding, nextStanding)
        : [
            formatAnchoredSection('## 我们', ANCHORS.usStanding, nextStanding),
            '',
            formatAnchoredSection('## 近况', ANCHORS.usSeason, season),
          ].join('\n')

    const historyFile = await this.backupBeforeOverwrite('us', prevRaw, now)
    const prevFm = prevRaw !== null ? parseFrontmatterDoc(prevRaw).frontmatter : {}
    const nextUsStandingRaw = serializeFrontmatterDoc(
      { ...prevFm, last_edited_by: 'human', updatedAt: now.toISOString(), version },
      nextBody,
    )
    await writeFileAtomic(this.paths.usFile(), nextUsStandingRaw)
    await this.recordBaseline('us', nextUsStandingRaw)
    await this.appendJournal({
      target: 'us',
      actor: 'human',
      reason: input.reason?.trim() || '更新「我们」关系底盘',
      diffSummary: summarizeParagraphDiff(prev?.standing ?? '', nextStanding),
      ...(historyFile === undefined ? {} : { historyFile }),
      now,
    })
    return { standing: nextStanding, season, updatedAt: now.toISOString(), lastEditedBy: 'human', version }
  }

  /** Write to `Us.md` recent season (enforces ≤120 char limit; never touches standing). */
  async writeUsSeason(input: {
    season: string
    reason: string
    /** Defaults to 'model'; 'human' is used by a human-confirmed dream revision. */
    actor?: WriteActor
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<UsDoc> {
    const now = input.now ?? new Date()
    const actor = input.actor ?? 'model'
    const check = lintCandidate({
      target: 'us',
      body: input.season,
      isHumanEdit: actor === 'human',
      ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
    })
    if (!check.passed) throw new Error(check.errors.join('；'))

    const prevRaw = await readTextIfExists(this.paths.usFile())
    const prev = await this.readUs()
    const standing = prev?.standing ?? defaultUsStanding()
    const version = (prev?.version ?? 0) + 1
    const nextSeason = input.season.trim()

    const nextBody =
      prevRaw !== null && readAnchorSection(prevRaw, ANCHORS.usSeason) !== null
        ? replaceAnchorSection(parseFrontmatterDoc(prevRaw).body, ANCHORS.usSeason, nextSeason)
        : [
            formatAnchoredSection('## 我们', ANCHORS.usStanding, standing),
            '',
            formatAnchoredSection('## 近况', ANCHORS.usSeason, nextSeason),
          ].join('\n')

    const historyFile = await this.backupBeforeOverwrite('us', prevRaw, now)
    const prevFm = prevRaw !== null ? parseFrontmatterDoc(prevRaw).frontmatter : {}
    const nextUsSeasonRaw = serializeFrontmatterDoc(
      { ...prevFm, last_edited_by: actor, updatedAt: now.toISOString(), version },
      nextBody,
    )
    await writeFileAtomic(this.paths.usFile(), nextUsSeasonRaw)
    await this.recordBaseline('us', nextUsSeasonRaw)
    await this.appendJournal({
      target: 'us',
      actor,
      reason: input.reason,
      diffSummary: summarizeParagraphDiff(prev?.season ?? '', nextSeason),
      ...(historyFile === undefined ? {} : { historyFile }),
      now,
    })
    return { standing, season: nextSeason, updatedAt: now.toISOString(), lastEditedBy: actor, version }
  }

  // ── Horizon.md（「视界」：底盘仅人写 + 本季主线工作轨模型写） ──────────────

  /** Parse standing & season prose from a raw Horizon markdown string (used for clean snapshot diffs). */
  parseHorizonRaw(raw: string): { standing: string; season: string } {
    const { body } = parseFrontmatterDoc(raw)
    const standing = readAnchorSection(body, ANCHORS.horizonStanding) ?? ''
    const seasonAnchor = readAnchorSection(body, ANCHORS.horizonSeason)
    return { standing, season: seasonAnchor ?? body.trim() }
  }

  async readHorizon(): Promise<HorizonDoc | null> {
    const raw = await readTextIfExists(this.paths.horizonFile())
    if (raw === null) return null
    const { frontmatter } = parseFrontmatterDoc(raw)
    const { standing, season } = this.parseHorizonRaw(raw)
    return {
      standing,
      season,
      updatedAt: readFmString(frontmatter, 'updatedAt', ''),
      lastEditedBy: readFmString(frontmatter, 'last_edited_by', 'model') as WriteActor,
      consecutiveNoChangeCount: readFmNumber(frontmatter, 'consecutiveNoChangeCount', 0),
      version: readFmNumber(frontmatter, 'version', 1),
    }
  }

  async writeHorizon(input: {
    actor: WriteActor
    standing?: string
    season?: string
    reason: string
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<HorizonDoc> {
    if (input.actor === 'model' && input.standing !== undefined) {
      throw new Error('Horizon 常驻底盘仅人类可改，模型严禁写入 standing')
    }
    const now = input.now ?? new Date()
    const isHuman = input.actor === 'human'
    if (input.season !== undefined) {
      const check = lintCandidate({
        target: 'horizon',
        body: input.season,
        isHumanEdit: isHuman,
        ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
      })
      if (!check.passed) throw new Error(check.errors.join('；'))
    }
    if (input.standing !== undefined) {
      const check = lintCandidate({
        target: 'horizon',
        body: input.standing,
        isHumanEdit: true,
        ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
      })
      if (!check.passed) throw new Error(check.errors.join('；'))
    }

    const prevRaw = await readTextIfExists(this.paths.horizonFile())
    const prev = await this.readHorizon()
    const nextStanding = input.standing !== undefined ? input.standing.trim() : (prev?.standing ?? '')
    const nextSeason = input.season !== undefined ? input.season.trim() : (prev?.season ?? '')
    const version = (prev?.version ?? 0) + 1

    let nextBody: string
    if (
      prevRaw !== null &&
      readAnchorSection(prevRaw, ANCHORS.horizonStanding) !== null &&
      readAnchorSection(prevRaw, ANCHORS.horizonSeason) !== null
    ) {
      let body = parseFrontmatterDoc(prevRaw).body
      if (input.standing !== undefined) body = replaceAnchorSection(body, ANCHORS.horizonStanding, nextStanding)
      if (input.season !== undefined) body = replaceAnchorSection(body, ANCHORS.horizonSeason, nextSeason)
      nextBody = body
    } else {
      nextBody = [
        formatAnchoredSection('## 常驻底盘', ANCHORS.horizonStanding, nextStanding),
        '',
        formatAnchoredSection('## 本季主线', ANCHORS.horizonSeason, nextSeason),
      ].join('\n')
    }

    const historyFile = await this.backupBeforeOverwrite('horizon', prevRaw, now)
    const prevFm = prevRaw !== null ? parseFrontmatterDoc(prevRaw).frontmatter : {}
    const nextHorizonRaw = serializeFrontmatterDoc(
      {
        ...prevFm,
        last_edited_by: input.actor,
        updatedAt: now.toISOString(),
        consecutiveNoChangeCount: 0,
        version,
      },
      nextBody,
    )
    await writeFileAtomic(this.paths.horizonFile(), nextHorizonRaw)
    await this.recordBaseline('horizon', nextHorizonRaw)

    const diffParts: string[] = []
    if (input.standing !== undefined) {
      diffParts.push(summarizeParagraphDiff(prev?.standing ?? '', nextStanding))
    }
    if (input.season !== undefined) {
      diffParts.push(summarizeParagraphDiff(prev?.season ?? '', nextSeason))
    }
    await this.appendJournal({
      target: 'horizon',
      actor: input.actor,
      reason: input.reason,
      diffSummary: diffParts.join('\n') || '（无文本变动）',
      ...(historyFile === undefined ? {} : { historyFile }),
      now,
    })

    return {
      standing: nextStanding,
      season: nextSeason,
      updatedAt: now.toISOString(),
      lastEditedBy: input.actor,
      consecutiveNoChangeCount: 0,
      version,
    }
  }

  async recordHorizonNoChange(now: Date = new Date()): Promise<HorizonDoc | null> {
    const raw = await readTextIfExists(this.paths.horizonFile())
    if (raw === null) return null
    const parsed = parseFrontmatterDoc(raw)
    const doc = await this.readHorizon()
    if (doc === null) return null
    const nextCount = doc.consecutiveNoChangeCount + 1
    const noChangeRaw = serializeFrontmatterDoc(
      {
        ...parsed.frontmatter,
        consecutiveNoChangeCount: nextCount,
        updatedAt: now.toISOString(),
      },
      parsed.body,
    )
    await writeFileAtomic(this.paths.horizonFile(), noChangeRaw)
    await this.recordBaseline('horizon', noChangeRaw)
    return { ...doc, consecutiveNoChangeCount: nextCount, updatedAt: now.toISOString() }
  }

  // ── Portrait.md（「画像」：跨工作区协作姿态） ──────────────────────────────

  async readPortrait(): Promise<PortraitDoc | null> {
    const raw = await readTextIfExists(this.paths.portraitFile())
    if (raw === null) return null
    const { frontmatter, body } = parseFrontmatterDoc(raw)
    return {
      body: body.trim(),
      updatedAt: readFmString(frontmatter, 'updatedAt', ''),
      lastEditedBy: readFmString(frontmatter, 'last_edited_by', 'model') as WriteActor,
      version: readFmNumber(frontmatter, 'version', 1),
    }
  }

  /** Human-confirmed dream revisions may exceed the model-only checks through `isHumanEdit`, so the caller must still run `validateDreamRevisionText` first. */
  async writePortrait(input: {
    actor: WriteActor
    body: string
    reason: string
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<PortraitDoc> {
    const now = input.now ?? new Date()
    const check = lintCandidate({
      target: 'portrait',
      body: input.body,
      isHumanEdit: input.actor === 'human',
      ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
    })
    if (!check.passed) throw new Error(check.errors.join('；'))

    const prevRaw = await readTextIfExists(this.paths.portraitFile())
    const prev = await this.readPortrait()
    const version = (prev?.version ?? 0) + 1
    const nextBody = input.body.trim()
    const historyFile = await this.backupBeforeOverwrite('portrait', prevRaw, now)
    const prevFm = prevRaw !== null ? parseFrontmatterDoc(prevRaw).frontmatter : {}

    const nextPortraitRaw = serializeFrontmatterDoc(
      { ...prevFm, last_edited_by: input.actor, updatedAt: now.toISOString(), version },
      nextBody,
    )
    await writeFileAtomic(this.paths.portraitFile(), nextPortraitRaw)
    await this.recordBaseline('portrait', nextPortraitRaw)
    await this.appendJournal({
      target: 'portrait',
      actor: input.actor,
      reason: input.reason,
      diffSummary: summarizeParagraphDiff(prev?.body ?? '', nextBody),
      ...(historyFile === undefined ? {} : { historyFile }),
      now,
    })
    return { body: nextBody, updatedAt: now.toISOString(), lastEditedBy: input.actor, version }
  }

  // ── Workspaces/<slug>.md（工作区气候：人写唯一入口） ───────────────────────

  async readWorkspaceClimate(workspace: string, defaultLabel = '她'): Promise<WorkspaceClimateDoc | null> {
    const slug = toSafeWorkspaceSlug(workspace)
    const raw = await readTextIfExists(this.paths.workspaceClimateFile(slug))
    if (raw === null) return null
    const { frontmatter, body } = parseFrontmatterDoc(raw)
    return {
      workspace: slug,
      pitfalls: readAnchorSection(body, ANCHORS.climatePitfalls) ?? '',
      rhythm: readAnchorSection(body, ANCHORS.climateRhythm) ?? '',
      tone: readAnchorSection(body, ANCHORS.climateTone) ?? '',
      userReferenceLabel: readFmString(frontmatter, 'userReferenceLabel', defaultLabel),
      updatedAt: readFmString(frontmatter, 'updatedAt', ''),
      lastEditedBy: readFmString(frontmatter, 'last_edited_by', 'human') as WriteActor,
      version: readFmNumber(frontmatter, 'version', 1),
    }
  }

  async ensureWorkspaceClimate(workspace: string, userReferenceLabel = '她', now: Date = new Date()): Promise<boolean> {
    const slug = toSafeWorkspaceSlug(workspace)
    if (slug === 'unknown') return false
    const file = this.paths.workspaceClimateFile(slug)
    if ((await readTextIfExists(file)) !== null) return false
    const label = userReferenceLabel.trim() || '她'
    const body = [
      formatAnchoredSection('## 这里的坑', ANCHORS.climatePitfalls, ''),
      '',
      formatAnchoredSection(`## ${label}的节奏`, ANCHORS.climateRhythm, ''),
      '',
      formatAnchoredSection('## 我的语气', ANCHORS.climateTone, ''),
    ].join('\n')
    await writeFileAtomic(
      file,
      serializeFrontmatterDoc(
        { workspace: slug, userReferenceLabel: label, last_edited_by: 'system', updatedAt: now.toISOString(), version: 1 },
        body,
      ),
    )
    return true
  }

  async writeWorkspaceClimate(input: {
    workspace: string
    pitfalls: string
    rhythm: string
    tone: string
    userReferenceLabel?: string
    reason?: string
    sealedSnippets?: readonly string[]
    now?: Date
  }): Promise<WorkspaceClimateDoc> {
    const slug = toSafeWorkspaceSlug(input.workspace)
    const now = input.now ?? new Date()
    const combined = `${input.pitfalls}\n${input.rhythm}\n${input.tone}`
    const check = lintCandidate({
      target: 'climate',
      body: combined,
      isHumanEdit: true,
      ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
    })
    if (!check.passed) throw new Error(check.errors.join('；'))

    const file = this.paths.workspaceClimateFile(slug)
    const prevRaw = await readTextIfExists(file)
    const prev = await this.readWorkspaceClimate(slug)
    const label = input.userReferenceLabel?.trim() || prev?.userReferenceLabel || '她'
    const version = (prev?.version ?? 0) + 1
    const pitfalls = input.pitfalls.trim()
    const rhythm = input.rhythm.trim()
    const tone = input.tone.trim()

    let nextBody: string
    if (
      prevRaw !== null &&
      readAnchorSection(prevRaw, ANCHORS.climatePitfalls) !== null &&
      readAnchorSection(prevRaw, ANCHORS.climateRhythm) !== null &&
      readAnchorSection(prevRaw, ANCHORS.climateTone) !== null
    ) {
      let body = parseFrontmatterDoc(prevRaw).body
      body = replaceAnchorSection(body, ANCHORS.climatePitfalls, pitfalls)
      body = replaceAnchorSection(body, ANCHORS.climateRhythm, rhythm)
      body = replaceAnchorSection(body, ANCHORS.climateTone, tone)
      nextBody = body
    } else {
      nextBody = [
        formatAnchoredSection('## 这里的坑', ANCHORS.climatePitfalls, pitfalls),
        '',
        formatAnchoredSection(`## ${label}的节奏`, ANCHORS.climateRhythm, rhythm),
        '',
        formatAnchoredSection('## 我的语气', ANCHORS.climateTone, tone),
      ].join('\n')
    }

    const historyFile = await this.backupBeforeOverwrite('climate', prevRaw, now, slug)
    const prevFm = prevRaw !== null ? parseFrontmatterDoc(prevRaw).frontmatter : {}
    await writeFileAtomic(
      file,
      serializeFrontmatterDoc(
        { ...prevFm, workspace: slug, userReferenceLabel: label, last_edited_by: 'human', updatedAt: now.toISOString(), version },
        nextBody,
      ),
    )
    const prevSummary = prev === null ? '' : `${prev.pitfalls}\n\n${prev.rhythm}\n\n${prev.tone}`
    await this.appendJournal({
      target: 'climate',
      targetId: slug,
      actor: 'human',
      reason: input.reason?.trim() || `更新工作区 ${slug} 气候`,
      diffSummary: summarizeParagraphDiff(prevSummary, `${pitfalls}\n\n${rhythm}\n\n${tone}`),
      ...(historyFile === undefined ? {} : { historyFile }),
      now,
    })
    return {
      workspace: slug,
      pitfalls,
      rhythm,
      tone,
      userReferenceLabel: label,
      updatedAt: now.toISOString(),
      lastEditedBy: 'human',
      version,
    }
  }

  async listWorkspaceSlugs(): Promise<string[]> {
    try {
      const files = await readdir(this.paths.workspacesDir())
      return files
        .filter((f) => f.endsWith('.md'))
        .map((f) => f.slice(0, -3))
        .sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }
}
