/**
 * Classical Library Assets & Restrained Ornaments (`src/ui/artwork.ts`).
 *
 * Plan C hybrid offline asset registry (zero external network URLs):
 *  - 6 bespoke 19th-century gilded hardcover book covers (`assets/cover-*.jpg`)
 *  - 5 Public Domain Pierre-Joseph Redouté pressed-flower specimens (`assets/flora-*.png`)
 *  - 2 studio stationery props (`assets/prop-wax-seal.png`, `assets/prop-brass-key.png`)
 *  - Subtle Baroque corner filigree SVG for framed editorial panels
 */

import './react-env.js'
import type { VNode } from './react-env.js'

export type BookEditionKey = 'celestial' | 'iris' | 'fern' | 'rose' | 'lyre' | 'nocturne'

export interface BookEditionMeta {
  readonly key: BookEditionKey
  readonly numeral: string
  readonly motifName: string
  readonly coverFile: string
}

export const BOOK_EDITIONS: readonly BookEditionMeta[] = [
  { key: 'celestial', numeral: 'I', motifName: '星轨仪', coverFile: 'cover-celestial.jpg' },
  { key: 'iris', numeral: 'II', motifName: '鸢尾夜曲', coverFile: 'cover-iris.jpg' },
  { key: 'fern', numeral: 'III', motifName: '山蕨蓝晒', coverFile: 'cover-fern.jpg' },
  { key: 'rose', numeral: 'IV', motifName: '玫瑰花窗', coverFile: 'cover-rose.jpg' },
  { key: 'lyre', numeral: 'V', motifName: '月桂竖琴', coverFile: 'cover-lyre.jpg' },
  { key: 'nocturne', numeral: 'VI', motifName: '夜车窗灯', coverFile: 'cover-nocturne.jpg' },
]

export interface BotanicalSpecimenMeta {
  readonly file: string
  readonly label: string
}

/** 19th-century Public Domain Redouté watercolor pressed-flower specimen per memory kind. */
export const FLORA_BY_KIND: Record<string, BotanicalSpecimenMeta> = {
  decision: { file: 'flora-decision.png', label: '银莲花' },
  verbatim: { file: 'flora-verbatim.png', label: '古典玫瑰' },
  note: { file: 'flora-note-iris.png', label: '蓝鸢尾' },
  habit: { file: 'flora-habit.png', label: '紫苑' },
  motif: { file: 'flora-motif.png', label: '垂瓣百合' },
}

export const PROP_ASSETS = {
  waxSeal: 'prop-wax-seal.png',
  brassKey: 'prop-brass-key.png',
} as const

/** Deterministically maps a session ID to one of the 6 collector's hardcover editions with full bit avalanche. */
export function pickBookEdition(seed: string): BookEditionMeta {
  let h = 2166136261 >>> 0
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  // Murmur3 32-bit finalizer so similar sequential IDs distribute evenly across all 6 editions
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b) >>> 0
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 16
  return BOOK_EDITIONS[(h >>> 0) % BOOK_EDITIONS.length]!
}

/** Picks the matching Redouté pressed-flower specimen for a memory kind. */
export function pickFloraSpecimen(kind: string): BotanicalSpecimenMeta {
  return FLORA_BY_KIND[kind] ?? FLORA_BY_KIND['note']!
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
