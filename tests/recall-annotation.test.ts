/**
 * The mailbox is only useful if the model actually receives it. `memory_recall`
 * on the current session used to return `facts` alone, which made "模型下次读这
 * 一场时会看到" untrue — this pins the note box into the returned payload.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createNarrativeToolHandlers } from '../src/dsh-bridge/tools.js'
import { SessionMailbox } from '../src/session-store/mailbox.js'
import { GlobalStore } from '../src/global-store/index.js'
import { createVaultPaths } from '../src/paths.js'
import { SessionStore } from '../src/session-store/index.js'

describe('recall carries the note box', () => {
  let tempDir: string
  let sessionStore: SessionStore
  let handlers: ReturnType<typeof createNarrativeToolHandlers>
  let mailbox: SessionMailbox

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-nm-recall-note-'))
    const paths = createVaultPaths(join(tempDir, 'NarrativeVault'))
    sessionStore = new SessionStore(paths)
    mailbox = new SessionMailbox(paths)
    handlers = createNarrativeToolHandlers({
      sessionStore,
      globalStore: new GlobalStore(paths),
      mailbox,
    })
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('appends the annotation to the facts recall for the current session', async () => {
    const meta = await sessionStore.createSession({
      title: '信箱召回测试',
      projectSlug: 'dshproject',
      preset: 'engineering',
      date: new Date('2026-12-10T09:00:00.000Z'),
      shortId: 'recall',
    })
    await sessionStore.updatePage(meta.id, { facts: '（第 3 轮：改对了）' })
    await mailbox.append(meta.id, { text: '你看一下第一条，我觉得它记反了。', target: 'memory:note-1' })

    const result = await handlers.memory_recall(
      { sessionId: meta.id, turn: 3, preset: 'engineering', projectSlug: 'dshproject' } as never,
      { query: 'session:facts' } as never,
    )

    expect(result.text).toContain('第 3 轮：改对了')
    expect(result.text).toContain('她留的话')
    expect(result.text).toContain('你看一下第一条')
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
    await mailbox.append(meta.id, { text: '先别按昨天那条决定做。' })

    const result = await handlers.memory_recall(
      { sessionId: meta.id, turn: 1, preset: 'engineering', projectSlug: 'dshproject' } as never,
      { query: 'session:facts' } as never,
    )

    expect(result.text).toContain('暂无 facts')
    expect(result.text).toContain('先别按昨天那条决定做')
  })
})
