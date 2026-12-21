/**
 * Human confirmation gate tests (`src/core/dream-confirm.ts`):
 *  - thread solidification creates L1 habit/motif + digested sources in one transaction
 *  - doubt adoption (supersede / revisit / archive), cross-session revisit requirement
 *  - drift has no confirm path; dismiss writes tombstone; removeTombstone lifts suppression
 *  - rollback on injected failure restores memory, dream, tombstones and journal
 */

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createVaultPaths,
  DreamConfirmService,
  DreamStore,
  FolioStore,
  LivingDocStore,
  MemoryStore,
  readTextIfExists,
  type VaultPaths,
} from '../src/core/index.js'

const NOW = new Date('2026-12-17T04:00:00.000Z')

describe('DreamConfirmService', () => {
  let tmpDir: string
  let paths: VaultPaths
  let folioStore: FolioStore
  let livingDocs: LivingDocStore
  let memoryStore: MemoryStore
  let dreamStore: DreamStore
  let service: DreamConfirmService

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-confirm-'))
    paths = createVaultPaths(tmpDir)
    folioStore = new FolioStore(paths)
    livingDocs = new LivingDocStore(paths)
    memoryStore = new MemoryStore(paths)
    dreamStore = new DreamStore(paths)
    service = new DreamConfirmService(paths, dreamStore, memoryStore, folioStore, livingDocs)
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  async function seedWork(): Promise<{
    s1: Awaited<ReturnType<FolioStore['createSession']>>
    s2: Awaited<ReturnType<FolioStore['createSession']>>
    m1: Awaited<ReturnType<MemoryStore['createMemory']>>
    m2: Awaited<ReturnType<MemoryStore['createMemory']>>
    m3: Awaited<ReturnType<MemoryStore['createMemory']>>
    thread: Awaited<ReturnType<DreamStore['createDream']>>
  }> {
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
    const m1 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '记忆一',
      body: '这是用于确认测试的第一条手记正文。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'm00001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m2 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '记忆二',
      body: '这是用于确认测试的第二条手记正文。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws',
      shortId: 'm00002',
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    const m3 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '待审旧记忆',
      body: '这条旧记忆将被梦层 doubt 采纳动作处理。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'm00003',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const thread = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '跨场反复的取舍节奏',
      body: '她总先把边界写清，再动手改最小的一处。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'th0001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    return { s1, s2, m1, m2, m3, thread }
  }

  it('thread confirm creates L1 habit with digested sources and marks the dream confirmed', async () => {
    const { s1, s2, m1, m2, thread } = await seedWork()

    const result = await service.confirm({ dreamId: thread.id, now: NOW })
    expect(result.kind).toBe('thread')
    expect(result.createdMemoryId).toBeDefined()
    const created = await memoryStore.getMemory(result.createdMemoryId!)
    expect(created).not.toBeNull()
    expect(created?.kind).toBe('habit')
    expect(created?.track).toBe('work')
    expect(created?.provenance).toBe('derived')
    expect(created?.originSessionId).toBe([s1.meta.id, s2.meta.id].sort()[0])
    expect(created?.evidenceSessionIds).toEqual([s1.meta.id, s2.meta.id].sort())
    expect(created?.digestedIds).toEqual([m1.id, m2.id].sort())
    expect(created?.supersedes).toEqual([])
    expect(created?.workspace).toBe('ws')
    expect(created?.binding).toBe('detached')
    expect(created?.title).toBe(thread.title)
    expect(created?.body).toBe(thread.body)

    const dreamAfter = await dreamStore.getDream(thread.id)
    expect(dreamAfter?.status).toBe('confirmed')
    expect(dreamAfter?.confirmedTargetId).toBe(created!.id)
    expect(dreamAfter?.confirmedAt).toBe(NOW.toISOString())

    const m1After = await memoryStore.getMemory(m1.id)
    const m2After = await memoryStore.getMemory(m2.id)
    expect(m1After?.status).toBe('digested')
    expect(m1After?.digestedInto).toBe(created!.id)
    expect(m1After?.body).toBe(m1.body)
    expect(m2After?.status).toBe('digested')
    expect(m2After?.digestedInto).toBe(created!.id)

    const journal = await livingDocs.listJournal('dream')
    const confirmEntries = journal.filter((entry) => entry.event === 'dream.confirm')
    expect(confirmEntries).toHaveLength(1)
    expect(confirmEntries[0]).toMatchObject({
      target: 'dream',
      targetId: thread.id,
      actor: 'human',
      runType: 'dream',
      track: 'work',
    })
    expect(confirmEntries[0]?.meta).toMatchObject({
      dreamId: thread.id,
      targetId: created!.id,
      targetKind: 'habit',
      digestedCount: 2,
    })

    // confirmed card can no longer be confirmed again
    await expect(service.confirm({ dreamId: thread.id, now: NOW })).rejects.toThrow(/仅 active 梦记可确认/)
    // work track cannot solidify into motif
    const another = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '另一张工作梦记',
      body: '工作轨梦记不应允许固化为织线。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'th0002',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    await expect(
      service.confirm({ dreamId: another.id, targetKind: 'motif', now: NOW }),
    ).rejects.toThrow(/不允许固化为 motif/)
    expect((await dreamStore.getDream(another.id))?.status).toBe('active')
  })

  it('companion thread can explicitly solidify into a motif', async () => {
    const c1 = await folioStore.createSession({
      title: '陪伴一',
      workspace: 'companionroom',
      preset: 'companion',
      shortId: 'cccccc',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const c2 = await folioStore.createSession({
      title: '陪伴二',
      workspace: 'companionroom',
      preset: 'companion',
      shortId: 'dddddd',
      date: new Date('2026-12-02T04:00:00.000Z'),
    })
    const cm1 = await memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '陪伴手记一',
      body: '这是陪伴轨用于织线固化测试的第一条手记。',
      provenance: 'derived',
      originSessionId: c1.meta.id,
      shortId: 'cm0001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const cm2 = await memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '陪伴手记二',
      body: '这是陪伴轨用于织线固化测试的第二条手记。',
      provenance: 'derived',
      originSessionId: c2.meta.id,
      shortId: 'cm0002',
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    const dream = await dreamStore.createDream({
      kind: 'thread',
      track: 'companion',
      title: '陪伴轨的一条织线',
      body: '她总在夜里把话放慢，先听我说完再回应。',
      evidenceMemoryIds: [cm1.id, cm2.id],
      sourceSessionIds: [c1.meta.id, c2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'th0003',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const result = await service.confirm({ dreamId: dream.id, targetKind: 'motif', now: NOW })
    expect(result.kind).toBe('thread')
    const created = await memoryStore.getMemory(result.createdMemoryId!)
    expect(created?.kind).toBe('motif')
    expect(created?.track).toBe('companion')
    expect(created?.evidenceSessionIds).toEqual([c1.meta.id, c2.meta.id].sort())
    expect(created?.digestedIds).toEqual([cm1.id, cm2.id].sort())
    expect(created?.binding).toBe('detached')
  })

  it('rolls back created memory, digested sources, dream card and journal when a write fails', async () => {
    const { s1, s2, m1, m2, thread } = await seedWork()
    const journalPath = paths.journalFile()
    await livingDocs.appendJournal({
      target: 'memory',
      actor: 'human',
      reason: '先前留下的账本行',
      diffSummary: '无变化',
      now: new Date('2026-12-10T00:00:00.000Z'),
    })
    const journalBefore = await readFile(journalPath, 'utf8')
    const rawM1Before = await readFile(m1.filePath, 'utf8')
    const rawM2Before = await readFile(m2.filePath, 'utf8')
    const rawDreamBefore = await readFile(thread.filePath, 'utf8')

    const filesBefore = await readdir(paths.memoriesTrackDir('work'))
    const memoryIdsBefore = (await memoryStore.listMemories({ tracks: ['work'] }))
      .map((m) => m.id)
      .sort()
    const originalAppend = livingDocs.appendJournal.bind(livingDocs)
    livingDocs.appendJournal = async (input) => {
      if (input.event === 'dream.confirm') throw new Error('simulated journal failure')
      return originalAppend(input)
    }

    await expect(service.confirm({ dreamId: thread.id, now: NOW })).rejects.toThrow(
      /已完整回滚/,
    )
    expect(await readdir(paths.memoriesTrackDir('work'))).toEqual(filesBefore)
    expect((await memoryStore.listMemories({ tracks: ['work'] })).map((m) => m.id).sort()).toEqual(
      memoryIdsBefore,
    )
    expect(await readFile(m1.filePath, 'utf8')).toBe(rawM1Before)
    expect(await readFile(m2.filePath, 'utf8')).toBe(rawM2Before)
    expect((await memoryStore.getMemory(m1.id))?.status).toBe('active')
    expect((await memoryStore.getMemory(m2.id))?.status).toBe('active')
    expect(await readFile(thread.filePath, 'utf8')).toBe(rawDreamBefore)
    expect((await dreamStore.getDream(thread.id))?.status).toBe('active')
    expect(await readFile(journalPath, 'utf8')).toBe(journalBefore)
    expect(s1.meta.id).not.toBe(s2.meta.id)
    // silence unused marker
    expect(paths.memoriesTrackDir('work').endsWith('Work')).toBe(true)
  })

  it('adopts doubt supersede / revisit / archive using existing semantics and rejects missing cross-session source', async () => {
    const { s1, s2, m1, m3 } = await seedWork()
    // supersede
    const supersedeDream = await dreamStore.createDream({
      kind: 'doubt',
      track: 'work',
      title: '旧决定需要更正',
      body: '这条旧记忆的结论需要被标明不再成立。',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      suggestedAction: 'supersede',
      targetMemoryId: m3.id,
      suggestedText: '原以为这条旧记忆仍成立，后来发现需要修正边界。',
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'db0001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const supersedeResult = await service.confirm({ dreamId: supersedeDream.id, now: NOW })
    expect(supersedeResult).toMatchObject({ kind: 'doubt', targetMemoryId: m3.id, action: 'supersede' })
    const m3After = await memoryStore.getMemory(m3.id)
    expect(m3After?.status).toBe('superseded')
    expect(m3After?.supersededReason).toBe('原以为这条旧记忆仍成立，后来发现需要修正边界。')
    expect(m3After?.supersededBy).toBeUndefined()
    expect(m3After?.body).toBe(m3.body)
    expect((await dreamStore.getDream(supersedeDream.id))?.status).toBe('confirmed')

    // revisit (cross-session source: target origin s1, first other source s2)
    const m4 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '需要回看的记忆',
      body: '这条记忆需要在另一场会话里补一段后来再看。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'm00004',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const revisitDream = await dreamStore.createDream({
      kind: 'doubt',
      track: 'work',
      title: '后来再看这张',
      body: '这条旧线索值得在另一场会话里补一句回看。',
      evidenceMemoryIds: [m4.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      suggestedAction: 'revisit',
      targetMemoryId: m4.id,
      suggestedText: '现在回头看，这条线索仍有效，只是要补一句边界。',
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'db0002',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const revisitResult = await service.confirm({ dreamId: revisitDream.id, now: NOW })
    expect(revisitResult).toMatchObject({ kind: 'doubt', targetMemoryId: m4.id, action: 'revisit' })
    const m4After = await memoryStore.getMemory(m4.id)
    expect(m4After?.status).toBe('active')
    const m4Raw = await readFile(m4.filePath, 'utf8')
    expect(m4Raw).toContain('## 后来再看')
    expect(m4Raw).toContain(`来自 [[${s2.meta.id}]]`)
    expect(m4Raw).toContain('现在回头看，这条线索仍有效')
    const revisitJournal = (await livingDocs.listJournal('dream')).find(
      (entry) => entry.event === 'dream.confirm' && entry.targetId === revisitDream.id,
    )
    expect(revisitJournal?.meta).toMatchObject({ action: 'revisit', fromSessionId: s2.meta.id })

    // missing cross-session source => rejected without changes
    const m5 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '只有同场来源的记忆',
      body: '这条记忆只有本场来源，不能追加跨场回看。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'm00005',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const rawM5Before = await readFile(m5.filePath, 'utf8')
    const noCrossDream = await dreamStore.createDream({
      kind: 'doubt',
      track: 'work',
      title: '缺少跨场来源的回看',
      body: '只在同一场来源里，不该允许追加后来再看。',
      evidenceMemoryIds: [m5.id],
      sourceSessionIds: [s1.meta.id],
      suggestedAction: 'revisit',
      targetMemoryId: m5.id,
      suggestedText: '现在回头看，这条仍然值得补一句。',
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'db0003',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    await expect(service.confirm({ dreamId: noCrossDream.id, now: NOW })).rejects.toThrow(/缺少跨场来源/)
    expect(await readFile(m5.filePath, 'utf8')).toBe(rawM5Before)
    expect((await dreamStore.getDream(noCrossDream.id))?.status).toBe('active')

    // archive
    const m6 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '该沉入冷库的记忆',
      body: '这条记忆已经陈旧，适合沉入冷库保留。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws',
      shortId: 'm00006',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const archiveDream = await dreamStore.createDream({
      kind: 'doubt',
      track: 'work',
      title: '旧条目该沉入冷库',
      body: '这条旧记忆已经没有日常效用，可以归档。',
      evidenceMemoryIds: [m6.id],
      sourceSessionIds: [s2.meta.id],
      suggestedAction: 'archive',
      targetMemoryId: m6.id,
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'db0004',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const archiveResult = await service.confirm({ dreamId: archiveDream.id, now: NOW })
    expect(archiveResult).toMatchObject({ kind: 'doubt', targetMemoryId: m6.id, action: 'archive' })
    expect((await memoryStore.getMemory(m6.id))?.status).toBe('archived')
    expect((await dreamStore.getDream(archiveDream.id))?.status).toBe('confirmed')

    // stale cards cannot be confirmed
    const staleDream = await dreamStore.createDream({
      kind: 'doubt',
      track: 'work',
      title: '证据有变的梦',
      body: '这张梦记已经标记为证据有变，待复核。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      suggestedAction: 'archive',
      targetMemoryId: m1.id,
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'db0005',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    await dreamStore.updateDream(staleDream, { staleEvidence: true, staleReason: '来源会话已封存' }, NOW)
    await expect(service.confirm({ dreamId: staleDream.id, now: NOW })).rejects.toThrow(/待复核/)

    // drift has no confirm entry
    const driftDream = await dreamStore.createDream({
      kind: 'drift',
      track: 'work',
      title: '一条漂流梦',
      body: '这条漂流梦记只能驳回或等待到期。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      expiresAt: '2026-12-25T00:00:00.000Z',
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'dr0001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    await expect(service.confirm({ dreamId: driftDream.id, now: NOW })).rejects.toThrow(/没有固化入口/)
    expect((await dreamStore.getDream(driftDream.id))?.status).toBe('active')
  })

  it('dismiss writes a tombstone (thread and drift), removeTombstone lifts it, and dismiss rolls back on failure', async () => {
    const { s1, s2, m1, m2, thread } = await seedWork()
    const dismissed = await service.dismiss(thread.id, NOW)
    expect(dismissed.dream.status).toBe('dismissed')
    expect(dismissed.tombstone.kind).toBe('thread')
    expect(dismissed.tombstone.track).toBe('work')
    const tombstonesAfterDismiss = await dreamStore.readTombstones()
    expect(tombstonesAfterDismiss.entries).toHaveLength(1)
    expect(tombstonesAfterDismiss.entries[0]?.id).toBe(dismissed.tombstone.id)
    expect(await dreamStore.isTombstoned({
      kind: 'thread',
      track: 'work',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
    })).toBe(true)
    await expect(service.dismiss(thread.id, NOW)).rejects.toThrow(/仅 active 梦记可驳回/)

    const drift = await dreamStore.createDream({
      kind: 'drift',
      track: 'work',
      title: '知道了的漂流梦',
      body: '这条漂流梦记点知道了之后应当写入墓碑。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      expiresAt: '2026-12-25T00:00:00.000Z',
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'dr0001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const driftDismissed = await service.dismiss(drift.id, NOW)
    expect(driftDismissed.dream.status).toBe('dismissed')
    expect(driftDismissed.tombstone.kind).toBe('drift')
    expect((await dreamStore.readTombstones()).entries).toHaveLength(2)

    const journalAfterDismiss = await livingDocs.listJournal('dream')
    const dismissEntries = journalAfterDismiss.filter((entry) => entry.event === 'dream.dismiss')
    expect(dismissEntries).toHaveLength(2)
    expect(dismissEntries.every((entry) => entry.actor === 'human' && entry.target === 'dream')).toBe(true)
    expect(dismissEntries[0]?.meta).toMatchObject({
      dreamId: thread.id,
      kind: 'thread',
      tombstoneId: dismissed.tombstone.id,
    })

    // remove unknown tombstone
    expect(await service.removeTombstone('tb-missing', NOW)).toBeNull()
    const removed = await service.removeTombstone(driftDismissed.tombstone.id, NOW)
    expect(removed?.id).toBe(driftDismissed.tombstone.id)
    expect((await dreamStore.readTombstones()).entries).toHaveLength(1)
    const tombstoneEvents = (await livingDocs.listJournal('dream')).filter(
      (entry) => entry.event === 'dream.tombstone',
    )
    expect(tombstoneEvents).toHaveLength(1)
    expect(tombstoneEvents[0]).toMatchObject({ actor: 'human', targetId: driftDismissed.tombstone.id })
    expect(tombstoneEvents[0]?.meta).toMatchObject({ tombstoneId: driftDismissed.tombstone.id })

    // rollback on dismiss failure (fresh card & fresh journal check)
    const another = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '驳回失败的梦',
      body: '这张梦记在驳回写账本时模拟失败并应整体回滚。',
      evidenceMemoryIds: [m1.id, m1.id],
      sourceSessionIds: [s1.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'th0009',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const rawAnotherBefore = await readFile(another.filePath, 'utf8')
    const tombstonesBefore = await readFile(paths.dreamTombstonesFile(), 'utf8')
    const journalBefore = await readFile(paths.journalFile(), 'utf8')
    const originalAppend = livingDocs.appendJournal.bind(livingDocs)
    livingDocs.appendJournal = async (input) => {
      if (input.event === 'dream.dismiss') throw new Error('simulated dismiss journal failure')
      return originalAppend(input)
    }
    await expect(service.dismiss(another.id, NOW)).rejects.toThrow(/已完整回滚/)
    expect(await readFile(another.filePath, 'utf8')).toBe(rawAnotherBefore)
    expect((await dreamStore.getDream(another.id))?.status).toBe('active')
    expect(await readFile(paths.dreamTombstonesFile(), 'utf8')).toBe(tombstonesBefore)
    expect(await readFile(paths.journalFile(), 'utf8')).toBe(journalBefore)
    expect(await readTextIfExists(paths.dreamTombstonesFile())).not.toBeNull()
  })

  it('deletes an unconfirmed dream file without touching L1 or tombstones, and rolls back when journaling fails', async () => {
    const { s1, s2, m1, m2, thread } = await seedWork()
    const dismissed = await service.dismiss(thread.id, NOW)
    const memoryIdsBefore = (await memoryStore.listMemories()).map((memory) => memory.id).sort()
    const journalBeforeDelete = await readFile(paths.journalFile(), 'utf8')

    const deleted = await service.deleteDream(thread.id, NOW)
    expect(deleted).toEqual({ dreamId: thread.id, kind: 'thread', previousStatus: 'dismissed' })
    expect(await readTextIfExists(thread.filePath)).toBeNull()
    expect(await dreamStore.getDream(thread.id)).toBeNull()
    expect((await memoryStore.listMemories()).map((memory) => memory.id).sort()).toEqual(memoryIdsBefore)
    expect((await memoryStore.getMemory(m1.id))?.status).toBe('active')
    expect((await memoryStore.getMemory(m2.id))?.status).toBe('active')
    expect((await dreamStore.readTombstones()).entries.map((entry) => entry.id)).toEqual([
      dismissed.tombstone.id,
    ])
    const deleteEntries = (await livingDocs.listJournal('dream')).filter(
      (entry) => entry.event === 'dream.delete',
    )
    expect(deleteEntries).toHaveLength(1)
    expect(deleteEntries[0]).toMatchObject({
      target: 'dream',
      targetId: thread.id,
      actor: 'human',
      runType: 'dream',
      track: 'work',
    })
    expect(deleteEntries[0]?.meta).toEqual({
      dreamId: thread.id,
      kind: 'thread',
      previousStatus: 'dismissed',
    })
    expect(await readFile(paths.journalFile(), 'utf8')).not.toBe(journalBeforeDelete)

    // Deleting an active card directly writes no tombstone.
    const activeAgain = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '将被直接删除的梦',
      body: '直接删除只移除梦记文件，不写墓碑，也不碰正式记忆。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'del002',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const direct = await service.deleteDream(activeAgain.id, NOW)
    expect(direct.previousStatus).toBe('active')
    expect(await readTextIfExists(activeAgain.filePath)).toBeNull()
    expect((await dreamStore.readTombstones()).entries).toHaveLength(1)

    // Journal failure rolls the deleted file back.
    const rollbackCard = await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '删除回滚的梦',
      body: '删除梦记时写账本失败，应当恢复梦记文件与账本。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'del003',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const rawBefore = await readFile(rollbackCard.filePath, 'utf8')
    const journalBefore = await readFile(paths.journalFile(), 'utf8')
    const originalAppend = livingDocs.appendJournal.bind(livingDocs)
    livingDocs.appendJournal = async (input) => {
      if (input.event === 'dream.delete') throw new Error('simulated delete journal failure')
      return originalAppend(input)
    }
    await expect(service.deleteDream(rollbackCard.id, NOW)).rejects.toThrow(/已回滚/)
    expect(await readFile(rollbackCard.filePath, 'utf8')).toBe(rawBefore)
    expect(await dreamStore.getDream(rollbackCard.id)).not.toBeNull()
    expect(await readFile(paths.journalFile(), 'utf8')).toBe(journalBefore)
  })

  it('refuses to delete a confirmed dream card because it is L1 provenance', async () => {
    const { thread } = await seedWork()
    const confirmed = await service.confirm({ dreamId: thread.id, now: NOW })
    expect(confirmed.createdMemoryId).toBeDefined()
    await expect(service.deleteDream(thread.id, NOW)).rejects.toThrow(/已固化的梦记/)
    expect((await dreamStore.getDream(thread.id))?.status).toBe('confirmed')
    expect(await readTextIfExists(thread.filePath)).not.toBeNull()
  })
})
