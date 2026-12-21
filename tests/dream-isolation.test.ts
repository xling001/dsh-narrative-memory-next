/**
 * L2 isolation acceptance test:
 *  - unconfirmed dream cards stay out of standing snapshot, default recall and the garden graph
 *  - only human confirmation promotes a thread into an ordinary L1 memory
 *  - confirmed L1 then behaves like any other memory (graph / recall / pinned snapshot)
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NarrativeEngine } from '../src/core/index.js'

const NOW = new Date('2026-12-17T04:00:00.000Z')

describe('Dream layer isolation (L2 never leaks into L0/L1)', () => {
  let tmpDir: string
  let engine: NarrativeEngine

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-dream-isolation-'))
    engine = new NarrativeEngine({ vaultPath: tmpDir })
    await engine.ensureInitialized()
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('keeps unconfirmed cards out of snapshot/recall/graph and admits confirmed L1 as an ordinary memory', async () => {
    const s1 = await engine.folioStore.createSession({
      title: '工作场一',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const s2 = await engine.folioStore.createSession({
      title: '工作场二',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'bbbbbb',
      date: new Date('2026-12-02T04:00:00.000Z'),
    })
    const m1 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '手记一',
      body: '工作轨道上的第一条普通手记，讲的是如何拆分任务。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'm00001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '手记二',
      body: '工作轨道上的第二条普通手记，讲的是如何收束边界。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws',
      shortId: 'm00002',
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    const dreamTitle = '星河节奏暗号'
    const dreamBody = '把边界写清再动手，是跨场反复出现的节奏暗号。'
    const dream = await engine.dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: dreamTitle,
      body: dreamBody,
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'iso001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })

    const snapshotBefore = await engine.getStandingSnapshot(s1.meta.id)
    expect(snapshotBefore.text).not.toContain(dreamTitle)
    expect(snapshotBefore.text).not.toContain(dreamBody)
    const recallBefore = await engine.recall({
      sessionId: s1.meta.id,
      query: dreamTitle,
      callerPreset: 'engineering',
    })
    expect(recallBefore.text).not.toContain(dreamTitle)
    expect(recallBefore.text).not.toContain(dreamBody)
    const graphBefore = await engine.buildGardenGraph()
    expect(graphBefore.graph.nodes.some((node) => node.label.includes(dreamTitle))).toBe(false)
    expect(graphBefore.memories.some((memory) => memory.title === dreamTitle)).toBe(false)
    expect((await engine.memoryStore.listMemories()).map((memory) => memory.title).sort()).toEqual(
      ['手记一', '手记二'].sort(),
    )
    expect((await engine.getDreamEcho(s1.meta.id)).map((echo) => echo.id)).toEqual([dream.id])

    const confirmed = await engine.confirmDream({ dreamId: dream.id, now: NOW })
    const createdId = confirmed.createdMemoryId!
    const graphAfter = await engine.buildGardenGraph()
    const createdNode = graphAfter.graph.nodes.find((node) => node.memoryId === createdId)
    expect(createdNode?.kind).toBe('habit')
    expect(createdNode?.label).toBe(dreamTitle)
    const recallAfter = await engine.recall({
      sessionId: s1.meta.id,
      query: dreamTitle,
      callerPreset: 'engineering',
    })
    expect(recallAfter.text).toContain(dreamTitle)
    await engine.memoryStore.setPinned(createdId, true)
    engine.snapshotManager.clear(s1.meta.id)
    const snapshotAfter = await engine.getStandingSnapshot(s1.meta.id)
    expect(snapshotAfter.text).toContain(dreamTitle)
    const echoesAfter = await engine.getDreamEcho(s1.meta.id)
    expect(echoesAfter).toEqual([])
  })
})
