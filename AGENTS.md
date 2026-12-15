# Narrative & Garden Memory (`dsh-narrative-memory-next`) — Agent Working Rules

Main branch `main` (entered maintenance mode at `v3.4.1`).
Architecture & Maintenance Handbook: `docs/narrative-garden/收尾体检与维护手册-v3.4.1.md`.
Never mutate a live user vault outside explicitly configured test temp directories.

## Three-Layer Architecture Boundaries

1. **`src/core/` (Portable Zero-Host Kernel)** — Strictly zero imports from `src/adapters/*`, `src/ui/*`, or `@deepseek-ai/*` (enforced by `scripts/lint-guard.mjs`).
   - `types.ts` — All pure domain interfaces (sessions, memories, living docs, graph nodes/edges, vitality).
   - `fs-atomic.ts` & `markdown.ts` — Atomic temp-file writes, secret redaction, slim Obsidian frontmatter parser/serializer preserving unknown user keys.
   - `paths.ts` — Single path factory: foreground 100% pure Obsidian Markdown (`Us.md`, `Horizon.md`, `Portrait.md`, `Workspaces/<slug>.md`, `Sessions/YYYY-MM/ns-….md`, `Memories/Work|Companion/*.md`); backstage machine files inside `.narrative/`.
   - `voice.ts` — Single source of truth for `LENGTH_LIMITS`, `writingFloor` + customizable `contrastExamples`, strict `readNarrativeStyle` corruption guard (`default` vs `corrupted`), user-only quote verification, sealed zero-leak detection, and `lintCandidate`.
   - `living-doc.ts` — Unified `LivingDocStore` for `Us.md`, `Horizon.md`, `Portrait.md`, and `Workspaces/<slug>.md` with immutable HTML anchors, human-only standing locks, length gates, 20-gen backups, external Obsidian edit sync, and `journal.jsonl`.
   - `folio-store.ts` — Single-page Session Folio (`now` / `facts` / `open` / `scenes` / `notes`), interweaving annotations, backstage `raw-turns/`, user-only `OriginVerifier`, and irreversible 0-byte `sealSession`.
   - `memory-store.ts` — Dual-track Obsidian Markdown store for unified kinds (`decision`, `verbatim`, `note`, `habit`, `motif`), `supersedes` chains, symmetric manual `related` links, recall footprints (`recallCount` / `lastRecalledAt`), editorial cold-archive/wake, pinning, and byte-level `## 后来再看` append.
   - `recall.ts` — 2,000-token byte-stable standing snapshot manager + zero-model sparse BM25 + 1-hop hard-edge recall (`supersedes` / `superseded_by` / `digested` / `origin_session` / `user_note` / `manual_link`).
   - `autolink.ts` & `graph.ts` — Pure offline deterministic semantic auto-linking (strictly track-isolated, human-readable reasons), dual-track metabolic vitality (`computeMemoryVitality`), and memory-to-memory constellation graph + community/hub/isolated analytics.
   - `digest.ts` & `engine.ts` — Single-step incremental `digestSession` (Stage A verify → Stage B atomic commit with rollback) behind the single portable facade `NarrativeEngine`.
2. **`src/adapters/dsh/` (Thin DSH Coordination Layer)** — Dynamic Cordis `ctx.inject` / `ctx.get` probing only (zero static `@deepseek-ai/*` imports), registers 5 compact tools capped at ≤320 tokens (`narrative_capture`, `narrative_page_update`, `memory_recall`, `memory_verdict`, `narrative_consolidate`), and exposes thin `/dsh-narrative-memory/api/*` JSON + offline static `/assets/*` routes.
3. **`src/ui/` (Typed Modular Classical Frontend → `client.js`)** — Compiled by `tsc -p tsconfig.ui.json` and stitched by zero-dependency `scripts/build-client.mjs` into single-file `client.js` (`window.__ModuleLoader__.load`), bundling 13 offline visual assets in `assets/` (6 hardcover covers, 5 gilded collector stamps, wax seal & brass key props).

## Verification & Maintenance Rules

- Always run `npm run build && npm run check` before committing (`tsc`, `tsc -p tsconfig.ui.json`, `scripts/lint-guard.mjs`, `vitest run`).
- Preserve React `useState` hook positional order in `GardenArchivePage` and `SessionFolioTab` (append new state hooks only at the tail so `tests/client-smoke.test.ts` stays synced).
- Zero Tab characters (`\t`), UTF-8 with trailing `\n`, strict TypeScript (`exactOptionalPropertyTypes`), zero `%2523` double-encoded SVG URIs, zero `position: fixed` full-page overlays.
- Never touch read-only `E:/Antigravity workSpaces/agy Project/dsh-narrative-memory`.
