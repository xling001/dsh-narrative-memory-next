/**
 * Dream stage 1 — deterministic, zero-LLM housekeeping (`src/core/dream-stage1.ts`).
 *
 * Fixed order (design doc §4):
 *  1. Read same-track dream cards (bad cards skipped with warnings).
 *  2. Expire active `drift` cards whose `expiresAt <= now`.
 *  3. Exact dedupe active cards by fingerprint (keep earliest createdAt, then id).
 *  4. Dismiss active cards whose fingerprint hits a tombstone (no new tombstone written).
 *  5. Mark / clear `staleEvidence` from evidence memories and source sessions.
 *  6. Select deterministic candidates and write the run record (or `no_candidates`).
 *
 * Writes only L2 (`Dreams/`, `.narrative/dreams/`, `.narrative/journal.jsonl`).
 * All touched files are snapshotted first and restored on any failure.
 */

import {
  dreamRecordFingerprint,
  isValidIsoTimestamp,
  restoreFileSnapshot,
  snapshotFiles,
  type DreamMutation,
  type DreamStore,
} from './dream-store.js'
import { selectDreamCandidates, type DreamCandidateSelection } from './dream-candidates.js'
import type { FolioStore } from './folio-store.js'
import type { LivingDocStore } from './living-doc.js'
import type { MemoryStore } from './memory-store.js'
import { formatDateStamp, formatDreamRunId, generateShortId, type VaultPaths } from './paths.js'
import type {
  DreamRecord,
  DreamRunCandidate,
  DreamRunRecord,
  MemoryTrack,
  SessionNoteEntry,
  WriteActor,
} from './types.js'

export interface DreamStage1RunInput {
  readonly track: MemoryTrack
  readonly now?: Date
  readonly runId?: string
  readonly maxCandidates?: number
}

export interface DreamStage1Result {
  readonly runId: string
  readonly track: MemoryTrack
  readonly status: 'ready' | 'no_candidates'
  readonly candidates: readonly DreamRunCandidate[]
  readonly eligibleMemoryIds: readonly string[]
  readonly warnings: readonly string[]
  readonly expiredDreamIds: readonly string[]
  readonly supersededDreamIds: readonly string[]
  readonly suppressedDreamIds: readonly string[]
  readonly staleMarkedDreamIds: readonly string[]
  readonly staleClearedDreamIds: readonly string[]
  readonly run: DreamRunRecord
}

interface PendingDreamJournal {
  readonly targetId?: string
  readonly actor: WriteActor
  readonly reason: string
  readonly diffSummary: string
  readonly event: string
  readonly meta: Readonly<Record<string, unknown>>
}

function applyMutation(dream: DreamRecord, mutation: DreamMutation, nowIso: string): DreamRecord {
  const staleFlag = mutation.staleEvidence ?? dream.staleEvidence === true
  const staleReasonCandidate = mutation.staleReason ?? dream.staleReason
  const staleReason =
    staleFlag && staleReasonCandidate !== undefined && staleReasonCandidate.trim().length > 0
      ? staleReasonCandidate.trim()
      : undefined
  const supersededBy = mutation.supersededBy ?? dream.supersededBy
  const {
    supersededBy: _oldSupersededBy,
    staleEvidence: _oldStaleEvidence,
    staleReason: _oldStaleReason,
    updatedAt: _oldUpdatedAt,
    ...base
  } = dream
  return {
    ...base,
    status: mutation.status ?? dream.status,
    updatedAt: nowIso,
    ...(supersededBy !== undefined && supersededBy.length > 0 ? { supersededBy } : {}),
    ...(staleFlag ? { staleEvidence: true } : {}),
    ...(staleReason !== undefined ? { staleReason } : {}),
  }
}

function mergeMutations(previous: DreamMutation | undefined, next: DreamMutation): DreamMutation {
  if (previous === undefined) return next
  const status = next.status ?? previous.status
  const supersededBy = next.supersededBy ?? previous.supersededBy
  const staleEvidence = next.staleEvidence ?? previous.staleEvidence
  const staleReason = next.staleReason ?? previous.staleReason
  return {
    ...(status === undefined ? {} : { status }),
    ...(supersededBy === undefined ? {} : { supersededBy }),
    ...(staleEvidence === undefined ? {} : { staleEvidence }),
    ...(staleReason === undefined ? {} : { staleReason }),
  }
}

export class DreamStage1Runner {
  constructor(
    private readonly paths: VaultPaths,
    private readonly dreamStore: DreamStore,
    private readonly memoryStore: MemoryStore,
    private readonly folioStore: FolioStore,
    private readonly livingDocs: LivingDocStore,
  ) {}

  async run(input: DreamStage1RunInput): Promise<DreamStage1Result> {
    const track = input.track
    const now = input.now ?? new Date()
    const nowIso = now.toISOString()
    const runId = input.runId ?? formatDreamRunId(formatDateStamp(now), generateShortId(6))
    const warnings: string[] = []
    const journalEvents: PendingDreamJournal[] = []

    const { dreams: loadedDreams, warnings: parseWarnings } = await this.dreamStore.listDreams({
      tracks: [track],
    })
    warnings.push(...parseWarnings)

    const [allMemories, sessions, tombstoneRead] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
      this.dreamStore.readTombstones(),
    ])
    warnings.push(...tombstoneRead.warnings)
    const tombstones = tombstoneRead.entries
    const tombstoneFingerprints = new Set(tombstones.map((entry) => entry.fingerprint))
    const memoryById = new Map(allMemories.map((memory) => [memory.id, memory]))
    const sessionById = new Map(sessions.map((session) => [session.id, session]))

    const notesBySession = new Map<string, readonly SessionNoteEntry[]>()
    for (const session of sessions) {
      if (session.track !== track || session.status === 'sealed') continue
      const folio = await this.folioStore.readFolio(session.id)
      if (folio !== null && folio.notes.length > 0) notesBySession.set(session.id, folio.notes)
    }

    const sortedDreams = [...loadedDreams].sort((a, b) => a.id.localeCompare(b.id))
    const current = new Map(sortedDreams.map((dream) => [dream.id, dream]))
    const plans = new Map<string, { original: DreamRecord; mutation: DreamMutation }>()
    const pushMutation = (dreamId: string, mutation: DreamMutation): void => {
      const existing = plans.get(dreamId)
      const original = existing?.original ?? current.get(dreamId)!
      plans.set(dreamId, { original, mutation: mergeMutations(existing?.mutation, mutation) })
      current.set(dreamId, applyMutation(current.get(dreamId)!, mutation, nowIso))
    }

    // ── 2. Expire drift cards ────────────────────────────────────────────────
    const expiredDreamIds: string[] = []
    for (const dream of sortedDreams) {
      if (dream.kind !== 'drift' || dream.status !== 'active') continue
      if (dream.expiresAt === undefined || !isValidIsoTimestamp(dream.expiresAt)) {
        warnings.push(`梦记 ${dream.id} 缺少有效 expiresAt，跳过过期检查`)
        continue
      }
      if (Date.parse(dream.expiresAt) <= now.getTime()) {
        pushMutation(dream.id, { status: 'expired' })
        expiredDreamIds.push(dream.id)
        journalEvents.push({
          targetId: dream.id,
          actor: 'system',
          reason: 'drift 梦记到期自动过期',
          diffSummary: `dream ${dream.id} 到期，状态 active → expired`,
          event: 'dream.expire',
          meta: {
            dreamId: dream.id,
            previousStatus: 'active',
            status: 'expired',
            expiresAt: dream.expiresAt,
          },
        })
      }
    }

    // ── 3. Exact dedupe active cards (keep earliest createdAt, tie id asc) ───
    const supersededDreamIds: string[] = []
    const activeGroups = new Map<string, DreamRecord[]>()
    for (const dream of current.values()) {
      if (dream.status !== 'active') continue
      const key = `${dream.kind}|${dreamRecordFingerprint(dream)}`
      const list = activeGroups.get(key) ?? []
      list.push(dream)
      activeGroups.set(key, list)
    }
    for (const key of [...activeGroups.keys()].sort()) {
      const group = activeGroups.get(key)!
      if (group.length < 2) continue
      const ordered = [...group].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      )
      const kept = ordered[0]!
      const dropped = ordered.slice(1)
      for (const dream of dropped) {
        pushMutation(dream.id, { status: 'superseded', supersededBy: kept.id })
        supersededDreamIds.push(dream.id)
      }
      journalEvents.push({
        targetId: kept.id,
        actor: 'system',
        reason: '精确去重：保留较早的同指纹梦记',
        diffSummary: `保留 ${kept.id}，其余 ${String(dropped.length)} 张同指纹梦记标为 superseded`,
        event: 'dream.dedupe',
        meta: { keptId: kept.id, supersededIds: dropped.map((dream) => dream.id), kind: kept.kind },
      })
    }

    // ── 4. Tombstone suppression (no new tombstone written) ──────────────────
    const suppressedDreamIds: string[] = []
    const activeAfterDedupe = [...current.values()]
      .filter((dream) => dream.status === 'active')
      .sort((a, b) => a.id.localeCompare(b.id))
    for (const dream of activeAfterDedupe) {
      const fingerprint = dreamRecordFingerprint(dream)
      if (!tombstoneFingerprints.has(fingerprint)) continue
      pushMutation(dream.id, { status: 'dismissed' })
      suppressedDreamIds.push(dream.id)
      journalEvents.push({
        targetId: dream.id,
        actor: 'system',
        reason: '命中驳回墓碑，自动抑制',
        diffSummary: `dream ${dream.id} 状态 active → dismissed（不新写墓碑）`,
        event: 'dream.suppress',
        meta: { dreamId: dream.id, fingerprint },
      })
    }

    // ── 5. Evidence / source stale check ─────────────────────────────────────
    const staleMarkedDreamIds: string[] = []
    const staleClearedDreamIds: string[] = []
    const activeAfterSuppress = [...current.values()]
      .filter((dream) => dream.status === 'active')
      .sort((a, b) => a.id.localeCompare(b.id))
    for (const dream of activeAfterSuppress) {
      const problems: string[] = []
      if (dream.evidenceMemoryIds.length === 0) problems.push('缺少证据记忆')
      for (const evidenceId of dream.evidenceMemoryIds) {
        const memory = memoryById.get(evidenceId)
        if (memory === undefined) {
          problems.push(`证据记忆不存在：${evidenceId}`)
          continue
        }
        if (memory.track !== track) {
          problems.push(`证据记忆不在本轨：${evidenceId}`)
          continue
        }
        if (memory.status !== 'active') {
          problems.push(`证据记忆状态为 ${memory.status}：${evidenceId}`)
        }
        const originSession = sessionById.get(memory.originSessionId)
        if (originSession === undefined) {
          problems.push(`证据记忆来源会话不存在：${evidenceId}`)
        } else if (originSession.track !== track) {
          problems.push(`证据记忆来源会话不在本轨：${evidenceId}`)
        } else if (originSession.status === 'sealed') {
          problems.push(`证据记忆来源会话已封存：${evidenceId}`)
        }
      }
      if (dream.sourceSessionIds.length === 0) problems.push('缺少来源会话')
      for (const sessionId of dream.sourceSessionIds) {
        const session = sessionById.get(sessionId)
        if (session === undefined) {
          problems.push(`来源会话不存在：${sessionId}`)
          continue
        }
        if (session.track !== track) {
          problems.push(`来源会话不在本轨：${sessionId}`)
          continue
        }
        if (session.status === 'sealed') {
          problems.push(`来源会话已封存：${sessionId}`)
        }
      }
      if (problems.length > 0) {
        const staleReason = problems.join('；')
        if (dream.staleEvidence !== true || dream.staleReason !== staleReason) {
          pushMutation(dream.id, { staleEvidence: true, staleReason })
          staleMarkedDreamIds.push(dream.id)
        }
      } else if (dream.staleEvidence === true) {
        pushMutation(dream.id, { staleEvidence: false })
        staleClearedDreamIds.push(dream.id)
      }
    }

    // ── 6. Candidate queue + run record ──────────────────────────────────────
    const selection: DreamCandidateSelection = selectDreamCandidates({
      track,
      now,
      memories: allMemories,
      sessions,
      notesBySession,
      tombstones,
      ...(input.maxCandidates === undefined ? {} : { maxCandidates: input.maxCandidates }),
    })
    warnings.push(...selection.warnings)

    const noCandidates = selection.candidates.length === 0
    const run: DreamRunRecord = {
      version: 1,
      runId,
      track,
      status: noCandidates ? 'no_candidates' : 'running',
      startedAt: nowIso,
      ...(noCandidates ? { finishedAt: nowIso, durationMs: 0 } : {}),
      candidates: selection.candidates,
      createdDreamIds: [],
      discarded: [],
      warnings: [...warnings],
    }
    if (noCandidates) {
      journalEvents.push({
        actor: 'system',
        reason: '做梦阶段 1：没有可用候选，零模型退出',
        diffSummary: `run ${runId} 候选 0 个`,
        event: 'dream.run',
        meta: { runId, status: 'no_candidates', candidateCount: 0 },
      })
    }

    // ── Transaction: snapshot all touched files, apply, rollback on error ────
    const changedFiles = [...new Set([...plans.values()].map((plan) => plan.original.filePath))]
    const runFile = this.paths.dreamRunFile(runId)
    const snapshot = await snapshotFiles([...changedFiles, this.paths.journalFile(), runFile])
    try {
      for (const dreamId of [...plans.keys()].sort()) {
        const plan = plans.get(dreamId)!
        await this.dreamStore.updateDream(plan.original, plan.mutation, now)
      }
      await this.dreamStore.writeRun(run)
      for (const event of journalEvents) {
        await this.livingDocs.appendJournal({
          target: 'dream',
          ...(event.targetId === undefined ? {} : { targetId: event.targetId }),
          actor: event.actor,
          reason: event.reason,
          diffSummary: event.diffSummary,
          runType: 'dream',
          event: event.event,
          track,
          meta: event.meta,
          now,
        })
      }
    } catch (error) {
      await restoreFileSnapshot(snapshot)
      throw error
    }

    return {
      runId,
      track,
      status: noCandidates ? 'no_candidates' : 'ready',
      candidates: selection.candidates,
      eligibleMemoryIds: selection.eligibleMemoryIds,
      warnings: [...warnings],
      expiredDreamIds,
      supersededDreamIds,
      suppressedDreamIds,
      staleMarkedDreamIds,
      staleClearedDreamIds,
      run,
    }
  }
}
