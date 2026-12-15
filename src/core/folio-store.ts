/**
 * Single-Page Session Folio Store (`src/core/folio-store.ts`):
 * Stores each session's foreground diary in ONE clean Obsidian-readable file
 * (`Sessions/YYYY-MM/ns-YYYYMMDD-shortId.md`) with five immutable comment anchors:
 *   - `now` / `facts` / `open` (session page)
 *   - `scenes` (first-hand moments)
 *   - `notes` (interweaving marginalia: `- her note 〔指向 target〕` + `  → model reply`)
 *
 * Raw zero-LLM turns live backstage in `.narrative/raw-turns/ns-….jsonl`
 * (retained for `turnsRetentionDays`, cited turns archived to `.narrative/evidence/`).
 */

import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { readTextIfExists, redactSecrets, writeFileAtomic, writeJsonAtomic } from './fs-atomic.js'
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
  formatDateStamp,
  formatSessionId,
  generateShortId,
  monthBucketFromDateStamp,
  parseSessionId,
  toSafeWorkspaceSlug,
  trackForPreset,
  type VaultPaths,
} from './paths.js'
import type {
  ArchivedEvidence,
  MemoryTrack,
  RawTurn,
  ScenePreset,
  SessionFolio,
  SessionMeta,
  SessionNoteEntry,
  SessionPageSections,
  SessionScene,
  SessionStatus,
} from './types.js'
import { doesQuoteMatchText, lintCandidate, type OriginVerifier } from './voice.js'

const MAX_RAW_USER_CHARS = 2400
const MAX_RAW_ASSISTANT_CHARS = 800
const DEFAULT_TURNS_RETENTION_DAYS = 30

const FOLIO_ANCHORS = {
  now: 'narrative:now',
  facts: 'narrative:facts',
  open: 'narrative:open',
  scenes: 'narrative:scenes',
  notes: 'narrative:notes',
} as const

const HARNESS_BLOCK_RE =
  /<(?:system-reminder|system_instruction|environment_context|context_summary|tool_result|antml:[\w-]+)[\s\S]*?<\/(?:system-reminder|system_instruction|environment_context|context_summary|tool_result|antml:[\w-]+)>/gi

/** Strip harness injected runtime XML blocks without harming normal conversation. */
export function stripHarnessRuntimeBlocks(text: string): string {
  return text.replace(HARNESS_BLOCK_RE, '').replace(/\n{3,}/g, '\n\n').trim()
}

export function isSyntheticHarnessMessage(rawText: string): boolean {
  const trimmed = rawText.trim()
  if (trimmed.length === 0) return true
  return stripHarnessRuntimeBlocks(trimmed).length === 0
}

/** Cleanly clip raw turn text at a sentence or paragraph boundary. */
export function clipRawText(text: string, maxChars: number): string {
  const clean = redactSecrets(stripHarnessRuntimeBlocks(text))
  if (clean.length <= maxChars) return clean
  const slice = clean.slice(0, maxChars)
  const boundary = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('。'), slice.lastIndexOf('. '))
  const cut = boundary > Math.floor(maxChars * 0.5) ? boundary + 1 : maxChars
  return `${clean.slice(0, cut).trimEnd()}…`
}

// ── Interweaving Notes Parsing & Formatting ──────────────────────────────────

const NOTE_PREFIX = '- '
const REPLY_PREFIX = '  → '
const TARGET_SUFFIX_RE = /\s*(?:〔指向\s*([^〕]+)〕|\[指向\s*([^\]]+)\]|【指向\s*([^】]+)】)\s*$/

export function splitNoteTarget(rawLine: string): { text: string; target?: string } {
  const m = TARGET_SUFFIX_RE.exec(rawLine)
  if (m === null) return { text: rawLine.trim() }
  const target = (m[1] ?? m[2] ?? m[3] ?? '').trim()
  const text = rawLine.slice(0, m.index).trim()
  return target.length > 0 ? { text, target } : { text: rawLine.trim() }
}

export function parseNotesSection(raw: string): SessionNoteEntry[] {
  const entries: SessionNoteEntry[] = []
  let currentLine: string | null = null
  let replies: string[] = []

  const flush = (): void => {
    if (currentLine !== null) {
      const { text, target } = splitNoteTarget(currentLine)
      entries.push({
        index: entries.length,
        text,
        ...(target === undefined ? {} : { target }),
        replies,
      })
    }
    currentLine = null
    replies = []
  }

  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith(NOTE_PREFIX)) {
      flush()
      currentLine = line.slice(NOTE_PREFIX.length).trim()
    } else if (currentLine !== null && line.startsWith(REPLY_PREFIX)) {
      const body = line.slice(REPLY_PREFIX.length).trim()
      if (body.length > 0) replies.push(body)
    }
  }
  flush()
  return entries
}

export function serializeNotesSection(entries: readonly SessionNoteEntry[]): string {
  const blocks: string[] = []
  for (const entry of entries) {
    const cleanText = entry.text.replace(/\s*\n+\s*/g, ' ').trim()
    const head =
      entry.target !== undefined && entry.target.length > 0
        ? `${cleanText} 〔指向 ${entry.target}〕`
        : cleanText
    const lines = [`${NOTE_PREFIX}${head}`]
    for (const r of entry.replies) {
      lines.push(`${REPLY_PREFIX}${r.replace(/\s*\n+\s*/g, ' ')}`)
    }
    blocks.push(lines.join('\n'))
  }
  return blocks.join('\n\n')
}

export function getOpenNotes(entries: readonly SessionNoteEntry[]): SessionNoteEntry[] {
  return entries.filter((e) => e.replies.length === 0)
}

// ── Scenes Parsing & Formatting inside Session Folio ─────────────────────────

function serializeSceneBlock(scene: SessionScene): string {
  const metaParts = [
    `轮次：第 ${String(scene.turn)} 轮`,
    `来源：${scene.provenance}`,
  ]
  if (scene.turnId !== undefined) metaParts.push(`turnId：${scene.turnId}`)
  if (scene.quote !== undefined) {
    metaParts.push(`原话：「${scene.quote.replace(/\n+/g, ' ')}」`)
  }
  if (scene.toolRef !== undefined) metaParts.push(`工具：${scene.toolRef}`)
  if (scene.quoteVerified === true) metaParts.push('已核对')
  return [
    `### ${scene.id} · ${scene.title}`,
    `- ${metaParts.join(' ｜ ')}`,
    scene.body.trim(),
  ].join('\n')
}

function parseScenesSection(raw: string): SessionScene[] {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return []
  const chunks = trimmed.split(/\n(?=###\s+)/)
  const scenes: SessionScene[] = []
  for (const chunk of chunks) {
    const lines = chunk.trim().split('\n')
    const head = lines[0] ?? ''
    const headMatch = /^###\s+([^\s·]+)\s*·\s*(.+)$/.exec(head)
    if (headMatch === null || headMatch[1] === undefined || headMatch[2] === undefined) continue
    const id = headMatch[1].trim()
    const title = headMatch[2].trim()
    const metaLine = lines[1] ?? ''
    const body = lines.slice(metaLine.startsWith('- ') ? 2 : 1).join('\n').trim()

    const turnMatch = /轮次：第\s*(\d+)\s*轮/.exec(metaLine)
    const provMatch = /来源：(original|migrated|derived)/.exec(metaLine)
    const turnIdMatch = /turnId：([^｜\s]+)/.exec(metaLine)
    const quoteMatch = /原话：「([^」]+)」/.exec(metaLine)
    const toolMatch = /工具：([^｜]+)/.exec(metaLine)
    const verified = metaLine.includes('已核对')

    scenes.push({
      id,
      turn: turnMatch !== null ? Number(turnMatch[1]) : 0,
      ...(turnIdMatch?.[1] === undefined ? {} : { turnId: turnIdMatch[1].trim() }),
      title,
      body,
      provenance: (provMatch?.[1] as SessionScene['provenance'] | undefined) ?? 'derived',
      ...(quoteMatch?.[1] === undefined ? {} : { quote: quoteMatch[1] }),
      ...(verified ? { quoteVerified: true } : {}),
      ...(toolMatch?.[1] === undefined ? {} : { toolRef: toolMatch[1].trim() }),
      createdAt: '',
    })
  }
  return scenes
}

// ── Folio Serialization Helpers ──────────────────────────────────────────────

function renderNewFolioBody(sections: Partial<SessionPageSections>, scenesRaw = '', notesRaw = ''): string {
  return [
    formatAnchoredSection('## 此刻在场', FOLIO_ANCHORS.now, sections.now ?? ''),
    '',
    formatAnchoredSection('## 本场更正与核实', FOLIO_ANCHORS.facts, sections.facts ?? ''),
    '',
    formatAnchoredSection('## 本场未完', FOLIO_ANCHORS.open, sections.open ?? ''),
    '',
    formatAnchoredSection('## 第一现场', FOLIO_ANCHORS.scenes, scenesRaw),
    '',
    formatAnchoredSection('## 页边交织（工作记录）', FOLIO_ANCHORS.notes, notesRaw),
  ].join('\n')
}

function metaToFrontmatter(meta: SessionMeta): Record<string, string | number | boolean> {
  return {
    id: meta.id,
    title: meta.title,
    workspace: meta.workspace,
    track: meta.track,
    preset: meta.preset,
    status: meta.status,
    turnCount: meta.turnCount,
    sceneCount: meta.sceneCount,
    promotedThroughTurn: meta.promotedThroughTurn,
    promotedNoteCount: meta.promotedNoteCount,
    pageUpdatedAtTurn: meta.pageUpdatedAtTurn,
    consecutiveFailures: meta.consecutiveFailures,
    turnsRetentionDays: meta.turnsRetentionDays,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
  }
}

function frontmatterToMeta(fm: Record<string, string | number | boolean | readonly string[]>, fallbackId: string): SessionMeta {
  const id = readFmString(fm, 'id', fallbackId)
  const parsed = parseSessionId(id)
  const dateStamp = parsed?.dateStamp ?? formatDateStamp()
  const shortId = parsed?.shortId ?? generateShortId(6)
  const preset = readFmString(fm, 'preset', 'general') as ScenePreset
  const track = (readFmString(fm, 'track', '') || trackForPreset(preset)) as MemoryTrack
  return {
    id,
    shortId,
    dateStamp,
    monthBucket: parsed?.monthBucket ?? monthBucketFromDateStamp(dateStamp),
    title: readFmString(fm, 'title', id),
    workspace: readFmString(fm, 'workspace', 'unknown'),
    track,
    preset,
    status: readFmString(fm, 'status', 'active') as SessionStatus,
    turnCount: readFmNumber(fm, 'turnCount', 0),
    sceneCount: readFmNumber(fm, 'sceneCount', 0),
    promotedThroughTurn: readFmNumber(fm, 'promotedThroughTurn', 0),
    promotedNoteCount: readFmNumber(fm, 'promotedNoteCount', 0),
    pageUpdatedAtTurn: readFmNumber(fm, 'pageUpdatedAtTurn', 0),
    consecutiveFailures: readFmNumber(fm, 'consecutiveFailures', 0),
    turnsRetentionDays: readFmNumber(fm, 'turnsRetentionDays', DEFAULT_TURNS_RETENTION_DAYS),
    createdAt: readFmString(fm, 'createdAt', ''),
    updatedAt: readFmString(fm, 'updatedAt', ''),
  }
}

const SEALED_CLAUSE_SPLIT_RE = /[\r\n。！？!?；;：:，,]+/

export function extractSealedSnippets(rawTexts: readonly string[]): string[] {
  const out = new Set<string>()
  for (const raw of rawTexts) {
    const trimmed = raw.trim()
    if (trimmed.length < 4) continue
    out.add(trimmed)
    for (const clause of trimmed.split(SEALED_CLAUSE_SPLIT_RE)) {
      const c = clause.trim()
      if (c.length >= 8) out.add(c)
    }
  }
  return [...out]
}

// ── Irreversible Physical Seal (0-byte foreground scrub) ───────────────────

export function doesToolRefMatchAction(action: string, toolRef: string): boolean {
  const needle = toolRef.trim().toLowerCase()
  if (needle.length < 3) return false
  const candidate = action.trim().toLowerCase()
  return candidate === needle || candidate.startsWith(`${needle}_`) || candidate.startsWith(`${needle}.`)
}

export class FolioStore {
  private readonly writeLocks = new Map<string, Promise<unknown>>()

  constructor(private readonly paths: VaultPaths) {}

  private runSerialized<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(sessionId) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    this.writeLocks.set(
      sessionId,
      next.catch(() => undefined),
    )
    return next
  }

  private folioFileFor(sessionId: string): string {
    const parsed = parseSessionId(sessionId)
    if (parsed === null) throw new Error(`Invalid sessionId: "${sessionId}"`)
    return this.paths.sessionFolioFile(parsed)
  }

  async hasSession(sessionId: string): Promise<boolean> {
    const parsed = parseSessionId(sessionId)
    if (parsed === null) return false
    return (await readTextIfExists(this.paths.sessionFolioFile(parsed))) !== null
  }

  async createSession(input: {
    title: string
    workspace: string
    preset: ScenePreset
    track?: MemoryTrack
    shortId?: string
    date?: Date
    turnsRetentionDays?: number
  }): Promise<SessionFolio> {
    const now = input.date ?? new Date()
    const dateStamp = formatDateStamp(now)
    const shortId = input.shortId ?? generateShortId(6)
    const id = formatSessionId({ dateStamp, shortId })
    const workspace = toSafeWorkspaceSlug(input.workspace)
    const track = input.track ?? trackForPreset(input.preset)

    const meta: SessionMeta = {
      id,
      shortId,
      dateStamp,
      monthBucket: monthBucketFromDateStamp(dateStamp),
      title: redactSecrets(input.title.trim() || id),
      workspace,
      track,
      preset: input.preset,
      status: 'active',
      turnCount: 0,
      sceneCount: 0,
      promotedThroughTurn: 0,
      promotedNoteCount: 0,
      pageUpdatedAtTurn: 0,
      consecutiveFailures: 0,
      turnsRetentionDays: input.turnsRetentionDays ?? DEFAULT_TURNS_RETENTION_DAYS,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }

    const filePath = this.folioFileFor(id)
    await writeFileAtomic(filePath, serializeFrontmatterDoc(metaToFrontmatter(meta), renderNewFolioBody({})))
    return { meta, page: { now: '', facts: '', open: '' }, scenes: [], notes: [], filePath }
  }

  async readFolio(sessionId: string): Promise<SessionFolio | null> {
    const parsed = parseSessionId(sessionId)
    if (parsed === null) return null
    const filePath = this.paths.sessionFolioFile(parsed)
    const raw = await readTextIfExists(filePath)
    if (raw === null) return null
    const { frontmatter, body } = parseFrontmatterDoc(raw)
    const meta = frontmatterToMeta(frontmatter, parsed.id)
    const page: SessionPageSections = {
      now: readAnchorSection(body, FOLIO_ANCHORS.now) ?? '',
      facts: readAnchorSection(body, FOLIO_ANCHORS.facts) ?? '',
      open: readAnchorSection(body, FOLIO_ANCHORS.open) ?? '',
    }
    const scenes = parseScenesSection(readAnchorSection(body, FOLIO_ANCHORS.scenes) ?? '')
    const notes = parseNotesSection(readAnchorSection(body, FOLIO_ANCHORS.notes) ?? '')
    return { meta, page, scenes, notes, filePath }
  }

  async listSessions(filter?: { workspace?: string; status?: SessionStatus; track?: MemoryTrack }): Promise<SessionMeta[]> {
    const results: SessionMeta[] = []
    let months: string[]
    try {
      months = await readdir(this.paths.sessionsDir())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }

    for (const month of months) {
      if (!/^\d{4}-\d{2}$/.test(month)) continue
      let files: string[]
      try {
        files = await readdir(this.paths.sessionMonthDir(month))
      } catch {
        continue
      }
      for (const file of files) {
        if (!file.endsWith('.md')) continue
        const sid = file.slice(0, -3)
        const folio = await this.readFolio(sid)
        if (folio === null) continue
        if (filter?.workspace !== undefined && folio.meta.workspace !== toSafeWorkspaceSlug(filter.workspace)) {
          continue
        }
        if (filter?.status !== undefined && folio.meta.status !== filter.status) continue
        if (filter?.track !== undefined && folio.meta.track !== filter.track) continue
        results.push(folio.meta)
      }
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  private async mutateFolio(
    sessionId: string,
    mutator: (raw: string, folio: SessionFolio) => { meta?: Partial<SessionMeta>; body: string },
  ): Promise<SessionFolio> {
    return this.runSerialized(sessionId, async () => {
      const filePath = this.folioFileFor(sessionId)
      const raw = await readTextIfExists(filePath)
      const folio = await this.readFolio(sessionId)
      if (raw === null || folio === null) {
        throw new Error(`Session folio not found: "${sessionId}"`)
      }
      const { meta: metaPatch, body } = mutator(raw, folio)
      const nextMeta: SessionMeta = {
        ...folio.meta,
        ...metaPatch,
        updatedAt: metaPatch?.updatedAt ?? new Date().toISOString(),
      }
      const prevFm = parseFrontmatterDoc(raw).frontmatter
      await writeFileAtomic(filePath, serializeFrontmatterDoc({ ...prevFm, ...metaToFrontmatter(nextMeta) }, body))
      return (await this.readFolio(sessionId))!
    })
  }

  async updateMeta(sessionId: string, patch: Partial<SessionMeta>): Promise<SessionMeta> {
    const updated = await this.mutateFolio(sessionId, (raw) => ({
      meta: patch,
      body: parseFrontmatterDoc(raw).body,
    }))
    return updated.meta
  }

  async updatePage(
    sessionId: string,
    patch: Partial<SessionPageSections>,
    options?: { turn?: number; isHumanEdit?: boolean; sealedSnippets?: readonly string[]; now?: Date },
  ): Promise<SessionFolio> {
    const now = options?.now ?? new Date()
    const checks: Array<{ target: 'pageNow' | 'pageFacts' | 'pageOpen'; value: string | undefined }> = [
      { target: 'pageNow', value: patch.now },
      { target: 'pageFacts', value: patch.facts },
      { target: 'pageOpen', value: patch.open },
    ]
    for (const item of checks) {
      if (item.value === undefined) continue
      const res = lintCandidate({
        target: item.target,
        body: item.value,
        ...(options?.isHumanEdit === undefined ? {} : { isHumanEdit: options.isHumanEdit }),
        ...(options?.sealedSnippets === undefined ? {} : { sealedSnippets: options.sealedSnippets }),
      })
      if (!res.passed) throw new Error(res.errors.join('；'))
    }
    return this.mutateFolio(sessionId, (raw, folio) => {
      let body = parseFrontmatterDoc(raw).body
      if (patch.now !== undefined) {
        body = replaceAnchorSection(body, FOLIO_ANCHORS.now, redactSecrets(patch.now))
      }
      if (patch.facts !== undefined) {
        body = replaceAnchorSection(body, FOLIO_ANCHORS.facts, redactSecrets(patch.facts))
      }
      if (patch.open !== undefined) {
        body = replaceAnchorSection(body, FOLIO_ANCHORS.open, redactSecrets(patch.open))
      }
      return {
        meta: {
          pageUpdatedAtTurn: options?.turn ?? Math.max(folio.meta.turnCount, folio.meta.pageUpdatedAtTurn),
          updatedAt: now.toISOString(),
        },
        body,
      }
    })
  }

  async appendScene(
    sessionId: string,
    input: {
      turn: number
      turnId?: string
      title: string
      body: string
      quote?: string
      toolRef?: string
      tinted?: boolean
      liveUserText?: string
      liveActions?: readonly string[]
      now?: Date
    },
  ): Promise<SessionScene> {
    const now = input.now ?? new Date()
    const cleanQuote = input.quote !== undefined ? redactSecrets(input.quote.trim()) : undefined
    const cleanTool = input.toolRef !== undefined ? redactSecrets(input.toolRef.trim()) : undefined

    // Verify quote strictly against user text / user notes or tool actions (NEVER assistant text)
    let quoteVerified: boolean | undefined
    let provenance: SessionScene['provenance'] = 'derived'
    if (cleanQuote !== undefined && cleanQuote.length > 0) {
      const turns = await this.listTurns(sessionId)
      const folio = await this.readFolio(sessionId)
      const notesTexts = (folio?.notes ?? []).map((n) => n.text)
      const matched =
        (input.liveUserText !== undefined && doesQuoteMatchText(input.liveUserText, cleanQuote)) ||
        turns.some((t) => !t.sealed && !t.synthetic && doesQuoteMatchText(t.userText, cleanQuote)) ||
        notesTexts.some((nt) => doesQuoteMatchText(nt, cleanQuote))
      quoteVerified = matched
      if (matched) provenance = 'original'
    } else if (cleanTool !== undefined && cleanTool.length > 0) {
      const turns = await this.listTurns(sessionId)
      const matchedTool =
        (input.liveActions ?? []).some((a) => doesToolRefMatchAction(a, cleanTool)) ||
        turns.some(
          (t) =>
            !t.sealed &&
            (t.actions ?? []).some((a) => doesToolRefMatchAction(a, cleanTool)),
        )
      if (matchedTool) provenance = 'original'
    }

    const scene: SessionScene = {
      id: `scene-t${String(input.turn).padStart(3, '0')}-${generateShortId(4)}`,
      turn: input.turn,
      ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
      title: redactSecrets(input.title.trim() || '现场记录'),
      body: redactSecrets(input.body.trim()),
      provenance,
      ...(cleanQuote === undefined || cleanQuote.length === 0 ? {} : { quote: cleanQuote }),
      ...(quoteVerified === undefined ? {} : { quoteVerified }),
      ...(cleanTool === undefined || cleanTool.length === 0 ? {} : { toolRef: cleanTool }),
      ...(input.tinted === true ? { tinted: true } : {}),
      createdAt: now.toISOString(),
    }

    await this.mutateFolio(sessionId, (raw, folio) => {
      const body = parseFrontmatterDoc(raw).body
      const existing = readAnchorSection(body, FOLIO_ANCHORS.scenes) ?? ''
      const block = serializeSceneBlock(scene)
      const nextScenes = existing.length === 0 ? block : `${existing}\n\n${block}`
      return {
        meta: {
          sceneCount: folio.meta.sceneCount + 1,
          status: folio.meta.status === 'sealed' ? 'sealed' : 'dirty',
          updatedAt: now.toISOString(),
        },
        body: replaceAnchorSection(body, FOLIO_ANCHORS.scenes, nextScenes),
      }
    })
    return scene
  }

  // ── Interweaving Notes (append / reply / remove) ───────────────────────────

  async readNotes(sessionId: string): Promise<SessionNoteEntry[]> {
    const folio = await this.readFolio(sessionId)
    return folio === null ? [] : [...folio.notes]
  }

  async appendNote(
    sessionId: string,
    input: { text: string; target?: string; now?: Date },
  ): Promise<SessionNoteEntry> {
    const cleanText = redactSecrets(input.text.replace(/\s*\n+\s*/g, ' ').trim())
    if (cleanText.length === 0) throw new Error('批注内容不能为空')
    const cleanTarget = input.target?.trim()
    const now = input.now ?? new Date()
    let added: SessionNoteEntry | undefined

    await this.mutateFolio(sessionId, (raw, folio) => {
      const nextNotes: SessionNoteEntry[] = [
        ...folio.notes,
        {
          index: folio.notes.length,
          text: cleanText,
          ...(cleanTarget === undefined || cleanTarget.length === 0 ? {} : { target: cleanTarget }),
          replies: [],
        },
      ]
      added = nextNotes[nextNotes.length - 1]
      const body = parseFrontmatterDoc(raw).body
      return {
        meta: {
          status: folio.meta.status === 'sealed' ? 'sealed' : 'dirty',
          updatedAt: now.toISOString(),
        },
        body: replaceAnchorSection(body, FOLIO_ANCHORS.notes, serializeNotesSection(nextNotes)),
      }
    })
    return added!
  }

  async replyToNote(
    sessionId: string,
    index: number,
    replyText: string,
    now: Date = new Date(),
  ): Promise<SessionNoteEntry> {
    const cleanReply = redactSecrets(replyText.replace(/\s*\n+\s*/g, ' ').trim())
    if (cleanReply.length === 0) throw new Error('回执内容不能为空')
    let updatedEntry: SessionNoteEntry | undefined

    await this.mutateFolio(sessionId, (raw, folio) => {
      const target = folio.notes[index]
      if (target === undefined) throw new Error(`未找到索引为 ${String(index)} 的批注`)
      const nextNotes = folio.notes.map((entry, idx) =>
        idx === index ? { ...entry, replies: [...entry.replies, cleanReply] } : entry,
      )
      updatedEntry = nextNotes[index]
      const body = parseFrontmatterDoc(raw).body
      return {
        meta: { updatedAt: now.toISOString() },
        body: replaceAnchorSection(body, FOLIO_ANCHORS.notes, serializeNotesSection(nextNotes)),
      }
    })
    return updatedEntry!
  }

  async removeNote(sessionId: string, index: number, now: Date = new Date()): Promise<boolean> {
    let removed = false
    await this.mutateFolio(sessionId, (raw, folio) => {
      if (index < 0 || index >= folio.notes.length) {
        return { body: parseFrontmatterDoc(raw).body }
      }
      removed = true
      const nextNotes = folio.notes
        .filter((_e, idx) => idx !== index)
        .map((e, newIdx) => ({ ...e, index: newIdx }))
      const body = parseFrontmatterDoc(raw).body
      return {
        meta: { updatedAt: now.toISOString() },
        body: replaceAnchorSection(body, FOLIO_ANCHORS.notes, serializeNotesSection(nextNotes)),
      }
    })
    return removed
  }

  // ── Raw Turns & Evidence (Backstage `.narrative/`) ─────────────────────────

  async appendTurn(
    sessionId: string,
    input: {
      turnId?: string
      turn?: number
      userText: string
      assistantText: string
      actions?: readonly string[]
      synthetic?: boolean
      now?: Date
    },
  ): Promise<RawTurn> {
    const now = input.now ?? new Date()
    return this.runSerialized(sessionId, async () => {
      const folio = await this.readFolio(sessionId)
      if (folio === null) throw new Error(`Session not found: "${sessionId}"`)
      if (folio.meta.status === 'sealed') {
        throw new Error(`Session "${sessionId}" is sealed`)
      }
      const nextTurnNum = input.turn ?? folio.meta.turnCount + 1
      const record: RawTurn = {
        turnId: input.turnId ?? `turn-${String(nextTurnNum)}`,
        turn: nextTurnNum,
        timestamp: now.toISOString(),
        userText: clipRawText(input.userText, MAX_RAW_USER_CHARS),
        assistantText: clipRawText(input.assistantText, MAX_RAW_ASSISTANT_CHARS),
        ...(input.actions !== undefined && input.actions.length > 0 ? { actions: [...input.actions] } : {}),
        ...(input.synthetic === true ? { synthetic: true } : {}),
      }

      const rawFile = this.paths.rawTurnsFile(sessionId)
      await mkdir(this.paths.rawTurnsDir(), { recursive: true })
      await appendFile(rawFile, `${JSON.stringify(record)}\n`, 'utf8')

      // Fix status flip bug: only flip `'promoted'` -> `'dirty'` if turn > promotedThroughTurn
      const nextStatus: SessionStatus =
        folio.meta.status === 'promoted' && nextTurnNum <= folio.meta.promotedThroughTurn
          ? 'promoted'
          : 'dirty'

      const rawFolio = (await readTextIfExists(folio.filePath))!
      const nextMeta: SessionMeta = {
        ...folio.meta,
        turnCount: Math.max(folio.meta.turnCount, nextTurnNum),
        status: nextStatus,
        updatedAt: now.toISOString(),
      }
      await writeFileAtomic(
        folio.filePath,
        serializeFrontmatterDoc(metaToFrontmatter(nextMeta), parseFrontmatterDoc(rawFolio).body),
      )
      return record
    })
  }

  async listTurns(sessionId: string): Promise<RawTurn[]> {
    const raw = await readTextIfExists(this.paths.rawTurnsFile(sessionId))
    if (raw === null) return []
    const turns: RawTurn[] = []
    for (const line of raw.split('\n')) {
      const trimmed = line.trim()
      if (trimmed.length === 0) continue
      try {
        turns.push(JSON.parse(trimmed) as RawTurn)
      } catch {
        // skip corrupt line
      }
    }
    return turns
  }

  async listEvidence(sessionId: string): Promise<ArchivedEvidence[]> {
    const raw = await readTextIfExists(this.paths.evidenceFile(sessionId))
    if (raw === null) return []
    const items: ArchivedEvidence[] = []
    for (const line of raw.split('\n')) {
      const trimmed = line.trim()
      if (trimmed.length === 0) continue
      try {
        items.push(JSON.parse(trimmed) as ArchivedEvidence)
      } catch {
        // skip
      }
    }
    return items
  }

  /**
   * Build deterministic OriginVerifier matching quotes strictly against:
   *  1. User's raw turns (`userText`, NEVER `assistantText`),
   *  2. User's interweaving annotations (`notes[].text`),
   *  3. Archived `original` evidence lines.
   */
  async buildOriginVerifier(sessionIds?: readonly string[]): Promise<OriginVerifier> {
    const ids =
      sessionIds !== undefined
        ? [...new Set(sessionIds)]
        : (await this.listSessions()).map((m) => m.id)

    const knownSessions = new Set<string>()
    const turnsBySession = new Map<string, RawTurn[]>()
    const evidenceBySession = new Map<string, ArchivedEvidence[]>()
    const notesBySession = new Map<string, SessionNoteEntry[]>()

    for (const sid of ids) {
      const folio = await this.readFolio(sid)
      if (folio !== null) {
        knownSessions.add(sid)
        notesBySession.set(sid, [...folio.notes])
      }
      const turns = await this.listTurns(sid)
      if (turns.length > 0) turnsBySession.set(sid, turns)
      const ev = await this.listEvidence(sid)
      if (ev.length > 0) evidenceBySession.set(sid, ev)
    }

    return {
      hasSession: (sid) => knownSessions.has(sid),
      matchesUserQuote: (sid, quote, turnIds) => {
        const turnFilter = turnIds !== undefined && turnIds.length > 0 ? new Set(turnIds) : null
        const turns = turnsBySession.get(sid) ?? []
        for (const t of turns) {
          if (t.sealed === true || t.synthetic === true) continue
          if (turnFilter !== null && !turnFilter.has(t.turnId)) continue
          if (doesQuoteMatchText(t.userText, quote)) return true
        }
        const ev = evidenceBySession.get(sid) ?? []
        for (const e of ev) {
          if (turnFilter !== null && !turnFilter.has(e.turnId)) continue
          if (doesQuoteMatchText(e.userText, quote)) return true
        }
        // User's own interweaving annotations are first-class original evidence!
        const notes = notesBySession.get(sid) ?? []
        for (const n of notes) {
          if (doesQuoteMatchText(n.text, quote)) return true
        }
        return false
      },
      matchesToolRef: (sid, toolRef, turnIds) => {
        const turnFilter = turnIds !== undefined && turnIds.length > 0 ? new Set(turnIds) : null
        for (const t of turnsBySession.get(sid) ?? []) {
          if (t.sealed === true || t.synthetic === true) continue
          if (turnFilter !== null && !turnFilter.has(t.turnId)) continue
          if ((t.actions ?? []).some((a) => doesToolRefMatchAction(a, toolRef))) return true
        }
        for (const e of evidenceBySession.get(sid) ?? []) {
          if (turnFilter !== null && !turnFilter.has(e.turnId)) continue
          if ((e.actions ?? []).some((a) => doesToolRefMatchAction(a, toolRef))) return true
        }
        return false
      },
    }
  }

  // ── Irreversible Physical Seal (0-byte foreground scrub) ───────────────────

  async sealSession(
    sessionId: string,
    input: { reason: string; extraSensitiveSnippets?: readonly string[]; now?: Date },
  ): Promise<{ sealedFile: string; scrubbedSnippets: string[] }> {
    const now = input.now ?? new Date()
    return this.runSerialized(sessionId, async () => {
      const folio = await this.readFolio(sessionId)
      if (folio === null) throw new Error(`Session not found: "${sessionId}"`)
      const turns = await this.listTurns(sessionId)
      const evidence = await this.listEvidence(sessionId)

      const snippets = extractSealedSnippets([
        ...(input.extraSensitiveSnippets ?? []),
        folio.meta.title,
        ...turns.flatMap((t) => [t.userText, t.assistantText]),
        ...folio.scenes.flatMap((s) => [s.body, s.quote ?? '']),
        ...folio.notes.flatMap((n) => [n.text, ...n.replies]),
      ])

      const sealedPath = this.paths.sealedFile(formatDateStamp(now), generateShortId(6))
      await writeJsonAtomic(sealedPath, {
        sessionId,
        sealedAt: now.toISOString(),
        reason: input.reason,
        originalTitle: folio.meta.title,
        snippets,
        turns,
        scenes: folio.scenes,
        notes: folio.notes,
        evidence,
      })

      // Physically erase backstage raw turns & evidence for this session
      try {
        await unlink(this.paths.rawTurnsFile(sessionId))
      } catch {
        // ENOENT ok
      }
      try {
        await unlink(this.paths.evidenceFile(sessionId))
      } catch {
        // ENOENT ok
      }

      // Replace foreground folio with zero-body tombstone
      const tombstoneMeta: SessionMeta = {
        ...folio.meta,
        title: `已封存会话（${folio.meta.shortId}）`,
        status: 'sealed',
        sceneCount: 0,
        updatedAt: now.toISOString(),
      }
      await writeFileAtomic(
        folio.filePath,
        serializeFrontmatterDoc(
          metaToFrontmatter(tombstoneMeta),
          renderNewFolioBody({ now: '（本场内容已物理封存，原文已移出前台与检索。）' }),
        ),
      )

      return { sealedFile: sealedPath, scrubbedSnippets: snippets }
    })
  }

  /** Physically remove a session's own files (folio, raw turns, evidence). Callers must enforce guards. */
  async deleteSessionFiles(sessionId: string): Promise<void> {
    const parsed = parseSessionId(sessionId)
    if (parsed === null) throw new Error(`Invalid sessionId: "${sessionId}"`)
    const targets = [
      this.folioFileFor(sessionId),
      this.paths.rawTurnsFile(sessionId),
      this.paths.evidenceFile(sessionId),
    ]
    for (const file of targets) {
      try {
        await unlink(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }

  /**
   * Prune expired backstage raw turns for finished sessions, preserving any
   * turns cited by `original` memories into `.narrative/evidence/` first.
   */
  async pruneExpiredTurns(options: {
    retentionDays: number
    citedTurnsBySession: ReadonlyMap<string, ReadonlySet<string>>
    now?: Date
  }): Promise<number> {
    if (options.retentionDays <= 0) return 0
    const now = options.now ?? new Date()
    const cutoffMs = now.getTime() - options.retentionDays * 86_400_000
    const sessions = await this.listSessions()
    let prunedCount = 0

    for (const meta of sessions) {
      const finished =
        meta.status === 'archived' ||
        (meta.status === 'promoted' && meta.turnCount <= meta.promotedThroughTurn)
      if (!finished) continue
      const updatedMs = new Date(meta.updatedAt).getTime()
      if (Number.isNaN(updatedMs) || updatedMs > cutoffMs) continue

      const turns = await this.listTurns(meta.id)
      if (turns.length === 0) continue

      const cited = options.citedTurnsBySession.get(meta.id)
      if (cited !== undefined && cited.size > 0) {
        const toPreserve: ArchivedEvidence[] = turns
          .filter((t) => cited.has(t.turnId) && t.sealed !== true)
          .map((t) => ({
            sessionId: meta.id,
            turnId: t.turnId,
            turn: t.turn,
            timestamp: t.timestamp,
            userText: t.userText,
            ...(t.actions === undefined ? {} : { actions: t.actions }),
          }))
        if (toPreserve.length > 0) {
          await mkdir(this.paths.evidenceDir(), { recursive: true })
          const lines = toPreserve.map((item) => JSON.stringify(item)).join('\n') + '\n'
          await writeFileAtomic(this.paths.evidenceFile(meta.id), lines)
        }
      }

      try {
        await unlink(this.paths.rawTurnsFile(meta.id))
        prunedCount += 1
      } catch {
        // ENOENT ok
      }
    }
    return prunedCount
  }
}
