/**
 * Botanical Herbarium & Dual-Time Garden Stylesheet (`src/ui/theme.ts`):
 *  - Dual-Time Tokens:
 *      • Night (default): Summer Twilight Wisteria (`夏夜紫藤`) — warm dusk plum,
 *        moonlight rice paper ink, dew-moss green, firefly harvest gold, soft lilac.
 *      • Day (`prefers-color-scheme: light` / `.light`): Sunny Rice-Paper Garden
 *        (`晴日草园`) — warm xuan paper, deep forest ink, deep moss, harvest gold.
 *  - Restrained editorial reading panes (no heavy corner filigree on prose cards),
 *    refined SUNPRINTS collector tickets with perforated stubs, vertical right-edge
 *    stitched botanical bookmark rail (sticky, zero `position: fixed`), and
 *    organic Rhizome & Grass-Seed graph styling.
 *  - Shared React components live in `src/ui/components.ts`.
 */

/** Single-encoded `#` (%23g) fractal paper grain — NEVER double-encode (%2523). */
export const PAPER_GRAIN_SVG =
  'data:image/svg+xml,' +
  "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>" +
  "<filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>" +
  "<feColorMatrix type='saturate' values='0'/></filter>" +
  "<rect width='100%25' height='100%25' filter='url(%23g)' opacity='0.04'/></svg>"

export const CLIENT_CSS = `
.nm-page, .nm-tab {
  color-scheme: dark;
  --nm-serif: "Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif;
  --nm-body: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif;
  --nm-mono: ui-monospace, "JetBrains Mono", "Cascadia Mono", Consolas, monospace;

  /* ☾ Summer Twilight Wisteria (Warm dusk plum + moonlight paper + dew moss + firefly gold) */
  --nm-surface: color-mix(in srgb, var(--dsw-alias-surface-primary, #1B1624) 94%, #241E30);
  --nm-card: color-mix(in srgb, var(--dsw-alias-surface-secondary, #241E30) 92%, #2B2438);
  --nm-ticket: color-mix(in srgb, var(--dsw-alias-surface-secondary, #2B2438) 94%, #322A41);
  --nm-ink: var(--dsw-alias-label-primary, #F3EDE0);
  --nm-ink2: color-mix(in srgb, var(--dsw-alias-label-secondary, #B2A8BE) 94%, var(--nm-ink));
  --nm-accent: #89B093;
  --nm-wisteria: #C8A8D8;
  --nm-gold: #DCBC7A;
  --nm-gold-bar: #DCBC7A;
  --nm-gold-soft: color-mix(in srgb, var(--nm-gold) 14%, transparent);
  --nm-gold-rule: color-mix(in srgb, var(--nm-gold) 32%, transparent);
  --nm-accent-soft: color-mix(in srgb, var(--nm-accent) 14%, transparent);
  --nm-accent-mid: color-mix(in srgb, var(--nm-accent) 26%, transparent);
  --nm-rule: rgba(235, 224, 206, 0.13);
  --nm-rule-strong: color-mix(in srgb, var(--nm-gold) 28%, rgba(235, 224, 206, 0.16));
  --nm-flora: color-mix(in srgb, var(--nm-gold) 52%, var(--nm-accent));
  --nm-shadow: 0 12px 30px -18px rgba(10, 6, 18, 0.58);
  --nm-glow: 0 0 0 1px color-mix(in srgb, var(--nm-gold) 36%, transparent), 0 10px 26px -14px rgba(10, 6, 18, 0.56);
  --nm-warn: #E0A96D;
  --nm-danger: #D68574;
  --nm-thread: #C8A8D8;

  /* Classic relational graph tokens (Summer twilight dusk + 3-tier layer colors) */
  --nm-edge-sup: #D68574;
  --nm-edge-dig: #89B093;
  --nm-edge-man: #C8A8D8;
  --nm-edge-inf: rgba(198, 188, 214, 0.36);
  --nm-layer-top: #DCBC7A;
  --nm-layer-mid: #89B093;
  --nm-layer-base: #C8A8D8;
  --nm-atlas-canvas: #1D1827;
  --nm-atlas-canvas-glow: rgba(200, 168, 216, 0.09);
  --nm-atlas-dot: rgba(137, 176, 147, 0.08);
  --nm-atlas-pill-text: #F3EDE0;
  --nm-atlas-zone-text: #B2A8BE;
  --nm-atlas-inset: rgba(10, 6, 18, 0.42);

  /* Memory kind botanical tones */
  --nm-jewel-decision: #DCBC7A;
  --nm-jewel-verbatim: #D68574;
  --nm-jewel-note: #89B093;
  --nm-jewel-habit: #7EA89F;
  --nm-jewel-motif: #C8A8D8;

  /* Plant-dyed right-edge bookmark tabs (Night glaze) */
  --nm-bm-notes: #B6924E;
  --nm-bm-notes-fg: #1F180D;
  --nm-bm-now: #51735A;
  --nm-bm-now-fg: #F2EFE6;
  --nm-bm-decision: #9E5345;
  --nm-bm-decision-fg: #FAF2EE;
  --nm-bm-scenes: #436468;
  --nm-bm-scenes-fg: #ECF4F3;
  --nm-bm-memories: #646E4B;
  --nm-bm-memories-fg: #F4F2E8;
  --nm-bm-echo: #77608C;
  --nm-bm-echo-fg: #F6F0FA;
  --nm-bm-seal: #6C3A44;
  --nm-bm-seal-fg: #F9EBEE;
  --nm-bm-empty: #352E42;
  --nm-bm-empty-fg: #9A90A8;

  position: relative;
  color: var(--nm-ink);
  background-color: var(--nm-surface);
  background-image:
    radial-gradient(620px 360px at 86% -6%, color-mix(in srgb, var(--nm-wisteria) 11%, transparent), transparent 72%),
    radial-gradient(540px 400px at 8% 96%, color-mix(in srgb, var(--nm-accent) 10%, transparent), transparent 70%),
    url("${PAPER_GRAIN_SVG}");
  font-family: var(--nm-body);
  font-size: 13px;
  line-height: 1.82;
  box-sizing: border-box;
}

@media (prefers-color-scheme: light) {
  .nm-page, .nm-tab {
    color-scheme: light;
    --nm-surface: color-mix(in srgb, var(--dsw-alias-surface-primary, #F5F0E3) 94%, #EFE9DA);
    --nm-card: color-mix(in srgb, var(--dsw-alias-surface-secondary, #FAF6EC) 96%, #F5F0E3);
    --nm-ticket: #FDFBF4;
    --nm-ink: #22332A;
    --nm-ink2: #56665A;
    --nm-accent: #4E6C53;
    --nm-wisteria: #7A638E;
    --nm-gold: #7E5E24;
    --nm-gold-bar: #C9A25F;
    --nm-gold-soft: rgba(201, 162, 95, 0.14);
    --nm-gold-rule: rgba(168, 128, 56, 0.34);
    --nm-accent-soft: rgba(78, 108, 83, 0.12);
    --nm-accent-mid: rgba(78, 108, 83, 0.22);
    --nm-rule: rgba(34, 51, 42, 0.13);
    --nm-rule-strong: rgba(78, 108, 83, 0.28);
    --nm-flora: rgba(138, 106, 48, 0.56);
    --nm-shadow: 0 10px 26px -18px rgba(34, 51, 42, 0.22);
    --nm-glow: 0 0 0 1px rgba(180, 140, 68, 0.38), 0 10px 24px -16px rgba(34, 51, 42, 0.22);
    --nm-warn: #9D6229;
    --nm-danger: #B85D4C;
    --nm-thread: #7A638E;
    --nm-edge-sup: #B85D4C;
    --nm-edge-dig: #4E6C53;
    --nm-edge-man: #7A638E;
    --nm-edge-inf: rgba(86, 102, 90, 0.38);
    --nm-layer-top: #B0822E;
    --nm-layer-mid: #4E6C53;
    --nm-layer-base: #8B749E;
    --nm-atlas-canvas: #F3EDE0;
    --nm-atlas-canvas-glow: rgba(201, 162, 95, 0.11);
    --nm-atlas-dot: rgba(78, 108, 83, 0.09);
    --nm-atlas-pill-text: #22332A;
    --nm-atlas-zone-text: #56665A;
    --nm-atlas-inset: rgba(34, 51, 42, 0.04);
    --nm-jewel-decision: #9A722E;
    --nm-jewel-verbatim: #B85D4C;
    --nm-jewel-note: #4E6C53;
    --nm-jewel-habit: #4D7472;
    --nm-jewel-motif: #7A638E;
    --nm-bm-notes: #D9B66D;
    --nm-bm-notes-fg: #3A2A0E;
    --nm-bm-now: #6F8F75;
    --nm-bm-now-fg: #F7F4EA;
    --nm-bm-decision: #B86552;
    --nm-bm-decision-fg: #FAF5EE;
    --nm-bm-scenes: #55787A;
    --nm-bm-scenes-fg: #F4F7F5;
    --nm-bm-memories: #7B855B;
    --nm-bm-memories-fg: #F8F6ED;
    --nm-bm-echo: #8E7A9E;
    --nm-bm-echo-fg: #FAF6FC;
    --nm-bm-seal: #7A474E;
    --nm-bm-seal-fg: #FBF2F3;
    --nm-bm-empty: #DFD8C6;
    --nm-bm-empty-fg: #6E7770;
  }
}

:root[data-theme="light"] .nm-page, :root[data-theme="light"] .nm-tab,
.light .nm-page, .light .nm-tab {
  color-scheme: light;
  --nm-surface: #F5F0E3;
  --nm-card: #FAF6EC;
  --nm-ticket: #FDFBF4;
  --nm-ink: #22332A;
  --nm-ink2: #56665A;
  --nm-accent: #4E6C53;
  --nm-wisteria: #7A638E;
  --nm-gold: #7E5E24;
  --nm-gold-bar: #C9A25F;
  --nm-gold-soft: rgba(201, 162, 95, 0.14);
  --nm-gold-rule: rgba(168, 128, 56, 0.34);
  --nm-accent-soft: rgba(78, 108, 83, 0.12);
  --nm-accent-mid: rgba(78, 108, 83, 0.22);
  --nm-rule: rgba(34, 51, 42, 0.13);
  --nm-rule-strong: rgba(78, 108, 83, 0.28);
  --nm-flora: rgba(138, 106, 48, 0.56);
  --nm-shadow: 0 10px 26px -18px rgba(34, 51, 42, 0.22);
  --nm-glow: 0 0 0 1px rgba(180, 140, 68, 0.38), 0 10px 24px -16px rgba(34, 51, 42, 0.22);
  --nm-warn: #9D6229;
  --nm-danger: #B85D4C;
  --nm-thread: #7A638E;
  --nm-edge-sup: #B85D4C;
  --nm-edge-dig: #4E6C53;
  --nm-edge-man: #7A638E;
  --nm-edge-inf: rgba(86, 102, 90, 0.38);
  --nm-layer-top: #B0822E;
  --nm-layer-mid: #4E6C53;
  --nm-layer-base: #8B749E;
  --nm-atlas-canvas: #F3EDE0;
  --nm-atlas-canvas-glow: rgba(201, 162, 95, 0.11);
  --nm-atlas-dot: rgba(78, 108, 83, 0.09);
  --nm-atlas-pill-text: #22332A;
  --nm-atlas-zone-text: #56665A;
  --nm-atlas-inset: rgba(34, 51, 42, 0.04);
  --nm-jewel-decision: #9A722E;
  --nm-jewel-verbatim: #B85D4C;
  --nm-jewel-note: #4E6C53;
  --nm-jewel-habit: #4D7472;
  --nm-jewel-motif: #7A638E;
  --nm-bm-notes: #D9B66D;
  --nm-bm-notes-fg: #3A2A0E;
  --nm-bm-now: #6F8F75;
  --nm-bm-now-fg: #F7F4EA;
  --nm-bm-decision: #B86552;
  --nm-bm-decision-fg: #FAF5EE;
  --nm-bm-scenes: #55787A;
  --nm-bm-scenes-fg: #F4F7F5;
  --nm-bm-memories: #7B855B;
  --nm-bm-memories-fg: #F8F6ED;
  --nm-bm-echo: #8E7A9E;
  --nm-bm-echo-fg: #FAF6FC;
  --nm-bm-seal: #7A474E;
  --nm-bm-seal-fg: #FBF2F3;
  --nm-bm-empty: #DFD8C6;
  --nm-bm-empty-fg: #6E7770;
}

.nm-page { height: 100%; overflow-y: auto; overflow-x: hidden; padding: 24px 28px 56px; }
.nm-shell { position: relative; z-index: 1; max-width: 880px; margin: 0 auto; }
.nm-tab { height: 100%; overflow-y: auto; overflow-x: hidden; padding: 12px 6px 44px 12px; }

/* Restrained Editorial Masthead & Botanical Flourish */
.nm-masthead {
  position: relative;
  border-top: 2px solid var(--nm-gold-bar);
  border-bottom: 1px solid var(--nm-rule);
  padding: 8px 0 13px;
  margin-bottom: 16px;
  text-align: center;
}
.nm-mast-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font: 400 10.5px/1.4 var(--nm-mono);
  letter-spacing: .14em;
  color: var(--nm-ink2);
  padding-bottom: 7px;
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
  opacity: .6;
  transition: opacity 150ms ease, color 150ms ease, border-color 150ms ease;
}
.nm-title-edit-btn:hover { opacity: 1; color: var(--nm-gold); border-color: var(--nm-gold-rule); }
.nm-mast-title {
  margin: 11px 0 4px;
  font: 600 24px/1.28 var(--nm-serif);
  letter-spacing: .2em;
  color: var(--nm-ink);
}
.nm-mast-sub { font: 400 11.5px/1.5 var(--nm-serif); letter-spacing: .12em; color: var(--nm-ink2); }

.nm-flourish { display: flex; align-items: center; justify-content: center; gap: 10px; margin: 5px 0 2px; color: var(--nm-flora); }
.nm-flourish-svg { flex: 0 0 auto; opacity: .78; }
.nm-flourish-label { font: 400 10.5px/1.4 var(--nm-serif); letter-spacing: .14em; color: var(--nm-ink2); }
.nm-flourish-dot { font-size: 10.5px; color: var(--nm-gold-bar); opacity: .88; }

/* Navigation */
.nm-nav {
  display: flex;
  justify-content: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 8px 0;
  border-bottom: 1px solid var(--nm-rule);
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
  letter-spacing: .07em;
  white-space: nowrap;
  transition: color 180ms ease, border-color 180ms ease, background-color 180ms ease;
}
.nm-navbtn:hover { color: var(--nm-ink); border-color: var(--nm-rule-strong); background: var(--nm-accent-soft); }
.nm-navbtn.nm-on {
  color: var(--nm-ink);
  border-color: var(--nm-gold-bar);
  background: linear-gradient(135deg, var(--nm-accent-soft), var(--nm-gold-soft));
}
.nm-navnum { font: 400 9.5px/1 var(--nm-mono); color: var(--nm-gold); opacity: .92; }

/* Restrained Herbarium Reading Panels (no Baroque corner filigree) */
.nm-frame {
  position: relative;
  border: 1px solid var(--nm-rule);
  border-radius: 10px;
  background: color-mix(in srgb, var(--nm-card) 92%, transparent);
  padding: 17px 19px;
  margin-bottom: 16px;
  box-shadow: var(--nm-shadow);
  transition: border-color 220ms ease, background-color 220ms ease;
}
.nm-sec-lit {
  border-color: var(--nm-gold-bar);
  background: color-mix(in srgb, var(--nm-gold) 7%, var(--nm-card));
}

.nm-sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 12px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--nm-rule);
}
.nm-sec-title { font: 600 14.5px/1.4 var(--nm-serif); letter-spacing: .1em; color: var(--nm-ink); }
.nm-sec-sub { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); font-variant-numeric: tabular-nums; }

/* Right Sidebar Folio Shell + Vertical Right-Edge Stitched Botanical Bookmarks (sticky, zero fixed) */
.nm-folio-shell {
  display: flex;
  align-items: flex-start;
  position: relative;
  width: 100%;
}
.nm-folio-paper {
  flex: 1;
  min-width: 0;
  position: relative;
  z-index: 2;
  padding-right: 4px;
}
.nm-bookmark-rail {
  flex: 0 0 32px;
  width: 32px;
  position: sticky;
  top: 14px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 24px;
  z-index: 3;
}
.nm-bm-tab {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 28px;
  padding: 8px 3px;
  border: 0;
  border-radius: 0 7px 7px 0;
  cursor: pointer;
  font: 500 11px/1.12 var(--nm-body);
  letter-spacing: .12em;
  writing-mode: vertical-rl;
  text-orientation: upright;
  color: var(--bm-fg, var(--nm-ink));
  background: var(--bm-bg, var(--nm-bm-now));
  box-shadow: 2px 3px 8px rgba(0, 0, 0, 0.2), inset 3px 0 5px -3px rgba(0, 0, 0, 0.25);
  transform: translateX(-2px);
  transition: transform 190ms cubic-bezier(0.22, 1, 0.36, 1), width 190ms ease, filter 160ms ease, box-shadow 190ms ease;
}
.nm-bm-tab::after {
  content: '';
  position: absolute;
  inset: 3px 3px 3px 1px;
  border: 1px dashed rgba(255, 255, 255, 0.32);
  border-left: 0;
  border-radius: 0 5px 5px 0;
  pointer-events: none;
}
.nm-bm-tab:hover { transform: translateX(1px); filter: brightness(1.06); }
.nm-bm-tab.nm-on {
  z-index: 4;
  width: 32px;
  transform: translateX(1px);
  box-shadow: 3px 4px 12px rgba(0, 0, 0, 0.28);
}
.nm-bm-tab.nm-bm-empty { opacity: .66; }
.nm-bm-dot {
  width: 4.5px;
  height: 4.5px;
  border-radius: 50%;
  background: currentColor;
  opacity: .76;
  flex: none;
}
.nm-bm-notes { --bm-bg: var(--nm-bm-notes); --bm-fg: var(--nm-bm-notes-fg); }
.nm-bm-now { --bm-bg: var(--nm-bm-now); --bm-fg: var(--nm-bm-now-fg); }
.nm-bm-decisions { --bm-bg: var(--nm-bm-decision); --bm-fg: var(--nm-bm-decision-fg); }
.nm-bm-scenes { --bm-bg: var(--nm-bm-scenes); --bm-fg: var(--nm-bm-scenes-fg); }
.nm-bm-memories { --bm-bg: var(--nm-bm-memories); --bm-fg: var(--nm-bm-memories-fg); }
.nm-bm-echo { --bm-bg: var(--nm-bm-echo); --bm-fg: var(--nm-bm-echo-fg); }
.nm-bm-seal { --bm-bg: var(--nm-bm-seal); --bm-fg: var(--nm-bm-seal-fg); }
.nm-bm-tab.nm-bm-empty { --bm-bg: var(--nm-bm-empty); --bm-fg: var(--nm-bm-empty-fg); }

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
.nm-catalog-row:hover { background: var(--nm-accent-soft); border-color: var(--nm-rule-strong); }
.nm-catalog-row.nm-on {
  background: linear-gradient(90deg, var(--nm-accent-soft), var(--nm-gold-soft));
  border-color: var(--nm-gold-rule);
  box-shadow: inset 3px 0 0 var(--nm-gold-bar);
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
  border-top: 1px dashed var(--nm-rule-strong);
}
.nm-draft-row { cursor: default; align-items: center; }

/* «One Session, One Book» Botanical Herbarium Hardcover Bookshelf & Opened Reading Book */
.nm-book-shelf {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 16px;
  margin-top: 8px;
}
.nm-book-card {
  --ed-tone: var(--nm-gold-bar);
  --ed-bg: #231D2E;
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 3 / 4;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--ed-tone) 46%, var(--nm-rule));
  border-radius: 3px 9px 9px 3px;
  background: var(--ed-bg);
  color: #F6EFE2;
  cursor: pointer;
  text-align: left;
  overflow: hidden;
  box-shadow: 3px 8px 20px rgba(10, 6, 18, 0.38), inset 0 0 0 1px rgba(220, 188, 122, 0.2);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease, border-color 220ms ease;
}
.nm-book-card:hover {
  transform: translateY(-5px);
  border-color: var(--nm-gold-bar);
  box-shadow: 4px 14px 28px rgba(10, 6, 18, 0.48), 0 0 0 1px color-mix(in srgb, var(--nm-gold-bar) 60%, transparent);
}
.nm-book-card.nm-book-open {
  border-color: var(--nm-gold-bar);
  box-shadow: var(--nm-glow);
  transform: translateY(-3px);
}
.nm-book-sealed { opacity: .64; filter: saturate(0.55); }
.nm-ed-rosemary { --ed-tone: #89B093; --ed-bg: #223026; }
.nm-ed-wisteria { --ed-tone: #C8A8D8; --ed-bg: #281F36; }
.nm-ed-fern { --ed-tone: #7AA083; --ed-bg: #1F2D24; }
.nm-ed-poppy { --ed-tone: #D68574; --ed-bg: #322120; }
.nm-ed-ginkgo { --ed-tone: #DCBC7A; --ed-bg: #2B241A; }
.nm-ed-herbs { --ed-tone: #A8B884; --ed-bg: #242921; }
.nm-ed-celestial { --ed-tone: #8FB4DC; --ed-bg: #172336; }
.nm-ed-iris { --ed-tone: #B5A8D5; --ed-bg: #261C36; }
.nm-ed-cyanfern { --ed-tone: #89B8A6; --ed-bg: #182C28; }
.nm-ed-rose { --ed-tone: #D894A7; --ed-bg: #311A25; }
.nm-ed-lyre { --ed-tone: #A8C496; --ed-bg: #182B21; }
.nm-ed-nocturne { --ed-tone: #D8BE8B; --ed-bg: #271E17; }

@media (prefers-color-scheme: light) {
  .nm-book-card { box-shadow: 3px 8px 20px rgba(34, 51, 42, 0.18), inset 0 0 0 1px rgba(201, 162, 95, 0.28); }
  .nm-book-card:hover { box-shadow: 4px 14px 28px rgba(34, 51, 42, 0.26), 0 0 0 1.5px var(--nm-gold-bar); }
}
:root[data-theme="light"] .nm-book-card, .light .nm-book-card {
  box-shadow: 3px 8px 20px rgba(34, 51, 42, 0.18), inset 0 0 0 1px rgba(201, 162, 95, 0.28);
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
  width: 13px;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(
    90deg,
    rgba(6, 4, 10, 0.48) 0%,
    rgba(255, 240, 210, 0.14) 45%,
    rgba(6, 4, 10, 0.32) 78%,
    rgba(255, 240, 210, 0.1) 92%,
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
  padding: 9px 9px 0 16px;
}
.nm-book-pill {
  padding: 1.5px 6px;
  border-radius: 999px;
  border: 1px solid rgba(220, 188, 122, 0.42);
  background: rgba(18, 14, 24, 0.72);
  backdrop-filter: blur(4px);
  font: 400 8.5px/1.35 var(--nm-mono);
  letter-spacing: .09em;
  color: #EAD6AC;
}
.nm-book-caption {
  padding: 26px 11px 9px 17px;
  background: linear-gradient(
    to top,
    rgba(16, 13, 22, 0.92) 0%,
    rgba(16, 13, 22, 0.76) 58%,
    rgba(16, 13, 22, 0.2) 84%,
    transparent 100%
  );
}
.nm-book-title {
  font: 600 13px/1.4 var(--nm-serif);
  color: #F7F1E4;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.65);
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
  border-top: 1px dashed rgba(220, 188, 122, 0.38);
  font: 400 9.5px/1.3 var(--nm-mono);
  color: #DCC394;
  font-variant-numeric: tabular-nums;
}

.nm-open-book {
  position: relative;
  margin-top: 16px;
  padding: 18px 20px;
  border: 1px solid color-mix(in srgb, var(--ed-tone, var(--nm-gold-bar)) 42%, var(--nm-rule));
  border-radius: 10px;
  background: var(--nm-ticket);
  box-shadow: var(--nm-shadow);
}
.nm-open-book-head { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
.nm-open-book-cover {
  flex: 0 0 auto;
  width: 56px;
  height: 74px;
  border-radius: 2px 6px 6px 2px;
  overflow: hidden;
  border: 1px solid var(--nm-gold-rule);
  box-shadow: 2px 5px 12px rgba(10, 6, 18, 0.32);
  position: relative;
}
.nm-open-book-cover::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 7px;
  background: linear-gradient(90deg, rgba(0, 0, 0, 0.4), rgba(255, 240, 210, 0.14) 55%, transparent);
  pointer-events: none;
}
.nm-open-book-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
.nm-open-book-title { margin: 2px 0 0; font: 600 16px/1.35 var(--nm-serif); letter-spacing: .06em; color: var(--nm-ink); }
.nm-book-toc {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding: 7px 0;
  margin-bottom: 12px;
  border-top: 1px solid var(--nm-rule);
  border-bottom: 1px dashed var(--nm-rule-strong);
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
.nm-book-chbtn:hover { color: var(--nm-ink); border-color: var(--nm-rule-strong); }
.nm-book-chbtn.nm-on { color: var(--nm-ink); border-color: var(--nm-gold-bar); background: var(--nm-gold-soft); }
.nm-book-chbtn.nm-ch-empty { opacity: .62; }
.nm-ch-count { font: 400 10px/1 var(--nm-mono); color: var(--nm-gold); }
.nm-open-book-body { min-height: 60px; }

/* Sunprints Herbarium Collector's Ticket Card (refined perforated stub notches) */
.nm-ticket-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 16px; align-items: start; }
.nm-collector-ticket {
  --tk-jewel: var(--nm-accent);
  position: relative;
  border: 1px solid color-mix(in srgb, var(--tk-jewel) 34%, var(--nm-rule));
  border-radius: 10px;
  background: linear-gradient(170deg, color-mix(in srgb, var(--tk-jewel) 5%, var(--nm-ticket)), var(--nm-ticket) 52%);
  margin: 8px 0;
  box-shadow: var(--nm-shadow);
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), border-color 200ms ease, box-shadow 200ms ease;
}
.nm-collector-ticket:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--tk-jewel) 66%, var(--nm-gold-bar));
  box-shadow: var(--nm-glow);
}
.nm-kind-decision { --tk-jewel: var(--nm-jewel-decision); }
.nm-kind-verbatim { --tk-jewel: var(--nm-jewel-verbatim); }
.nm-kind-note { --tk-jewel: var(--nm-jewel-note); }
.nm-kind-habit { --tk-jewel: var(--nm-jewel-habit); }
.nm-kind-motif { --tk-jewel: var(--nm-jewel-motif); }
.nm-ticket-pinned { border-color: var(--nm-gold-bar); }
.nm-ticket-void { opacity: .72; }
.nm-ticket-inner {
  padding: 13px 15px 11px;
}
.nm-ticket-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
.nm-crest-badge {
  flex: 0 0 auto;
  width: 25px;
  height: 25px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--tk-jewel) 40%, transparent);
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
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--nm-gold-bar) 56%, var(--nm-rule));
  background: var(--nm-surface);
  box-shadow: 0 6px 14px -8px rgba(10, 6, 18, 0.45);
  transform: rotate(1.4deg);
  overflow: hidden;
  user-select: none;
  pointer-events: none;
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease;
}
.nm-collector-ticket:hover .nm-ticket-stamp-frame {
  transform: rotate(0deg) scale(1.04);
  box-shadow: 0 8px 18px -8px rgba(10, 6, 18, 0.5), 0 0 0 1px var(--nm-gold-bar);
}
.nm-ticket-stamp-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  border-radius: 3px;
}
.nm-ticket-body { margin: 0 0 8px; font: 400 13px/1.85 var(--nm-body); color: var(--nm-ink); white-space: pre-wrap; }
.nm-ticket-stub {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 11px;
  padding-top: 9px;
  border-top: 1px dashed color-mix(in srgb, var(--tk-jewel) 38%, var(--nm-rule));
}
.nm-ticket-stub::before, .nm-ticket-stub::after {
  content: '';
  position: absolute;
  top: -6px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--nm-surface);
  border: 1px solid color-mix(in srgb, var(--tk-jewel) 34%, var(--nm-rule));
  pointer-events: none;
}
.nm-ticket-stub::before { left: -21px; }
.nm-ticket-stub::after { right: -21px; }
.nm-stub-code { font: 400 9.5px/1.4 var(--nm-mono); letter-spacing: .06em; color: var(--nm-ink2); font-variant-numeric: tabular-nums; }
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
.nm-cat-row:hover { background: var(--nm-accent-soft); border-radius: 5px; }
.nm-cat-title { flex: 1; min-width: 0; font: 500 13px/1.45 var(--nm-serif); color: var(--nm-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nm-cat-void .nm-cat-title { text-decoration: line-through; color: var(--nm-ink2); }
.nm-cat-meta { font: 400 10.5px/1.4 var(--nm-mono); color: var(--nm-ink2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.nm-cat-chevron { color: var(--nm-gold); font-size: 11px; width: 12px; text-align: center; }
.nm-cat-body { padding: 2px 0 10px 6px; }

/* Stamps & Quotes */
.nm-stamp {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--tk-jewel, var(--nm-accent)) 44%, transparent);
  background: color-mix(in srgb, var(--tk-jewel, var(--nm-accent)) 11%, transparent);
  font: 400 10px/1.45 var(--nm-body);
  letter-spacing: .04em;
  color: var(--tk-jewel, var(--nm-accent));
  white-space: nowrap;
}
.nm-stamp-void { border-style: dotted; color: var(--nm-ink2); background: transparent; border-color: var(--nm-rule); }
.nm-quote {
  margin: 7px 0 9px;
  padding: 8px 12px;
  border-left: 2px solid var(--nm-gold-bar);
  background: linear-gradient(90deg, var(--nm-gold-soft), color-mix(in srgb, var(--nm-accent) 7%, transparent));
  border-radius: 0 5px 5px 0;
  font: 400 12.5px/1.85 var(--nm-serif);
  color: var(--nm-ink2);
}
.nm-qmark { color: var(--nm-gold); font-weight: 700; margin-right: 4px; font-size: 14px; }
.nm-voidnote { font: 400 11.5px/1.6 var(--nm-body); color: var(--nm-warn); margin-bottom: 6px; }
.nm-revisit-box { margin-top: 8px; padding-top: 7px; border-top: 1px dotted var(--nm-gold-rule); font: 400 12.5px/1.8 var(--nm-body); color: var(--nm-ink2); white-space: pre-wrap; }

/* Forking Path 1-Hop Wisteria-Gold Vine */
.nm-forkpath { margin-top: 9px; padding: 9px 11px; border-radius: 6px; background: color-mix(in srgb, var(--nm-surface) 88%, transparent); border: 1px dotted color-mix(in srgb, var(--nm-thread) 48%, var(--nm-gold-rule)); }
.nm-forkhead { font: 500 10.5px/1.4 var(--nm-serif); letter-spacing: .12em; color: var(--nm-thread); margin-bottom: 6px; }
.nm-forkrow { display: flex; align-items: flex-start; gap: 4px; margin-bottom: 5px; }
.nm-forkvine { flex: 0 0 auto; color: var(--nm-thread); margin-top: -2px; }
.nm-forkcard {
  flex: 1;
  text-align: left;
  padding: 6px 9px;
  border-radius: 6px;
  border: 1px solid var(--nm-rule);
  background: var(--nm-card);
  color: var(--nm-ink);
  cursor: pointer;
  font: inherit;
  transition: border-color 160ms ease, background-color 160ms ease;
}
.nm-forkcard:hover { border-color: var(--nm-gold-bar); background: var(--nm-gold-soft); }
.nm-forkwarn { border-color: var(--nm-warn); }
.nm-forkmeta { display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; }
.nm-forkrel { font-size: 10.5px; color: var(--nm-thread); font-family: var(--nm-mono); font-weight: 500; }
.nm-forktitle { font-weight: 500; }
.nm-forkexcerpt { font-size: 11px; color: var(--nm-ink2); margin-top: 2px; }

/* Interweaving Marginalia Letterbox */
.nm-note-card {
  border: 1px solid var(--nm-rule);
  border-left: 2.5px solid var(--nm-gold-bar);
  border-radius: 0 6px 6px 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--nm-gold) 4%, var(--nm-ticket)), var(--nm-ticket));
  padding: 10px 12px;
  margin-bottom: 9px;
}
.nm-note-target { display: inline-block; margin-bottom: 4px; padding: 1px 7px; border-radius: 4px; background: var(--nm-gold-soft); color: var(--nm-gold); font: 400 10px/1.4 var(--nm-mono); }
.nm-note-text { margin: 0; font: 400 13px/1.85 var(--nm-body); color: var(--nm-ink); white-space: pre-wrap; }
.nm-reply-box { margin-top: 7px; padding: 7px 10px; border-radius: 5px; background: var(--nm-surface); border-left: 1.5px dotted var(--nm-gold-rule); font: 400 12px/1.75 var(--nm-body); color: var(--nm-ink2); }
.nm-reply-line { margin: 2px 0; }
.nm-reply-arrow { color: var(--nm-gold); margin-right: 5px; }

/* Controls, Inputs, Pills, Alerts */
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
.nm-textarea:focus, .nm-input:focus { outline: none; border-color: var(--nm-accent); box-shadow: 0 0 0 2px var(--nm-accent-soft); }
.nm-btn {
  padding: 4px 13px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--nm-accent) 52%, var(--nm-gold-bar));
  background: linear-gradient(135deg, var(--nm-accent-soft), var(--nm-gold-soft));
  color: var(--nm-ink);
  cursor: pointer;
  font: 400 11.5px/1.5 var(--nm-body);
  letter-spacing: .04em;
  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, transform 160ms ease;
}
.nm-btn:hover { border-color: var(--nm-gold-bar); background: var(--nm-accent-mid); transform: translateY(-1px); }
.nm-btn:disabled { opacity: .45; cursor: default; transform: none; }
.nm-btn-ghost { border-color: var(--nm-rule); background: transparent; color: var(--nm-ink2); }
.nm-btn-ghost:hover { border-color: var(--nm-rule-strong); color: var(--nm-ink); background: var(--nm-accent-soft); }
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
  border: 1px solid var(--nm-rule);
  border-radius: 8px;
  padding: 11px 13px;
  background: var(--nm-ticket);
}
.nm-diff-del { color: var(--nm-danger); font-size: 12px; padding: 2px 7px; border-left: 2px solid var(--nm-danger); margin: 3px 0; }
.nm-diff-add { color: var(--nm-accent); font-size: 12px; padding: 2px 7px; border-left: 2px solid var(--nm-accent); margin: 3px 0; }
.nm-footer-mark { text-align: center; margin-top: 24px; font: 400 10.5px/1.4 var(--nm-serif); letter-spacing: .18em; color: var(--nm-gold); opacity: .72; }

/* Antique Stationery Props (Crimson Wax Seal & Brass Ribbon Key) */
.nm-seal-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.nm-wax-seal-img {
  width: 60px;
  height: 60px;
  object-fit: contain;
  flex: 0 0 auto;
  filter: drop-shadow(0 6px 14px rgba(10, 4, 14, 0.4));
}
.nm-wax-seal-mini {
  width: 30px;
  height: 30px;
  object-fit: contain;
  vertical-align: middle;
  margin-right: 6px;
  filter: drop-shadow(0 3px 8px rgba(10, 4, 14, 0.3));
}
.nm-brass-key-accent {
  height: 40px;
  width: auto;
  object-fit: contain;
  flex: 0 0 auto;
  transform: rotate(-10deg);
  filter: drop-shadow(0 4px 10px rgba(10, 5, 14, 0.28));
  pointer-events: none;
  user-select: none;
}

/* «03 图谱» Classic Relational Memory Graph (3-tier layer colors + soft solid dots) */
.nm-atlas-bar {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--nm-rule);
  background: color-mix(in srgb, var(--nm-surface) 78%, transparent);
}
.nm-atlas-sep { width: 1px; height: 14px; background: var(--nm-rule-strong); margin: 0 3px; }
.nm-graph-layers {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font: 400 10.5px/1.4 var(--nm-body);
  color: var(--nm-ink2);
}
.nm-graph-layer-item { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.nm-dot-layer-top { background: var(--nm-layer-top); box-shadow: 0 0 6px color-mix(in srgb, var(--nm-layer-top) 55%, transparent); }
.nm-dot-layer-mid { background: var(--nm-layer-mid); }
.nm-dot-layer-base { background: var(--nm-layer-base); }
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
  border-color: var(--nm-rule-strong);
  background: var(--nm-accent-soft);
}
.nm-atlas-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; box-sizing: border-box; }
.nm-dot-sup { background: var(--nm-edge-sup); }
.nm-dot-dig { background: var(--nm-edge-dig); }
.nm-dot-man { background: var(--nm-edge-man); }
.nm-dot-inf { background: transparent; border: 1.5px dashed var(--nm-edge-inf); }

.nm-atlas-stage {
  position: relative;
  border: 1px solid var(--nm-rule);
  border-radius: 12px;
  background-color: var(--nm-atlas-canvas);
  background-image:
    radial-gradient(circle at 1px 1px, var(--nm-atlas-dot) 1px, transparent 1.4px),
    radial-gradient(ellipse 68% 60% at 50% 48%, var(--nm-atlas-canvas-glow), transparent 76%);
  background-size: 26px 26px, 100% 100%;
  overflow: hidden;
  cursor: grab;
  user-select: none;
  box-shadow: inset 0 0 54px var(--nm-atlas-inset);
}
.nm-atlas-stage.nm-dragging { cursor: grabbing; }
.nm-atlas-svg { width: 100%; height: auto; display: block; }
.nm-atlas-orbit { fill: none; stroke: color-mix(in srgb, var(--nm-gold-bar) 28%, transparent); stroke-width: 1; stroke-dasharray: 3 7; opacity: .72; }

/* Graph edges */
.nm-atlas-edge {
  fill: none;
  stroke-linecap: round;
  transition: opacity 180ms ease, stroke-width 180ms ease;
}
.nm-edge-supersedes { stroke: var(--nm-edge-sup); stroke-width: 1.75; stroke-dasharray: 5 4; opacity: .88; }
.nm-edge-digested { stroke: var(--nm-edge-dig); stroke-width: 2; opacity: .9; }
.nm-edge-manual, .nm-edge-wikilink { stroke: var(--nm-edge-man); stroke-width: 1.75; opacity: .9; }
.nm-edge-inferred { stroke: var(--nm-edge-inf); stroke-width: 1.25; stroke-dasharray: 3 4; opacity: .8; }
.nm-edge-lit { stroke-width: 2.6; opacity: 1 !important; filter: drop-shadow(0 0 4px color-mix(in srgb, var(--nm-gold-bar) 40%, transparent)); }
.nm-atlas-dim { opacity: .14 !important; }

/* Classic solid glowing nodes */
.nm-atlas-node { cursor: pointer; outline: none; transition: opacity 160ms ease; }
.nm-atlas-node:focus-visible .nm-graph-dot { stroke: var(--nm-gold-bar); stroke-width: 2.2; }
.nm-graph-glow { opacity: .2; pointer-events: none; transition: opacity 160ms ease; }
.nm-graph-glow-sel { opacity: .34; }
.nm-graph-dot {
  transition: r 150ms ease, filter 160ms ease;
}
.nm-graph-dot-ring {
  stroke: var(--nm-ink);
  stroke-width: 1.6;
}
.nm-atlas-node:hover .nm-graph-glow { opacity: .32; }
.nm-node-faded .nm-graph-dot { opacity: .72; }
.nm-graph-label {
  fill: var(--nm-atlas-pill-text);
  font: 400 11px/1 var(--nm-body);
  letter-spacing: .01em;
  opacity: .84;
  pointer-events: none;
  paint-order: stroke;
  stroke: var(--nm-atlas-canvas);
  stroke-width: 3.4px;
  stroke-linejoin: round;
}
.nm-graph-label-lit { font-weight: 600; opacity: 1; }
.nm-graph-tooltip {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 6;
  max-width: calc(100% - 24px);
  padding: 5px 11px;
  border-radius: 7px;
  border: 1px solid var(--nm-gold-rule);
  background: color-mix(in srgb, var(--nm-card) 94%, transparent);
  color: var(--nm-ink);
  font: 500 11.5px/1.4 var(--nm-body);
  box-shadow: var(--nm-shadow);
  pointer-events: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nm-atlas-hint {
  padding: 4px 14px 10px;
  font: 400 10.5px/1.5 var(--nm-body);
  color: var(--nm-atlas-zone-text);
  opacity: .88;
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
  border: 1px dotted color-mix(in srgb, var(--nm-thread) 50%, var(--nm-gold-rule));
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
  color: var(--nm-danger);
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

/* 08 Settings */
.nm-settings { margin-top: 4px; }
.nm-settings-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}
@media (max-width: 820px) {
  .nm-settings-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 540px) {
  .nm-settings-grid { grid-template-columns: 1fr; }
}
.nm-setting-row {
  padding: 10px 12px;
  border-radius: 7px;
  border: 1px solid var(--nm-rule);
  background: var(--nm-card);
}
.nm-setting-row-wide {
  grid-column: 1 / -1;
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
  color: var(--nm-accent);
  border: 1px solid var(--nm-rule-strong);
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
.nm-setting-control input[type="number"].nm-input { width: 120px; }
.nm-setting-model-pair {
  display: grid;
  grid-template-columns: minmax(210px, 1fr) minmax(240px, 1.35fr);
  gap: 8px;
  width: 100%;
}
.nm-setting-model-single { width: 100%; }
@media (max-width: 640px) {
  .nm-setting-model-pair { grid-template-columns: 1fr; }
}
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
  border-left: 2.5px solid var(--nm-wisteria);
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
  background: color-mix(in srgb, var(--nm-wisteria) 6%, var(--nm-ticket));
}

/* Quiet editorial motion: panes settle in, covers catch a sliver of light. */
@keyframes nm-rise-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
.nm-frame { animation: nm-rise-in 280ms cubic-bezier(0.22, 1, 0.36, 1) both; }
.nm-btn:focus-visible, .nm-navbtn:focus-visible, .nm-catalog-row:focus-visible, .nm-book-card:focus-visible, .nm-drawer-head:focus-visible, .nm-bm-tab:focus-visible, .nm-title-edit-btn:focus-visible, .nm-atlas-legend-btn:focus-visible {
  outline: 1.5px solid var(--nm-gold-bar);
  outline-offset: 2px;
}
.nm-book-card::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  background: linear-gradient(108deg, transparent 40%, rgba(255, 240, 210, 0.14) 50%, transparent 60%);
  transform: translateX(-130%);
  transition: transform 720ms cubic-bezier(0.22, 1, 0.36, 1);
}
.nm-book-card:hover::after { transform: translateX(130%); }
.nm-brass-key-accent { transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1); }
.nm-sec-head:hover .nm-brass-key-accent { transform: rotate(-3deg) scale(1.06); }

@media (prefers-reduced-motion: reduce) {
  .nm-book-card, .nm-book-img, .nm-ticket-stamp-frame, .nm-collector-ticket, .nm-btn, .nm-navbtn, .nm-bm-tab, .nm-atlas-edge, .nm-atlas-node, .nm-graph-dot, .nm-graph-glow, .nm-brass-key-accent { transition: none !important; transform: none !important; }
  .nm-book-card::after { display: none !important; }
  .nm-frame { animation: none !important; }
}
`
