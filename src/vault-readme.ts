/**
 * Generates a concise human-readable `NarrativeVault/README.md`
 * on first vault initialization. Uses OS-level `wx` exclusive write so an
 * existing (or user-edited) README.md is NEVER overwritten (Phase 2.5/2.6).
 */

import { mkdir, writeFile } from 'node:fs/promises'
import type { VaultPaths } from './paths.js'

export const VAULT_README_CONTENT = `# NarrativeVault — 叙事记忆库

本目录由 \`dsh-narrative-memory\` 维护，全是纯文本 Markdown / JSON，可以直接用 Obsidian 打开。
文件按需生成：下面列的文件，第一次用到时才会出现。

## 目录
- \`Us.md\`：「我们」。上半「我们」是底盘，只有人能改；下半「近况」由模型在陪伴会话里更新。底盘每场都会带上，近况只在陪伴会话里带上。
- \`Sessions/<年-月>/<会话>/\`：每场会话一个目录。\`*-page.md\` 是此刻页；\`scenes/\` 是第一现场；\`meta.json\`、\`turns.jsonl\`、\`chapters.jsonl\` 给程序读。
- \`Projects/<工作区>/climate-<工作区>.md\`：工作区气候——在这个工作区里，事情一向如何、相处一向如何（这里的坑 / 她的节奏 / 我的语气）。第一次在该工作区开会话时生成空文件，由你来写。
- \`Global/Work/\`、\`Global/Companion/\`：跨会话手记，工作轨与陪伴轨分开放；文件名前缀是类型（note / verbatim / habit / motif …）。
- \`Global/horizon.md\`、\`Global/portrait.md\`、\`Global/style.json\`：此刻视界、观察画像、全局叙事风格。

## 可以手改
- 此刻页、气候、Horizon、Portrait、手记正文都可以直接改；Horizon 的 \`<!-- narrative:horizon-standing -->\` 段只有人能改。
- 请保留英文注释锚点（\`<!-- narrative:... -->\`），中文标题随意。
- 手记头部可以加自己的属性，程序改状态时会保留它们。

## 请勿手改
- \`scenes/\`：只增不改的第一现场。
- \`Sessions/host-session-map.json\`、\`Global/claims.json\`、\`Global/journal.jsonl\`、\`Global/Evidence/\`：系统账本。
- \`Global/_history/\`：Horizon / Portrait 覆写前的整份备份，可以翻看、复制回去恢复。

## 封存与隐私
- 封存的原文移入 \`Global/Sealed/\`，之后不再进入检索和提示词；已经发出过的 API 请求无法撤回。
- 这里有私密对话。开启云同步或放进 Git 之前，请先想清楚它会被带到哪里。
`

/**
 * Create `NarrativeVault/README.md` if it does not yet exist.
 * Returns `true` if newly created, `false` if already present (never overwrites).
 */
export async function ensureVaultReadme(paths: VaultPaths): Promise<boolean> {
  await mkdir(paths.root, { recursive: true })
  try {
    await writeFile(paths.vaultReadmeFile(), VAULT_README_CONTENT, {
      encoding: 'utf8',
      flag: 'wx',
    })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false
    }
    throw error
  }
}
