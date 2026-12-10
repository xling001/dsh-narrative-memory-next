# dsh-narrative-memory (v2) — Agent Working Rules

Cross-session narrative memory plugin for DeepSeek Harness (DSH).
Branch `maintenance/backend-20261210` (v2.1 maintenance round, cut from `claude/refactor` @1eff2f8 — that version is preserved as branch `backup/claude-refactor-20261210` and tag `claude-backup-20261210`; independent direction from main@957ba3a). Structure: `docs/ARCHITECTURE.md`. Changes: `docs/PROGRESS.md`. Plans, rejected ideas and module rules: `docs/ROADMAP.md`. Settings: `docs/CONFIG.md`.
Never mutate a live user vault outside explicitly configured test temp directories.

## Module Boundaries

- `src/paths.ts` — Single path & cross-platform safe slug factory for `NarrativeVault/`: memories live under `Global/Work/` or `Global/Companion/` (`trackForPreset`), kind is the filename prefix; plus `Global/_history/`, `Evidence/`, `Sealed/`.
- `src/linguistics/` (M1) — Sentence-level constitution (session / climate / global), affirmative `GlobalNarrativeStyle` (`writingFloor` + 3 contrast examples + `userReferenceLabel`), scene quotas, normalized quote match, Portrait `<!-- seen:YYYY-MM-DD -->` TTL, deterministic `Hard Gate` / `Soft Warning` lint.
- `src/session-store/` (M2) — `Sessions/` CRUD, anchor partial overwrite on `*-page.md`, append-only `scenes/` (`wx`; sole audited exception `sealSessionContent()`), `chapters.jsonl`, zero-LLM Markdown-safe raw `turns.jsonl` + fork-safe `countTurnsAfter()` + scoped `buildOriginVerifier(sessionIds)`, optional `climate-<slug>.md`.
- `src/global-store/` (M3) — Dual-anchor `Horizon` (`standing` human-only + `season` model-updatable) + `Global/_history/` 20-gen backups + `journal.jsonl`, `Portrait`, `Global/style.json`, native memories (`verbatim/note/habit/motif`), bitemporal `ClaimsStore` (dedup, no transient `*_status`, `evidenceRef` gate, bilingual recall).
- `src/injector/` — 2,000-token standing snapshot (sum of block limits at constitution maxes measures ~1,954, guarded by the at-limits test; oversized blocks are omitted whole and logged) (no cascade-kill; preset-filtered `pinned`), `createStandingSnapshotManager()` (SHA-256 byte-stable across turns for full-conversation KV Cache), and 900-token tool-tail `assembleRecallPayload`.
- `src/consolidator/` (M5) & `src/dsh-bridge/` (M7) — 3-step focused LLM consolidator (0-delta exit, full Stage B rollback incl. Horizon/Portrait/digested/B5) + Cordis bridge (4 tools <= 320 tokens with `output: { schema, render }`, multi-trigger rhythms, `session/archived` cascade). Defer `dream`/`gap` active generation, M4 graph, Derived Navigation Index, and Phase 3 UI.

## DSH Platform 10-Line Cheat Sheet

1. Cordis-style `apply(ctx, config)` with capability probing and graceful degradation.
2. **Zero static `@deepseek-ai/*` imports** anywhere in `src/` or `tests/` (enforced by `npm run lint`).
3. Probe all host services via `ctx.get(...)` / `ctx.inject([...], ...)` or guarded dynamic `import()`.
4. Keep `systemPrompt.section` byte-stable inside a session; refresh only on `session_start`, `post_consolidation`, or `post_compaction`.
5. Never duplicate `AGENTS.md` project rules inside `climate-*.md` (write climate, not rules).
6. Probe `ctx.tokenMeter.contextPressure` before using it; fallback to turn-based estimation if absent.
7. Always throttle background LLM calls: `reasoningEffort: 'low'`, `thinkingBudget <= 1024`, `maxOutputTokens >= 12_000`.
8. Keep 4 model-facing tool descriptions ≤ 320 tokens total (`narrative_capture`, `narrative_page_update`, `memory_recall`, `narrative_consolidate`); rate-limit `page_update` (≥ 4 turns apart).
9. LLM failure obeys three-nos: never write disk, never consume raw turns, never mutate status.
10. Keep `Sealed/` physically isolated (origin session scrubbed to 0 bytes; already-consolidated global derivatives are not rewritten — seal before consolidation); document honestly that past API calls aren't erased.

## Naming, Anchors & Core Invariants

- All vault paths MUST come from `src/paths.ts`; PascalCase dirs under `NarrativeVault/`; filenames never drift on title edit.
- `toSafeSlug` strips illegal chars (`<>:"/\|?*#^[]`), normalizes commas `,`/`，` to `-`, and guards Windows reserved names.
- Immutable English comment anchors (`<!-- narrative:now/facts/open -->`, `<!-- narrative:horizon-standing/season -->`, `<!-- narrative:climate-pitfalls/rhythm/tone -->`) survive human Chinese heading edits.
- Session-first trimming priority: `writingFloor (never trim) > sessionPage > climate > pinned (<=3 & <=300 tok) > horizon (trimmable) > portrait`; physical order stays static→dynamic for KV Cache.
- Provenance tiers: `original | migrated | derived | echo` (`echo` forbidden); `turns.jsonl` strips harness runtime blocks & clips at sentence boundary; DSH tools MUST define `output: { schema, render }`.
- Standing prompt never injects `facts` prose (only a ~15-token turn pointer) and strips `<!-- seen:YYYY-MM-DD -->`; dynamic recall & `session:<nsId>` borrowing enter only via tool result tail.

## Optional Modules (see ROADMAP §1)

- New features are either core, one-way linked, or fully independent. One-way modules only read core files, write their own folder / file prefix, never edit core text (status fields only, with a reason), and reach the opening snapshot only via pinned or the tool tail. Removing one must leave core untouched.
- Before adding a mechanism, check ROADMAP §2 (rejected) and §3 (parked).

## Verification & Hygiene

- Two tracks (R2): resolved `companion` preset → companion track (Step 3 only; never claims / Horizon / Portrait); every other resolved preset → work track (no motif / dream / metaphor). Work sessions read only work-track memories. User rules (`companionPresets` / `companionWorkspaces`, R3.4) fold into the resolved preset at session creation and are stored in meta; workspace declaration wins over any preset name.
- Track rules are user configuration (R3.2): `companionPresets` / `companionWorkspaces` in the plugin config; built-in preset guessing is only the fallback. `workRecallIncludeCompanion` (opt-in, default false) widens only a work session's on-demand `memory_recall` search to already-consolidated companion memories; injection, pinned, consolidation prompts and session borrowing stay track-filtered regardless.
- 「我们」 (`Us.md`, R3): `us-standing` is human-only and injected in every session; `us-season` (≤120 chars) is written only by companion-track consolidation and injected only in companion sessions.
- 后来再看 (R4): re-readings are appended as `## 后来再看 · date · 来自 [[ns-…-page]]`; never edit the original text; ≤1 per consolidation, only for memories shown in the Step 3 prompt.
- User-tunable settings are listed in `docs/CONFIG.md`; anything that is a personal habit belongs in config, not in code. Raw turns retention: `turnsRetentionDays` (default 30, 0 = never), swept at most daily after a consolidation, cited original turns preserved in `Global/Evidence/`.
- Length limits live only in `src/linguistics/constitution.ts`; prompts read them from there. Over-limit Horizon / Portrait / climate rewrites are refused (previous version stays) — never truncate.
- Memory frontmatter is slim: omit empty values, derive slug/date/shortId from `id`, write `origin` as `"[[ns-…-page]]"`, keep unknown keys on rewrite.
- Always run `npm run check` (`typecheck` + `lint` + `vitest run`) and `npm run build` before finishing a phase.
- Zero Tab characters (`\t`), UTF-8 with trailing `\n`, strict TS (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`).
- Keep `tests/fixtures/accidents/` (Cases 01–04) green on every rule or prompt change.
