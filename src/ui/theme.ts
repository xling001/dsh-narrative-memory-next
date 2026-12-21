/**
 * Classical Editorial & «Library of Babel» Design System (`src/ui/theme.ts`):
 *  - Dual theme: Midnight Gilded (`午夜鎏金`) + Warm Cotton (`暖棉纸`)
 *  - Double-hairline editorial masthead & subtle Baroque corner filigree
 *  - «One Session, One Book» full-bleed gilded hardcover shelf & 5-chapter reader
 *  - Scalloped collector's tickets (clean full-width in right sidebar; dark-ground gilded postage stamps in Vault)
 *  - Crimson-gold 1-hop relationship drawer, antique wax seal / brass key props, and Memory Constellation styling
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

/** Single-encoded `#` (%23g) fractal paper grain — NEVER double-encode (%2523). */
export const PAPER_GRAIN_SVG =
  'data:image/svg+xml,' +
  "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>" +
  "<filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>" +
  "<feColorMatrix type='saturate' values='0'/></filter>" +
  "<rect width='100%25' height='100%25' filter='url(%23g)' opacity='0.045'/></svg>"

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

export const CLIENT_CSS = `
.nm-page, .nm-tab {
  color-scheme: dark;
  --nm-serif: "Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif;
  --nm-body: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif;
  --nm-mono: ui-monospace, "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
  --nm-surface: color-mix(in srgb, var(--dsw-alias-surface-primary, #1B1820) 94%, #241D2E);
  --nm-card: color-mix(in srgb, var(--dsw-alias-surface-secondary, #211D29) 92%, #2B2337);
  --nm-ticket: color-mix(in srgb, var(--dsw-alias-surface-secondary, #25202E) 94%, #312740);
  --nm-ink: var(--dsw-alias-label-primary, #ECE7F2);
  --nm-ink2: color-mix(in srgb, var(--dsw-alias-label-secondary, #B5ADC2) 94%, var(--nm-ink));
  --nm-accent: #B5A8D5;
  --nm-gold: #D8BE8B;
  --nm-gold-soft: color-mix(in srgb, var(--nm-gold) 15%, transparent);
  --nm-gold-rule: color-mix(in srgb, var(--nm-gold) 36%, transparent);
  --nm-accent-soft: color-mix(in srgb, var(--nm-accent) 16%, transparent);
  --nm-accent-mid: color-mix(in srgb, var(--nm-accent) 28%, transparent);
  --nm-rule: color-mix(in srgb, var(--nm-ink) 15%, transparent);
  --nm-rule-strong: color-mix(in srgb, var(--nm-gold) 36%, var(--nm-accent));
  --nm-flora: color-mix(in srgb, var(--nm-gold) 44%, var(--nm-accent));
  --nm-shadow: 0 10px 28px rgba(8, 5, 14, 0.34);
  --nm-glow: 0 0 0 1px color-mix(in srgb, var(--nm-gold) 34%, transparent), 0 10px 24px rgba(10, 6, 18, 0.38);
  --nm-warn: #DFA46E;
  --nm-danger: #DF8282;
  --nm-thread: #C86D7A;
  --nm-edge-sup: #E8877E;
  --nm-edge-dig: #E6BB6A;
  --nm-edge-man: #6FC7B5;
  --nm-edge-inf: #88ABDB;
  --nm-atlas-canvas: #0C1320;
  --nm-atlas-canvas-glow: #16233A;
  --nm-atlas-dot: rgba(132, 162, 205, 0.16);
  --nm-atlas-pill-bg: #172235;
  --nm-atlas-pill-bg-hub: #1C2C44;
  --nm-atlas-pill-stroke: #354964;
  --nm-atlas-pill-text: #EDF3FC;
  --nm-atlas-zone-text: #9FB2CC;
  --nm-atlas-zone-line: rgba(142, 170, 212, 0.24);
  --nm-atlas-inset: rgba(3, 8, 16, 0.5);
  --nm-jewel-decision: #D8BE8B;
  --nm-jewel-verbatim: #8FB4DC;
  --nm-jewel-note: #8EC0A9;
  --nm-jewel-habit: #B5A8D5;
  --nm-jewel-motif: #D894A7;
  position: relative;
  color: var(--nm-ink);
  background-color: var(--nm-surface);
  background-image:
    radial-gradient(620px 360px at 88% -6%, color-mix(in srgb, var(--nm-gold) 10%, transparent), transparent 72%),
    radial-gradient(560px 420px at 6% 96%, color-mix(in srgb, var(--nm-accent) 12%, transparent), transparent 70%),
    url("${PAPER_GRAIN_SVG}");
  font-family: var(--nm-body);
  font-size: 13px;
  line-height: 1.8;
  box-sizing: border-box;
}

@media (prefers-color-scheme: light) {
  .nm-page, .nm-tab {
    color-scheme: light;
    --nm-surface: color-mix(in srgb, var(--dsw-alias-surface-primary, #F7F3EB) 94%, #EFE8D9);
    --nm-card: color-mix(in srgb, var(--dsw-alias-surface-secondary, #FCF9F2) 96%, #F3ECE0);
    --nm-ticket: #FDFBF6;
    --nm-ink: #241F29;
    --nm-ink2: #574F63;
    --nm-accent: #6A5594;
    --nm-gold: #8A6429;
    --nm-gold-soft: rgba(138, 100, 41, 0.11);
    --nm-gold-rule: rgba(138, 100, 41, 0.36);
    --nm-rule: rgba(58, 46, 74, 0.16);
    --nm-rule-strong: rgba(138, 104, 58, 0.36);
    --nm-flora: rgba(124, 92, 54, 0.44);
    --nm-shadow: 0 8px 24px rgba(56, 42, 24, 0.08);
    --nm-glow: 0 0 0 1px rgba(154, 116, 55, 0.36), 0 10px 24px rgba(56, 42, 24, 0.12);
    --nm-warn: #9E622B;
    --nm-danger: #A63A3A;
    --nm-thread: #A44454;
    --nm-edge-sup: #B4473F;
    --nm-edge-dig: #9A6B22;
    --nm-edge-man: #2F7E6B;
    --nm-edge-inf: #3F5F88;
    --nm-atlas-canvas: #FAF7F0;
    --nm-atlas-canvas-glow: #FFFDF8;
    --nm-atlas-dot: rgba(112, 94, 68, 0.19);
    --nm-atlas-pill-bg: #FFFEFB;
    --nm-atlas-pill-bg-hub: #FFFFFF;
    --nm-atlas-pill-stroke: #C4B7A2;
    --nm-atlas-pill-text: #1B2534;
    --nm-atlas-zone-text: #786957;
    --nm-atlas-zone-line: rgba(122, 102, 74, 0.3);
    --nm-atlas-inset: rgba(80, 56, 28, 0.07);
    --nm-jewel-decision: #9A7437;
    --nm-jewel-verbatim: #3A648F;
    --nm-jewel-note: #3A765F;
    --nm-jewel-habit: #6A5594;
    --nm-jewel-motif: #9A4862;
  }
}

:root[data-theme="light"] .nm-page, :root[data-theme="light"] .nm-tab,
.light .nm-page, .light .nm-tab {
  color-scheme: light;
  --nm-surface: #F7F3EB;
  --nm-card: #FCF9F2;
  --nm-ticket: #FDFBF6;
  --nm-ink: #241F29;
  --nm-ink2: #574F63;
  --nm-accent: #6A5594;
  --nm-gold: #8A6429;
  --nm-gold-soft: rgba(138, 100, 41, 0.11);
  --nm-gold-rule: rgba(138, 100, 41, 0.36);
  --nm-rule: rgba(58, 46, 74, 0.16);
  --nm-rule-strong: rgba(138, 104, 58, 0.36);
  --nm-flora: rgba(124, 92, 54, 0.44);
  --nm-shadow: 0 8px 24px rgba(56, 42, 24, 0.08);
  --nm-glow: 0 0 0 1px rgba(154, 116, 55, 0.36), 0 10px 24px rgba(56, 42, 24, 0.12);
  --nm-warn: #9E622B;
  --nm-danger: #A63A3A;
  --nm-thread: #A44454;
  --nm-edge-sup: #B4473F;
  --nm-edge-dig: #9A6B22;
  --nm-edge-man: #2F7E6B;
  --nm-edge-inf: #3F5F88;
  --nm-atlas-canvas: #FAF7F0;
  --nm-atlas-canvas-glow: #FFFDF8;
  --nm-atlas-dot: rgba(112, 94, 68, 0.19);
  --nm-atlas-pill-bg: #FFFEFB;
  --nm-atlas-pill-bg-hub: #FFFFFF;
  --nm-atlas-pill-stroke: #C4B7A2;
  --nm-atlas-pill-text: #1B2534;
  --nm-atlas-zone-text: #786957;
  --nm-atlas-zone-line: rgba(122, 102, 74, 0.3);
  --nm-atlas-inset: rgba(80, 56, 28, 0.07);
  --nm-jewel-decision: #9A7437;
  --nm-jewel-verbatim: #3A648F;
  --nm-jewel-note: #3A765F;
  --nm-jewel-habit: #6A5594;
  --nm-jewel-motif: #9A4862;
}

.nm-page { height: 100%; overflow-y: auto; overflow-x: hidden; padding: 26px 28px 56px; }
.nm-shell { position: relative; z-index: 1; max-width: 860px; margin: 0 auto; }
.nm-tab { height: 100%; overflow-y: auto; overflow-x: hidden; padding: 14px 16px 44px; }

/* Editorial Masthead & Gilded Botanical Flourish */
.nm-masthead {
  position: relative;
  border-top: 2px solid var(--nm-gold);
  border-bottom: 1px solid var(--nm-rule-strong);
  padding: 8px 0 14px;
  margin-bottom: 16px;
  text-align: center;
  box-shadow: inset 0 4px 0 -2px var(--nm-rule);
}
.nm-mast-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font: 400 10.5px/1.4 var(--nm-mono);
  letter-spacing: .16em;
  color: var(--nm-ink2);
  padding-bottom: 8px;
  border-bottom: 1px solid var(--nm-rule);
  font-variant-numeric: tabular-nums;
}
.nm-mast-title-row {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 10px 0 4px;
  max-width: 100%;
}
.nm-title-edit-btn {
  background: none;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--nm-ink2);
  cursor: pointer;
  padding: 1px 5px;
  font-size: 12px;
  opacity: .55;
  transition: opacity 150ms ease, color 150ms ease, border-color 150ms ease;
}
.nm-title-edit-btn:hover { opacity: 1; color: var(--nm-gold); border-color: var(--nm-gold-rule); }
.nm-mast-title {
  margin: 12px 0 4px;
  font: 600 26px/1.25 var(--nm-serif);
  letter-spacing: .22em;
  color: var(--nm-ink);
  text-shadow: 0 1px 12px color-mix(in srgb, var(--nm-gold) 18%, transparent);
}
.nm-mast-sub { font: 400 11.5px/1.5 var(--nm-serif); letter-spacing: .14em; color: var(--nm-ink2); }

.nm-flourish { display: flex; align-items: center; justify-content: center; gap: 12px; margin: 6px 0 2px; color: var(--nm-flora); }
.nm-flourish-svg { flex: 0 0 auto; }
.nm-flourish-label { font: 400 10.5px/1.4 var(--nm-serif); letter-spacing: .16em; color: var(--nm-ink2); }
.nm-flourish-dot { font-size: 11px; color: var(--nm-gold); opacity: .88; }

/* Navigation */
.nm-nav {
  display: flex;
  justify-content: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 8px 0;
  border-top: 1px solid var(--nm-rule);
  border-bottom: 1px solid var(--nm-rule-strong);
  margin-bottom: 20px;
}
.nm-navbtn {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 4px 11px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 999px;
  cursor: pointer;
  color: var(--nm-ink2);
  font: 500 12.5px/1.55 var(--nm-serif);
  letter-spacing: .08em;
  white-space: nowrap;
  transition: color 180ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.nm-navbtn:hover { color: var(--nm-ink); border-color: var(--nm-gold-rule); background: var(--nm-gold-soft); }
.nm-navbtn.nm-on {
  color: var(--nm-ink);
  border-color: var(--nm-gold);
  background: linear-gradient(135deg, var(--nm-gold-soft), var(--nm-accent-soft));
  box-shadow: 0 2px 10px color-mix(in srgb, var(--nm-gold) 14%, transparent);
}
.nm-navnum { font: 400 9.5px/1 var(--nm-mono); color: var(--nm-gold); opacity: .92; }

/* Framed Panels with Baroque Corner Filigree */
.nm-frame {
  position: relative;
  border: 1px solid var(--nm-rule-strong);
  border-radius: 10px;
  background: color-mix(in srgb, var(--nm-card) 84%, transparent);
  backdrop-filter: blur(2px);
  padding: 18px 20px;
  margin-bottom: 18px;
  box-shadow: inset 0 0 0 3px color-mix(in srgb, var(--nm-surface) 72%, transparent), inset 0 0 0 4px var(--nm-rule), var(--nm-shadow);
}
.nm-corners { position: absolute; inset: 5px; pointer-events: none; color: var(--nm-gold); opacity: .55; }
.nm-corner { position: absolute; width: 22px; height: 22px; }
.nm-c-tl { top: 0; left: 0; }
.nm-c-tr { top: 0; right: 0; transform: scaleX(-1); }
.nm-c-bl { bottom: 0; left: 0; transform: scaleY(-1); }
.nm-c-br { bottom: 0; right: 0; transform: scale(-1); }

.nm-sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 12px;
  padding-bottom: 7px;
  border-bottom: 1px dashed var(--nm-gold-rule);
}
.nm-sec-title { font: 600 14.5px/1.4 var(--nm-serif); letter-spacing: .12em; color: var(--nm-ink); }
.nm-sec-sub { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); font-variant-numeric: tabular-nums; }

/* Catalog Leader Rows */
.nm-catalog-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  padding: 9px 10px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  color: var(--nm-ink);
  font: inherit;
  transition: background-color 160ms ease, border-color 160ms ease;
}
.nm-catalog-row:hover { background: var(--nm-gold-soft); border-color: var(--nm-gold-rule); }
.nm-catalog-row.nm-on {
  background: linear-gradient(90deg, var(--nm-gold-soft), var(--nm-accent-soft));
  border-color: var(--nm-gold-rule);
  box-shadow: inset 3px 0 0 var(--nm-gold);
}
.nm-leader { flex: 1; border-bottom: 1px dotted var(--nm-rule); transform: translateY(-3px); min-width: 16px; }
.nm-row-num { font: 400 10.5px/1 var(--nm-mono); color: var(--nm-gold); }
.nm-row-meta { font: 400 11.5px/1.5 var(--nm-body); color: var(--nm-ink2); white-space: nowrap; }
.nm-drawer { margin-top: 14px; }
.nm-drawer-head {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 0;
  background: transparent;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.nm-drawer-head .nm-row-meta { margin-left: auto; }
.nm-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed var(--nm-gold-rule);
}
.nm-draft-row { cursor: default; align-items: center; }

/* «One Session, One Book» Full-Bleed Gilded Hardcover Bookshelf & Opened Reading Book */
.nm-book-shelf {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 16px;
  margin-top: 8px;
}
.nm-book-card {
  --ed-tone: var(--nm-gold);
  --ed-bg: #1D1827;
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 3 / 4;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--ed-tone) 54%, var(--nm-rule));
  border-radius: 3px 9px 9px 3px;
  background: var(--ed-bg);
  color: #F6EFE2;
  cursor: pointer;
  text-align: left;
  overflow: hidden;
  box-shadow:
    3px 8px 20px rgba(8, 5, 14, 0.42),
    inset 0 0 0 1px rgba(216, 190, 139, 0.24);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms cubic-bezier(0.22, 1, 0.36, 1), border-color 220ms ease;
}
.nm-book-card:hover {
  transform: translateY(-5px);
  border-color: var(--nm-gold);
  box-shadow:
    4px 14px 28px rgba(8, 5, 14, 0.52),
    0 0 0 1px color-mix(in srgb, var(--nm-gold) 64%, transparent);
}
.nm-book-card.nm-book-open {
  border-color: var(--nm-gold);
  box-shadow: var(--nm-glow);
  transform: translateY(-3px);
}
.nm-book-sealed { opacity: .64; filter: saturate(0.55); }
.nm-ed-celestial { --ed-tone: #8FB4DC; --ed-bg: #152236; }
.nm-ed-iris { --ed-tone: #B5A8D5; --ed-bg: #261B36; }
.nm-ed-fern { --ed-tone: #8EC0A9; --ed-bg: #162B26; }
.nm-ed-rose { --ed-tone: #D894A7; --ed-bg: #311924; }
.nm-ed-lyre { --ed-tone: #A8C496; --ed-bg: #162B20; }
.nm-ed-nocturne { --ed-tone: #D8BE8B; --ed-bg: #271E17; }

@media (prefers-color-scheme: light) {
  .nm-book-card { box-shadow: 3px 8px 20px rgba(48, 34, 18, 0.22), inset 0 0 0 1px rgba(216, 190, 139, 0.32); }
  .nm-book-card:hover { box-shadow: 4px 14px 28px rgba(48, 34, 18, 0.32), 0 0 0 1.5px var(--nm-gold); }
}
:root[data-theme="light"] .nm-book-card, .light .nm-book-card {
  box-shadow: 3px 8px 20px rgba(48, 34, 18, 0.22), inset 0 0 0 1px rgba(216, 190, 139, 0.32);
}

.nm-book-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
.nm-book-card:hover .nm-book-img { transform: scale(1.035); }
.nm-book-spine {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 14px;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(
    90deg,
    rgba(6, 4, 10, 0.56) 0%,
    rgba(255, 236, 200, 0.16) 45%,
    rgba(6, 4, 10, 0.42) 78%,
    rgba(255, 236, 200, 0.12) 92%,
    transparent 100%
  );
}
.nm-book-overlay {
  position: relative;
  z-index: 3;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-sizing: border-box;
}
.nm-book-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 9px 9px 0 17px;
}
.nm-book-pill {
  padding: 1.5px 6px;
  border-radius: 999px;
  border: 1px solid rgba(216, 190, 139, 0.45);
  background: rgba(14, 10, 20, 0.74);
  backdrop-filter: blur(4px);
  font: 400 8.5px/1.35 var(--nm-mono);
  letter-spacing: .09em;
  color: #EAD6AC;
}
.nm-book-caption {
  padding: 26px 11px 9px 18px;
  background: linear-gradient(
    to top,
    rgba(13, 9, 19, 0.94) 0%,
    rgba(13, 9, 19, 0.80) 58%,
    rgba(13, 9, 19, 0.24) 84%,
    transparent 100%
  );
}
.nm-book-title {
  font: 600 13px/1.4 var(--nm-serif);
  color: #F7F1E4;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.72);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 18px;
}
.nm-book-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 5px;
  padding-top: 4px;
  border-top: 1px dashed rgba(216, 190, 139, 0.42);
  font: 400 9.5px/1.3 var(--nm-mono);
  color: #DCC394;
  font-variant-numeric: tabular-nums;
}

.nm-open-book {
  position: relative;
  margin-top: 16px;
  padding: 18px 20px;
  border: 1px solid color-mix(in srgb, var(--ed-tone, var(--nm-gold)) 48%, var(--nm-rule));
  border-radius: 10px;
  background: var(--nm-ticket);
  box-shadow: inset 0 0 0 3px var(--nm-surface), var(--nm-shadow);
}
.nm-open-book-head { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
.nm-open-book-cover {
  flex: 0 0 auto;
  width: 56px;
  height: 74px;
  border-radius: 2px 6px 6px 2px;
  overflow: hidden;
  border: 1px solid var(--nm-gold-rule);
  box-shadow: 2px 5px 12px rgba(8, 5, 14, 0.36);
  position: relative;
}
.nm-open-book-cover::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 7px;
  background: linear-gradient(90deg, rgba(0, 0, 0, 0.44), rgba(255, 236, 200, 0.16) 55%, transparent);
  pointer-events: none;
}
.nm-open-book-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
.nm-open-book-title { margin: 2px 0 0; font: 600 16px/1.35 var(--nm-serif); letter-spacing: .08em; color: var(--nm-ink); }
.nm-book-toc {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding: 7px 0;
  margin-bottom: 12px;
  border-top: 1px solid var(--nm-rule);
  border-bottom: 1px dashed var(--nm-gold-rule);
}
.nm-book-chbtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--nm-ink2);
  cursor: pointer;
  font: 500 12px/1.5 var(--nm-serif);
  transition: color 160ms ease, border-color 160ms ease, background-color 160ms ease;
}
.nm-book-chbtn:hover { color: var(--nm-ink); border-color: var(--nm-gold-rule); }
.nm-book-chbtn.nm-on { color: var(--nm-ink); border-color: var(--nm-gold); background: var(--nm-gold-soft); }
.nm-book-chbtn.nm-ch-empty { opacity: .62; }
.nm-ch-count { font: 400 10px/1 var(--nm-mono); color: var(--nm-gold); }
.nm-open-book-body { min-height: 60px; }

/* Babel Collector's Ornate Scalloped Ticket Card */
.nm-ticket-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 16px; align-items: start; }
.nm-collector-ticket {
  --tk-jewel: var(--nm-accent);
  position: relative;
  padding: 6px;
  border: 1px solid color-mix(in srgb, var(--tk-jewel) 48%, var(--nm-rule));
  background:
    radial-gradient(circle 8px at 0 0, var(--nm-surface) 96%, transparent 100%),
    radial-gradient(circle 8px at 100% 0, var(--nm-surface) 96%, transparent 100%),
    radial-gradient(circle 8px at 0 100%, var(--nm-surface) 96%, transparent 100%),
    radial-gradient(circle 8px at 100% 100%, var(--nm-surface) 96%, transparent 100%),
    linear-gradient(165deg, color-mix(in srgb, var(--tk-jewel) 9%, var(--nm-ticket)), var(--nm-ticket) 52%);
  -webkit-mask-image:
    radial-gradient(circle 7px at 0 0, transparent 98%, #000 100%),
    radial-gradient(circle 7px at 100% 0, transparent 98%, #000 100%),
    radial-gradient(circle 7px at 0 100%, transparent 98%, #000 100%),
    radial-gradient(circle 7px at 100% 100%, transparent 98%, #000 100%),
    radial-gradient(circle 5px at 0 74%, transparent 96%, #000 100%),
    radial-gradient(circle 5px at 100% 74%, transparent 96%, #000 100%);
  -webkit-mask-composite: source-in;
  mask-image:
    radial-gradient(circle 7px at 0 0, transparent 98%, #000 100%),
    radial-gradient(circle 7px at 100% 0, transparent 98%, #000 100%),
    radial-gradient(circle 7px at 0 100%, transparent 98%, #000 100%),
    radial-gradient(circle 7px at 100% 100%, transparent 98%, #000 100%),
    radial-gradient(circle 5px at 0 74%, transparent 96%, #000 100%),
    radial-gradient(circle 5px at 100% 74%, transparent 96%, #000 100%);
  mask-composite: intersect;
  border-radius: 3px;
  margin: 8px 0;
  box-shadow: var(--nm-shadow);
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), border-color 200ms ease, box-shadow 200ms ease;
}
.nm-collector-ticket:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--tk-jewel) 74%, var(--nm-gold));
  box-shadow: var(--nm-glow);
}
.nm-kind-decision { --tk-jewel: var(--nm-jewel-decision); }
.nm-kind-verbatim { --tk-jewel: var(--nm-jewel-verbatim); }
.nm-kind-note { --tk-jewel: var(--nm-jewel-note); }
.nm-kind-habit { --tk-jewel: var(--nm-jewel-habit); }
.nm-kind-motif { --tk-jewel: var(--nm-jewel-motif); }
.nm-ticket-pinned { border-color: var(--nm-gold); }
.nm-ticket-void { opacity: .74; }
.nm-ticket-inner {
  border: 1px solid color-mix(in srgb, var(--tk-jewel) 28%, var(--nm-rule));
  padding: 11px 13px 10px;
}
.nm-ticket-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.nm-crest-badge {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--tk-jewel) 42%, transparent);
  background: color-mix(in srgb, var(--tk-jewel) 12%, transparent);
  color: var(--tk-jewel);
}
.nm-crest { flex: 0 0 auto; color: var(--tk-jewel, var(--nm-accent)); }
.nm-ticket-title { flex: 1; min-width: 0; font: 600 14px/1.45 var(--nm-serif); color: var(--nm-ink); letter-spacing: .03em; }
.nm-ticket-void .nm-ticket-title { text-decoration: line-through; color: var(--nm-ink2); }
.nm-ticket-stage { display: flex; align-items: flex-start; gap: 13px; }
.nm-ticket-prose { flex: 1; min-width: 0; }
.nm-ticket-stamp-frame {
  flex: 0 0 68px;
  width: 68px;
  height: 68px;
  padding: 2px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--nm-gold) 62%, var(--nm-rule));
  background: var(--nm-surface);
  box-shadow: 0 5px 14px rgba(8, 5, 14, 0.36), inset 0 0 0 1px rgba(216, 190, 139, 0.2);
  transform: rotate(1.4deg);
  overflow: hidden;
  user-select: none;
  pointer-events: none;
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease;
}
.nm-collector-ticket:hover .nm-ticket-stamp-frame {
  transform: rotate(0deg) scale(1.04);
  box-shadow: 0 7px 18px rgba(8, 5, 14, 0.44), 0 0 0 1px var(--nm-gold);
}
.nm-ticket-stamp-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  border-radius: 2px;
}
.nm-ticket-body { margin: 0 0 8px; font: 400 13px/1.85 var(--nm-body); color: var(--nm-ink); white-space: pre-wrap; }
.nm-ticket-stub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed color-mix(in srgb, var(--tk-jewel) 44%, var(--nm-rule));
}
.nm-stub-code { font: 400 9.5px/1.4 var(--nm-mono); letter-spacing: .07em; color: var(--nm-ink2); font-variant-numeric: tabular-nums; }
.nm-stub-actions { display: flex; align-items: center; gap: 6px; }

/* Collapsible Catalogue List Rows */
.nm-cat-list { display: flex; flex-direction: column; }
.nm-cat-item { border-bottom: 1px dotted var(--nm-rule); }
.nm-cat-item:last-child { border-bottom: none; }
.nm-cat-row {
  width: 100%; display: flex; align-items: center; gap: 8px;
  padding: 9px 8px; background: none; border: none; color: inherit;
  cursor: pointer; text-align: left; font: inherit;
  transition: background-color 150ms ease;
}
.nm-cat-row:hover { background: var(--nm-gold-soft); border-radius: 5px; }
.nm-cat-title { flex: 1; min-width: 0; font: 500 13px/1.45 var(--nm-serif); color: var(--nm-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nm-cat-void .nm-cat-title { text-decoration: line-through; color: var(--nm-ink2); }
.nm-cat-meta { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.nm-cat-chevron { color: var(--nm-gold); font-size: 11px; width: 12px; text-align: center; }
.nm-cat-body { padding: 2px 0 10px 6px; }

/* Stamps & Quotes */
.nm-stamp {
  padding: 1px 7px;
  border-radius: 3px;
  border: 1px solid color-mix(in srgb, var(--tk-jewel, var(--nm-gold)) 48%, transparent);
  background: color-mix(in srgb, var(--tk-jewel, var(--nm-gold)) 10%, transparent);
  font: 400 10px/1.45 var(--nm-serif);
  letter-spacing: .06em;
  color: var(--tk-jewel, var(--nm-gold));
  white-space: nowrap;
}
.nm-stamp-void { border-style: dotted; color: var(--nm-ink2); background: transparent; border-color: var(--nm-rule); }
.nm-quote {
  margin: 7px 0 9px;
  padding: 8px 12px;
  border-left: 2px solid var(--nm-gold);
  background: linear-gradient(90deg, var(--nm-gold-soft), color-mix(in srgb, var(--nm-accent) 8%, transparent));
  border-radius: 4px;
  font: 400 12.5px/1.85 var(--nm-serif);
  color: var(--nm-ink2);
}
.nm-qmark { color: var(--nm-gold); font-weight: 700; margin-right: 4px; font-size: 14px; }
.nm-voidnote { font: 400 11.5px/1.6 var(--nm-body); color: var(--nm-warn); margin-bottom: 6px; }
.nm-revisit-box { margin-top: 8px; padding-top: 7px; border-top: 1px dotted var(--nm-gold-rule); font: 400 12.5px/1.8 var(--nm-body); color: var(--nm-ink2); white-space: pre-wrap; }

/* Forking Path 1-Hop Crimson-Gold Thread */
.nm-forkpath { margin-top: 9px; padding: 9px 11px; border-radius: 6px; background: color-mix(in srgb, var(--nm-surface) 88%, transparent); border: 1px dotted color-mix(in srgb, var(--nm-thread) 50%, var(--nm-gold-rule)); }
.nm-forkhead { font: 500 10.5px/1.4 var(--nm-serif); letter-spacing: .14em; color: var(--nm-thread); margin-bottom: 6px; }
.nm-forkrow { display: flex; align-items: flex-start; gap: 4px; margin-bottom: 5px; }
.nm-forkvine { flex: 0 0 auto; color: var(--nm-thread); margin-top: -2px; }
.nm-forkcard {
  flex: 1;
  text-align: left;
  padding: 6px 9px;
  border-radius: 5px;
  border: 1px solid var(--nm-rule);
  background: var(--nm-card);
  color: var(--nm-ink);
  cursor: pointer;
  font: inherit;
  transition: border-color 160ms ease, background-color 160ms ease;
}
.nm-forkcard:hover { border-color: var(--nm-gold); background: var(--nm-gold-soft); }
.nm-forkwarn { border-color: var(--nm-warn); }
.nm-forkmeta { display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; }
.nm-forkrel { font-size: 10.5px; color: var(--nm-thread); font-family: var(--nm-mono); font-weight: 500; }
.nm-forktitle { font-weight: 500; }
.nm-forkexcerpt { font-size: 11px; color: var(--nm-ink2); margin-top: 2px; }

/* Interweaving Marginalia Letterbox */
.nm-note-card {
  border: 1px solid var(--nm-rule);
  border-left: 2.5px solid var(--nm-gold);
  border-radius: 6px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--nm-gold) 5%, var(--nm-ticket)), var(--nm-ticket));
  padding: 10px 12px;
  margin-bottom: 9px;
}
.nm-note-target { display: inline-block; margin-bottom: 4px; padding: 1px 7px; border-radius: 3px; background: var(--nm-gold-soft); color: var(--nm-gold); font: 400 10px/1.4 var(--nm-mono); }
.nm-note-text { margin: 0; font: 400 13px/1.85 var(--nm-body); color: var(--nm-ink); white-space: pre-wrap; }
.nm-reply-box { margin-top: 7px; padding: 7px 10px; border-radius: 5px; background: var(--nm-surface); border-left: 1.5px dotted var(--nm-gold-rule); font: 400 12px/1.75 var(--nm-body); color: var(--nm-ink2); }
.nm-reply-line { margin: 2px 0; }
.nm-reply-arrow { color: var(--nm-gold); margin-right: 5px; }

/* Controls, Inputs, Pills, Alerts */
.nm-toc {
  position: sticky;
  top: -14px;
  z-index: 4;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 4px;
  margin: 0 -4px 12px;
  backdrop-filter: blur(10px);
  background: color-mix(in srgb, var(--nm-surface) 86%, transparent);
  border-bottom: 1px dashed var(--nm-gold-rule);
}
.nm-tocbtn { background: none; border: none; padding: 1px 5px; cursor: pointer; font: 500 11.5px/1.4 var(--nm-serif); color: var(--nm-ink); letter-spacing: .08em; transition: color 150ms ease; }
.nm-tocbtn:hover { color: var(--nm-gold); }
.nm-tocbtn.nm-tocempty { color: var(--nm-ink2); opacity: .72; }
.nm-tocbtn.nm-on { color: var(--nm-gold); text-decoration: underline; text-underline-offset: 4px; }

.nm-textarea, .nm-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--nm-ticket);
  color: var(--nm-ink);
  border: 1px solid var(--nm-rule-strong);
  border-radius: 6px;
  padding: 8px 10px;
  font: 400 13px/1.75 var(--nm-body);
  transition: border-color 160ms ease, box-shadow 160ms ease;
}
/* Grow with typed/wrapped prose instead of clipping lines inside fixed rows (Chromium 123+). */
.nm-textarea { field-sizing: content; min-height: 2.6em; }
.nm-textarea:focus, .nm-input:focus { outline: none; border-color: var(--nm-gold); box-shadow: 0 0 0 2px var(--nm-gold-soft); }
.nm-btn {
  padding: 4px 13px;
  border-radius: 999px;
  border: 1px solid var(--nm-gold);
  background: linear-gradient(135deg, var(--nm-gold-soft), var(--nm-accent-soft));
  color: var(--nm-ink);
  cursor: pointer;
  font: 400 11.5px/1.5 var(--nm-body);
  letter-spacing: .06em;
  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, transform 160ms ease;
}
.nm-btn:hover { border-color: var(--nm-gold); background: var(--nm-accent-mid); transform: translateY(-1px); }
.nm-btn:disabled { opacity: .45; cursor: default; transform: none; }
.nm-btn-ghost { border-color: var(--nm-rule); background: transparent; color: var(--nm-ink2); }
.nm-btn-ghost:hover { border-color: var(--nm-gold); color: var(--nm-ink); background: var(--nm-gold-soft); }
.nm-btn-danger { border-color: var(--nm-danger); color: var(--nm-danger); background: transparent; }
.nm-btn-sm { padding: 2px 9px; font-size: 10.5px; }
.nm-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.nm-spacer { flex: 1; }
.nm-muted { color: var(--nm-ink2); font-size: 12px; }
.nm-notice { margin: 8px 0; padding: 8px 12px; border-radius: 6px; border: 1px solid var(--nm-gold-rule); background: var(--nm-gold-soft); font-size: 12px; color: var(--nm-ink); }
.nm-inline-msg { font-size: 12px; color: var(--nm-gold); padding: 2px 9px; border-radius: 4px; background: var(--nm-gold-soft); }
.nm-alert-warn { margin: 10px 0; padding: 10px 12px; border-radius: 6px; border: 1px solid var(--nm-warn); background: color-mix(in srgb, var(--nm-warn) 12%, transparent); color: var(--nm-ink); font-size: 12.5px; }
.nm-spec-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-top: 10px; }
.nm-spec-card {
  border: 1px solid var(--nm-rule-strong);
  border-radius: 8px;
  padding: 11px 13px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--nm-gold) 5%, var(--nm-ticket)), var(--nm-ticket));
}
.nm-diff-del { color: var(--nm-danger); font-size: 12px; padding: 2px 7px; border-left: 2px solid var(--nm-danger); margin: 3px 0; }
.nm-diff-add { color: var(--nm-gold); font-size: 12px; padding: 2px 7px; border-left: 2px solid var(--nm-gold); margin: 3px 0; }
.nm-footer-mark { text-align: center; margin-top: 24px; font: 400 10.5px/1.4 var(--nm-serif); letter-spacing: .2em; color: var(--nm-gold); opacity: .75; }

/* Antique Stationery Props (Crimson Wax Seal & Brass Ribbon Key) */
.nm-seal-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.nm-wax-seal-img {
  width: 60px;
  height: 60px;
  object-fit: contain;
  flex: 0 0 auto;
  filter: drop-shadow(0 6px 14px rgba(10, 4, 14, 0.42));
}
.nm-wax-seal-mini {
  width: 30px;
  height: 30px;
  object-fit: contain;
  vertical-align: middle;
  margin-right: 6px;
  filter: drop-shadow(0 3px 8px rgba(10, 4, 14, 0.34));
}
.nm-brass-key-accent {
  height: 40px;
  width: auto;
  object-fit: contain;
  flex: 0 0 auto;
  transform: rotate(-10deg);
  filter: drop-shadow(0 4px 10px rgba(10, 5, 14, 0.32));
  pointer-events: none;
  user-select: none;
}

/* «03 图谱» Four-Tier Genealogy Tree & Celestial Astrolabe */
/* «03 图谱» Tidy Relational Atlas: midnight dot-grid board + gilt card pills */
.nm-atlas-bar {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--nm-gold) 16%, var(--nm-rule));
  background: color-mix(in srgb, var(--nm-card) 72%, transparent);
}
.nm-atlas-sep { width: 1px; height: 14px; background: var(--nm-rule-strong); margin: 0 3px; }
.nm-atlas-legend-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid var(--nm-rule);
  background: transparent;
  color: var(--nm-ink2);
  cursor: pointer;
  font: 400 10.5px/1.5 var(--nm-body);
  opacity: .58;
  transition: opacity 160ms ease, border-color 160ms ease, background-color 160ms ease;
}
.nm-atlas-legend-btn.nm-on {
  opacity: 1;
  color: var(--nm-ink);
  border-color: var(--nm-gold-rule);
  background: var(--nm-gold-soft);
}
.nm-atlas-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; box-sizing: border-box; }
.nm-dot-sup { background: var(--nm-edge-sup); }
.nm-dot-dig { background: var(--nm-edge-dig); box-shadow: 0 0 6px color-mix(in srgb, var(--nm-edge-dig) 60%, transparent); }
.nm-dot-man { background: var(--nm-edge-man); }
.nm-dot-inf { background: transparent; border: 1.5px dashed var(--nm-edge-inf); }

.nm-atlas-stage {
  position: relative;
  border: 1px solid color-mix(in srgb, var(--nm-gold) 30%, transparent);
  border-radius: 12px;
  background-color: var(--nm-atlas-canvas);
  background-image:
    radial-gradient(circle at 1px 1px, var(--nm-atlas-dot) 1.1px, transparent 1.5px),
    radial-gradient(ellipse 72% 66% at 50% 38%, var(--nm-atlas-canvas-glow), transparent 78%);
  background-size: 22px 22px, 100% 100%;
  overflow: hidden;
  cursor: grab;
  user-select: none;
  box-shadow: inset 0 0 70px var(--nm-atlas-inset);
}
.nm-atlas-stage.nm-dragging { cursor: grabbing; }
.nm-atlas-svg { width: 100%; height: auto; display: block; }

.nm-atlas-divider { stroke: var(--nm-atlas-zone-line); stroke-width: 1; stroke-dasharray: 2 7; stroke-linecap: round; }
.nm-atlas-zone-label {
  fill: var(--nm-atlas-zone-text);
  font: 500 11.5px/1 var(--nm-body);
  letter-spacing: .1em;
}
.nm-atlas-orbit { fill: none; stroke: color-mix(in srgb, var(--nm-gold) 30%, transparent); stroke-width: 1; stroke-dasharray: 3 7; opacity: .75; }

.nm-atlas-edge {
  fill: none;
  stroke-linecap: round;
  transition: opacity 180ms ease, stroke-width 180ms ease;
}
.nm-edge-supersedes { stroke: var(--nm-edge-sup); stroke-width: 1.8; stroke-dasharray: 5 4; opacity: .92; }
.nm-edge-digested { stroke: var(--nm-edge-dig); stroke-width: 1.9; opacity: .94; }
.nm-edge-manual, .nm-edge-wikilink { stroke: var(--nm-edge-man); stroke-width: 1.9; opacity: .94; }
.nm-edge-inferred { stroke: var(--nm-edge-inf); stroke-width: 1.5; stroke-dasharray: 3.5 4; opacity: .84; }
.nm-edge-lit { stroke-width: 2.6; opacity: 1 !important; filter: drop-shadow(0 0 4px rgba(147, 188, 242, 0.42)); }
.nm-atlas-dim { opacity: .15 !important; }

.nm-atlas-node { cursor: pointer; transition: opacity 160ms ease; }
.nm-node-pill {
  fill: var(--nm-atlas-pill-bg);
  stroke: color-mix(in srgb, var(--nm-node-tone, var(--nm-gold)) 58%, var(--nm-atlas-pill-stroke));
  stroke-width: 1.15;
  transition: fill 160ms ease, stroke-width 160ms ease, stroke 160ms ease;
}
.nm-node-hub .nm-node-pill { fill: var(--nm-atlas-pill-bg-hub); stroke-width: 1.4; }
.nm-atlas-node:hover .nm-node-pill { stroke: var(--nm-node-tone, var(--nm-gold)); stroke-width: 1.9; }
.nm-node-sel-pill {
  fill: color-mix(in srgb, var(--nm-node-tone, var(--nm-gold)) 24%, var(--nm-atlas-pill-bg-hub)) !important;
  stroke: var(--nm-node-tone, var(--nm-gold)) !important;
  stroke-width: 2 !important;
}
.nm-node-faded .nm-node-pill { stroke-dasharray: 4 3; }
.nm-node-halo { fill: none; stroke-width: 1.1; opacity: .5; pointer-events: none; }
.nm-node-halo-pin { opacity: .78; stroke-dasharray: 2 3; }
.nm-node-halo-sel {
  stroke-width: 1.8;
  opacity: 1;
  filter: drop-shadow(0 0 6px color-mix(in srgb, var(--nm-gold) 55%, transparent));
}
.nm-node-dot, .nm-pin-dot { pointer-events: none; }
.nm-node-label {
  fill: var(--nm-atlas-pill-text);
  font: 500 12.5px/1 var(--nm-body);
  letter-spacing: .012em;
  pointer-events: none;
}
.nm-atlas-hint {
  padding: 2px 16px 11px;
  font: 400 10.5px/1.5 var(--nm-body);
  color: var(--nm-atlas-zone-text);
  opacity: .86;
  pointer-events: none;
}

.nm-atlas-inspector {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--nm-gold-rule);
}
.nm-link-drawer {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 7px;
  border: 1px dotted color-mix(in srgb, var(--nm-thread) 56%, var(--nm-gold-rule));
  background: color-mix(in srgb, var(--nm-surface) 88%, transparent);
}
.nm-link-jump {
  background: none;
  border: none;
  padding: 0;
  color: var(--nm-ink);
  cursor: pointer;
  font: inherit;
}
.nm-link-jump:hover { color: var(--nm-gold); }
.nm-link-del {
  background: none;
  border: none;
  padding: 0 2px;
  color: var(--nm-thread);
  cursor: pointer;
  font-size: 10px;
}
.nm-metab-card {
  margin-top: 8px;
  padding: 9px 12px;
  border-radius: 7px;
  border: 1px solid var(--nm-gold-rule);
  background: color-mix(in srgb, var(--nm-gold) 6%, var(--nm-ticket));
}
.nm-rel-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 6px; }
.nm-rel-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--nm-rule);
  background: var(--nm-card);
  font-size: 12px;
}
.nm-rel-kind { font: 500 10px/1 var(--nm-mono); color: var(--nm-gold); }
.nm-rel-reason { font-size: 11px; color: var(--nm-ink2); }
.nm-settings {
  margin-top: 4px;
}
.nm-settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 10px;
  margin-top: 10px;
}
.nm-setting-row {
  padding: 9px 11px;
  border-radius: 6px;
  border: 1px solid var(--nm-rule);
  background: var(--nm-card);
}
.nm-setting-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.nm-setting-label { font-size: 12.5px; color: var(--nm-ink); }
.nm-setting-source {
  font-size: 10.5px;
  color: var(--nm-gold);
  border: 1px solid var(--nm-gold-rule);
  border-radius: 999px;
  padding: 1px 7px;
  white-space: nowrap;
}
.nm-setting-key {
  font: 400 10.5px/1.4 var(--nm-mono);
  color: var(--nm-ink2);
  opacity: .82;
  margin-top: 2px;
}
.nm-setting-control { margin-top: 6px; }
.nm-setting-control .nm-input { width: 120px; }
.nm-setting-desc { font-size: 11.5px; color: var(--nm-ink2); margin-top: 6px; line-height: 1.5; }
.nm-setting-hint { font-size: 11px; color: var(--nm-ink2); margin-top: 4px; opacity: .86; }
.nm-setting-host {
  margin-top: 12px;
  padding: 9px 11px;
  border-radius: 6px;
  border: 1px dashed var(--nm-rule);
  color: var(--nm-ink2);
  font-size: 11.5px;
  line-height: 1.7;
}
.nm-setting-host-row { overflow-wrap: anywhere; }

/* 07 Dream Layer (proposal timeline, confirm gate, ledger, read-only echo) */
.nm-dream { display: flex; flex-direction: column; gap: 12px; }
.nm-dream-toolbar {
  padding: 10px 12px;
  border: 1px solid var(--nm-rule);
  border-radius: 7px;
  background: var(--nm-card);
}
.nm-dream-sub { font: 400 11.5px/1.6 var(--nm-body); color: var(--nm-ink2); }
.nm-dream-run-line { font: 500 12px/1.6 var(--nm-serif); color: var(--nm-ink); }
.nm-dream-block { padding-top: 4px; }
.nm-dream-list { display: flex; flex-direction: column; gap: 10px; margin-top: 8px; }
.nm-dream-card {
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid var(--nm-rule);
  border-left: 2.5px solid var(--nm-accent);
  background: var(--nm-ticket);
}
.nm-dream-ended { opacity: .72; border-left-color: var(--nm-rule-strong); }
.nm-dream-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.nm-dream-title { flex: 1 1 120px; min-width: 0; font: 600 13.5px/1.45 var(--nm-serif); color: var(--nm-ink); }
.nm-dream-status { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); white-space: nowrap; }
.nm-dream-confirm {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 5px;
  border: 1px dashed var(--nm-gold-rule);
  background: var(--nm-gold-soft);
}
.nm-dream-tombstone {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px dotted var(--nm-rule);
  background: color-mix(in srgb, var(--nm-surface) 70%, transparent);
}
.nm-dream-ledger { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.nm-dream-ledger-row {
  padding: 7px 9px;
  border-radius: 5px;
  border: 1px solid var(--nm-rule);
  background: var(--nm-card);
}
.nm-dream-ledger-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.nm-dream-ledger-time { font: 400 10px/1.4 var(--nm-mono); color: var(--nm-ink2); }
.nm-dream-ledger-reason { font: 500 11.5px/1.5 var(--nm-serif); color: var(--nm-ink); margin-top: 3px; }
.nm-dream-ledger-diff { font: 400 11px/1.55 var(--nm-body); color: var(--nm-ink2); margin-top: 2px; overflow-wrap: anywhere; }
.nm-dream-echo-note { margin: 0 0 8px; font: 400 11px/1.6 var(--nm-body); color: var(--nm-ink2); }
.nm-dream-echo-card {
  margin-top: 8px;
  padding: 9px 11px;
  border-radius: 6px;
  border: 1px dotted var(--nm-gold-rule);
  background: color-mix(in srgb, var(--nm-gold) 5%, var(--nm-ticket));
}

/* Quiet editorial motion: panes settle in, covers catch a sliver of light. */
@keyframes nm-rise-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
.nm-frame { animation: nm-rise-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both; }
.nm-btn:focus-visible, .nm-navbtn:focus-visible, .nm-catalog-row:focus-visible, .nm-book-card:focus-visible, .nm-drawer-head:focus-visible, .nm-tocbtn:focus-visible, .nm-title-edit-btn:focus-visible, .nm-atlas-legend-btn:focus-visible {
  outline: 1.5px solid var(--nm-gold);
  outline-offset: 2px;
}
.nm-book-card::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  background: linear-gradient(108deg, transparent 40%, rgba(255, 240, 210, 0.15) 50%, transparent 60%);
  transform: translateX(-130%);
  transition: transform 720ms cubic-bezier(0.22, 1, 0.36, 1);
}
.nm-book-card:hover::after { transform: translateX(130%); }
.nm-brass-key-accent { transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1); }
.nm-sec-head:hover .nm-brass-key-accent { transform: rotate(-3deg) scale(1.06); }

@media (prefers-reduced-motion: reduce) {
  .nm-book-card, .nm-book-img, .nm-ticket-stamp-frame, .nm-collector-ticket, .nm-btn, .nm-navbtn, .nm-atlas-edge, .nm-atlas-node, .nm-brass-key-accent { transition: none !important; transform: none !important; }
  .nm-book-card::after { display: none !important; }
  .nm-frame { animation: none !important; }
}
`
