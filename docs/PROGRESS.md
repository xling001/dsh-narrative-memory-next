# 进度

> 本分支 `claude/refactor` 从 `main@957ba3a`（v2.0.0-alpha.0 后端封板）切出，是独立的重构方向。
> 计划见库外的《叙事记忆-重构设想与计划单》；Phase 0–2.10 的逐条修补记录留在 git 历史里（`git show 957ba3a:docs/PROGRESS.md`）。
> 校验：`npm run check && npm run build`。

| 阶段 | 内容 | 状态 |
|---|---|---|
| R0 | 克隆、分支、基线（58 条测试） | 完成 |
| R1 | 瘦身：字数上限、注入预算、目录与命名、手记头部 | 完成，待真机验 |
| R2 | 分轨：工作轨 / 陪伴轨的配额、提炼流程与可见范围 | 完成，待真机验 |
| R3 | 「我们」页：底盘 + 近况 | 完成，真机验过（2026-12-09） |
| R3.1 | 真机后修补：降量去重、original 收紧、陪伴不绑项目、近况与此刻页写法 | 完成，待真机验 |
| R3.2 | 哪些会话算陪伴，由用户配置（预设 / 工作区） | 完成，待真机验 |
| R3.3 | 工作区气候（改名 + 自动放空文件）；空 Horizon 的首版提示 | 完成，待真机验 |
| R4 | 后来再看：召回后追加带日期的再读 | 未开始 |
| R5 | 梦（代码配对）与蒸馏；`tones` 只采原词 | 未开始 |

---

## R3.3 · 工作区气候与 Horizon 首版（2026-12-09）

- 「项目气候」改叫**工作区气候**：写的是「在这个工作区里，事情一向如何、相处一向如何」（这里的坑 / 她的节奏 / 我的语气）。一个工作区放一类相似的项目，正好共用一份。文件位置不变：`Projects/<工作区>/climate-<工作区>.md`。
- 第一次在某个工作区开会话时，自动生成一份三栏都空着的气候文件（`wx`，已存在不动；`unknown` 不生成），在 Obsidian 里能直接看到、由人来写。模型仍不自动写气候。
- 真机日志：那次工作会话第 1 轮整理 `horizon=no_change`。空库里 `no_change` 等于 Horizon 永远空着，所以 Horizon 为空时 Step 2 提示词多一句【首版提示】：已有明确主线就写首版，只是寒暄才选 no_change。

---

## R3.2 · 陪伴由用户声明（2026-12-09）

用哪个预设聊天、在哪个文件夹里聊，是每个人自己的习惯，插件不该靠猜。新增两个可选配置（默认都为空，行为与 R2 相同）：

- `companionPresets`：这些预设 id 一律算陪伴（不区分大小写，整名匹配）。
- `companionWorkspaces`：在这些工作区（填文件夹名或完整路径都行）里开的会话，只要预设不是工程或法务，就算陪伴——包括默认预设和没识别出来的预设。在这里用工程 / 法务预设做的事仍走工作轨。

只影响新建的会话（以及预设原本未识别的旧会话）；已经定了轨的旧会话不改。Windows 路径在配置里可以直接写。

---

## R3.1 · 真机后修补（2026-12-09）

第一次真机测试（R1–R3 五节全过）后，看产出质量发现的问题：

- **工作轨记得太细、记两遍**：一场 9 轮产出 7 条手记 + 9 条判断，含像素、色号；账本和手记重复。→ 工作轨 note 上限 6 → 3；Step 1 / Step 3 提示词加一句「能从产物文件里直接读到的参数、取值、文件名不进全局记忆」；Step 3 拿到 Step 1 已记的判断列表，不再重写成手记。
- **original 放水**：判断账本的依据只要不是「逐字等于助手原话」就保留 original（拼接、改写、带省略号的都漏过去了）；没有原话的 note 也拿 original。→ 判断：依据必须逐字命中该轮**用户**原话或工具回执才是 original；手记：没有 quote / toolRef 一律 derived。
- **陪伴手记绑在项目上**：陪伴会话开在某个工作目录下，手记就带上了 `project` 与 `binding: project`，项目归档时会变冷。→ 陪伴轨手记一律 `detached`、不带 project。
- **近况写成事件复述**、**陪伴此刻页写成总结和工具流水**：→ 近况提示词改为写「她这个人最近的样子、在意什么、需要我怎样陪」，不复述、不评判；`narrative_page_update` 描述改为「now 写此刻正在做的一件事，不写回顾或工具记录」（4 个工具描述合计 173 / 320 token）。
- **待查**：那次工作会话没有生成 `horizon.md`，原因（不必改，还是首次就超 300 字被拒）需要 DSH 日志确认。

---

## R3 · 「我们」（2026-12-09）

- 库的最顶层新增 `Us.md`，两段锚点：`<!-- narrative:us-standing -->`（底盘，只有人改）和 `<!-- narrative:us-season -->`（近况，模型改）。
- 第一次开场时自动生成，内容是默认底盘（只写关系和分寸，不含个人信息），称谓取全局叙事风格里的 `userReferenceLabel`；已存在就不动（`wx`）。
- 开场注入：底盘每场都带，紧跟写作底线、排在此刻页之前；近况只在陪伴会话里带。
- 近况只在陪伴会话的整理里更新：模型在 Step 3 顺带输出 `usUpdate`，用「她……，」起句，≤ 120 字，超出即作废；写之前从磁盘读回底盘原样写回，所以 Obsidian 里改过的底盘不会被覆盖；覆写前备份到 `_history/us-…`，日志记一条 `target: "us"`；Stage B 失败时和 Horizon / Portrait 一起回滚。
- 底盘由人写，代码不拒绝长的底盘，只在体检脚本里提示超过 200 字。
- 预算核算：工作会话各块写满约 1,460 / 1,500 token；陪伴会话约 1,300（不带 Portrait）。

---

## R2 · 分轨（2026-12-09）

按会话预设分两条轨（`trackForPreset`）：`companion` 预设是陪伴轨，其余（工程、法务、写作、通用、未识别）都是工作轨。

| | 工作轨 | 陪伴轨 |
|---|---|---|
| 提炼步骤 | Step 1 判断账本 → Step 2 Horizon → Step 3 手记与 Portrait | **只有 Step 3**（1 次模型调用） |
| 可写类型（每次上限） | note 6 · verbatim 1 · habit 1 · repressed 1 | verbatim 3 · habit 2 · motif 2 · note 2 · repressed 1 · dream 1 |
| 不写 | motif、dream、比喻 | claims、Horizon、Portrait |
| 写到 | `Global/Work/` | `Global/Companion/` |
| 召回与置顶能看到 | 只有工作轨 | 两条轨都能看到 |
| 开场注入 Portrait | 是 | 否 |

- 配额表从「每种预设一套」改成「每条轨一套」（`TRACK_QUOTAS`），`SceneQuota` 只剩 `track / label / maxPerConsolidation / voiceLine` 四项。
- Step 3 提示词带上本轨的一句语气说明；工作轨的提示词里不再出现 motif 的格式说明，输出格式里的类型列表按本轨配额生成。
- 报告状态：Horizon 没有改写且没有新产出时记为 `no_change`（陪伴轨的 Horizon 记为 `unchanged`，表示这一轨不碰它）。
- `src/` 本阶段净减约 50 行。
- 项目气候：保持只读（人可以在 Obsidian 里手写），暂不加自动写入，避免为一个空位新增机制。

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

- 项目气候只有读取，没有自动写入（R2 决定暂不加）。
- `style.json` 不会自动生成，缺省时用内置默认；等前端设置页。
- 分叉会话的轮号仍是父会话的绝对轮号，计数已按本场行数算（2.8 起），游标统一留待以后。
