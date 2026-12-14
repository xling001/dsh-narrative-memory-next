/**
 * Classical Editorial, Botanical Line-Art SVGs & Babel Collector's Ticket
 * Design System (`src/ui/theme.ts`).
 *
 * Visual anchors:
 *  - 19th-century European literary supplement (`HEIMA ILLUSTRÉ`) double-hairline masthead
 *  - Botanical specimen fine linework (`FLORA`) — monochrome 0.9px vector strokes
 *  - Scalloped-corner collector's ticket stub (`Yau & Kael Cinema` / Library of Babel)
 *  - Forking-vine 1-hop neighborhood graph (`The Garden of Forking Paths`)
 */

import './react-env.js'
import {
  formatShortStubDate,
  kindLabel,
  provLabel,
  relationLabel,
  shortTicketCode,
  trackLabel,
  type NeighborhoodEdge,
  type PanelMemory,
} from './api.js'
import type { Child, VNode } from './react-env.js'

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

/** Symmetrical botanical iris/olive flourish flanking mastheads and section dividers. */
export function BotanicalFlourish(props: { label?: string; wide?: boolean }): VNode {
  const w = props.wide ? 110 : 68
  const sprig = (flip: boolean): VNode =>
    h(
      'svg',
      {
        width: w,
        height: 16,
        viewBox: '0 0 88 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 0.85,
        strokeLinecap: 'round',
        className: 'nm-flourish-svg',
        style: flip ? { transform: 'scaleX(-1)' } : undefined,
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2 8 C20 8, 34 8, 84 8' }),
      h('path', { d: 'M24 8 C30 3, 38 3, 44 7' }),
      h('path', { d: 'M34 8 C40 13, 48 13, 54 9' }),
      h('path', { d: 'M56 8 C61 4, 68 4, 73 7.5' }),
      h('circle', { cx: 81, cy: 8, r: 1.3, fill: 'currentColor', stroke: 'none' }),
    )
  return h(
    'div',
    { className: 'nm-flourish' },
    sprig(false),
    props.label ? h('span', { className: 'nm-flourish-label' }, props.label) : h('span', { className: 'nm-flourish-dot' }, '✦'),
    sprig(true),
  )
}

/** Forking vine botanical arch header for «The Garden of Forking Paths» settings page. */
export function GardenVineArch(): VNode {
  return h(
    'svg',
    {
      className: 'nm-garden-arch',
      viewBox: '0 0 420 56',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 0.9,
      strokeLinecap: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: 'M14 50 C14 22, 64 10, 210 10 C356 10, 406 22, 406 50' }),
    h('path', { d: 'M32 50 C48 28, 92 20, 210 18 C328 20, 372 28, 388 50', opacity: 0.45 }),
    h('path', { d: 'M122 14 C132 5, 146 6, 152 12' }),
    h('path', { d: 'M298 14 C288 5, 274 6, 268 12' }),
    h('path', { d: 'M172 11 C182 3, 194 4, 200 10' }),
    h('path', { d: 'M248 11 C238 3, 226 4, 220 10' }),
    h('circle', { cx: 210, cy: 10, r: 2.6 }),
    h('circle', { cx: 210, cy: 10, r: 0.9, fill: 'currentColor', stroke: 'none' }),
    h('path', { d: 'M203 18 L210 14 L217 18', opacity: 0.6 }),
  )
}

/** Classical 1px monochrome line-art emblem per memory kind. */
export function SpecimenCrest(props: { kind: string }): VNode {
  const k = props.kind
  let paths: Child[]
  if (k === 'decision') {
    // Ornate key: settled choice & reversal
    paths = [
      h('circle', { cx: 7, cy: 10, r: 3.3 }),
      h('path', { d: 'M10.3 10h7.2M15 10v2.6M17.2 10v2' }),
    ]
  } else if (k === 'verbatim') {
    // Celestial astrolabe star-lens: grounded living moment
    paths = [
      h('circle', { cx: 10, cy: 10, r: 5.2, opacity: 0.55 }),
      h('path', { d: 'M10 3v14M3 10h14' }),
      h('circle', { cx: 10, cy: 10, r: 1.5, fill: 'currentColor', stroke: 'none' }),
    ]
  } else if (k === 'habit') {
    // Lunar phase ring: recurring pattern across sessions
    paths = [
      h('circle', { cx: 10, cy: 10, r: 6, opacity: 0.45 }),
      h('path', { d: 'M11.6 5.4a4.8 4.8 0 1 0 0 9.2 3.7 3.7 0 1 1 0-9.2z' }),
    ]
  } else if (k === 'motif') {
    // Intertwined twin botanical vines: woven thread
    paths = [
      h('path', { d: 'M4 15 C7 11, 13 9, 16 5' }),
      h('path', { d: 'M4 5 C8 8, 12 12, 16 15', opacity: 0.6 }),
      h('circle', { cx: 10, cy: 10, r: 1.4 }),
    ]
  } else {
    // Delicate fern frond: note
    paths = [
      h('path', { d: 'M5 15 C7 10, 11 7, 15 4' }),
      h('path', { d: 'M7.5 11.5 L5.5 9.5M10 9.2 L8 7.2M12.3 7.2 L10.5 5.4' }),
      h('path', { d: 'M8.5 11.5 L11 12.2M10.8 9.2 L13.2 9.8' }),
    ]
  }

  return h(
    'svg',
    {
      width: 18,
      height: 18,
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

/** 1-Hop Forking Path Botanical Relationship Drawer (`The Garden of Forking Paths`). */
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
    h('div', { className: 'nm-forkhead' }, '关联脉络'),
    ...props.edges.map((edge, idx) =>
      h(
        'div',
        { key: `${edge.relation}-${edge.targetId}-${String(idx)}`, className: 'nm-forkrow' },
        h(
          'svg',
          {
            width: 24,
            height: 28,
            viewBox: '0 0 24 28',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 0.95,
            className: 'nm-forkvine',
            'aria-hidden': 'true',
          },
          h('path', { d: 'M6 0 L6 14 C6 20, 12 20, 20 20' }),
          h('circle', { cx: 20, cy: 20, r: 2.2, fill: 'currentColor', stroke: 'none' }),
          h('path', { d: 'M6 10 C10 8, 12 6, 13 4', opacity: 0.55 }),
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

/** Library of Babel Scalloped-Corner Collector's Ticket Card. */
export function CollectorTicket(props: {
  memory: PanelMemory
  actions?: Child
  neighborhood?: readonly NeighborhoodEdge[] | null
  neighborhoodLoading?: boolean
  onJumpEdge?: (edge: NeighborhoodEdge) => void
}): VNode {
  const m = props.memory
  const parts = m.body.split(/\n(?=##\s+后来再看)/)
  const mainBody = parts[0] ?? m.body
  const revisits = parts.slice(1)

  return h(
    'article',
    { className: `nm-collector-ticket ${m.status === 'superseded' ? 'nm-ticket-void' : ''}` },
    h(
      'div',
      { className: 'nm-ticket-inner' },
      h(
        'header',
        { className: 'nm-ticket-head' },
        h(SpecimenCrest, { kind: m.kind }),
        h('span', { className: 'nm-ticket-title' }, m.title),
        h('span', { className: 'nm-stamp' }, kindLabel(m.kind)),
        m.status === 'superseded' ? h('span', { className: 'nm-stamp nm-stamp-void' }, '已作废') : null,
        m.status === 'digested' ? h('span', { className: 'nm-stamp' }, '已织合') : null,
      ),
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

export const CLIENT_CSS = `
.nm-page, .nm-tab {
  --nm-serif: "Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif;
  --nm-body: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif;
  --nm-mono: ui-monospace, "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
  --nm-surface: color-mix(in srgb, var(--dsw-alias-surface-primary, #1B1820) 96%, #2A2334);
  --nm-card: color-mix(in srgb, var(--dsw-alias-surface-secondary, #221E29) 92%, #2E273B);
  --nm-ticket: color-mix(in srgb, var(--dsw-alias-surface-secondary, #24202D) 94%, #312940);
  --nm-ink: var(--dsw-alias-label-primary, #ECE7F2);
  --nm-ink2: color-mix(in srgb, var(--dsw-alias-label-secondary, #B5ADC2) 92%, var(--nm-ink));
  --nm-accent: #B5A8D5;
  --nm-accent-soft: color-mix(in srgb, var(--nm-accent) 15%, transparent);
  --nm-accent-mid: color-mix(in srgb, var(--nm-accent) 26%, transparent);
  --nm-rule: color-mix(in srgb, var(--nm-ink) 16%, transparent);
  --nm-rule-strong: color-mix(in srgb, var(--nm-accent) 38%, transparent);
  --nm-flora: color-mix(in srgb, var(--nm-accent) 34%, transparent);
  --nm-warn: #D49B6A;
  --nm-danger: #D97A7A;
  color: var(--nm-ink);
  background-color: var(--nm-surface);
  background-image: url("${PAPER_GRAIN_SVG}");
  font-family: var(--nm-body);
  font-size: 13px;
  line-height: 1.8;
  box-sizing: border-box;
}

@media (prefers-color-scheme: light) {
  .nm-page, .nm-tab {
    --nm-surface: color-mix(in srgb, var(--dsw-alias-surface-primary, #F7F3EB) 94%, #EFE8D9);
    --nm-card: color-mix(in srgb, var(--dsw-alias-surface-secondary, #FCF9F2) 96%, #F3ECE0);
    --nm-ticket: #FDFBF6;
    --nm-ink: #241F29;
    --nm-ink2: #574F63;
    --nm-accent: #6A5594;
    --nm-rule: rgba(58, 46, 74, 0.17);
    --nm-rule-strong: rgba(106, 85, 148, 0.36);
    --nm-flora: rgba(106, 85, 148, 0.30);
    --nm-warn: #9E622B;
    --nm-danger: #A63A3A;
  }
}

:root[data-theme="light"] .nm-page, :root[data-theme="light"] .nm-tab,
.light .nm-page, .light .nm-tab {
  --nm-surface: #F7F3EB;
  --nm-card: #FCF9F2;
  --nm-ticket: #FDFBF6;
  --nm-ink: #241F29;
  --nm-ink2: #574F63;
  --nm-accent: #6A5594;
  --nm-rule: rgba(58, 46, 74, 0.17);
  --nm-rule-strong: rgba(106, 85, 148, 0.36);
  --nm-flora: rgba(106, 85, 148, 0.30);
  --nm-warn: #9E622B;
  --nm-danger: #A63A3A;
}

.nm-page { height: 100%; overflow-y: auto; padding: 24px 28px 48px; }
.nm-shell { max-width: 820px; margin: 0 auto; }
.nm-tab { height: 100%; overflow-y: auto; padding: 14px 16px 40px; }

/* Editorial Masthead & Botanical Flourish */
.nm-masthead { border-top: 2px solid var(--nm-rule-strong); border-bottom: 1px solid var(--nm-rule); padding: 8px 0 12px; margin-bottom: 14px; text-align: center; }
.nm-mast-meta { display: flex; justify-content: space-between; align-items: center; font: 400 10px/1.4 var(--nm-mono); letter-spacing: .12em; color: var(--nm-ink2); padding-bottom: 8px; border-bottom: 1px solid var(--nm-rule); }
.nm-mast-title { margin: 10px 0 4px; font: 600 22px/1.3 var(--nm-serif); letter-spacing: .16em; color: var(--nm-ink); }
.nm-mast-sub { font: 400 11px/1.5 var(--nm-serif); letter-spacing: .14em; color: var(--nm-ink2); }

.nm-flourish { display: flex; align-items: center; justify-content: center; gap: 10px; margin: 6px 0; color: var(--nm-flora); }
.nm-flourish-svg { flex: 0 0 auto; }
.nm-flourish-label { font: 400 10.5px/1.4 var(--nm-serif); letter-spacing: .18em; color: var(--nm-ink2); }
.nm-flourish-dot { font-size: 10px; color: var(--nm-accent); opacity: .75; }

.nm-garden-arch { display: block; width: 100%; max-width: 440px; height: 48px; margin: 0 auto 4px; color: var(--nm-flora); }

/* Navigation */
.nm-nav { display: flex; justify-content: center; gap: 6px; flex-wrap: wrap; padding: 8px 0; border-top: 1px solid var(--nm-rule); border-bottom: 1px solid var(--nm-rule); margin-bottom: 18px; }
.nm-navbtn { display: inline-flex; align-items: baseline; gap: 5px; padding: 4px 12px; background: transparent; border: 1px solid transparent; border-radius: 999px; cursor: pointer; color: var(--nm-ink2); font: 400 12.5px/1.6 var(--nm-serif); letter-spacing: .08em; transition: all .15s ease; }
.nm-navbtn:hover { color: var(--nm-ink); border-color: var(--nm-rule); }
.nm-navbtn.nm-on { color: var(--nm-ink); border-color: var(--nm-accent); background: var(--nm-accent-soft); }
.nm-navnum { font: 400 9.5px/1 var(--nm-mono); color: var(--nm-accent); opacity: .85; }

/* Framed Panels & Specimen Sections */
.nm-frame { position: relative; border: 1px solid var(--nm-rule-strong); border-radius: 10px; background: var(--nm-card); padding: 16px 18px; margin-bottom: 16px; box-shadow: inset 0 0 0 3px var(--nm-surface), inset 0 0 0 4px var(--nm-rule); }
.nm-sec-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 1px dotted var(--nm-rule); }
.nm-sec-title { font: 600 14px/1.4 var(--nm-serif); letter-spacing: .1em; color: var(--nm-ink); }
.nm-sec-sub { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); }

/* Catalog Leader Rows */
.nm-catalog-row { display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 8px 6px; background: transparent; border: none; border-radius: 6px; cursor: pointer; text-align: left; color: var(--nm-ink); font: inherit; transition: background .15s ease; }
.nm-catalog-row:hover { background: var(--nm-accent-soft); }
.nm-catalog-row.nm-on { background: var(--nm-accent-soft); box-shadow: inset 2px 0 0 var(--nm-accent); }
.nm-leader { flex: 1; border-bottom: 1px dotted var(--nm-rule); transform: translateY(-3px); min-width: 16px; }
.nm-row-num { font: 400 10px/1 var(--nm-mono); color: var(--nm-accent); }
.nm-row-meta { font: 400 11px/1.5 var(--nm-body); color: var(--nm-ink2); white-space: nowrap; }

/* Babel Collector's Scalloped Ticket Card */
.nm-ticket-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.nm-collector-ticket {
  position: relative;
  padding: 5px;
  border: 1px solid var(--nm-rule-strong);
  background:
    radial-gradient(circle 7px at 0 0, var(--nm-surface) 98%, transparent 100%),
    radial-gradient(circle 7px at 100% 0, var(--nm-surface) 98%, transparent 100%),
    radial-gradient(circle 7px at 0 100%, var(--nm-surface) 98%, transparent 100%),
    radial-gradient(circle 7px at 100% 100%, var(--nm-surface) 98%, transparent 100%),
    var(--nm-ticket);
  border-radius: 4px;
  margin: 8px 0;
}
.nm-ticket-void { opacity: .76; }
.nm-ticket-inner { border: 1px solid var(--nm-rule); padding: 11px 13px 9px; }
.nm-ticket-head { display: flex; align-items: center; gap: 7px; margin-bottom: 7px; }
.nm-crest { flex: 0 0 auto; color: var(--nm-accent); }
.nm-ticket-title { flex: 1; min-width: 0; font: 600 13.5px/1.45 var(--nm-serif); color: var(--nm-ink); }
.nm-ticket-void .nm-ticket-title { text-decoration: line-through; color: var(--nm-ink2); }
.nm-ticket-body { margin: 0 0 8px; font: 400 13px/1.85 var(--nm-body); color: var(--nm-ink); white-space: pre-wrap; }
.nm-ticket-stub { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 9px; padding-top: 7px; border-top: 1px dashed var(--nm-rule-strong); }
.nm-stub-code { font: 400 9.5px/1.4 var(--nm-mono); letter-spacing: .06em; color: var(--nm-ink2); }
.nm-stub-actions { display: flex; align-items: center; gap: 6px; }

/* Collapsible Catalogue List Rows */
.nm-cat-list { display: flex; flex-direction: column; }
.nm-cat-item { border-bottom: 1px dotted var(--nm-rule); }
.nm-cat-item:last-child { border-bottom: none; }
.nm-cat-row {
  width: 100%; display: flex; align-items: center; gap: 8px;
  padding: 9px 6px; background: none; border: none; color: inherit;
  cursor: pointer; text-align: left; font: inherit;
}
.nm-cat-row:hover { background: var(--nm-accent-soft); border-radius: 4px; }
.nm-cat-title { flex: 1; min-width: 0; font: 500 13px/1.45 var(--nm-serif); color: var(--nm-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nm-cat-void .nm-cat-title { text-decoration: line-through; color: var(--nm-ink2); }
.nm-cat-meta { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); white-space: nowrap; }
.nm-cat-chevron { color: var(--nm-accent); font-size: 11px; width: 12px; text-align: center; }
.nm-cat-body { padding: 2px 0 10px 6px; }

/* Stamps & Quotes */
.nm-stamp { padding: 1px 6px; border-radius: 3px; border: 1px solid var(--nm-rule-strong); font: 400 10px/1.4 var(--nm-body); color: var(--nm-accent); white-space: nowrap; }
.nm-stamp-void { border-style: dotted; color: var(--nm-ink2); }
.nm-quote { margin: 6px 0 8px; padding: 7px 11px; border-left: 2px solid var(--nm-accent); background: var(--nm-accent-soft); border-radius: 4px; font: 400 12.5px/1.8 var(--nm-serif); color: var(--nm-ink2); }
.nm-qmark { color: var(--nm-accent); font-weight: 700; margin-right: 3px; }
.nm-voidnote { font: 400 11.5px/1.6 var(--nm-body); color: var(--nm-warn); margin-bottom: 6px; }
.nm-revisit-box { margin-top: 8px; padding-top: 7px; border-top: 1px dotted var(--nm-rule); font: 400 12.5px/1.8 var(--nm-body); color: var(--nm-ink2); white-space: pre-wrap; }

/* Forking Path 1-Hop Vine */
.nm-forkpath { margin-top: 8px; padding: 8px 10px; border-radius: 6px; background: var(--nm-surface); border: 1px dotted var(--nm-rule-strong); }
.nm-forkhead { font: 400 10px/1.4 var(--nm-serif); letter-spacing: .12em; color: var(--nm-accent); margin-bottom: 6px; }
.nm-forkrow { display: flex; align-items: flex-start; gap: 4px; margin-bottom: 4px; }
.nm-forkvine { flex: 0 0 auto; color: var(--nm-flora); margin-top: -2px; }
.nm-forkcard { flex: 1; text-align: left; padding: 5px 8px; border-radius: 5px; border: 1px solid var(--nm-rule); background: var(--nm-card); color: var(--nm-ink); cursor: pointer; font: inherit; }
.nm-forkcard:hover { border-color: var(--nm-accent); }
.nm-forkwarn { border-color: var(--nm-warn); }
.nm-forkmeta { display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; }
.nm-forkrel { font-size: 10px; color: var(--nm-accent); font-family: var(--nm-mono); }
.nm-forktitle { font-weight: 500; }
.nm-forkexcerpt { font-size: 11px; color: var(--nm-ink2); margin-top: 2px; }

/* Interweaving Marginalia Letterbox */
.nm-note-card { border: 1px solid var(--nm-rule); border-left: 2.5px solid var(--nm-accent); border-radius: 6px; background: var(--nm-ticket); padding: 9px 11px; margin-bottom: 9px; }
.nm-note-target { display: inline-block; margin-bottom: 4px; padding: 1px 6px; border-radius: 3px; background: var(--nm-accent-soft); color: var(--nm-accent); font: 400 10px/1.4 var(--nm-mono); }
.nm-note-text { margin: 0; font: 400 13px/1.8 var(--nm-body); color: var(--nm-ink); white-space: pre-wrap; }
.nm-reply-box { margin-top: 7px; padding: 6px 10px; border-radius: 5px; background: var(--nm-surface); border-left: 1.5px dotted var(--nm-rule-strong); font: 400 12px/1.75 var(--nm-body); color: var(--nm-ink2); }
.nm-reply-line { margin: 2px 0; }
.nm-reply-arrow { color: var(--nm-accent); margin-right: 5px; }

/* Controls, Inputs, Pills, Alerts */
.nm-toc { position: sticky; top: -14px; z-index: 4; display: flex; gap: 8px; flex-wrap: wrap; padding: 8px 4px; margin: 0 -4px 12px; backdrop-filter: blur(8px); background: color-mix(in srgb, var(--nm-surface) 88%, transparent); border-bottom: 1px dashed var(--nm-rule); }
.nm-tocbtn { background: none; border: none; padding: 1px 4px; cursor: pointer; font: 400 11.5px/1.4 var(--nm-serif); color: var(--nm-ink); letter-spacing: .06em; }
.nm-tocbtn.nm-tocempty { color: var(--nm-ink2); opacity: .7; }
.nm-tocbtn.nm-on { color: var(--nm-accent); text-decoration: underline; text-underline-offset: 4px; }

.nm-textarea, .nm-input { width: 100%; box-sizing: border-box; background: var(--nm-ticket); color: var(--nm-ink); border: 1px solid var(--nm-rule-strong); border-radius: 6px; padding: 8px 10px; font: 400 13px/1.75 var(--nm-body); }
.nm-textarea:focus, .nm-input:focus { outline: none; border-color: var(--nm-accent); box-shadow: 0 0 0 2px var(--nm-accent-soft); }
.nm-btn { padding: 4px 12px; border-radius: 999px; border: 1px solid var(--nm-accent); background: var(--nm-accent-soft); color: var(--nm-ink); cursor: pointer; font: 400 11.5px/1.5 var(--nm-body); letter-spacing: .05em; }
.nm-btn:hover { background: var(--nm-accent-mid); }
.nm-btn:disabled { opacity: .45; cursor: default; }
.nm-btn-ghost { border-color: var(--nm-rule); background: transparent; color: var(--nm-ink2); }
.nm-btn-ghost:hover { border-color: var(--nm-accent); color: var(--nm-ink); }
.nm-btn-danger { border-color: var(--nm-danger); color: var(--nm-danger); background: transparent; }
.nm-btn-sm { padding: 2px 8px; font-size: 10.5px; }
.nm-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.nm-spacer { flex: 1; }
.nm-muted { color: var(--nm-ink2); font-size: 12px; }
.nm-notice { margin: 8px 0; padding: 7px 11px; border-radius: 6px; border: 1px solid var(--nm-rule-strong); background: var(--nm-accent-soft); font-size: 12px; color: var(--nm-ink); }
.nm-inline-msg { font-size: 12px; color: var(--nm-accent); padding: 2px 8px; border-radius: 4px; background: var(--nm-accent-soft); }
.nm-alert-warn { margin: 10px 0; padding: 10px 12px; border-radius: 6px; border: 1px solid var(--nm-warn); background: color-mix(in srgb, var(--nm-warn) 12%, transparent); color: var(--nm-ink); font-size: 12.5px; }
.nm-spec-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; margin-top: 8px; }
.nm-spec-card { border: 1px solid var(--nm-rule); border-radius: 8px; padding: 10px 12px; background: var(--nm-ticket); }
.nm-diff-del { color: var(--nm-danger); font-size: 12px; padding: 2px 6px; border-left: 2px solid var(--nm-danger); margin: 3px 0; }
.nm-diff-add { color: var(--nm-accent); font-size: 12px; padding: 2px 6px; border-left: 2px solid var(--nm-accent); margin: 3px 0; }
.nm-footer-mark { text-align: center; margin-top: 22px; font: 400 10.5px/1.4 var(--nm-serif); letter-spacing: .16em; color: var(--nm-ink2); opacity: .75; }
`
