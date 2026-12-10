/**
 * The mailbox is an append-only event log with state folded on read, because an
 * answer can arrive while she is withdrawing. These tests pin the folding rules;
 * the file layout itself is covered by the session-store isolation test.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createVaultPaths } from '../src/paths.js'
import { foldMailbox, planReceipts, SessionMailbox } from '../src/session-store/mailbox.js'
import type { MailboxEntry } from '../src/session-store/mailbox.js'
import { SessionStore } from '../src/session-store/session-store.js'

describe('session mailbox', () => {
  let tempDir: string
  let mailbox: SessionMailbox
  let sessionId: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-nm-mailbox-'))
    const paths = createVaultPaths(join(tempDir, 'NarrativeVault'))
    mailbox = new SessionMailbox(paths)
    const store = new SessionStore(paths)
    const meta = await store.createSession({
      title: '信箱',
      projectSlug: 'dshproject',
      preset: 'engineering',
      date: new Date('2026-12-10T09:00:00.000Z'),
      shortId: 'mails',
    })
    sessionId = meta.id
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('appends letters as open, in order, with a target', async () => {
    const first = await mailbox.append(sessionId, { text: '第一条', target: 'memory:note-1' })
    const second = await mailbox.append(sessionId, { text: '第二条' })

    expect(first.state).toBe('open')
    expect(first.target).toBe('memory:note-1')
    expect(second.target).toBe('page')
    expect((await mailbox.listOpen(sessionId)).map((entry) => entry.text)).toEqual(['第一条', '第二条'])
  })

  it('withdraws an open letter so the model stops seeing it', async () => {
    const letter = await mailbox.append(sessionId, { text: '算了这条别提了' })
    expect(await mailbox.withdraw(sessionId, letter.id)).toBe(true)

    const [entry] = await mailbox.list(sessionId)
    expect(entry?.state).toBe('withdrawn')
    expect(await mailbox.listOpen(sessionId)).toHaveLength(0)
  })

  it('keeps the receipt when a letter is answered, and refuses to erase it', async () => {
    const letter = await mailbox.append(sessionId, { text: '这条记反了' })
    expect(await mailbox.acknowledge(sessionId, letter.id, '已新写 note-2')).toBe(true)

    const answered = await mailbox.listOpen(sessionId)
    expect(answered).toHaveLength(0)

    // A later withdrawal must not erase the answer: the receipt is the record.
    expect(await mailbox.withdraw(sessionId, letter.id)).toBe(true)
    const [entry] = await mailbox.list(sessionId)
    expect(entry?.state).toBe('acked')
    expect(entry?.receipt).toBe('已新写 note-2')
  })

  it('never acknowledges a withdrawn letter', async () => {
    const letter = await mailbox.append(sessionId, { text: '撤回再说' })
    await mailbox.withdraw(sessionId, letter.id)
    expect(await mailbox.acknowledge(sessionId, letter.id, '不该写')).toBe(false)
  })

  it('writes one JSON event per line and refuses empty notes', async () => {
    await mailbox.append(sessionId, { text: '一行一事件' })
    const raw = await readFile(
      createVaultPaths(join(tempDir, 'NarrativeVault')).sessionMailboxFile({
        dateStamp: sessionId.slice(3, 11),
        shortId: sessionId.slice(12),
      }),
      'utf8',
    )
    const lines = raw.trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ type: 'mail', text: '一行一事件' })

    await expect(mailbox.append(sessionId, { text: '   ' })).rejects.toThrow('empty note')
  })

  it('folds unknown or malformed events without losing the rest', async () => {
    const folded = foldMailbox([
      { type: 'mail', id: 'a', at: '2026-12-10T09:00:00.000Z', target: 'page', text: '甲' },
      { type: 'ack', id: 'ghost', at: '2026-12-10T09:01:00.000Z', receipt: '无主回执' },
      { type: 'mail', id: 'b', at: '2026-12-10T09:02:00.000Z', target: 'none', text: '乙' },
    ])
    expect(folded.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(folded[1]?.state).toBe('open')
  })
})

/**
 * Receipts are the only thing standing between "she wrote a note" and "the note
 * stopped reaching the model", so what counts as answered is pinned here rather
 * than inferred from whatever the consolidation run feels like it did.
 */
describe('mailbox receipts', () => {
  const letter = (id: string, target: string, state: MailboxEntry['state'] = 'open'): MailboxEntry => ({
    id,
    at: '2026-12-10T09:00:00.000Z',
    target,
    text: id,
    state,
  })
  const nothing = {
    horizonRewritten: false,
    supersededClaimIds: [],
    digestedMemoryIds: [],
    revisitedMemoryIds: [],
  } as const

  it('answers a Horizon letter only when the season was actually rewritten', () => {
    const letters = [letter('m1', 'horizon')]
    expect(planReceipts(letters, nothing)).toEqual([])
    expect(planReceipts(letters, { ...nothing, horizonRewritten: true })).toEqual([
      { id: 'm1', receipt: 'Horizon 的季节那一段改过一版了' },
    ])
  })

  it('answers a letter pointed at a claim only when that claim was superseded', () => {
    const letters = [letter('m1', 'claim:claim-1')]
    expect(planReceipts(letters, { ...nothing, supersededClaimIds: ['claim-2'] })).toEqual([])
    expect(planReceipts(letters, { ...nothing, supersededClaimIds: ['claim-1'] })).toEqual([
      { id: 'm1', receipt: '你指的这条结论被更正了' },
    ])
  })

  it('answers a letter pointed at a memory when it was digested or re-read', () => {
    const letters = [letter('m1', 'memory:note-1')]
    expect(planReceipts(letters, nothing)).toEqual([])
    expect(planReceipts(letters, { ...nothing, digestedMemoryIds: ['note-1'] })).toHaveLength(1)
    expect(planReceipts(letters, { ...nothing, revisitedMemoryIds: ['note-1'] })).toEqual([
      { id: 'm1', receipt: '你指的这条记忆后来又看过一遍' },
    ])
  })

  it('leaves page letters open, because consolidation does not touch that page', () => {
    const busy = {
      horizonRewritten: true,
      supersededClaimIds: ['c1'],
      digestedMemoryIds: ['n1'],
      revisitedMemoryIds: ['n1'],
    } as const
    // Answering these would drop an unanswered note out of the model's view.
    expect(planReceipts([letter('m1', 'page'), letter('m2', 'none')], busy)).toEqual([])
  })

  it('never re-answers a letter that is already answered or withdrawn', () => {
    const letters = [
      letter('m1', 'horizon', 'acked'),
      letter('m2', 'horizon', 'withdrawn'),
      letter('m3', 'horizon'),
    ]
    expect(planReceipts(letters, { ...nothing, horizonRewritten: true })).toEqual([
      { id: 'm3', receipt: 'Horizon 的季节那一段改过一版了' },
    ])
  })
})
