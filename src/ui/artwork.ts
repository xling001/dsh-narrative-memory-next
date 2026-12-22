/**
 * Botanical Herbarium & Classical Collector Assets (`src/ui/artwork.ts`).
 *
 * Offline asset registry (zero external network URLs):
 *  - 12 hardcover book covers (`assets/cover-*.jpg`):
 *      6 sunlit botanical herbarium editions + 6 classical twilight collector editions
 *  - 10 collector's postage stamps (`assets/stamp-*.jpg`) split by track:
 *      • Companion track (`companion`): 5 botanical herbarium & butterfly plates
 *      • Work track (`work`): 5 classical velvet gilded emblem plates
 *  - 2 studio stationery props (`assets/prop-wax-seal.png`, `assets/prop-brass-key.png`)
 */

import './react-env.js'

export type BookEditionKey =
  | 'rosemary'
  | 'wisteria'
  | 'fern'
  | 'poppy'
  | 'ginkgo'
  | 'herbs'
  | 'celestial'
  | 'iris'
  | 'cyanfern'
  | 'rose'
  | 'lyre'
  | 'nocturne'

export interface BookEditionMeta {
  readonly key: BookEditionKey
  readonly numeral: string
  readonly motifName: string
  readonly coverFile: string
}

export const BOOK_EDITIONS: readonly BookEditionMeta[] = [
  // Botanical Sunprint & Herbarium series (6)
  { key: 'rosemary', numeral: 'I', motifName: '迷迭香日光', coverFile: 'cover-rosemary.jpg' },
  { key: 'wisteria', numeral: 'II', motifName: '夏夜紫藤蝶', coverFile: 'cover-wisteria.jpg' },
  { key: 'fern', numeral: 'III', motifName: '山蕨压花', coverFile: 'cover-fern.jpg' },
  { key: 'poppy', numeral: 'IV', motifName: '晴午虞美人', coverFile: 'cover-poppy.jpg' },
  { key: 'ginkgo', numeral: 'V', motifName: '月下银杏', coverFile: 'cover-ginkgo.jpg' },
  { key: 'herbs', numeral: 'VI', motifName: '香草流萤', coverFile: 'cover-herbs.jpg' },
  // Classical Nocturne Collector series (6)
  { key: 'celestial', numeral: 'VII', motifName: '星盘珍藏', coverFile: 'cover-celestial.jpg' },
  { key: 'iris', numeral: 'VIII', motifName: '鸢尾拱门', coverFile: 'cover-iris.jpg' },
  { key: 'cyanfern', numeral: 'IX', motifName: '蓝晒蕨月', coverFile: 'cover-cyanfern.jpg' },
  { key: 'rose', numeral: 'X', motifName: '玫瑰花窗', coverFile: 'cover-rose.jpg' },
  { key: 'lyre', numeral: 'XI', motifName: '月桂竖琴', coverFile: 'cover-lyre.jpg' },
  { key: 'nocturne', numeral: 'XII', motifName: '夜窗书灯', coverFile: 'cover-nocturne.jpg' },
]

export interface StampPlateMeta {
  readonly file: string
  readonly label: string
}

/** Botanical herbarium & butterfly stamps — assigned to Companion track (`陪伴轨`). */
export const STAMP_BY_KIND: Record<string, StampPlateMeta> = {
  decision: { file: 'stamp-decision.jpg', label: '金穗铜钥' },
  verbatim: { file: 'stamp-verbatim.jpg', label: '珊瑚虞美人' },
  note: { file: 'stamp-note.jpg', label: '迷迭香羽笔' },
  habit: { file: 'stamp-habit.jpg', label: '常春藤月环' },
  motif: { file: 'stamp-motif.jpg', label: '青紫凤蝶' },
}

/** Classical velvet gilded emblem stamps — assigned to Work track (`工作轨`). */
export const WORK_STAMP_BY_KIND: Record<string, StampPlateMeta> = {
  decision: { file: 'stamp-decision-classic.jpg', label: '鎏金铜钥徽' },
  verbatim: { file: 'stamp-verbatim-classic.jpg', label: '绛红玫瑰徽' },
  note: { file: 'stamp-note-classic.jpg', label: '墨蓝羽笔徽' },
  habit: { file: 'stamp-habit-classic.jpg', label: '松绿怀表徽' },
  motif: { file: 'stamp-motif-classic.jpg', label: '紫绒竖琴徽' },
}

export const PROP_ASSETS = {
  waxSeal: 'prop-wax-seal.png',
  brassKey: 'prop-brass-key.png',
} as const

/** Deterministically maps a session ID to one of the 12 collector's hardcover editions with full bit avalanche. */
export function pickBookEdition(seed: string): BookEditionMeta {
  let h = 2166136261 >>> 0
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  // Murmur3 32-bit finalizer so similar sequential IDs distribute evenly across all 12 editions
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b) >>> 0
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 16
  return BOOK_EDITIONS[(h >>> 0) % BOOK_EDITIONS.length]!
}

/** Picks the matching collector's stamp by memory kind and track (Work → classical velvet emblem, Companion → botanical herbarium). */
export function pickStampPlate(kind: string, track?: string): StampPlateMeta {
  const table = track === 'work' ? WORK_STAMP_BY_KIND : STAMP_BY_KIND
  return table[kind] ?? table['note']!
}
