/**
 * 工作记录 — her notes and the model's answers in one markdown file.
 *
 * These tests pin the file shape, because the shape is the contract: she writes a
 * `- ` line, the model answers with `  → ` under it, and either side may delete.
 * If parsing drifts, "has the model answered this yet" starts lying, and a note
 * she wrote silently stops reaching the model.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createVaultPaths } from '../src/paths.js'
import { openNotes, parseNotes, SessionNotes } from '../src/session-store/notes.js'
import { SessionStore } from '../src/session-store/session-store.js'

describe('working record', () => {
  let tempDir: string
  let notes: SessionNotes
  let sessionId: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-nm-notes-'))
    const paths = createVaultPaths(join(tempDir, 'NarrativeVault'))
    notes = new SessionNotes(paths)
    const store = new SessionStore(paths)
    const meta = await store.createSession({
      title: '工作记录',
      projectSlug: 'dshproject',
      preset: 'engineering',
      date: new Date('2026-12-10T09:00:00.000Z'),
      shortId: 'notes1',
    })
    sessionId = meta.id
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('starts from nothing and writes her first note under a heading', async () => {
    expect(await notes.read(sessionId)).toEqual([])
    const entry = await notes.append(sessionId, { text: '  这条顺序记反了  ' })
    expect(entry).toEqual({ index: 0, text: '这条顺序记反了', replies: [] })
    const raw = await notes.readRaw(sessionId)
    expect(raw.startsWith('# 工作记录')).toBe(true)
    expect(raw).toContain('- 这条顺序记反了')
  })

  it('keeps the pointer inline when she had one entry in mind', async () => {
    await notes.append(sessionId, { text: '这条记反了', target: 'memory:note-1' })
    expect((await notes.read(sessionId))[0]?.text).toBe('这条记反了 〔指向 memory:note-1〕')
  })

  it('reads the model answers written under a note, and counts an answered note as closed', async () => {
    await notes.append(sessionId, { text: '这条记反了' })
    await notes.append(sessionId, { text: '紫罗兰明天再调' })
    const raw = await notes.readRaw(sessionId)
    const file = createVaultPaths(join(tempDir, 'NarrativeVault')).sessionNotesFile({
      dateStamp: sessionId.slice(3, 11),
      shortId: sessionId.slice(12),
    })
    // The model answers in the file itself — that is the only way it replies.
    await writeFile(
      file,
      raw.replace(
        '- 这条记反了\n',
        '- 这条记反了\n  → 已处理：写成了 note-2，旧的标作废\n  → 理由「顺序反了」\n',
      ),
      'utf8',
    )

    const entries = await notes.read(sessionId)
    expect(entries).toHaveLength(2)
    expect(entries[0]?.replies).toEqual(['已处理：写成了 note-2，旧的标作废', '理由「顺序反了」'])
    expect(entries[1]?.replies).toEqual([])
    // What the model owes her is exactly the second one.
    expect(openNotes(entries).map((entry) => entry.text)).toEqual(['紫罗兰明天再调'])
  })

  it('deletes one note and its answers, leaving the rest of the file alone', async () => {
    await notes.append(sessionId, { text: '第一条' })
    await notes.append(sessionId, { text: '第二条' })
    await notes.append(sessionId, { text: '第三条' })

    expect(await notes.remove(sessionId, 1)).toBe(true)
    expect((await notes.read(sessionId)).map((entry) => entry.text)).toEqual(['第一条', '第三条'])
    // Indices are positions in the file, so a second delete must use the fresh index.
    expect(await notes.remove(sessionId, 9)).toBe(false)
    expect((await notes.read(sessionId)).map((entry) => entry.text)).toEqual(['第一条', '第三条'])
  })

  it('ignores headings, blank lines and her own prose instead of treating them as notes', async () => {
    const file = createVaultPaths(join(tempDir, 'NarrativeVault')).sessionNotesFile({
      dateStamp: sessionId.slice(3, 11),
      shortId: sessionId.slice(12),
    })
    await writeFile(
      file,
      ['# 工作记录', '', '随手写的一段，不是批注。', '', '- 这才是批注', '  → 这才算回执', ''].join('\n'),
      'utf8',
    )
    const entries = parseNotes(await readFile(file, 'utf8'))
    expect(entries).toEqual([{ index: 0, text: '这才是批注', replies: ['这才算回执'] }])
  })

  it('refuses an empty note', async () => {
    await expect(notes.append(sessionId, { text: '   ' })).rejects.toThrow('empty note')
  })
})
