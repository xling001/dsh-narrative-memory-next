/**
 * «03 图谱» Four-Tier Genealogy Atlas & Celestial Astrolabe (`src/ui/garden-atlas.ts`):
 *  - Zero external charting dependencies; pure deterministic SVG + smooth Bézier curves.
 *  - Two switchable classical views:
 *      1. 「谱系树」 (4-tier descending botanical/genealogy chart with barycenter ordering)
 *      2. 「星轨盘」 (19th-century concentric brass armillary celestial chart)
 *  - Interactive pan/zoom, track & edge-layer filters, full lineage spotlight tracing,
 *    in-place detail card (gilded ticket / session book folio), and manual crimson-gold linking.
 */

import './react-env.js'
import {
  apiRequest,
  assetUrl,
  kindLabel,
  trackLabel,
  type GraphEdgeItem,
  type GraphNodeItem,
  type GraphPayload,
  type PanelMemory,
  type SessionPagePayload,
} from './api.js'
import { pickBookEdition, pickStampPlate } from './artwork.js'
import type { Child, VNode } from './react-env.js'
import { CollectorTicket, FrameCorners, OpenBookFolio, type BookChapterKey } from './theme.js'

type AtlasLayoutMode = 'tree' | 'astrolabe'
type AtlasTrackFilter = 'all' | 'work' | 'companion'

interface PositionedNode {
  readonly node: GraphNodeItem
  readonly x: number
  readonly y: number
  readonly r: number
  readonly angle?: number
}

const TIER_ORDER: readonly GraphNodeItem['tier'][] = ['crown', 'session', 'leaf', 'pattern']
const TIER_LABELS: Readonly<Record<GraphNodeItem['tier'], string>> = {
  crown: 'I · 冠层',
  session: 'II · 藏书',
  leaf: 'III · 票根',
  pattern: 'IV · 规律',
}

function truncateLabel(text: string, max = 9): string {
  const clean = text.trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function jewelColorForNode(n: GraphNodeItem): string {
  if (n.nodeType === 'horizon') return 'var(--nm-gold)'
  if (n.nodeType === 'us') return 'var(--nm-thread)'
  if (n.nodeType === 'workspace') return 'var(--nm-accent)'
  if (n.nodeType === 'session') return n.track === 'companion' ? 'var(--nm-jewel-motif)' : 'var(--nm-gold)'
  if (n.kind === 'decision') return 'var(--nm-jewel-decision)'
  if (n.kind === 'verbatim') return 'var(--nm-jewel-verbatim)'
  if (n.kind === 'note') return 'var(--nm-jewel-note)'
  if (n.kind === 'habit') return 'var(--nm-jewel-habit)'
  if (n.kind === 'motif') return 'var(--nm-jewel-motif)'
  return 'var(--nm-gold)'
}

function nodeRadius(n: GraphNodeItem): number {
  if (n.tier === 'crown') return n.nodeType === 'workspace' ? 20 : 22
  if (n.tier === 'session') return 20
  if (n.tier === 'pattern') return 18
  return n.pinned ? 17 : 15
}

/** Computes barycenter-ordered 4-tier classical genealogy tree positions. */
function layoutTree(
  nodes: readonly GraphNodeItem[],
  edges: readonly GraphEdgeItem[],
): { width: number; height: number; positions: Map<string, PositionedNode>; tierYs: Map<GraphNodeItem['tier'], number> } {
  const byTier = new Map<GraphNodeItem['tier'], GraphNodeItem[]>()
  for (const t of TIER_ORDER) byTier.set(t, [])
  for (const n of nodes) byTier.get(n.tier)?.push(n)

  const activeTiers = TIER_ORDER.filter((t) => (byTier.get(t)?.length ?? 0) > 0)
  const maxRowCount = Math.max(1, ...activeTiers.map((t) => byTier.get(t)?.length ?? 0))
  const width = Math.max(820, maxRowCount * 116 + 150)
  const rowGap = activeTiers.length <= 3 ? 156 : 132
  const topPad = 76
  const height = Math.max(460, topPad + Math.max(0, activeTiers.length - 1) * rowGap + 94)

  const parentMap = new Map<string, string[]>()
  for (const e of edges) {
    if (e.kind === 'origin' || e.kind === 'digested') {
      const list = parentMap.get(e.target) ?? []
      list.push(e.source)
      parentMap.set(e.target, list)
    }
  }

  const positions = new Map<string, PositionedNode>()
  const tierYs = new Map<GraphNodeItem['tier'], number>()
  const usableLeft = 108
  const usableRight = width - 48
  const usableSpan = Math.max(240, usableRight - usableLeft)

  activeTiers.forEach((tier, tierIdx) => {
    const y = topPad + tierIdx * rowGap
    tierYs.set(tier, y)
    const list = [...(byTier.get(tier) ?? [])]

    // Barycenter sort by already-placed parent X coordinates to minimize crossing curves
    if (tierIdx > 0) {
      const avgParentX = (id: string): number => {
        const ps = parentMap.get(id) ?? []
        const xs = ps.map((pid) => positions.get(pid)?.x).filter((v): v is number => v !== undefined)
        if (xs.length === 0) return usableLeft + usableSpan / 2
        return xs.reduce((a, b) => a + b, 0) / xs.length
      }
      list.sort((a, b) => avgParentX(a.id) - avgParentX(b.id) || a.label.localeCompare(b.label, 'zh-CN'))
    }

    const count = list.length
    list.forEach((node, i) => {
      const ratio = count === 1 ? 0.5 : (i + 0.5) / count
      const x = usableLeft + ratio * usableSpan
      positions.set(node.id, { node, x, y, r: nodeRadius(node) })
    })
  })

  return { width, height, positions, tierYs }
}

/** Computes 19th-century concentric brass armillary astrolabe coordinates. */
function layoutAstrolabe(
  nodes: readonly GraphNodeItem[],
  edges: readonly GraphEdgeItem[],
): {
  width: number
  height: number
  cx: number
  cy: number
  rings: readonly { tier: GraphNodeItem['tier']; r: number }[]
  positions: Map<string, PositionedNode>
} {
  const width = 860
  const height = 640
  const cx = width / 2
  const cy = height / 2
  const ringRadii: Record<GraphNodeItem['tier'], number> = {
    crown: 62,
    session: 146,
    leaf: 226,
    pattern: 282,
  }

  const byTier = new Map<GraphNodeItem['tier'], GraphNodeItem[]>()
  for (const t of TIER_ORDER) byTier.set(t, [])
  for (const n of nodes) byTier.get(n.tier)?.push(n)

  const parentMap = new Map<string, string[]>()
  for (const e of edges) {
    if (e.kind === 'origin' || e.kind === 'digested') {
      const list = parentMap.get(e.target) ?? []
      list.push(e.source)
      parentMap.set(e.target, list)
    }
  }

  const positions = new Map<string, PositionedNode>()
  for (const tier of TIER_ORDER) {
    const list = [...(byTier.get(tier) ?? [])]
    if (list.length === 0) continue
    const ringR = tier === 'crown' && list.length === 1 ? 0 : ringRadii[tier]

    if (tier !== 'crown') {
      const avgParentAngle = (id: string): number => {
        const ps = parentMap.get(id) ?? []
        const angs = ps.map((pid) => positions.get(pid)?.angle).filter((v): v is number => v !== undefined)
        if (angs.length === 0) return -Math.PI / 2
        const sx = angs.reduce((acc, a) => acc + Math.cos(a), 0)
        const sy = angs.reduce((acc, a) => acc + Math.sin(a), 0)
        return Math.atan2(sy, sx)
      }
      list.sort((a, b) => avgParentAngle(a.id) - avgParentAngle(b.id) || a.label.localeCompare(b.label, 'zh-CN'))
    }

    const count = list.length
    const startOffset = tier === 'crown' ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / Math.max(4, count * 2)
    list.forEach((node, i) => {
      const angle = startOffset + (i / count) * Math.PI * 2
      const x = cx + Math.cos(angle) * ringR
      const y = cy + Math.sin(angle) * ringR
      positions.set(node.id, { node, x, y, r: nodeRadius(node), angle })
    })
  }

  const rings = TIER_ORDER.map((tier) => ({ tier, r: ringRadii[tier] }))
  return { width, height, cx, cy, rings, positions }
}

/** Traces complete upstream + downstream genealogy lineage + 1-hop manual peers from a selected node. */
function computeLineageHighlight(
  selectedId: string | null,
  edges: readonly GraphEdgeItem[],
): { nodes: Set<string>; edges: Set<string> } {
  const hlNodes = new Set<string>()
  const hlEdges = new Set<string>()
  if (selectedId === null) return { nodes: hlNodes, edges: hlEdges }

  hlNodes.add(selectedId)
  // Upstream BFS (origin, digested, supersedes)
  const upQueue = [selectedId]
  const upVisited = new Set<string>([selectedId])
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!
    for (const e of edges) {
      if (e.kind === 'manual') continue
      if (e.target === cur) {
        hlEdges.add(e.id)
        hlNodes.add(e.source)
        if (!upVisited.has(e.source)) {
          upVisited.add(e.source)
          upQueue.push(e.source)
        }
      }
    }
  }
  // Downstream BFS (origin, digested, supersedes)
  const downQueue = [selectedId]
  const downVisited = new Set<string>([selectedId])
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!
    for (const e of edges) {
      if (e.kind === 'manual') continue
      if (e.source === cur) {
        hlEdges.add(e.id)
        hlNodes.add(e.target)
        if (!downVisited.has(e.target)) {
          downVisited.add(e.target)
          downQueue.push(e.target)
        }
      }
    }
  }
  // 1-hop manual threads attached to any node on the lineage or the selected node
  for (const e of edges) {
    if (e.kind === 'manual' && (e.source === selectedId || e.target === selectedId)) {
      hlEdges.add(e.id)
      hlNodes.add(e.source)
      hlNodes.add(e.target)
    }
  }
  return { nodes: hlNodes, edges: hlEdges }
}

function buildEdgePath(
  mode: AtlasLayoutMode,
  src: PositionedNode,
  dst: PositionedNode,
  kind: GraphEdgeItem['kind'],
  cx: number,
  cy: number,
): string {
  if (mode === 'tree') {
    const sameRow = Math.abs(src.y - dst.y) < 12
    if (sameRow) {
      const mx = (src.x + dst.x) / 2
      const span = Math.abs(dst.x - src.x)
      const lift = Math.min(76, Math.max(30, span * 0.24))
      const ctrlY = kind === 'supersedes' ? src.y - lift : src.y + lift
      return `M ${src.x.toFixed(1)} ${src.y.toFixed(1)} Q ${mx.toFixed(1)} ${ctrlY.toFixed(1)}, ${dst.x.toFixed(1)} ${dst.y.toFixed(1)}`
    }
    const midY = (src.y + dst.y) / 2
    return `M ${src.x.toFixed(1)} ${src.y.toFixed(1)} C ${src.x.toFixed(1)} ${midY.toFixed(1)}, ${dst.x.toFixed(1)} ${midY.toFixed(1)}, ${dst.x.toFixed(1)} ${dst.y.toFixed(1)}`
  }

  // Astrolabe mode: gentle curve pulled slightly toward or away from center
  const mx = (src.x + dst.x) / 2
  const my = (src.y + dst.y) / 2
  const pull = kind === 'manual' || kind === 'supersedes' ? 0.32 : 0.14
  const qx = mx + (cx - mx) * pull
  const qy = my + (cy - my) * pull
  return `M ${src.x.toFixed(1)} ${src.y.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)}, ${dst.x.toFixed(1)} ${dst.y.toFixed(1)}`
}

export function GardenAtlasPane(props: {
  initialData?: GraphPayload | null
  initialLayout?: AtlasLayoutMode
  initialSelectedId?: string | null
  onJumpPane?: (pane: 'workspaces' | 'vault' | 'horizon' | 'us') => void
}): VNode {
  const [data, setData] = useState<GraphPayload | null>(props.initialData ?? null)
  const [loading, setLoading] = useState(props.initialData === undefined)
  const [layoutMode, setLayoutMode] = useState<AtlasLayoutMode>(props.initialLayout ?? 'tree')
  const [trackFilter, setTrackFilter] = useState<AtlasTrackFilter>('all')
  const [edgeFilter, setEdgeFilter] = useState<{ origin: boolean; supersedes: boolean; digested: boolean; manual: boolean }>({
    origin: true,
    supersedes: true,
    digested: true,
    manual: true,
  })
  const [showSuperseded, setShowSuperseded] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(props.initialSelectedId ?? null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [dragOrigin, setDragOrigin] = useState<{ mx: number; my: number; px: number; py: number } | null>(null)
  const [linkTargetId, setLinkTargetId] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [openedBook, setOpenedBook] = useState<SessionPagePayload | null>(null)
  const [bookChapter, setBookChapter] = useState<BookChapterKey>('now')

  const loadGraph = async (): Promise<void> => {
    setLoading(true)
    const res = await apiRequest<GraphPayload>('/graph')
    setLoading(false)
    if (res.ok && res.value) {
      setData(res.value)
    } else {
      setNotice(res.message ?? '未能读取谱系图谱')
    }
  }

  useEffect(() => {
    if (props.initialData === undefined) {
      void loadGraph()
    }
  }, [])

  const openSessionBook = async (sessionId: string): Promise<void> => {
    setBusy(true)
    const res = await apiRequest<SessionPagePayload>(`/session-page?hostId=${encodeURIComponent(sessionId)}`)
    setBusy(false)
    if (res.ok && res.value) {
      setOpenedBook(res.value)
      setBookChapter('now')
    } else {
      setNotice(res.message ?? '无法翻开该场会话本')
    }
  }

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
      setNotice(action === 'link' ? '已亲手牵起一条绯金关联线，并写入 Markdown frontmatter。' : '已解开这条人工关联线。')
      await loadGraph()
    } else {
      setNotice(res.message ?? '牵线操作失败')
    }
  }

  if (loading && data === null) {
    return h(
      'section',
      { className: 'nm-frame' },
      h(FrameCorners, null),
      h('div', { className: 'nm-muted' }, '正在铺展记忆花园四层谱系图…'),
    )
  }

  const allNodes = data?.graph.nodes ?? []
  const allEdges = data?.graph.edges ?? []
  const memoriesById = data?.memoriesById ?? {}

  const filteredNodes = allNodes.filter((n) => {
    if (!showSuperseded && n.status === 'superseded') return false
    if (trackFilter === 'all') return true
    return n.track === 'both' || n.track === trackFilter
  })
  const visibleNodeIds = new Set(filteredNodes.map((n) => n.id))
  const filteredEdges = allEdges.filter((e) => {
    if (!visibleNodeIds.has(e.source) || !visibleNodeIds.has(e.target)) return false
    return edgeFilter[e.kind]
  })

  const treeLayout = layoutMode === 'tree' ? layoutTree(filteredNodes, filteredEdges) : null
  const astroLayout = layoutMode === 'astrolabe' ? layoutAstrolabe(filteredNodes, filteredEdges) : null
  const vbW = treeLayout ? treeLayout.width : astroLayout!.width
  const vbH = treeLayout ? treeLayout.height : astroLayout!.height
  const positions = treeLayout ? treeLayout.positions : astroLayout!.positions
  const centerX = astroLayout ? astroLayout.cx : vbW / 2
  const centerY = astroLayout ? astroLayout.cy : vbH / 2

  const activeSelectedId = selectedId !== null && visibleNodeIds.has(selectedId) ? selectedId : null
  const highlight = computeLineageHighlight(activeSelectedId, filteredEdges)
  const selectedNode = activeSelectedId !== null ? (filteredNodes.find((n) => n.id === activeSelectedId) ?? null) : null
  const selectedMemory: PanelMemory | null =
    selectedNode?.memoryId !== undefined ? (memoriesById[selectedNode.memoryId] ?? null) : null

  const supersededTotal = allNodes.filter((n) => n.status === 'superseded').length
  const stats = data?.graph.stats ?? { crowns: 0, sessions: 0, leaves: 0, patterns: 0, manualLinks: 0 }

  // Candidate memories for manual linking from the selected memory
  const existingPeers = new Set<string>(selectedMemory?.relatedIds ?? [])
  if (selectedMemory) {
    for (const e of allEdges) {
      if (e.kind === 'manual') {
        if (e.source === `mem:${selectedMemory.id}`) existingPeers.add(e.target.replace(/^mem:/, ''))
        if (e.target === `mem:${selectedMemory.id}`) existingPeers.add(e.source.replace(/^mem:/, ''))
      }
    }
  }
  const linkCandidates = selectedMemory
    ? Object.values(memoriesById).filter((m) => m.id !== selectedMemory.id && !existingPeers.has(m.id))
    : []
  const linkedPeers = selectedMemory
    ? [...existingPeers].map((id) => memoriesById[id]).filter((m): m is PanelMemory => m !== undefined)
    : []

  const toggleEdgeKind = (k: 'origin' | 'supersedes' | 'digested' | 'manual'): void => {
    setEdgeFilter((prev) => ({ ...prev, [k]: !prev[k] }))
  }

  const onCanvasMouseDown = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-node-id]')) return
    setDragOrigin({ mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y })
  }
  const onCanvasMouseMove = (e: MouseEvent): void => {
    if (!dragOrigin) return
    setPan({ x: dragOrigin.px + (e.clientX - dragOrigin.mx), y: dragOrigin.py + (e.clientY - dragOrigin.my) })
  }
  const onCanvasMouseUp = (): void => {
    if (dragOrigin) setDragOrigin(null)
  }
  const onCanvasWheel = (e: WheelEvent): void => {
    e.preventDefault()
    const delta = e.deltaY > 0 ? -0.12 : 0.12
    setZoom((z) => Math.max(0.55, Math.min(2.2, Number((z + delta).toFixed(2)))))
  }

  // Build SVG clip-path defs for book-cover & gilded-stamp circular medallions
  const clipDefs: Child[] = []
  for (const pos of positions.values()) {
    if (pos.node.nodeType === 'session' || pos.node.nodeType === 'memory') {
      const clipId = `nm-clip-${pos.node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`
      clipDefs.push(
        h(
          'clipPath',
          { key: clipId, id: clipId },
          h('circle', { cx: pos.x, cy: pos.y, r: Math.max(8, pos.r - 2.2) }),
        ),
      )
    }
  }

  // Decorative background guides (Tree tier bands OR Astrolabe brass rings)
  const backdropElements: Child[] = []
  if (treeLayout) {
    for (const [tier, y] of treeLayout.tierYs.entries()) {
      backdropElements.push(
        h('line', {
          key: `tier-line-${tier}`,
          x1: 20,
          y1: y,
          x2: vbW - 20,
          y2: y,
          className: 'nm-atlas-guide',
        }),
        h(
          'text',
          {
            key: `tier-lbl-${tier}`,
            x: 18,
            y: y - 10,
            className: 'nm-atlas-tier-label',
          },
          TIER_LABELS[tier],
        ),
      )
    }
  } else if (astroLayout) {
    // Astrolabe cardinal crosshairs & engraved orbital rings
    const outerR = 294
    backdropElements.push(
      h('line', { key: 'ax-h', x1: centerX - outerR, y1: centerY, x2: centerX + outerR, y2: centerY, className: 'nm-atlas-guide' }),
      h('line', { key: 'ax-v', x1: centerX, y1: centerY - outerR, x2: centerX, y2: centerY + outerR, className: 'nm-atlas-guide' }),
    )
    for (let deg = 0; deg < 360; deg += 15) {
      const rad = (deg * Math.PI) / 180
      const r1 = deg % 45 === 0 ? outerR - 10 : outerR - 5
      backdropElements.push(
        h('line', {
          key: `tk-${String(deg)}`,
          x1: centerX + Math.cos(rad) * r1,
          y1: centerY + Math.sin(rad) * r1,
          x2: centerX + Math.cos(rad) * outerR,
          y2: centerY + Math.sin(rad) * outerR,
          className: 'nm-atlas-tick',
        }),
      )
    }
    for (const ring of astroLayout.rings) {
      backdropElements.push(
        h('circle', {
          key: `ring-${ring.tier}`,
          cx: centerX,
          cy: centerY,
          r: ring.r,
          className: 'nm-atlas-orbit',
        }),
        h(
          'text',
          {
            key: `ring-lbl-${ring.tier}`,
            x: centerX + 8,
            y: centerY - ring.r + 12,
            className: 'nm-atlas-tier-label',
          },
          TIER_LABELS[ring.tier],
        ),
      )
    }
  }

  return h(
    'section',
    { className: 'nm-frame' },
    h(FrameCorners, null),
    h(
      'div',
      { className: 'nm-sec-head' },
      h('span', { className: 'nm-sec-title' }, '谱系星图 · 四层记忆脉络'),
      h(
        'span',
        { className: 'nm-sec-sub' },
        `冠层 ${String(stats.crowns)} · 藏书 ${String(stats.sessions)} · 票根 ${String(stats.leaves)} · 规律 ${String(stats.patterns)} · 手牵 ${String(stats.manualLinks)}`,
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
            className: `nm-btn nm-btn-sm ${layoutMode === 'tree' ? '' : 'nm-btn-ghost'}`,
            onClick: () => {
              setLayoutMode('tree')
              setPan({ x: 0, y: 0 })
              setZoom(1)
            },
          },
          '谱系树',
        ),
        h(
          'button',
          {
            type: 'button',
            className: `nm-btn nm-btn-sm ${layoutMode === 'astrolabe' ? '' : 'nm-btn-ghost'}`,
            onClick: () => {
              setLayoutMode('astrolabe')
              setPan({ x: 0, y: 0 })
              setZoom(1)
            },
          },
          '星轨盘',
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
            tr === 'all' ? '全馆' : trackLabel(tr),
          ),
        ),
      ),
      h(
        'div',
        { className: 'nm-row' },
        ...(
          [
            { k: 'origin', label: '归属', cls: 'nm-dot-origin' },
            { k: 'supersedes', label: '翻案', cls: 'nm-dot-sup' },
            { k: 'digested', label: '织合', cls: 'nm-dot-dig' },
            { k: 'manual', label: '手牵', cls: 'nm-dot-man' },
          ] as const
        ).map((item) =>
          h(
            'button',
            {
              key: item.k,
              type: 'button',
              className: `nm-atlas-legend-btn ${edgeFilter[item.k] ? 'nm-on' : ''}`,
              onClick: () => toggleEdgeKind(item.k),
            },
            h('span', { className: `nm-atlas-dot ${item.cls}` }),
            item.label,
          ),
        ),
        supersededTotal > 0
          ? h(
              'button',
              {
                type: 'button',
                className: `nm-btn nm-btn-sm ${showSuperseded ? '' : 'nm-btn-ghost'}`,
                onClick: () => setShowSuperseded(!showSuperseded),
              },
              showSuperseded ? '含已作废' : '隐已作废',
            )
          : null,
        h('span', { className: 'nm-spacer' }),
        h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2)))) }, '−'),
        h('span', { className: 'nm-sec-sub' }, `${String(Math.round(zoom * 100))}%`),
        h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2)))) }, '+'),
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-ghost nm-btn-sm',
            onClick: () => {
              setZoom(1)
              setPan({ x: 0, y: 0 })
              setSelectedId(null)
              setOpenedBook(null)
            },
          },
          '居中',
        ),
      ),
    ),

    notice ? h('div', { className: 'nm-notice' }, notice) : null,

    // Interactive SVG Stage
    filteredNodes.length === 0
      ? h('div', { className: 'nm-muted', style: { padding: '28px 0', textAlign: 'center' } }, '当前筛选下尚无谱系节点，开启对话沉淀后这里会自然长出星图。')
      : h(
          'div',
          {
            className: `nm-atlas-stage ${dragOrigin ? 'nm-dragging' : ''}`,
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
              viewBox: `0 0 ${String(vbW)} ${String(vbH)}`,
              role: 'img',
              'aria-label': '记忆花园四层谱系关系图谱',
              onClick: (e: MouseEvent) => {
                const target = e.target as HTMLElement | null
                if (!target?.closest('[data-node-id]')) {
                  setSelectedId(null)
                  setOpenedBook(null)
                }
              },
            },
            h('defs', null, ...clipDefs),
            h(
              'g',
              {
                transform: `translate(${pan.x.toFixed(1)} ${pan.y.toFixed(1)}) translate(${centerX.toFixed(1)} ${centerY.toFixed(1)}) scale(${zoom.toFixed(2)}) translate(${(-centerX).toFixed(1)} ${(-centerY).toFixed(1)})`,
              },
              ...backdropElements,
              // Edges Layer
              ...filteredEdges.map((edge) => {
                const src = positions.get(edge.source)
                const dst = positions.get(edge.target)
                if (!src || !dst) return null
                const dimmed = activeSelectedId !== null && !highlight.edges.has(edge.id)
                const lit = activeSelectedId !== null && highlight.edges.has(edge.id)
                return h(
                  'path',
                  {
                    key: edge.id,
                    d: buildEdgePath(layoutMode, src, dst, edge.kind, centerX, centerY),
                    className: `nm-atlas-edge nm-edge-${edge.kind} ${lit ? 'nm-edge-lit' : ''} ${dimmed ? 'nm-atlas-dim' : ''}`,
                  },
                  h('title', null, `${edge.label}：${src.node.label} → ${dst.node.label}`),
                )
              }),
              // Nodes Layer
              ...[...positions.values()].map((pos) => {
                const n = pos.node
                const isSelected = activeSelectedId === n.id
                const isDimmed = activeSelectedId !== null && !highlight.nodes.has(n.id)
                const tone = jewelColorForNode(n)
                const clipId = `nm-clip-${n.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`
                const imgHref =
                  n.nodeType === 'session'
                    ? assetUrl(pickBookEdition(n.sessionId ?? n.id).coverFile)
                    : n.nodeType === 'memory'
                      ? assetUrl(pickStampPlate(n.kind ?? 'note').file)
                      : null

                return h(
                  'g',
                  {
                    key: n.id,
                    'data-node-id': n.id,
                    className: `nm-atlas-node ${isSelected ? 'nm-node-sel' : ''} ${isDimmed ? 'nm-atlas-dim' : ''} ${n.status === 'superseded' ? 'nm-node-void' : ''}`,
                    onClick: (e: MouseEvent) => {
                      e.stopPropagation()
                      setSelectedId(n.id)
                      setOpenedBook(null)
                      setLinkTargetId('')
                      setNotice(null)
                    },
                  },
                  h('title', null, `${n.label}（${n.subtitle}）`),
                  isSelected || n.tier === 'pattern' || n.pinned
                    ? h('circle', {
                        cx: pos.x,
                        cy: pos.y,
                        r: pos.r + (isSelected ? 6 : 3.5),
                        className: 'nm-node-halo',
                        stroke: tone,
                      })
                    : null,
                  h('circle', {
                    cx: pos.x,
                    cy: pos.y,
                    r: pos.r,
                    className: 'nm-node-disc',
                    stroke: tone,
                  }),
                  imgHref
                    ? h('image', {
                        href: imgHref,
                        x: pos.x - (pos.r - 2),
                        y: pos.y - (pos.r - 2),
                        width: (pos.r - 2) * 2,
                        height: (pos.r - 2) * 2,
                        preserveAspectRatio: 'xMidYMid slice',
                        clipPath: `url(#${clipId})`,
                      })
                    : h(
                        'text',
                        {
                          x: pos.x,
                          y: pos.y + 4.5,
                          textAnchor: 'middle',
                          className: 'nm-node-glyph',
                          fill: tone,
                        },
                        n.nodeType === 'horizon' ? '✦' : n.nodeType === 'us' ? '❖' : '⌘',
                      ),
                  h(
                    'text',
                    {
                      x: pos.x,
                      y: pos.y + pos.r + 14,
                      textAnchor: 'middle',
                      className: 'nm-node-label',
                    },
                    truncateLabel(n.label, n.tier === 'crown' ? 11 : 9),
                  ),
                )
              }),
            ),
          ),
          h(
            'div',
            { className: 'nm-atlas-hint' },
            activeSelectedId
              ? '已点亮完整前世今生路径 · 点空白处收起聚光灯 · 滚轮缩放 / 拖拽平移'
              : '点击任意星点查看详情与前世今生脉络 · 滚轮缩放 / 拖拽平移',
          ),
        ),

    // Selected Node Inspector Drawer
    selectedNode
      ? h(
          'div',
          { className: 'nm-atlas-inspector' },
          selectedMemory
            ? h(
                'div',
                null,
                h(CollectorTicket, {
                  memory: selectedMemory,
                  showStamp: true,
                }),
                h(
                  'div',
                  { className: 'nm-link-drawer' },
                  h('div', { className: 'nm-sec-sub', style: { marginBottom: '6px' } }, '✦ 手动牵线（写入 Obsidian frontmatter related，立即可见）'),
                  linkedPeers.length > 0
                    ? h(
                        'div',
                        { className: 'nm-row', style: { marginBottom: '8px' } },
                        ...linkedPeers.map((peer) =>
                          h(
                            'span',
                            { key: peer.id, className: 'nm-link-chip' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'nm-link-jump',
                                onClick: () => setSelectedId(`mem:${peer.id}`),
                              },
                              `↔ ${peer.title}`,
                            ),
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'nm-link-del',
                                disabled: busy,
                                onClick: () => void handleLink(selectedMemory.id, peer.id, 'unlink'),
                              },
                              '解开',
                            ),
                          ),
                        ),
                      )
                    : null,
                  linkCandidates.length > 0
                    ? h(
                        'div',
                        { className: 'nm-row' },
                        h(
                          'select',
                          {
                            className: 'nm-input',
                            style: { flex: '1 1 240px' },
                            value: linkTargetId,
                            onChange: (e: Event) => setLinkTargetId((e.target as HTMLSelectElement).value),
                          },
                          h('option', { value: '' }, '选择另一条记忆牵起绯金线…'),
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
                    : h('div', { className: 'nm-muted' }, '库中其他条目均已与本条相连，或暂无更多可牵线条目。'),
                ),
              )
            : selectedNode.nodeType === 'session'
              ? h(
                  'div',
                  null,
                  h(
                    'div',
                    { className: 'nm-atlas-sess-card' },
                    h(
                      'div',
                      { className: 'nm-open-book-cover' },
                      h('img', {
                        className: 'nm-open-book-thumb',
                        src: assetUrl(pickBookEdition(selectedNode.sessionId ?? selectedNode.id).coverFile),
                        alt: '',
                      }),
                    ),
                    h(
                      'div',
                      { style: { flex: '1', minWidth: '0' } },
                      h('div', { className: 'nm-sec-sub' }, `${selectedNode.sessionId ?? ''} · ${trackLabel(selectedNode.track)} · ${selectedNode.subtitle}`),
                      h('div', { className: 'nm-open-book-title' }, selectedNode.label),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'nm-btn nm-btn-sm',
                        disabled: busy,
                        onClick: () => {
                          if (selectedNode.sessionId) void openSessionBook(selectedNode.sessionId)
                        },
                      },
                      openedBook?.id === selectedNode.sessionId ? '已展开此书' : '就地翻开此书',
                    ),
                  ),
                  openedBook && openedBook.id === selectedNode.sessionId
                    ? h(OpenBookFolio, {
                        session: openedBook,
                        chapter: bookChapter,
                        onSelectChapter: setBookChapter,
                        onClose: () => setOpenedBook(null),
                      })
                    : null,
                )
              : h(
                  'div',
                  { className: 'nm-atlas-sess-card' },
                  h(
                    'div',
                    { style: { flex: '1', minWidth: '0' } },
                    h('div', { className: 'nm-sec-sub' }, `冠层节点 · ${selectedNode.track === 'both' ? '双轨' : trackLabel(selectedNode.track)}`),
                    h('div', { className: 'nm-open-book-title' }, selectedNode.label),
                    h('div', { className: 'nm-muted', style: { marginTop: '4px' } }, selectedNode.subtitle),
                  ),
                  props.onJumpPane
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'nm-btn nm-btn-ghost nm-btn-sm',
                          onClick: () =>
                            props.onJumpPane?.(
                              selectedNode.nodeType === 'horizon'
                                ? 'horizon'
                                : selectedNode.nodeType === 'us'
                                  ? 'us'
                                  : 'workspaces',
                            ),
                        },
                        selectedNode.nodeType === 'horizon'
                          ? '前往视界页'
                          : selectedNode.nodeType === 'us'
                            ? '前往「我们」'
                            : '前往工作区',
                      )
                    : null,
                ),
        )
      : null,
  )
}
