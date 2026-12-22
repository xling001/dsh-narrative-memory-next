/**
 * «03 图谱» Classic Relational Memory Graph Workbench (`src/ui/garden-atlas.ts`):
 *  - Obsidian-style classic relational graph over real memories ONLY.
 *  - Deterministic natural force-cloud layout (`atlas-geometry.ts`) with three-tier
 *    memory hierarchy coloring & sizing:
 *      • Top (`草金`):  habit / motif / pinned
 *      • Mid (`苔绿`):  decision / note
 *      • Base (`紫藤`): verbatim first-hand quotes
 *  - Clean solid soft-glowing dots (with generous invisible hit targets + keyboard a11y),
 *    optional «仅看相连» filter, local 1–2 hop ego rings, two-node shortest path,
 *    random «🍃 随机一条», drag/zoom/pan, dual-track metabolism lens, and manual linking.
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
import { atlasEdgeCurve, layoutAtlas, type AtlasMemoryLayer } from './atlas-geometry.js'
import { CollectorTicket } from './components.js'

type AtlasScope = 'global' | 'local'
type AtlasTrackFilter = 'all' | 'work' | 'companion'

function layerColor(layer: AtlasMemoryLayer): string {
  if (layer === 'top') return 'var(--nm-layer-top)'
  if (layer === 'base') return 'var(--nm-layer-base)'
  return 'var(--nm-layer-mid)'
}

function layerLabel(layer: AtlasMemoryLayer): string {
  if (layer === 'top') return '规律层'
  if (layer === 'base') return '原话层'
  return '手记层'
}

function vitalityLabel(phase: GraphNodeItem['vitality']['phase'], track: GraphNodeItem['track']): string {
  if (phase === 'vivid') return '鲜活'
  if (phase === 'settling') return '沉淀中'
  if (phase === 'faded') return track === 'companion' ? '自然褪色' : '待修剪'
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
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [connectedOnly, setConnectedOnly] = useState(false)

  const loadGraph = async (withArchived = includeArchived): Promise<void> => {
    setLoading(true)
    const res = await apiRequest<GraphPayload>(`/graph${withArchived ? '?includeArchived=1' : ''}`)
    setLoading(false)
    if (res.ok && res.value) {
      setData(res.value)
    } else {
      setNotice(res.message ?? '未能读取记忆图谱')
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
      setNotice(action === 'link' ? '已写入永久关联线（Obsidian frontmatter related）。' : '已解开这条人工关联线。')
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
      h('div', { className: 'nm-muted' }, '正在读取记忆关系图谱…'),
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

  // Optional filter: hide isolated nodes in global view
  const connectedIds = new Set<string>()
  for (const e of trackEdges) {
    connectedIds.add(e.source)
    connectedIds.add(e.target)
  }
  const filteredGlobalNodes =
    scope === 'global' && connectedOnly ? trackNodes.filter((n) => connectedIds.has(n.id)) : trackNodes

  const effectiveSelectedId = selectedId !== null && trackNodeIds.has(selectedId) ? selectedId : null
  const localFocusId = scope === 'local'
    ? (effectiveSelectedId ?? data?.graph.hubIds.find((id) => trackNodeIds.has(id)) ?? trackNodes[0]?.id ?? null)
    : null
  const localSub = scope === 'local' && localFocusId !== null
    ? selectLocalSubgraph(localFocusId, localDepth, trackNodes, trackEdges)
    : null

  const visibleNodes = localSub ? localSub.nodes : filteredGlobalNodes
  const visibleEdges = localSub ? localSub.edges : trackEdges
  const visibleNodeMap = new Map<string, GraphNodeItem>(visibleNodes.map((n) => [n.id, n]))

  // Path finder calculation
  const activePath =
    pathMode && pathEnds.start && pathEnds.end && visibleNodeMap.has(pathEnds.start) && visibleNodeMap.has(pathEnds.end)
      ? findShortestPath(pathEnds.start, pathEnds.end, visibleEdges)
      : null
  const pathNodeSet = new Set(activePath?.nodeIds ?? [])
  const pathEdgeSet = new Set(activePath?.edgeIds ?? [])

  // Neighbor spotlight for selected or hovered node
  const spotlightAnchor =
    activePath !== null
      ? null
      : effectiveSelectedId && visibleNodeMap.has(effectiveSelectedId)
        ? effectiveSelectedId
        : hoveredId && visibleNodeMap.has(hoveredId)
          ? hoveredId
          : null
  const spotlightNodes = new Set<string>()
  const spotlightEdges = new Set<string>()
  if (activePath) {
    for (const id of pathNodeSet) spotlightNodes.add(id)
    for (const eid of pathEdgeSet) spotlightEdges.add(eid)
  } else if (spotlightAnchor !== null) {
    spotlightNodes.add(spotlightAnchor)
    for (const e of visibleEdges) {
      if (e.source === spotlightAnchor || e.target === spotlightAnchor) {
        spotlightEdges.add(e.id)
        spotlightNodes.add(e.source)
        spotlightNodes.add(e.target)
      }
    }
  }
  const hasSpotlight = spotlightNodes.size > 0

  const layout = layoutAtlas({
    nodes: visibleNodes,
    edges: visibleEdges,
    mode: scope,
    focusId: scope === 'local' ? localFocusId : null,
    localHops: scope === 'local' ? (localSub?.hops ?? null) : null,
    offsets: nodeOffsets,
  })

  const selectedNode = effectiveSelectedId ? (visibleNodeMap.get(effectiveSelectedId) ?? allNodes.find((n) => n.id === effectiveSelectedId) ?? null) : null
  const selectedMemory: PanelMemory | null = selectedNode ? (memoriesById[selectedNode.memoryId] ?? null) : null
  const hoveredNode = hoveredId !== null ? (visibleNodeMap.get(hoveredId) ?? null) : null
  const hoveredBox = hoveredId !== null ? (layout.boxes.get(hoveredId) ?? null) : null

  const pickRandomNode = (): void => {
    if (visibleNodes.length === 0) return
    const pool = visibleNodes.length > 1
      ? visibleNodes.filter((n) => n.id !== effectiveSelectedId)
      : visibleNodes
    const chosen = pool[Math.floor(Math.random() * pool.length)]
    if (chosen) {
      setPathMode(false)
      setSelectedId(chosen.id)
      setLinkTargetId('')
      setNotice(`已选中：《${chosen.label}》`)
    }
  }

  // All edges incident to selected node (both hard and inferred, with reasons)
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

  const selectNode = (nodeId: string): void => {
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

  const onStarClick = (nodeId: string, e: MouseEvent): void => {
    e.stopPropagation()
    if (Date.now() < suppressClickUntil) return
    selectNode(nodeId)
  }

  const arrowMarker = (id: string, color: string): Child =>
    h(
      'marker',
      {
        key: id,
        id,
        viewBox: '0 0 10 10',
        refX: 9,
        refY: 5,
        markerWidth: 6,
        markerHeight: 6,
        orient: 'auto-start-reverse',
      },
      h('path', { d: 'M 1.5 2 L 8.8 5 L 1.5 8 z', fill: color }),
    )
  const svgDefs: Child[] = [
    arrowMarker('nm-arr-sup', 'var(--nm-edge-sup)'),
    arrowMarker('nm-arr-dig', 'var(--nm-edge-dig)'),
    arrowMarker('nm-arr-man', 'var(--nm-edge-man)'),
  ]

  const totalEdges = stats.hardEdges + stats.inferredEdges

  return h(
    'section',
    { className: 'nm-frame' },
    h(
      'div',
      { className: 'nm-sec-head' },
      h('span', { className: 'nm-sec-title' }, '图谱'),
      h(
        'span',
        { className: 'nm-sec-sub' },
        `${String(stats.totalNodes)} 条记忆 · ${String(stats.communityCount)} 组相连 · ${String(totalEdges)} 条连线 · ${String(stats.isolatedCount)} 条独立`,
      ),
    ),

    // Clean Classic Toolbar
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
          '全图',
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
          : h(
              'button',
              {
                type: 'button',
                className: `nm-btn nm-btn-sm ${connectedOnly ? '' : 'nm-btn-ghost'}`,
                onClick: () => setConnectedOnly(!connectedOnly),
              },
              connectedOnly ? '✦ 仅看相连' : '仅看相连',
            ),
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
            tr === 'all' ? '全部' : trackLabel(tr),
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
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-ghost nm-btn-sm',
            disabled: visibleNodes.length === 0,
            onClick: pickRandomNode,
          },
          '🍃 随机一条',
        ),
      ),
      h(
        'div',
        { className: 'nm-row' },
        // 3-tier node layer color key
        h(
          'span',
          { className: 'nm-graph-layers', 'aria-label': '记忆层级图例' },
          h('span', { className: 'nm-graph-layer-item' }, h('span', { className: 'nm-atlas-dot nm-dot-layer-top' }), '规律/置顶'),
          h('span', { className: 'nm-graph-layer-item' }, h('span', { className: 'nm-atlas-dot nm-dot-layer-mid' }), '决定/手记'),
          h('span', { className: 'nm-graph-layer-item' }, h('span', { className: 'nm-atlas-dot nm-dot-layer-base' }), '第一现场'),
        ),
        h('span', { className: 'nm-atlas-sep' }),
        ...(
          [
            { k: 'digested', label: '织合', cls: 'nm-dot-dig' },
            { k: 'supersedes', label: '翻案', cls: 'nm-dot-sup' },
            { k: 'manual', label: '手牵', cls: 'nm-dot-man' },
            { k: 'inferred', label: '推断', cls: 'nm-dot-inf' },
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
              setHoveredId(null)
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
            ? '两点寻路：请先在图谱上点选【起点】记忆，再点选【终点】记忆。'
            : !pathEnds.end
              ? `起点已选「${visibleNodeMap.get(pathEnds.start)?.label ?? pathEnds.start}」，请再点选【终点】记忆…`
              : activePath
                ? `找到最短路径（共 ${String(activePath.edgeIds.length)} 跳）：${activePath.nodeIds.map((id) => visibleNodeMap.get(id)?.label ?? id).join('  →  ')}`
                : `「${visibleNodeMap.get(pathEnds.start)?.label ?? ''}」与「${visibleNodeMap.get(pathEnds.end)?.label ?? ''}」之间目前没有连通路径，可以在下方亲手牵一条关联线。`,
        )
      : null,

    notice ? h('div', { className: 'nm-notice' }, notice) : null,

    // Interactive SVG Classic Graph Stage
    visibleNodes.length === 0
      ? h(
          'div',
          { className: 'nm-muted', style: { padding: '28px 0', textAlign: 'center' } },
          connectedOnly
            ? '当前筛选下没有已相连的记忆，关闭「仅看相连」即可查看全部记忆。'
            : '当前筛选下尚无记忆节点。沉淀几条记忆后，它们会自动出现在图谱中。',
        )
      : h(
          'div',
          {
            className: `nm-atlas-stage ${dragState ? 'nm-dragging' : ''}`,
            onMouseDown: onCanvasMouseDown,
            onMouseMove: onCanvasMouseMove,
            onMouseUp: onCanvasMouseUp,
            onMouseLeave: () => {
              onCanvasMouseUp()
              setHoveredId(null)
            },
            onWheel: onCanvasWheel,
          },
          hoveredNode && hoveredBox
            ? h(
                'div',
                { className: 'nm-graph-tooltip', role: 'status' },
                `${layerLabel(hoveredBox.layer)} · ${kindLabel(hoveredNode.kind)} · ${trackLabel(hoveredNode.track)}｜${hoveredNode.label}${hoveredNode.degree > 0 ? `（${String(hoveredNode.degree)} 条关联）` : '（暂未连线，点击可查看或牵线）'}`,
              )
            : null,
          h(
            'svg',
            {
              className: 'nm-atlas-svg',
              viewBox: `0 0 ${String(layout.viewBox.width)} ${String(layout.viewBox.height)}`,
              role: 'img',
              'aria-label': '记忆关系图谱',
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
                transform: `translate(${pan.x.toFixed(1)} ${pan.y.toFixed(1)}) translate(${(layout.viewBox.width / 2).toFixed(1)} ${(layout.viewBox.height / 2).toFixed(1)}) scale(${zoom.toFixed(2)}) translate(${(-layout.viewBox.width / 2).toFixed(1)} ${(-layout.viewBox.height / 2).toFixed(1)})`,
              },
              // Local ego orbit guides
              ...(scope === 'local' && layout.focusCenter !== null
                ? layout.orbitRadii.map((radius, index) =>
                    h('circle', {
                      key: `orbit-${String(index)}`,
                      cx: layout.focusCenter!.x,
                      cy: layout.focusCenter!.y,
                      r: radius,
                      className: 'nm-atlas-orbit',
                    }),
                  )
                : []),

              // Edges Layer (inferred below hard ties)
              ...[...visibleEdges]
                .sort((a, b) => Number(a.kind === 'inferred') - Number(b.kind === 'inferred') || a.id.localeCompare(b.id))
                .map((edge) => {
                  const a = layout.boxes.get(edge.source)
                  const b = layout.boxes.get(edge.target)
                  if (!a || !b) return null
                  const lit = spotlightEdges.has(edge.id)
                  const dimmed = (hasSpotlight && !lit) || (metabolismLens && !lit)
                  const curve = atlasEdgeCurve(a, b, edge.id, edge.kind)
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
                      d: curve.d,
                      markerEnd,
                      className: `nm-atlas-edge nm-edge-${edge.kind} ${lit ? 'nm-edge-lit' : ''} ${dimmed ? 'nm-atlas-dim' : ''}`,
                    },
                    h('title', null, `${edge.label}${edge.reason ? `：${edge.reason}` : ''}`),
                  )
                }),

              // Nodes Layer: classic solid circular dots colored & sized by 3-tier memory layer
              ...layout.orderedIds.map((id) => {
                const box = layout.boxes.get(id)
                const n = visibleNodeMap.get(id)
                if (!box || !n) return null
                const isSelected = effectiveSelectedId === n.id || pathEnds.start === n.id || pathEnds.end === n.id
                const isHovered = hoveredId === n.id
                const isLit = spotlightNodes.has(n.id)
                const isFaded = n.vitality.phase === 'faded' || n.vitality.phase === 'dormant'
                const dimmed =
                  (hasSpotlight && !isLit) ||
                  (metabolismLens && !isFaded && !isSelected)
                const tone = layerColor(box.layer)
                const baseOpacity = dimmed
                  ? undefined
                  : metabolismLens && isFaded
                    ? 1
                    : n.vitality.phase === 'dormant'
                      ? 0.42
                      : n.vitality.phase === 'faded'
                        ? 0.62
                        : box.zone === 'isolated' && !isSelected && !isHovered
                          ? 0.78
                          : 1
                const dotR = isSelected ? box.r + 2 : isHovered ? box.r + 1.4 : box.r
                const showGlow = isSelected || isHovered || box.layer === 'top' || box.hub || (metabolismLens && isFaded && !dimmed)
                const showLabel =
                  isSelected ||
                  isHovered ||
                  box.zone !== 'isolated' ||
                  box.layer === 'top' ||
                  zoom >= 1.25
                const labelText = isSelected || isHovered ? n.label : box.displayLabel

                return h(
                  'g',
                  {
                    key: n.id,
                    'data-star-id': n.id,
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `${n.label}（${layerLabel(box.layer)} · ${kindLabel(n.kind)} · ${trackLabel(n.track)}）`,
                    className: `nm-atlas-node nm-graph-node nm-layer-${box.layer} ${isSelected ? 'nm-node-sel' : ''} ${box.zone === 'isolated' ? 'nm-node-iso' : ''} ${dimmed ? 'nm-atlas-dim' : ''} ${isFaded ? 'nm-node-faded' : ''}`,
                    style: baseOpacity !== undefined ? { opacity: baseOpacity } : undefined,
                    onClick: (e: MouseEvent) => onStarClick(n.id, e),
                    onKeyDown: (e: KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        selectNode(n.id)
                      }
                    },
                    onMouseEnter: () => setHoveredId(n.id),
                    onMouseLeave: () => setHoveredId((prev) => (prev === n.id ? null : prev)),
                    onFocus: () => setHoveredId(n.id),
                    onBlur: () => setHoveredId((prev) => (prev === n.id ? null : prev)),
                  },
                  h(
                    'title',
                    null,
                    `${n.label}（${layerLabel(box.layer)} · ${kindLabel(n.kind)} · ${trackLabel(n.track)} · ${vitalityLabel(n.vitality.phase, n.track)} · ${String(n.degree)} 条关联）`,
                  ),
                  // Generous invisible hit target so small dots remain easy to click
                  h('circle', {
                    cx: box.x,
                    cy: box.y,
                    r: Math.max(14, dotR + 6),
                    fill: 'transparent',
                  }),
                  // Soft radial halo for top-layer, hub, hover, selected, or faded-in-metabolism-lens
                  showGlow
                    ? h('circle', {
                        cx: box.x,
                        cy: box.y,
                        r: dotR + (isSelected ? 7 : isHovered ? 5.5 : 4.5),
                        className: `nm-graph-glow ${isSelected ? 'nm-graph-glow-sel' : ''}`,
                        fill: metabolismLens && isFaded ? 'var(--nm-warn)' : tone,
                      })
                    : null,
                  // Clean classic solid circular dot
                  h('circle', {
                    cx: box.x,
                    cy: box.y,
                    r: dotR,
                    className: `nm-graph-dot ${isSelected || n.pinned ? 'nm-graph-dot-ring' : ''}`,
                    fill: tone,
                  }),
                  showLabel
                    ? h(
                        'text',
                        {
                          x: box.x,
                          y: box.y + dotR + 14,
                          textAnchor: 'middle',
                          className: `nm-graph-label ${isSelected || isHovered ? 'nm-graph-label-lit' : ''}`,
                        },
                        labelText,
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
              ? '代谢透视中：高亮显示自然褪色/长期未唤起的记忆 · 工作轨可修剪沉冷库，陪伴轨保留为远叶或织合'
              : '按层级分色分级（草金=规律/置顶 · 苔绿=决定/手记 · 紫藤=原话）· 悬停看完整标题 · 拖拽微调 · 滚轮缩放',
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
              ? h('div', { className: 'nm-muted', style: { marginBottom: '8px' } }, '这条记忆目前尚未连线，可以在下方亲手为它牵一条关联线。')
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

            // Manual Link Selector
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
