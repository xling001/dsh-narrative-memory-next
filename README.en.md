# dsh-narrative-memory-next

[中文](./README.md) | **English**

[![Version](https://img.shields.io/badge/version-v3.7.1-blue.svg)](https://github.com/xling001/dsh-narrative-memory-next/releases)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-brightgreen.svg)](./LICENSE)

A lightweight, portable cross-session narrative memory plugin for **DeepSeek Harness (DSH)**, designed primarily for Chinese writing and conversation.

## Highlights

- **Portable zero-host kernel (`src/core/`)**: Pure TypeScript depending only on Node built-ins; all DSH integration lives inside the thin adapter `src/adapters/dsh/`.
- **Situations & lineage, not timeless assertions**: Each session keeps a single-page Markdown folio (`now` / `facts` / `open` / `scenes` / `notes`). Global memories live as plain Obsidian Markdown files split into isolated `Work` and `Companion` tracks.
- **One pen, decoupled from chat presets**: `writingFloor` and customizable `contrastExamples` govern how memories are written and consolidated, without overriding your chat persona.
- **Interweaving marginalia & user-first digest**: Leave inline notes in the right-hand Session Folio pane; the model reads open notes on tool tails and writes `→` replies back. Incremental consolidation slims verbose assistant replies into compact context anchors (`≤160` chars, code/tool noise stripped) so user intent and core decision/pivot turns drive memory creation without assistant self-reinforcement; companion standing snapshots also include a lightweight **Recent User Echo** stream (pure user utterances from the last 21 days, `≤240` tokens, zero assistant replies, rolling off naturally).
- **Zero-LLM BM25 + 1-hop recall & dual-track metabolic forgetting**: Sparse local BM25 + 1-hop hard-edge expansion prevents superseded conclusions from resurrecting; supports `id:<memoryId>` lossless full-card lookup (including `[archived]` cold cards) and a read-only Recall Sandbox (`模拟召回`) in the Vault; recall footprints power dual-track vitality (editorial cold-archive/wake on Work; gentle natural fading on Companion). Formed sessions stay on the shelf with persistent `host-map` bindings across DSH restarts—archiving is always human-controlled.
- **Dual-time botanical offline UI (`Memory Garden` & `Session Folio`)**: Summer Twilight Wisteria (dark) & Sunny Rice-Paper Botanical Garden (light), **12 offline hardcover session book covers** (6 sunlit botanical herbarium + 6 classical collector editions) with a 5-chapter reader, **10 track-split collector's postage stamps** in the Vault (Work → classical velvet emblems; Companion → botanical & butterfly herbarium plates) with perforated stubs, a right-edge sticky vertical stitched bookmark rail with scroll spy in the Session Folio, a classic force-cloud relational Memory Graph (`03 图谱`) with **3-tier memory layer coloring & sizing** (Gold = patterns/pinned, Moss = decisions/notes, Wisteria = first-hand verbatim), connected-only toggle, offline explainable auto-linking, shortest-path exploration, and manual Obsidian `related` threads — plus a shortId-gated wax-seal irreversible session seal drawer and a full-width background model setting card.
- **Two-stage dream layer & unified ledger (`07 梦`)**: Manual or optional low-frequency automatic dream runs (auto is off by default and only produces L2 proposals) create `thread` / `doubt` / `drift` / `revision` cards from deterministic candidates with one bounded model call. Confirm a `thread` with optional "adopt perspective only" (`mergeSources: false`) to skip digesting its source memories; `revision` cards may propose a complete rewrite of `Portrait` (work) or `Us 近况` (companion) and only a human confirmation writes the living doc. Dismissal writes a suppression tombstone; deleting removes an unconfirmed dream file only; lifting suppression removes only the tombstone. Digest and dream events share one read-only ledger.
- **Compatibility**: DSH `>=0.2.1-rc.3 <0.4.0-0` (v3.7.1 verified on `0.3.0-rc.3`), Node.js `>=24.22.3`.

## Development & Verification

```bash
npm install
npm run build   # Compile dist/ and stitch client.js from src/ui/*.ts
npm run check   # Dual tsconfig strict typecheck + lint-guard + Vitest suite
```

## License

[GNU AGPL-3.0](./LICENSE)
