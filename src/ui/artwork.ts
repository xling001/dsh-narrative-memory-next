/**
 * Restrained Classical Ornaments & «One Session, One Book» Hardcover
 * Medallion Engravings (`src/ui/artwork.ts`).
 *
 * Pure inline SVG vector art (zero external URLs, zero page-bleeding overlays):
 *  - Subtle Baroque corner filigree for framed panels
 *  - 6 deterministic gilded/cyanotype book-cover medallion plates
 */

import './react-env.js'
import type { Child, VNode } from './react-env.js'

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
      h('path', { d: 'M36 80 C16 68, 14 34, 34 18', strokeWidth: 1.0 }),
      h('path', { d: 'M64 80 C84 68, 86 34, 66 18', strokeWidth: 1.0 }),
      h('path', { d: 'M36 28 C30 44, 34 62, 50 68 C66 62, 70 44, 64 28', strokeWidth: 1.15 }),
      h('path', { d: 'M34 30 L66 30', strokeWidth: 1.1 }),
      h('path', { d: 'M43 30 L43 65 M50 30 L50 67 M57 30 L57 65', strokeWidth: 0.75, opacity: 0.8 }),
      h('path', { d: 'M42 74 L58 74', strokeWidth: 1.1 }),
      h('circle', { cx: 50, cy: 18, r: 2.0, fill: 'currentColor', stroke: 'none' }),
    ]
  } else {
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
