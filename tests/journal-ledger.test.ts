/**
 * C unified journal ledger tests:
 *  - single-session digest writes one `digest.run` summary row (counts only, no prose)
 *  - `listJournalEntries` tolerates legacy rows/unknown fields/corrupt lines, newest-first, limit
 *  - engine `listLedgerEntries` hides seal events and anything referencing a sealed session
 *  - digest rolls back if appending its ledger summary fails
 */

import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  NarrativeEngine,
  readTextIfExists,
  type JournalEntry,
  type LlmClient,
} from '../src/core/index.js'

describe('Unified journal ledger (C)', () => {
  let tmpDir: string
  let engine: NarrativeEngine

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-ledger-'))
    engine = new NarrativeEngine({ vaultPath: tmpDir })
    await engine.ensureInitialized()
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('appends one digest.run summary row per successful digest and none for skipped runs', async () => {
    const s = await engine.folioStore.createSession({
      title: '账本摘要测试',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-10T04:00:00.000Z'),
    })
    await engine.folioStore.appendTurn(s.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '我们决定把这个结论记录下来。',
      assistantText: '好。',
    })
    const llm: LlmClient = {
      async completeText() {
        return {
          provider: 'mock',
          model: 'test-model',
          text: JSON.stringify({
            memories: [
              {
                kind: 'decision',
                title: '一条决定',
                body: '这是本场决定正文，绝不应进入账本摘要行里。',
                provenance: 'derived',
              },
            ],
            horizon: { decision: 'no_change', reason: '无变化' },
          }),
        }
      },
    }
    const result = await engine.digestSession({
      sessionId: s.meta.id,
      llm,
      now: new Date('2026-12-11T04:00:00.000Z'),
    })
    expect(result.skipped).toBe(false)
    expect(result.createdMemoryIds).toHaveLength(1)

    const rows = await engine.livingDocs.listJournal('digest')
    expect(rows).toHaveLength(1)
    const row = rows[0]!
    expect(row).toMatchObject({
      target: 'digest',
      targetId: s.meta.id,
      actor: 'model',
      runType: 'digest',
      event: 'digest.run',
      track: 'work',
      meta: {
        sessionId: s.meta.id,
        created: 1,
        superseded: 0,
        revisited: 0,
        warnings: 0,
        remainingTurns: 0,
        promotedThroughTurn: 1,
      },
    })
    expect(row.reason).not.toContain('决定正文')
    expect(row.diffSummary).not.toContain('决定正文')
    const rawJournal = await readFile(engine.paths.journalFile(), 'utf8')
    expect(rawJournal).not.toContain('绝不应进入账本摘要行')

    const skipped = await engine.digestSession({
      sessionId: s.meta.id,
      llm,
      now: new Date('2026-12-11T05:00:00.000Z'),
    })
    expect(skipped.skipped).toBe(true)
    expect(await engine.livingDocs.listJournal('digest')).toHaveLength(1)
  })

  it('lists a unified newest-first journal, tolerating legacy rows and corrupt lines, excluding seal events and honoring limit', async () => {
    await engine.livingDocs.appendJournal({
      target: 'us',
      targetId: 'us',
      actor: 'human',
      reason: '旧格式行',
      diffSummary: '旧摘要',
      now: new Date('2026-12-01T00:00:00.000Z'),
    })
    await engine.livingDocs.appendJournal({
      target: 'dream',
      targetId: 'dr-x',
      actor: 'model',
      reason: '做梦',
      diffSummary: '梦摘要',
      runType: 'dream',
      event: 'dream.run',
      track: 'work',
      meta: { produced: 1 },
      now: new Date('2026-12-02T00:00:00.000Z'),
    })
    await engine.livingDocs.appendJournal({
      target: 'seal',
      targetId: 'ns-20261201-aaaaaa',
      actor: 'human',
      reason: '封存隐私',
      diffSummary: '封存了隐私内容',
      now: new Date('2026-12-03T00:00:00.000Z'),
    })
    const journalFile = engine.paths.journalFile()
    await appendFile(
      journalFile,
      `${JSON.stringify({
        id: 'jrn-legacy-unknown',
        target: 'legacy-thing',
        actor: 'human',
        timestamp: '2026-11-30T00:00:00.000Z',
        reason: '旧格式',
        diffSummary: '旧摘要',
        legacyExtra: '保留',
      })}\n`,
      'utf8',
    )
    await appendFile(journalFile, 'not json at all\n', 'utf8')
    await appendFile(journalFile, '{}\n', 'utf8')

    const entries = await engine.livingDocs.listJournalEntries()
    expect(entries.map((entry) => entry.target)).toEqual(['dream', 'us', 'legacy-thing'])
    expect(entries.some((entry) => entry.target === 'seal')).toBe(false)
    const legacy = entries.find((entry) => entry.id === 'jrn-legacy-unknown') as
      | (JournalEntry & { legacyExtra?: string })
      | undefined
    expect(legacy?.legacyExtra).toBe('保留')
    expect(legacy?.reason).toBe('旧格式')
    expect(legacy?.runType).toBeUndefined()

    expect((await engine.livingDocs.listJournalEntries({ limit: 2 })).map((entry) => entry.target)).toEqual([
      'dream',
      'us',
    ])
    expect((await engine.livingDocs.listJournalEntries({ limit: 0 }))).toEqual([])
  })

  it('hides seal events and any ledger entry referencing a sealed session', async () => {
    const sealed = await engine.folioStore.createSession({
      title: '将被封存',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const active = await engine.folioStore.createSession({
      title: '正常工作场',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'bbbbbb',
      date: new Date('2026-12-02T04:00:00.000Z'),
    })
    await engine.folioStore.appendTurn(sealed.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '这是封存会话里的话。',
      assistantText: '好。',
    })
    await engine.folioStore.appendTurn(active.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '正常工作场里的一句话。',
      assistantText: '好。',
    })
    const sealedMemory = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '封存记忆',
      body: '这条记忆来自即将封存的会话。',
      provenance: 'derived',
      originSessionId: sealed.meta.id,
      workspace: 'ws',
      shortId: 'm00001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const activeMemory = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '正常记忆',
      body: '这条记忆来自未封存的工作场。',
      provenance: 'derived',
      originSessionId: active.meta.id,
      workspace: 'ws',
      shortId: 'm00002',
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    await engine.setMemoryArchived(sealedMemory.id, true)
    await engine.setMemoryArchived(activeMemory.id, true)
    await engine.livingDocs.appendJournal({
      target: 'digest',
      targetId: sealed.meta.id,
      actor: 'model',
      reason: '封存场整理',
      diffSummary: '封存场摘要',
      runType: 'digest',
      event: 'digest.run',
      track: 'work',
      meta: { sessionId: sealed.meta.id, created: 0 },
      now: new Date('2026-12-05T00:00:00.000Z'),
    })
    await engine.livingDocs.appendJournal({
      target: 'dream',
      targetId: 'run-x',
      actor: 'model',
      reason: '引用封存来源的梦',
      diffSummary: '梦摘要',
      runType: 'dream',
      event: 'dream.run',
      track: 'work',
      meta: { sourceSessionIds: [sealed.meta.id] },
      now: new Date('2026-12-06T00:00:00.000Z'),
    })
    await engine.livingDocs.appendJournal({
      target: 'dream',
      targetId: 'dr-good',
      actor: 'human',
      reason: '正常梦事件',
      diffSummary: '正常摘要',
      runType: 'dream',
      event: 'dream.confirm',
      track: 'work',
      now: new Date('2026-12-07T00:00:00.000Z'),
    })
    await engine.sealSession(sealed.meta.id, '测试封存')

    const ledger = await engine.listLedgerEntries()
    expect(ledger.some((entry) => entry.target === 'seal')).toBe(false)
    expect(ledger.some((entry) => entry.targetId === sealed.meta.id)).toBe(false)
    expect(ledger.some((entry) => entry.target === 'memory' && entry.targetId === sealedMemory.id)).toBe(false)
    expect(ledger.some((entry) => entry.target === 'dream' && entry.targetId === 'run-x')).toBe(false)
    expect(ledger.some((entry) => entry.target === 'memory' && entry.targetId === activeMemory.id)).toBe(true)
    expect(ledger.some((entry) => entry.target === 'dream' && entry.targetId === 'dr-good')).toBe(true)
    const serialized = JSON.stringify(ledger)
    expect(serialized).not.toContain(sealed.meta.id)
    expect(serialized).not.toContain('封存记忆')
    for (let index = 1; index < ledger.length; index += 1) {
      expect(ledger[index - 1]!.timestamp >= ledger[index]!.timestamp).toBe(true)
    }
    const limited = await engine.listLedgerEntries({ limit: 1 })
    expect(limited).toHaveLength(1)
    expect(limited[0]).toEqual(ledger[0])
  })

  it('rolls back a digest when appending its ledger summary fails', async () => {
    const s = await engine.folioStore.createSession({
      title: '账本回滚测试',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'cccccc',
      date: new Date('2026-12-10T04:00:00.000Z'),
    })
    await engine.folioStore.appendTurn(s.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '我们决定采用新方案处理这件事。',
      assistantText: '好。',
    })
    const llm: LlmClient = {
      async completeText() {
        return {
          text: JSON.stringify({
            memories: [
              {
                kind: 'decision',
                title: '将被回滚的决定',
                body: '这条决定应当随账本写入失败一起回滚。',
                provenance: 'derived',
              },
            ],
            horizon: { decision: 'no_change', reason: '无变化' },
          }),
        }
      },
    }
    const journalPath = engine.paths.journalFile()
    const journalBefore = await readTextIfExists(journalPath)
    const originalAppend = engine.livingDocs.appendJournal.bind(engine.livingDocs)
    engine.livingDocs.appendJournal = async (input) => {
      if (input.event === 'digest.run') throw new Error('simulated ledger failure')
      return originalAppend(input)
    }
    await expect(
      engine.digestSession({
        sessionId: s.meta.id,
        llm,
        now: new Date('2026-12-11T04:00:00.000Z'),
      }),
    ).rejects.toThrow('simulated ledger failure')
    expect(await engine.memoryStore.listMemories({ tracks: ['work'] })).toHaveLength(0)
    expect((await engine.folioStore.readFolio(s.meta.id))?.meta.promotedThroughTurn).toBe(0)
    expect(await readTextIfExists(journalPath)).toBe(journalBefore)
    expect(await engine.livingDocs.listJournal('digest')).toHaveLength(0)
    expect(join(tmpDir, 'NarrativeVault')).toBe(engine.paths.root)
  })
})
