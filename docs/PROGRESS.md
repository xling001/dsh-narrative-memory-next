# 进度

> 本分支 `claude/refactor` 从 `main@957ba3a`（v2.0.0-alpha.0 后端封板）切出，是独立的重构方向。
> 计划见库外的《叙事记忆-重构设想与计划单》；Phase 0–2.10 的逐条修补记录留在 git 历史里（`git show 957ba3a:docs/PROGRESS.md`）。
> 校验：`npm run check && npm run build`。

| 阶段 | 内容 | 状态 |
|---|---|---|
| R0 | 克隆、分支、基线（58 条测试） | 完成 |
| R1 | 瘦身：字数上限、注入预算、目录与命名、手记头部 | 完成，待真机验 |
| R2 | 分轨：工作轨 / 陪伴轨的配额与提示词 | 未开始 |
| R3 | 「我们」页：底盘 + 近况 | 未开始 |
| R4 | 后来再看：召回后追加带日期的再读 | 未开始 |
| R5 | 梦（代码配对）与蒸馏；`tones` 只采原词 | 未开始 |

---

## R1 · 瘦身（2026-12-09）

**字数与预算**

- Horizon 本季主线 ≤ 300 字（取消下限），Portrait ≤ 300 字，项目气候 ≤ 250 字。数字只写在 `src/linguistics/constitution.ts` 一处，提示词从这里读。
- 这三份常驻文档超出上限时，这次改写作废、保留上一版（Hard Gate `LENGTH_OVER_LIMIT`），不截断、不重写第二遍。
- 隐藏注释（`<!-- seen:... -->`）不计入字数。
- 常驻快照预算 1,200 → 1,500 token。各块都写满时约 1,290 token，不会有整块被挤掉（有测试）。
- Step 1：只有已定的决定进 claims；提议留在会话此刻页。`PROMPT_VERSION = v2.2.0`。

**目录与命名**

- `Global/Work/`、`Global/Companion/` 取代 `Global/Memories/<类型>/`；类型仍是文件名前缀。陪伴预设的会话写进 Companion，其余写进 Work（`trackForPreset`）。
- 全局文件：`horizon.md`、`portrait.md`、`style.json`、`claims.json`、`journal.jsonl`。
- 会话目录：此刻页保留全库唯一的 `ns-…-page.md`；给程序读的改为 `meta.json`、`turns.jsonl`、`chapters.jsonl`。
- 项目气候：`Projects/<项目>/climate-<项目>.md`。
- 删除没有调用方的路径：项目 notes、`Global/Graph/`、`Imports/`。

**手记头部**

- 空值不写；`slug / dateStamp / shortId` 从 `id` 推出，不再重复存；去掉 `detachedAt`（`binding` 省略即为 detached）。
- 来源写成 Obsidian 链接 `origin: "[[ns-…-page]]"`，点一下跳回那场会话。
- 新增 `track`（work / companion）和 `model`（哪个模型写的）。
- Obsidian 里手动加的属性，程序改状态（置顶、消化、冷存）时会原样保留。
- 头部解析兼容 Obsidian 属性面板写回的块状列表和无引号列表。

**体检脚本**

- `scripts/vault-doctor.mjs` 新增两项：常驻文档超限、旧版目录残留。

**不兼容说明**

旧库（`Global/Memories/`、`narrative-*.md`、`ns-…-meta.json`）这一版不再读取。测试库已整库备份后清空；如需迁移旧数据，另写一次性脚本，不进插件运行时。

**已知未做**

- 项目气候只有读取，还没有写入路径（R2 决定）。
- `style.json` 不会自动生成，缺省时用内置默认；等前端设置页。
- 分叉会话的轮号仍是父会话的绝对轮号，计数已按本场行数算（2.8 起），游标统一留待以后。
