/**
 * Pure deterministic tests for dream candidate selection (`src/core/dream-candidates.ts`).
 */

import { describe, expect, it } from 'vitest'
import {
  dreamFingerprint,
  selectDreamCandidates,
  type MemoryRecord,
  type SessionMeta,
  type SessionNoteEntry,
} from '../src/core/index.js'

const NOW = new Date('2026-12-17T04:00:00.000Z')
const S1 = 'ns-20261201-aaaaaa'
const S2 = 'ns-20261202-bbbbbb'
const S3 = 'ns-20261203-cccccc'

function makeSession(id: string, overrides: Partial<SessionMeta> = {}): SessionMeta {
  return {
    id,
    shortId: id.slice(-6),
    dateStamp: '20261201',
    monthBucket: '2026-12',
    title: id,
    workspace: 'ws',
    track: 'work',
    preset: 'engineering',
    status: 'active',
    turnCount: 1,
    sceneCount: 0,
    promotedThroughTurn: 0,
    promotedNoteCount: 0,
    pageUpdatedAtTurn: 0,
    consecutiveFailures: 0,
    turnsRetentionDays: 30,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

/**
 * Unique Latin `tag` is the only token in title/body/tones, so different tags
 * never form accidental inferred edges while members sharing a tag cluster.
 */
function makeMem(id: string, tag: string, overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id,
    kind: 'note',
    track: 'work',
    title: tag,
    body: `${tag} ${tag} ${tag}`,
    provenance: 'derived',
    originSessionId: S1,
    originTurnIds: [],
    originSceneIds: [],
    workspace: 'ws',
    binding: 'workspace',
    status: 'active',
    tones: [`${tag}one`, `${tag}two`],
    pinned: false,
    supersedes: [],
    digestedIds: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    filePath: `/tmp/${id}.md`,
    ...overrides,
  }
}

describe('selectDreamCandidates', () => {
  it('selects a deterministic thread cluster and applies eligibility, habit/motif, digested, tombstone and verbatim exclusions', () => {
    const sessions = [
      makeSession(S1),
      makeSession(S2),
      makeSession(S3, { status: 'sealed' }),
    ]
    const memories: MemoryRecord[] = [
      // Primary cluster: 3 members across 2 sessions
      makeMem('m1', 'clusterone', { originSessionId: S1, createdAt: '2026-12-01T00:00:00.000Z' }),
      makeMem('m2', 'clusterone', { originSessionId: S1, createdAt: '2026-12-02T00:00:00.000Z' }),
      makeMem('m3', 'clusterone', { originSessionId: S2, createdAt: '2026-12-03T00:00:00.000Z' }),
      // Sealed source session: not eligible, must not join the cluster
      makeMem('m4', 'clusterone', { originSessionId: S3 }),
      // Single-session cluster: excluded
      makeMem('m5', 'singleone', { originSessionId: S1 }),
      makeMem('m6', 'singleone', { originSessionId: S1 }),
      makeMem('m7', 'singleone', { originSessionId: S1 }),
      // Cluster containing an active habit: excluded
      makeMem('m8', 'habitone', { originSessionId: S1, kind: 'habit' }),
      makeMem('m9', 'habitone', { originSessionId: S1 }),
      makeMem('m10', 'habitone', { originSessionId: S2 }),
      // Cluster with >=2 members already digested into an active motif: excluded
      makeMem('m11', 'wovenone', { originSessionId: S1 }),
      makeMem('m12', 'wovenone', { originSessionId: S1 }),
      makeMem('m13', 'wovenone', { originSessionId: S2 }),
      makeMem('h2', 'motifone', {
        kind: 'motif',
        originSessionId: S2,
        digestedIds: ['m11', 'm12'],
      }),
      // Tombstoned cluster: excluded
      makeMem('m14', 'stonedone', { originSessionId: S1 }),
      makeMem('m15', 'stonedone', { originSessionId: S1 }),
      makeMem('m16', 'stonedone', { originSessionId: S2 }),
      // Verbatim memories are never eligible
      makeMem('v1', 'verbone', { originSessionId: S1, kind: 'verbatim' }),
      makeMem('v2', 'verbone', { originSessionId: S1, kind: 'verbatim' }),
      makeMem('v3', 'verbone', { originSessionId: S2, kind: 'verbatim' }),
    ]
    const stonedFingerprint = dreamFingerprint({
      kind: 'thread',
      track: 'work',
      evidenceMemoryIds: ['m14', 'm15', 'm16'],
      sourceSessionIds: [S1, S2],
    })
    const input = {
      track: 'work' as const,
      now: NOW,
      memories,
      sessions,
      tombstones: [{ fingerprint: stonedFingerprint }],
    }

    const selection = selectDreamCandidates(input)
    expect(selection.warnings).toEqual([])
    const threads = selection.candidates.filter((c) => c.kind === 'thread')
    expect(threads).toHaveLength(1)
    expect(selection.candidates.length).toBeLessThanOrEqual(5)
    const candidate = threads[0]!
    expect(candidate.kind).toBe('thread')
    expect(candidate.memoryIds).toEqual(['m1', 'm2', 'm3'])
    expect(candidate.sourceSessionIds).toEqual([S1, S2])
    expect(candidate.fingerprint).toBe(
      dreamFingerprint({
        kind: 'thread',
        track: 'work',
        evidenceMemoryIds: ['m1', 'm2', 'm3'],
        sourceSessionIds: [S1, S2],
      }),
    )
    expect(candidate.candidateId).toMatch(/^cand-[0-9a-f]{12}$/)
    expect(typeof candidate.community).toBe('number')
    expect(candidate.metrics?.['memberCount']).toBe(3)
    expect(candidate.metrics?.['sessionCount']).toBe(2)
    expect(candidate.metrics?.['edgeCount']).toBeGreaterThanOrEqual(2)

    expect(selection.eligibleMemoryIds).toContain('m1')
    expect(selection.eligibleMemoryIds).not.toContain('m4')
    expect(selection.eligibleMemoryIds).not.toContain('v1')

    // Same input + same now => byte-identical result
    expect(selectDreamCandidates(input)).toEqual(selection)
  })

  it('builds doubt candidates from annotations, faded memories, supersedes chains and hubs with deterministic ordering', () => {
    const sessions = [makeSession(S1), makeSession(S2), makeSession(S3, { status: 'sealed' })]
    const oldDecision = makeMem('old1', 'oldtag', {
      kind: 'decision',
      status: 'superseded',
      originSessionId: S1,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    })
    const annotated = makeMem('a1', 'anntag', {
      originSessionId: S1,
      createdAt: '2025-02-01T00:00:00.000Z',
      updatedAt: '2025-02-01T00:00:00.000Z',
    })
    const chainNew = makeMem('b1', 'chaintag', {
      kind: 'decision',
      originSessionId: S2,
      supersedes: ['old1'],
      createdAt: '2026-12-15T00:00:00.000Z',
      updatedAt: '2026-12-15T00:00:00.000Z',
    })
    const fadedEarly = makeMem('f1', 'fadedone', {
      originSessionId: S1,
      createdAt: '2025-03-01T00:00:00.000Z',
      updatedAt: '2025-03-01T00:00:00.000Z',
    })
    const fadedLate = makeMem('f2', 'fadedtwo', {
      originSessionId: S2,
      createdAt: '2025-03-01T00:00:00.000Z',
      updatedAt: '2025-04-01T00:00:00.000Z',
    })
    const hub = makeMem('h1', 'hubtag', {
      originSessionId: S1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      relatedIds: ['p1', 'p2'],
    })
    const peerOne = makeMem('p1', 'peerone', { originSessionId: S1 })
    const peerTwo = makeMem('p2', 'peertwo', { originSessionId: S1 })
    const verbatimOld = makeMem('v1', 'oldverb', {
      kind: 'verbatim',
      originSessionId: S1,
      createdAt: '2025-01-01T00:00:00.000Z',
    })
    const sealedMemory = makeMem('sealed1', 'sealedtag', { originSessionId: S3, createdAt: '2025-01-01T00:00:00.000Z' })

    const notesBySession = new Map<string, SessionNoteEntry[]>([
      [
        S2,
        [
          { index: 0, text: '这条先记着', target: 'a1', replies: [] },
          { index: 1, text: 'a1 是否还成立，我有点怀疑', replies: [] },
        ],
      ],
    ])

    const selection = selectDreamCandidates({
      track: 'work',
      now: NOW,
      memories: [oldDecision, annotated, chainNew, fadedEarly, fadedLate, hub, peerOne, peerTwo, verbatimOld, sealedMemory],
      sessions,
      notesBySession,
    })

    const byTarget = new Map(selection.candidates.map((c) => [c.memoryIds[0]!, c]))
    // h1/p1/p2 share one session => no thread candidate
    expect(selection.candidates.every((c) => c.kind === 'doubt')).toBe(true)

    const a1 = byTarget.get('a1')
    expect(a1?.reasons?.some((r) => r.includes('尚未回执'))).toBe(true)
    expect(a1?.reasons?.some((r) => r.includes('提出质疑'))).toBe(true)
    expect(a1?.sourceSessionIds).toEqual([S1, S2])

    const b1 = byTarget.get('b1')
    expect(b1?.contextMemoryIds).toEqual(['old1'])
    expect(b1?.reasons?.some((r) => r.includes('翻案链'))).toBe(true)

    const h1 = byTarget.get('h1')
    expect(h1?.reasons).toContain('图谱枢纽（hub）')

    // old superseded memory, verbatim and sealed-origin memories are never targets
    expect(byTarget.has('old1')).toBe(false)
    expect(byTarget.has('v1')).toBe(false)
    expect(byTarget.has('sealed1')).toBe(false)

    // Annotation hits come first; then faded memories ordered by updatedAt; then vivid hubs/chain nodes
    expect(selection.candidates.map((c) => c.memoryIds[0])).toEqual(['a1', 'f1', 'f2', 'h1', 'b1'])

    // candidateId and fingerprint are content-derived and stable
    const repeat = selectDreamCandidates({
      track: 'work',
      now: NOW,
      memories: [oldDecision, annotated, chainNew, fadedEarly, fadedLate, hub, peerOne, peerTwo, verbatimOld, sealedMemory],
      sessions,
      notesBySession,
    })
    expect(repeat).toEqual(selection)
  })

  it('sorts thread candidates by size then earliest createdAt and caps total candidates at 5 (3 threads + remaining doubt)', () => {
    const sessions = [makeSession(S1), makeSession(S2)]
    const cluster = (prefix: string, tag: string, count: number, earliest: string): MemoryRecord[] => {
      const out: MemoryRecord[] = []
      for (let i = 1; i <= count; i += 1) {
        out.push(
          makeMem(`${prefix}${String(i)}`, tag, {
            originSessionId: i % 2 === 0 ? S2 : S1,
            createdAt: i === 1 ? earliest : '2026-12-05T00:00:00.000Z',
          }),
        )
      }
      return out
    }
    const memories: MemoryRecord[] = [
      ...cluster('big', 'bigtag', 4, '2026-12-10T00:00:00.000Z'),
      ...cluster('mid', 'midtag', 3, '2026-09-01T00:00:00.000Z'),
      ...cluster('drop', 'droptag', 3, '2026-10-01T00:00:00.000Z'),
      ...cluster('late', 'latetag', 3, '2026-11-01T00:00:00.000Z'),
      makeMem('d1', 'doubtone', { originSessionId: S1, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z' }),
      makeMem('d2', 'doubtwo', { originSessionId: S1, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-02-01T00:00:00.000Z' }),
      makeMem('d3', 'doubtthree', { originSessionId: S1, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-03-01T00:00:00.000Z' }),
      makeMem('d4', 'doubtfour', { originSessionId: S1, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-04-01T00:00:00.000Z' }),
    ]

    const selection = selectDreamCandidates({ track: 'work', now: NOW, memories, sessions })
    expect(selection.candidates).toHaveLength(5)
    expect(selection.candidates.slice(0, 3).map((c) => c.kind)).toEqual(['thread', 'thread', 'thread'])
    expect(selection.candidates[0]?.memoryIds).toEqual(['big1', 'big2', 'big3', 'big4'])
    expect(selection.candidates[1]?.memoryIds).toEqual(['mid1', 'mid2', 'mid3'])
    expect(selection.candidates[2]?.memoryIds).toEqual(['drop1', 'drop2', 'drop3'])
    // 'late' cluster dropped; only 2 doubt slots remain
    expect(selection.candidates.slice(3).map((c) => c.memoryIds[0])).toEqual(['d1', 'd2'])

    // Same selection deterministic
    expect(selectDreamCandidates({ track: 'work', now: NOW, memories, sessions })).toEqual(selection)

    // Configurable total candidate limit (used by 08 设置 dreamCandidateLimit)
    const limitedTwo = selectDreamCandidates({
      track: 'work',
      now: NOW,
      memories,
      sessions,
      maxCandidates: 2,
    })
    expect(limitedTwo.candidates.map((c) => c.kind)).toEqual(['thread', 'thread'])
    expect(limitedTwo.candidates.map((c) => c.memoryIds[0])).toEqual(['big1', 'mid1'])
    const limitedOne = selectDreamCandidates({
      track: 'work',
      now: NOW,
      memories,
      sessions,
      maxCandidates: 0,
    })
    expect(limitedOne.candidates).toHaveLength(1)

    // Track isolation: quick check using companion track yields no work candidates
    const companionSelection = selectDreamCandidates({ track: 'companion', now: NOW, memories, sessions })
    expect(companionSelection.candidates).toEqual([])
    expect(companionSelection.eligibleMemoryIds).toEqual([])
  })
})
