# 叙事记忆 v2 手动迁移与目录结构引导档案

> 插件本体专注当下运行与日常沉淀，不内置其他记忆插件的自动迁移器。如果你有旧版笔记、对话摘录或其他工具导出的记忆，可以随时照这份引导档案**手动挑选迁移**（也可以把这份档案连同旧笔记交给任意 AI 助手帮你整理成标准格式）。

---

## 一、迁移前的叙事取向（先选对，再动手）

1. **只搬“人味与骨血”，不搬流水账**：
   - 值得搬进来的，是能让你和助手跨越时间感到“还是同一个人”的内容：**有原话温度的现场瞬间**、**真正被验证过的长期决定/偏好**、**跨多场反复出现的协作习惯**、以及你亲手定调的**常驻底盘**。
   - 旧版 RAG 知识库、过期任务清单、一次性的报错日志、已经作废的旧方案，**一律不必搬**——搬进来只会污染当下工作。
2. **句法即氛围**：
   - 我们的记忆不是冷冰冰的数据库，每种文件有自己的**人称与时态**：模型读到这些句子时，会被句子本身的结构自然带入对应的氛围与声线。

---

## 二、目录结构速查（唯一事实源：`NarrativeVault/`）

```text
NarrativeVault/
├── Us.md                                # 「我们」：底盘（你写）+ 近况（模型写）——推荐第一个手写
├── Global/
│   ├── horizon.md                       # 常驻底盘（你写）+ 本季主线（模型写）
│   ├── portrait.md                      # 工作姿态画像（可换人称，不写项目名）
│   ├── style.json                       # 全局叙事风格（写作底线 + 对照例 + 称谓）
│   ├── claims.json                      # 判断账本（系统维护，建议由对话自然沉淀，不手搬）
│   ├── Work/                            # 工作轨手记
│   └── Companion/                       # 陪伴轨手记
└── Projects/<工作区>/climate-<工作区>.md   # 工作区气候（三栏：这里的坑 / 她的节奏 / 我的语气）
```

手记放 `Work/` 还是 `Companion/`：关于做事的放 `Work/`；关于她、关于你们之间的放 `Companion/`。工作会话读不到 `Companion/`。

---

## 三、核心文件的写法模板

### 1. `Us.md`（推荐第一个手写）

```markdown
---
last_edited_by: "human"
updatedAt: "2026-12-08T00:00:00.000Z"
---

## 我们
<!-- narrative:us-standing -->
用「我」的口吻写你们是什么关系、说话的分寸，两三句即可；每场开场都会带上，所以写在任何场合都成立的话。
<!-- /narrative:us-standing -->

## 近况
<!-- narrative:us-season -->
<!-- /narrative:us-season -->
```

插件第一次开场时会自动生成一份默认版；直接改「我们」下面两行注释之间的内容就行，注释本身别删。

### 2. `Global/horizon.md`

```markdown
---
last_edited_by: "human"
updatedAt: "2026-12-08T00:00:00.000Z"
consecutiveNoChangeCount: 0
version: 1
---

## 常驻底盘
<!-- narrative:horizon-standing -->
你希望长期不变的边界与原则（模型永远不会覆写这一段）。
<!-- /narrative:horizon-standing -->

## 本季主线
<!-- narrative:horizon-season -->
一句「我正在……」加两三句来路与未完，≤ 300 字；也可以先空着，让模型写第一版。
<!-- /narrative:horizon-season -->
```

### 3. 手记：`Global/Work/` 或 `Global/Companion/` 下的 `<类型>-<YYYYMMDD>-<4位十六进制>-<短标题>.md`

文件名示例：`verbatim-20261208-a1b2-别猜直接看真实输出.md`（避免逗号与 Windows 非法字符）。头部只写有值的字段：

```markdown
---
id: "verbatim-20261208-a1b2-别猜直接看真实输出"
kind: "verbatim"
track: "work"
title: "别猜，直接看真实输出"
createdAt: "2026-12-08T00:00:00.000Z"
provenance: "migrated"
origin: "[[ns-20261207-legacy-page]]"
status: "active"
quote: "别猜，直接看真实输出"
tones: ["较真", "清醒"]
---

核对构建日志时她说“别猜，直接看真实输出”，我当场改掉了凭印象做的旧判断。
```

**字段要点**：
- `id` 必须和文件名（去掉 `.md`）一致，类型、日期、短 ID 都从它读出。
- `provenance`：带真实原话与明确出处的旧手记标 `"migrated"`；纯归纳标 `"derived"`；不要标 `"original"`（那只留给插件自己核对过的原话），也不要标 `"echo"`。
- `origin`：旧系统没有会话可指时，统一写一个虚拟会话，如 `[[ns-20261207-legacy-page]]`。
- `project`：只属于某个工作区的工作手记才写，并加 `binding: "project"`；不写就是全局。
- `pinned: true`：最能代表你们默契的 1–3 条，会直接进开场。

### 4. `Global/portrait.md`（可选）

可换人称（不写「我记得那天」），不写项目名，只写跨项目稳定的协作姿态，≤ 300 字；近况行可在行尾附 `<!-- seen:YYYY-MM-DD -->`，14 天后自动淡出。

### 5. `Global/style.json`（可选）

格式见 [CONFIG.md](./CONFIG.md) 第二节。

---

## 四、不要搬的东西

- 判断账本 `claims.json`：让对话自然沉淀，手搬容易出现没有依据的 original。
- 会话目录 `Sessions/`：插件按自己的格式生成，旧会话不必搬。
- 旧版的 `Global/Memories/<类型>/`、`narrative-*.md` 文件名：这一版不再读取，体检脚本会把它们列为「旧版目录残留」。
