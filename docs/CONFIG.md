# 可调配置

> **历史归档（v2.1 时期文档，已过时）**：文中引用的部分路径与配置项已不再对应当前代码。现行说明请以 [README.md](../README.md) 与 [收尾体检与维护手册-v3.4.1.md](./narrative-garden/收尾体检与维护手册-v3.4.1.md) 为准。

插件里凡是属于「每个人自己的习惯」的东西，都放在这里，不写死在代码里。分两类：**插件配置**（写在 DSH 的插件配置里，改完重启 DSH 生效）和**库里可以手改的文件**（在 Obsidian 里直接改，下次开场生效）。

---

## 一、插件配置

写在 DSH profile 的 `cordis.patch.yml` 里本插件那一段的 `config:` 下面。全部可选，不写就用默认值。

```yaml
- insert:
    - id: narrative-memory
      name: dsh-narrative-memory
      config:
        vaultPath: "<你的记忆库所在文件夹>"
        companionWorkspaces:
          - dshCompanion
        turnsRetentionDays: 30
```

| 配置项 | 默认 | 作用 |
|---|---|---|
| `vaultPath` | DSH 当前目录 | 记忆库所在的文件夹（会自动找到或建出其中的 `NarrativeVault`）。 |
| `companionPresets` | 空 | 这些预设 id 开的会话一律算**陪伴**，不论在哪个工作区。名字不区分大小写，要写完整的预设 id（如 `gemini-ccflash-minimal`）。 |
| `companionWorkspaces` | 空 | 在这些工作区里开的会话一律算**陪伴**，不论用什么预设。写文件夹名或完整路径都行。要在这里干活，就换个工作区。 |
| `turnsRetentionDays` | `30` | 一场会话**结束**后，原始对话 `turns.jsonl` 保留几天。填 `0` 表示永不清理。见下方说明。 |
| `workRecallIncludeCompanion` | `false` | 打开后，工作会话主动用 `memory_recall` 普通搜索时可以命中已经沉淀进全局库的陪伴轨手记。只影响这一条主动搜索：开场注入、置顶、整理提示词看什么、借阅其他会话原文都不随此项变化，陪伴会话的第一现场仍不会被工作会话直接拿到。 |
| `userReferenceLabel` | `她` | 记忆里怎么称呼你（「我们」页、气候、提示词都用它）。也可以写在 `style.json` 里，这里的优先。 |
| `turnRhythmInterval` | `12` | 积累多少轮未整理的对话后自动整理一次。 |
| `idleConsolidationMs` | `900000`（15 分钟） | 空闲多久后自动整理一次；`0` 表示关掉空闲整理。 |
| `enablePromptSection` | `true` | 是否在开场注入记忆。 |
| `enableTools` | `true` | 是否给模型注册 4 个记忆工具。 |
| `enableTurnCapture` | `true` | 是否记录原始对话。 |

**哪些会话算陪伴？** 三条规则依次看，命中一条就算：

1. 预设在 `companionPresets` 里；
2. 会话开在 `companionWorkspaces` 里；
3. 预设名兜底猜测（插件自己的猜测，容易把含 `chat` 的名字如含 wechat 的预设误判成陪伴，写了前两项配置就以配置为准）：名字里带 `companion` / `chat` / `friend` / `care` / `diary` 之一。

都不命中就是工作会话。两项配置都不写，就只有第 3 条在起作用。

**原始对话什么时候清理？**

- 一场会话「结束」指：在 DSH 里归档了，**或者**它的对话已经全部整理过、之后没再动。还有没整理的轮次时，永远不清。
- 结束满 `turnsRetentionDays` 天后，删掉这场的 `turns.jsonl`。此刻页、第一现场、手记都不动。
- 删之前，被某条 `original` 记忆或判断引用过的那几轮，会先原样存进 `Global/Evidence/`，所以「原话为证」不会断。
- 本地模式（`local-only`）的会话固定 7 天。
- 清理每天最多跑一次，跟在一次后台整理后面，不在启动时扫全库。

---

## 二、库里可以手改的文件

| 文件 | 改什么 | 说明 |
|---|---|---|
| `Us.md` | 「我们」下面的底盘 | 只有你能改；每场开场都会带上。「近况」由模型在陪伴会话里写，你也可以改。 |
| `Projects/<工作区>/climate-<工作区>.md` | 三栏：这里的坑 / 她的节奏 / 我的语气 | 工作区气候。第一次在该工作区开会话时生成空文件；模型不会自动写它。每栏写一两句，合计 ≤ 250 字。 |
| `Global/horizon.md` | 「常驻底盘」那一段 | 只有你能改；「本季主线」由模型写，≤ 300 字。 |
| `Global/style.json` | 写作底线、三组对照例、称谓 | 全局叙事风格。文件不存在时用内置默认；想改就新建它（格式见下）。 |
| 手记（`Global/Work/`、`Global/Companion/`） | 正文、标题，或者在头部加自己的属性 | 程序改状态（置顶、消化、冷存）时会保留你加的属性。请别删 `id` 那一行。 |

`style.json` 的格式：

```json
{
  "version": 3,
  "userReferenceLabel": "她",
  "writingFloor": { "lines": ["……", "……", "……", "……"] },
  "contrastExamples": [
    { "aspect": "事实纠偏", "prefer": "……", "avoid": "……", "why": "……" }
  ]
}
```

写作底线是开场永不裁掉的那几行，也是「他是不是同一个人」最依赖的部分，值得你亲手打磨。

---

## 三、写死的数字（以后如有需要再放出来）

| 数字 | 值 | 在哪 |
|---|---|---|
| 开场注入总预算 | 2,000 token | `src/injector/index.ts` |
| Horizon 本季主线 / Portrait / 近况 / 后来再看 | 300 / 300 / 120 / 200 字 | `src/linguistics/constitution.ts` |
| 每次整理可写的手记条数 | 工作轨 note 3 条；陪伴轨见 `TRACK_QUOTAS` | `src/linguistics/persona.ts` |
| `_history/` 保留代数 | 20 | `src/global-store/global-store.ts` |
