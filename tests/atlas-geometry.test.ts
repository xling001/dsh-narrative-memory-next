/**
 * Pure geometry tests for the redesigned «03 图谱» board (`src/ui/atlas-geometry.ts`):
 *  - deterministic tidy cluster + isolated-grid layout without overlapping card pills
 *  - every node kept inside the viewBox, clusters separated from the isolated tray
 *  - local ego rings, curve anchors, pill truncation
 */

import { describe, expect, it } from 'vitest'
import {
  ATLAS_PILL,
  atlasEdgeCurve,
  estimatePillTextWidth,
  layoutAtlas,
  truncatePillLabel,
  type AtlasGlyphEdge,
  type AtlasGlyphNode,
} from '../src/ui/atlas-geometry.js'

function makeNodes(): AtlasGlyphNode[] {
  return [
    { id: 'a1', label: '群首手记：先把边界写清再动手', kind: 'note', track: 'work', degree: 3, dateStamp: '20261215' },
    { id: 'a2', label: '卫星一', kind: 'decision', track: 'work', degree: 1, dateStamp: '20261214' },
    { id: 'a3', label: '卫星二', kind: 'verbatim', track: 'work', degree: 1, dateStamp: '20261213' },
    { id: 'a4', label: '卫星三', kind: 'note', track: 'work', degree: 1, dateStamp: '20261212' },
    { id: 'b1', label: '成对甲', kind: 'note', track: 'companion', degree: 2, dateStamp: '20261211' },
    { id: 'b2', label: '成对乙', kind: 'verbatim', track: 'companion', degree: 1, dateStamp: '20261210' },
    { id: 'c1', label: '另一对甲', kind: 'habit', track: 'work', degree: 2, pinned: true, dateStamp: '20261209' },
    { id: 'c2', label: '另一对乙', kind: 'note', track: 'work', degree: 1, dateStamp: '20261208' },
    { id: 'i1', label: '散星一：一条比较长的标题会被优雅截断', kind: 'verbatim', track: 'work', degree: 0, dateStamp: '20261207' },
    { id: 'i2', label: '散星二', kind: 'decision', track: 'work', degree: 0, dateStamp: '20261206' },
    { id: 'i3', label: '散星三', kind: 'note', track: 'companion', degree: 0, dateStamp: '20261205' },
    { id: 'i4', label: '散星四', kind: 'verbatim', track: 'companion', degree: 0, dateStamp: '20261204' },
    { id: 'i5', label: '散星五', kind: 'note', track: 'work', degree: 0, dateStamp: '20261203' },
    { id: 'i6', label: '散星六', kind: 'note', track: 'work', degree: 0, dateStamp: '20261202' },
    { id: 'i7', label: '散星七', kind: 'motif', track: 'companion', degree: 0, dateStamp: '20261201' },
    { id: 'i8', label: '散星八', kind: 'verbatim', track: 'companion', degree: 0, dateStamp: '20261130' },
  ]
}

const EDGES: AtlasGlyphEdge[] = [
  { id: 'e-a1-a2', source: 'a1', target: 'a2', kind: 'supersedes' },
  { id: 'e-a1-a3', source: 'a1', target: 'a3', kind: 'inferred' },
  { id: 'e-a1-a4', source: 'a1', target: 'a4', kind: 'digested' },
  { id: 'e-b1-b2', source: 'b1', target: 'b2', kind: 'supersedes' },
  { id: 'e-c1-c2', source: 'c1', target: 'c2', kind: 'manual' },
]

function intersects(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.01 &&
    Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 0.01
  )
}

describe('atlas geometry (card-pill constellation)', () => {
  it('lays every node out deterministically inside one viewBox with zero overlaps and a tidy isolated grid', () => {
    const nodes = makeNodes()
    const first = layoutAtlas({ nodes, edges: EDGES, mode: 'global' })
    const second = layoutAtlas({ nodes, edges: EDGES, mode: 'global' })
    expect(first.boxes.size).toBe(nodes.length)
    expect(first.orderedIds.length).toBe(nodes.length)
    expect([...first.boxes.values()]).toEqual([...second.boxes.values()])
    expect(first.orderedIds).toEqual(second.orderedIds)
    expect(first.viewBox).toEqual(second.viewBox)
    expect(first.clusterCount).toBe(3)
    expect(first.isolatedCount).toBe(8)
    expect(first.dividerY).not.toBeNull()
    expect(first.isolatedHeadingY).not.toBeNull()

    const boxes = [...first.boxes.values()]
    for (const box of boxes) {
      expect(box.x - box.w / 2).toBeGreaterThanOrEqual(0)
      expect(box.y - box.h / 2).toBeGreaterThanOrEqual(0)
      expect(box.x + box.w / 2).toBeLessThanOrEqual(first.viewBox.width)
      expect(box.y + box.h / 2).toBeLessThanOrEqual(first.viewBox.height)
      expect(box.h).toBe(ATLAS_PILL.height)
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(intersects(boxes[i]!, boxes[j]!)).toBe(false)
      }
    }
    // Connected memories live above the divider; isolated memories below it.
    for (const id of ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'c1', 'c2']) {
      const box = first.boxes.get(id)!
      expect(box.zone).toBe('cluster')
      expect(box.y).toBeLessThan(first.dividerY!)
    }
    const iso = boxes.filter((b) => b.zone === 'isolated')
    expect(iso).toHaveLength(8)
    for (const box of iso) {
      expect(box.y).toBeGreaterThan(first.isolatedHeadingY!)
      expect(box.y).toBeGreaterThan(first.dividerY!)
    }
    // Hub choice prefers the highest visible degree inside the component.
    expect(first.boxes.get('a1')?.hub).toBe(true)
    expect(first.boxes.get('a2')?.hub).toBe(false)
    // The isolated tray is an aligned uniform-width grid.
    const rowYs = [...new Set(iso.map((b) => b.y))].sort((a, b) => a - b)
    expect(rowYs.length).toBeGreaterThanOrEqual(2)
    for (const y of rowYs) {
      const widths = new Set(iso.filter((b) => b.y === y).map((b) => b.w))
      expect(widths.size).toBe(1)
    }
    const firstRow = iso.filter((b) => b.y === rowYs[0]).sort((a, b) => a.x - b.x)
    for (let i = 1; i < firstRow.length; i += 1) {
      expect(firstRow[i]!.x - firstRow[i - 1]!.x).toBeCloseTo(firstRow[0]!.w + 10, 5)
    }
    // Work entries with decision/note kinds come before companion verbatim in the tray order.
    expect(first.boxes.get('i2')!.y <= first.boxes.get('i3')!.y).toBe(true)
  })

  it('treats nodes that lose all visible edges as isolated and applies drag offsets without changing the viewBox', () => {
    const nodes = makeNodes()
    const noEdges = layoutAtlas({ nodes, edges: [], mode: 'global' })
    expect(noEdges.clusterCount).toBe(0)
    expect(noEdges.isolatedCount).toBe(nodes.length)
    expect(noEdges.dividerY).toBeNull()
    expect(noEdges.isolatedHeadingY).not.toBeNull()
    for (const box of noEdges.boxes.values()) expect(box.zone).toBe('isolated')

    const base = layoutAtlas({ nodes, edges: EDGES, mode: 'global' })
    const shifted = layoutAtlas({
      nodes,
      edges: EDGES,
      mode: 'global',
      offsets: { a1: { x: 18, y: -9 } },
    })
    const baseA1 = base.boxes.get('a1')!
    const shiftedA1 = shifted.boxes.get('a1')!
    expect(shiftedA1.x - baseA1.x).toBeCloseTo(18, 5)
    expect(shiftedA1.y - baseA1.y).toBeCloseTo(-9, 5)
    expect(shifted.viewBox).toEqual(base.viewBox)
    // Other nodes stay put.
    expect(shifted.boxes.get('b1')).toEqual(base.boxes.get('b1'))
  })

  it('places the local ego focus at the canvas centre with neighbours on clean orbit rings', () => {
    const nodes: AtlasGlyphNode[] = [
      { id: 'hub', label: '聚焦中心记忆：很长很长的一个标题', kind: 'note', track: 'work', degree: 3 },
      { id: 'n1', label: '一跳邻居甲', kind: 'decision', track: 'work', degree: 1 },
      { id: 'n2', label: '一跳邻居乙', kind: 'habit', track: 'work', degree: 1 },
      { id: 'n3', label: '二跳邻居', kind: 'note', track: 'work', degree: 1 },
    ]
    const edges: AtlasGlyphEdge[] = [
      { id: 'l1', source: 'hub', target: 'n1', kind: 'inferred' },
      { id: 'l2', source: 'hub', target: 'n2', kind: 'supersedes' },
      { id: 'l3', source: 'n1', target: 'n3', kind: 'inferred' },
    ]
    const hops = new Map<string, number>([
      ['hub', 0],
      ['n1', 1],
      ['n2', 1],
      ['n3', 2],
    ])
    const result = layoutAtlas({ nodes, edges, mode: 'local', focusId: 'hub', localHops: hops })
    expect(result.boxes.size).toBe(4)
    expect(result.orbitRadii).toHaveLength(2)
    expect(result.focusCenter).toEqual({ x: result.viewBox.width / 2, y: result.viewBox.height / 2 })
    const hub = result.boxes.get('hub')!
    expect(hub.hub).toBe(true)
    expect(hub.hop).toBe(0)
    expect(hub.x).toBe(result.viewBox.width / 2)
    expect(hub.y).toBe(result.viewBox.height / 2)
    for (const id of ['n1', 'n2']) {
      const b = result.boxes.get(id)!
      expect(b.hop).toBe(1)
      expect(Math.hypot(b.x - hub.x, b.y - hub.y)).toBeCloseTo(result.orbitRadii[0]!, 5)
      expect(b.zone).toBe('local')
    }
    const far = result.boxes.get('n3')!
    expect(far.hop).toBe(2)
    expect(Math.hypot(far.x - hub.x, far.y - hub.y)).toBeCloseTo(result.orbitRadii[1]!, 5)
    const boxes = [...result.boxes.values()]
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(intersects(boxes[i]!, boxes[j]!)).toBe(false)
      }
    }
  })

  it('anchors edge curves on pill borders, bows deterministically, and truncates labels by estimated width', () => {
    const from = { x: 100, y: 100, w: 160, h: 32 }
    const to = { x: 300, y: 100, w: 160, h: 32 }
    const curve = atlasEdgeCurve(from, to, 'edge-1', 'inferred')
    expect(curve.sx).toBeGreaterThan(180)
    expect(curve.ex).toBeLessThan(220)
    expect(curve.ex).toBeGreaterThan(curve.sx)
    expect(curve.sy).toBe(100)
    expect(curve.ey).toBe(100)
    expect(curve.d).toBe(atlasEdgeCurve(from, to, 'edge-1', 'inferred').d)
    expect(curve.d).toMatch(/^M [\d.-]+ [\d.-]+ Q [\d.-]+ [\d.-]+, [\d.-]+ [\d.-]+$/)
    const opposite = atlasEdgeCurve(to, from, 'edge-1', 'inferred')
    expect(opposite.d).not.toBe(curve.d)

    const long = '这是一个非常非常非常长的记忆标题用来测试卡片截断'
    const truncated = truncatePillLabel(long, 80)
    expect(truncated.endsWith('…')).toBe(true)
    expect(estimatePillTextWidth(truncated)).toBeLessThanOrEqual(80.1)
    expect(truncated.length).toBeLessThan(long.length)
    expect(truncatePillLabel('  短标题  ')).toBe('短标题')
    expect(truncatePillLabel('   ')).toBe('（无标题）')

    const empty = layoutAtlas({ nodes: [], edges: [], mode: 'global' })
    expect(empty.boxes.size).toBe(0)
    expect(empty.orderedIds).toEqual([])
  })
})
