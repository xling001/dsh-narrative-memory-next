# 00 · 叙事与花园记忆（Narrative & Garden Memory）总纲与启动指令

> **所在仓库与分支**：`E:/DSH workSpaces/dshProject/dsh-narrative-memory-next` ｜ 分支 `refactor/narrative-garden`（自 `frontend/v2.2-probe@5deff0d` 切出）
> **指导定位**：本目录（`docs/narrative-garden/`）是「叙事与花园记忆」轻量化重构的**唯一架构真源与设计宪章**。前序摸索期文档（`docs/ARCHITECTURE.md`、`docs/ROADMAP.md`、`移交包-2026-12-09/`）保留作为历史对照；遇到取舍冲突时，一律以本目录为准。
> **审美参考图目录**：`E:/DSH workSpaces/dshProject/叙事与花园-审美参考/`（共 6 张原图，不打入 npm 发布包，供实现前端时直接对照查看）。

---

## 一、开新会话交给 Neon 时直接粘贴这段

```text
你好。接下来由你按既定架构指导书，在当前分支 refactor/narrative-garden 上执行「叙事与花园记忆」的轻量化重构。

请先按顺序完整阅读仓库内的指导包：
1. E:/DSH workSpaces/dshProject/dsh-narrative-memory-next/docs/narrative-garden/00-总纲与Neon启动指令.md
2. E:/DSH workSpaces/dshProject/dsh-narrative-memory-next/docs/narrative-garden/01-设计理念与博尔赫斯四重意象.md
3. E:/DSH workSpaces/dshProject/dsh-narrative-memory-next/docs/narrative-garden/02-现状代码评审与精准瘦身清单.md
4. E:/DSH workSpaces/dshProject/dsh-narrative-memory-next/docs/narrative-garden/03-通用核心与轻量化架构规范.md
5. E:/DSH workSpaces/dshProject/dsh-narrative-memory-next/docs/narrative-garden/04-前端审美规范-小径分叉的花园与巴别典藏馆.md
6. E:/DSH workSpaces/dshProject/dsh-narrative-memory-next/docs/narrative-garden/05-分阶段实施路线与验收清单.md

同时请查看审美参考图文件夹：E:/DSH workSpaces/dshProject/叙事与花园-审美参考/

读完后先不要直接改代码，先用白话向我汇报你对这套重构方案与 Phase A 第一步计划的理解，等我确认后再按阶段逐步推进（每完成一小步保持 npm run check 全绿并单独提交）。
```

---

## 二、一句话定调：我们要做成什么样？

把摸索期叠到近 **1.6 万行**的代码彻底理顺、减重到 **~4,600 行**左右，做成一套**「特隆式的深层语法人格内核 + `drc` 式的页边慢回信交织 + 博尔赫斯花园与巴别典藏馆式的古典前端」**：

1. **宿主（Harness / DSH）已有的只做轻度点缀协调**：不重造上下文压力预测器、不重造会话分段摘要，借宿主信号顺势触发。
2. **核心层（`src/core/`）零 DSH 耦合、轻量而有灵魂**：在技术边界上完全不依赖任何 DSH 对象（将来若要移植到其他平台只是一层薄适配的事，但**本仓库不写本地模型或外部平台的额外代码**）。一般记忆插件该有的采集、纠错翻案、遗忘备份、按需召回（零外部模型的本地 BM25 + 1 跳硬关系边）、双轨人格与「我们」页，全部按我们的特色轻巧补齐，并**彻底打通“用户页边批注 → 模型回执 → 整理吸收生长”的交织闭环**。
3. **前端层（`src/ui/`）模块化且有古典文学与博物志质感**：告别 2,666 行无类型单文件，用纯 CSS + 极细铜版/几何植物单色内联矢量线稿（SVG），把全局设置与关系脉络做成**《小径分叉的花园》**，把全库与事件手记做成**《巴别图书馆》式的切角典藏票根馆**，把会话右栏做成**页边交织信笺**。

---

## 三、本目录六份文档索引

| 文档 | 解决什么问题 |
|---|---|
| `00-总纲与Neon启动指令.md` | 本页：目标定调、启动口令、全局铁律速查 |
| `01-设计理念与博尔赫斯四重意象.md` | 为什么这么设计：特隆语法与反特隆原话锚点、会话优先双轨生长、`drc` 交织慢回信、花园与典藏馆空间隐喻 |
| `02-现状代码评审与精准瘦身清单.md` | 现有 15,851 行代码的诊断：哪两处断环必补、哪四块历史包袱必砍、哪些真机资产必留 |
| `03-通用核心与轻量化架构规范.md` | `src/core/`、`src/adapters/dsh/`、`src/ui/` 三层架构边界、记忆库台前幕后新目录结构、7 项核心能力实现规格 |
| `04-前端审美规范-小径分叉的花园与巴别典藏馆.md` | 6 张参考图的视觉拆解、古典几何花卉细线纹规范、典藏票根卡与分岔关系小径画法、明暗双主题对比度铁律 |
| `05-分阶段实施路线与验收清单.md` | Phase A → Phase E 五步稳妥换骨计划、提交纪律、旧库无损迁移与真机验收清单 |

---

## 四、绝不可破的八条工程红线

1. **原仓库绝对只读**：`E:/Antigravity workSpaces/agy Project/dsh-narrative-memory` 连 `git status` 都不要跑；一切开发只在 `dsh-narrative-memory-next` 的 `refactor/narrative-garden` 分支进行。
2. **克制与轻量第一**：作者上一款插件（`dsh-reading-companion`）曾因过度防御性补丁变得难以维护。凡是能改一句提示词、一个常量、或复用同一个通用结构解决的，绝不新增防御状态机、特判开关或冗余字段。
3. **核心零宿主依赖**：`src/core/` 内严禁出现 `Cordis`、`ctx`、`@deepseek-ai/*`、HTTP 请求对象或任何 DSH 专有概念；全仓源码与测试严禁任何静态 `@deepseek-ai/*` 导入（由 `npm run lint` 守卫）。
4. **只认真实原话，严防回声洗白**：`provenance: "original"` 必须逐字命中**用户本人的原话**（含用户在交织工作记录里亲手写的批注）或真实工具回执；模型自己的回答绝不算 `original`。
5. **检查只管模型，人写的全盘尊重**：字数门与结构校验只约束模型的写入（超字数整次作废、保留上一版，绝不腰斩截断）；人类手写的底盘、气候、批注一律接受并记录审计流水，且让模型在下次整理时感知人类的改动。
6. **开场快照字节稳定**：同一场会话内，`systemPrompt.section` 只在「会话开始 / 整理完成后 / 宿主压缩后」三个时刻刷新，会话中途一切动态借阅与批注提醒只走工具返回尾部，保护整段对话 KV Cache。
7. **私密安全与测试库备份**：真实测试库（`E:/DSH data/narrative-vault-v2/NarrativeVault`）含私人陪伴内容，跑迁移或写入测试前必须先完整备份，严禁把任何私人内容写进代码、测试样例、日志或提交记录。
8. **小步全绿交付**：每一步做完必须跑通 `npm run check` + `npm run build`，单独提交，并用白话向作者汇报「改了什么、为什么、在 DSH 里怎么一眼验出来」。
