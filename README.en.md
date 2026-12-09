# dsh-narrative-memory

[中文](./README.md) | **English**

[![Version](https://img.shields.io/badge/version-v2.1--dev-blue.svg)](./docs/PROGRESS.md)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-brightgreen.svg)](./LICENSE)

A cross-session narrative memory plugin for **DeepSeek Harness (DSH)**, written for Chinese use. Detailed documentation is in Chinese; this page is a summary.

> **Status:** backend v2.1 maintained for one round (current branch `maintenance/backend-20261210`; the previous `claude/refactor` version is preserved in tag `claude-backup-20261210`), tested on a live DSH install; no frontend yet.

## What it does differently

- **Situations, not assertions.** Each session keeps a page: the one thing happening now, corrections made this session, what is still open. The global layer only points at sessions and never rewrites them; retired conclusions keep the reason they were retired.
- **One pen.** Work and companionship are written in the same voice. A 4-line writing floor opens every session and is never trimmed — continuity lives in how things are said, not only in what is remembered.
- **Two tracks.** Work sessions keep decisions, lessons and preferences, without metaphor. Companion sessions keep scenes and how *she* has been lately. Companion material never surfaces in work sessions.
- **"Us".** `Us.md` at the vault root: a human-written base (the relationship, the manner of speaking), injected into every session, plus a few recent lines written by the model in companion sessions.
- **Truth checked by code.** An `original` memory must match the user's own words verbatim in the raw transcript; the assistant's words never count as evidence. After sealing, the origin session's own text (page, chapters, title, evidence rows) stays out of recall and prompts; already-consolidated derivatives are not rewritten, so seal before consolidation.
- **KV-cache safe.** The injected section is byte-stable within a session and refreshed only at session start, after consolidation, and after compaction.
- **Plain Markdown.** The vault opens in Obsidian; every memory links back to the session it came from.

## Install

```bash
npm install
npm run check
npm run build
```

Link the repository into your DSH profile's `node_modules/dsh-narrative-memory`, enable the plugin with a `vaultPath`, and restart DSH. Settings: [docs/CONFIG.md](./docs/CONFIG.md). Structure: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md). Plans and rejected ideas: [docs/ROADMAP.md](./docs/ROADMAP.md).

This Chinese plugin is the original; the English sibling repository **Aspectual Memory** was derived from it later. Both share one idea — every memory states its aspect — but realize it differently: English builds aspect into verb morphology (hence its four-slot sentence shape), while Chinese marks aspect with particles (在 / 了 / 过 / 还没), so structure is required only at a few load-bearing points. The theory write-ups live in the English repository's own `docs/`.

## License

[GNU AGPL-3.0](./LICENSE)
