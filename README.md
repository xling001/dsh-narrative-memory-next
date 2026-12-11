# dsh-narrative-memory

**中文** | [English](./README.en.md)

[![Version](https://img.shields.io/badge/version-v2.1--dev-blue.svg)](./docs/PROGRESS.md)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-brightgreen.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20.11.0-339933.svg)](./package.json)

面向 **DeepSeek Harness（DSH）** 的跨会话叙事记忆插件。

它不把过去谈成的结论当作无时间坐标的事实灌回提示词，而是记下**处境**：什么正在发生、什么刚翻过去、什么还没了结、什么一向如此。所有记忆都是纯 Markdown，可以直接用 Obsidian 打开、阅读、手改。

> **状态**：后端 v2.1 已维护一轮（`maintenance/backend-20261210`；此前 `claude/refactor` 版本已备份在标签 `claude-backup-20261210`），已在 DSH 上跑过真机测试。前端 v2.2 在另一条分支 `frontend/v2.2-probe` 上做到「左栏四页 + 会话右栏一页签」，移交见 [docs/FRONTEND-PROGRESS.md](./docs/FRONTEND-PROGRESS.md)，后端进度见 [docs/PROGRESS.md](./docs/PROGRESS.md)。

---

## 它和别的记忆插件有什么不同

**记处境，不记断言。** 每场会话有一页「此刻页」：此刻在做的一件事、本场的更正、还没了结的事。全局层只引用会话，不改写会话；旧结论作废时留下作废的理由，而不是悄悄删掉。

**一支笔。** 不管工作还是陪伴，记忆出自同一套写法：开场第一块是 4 行写作底线，永不裁切。我们相信连续性主要在叙事方式里——换了模型但记得全部内容，一眼就能看出不是同一个人。

**工作与陪伴分两条轨。** 工作会话记决定、教训和偏好，不用比喻；陪伴会话记现场和「她」最近的样子。陪伴里的内容不会出现在工作会话里。

**「我们」。** 库的最顶层有一页 `Us.md`：上半是你写的底盘（你们是什么关系、说话的分寸），每场开场都会带上；下半是他在陪伴会话里写的近况。

**真伪交给代码，不交给提示词。** 「她说过」必须在原始对话里逐字找到她的原话；助手自己的话永远不能当证据。封存后，原会话的原文（含此刻页、章节、会话标题、证据存档里的命中片段）不再进入检索和提示词；已经整理出去的衍生物不会被回溯改写，所以封存最好在整理之前做。

**不击穿 KV Cache。** 开场注入在同一会话里逐字节不变，只在会话开始、整理之后、上下文压缩之后刷新。

---

## 记忆是怎么长出来的

```text
一场会话
  ├─ 此刻页（now / facts / open）    ← 会话中途，模型自己写
  ├─ 第一现场 scenes/                ← 值得原样留下的那一刻，带原话
  └─ 原始对话 turns.jsonl            ← 零 LLM 记录；结束后按保留期清理
        │  整理（每 12 轮 / 空闲 15 分钟 / 压缩前 / 散场 / 手动）
        ▼
工作轨：判断账本 → Horizon 本季主线 → 手记 + 工作画像
陪伴轨：手记 + 「我们」近况
两条轨都可以：在某条旧手记末尾追加「后来再看」（原文不动）
        │
        ▼
下一场开场：写作底线 → 我们 → 此刻页 → 工作区气候 → 置顶 → Horizon → 画像
```

完整结构见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

---

## 库的样子

```text
NarrativeVault/
├── Us.md                          # 「我们」
├── Sessions/2026-12/<会话>/       # 此刻页、第一现场、原始对话
├── Projects/<工作区>/             # 工作区气候（你来写）
└── Global/
    ├── horizon.md  portrait.md  claims.json  style.json
    ├── Work/                      # 工作轨手记
    ├── Companion/                 # 陪伴轨手记
    ├── _history/                  # 覆写前的整份备份
    ├── Evidence/                  # 被引用原话的长期保底
    └── Sealed/                    # 封存区
```

每条手记的头部有一个 `origin: "[[…-page]]"`，在 Obsidian 里点一下就回到它出自的那场会话。

---

## 安装

需要 Node.js ≥ 20.11.0，DSH ≥ 0.2.1-rc.3。

```bash
npm install
npm run check    # 类型检查 + 规范检查 + 全部测试
npm run build    # 生成 dist/
```

1. 把本仓库目录用符号链接 / Junction 挂到 DSH profile 的 `node_modules/dsh-narrative-memory`。
2. 在 DSH 插件配置里启用 `dsh-narrative-memory`，写上 `vaultPath`。
3. 重启 DSH，新开会话问「列出你现在所有可调用的工具」，能看到 4 个记忆工具就接上了。

所有可调项（陪伴怎么判断、原始对话保留几天、称谓、整理节奏……）见 [docs/CONFIG.md](./docs/CONFIG.md)。

体检（只读）：

```bash
node scripts/vault-doctor.mjs "<你的记忆库路径>"
```

---

## 文档

| | |
|---|---|
| [ARCHITECTURE](./docs/ARCHITECTURE.md) | 现在的结构：三根轴、两条轨、每种记忆怎么写、注入与整理 |
| [CONFIG](./docs/CONFIG.md) | 可以调的东西，和库里可以手改的文件 |
| [ROADMAP](./docs/ROADMAP.md) | 以后做什么、哪些方案被否了、可选模块会不会动到主干 |
| [PROGRESS](./docs/PROGRESS.md) | 每一步改了什么、为什么 |
| [FRONTEND-PROGRESS](./docs/FRONTEND-PROGRESS.md) | 界面这一层：现在到哪了、在 DSH 上做前端的坑、还剩什么（移交包） |
| [MIGRATION-GUIDE](./docs/MIGRATION-GUIDE.md) | 从别的记忆系统手动迁移 |

这个中文版是正源，先行存在；英文姊妹仓库 **Aspectual Memory** 是后来从它派生的分支。两者共享同一套想法——每段记忆都要说清自己的「体」（在进行 / 刚翻过去 / 还没了结 / 一向如此）——但落法不同：英文把体做进了动词变形，于是句子有了四槽的固定形状；中文的体靠「在 / 了 / 过 / 还没」这些词，不靠动词变形，所以结构只落在少数承重点上。英文仓库的理论（内时间、解释学循环、句法指纹）写在它自己的 `docs/` 里。

## License

[GNU AGPL-3.0](./LICENSE)
