/**
 * Pure domain types for Narrative & Garden Memory (`src/core/`).
 * Strictly zero host, Cordis, HTTP, or UI dependencies.
 */

export const MEMORY_TRACKS = ['work', 'companion'] as const
export type MemoryTrack = (typeof MEMORY_TRACKS)[number]

export const SCENE_PRESETS = ['engineering', 'legal', 'writing', 'companion', 'general', 'unknown'] as const
export type ScenePreset = (typeof SCENE_PRESETS)[number]

/**
 * Unified 5 active memory kinds (work uses decision/verbatim/note/habit;
 * companion uses verbatim/habit/motif/note).
 */
export const MEMORY_KINDS = ['decision', 'verbatim', 'note', 'habit', 'motif'] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

export const MEMORY_STATUSES = ['active', 'superseded', 'digested', 'archived'] as const
export type MemoryStatus = (typeof MEMORY_STATUSES)[number]

export const MEMORY_PROVENANCES = ['original', 'migrated', 'derived', 'echo'] as const
export type MemoryProvenance = (typeof MEMORY_PROVENANCES)[number]

export type MemoryBinding = 'session' | 'workspace' | 'detached'
export type SessionStatus = 'active' | 'dirty' | 'promoted' | 'archived' | 'sealed'
export type WriteActor = 'human' | 'model' | 'system'
export type LivingDocTarget = 'us' | 'horizon' | 'portrait' | 'climate'

export interface TrackRules {
  /** Raw host preset names that always map to companion track (case-insensitive). */
  readonly companionPresets?: readonly string[]
  /** Workspace names or paths where every session belongs to companion track. */
  readonly companionWorkspaces?: readonly string[]
}

export interface ContrastExample {
  readonly aspect: string
  readonly prefer: string
  readonly avoid: string
  readonly why: string
}

export interface NarrativeStyle {
  readonly version: number
  readonly userReferenceLabel: string
  /** Optional light supplement to host chat presets (empty by default = zero interference). */
  readonly personaSupplement?: string
  /** Governs how the model writes memories during digestion, NOT chat roleplay. */
  readonly writingFloor: readonly string[]
  readonly contrastExamples: readonly ContrastExample[]
}

export interface StyleReadResult {
  readonly style: NarrativeStyle
  readonly source: 'file' | 'default' | 'corrupted'
  readonly error?: string
  readonly rawText?: string
}

export interface TrackQuota {
  readonly track: MemoryTrack
  readonly label: string
  readonly maxPerDigest: Readonly<Record<MemoryKind, number>>
  readonly voiceLine: string
}

export interface SessionPageSections {
  readonly now: string
  readonly facts: string
  readonly open: string
}

export interface SessionScene {
  readonly id: string
  readonly turn: number
  readonly turnId?: string
  readonly title: string
  readonly body: string
  readonly provenance: Exclude<MemoryProvenance, 'echo'>
  readonly quote?: string
  readonly quoteVerified?: boolean
  readonly toolRef?: string
  readonly tinted?: boolean
  readonly createdAt: string
}

export interface SessionNoteEntry {
  readonly index: number
  readonly text: string
  readonly target?: string
  readonly replies: readonly string[]
}

export interface SessionMeta {
  readonly id: string
  readonly shortId: string
  readonly dateStamp: string
  readonly monthBucket: string
  readonly title: string
  readonly workspace: string
  readonly track: MemoryTrack
  readonly preset: ScenePreset
  readonly status: SessionStatus
  readonly turnCount: number
  readonly sceneCount: number
  readonly promotedThroughTurn: number
  readonly promotedNoteCount: number
  readonly pageUpdatedAtTurn: number
  readonly consecutiveFailures: number
  readonly turnsRetentionDays: number
  readonly createdAt: string
  readonly updatedAt: string
}

export interface SessionFolio {
  readonly meta: SessionMeta
  readonly page: SessionPageSections
  readonly scenes: readonly SessionScene[]
  readonly notes: readonly SessionNoteEntry[]
  readonly filePath: string
}

export interface RawTurn {
  readonly turnId: string
  readonly turn: number
  readonly timestamp: string
  readonly userText: string
  readonly assistantText: string
  readonly actions?: readonly string[]
  readonly sealed?: boolean
  readonly synthetic?: boolean
}

export interface ArchivedEvidence {
  readonly sessionId: string
  readonly turnId: string
  readonly turn: number
  readonly timestamp: string
  readonly userText: string
  readonly actions?: readonly string[]
}

export interface UsDoc {
  readonly standing: string
  readonly season: string
  readonly updatedAt: string
  readonly lastEditedBy: WriteActor
  readonly version: number
}

export interface HorizonDoc {
  readonly standing: string
  readonly season: string
  readonly updatedAt: string
  readonly lastEditedBy: WriteActor
  readonly consecutiveNoChangeCount: number
  readonly version: number
}

export interface PortraitDoc {
  readonly body: string
  readonly updatedAt: string
  readonly lastEditedBy: WriteActor
  readonly version: number
}

export interface WorkspaceClimateDoc {
  readonly workspace: string
  readonly pitfalls: string
  readonly rhythm: string
  readonly tone: string
  readonly userReferenceLabel: string
  readonly updatedAt: string
  readonly lastEditedBy: WriteActor
  readonly version: number
}

export interface MemoryRecord {
  readonly id: string
  readonly kind: MemoryKind
  readonly track: MemoryTrack
  readonly title: string
  readonly body: string
  readonly provenance: Exclude<MemoryProvenance, 'echo'>
  readonly originSessionId: string
  readonly originTurnIds: readonly string[]
  readonly originSceneIds: readonly string[]
  readonly evidenceSessionIds?: readonly string[]
  readonly workspace: string
  readonly binding: MemoryBinding
  readonly status: MemoryStatus
  readonly quote?: string
  readonly toolRef?: string
  readonly tones: readonly string[]
  readonly pinned: boolean
  readonly pinnedAt?: string
  readonly supersededBy?: string
  readonly supersededReason?: string
  readonly supersedes: readonly string[]
  readonly digestedIds: readonly string[]
  readonly digestedInto?: string
  readonly relatedIds?: readonly string[]
  readonly recallCount?: number
  readonly lastRecalledAt?: string
  readonly model?: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly filePath: string
  readonly extraFrontmatter?: Readonly<Record<string, string | number | boolean | readonly string[]>>
}

export interface JournalEntry {
  readonly id: string
  readonly target: LivingDocTarget | 'memory' | 'seal' | 'digest' | 'dream'
  readonly targetId?: string
  readonly actor: WriteActor
  readonly timestamp: string
  readonly reason: string
  readonly diffSummary: string
  readonly historyFile?: string
  readonly runType?: 'digest' | 'dream'
  readonly event?: string
  readonly track?: MemoryTrack
  readonly meta?: Readonly<Record<string, unknown>>
}

export interface LlmRequest {
  readonly step: string
  readonly system: string
  readonly user: string
  readonly maxOutputTokens: number
  readonly thinkingBudget: number
}

export interface LlmResponse {
  readonly text: string
  readonly provider?: string
  readonly model?: string
}

export interface LlmClient {
  completeText(request: LlmRequest, signal: AbortSignal): Promise<LlmResponse>
}

export interface NeighborhoodEdge {
  readonly relation:
    | 'supersedes'
    | 'superseded_by'
    | 'digested_from'
    | 'digested_into'
    | 'origin_session'
    | 'user_note'
    | 'manual_link'
  readonly targetId: string
  readonly label: string
  readonly excerpt: string
  readonly status?: string
}

export type MemoryVitalityPhase = 'vivid' | 'settling' | 'faded' | 'dormant'

export interface MemoryVitality {
  readonly score: number
  readonly phase: MemoryVitalityPhase
  readonly ageDays: number
  readonly reason: string
}

export type GraphEdgeKind = 'supersedes' | 'digested' | 'manual' | 'wikilink' | 'inferred'

export interface GardenGraphNode {
  readonly id: string
  readonly memoryId: string
  readonly label: string
  readonly subtitle: string
  readonly track: MemoryTrack
  readonly kind: MemoryKind
  readonly status: MemoryStatus
  readonly workspace: string
  readonly originSessionId: string
  readonly dateStamp: string
  readonly pinned: boolean
  readonly degree: number
  readonly community: number
  readonly vitality: MemoryVitality
  readonly recallCount: number
  readonly lastRecalledAt?: string
}

export interface GardenGraphEdge {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly kind: GraphEdgeKind
  readonly label: string
  readonly reason?: string
  readonly score?: number
}

export interface GardenGraphSnapshot {
  readonly nodes: readonly GardenGraphNode[]
  readonly edges: readonly GardenGraphEdge[]
  readonly hubIds: readonly string[]
  readonly isolatedIds: readonly string[]
  readonly stats: {
    readonly totalNodes: number
    readonly workNodes: number
    readonly companionNodes: number
    readonly hardEdges: number
    readonly inferredEdges: number
    readonly manualEdges: number
    readonly isolatedCount: number
    readonly fadedCount: number
    readonly communityCount: number
  }
}

export interface MemoryNeighborhood {
  readonly memoryId: string
  readonly edges: readonly NeighborhoodEdge[]
}

export interface DigestResult {
  readonly sessionId: string
  readonly skipped: boolean
  readonly skipReason?: string
  readonly createdMemoryIds: readonly string[]
  readonly supersededMemoryIds: readonly string[]
  readonly revisitedMemoryIds: readonly string[]
  readonly horizonOutcome?: 'rewrite' | 'no_change' | 'skipped'
  readonly portraitUpdated: boolean
  readonly usUpdated: boolean
  readonly promotedThroughTurn: number
  /** Present when this run only digested a leading batch and turns remain unpromoted. */
  readonly remainingTurns?: number
  readonly warnings: readonly string[]
}

// ── Dream layer (L2 proposal layer; never a source of truth for L1) ──────────

export const DREAM_KINDS = ['thread', 'doubt', 'drift', 'revision'] as const
export type DreamKind = (typeof DREAM_KINDS)[number]

/** v2 rewrite-suggestion targets: work dreams may only propose Portrait; companion dreams only Us 近况. */
export const DREAM_REVISION_DOCS = ['portrait', 'us_season'] as const
export type DreamRevisionDoc = (typeof DREAM_REVISION_DOCS)[number]

export const DREAM_STATUSES = ['active', 'confirmed', 'dismissed', 'expired', 'superseded'] as const
export type DreamStatus = (typeof DREAM_STATUSES)[number]

export const DREAM_SUGGESTED_ACTIONS = ['supersede', 'revisit', 'archive'] as const
export type DreamSuggestedAction = (typeof DREAM_SUGGESTED_ACTIONS)[number]

/** One human-editable dream card in `Dreams/Work|Companion/dr-*.md`. */
export interface DreamRecord {
  readonly id: string
  readonly track: MemoryTrack
  readonly kind: DreamKind
  readonly status: DreamStatus
  readonly title: string
  readonly body: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly dreamRunId: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly expiresAt?: string
  readonly reviewAfter?: string
  readonly suggestedAction?: DreamSuggestedAction
  readonly targetMemoryId?: string
  /** revision only: which living doc the suggestedText replaces. */
  readonly targetDoc?: DreamRevisionDoc
  readonly suggestedText?: string
  readonly confirmedTargetId?: string
  readonly confirmedAt?: string
  readonly supersededBy?: string
  readonly staleEvidence?: boolean
  readonly staleReason?: string
  readonly filePath: string
  readonly extraFrontmatter?: Readonly<Record<string, string | number | boolean | readonly string[]>>
}

/** Dismissed/suppressed dream fingerprint in `.narrative/dreams/tombstones.json`. */
export interface DreamTombstone {
  readonly id: string
  readonly track: MemoryTrack
  readonly kind: DreamKind
  readonly fingerprint: string
  readonly title: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly reason: string
  readonly createdAt: string
}

export interface DreamTombstoneFile {
  readonly version: number
  readonly entries: readonly DreamTombstone[]
}

export interface DreamRunCandidate {
  readonly candidateId: string
  readonly kind: DreamKind
  readonly memoryIds: readonly string[]
  readonly contextMemoryIds?: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly fingerprint: string
  readonly reasons?: readonly string[]
  readonly metrics?: Readonly<Record<string, number>>
  readonly community?: number
}

export interface DreamRunDiscard {
  readonly title?: string
  readonly reason: string
}

/** One stage-1/stage-2 run record in `.narrative/dreams/runs/<runId>.json`. */
export interface DreamRunRecord {
  readonly version: number
  readonly runId: string
  readonly track: MemoryTrack
  readonly status: 'running' | 'completed' | 'no_candidates' | 'failed'
  readonly startedAt: string
  readonly finishedAt?: string
  readonly durationMs?: number
  readonly candidates: readonly DreamRunCandidate[]
  readonly createdDreamIds: readonly string[]
  readonly discarded: readonly DreamRunDiscard[]
  readonly warnings: readonly string[]
  readonly model?: string
  readonly error?: string
}

/** Read-only dream echo attached to one session book (never copied into the session). */
export interface DreamEcho {
  readonly id: string
  readonly kind: DreamKind
  readonly title: string
  readonly body: string
  readonly sourceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly createdAt: string
  readonly confidenceHash: string
}
