/**
 * Pure geometry tests for «03 图谱» Classic Force-Cloud Graph (`src/ui/atlas-geometry.ts`):
 *  - deterministic force-directed cloud with zero overlaps across realistic live-scale data (62 nodes / 6 pairs / 48 isolated)
 *  - 3-tier memory hierarchy classification (`top` / `mid` / `base`) & radius scaling
 *  - local ego rings, drag offset stability, circular-rim curve anchors, label truncation
 */

import { describe, expect, it } from 'vitest'
import {
  atlasEdgeCurve,
  dotRadiusForNode,
  estimatePillTextWidth,
  layoutAtlas,
  memoryVisualLayer,
  truncatePillLabel,
  type AtlasGlyphEdge,
  type AtlasGlyphNode,
} from '../src/ui/atlas-geometry.js'

function makeRealisticLiveScaleFixture(): { nodes: AtlasGlyphNode[]; edges: AtlasGlyphEdge[] } {
  const nodes: AtlasGlyphNode[] = [
    // 6 connected pairs/triplets (14 connected nodes matching real vault sparsity)
    { id: 'c1a', label: '群首规律：先把边界写清再动手', kind: 'habit', track: 'work', degree: 3, pinned: true, dateStamp: '20261220' },
    { id: 'c1b', label: '拍板决定一', kind: 'decision', track: 'work', degree: 1, dateStamp: '20261219' },
    { id: 'c1c', label: '第一现场原话一', kind: 'verbatim', track: 'work', degree: 1, dateStamp: '20261218' },
    { id: 'c2a', label: '陪伴织线核心', kind: 'motif', track: 'companion', degree: 2, dateStamp: '20261218' },
    { id: 'c2b', label: '陪伴手记甲', kind: 'note', track: 'companion', degree: 1, dateStamp: '20261217' },
    { id: 'c2c', label: '陪伴原话乙', kind: 'verbatim', track: 'companion', degree: 1, dateStamp: '20261216' },
    { id: 'c3a', label: '翻案新决定', kind: 'decision', track: 'work', degree: 1, dateStamp: '20261216' },
    { id: 'c3b', label: '旧版手记', kind: 'note', track: 'work', degree: 1, dateStamp: '20261215' },
    { id: 'c4a', label: '成对甲', kind: 'note', track: 'work', degree: 1, dateStamp: '20261215' },
    { id: 'c4b', label: '成对乙', kind: 'verbatim', track: 'work', degree: 1, dateStamp: '20261214' },
    { id: 'c5a', label: '成对丙', kind: 'note', track: 'companion', degree: 1, dateStamp: '20261214' },
    { id: 'c5b', label: '成对丁', kind: 'verbatim', track: 'companion', degree: 1, dateStamp: '20261213' },
    { id: 'c6a', label: '成对戊', kind: 'decision', track: 'work', degree: 1, dateStamp: '20261213' },
    { id: 'c6b', label: '成对己', kind: 'note', track: 'work', degree: 1, dateStamp: '20261212' },
  ]
  const edges: AtlasGlyphEdge[] = [
    { id: 'e1', source: 'c1a', target: 'c1b', kind: 'digested' },
    { id: 'e2', source: 'c1a', target: 'c1c', kind: 'inferred' },
    { id: 'e3', source: 'c2a', target: 'c2b', kind: 'manual' },
    { id: 'e4', source: 'c2a', target: 'c2c', kind: 'inferred' },
    { id: 'e5', source: 'c3b', target: 'c3a', kind: 'supersedes' },
    { id: 'e6', source: 'c4a', target: 'c4b', kind: 'inferred' },
    { id: 'e7', source: 'c5a', target: 'c5b', kind: 'inferred' },
    { id: 'e8', source: 'c6a', target: 'c6b', kind: 'inferred' },
  ]
  // 48 isolated memories across all 3 layers & 2 tracks (total 62 nodes)
  const kinds = ['note', 'verbatim', 'decision', 'habit', 'motif'] as const
  for (let i = 0; i < 48; i += 1) {
    nodes.push({
      id: `iso-${String(i).padStart(2, '0')}`,
      label: `独立记忆条目 ${String(i + 1)}`,
      kind: kinds[i % kinds.length]!,
      track: i % 2 === 0 ? 'work' : 'companion',
      degree: 0,
      dateStamp: `202612${String(10 + (i % 12)).padStart(2, '0')}`,
    })
  }
  return { nodes, edges }
}

function intersects(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.01 &&
    Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 0.01
  )
}

describe('atlas geometry (classic force-cloud & 3-tier memory hierarchy)', () => {
  it('lays out a realistic 62-node / 48-isolated vault deterministically with zero overlaps and 3-tier hierarchy', () => {
    const { nodes, edges } = makeRealisticLiveScaleFixture()
    const first = layoutAtlas({ nodes, edges, mode: 'global' })
    const second = layoutAtlas({ nodes, edges, mode: 'global' })
    expect(first.boxes.size).toBe(62)
    expect(first.orderedIds.length).toBe(62)
    expect([...first.boxes.values()]).toEqual([...second.boxes.values()])
    expect(first.orderedIds).toEqual(second.orderedIds)
    expect(first.viewBox).toEqual(second.viewBox)
    expect(first.clusterCount).toBe(6)
    expect(first.isolatedCount).toBe(48)

    // Sleek widescreen aspect ratio (not an awkwardly tall empty box)
    expect(first.viewBox.width).toBeGreaterThan(first.viewBox.height)

    const boxes = [...first.boxes.values()]
    for (const box of boxes) {
      expect(box.x - box.w / 2).toBeGreaterThanOrEqual(0)
      expect(box.y - box.h / 2).toBeGreaterThanOrEqual(0)
      expect(box.x + box.w / 2).toBeLessThanOrEqual(first.viewBox.width)
      expect(box.y + box.h / 2).toBeLessThanOrEqual(first.viewBox.height)
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(intersects(boxes[i]!, boxes[j]!)).toBe(false)
      }
    }

    // 3-tier hierarchy classification and radius progression: top > mid > base
    expect(memoryVisualLayer({ kind: 'habit' })).toBe('top')
    expect(memoryVisualLayer({ kind: 'motif' })).toBe('top')
    expect(memoryVisualLayer({ kind: 'note', pinned: true })).toBe('top')
    expect(memoryVisualLayer({ kind: 'decision' })).toBe('mid')
    expect(memoryVisualLayer({ kind: 'note' })).toBe('mid')
    expect(memoryVisualLayer({ kind: 'verbatim' })).toBe('base')
    expect(dotRadiusForNode('top', false, false)).toBeGreaterThan(dotRadiusForNode('mid', false, false))
    expect(dotRadiusForNode('mid', false, false)).toBeGreaterThan(dotRadiusForNode('base', false, false))

    expect(first.boxes.get('c1a')?.hub).toBe(true)
    expect(first.boxes.get('c1a')?.layer).toBe('top')
    expect(first.boxes.get('c1b')?.layer).toBe('mid')
    expect(first.boxes.get('c1c')?.layer).toBe('base')

    // Paint order puts isolated nodes before connected clusters so connected nodes/labels sit cleanly on top
    const firstClusterOrder = first.orderedIds.findIndex((id) => first.boxes.get(id)?.zone === 'cluster')
    const lastIsoOrder = first.orderedIds.map((id) => first.boxes.get(id)?.zone).lastIndexOf('isolated')
    expect(lastIsoOrder).toBeLessThan(firstClusterOrder)
  })

  it('handles all-isolated graphs cleanly and applies drag offsets without shifting viewBox', () => {
    const { nodes, edges } = makeRealisticLiveScaleFixture()
    const noEdges = layoutAtlas({ nodes: nodes.slice(0, 20), edges: [], mode: 'global' })
    expect(noEdges.clusterCount).toBe(0)
    expect(noEdges.isolatedCount).toBe(20)
    const boxes = [...noEdges.boxes.values()]
    for (const box of boxes) expect(box.zone).toBe('isolated')
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(intersects(boxes[i]!, boxes[j]!)).toBe(false)
      }
    }

    const base = layoutAtlas({ nodes, edges, mode: 'global' })
    const shifted = layoutAtlas({
      nodes,
      edges,
      mode: 'global',
      offsets: { c1a: { x: 18, y: -9 } },
    })
    const baseC1 = base.boxes.get('c1a')!
    const shiftedC1 = shifted.boxes.get('c1a')!
    expect(shiftedC1.x - baseC1.x).toBeCloseTo(18, 5)
    expect(shiftedC1.y - baseC1.y).toBeCloseTo(-9, 5)
    expect(shifted.viewBox).toEqual(base.viewBox)
    expect(shifted.boxes.get('c2a')).toEqual(base.boxes.get('c2a'))
  })

  it('places the local ego focus at the canvas centre with neighbours on clean orbit rings', () => {
    const nodes: AtlasGlyphNode[] = [
      { id: 'hub', label: '聚焦中心记忆：很长很长的一个标题', kind: 'habit', track: 'work', degree: 3 },
      { id: 'n1', label: '一跳邻居甲', kind: 'decision', track: 'work', degree: 1 },
      { id: 'n2', label: '一跳邻居乙', kind: 'note', track: 'work', degree: 1 },
      { id: 'n3', label: '二跳邻居', kind: 'verbatim', track: 'work', degree: 1 },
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

  it('anchors edge curves on circular dot rims, bows deterministically, and truncates labels cleanly', () => {
    const from = { x: 100, y: 100, w: 32, h: 32, r: 10 }
    const to = { x: 300, y: 100, w: 28, h: 28, r: 7 }
    const curve = atlasEdgeCurve(from, to, 'edge-1', 'digested')
    expect(curve.sx).toBeCloseTo(112, 4)
    expect(curve.ex).toBeCloseTo(290, 4)
    expect(curve.ex).toBeGreaterThan(curve.sx)
    expect(curve.sy).toBe(100)
    expect(curve.ey).toBe(100)
    expect(curve.d).toBe(atlasEdgeCurve(from, to, 'edge-1', 'digested').d)
    expect(curve.d).toMatch(/^M [\d.-]+ [\d.-]+ Q [\d.-]+ [\d.-]+, [\d.-]+ [\d.-]+$/)
    const opposite = atlasEdgeCurve(to, from, 'edge-1', 'digested')
    expect(opposite.d).not.toBe(curve.d)

    const long = '这是一个非常非常非常长的记忆标题用来测试图谱标签截断'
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
