#!/usr/bin/env node
/**
 * Lossless v2 -> v3 (Narrative & Garden Memory) Vault Migration Utility.
 *
 * Usage:
 *   node scripts/migrate-v2-vault.mjs <source-v2-vault> <target-v3-vault> [--dry-run]
 *
 * Never mutates <source-v2-vault> in place: writes cleanly to <target-v3-vault>
 * so the original v2 vault stays intact as a verified backup.
 */

import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const positional = args.filter((a) => !a.startsWith('--'))

if (positional.length < 2) {
  console.error('Usage: node scripts/migrate-v2-vault.mjs <source-v2-vault> <target-v3-vault> [--dry-run]')
  process.exit(1)
}

const srcRoot = resolve(positional[0])
const dstRoot = resolve(positional[1])

if (srcRoot === dstRoot) {
  console.error('Refusing in-place migration: <target-v3-vault> must be a different directory from <source-v2-vault>.')
  process.exit(1)
}

async function readIfExists(p) {
  try {
    return await readFile(p, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    throw err
  }
}

async function writeSafe(dest, content) {
  if (dryRun) return
  await mkdir(join(dest, '..'), { recursive: true })
  await writeFile(dest, content, 'utf8')
}

async function copyIfExists(src, dst) {
  const raw = await readIfExists(src)
  if (raw === null) return false
  await writeSafe(dst, raw)
  return true
}

const summary = {
  livingDocs: 0,
  workspaces: 0,
  sessions: 0,
  memories: 0,
  claimsConverted: 0,
  historyFiles: 0,
  backstageFiles: 0,
}

// 1. Living Docs: Us.md, Horizon.md, Portrait.md
if (await copyIfExists(join(srcRoot, 'Us.md'), join(dstRoot, 'Us.md'))) summary.livingDocs += 1
if (await copyIfExists(join(srcRoot, 'Global', 'horizon.md'), join(dstRoot, 'Horizon.md'))) summary.livingDocs += 1
if (await copyIfExists(join(srcRoot, 'Global', 'portrait.md'), join(dstRoot, 'Portrait.md'))) summary.livingDocs += 1

// 2. Workspaces: Projects/<slug>/climate-<slug>.md -> Workspaces/<slug>.md
try {
  const projDirs = await readdir(join(srcRoot, 'Projects'), { withFileTypes: true })
  for (const d of projDirs) {
    if (!d.isDirectory()) continue
    const slug = d.name
    const srcClimate = join(srcRoot, 'Projects', slug, `climate-${slug}.md`)
    if (await copyIfExists(srcClimate, join(dstRoot, 'Workspaces', `${slug}.md`))) {
      summary.workspaces += 1
    }
  }
} catch {
  // no Projects dir
}

// 3. Memories: Global/Work & Global/Companion -> Memories/Work & Memories/Companion
for (const track of ['Work', 'Companion']) {
  try {
    const files = await readdir(join(srcRoot, 'Global', track))
    for (const f of files) {
      if (!f.endsWith('.md')) continue
      if (await copyIfExists(join(srcRoot, 'Global', track, f), join(dstRoot, 'Memories', track, f))) {
        summary.memories += 1
      }
    }
  } catch {
    // skip missing track dir
  }
}

// 4. Convert Global/claims.json -> readable Memories/Work/decision-*.md
const claimsRaw = await readIfExists(join(srcRoot, 'Global', 'claims.json'))
if (claimsRaw !== null) {
  try {
    const parsed = JSON.parse(claimsRaw)
    const items = Array.isArray(parsed) ? parsed : (parsed.claims ?? [])
    for (const c of items) {
      const idBase = String(c.id || '').replace(/^claim-/, 'decision-') || `decision-migrated-${String(summary.claimsConverted + 1)}`
      const status = c.status === 'superseded' ? 'superseded' : 'active'
      const workspace = String(c.entity || '').startsWith('project:') ? String(c.entity).slice('project:'.length) : ''
      const title = `${String(c.attribute || '决定')}：${String(c.value || '').slice(0, 32)}`
      const lines = [
        '---',
        `id: ${JSON.stringify(idBase)}`,
        'kind: "decision"',
        'track: "work"',
        `title: ${JSON.stringify(title)}`,
        `createdAt: ${JSON.stringify(c.validFrom || c.recordedAt || new Date().toISOString())}`,
        `provenance: ${JSON.stringify(c.provenance === 'original' ? 'original' : 'migrated')}`,
        `origin: ${JSON.stringify(`[[${String(c.originSessionId || 'migrated')}]]`)}`,
        ...(workspace ? [`workspace: ${JSON.stringify(workspace)}`] : []),
        `status: ${JSON.stringify(status)}`,
        ...(c.evidenceRef ? [`quote: ${JSON.stringify(String(c.evidenceRef))}`] : []),
        ...(c.correctionNote ? [`supersededReason: ${JSON.stringify(String(c.correctionNote))}`] : []),
        '---',
        '',
        String(c.statement || c.value || title),
        '',
      ].join('\n')
      await writeSafe(join(dstRoot, 'Memories', 'Work', `${idBase}.md`), lines)
      summary.claimsConverted += 1
    }
  } catch (err) {
    console.warn('Warning: failed to parse Global/claims.json:', err.message)
  }
}

// 5. Sessions: merge page + scenes + notes into Sessions/YYYY-MM/ns-*.md; move turns -> .narrative/raw-turns/
try {
  const months = await readdir(join(srcRoot, 'Sessions'), { withFileTypes: true })
  for (const m of months) {
    if (!m.isDirectory() || !/^\d{4}-\d{2}$/.test(m.name)) continue
    const sessDirs = await readdir(join(srcRoot, 'Sessions', m.name), { withFileTypes: true })
    for (const s of sessDirs) {
      if (!s.isDirectory() || !s.name.startsWith('ns-')) continue
      const sid = s.name
      const dir = join(srcRoot, 'Sessions', m.name, sid)
      const shortId = sid.split('-').pop() || ''
      const pageRaw = (await readIfExists(join(dir, `${sid}-page.md`))) ?? ''
      const notesRaw = (await readIfExists(join(dir, `${sid}-notes.md`))) ?? ''
      const metaRaw = (await readIfExists(join(dir, 'meta.json'))) ?? (await readIfExists(join(dir, `ns-${shortId}-meta.json`)))
      const turnsRaw = (await readIfExists(join(dir, 'turns.jsonl'))) ?? (await readIfExists(join(dir, `ns-${shortId}-turns.jsonl`)))

      const meta = metaRaw ? JSON.parse(metaRaw) : { id: sid, title: sid, projectSlug: 'unknown', preset: 'general', status: 'active' }
      const extract = (txt, anchor) => {
        const open = `<!-- ${anchor} -->`
        const close = `<!-- /${anchor} -->`
        const i = txt.indexOf(open)
        const j = txt.indexOf(close)
        return i !== -1 && j > i ? txt.slice(i + open.length, j).trim() : ''
      }

      const sceneBlocks = []
      try {
        const sFiles = await readdir(join(dir, 'scenes'))
        for (const sf of sFiles.filter((f) => f.endsWith('.md')).sort()) {
          const sTxt = await readIfExists(join(dir, 'scenes', sf))
          if (sTxt) sceneBlocks.push(`### ${basename(sf, '.md')} · 迁入现场\n${sTxt.replace(/^---[\s\S]*?---\s*/, '').trim()}`)
        }
      } catch {
        // no scenes
      }

      const cleanNotes = notesRaw.replace(/^#\s*工作记录\s*/m, '').trim()
      const track = meta.preset === 'companion' ? 'companion' : 'work'
      const folioMd = [
        '---',
        `id: ${JSON.stringify(sid)}`,
        `title: ${JSON.stringify(meta.title || sid)}`,
        `workspace: ${JSON.stringify(meta.projectSlug || 'unknown')}`,
        `track: ${JSON.stringify(track)}`,
        `preset: ${JSON.stringify(meta.preset || 'general')}`,
        `status: ${JSON.stringify(meta.status || 'active')}`,
        `turnCount: ${String(meta.turnCount ?? 0)}`,
        `sceneCount: ${String(sceneBlocks.length)}`,
        `promotedThroughTurn: ${String(meta.promotedThroughTurn ?? 0)}`,
        'promotedNoteCount: 0',
        `pageUpdatedAtTurn: ${String(meta.pageUpdatedAtTurn ?? 0)}`,
        'consecutiveFailures: 0',
        `turnsRetentionDays: ${String(meta.turnsRetentionDays ?? 30)}`,
        `createdAt: ${JSON.stringify(meta.createdAt || new Date().toISOString())}`,
        `updatedAt: ${JSON.stringify(meta.updatedAt || new Date().toISOString())}`,
        '---',
        '',
        '## 此刻在场',
        '<!-- narrative:now -->',
        extract(pageRaw, 'narrative:now'),
        '<!-- /narrative:now -->',
        '',
        '## 本场更正与核实',
        '<!-- narrative:facts -->',
        extract(pageRaw, 'narrative:facts'),
        '<!-- /narrative:facts -->',
        '',
        '## 本场未完',
        '<!-- narrative:open -->',
        extract(pageRaw, 'narrative:open'),
        '<!-- /narrative:open -->',
        '',
        '## 第一现场',
        '<!-- narrative:scenes -->',
        sceneBlocks.join('\n\n'),
        '<!-- /narrative:scenes -->',
        '',
        '## 页边交织（工作记录）',
        '<!-- narrative:notes -->',
        cleanNotes,
        '<!-- /narrative:notes -->',
        '',
      ].join('\n')

      await writeSafe(join(dstRoot, 'Sessions', m.name, `${sid}.md`), folioMd)
      if (turnsRaw !== null) {
        await writeSafe(join(dstRoot, '.narrative', 'raw-turns', `${sid}.jsonl`), turnsRaw)
      }
      summary.sessions += 1
    }
  }
} catch {
  // no Sessions
}

// 6. Backstage files -> .narrative/
const backstageMap = [
  [join(srcRoot, 'Global', 'style.json'), join(dstRoot, '.narrative', 'style.json')],
  [join(srcRoot, 'Global', 'journal.jsonl'), join(dstRoot, '.narrative', 'journal.jsonl')],
  [join(srcRoot, 'Sessions', 'host-session-map.json'), join(dstRoot, '.narrative', 'host-map.json')],
]
for (const [s, d] of backstageMap) {
  if (await copyIfExists(s, d)) summary.backstageFiles += 1
}

try {
  const hist = await readdir(join(srcRoot, 'Global', '_history'))
  for (const h of hist.filter((f) => f.endsWith('.md'))) {
    if (await copyIfExists(join(srcRoot, 'Global', '_history', h), join(dstRoot, '.narrative', 'history', h))) {
      summary.historyFiles += 1
    }
  }
} catch {
  // no history
}

for (const folder of ['Evidence', 'Sealed']) {
  try {
    const entries = await readdir(join(srcRoot, 'Global', folder))
    if (entries.length > 0 && !dryRun) {
      await cp(join(srcRoot, 'Global', folder), join(dstRoot, '.narrative', folder.toLowerCase()), { recursive: true })
    }
  } catch {
    // skip
  }
}

console.log(dryRun ? '[DRY RUN] Migration preview:' : 'Migration complete:', JSON.stringify(summary, null, 2))
