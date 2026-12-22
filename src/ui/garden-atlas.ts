/**
 * «03 图谱» True Memory-to-Memory Constellation Workbench (`src/ui/garden-atlas.ts`):
 *  - Obsidian-style relational graph over real memories ONLY (no directory/folder shell nodes).
 *  - Deterministic card-pill constellation layout computed by `atlas-geometry.ts`
 *    (component clustering + non-overlapping pill packing + side-edge curves — zero perpetual animation).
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
import { ATLAS_PILL, atlasEdgeCurve, layoutAtlas } from './atlas-geometry.js'
import { CollectorTicket, FrameCorners } from './components.js'

type AtlasScope = 'global' | 'local'
type AtlasTrackFilter = 'all' | 'work' | 'companion'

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
        refX: 9,
        refY: 5,
        markerWidth: 7,
        markerHeight: 7,
        orient: 'auto-start-reverse',
      },
      h('path', { d: 'M 1 1.6 L 9 5 L 1 8.4 z', fill: color }),
    )
  const svgDefs: Child[] = [
    arrowMarker('nm-arr-sup', 'var(--nm-edge-sup)'),
    arrowMarker('nm-arr-dig', 'var(--nm-edge-dig)'),
    arrowMarker('nm-arr-man', 'var(--nm-edge-man)'),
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
        `记忆 ${String(stats.totalNodes)} · 星群 ${String(stats.communityCount)} 组 · 相连 ${String(stats.totalNodes - stats.isolatedCount)} 条 · 散星 ${String(stats.isolatedCount)} 条 · 硬关联 ${String(stats.hardEdges)} · 推断 ${String(stats.inferredEdges)} · 褪色 ${String(stats.fadedCount)}`,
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
              viewBox: `0 0 ${String(layout.viewBox.width)} ${String(layout.viewBox.height)}`,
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
                transform: `translate(${pan.x.toFixed(1)} ${pan.y.toFixed(1)}) translate(${(layout.viewBox.width / 2).toFixed(1)} ${(layout.viewBox.height / 2).toFixed(1)}) scale(${zoom.toFixed(2)}) translate(${(-layout.viewBox.width / 2).toFixed(1)} ${(-layout.viewBox.height / 2).toFixed(1)})`,
              },
              // Local ego mode keeps quiet brass orbit rings at the real ring radii.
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

              // Divider + caption introducing the tidy tray of not-yet-linked memories.
              layout.dividerY !== null
                ? h('line', {
                    x1: 150,
                    y1: layout.dividerY,
                    x2: layout.viewBox.width - 150,
                    y2: layout.dividerY,
                    className: 'nm-atlas-divider',
                  })
                : null,
              layout.isolatedHeadingY !== null && layout.isolatedCount > 0
                ? h(
                    'text',
                    {
                      x: layout.viewBox.width / 2,
                      y: layout.isolatedHeadingY,
                      textAnchor: 'middle',
                      className: 'nm-atlas-zone-label',
                    },
                    layout.clusterCount > 0
                      ? `散星 · ${String(layout.isolatedCount)} 条尚未相连的记忆`
                      : `星尘 · ${String(layout.isolatedCount)} 条尚未相连的记忆`,
                  )
                : null,

              // Edges Layer: curves anchored on the card-pill rims (inferred first, hard ties above).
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

              // Memory Cards: each memory is a crisp gilt-edged pill tinted by kind.
              ...layout.orderedIds.map((id) => {
                const box = layout.boxes.get(id)
                const n = visibleNodeMap.get(id)
                if (!box || !n) return null
                const isSelected = effectiveSelectedId === n.id || pathEnds.start === n.id || pathEnds.end === n.id
                const isLit = spotlightNodes.has(n.id)
                const isFaded = n.vitality.phase === 'faded' || n.vitality.phase === 'dormant'
                const dimmed =
                  (hasSpotlight && !isLit) ||
                  (metabolismLens && !isFaded && !isSelected)
                const tone = jewelColorForMemory(n)
                const baseOpacity = dimmed
                  ? undefined
                  : metabolismLens && isFaded
                    ? 1
                    : n.vitality.phase === 'dormant'
                      ? 0.46
                      : n.vitality.phase === 'faded'
                        ? 0.66
                        : n.vitality.phase === 'settling'
                          ? 0.9
                          : 1
                const showHalo = isSelected || n.pinned || box.hub || (metabolismLens && isFaded && !dimmed)
                const haloStroke =
                  metabolismLens && isFaded
                    ? 'var(--nm-warn)'
                    : isSelected
                      ? 'var(--nm-gold)'
                      : n.pinned
                        ? 'var(--nm-gold)'
                        : tone
                return h(
                  'g',
                  {
                    key: n.id,
                    'data-star-id': n.id,
                    className: `nm-atlas-node ${isSelected ? 'nm-node-sel' : ''} ${box.hub ? 'nm-node-hub' : ''} ${dimmed ? 'nm-atlas-dim' : ''} ${isFaded ? 'nm-node-faded' : ''}`,
                    style: baseOpacity !== undefined ? { opacity: baseOpacity } : undefined,
                    onClick: (e: MouseEvent) => onStarClick(n.id, e),
                  },
                  h(
                    'title',
                    null,
                    `${n.label}（${kindLabel(n.kind)} · ${trackLabel(n.track)} · ${vitalityLabel(n.vitality.phase, n.track)} · ${String(n.degree)} 条关联）`,
                  ),
                  showHalo
                    ? h('rect', {
                        x: box.x - box.w / 2 - (isSelected ? 4 : 3),
                        y: box.y - box.h / 2 - (isSelected ? 4 : 3),
                        width: box.w + (isSelected ? 8 : 6),
                        height: box.h + (isSelected ? 8 : 6),
                        rx: ATLAS_PILL.radius + (isSelected ? 3 : 2),
                        className: `nm-node-halo ${isSelected ? 'nm-node-halo-sel' : ''} ${n.pinned && !isSelected ? 'nm-node-halo-pin' : ''}`,
                        style: { stroke: haloStroke },
                      })
                    : null,
                  h('rect', {
                    x: box.x - box.w / 2,
                    y: box.y - box.h / 2,
                    width: box.w,
                    height: box.h,
                    rx: ATLAS_PILL.radius,
                    className: `nm-node-pill ${isSelected ? 'nm-node-sel-pill' : ''}`,
                    style: { '--nm-node-tone': tone },
                  }),
                  h('circle', {
                    cx: box.x - box.w / 2 + ATLAS_PILL.dotCenterOffset,
                    cy: box.y,
                    r: ATLAS_PILL.dotRadius,
                    className: 'nm-node-dot',
                    fill: tone,
                  }),
                  h(
                    'text',
                    {
                      x: box.x - box.w / 2 + ATLAS_PILL.textOffset,
                      y: box.y,
                      dy: '0.36em',
                      className: 'nm-node-label',
                    },
                    box.displayLabel,
                  ),
                  n.pinned
                    ? h('circle', {
                        cx: box.x + box.w / 2 - 10,
                        cy: box.y,
                        r: 2.1,
                        className: 'nm-pin-dot',
                        fill: 'var(--nm-gold)',
                      })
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
              : '虚线为纯离线内容推断的柔性关联（悬停或点选看理由）· 卡片可拖拽微调 · 滚轮缩放 · 点选查看详情',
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
