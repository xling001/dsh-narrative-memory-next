/**
 * Offline Deterministic Auto-Link & Wikilink Extractor (`src/core/autolink.ts`):
 *
 * Pure local, zero-LLM, zero-embedding semantic relation inference between memories:
 *  - Extracts explicit Obsidian `[[wikilinks]]` from memory body/quote prose.
 *  - Infers explainable relations strictly within the same track (`work` or `companion`)
 *    combining three transparent signals:
 *      1. Direct title mention in body/quote (`正文提及「...」`)
 *      2. Shared rare tones/motifs weighted by IDF (`共享意象：...`)
 *      3. CJK-bigram + Latin TF-IDF weighted cosine similarity (`内容相近`)
 *  - Caps inferred links per memory (default 3) and applies hub damping so the graph
 *    forms organic constellations rather than hairballs.
 */

import type { MemoryRecord } from './types.js'

export const AUTO_LINK_LIMIT = 3
const MIN_INFERRED_SCORE = 11

export interface InferredMemoryLink {
  readonly targetId: string
  readonly reason: string
  readonly score: number
}

const STOP_TERMS = new Set([
  '的', '了', '是', '在', '我', '你', '她', '他', '它', '们', '这', '那', '和', '与', '或',
  '也', '都', '就', '把', '被', '让', '给', '到', '从', '对', '为', '以', '及', '但', '而',
  '因为', '所以', '如果', '但是', '然后', '可以', '需要', '已经', '现在', '目前', '一个', '这个', '那个',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'not', 'are', 'was',
])

/** Generic editorial/mood tones that appear across unrelated memories and must not drive false links. */
const GENERIC_EDITORIAL_TONES = new Set([
  '克制', '取舍', '边界', '利落', '收口', '具体', '清晰', '核对', '整理', '留白',
  '温和', '温柔', '坦诚', '稳定', '实在', '平实', '简洁', '冷静', '谨慎', '务实',
])

/** Tokenizes Chinese (2-char bigrams) and Latin/number identifiers for offline TF-IDF. */
export function tokenizeGraphText(text: string): string[] {
  const norm = text.normalize('NFKC').toLowerCase()
  const out: string[] = []
  for (const m of norm.matchAll(/[a-z0-9][a-z0-9_.-]{1,}/g)) {
    const w = m[0]
    if (w.length >= 2 && !STOP_TERMS.has(w)) out.push(w)
  }
  for (const m of norm.matchAll(/[\u4e00-\u9fff]+/g)) {
    const seg = m[0]
    if (seg.length === 1) continue
    for (let i = 0; i < seg.length - 1; i += 1) {
      const bi = seg.slice(i, i + 2)
      if (!STOP_TERMS.has(bi)) out.push(bi)
    }
  }
  return out
}

/** Extracts explicit `[[target]]` or `[[target|alias]]` wikilinks from Markdown prose. */
export function extractBodyWikilinks(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const raw = (m[1] ?? '').split('|')[0]?.trim() ?? ''
    if (raw.length > 0 && !seen.has(raw)) {
      seen.add(raw)
      out.push(raw)
    }
  }
  return out
}

function normalizeMatchText(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

function cosineSimilarity(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  let dot = 0
  let normA = 0
  let normB = 0
  for (const [k, wa] of a.entries()) {
    normA += wa * wa
    const wb = b.get(k)
    if (wb !== undefined) dot += wa * wb
  }
  for (const wb of b.values()) normB += wb * wb
  if (normA === 0 || normB === 0) return 0
  return dot / Math.sqrt(normA * normB)
}

/**
 * Computes offline, deterministic, track-isolated inferred links across all visible memories.
 * Never duplicates explicit supersedes, digested, manual, or body wikilink edges.
 */
export function inferAllMemoryLinks(
  memories: readonly MemoryRecord[],
  options?: { readonly limitPerNode?: number; readonly minScore?: number },
): Map<string, readonly InferredMemoryLink[]> {
  const limit = Math.max(0, Math.min(6, options?.limitPerNode ?? AUTO_LINK_LIMIT))
  const minScore = options?.minScore ?? MIN_INFERRED_SCORE
  const result = new Map<string, readonly InferredMemoryLink[]>()
  if (limit === 0 || memories.length < 2) return result

  const activePool = memories.filter((m) => m.status !== 'archived')
  if (activePool.length < 2) return result

  // 1. Build IDF over terms and per-track rare tones across the pool
  const N = activePool.length
  const rawTermsById = new Map<string, Map<string, number>>()
  const df = new Map<string, number>()
  const toneDfByTrack: Record<MemoryRecord['track'], Map<string, number>> = {
    work: new Map<string, number>(),
    companion: new Map<string, number>(),
  }
  const trackCountByTrack: Record<MemoryRecord['track'], number> = {
    work: 0,
    companion: 0,
  }
  const titleNormById = new Map<string, string>()
  const fullTextNormById = new Map<string, string>()

  for (const m of activePool) {
    trackCountByTrack[m.track] += 1
    const titleToks = tokenizeGraphText(m.title)
    const bodyToks = tokenizeGraphText(`${m.body} ${m.quote ?? ''}`)
    const tf = new Map<string, number>()
    for (const t of bodyToks) tf.set(t, (tf.get(t) ?? 0) + 1)
    for (const t of titleToks) tf.set(t, (tf.get(t) ?? 0) + 2.2)
    rawTermsById.set(m.id, tf)
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1)
    const trackToneDf = toneDfByTrack[m.track]
    for (const tone of new Set(m.tones.map(normalizeMatchText).filter((x) => x.length > 0))) {
      trackToneDf.set(tone, (trackToneDf.get(tone) ?? 0) + 1)
    }
    titleNormById.set(m.id, normalizeMatchText(m.title))
    fullTextNormById.set(m.id, normalizeMatchText(`${m.title}\n${m.body}\n${m.quote ?? ''}`))
  }

  // Convert raw TF into TF-IDF vectors
  const tfidfById = new Map<string, Map<string, number>>()
  for (const [id, tf] of rawTermsById.entries()) {
    const vec = new Map<string, number>()
    for (const [term, count] of tf.entries()) {
      const idf = Math.log(1 + (N + 1) / ((df.get(term) ?? 1) + 0.5))
      vec.set(term, (1 + Math.log(count)) * idf)
    }
    tfidfById.set(id, vec)
  }

  // Track existing hard links so inferred links never duplicate them
  const hardPeersById = new Map<string, Set<string>>()
  const markHard = (a: string, b: string): void => {
    if (a === b) return
    let sa = hardPeersById.get(a)
    if (!sa) { sa = new Set(); hardPeersById.set(a, sa) }
    sa.add(b)
    let sb = hardPeersById.get(b)
    if (!sb) { sb = new Set(); hardPeersById.set(b, sb) }
    sb.add(a)
  }
  const byTitleNorm = new Map<string, string>()
  for (const m of activePool) byTitleNorm.set(normalizeMatchText(m.title), m.id)

  for (const m of activePool) {
    for (const oldId of m.supersedes) markHard(m.id, oldId)
    if (m.supersededBy) markHard(m.id, m.supersededBy)
    for (const srcId of m.digestedIds) markHard(m.id, srcId)
    if (m.digestedInto) markHard(m.id, m.digestedInto)
    for (const relId of m.relatedIds ?? []) markHard(m.id, relId)
    for (const wl of extractBodyWikilinks(`${m.body}\n${m.quote ?? ''}`)) {
      const matchedId = byTitleNorm.get(normalizeMatchText(wl)) ?? wl
      markHard(m.id, matchedId)
    }
  }

  const hubToneCeilingFor = (track: MemoryRecord['track']): number =>
    Math.max(4, Math.ceil(trackCountByTrack[track] * 0.22))

  for (const src of activePool) {
    const trackToneDf = toneDfByTrack[src.track]
    const hubToneCeiling = hubToneCeilingFor(src.track)
    const srcText = fullTextNormById.get(src.id) ?? ''
    const srcVec = tfidfById.get(src.id) ?? new Map<string, number>()
    const srcTones = new Set(src.tones.map(normalizeMatchText).filter((x) => x.length > 0))
    const hardPeers = hardPeersById.get(src.id) ?? new Set<string>()
    const candidates: InferredMemoryLink[] = []

    for (const dst of activePool) {
      if (dst.id === src.id) continue
      // Strictly respect track isolation for automatic inference
      if (dst.track !== src.track) continue
      if (hardPeers.has(dst.id)) continue

      const reasons: string[] = []
      let score = 0

      // Signal 1: Direct title mention inside prose (require >= 3 chars to avoid noise)
      const dstTitleNorm = titleNormById.get(dst.id) ?? ''
      if (dstTitleNorm.length >= 3 && srcText.includes(dstTitleNorm)) {
        score += 42
        reasons.push(`正文提及「${dst.title}」`)
      }

      // Signal 2: Shared rare, non-generic tones / motifs (track-scoped DF ceiling)
      const sharedTones = dst.tones
        .map(normalizeMatchText)
        .filter(
          (t) =>
            t.length > 0 &&
            !GENERIC_EDITORIAL_TONES.has(t) &&
            srcTones.has(t) &&
            (trackToneDf.get(t) ?? 0) < hubToneCeiling,
        )
      if (sharedTones.length > 0) {
        let tScore = 0
        for (const t of sharedTones) tScore += 18 / (1 + Math.log1p(trackToneDf.get(t) ?? 1))
        score += Math.min(30, tScore)
        reasons.push(`共享意象：${sharedTones.slice(0, 2).join('、')}`)
      }

      // Signal 3: TF-IDF cosine similarity (CJK bigrams + words)
      const sim = cosineSimilarity(srcVec, tfidfById.get(dst.id) ?? new Map<string, number>())
      if (sim >= 0.14) {
        score += Math.min(36, sim * 68)
        reasons.push(`内容相近 (${String(Math.round(sim * 100))}%)`)
      } else if (sim >= 0.08 && reasons.length > 0) {
        score += sim * 28
      }

      // Mild co-session / same-workspace nudge only when a content signal already fired
      if (reasons.length > 0) {
        if (src.originSessionId.length > 0 && src.originSessionId === dst.originSessionId) {
          score += 4
        } else if (src.workspace.length > 0 && src.workspace !== 'unknown' && src.workspace === dst.workspace) {
          score += 2
        }
      }

      if (reasons.length === 0 || score < minScore) continue
      candidates.push({
        targetId: dst.id,
        reason: reasons.join(' · '),
        score: Number(score.toFixed(1)),
      })
    }

    if (candidates.length === 0) continue
    candidates.sort((a, b) => b.score - a.score || a.targetId.localeCompare(b.targetId))
    const best = candidates[0]!.score
    const picked = candidates
      .filter((c) => c.score >= Math.max(minScore, best * 0.52))
      .slice(0, limit)
    if (picked.length > 0) result.set(src.id, picked)
  }

  return result
}
