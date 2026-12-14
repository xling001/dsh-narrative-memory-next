# Narrative & Garden Memory (`dsh-narrative-memory`) — Agent Working Rules

Branch `refactor/narrative-garden` (cut from `frontend/v2.2-probe@5deff0d`).
Charter & Blueprint: `docs/narrative-garden/00-总纲与Neon启动指令.md` through `05-分阶段实施路线与验收清单.md`.
Never mutate a live user vault outside explicitly configured test temp directories.

## Three-Layer Architecture Boundaries

1. **`src/core/` (Portable Zero-Host Kernel)** — Strictly zero imports from `src/adapters/*`, `src/ui/*`, or `@deepseek-ai/*` (enforced by `scripts/lint-guard.mjs`).
   - `paths.ts` — Single path factory: foreground 100% pure Obsidian Markdown (`Us.md`, `Horizon.md`, `Portrait.md`, `Workspaces/<slug>.md`, `Sessions/YYYY-MM/ns-….md`, `Memories/Work|Companion/*.md`); backstage machine files inside `.narrative/` (`style.json`, `host-map.json`, `journal.jsonl`, `raw-turns/`, `evidence/`, `history/`, `sealed/`).
   - `voice.ts` — Single source of truth for `LENGTH_LIMITS`, affirmative `writingFloor` + 4 contrast examples (incl. crisp work prose & emotional fracture/pause), strict `readNarrativeStyle` corruption guard (`default` vs `corrupted`), user-only quote verification (`doesQuoteMatchText`), sealed zero-leak detection, and `lintCandidate`.
   - `living-doc.ts` — Unified `LivingDocStore` driving `Us.md`, `Horizon.md`, `Portrait.md`, and `Workspaces/<slug>.md` with immutable HTML-comment anchors, human-only standing locks, model length gates (over-limit refuses rewrite, never truncates), 20-gen `.narrative/history/` backups, external Obsidian edit sync (`syncExternalHumanEdit`), and `journal.jsonl` human-edit diff tracking.
   - `folio-store.ts` — Single-page Session Folio (`now` / `facts` / `open` / `scenes` / `notes`), first-class interweaving annotations (`appendNote` / `replyToNote` / `removeNote`), backstage zero-LLM `raw-turns/`, user-only+tool `OriginVerifier` (including user annotations!), and irreversible 0-byte `sealSession`.
   - `memory-store.ts` — Dual-track Obsidian Markdown store for unified kinds (`decision`, `verbatim`, `note`, `habit`, `motif`), preserving unknown user frontmatter keys, `supersedes` reversal chains, full pointer pruning on `deleteSupersededMemory`, pinning, and cross-session byte-level `## 后来再看` append.
   - `recall.ts` — 2,000-token byte-stable standing snapshot (`createStandingSnapshotManager`) + zero-model sparse BM25 + 1-hop hard-edge recall (`supersedes` / `superseded_by` / `digested` / `origin_session` / `user_note`).
   - `digest.ts` & `engine.ts` — Single-step incremental `digestSession` (absorbs user interweaving notes as highest-priority `original` input; Stage A in-memory verify → Stage B snapshot atomic commit with full rollback) behind `NarrativeEngine`.
2. **`src/adapters/dsh/` (Thin DSH Coordination Layer)** — Dynamic Cordis `ctx.inject` / `ctx.get` probing only (zero static `@deepseek-ai/*` imports), leverages harness compaction & lifecycle events (counting actual unpromoted recorded turns), registers 5 compact tools capped at ≤320 tokens (`narrative_capture`, `narrative_page_update`, `memory_recall` incl. `session:list` & `reply_note`, `memory_verdict`, `narrative_consolidate`), and exposes thin `/dsh-narrative-memory/api/*` JSON routes.
3. **`src/ui/` (Typed Modular Classical Frontend → `client.js`)** — Compiled by `tsc -p tsconfig.ui.json` and stitched by zero-dependency `scripts/build-client.mjs` into single-file `client.js` (`window.__ModuleLoader__.load`), featuring *The Garden of Forking Paths* botanical linework, *Library of Babel* scalloped collector's tickets, 1-hop forking-path vines, workspace historical sessions, garden style settings (with corruption lock), and shortId-gated seal drawer.

## Verification & Hygiene

- Always run `npm run build && npm run check` before committing (`tsc`, `tsc -p tsconfig.ui.json`, `scripts/lint-guard.mjs`, `vitest run`).
- Zero Tab characters (`\t`), UTF-8 with trailing `\n`, strict TypeScript, zero `%2523` double-encoded SVG data URIs.
- Never touch read-only `E:/Antigravity workSpaces/agy Project/dsh-narrative-memory`.
- Before migrating a live v2 vault, back up the original directory and preview with `node scripts/migrate-v2-vault.mjs <src> <dst> --dry-run`.
