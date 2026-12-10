/**
 * The working record is only useful if the model actually receives it. `memory_recall`
 * on the current session used to return her notes never — this pins them into the
 * returned payload, and pins that an answered note stops riding along.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createNarrativeToolHandlers } from '../src/dsh-bridge/tools.js'
import { GlobalStore } from '../src/global-store/index.js'
import { createVaultPaths } from '../src/paths.js'
import { SessionStore } from '../src/session-store/index.js'
import { SessionNotes } from '../src/session-store/notes.js'

describe('recall carries the working record', () => {
  let tempDir: string
  let sessionStore: SessionStore
  let handlers: ReturnType<typeof createNarrativeToolHandlers>
  let notes: SessionNotes

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-nm-recall-note-'))
    const paths = createVaultPaths(join(tempDir, 'NarrativeVault'))
    sessionStore = new SessionStore(paths)
    notes = new SessionNotes(paths)
    handlers = createNarrativeToolHandlers({
      sessionStore,
      globalStore: new GlobalStore(paths),
      notes,
    })
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('appends her note to the facts recall for the current session', async () => {
    const meta = await sessionStore.createSession({
      title: '工作记录召回测试',
      projectSlug: 'dshproject',
      preset: 'engineering',
      date: new Date('2026-12-10T09:00:00.000Z'),
      shortId: 'recall',
    })
    await sessionStore.updatePage(meta.id, { facts: '（第 3 轮：改对了）' })
    await notes.append(meta.id, { text: '你看一下第一条，我觉得它记反了。', target: 'memory:note-1' })

    const result = await handlers.memory_recall(
      { sessionId: meta.id, turn: 3, preset: 'engineering', projectSlug: 'dshproject' } as never,
      { query: 'session:facts' } as never,
    )

    expect(result.text).toContain('第 3 轮：改对了')
    expect(result.text).toContain('没回的意见')
    expect(result.text).toContain('你看一下第一条')
    // The pointer she left at write time stays inline, so the model knows which entry.
    expect(result.text).toContain('memory:note-1')
  })

  it('still delivers the note when facts are empty', async () => {
    const meta = await sessionStore.createSession({
      title: '空 facts',
      projectSlug: 'dshproject',
      preset: 'engineering',
      date: new Date('2026-12-10T09:05:00.000Z'),
      shortId: 'empty1',
    })
    await notes.append(meta.id, { text: '先别按昨天那条决定做。' })

    const result = await handlers.memory_recall(
      { sessionId: meta.id, turn: 1, preset: 'engineering', projectSlug: 'dshproject' } as never,
      { query: 'session:facts' } as never,
    )

    expect(result.text).toContain('暂无 facts')
    expect(result.text).toContain('先别按昨天那条决定做')
  })

  it('drops a note from recall once the model has answered it', async () => {
    const meta = await sessionStore.createSession({
      title: '回过的就不带了',
      projectSlug: 'dshproject',
      preset: 'engineering',
      date: new Date('2026-12-10T09:10:00.000Z'),
      shortId: 'answered',
    })
    await notes.append(meta.id, { text: '这条记反了。' })
    // The model answers by writing under it, the way a person would in the file.
    const raw = await notes.readRaw(meta.id)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(
      createVaultPaths(join(tempDir, 'NarrativeVault')).sessionNotesFile({
        dateStamp: meta.id.slice(3, 11),
        shortId: meta.id.slice(12),
      }),
      `${raw}  → 已处理：写成了 note-2，旧的标作废\n`,
      'utf8',
    )

    const result = await handlers.memory_recall(
      { sessionId: meta.id, turn: 1, preset: 'engineering', projectSlug: 'dshproject' } as never,
      { query: 'session:facts' } as never,
    )
    expect(result.text).not.toContain('这条记反了')
  })
})
