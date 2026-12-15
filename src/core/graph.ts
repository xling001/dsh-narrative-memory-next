/**
 * True Memory-to-Memory Constellation Graph & Dual-Track Metabolic Vitality (`src/core/graph.ts`):
 *
 * Replaces folder-tree visualization with an Obsidian-grade relational memory graph:
 *  - Nodes are ONLY the memories themselves (no Workspace/Folder/Session shell nodes).
 *  - Four truthful, distinct edge layers:
 *      1. `supersedes` — Overturning lineage (old -> new decision, crimson dashed)
 *      2. `digested`   — Metabolic synthesis (leaf fragments -> emergent habit/motif, luminous gold)
 *      3. `manual` / `wikilink` — Human-authored threads & explicit prose `[[wikilinks]]` (rose-gold solid)
 *      4. `inferred`   — Offline deterministic auto-links with explicit human-readable reasons (dotted gold)
 *  - Dual-track metabolic vitality (`computeMemoryVitality`):
 *      - Work track: optimizes for quality, accuracy, utility & anti-pollution (faster decay on uncalled notes).
 *      - Companion track: natural human-like living fade into quiet distant stars (never harsh deletion; still searchable & weaveable).
 *  - Pure deterministic structural analytics: degree, hubs, isolated nodes, label-propagation communities,
 *    and shortest-path exploration.
 */

import { extractBodyWikilinks, inferAllMemoryLinks } from './autolink.js'
import type {
  GardenGraphEdge,
  GardenGraphNode,
  GardenGraphSnapshot,
  MemoryRecord,
  MemoryVitality,
  MemoryVitalityPhase,
} from './types.js'

const MS_PER_DAY = 86_400_000

/**
 * Computes dual-track metabolic vitality in `[0.15 .. 1.0]` without mutating storage.
 * Work track prioritizes utility & anti-pollution; Companion track models natural living fade.
 */
export function computeMemoryVitality(mem: MemoryRecord, now: Date = new Date()): MemoryVitality {
  const refIso = mem.lastRecalledAt || mem.updatedAt || mem.createdAt
  const parsedMs = refIso ? Date.parse(refIso) : Number.NaN
  const ageDays = Number.isFinite(parsedMs) ? Math.max(0, (now.getTime() - parsedMs) / MS_PER_DAY) : 0
  const recalls = mem.recallCount ?? 0

  if (mem.status === 'superseded') {
    return {
      score: 0.22,
      phase: 'dormant',
      ageDays: Math.round(ageDays),
      reason: '已被新决定取代，仅留作翻案历史对照',
    }
  }
  if (mem.status === 'archived') {
    return {
      score: 0.2,
      phase: 'dormant',
      ageDays: Math.round(ageDays),
      reason: '已沉入冷库，常规开场不注入，按需检索仍可找回',
    }
  }
  if (mem.pinned) {
    return {
      score: 1.0,
      phase: 'vivid',
      ageDays: Math.round(ageDays),
      reason: '已置顶常驻底色',
    }
  }

  const isCompanion = mem.track === 'companion'
  // Companion fades gently like human memory (half-life ~65d, floor 0.30);
  // Work decays briskly when uncalled (~28d half-life, floor 0.22) to protect attention & accuracy.
  const halfLife = isCompanion ? 65 : mem.kind === 'decision' ? 42 : 28
  const baseDecay = Math.pow(0.5, ageDays / halfLife)
  const recallBoost = Math.min(0.28, Math.log1p(recalls) * 0.14)
  const kindBonus = mem.kind === 'motif' || mem.kind === 'habit' ? 0.14 : 0
  const floor = isCompanion ? 0.30 : 0.22
  const score = Number(Math.max(floor, Math.min(1, baseDecay + recallBoost + kindBonus)).toFixed(2))

  let phase: MemoryVitalityPhase
  let reason: string
  if (score >= 0.72) {
    phase = 'vivid'
    reason = recalls > 0 ? `近 ${String(Math.round(ageDays))} 天内活跃，已唤起 ${String(recalls)} 次` : '近期新沉淀，记忆鲜活'
  } else if (score >= 0.48) {
    phase = 'settling'
    reason = isCompanion
      ? `沉淀 ${String(Math.round(ageDays))} 天，正转为柔和底色`
      : `距上次唤起 ${String(Math.round(ageDays))} 天，仍属有效参考`
  } else if (isCompanion) {
    phase = 'faded'
    reason = `已静置 ${String(Math.round(ageDays))} 天，自然褪色为远星（检索仍可见，也可合并进织线）`
  } else {
    phase = 'faded'
    reason = `已 ${String(Math.round(ageDays))} 天未唤起（可作为编辑修剪或沉入冷库候选）`
  }

  return { score, phase, ageDays: Math.round(ageDays), reason }
}

function normalizeKey(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Deterministic label-propagation community detection over an undirected adjacency map. */
function detectCommunities(
  nodeIds: readonly string[],
  edges: readonly GardenGraphEdge[],
): Map<string, number> {
  const adj = new Map<string, { peer: string; weight: number }[]>()
  for (const id of nodeIds) adj.set(id, [])
  for (const e of edges) {
    const weight = e.kind === 'inferred' ? 0.65 : e.kind === 'manual' || e.kind === 'digested' ? 1.5 : 1.2
    adj.get(e.source)?.push({ peer: e.target, weight })
    adj.get(e.target)?.push({ peer: e.source, weight })
  }

  const label = new Map<string, number>()
  nodeIds.forEach((id, idx) => label.set(id, idx))

  for (let iter = 0; iter < 12; iter += 1) {
    let changed = false
    for (const id of nodeIds) {
      const neighbors = adj.get(id) ?? []
      if (neighbors.length === 0) continue
      const scores = new Map<number, number>()
      for (const n of neighbors) {
        const l = label.get(n.peer)!
        scores.set(l, (scores.get(l) ?? 0) + n.weight)
      }
      let bestLabel = label.get(id)!
      let bestScore = -1
      for (const [candLabel, sc] of scores.entries()) {
        if (sc > bestScore || (sc === bestScore && candLabel < bestLabel)) {
          bestScore = sc
          bestLabel = candLabel
        }
      }
      if (bestLabel !== label.get(id)) {
        label.set(id, bestLabel)
        changed = true
      }
    }
    if (!changed) break
  }

  // Re-index communities densely 0..K-1 in deterministic order
  const remap = new Map<number, number>()
  const out = new Map<string, number>()
  let nextIdx = 0
  for (const id of nodeIds) {
    const raw = label.get(id)!
    let mapped = remap.get(raw)
    if (mapped === undefined) {
      mapped = nextIdx
      nextIdx += 1
      remap.set(raw, mapped)
    }
    out.set(id, mapped)
  }
  return out
}

export interface BuildGardenGraphInput {
  readonly memories: readonly MemoryRecord[]
  readonly includeArchived?: boolean
  readonly now?: Date
}

export function buildGardenGraph(input: BuildGardenGraphInput): GardenGraphSnapshot {
  const now = input.now ?? new Date()
  const pool = input.memories.filter((m) => (input.includeArchived ? true : m.status !== 'archived'))
  const byId = new Map<string, MemoryRecord>()
  const byTitleNorm = new Map<string, string>()
  for (const m of pool) {
    byId.set(m.id, m)
    byTitleNorm.set(normalizeKey(m.title), m.id)
  }

  const edges: GardenGraphEdge[] = []
  const pairKindSeen = new Set<string>()
  const hardPairSeen = new Set<string>()

  const pushEdge = (edge: GardenGraphEdge, undirected = false): boolean => {
    const [a, b] = undirected && edge.source > edge.target ? [edge.target, edge.source] : [edge.source, edge.target]
    const key = `${edge.kind}|${a}|${b}`
    if (pairKindSeen.has(key)) return false
    pairKindSeen.add(key)
    if (edge.kind !== 'inferred') {
      const [lo, hi] = edge.source < edge.target ? [edge.source, edge.target] : [edge.target, edge.source]
      hardPairSeen.add(`${lo}|${hi}`)
    }
    edges.push({ ...edge, source: a, target: b })
    return true
  }

  // 1. Hard truth edges: supersedes, digested, manual related, and prose [[wikilinks]]
  for (const m of pool) {
    for (const oldId of m.supersedes) {
      if (byId.has(oldId) && oldId !== m.id) {
        pushEdge({
          id: `e-sup-${oldId}-${m.id}`,
          source: oldId,
          target: m.id,
          kind: 'supersedes',
          label: '翻案取代',
          reason: m.supersededReason || '新认知取代旧条目',
        })
      }
    }
    for (const srcId of m.digestedIds) {
      if (byId.has(srcId) && srcId !== m.id) {
        pushEdge({
          id: `e-dig-${srcId}-${m.id}`,
          source: srcId,
          target: m.id,
          kind: 'digested',
          label: '织合新陈代谢',
          reason: '多条记忆浓缩凝炼出的长期规律/织线',
        })
      }
    }
    if (m.digestedInto && byId.has(m.digestedInto) && m.digestedInto !== m.id) {
      pushEdge({
        id: `e-dig-${m.id}-${m.digestedInto}`,
        source: m.id,
        target: m.digestedInto,
        kind: 'digested',
        label: '织合新陈代谢',
        reason: '已归入更高层规律/织线',
      })
    }
    for (const peerId of m.relatedIds ?? []) {
      if (byId.has(peerId) && peerId !== m.id) {
        pushEdge(
          {
            id: `e-man-${m.id < peerId ? m.id : peerId}-${m.id < peerId ? peerId : m.id}`,
            source: m.id,
            target: peerId,
            kind: 'manual',
            label: '手牵关联',
            reason: '你亲手牵起的关联线',
          },
          true,
        )
      }
    }
    for (const wl of extractBodyWikilinks(`${m.body}\n${m.quote ?? ''}`)) {
      const targetId = byId.has(wl) ? wl : byTitleNorm.get(normalizeKey(wl))
      if (targetId && targetId !== m.id) {
        pushEdge({
          id: `e-wl-${m.id}-${targetId}`,
          source: m.id,
          target: targetId,
          kind: 'wikilink',
          label: '正文双链',
          reason: `正文显式引用 [[${wl}]]`,
        })
      }
    }
  }

  // 2. Offline explainable inferred edges (strictly same-track, deduplicated undirected)
  const inferredMap = inferAllMemoryLinks(pool)
  const bestInferredPair = new Map<string, { source: string; target: string; reason: string; score: number }>()
  for (const [srcId, list] of inferredMap.entries()) {
    for (const item of list) {
      if (!byId.has(item.targetId) || srcId === item.targetId) continue
      const [lo, hi] = srcId < item.targetId ? [srcId, item.targetId] : [item.targetId, srcId]
      const pairKey = `${lo}|${hi}`
      if (hardPairSeen.has(pairKey)) continue
      const existing = bestInferredPair.get(pairKey)
      if (!existing || item.score > existing.score) {
        bestInferredPair.set(pairKey, { source: lo, target: hi, reason: item.reason, score: item.score })
      }
    }
  }
  for (const [pairKey, info] of bestInferredPair.entries()) {
    pushEdge(
      {
        id: `e-inf-${pairKey.replace('|', '-')}`,
        source: info.source,
        target: info.target,
        kind: 'inferred',
        label: '语义相近',
        reason: info.reason,
        score: info.score,
      },
      true,
    )
  }

  // 3. Structural analytics: degree, communities, hubs, isolated nodes, vitality
  const degreeById = new Map<string, number>()
  for (const m of pool) degreeById.set(m.id, 0)
  for (const e of edges) {
    degreeById.set(e.source, (degreeById.get(e.source) ?? 0) + 1)
    degreeById.set(e.target, (degreeById.get(e.target) ?? 0) + 1)
  }

  const orderedIds = pool.map((m) => m.id).sort()
  const communities = detectCommunities(orderedIds, edges)

  const nodes: GardenGraphNode[] = pool.map((m) => {
    const vitality = computeMemoryVitality(m, now)
    return {
      id: m.id,
      memoryId: m.id,
      label: m.title,
      subtitle: `${m.createdAt.slice(0, 10)}${m.workspace && m.workspace !== 'unknown' ? ` · ${m.workspace}` : ''}`,
      track: m.track,
      kind: m.kind,
      status: m.status,
      workspace: m.workspace,
      originSessionId: m.originSessionId,
      dateStamp: m.createdAt.slice(0, 10),
      pinned: m.pinned,
      degree: degreeById.get(m.id) ?? 0,
      community: communities.get(m.id) ?? 0,
      vitality,
      recallCount: m.recallCount ?? 0,
      ...(m.lastRecalledAt !== undefined ? { lastRecalledAt: m.lastRecalledAt } : {}),
    }
  })

  const hubIds = [...nodes]
    .filter((n) => n.degree >= 2)
    .sort((a, b) => b.degree - a.degree || b.vitality.score - a.vitality.score)
    .slice(0, 5)
    .map((n) => n.id)
  const isolatedIds = nodes.filter((n) => n.degree === 0).map((n) => n.id)
  const hardEdges = edges.filter((e) => e.kind !== 'inferred').length
  const inferredEdges = edges.filter((e) => e.kind === 'inferred').length
  const manualEdges = edges.filter((e) => e.kind === 'manual').length
  const communitySet = new Set(nodes.filter((n) => n.degree > 0).map((n) => n.community))

  return {
    nodes,
    edges,
    hubIds,
    isolatedIds,
    stats: {
      totalNodes: nodes.length,
      workNodes: nodes.filter((n) => n.track === 'work').length,
      companionNodes: nodes.filter((n) => n.track === 'companion').length,
      hardEdges,
      inferredEdges,
      manualEdges,
      isolatedCount: isolatedIds.length,
      fadedCount: nodes.filter((n) => n.vitality.phase === 'faded' || n.vitality.phase === 'dormant').length,
      communityCount: communitySet.size,
    },
  }
}
