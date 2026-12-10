/**
 * 工作记录 — her notes on the model's own report of a session, and the model's
 * answers written under them, all in one long-lived markdown file.
 *
 * Why a markdown file instead of a delivery channel: this is not a letter posted
 * to a mailbox and answered later. It is the model's memory being read by a human
 * who is trying not to lose the thread of a long conversation — she reads what the
 * model wrote down, leaves an opinion where she has one, and the model reads that
 * opinion before continuing. Both sides write here, and either side may delete.
 *
 * The shape is the whole contract:
 *
 *     - 她写的一行意见
 *       → 模型写在下面的回执
 *       → 回执可以有好几行
 *
 * Anything else in the file (headings, blank lines, her own prose) is left alone;
 * a note is one `- ` line, its answers are the `  → ` lines directly below it.
 */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { writeFileAtomic } from '../fs-atomic.js'
import type { SessionPathRef, VaultPaths } from '../paths.js'

const NOTE_PREFIX = '- '
const REPLY_PREFIX = '  → '
const HEADING = '# 工作记录'

export interface NoteEntry {
  /** Position in the file, for deleting one line without touching its neighbours. */
  readonly index: number
  readonly text: string
  /** The model's answers, in the order it wrote them. Empty means untouched. */
  readonly replies: readonly string[]
}

function finish(text: string, replies: string[], index: number): NoteEntry {
  return { index, text, replies }
}

/** Read her notes out of the file. Everything that is not a note or an answer is skipped. */
export function parseNotes(raw: string): NoteEntry[] {
  const entries: NoteEntry[] = []
  let text: string | null = null
  let replies: string[] = []

  const flush = (): void => {
    if (text !== null) entries.push(finish(text, replies, entries.length))
    text = null
    replies = []
  }

  for (const line of raw.split('\n')) {
    if (line.startsWith(NOTE_PREFIX)) {
      flush()
      text = line.slice(NOTE_PREFIX.length).trim()
      continue
    }
    if (text !== null && line.startsWith(REPLY_PREFIX)) {
      const body = line.slice(REPLY_PREFIX.length).trim()
      if (body.length > 0) replies.push(body)
    }
  }
  flush()
  return entries
}

/** Her notes that the model has not answered yet — what it owes her. */
export function openNotes(entries: readonly NoteEntry[]): NoteEntry[] {
  return entries.filter((entry) => entry.replies.length === 0)
}

/** The line ranges belonging to each note: its own line plus its answers. */
function noteLineRanges(lines: readonly string[]): number[][] {
  const ranges: number[][] = []
  let current: number[] | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line.startsWith(NOTE_PREFIX)) {
      if (current !== null) ranges.push(current)
      current = [i]
      continue
    }
    if (current !== null && line.startsWith(REPLY_PREFIX)) current.push(i)
  }
  if (current !== null) ranges.push(current)
  return ranges
}

export type NotesRef = SessionPathRef | string

function toRef(refOrId: NotesRef): SessionPathRef {
  if (typeof refOrId !== 'string') return refOrId
  const match = /^ns-(\d{8})-([a-z0-9]+)$/i.exec(refOrId.trim())
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new Error(`notes: not a session id: ${refOrId}`)
  }
  return { dateStamp: match[1], shortId: match[2] }
}

export class SessionNotes {
  constructor(private readonly paths: VaultPaths) {}

  private file(refOrId: NotesRef): string {
    return this.paths.sessionNotesFile(toRef(refOrId))
  }

  async readRaw(refOrId: NotesRef): Promise<string> {
    try {
      return await readFile(this.file(refOrId), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw error
    }
  }

  async read(refOrId: NotesRef): Promise<NoteEntry[]> {
    return parseNotes(await this.readRaw(refOrId))
  }

  /** Her note. A note she wrote while looking at one entry keeps the pointer inline. */
  async append(refOrId: NotesRef, input: { text: string; target?: string }): Promise<NoteEntry> {
    const text = input.text.trim()
    if (text.length === 0) throw new Error('notes: refusing to add an empty note')
    const target = input.target?.trim() ?? ''
    const line = target.length === 0 ? text : `${text} 〔指向 ${target}〕`
    const file = this.file(refOrId)
    const existing = await this.readRaw(refOrId)
    const next =
      existing.trim().length === 0
        ? `${HEADING}\n\n${NOTE_PREFIX}${line}\n`
        : `${existing.replace(/\n*$/, '\n')}\n${NOTE_PREFIX}${line}\n`
    await mkdir(dirname(file), { recursive: true })
    await writeFileAtomic(file, next)
    const entries = parseNotes(next)
    return entries[entries.length - 1] ?? finish(line, [], 0)
  }

  /**
   * Delete one note and its answers, the way she would delete the lines herself.
   * Everything else in the file stays byte-for-byte.
   */
  async remove(refOrId: NotesRef, index: number): Promise<boolean> {
    const raw = await this.readRaw(refOrId)
    const lines = raw.split('\n')
    const range = noteLineRanges(lines)[index]
    if (range === undefined) return false
    const drop = new Set(range)
    const kept = lines.filter((_line, i) => !drop.has(i))
    await writeFileAtomic(this.file(refOrId), kept.join('\n'))
    return true
  }
}
