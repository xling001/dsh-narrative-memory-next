#!/usr/bin/env node
/**
 * Strictly READ-ONLY health check CLI for NarrativeVault (v3 Narrative & Garden layout).
 *
 * Inspects:
 *  1. `.narrative/style.json` syntax integrity (corruption lock check).
 *  2. Supersede-chain consistency (`supersedes` <-> `supersededBy` symmetry).
 *  3. Half-baked crash leftovers (memories referencing a session with `promotedThroughTurn === 0`).
 *  4. `meta.turnCount` vs `.narrative/raw-turns/<id>.jsonl` line count drift.
 *  5. Sessions with unresolved `workspace` (`unknown` / `default-project`).
 *  6. Standing documents & session working pages over `LENGTH_LIMITS` (with token estimates).
 *  7. Sealed session foreground/backstage cleanliness.
 *  8. Legacy v2 layout coexistence (`Global/`, `Projects/`, folder-style `Sessions/`).
 *
 * Usage:
 *   node scripts/vault-doctor.mjs "<your-vault-path>"
 */

import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  countVisibleChars,
  estimateTokens,
  LENGTH_LIMITS,
  NarrativeEngine,
} from '../dist/core/index.js'

const targetArg = process.argv[2]
if (!targetArg) {
  console.error('Usage: node scripts/vault-doctor.mjs <vaultPath>')
  process.exit(1)
}

const exists = async (p) => {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

const engine = new NarrativeEngine({ vaultPath: targetArg })
const { paths } = engine

const [sessions, memories, horizon, portrait, us, styleRes, workspaces] = await Promise.all([
  engine.folioStore.listSessions(),
  engine.memoryStore.listMemories(),
  engine.livingDocs.readHorizon(),
  engine.livingDocs.readPortrait(),
  engine.livingDocs.readUs(),
  engine.readStyle(),
  engine.livingDocs.listWorkspaceSlugs(),
])

const findings = {
  styleCorrupted: [],
  brokenSupersedeChains: [],
  halfBakedSessions: [],
  turnCountDrift: [],
  unresolvedWorkspaces: [],
  overLimitDocs: [],
  sealedAnomalies: [],
  legacyLayout: [],
}

if (styleRes.source === 'corrupted') {
  findings.styleCorrupted.push(styleRes.error ?? 'JSON 语法损坏')
}

// 1. Supersede-chain consistency
const memById = new Map(memories.map((m) => [m.id, m]))
const memCountBySession = new Map()
for (const m of memories) {
  memCountBySession.set(m.originSessionId, (memCountBySession.get(m.originSessionId) ?? 0) + 1)
  for (const oldId of m.supersedes) {
    const oldMem = memById.get(oldId)
    if (!oldMem) {
      findings.brokenSupersedeChains.push(`${m.id} 声明推翻了不存在的旧条 ${oldId}`)
    } else if (oldMem.status !== 'superseded' || oldMem.supersededBy !== m.id) {
      findings.brokenSupersedeChains.push(
        `${m.id} 声明推翻 ${oldId}，但旧条状态为 status=${oldMem.status}, supersededBy=${oldMem.supersededBy ?? 'none'}`,
      )
    }
  }
}

// 2. Standing docs length check
const standingChecks = [
  ['Horizon 本季主线', horizon?.season ?? '', LENGTH_LIMITS.horizonMax],
  ['Portrait 画像', portrait?.body ?? '', LENGTH_LIMITS.portraitMax],
  ['Us 陪伴近况', us?.season ?? '', LENGTH_LIMITS.usSeasonMax],
]
for (const [label, text, max] of standingChecks) {
  const chars = countVisibleChars(text)
  if (chars > max) {
    findings.overLimitDocs.push({ target: label, chars, max, tokens: estimateTokens(text) })
  }
}
const US_BASE_SOFT_MAX = 200
if (us !== null && countVisibleChars(us.standing) > US_BASE_SOFT_MAX) {
  findings.overLimitDocs.push({
    target: 'Us 底盘（人类可写，仅建议提醒）',
    chars: countVisibleChars(us.standing),
    max: US_BASE_SOFT_MAX,
    tokens: estimateTokens(us.standing),
  })
}

// 3. Per-session checks
for (const meta of sessions) {
  const memCount = memCountBySession.get(meta.id) ?? 0
  if (memCount > 0 && meta.promotedThroughTurn === 0 && meta.status !== 'sealed') {
    findings.halfBakedSessions.push({ id: meta.id, title: meta.title, memCount })
  }

  if (meta.workspace === 'unknown' || meta.workspace === 'default-project') {
    findings.unresolvedWorkspaces.push({ id: meta.id, title: meta.title, workspace: meta.workspace })
  }

  const rawTurnsPath = paths.rawTurnsFile(meta.id)
  const hasRawTurns = await exists(rawTurnsPath)

  if (meta.status === 'sealed') {
    if (hasRawTurns) {
      findings.sealedAnomalies.push(`${meta.id} 已封存但后台 raw-turns 仍存在`)
    }
    continue
  }

  if (hasRawTurns) {
    const raw = await readFile(rawTurnsPath, 'utf8')
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0).length
    // Resumed DSH threads or retention-pruned sessions legitimately have meta.turnCount > lines;
    // only flag when backstage raw-turns exceed recorded meta.turnCount.
    if (lines > meta.turnCount) {
      findings.turnCountDrift.push({
        id: meta.id,
        title: meta.title,
        metaTurnCount: meta.turnCount,
        actualLines: lines,
      })
    }
  }

  const folio = await engine.folioStore.readFolio(meta.id)
  if (folio !== null) {
    const pageChecks = [
      ['now', folio.page.now, LENGTH_LIMITS.pageNowMax],
      ['facts', folio.page.facts, LENGTH_LIMITS.pageFactsMax],
      ['open', folio.page.open, LENGTH_LIMITS.pageOpenMax],
    ]
    for (const [sec, text, max] of pageChecks) {
      const chars = countVisibleChars(text)
      if (chars > max) {
        findings.overLimitDocs.push({
          target: `${meta.id} page.${sec}`,
          chars,
          max,
          tokens: estimateTokens(text),
        })
      }
    }
  }
}

// 4. Legacy v2 coexistence detection (informational)
for (const legacy of [join(paths.root, 'Global'), join(paths.root, 'Projects')]) {
  if (await exists(legacy)) findings.legacyLayout.push(legacy)
}
try {
  for (const month of await readdir(paths.sessionsDir())) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    const entries = await readdir(paths.sessionMonthDir(month), { withFileTypes: true })
    for (const e of entries) {
      if (e.isDirectory() && e.name.startsWith('ns-')) {
        findings.legacyLayout.push(join(paths.sessionMonthDir(month), e.name))
      }
    }
  }
} catch (error) {
  if (error && error.code !== 'ENOENT') throw error
}

const workCount = memories.filter((m) => m.track === 'work').length
const compCount = memories.filter((m) => m.track === 'companion').length
const decisionCount = memories.filter((m) => m.kind === 'decision').length
const sealedCount = sessions.filter((s) => s.status === 'sealed').length

console.log('=== NarrativeVault Doctor v3 (READ-ONLY) ===')
console.log('Vault root : %s', paths.root)
console.log('Workspaces : %d (%s)', workspaces.length, workspaces.join(', ') || 'none')
console.log('Sessions   : %d (sealed %d)', sessions.length, sealedCount)
console.log('Memories   : %d (work %d / companion %d / decisions %d)', memories.length, workCount, compCount, decisionCount)
console.log('Style      : %s', styleRes.source)
console.log(
  'Horizon    : %s',
  horizon === null ? 'missing' : `v${String(horizon.version)} (lastEditedBy=${horizon.lastEditedBy})`,
)
console.log('')

const printSection = (label, items, format) => {
  const status = items.length === 0 ? 'OK (0)' : `WARN (${String(items.length)})`
  console.log('[%s] %s', status, label)
  for (const item of items) {
    console.log('  - %s', format(item))
  }
}

printSection('style.json 语法损坏', findings.styleCorrupted, (x) => x)
printSection('翻案链撕裂（supersedes 与 supersededBy 不对称）', findings.brokenSupersedeChains, (x) => x)
printSection(
  '崩溃半成品（有衍生记忆但 promotedThroughTurn === 0）',
  findings.halfBakedSessions,
  (x) => `${x.id}「${x.title}」memories=${String(x.memCount)}`,
)
printSection(
  'turnCount 与 .narrative/raw-turns 行数不符',
  findings.turnCountDrift,
  (x) => `${x.id}「${x.title}」meta=${String(x.metaTurnCount)} vs lines=${String(x.actualLines)}`,
)
printSection(
  '未解析工作区（unknown / default-project）',
  findings.unresolvedWorkspaces,
  (x) => `${x.id}「${x.title}」workspace=${x.workspace}`,
)
printSection(
  '文档或此刻页超出字数上限',
  findings.overLimitDocs,
  (x) => `${x.target}: ${String(x.chars)} 字 > ${String(x.max)}（约 ${String(x.tokens)} token）`,
)
printSection('封存会话异常', findings.sealedAnomalies, (x) => x)
printSection('旧版 v2 目录并存提示（未迁入前不影响新库，仅供参考）', findings.legacyLayout, (x) => x)

const actionableIssues =
  findings.styleCorrupted.length +
  findings.brokenSupersedeChains.length +
  findings.halfBakedSessions.length +
  findings.turnCountDrift.length +
  findings.unresolvedWorkspaces.length +
  findings.overLimitDocs.length +
  findings.sealedAnomalies.length

console.log('')
console.log(
  'Summary: %d actionable issue(s), %d legacy coexistence notice(s) (read-only scan; zero files modified).',
  actionableIssues,
  findings.legacyLayout.length,
)
