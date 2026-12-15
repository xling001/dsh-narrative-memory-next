/**
 * «03 图谱» True Memory-to-Memory Constellation Workbench (`src/ui/garden-atlas.ts`):
 *  - Obsidian-style relational graph over real memories ONLY (no directory/folder shell nodes).
 *  - Frozen deterministic force-directed constellation layout (Golden-angle phyllotaxis seed +
 *    community cohesion + 120 synchronous ticks, then frozen — zero perpetual animation).
 *  - Four truthful relation layers: `supersedes` (翻案), `digested` (织合),
 *    `manual`/`wikilink` (手牵/双链), and offline explainable `inferred` (语义推断 + 理由).
 *  - Interactive global / 1–2 hop local focus, two-node shortest-path exploration,
 *    individual node dragging, zoom/pan, collision-aware labels, and dual-track metabolic
 *    vitality lens (Work editorial archive/wake vs. Companion natural living fade).
 */

import './react-env.js'
import {
  apiRequest,
  kindLabel,
  trackLabel,
  type GraphEdgeItem,
  type GraphNodeItem,
  type GraphPayload,
  type PanelMemory,
} from './api.js'
import type { Child, VNode } from './react-env.js'
import { CollectorTicket, FrameCorners } from './theme.js'

type AtlasScope = 'global' | 'local'
type AtlasTrackFilter = 'all' | 'work' | 'companion'

interface PlacedStar {
  readonly node: GraphNodeItem
  readonly x: number
  readonly y: number
  readonly r: number
  readonly showLabel: boolean
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const CANVAS_W = 880
const CANVAS_H = 540
const CENTER_X = CANVAS_W / 2
const CENTER_Y = CANVAS_H / 2

function truncateTitle(text: string, max = 10): string {
  const clean = text.trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function jewelColorForMemory(n: GraphNodeItem): string {
  if (n.kind === 'decision') return 'var(--nm-jewel-decision)'
  if (n.kind === 'verbatim') return 'var(--nm-jewel-verbatim)'
  if (n.kind === 'note') return 'var(--nm-jewel-note)'
  if (n.kind === 'habit') return 'var(--nm-jewel-habit)'
  if (n.kind === 'motif') return 'var(--nm-jewel-motif)'
  return 'var(--nm-gold)'
}

function vitalityLabel(phase: GraphNodeItem['vitality']['phase'], track: GraphNodeItem['track']): string {
  if (phase === 'vivid') return '鲜活'
  if (phase === 'settling') return '沉淀中'
  if (phase === 'faded') return track === 'companion' ? '褪色远星' : '待修剪'
  return '休眠 / 冷库'
}

function edgeKindLabel(kind: GraphEdgeItem['kind']): string {
  if (kind === 'supersedes') return '翻案'
  if (kind === 'digested') return '织合'
  if (kind === 'manual') return '手牵'
  if (kind === 'wikilink') return '双链'
  return '推断'
}

/** Extracts the 1..depth-hop ego neighborhood around `focusId`. */
function selectLocalSubgraph(
  focusId: string,
  depth: 1 | 2,
  nodes: readonly GraphNodeItem[],
  edges: readonly GraphEdgeItem[],
): { nodes: GraphNodeItem[]; edges: GraphEdgeItem[]; hops: Map<string, number> } {
  const hops = new Map<string, number>([[focusId, 0]])
  let frontier = [focusId]
  for (let d = 1; d <= depth; d += 1) {
    const next: string[] = []
    for (const cur of frontier) {
      for (const e of edges) {
        const peer = e.source === cur ? e.target : e.target === cur ? e.source : null
        if (peer !== null && !hops.has(peer)) {
          hops.set(peer, d)
          next.push(peer)
        }
      }
    }
    frontier = next
    if (frontier.length === 0) break
  }
  const subNodes = nodes.filter((n) => hops.has(n.id))
  const subEdges = edges.filter((e) => hops.has(e.source) && hops.has(e.target))
  return { nodes: subNodes, edges: subEdges, hops }
}

/** BFS shortest path between two memory nodes over currently visible edges. */
function findShortestPath(
  startId: string,
  endId: string,
  edges: readonly GraphEdgeItem[],
): { nodeIds: string[]; edgeIds: string[] } | null {
  if (startId === endId) return { nodeIds: [startId], edgeIds: [] }
  const prevNode = new Map<string, string>()
  const prevEdge = new Map<string, string>()
  const visited = new Set<string>([startId])
  const queue = [startId]

  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const e of edges) {
      const peer = e.source === cur ? e.target : e.target === cur ? e.source : null
      if (peer === null || visited.has(peer)) continue
      visited.add(peer)
      prevNode.set(peer, cur)
      prevEdge.set(peer, e.id)
      if (peer === endId) {
        const nodeIds: string[] = [endId]
        const edgeIds: string[] = []
        let walk = endId
        while (walk !== startId) {
          const eid = prevEdge.get(walk)
          const p = prevNode.get(walk)
          if (!p || !eid) break
          edgeIds.unshift(eid)
          nodeIds.unshift(p)
          walk = p
        }
        return { nodeIds, edgeIds }
      }
      queue.push(peer)
    }
  }
  return null
}

/**
 * Deterministic frozen constellation layout:
 *  - Global mode: Golden-angle seed + 120 synchronous force iterations (community & edge attraction,
 *    node repulsion, soft outer-ring placement for isolated stars).
 *  - Local ego mode: Pins focus star to center and places 1-hop & 2-hop neighbors on engraved brass rings.
 */
function computeConstellationLayout(input: {
  nodes: readonly GraphNodeItem[]
  edges: readonly GraphEdgeItem[]
  scope: AtlasScope
  focusId: string | null
  localHops: ReadonlyMap<string, number> | null
  offsets: Readonly<Record<string, { x: number; y: number }>>
  priorityIds: ReadonlySet<string>
}): Map<string, PlacedStar> {
  const { nodes, edges, scope, focusId, localHops, offsets, priorityIds } = input
  const raw = new Map<string, { node: GraphNodeItem; x: number; y: number; vx: number; vy: number; r: number }>()
  if (nodes.length === 0) return new Map()

  // Local Ego Astrolabe Mode
  if (scope === 'local' && focusId && localHops) {
    const hop1 = nodes.filter((n) => localHops.get(n.id) === 1).sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
    const hop2 = nodes.filter((n) => localHops.get(n.id) === 2).sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
    const centerNode = nodes.find((n) => n.id === focusId)
    if (centerNode) {
      raw.set(centerNode.id, { node: centerNode, x: CENTER_X, y: CENTER_Y, vx: 0, vy: 0, r: 16 })
    }
    hop1.forEach((n, i) => {
      const ang = -Math.PI / 2 + (i / Math.max(1, hop1.length)) * Math.PI * 2
      const rad = hop2.length > 0 ? 138 : 168
      raw.set(n.id, {
        node: n,
        x: CENTER_X + Math.cos(ang) * rad,
        y: CENTER_Y + Math.sin(ang) * rad,
        vx: 0,
        vy: 0,
        r: Math.min(15, 10 + n.degree * 1.1),
      })
    })
    hop2.forEach((n, i) => {
      const ang = -Math.PI / 2 + Math.PI / Math.max(4, hop2.length) + (i / Math.max(1, hop2.length)) * Math.PI * 2
      raw.set(n.id, {
        node: n,
        x: CENTER_X + Math.cos(ang) * 232,
        y: CENTER_Y + Math.sin(ang) * 232,
        vx: 0,
        vy: 0,
        r: Math.min(13, 9 + n.degree * 0.8),
      })
    })
  } else {
    // Global Organic Constellation: separate connected vs isolated so isolated stars never crush clusters
    const sorted = [...nodes].sort((a, b) => b.degree - a.degree || a.community - b.community || a.id.localeCompare(b.id))
    const connected = sorted.filter((n) => n.degree > 0)
    const isolated = sorted.filter((n) => n.degree === 0)

    const seedList = connected.length > 0 ? connected : sorted
    seedList.forEach((n, i) => {
      const rad = seedList.length === 1 ? 0 : 48 + Math.sqrt(i + 1) * (connected.length > 14 ? 46 : 58)
      const ang = i * GOLDEN_ANGLE
      // Subtle horizontal bias by track when viewing all tracks so Work & Companion subtly breathe apart
      const trackBias = n.track === 'companion' ? 36 : -36
      const r = Math.min(16, 9.5 + Math.min(5, n.degree) * 1.2 + (n.pinned ? 1.5 : 0))
      raw.set(n.id, {
        node: n,
        x: CENTER_X + Math.cos(ang) * rad + (connected.length > 1 ? trackBias : 0),
        y: CENTER_Y + Math.sin(ang) * rad * 0.78,
        vx: 0,
        vy: 0,
        r,
      })
    })

    // 120 synchronous deterministic force ticks on connected subgraph
    const simNodes = [...raw.values()]
    const simEdges = edges.filter((e) => raw.has(e.source) && raw.has(e.target))
    const repulseK = simNodes.length > 20 ? 8400 : 12500
    const idealLen = simNodes.length > 20 ? 132 : 168

    for (let iter = 0; iter < 120; iter += 1) {
      const cooling = 1 - iter / 135
      // Pairwise repulsion + gentle same-community cohesion
      for (let i = 0; i < simNodes.length; i += 1) {
        const a = simNodes[i]!
        for (let j = i + 1; j < simNodes.length; j += 1) {
          const b = simNodes[j]!
          let dx = b.x - a.x
          let dy = b.y - a.y
          const distSq = dx * dx + dy * dy + 0.01
          const dist = Math.sqrt(distSq)
          const minSep = a.r + b.r + 54
          const rep = repulseK / distSq + (dist < minSep ? (minSep - dist) * 0.45 : 0)
          dx /= dist
          dy /= dist
          a.vx -= dx * rep
          a.vy -= dy * rep
          b.vx += dx * rep
          b.vy += dy * rep
          if (a.node.community === b.node.community && dist > idealLen * 1.15) {
            const coh = 0.012 * (dist - idealLen)
            a.vx += dx * coh
            a.vy += dy * coh
            b.vx -= dx * coh
            b.vy -= dy * coh
          }
        }
      }
      // Edge spring attraction (hard edges pull slightly tighter than inferred edges)
      for (const e of simEdges) {
        const a = raw.get(e.source)
        const b = raw.get(e.target)
        if (!a || !b) continue
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dist = Math.sqrt(dx * dx + dy * dy) + 0.01
        const targetLen = e.kind === 'inferred' ? idealLen * 1.18 : idealLen * 0.88
        const stiffness = e.kind === 'inferred' ? 0.024 : 0.048
        const force = (dist - targetLen) * stiffness
        const fx = (dx / dist) * force
        const fy = (dy / dist) * force
        a.vx += fx
        a.vy += fy
        b.vx -= fx
        b.vy -= fy
      }
      // Mild centering gravity & damping
      for (const p of simNodes) {
        p.vx += (CENTER_X - p.x) * 0.014
        p.vy += (CENTER_Y - p.y) * 0.016
        p.vx *= 0.72
        p.vy *= 0.72
        const maxStep = 14 * cooling + 1.5
        const step = Math.sqrt(p.vx * p.vx + p.vy * p.vy)
        if (step > maxStep) {
          p.vx = (p.vx / step) * maxStep
          p.vy = (p.vy / step) * maxStep
        }
        p.x = Math.max(66, Math.min(CANVAS_W - 66, p.x + p.vx))
        p.y = Math.max(58, Math.min(CANVAS_H - 64, p.y + p.vy))
      }
    }

    // Place isolated stars gracefully along the quiet lower/outer margin arc so they never scatter randomly
    if (connected.length > 0 && isolated.length > 0) {
      isolated.forEach((n, idx) => {
        const ratio = isolated.length === 1 ? 0.5 : idx / (isolated.length - 1)
        const ang = Math.PI * 0.16 + ratio * Math.PI * 0.68
        const x = CENTER_X + Math.cos(ang) * 355
        const y = Math.min(CANVAS_H - 54, CENTER_Y + 62 + Math.sin(ang) * 185)
        raw.set(n.id, { node: n, x, y, vx: 0, vy: 0, r: 9.5 })
      })
    }
  }

  // Apply user-dragged node offsets
  const positioned = [...raw.values()].map((p) => {
    const off = offsets[p.node.id]
    return {
      node: p.node,
      x: p.x + (off?.x ?? 0),
      y: p.y + (off?.y ?? 0),
      r: p.r,
    }
  })

  // Collision-aware label visibility (priority nodes always shown; lower-priority skipped on overlap)
  const labelOrder = [...positioned].sort((a, b) => {
    const pa = priorityIds.has(a.node.id) ? 1 : 0
    const pb = priorityIds.has(b.node.id) ? 1 : 0
    if (pa !== pb) return pb - pa
    if (a.node.pinned !== b.node.pinned) return a.node.pinned ? -1 : 1
    if (a.node.degree !== b.node.degree) return b.node.degree - a.node.degree
    return b.node.vitality.score - a.node.vitality.score
  })

  const occupied: { x0: number; y0: number; x1: number; y1: number }[] = []
  const showLabelSet = new Set<string>()
  for (const item of labelOrder) {
    const textW = Math.min(10, item.node.label.length) * 10.5 + 10
    const box = {
      x0: item.x - textW / 2,
      y0: item.y + item.r + 3,
      x1: item.x + textW / 2,
      y1: item.y + item.r + 19,
    }
    const mustShow = priorityIds.has(item.node.id)
    const collides = occupied.some(
      (b) => !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1),
    )
    if (mustShow || !collides) {
      showLabelSet.add(item.node.id)
      occupied.push(box)
    }
  }

  const out = new Map<string, PlacedStar>()
  for (const item of positioned) {
    out.set(item.node.id, { ...item, showLabel: showLabelSet.has(item.node.id) })
  }
  return out
}

export function GardenAtlasPane(props: {
  initialData?: GraphPayload | null
  initialSelectedId?: string | null
}): VNode {
  const [data, setData] = useState<GraphPayload | null>(props.initialData ?? null)
  const [loading, setLoading] = useState(props.initialData === undefined)
  const [scope, setScope] = useState<AtlasScope>('global')
  const [localDepth, setLocalDepth] = useState<1 | 2>(1)
  const [trackFilter, setTrackFilter] = useState<AtlasTrackFilter>('all')
  const [edgeFilter, setEdgeFilter] = useState<{
    supersedes: boolean
    digested: boolean
    manual: boolean
    inferred: boolean
  }>({
    supersedes: true,
    digested: true,
    manual: true,
    inferred: true,
  })
  const [metabolismLens, setMetabolismLens] = useState(false)
  const [includeArchived, setIncludeArchived] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(props.initialSelectedId ?? null)
  const [pathMode, setPathMode] = useState(false)
  const [pathEnds, setPathEnds] = useState<{ start: string | null; end: string | null }>({ start: null, end: null })
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { x: number; y: number }>>({})
  const [dragState, setDragState] = useState<{
    kind: 'pan' | 'node'
    nodeId?: string
    mx: number
    my: number
    ox: number
    oy: number
    moved: boolean
  } | null>(null)
  const [linkTargetId, setLinkTargetId] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [suppressClickUntil, setSuppressClickUntil] = useState(0)

  const loadGraph = async (withArchived = includeArchived): Promise<void> => {
    setLoading(true)
    const res = await apiRequest<GraphPayload>(`/graph${withArchived ? '?includeArchived=1' : ''}`)
    setLoading(false)
    if (res.ok && res.value) {
      setData(res.value)
    } else {
      setNotice(res.message ?? '未能读取记忆关系图谱')
    }
  }

  useEffect(() => {
    if (props.initialData === undefined) {
      void loadGraph(includeArchived)
    }
  }, [includeArchived])

  const handleLink = async (sourceId: string, targetId: string, action: 'link' | 'unlink'): Promise<void> => {
    if (!sourceId || !targetId || busy) return
    setBusy(true)
    const res = await apiRequest('/memory-link', {
      method: 'POST',
      body: { sourceId, targetId, action },
    })
    setBusy(false)
    if (res.ok) {
      setLinkTargetId('')
      setNotice(action === 'link' ? '已写入永久人工关联线（Obsidian frontmatter related）。' : '已解开这条人工关联线。')
      await loadGraph(includeArchived)
    } else {
      setNotice(res.message ?? '关联操作失败')
    }
  }

  const handleMetabolism = async (id: string, action: 'archive' | 'wake'): Promise<void> => {
    if (busy) return
    setBusy(true)
    const res = await apiRequest('/memory-metabolism', {
      method: 'POST',
      body: { id, action },
    })
    setBusy(false)
    if (res.ok) {
      setNotice(action === 'archive' ? '已将该条记忆沉入冷库（常规开场不注入，按需检索仍可找回）。' : '已从冷库重新唤醒该条记忆。')
      await loadGraph(includeArchived)
    } else {
      setNotice(res.message ?? '代谢状态更新失败')
    }
  }

  if (loading && data === null) {
    return h(
      'section',
      { className: 'nm-frame' },
      h(FrameCorners, null),
      h('div', { className: 'nm-muted' }, '正在计算记忆之间的关联与星图坐标…'),
    )
  }

  const allNodes = data?.graph.nodes ?? []
  const allEdges = data?.graph.edges ?? []
  const memoriesById = data?.memoriesById ?? {}
  const stats = data?.graph.stats ?? {
    totalNodes: 0,
    workNodes: 0,
    companionNodes: 0,
    hardEdges: 0,
    inferredEdges: 0,
    manualEdges: 0,
    isolatedCount: 0,
    fadedCount: 0,
    communityCount: 0,
  }

  // Filter by track and relation layers
  const trackNodes = allNodes.filter((n) => trackFilter === 'all' || n.track === trackFilter)
  const trackNodeIds = new Set(trackNodes.map((n) => n.id))
  const trackEdges = allEdges.filter((e) => {
    if (!trackNodeIds.has(e.source) || !trackNodeIds.has(e.target)) return false
    if (e.kind === 'wikilink') return edgeFilter.manual
    return edgeFilter[e.kind]
  })

  const effectiveSelectedId = selectedId !== null && trackNodeIds.has(selectedId) ? selectedId : null
  const localFocusId = scope === 'local' ? (effectiveSelectedId ?? data?.graph.hubIds.find((id) => trackNodeIds.has(id)) ?? trackNodes[0]?.id ?? null) : null
  const localSub = scope === 'local' && localFocusId !== null
    ? selectLocalSubgraph(localFocusId, localDepth, trackNodes, trackEdges)
    : null

  const visibleNodes = localSub ? localSub.nodes : trackNodes
  const visibleEdges = localSub ? localSub.edges : trackEdges
  const visibleNodeMap = new Map<string, GraphNodeItem>(visibleNodes.map((n) => [n.id, n]))

  // Path finder calculation
  const activePath =
    pathMode && pathEnds.start && pathEnds.end && visibleNodeMap.has(pathEnds.start) && visibleNodeMap.has(pathEnds.end)
      ? findShortestPath(pathEnds.start, pathEnds.end, visibleEdges)
      : null
  const pathNodeSet = new Set(activePath?.nodeIds ?? [])
  const pathEdgeSet = new Set(activePath?.edgeIds ?? [])

  // Neighbor spotlight for selected node (when not in path result mode)
  const spotlightNodes = new Set<string>()
  const spotlightEdges = new Set<string>()
  if (activePath) {
    for (const id of pathNodeSet) spotlightNodes.add(id)
    for (const eid of pathEdgeSet) spotlightEdges.add(eid)
  } else if (effectiveSelectedId && visibleNodeMap.has(effectiveSelectedId)) {
    spotlightNodes.add(effectiveSelectedId)
    for (const e of visibleEdges) {
      if (e.source === effectiveSelectedId || e.target === effectiveSelectedId) {
        spotlightEdges.add(e.id)
        spotlightNodes.add(e.source)
        spotlightNodes.add(e.target)
      }
    }
  }
  const hasSpotlight = spotlightNodes.size > 0

  const priorityLabels = new Set<string>([
    ...spotlightNodes,
    ...(data?.graph.hubIds.slice(0, 4) ?? []),
  ])
  if (pathEnds.start) priorityLabels.add(pathEnds.start)

  const placed = computeConstellationLayout({
    nodes: visibleNodes,
    edges: visibleEdges,
    scope,
    focusId: localFocusId,
    localHops: localSub?.hops ?? null,
    offsets: nodeOffsets,
    priorityIds: priorityLabels,
  })

  const selectedNode = effectiveSelectedId ? (visibleNodeMap.get(effectiveSelectedId) ?? allNodes.find((n) => n.id === effectiveSelectedId) ?? null) : null
  const selectedMemory: PanelMemory | null = selectedNode ? (memoriesById[selectedNode.memoryId] ?? null) : null

  // All edges incident to selected node (both hard and inferred, with human-readable reasons!)
  const incidentEdges = selectedNode
    ? trackEdges
        .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
        .map((e) => {
          const peerId = e.source === selectedNode.id ? e.target : e.source
          const peer = visibleNodeMap.get(peerId) ?? allNodes.find((n) => n.id === peerId)
          return { edge: e, peerId, peer }
        })
        .filter((x) => x.peer !== undefined)
    : []

  const manualPeerIds = new Set<string>(selectedMemory?.relatedIds ?? [])
  for (const e of allEdges) {
    if (e.kind === 'manual' && selectedNode) {
      if (e.source === selectedNode.id) manualPeerIds.add(e.target)
      if (e.target === selectedNode.id) manualPeerIds.add(e.source)
    }
  }
  const linkCandidates = selectedMemory
    ? Object.values(memoriesById).filter((m) => m.id !== selectedMemory.id && !manualPeerIds.has(m.id))
    : []

  const onCanvasMouseDown = (e: MouseEvent): void => {
    const nodeEl = (e.target as HTMLElement | null)?.closest('[data-star-id]') as HTMLElement | null
    if (nodeEl) {
      const nid = nodeEl.getAttribute('data-star-id') ?? ''
      const cur = nodeOffsets[nid] ?? { x: 0, y: 0 }
      setDragState({ kind: 'node', nodeId: nid, mx: e.clientX, my: e.clientY, ox: cur.x, oy: cur.y, moved: false })
      return
    }
    setDragState({ kind: 'pan', mx: e.clientX, my: e.clientY, ox: pan.x, oy: pan.y, moved: false })
  }

  const onCanvasMouseMove = (e: MouseEvent): void => {
    if (!dragState) return
    const rawDx = e.clientX - dragState.mx
    const rawDy = e.clientY - dragState.my
    const hasMoved = dragState.moved || Math.hypot(rawDx, rawDy) > 4
    if (!hasMoved) return
    if (!dragState.moved) setDragState({ ...dragState, moved: true })
    const dx = rawDx / zoom
    const dy = rawDy / zoom
    if (dragState.kind === 'node' && dragState.nodeId) {
      const nid = dragState.nodeId
      setNodeOffsets((prev) => ({ ...prev, [nid]: { x: dragState.ox + dx, y: dragState.oy + dy } }))
    } else {
      setPan({ x: dragState.ox + rawDx, y: dragState.oy + rawDy })
    }
  }

  const onCanvasMouseUp = (): void => {
    if (dragState) {
      if (dragState.moved) setSuppressClickUntil(Date.now() + 180)
      setDragState(null)
    }
  }

  const onCanvasWheel = (e: WheelEvent): void => {
    e.preventDefault()
    const delta = e.deltaY > 0 ? -0.12 : 0.12
    setZoom((z) => Math.max(0.5, Math.min(2.4, Number((z + delta).toFixed(2)))))
  }

  const onStarClick = (nodeId: string, e: MouseEvent): void => {
    e.stopPropagation()
    if (Date.now() < suppressClickUntil) return
    setNotice(null)
    if (pathMode) {
      if (!pathEnds.start || (pathEnds.start && pathEnds.end)) {
        setPathEnds({ start: nodeId, end: null })
        setSelectedId(nodeId)
      } else if (pathEnds.start !== nodeId) {
        setPathEnds({ start: pathEnds.start, end: nodeId })
        setSelectedId(nodeId)
      }
      return
    }
    setSelectedId(nodeId)
    setLinkTargetId('')
  }

  // Build directional SVG arrowhead markers for directed lineage curves (`supersedes` / `digested`)
  const arrowMarker = (id: string, color: string): Child =>
    h(
      'marker',
      {
        key: id,
        id,
        viewBox: '0 0 10 10',
        refX: 8,
        refY: 5,
        markerWidth: 6,
        markerHeight: 6,
        orient: 'auto-start-reverse',
      },
      h('path', { d: 'M 1.5 1.8 L 8.5 5 L 1.5 8.2 z', fill: color }),
    )
  const svgDefs: Child[] = [
    arrowMarker('nm-arr-sup', 'var(--nm-danger)'),
    arrowMarker('nm-arr-dig', 'var(--nm-gold)'),
    arrowMarker('nm-arr-man', 'var(--nm-thread)'),
  ]

  return h(
    'section',
    { className: 'nm-frame' },
    h(FrameCorners, null),
    h(
      'div',
      { className: 'nm-sec-head' },
      h('span', { className: 'nm-sec-title' }, '记忆星图 · 条目关系与新陈代谢'),
      h(
        'span',
        { className: 'nm-sec-sub' },
        `记忆 ${String(stats.totalNodes)} · 硬关联 ${String(stats.hardEdges)} · 推断 ${String(stats.inferredEdges)} · 孤岛 ${String(stats.isolatedCount)} · 褪色 ${String(stats.fadedCount)}`,
      ),
    ),

    // Controls Toolbar
    h(
      'div',
      { className: 'nm-atlas-bar' },
      h(
        'div',
        { className: 'nm-row' },
        h(
          'button',
          {
            type: 'button',
            className: `nm-btn nm-btn-sm ${scope === 'global' ? '' : 'nm-btn-ghost'}`,
            onClick: () => { setScope('global'); setZoom(1); setPan({ x: 0, y: 0 }) },
          },
          '全馆星图',
        ),
        h(
          'button',
          {
            type: 'button',
            className: `nm-btn nm-btn-sm ${scope === 'local' ? '' : 'nm-btn-ghost'}`,
            onClick: () => { setScope('local'); setZoom(1); setPan({ x: 0, y: 0 }) },
          },
          `局部聚焦 (${String(localDepth)}跳)`,
        ),
        scope === 'local'
          ? h(
              'button',
              {
                type: 'button',
                className: 'nm-btn nm-btn-ghost nm-btn-sm',
                onClick: () => setLocalDepth(localDepth === 1 ? 2 : 1),
              },
              localDepth === 1 ? '扩至 2 跳' : '收至 1 跳',
            )
          : null,
        h('span', { className: 'nm-atlas-sep' }),
        ...(['all', 'work', 'companion'] as const).map((tr) =>
          h(
            'button',
            {
              key: tr,
              type: 'button',
              className: `nm-btn nm-btn-sm ${trackFilter === tr ? '' : 'nm-btn-ghost'}`,
              onClick: () => setTrackFilter(tr),
            },
            tr === 'all' ? '全馆' : trackLabel(tr),
          ),
        ),
        h('span', { className: 'nm-atlas-sep' }),
        h(
          'button',
          {
            type: 'button',
            className: `nm-btn nm-btn-sm ${pathMode ? '' : 'nm-btn-ghost'}`,
            onClick: () => {
              const next = !pathMode
              setPathMode(next)
              setPathEnds({ start: next ? effectiveSelectedId : null, end: null })
            },
          },
          pathMode ? '✦ 寻路中' : '两点寻路',
        ),
        h(
          'button',
          {
            type: 'button',
            className: `nm-btn nm-btn-sm ${metabolismLens ? '' : 'nm-btn-ghost'}`,
            onClick: () => setMetabolismLens(!metabolismLens),
          },
          metabolismLens ? '✦ 代谢透视' : '代谢透视',
        ),
      ),
      h(
        'div',
        { className: 'nm-row' },
        ...(
          [
            { k: 'supersedes', label: '翻案', cls: 'nm-dot-sup' },
            { k: 'digested', label: '织合', cls: 'nm-dot-dig' },
            { k: 'manual', label: '手牵/双链', cls: 'nm-dot-man' },
            { k: 'inferred', label: '自动推断', cls: 'nm-dot-inf' },
          ] as const
        ).map((item) =>
          h(
            'button',
            {
              key: item.k,
              type: 'button',
              className: `nm-atlas-legend-btn ${edgeFilter[item.k] ? 'nm-on' : ''}`,
              onClick: () => setEdgeFilter((prev) => ({ ...prev, [item.k]: !prev[item.k] })),
            },
            h('span', { className: `nm-atlas-dot ${item.cls}` }),
            item.label,
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: `nm-btn nm-btn-sm ${includeArchived ? '' : 'nm-btn-ghost'}`,
            onClick: () => setIncludeArchived(!includeArchived),
          },
          includeArchived ? '含冷库' : '隐冷库',
        ),
        h('span', { className: 'nm-spacer' }),
        h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2)))) }, '−'),
        h('span', { className: 'nm-sec-sub' }, `${String(Math.round(zoom * 100))}%`),
        h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2)))) }, '+'),
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-ghost nm-btn-sm',
            onClick: () => {
              setZoom(1)
              setPan({ x: 0, y: 0 })
              setNodeOffsets({})
              setSelectedId(null)
              setPathEnds({ start: null, end: null })
            },
          },
          '重置',
        ),
      ),
    ),

    // Path Exploration Strip
    pathMode
      ? h(
          'div',
          { className: 'nm-notice' },
          !pathEnds.start
            ? '两点寻路：请先在星图上点选【起点】记忆，再点选【终点】记忆。'
            : !pathEnds.end
              ? `起点已选「${visibleNodeMap.get(pathEnds.start)?.label ?? pathEnds.start}」，请再点选【终点】记忆…`
              : activePath
                ? `找到最短路径（共 ${String(activePath.edgeIds.length)} 跳）：${activePath.nodeIds.map((id) => visibleNodeMap.get(id)?.label ?? id).join('  →  ')}`
                : `「${visibleNodeMap.get(pathEnds.start)?.label ?? ''}」与「${visibleNodeMap.get(pathEnds.end)?.label ?? ''}」之间目前没有连通路径，可以给它们亲手牵一条线！`,
        )
      : null,

    notice ? h('div', { className: 'nm-notice' }, notice) : null,

    // Interactive SVG Constellation Stage
    visibleNodes.length === 0
      ? h('div', { className: 'nm-muted', style: { padding: '28px 0', textAlign: 'center' } }, '当前筛选下尚无记忆星点。沉淀几条记忆后，它们会自动在这里聚成关系星图。')
      : h(
          'div',
          {
            className: `nm-atlas-stage ${dragState ? 'nm-dragging' : ''}`,
            onMouseDown: onCanvasMouseDown,
            onMouseMove: onCanvasMouseMove,
            onMouseUp: onCanvasMouseUp,
            onMouseLeave: onCanvasMouseUp,
            onWheel: onCanvasWheel,
          },
          h(
            'svg',
            {
              className: 'nm-atlas-svg',
              viewBox: `0 0 ${String(CANVAS_W)} ${String(CANVAS_H)}`,
              role: 'img',
              'aria-label': '记忆关系星图',
              onClick: (e: MouseEvent) => {
                if (!(e.target as HTMLElement | null)?.closest('[data-star-id]')) {
                  if (!pathMode) setSelectedId(null)
                }
              },
            },
            h('defs', null, ...svgDefs),
            h(
              'g',
              {
                transform: `translate(${pan.x.toFixed(1)} ${pan.y.toFixed(1)}) translate(${CENTER_X.toFixed(1)} ${CENTER_Y.toFixed(1)}) scale(${zoom.toFixed(2)}) translate(${(-CENTER_X).toFixed(1)} ${(-CENTER_Y).toFixed(1)})`,
              },
              // Engraved subtle brass compass rings (stronger in local ego mode, whispers in global mode)
              h('circle', { cx: CENTER_X, cy: CENTER_Y, r: scope === 'local' ? 138 : 155, className: 'nm-atlas-orbit' }),
              h('circle', { cx: CENTER_X, cy: CENTER_Y, r: scope === 'local' ? 232 : 265, className: 'nm-atlas-orbit' }),
              h('line', { x1: CENTER_X - 280, y1: CENTER_Y, x2: CENTER_X + 280, y2: CENTER_Y, className: 'nm-atlas-guide' }),
              h('line', { x1: CENTER_X, y1: CENTER_Y - 245, x2: CENTER_X, y2: CENTER_Y + 245, className: 'nm-atlas-guide' }),

              // Edges Layer (trimmed cleanly to orb rim so arrowheads kiss the node boundary)
              ...visibleEdges.map((edge) => {
                const a = placed.get(edge.source)
                const b = placed.get(edge.target)
                if (!a || !b) return null
                const lit = spotlightEdges.has(edge.id)
                const dimmed = (hasSpotlight && !lit) || (metabolismLens && !lit)
                const dx = b.x - a.x
                const dy = b.y - a.y
                const len = Math.sqrt(dx * dx + dy * dy) || 1
                const ux = dx / len
                const uy = dy / len
                const sx = a.x + ux * (a.r + 2)
                const sy = a.y + uy * (a.r + 2)
                const ex = b.x - ux * (b.r + 4)
                const ey = b.y - uy * (b.r + 4)
                const mx = (sx + ex) / 2
                const my = (sy + ey) / 2
                const curveOffset = edge.kind === 'supersedes' ? 24 : edge.kind === 'inferred' ? -15 : 14
                const qx = mx - uy * curveOffset
                const qy = my + ux * curveOffset
                const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`
                const markerEnd =
                  edge.kind === 'supersedes'
                    ? 'url(#nm-arr-sup)'
                    : edge.kind === 'digested'
                      ? 'url(#nm-arr-dig)'
                      : edge.kind === 'wikilink'
                        ? 'url(#nm-arr-man)'
                        : undefined
                return h(
                  'path',
                  {
                    key: edge.id,
                    d,
                    markerEnd,
                    className: `nm-atlas-edge nm-edge-${edge.kind} ${lit ? 'nm-edge-lit' : ''} ${dimmed ? 'nm-atlas-dim' : ''}`,
                  },
                  h('title', null, `${edge.label}${edge.reason ? `：${edge.reason}` : ''}`),
                )
              }),

              // Memory Jewel-Glass Orbs (clean luminous spheres with soft aura halo)
              ...[...placed.values()].map((star) => {
                const n = star.node
                const isSelected = effectiveSelectedId === n.id || pathEnds.start === n.id || pathEnds.end === n.id
                const isLit = spotlightNodes.has(n.id)
                const isFaded = n.vitality.phase === 'faded' || n.vitality.phase === 'dormant'
                const dimmed =
                  (hasSpotlight && !isLit) ||
                  (metabolismLens && !isFaded && !isSelected)
                const tone = jewelColorForMemory(n)
                const baseOpacity =
                  dimmed
                    ? undefined
                    : metabolismLens && isFaded
                      ? 1
                      : n.vitality.phase === 'dormant'
                        ? 0.42
                        : n.vitality.phase === 'faded'
                          ? 0.62
                          : n.vitality.phase === 'settling'
                            ? 0.88
                            : 1

                return h(
                  'g',
                  {
                    key: n.id,
                    'data-star-id': n.id,
                    className: `nm-atlas-node ${isSelected ? 'nm-node-sel' : ''} ${dimmed ? 'nm-atlas-dim' : ''} ${isFaded ? 'nm-node-faded' : ''}`,
                    style: baseOpacity !== undefined ? { opacity: baseOpacity } : undefined,
                    onClick: (e: MouseEvent) => onStarClick(n.id, e),
                  },
                  h(
                    'title',
                    null,
                    `${n.label}（${kindLabel(n.kind)} · ${trackLabel(n.track)} · ${vitalityLabel(n.vitality.phase, n.track)} · ${String(n.degree)} 条关联）`,
                  ),
                  // Soft luminous outer aura
                  h('circle', {
                    cx: star.x,
                    cy: star.y,
                    r: star.r + (isSelected ? 8.5 : 5.5),
                    className: `nm-star-aura ${isSelected ? 'nm-aura-sel' : ''}`,
                    fill: metabolismLens && isFaded ? 'var(--nm-warn)' : tone,
                  }),
                  // Optional fine champagne-gold crown ring for selected / pinned / hub stars
                  isSelected || n.pinned || (metabolismLens && isFaded)
                    ? h('circle', {
                        cx: star.x,
                        cy: star.y,
                        r: star.r + (isSelected ? 4.2 : 3),
                        className: 'nm-node-halo',
                        stroke: metabolismLens && isFaded ? 'var(--nm-warn)' : tone,
                      })
                    : null,
                  // Translucent jewel-glass sphere body
                  h('circle', {
                    cx: star.x,
                    cy: star.y,
                    r: star.r,
                    className: 'nm-node-disc',
                    style: {
                      fill: tone,
                      fillOpacity: isSelected ? 0.78 : 0.30,
                      stroke: tone,
                    },
                  }),
                  // Concentrated luminous jewel core dot
                  h('circle', {
                    cx: star.x,
                    cy: star.y,
                    r: Math.max(2.4, star.r * 0.28),
                    className: 'nm-star-core',
                    fill: tone,
                  }),
                  star.showLabel
                    ? h(
                        'text',
                        {
                          x: star.x,
                          y: star.y + star.r + 15,
                          textAnchor: 'middle',
                          className: 'nm-node-label',
                        },
                        truncateTitle(n.label, 11),
                      )
                    : null,
                )
              }),
            ),
          ),
          h(
            'div',
            { className: 'nm-atlas-hint' },
            metabolismLens
              ? '代谢透视中：高亮显示自然褪色/长期未唤起的记忆 · 工作轨可修剪沉冷库，陪伴轨保留为远星或织合'
              : '虚线为纯离线内容推断关联（悬停或点选看理由）· 可拖拽单个星点微调 · 滚轮缩放',
          ),
        ),

    // Selected Memory Inspector + Relations + Metabolism + Manual Link
    selectedNode && selectedMemory
      ? h(
          'div',
          { className: 'nm-atlas-inspector' },
          h(CollectorTicket, {
            memory: selectedMemory,
            showStamp: true,
          }),

          // Dual-Track Metabolic Vitality Strip
          h(
            'div',
            { className: 'nm-metab-card' },
            h(
              'div',
              { className: 'nm-row', style: { marginBottom: '4px' } },
              h('span', { className: 'nm-stamp' }, `${trackLabel(selectedNode.track)}轨 · ${vitalityLabel(selectedNode.vitality.phase, selectedNode.track)}`),
              h('span', { className: 'nm-sec-sub' }, `鲜活度 ${String(Math.round(selectedNode.vitality.score * 100))}% · 已唤起 ${String(selectedNode.recallCount)} 次`),
              h('span', { className: 'nm-spacer' }),
              selectedNode.status !== 'superseded'
                ? selectedNode.status === 'archived'
                  ? h(
                      'button',
                      { type: 'button', className: 'nm-btn nm-btn-sm', disabled: busy, onClick: () => void handleMetabolism(selectedNode.id, 'wake') },
                      '从冷库唤醒',
                    )
                  : h(
                      'button',
                      { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', disabled: busy, onClick: () => void handleMetabolism(selectedNode.id, 'archive') },
                      selectedNode.track === 'work' ? '修剪沉入冷库' : '静置入冷库',
                    )
                : null,
            ),
            h('div', { className: 'nm-muted' }, selectedNode.vitality.reason),
          ),

          // Explainable Incident Edges (Hard + Inferred with Reasons + Promote button)
          h(
            'div',
            { className: 'nm-link-drawer' },
            h('div', { className: 'nm-sec-sub', style: { marginBottom: '6px' } }, `✦ 本条关联（${String(incidentEdges.length)} 条，点击跳转）`),
            incidentEdges.length === 0
              ? h('div', { className: 'nm-muted', style: { marginBottom: '8px' } }, '这条记忆目前是孤岛星点，可以在下方亲手为它牵一条关联线。')
              : h(
                  'div',
                  { className: 'nm-rel-list' },
                  ...incidentEdges.map(({ edge, peerId, peer }) =>
                    h(
                      'div',
                      { key: edge.id, className: 'nm-rel-row' },
                      h('span', { className: `nm-atlas-dot nm-dot-${edge.kind === 'supersedes' ? 'sup' : edge.kind === 'digested' ? 'dig' : edge.kind === 'inferred' ? 'inf' : 'man'}` }),
                      h('span', { className: 'nm-rel-kind' }, edgeKindLabel(edge.kind)),
                      h(
                        'button',
                        { type: 'button', className: 'nm-link-jump', onClick: () => setSelectedId(peerId) },
                        peer!.label,
                      ),
                      edge.reason ? h('span', { className: 'nm-rel-reason' }, edge.reason) : null,
                      h('span', { className: 'nm-spacer' }),
                      edge.kind === 'inferred'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'nm-btn nm-btn-ghost nm-btn-sm',
                              disabled: busy,
                              onClick: () => void handleLink(selectedMemory.id, peerId, 'link'),
                            },
                            '收为手牵',
                          )
                        : edge.kind === 'manual'
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'nm-link-del',
                                disabled: busy,
                                onClick: () => void handleLink(selectedMemory.id, peerId, 'unlink'),
                              },
                              '解开',
                            )
                          : null,
                    ),
                  ),
                ),

            // Manual Thread Selector
            linkCandidates.length > 0
              ? h(
                  'div',
                  { className: 'nm-row', style: { marginTop: '8px' } },
                  h(
                    'select',
                    {
                      className: 'nm-input',
                      style: { flex: '1 1 240px' },
                      value: linkTargetId,
                      onChange: (e: Event) => setLinkTargetId((e.target as HTMLSelectElement).value),
                    },
                    h('option', { value: '' }, '选择另一条记忆亲手牵起关联线…'),
                    ...linkCandidates.map((cand) =>
                      h(
                        'option',
                        { key: cand.id, value: cand.id },
                        `[${kindLabel(cand.kind)} · ${trackLabel(cand.track)}] ${cand.title}`,
                      ),
                    ),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'nm-btn nm-btn-sm',
                      disabled: busy || !linkTargetId,
                      onClick: () => void handleLink(selectedMemory.id, linkTargetId, 'link'),
                    },
                    '牵起关联线',
                  ),
                )
              : null,
          ),
        )
      : null,
  )
}
