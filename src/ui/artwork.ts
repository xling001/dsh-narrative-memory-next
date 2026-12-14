/**
 * Bespoke Classical Botanical Watermarks, Baroque Filigree Ornaments &
 * «Library of Babel» Session Book Cover Engravings (`src/ui/artwork.ts`).
 *
 * Pure inline SVG vector art (zero external URLs, zero double-encoding, crisp at any DPI):
 *  - 6 asymmetrical page-level botanical line-art watermarks (one distinct plant per view)
 *  - 6 deterministic gilded/cyanotype book-cover editions for «One Session, One Book»
 *  - Corner filigree & scalloped ticket-lace ornaments
 */

import './react-env.js'
import type { Child, VNode } from './react-env.js'

export type BotanicalSpecies = 'iris' | 'wisteria' | 'fern' | 'lily' | 'poppy' | 'olive'

export type BookEditionKey = 'celestial' | 'iris' | 'fern' | 'rose' | 'lyre' | 'fan'

export interface BookEditionMeta {
  readonly key: BookEditionKey
  readonly numeral: string
  readonly motifName: string
}

export const BOOK_EDITIONS: readonly BookEditionMeta[] = [
  { key: 'celestial', numeral: 'I', motifName: '星轨仪' },
  { key: 'iris', numeral: 'II', motifName: '鸢尾夜曲' },
  { key: 'fern', numeral: 'III', motifName: '山蕨蓝晒' },
  { key: 'rose', numeral: 'IV', motifName: '玫瑰花窗' },
  { key: 'lyre', numeral: 'V', motifName: '月桂竖琴' },
  { key: 'fan', numeral: 'VI', motifName: '午夜金扇' },
]

/** Deterministically maps a session ID to one of the 6 collector's book cover editions. */
export function pickBookEdition(seed: string): BookEditionMeta {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const idx = Math.abs(hash) % BOOK_EDITIONS.length
  return BOOK_EDITIONS[idx]!
}

/** Delicate Baroque corner filigree accent for classical editorial frames. */
export function FrameCorners(): VNode {
  const corner = (cls: string): VNode =>
    h(
      'svg',
      {
        className: `nm-corner ${cls}`,
        width: 24,
        height: 24,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 0.9,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2 18 L2 2 L18 2' }),
      h('path', { d: 'M5.5 13 C5.5 7.5, 7.5 5.5, 13 5.5', opacity: 0.7 }),
      h('path', { d: 'M2 9 C4.5 9, 6.2 7.2, 6.5 5', opacity: 0.55 }),
      h('path', { d: 'M9 2 C9 4.5, 7.2 6.2, 5 6.5', opacity: 0.55 }),
      h('circle', { cx: 4.6, cy: 4.6, r: 1.15, fill: 'currentColor', stroke: 'none' }),
    )
  return h(
    'div',
    { className: 'nm-corners', 'aria-hidden': 'true' },
    corner('nm-c-tl'),
    corner('nm-c-tr'),
    corner('nm-c-bl'),
    corner('nm-c-br'),
  )
}

/** Fine engraved lace rule rendered along the top edge of Collector's Tickets. */
export function TicketLaceRule(): VNode {
  return h(
    'svg',
    {
      className: 'nm-ticket-lace',
      viewBox: '0 0 280 12',
      preserveAspectRatio: 'none',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 0.85,
      'aria-hidden': 'true',
    },
    h('path', { d: 'M0 9.5 Q7 3 14 9.5 T28 9.5 T42 9.5 T56 9.5 T70 9.5 T84 9.5 T98 9.5 T112 9.5 T126 9.5 T140 9.5 T154 9.5 T168 9.5 T182 9.5 T196 9.5 T210 9.5 T224 9.5 T238 9.5 T252 9.5 T266 9.5 T280 9.5', opacity: 0.6 }),
    h('line', { x1: 0, y1: 2, x2: 280, y2: 2, opacity: 0.35 }),
    h('circle', { cx: 140, cy: 5.5, r: 1.6, fill: 'currentColor', stroke: 'none' }),
    h('circle', { cx: 126, cy: 5.5, r: 0.9, fill: 'currentColor', stroke: 'none', opacity: 0.7 }),
    h('circle', { cx: 154, cy: 5.5, r: 0.9, fill: 'currentColor', stroke: 'none', opacity: 0.7 }),
  )
}

/**
 * Large asymmetrical botanical background watermark — one unique engraved specimen
 * per page, sweeping diagonally across quiet negative space without ever competing
 * with foreground prose.
 */
export function PageBotanicalWatermark(props: { species: BotanicalSpecies; compact?: boolean }): VNode {
  const s = props.species
  let artwork: Child[]
  let placement = 'nm-wm-bl'

  if (s === 'iris') {
    // 01 Workspaces / Library — Grand Iris sweeping diagonally from bottom-left
    placement = 'nm-wm-bl'
    artwork = [
      // Long sweeping sword leaves with central veins
      h('path', { d: 'M24 414 C56 320, 108 242, 224 148', strokeWidth: 1.35 }),
      h('path', { d: 'M40 416 C86 354, 152 296, 286 244', strokeWidth: 1.15 }),
      h('path', { d: 'M16 402 C36 300, 62 214, 128 118 C114 206, 86 296, 48 412', strokeWidth: 0.95, opacity: 0.75 }),
      h('path', { d: 'M52 416 C118 366, 198 334, 318 314 C236 354, 156 382, 84 416', strokeWidth: 0.95, opacity: 0.7 }),
      h('path', { d: 'M72 340 C128 288, 184 252, 256 226', strokeWidth: 0.65, opacity: 0.55 }),
      // Grand upper iris blossom (standards & falls)
      h('path', { d: 'M224 148 C206 112, 214 68, 246 50 C272 68, 274 108, 244 138', strokeWidth: 1.2 }),
      h('path', { d: 'M234 142 C258 102, 296 74, 330 82 C332 116, 296 146, 246 152', strokeWidth: 1.15 }),
      h('path', { d: 'M222 146 C182 128, 146 138, 134 166 C164 186, 200 176, 228 156', strokeWidth: 1.15 }),
      h('path', { d: 'M232 156 C256 172, 290 198, 280 232 C250 234, 226 202, 224 162', strokeWidth: 1.2 }),
      h('path', { d: 'M224 156 C198 188, 174 226, 196 254 C222 246, 232 204, 232 162', strokeWidth: 1.1, opacity: 0.85 }),
      // Petal vein detail & gilded stamen dots
      h('path', { d: 'M238 136 C244 106, 248 84, 248 64', strokeWidth: 0.65, opacity: 0.6 }),
      h('path', { d: 'M244 144 C272 126, 294 112, 314 96', strokeWidth: 0.65, opacity: 0.6 }),
      h('path', { d: 'M232 162 C248 184, 260 202, 268 220', strokeWidth: 0.65, opacity: 0.6 }),
      // Secondary side iris bud
      h('path', { d: 'M126 266 C148 210, 166 170, 170 112', strokeWidth: 1.0, opacity: 0.8 }),
      h('path', { d: 'M170 112 C154 88, 158 58, 178 44 C194 64, 190 92, 174 112', strokeWidth: 1.05, opacity: 0.85 }),
      h('path', { d: 'M162 108 C148 98, 146 80, 158 70', strokeWidth: 0.8, opacity: 0.65 }),
      h('circle', { cx: 234, cy: 148, r: 2.6, fill: 'currentColor', stroke: 'none', opacity: 0.75 }),
      h('circle', { cx: 288, cy: 56, r: 1.6, fill: 'currentColor', stroke: 'none', opacity: 0.55 }),
      h('circle', { cx: 344, cy: 132, r: 1.3, fill: 'currentColor', stroke: 'none', opacity: 0.5 }),
    ]
  } else if (s === 'wisteria') {
    // 02 Vault — Cascading Wisteria Arch Vine from top-right
    placement = 'nm-wm-tr'
    artwork = [
      // Sweeping woody overhead vine & tendrils
      h('path', { d: 'M416 26 C332 16, 240 40, 154 96 C106 128, 72 168, 42 218', strokeWidth: 1.4 }),
      h('path', { d: 'M416 42 C346 42, 272 68, 210 112', strokeWidth: 0.95, opacity: 0.65 }),
      h('path', { d: 'M154 96 C132 76, 114 82, 118 98 C122 112, 140 108, 144 96', strokeWidth: 0.8, opacity: 0.6 }),
      // Three cascading wisteria racemes (blossom clusters)
      ...[
        { x: 346, y: 40, len: 220, count: 9 },
        { x: 266, y: 62, len: 185, count: 8 },
        { x: 186, y: 98, len: 150, count: 6 },
      ].flatMap((c, ci) => {
        const items: Child[] = [
          h('path', {
            key: `st-${String(ci)}`,
            d: `M${String(c.x)} ${String(c.y)} Q${String(c.x - 6)} ${String(c.y + c.len * 0.5)} ${String(c.x + 4)} ${String(c.y + c.len)}`,
            strokeWidth: 0.85,
            opacity: 0.7,
          }),
        ]
        for (let i = 0; i < c.count; i += 1) {
          const t = (i + 0.5) / c.count
          const py = c.y + t * c.len
          const spread = (1 - t * 0.65) * 24
          const px = c.x + (i % 2 === 0 ? -spread * 0.45 : spread * 0.45)
          const r = (1 - t * 0.55) * 11 + 4
          items.push(
            h('path', {
              key: `p-${String(ci)}-${String(i)}`,
              d: `M${String(c.x)} ${String(py - 4)} C${String(px - r)} ${String(py - 2)}, ${String(px - r * 0.8)} ${String(py + r)}, ${String(px)} ${String(py + r * 1.15)} C${String(px + r * 0.8)} ${String(py + r)}, ${String(px + r * 0.5)} ${String(py - 2)}, ${String(c.x)} ${String(py - 4)}`,
              strokeWidth: 0.85,
              opacity: 0.85 - t * 0.3,
            }),
          )
        }
        return items
      }),
      // Pinnate side leaflets
      h('path', { d: 'M304 42 C286 16, 254 12, 232 22 C254 34, 282 40, 304 42', strokeWidth: 0.9, opacity: 0.7 }),
      h('path', { d: 'M222 72 C200 44, 168 38, 146 52 C170 66, 198 72, 222 72', strokeWidth: 0.9, opacity: 0.65 }),
      h('path', { d: 'M378 88 C398 112, 408 144, 398 176 C382 152, 376 118, 378 88', strokeWidth: 0.9, opacity: 0.65 }),
    ]
  } else if (s === 'fern') {
    // 03 Horizon — Sweeping Woodland Fern Fronds & Celestial Crescent Arc
    placement = 'nm-wm-bl'
    const buildFrond = (key: string, sx: number, sy: number, ex: number, ey: number, cx: number, cy: number, pairs: number): Child[] => {
      const nodes: Child[] = [
        h('path', { key: `${key}-stem`, d: `M${String(sx)} ${String(sy)} Q${String(cx)} ${String(cy)} ${String(ex)} ${String(ey)}`, strokeWidth: 1.25 }),
      ]
      for (let i = 1; i <= pairs; i += 1) {
        const t = i / (pairs + 1)
        const mt = 1 - t
        const x = mt * mt * sx + 2 * mt * t * cx + t * t * ex
        const y = mt * mt * sy + 2 * mt * t * cy + t * t * ey
        const tx = 2 * mt * (cx - sx) + 2 * t * (ex - cx)
        const ty = 2 * mt * (cy - sy) + 2 * t * (ey - cy)
        const len = Math.hypot(tx, ty) || 1
        const nx = -ty / len
        const ny = tx / len
        const leafLen = Math.sin(t * Math.PI) * 44 + 8
        const lx1 = x + nx * leafLen + (tx / len) * (leafLen * 0.35)
        const ly1 = y + ny * leafLen + (ty / len) * (leafLen * 0.35)
        const lx2 = x - nx * leafLen + (tx / len) * (leafLen * 0.35)
        const ly2 = y - ny * leafLen + (ty / len) * (leafLen * 0.35)
        nodes.push(
          h('path', { key: `${key}-l-${String(i)}`, d: `M${String(x)} ${String(y)} Q${String((x + lx1) / 2 + ny * 4)} ${String((y + ly1) / 2 - nx * 4)} ${String(lx1)} ${String(ly1)}`, strokeWidth: 0.95, opacity: 0.85 }),
          h('path', { key: `${key}-r-${String(i)}`, d: `M${String(x)} ${String(y)} Q${String((x + lx2) / 2 - ny * 4)} ${String((y + ly2) / 2 + nx * 4)} ${String(lx2)} ${String(ly2)}`, strokeWidth: 0.95, opacity: 0.8 }),
        )
      }
      return nodes
    }
    artwork = [
      // Delicate celestial astrolabe arc in upper distance
      h('circle', { cx: 296, cy: 118, r: 74, strokeDasharray: '3 5', strokeWidth: 0.75, opacity: 0.45 }),
      h('circle', { cx: 296, cy: 118, r: 52, strokeWidth: 0.65, opacity: 0.35 }),
      h('path', { d: 'M306 90 A28 28 0 1 0 306 146 A21 21 0 1 1 306 90 Z', strokeWidth: 1.05, opacity: 0.65 }),
      ...buildFrond('f1', 26, 412, 260, 88, 92, 224, 13),
      ...buildFrond('f2', 42, 416, 356, 204, 166, 304, 11),
      ...buildFrond('f3', 14, 396, 134, 126, 36, 250, 9),
    ]
  } else if (s === 'lily') {
    // 04 Us — Lily of the Valley twin arched stems & protective leaves
    placement = 'nm-wm-bl'
    artwork = [
      // Broad protective lily leaves with parallel veins
      h('path', { d: 'M30 416 C28 296, 74 186, 152 104 C138 214, 108 320, 62 416', strokeWidth: 1.25 }),
      h('path', { d: 'M46 412 C56 310, 92 214, 146 122', strokeWidth: 0.65, opacity: 0.55 }),
      h('path', { d: 'M68 416 C124 342, 212 276, 336 254 C264 316, 178 370, 96 416', strokeWidth: 1.15, opacity: 0.85 }),
      h('path', { d: 'M84 410 C150 356, 222 308, 314 268', strokeWidth: 0.65, opacity: 0.5 }),
      // Twin arching flower stems
      h('path', { d: 'M54 414 C96 290, 158 176, 266 112 C298 94, 332 94, 358 112', strokeWidth: 1.2 }),
      h('path', { d: 'M66 416 C124 318, 198 228, 304 184 C332 172, 358 176, 378 194', strokeWidth: 1.0, opacity: 0.8 }),
      // Hanging bell blossoms along stem 1 & 2
      ...[
        { x: 186, y: 170, s: 1.05 },
        { x: 222, y: 140, s: 1.0 },
        { x: 262, y: 116, s: 0.95 },
        { x: 304, y: 102, s: 0.88 },
        { x: 344, y: 106, s: 0.78 },
        { x: 244, y: 214, s: 0.95 },
        { x: 288, y: 192, s: 0.9 },
        { x: 332, y: 180, s: 0.82 },
        { x: 368, y: 188, s: 0.72 },
      ].flatMap((b, i) => [
        h('path', { key: `lk-${String(i)}`, d: `M${String(b.x)} ${String(b.y)} C${String(b.x + 2)} ${String(b.y + 10)}, ${String(b.x + 1)} ${String(b.y + 16)}, ${String(b.x - 1)} ${String(b.y + 20)}`, strokeWidth: 0.75, opacity: 0.75 }),
        h('path', {
          key: `lb-${String(i)}`,
          d: `M${String(b.x - 1)} ${String(b.y + 18)} C${String(b.x - 13 * b.s)} ${String(b.y + 22 * b.s)}, ${String(b.x - 14 * b.s)} ${String(b.y + 38 * b.s)}, ${String(b.x - 7 * b.s)} ${String(b.y + 42 * b.s)} Q${String(b.x - 1)} ${String(b.y + 37 * b.s)} ${String(b.x + 5 * b.s)} ${String(b.y + 42 * b.s)} C${String(b.x + 12 * b.s)} ${String(b.y + 38 * b.s)}, ${String(b.x + 11 * b.s)} ${String(b.y + 22 * b.s)}, ${String(b.x - 1)} ${String(b.y + 18)}`,
          strokeWidth: 1.0,
        }),
        h('circle', { key: `ld-${String(i)}`, cx: b.x - 1, cy: b.y + 41 * b.s, r: 1.4, fill: 'currentColor', stroke: 'none', opacity: 0.65 }),
      ]),
    ]
  } else if (s === 'poppy') {
    // 05 Pen / Style — Wild Poppy & Quill-like Pinnate Leaves from bottom-right
    placement = 'nm-wm-br'
    artwork = [
      // Graceful curved stems rising from bottom-right toward top-left
      h('path', { d: 'M382 416 C356 320, 304 236, 212 146', strokeWidth: 1.3 }),
      h('path', { d: 'M366 416 C300 342, 232 288, 126 238', strokeWidth: 1.1, opacity: 0.85 }),
      h('path', { d: 'M396 414 C382 328, 364 252, 322 178 C314 162, 298 158, 292 172', strokeWidth: 0.95, opacity: 0.75 }),
      // Grand ruffled open poppy blossom
      h('path', { d: 'M212 146 C176 110, 186 58, 230 56 C264 56, 280 96, 246 134', strokeWidth: 1.2 }),
      h('path', { d: 'M212 146 C164 134, 126 156, 134 196 C144 226, 190 218, 216 168', strokeWidth: 1.2 }),
      h('path', { d: 'M222 150 C252 176, 298 172, 306 134 C310 104, 278 88, 244 128', strokeWidth: 1.15 }),
      h('path', { d: 'M218 154 C202 198, 224 236, 260 226 C284 218, 282 176, 238 154', strokeWidth: 1.1, opacity: 0.85 }),
      // Radiant poppy center seed-pod & stamens
      h('circle', { cx: 218, cy: 146, r: 10, strokeWidth: 1.0 }),
      h('circle', { cx: 218, cy: 146, r: 4.5, strokeWidth: 0.75, opacity: 0.7 }),
      ...[0, 40, 80, 120, 160, 200, 240, 280, 320].map((deg) => {
        const rad = (deg * Math.PI) / 180
        const x1 = 218 + Math.cos(rad) * 11
        const y1 = 146 + Math.sin(rad) * 11
        const x2 = 218 + Math.cos(rad) * 24
        const y2 = 146 + Math.sin(rad) * 24
        return h('path', { key: `st-${String(deg)}`, d: `M${String(x1)} ${String(y1)} L${String(x2)} ${String(y2)}`, strokeWidth: 0.7, opacity: 0.65 })
      }),
      // Side profile poppy blossom
      h('path', { d: 'M126 238 C90 212, 86 174, 118 168 C142 164, 152 198, 134 228', strokeWidth: 1.1 }),
      h('path', { d: 'M126 238 C86 244, 68 272, 92 292 C114 306, 140 280, 132 246', strokeWidth: 1.05, opacity: 0.85 }),
      // Nodding bud
      h('path', { d: 'M292 172 C280 186, 284 206, 298 210 C310 204, 308 184, 292 172', strokeWidth: 1.0, opacity: 0.8 }),
      // Delicate deeply lobed leaves
      h('path', { d: 'M338 338 C294 318, 258 326, 226 352 C264 358, 302 356, 338 338', strokeWidth: 0.9, opacity: 0.7 }),
      h('path', { d: 'M364 368 C326 376, 294 390, 266 410 C306 404, 340 392, 364 368', strokeWidth: 0.85, opacity: 0.6 }),
    ]
  } else {
    // Right Sidebar Session Folio — Quiet Sweeping Olive Sprig from bottom-left
    placement = 'nm-wm-bl'
    artwork = [
      h('path', { d: 'M18 416 C64 338, 132 254, 232 168 C272 134, 314 106, 364 82', strokeWidth: 1.3 }),
      h('path', { d: 'M126 266 C144 210, 174 162, 224 114', strokeWidth: 1.0, opacity: 0.8 }),
      h('path', { d: 'M186 210 C236 202, 286 206, 338 224', strokeWidth: 0.95, opacity: 0.75 }),
      // Pairs of olive leaves with midribs
      ...[
        { x: 88, y: 318, a: -65, l: 42 },
        { x: 96, y: 310, a: 12, l: 40 },
        { x: 152, y: 244, a: -72, l: 44 },
        { x: 162, y: 236, a: 6, l: 42 },
        { x: 214, y: 184, a: -66, l: 40 },
        { x: 224, y: 176, a: 10, l: 38 },
        { x: 278, y: 132, a: -58, l: 36 },
        { x: 290, y: 126, a: 16, l: 34 },
        { x: 336, y: 96, a: -42, l: 30 },
        { x: 180, y: 164, a: -82, l: 34 },
        { x: 254, y: 204, a: -24, l: 34 },
        { x: 288, y: 212, a: 32, l: 32 },
      ].flatMap((lf, i) => {
        const rad = (lf.a * Math.PI) / 180
        const ex = lf.x + Math.cos(rad) * lf.l
        const ey = lf.y + Math.sin(rad) * lf.l
        const mx = (lf.x + ex) / 2
        const my = (lf.y + ey) / 2
        const nx = -Math.sin(rad) * (lf.l * 0.24)
        const ny = Math.cos(rad) * (lf.l * 0.24)
        return [
          h('path', {
            key: `ol-${String(i)}`,
            d: `M${String(lf.x)} ${String(lf.y)} Q${String(mx + nx)} ${String(my + ny)} ${String(ex)} ${String(ey)} Q${String(mx - nx)} ${String(my - ny)} ${String(lf.x)} ${String(lf.y)}`,
            strokeWidth: 0.95,
          }),
          h('path', { key: `ov-${String(i)}`, d: `M${String(lf.x)} ${String(lf.y)} L${String(ex)} ${String(ey)}`, strokeWidth: 0.55, opacity: 0.5 }),
        ]
      }),
      // Three delicate olives
      h('ellipse', { cx: 146, cy: 274, rx: 5.5, ry: 8, transform: 'rotate(-24 146 274)', strokeWidth: 1.0 }),
      h('ellipse', { cx: 242, cy: 196, rx: 5, ry: 7.5, transform: 'rotate(18 242 196)', strokeWidth: 1.0 }),
      h('ellipse', { cx: 202, cy: 142, rx: 4.5, ry: 6.5, transform: 'rotate(-16 202 142)', strokeWidth: 0.95 }),
    ]
  }

  return h(
    'svg',
    {
      className: `nm-watermark ${placement} ${props.compact ? 'nm-wm-compact' : ''}`,
      viewBox: '0 0 420 420',
      fill: 'none',
      stroke: 'currentColor',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    ...artwork,
  )
}

/** Central fine-line engraving plate rendered inside a Session Book Cover medallion. */
export function BookCoverEngraving(props: { edition: BookEditionKey }): VNode {
  const e = props.edition
  let art: Child[]
  if (e === 'celestial') {
    art = [
      h('circle', { cx: 50, cy: 48, r: 30, strokeWidth: 0.9 }),
      h('circle', { cx: 50, cy: 48, r: 22, strokeDasharray: '2 3', strokeWidth: 0.75, opacity: 0.75 }),
      h('ellipse', { cx: 50, cy: 48, rx: 32, ry: 11, transform: 'rotate(-22 50 48)', strokeWidth: 0.85 }),
      h('ellipse', { cx: 50, cy: 48, rx: 32, ry: 11, transform: 'rotate(26 50 48)', strokeWidth: 0.7, opacity: 0.65 }),
      h('path', { d: 'M53 38 A10 10 0 1 0 53 58 A7.5 7.5 0 1 1 53 38 Z', strokeWidth: 1.05 }),
      h('path', { d: 'M50 11 L50 18 M50 78 L50 85 M13 48 L20 48 M80 48 L87 48', strokeWidth: 0.8 }),
      h('circle', { cx: 74, cy: 26, r: 1.6, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 26, cy: 68, r: 1.2, fill: 'currentColor', stroke: 'none', opacity: 0.75 }),
    ]
  } else if (e === 'iris') {
    art = [
      h('path', { d: 'M50 84 C50 66, 50 54, 50 38', strokeWidth: 1.15 }),
      h('path', { d: 'M50 82 C36 68, 28 54, 24 34', strokeWidth: 0.9, opacity: 0.75 }),
      h('path', { d: 'M50 82 C64 68, 72 54, 76 34', strokeWidth: 0.9, opacity: 0.75 }),
      h('path', { d: 'M50 38 C38 26, 40 12, 50 10 C60 12, 62 26, 50 38', strokeWidth: 1.1 }),
      h('path', { d: 'M48 40 C30 30, 18 38, 22 52 C32 58, 42 50, 48 42', strokeWidth: 1.05 }),
      h('path', { d: 'M52 40 C70 30, 82 38, 78 52 C68 58, 58 50, 52 42', strokeWidth: 1.05 }),
      h('path', { d: 'M50 44 C40 56, 42 68, 50 72 C58 68, 60 56, 50 44', strokeWidth: 1.0 }),
      h('circle', { cx: 50, cy: 40, r: 2.2, fill: 'currentColor', stroke: 'none' }),
    ]
  } else if (e === 'fern') {
    art = [
      h('circle', { cx: 64, cy: 30, r: 13, strokeWidth: 0.75, opacity: 0.5 }),
      h('path', { d: 'M32 86 C36 60, 48 36, 66 14', strokeWidth: 1.15 }),
      h('path', { d: 'M24 86 C26 66, 32 48, 42 28', strokeWidth: 0.95, opacity: 0.75 }),
      h('path', { d: 'M40 86 C52 70, 66 56, 80 44', strokeWidth: 0.95, opacity: 0.75 }),
      ...[
        [39, 68, 26, 62, 52, 70],
        [44, 56, 30, 48, 58, 58],
        [50, 44, 37, 36, 64, 46],
        [56, 32, 46, 25, 68, 34],
        [61, 22, 54, 17, 70, 24],
      ].flatMap(([x, y, x1, y1, x2, y2], i) => [
        h('path', { key: `fl-${String(i)}`, d: `M${String(x)} ${String(y)} L${String(x1)} ${String(y1)}`, strokeWidth: 0.9 }),
        h('path', { key: `fr-${String(i)}`, d: `M${String(x)} ${String(y)} L${String(x2)} ${String(y2)}`, strokeWidth: 0.9 }),
      ]),
    ]
  } else if (e === 'rose') {
    art = [
      h('circle', { cx: 50, cy: 48, r: 30, strokeWidth: 1.0 }),
      h('circle', { cx: 50, cy: 48, r: 24, strokeWidth: 0.7, opacity: 0.65 }),
      h('circle', { cx: 50, cy: 48, r: 7, strokeWidth: 0.9 }),
      ...[0, 45, 90, 135, 180, 225, 270, 315].map((deg) =>
        h('path', {
          key: `rp-${String(deg)}`,
          d: 'M50 41 C43 32, 45 21, 50 18 C55 21, 57 32, 50 41',
          transform: `rotate(${String(deg)} 50 48)`,
          strokeWidth: 0.9,
        }),
      ),
      h('circle', { cx: 50, cy: 48, r: 2.2, fill: 'currentColor', stroke: 'none' }),
    ]
  } else if (e === 'lyre') {
    art = [
      // Laurel wreath
      h('path', { d: 'M36 80 C16 68, 14 34, 34 18', strokeWidth: 1.0 }),
      h('path', { d: 'M64 80 C84 68, 86 34, 66 18', strokeWidth: 1.0 }),
      // Classical lyre arms & strings
      h('path', { d: 'M36 28 C30 44, 34 62, 50 68 C66 62, 70 44, 64 28', strokeWidth: 1.15 }),
      h('path', { d: 'M34 30 L66 30', strokeWidth: 1.1 }),
      h('path', { d: 'M43 30 L43 65 M50 30 L50 67 M57 30 L57 65', strokeWidth: 0.75, opacity: 0.8 }),
      h('path', { d: 'M42 74 L58 74', strokeWidth: 1.1 }),
      h('circle', { cx: 50, cy: 18, r: 2.0, fill: 'currentColor', stroke: 'none' }),
    ]
  } else {
    // Art Deco gilded midnight fan
    art = [
      h('path', { d: 'M14 70 A36 36 0 0 1 86 70 Z', strokeWidth: 1.05 }),
      h('path', { d: 'M24 70 A26 26 0 0 1 76 70', strokeWidth: 0.8, opacity: 0.7 }),
      h('path', { d: 'M36 70 A14 14 0 0 1 64 70', strokeWidth: 0.8, opacity: 0.8 }),
      ...[-75, -55, -35, -15, 0, 15, 35, 55, 75].map((deg) => {
        const rad = ((deg - 90) * Math.PI) / 180
        const x = 50 + Math.cos(rad) * 35
        const y = 70 + Math.sin(rad) * 35
        return h('line', { key: `fn-${String(deg)}`, x1: 50, y1: 70, x2: x, y2: y, strokeWidth: 0.75, opacity: 0.8 })
      }),
      h('circle', { cx: 50, cy: 20, r: 2, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 26, cy: 28, r: 1.2, fill: 'currentColor', stroke: 'none', opacity: 0.7 }),
      h('circle', { cx: 74, cy: 28, r: 1.2, fill: 'currentColor', stroke: 'none', opacity: 0.7 }),
    ]
  }

  return h(
    'svg',
    {
      className: 'nm-book-plate',
      viewBox: '0 0 100 96',
      fill: 'none',
      stroke: 'currentColor',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    ...art,
  )
}
