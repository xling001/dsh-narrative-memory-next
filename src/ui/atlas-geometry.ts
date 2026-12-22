/**
 * Pure geometry for «03 图谱» Classic Force-Cloud Relational Graph (`src/ui/atlas-geometry.ts`):
 *
 *  - Zero DOM / zero host dependencies: deterministic, fast, unit-testable.
 *  - Three-tier memory hierarchy (`top` / `mid` / `base`) driving dot scale & color:
 *      • `top`:  habit / motif / pinned (emergent patterns & core principles)
 *      • `mid`:  decision / note (stable backbone)
 *      • `base`: verbatim (first-hand quotes & raw soil)
 *  - Global mode: deterministic force-directed spring + repulsion + gentle elliptical
 *    gravity cloud so connected clusters float comfortably near center and unlinked
 *    memories drift naturally around them — no artificial oval fence or pill wall.
 *  - Local mode: focus node centered with 1-hop and 2-hop neighbors on clean orbit rings.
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
export type AtlasMemoryLayer = 'top' | 'mid' | 'base'

export interface AtlasGlyphBox {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly r: number
  readonly layer: AtlasMemoryLayer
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

const FONT_SIZE = 11.5
const MAX_LABEL_PX = 148
const STAGE_MARGIN_X = 76
const STAGE_MARGIN_Y = 48
const LOCAL_MARGIN = 64

/** Classifies a memory into one of three visual hierarchy tiers. */
export function memoryVisualLayer(node: Pick<AtlasGlyphNode, 'kind' | 'pinned'>): AtlasMemoryLayer {
  if (node.pinned === true || node.kind === 'habit' || node.kind === 'motif') return 'top'
  if (node.kind === 'verbatim') return 'base'
  return 'mid'
}

/** Visual dot radius driven by hierarchy tier, hub status, and connectivity. */
export function dotRadiusForNode(layer: AtlasMemoryLayer, hub: boolean, isolated: boolean): number {
  const base = layer === 'top' ? 9.5 : layer === 'mid' ? 7.2 : 5.4
  if (hub) return Number((base + 1.8).toFixed(1))
  if (isolated) return Number(Math.max(4.4, base * 0.8).toFixed(1))
  return base
}

/** Approximate rendered width of a label in the graph's UI sans font. */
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

function hashString(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function computeGlobalLayout<N extends AtlasGlyphNode>(
  input: AtlasLayoutInput<N>,
  nodeById: ReadonlyMap<string, N>,
): AtlasLayoutResult {
  if (input.nodes.length === 0) {
    return {
      boxes: new Map(),
      orderedIds: [],
      viewBox: { x: 0, y: 0, width: 920, height: 420 },
      orbitRadii: [],
      focusCenter: null,
      clusterCount: 0,
      isolatedCount: 0,
    }
  }

  const presentIds = new Set(input.nodes.map((n) => n.id))
  const adjacency = new Map<string, string[]>()
  for (const n of input.nodes) adjacency.set(n.id, [])
  const validEdges: AtlasGlyphEdge[] = []
  for (const e of input.edges) {
    if (!presentIds.has(e.source) || !presentIds.has(e.target) || e.source === e.target) continue
    adjacency.get(e.source)!.push(e.target)
    adjacency.get(e.target)!.push(e.source)
    validEdges.push(e)
  }

  // Deterministic connected components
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

  const clusterComponents = components
    .filter((c) => c.length > 1)
    .sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!))

  const compIndexById = new Map<string, number>()
  const hubIds = new Set<string>()
  clusterComponents.forEach((comp, cIdx) => {
    const ordered = [...comp].sort((a, b) => {
      const na = nodeById.get(a)!
      const nb = nodeById.get(b)!
      return (
        adjacency.get(b)!.length - adjacency.get(a)!.length ||
        Number(nb.pinned === true) - Number(na.pinned === true) ||
        nb.degree - na.degree ||
        a.localeCompare(b)
      )
    })
    hubIds.add(ordered[0]!)
    for (const id of ordered) compIndexById.set(id, cIdx)
  })

  const isolatedNodes = input.nodes
    .filter((n) => adjacency.get(n.id)!.length === 0)
    .sort((a, b) => {
      const la = memoryVisualLayer(a)
      const lb = memoryVisualLayer(b)
      const rank = { top: 0, mid: 1, base: 2 }
      return rank[la] - rank[lb] || (b.dateStamp ?? '').localeCompare(a.dateStamp ?? '') || a.id.localeCompare(b.id)
    })

  interface SimNode {
    readonly id: string
    readonly layer: AtlasMemoryLayer
    readonly isolated: boolean
    readonly hub: boolean
    readonly compIdx: number
    readonly r: number
    readonly foot: number
    x: number
    y: number
    dx: number
    dy: number
  }

  const simNodes: SimNode[] = []
  const simById = new Map<string, SimNode>()
  const goldenAngle = 2.399963229728653

  // 1. Seed connected clusters in an organic inner constellation
  clusterComponents.forEach((comp, cIdx) => {
    const ringR = cIdx === 0 ? 0 : 72 + 46 * Math.sqrt(cIdx)
    const theta = cIdx * goldenAngle + 0.35
    const cx = Math.cos(theta) * ringR * 1.38
    const cy = Math.sin(theta) * ringR * 0.84
    comp.forEach((id, mIdx) => {
      const n = nodeById.get(id)!
      const layer = memoryVisualLayer(n)
      const hub = hubIds.has(id)
      const r = dotRadiusForNode(layer, hub, false)
      const a = (mIdx / comp.length) * Math.PI * 2 + ((hashString(id) % 17) * 0.1)
      const spread = hub ? 0 : 42 + (mIdx % 3) * 14
      const sn: SimNode = {
        id,
        layer,
        isolated: false,
        hub,
        compIdx: cIdx,
        r,
        foot: Math.max(26, Math.ceil(r * 2 + 12)),
        x: cx + Math.cos(a) * spread * 1.18,
        y: cy + Math.sin(a) * spread * 0.9,
        dx: 0,
        dy: 0,
      }
      simNodes.push(sn)
      simById.set(id, sn)
    })
  })

  // 2. Seed isolated nodes organically across a cohesive surrounding cloud (no hard oval border)
  const hasClusters = clusterComponents.length > 0
  const baseOuter = hasClusters ? 105 + Math.sqrt(clusterComponents.length) * 38 : 26
  isolatedNodes.forEach((n, idx) => {
    const layer = memoryVisualLayer(n)
    const r = dotRadiusForNode(layer, false, true)
    const h = hashString(n.id)
    const jitterAngle = (((h % 23) - 11) / 100) * 1.4
    const jitterRad = ((h >>> 5) % 29) - 14
    const angle = idx * goldenAngle + jitterAngle
    const radius = baseOuter + 26 * Math.sqrt(idx + 1.5) + jitterRad
    const sn: SimNode = {
      id: n.id,
      layer,
      isolated: true,
      hub: false,
      compIdx: -1,
      r,
      foot: Math.max(22, Math.ceil(r * 2 + 10)),
      x: Math.cos(angle) * radius * 1.44,
      y: Math.sin(angle) * radius * 0.86,
      dx: 0,
      dy: 0,
    }
    simNodes.push(sn)
    simById.set(n.id, sn)
  })

  // 3. Deterministic force-directed relaxation (spring + pairwise repulsion + soft elliptical gravity)
  const iterations = 72
  const count = simNodes.length
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let i = 0; i < count; i += 1) {
      simNodes[i]!.dx = 0
      simNodes[i]!.dy = 0
    }

    // Repulsion (with extra breathing room between connected clusters so labels stay clean)
    for (let i = 0; i < count; i += 1) {
      const a = simNodes[i]!
      for (let j = i + 1; j < count; j += 1) {
        const b = simNodes[j]!
        let vx = a.x - b.x
        let vy = a.y - b.y
        let dist = Math.hypot(vx, vy)
        if (dist < 0.01) {
          const seed = hashString(`${a.id}:${b.id}`)
          const ang = (seed % 360) * (Math.PI / 180)
          vx = Math.cos(ang)
          vy = Math.sin(ang)
          dist = 1
        }
        const bothConnected = !a.isolated && !b.isolated
        const diffCluster = bothConnected && a.compIdx !== b.compIdx
        const desired = diffCluster ? 108 : bothConnected ? 74 : !a.isolated || !b.isolated ? 58 : 42
        if (dist < desired * 1.7) {
          const push = ((desired * desired) / Math.max(dist, 12)) * 0.19
          const fx = (vx / dist) * push
          const fy = (vy / dist) * push
          a.dx += fx
          a.dy += fy
          b.dx -= fx
          b.dy -= fy
        }
      }
    }

    // Spring attraction along real edges
    for (const e of validEdges) {
      const a = simById.get(e.source)
      const b = simById.get(e.target)
      if (!a || !b) continue
      const vx = b.x - a.x
      const vy = b.y - a.y
      const dist = Math.hypot(vx, vy) || 1
      const ideal = e.kind === 'inferred' ? 92 : 78
      const force = (dist - ideal) * 0.095
      const fx = (vx / dist) * force
      const fy = (vy / dist) * force
      a.dx += fx
      a.dy += fy
      b.dx -= fx
      b.dy -= fy
    }

    // Soft widescreen central gravity
    for (let i = 0; i < count; i += 1) {
      const n = simNodes[i]!
      const g = n.isolated ? 0.016 : 0.028
      n.dx -= (n.x / 1.48) * g
      n.dy -= (n.y / 0.84) * g
    }

    // Apply clamped displacements with smooth cooling
    const maxStep = Math.max(1.8, 22 * (1 - iter / iterations))
    for (let i = 0; i < count; i += 1) {
      const n = simNodes[i]!
      const mag = Math.hypot(n.dx, n.dy)
      if (mag > 0) {
        const clamped = Math.min(mag, maxStep)
        n.x += (n.dx / mag) * clamped
        n.y += (n.dy / mag) * clamped
      }
    }
  }

  // 4. Final deterministic overlap-resolution pass on bounding footprints
  for (let pass = 0; pass < 18; pass += 1) {
    let moved = false
    for (let i = 0; i < count; i += 1) {
      const a = simNodes[i]!
      for (let j = i + 1; j < count; j += 1) {
        const b = simNodes[j]!
        const minGap = (a.foot + b.foot) / 2 + 4
        const vx = a.x - b.x
        const vy = a.y - b.y
        const dist = Math.hypot(vx, vy)
        if (dist < minGap) {
          const safeDist = dist < 0.01 ? 1 : dist
          const ux = dist < 0.01 ? 1 : vx / safeDist
          const uy = dist < 0.01 ? 0 : vy / safeDist
          const nudge = (minGap - dist) / 2 + 0.5
          a.x += ux * nudge
          a.y += uy * nudge
          b.x -= ux * nudge
          b.y -= uy * nudge
          moved = true
        }
      }
    }
    if (!moved) break
  }

  // 5. Normalize into sleek widescreen viewBox and apply drag offsets
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const n of simNodes) {
    const half = n.foot / 2
    minX = Math.min(minX, n.x - half)
    maxX = Math.max(maxX, n.x + half)
    minY = Math.min(minY, n.y - half)
    maxY = Math.max(maxY, n.y + half)
  }

  const rawW = Math.max(1, maxX - minX)
  const rawH = Math.max(1, maxY - minY)
  const contentW = Math.max(760, Math.ceil(rawW))
  const contentH = Math.max(360, Math.ceil(rawH))
  const width = contentW + STAGE_MARGIN_X * 2
  const height = contentH + STAGE_MARGIN_Y * 2
  const shiftX = STAGE_MARGIN_X - minX + (contentW - rawW) / 2
  const shiftY = STAGE_MARGIN_Y - minY + (contentH - rawH) / 2

  const boxes = new Map<string, AtlasGlyphBox>()
  for (const sn of simNodes) {
    const raw = nodeById.get(sn.id)!
    const base: AtlasGlyphBox = {
      id: sn.id,
      x: sn.x + shiftX,
      y: sn.y + shiftY,
      w: sn.foot,
      h: sn.foot,
      r: sn.r,
      layer: sn.layer,
      displayLabel: truncatePillLabel(raw.label),
      zone: sn.isolated ? 'isolated' : 'cluster',
      hub: sn.hub,
    }
    const off = input.offsets?.[sn.id]
    boxes.set(sn.id, off === undefined ? base : { ...base, x: base.x + off.x, y: base.y + off.y })
  }

  // Paint isolated dots first, then mid/base connected nodes, then top/hub nodes on top
  const orderedIds = input.nodes
    .map((n) => n.id)
    .sort((a, b) => {
      const ba = boxes.get(a)!
      const bb = boxes.get(b)!
      const zDiff = Number(ba.zone !== 'isolated') - Number(bb.zone !== 'isolated')
      if (zDiff !== 0) return zDiff
      const lRank = { base: 0, mid: 1, top: 2 }
      const lDiff = lRank[ba.layer] - lRank[bb.layer]
      if (lDiff !== 0) return lDiff
      return ba.y - bb.y || ba.x - bb.x || a.localeCompare(b)
    })

  return {
    boxes,
    orderedIds,
    viewBox: { x: 0, y: 0, width, height },
    orbitRadii: [],
    focusCenter: null,
    clusterCount: clusterComponents.length,
    isolatedCount: isolatedNodes.length,
  }
}

function computeLocalLayout<N extends AtlasGlyphNode>(
  input: AtlasLayoutInput<N>,
  nodeById: ReadonlyMap<string, N>,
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

  interface LocalDraft {
    readonly id: string
    readonly cx: number
    readonly cy: number
    readonly w: number
    readonly h: number
    readonly r: number
    readonly layer: AtlasMemoryLayer
    readonly displayLabel: string
    readonly hub: boolean
    readonly hop: number
  }

  const focusNode = focusId !== null ? nodeById.get(focusId) : undefined
  const local = new Map<string, LocalDraft>()
  const orbitRadii: number[] = []
  let previousRadius = 0
  for (const hop of [1, 2] as const) {
    const ring = sortedByHop(hop)
    if (ring.length === 0) continue
    const n = ring.length
    const chord = n > 1 ? 2 * Math.sin(Math.PI / n) : 1
    const needed = n > 1 ? 96 / chord : 0
    const base = hop === 1 ? 142 : previousRadius + 122
    const radius = Math.max(base, needed)
    orbitRadii.push(radius)
    previousRadius = radius
    ring.forEach((node, idx) => {
      const layer = memoryVisualLayer(node)
      const r = dotRadiusForNode(layer, false, false)
      const foot = Math.max(28, Math.ceil(r * 2 + 12))
      const angle = -Math.PI / 2 + (idx / n) * Math.PI * 2
      local.set(node.id, {
        id: node.id,
        cx: Math.cos(angle) * radius,
        cy: Math.sin(angle) * radius,
        w: foot,
        h: foot,
        r,
        layer,
        displayLabel: truncatePillLabel(node.label),
        hub: false,
        hop,
      })
    })
  }
  if (focusNode !== undefined) {
    const layer = memoryVisualLayer(focusNode)
    const r = dotRadiusForNode(layer, true, false) + 1
    const foot = Math.max(34, Math.ceil(r * 2 + 14))
    local.set(focusNode.id, {
      id: focusNode.id,
      cx: 0,
      cy: 0,
      w: foot,
      h: foot,
      r,
      layer,
      displayLabel: truncatePillLabel(focusNode.label),
      hub: true,
      hop: 0,
    })
  }

  let maxAbsX = 0
  let maxAbsY = 0
  let hasBoxes = false
  for (const b of local.values()) {
    hasBoxes = true
    maxAbsX = Math.max(maxAbsX, Math.abs(b.cx) + b.w / 2 + 56)
    maxAbsY = Math.max(maxAbsY, Math.abs(b.cy) + b.h / 2 + 24)
  }
  if (!hasBoxes) {
    return {
      boxes: new Map(),
      orderedIds: [],
      viewBox: { x: 0, y: 0, width: 900, height: 440 },
      orbitRadii: [],
      focusCenter: null,
      clusterCount: 0,
      isolatedCount: 0,
    }
  }
  const width = Math.max(760, Math.ceil(maxAbsX * 2 + LOCAL_MARGIN * 2))
  const height = Math.max(440, Math.ceil(maxAbsY * 2 + LOCAL_MARGIN * 2))
  const shiftX = width / 2
  const shiftY = height / 2

  const boxes = new Map<string, AtlasGlyphBox>()
  for (const b of local.values()) {
    const base: AtlasGlyphBox = {
      id: b.id,
      x: b.cx + shiftX,
      y: b.cy + shiftY,
      w: b.w,
      h: b.h,
      r: b.r,
      layer: b.layer,
      displayLabel: b.displayLabel,
      zone: 'local',
      hub: b.hub,
      hop: b.hop,
    }
    const off = input.offsets?.[b.id]
    boxes.set(b.id, off === undefined ? base : { ...base, x: base.x + off.x, y: base.y + off.y })
  }
  const orderedIds = [...boxes.keys()].sort((a, b) => {
    const ba = boxes.get(a)!
    const bb = boxes.get(b)!
    return (bb.hop ?? 0) - (ba.hop ?? 0) || ba.y - bb.y || a.localeCompare(b)
  })
  return {
    boxes,
    orderedIds,
    viewBox: { x: 0, y: 0, width, height },
    orbitRadii,
    focusCenter: { x: width / 2, y: height / 2 },
    clusterCount: 0,
    isolatedCount: 0,
  }
}

/** Deterministic classic force-cloud layout used by `GardenAtlasPane`. */
export function layoutAtlas<N extends AtlasGlyphNode>(input: AtlasLayoutInput<N>): AtlasLayoutResult {
  const nodeById = new Map(input.nodes.map((n) => [n.id, n]))
  if (input.mode === 'local' && input.focusId !== null && input.focusId !== undefined && nodeById.has(input.focusId)) {
    return computeLocalLayout(input, nodeById)
  }
  return computeGlobalLayout(input, nodeById)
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

/** Gentle curve anchored cleanly on circular dot rims. */
export function atlasEdgeCurve(
  from: Pick<AtlasGlyphBox, 'x' | 'y' | 'w' | 'h'> & { readonly r?: number },
  to: Pick<AtlasGlyphBox, 'x' | 'y' | 'w' | 'h'> & { readonly r?: number },
  edgeId: string,
  kind: string,
): AtlasEdgeCurve {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const fromR = from.r ?? Math.min(from.w, from.h) / 2
  const toR = to.r ?? Math.min(to.w, to.h) / 2
  const sx = from.x + ux * (fromR + 2)
  const sy = from.y + uy * (fromR + 2)
  const ex = to.x - ux * (toR + 3)
  const ey = to.y - uy * (toR + 3)
  const h = hashString(edgeId)
  const sign = (h & 1) === 0 ? 1 : -1
  const base = kind === 'supersedes' ? 16 : kind === 'digested' ? 12 : kind === 'inferred' ? 9 : 11
  const magnitude = Math.min(len * 0.18, base * (0.76 + ((h >>> 3) % 5) * 0.08))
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

/** Geometry constants re-exported by the renderer and tests. */
export const ATLAS_PILL = {
  fontSize: FONT_SIZE,
  maxLabelPx: MAX_LABEL_PX,
} as const
