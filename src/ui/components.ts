/**
 * Shared Classical Editorial UI Components (`src/ui/components.ts`):
 *  - Sidebar crest icon (`GardenIcon`), symmetrical scrollwork (`BotanicalFlourish`),
 *    and fine-line memory emblems (`SpecimenCrest`)
 *  - 1-hop relationship drawer (`ForkingPathGraph`)
 *  - Library of Babel collector's ticket card (`CollectorTicket`)
 *  - «One Session, One Book» hardcover cover (`SessionBookCard`) and 5-chapter reader (`OpenBookFolio`)
 */

import './react-env.js'
import {
  assetUrl,
  formatShortStubDate,
  kindLabel,
  provLabel,
  relationLabel,
  shortTicketCode,
  trackLabel,
  type NeighborhoodEdge,
  type PanelMemory,
  type SessionPagePayload,
  type WorkspaceSessionItem,
} from './api.js'
import {
  FrameCorners,
  PROP_ASSETS,
  pickBookEdition,
  pickStampPlate,
} from './artwork.js'
import type { Child, VNode } from './react-env.js'

export { FrameCorners, PROP_ASSETS }

/** Sidebar icon: minimalist book-and-sprig line crest. */
export function GardenIcon(props: { size?: number }): VNode {
  const s = props.size ?? 18
  return h(
    'svg',
    {
      width: s,
      height: s,
      viewBox: '0 0 20 20',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.3,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: 'M4.5 3.5h8.5a2 2 0 0 1 2 2v11l-3.2-1.8L8.5 16.5H4.5z' }),
    h('path', { d: 'M10 12.2C10 9.6 11.4 7.8 13.5 6.8' }),
    h('path', { d: 'M10 10.6C8.6 9.9 7.7 8.9 7.4 7.6' }),
    h('circle', { cx: 13.8, cy: 6.4, r: 0.9, fill: 'currentColor', stroke: 'none' }),
  )
}

/** Symmetrical gilded botanical scrollwork flanking mastheads and section dividers. */
export function BotanicalFlourish(props: { label?: string; wide?: boolean }): VNode {
  const w = props.wide ? 136 : 74
  const sprig = (flip: boolean): VNode =>
    h(
      'svg',
      {
        width: w,
        height: 20,
        viewBox: '0 0 112 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 0.9,
        strokeLinecap: 'round',
        className: 'nm-flourish-svg',
        style: flip ? { transform: 'scaleX(-1)' } : undefined,
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2 10 C22 10, 44 10, 106 10' }),
      h('path', { d: 'M18 10 C26 3, 38 3, 46 8.5' }),
      h('path', { d: 'M32 10 C40 17, 52 17, 60 11.5' }),
      h('path', { d: 'M56 10 C64 4, 76 4, 83 9' }),
      h('path', { d: 'M72 10 C78 15, 88 15, 94 11', opacity: 0.7 }),
      h('path', { d: 'M94 10 C98 7, 102 7, 105 10 C102 13, 98 13, 94 10' }),
      h('circle', { cx: 108, cy: 10, r: 1.4, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 46, cy: 5, r: 0.9, fill: 'currentColor', stroke: 'none', opacity: 0.7 }),
    )
  return h(
    'div',
    { className: 'nm-flourish' },
    sprig(false),
    props.label
      ? h('span', { className: 'nm-flourish-label' }, props.label)
      : h('span', { className: 'nm-flourish-dot' }, '❖'),
    sprig(true),
  )
}

/** Classical fine-line engraved emblem per memory kind. */
export function SpecimenCrest(props: { kind: string }): VNode {
  const k = props.kind
  let paths: Child[]
  if (k === 'decision') {
    paths = [
      h('circle', { cx: 6.8, cy: 10, r: 3.4 }),
      h('circle', { cx: 6.8, cy: 10, r: 1.1, fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M10.2 10h7.4M14.8 10v2.8M17.2 10v2.1' }),
    ]
  } else if (k === 'verbatim') {
    paths = [
      h('circle', { cx: 10, cy: 10, r: 5.5, opacity: 0.55 }),
      h('path', { d: 'M10 2.6v14.8M2.6 10h14.8' }),
      h('path', { d: 'M6.2 6.2l7.6 7.6M13.8 6.2l-7.6 7.6', opacity: 0.4 }),
      h('circle', { cx: 10, cy: 10, r: 1.6, fill: 'currentColor', stroke: 'none' }),
    ]
  } else if (k === 'habit') {
    paths = [
      h('circle', { cx: 10, cy: 10, r: 6.2, opacity: 0.45 }),
      h('path', { d: 'M11.6 5.2a4.9 4.9 0 1 0 0 9.6 3.7 3.7 0 1 1 0-9.6z' }),
      h('circle', { cx: 14.8, cy: 6.4, r: 0.9, fill: 'currentColor', stroke: 'none' }),
    ]
  } else if (k === 'motif') {
    paths = [
      h('path', { d: 'M3.5 15.5 C7 11, 13 9, 16.5 4.5' }),
      h('path', { d: 'M3.5 4.5 C8 8, 12 12, 16.5 15.5', opacity: 0.65 }),
      h('circle', { cx: 10, cy: 10, r: 1.7 }),
    ]
  } else {
    paths = [
      h('path', { d: 'M4.5 15.5 C7 10, 11 7, 15.5 3.8' }),
      h('path', { d: 'M7.2 11.8 L5.1 9.6M9.8 9.4 L7.8 7.2M12.2 7.2 L10.4 5.2' }),
      h('path', { d: 'M8.4 11.6 L11.2 12.4M10.8 9.2 L13.4 9.9' }),
    ]
  }

  return h(
    'svg',
    {
      width: 19,
      height: 19,
      viewBox: '0 0 20 20',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.05,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className: 'nm-crest',
      'aria-hidden': 'true',
    },
    ...paths,
  )
}

/** 1-Hop Forking Path Botanical Relationship Drawer. */
export function ForkingPathGraph(props: {
  edges: readonly NeighborhoodEdge[]
  loading?: boolean
  onJump?: (edge: NeighborhoodEdge) => void
}): VNode {
  if (props.loading) {
    return h('div', { className: 'nm-forkpath nm-muted' }, '正在读取关联条目…')
  }
  if (props.edges.length === 0) {
    return h('div', { className: 'nm-forkpath nm-muted' }, '暂无关联条目。')
  }
  return h(
    'div',
    { className: 'nm-forkpath' },
    h('div', { className: 'nm-forkhead' }, '✦ 关联脉络'),
    ...props.edges.map((edge, idx) =>
      h(
        'div',
        { key: `${edge.relation}-${edge.targetId}-${String(idx)}`, className: 'nm-forkrow' },
        h(
          'svg',
          {
            width: 26,
            height: 30,
            viewBox: '0 0 26 30',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 0.95,
            className: 'nm-forkvine',
            'aria-hidden': 'true',
          },
          h('path', { d: 'M6 0 L6 15 C6 21, 13 21, 21 21' }),
          h('circle', { cx: 21, cy: 21, r: 2.3, fill: 'currentColor', stroke: 'none' }),
          h('path', { d: 'M6 10 C10 8, 13 6, 14 3.5', opacity: 0.65 }),
          h('path', { d: 'M6 16 C3 14, 2 12, 2.5 9.5', opacity: 0.45 }),
        ),
        h(
          'button',
          {
            type: 'button',
            className: `nm-forkcard ${edge.relation === 'superseded_by' ? 'nm-forkwarn' : ''}`,
            onClick: () => props.onJump?.(edge),
          },
          h(
            'div',
            { className: 'nm-forkmeta' },
            h('span', { className: 'nm-forkrel' }, relationLabel(edge.relation)),
            h('span', { className: 'nm-forktitle' }, edge.label),
          ),
          edge.excerpt ? h('div', { className: 'nm-forkexcerpt' }, edge.excerpt) : null,
        ),
      ),
    ),
  )
}

/** Library of Babel Ornate Scalloped-Corner Collector's Ticket Card (optional gilded stamp for Vault wall). */
export function CollectorTicket(props: {
  memory: PanelMemory
  actions?: Child
  showStamp?: boolean
  neighborhood?: readonly NeighborhoodEdge[] | null
  neighborhoodLoading?: boolean
  onJumpEdge?: (edge: NeighborhoodEdge) => void
}): VNode {
  const m = props.memory
  const stamp = props.showStamp ? pickStampPlate(m.kind) : null
  const parts = m.body.split(/\n(?=##\s+后来再看)/)
  const mainBody = parts[0] ?? m.body
  const revisits = parts.slice(1)

  const proseChildren: Child[] = [
    h('p', { className: 'nm-ticket-body' }, mainBody.trim()),
    m.quote
      ? h(
          'blockquote',
          { className: 'nm-quote' },
          h('span', { className: 'nm-qmark' }, '“'),
          m.quote,
        )
      : null,
    m.supersededReason
      ? h('div', { className: 'nm-voidnote' }, `作废理由：${m.supersededReason}`)
      : null,
    ...revisits.map((rev, idx) =>
      h('div', { key: `rev-${String(idx)}`, className: 'nm-revisit-box' }, rev.trim()),
    ),
  ]

  return h(
    'article',
    {
      className: `nm-collector-ticket nm-kind-${m.kind} ${m.status === 'superseded' || m.status === 'archived' ? 'nm-ticket-void' : ''} ${m.pinned ? 'nm-ticket-pinned' : ''}`,
    },
    h(
      'div',
      { className: 'nm-ticket-inner' },
      h(
        'header',
        { className: 'nm-ticket-head' },
        h('span', { className: 'nm-crest-badge' }, h(SpecimenCrest, { kind: m.kind })),
        h('span', { className: 'nm-ticket-title' }, m.title),
        h('span', { className: 'nm-stamp' }, kindLabel(m.kind)),
        m.status === 'superseded' ? h('span', { className: 'nm-stamp nm-stamp-void' }, '已作废') : null,
        m.status === 'archived' ? h('span', { className: 'nm-stamp nm-stamp-void' }, '冷库') : null,
        m.status === 'digested' ? h('span', { className: 'nm-stamp' }, '已织合') : null,
      ),
      stamp
        ? h(
            'div',
            { className: 'nm-ticket-stage' },
            h('div', { className: 'nm-ticket-prose' }, ...proseChildren),
            h(
              'div',
              { className: 'nm-ticket-stamp-frame', 'aria-hidden': 'true' },
              h('img', {
                className: 'nm-ticket-stamp-img',
                src: assetUrl(stamp.file),
                alt: '',
                loading: 'lazy',
                decoding: 'async',
              }),
            ),
          )
        : h('div', { className: 'nm-ticket-prose' }, ...proseChildren),
      props.neighborhood !== undefined && props.neighborhood !== null
        ? h(ForkingPathGraph, {
            edges: props.neighborhood,
            loading: Boolean(props.neighborhoodLoading),
            onJump: props.onJumpEdge,
          })
        : null,
      h(
        'footer',
        { className: 'nm-ticket-stub' },
        h(
          'span',
          { className: 'nm-stub-code' },
          `NO. ${shortTicketCode(m.id)} · ${formatShortStubDate(m.dateStamp || m.createdAt)} · ${provLabel(m.provenance)} · ${trackLabel(m.track)}`,
        ),
        h('div', { className: 'nm-stub-actions' }, props.actions ?? null),
      ),
    ),
  )
}

/** «One Session, One Book» Full-Bleed Gilded Hardcover Book Cover Card. */
export function SessionBookCard(props: {
  session: WorkspaceSessionItem
  active?: boolean
  onOpen: () => void
}): VNode {
  const s = props.session
  const ed = pickBookEdition(s.id)
  const dateLabel = s.updatedAt ? s.updatedAt.slice(5, 10).replace('-', '.') : ''
  return h(
    'button',
    {
      type: 'button',
      className: `nm-book-card nm-ed-${ed.key} ${props.active ? 'nm-book-open' : ''} ${s.status === 'sealed' ? 'nm-book-sealed' : ''}`,
      onClick: props.onOpen,
    },
    h('img', {
      className: 'nm-book-img',
      src: assetUrl(ed.coverFile),
      alt: '',
      loading: 'lazy',
      decoding: 'async',
    }),
    h('span', { className: 'nm-book-spine', 'aria-hidden': 'true' }),
    h(
      'div',
      { className: 'nm-book-overlay' },
      h(
        'div',
        { className: 'nm-book-top' },
        h('span', { className: 'nm-book-pill' }, ed.motifName),
        h('span', { className: 'nm-book-pill' }, trackLabel(s.track)),
      ),
      h(
        'div',
        { className: 'nm-book-caption' },
        h('div', { className: 'nm-book-title' }, s.title),
        h(
          'div',
          { className: 'nm-book-foot' },
          h('span', null, `${String(s.turnCount)} 轮`),
          h('span', null, `${dateLabel || s.shortId}`),
        ),
      ),
    ),
  )
}

export type BookChapterKey = 'now' | 'notes' | 'decisions' | 'scenes' | 'memories'

/** Opened Hardcover Session Book with table of contents & categorized chapter browsing. */
export function OpenBookFolio(props: {
  session: SessionPagePayload
  chapter: BookChapterKey
  onSelectChapter: (chapter: BookChapterKey) => void
  onClose: () => void
  onArchive?: () => void
  onRestore?: () => void
  onDeleteEmpty?: () => void
}): VNode {
  const s = props.session
  const ed = pickBookEdition(s.id)
  const ch = props.chapter
  const chapters: Array<{ key: BookChapterKey; label: string; count?: number; empty: boolean }> = [
    { key: 'now', label: '此刻在场', empty: !s.page.now && !s.page.open && !s.page.facts },
    { key: 'notes', label: '页边批注', count: s.notes.length, empty: s.notes.length === 0 },
    { key: 'decisions', label: '决定账本', count: s.decisions.length, empty: s.decisions.length === 0 },
    { key: 'scenes', label: '第一现场', count: s.scenes.length, empty: s.scenes.length === 0 },
    { key: 'memories', label: '本场手记', count: s.memories.length, empty: s.memories.length === 0 },
  ]

  let chapterBody: VNode
  if (ch === 'now') {
    chapterBody = h(
      'div',
      null,
      h('p', { className: 'nm-ticket-body' }, s.page.now || '（这场对话的此刻在场尚未起笔。）'),
      s.page.open
        ? h('div', { style: { marginTop: '10px' } }, h('div', { className: 'nm-sec-sub' }, '本场未完'), h('p', { className: 'nm-ticket-body' }, s.page.open))
        : null,
      s.page.facts
        ? h('div', { style: { marginTop: '10px' } }, h('div', { className: 'nm-sec-sub' }, '本场更正'), h('p', { className: 'nm-ticket-body' }, s.page.facts))
        : null,
    )
  } else if (ch === 'notes') {
    chapterBody =
      s.notes.length === 0
        ? h('div', { className: 'nm-muted' }, '这场尚无页边批注。')
        : h(
            'div',
            null,
            ...s.notes.map((n) =>
              h(
                'div',
                { key: `bn-${String(n.index)}`, className: 'nm-note-card' },
                n.target ? h('div', { className: 'nm-note-target' }, `指向 ${n.target}`) : null,
                h('p', { className: 'nm-note-text' }, n.text),
                n.replies.length > 0
                  ? h(
                      'div',
                      { className: 'nm-reply-box' },
                      ...n.replies.map((r, ri) =>
                        h('div', { key: `br-${String(ri)}`, className: 'nm-reply-line' }, h('span', { className: 'nm-reply-arrow' }, '→'), r),
                      ),
                    )
                  : null,
              ),
            ),
          )
  } else if (ch === 'decisions') {
    chapterBody =
      s.decisions.length === 0
        ? h('div', { className: 'nm-muted' }, '这场尚无沉淀的决定。')
        : h('div', null, ...s.decisions.map((m) => h(CollectorTicket, { key: m.id, memory: m })))
  } else if (ch === 'scenes') {
    chapterBody =
      s.scenes.length === 0
        ? h('div', { className: 'nm-muted' }, '这场尚无抓取的第一现场。')
        : h(
            'div',
            null,
            ...s.scenes.map((sc) =>
              h(
                'div',
                { key: sc.id, className: 'nm-note-card' },
                h('div', { className: 'nm-row' }, h('span', { className: 'nm-stamp' }, `第 ${String(sc.turn)} 轮`), h('strong', null, sc.title)),
                h('p', { className: 'nm-ticket-body', style: { marginTop: '4px' } }, sc.body),
                sc.quote ? h('blockquote', { className: 'nm-quote' }, h('span', { className: 'nm-qmark' }, '“'), sc.quote) : null,
              ),
            ),
          )
  } else {
    chapterBody =
      s.memories.length === 0
        ? h('div', { className: 'nm-muted' }, '这场尚无提炼的跨会话手记。')
        : h('div', null, ...s.memories.map((m) => h(CollectorTicket, { key: m.id, memory: m })))
  }

  return h(
    'article',
    { className: `nm-open-book nm-ed-${ed.key}` },
    h(FrameCorners, null),
    h(
      'header',
      { className: 'nm-open-book-head' },
      h(
        'div',
        { className: 'nm-open-book-cover' },
        h('img', {
          className: 'nm-open-book-thumb',
          src: assetUrl(ed.coverFile),
          alt: '',
          decoding: 'async',
        }),
      ),
      h(
        'div',
        { style: { flex: '1', minWidth: '0' } },
        h('div', { className: 'nm-sec-sub' }, `${s.id} · ${trackLabel(s.track)} · 共 ${String(s.turnCount)} 轮 · ${ed.motifName}`),
        h('h3', { className: 'nm-open-book-title' }, s.title),
      ),
      h(
        'div',
        { className: 'nm-row' },
        props.onDeleteEmpty !== undefined
          ? h('button', { type: 'button', className: 'nm-btn nm-btn-danger nm-btn-sm', onClick: props.onDeleteEmpty }, '删除此册')
          : null,
        props.onArchive !== undefined
          ? h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: props.onArchive }, '移出书架')
          : null,
        props.onRestore !== undefined
          ? h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: props.onRestore }, '放回书架')
          : null,
        h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: props.onClose }, '合上此书'),
      ),
    ),
    h(
      'nav',
      { className: 'nm-book-toc', 'aria-label': '书内目录' },
      ...chapters.map((item) =>
        h(
          'button',
          {
            key: item.key,
            type: 'button',
            className: `nm-book-chbtn ${ch === item.key ? 'nm-on' : ''} ${item.empty ? 'nm-ch-empty' : ''}`,
            onClick: () => props.onSelectChapter(item.key),
          },
          item.label,
          item.count !== undefined ? h('span', { className: 'nm-ch-count' }, String(item.count)) : null,
        ),
      ),
    ),
    h('div', { className: 'nm-open-book-body' }, chapterBody),
  )
}
