/**
 * Layered Context Composer (KV-cache byte-stable standing snapshot) &
 * Zero-Model Sparse BM25 + 1-Hop Hard-Edge Recall (`src/core/recall.ts`).
 */

import { createHash } from 'node:crypto'
import type {
  MemoryNeighborhood,
  MemoryRecord,
  MemoryTrack,
  NarrativeStyle,
  NeighborhoodEdge,
  ScenePreset,
  SessionFolio,
  SessionNoteEntry,
  SessionPageSections,
  WorkspaceClimateDoc,
} from './types.js'
import {
  DEFAULT_NARRATIVE_STYLE,
  detectSealedLeak,
  filterPortraitRecentWeather,
  renderMemoryReadingFrame,
  stripHiddenComments,
} from './voice.js'
import { trackForPreset, visibleTracksForPreset } from './paths.js'
import { MAX_PINNED_PER_TRACK } from './memory-store.js'

export const DEFAULT_STANDING_BUDGET_TOKENS = 2000
export const DEFAULT_TOOL_RECALL_BUDGET_TOKENS = 900
export const MAX_PINNED_ITEMS = MAX_PINNED_PER_TRACK
export const MAX_PINNED_TOKENS = 300

export const SESSION_PAGE_FRAMING_LINE =
  '这是你本场记下的工作页，不是已核实事实；与当下对话冲突时以当下为准。'
export const TOOL_TRIGGER_REMINDER =
  '【轻量提醒】本场主线成形或转向时用 narrative_page_update 记此刻页；出现值得留原貌的关键转折/原话用 narrative_capture；提到旧事或需核对既有决定时先 memory_recall。'
export const EMPTY_SESSION_PAGE_SCAFFOLD =
  '（本场工作页尚未起笔；出现明确主线、决策或转折后，用 narrative_page_update 写首版 now/open，首轮寒暄不必调。）'

export const TRIMMING_PRIORITY = [
  'writingFloor',
  'us',
  'sessionPage',
  'climate',
  'pinned',
  'horizon',
  'portrait',
  'recentUserEcho',
] as const

export const PHYSICAL_ORDER = [
  'writingFloor',
  'us',
  'pinned',
  'recentUserEcho',
  'horizon',
  'climate',
  'portrait',
  'sessionPage',
] as const

export type StandingSectionId = (typeof TRIMMING_PRIORITY)[number]

const SNAPSHOT_SECTION_LABELS: Readonly<Record<StandingSectionId, string>> = {
  writingFloor: '阅读框',
  us: '我们',
  pinned: '置顶底色',
  recentUserEcho: '近期原话水流',
  horizon: '此刻视界',
  climate: '工作区气候',
  portrait: '协作画像',
  sessionPage: '本场此刻页',
}

export const MAX_RECENT_USER_ECHO_ITEMS = 6
export const MAX_RECENT_USER_ECHO_TOKENS = 240
export const MAX_RECENT_USER_ECHO_LINE_CHARS = 85

export interface RecentUserEchoItem {
  readonly dateLabel: string
  readonly text: string
}

const ECHO_TRIVIAL_RE =
  /^(?:\/[a-z0-9_-]+|(?:嗯+|好+的?|行|可以|同意|继续|执行|推送吧?|晚安|早安|摸摸你?|谢谢|收到|明白|了解|知道了|爱你|ok|yes|no|go)(?:宝宝|呀|啦|呢|哦|~|！|!|。|，|,|💗|😘)*|[1-9a-dA-D][、.\s]+[1-9a-dA-D\s、.，,]+)$/i

/**
 * Selects high-signal recent user utterances for the lightweight companion echo stream:
 *  - Drops slash commands, short flow acknowledgements, and near-duplicates.
 *  - Purely user-authored text (zero assistant replies or tool logs), bounded by item & token caps.
 */
export function selectRecentUserEchoLines(
  candidates: readonly RecentUserEchoItem[],
  options?: { readonly maxItems?: number; readonly maxTokens?: number; readonly maxCharsPerLine?: number },
): RecentUserEchoItem[] {
  const maxItems = options?.maxItems ?? MAX_RECENT_USER_ECHO_ITEMS
  const maxTokens = options?.maxTokens ?? MAX_RECENT_USER_ECHO_TOKENS
  const maxChars = options?.maxCharsPerLine ?? MAX_RECENT_USER_ECHO_LINE_CHARS
  const out: RecentUserEchoItem[] = []
  const seenNorm = new Set<string>()
  let usedTokens = 0

  for (const item of candidates) {
    if (out.length >= maxItems) break
    const cleaned = stripHiddenComments(item.text)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const chars = Array.from(cleaned)
    if (chars.length < 10) continue
    if (ECHO_TRIVIAL_RE.test(cleaned)) continue
    const clipped = chars.length <= maxChars ? cleaned : `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`
    const norm = clipped.toLowerCase().replace(/[\s\p{P}]+/gu, '')
    if (norm.length < 6 || seenNorm.has(norm)) continue
    const line = `- ${item.dateLabel}：${clipped}`
    const cost = estimateTokens(line)
    if (out.length > 0 && usedTokens + cost > maxTokens) break
    seenNorm.add(norm)
    out.push({ dateLabel: item.dateLabel, text: clipped })
    usedTokens += cost
  }
  return out
}

export class SealedLeakError extends Error {
  constructor(section: string, reason: string) {
    super(`Sealed zero-leak guard tripped in ${section}: ${reason}`)
    this.name = 'SealedLeakError'
  }
}

const CJK_CHAR_RE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g

/** Fast conservative token estimator for mixed Chinese + English prose. */
export function estimateTokens(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 0
  const cjkMatches = trimmed.match(CJK_CHAR_RE)
  const cjk = cjkMatches === null ? 0 : cjkMatches.length
  const other = trimmed.length - cjk
  return Math.ceil(cjk * 0.85 + other / 4)
}

export interface StandingAssemblyInput {
  readonly style?: NarrativeStyle
  readonly track: MemoryTrack
  readonly preset?: ScenePreset
  readonly us?: { readonly standing: string; readonly season?: string }
  readonly pinned?: readonly MemoryRecord[]
  readonly horizon?: string
  readonly climate?: WorkspaceClimateDoc | null
  readonly portrait?: string
  readonly recentUserEcho?: readonly RecentUserEchoItem[]
  readonly sessionPage?: Partial<SessionPageSections>
  readonly budgetTokens?: number
  readonly sealedSnippets?: readonly string[]
  readonly now?: Date
}

export interface StandingAssemblyResult {
  readonly text: string
  readonly totalTokens: number
  readonly budgetTokens: number
  readonly includedSections: readonly StandingSectionId[]
  readonly omittedSections: readonly StandingSectionId[]
  readonly includedPinnedCount: number
  readonly expiredPortraitLines: number
}

function assertClean(section: string, text: string, sealedSnippets?: readonly string[]): void {
  const leak = detectSealedLeak(text, sealedSnippets)
  if (leak !== null) throw new SealedLeakError(section, leak)
}

function buildSnapshotIndexLine(omitted: readonly StandingSectionId[]): string {
  const labels = PHYSICAL_ORDER
    .filter((id) => id !== 'writingFloor' && omitted.includes(id))
    .map((id) => SNAPSHOT_SECTION_LABELS[id])
  return `【快照索引】本场未载入：${labels.join('、')}。相关记忆可用 memory_recall 按题检索；更正与页边批注用 memory_recall("session:facts")。`
}

function selectStandingBlocks(
  blocks: ReadonlyMap<StandingSectionId, string>,
  budget: number,
): { kept: Set<StandingSectionId>; omitted: StandingSectionId[]; usedTokens: number } {
  const kept = new Set<StandingSectionId>()
  const omitted: StandingSectionId[] = []
  let usedTokens = 0
  for (const id of TRIMMING_PRIORITY) {
    const text = blocks.get(id)
    if (text === undefined) continue
    const cost = estimateTokens(text)
    if (id === 'writingFloor' || usedTokens + cost <= budget) {
      kept.add(id)
      usedTokens += cost
    } else {
      omitted.push(id)
    }
  }
  return { kept, omitted, usedTokens }
}

function omittedSectionsFor(
  blocks: ReadonlyMap<StandingSectionId, string>,
  kept: ReadonlySet<StandingSectionId>,
): StandingSectionId[] {
  return TRIMMING_PRIORITY.filter((id) => blocks.has(id) && !kept.has(id))
}

function composeStandingText(
  blocks: ReadonlyMap<StandingSectionId, string>,
  kept: ReadonlySet<StandingSectionId>,
  indexLine: string,
): { text: string; included: StandingSectionId[] } {
  const orderedParts: string[] = []
  const included: StandingSectionId[] = []
  for (const id of PHYSICAL_ORDER) {
    if (!kept.has(id)) continue
    const text = blocks.get(id)
    if (text !== undefined) {
      orderedParts.push(text)
      included.push(id)
    }
  }
  if (indexLine.length > 0) orderedParts.push(indexLine)
  return { text: orderedParts.join('\n\n'), included }
}

export function assembleStandingSnapshot(input: StandingAssemblyInput): StandingAssemblyResult {
  const style = input.style ?? DEFAULT_NARRATIVE_STYLE
  const budget = input.budgetTokens ?? DEFAULT_STANDING_BUDGET_TOKENS
  const blocks = new Map<StandingSectionId, string>()

  // 1. Memory-reading frame (never trimmed; yields chat voice to active host preset)
  const floor = `${renderMemoryReadingFrame(style)}\n${TOOL_TRIGGER_REMINDER}`
  assertClean('writingFloor', floor, input.sealedSnippets)
  blocks.set('writingFloor', floor)

  // 2. Us (standing always; season on companion track only)
  if (input.us !== undefined) {
    const parts: string[] = []
    if (input.us.standing.trim().length > 0) parts.push(input.us.standing.trim())
    if (input.track === 'companion' && input.us.season !== undefined && input.us.season.trim().length > 0) {
      parts.push(`近况：${input.us.season.trim()}`)
    }
    if (parts.length > 0) {
      const txt = `【我们】\n${parts.join('\n')}`
      assertClean('us', txt, input.sealedSnippets)
      blocks.set('us', txt)
    }
  }

  // 3. Pinned (<=3 items, <=300 tokens, strictly track-filtered)
  const allowedTracks = new Set(visibleTracksForPreset(input.track === 'companion' ? 'companion' : 'general'))
  const pinnedLines: string[] = []
  let pinnedTokens = 0
  let includedPinnedCount = 0
  for (const item of input.pinned ?? []) {
    if (includedPinnedCount >= MAX_PINNED_ITEMS) break
    if (item.status !== 'active' || !allowedTracks.has(item.track)) continue
    const excerpt = stripHiddenComments(item.body).replace(/\s+/g, ' ').slice(0, 140)
    const line = `- ${item.title}：${excerpt}`
    const cost = estimateTokens(line)
    if (pinnedTokens + cost > MAX_PINNED_TOKENS && includedPinnedCount > 0) break
    assertClean('pinned', line, input.sealedSnippets)
    pinnedLines.push(line)
    pinnedTokens += cost
    includedPinnedCount += 1
  }
  if (pinnedLines.length > 0) {
    blocks.set('pinned', `【置顶底色（最多 3 条）】\n${pinnedLines.join('\n')}`)
  }

  // 3b. Recent User Echo (companion track only: pure user-authored recent warmth, naturally rolls off)
  if (input.track === 'companion' && input.recentUserEcho !== undefined && input.recentUserEcho.length > 0) {
    const selectedEcho = selectRecentUserEchoLines(input.recentUserEcho)
    if (selectedEcho.length > 0) {
      const label = style.userReferenceLabel.trim() || '她'
      const echoLines = selectedEcho.map((item) => `- ${item.dateLabel}：${item.text}`)
      const txt = `【近期原话水流（最近几场陪伴里${label}亲口说的话 · 仅作当下温度参考，非最终定案，滚出窗口自然淡去）】\n${echoLines.join('\n')}`
      assertClean('recentUserEcho', txt, input.sealedSnippets)
      blocks.set('recentUserEcho', txt)
    }
  }

  // 4. Horizon (work track)
  if (input.track === 'work' && input.horizon !== undefined && input.horizon.trim().length > 0) {
    const txt = `【此刻视界 · Horizon】\n${stripHiddenComments(input.horizon)}`
    assertClean('horizon', txt, input.sealedSnippets)
    blocks.set('horizon', txt)
  }

  // 5. Workspace Climate (work track)
  if (input.climate !== undefined && input.climate !== null) {
    const lines: string[] = []
    if (input.climate.pitfalls.trim().length > 0) lines.push(`这里的坑：${input.climate.pitfalls.trim()}`)
    if (input.climate.rhythm.trim().length > 0) {
      lines.push(`${input.climate.userReferenceLabel}的节奏：${input.climate.rhythm.trim()}`)
    }
    if (input.climate.tone.trim().length > 0) lines.push(`我的语气：${input.climate.tone.trim()}`)
    if (lines.length > 0) {
      const txt = `【工作区气候 · ${input.climate.workspace}】\n${lines.join('\n')}`
      assertClean('climate', txt, input.sealedSnippets)
      blocks.set('climate', txt)
    }
  }

  // 6. Portrait (work track, with 14-day TTL filter)
  let expiredPortraitLines = 0
  if (input.track === 'work' && input.portrait !== undefined && input.portrait.trim().length > 0) {
    const filtered = filterPortraitRecentWeather(input.portrait, input.now)
    expiredPortraitLines = filtered.expiredCount
    if (filtered.text.length > 0) {
      const txt = `【协作画像 · Portrait】\n${filtered.text}`
      assertClean('portrait', txt, input.sealedSnippets)
      blocks.set('portrait', txt)
    }
  }

  // 7. Session Page (now + open + ~15-token facts pointer; facts prose NEVER injected)
  const nowText = input.sessionPage?.now?.trim() ?? ''
  const openText = input.sessionPage?.open?.trim() ?? ''
  const hasFacts = (input.sessionPage?.facts?.trim().length ?? 0) > 0
  const pageLines = [`【本场此刻页】`, SESSION_PAGE_FRAMING_LINE]
  if (nowText.length === 0 && openText.length === 0) {
    pageLines.push(EMPTY_SESSION_PAGE_SCAFFOLD)
  } else {
    if (nowText.length > 0) pageLines.push(`此刻在场：${nowText}`)
    if (openText.length > 0) pageLines.push(`本场未完：${openText}`)
  }
  if (hasFacts) {
    pageLines.push('（本场有更正记录，需核对时调 memory_recall("session:facts")）')
  }
  const pageBlock = pageLines.join('\n')
  assertClean('sessionPage', pageBlock, input.sealedSnippets)
  blocks.set('sessionPage', pageBlock)

  // Priority-based whole-block selection (independent evaluation, no cascade-kill)
  let selection = selectStandingBlocks(blocks, budget)
  let indexLine = ''

  if (selection.omitted.length > 0) {
    indexLine = buildSnapshotIndexLine(selection.omitted)
    assertClean('snapshotIndex', indexLine, input.sealedSnippets)

    // Reserve index-line tokens before trimming; repeat until the omitted set is stable
    // (adding more labels can only grow the index, so this converges monotonically).
    for (let pass = 0; pass < TRIMMING_PRIORITY.length + 2; pass += 1) {
      const indexCost = estimateTokens(indexLine)
      const next = selectStandingBlocks(blocks, Math.max(0, budget - indexCost))
      const stable =
        next.omitted.length === selection.omitted.length &&
        next.omitted.every((id, i) => id === selection.omitted[i])
      selection = next
      if (stable) break
      indexLine = buildSnapshotIndexLine(selection.omitted)
      assertClean('snapshotIndex', indexLine, input.sealedSnippets)
    }

    // Keep the joined text (including separators + index line) inside the budget when possible.
    let composed = composeStandingText(blocks, selection.kept, indexLine)
    let totalTokens = estimateTokens(composed.text)
    for (const id of [...TRIMMING_PRIORITY].reverse()) {
      if (totalTokens <= budget) break
      if (id === 'writingFloor' || !selection.kept.has(id)) continue
      selection.kept.delete(id)
      selection.omitted = omittedSectionsFor(blocks, selection.kept)
      indexLine = buildSnapshotIndexLine(selection.omitted)
      assertClean('snapshotIndex', indexLine, input.sealedSnippets)
      composed = composeStandingText(blocks, selection.kept, indexLine)
      totalTokens = estimateTokens(composed.text)
    }
  }

  const { text: finalText, included } = composeStandingText(blocks, selection.kept, indexLine)
  return {
    text: finalText,
    totalTokens: estimateTokens(finalText),
    budgetTokens: budget,
    includedSections: included,
    omittedSections: selection.omitted,
    includedPinnedCount,
    expiredPortraitLines,
  }
}

export type SnapshotRefreshReason = 'session_start' | 'post_consolidation' | 'post_compaction'

export interface StandingSnapshotEntry {
  readonly text: string
  readonly sha256: string
  readonly refreshed: boolean
  readonly reason: SnapshotRefreshReason
  readonly result: StandingAssemblyResult
}

export interface StandingSnapshotManager {
  getSnapshot(sessionId: string, input: StandingAssemblyInput): StandingSnapshotEntry
  invalidate(sessionId: string, reason: Exclude<SnapshotRefreshReason, 'session_start'>): void
  clear(sessionId?: string): void
}

export function createStandingSnapshotManager(): StandingSnapshotManager {
  const cache = new Map<string, StandingSnapshotEntry>()
  const pendingReasons = new Map<string, Exclude<SnapshotRefreshReason, 'session_start'>>()

  return {
    getSnapshot(sessionId, input) {
      const existing = cache.get(sessionId)
      const pending = pendingReasons.get(sessionId)
      if (existing !== undefined && pending === undefined) {
        return { ...existing, refreshed: false }
      }
      const result = assembleStandingSnapshot(input)
      const sha256 = createHash('sha256').update(result.text, 'utf8').digest('hex')
      const entry: StandingSnapshotEntry = {
        text: result.text,
        sha256,
        refreshed: true,
        reason: pending ?? 'session_start',
        result,
      }
      cache.set(sessionId, entry)
      pendingReasons.delete(sessionId)
      return entry
    },
    invalidate(sessionId, reason) {
      pendingReasons.set(sessionId, reason)
    },
    clear(sessionId) {
      if (sessionId === undefined) {
        cache.clear()
        pendingReasons.clear()
      } else {
        cache.delete(sessionId)
        pendingReasons.delete(sessionId)
      }
    },
  }
}

// ── Zero-Model Sparse BM25 + 1-Hop Hard-Edge Recall ──────────────────────────

const CJK_RUN_RE = /[\u4e00-\u9fff]+/g
const LATIN_TOKEN_RE = /[a-z0-9_.-]{2,}/g

/** Tokenize mixed Chinese/English text into 2-grams + short CJK terms + lowercase Latin words. */
export function tokenizeForBm25(text: string): string[] {
  const lower = text.normalize('NFKC').toLowerCase()
  const tokens: string[] = []
  for (const match of lower.matchAll(CJK_RUN_RE)) {
    const run = match[0]
    if (run.length === 1) {
      tokens.push(run)
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.push(run.slice(i, i + 2))
      }
    }
  }
  for (const match of lower.matchAll(LATIN_TOKEN_RE)) {
    tokens.push(match[0])
  }
  return tokens
}

export interface RankedMemoryHit {
  readonly memory: MemoryRecord
  readonly score: number
  readonly neighborhood: MemoryNeighborhood
}

/** Extract deterministic 1-hop hard relationship edges for any memory record. */
export function buildMemoryNeighborhood(
  target: MemoryRecord,
  allMemories: readonly MemoryRecord[],
  sessionNotesBySession?: ReadonlyMap<string, readonly SessionNoteEntry[]>,
): MemoryNeighborhood {
  const byId = new Map(allMemories.map((m) => [m.id, m]))
  const edges: NeighborhoodEdge[] = []

  // 1. Overturned predecessors (what this memory replaced)
  for (const oldId of target.supersedes) {
    const oldMem = byId.get(oldId)
    edges.push({
      relation: 'supersedes',
      targetId: oldId,
      label: oldMem?.title ?? oldId,
      excerpt: oldMem !== undefined ? oldMem.body.replace(/\s+/g, ' ').slice(0, 90) : '（旧条已不在当前库中）',
      ...(oldMem === undefined ? {} : { status: oldMem.status }),
    })
  }

  // 2. Replacement successor (anti-resurrection pointer!)
  if (target.supersededBy !== undefined && target.supersededBy.length > 0) {
    const newer = byId.get(target.supersededBy)
    edges.push({
      relation: 'superseded_by',
      targetId: target.supersededBy,
      label: newer?.title ?? target.supersededBy,
      excerpt: newer !== undefined ? newer.body.replace(/\s+/g, ' ').slice(0, 90) : (target.supersededReason ?? '已被新决定取代'),
      ...(newer === undefined ? {} : { status: newer.status }),
    })
  }

  // 3. Motif digestion edges
  for (const srcId of target.digestedIds) {
    const src = byId.get(srcId)
    edges.push({
      relation: 'digested_from',
      targetId: srcId,
      label: src?.title ?? srcId,
      excerpt: src !== undefined ? src.body.replace(/\s+/g, ' ').slice(0, 80) : '',
      ...(src === undefined ? {} : { status: src.status }),
    })
  }
  if (target.digestedInto !== undefined && target.digestedInto.length > 0) {
    const motif = byId.get(target.digestedInto)
    edges.push({
      relation: 'digested_into',
      targetId: target.digestedInto,
      label: motif?.title ?? target.digestedInto,
      excerpt: motif !== undefined ? motif.body.replace(/\s+/g, ' ').slice(0, 80) : '',
      ...(motif === undefined ? {} : { status: motif.status }),
    })
  }

  // 3b. Manual human-authored threads (`related: [[id]]`, outgoing or incoming)
  const manualPeers = new Set<string>(target.relatedIds ?? [])
  for (const other of allMemories) {
    if (other.id !== target.id && other.relatedIds?.includes(target.id)) {
      manualPeers.add(other.id)
    }
  }
  for (const peerId of manualPeers) {
    const peer = byId.get(peerId)
    if (peer === undefined) continue
    edges.push({
      relation: 'manual_link',
      targetId: peer.id,
      label: peer.title,
      excerpt: peer.body.replace(/\s+/g, ' ').slice(0, 80),
      status: peer.status,
    })
  }

  // 4. Origin session pointer
  if (target.originSessionId.length > 0) {
    edges.push({
      relation: 'origin_session',
      targetId: target.originSessionId,
      label: target.originSessionId,
      excerpt: target.originTurnIds.length > 0 ? `轮次：${target.originTurnIds.join(', ')}` : '来源会话本',
    })
  }

  // 5. User annotations explicitly pointing at this memory (`〔指向 id〕`)
  if (sessionNotesBySession !== undefined) {
    for (const [sid, notes] of sessionNotesBySession.entries()) {
      for (const note of notes) {
        if (note.target !== undefined && note.target.includes(target.id)) {
          edges.push({
            relation: 'user_note',
            targetId: sid,
            label: `页边批注（${sid}）`,
            excerpt: note.text.slice(0, 90),
          })
        }
      }
    }
  }

  return { memoryId: target.id, edges }
}

/**
 * Pure local BM25 sparse scorer with 1-hop hard-edge expansion (zero external models).
 */
export function visibleTracksForRecall(
  callerTrack: MemoryTrack,
  workRecallIncludeCompanion?: boolean,
): Set<MemoryTrack> {
  return new Set<MemoryTrack>(
    callerTrack === 'companion' || workRecallIncludeCompanion === true
      ? ['work', 'companion']
      : ['work'],
  )
}

export function rankMemoriesBm25(input: {
  query: string
  allMemories: readonly MemoryRecord[]
  callerPreset: ScenePreset
  callerTrack?: MemoryTrack
  includeCold?: boolean
  workRecallIncludeCompanion?: boolean
  limit?: number
  now?: Date
  sessionNotesBySession?: ReadonlyMap<string, readonly SessionNoteEntry[]>
}): RankedMemoryHit[] {
  const queryTokens = tokenizeForBm25(input.query)
  if (queryTokens.length === 0) return []

  const callerTrack = input.callerTrack ?? trackForPreset(input.callerPreset)
  const visibleTracks = visibleTracksForRecall(callerTrack, input.workRecallIncludeCompanion)

  const candidates = input.allMemories.filter((m) => {
    if (!visibleTracks.has(m.track)) return false
    if (input.includeCold === true) return true
    return m.status === 'active'
  })
  if (candidates.length === 0) return []

  const k1 = 1.5
  const b = 0.75
  const docs = candidates.map((m) => {
    const titleToks = tokenizeForBm25(m.title)
    const bodyToks = tokenizeForBm25(`${m.body} ${m.quote ?? ''}`)
    const toneToks = tokenizeForBm25(m.tones.join(' '))
    // Weight title x2, tones x1.2 via term frequency accumulation
    const tf = new Map<string, number>()
    for (const t of bodyToks) tf.set(t, (tf.get(t) ?? 0) + 1)
    for (const t of titleToks) tf.set(t, (tf.get(t) ?? 0) + 2)
    for (const t of toneToks) tf.set(t, (tf.get(t) ?? 0) + 1.2)
    const length = bodyToks.length + titleToks.length * 2 + toneToks.length
    return { memory: m, tf, length }
  })

  const N = docs.length
  const avgLen = Math.max(1, docs.reduce((sum, d) => sum + d.length, 0) / N)
  const df = new Map<string, number>()
  const uniqueQuery = [...new Set(queryTokens)]
  for (const qt of uniqueQuery) {
    let count = 0
    for (const d of docs) {
      if (d.tf.has(qt)) count += 1
    }
    df.set(qt, count)
  }

  const nowMs = (input.now ?? new Date()).getTime()
  const scored: { memory: MemoryRecord; score: number }[] = []
  for (const d of docs) {
    let score = 0
    for (const qt of uniqueQuery) {
      const f = d.tf.get(qt) ?? 0
      if (f === 0) continue
      const nq = df.get(qt) ?? 0
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5))
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.length / avgLen))))
    }
    if (score > 0) {
      // Gentle freshness, recall-vitality & decision-kind preference without overpowering relevance
      const kindBoost = d.memory.kind === 'decision' ? 1.1 : 1.0
      const activeBoost = d.memory.status === 'active' ? 1.0 : 0.7
      const refIso = d.memory.lastRecalledAt || d.memory.updatedAt || d.memory.createdAt
      const ageDays = refIso ? Math.max(0, (nowMs - Date.parse(refIso)) / 86_400_000) : 0
      const halfLife = d.memory.track === 'companion' ? 65 : 30
      const decay = Number.isFinite(ageDays) ? Math.pow(0.5, ageDays / halfLife) : 1
      const vitalityFactor = 0.84 + 0.16 * decay + Math.min(0.08, Math.log1p(d.memory.recallCount ?? 0) * 0.03)
      scored.push({ memory: d.memory, score: score * kindBoost * activeBoost * vitalityFactor })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  const limit = input.limit ?? 8
  return scored.slice(0, limit).map((item) => ({
    memory: item.memory,
    score: item.score,
    neighborhood: buildMemoryNeighborhood(item.memory, input.allMemories, input.sessionNotesBySession),
  }))
}

const REDLINE_TAIL_RE = /(?:⚠️|❌|禁[止用碰]|切勿|红线|绝对不|不要|不得|必须|[A-Za-z]:\\|\.narrative\/)/

function sliceCodePoints(text: string, maxCodePoints: number): string {
  if (maxCodePoints <= 0) return ''
  const chars = Array.from(text)
  if (chars.length <= maxCodePoints) return text
  return chars.slice(0, maxCodePoints).join('')
}

/**
 * Lossless up to `maxChars` (340 code points); when truncating longer notes, preserves any
 * redline / guardrail / concrete-path sentence from the tail while strictly enforcing
 * `Array.from(result).length <= maxChars` and never splitting UTF-16 surrogate pairs.
 */
export function smartRecallExcerpt(body: string, maxChars = 340): string {
  const clean = body.replace(/\s+/g, ' ').trim()
  const limit = Math.max(0, Math.floor(maxChars))
  if (limit === 0) return ''
  const chars = Array.from(clean)
  if (chars.length <= limit) return clean
  if (limit === 1) return chars[0]!

  const marker = '…｜要点：'
  const markerLen = Array.from(marker).length
  if (limit < 40) {
    return `${sliceCodePoints(clean, limit - 1).trimEnd()}…`
  }

  const tailBudget = Math.min(90, Math.floor((limit - markerLen) * 0.4))
  const headBudget = limit - markerLen - tailBudget
  const head = chars.slice(0, headBudget).join('').trimEnd()
  const tail = chars.slice(headBudget).join('')
  const clauses = tail
    .split(/[。！？；\n]+/)
    .map((s) => s.trim())
    .filter((s) => Array.from(s).length >= 4)
  // Prefer the last matching critical clause in the truncated tail (skipping any mid-sentence cut at index 0 when others match)
  const completeClauses = clauses.length > 1 ? clauses.slice(1) : clauses
  const critical =
    [...completeClauses].reverse().find((c) => REDLINE_TAIL_RE.test(c)) ??
    clauses.find((c) => REDLINE_TAIL_RE.test(c))
  if (critical === undefined) {
    return `${chars.slice(0, limit - 1).join('').trimEnd()}…`
  }
  const criticalChars = Array.from(critical)
  const clipped =
    criticalChars.length > tailBudget
      ? `${criticalChars.slice(0, Math.max(1, tailBudget - 1)).join('').trimEnd()}…`
      : critical
  return `${head}${marker}${clipped}`
}

/** Lossless single-memory full rendering for `memory_recall("id:<memoryId>")`. */
export function renderSingleMemoryFull(
  memory: MemoryRecord,
  neighborhood: MemoryNeighborhood,
  sealedSnippets?: readonly string[],
): string {
  const turnTag = memory.originTurnIds.length > 0 ? `#${memory.originTurnIds[0]}` : ''
  const lines: string[] = [
    `【单卡原文直取 · ${memory.id}】`,
    `- [${memory.kind}|${memory.provenance}|${memory.status}] ${memory.title}（来源:${memory.originSessionId}${turnTag}）`,
    memory.body.trim(),
  ]
  if (memory.quote !== undefined && memory.quote.trim().length > 0) {
    lines.push(`原话：「${memory.quote.trim()}」`)
  }
  if (memory.tones.length > 0) {
    lines.push(`意象：${memory.tones.join('、')}`)
  }
  for (const edge of neighborhood.edges) {
    if (edge.relation === 'superseded_by') {
      lines.push(`⚠️ 已被推翻取代 → 现行：${edge.label}（${edge.excerpt}）`)
    } else if (edge.relation === 'supersedes') {
      lines.push(`↳ 翻案来路（曾以为）：${edge.label}`)
    } else if (edge.relation === 'manual_link') {
      lines.push(`↳ 手动关联：${edge.label}`)
    } else if (edge.relation === 'user_note') {
      lines.push(`↳ 她的页边批注：${edge.excerpt}`)
    }
  }
  const text = lines.join('\n')
  assertClean('recallSingleMemory', text, sealedSnippets)
  return text
}

export function renderRecallPayload(input: {
  hits: readonly RankedMemoryHit[]
  budgetTokens?: number
  sealedSnippets?: readonly string[]
}): { text: string; includedCount: number; omittedCount: number; includedIds: string[] } {
  const budget = input.budgetTokens ?? DEFAULT_TOOL_RECALL_BUDGET_TOKENS
  const lines: string[] = []
  const includedIds: string[] = []
  let used = 0
  let includedCount = 0
  let omittedCount = 0

  for (const hit of input.hits) {
    const m = hit.memory
    const turnTag = m.originTurnIds.length > 0 ? `#${m.originTurnIds[0]}` : ''
    const parts: string[] = [
      `- [${m.kind}|${m.provenance}|${m.status}] ${m.title}（来源:${m.originSessionId}${turnTag}）`,
      `  ${smartRecallExcerpt(m.body)}`,
    ]
    if (m.quote !== undefined) parts.push(`  原话：「${m.quote.slice(0, 120)}」`)

    // 1-hop anti-resurrection & relationship context
    for (const edge of hit.neighborhood.edges) {
      if (edge.relation === 'superseded_by') {
        parts.push(`  ⚠️ 已被推翻取代 → 现行：${edge.label}（${edge.excerpt}）`)
      } else if (edge.relation === 'supersedes') {
        parts.push(`  ↳ 翻案来路（曾以为）：${edge.label}`)
      } else if (edge.relation === 'user_note') {
        parts.push(`  ↳ 她的页边批注：${edge.excerpt}`)
      }
    }

    const block = parts.join('\n')
    assertClean('recallPayload', block, input.sealedSnippets)
    const cost = estimateTokens(block)
    if (used + cost > budget && includedCount > 0) {
      omittedCount += 1
      continue
    }
    lines.push(block)
    used += cost
    includedCount += 1
    includedIds.push(m.id)
  }

  return {
    text:
      lines.length > 0
        ? `【按需借阅记忆（BM25 + 1 跳关系边）】\n${lines.join('\n')}`
        : '未命中相关跨会话记忆。',
    includedCount,
    omittedCount,
    includedIds,
  }
}

/** Zero-hit fallback: show a compact catalogue of visible active memory titles. */
export function renderRecallCatalog(input: {
  memories: readonly MemoryRecord[]
  visibleTracks: ReadonlySet<MemoryTrack>
  sealedSnippets?: readonly string[]
  limit?: number
}): { text: string; includedCount: number; omittedCount: number } {
  const limit = input.limit ?? 10
  const pool = input.memories.filter((m) => {
    if (!input.visibleTracks.has(m.track) || m.status !== 'active') return false
    return detectSealedLeak(`${m.id} ${m.title}`, input.sealedSnippets) === null
  })
  if (pool.length === 0) return { text: '未命中相关跨会话记忆。', includedCount: 0, omittedCount: 0 }
  const shown = pool.slice(0, limit)
  const lines = shown.map((m) => `- [${m.id} | ${m.kind}] ${m.title}`)
  return {
    text: `【记忆库目录（最近 ${String(shown.length)} 条活跃条目）】\n${lines.join('\n')}\n未命中本词，可换关键词再查；也可用 query: "id:<上方条目 id>" 无损直取单卡全文，或用该 id 调 memory_verdict 表态。`,
    includedCount: shown.length,
    omittedCount: Math.max(0, pool.length - shown.length),
  }
}

/** Format read-only borrowing summary for a historical session folio. */
export function renderBorrowedFolio(folio: SessionFolio, openNotes: readonly SessionNoteEntry[]): string {
  const lines: string[] = [`【跨会话借阅（只读）· ${folio.meta.id}｜${folio.meta.title}】`]
  if (folio.page.now.trim().length > 0) lines.push(`此刻在场：${folio.page.now.trim()}`)
  if (folio.page.open.trim().length > 0) lines.push(`本场未完：${folio.page.open.trim()}`)
  if (folio.page.facts.trim().length > 0) lines.push(`更正记录：${folio.page.facts.trim()}`)
  if (folio.scenes.length > 0) {
    lines.push('第一现场：')
    for (const s of folio.scenes.slice(-5)) {
      lines.push(`- ${s.title}（第 ${String(s.turn)} 轮）：${s.body.slice(0, 120)}`)
    }
  }
  if (openNotes.length > 0) {
    lines.push('她那场留的未回批注：')
    for (const n of openNotes) lines.push(`- [${String(n.index)}] ${n.text}`)
  }
  return lines.join('\n')
}
