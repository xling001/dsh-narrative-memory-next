/**
 * Types for M5 Step-Wise Consolidator.
 */

import type { MemoryProvenance, MotifDigestionSource } from '../linguistics/types.js'
import type { MemoryBinding } from '../global-store/types.js'
import type { MemoryKind } from '../paths.js'

export interface ConsolidationLlmRequest {
  readonly step: 'claims' | 'horizon' | 'memories'
  readonly system: string
  readonly user: string
  readonly maxOutputTokens: number
  readonly reasoningEffort: 'low'
  readonly thinkingBudget: number
}

export interface ConsolidationLlmResponse {
  readonly text: string
  readonly provider: string
  readonly model: string
}

export interface ConsolidationLlmClient {
  completeText(
    request: ConsolidationLlmRequest,
    signal: AbortSignal,
  ): Promise<ConsolidationLlmResponse>
}

export interface Step1ClaimUpdate {
  readonly entity: string
  readonly attribute: string
  readonly value: string
  readonly statement: string
  readonly provenance: MemoryProvenance
  readonly originTurnId?: string
  readonly originSceneIds?: readonly string[]
  readonly evidenceRef?: string
  readonly action?: 'add' | 'supersede' | 'dispute'
  readonly correctionNote?: string
  readonly binding?: MemoryBinding
}

export interface Step1ClaimsOutput {
  readonly claimUpdates: readonly Step1ClaimUpdate[]
}

export interface Step2HorizonOutput {
  readonly decision: 'no_change' | 'rewrite'
  readonly reason: string
  readonly body?: string
}

export interface Step3MemoryCandidate {
  readonly kind: MemoryKind
  readonly title: string
  readonly body: string
  readonly provenance: MemoryProvenance
  readonly originSceneIds?: readonly string[]
  readonly originTurnIds?: readonly string[]
  readonly evidenceIds?: readonly string[]
  readonly evidenceSessionIds?: readonly string[]
  readonly motifSources?: readonly MotifDigestionSource[]
  /** Backward-tolerant alias if model emits `sources` instead of `motifSources` (Bug B1). */
  readonly sources?: readonly MotifDigestionSource[]
  /**
   * Existing entries this new one replaces, because they were wrong and not merely
   * narrow. Those keep their text and only get `status: superseded` + a pointer here.
   */
  readonly supersedes?: readonly string[]
  readonly quote?: string
  readonly toolRef?: string
  readonly tinted?: boolean
  readonly tones?: readonly string[]
  readonly binding?: MemoryBinding
}

export interface Step3MemoriesOutput {
  readonly memories: readonly Step3MemoryCandidate[]
  readonly portraitUpdate?: {
    readonly changed: boolean
    readonly body?: string
    readonly reason?: string
  }
  /** R4: at most one 「后来再看」 re-reading of an existing memory shown in the prompt. */
  readonly revisits?: readonly { readonly memoryId: string; readonly text: string }[]
  /** R3: 「我们」 近况 (companion track only). */
  readonly usUpdate?: {
    readonly changed: boolean
    readonly body?: string
    readonly reason?: string
  }
}

export type ConsolidationStatus =
  | 'completed'
  | 'no_change'
  | 'failed'
  | 'skipped_busy'
  | 'skipped_mode'
  | 'circuit_open'

export interface ConsolidationRunOptions {
  readonly signal?: AbortSignal
  readonly now?: Date
  readonly force?: boolean
  readonly sealedSnippets?: readonly string[]
  readonly platform?: string
}

export interface ConsolidationReport {
  readonly status: ConsolidationStatus
  readonly promptVersion: string
  readonly sessionId: string
  readonly promotedThroughTurn: number
  readonly horizonDecision: 'rewrite' | 'no_change' | 'unchanged'
  readonly claimsChecked: number
  readonly claimsUpdated: number
  readonly claimsSuperseded: readonly string[]
  readonly memoriesCreated: readonly string[]
  readonly memoriesDowngraded: readonly string[]
  readonly memoriesRejected: readonly string[]
  readonly motifDigestedIds: readonly string[]
  readonly portraitUpdated: boolean
  readonly usUpdated: boolean
  readonly revisitedIds: readonly string[]
  readonly llmCallsCount: number
  readonly warnings: readonly string[]
  readonly hardGateRejections: readonly string[]
  readonly error?: string
}
