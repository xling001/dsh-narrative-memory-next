# v2.2 前端进度 · 交接给下一个会话

> 写于 2026-12-10。当前分支 `frontend/v2.2-probe`，后端内核未改（等于 `maintenance/backend-20261210 @23f1342`）。
> 这份文档只讲**界面这一层**：做了什么、怎么跑、踩过什么坑、还剩什么。后端口径仍以 `docs/ARCHITECTURE.md`、`docs/ROADMAP.md` 为准。

## 一、现在能用的东西

一个客户端半（`client.js`，纯 JS 无构建）+ 一组宿主只读路由。界面上有两处入口：

| 入口 | 座位 | 状态 |
|---|---|---|
| 左侧栏「叙事记忆」图标 | `sidebar.panellist` + `main`（同 id `narrative-memory`） | **占位页**，只有一段说明，未接数据 |
| 会话右栏「本场记忆」页签 | `sidebarRightTabs.register` + `sidebar.right.pane.tab(-title)` | **已接真实数据** |
| 会话页头「本场记忆」按钮 | `conversation.session.header.utilities` | 装了 better-sidebar 时自动隐藏（入口用它的开始页卡片） |

右栏页签自上而下五节：

1. **信箱** —— 用户写给模型的一句话。可写、可改、可撤下；写进 `page.md` 末尾的 `<!-- narrative:annotations -->` 区块。
2. **此刻在场 / 本场事实与更正 / 本场未完** —— 读 `page.md` 的三个锚点区。
3. **决定账本** —— 只列**本场诞生**的判断（`claims.json` 里 `originSessionId` 匹配的那几条），现行一行一条，已推翻的划掉并带理由；底下附全库计数，全库浏览留给全局面板。
4. **第一现场** —— 本场 `scenes/` 列表，点一条就地展开正文与原话。
5. **本场手记** —— 本场诞生的全局记忆（`Global/Work|Companion/` 里 `originSessionId` 匹配），带形态与出处档，点开就地展开。

标题显示宿主的**当前**会话名；如果和库里记录的旧名不同，底下多一行灰字「库里记的标题：…」。

## 二、怎么跑、怎么验

```bash
npm run check     # 类型 + 规范 + 全部测试（当前 88 条）
npm run build     # 产出 dist/，DSH 经 Junction 直接加载
```

- 构建只增量写 `dist/`，**换路线或回退后先删 `dist/` 再 build**，否则残留产物会误导。
- 客户端 `client.js` 不参与 `tsc`，改它**不需要 build**，但需要重启 DSH（或客户端热重载生效）。
- 重启后日志里应能看到 `dsh-narrative-memory: panel api registered at /dsh-narrative-memory/api`；看不到就是路由没挂上。
- 真机验证只认截图：注册成功 ≠ 渲染正确。

## 三、数据通道（这是本轮的主要成果）

宿主注册一条前缀路由，客户端同源 `fetch`。信封统一 `{ ok: true, value }` / `{ ok: false, error, message }`。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/session-page?hostId=` | 此刻页三节 + 注解文本 + 宿主当前标题 |
| GET | `/scenes?hostId=` | 本场第一现场（去掉 `filePath`） |
| GET | `/claims?hostId=` | 本场判断 + 全库计数 |
| GET | `/memories?hostId=` | 本场手记（去掉 `filePath`） |
| POST | `/annotation` `{hostId, text}` | **唯一的写路径**；空字符串即清空 |

`hostId` 两种形状都接受（`session-<uuid>` 与裸 `<uuid>`），因为 `Sessions/host-session-map.json` 里两种都有。

### 三条硬约束

1. **服务必须先声明再读。** Cordis 只物化声明过的服务，`ctx.get('webServer')` 在没声明时拿到的就是 `undefined`，界面会**静默**没有数据。正确写法是 `ctx.inject(['webServer'], (scoped) => …)`；`agents` 同理。
2. **服务方法必须当方法调用。** 把 `register` 解构成变量再调用会丢 `this`，宿主内部读 `this.options.policy` 直接抛 `Cannot read properties of undefined`。写成 `scoped.webServer.register(route)`。
3. **座位要按活插槽表来，不要照文档猜名。** 用 `cordis_inspect_query`（client 的 `Slots.listSubTree`）读当前安装的插槽树。上一轮踩过"注入里放一个不存在的服务，整个界面不出现"的坑。

## 四、这一轮踩过的坑（按代价排）

1. **界面消失不报错。** 注入声明里放未证明存在的服务，工厂永远等不到，界面直接不出。出事先回退到最后一版能用的，再照已证实的实现重写。
2. **服务未声明 = 静默无数据。** 见上。
3. **方法解构丢 this。** 见上。
4. **纯 JS 客户端没有类型检查。** 用到未声明变量（`claims`、`totals`）只有真机才炸，还好 better-sidebar 的错误边界接住了，没有整栏白屏。已加 `tests/client-smoke.test.ts`：用假 React 把每个注册组件渲染一遍，能抓住这类错误。**这道闸用「先抽掉那一行让它变红」验证过。**
5. **标题不同步。** 页的 `title` 只在建场时写一次，宿主改名不会回流。现在读时向宿主 `sessionTitle` 要当前标题，库里那份作为脚注显示。
6. **客户端与宿主不一起生效。** `client.js` 改了立刻有（loader 直接读文件），宿主 `dist/` 的改动必须**重启 DSH**。表现是界面已经是新的、接口却返回 404，很容易误判成写坏了。判断方法：看 DSH 进程启动时间是否早于最后一次 `npm run build`。

## 五、还没做的（按建议顺序）

### 已定的设计（照这个做，不要再讨论一轮）

1. **信箱独立成文件**：`Sessions/<月>/<ns>/mailbox.jsonl`，**事件流**，一行一件事，永不改写：
   - `{"type":"mail","id","at","target","text"}` / `{"type":"ack","id","at","receipt"}` / `{"type":"withdraw","id","at"}`
   - `target`：`page` / `memory:<id>` / `claim:<id>` / `horizon` / `none`
2. **未处理 = 纯数据判断**：有 `mail`、无 `ack`、无 `withdraw`。不依赖模型是否回应。
3. **读所有未处理的**（不是"只读最新一条"），让模型知道每条指向哪儿。
4. **「只记着，不用回」的勾**：勾上不进未收列表，避免"随手一句"变成"它欠我一封信"。
5. **已收只能"收起"，不能一键删**：回执是它的行为记录；要删去文件里删。
6. **超期提醒**：未收回超过 N 天，界面标"未收 · 第 N 天"，不自动删。
7. 召回已经会带未处理批注（`memory_recall` 的 `session:facts` 与跨会话借阅）。

### 待做

1. ~~信箱改造~~ **已完成**（`fbd990d`）：`Sessions/<月>/<ns>/mailbox.jsonl` 事件流、`SessionMailbox` 独立模块、`GET /session-page` 带 mailbox、`POST /mail`、`POST /mail/withdraw`、界面"未收 + 已收折叠"。
   **回执存指针，不存说法**（`ab25485` → 后续改成指针）：`planReceipts()` 是纯函数，输入是这次整理对**具体条目**做过的事（`EntryOutcome[]`：`kind` + `id` + 一句话 + `ref` 指针），输出是给哪封信回执、回执文字与指针。判定只有四条，全部以"这次真的动了什么"为据，不读模型自述：
   | 信指向 | 回执条件 | 回执文字 | 指针 |
   |---|---|---|---|
   | `horizon` | 这次改写了季节段 | Horizon 的季节那一段改过一版了 | 无 |
   | `claim:<id>` | 这条判断被更正 | 这条结论被更正了 | 新的 `claim:<id>` |
   | `memory:<id>` | 这条被标作废 | 这条被标作废了 | 新的 `memory:<id>` |
   | `memory:<id>` | 这条被整理进新的一条 | 这条被整理进新的一条了 | 新的 `memory:<id>` |
   | `memory:<id>` | 这次"后来再看"了它 | 后来又看过一遍 | 无 |
   **`page` / `none` 永不自动回执**：整理步骤不碰那一页，替她回执等于把一封没被处理的信从模型视野里悄悄拿掉。这类信留在未收，由她撤下。
   回执在事务提交**之后**写，写挂了只加一条警告、不回滚——回执是派生记录，缺一条只是信多留一轮。
   界面拿到 `ref` 后**按名字显示它指向的那一条**（那条就是本场产出的，已在屏上），不是甩一个 id。
   **指向怎么给**：决定账本、本场手记每一行右边一个很淡的「留给它」，点下去那一刻写信框就长在那一行下面（不跳到页顶），信记成 `claim:<id>` / `memory:<id>`；页顶那个写信框给「这一段 / Horizon」两个选项。未收列表里会标出每条指向哪儿。信放出去后指向自动回到「这一段」。
2. ~~手记「被推翻」语义~~ **已完成**：状态加 `superseded`，`supersededBy` 有了写手（`GlobalStore.markSuperseded`），整理 Step 3 允许模型在写新条时带 `supersedes: [旧 id]`。硬门：**只能标这次 prompt 里给它看过的条目**（和「后来再看」同一条规则），旧条正文一字不改，只加状态与指针。`listMemories` 默认把作废的滤掉，要看得传 `includeSuperseded`。形状照 `ROADMAP.md:103` 的 curator 三件事，没有新增模块。
3. ~~界面「标作废」~~ **已完成**：本场手记每行多一个「标作废」（已作废的行变成「恢复」）。点标作废 → 该行下面长出理由框，理由必填（`ROADMAP.md:21` 的要求），写进 frontmatter `supersededReason`；只改状态，正文一字不动。恢复把状态、理由、指针一起清掉。路由 `POST /memory-verdict`（`{hostId, id, voided, reason?}`），不传理由直接 400 `MISSING_REASON`，未知 id 404。
4. **项目气候写入**：`ProjectClimateStore.updateClimate` 目前**零调用者**，气候只有空模板、从没被写过。建议整理 Step 3 顺手写一次；放第 3 步还是单开一步待作者定。
5. **左栏全局面板**：仍是占位页。
6. **审美收尾**：紫罗兰面积、字号、暗色观感，以作者眼睛为准。

### 已知未决

- 批注指向 `memory:<id>` 时，模型的合法动作只有"写一条新记回应 + 标旧条"或"等下次整理"——**没有直接改单条记忆的工具，且这是有意的**。不要为了"改得快"去加这个工具。
- **整理时模型看不到信箱**：信只经 `memory_recall` 到达模型。所以回执的含义是"你指的那条确实动了"，不是"它读了你的信才动的"。回执文字按事实写，不要写成"我读到并照做了"。
- 芯片标题 `本场记忆` 在 better-sidebar 的标签位仍可能被截成 `本场记`。

## 六、给下一个会话的三句话

- **先读 `docs/ROADMAP.md` 的已否决与已放下，再动任何东西。** 这一层的诱惑是加机制。
- **改界面之前先确认它现在真的在跑**：日志有那一行、页签能出数据、`npm run check` 全绿。
- **作者的判断优先于任何设计文档**，包括这份。她说"先回退"就回退，她说"不要加"就不加。

## 七、提交索引（分支 `frontend/v2.2-probe`）

| 提交 | 内容 |
|---|---|
| `43c9633` | 探针一：左栏图标 + 主区占位页 |
| `ad96ad4` | 探针二：右栏页签类型、正文、芯片标题、页头入口、better-sidebar 双注册 |
| `9b415c9` | 只读路由 `/session-page` 与页签真实数据 |
| `70b1acb` | 修：`webServer` 改为 `ctx.inject` 声明；兼容两种 host id |
| `3983ea3` | 修：`register` 当方法调用（`this` 丢失） |
| `36cf06c` | 第一现场：`/scenes` 路由 + 就地展开；芯片改「本场」 |
| `e9e2993` | 决定账本：`/claims` 路由（只看本场 + 全库计数） |
| `07a24de` | 本场手记：`/memories` 路由；字号放大一档 |
| `950f124` | 气氛：纸面偏紫、分隔线混色、章记号、4pt 间距 |
| `309ee1f` | 标题读时对齐宿主；芯片恢复「本场记忆」 |
| `843345c` | 修：`agents` 也改为 `ctx.inject` 声明 |
| `040d1f3` | 芯片字号压到 11px |
| `5a9f5a7` | 信箱：一条批注、锚点区块、唯一写路径 |
| `fbd990d` | 信箱独立成 `mailbox.jsonl` 事件流；界面未收/已收折叠 |
| `ddecd6f` | 文档：信箱收尾，记下回执没通路 |
| `ab25485` | 回执：整理时按"它指的东西动了没"自动回执 |
| `84c25e6` | 指向：每行「留给它」，写信框就地长在那一行下面 |
| `65b3d98` | 标作废：手记加 `superseded` 与写手；回执改存指针 |
| `a21ff5f` | 人动手：每行「标作废」要理由 / 「恢复」清干净 |
