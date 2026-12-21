/**
 * Integration tests for deterministic dream stage 1 (`src/core/dream-stage1.ts`):
 *  - expire drift → exact dedupe → tombstone suppression → stale evidence/source marking
 *  - run record + journal events, idempotent second pass, no_candidates path
 *  - snapshot rollback when a write fails midway
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createVaultPaths,
  DreamStage1Runner,
  DreamStore,
  FolioStore,
  LivingDocStore,
  MemoryStore,
  readTextIfExists,
  type VaultPaths,
} from '../src/core/index.js'

const NOW = new Date('2026-12-17T04:00:00.000Z')
const RUN_1 = 'run-20261217-aaaaaa'
const RUN_2 = 'run-20261217-bbbbbb'
const DREAM_RUN_ID = 'run-20261215-dream01'

describe('DreamStage1Runner', () => {
  let tmpDir: string
  let paths: VaultPaths
  let folioStore: FolioStore
  let livingDocs: LivingDocStore
  let memoryStore: MemoryStore
  let dreamStore: DreamStore
  let runner: DreamStage1Runner

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-stage1-'))
    paths = createVaultPaths(tmpDir)
    folioStore = new FolioStore(paths)
    livingDocs = new LivingDocStore(paths)
    memoryStore = new MemoryStore(paths)
    dreamStore = new DreamStore(paths)
    runner = new DreamStage1Runner(paths, dreamStore, memoryStore, folioStore, livingDocs)
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('runs expire → dedupe → tombstone suppression → stale check, writes run record + journal, and is idempotent', async () => {
    const s1 = await folioStore.createSession({
      title: '工作场一',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const s2 = await folioStore.createSession({
      title: '工作场二',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'bbbbbb',
      date: new Date('2026-12-02T04:00:00.000Z'),
    })
    const sealedSession = await folioStore.createSession({
      title: '将封存',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'cccccc',
      date: new Date('2026-12-03T04:00:00.000Z'),
    })
    await folioStore.appendTurn(sealedSession.meta.id, {
      turn: 1,
      userText: '这是将被封存的隐私内容。',
      assistantText: '好。',
    })
    await folioStore.sealSession(sealedSession.meta.id, {
      reason: '测试封存',
      now: new Date('2026-12-04T04:00:00.000Z'),
    })

    const mkMem = (shortId: string, origin: string, day: string, tones: readonly string[]) =>
      memoryStore.createMemory({
        kind: 'note',
        track: 'work',
        title: `记忆 ${shortId}`,
        body: `这是用于阶段一测试的手记正文，编号 ${shortId}。`,
        provenance: 'derived',
        originSessionId: origin,
        workspace: 'ws',
        tones: [...tones],
        shortId,
        now: new Date(`${day}T04:00:00.000Z`),
      })
    const m1 = await mkMem('m00001', s1.meta.id, '2026-12-01', ['镜面', '缓行'])
    const m2 = await mkMem('m00002', s1.meta.id, '2026-12-01', ['镜面', '缓行'])
    const m3 = await mkMem('m00003', s2.meta.id, '2026-12-02', ['镜面', '缓行'])
    const sealedOriginMemory = await mkMem('m00004', sealedSession.meta.id, '2026-12-03', ['镜面'])

    const driftExpired = await dreamStore.createDream({
      kind: 'drift',
      track: 'work',
      title: '到期的漂流梦',
      body: '这条漂流梦记已经到期，应当自动过期。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      dreamRunId: DREAM_RUN_ID,
      expiresAt: '2026-12-16T00:00:00.000Z',
      shortId: 'dr0001',
      now: new Date('2026-12-15T04:00:00.000Z'),
    })
    const driftFuture = await dreamStore.createDream({
      kind: 'drift',
      track: 'work',
      title: '未到期的漂流梦',
      body: '这条漂流梦记还没到期，应当保持有效。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      dreamRunId: DREAM_RUN_ID,
      expiresAt: '2026-12-25T00:00:00.000Z',
      shortId: 'dr0002',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })

    const dedupeOlder = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '重复梦记较早一张',
      body: '这是较早的一张同指纹梦记，应当被保留。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'dup001',
      now: new Date('2026-12-15T04:00:00.000Z'),
    })
    const dedupeNewer = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '重复梦记较晚一张',
      body: '这是较晚的一张同指纹梦记，应当被取代。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'dup002',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })

    await dreamStore.addTombstone({
      kind: 'thread',
      track: 'work',
      title: '被驳回的旧梦',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [s2.meta.id],
      reason: '用户驳回',
      now: new Date('2026-12-15T04:00:00.000Z'),
    })
    const tombstoneCard = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '命中墓碑的梦',
      body: '这张梦记的指纹命中墓碑，应当被自动抑制。',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [s2.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'sup001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })

    const staleMissing = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '证据缺失的梦',
      body: '这张梦记引用了不存在的证据记忆，应当标为待复核。',
      evidenceMemoryIds: ['decision-20261201-nosuch-0000'],
      sourceSessionIds: [s1.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'stale01',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const staleSealed = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '来源被封存的梦',
      body: '这张梦记的来源会话已经封存，应当标为待复核。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [sealedSession.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'stale02',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const staleClearInitial = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '待复核已恢复的梦',
      body: '这张梦记先前被标为待复核，但证据现在都有效。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'clear01',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const staleEvidenceOriginSealed = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '证据来源被封存的梦',
      body: '这张梦记列出的来源会话仍有效，但证据记忆本身的来源会话已经封存。',
      evidenceMemoryIds: [sealedOriginMemory.id],
      sourceSessionIds: [s1.meta.id],
      dreamRunId: DREAM_RUN_ID,
      shortId: 'stale03',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const staleClear = await dreamStore.updateDream(
      staleClearInitial,
      { staleEvidence: true, staleReason: '旧问题' },
      new Date('2026-12-16T08:00:00.000Z'),
    )

    await writeFile(
      join(paths.dreamsTrackDir('work'), 'dr-20261216-badbad.md'),
      '---\nid: "dr-20261216-badbad"\nkind: "prophecy"\nstatus: "active"\n---\n\n坏卡正文\n',
      'utf8',
    )

    const result = await runner.run({ track: 'work', now: NOW, runId: RUN_1 })
    expect(result.status).toBe('ready')
    expect(result.expiredDreamIds).toEqual([driftExpired.id])
    expect(result.supersededDreamIds).toEqual([dedupeNewer.id])
    expect(result.suppressedDreamIds).toEqual([tombstoneCard.id])
    expect([...result.staleMarkedDreamIds].sort()).toEqual(
      [staleMissing.id, staleSealed.id, staleEvidenceOriginSealed.id].sort(),
    )
    expect(result.staleClearedDreamIds).toEqual([staleClear.id])
    expect(result.warnings.join('\n')).toContain('dr-20261216-badbad.md')
    const expectedThreadMemoryIds = [m1.id, m2.id, m3.id].sort()
    expect(
      result.candidates.some(
        (c) => c.kind === 'thread' && c.memoryIds.join(',') === expectedThreadMemoryIds.join(','),
      ),
    ).toBe(true)

    expect((await dreamStore.getDream(driftExpired.id))?.status).toBe('expired')
    expect((await dreamStore.getDream(driftFuture.id))?.status).toBe('active')
    expect((await dreamStore.getDream(dedupeOlder.id))?.status).toBe('active')
    const dropped = await dreamStore.getDream(dedupeNewer.id)
    expect(dropped?.status).toBe('superseded')
    expect(dropped?.supersededBy).toBe(dedupeOlder.id)
    expect((await dreamStore.getDream(tombstoneCard.id))?.status).toBe('dismissed')
    const staleMissingAfter = await dreamStore.getDream(staleMissing.id)
    expect(staleMissingAfter?.staleEvidence).toBe(true)
    expect(staleMissingAfter?.staleReason).toContain('证据记忆不存在')
    const staleSealedAfter = await dreamStore.getDream(staleSealed.id)
    expect(staleSealedAfter?.staleEvidence).toBe(true)
    expect(staleSealedAfter?.staleReason).toContain('来源会话已封存')
    const staleEvidenceOriginSealedAfter = await dreamStore.getDream(staleEvidenceOriginSealed.id)
    expect(staleEvidenceOriginSealedAfter?.staleEvidence).toBe(true)
    expect(staleEvidenceOriginSealedAfter?.staleReason).toContain('证据记忆来源会话已封存')
    const staleClearAfter = await dreamStore.getDream(staleClear.id)
    expect(staleClearAfter?.staleEvidence).toBeUndefined()
    expect(staleClearAfter?.staleReason).toBeUndefined()

    expect(result.run.status).toBe('running')
    expect(result.run.startedAt).toBe(NOW.toISOString())
    expect(result.run.candidates).toEqual(result.candidates)
    expect(await dreamStore.readRun(RUN_1)).toEqual(result.run)
    expect(await readTextIfExists(paths.dreamRunFile(RUN_1))).not.toBeNull()

    const journalRaw = await readFile(paths.journalFile(), 'utf8')
    const entries = journalRaw
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    const events = entries.map((entry) => entry['event'])
    expect(events).toContain('dream.expire')
    expect(events).toContain('dream.dedupe')
    expect(events).toContain('dream.suppress')
    for (const entry of entries) {
      expect(entry['target']).toBe('dream')
      expect(entry['runType']).toBe('dream')
      expect(entry['track']).toBe('work')
      expect(entry['actor']).toBe('system')
    }
    expect(journalRaw).not.toContain('这条漂流梦记已经到期')
    const lineCountFirst = entries.length

    // Second pass with the same `now` is idempotent: no new state changes or journal lines
    const second = await runner.run({ track: 'work', now: NOW, runId: RUN_2 })
    expect(second.expiredDreamIds).toEqual([])
    expect(second.supersededDreamIds).toEqual([])
    expect(second.suppressedDreamIds).toEqual([])
    expect(second.staleMarkedDreamIds).toEqual([])
    expect(second.staleClearedDreamIds).toEqual([])
    expect(second.candidates).toEqual(result.candidates)
    const journalRaw2 = await readFile(paths.journalFile(), 'utf8')
    expect(journalRaw2.trim().split('\n')).toHaveLength(lineCountFirst)
  })

  it('marks no_candidates with zero LLM and writes a finished run record + journal run event', async () => {
    const result = await runner.run({ track: 'companion', now: NOW, runId: RUN_1 })
    expect(result.status).toBe('no_candidates')
    expect(result.candidates).toEqual([])
    expect(result.eligibleMemoryIds).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.run.status).toBe('no_candidates')
    expect(result.run.finishedAt).toBe(NOW.toISOString())
    expect(result.run.durationMs).toBe(0)
    expect(result.run.createdDreamIds).toEqual([])
    expect(await dreamStore.readRun(RUN_1)).toEqual(result.run)

    const entries = await livingDocs.listJournal('dream')
    expect(entries).toHaveLength(1)
    expect(entries[0]?.event).toBe('dream.run')
    expect(entries[0]?.actor).toBe('system')
    expect(entries[0]?.track).toBe('companion')
    expect(entries[0]?.meta).toMatchObject({
      runId: RUN_1,
      status: 'no_candidates',
      candidateCount: 0,
    })
  })

  it('rolls back all touched dream files, journal and run record if stage 1 fails midway', async () => {
    const s1 = await folioStore.createSession({
      title: '回滚场',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m1 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '回滚测试记忆',
      body: '用于回滚测试的一条手记正文。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'm00001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const mkExpiredDrift = (shortId: string, date: Date) =>
      dreamStore.createDream({
        kind: 'drift',
        track: 'work',
        title: `到期漂流 ${shortId}`,
        body: '这条漂流梦记应当到期，但回滚时恢复原状。',
        evidenceMemoryIds: [m1.id],
        sourceSessionIds: [s1.meta.id],
        dreamRunId: DREAM_RUN_ID,
        expiresAt: '2026-12-16T00:00:00.000Z',
        shortId,
        now: date,
      })
    const driftOne = await mkExpiredDrift('dr0001', new Date('2026-12-15T04:00:00.000Z'))
    const driftTwo = await mkExpiredDrift('dr0002', new Date('2026-12-16T04:00:00.000Z'))
    const rawOneBefore = await readFile(driftOne.filePath, 'utf8')
    const rawTwoBefore = await readFile(driftTwo.filePath, 'utf8')

    const journalPath = paths.journalFile()
    await livingDocs.appendJournal({
      target: 'memory',
      actor: 'human',
      reason: '此前留下的账本行',
      diffSummary: '无变化',
      now: new Date('2026-12-10T00:00:00.000Z'),
    })
    const journalBefore = await readFile(journalPath, 'utf8')

    const originalUpdate = dreamStore.updateDream.bind(dreamStore)
    let calls = 0
    dreamStore.updateDream = async (dream, mutation, now) => {
      calls += 1
      if (calls === 2) throw new Error('simulated stage1 failure')
      return originalUpdate(dream, mutation, now)
    }

    await expect(runner.run({ track: 'work', now: NOW, runId: RUN_1 })).rejects.toThrow(
      'simulated stage1 failure',
    )
    expect(calls).toBe(2)
    expect(await readFile(driftOne.filePath, 'utf8')).toBe(rawOneBefore)
    expect(await readFile(driftTwo.filePath, 'utf8')).toBe(rawTwoBefore)
    expect(await readFile(journalPath, 'utf8')).toBe(journalBefore)
    expect(await readTextIfExists(paths.dreamRunFile(RUN_1))).toBeNull()
  })
})
