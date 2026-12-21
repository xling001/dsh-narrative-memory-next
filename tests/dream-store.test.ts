/**
 * Pure unit tests for the dream layer L2 storage (`src/core/dream-store.ts`):
 *  - Dream card create / parse / state & stale mutations / unknown frontmatter preservation
 *  - Bad-card tolerance with warnings; text & kind gates; secret redaction; sealed leak gate
 *  - Tombstone persistence, deterministic fingerprints, dedupe, backup and corrupt-file tolerance
 *  - Run record write / read / list and path guards
 *  - Snapshot / rollback helpers
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createVaultPaths,
  DreamStore,
  dreamFingerprint,
  formatDreamId,
  formatDreamRunId,
  LENGTH_LIMITS,
  parseDreamDoc,
  restoreFileSnapshot,
  snapshotFiles,
  type CreateDreamInput,
  type DreamRunRecord,
  type VaultPaths,
} from '../src/core/index.js'

const NOW = new Date('2026-12-17T04:00:00.000Z')

describe('DreamStore (L2 contracts & storage)', () => {
  let tmpDir: string
  let paths: VaultPaths
  let store: DreamStore

  const baseInput = (overrides: Partial<CreateDreamInput> = {}): CreateDreamInput => ({
    kind: 'thread',
    track: 'work',
    title: '跨场反复出现的取舍节奏',
    body: '她总先把边界写清，再动手改最小的一处。',
    evidenceMemoryIds: ['decision-20261201-aa11-one', 'note-20261205-bb22-two'],
    sourceSessionIds: ['ns-20261201-1a2b3c', 'ns-20261205-4d5e6f'],
    dreamRunId: 'run-20261217-abcdef',
    shortId: 'a1b2c3',
    now: NOW,
    ...overrides,
  })

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-dream-'))
    paths = createVaultPaths(tmpDir)
    store = new DreamStore(paths)
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('builds dream paths safely and validates ids', () => {
    expect(paths.dreamsRoot()).toBe(join(tmpDir, 'Dreams'))
    expect(paths.dreamsTrackDir('work')).toBe(join(tmpDir, 'Dreams', 'Work'))
    expect(paths.dreamsTrackDir('companion')).toBe(join(tmpDir, 'Dreams', 'Companion'))
    expect(paths.dreamFile('work', { dateStamp: '20261217', shortId: 'a1b2c3' })).toBe(
      join(tmpDir, 'Dreams', 'Work', 'dr-20261217-a1b2c3.md'),
    )
    expect(() => paths.dreamFile('work', { dateStamp: '2026', shortId: 'a1b2c3' })).toThrow(/Invalid dream ref/)
    expect(() => paths.dreamFile('work', { dateStamp: '20261217', shortId: '../x' })).toThrow(/Invalid dream ref/)
    expect(paths.dreamsBackstageDir()).toBe(join(tmpDir, '.narrative', 'dreams'))
    expect(paths.dreamTombstonesFile()).toBe(join(tmpDir, '.narrative', 'dreams', 'tombstones.json'))
    expect(paths.dreamTombstonesBackupFile()).toBe(join(tmpDir, '.narrative', 'dreams', 'tombstones.backup.json'))
    expect(paths.dreamRunsDir()).toBe(join(tmpDir, '.narrative', 'dreams', 'runs'))
    expect(paths.dreamRunFile('run-20261217-abcdef')).toBe(
      join(tmpDir, '.narrative', 'dreams', 'runs', 'run-20261217-abcdef.json'),
    )
    expect(formatDreamId('20261217', 'a1b2c3')).toBe('dr-20261217-a1b2c3')
    expect(formatDreamRunId('20261217', 'abcdef')).toBe('run-20261217-abcdef')
    expect(() => paths.dreamRunFile('run-../bad')).toThrow(/Invalid dream runId/)
  })

  it('creates dream cards under Dreams/<Track>/ and round-trips frontmatter + body', async () => {
    const dream = await store.createDream(baseInput())
    expect(dream.id).toBe('dr-20261217-a1b2c3')
    expect(dream.filePath).toBe(join(tmpDir, 'Dreams', 'Work', 'dr-20261217-a1b2c3.md'))

    const raw = await readFile(dream.filePath, 'utf8')
    expect(raw).toContain('id: "dr-20261217-a1b2c3"')
    expect(raw).toContain('track: "work"')
    expect(raw).toContain('kind: "thread"')
    expect(raw).toContain('status: "active"')
    expect(raw).toContain(
      'evidenceMemoryIds: ["decision-20261201-aa11-one","note-20261205-bb22-two"]',
    )
    expect(raw).toContain('\n---\n\n她总先把边界写清')
    expect(raw.endsWith('\n')).toBe(true)
    expect(await readdir(paths.dreamsTrackDir('work'))).toEqual(['dr-20261217-a1b2c3.md'])

    const listed = await store.listDreams()
    expect(listed.warnings).toEqual([])
    expect(listed.dreams).toEqual([dream])
    expect(await store.getDream(dream.id)).toEqual(dream)

    const companion = await store.createDream(
      baseInput({ track: 'companion', shortId: 'b2c3d4', title: '陪伴轨的一张梦记' }),
    )
    expect(companion.filePath).toBe(join(tmpDir, 'Dreams', 'Companion', 'dr-20261217-b2c3d4.md'))
    expect((await store.listDreams({ tracks: ['work'] })).dreams).toHaveLength(1)
    expect((await store.listDreams({ tracks: ['companion'] })).dreams).toHaveLength(1)
    expect((await store.listDreams({ kind: 'thread', status: 'active' })).dreams).toHaveLength(2)
  })

  it('refuses to overwrite an existing dream card and leaves no temp files', async () => {
    const dream = await store.createDream(baseInput())
    const before = await readFile(dream.filePath, 'utf8')
    await expect(store.createDream(baseInput({ title: '另一张同名短 id 卡' }))).rejects.toThrow(/已存在/)
    expect(await readFile(dream.filePath, 'utf8')).toBe(before)
    expect(await readdir(paths.dreamsTrackDir('work'))).toEqual(['dr-20261217-a1b2c3.md'])
  })

  it('redacts secrets and enforces dream text, kind and sealed gates', async () => {
    const redacted = await store.createDream(
      baseInput({
        title: '用 sk-abcdefghijklmnop1234 调试后的取舍',
        body: '她先写清边界，再把 ghp_abcdefghijklmnopqrstuvwx 收好，最后只改一处。',
      }),
    )
    expect(redacted.title).toContain('[REDACTED_API_KEY]')
    expect(redacted.title).not.toContain('sk-abcdefghijklmnop1234')
    expect(redacted.body).toContain('[REDACTED_GH_TOKEN]')
    expect(redacted.body).not.toContain('ghp_abcdefghijklmnopqrstuvwx')

    await expect(store.createDream(baseInput({ shortId: 's00001', body: '太短' }))).rejects.toThrow(
      /LENGTH_UNDER_LIMIT/,
    )
    await expect(
      store.createDream(baseInput({ shortId: 's00002', title: '题'.repeat(LENGTH_LIMITS.dreamTitleMax + 1) })),
    ).rejects.toThrow(/LENGTH_OVER_LIMIT/)
    await expect(
      store.createDream(baseInput({ shortId: 's00003', body: '字'.repeat(LENGTH_LIMITS.dreamBodyMax + 1) })),
    ).rejects.toThrow(/LENGTH_OVER_LIMIT/)
    await expect(store.createDream(baseInput({ shortId: 's00004', evidenceMemoryIds: [] }))).rejects.toThrow(
      /缺少证据记忆/,
    )
    await expect(store.createDream(baseInput({ shortId: 's00005', sourceSessionIds: [] }))).rejects.toThrow(
      /缺少来源会话/,
    )
    await expect(store.createDream(baseInput({ shortId: 's00006', dreamRunId: '  ' }))).rejects.toThrow(
      /缺少 dreamRunId/,
    )
    await expect(
      store.createDream(
        baseInput({
          shortId: 's00007',
          body: '这一段里夹着被封存的原文片段，应当拦住。',
          sealedSnippets: ['被封存的原文片段'],
        }),
      ),
    ).rejects.toThrow(/封存泄漏/)

    await expect(store.createDream(baseInput({ shortId: 's00008', kind: 'drift' }))).rejects.toThrow(/expiresAt/)
    await expect(
      store.createDream(baseInput({ shortId: 's00009', kind: 'drift', expiresAt: '明天' })),
    ).rejects.toThrow(/expiresAt/)
    const drift = await store.createDream(
      baseInput({ shortId: 's00010', kind: 'drift', expiresAt: '2026-12-31T00:00:00.000Z' }),
    )
    expect(drift.kind).toBe('drift')
    expect(drift.expiresAt).toBe('2026-12-31T00:00:00.000Z')

    await expect(store.createDream(baseInput({ shortId: 's00011', kind: 'doubt' }))).rejects.toThrow(
      /suggestedAction/,
    )
    await expect(
      store.createDream(
        baseInput({
          shortId: 's00012',
          kind: 'doubt',
          suggestedAction: 'supersede',
          targetMemoryId: 'decision-20261201-aa11-one',
        }),
      ),
    ).rejects.toThrow(/suggestedText/)
    await expect(
      store.createDream(
        baseInput({
          shortId: 's00013',
          kind: 'doubt',
          suggestedAction: 'revisit',
          targetMemoryId: 'note-20261205-bb22-two',
          suggestedText: '原以为如此，后来发现另有原因。',
          evidenceMemoryIds: ['decision-20261201-aa11-one'],
        }),
      ),
    ).rejects.toThrow(/targetMemoryId 必须在 evidenceMemoryIds 中/)

    const doubt = await store.createDream(
      baseInput({
        shortId: 's00014',
        kind: 'doubt',
        suggestedAction: 'revisit',
        targetMemoryId: 'note-20261205-bb22-two',
        suggestedText: '原以为如此，后来发现另有原因。',
      }),
    )
    expect(doubt.suggestedAction).toBe('revisit')
    expect(doubt.targetMemoryId).toBe('note-20261205-bb22-two')
    expect(doubt.suggestedText).toBe('原以为如此，后来发现另有原因。')
  })

  it('tolerates malformed dream cards with warnings and preserves unknown frontmatter on update', async () => {
    const valid = await store.createDream(baseInput())
    const dir = paths.dreamsTrackDir('work')
    await writeFile(
      join(dir, 'dr-20261217-bad001.md'),
      '---\nid: "dr-20261217-bad001"\nkind: "prophecy"\nstatus: "active"\n---\n\n正文\n',
      'utf8',
    )
    await writeFile(
      join(dir, 'dr-20261217-bad002.md'),
      '---\nid: "dr-20261217-bad002"\nkind: "thread"\nstatus: "pending"\n---\n\n正文\n',
      'utf8',
    )
    await writeFile(
      join(dir, 'dr-20261217-bad003.md'),
      '---\nkind: "thread"\nstatus: "active"\n---\n\n正文\n',
      'utf8',
    )
    await writeFile(
      join(dir, 'dr-20261217-bad004.md'),
      '---\nid: "dr-20261217-bad004"\nkind: "doubt"\nstatus: "active"\nsuggestedAction: "delete"\n---\n\n正文\n',
      'utf8',
    )
    await writeFile(join(dir, 'notes.md'), 'not a dream card\n', 'utf8')

    const listed = await store.listDreams({ tracks: ['work'] })
    expect(listed.dreams.map((d) => d.id)).toEqual([valid.id])
    expect(listed.warnings).toHaveLength(4)
    const warnings = listed.warnings.join('\n')
    expect(warnings).toContain('prophecy')
    expect(warnings).toContain('pending')
    expect(warnings).toContain('缺少 id')
    expect(warnings).toContain('delete')

    const direct = parseDreamDoc(join(dir, 'dr-20261217-bad001.md'), 'work', '---\nid: "x"\nkind: "nope"\n---\n\n正文\n')
    expect(direct.ok).toBe(false)

    const raw = await readFile(valid.filePath, 'utf8')
    await writeFile(valid.filePath, raw.replace('\n---\n\n', '\ncustomKey: "keep-me"\n---\n\n'), 'utf8')
    const parsed = await store.getDream(valid.id)
    expect(parsed?.extraFrontmatter?.['customKey']).toBe('keep-me')
    const updated = await store.updateDream(
      parsed!,
      { status: 'confirmed', confirmedTargetId: 'habit-20261217-xxxx', confirmedAt: NOW.toISOString() },
      NOW,
    )
    expect(updated.status).toBe('confirmed')
    expect(updated.confirmedTargetId).toBe('habit-20261217-xxxx')

    const after = await readFile(valid.filePath, 'utf8')
    expect(after).toContain('customKey: "keep-me"')
    expect(after).toContain('status: "confirmed"')
    expect(after).toContain('confirmedTargetId: "habit-20261217-xxxx"')
  })

  it('updates dream state/stale flags and refuses to resurrect a deleted file', async () => {
    const dream = await store.createDream(baseInput())
    const stale = await store.updateDream(dream, { staleEvidence: true, staleReason: '来源会话已封存' }, NOW)
    expect(stale.staleEvidence).toBe(true)
    expect(stale.staleReason).toBe('来源会话已封存')
    const rawStale = await readFile(dream.filePath, 'utf8')
    expect(rawStale).toContain('staleEvidence: true')
    expect(rawStale).toContain('staleReason: "来源会话已封存"')

    const cleared = await store.updateDream(stale, { staleEvidence: false }, NOW)
    expect(cleared.staleEvidence).toBeUndefined()
    expect(cleared.staleReason).toBeUndefined()
    const rawCleared = await readFile(dream.filePath, 'utf8')
    expect(rawCleared).not.toContain('staleEvidence')
    expect(rawCleared).not.toContain('staleReason')

    const superseded = await store.updateDream(
      cleared,
      { status: 'superseded', supersededBy: 'dr-20261218-ffffff' },
      NOW,
    )
    expect(superseded.status).toBe('superseded')
    expect(superseded.supersededBy).toBe('dr-20261218-ffffff')
    expect((await store.listDreams({ status: 'active' })).dreams).toHaveLength(0)

    await rm(dream.filePath)
    await expect(store.updateDream(cleared, { status: 'dismissed' }, NOW)).rejects.toThrow(/不存在/)
  })

  it('persists tombstones with deterministic fingerprints, dedupe, backup and corrupt-file tolerance', async () => {
    const fpA = dreamFingerprint({
      kind: 'thread',
      track: 'work',
      evidenceMemoryIds: ['b', 'a'],
      sourceSessionIds: ['s2', 's1'],
    })
    const fpB = dreamFingerprint({
      kind: 'thread',
      track: 'work',
      evidenceMemoryIds: ['a', 'b', 'a'],
      sourceSessionIds: ['s1', 's2'],
    })
    expect(fpA).toBe(fpB)
    expect(fpA.startsWith('sha256:')).toBe(true)
    expect(
      dreamFingerprint({
        kind: 'doubt',
        track: 'work',
        evidenceMemoryIds: ['a', 'b'],
        sourceSessionIds: ['s1', 's2'],
      }),
    ).not.toBe(fpA)
    expect(
      dreamFingerprint({
        kind: 'thread',
        track: 'companion',
        evidenceMemoryIds: ['a', 'b'],
        sourceSessionIds: ['s1', 's2'],
      }),
    ).not.toBe(fpA)
    expect(
      dreamFingerprint({
        kind: 'thread',
        track: 'work',
        evidenceMemoryIds: ['a', 'b', 'c'],
        sourceSessionIds: ['s1', 's2'],
      }),
    ).not.toBe(fpA)

    const tombstoneInput = {
      kind: 'thread' as const,
      track: 'work' as const,
      title: '旧梦标题',
      evidenceMemoryIds: ['a', 'b'],
      sourceSessionIds: ['s1', 's2'],
      reason: '用户驳回',
      now: NOW,
    }
    const first = await store.addTombstone(tombstoneInput)
    expect(first.id).toMatch(/^tb-20261217-/)
    expect(first.fingerprint).toBe(fpA)
    const tombstoneFile = paths.dreamTombstonesFile()
    const rawFirst = await readFile(tombstoneFile, 'utf8')
    expect(JSON.parse(rawFirst)).toMatchObject({ version: 1 })
    expect(await store.readTombstones()).toMatchObject({ entries: [first], warnings: [] })

    const duplicate = await store.addTombstone(tombstoneInput)
    expect(duplicate.id).toBe(first.id)
    expect((await store.readTombstones()).entries).toHaveLength(1)

    const second = await store.addTombstone({
      kind: 'doubt',
      track: 'work',
      title: '第二个',
      evidenceMemoryIds: ['m1'],
      sourceSessionIds: ['s1'],
      reason: '再次驳回',
      now: NOW,
    })
    expect(second.id).not.toBe(first.id)
    expect((await store.readTombstones()).entries).toHaveLength(2)
    expect(await readFile(paths.dreamTombstonesBackupFile(), 'utf8')).toBe(rawFirst)

    expect(
      await store.isTombstoned({
        kind: 'thread',
        track: 'work',
        evidenceMemoryIds: ['b', 'a'],
        sourceSessionIds: ['s2', 's1'],
      }),
    ).toBe(true)
    expect(
      await store.findTombstone({
        kind: 'thread',
        track: 'companion',
        evidenceMemoryIds: ['a', 'b'],
        sourceSessionIds: ['s1', 's2'],
      }),
    ).toBeNull()
    expect(await store.removeTombstone('tb-missing')).toBeNull()
    const removed = await store.removeTombstone(first.id)
    expect(removed?.id).toBe(first.id)
    expect((await store.readTombstones()).entries.map((entry) => entry.id)).toEqual([second.id])

    await writeFile(tombstoneFile, '{not json', 'utf8')
    const corrupt = await store.readTombstones()
    expect(corrupt.entries).toEqual([])
    expect(corrupt.warnings[0]).toContain('损坏')

    const third = await store.addTombstone({
      kind: 'drift',
      track: 'companion',
      title: '第三张',
      evidenceMemoryIds: ['m2'],
      sourceSessionIds: ['s3'],
      reason: '知道了',
      now: NOW,
    })
    expect(await readFile(paths.dreamTombstonesBackupFile(), 'utf8')).toBe('{not json')
    expect((await store.readTombstones()).entries.map((entry) => entry.id)).toEqual([third.id])

    await writeFile(
      tombstoneFile,
      JSON.stringify({ version: 1, entries: [null, { id: 'x' }, third] }),
      'utf8',
    )
    const partial = await store.readTombstones()
    expect(partial.entries.map((entry) => entry.id)).toEqual([third.id])
    expect(partial.warnings).toHaveLength(2)
  })

  it('writes and lists run records by track and start time', async () => {
    const baseRun: DreamRunRecord = {
      version: 1,
      runId: 'run-20261217-aaaaaa',
      track: 'work',
      status: 'completed',
      startedAt: '2026-12-17T01:00:00.000Z',
      finishedAt: '2026-12-17T01:00:05.000Z',
      durationMs: 5000,
      candidates: [
        {
          candidateId: 'cand-1',
          kind: 'thread',
          memoryIds: ['m1', 'm2'],
          sourceSessionIds: ['s1', 's2'],
          fingerprint: 'sha256:x',
        },
      ],
      createdDreamIds: ['dr-20261217-a1b2c3'],
      discarded: [{ title: '坏卡', reason: 'LENGTH_OVER_LIMIT' }],
      warnings: ['第 4 条起丢弃'],
      model: 'fake/model',
    }
    const earlier: DreamRunRecord = {
      version: 1,
      runId: 'run-20261216-bbbbbb',
      track: 'companion',
      status: 'no_candidates',
      startedAt: '2026-12-16T01:00:00.000Z',
      candidates: [],
      createdDreamIds: [],
      discarded: [],
      warnings: [],
    }

    await store.writeRun(baseRun)
    await store.writeRun(earlier)
    const runRaw = await readFile(paths.dreamRunFile(baseRun.runId), 'utf8')
    expect(runRaw.endsWith('\n')).toBe(true)
    expect(await store.readRun(baseRun.runId)).toEqual(baseRun)
    expect(await store.readRun('run-20261217-ffffff')).toBeNull()
    expect((await store.listRuns('work')).map((run) => run.runId)).toEqual(['run-20261217-aaaaaa'])
    expect((await store.listRuns()).map((run) => run.runId)).toEqual([
      'run-20261217-aaaaaa',
      'run-20261216-bbbbbb',
    ])

    await writeFile(paths.dreamRunFile('run-20261217-cccccc'), 'not json', 'utf8')
    expect(await store.readRun('run-20261217-cccccc')).toBeNull()
    expect((await store.listRuns()).map((run) => run.runId)).toEqual([
      'run-20261217-aaaaaa',
      'run-20261216-bbbbbb',
    ])
  })

  it('snapshots and restores touched files for dream transaction rollback', async () => {
    const existing = join(tmpDir, 'Dreams', 'Work', 'dr-20261217-a1b2c3.md')
    await mkdir(join(tmpDir, 'Dreams', 'Work'), { recursive: true })
    await mkdir(join(tmpDir, '.narrative', 'dreams'), { recursive: true })
    await writeFile(existing, 'before\n', 'utf8')
    const absent = join(tmpDir, '.narrative', 'dreams', 'tombstones.json')

    const snap = await snapshotFiles([existing, absent, existing])
    expect(snap.files.size).toBe(2)
    await writeFile(existing, 'after\n', 'utf8')
    await writeFile(absent, '{"version":1,"entries":[]}\n', 'utf8')
    await restoreFileSnapshot(snap)

    expect(await readFile(existing, 'utf8')).toBe('before\n')
    await expect(readFile(absent, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
