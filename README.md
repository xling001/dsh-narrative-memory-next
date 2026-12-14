# 记忆花园 · dsh-narrative-memory-next

**轻量、可移植的中文跨会话叙事记忆插件（DeepSeek Harness v3.0.0）**

> 不记「没有时间坐标的断言」，而记**处境、来路、翻案与两个人共写的页边交织**。
> 台前 100% 纯本地 Markdown，可直接用 Obsidian 打开与手改；幕后机器底稿收纳于 `.narrative/`。

---

## 核心特色

1. **一支笔记事 × 与聊天预设解耦**：写作底线与可自定义写法参考（支持自由增删、「避开」留空）只约束模型**如何整理和书写记忆**；回复用户时始终服从当前 DSH 预设口吻，仅在需要时提供可选的「预设补充」。
2. **会话优先 × 双轨隔离 × 字节稳定缓存**：重要度按离当下的远近排（记忆说明 + 我们底盘 ＞ 本场此刻页 ＞ 工作区气候 ＞ 置顶 ≤3 ＞ 视界 / 画像）；工作轨与陪伴轨物理分流；单场会话内开场系统提示快照逐字节稳定，重启自动预热。
3. **页边交织闭环（源自 `drc`）**：在右栏 **「本场叙事」** 对话或任意卡片下方就地留眉批，模型通过工具返回尾部读到后可直接写 `→` 回执；单步增量整理将用户批注按最高权重 `original` 本人原话吸收，可直接推翻旧决定。
4. **零模型有效召回（BM25 + 1 跳硬关系边）**：零外部 Embedding 依赖，纯本地稀疏词频打分并展开 `supersedes` / `superseded_by` / `digested` / `origin` / `user_note` 一跳硬边，根治作废旧结论诈尸；支持 `"session:list"` 翻历史目录与 `"session:<nsId>"` 只读借阅。
5. **五个精炼工具（总描述 ≤ 320 token）**：`narrative_capture`、`narrative_page_update`、`memory_recall`、`memory_verdict`（仅在用户明确要求纠偏时标作废或追加「后来再看」）、`narrative_consolidate`（支持 `force: true` 强制重整）。
6. **「记忆花园 / 本场叙事」古典前端**：左栏五页（工作区与历史会话预览 / 全库卡片墙与折叠名录 / 视界与纯正文快照对比 / 我们 / 笔法与自定义写法参考）+ 右栏页边交织信笺与短 ID 门控不可逆封存，明暗双主题对比度达标。
7. **核心零宿主依赖**：`src/core/` 与 DSH 彻底解耦，所有宿主集成均收敛在极薄的 `src/adapters/dsh/`。

---

## 本地记忆库结构

```text
NarrativeVault/
├── Us.md                     # 「我们」：关系底盘（人写）+ 陪伴近况（陪伴轨模型更新）
├── Horizon.md                # 「视界」：工作底盘（人写）+ 本季主线（工作轨模型更新）
├── Portrait.md               # 「画像」：跨工作区稳定协作姿态（工作轨模型更新）
├── Workspaces/<slug>.md      # 工作区气候（这里的坑 / 她的节奏 / 我的语气）
├── Sessions/YYYY-MM/ns-*.md  # 单页会话本（此刻在场 / 更正 / 未完 / 第一现场 / 页边批注）
├── Memories/Work|Companion/  # 双轨隔离记忆卡片（单条即独立 .md，保留 Obsidian 自定义属性）
└── .narrative/               # 幕后区（style.json / host-map / journal / raw-turns / evidence / history / sealed）
```

---

## 开发、体检与迁移

```bash
npm run build   # 编译 dist/ 与模块化前端 client.js
npm run check   # 双 tsconfig 严格类型检查 + 规范守卫 + 全部自动化测试

# 只读健康体检（绝不修改任何文件）
node scripts/vault-doctor.mjs "<你的 NarrativeVault 路径>"
```

如需将旧版 v2 记忆库无损迁入新布局（不改动原库）：

```bash
node scripts/migrate-v2-vault.mjs "<旧v2库路径>" "<新v3库路径>" --dry-run
node scripts/migrate-v2-vault.mjs "<旧v2库路径>" "<新v3库路径>"
```

完整设计理念与架构文档见 [docs/narrative-garden/](./docs/narrative-garden/)。
