/**
 * Pure Read-Only Dream & Ledger View Projections (`src/core/dream-view.ts`):
 * Centralizes sealed-session & sealed-excerpt filtering across the human-facing
 * dream board, tombstone list, session dream echo, and unified journal ledger.
 */

import { dreamRecordFingerprint } from './dream-store.js'
import type {
  DreamEcho,
  DreamRecord,
  DreamTombstone,
  JournalEntry,
  MemoryRecord,
  MemoryTrack,
  SessionMeta,
} from './types.js'
import { detectSealedLeak } from './voice.js'

function buildSealedSessionIds(sessions: readonly SessionMeta[]): Set<string> {
  return new Set(sessions.filter((s) => s.status === 'sealed').map((s) => s.id))
}

function hasSealedEvidenceOrigin(
  evidenceMemoryIds: readonly string[],
  memoryById: ReadonlyMap<string, MemoryRecord>,
  sealedSessionIds: ReadonlySet<string>,
): boolean {
  return evidenceMemoryIds.some((id) => {
    const memory = memoryById.get(id)
    return memory !== undefined && sealedSessionIds.has(memory.originSessionId)
  })
}

function valueReferencesSealedSession(
  value: unknown,
  sealedSessionIds: ReadonlySet<string>,
  depth = 0,
): boolean {
  if (depth > 4) return false
  if (typeof value === 'string') return sealedSessionIds.has(value)
  if (Array.isArray(value)) {
    return value.some((item) => valueReferencesSealedSession(item, sealedSessionIds, depth + 1))
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((item) =>
      valueReferencesSealedSession(item, sealedSessionIds, depth + 1),
    )
  }
  return false
}

export function projectDreamCards(input: {
  readonly dreams: readonly DreamRecord[]
  readonly sessions: readonly SessionMeta[]
  readonly memories: readonly MemoryRecord[]
  readonly sealedSnippets: readonly string[]
}): DreamRecord[] {
  const sealedSessionIds = buildSealedSessionIds(input.sessions)
  const memoryById = new Map(input.memories.map((m) => [m.id, m]))
  return input.dreams.filter((dream) => {
    if (dream.sourceSessionIds.some((id) => sealedSessionIds.has(id))) return false
    if (hasSealedEvidenceOrigin(dream.evidenceMemoryIds, memoryById, sealedSessionIds)) return false
    if (detectSealedLeak(dream.title, input.sealedSnippets) !== null) return false
    if (detectSealedLeak(dream.body, input.sealedSnippets) !== null) return false
    if (
      dream.suggestedText !== undefined &&
      detectSealedLeak(dream.suggestedText, input.sealedSnippets) !== null
    ) {
      return false
    }
    return true
  })
}

export function projectDreamTombstones(input: {
  readonly entries: readonly DreamTombstone[]
  readonly track?: MemoryTrack
  readonly sessions: readonly SessionMeta[]
  readonly sealedSnippets: readonly string[]
}): DreamTombstone[] {
  const sealedSessionIds = buildSealedSessionIds(input.sessions)
  return input.entries.filter((entry) => {
    if (input.track !== undefined && entry.track !== input.track) return false
    if (entry.sourceSessionIds.some((id) => sealedSessionIds.has(id))) return false
    if (detectSealedLeak(entry.title, input.sealedSnippets) !== null) return false
    return true
  })
}

export function projectDreamEcho(input: {
  readonly sessionId: string
  readonly track: MemoryTrack
  readonly dreams: readonly DreamRecord[]
  readonly sessions: readonly SessionMeta[]
  readonly memories: readonly MemoryRecord[]
  readonly sealedSnippets: readonly string[]
}): DreamEcho[] {
  const sessionById = new Map(input.sessions.map((s) => [s.id, s]))
  const current = sessionById.get(input.sessionId)
  if (current === undefined || current.track !== input.track || current.status === 'sealed') return []

  const sealedSessionIds = buildSealedSessionIds(input.sessions)
  const memoryById = new Map(input.memories.map((m) => [m.id, m]))
  const echoes: DreamEcho[] = []

  for (const dream of input.dreams) {
    if (dream.status !== 'active' || dream.staleEvidence === true) continue
    if (!dream.sourceSessionIds.includes(input.sessionId)) continue
    const sourcesUsable = dream.sourceSessionIds.every((sourceId) => {
      const session = sessionById.get(sourceId)
      return session !== undefined && session.track === input.track && session.status !== 'sealed'
    })
    if (!sourcesUsable) continue
    if (hasSealedEvidenceOrigin(dream.evidenceMemoryIds, memoryById, sealedSessionIds)) continue
    if (
      detectSealedLeak(dream.title, input.sealedSnippets) !== null ||
      detectSealedLeak(dream.body, input.sealedSnippets) !== null
    ) {
      continue
    }
    echoes.push({
      id: dream.id,
      kind: dream.kind,
      title: dream.title,
      body: dream.body.length > 160 ? `${dream.body.slice(0, 159)}…` : dream.body,
      sourceMemoryIds: [...dream.evidenceMemoryIds],
      sourceSessionIds: [...dream.sourceSessionIds],
      createdAt: dream.createdAt,
      confidenceHash: dreamRecordFingerprint(dream),
    })
  }

  echoes.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  return echoes
}

export function projectLedgerEntries(input: {
  readonly entries: readonly JournalEntry[]
  readonly sessions: readonly SessionMeta[]
  readonly memories: readonly MemoryRecord[]
  readonly limit?: number
}): JournalEntry[] {
  const sealedSessionIds = buildSealedSessionIds(input.sessions)
  let filtered = [...input.entries]
  if (sealedSessionIds.size > 0) {
    const memoryById = new Map(input.memories.map((m) => [m.id, m]))
    filtered = filtered.filter((entry) => {
      if (entry.targetId !== undefined && sealedSessionIds.has(entry.targetId)) return false
      if (entry.target === 'memory' && entry.targetId !== undefined) {
        const memory = memoryById.get(entry.targetId)
        if (memory !== undefined && sealedSessionIds.has(memory.originSessionId)) return false
      }
      if (entry.meta !== undefined && valueReferencesSealedSession(entry.meta, sealedSessionIds)) {
        return false
      }
      return true
    })
  }
  if (input.limit === undefined) return filtered
  const limit = Number.isFinite(input.limit) ? Math.max(0, Math.floor(input.limit)) : 0
  return filtered.slice(0, limit)
}
