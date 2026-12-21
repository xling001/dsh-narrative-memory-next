/**
 * Pure geometry for «03 图谱» card-pill constellation (`src/ui/atlas-geometry.ts`).
 *
 *  - Zero DOM / zero host dependencies: deterministic, unit-testable.
 *  - Global mode: each connected component renders as a tidy hub-and-satellites
 *    card (hub pill on the left, satellites stacked in columns on the right),
 *    clusters are shelf-packed and centered; nodes with no visible edge fall into
 *    an aligned "散星" grid beneath them, so isolated memories never pile up into
 *    an unreadable arc.
 *  - Local mode: focus pill centered, 1-hop and 2-hop neighbors on clean rings.
 */

export interface AtlasGlyphNode {
  readonly id: string
  readonly label: string
  readonly kind: string
  readonly track: string
  readonly degree: number
  readonly pinned?: boolean
  readonly dateStamp?: string
}

export interface AtlasGlyphEdge {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly kind: string
}

export type AtlasGlyphZone = 'cluster' | 'isolated' | 'local'

export interface AtlasGlyphBox {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly displayLabel: string
  readonly zone: AtlasGlyphZone
  readonly hub: boolean
  readonly hop?: number
}

export interface AtlasRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface AtlasLayoutResult {
  readonly boxes: ReadonlyMap<string, AtlasGlyphBox>
  readonly orderedIds: readonly string[]
  readonly viewBox: AtlasRect
  readonly orbitRadii: readonly number[]
  readonly focusCenter: { readonly x: number; readonly y: number } | null
  readonly dividerY: number | null
  readonly isolatedHeadingY: number | null
  readonly clusterCount: number
  readonly isolatedCount: number
}

export interface AtlasLayoutInput<N extends AtlasGlyphNode = AtlasGlyphNode> {
  readonly nodes: readonly N[]
  readonly edges: readonly AtlasGlyphEdge[]
  readonly mode: 'global' | 'local'
  readonly focusId?: string | null
  readonly localHops?: ReadonlyMap<string, number> | null
  readonly offsets?: Readonly<Record<string, { readonly x: number; readonly y: number }>>
}

const FONT_SIZE = 12.5
const PILL_H = 32
const PILL_RADIUS = 10
const PILL_PAD_X = 12
const DOT_D = 6
const DOT_TEXT_GAP = 7
const MAX_LABEL_PX = 140
const CLUSTER_COL_GAP = 54
const CLUSTER_ROW_GAP = 12
const CLUSTER_COLS_MAX_ROWS = 4
const PAIR_GAP_Y = 30
const SHELF_GAP_X = 22
const SHELF_GAP_Y = 24
const GRID_GAP_X = 10
const GRID_GAP_Y = 10
const CONTENT_W = 1220
const MARGIN_X = 34
const MARGIN_TOP = 34
const MARGIN_BOTTOM = 30
const LOCAL_MARGIN = 46

/** Approximate rendered width of a label in the pill's UI sans font. */
export function estimatePillTextWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x2e80) width += FONT_SIZE
    else if (ch === ' ') width += FONT_SIZE * 0.34
    else if (/[A-Z0-9]/.test(ch)) width += FONT_SIZE * 0.64
    else width += FONT_SIZE * 0.56
  }
  return width
}

/** Truncates a title to fit `maxPx` with a typographic ellipsis. */
export function truncatePillLabel(label: string, maxPx = MAX_LABEL_PX): string {
  const clean = label.trim().replace(/\s+/g, ' ')
  if (clean.length === 0) return '（无标题）'
  if (estimatePillTextWidth(clean) <= maxPx) return clean
  const ellipsisW = estimatePillTextWidth('…')
  let out = ''
  let used = 0
  for (const ch of clean) {
    const cw = estimatePillTextWidth(ch)
    if (used + cw > maxPx - ellipsisW) break
    out += ch
    used += cw
  }
  return `${out.trimEnd()}…`
}

function pillWidthForDisplay(display: string): number {
  return Math.round(PILL_PAD_X + DOT_D + DOT_TEXT_GAP + estimatePillTextWidth(display) + PILL_PAD_X)
}

interface LocalBox {
  readonly id: string
  readonly cx: number
  readonly cy: number
  readonly w: number
  readonly h: number
  readonly displayLabel: string
  readonly hub: boolean
  readonly hop?: number
}

interface ClusterPlan {
  readonly hubId: string
  readonly width: number
  readonly height: number
  readonly members: readonly LocalBox[]
}

const KIND_ORDER: Record<string, number> = { decision: 0, habit: 1, motif: 2, note: 3, verbatim: 4 }
const TRACK_ORDER: Record<string, number> = { work: 0, companion: 1 }

function sortIsolatedNodes<N extends AtlasGlyphNode>(nodes: readonly N[]): N[] {
  return [...nodes].sort((a, b) => {
    const track = (TRACK_ORDER[a.track] ?? 9) - (TRACK_ORDER[b.track] ?? 9)
    if (track !== 0) return track
    const kind = (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)
    if (kind !== 0) return kind
    const date = (b.dateStamp ?? '').localeCompare(a.dateStamp ?? '')
    if (date !== 0) return date
    return a.id.localeCompare(b.id)
  })
}

function buildClusterPlan<N extends AtlasGlyphNode>(
  memberIds: readonly string[],
  nodeById: ReadonlyMap<string, N>,
  adjacency: ReadonlyMap<string, readonly string[]>,
  metrics: ReadonlyMap<string, { readonly w: number; readonly display: string }>,
): ClusterPlan {
  const orderedIds = [...memberIds].sort((a, b) => {
    const na = nodeById.get(a)!
    const nb = nodeById.get(b)!
    return (
      adjacency.get(b)!.length - adjacency.get(a)!.length ||
      Number(nb.pinned === true) - Number(na.pinned === true) ||
      nb.degree - na.degree ||
      a.localeCompare(b)
    )
  })
  const hubId = orderedIds[0]!
  const hub = nodeById.get(hubId)!
  const hubM = metrics.get(hubId)!
  const sats = orderedIds.slice(1).map((id) => nodeById.get(id)!)
  const local: LocalBox[] = []
  const push = (n: N, cx: number, cy: number, hubFlag: boolean): void => {
    const m = metrics.get(n.id)!
    local.push({ id: n.id, cx, cy, w: m.w, h: PILL_H, displayLabel: m.display, hub: hubFlag })
  }

  if (sats.length === 0) {
    push(hub, 0, 0, true)
  } else if (sats.length === 1) {
    // Single pair: stacked vertically, hub above its one linked memory.
    const sat = sats[0]!
    const offsetY = PILL_H / 2 + PAIR_GAP_Y + PILL_H / 2
    push(hub, 0, 0, true)
    push(sat, 0, offsetY, false)
  } else {
    // Hub on the left; satellites in one or more tidy columns on the right.
    push(hub, 0, 0, true)
    const columnCount = Math.ceil(sats.length / CLUSTER_COLS_MAX_ROWS)
    let cursorX = hubM.w / 2 + CLUSTER_COL_GAP
    for (let col = 0; col < columnCount; col += 1) {
      const chunk = sats.slice(col * CLUSTER_COLS_MAX_ROWS, (col + 1) * CLUSTER_COLS_MAX_ROWS)
      const colW = Math.max(...chunk.map((n) => metrics.get(n.id)!.w))
      const colH = chunk.length * PILL_H + (chunk.length - 1) * CLUSTER_ROW_GAP
      const startY = -colH / 2
      chunk.forEach((n, idx) => {
        push(n, cursorX + colW / 2, startY + PILL_H / 2 + idx * (PILL_H + CLUSTER_ROW_GAP), false)
      })
      cursorX += colW + CLUSTER_COL_GAP
    }
  }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const b of local) {
    minX = Math.min(minX, b.cx - b.w / 2)
    maxX = Math.max(maxX, b.cx + b.w / 2)
    minY = Math.min(minY, b.cy - b.h / 2)
    maxY = Math.max(maxY, b.cy + b.h / 2)
  }
  const normalized = local.map((b) => ({
    ...b,
    cx: b.cx - minX,
    cy: b.cy - minY,
  }))
  return { hubId, width: maxX - minX, height: maxY - minY, members: normalized }
}

function computeGlobalLayout<N extends AtlasGlyphNode>(
  input: AtlasLayoutInput<N>,
  nodeById: ReadonlyMap<string, N>,
  metrics: ReadonlyMap<string, { readonly w: number; readonly display: string }>,
): AtlasLayoutResult {
  const presentIds = new Set(input.nodes.map((n) => n.id))
  const adjacency = new Map<string, string[]>()
  for (const n of input.nodes) adjacency.set(n.id, [])
  for (const e of input.edges) {
    if (!presentIds.has(e.source) || !presentIds.has(e.target) || e.source === e.target) continue
    adjacency.get(e.source)!.push(e.target)
    adjacency.get(e.target)!.push(e.source)
  }

  // Connected components (deterministic traversal).
  const seen = new Set<string>()
  const components: string[][] = []
  for (const n of input.nodes) {
    if (seen.has(n.id)) continue
    const stack = [n.id]
    seen.add(n.id)
    const comp: string[] = []
    while (stack.length > 0) {
      const cur = stack.pop()!
      comp.push(cur)
      for (const peer of adjacency.get(cur)!) {
        if (!seen.has(peer)) {
          seen.add(peer)
          stack.push(peer)
        }
      }
    }
    components.push(comp)
  }

  const clusterComponents = components.filter((c) => c.length > 1)
  const isolatedNodes = input.nodes.filter((n) => adjacency.get(n.id)!.length === 0)

  const boxes = new Map<string, AtlasGlyphBox>()
  const putBox = (box: AtlasGlyphBox): void => {
    const off = input.offsets?.[box.id]
    boxes.set(
      box.id,
      off === undefined ? box : { ...box, x: box.x + off.x, y: box.y + off.y },
    )
  }

  // ── Connected clusters: plan, shelf-pack, center each row ────────────────
  const plans = clusterComponents
    .map((comp) => buildClusterPlan(comp, nodeById, adjacency, metrics))
    .sort((a, b) => b.height - a.height || b.width - a.width || a.hubId.localeCompare(b.hubId))

  const rows: { items: ClusterPlan[]; width: number; height: number }[] = []
  let rowItems: ClusterPlan[] = []
  let rowW = 0
  let rowH = 0
  for (const plan of plans) {
    const extraW = rowItems.length > 0 ? SHELF_GAP_X + plan.width : plan.width
    if (rowItems.length > 0 && rowW + extraW > CONTENT_W) {
      rows.push({ items: rowItems, width: rowW, height: rowH })
      rowItems = []
      rowW = 0
      rowH = 0
    }
    rowW += rowItems.length > 0 ? SHELF_GAP_X + plan.width : plan.width
    rowH = Math.max(rowH, plan.height)
    rowItems.push(plan)
  }
  if (rowItems.length > 0) rows.push({ items: rowItems, width: rowW, height: rowH })

  let cursorY = MARGIN_TOP
  for (const row of rows) {
    let cursorX = MARGIN_X + (CONTENT_W - row.width) / 2
    for (const plan of row.items) {
      const yOffset = cursorY + (row.height - plan.height) / 2
      for (const m of plan.members) {
        putBox({
          id: m.id,
          x: cursorX + m.cx,
          y: yOffset + m.cy,
          w: m.w,
          h: m.h,
          displayLabel: m.displayLabel,
          zone: 'cluster',
          hub: m.hub,
        })
      }
      cursorX += plan.width + SHELF_GAP_X
    }
    cursorY += row.height + SHELF_GAP_Y
  }
  const clustersBottom = rows.length > 0 ? cursorY - SHELF_GAP_Y : MARGIN_TOP

  // ── Isolated memories: uniform aligned grid in a quiet tray ──────────────
  let gridBottom = clustersBottom
  let dividerY: number | null = null
  let isolatedHeadingY: number | null = null
  if (isolatedNodes.length > 0) {
    const sorted = sortIsolatedNodes(isolatedNodes)
    const rawCellW = Math.max(...sorted.map((n) => metrics.get(n.id)!.w))
    const cellW = Math.min(rawCellW, pilMaxWidth())
    const textBudget = cellW - (PILL_PAD_X * 2 + DOT_D + DOT_TEXT_GAP)
    const cols = Math.max(1, Math.min(sorted.length, Math.floor((CONTENT_W + GRID_GAP_X) / (cellW + GRID_GAP_X))))
    const rowsCount = Math.ceil(sorted.length / cols)
    const gridW = cols * cellW + (cols - 1) * GRID_GAP_X
    const gridH = rowsCount * PILL_H + (rowsCount - 1) * GRID_GAP_Y
    const startX = MARGIN_X + (CONTENT_W - gridW) / 2
    if (rows.length > 0) {
      dividerY = clustersBottom + 26
      isolatedHeadingY = dividerY + 21
      gridBottom = isolatedHeadingY + 24 + gridH
    } else {
      isolatedHeadingY = MARGIN_TOP + 10
      gridBottom = isolatedHeadingY + 24 + gridH
    }
    const gridTop = gridBottom - gridH
    sorted.forEach((n, idx) => {
      const col = idx % cols
      const row = Math.floor(idx / cols)
      // Center a partial final row so the tray stays visually balanced.
      const itemsInRow = row === rowsCount - 1 ? sorted.length - row * cols : cols
      const rowOffset = ((cols - itemsInRow) * (cellW + GRID_GAP_X)) / 2
      putBox({
        id: n.id,
        x: startX + rowOffset + col * (cellW + GRID_GAP_X) + cellW / 2,
        y: gridTop + PILL_H / 2 + row * (PILL_H + GRID_GAP_Y),
        w: cellW,
        h: PILL_H,
        displayLabel: truncatePillLabel(n.label, Math.max(24, textBudget)),
        zone: 'isolated',
        hub: false,
      })
    })
  }

  const height = Math.round(gridBottom + MARGIN_BOTTOM)
  const width = CONTENT_W + MARGIN_X * 2
  const orderedIds = input.nodes
    .map((n) => n.id)
    .sort((a, b) => {
      const ba = boxes.get(a)
      const bb = boxes.get(b)
      if (ba === undefined || bb === undefined) return a.localeCompare(b)
      return ba.y - bb.y || ba.x - bb.x || a.localeCompare(b)
    })
  return {
    boxes,
    orderedIds,
    viewBox: { x: 0, y: 0, width, height },
    orbitRadii: [],
    focusCenter: null,
    dividerY,
    isolatedHeadingY,
    clusterCount: plans.length,
    isolatedCount: isolatedNodes.length,
  }
}

function pilMaxWidth(): number {
  return PILL_PAD_X * 2 + DOT_D + DOT_TEXT_GAP + MAX_LABEL_PX + 1
}

function computeLocalLayout<N extends AtlasGlyphNode>(
  input: AtlasLayoutInput<N>,
  nodeById: ReadonlyMap<string, N>,
  metrics: ReadonlyMap<string, { readonly w: number; readonly display: string }>,
): AtlasLayoutResult {
  const focusId = input.focusId ?? null
  const hops = input.localHops ?? new Map<string, number>()
  const visibleAdj = new Map<string, number>()
  for (const n of input.nodes) visibleAdj.set(n.id, 0)
  for (const e of input.edges) {
    if (visibleAdj.has(e.source) && visibleAdj.has(e.target)) {
      visibleAdj.set(e.source, (visibleAdj.get(e.source) ?? 0) + 1)
      visibleAdj.set(e.target, (visibleAdj.get(e.target) ?? 0) + 1)
    }
  }
  const sortedByHop = (hop: number): N[] =>
    input.nodes
      .filter((n) => (hops.get(n.id) ?? 0) === hop && n.id !== focusId)
      .sort((a, b) => {
        const na = nodeById.get(a.id)!
        const nb = nodeById.get(b.id)!
        return (
          (visibleAdj.get(b.id) ?? 0) - (visibleAdj.get(a.id) ?? 0) ||
          Number(nb.pinned === true) - Number(na.pinned === true) ||
          nb.degree - na.degree ||
          a.id.localeCompare(b.id)
        )
      })

  const focusNode = focusId !== null ? nodeById.get(focusId) : undefined
  const local = new Map<string, LocalBox>()
  const orbitRadii: number[] = []
  let previousRadius = 0
  for (const hop of [1, 2] as const) {
    const ring = sortedByHop(hop)
    if (ring.length === 0) continue
    const widths = ring.map((n) => metrics.get(n.id)!.w)
    const maxW = Math.max(...widths)
    const n = ring.length
    const chord = n > 1 ? 2 * Math.sin(Math.PI / n) : 1
    const needed = n > 1 ? (maxW + 24) / chord : 0
    const base = hop === 1 ? 185 : previousRadius + 138
    const radius = Math.max(base, needed)
    orbitRadii.push(radius)
    previousRadius = radius
    ring.forEach((node, idx) => {
      const m = metrics.get(node.id)!
      const angle = -Math.PI / 2 + (idx / n) * Math.PI * 2
      local.set(node.id, {
        id: node.id,
        cx: Math.cos(angle) * radius,
        cy: Math.sin(angle) * radius,
        w: m.w,
        h: PILL_H,
        displayLabel: m.display,
        hub: false,
        hop,
      })
    })
  }
  if (focusNode !== undefined) {
    const fm = metrics.get(focusNode.id)!
    local.set(focusNode.id, {
      id: focusNode.id,
      cx: 0,
      cy: 0,
      w: fm.w,
      h: PILL_H,
      displayLabel: fm.display,
      hub: true,
      hop: 0,
    })
  }

  // Keep the focus pill exactly at the canvas centre: grow symmetrically around (0,0).
  let maxAbsX = 0
  let maxAbsY = 0
  let hasBoxes = false
  for (const b of local.values()) {
    hasBoxes = true
    maxAbsX = Math.max(maxAbsX, Math.abs(b.cx) + b.w / 2)
    maxAbsY = Math.max(maxAbsY, Math.abs(b.cy) + b.h / 2)
  }
  if (!hasBoxes) {
    return {
      boxes: new Map(),
      orderedIds: [],
      viewBox: { x: 0, y: 0, width: 900, height: 460 },
      orbitRadii: [],
      focusCenter: null,
      dividerY: null,
      isolatedHeadingY: null,
      clusterCount: 0,
      isolatedCount: 0,
    }
  }
  const width = Math.max(760, Math.ceil(maxAbsX * 2 + LOCAL_MARGIN * 2))
  const height = Math.max(460, Math.ceil(maxAbsY * 2 + LOCAL_MARGIN * 2))
  const shiftX = width / 2
  const shiftY = height / 2

  const boxes = new Map<string, AtlasGlyphBox>()
  for (const b of local.values()) {
    const base: AtlasGlyphBox = {
      id: b.id,
      x: b.cx + shiftX,
      y: b.cy + shiftY,
      w: b.w,
      h: PILL_H,
      displayLabel: b.displayLabel,
      zone: 'local',
      hub: b.hub,
      ...(b.hop === undefined ? {} : { hop: b.hop }),
    }
    const off = input.offsets?.[b.id]
    boxes.set(b.id, off === undefined ? base : { ...base, x: base.x + off.x, y: base.y + off.y })
  }
  const orderedIds = [...boxes.keys()].sort((a, b) => {
    const ba = boxes.get(a)!
    const bb = boxes.get(b)!
    return ba.y - bb.y || ba.x - bb.x || a.localeCompare(b)
  })
  return {
    boxes,
    orderedIds,
    viewBox: { x: 0, y: 0, width, height },
    orbitRadii,
    focusCenter: { x: width / 2, y: height / 2 },
    dividerY: null,
    isolatedHeadingY: null,
    clusterCount: 0,
    isolatedCount: 0,
  }
}

/** Deterministic tidy constellation layout used by `GardenAtlasPane`. */
export function layoutAtlas<N extends AtlasGlyphNode>(input: AtlasLayoutInput<N>): AtlasLayoutResult {
  const nodeById = new Map(input.nodes.map((n) => [n.id, n]))
  const metrics = new Map<string, { w: number; display: string }>()
  for (const n of input.nodes) {
    const display = truncatePillLabel(n.label)
    metrics.set(n.id, { w: pillWidthForDisplay(display), display })
  }
  if (input.mode === 'local' && input.focusId !== null && input.focusId !== undefined && nodeById.has(input.focusId)) {
    return computeLocalLayout(input, nodeById, metrics)
  }
  return computeGlobalLayout(input, nodeById, metrics)
}

export interface AtlasEdgeCurve {
  readonly sx: number
  readonly sy: number
  readonly ex: number
  readonly ey: number
  readonly qx: number
  readonly qy: number
  readonly d: string
}

function hashString(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Quadratic curve between two card-pill boundaries, gently bowed for elegance. */
export function atlasEdgeCurve(
  from: Pick<AtlasGlyphBox, 'x' | 'y' | 'w' | 'h'>,
  to: Pick<AtlasGlyphBox, 'x' | 'y' | 'w' | 'h'>,
  edgeId: string,
  kind: string,
): AtlasEdgeCurve {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const fromT = Math.min(
    Math.abs(ux) < 1e-6 ? Infinity : from.w / 2 / Math.abs(ux),
    Math.abs(uy) < 1e-6 ? Infinity : from.h / 2 / Math.abs(uy),
  )
  const toT = Math.min(
    Math.abs(ux) < 1e-6 ? Infinity : to.w / 2 / Math.abs(ux),
    Math.abs(uy) < 1e-6 ? Infinity : to.h / 2 / Math.abs(uy),
  )
  const sx = from.x + ux * (fromT + 2)
  const sy = from.y + uy * (fromT + 2)
  const ex = to.x - ux * (toT + 3)
  const ey = to.y - uy * (toT + 3)
  const h = hashString(edgeId)
  const sign = (h & 1) === 0 ? 1 : -1
  const base = kind === 'supersedes' ? 18 : kind === 'digested' ? 14 : kind === 'inferred' ? 10 : 12
  const magnitude = base * (0.72 + ((h >>> 3) % 5) * 0.07)
  const mx = (sx + ex) / 2
  const my = (sy + ey) / 2
  const qx = mx - uy * sign * magnitude
  const qy = my + ux * sign * magnitude
  return {
    sx,
    sy,
    ex,
    ey,
    qx,
    qy,
    d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`,
  }
}

/** Geometry constants re-exported by the renderer (card radius, dot position). */
export const ATLAS_PILL = {
  height: PILL_H,
  radius: PILL_RADIUS,
  padX: PILL_PAD_X,
  dotRadius: DOT_D / 2,
  dotCenterOffset: PILL_PAD_X + DOT_D / 2,
  textOffset: PILL_PAD_X + DOT_D + DOT_TEXT_GAP,
  fontSize: FONT_SIZE,
} as const
