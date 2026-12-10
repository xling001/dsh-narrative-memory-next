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

1. **模型侧清空批注。** 召回已经会把信箱带出去（`memory_recall` 的 `session:facts` 与跨会话借阅都会附「她留的话」），但"采纳后自动消失"仍只有用户手动「撤下」。若要模型处理完就清空，需在整理提示词里加一句约束。这会改变模型行为，**加之前先与作者确认**。
2. **左栏全局面板仍是占位。** 全局视野（会话列表、全库手记、常驻文档、Horizon 版本对比）都还没有。
3. **审美未定稿。** 紫罗兰已作为氛围铺开（纸面混 4%、分隔线混 26%、章记号），但面积、字号、暗色下的观感仍需作者眼睛判。不要自己拍板。
4. **芯片标题被截。** `本场记忆` 四个字在 better-sidebar 的标签位里会被截成 `本场记`，已把字号压到 11px；若仍截，考虑改叫「本场」。
5. **没有写"打开某一场历史会话的只读页"入口。** 需要时应走全局面板，不要塞进右栏。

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
