/**
 * Four-Tier Genealogy Graph Builder (`src/core/graph.ts`):
 * Pure zero-host assembly of the Memory Garden's 4 living layers:
 *   Tier 0 (crown)   — Horizon, Us, and Workspace Climates
 *   Tier 1 (session) — Individual Session Books (non-sealed)
 *   Tier 2 (leaf)    — Concrete Decisions, Verbatim Scenes, and Notes
 *   Tier 3 (pattern) — Emergent Habits and Cross-Session Motifs
 */

import type {
  GardenGraphEdge,
  GardenGraphNode,
  GardenGraphSnapshot,
  HorizonDoc,
  MemoryRecord,
  SessionMeta,
  UsDoc,
} from './types.js'

export interface BuildGardenGraphInput {
  readonly horizon: HorizonDoc | null
  readonly us: UsDoc | null
  readonly workspaceSlugs: readonly string[]
  readonly sessions: readonly SessionMeta[]
  readonly memories: readonly MemoryRecord[]
  readonly liveTitles?: ReadonlyMap<string, string>
}

export function buildGardenGraph(input: BuildGardenGraphInput): GardenGraphSnapshot {
  const nodes: GardenGraphNode[] = []
  const edges: GardenGraphEdge[] = []
  const nodeIds = new Set<string>()
  const edgeKeys = new Set<string>()

  const pushNode = (node: GardenGraphNode): void => {
    if (nodeIds.has(node.id)) return
    nodeIds.add(node.id)
    nodes.push(node)
  }

  const pushEdge = (edge: GardenGraphEdge): void => {
    const key = `${edge.kind}|${edge.source}|${edge.target}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push(edge)
  }

  const visibleSessions = input.sessions.filter((s) => s.status !== 'sealed')
  const visibleMemories = input.memories.filter((m) => m.status !== 'archived')

  const hasWork =
    Boolean(input.horizon && (input.horizon.standing.trim() || input.horizon.season.trim())) ||
    visibleSessions.some((s) => s.track === 'work') ||
    visibleMemories.some((m) => m.track === 'work') ||
    input.workspaceSlugs.length > 0
  const hasCompanion =
    Boolean(input.us && (input.us.standing.trim() || input.us.season.trim())) ||
    visibleSessions.some((s) => s.track === 'companion') ||
    visibleMemories.some((m) => m.track === 'companion')

  // ── Tier 0: Crown (Horizon, Us, Workspaces) ────────────────────────────────
  if (hasWork) {
    const excerpt = (input.horizon?.season || input.horizon?.standing || '工作轨常驻视界').replace(/\s+/g, ' ').slice(0, 44)
    pushNode({
      id: 'crown:horizon',
      tier: 'crown',
      nodeType: 'horizon',
      label: '此刻视界',
      subtitle: excerpt,
      track: 'work',
    })
  }
  if (hasCompanion) {
    const excerpt = (input.us?.season || input.us?.standing || '陪伴轨关系底盘').replace(/\s+/g, ' ').slice(0, 44)
    pushNode({
      id: 'crown:us',
      tier: 'crown',
      nodeType: 'us',
      label: '我们',
      subtitle: excerpt,
      track: 'companion',
    })
  }

  const wsSet = new Set<string>(input.workspaceSlugs.filter((s) => s.length > 0 && s !== 'unknown'))
  for (const s of visibleSessions) {
    if (s.workspace.length > 0 && s.workspace !== 'unknown') wsSet.add(s.workspace)
  }
  for (const m of visibleMemories) {
    if (m.workspace.length > 0 && m.workspace !== 'unknown') wsSet.add(m.workspace)
  }

  for (const slug of [...wsSet].sort()) {
    const wsSessions = visibleSessions.filter((s) => s.workspace === slug)
    const workCount = wsSessions.filter((s) => s.track === 'work').length
    const compCount = wsSessions.filter((s) => s.track === 'companion').length
    const track =
      workCount > 0 && compCount > 0 ? 'both' : compCount > 0 && workCount === 0 ? 'companion' : 'work'
    const wsNodeId = `ws:${slug}`
    pushNode({
      id: wsNodeId,
      tier: 'crown',
      nodeType: 'workspace',
      label: slug,
      subtitle: `${String(wsSessions.length)} 册会话`,
      track,
      workspace: slug,
    })
    if (track !== 'companion' && nodeIds.has('crown:horizon')) {
      pushEdge({
        id: `e-horizon-${slug}`,
        source: 'crown:horizon',
        target: wsNodeId,
        kind: 'origin',
        label: '工作区气候',
      })
    }
    if (track !== 'work' && nodeIds.has('crown:us')) {
      pushEdge({
        id: `e-us-${slug}`,
        source: 'crown:us',
        target: wsNodeId,
        kind: 'origin',
        label: '陪伴所在',
      })
    }
  }

  // ── Tier 1: Session Books ──────────────────────────────────────────────────
  for (const s of visibleSessions) {
    const title = input.liveTitles?.get(s.id) ?? s.title
    const sNodeId = `session:${s.id}`
    pushNode({
      id: sNodeId,
      tier: 'session',
      nodeType: 'session',
      label: title,
      subtitle: `${s.shortId} · ${String(s.turnCount)} 轮`,
      track: s.track,
      status: s.status,
      workspace: s.workspace,
      dateStamp: s.dateStamp,
      turnCount: s.turnCount,
      sessionId: s.id,
    })

    const wsNodeId = s.workspace.length > 0 && s.workspace !== 'unknown' ? `ws:${s.workspace}` : ''
    if (wsNodeId.length > 0 && nodeIds.has(wsNodeId)) {
      pushEdge({
        id: `e-ws-${s.id}`,
        source: wsNodeId,
        target: sNodeId,
        kind: 'origin',
        label: '所属工作区',
      })
    } else if (s.track === 'companion' && nodeIds.has('crown:us')) {
      pushEdge({
        id: `e-us-${s.id}`,
        source: 'crown:us',
        target: sNodeId,
        kind: 'origin',
        label: '陪伴会话',
      })
    } else if (nodeIds.has('crown:horizon')) {
      pushEdge({
        id: `e-hz-${s.id}`,
        source: 'crown:horizon',
        target: sNodeId,
        kind: 'origin',
        label: '工作会话',
      })
    }
  }

  // ── Tier 2 (Leaf) & Tier 3 (Pattern) Memories ──────────────────────────────
  const patternKinds = new Set(['habit', 'motif'])
  for (const m of visibleMemories) {
    const tier = patternKinds.has(m.kind) ? 'pattern' : 'leaf'
    pushNode({
      id: `mem:${m.id}`,
      tier,
      nodeType: 'memory',
      label: m.title,
      subtitle: m.createdAt.slice(0, 10),
      track: m.track,
      kind: m.kind,
      status: m.status,
      workspace: m.workspace,
      dateStamp: m.createdAt.slice(0, 10),
      pinned: m.pinned,
      sessionId: m.originSessionId,
      memoryId: m.id,
    })
  }

  // Connect memory genealogy edges
  const manualPairSeen = new Set<string>()
  let manualLinks = 0

  for (const m of visibleMemories) {
    const mNodeId = `mem:${m.id}`
    const isPattern = patternKinds.has(m.kind)

    // 1. Digested genealogy edges (leaf -> pattern)
    let hasDigestedAnchor = false
    for (const srcId of m.digestedIds) {
      const srcNode = `mem:${srcId}`
      if (nodeIds.has(srcNode)) {
        hasDigestedAnchor = true
        pushEdge({
          id: `e-dig-${srcId}-${m.id}`,
          source: srcNode,
          target: mNodeId,
          kind: 'digested',
          label: '织合生长',
        })
      }
    }
    if (m.digestedInto !== undefined && m.digestedInto.length > 0) {
      const motifNode = `mem:${m.digestedInto}`
      if (nodeIds.has(motifNode)) {
        pushEdge({
          id: `e-dig-${m.id}-${m.digestedInto}`,
          source: mNodeId,
          target: motifNode,
          kind: 'digested',
          label: '归入织线',
        })
      }
    }

    // 2. Origin session link (always for leaf; fallback for pattern with no digestedIds in graph)
    if (!isPattern || !hasDigestedAnchor) {
      const sessNode = m.originSessionId.length > 0 ? `session:${m.originSessionId}` : ''
      if (sessNode.length > 0 && nodeIds.has(sessNode)) {
        pushEdge({
          id: `e-orig-${m.originSessionId}-${m.id}`,
          source: sessNode,
          target: mNodeId,
          kind: 'origin',
          label: '出自会话',
        })
      } else if (m.workspace.length > 0 && nodeIds.has(`ws:${m.workspace}`)) {
        pushEdge({
          id: `e-wsorig-${m.workspace}-${m.id}`,
          source: `ws:${m.workspace}`,
          target: mNodeId,
          kind: 'origin',
          label: '归属工作区',
        })
      } else if (m.track === 'companion' && nodeIds.has('crown:us')) {
        pushEdge({
          id: `e-usorig-${m.id}`,
          source: 'crown:us',
          target: mNodeId,
          kind: 'origin',
          label: '陪伴记忆',
        })
      } else if (nodeIds.has('crown:horizon')) {
        pushEdge({
          id: `e-hzorig-${m.id}`,
          source: 'crown:horizon',
          target: mNodeId,
          kind: 'origin',
          label: '工作记忆',
        })
      }
    }

    // 3. Supersede / overturning edges (old -> new)
    for (const oldId of m.supersedes) {
      const oldNode = `mem:${oldId}`
      if (nodeIds.has(oldNode)) {
        pushEdge({
          id: `e-sup-${oldId}-${m.id}`,
          source: oldNode,
          target: mNodeId,
          kind: 'supersedes',
          label: '翻案取代',
        })
      }
    }

    // 4. Human-authored manual threads (undirected deduplicated pair)
    for (const peerId of m.relatedIds ?? []) {
      const peerNode = `mem:${peerId}`
      if (!nodeIds.has(peerNode) || peerId === m.id) continue
      const [lo, hi] = m.id < peerId ? [m.id, peerId] : [peerId, m.id]
      const pairKey = `${lo}|${hi}`
      if (manualPairSeen.has(pairKey)) continue
      manualPairSeen.add(pairKey)
      manualLinks += 1
      pushEdge({
        id: `e-man-${lo}-${hi}`,
        source: `mem:${lo}`,
        target: `mem:${hi}`,
        kind: 'manual',
        label: '手牵关联',
      })
    }
  }

  return {
    nodes,
    edges,
    stats: {
      crowns: nodes.filter((n) => n.tier === 'crown').length,
      sessions: nodes.filter((n) => n.tier === 'session').length,
      leaves: nodes.filter((n) => n.tier === 'leaf').length,
      patterns: nodes.filter((n) => n.tier === 'pattern').length,
      manualLinks,
    },
  }
}
