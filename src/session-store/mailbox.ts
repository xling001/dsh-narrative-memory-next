/**
 * The session mailbox — her notes to the model, one append-only event log.
 *
 * Why a separate file instead of a block inside `page.md`: the page is the model's
 * present (rewritten every few turns), the mailbox is her voice (written by her,
 * answered by the model). Different lifetimes, different writers, different files.
 *
 * Why events instead of one mutable record per note: an answer arrives while she may
 * be withdrawing, and rewriting a line to record both is how logs lose writes. Every
 * event is appended; the current state is folded on read.
 *
 * This is a one-way module (see ROADMAP): it reads nothing from core and writes only
 * its own file. Deleting `mailbox.jsonl` leaves the rest of the vault untouched.
 */
import { appendFile, readFile } from 'node:fs/promises'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { SessionPathRef, VaultPaths } from '../paths.js'

export const MAIL_TARGETS = ['page', 'horizon', 'none'] as const
type FixedTarget = (typeof MAIL_TARGETS)[number]
/** `page` / `horizon` / `none`, or a pointer at one memory or one claim. */
export type MailTarget = FixedTarget | `memory:${string}` | `claim:${string}`

export type MailboxEvent =
  | { readonly type: 'mail'; readonly id: string; readonly at: string; readonly target: string; readonly text: string }
  | {
      readonly type: 'ack'
      readonly id: string
      readonly at: string
      readonly receipt: string
      /** `claim:<id>` / `memory:<id>` — what the answer points at, so the panel links instead of paraphrasing. */
      readonly ref?: string
    }
  | { readonly type: 'withdraw'; readonly id: string; readonly at: string }

export type MailState = 'open' | 'acked' | 'withdrawn'

export interface MailboxEntry {
  readonly id: string
  readonly at: string
  readonly target: string
  readonly text: string
  readonly state: MailState
  readonly ackedAt?: string
  readonly receipt?: string
  readonly ref?: string
  readonly withdrawnAt?: string
}

function isEvent(value: unknown): value is MailboxEvent {
  if (value === null || typeof value !== 'object') return false
  const type = (value as { type?: unknown }).type
  return type === 'mail' || type === 'ack' || type === 'withdraw'
}

/** Fold the event log into current state, in arrival order. */
export function foldMailbox(events: readonly MailboxEvent[]): MailboxEntry[] {
  const entries = new Map<string, MailboxEntry>()
  for (const event of events) {
    if (event.type === 'mail') {
      entries.set(event.id, {
        id: event.id,
        at: event.at,
        target: event.target,
        text: event.text,
        state: 'open',
      })
      continue
    }
    const current = entries.get(event.id)
    if (current === undefined) continue
    if (event.type === 'ack') {
      entries.set(event.id, {
        ...current,
        state: 'acked',
        ackedAt: event.at,
        receipt: event.receipt,
        ...(event.ref === undefined ? {} : { ref: event.ref }),
      })
    } else if (current.state !== 'acked') {
      // A withdrawal cannot erase an answer that already exists.
      entries.set(event.id, { ...current, state: 'withdrawn', withdrawnAt: event.at })
    }
  }
  return [...entries.values()]
}

/**
 * What a finished consolidation actually did to one entry. A receipt may stand on
 * nothing else: the model has no way to *say* it answered a letter, so the only
 * honest evidence that it did is that the thing the letter points at moved in this
 * run. `ref` is the pointer to whatever replaced or absorbed it.
 */
export interface EntryOutcome {
  readonly kind: 'claim' | 'memory'
  readonly id: string
  readonly receipt: string
  readonly ref?: string
}

export interface ConsolidationOutcome {
  readonly horizonRewritten: boolean
  readonly entries: readonly EntryOutcome[]
}

export interface PlannedReceipt {
  readonly id: string
  readonly receipt: string
  readonly ref?: string
}

/**
 * Which open letters this run can answer, and what it can truthfully say.
 *
 * Deliberately conservative. A letter to `page` or `none` is never auto-answered,
 * because consolidation does not touch either — answering it here would silently
 * drop an unanswered note out of the model's view, which is worse than leaving it
 * open for her to withdraw.
 */
export function planReceipts(
  letters: readonly MailboxEntry[],
  outcome: ConsolidationOutcome,
): PlannedReceipt[] {
  // A target is already written as `<kind>:<id>`, so the outcome list indexes itself.
  const byKey = new Map(outcome.entries.map((entry) => [`${entry.kind}:${entry.id}`, entry]))
  const receipts: PlannedReceipt[] = []

  for (const letter of letters) {
    if (letter.state !== 'open') continue
    const target = letter.target.trim()
    if (target === 'horizon') {
      if (outcome.horizonRewritten) {
        receipts.push({ id: letter.id, receipt: 'Horizon 的季节那一段改过一版了' })
      }
      continue
    }
    const hit = byKey.get(target)
    if (hit === undefined) continue
    receipts.push({
      id: letter.id,
      receipt: hit.receipt,
      ...(hit.ref === undefined ? {} : { ref: hit.ref }),
    })
  }

  return receipts
}

/** `ns-YYYYMMDD-shortId`, or an already-split path ref. */
export type MailboxRef = SessionPathRef | string

function toRef(refOrId: MailboxRef): SessionPathRef {
  if (typeof refOrId !== 'string') return refOrId
  const match = /^ns-(\d{8})-([a-z0-9]+)$/i.exec(refOrId.trim())
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new Error(`mailbox: not a session id: ${refOrId}`)
  }
  return { dateStamp: match[1], shortId: match[2] }
}

export class SessionMailbox {
  constructor(private readonly paths: VaultPaths) {}

  private file(refOrId: MailboxRef): string {
    return this.paths.sessionMailboxFile(toRef(refOrId))
  }

  private async events(refOrId: MailboxRef): Promise<MailboxEvent[]> {
    try {
      const raw = await readFile(this.file(refOrId), 'utf8')
      return raw
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .flatMap((line) => {
          try {
            const parsed: unknown = JSON.parse(line)
            return isEvent(parsed) ? [parsed] : []
          } catch {
            return []
          }
        })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  async list(refOrId: MailboxRef): Promise<MailboxEntry[]> {
    return foldMailbox(await this.events(refOrId))
  }

  /** What the model is allowed to see: letters nobody has answered or withdrawn. */
  async listOpen(refOrId: MailboxRef): Promise<MailboxEntry[]> {
    return (await this.list(refOrId)).filter((entry) => entry.state === 'open')
  }

  async append(
    refOrId: MailboxRef,
    input: { text: string; target?: string; now?: Date },
  ): Promise<MailboxEntry> {
    const text = input.text.trim()
    if (text.length === 0) throw new Error('mailbox: refusing to append an empty note')
    const now = input.now ?? new Date()
    const existing = await this.events(refOrId)
    const sequence = existing.filter((event) => event.type === 'mail').length + 1
    const id = `mail-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${String(sequence).padStart(3, '0')}`
    const event: MailboxEvent = {
      type: 'mail',
      id,
      at: now.toISOString(),
      target: input.target === undefined || input.target.length === 0 ? 'page' : input.target,
      text,
    }
    await this.appendEvent(refOrId, event)
    return foldMailbox([...existing, event]).find((entry) => entry.id === id) ?? {
      id,
      at: event.at,
      target: event.target,
      text: event.text,
      state: 'open',
    }
  }

  /** Her withdrawal. Refuses nothing; an answered letter simply keeps its answer. */
  async withdraw(refOrId: MailboxRef, id: string, now: Date = new Date()): Promise<boolean> {
    const current = (await this.list(refOrId)).find((entry) => entry.id === id)
    if (current === undefined || current.state === 'withdrawn') return false
    await this.appendEvent(refOrId, { type: 'withdraw', id, at: now.toISOString() })
    return true
  }

  /** The model's receipt. Written only when it actually acted on the letter. */
  async acknowledge(
    refOrId: MailboxRef,
    id: string,
    receipt: string,
    options?: { ref?: string; now?: Date },
  ): Promise<boolean> {
    const current = (await this.list(refOrId)).find((entry) => entry.id === id)
    if (current === undefined || current.state !== 'open') return false
    const ref = options?.ref?.trim()
    await this.appendEvent(refOrId, {
      type: 'ack',
      id,
      at: (options?.now ?? new Date()).toISOString(),
      receipt: receipt.trim(),
      ...(ref === undefined || ref.length === 0 ? {} : { ref }),
    })
    return true
  }

  private async appendEvent(refOrId: MailboxRef, event: MailboxEvent): Promise<void> {
    const file = this.file(refOrId)
    await mkdir(dirname(file), { recursive: true })
    await appendFile(file, `${JSON.stringify(event)}\n`, 'utf8')
  }
}
