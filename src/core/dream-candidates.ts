/**
 * Deterministic dream candidate selection (`src/core/dream-candidates.ts`):
 *  - Reuses `buildGardenGraph` (communities, hubs, vitality, supersedes edges) — zero LLM, zero vectors.
 *  - Eligible pool: same-track `active` memories of kind decision/note/habit/motif whose origin
 *    session exists, belongs to the same track, and is not sealed.
 *  - `thread` candidates: community clusters with >=3 members over >=2 origin sessions and no
 *    existing active habit/motif (nor >=2 members already digested into one).
 *  - `doubt` candidates: page-annotation hits, faded/dormant memories, supersedes-chain members,
 *    and graph hubs; sorted annotation-first then vitality/updatedAt/id.
 *  - At most 3 `thread` candidates, then `doubt` fills up to the configured limit (default 5).
 *    Same input + same `now` yields byte-identical candidates; `candidateId` derives from fingerprints.
 */

import { createHash } from 'node:crypto'
import { dreamFingerprint } from './dream-store.js'
import { buildGardenGraph } from './graph.js'
import type {
  DreamRunCandidate,
  DreamTombstone,
  MemoryKind,
  MemoryRecord,
  MemoryTrack,
  SessionMeta,
  SessionNoteEntry,
} from './types.js'

const MAX_THREAD_CANDIDATES = 3
const MAX_CANDIDATES = 5
const CANDIDATE_POOL_KINDS = new Set<MemoryKind>(['decision', 'note', 'habit', 'motif'])
const DOUBT_ANNOTATION_RE = /(?:质疑|不确定|不成立|还成立吗|是否还成立|不对|错了|过时|推翻|怀疑|有误|站不住)/

export interface SelectDreamCandidatesInput {
  readonly track: MemoryTrack
  readonly now: Date
  readonly memories: readonly MemoryRecord[]
  readonly sessions: readonly SessionMeta[]
  readonly notesBySession?: ReadonlyMap<string, readonly SessionNoteEntry[]>
  readonly tombstones?: readonly Pick<DreamTombstone, 'fingerprint'>[]
  /** Total candidate queue size (1–5, default 5). Thread candidates remain capped at 3. */
  readonly maxCandidates?: number
}

export interface DreamCandidateSelection {
  readonly candidates: readonly DreamRunCandidate[]
  readonly eligibleMemoryIds: readonly string[]
  readonly warnings: readonly string[]
}

function candidateIdFor(fingerprint: string): string {
  return `cand-${createHash('sha256').update(fingerprint).digest('hex').slice(0, 12)}`
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)]
}

/**
 * Same-track eligible pool shared by candidate selection, stage 2 prompt whitelist,
 * and stage 2 validation: active decision/note/habit/motif whose origin session exists,
 * belongs to the same track, and is not sealed.
 */
export function getDreamEligibleMemories(input: {
  readonly track: MemoryTrack
  readonly memories: readonly MemoryRecord[]
  readonly sessions: readonly SessionMeta[]
}): MemoryRecord[] {
  const { track } = input
  const sessionById = new Map<string, SessionMeta>()
  for (const session of input.sessions) sessionById.set(session.id, session)
  return input.memories.filter((memory) => {
    if (memory.track !== track) return false
    if (memory.status !== 'active') return false
    if (!CANDIDATE_POOL_KINDS.has(memory.kind)) return false
    const origin = memory.originSessionId.trim()
    if (origin.length === 0) return false
    const session = sessionById.get(origin)
    if (session === undefined) return false
    if (session.track !== track) return false
    if (session.status === 'sealed') return false
    return true
  })
}

/** Select deterministic thread/doubt candidates for one track (see design doc §3). */
export function selectDreamCandidates(input: SelectDreamCandidatesInput): DreamCandidateSelection {
  const { track, now } = input
  const rawLimit = input.maxCandidates ?? MAX_CANDIDATES
  const totalCandidateLimit = Number.isFinite(rawLimit)
    ? Math.min(MAX_CANDIDATES, Math.max(1, Math.floor(rawLimit)))
    : MAX_CANDIDATES
  const threadCandidateLimit = Math.min(MAX_THREAD_CANDIDATES, totalCandidateLimit)
  const sessionById = new Map<string, SessionMeta>()
  for (const session of input.sessions) sessionById.set(session.id, session)

  const trackMemories = input.memories.filter((m) => m.track === track)
  const memoryById = new Map<string, MemoryRecord>()
  for (const memory of trackMemories) memoryById.set(memory.id, memory)

  const eligible = getDreamEligibleMemories({ track, memories: input.memories, sessions: input.sessions })
  const eligibleById = new Map<string, MemoryRecord>()
  for (const memory of eligible) eligibleById.set(memory.id, memory)

  // Annotation hits (only from same-track, non-sealed sessions)
  const noteHits = new Map<string, { reasons: string[]; sessionIds: string[] }>()
  const addNoteHit = (memoryId: string, reason: string, sessionId: string): void => {
    const hit = noteHits.get(memoryId) ?? { reasons: [], sessionIds: [] }
    if (!hit.reasons.includes(reason)) hit.reasons.push(reason)
    const sid = sessionId.trim()
    if (sid.length > 0 && !hit.sessionIds.includes(sid)) hit.sessionIds.push(sid)
    noteHits.set(memoryId, hit)
  }
  const notesBySession = input.notesBySession ?? new Map<string, readonly SessionNoteEntry[]>()
  for (const [sessionId, notes] of notesBySession.entries()) {
    const session = sessionById.get(sessionId)
    if (session === undefined || session.track !== track || session.status === 'sealed') continue
    for (const note of notes) {
      const targetId = note.target?.trim() ?? ''
      const targetMemory = targetId.length > 0 ? eligibleById.get(targetId) : undefined
      const textDoubts = DOUBT_ANNOTATION_RE.test(note.text)
      if (targetMemory !== undefined) {
        if (note.replies.length === 0) {
          addNoteHit(targetMemory.id, '页边批注指向该记忆且尚未回执', sessionId)
        }
        if (textDoubts) addNoteHit(targetMemory.id, '页边批注提出质疑', sessionId)
      }
      if (textDoubts) {
        for (const memory of eligible) {
          if (note.text.includes(memory.id)) {
            addNoteHit(memory.id, '页边批注提出质疑', sessionId)
          }
        }
      }
    }
  }

  const graph = buildGardenGraph({ memories: eligible, now })
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]))
  const hubSet = new Set(graph.hubIds)
  const tombstoneFingerprints = new Set((input.tombstones ?? []).map((entry) => entry.fingerprint))

  // ── thread candidates (community clusters) ────────────────────────────────
  const activeHabitMotifDigested = new Set<string>()
  for (const memory of eligible) {
    if (memory.kind !== 'habit' && memory.kind !== 'motif') continue
    for (const sourceId of memory.digestedIds) activeHabitMotifDigested.add(sourceId)
  }

  const communityMembers = new Map<number, MemoryRecord[]>()
  for (const node of graph.nodes) {
    const memory = eligibleById.get(node.id)
    if (memory === undefined) continue
    const list = communityMembers.get(node.community) ?? []
    list.push(memory)
    communityMembers.set(node.community, list)
  }

  interface ThreadEntry {
    readonly candidate: DreamRunCandidate
    readonly memberCount: number
    readonly earliestCreatedAt: string
    readonly idKey: string
  }
  const threadEntries: ThreadEntry[] = []
  for (const [community, members] of communityMembers.entries()) {
    if (members.length < 3) continue
    if (members.some((memory) => memory.kind === 'habit' || memory.kind === 'motif')) continue
    const memberIds = members.map((memory) => memory.id).sort()
    const memberSet = new Set(memberIds)
    const sessionIds = uniqueStrings(members.map((memory) => memory.originSessionId.trim()).filter((id) => id.length > 0)).sort()
    if (sessionIds.length < 2) continue
    const digestedOverlap = memberIds.filter((id) => activeHabitMotifDigested.has(id)).length
    if (digestedOverlap >= 2) continue
    const fingerprint = dreamFingerprint({
      kind: 'thread',
      track,
      evidenceMemoryIds: memberIds,
      sourceSessionIds: sessionIds,
    })
    if (tombstoneFingerprints.has(fingerprint)) continue
    const internalEdges = graph.edges.filter((edge) => memberSet.has(edge.source) && memberSet.has(edge.target)).length
    const earliestCreatedAt =
      members
        .map((memory) => memory.createdAt)
        .filter((value) => value.length > 0)
        .sort()[0] ?? ''
    threadEntries.push({
      candidate: {
        candidateId: candidateIdFor(fingerprint),
        kind: 'thread',
        memoryIds: memberIds,
        sourceSessionIds: sessionIds,
        fingerprint,
        reasons: [`社区簇 ${String(members.length)} 条记忆跨 ${String(sessionIds.length)} 场会话`],
        metrics: {
          memberCount: members.length,
          sessionCount: sessionIds.length,
          edgeCount: internalEdges,
        },
        community,
      },
      memberCount: members.length,
      earliestCreatedAt,
      idKey: memberIds.join(','),
    })
  }
  threadEntries.sort(
    (a, b) =>
      b.memberCount - a.memberCount ||
      a.earliestCreatedAt.localeCompare(b.earliestCreatedAt) ||
      a.idKey.localeCompare(b.idKey),
  )
  const threadCandidates = threadEntries.slice(0, threadCandidateLimit).map((entry) => entry.candidate)

  // ── doubt candidates (old-memory review) ─────────────────────────────────
  const replacedBy = new Map<string, string[]>()
  for (const memory of trackMemories) {
    for (const oldId of memory.supersedes) {
      const list = replacedBy.get(oldId) ?? []
      list.push(memory.id)
      replacedBy.set(oldId, list)
    }
  }

  interface DoubtEntry {
    readonly candidate: DreamRunCandidate
    readonly hasAnnotation: boolean
    readonly vitalityScore: number
    readonly updatedAt: string
    readonly id: string
  }
  const doubtEntries: DoubtEntry[] = []
  for (const memory of eligible) {
    const node = nodeById.get(memory.id)
    if (node === undefined) continue
    const reasons: string[] = []
    const contextIds = new Set<string>()

    const annotation = noteHits.get(memory.id)
    const hasAnnotation = annotation !== undefined && annotation.reasons.length > 0
    if (annotation !== undefined) reasons.push(...annotation.reasons)

    if (node.vitality.phase === 'faded' || node.vitality.phase === 'dormant') {
      reasons.push(`记忆活力为 ${node.vitality.phase}（${String(node.vitality.score)}）`)
    }

    const chainPeers: string[] = []
    for (const oldId of memory.supersedes) {
      chainPeers.push(oldId)
      if (memoryById.has(oldId)) contextIds.add(oldId)
    }
    for (const newerId of replacedBy.get(memory.id) ?? []) {
      chainPeers.push(newerId)
      if (memoryById.has(newerId)) contextIds.add(newerId)
    }
    if (memory.supersededBy !== undefined && memory.supersededBy.length > 0) {
      chainPeers.push(memory.supersededBy)
      if (memoryById.has(memory.supersededBy)) contextIds.add(memory.supersededBy)
    }
    if (chainPeers.length > 0) {
      reasons.push(`参与翻案链：${uniqueStrings(chainPeers).sort().join('、')}`)
    }
    if (hubSet.has(memory.id)) reasons.push('图谱枢纽（hub）')
    if (reasons.length === 0) continue

    contextIds.delete(memory.id)
    const contextMemoryIds = [...contextIds].sort()
    const sourceIds = new Set<string>()
    const origin = memory.originSessionId.trim()
    if (origin.length > 0) sourceIds.add(origin)
    for (const contextId of contextMemoryIds) {
      const context = memoryById.get(contextId)
      const contextOrigin = context?.originSessionId.trim() ?? ''
      if (contextOrigin.length === 0) continue
      const session = sessionById.get(contextOrigin)
      if (session !== undefined && session.track === track && session.status !== 'sealed') {
        sourceIds.add(contextOrigin)
      }
    }
    for (const sessionId of annotation?.sessionIds ?? []) {
      const session = sessionById.get(sessionId)
      if (session !== undefined && session.track === track && session.status !== 'sealed') {
        sourceIds.add(sessionId)
      }
    }
    const sourceSessionIds = [...sourceIds].sort()
    const fingerprint = dreamFingerprint({
      kind: 'doubt',
      track,
      evidenceMemoryIds: [memory.id],
      sourceSessionIds,
    })
    if (tombstoneFingerprints.has(fingerprint)) continue

    doubtEntries.push({
      candidate: {
        candidateId: candidateIdFor(fingerprint),
        kind: 'doubt',
        memoryIds: [memory.id],
        ...(contextMemoryIds.length > 0 ? { contextMemoryIds } : {}),
        sourceSessionIds,
        fingerprint,
        reasons: uniqueStrings(reasons),
        metrics: { vitalityScore: node.vitality.score, degree: node.degree },
      },
      hasAnnotation,
      vitalityScore: node.vitality.score,
      updatedAt: memory.updatedAt,
      id: memory.id,
    })
  }
  doubtEntries.sort(
    (a, b) =>
      Number(b.hasAnnotation) - Number(a.hasAnnotation) ||
      a.vitalityScore - b.vitalityScore ||
      a.updatedAt.localeCompare(b.updatedAt) ||
      a.id.localeCompare(b.id),
  )
  const remainingSlots = Math.max(0, totalCandidateLimit - threadCandidates.length)
  const doubtCandidates = doubtEntries.slice(0, remainingSlots).map((entry) => entry.candidate)

  return {
    candidates: [...threadCandidates, ...doubtCandidates],
    eligibleMemoryIds: eligible.map((memory) => memory.id).sort(),
    warnings: [],
  }
}
