/**
 * Single source of truth for NarrativeVault/ paths, cross-platform safe slugs,
 * and track resolution.
 *
 * Layout principle (Narrative & Garden Memory):
 *  - Foreground (Obsidian-visible): 100% human-readable pure Markdown
 *    (`Us.md`, `Horizon.md`, `Portrait.md`, `Workspaces/<slug>.md`,
 *    `Sessions/YYYY-MM/ns-YYYYMMDD-shortId.md`, `Memories/Work|Companion/*.md`).
 *  - Backstage (`.narrative/`): machine files (`style.json`, `host-map.json`,
 *    `journal.jsonl`, `raw-turns/`, `evidence/`, `history/`, `sealed/`).
 */

import { randomBytes } from 'node:crypto'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import {
  MEMORY_TRACKS,
  type LivingDocTarget,
  type MemoryKind,
  type MemoryTrack,
  type ScenePreset,
  type TrackRules,
} from './types.js'

export const VAULT_DIR_NAME = 'NarrativeVault'
export const BACKSTAGE_DIR_NAME = '.narrative'

const TRACK_DIR_NAMES: Readonly<Record<MemoryTrack, string>> = {
  work: 'Work',
  companion: 'Companion',
}

const WINDOWS_RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

const ILLEGAL_FILENAME_CHARS_RE = /[<>:"/\\|?*#^[\]\x00-\x1f\x7f]/g
const SHORT_ID_RE = /^[a-z0-9][a-z0-9-]{2,15}$/
const DREAM_RUN_ID_RE = /^run-\d{8}-[a-z0-9][a-z0-9-]{2,15}$/
const DATE_STAMP_RE = /^\d{8}$/
const MONTH_BUCKET_RE = /^\d{4}-\d{2}$/
const SESSION_ID_RE = /^ns-(\d{8})-([a-z0-9][a-z0-9-]{2,15})$/

export interface SessionPathRef {
  readonly dateStamp: string
  readonly shortId: string
  readonly monthBucket?: string
}

export interface ParsedSessionId {
  readonly id: string
  readonly dateStamp: string
  readonly monthBucket: string
  readonly shortId: string
}

export interface VaultPaths {
  readonly root: string
  readmeFile(): string
  usFile(): string
  horizonFile(): string
  portraitFile(): string
  workspacesDir(): string
  workspaceClimateFile(workspaceSlug: string): string
  sessionsDir(): string
  sessionMonthDir(monthBucket: string): string
  sessionFolioFile(ref: SessionPathRef): string
  memoriesRoot(): string
  memoriesTrackDir(track: MemoryTrack): string
  memoryFile(track: MemoryTrack, kind: MemoryKind, ref: { dateStamp: string; shortId: string; slug: string }): string
  dreamsRoot(): string
  dreamsTrackDir(track: MemoryTrack): string
  dreamFile(track: MemoryTrack, ref: { dateStamp: string; shortId: string }): string
  backstageDir(): string
  styleFile(): string
  settingsFile(): string
  settingsBackupFile(): string
  dreamsBackstageDir(): string
  dreamTombstonesFile(): string
  dreamTombstonesBackupFile(): string
  dreamRunsDir(): string
  dreamRunFile(runId: string): string
  hostMapFile(): string
  journalFile(): string
  rawTurnsDir(): string
  rawTurnsFile(sessionId: string): string
  evidenceDir(): string
  evidenceFile(sessionId: string): string
  historyDir(): string
  historySnapshotFile(target: LivingDocTarget, stamp: string, workspaceSlug?: string): string
  sealedDir(): string
  sealedFile(dateStamp: string, shortId: string): string
}

export function formatDateStamp(date: Date = new Date()): string {
  const y = String(date.getFullYear())
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

export function formatTimestampCompact(date: Date = new Date()): string {
  const stamp = formatDateStamp(date)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${stamp}-${hh}${mm}${ss}`
}

export function monthBucketFromDateStamp(dateStamp: string): string {
  if (!DATE_STAMP_RE.test(dateStamp)) {
    throw new Error(`Invalid YYYYMMDD dateStamp: "${dateStamp}"`)
  }
  return `${dateStamp.slice(0, 4)}-${dateStamp.slice(4, 6)}`
}

export function generateShortId(hexLength = 6): string {
  return randomBytes(Math.ceil(hexLength / 2)).toString('hex').slice(0, hexLength)
}

export function toSafeSlug(
  raw: string,
  options?: { maxLength?: number; fallback?: string; lowercaseAscii?: boolean },
): string {
  const maxLength = options?.maxLength ?? 48
  const fallback = options?.fallback ?? 'untitled'
  const lowercaseAscii = options?.lowercaseAscii ?? false

  let s = raw
    .normalize('NFKC')
    .replace(ILLEGAL_FILENAME_CHARS_RE, ' ')
    .replace(/[,，、;；。！？!]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')

  if (lowercaseAscii) {
    s = s.replace(/[A-Z]/g, (ch) => ch.toLowerCase())
  }
  if (s.length > maxLength) {
    s = s.slice(0, maxLength).replace(/[-.]+$/g, '')
  }
  if (s.length === 0) s = fallback
  if (WINDOWS_RESERVED_NAMES.has(s.toUpperCase())) {
    s = `_${s}`
  }
  return s
}

export function toSafeWorkspaceSlug(raw: string): string {
  const trimmed = raw.trim().replace(/[\\/]+$/, '')
  const tail = trimmed.split(/[\\/]/).pop() ?? trimmed
  return toSafeSlug(tail, { maxLength: 40, fallback: 'unknown', lowercaseAscii: true })
}

export function formatSessionId(ref: SessionPathRef): string {
  if (!DATE_STAMP_RE.test(ref.dateStamp)) {
    throw new Error(`Invalid session dateStamp: "${ref.dateStamp}"`)
  }
  if (!SHORT_ID_RE.test(ref.shortId)) {
    throw new Error(`Invalid session shortId: "${ref.shortId}"`)
  }
  return `ns-${ref.dateStamp}-${ref.shortId}`
}

export function formatDreamId(dateStamp: string, shortId: string): string {
  if (!DATE_STAMP_RE.test(dateStamp) || !SHORT_ID_RE.test(shortId)) {
    throw new Error(`Invalid dream ref: ${dateStamp}-${shortId}`)
  }
  return `dr-${dateStamp}-${shortId}`
}

export function formatDreamRunId(dateStamp: string, shortId: string): string {
  if (!DATE_STAMP_RE.test(dateStamp) || !SHORT_ID_RE.test(shortId)) {
    throw new Error(`Invalid dream run ref: ${dateStamp}-${shortId}`)
  }
  return `run-${dateStamp}-${shortId}`
}

export function parseSessionId(sessionId: string): ParsedSessionId | null {
  const match = SESSION_ID_RE.exec(sessionId.trim())
  if (match === null || match[1] === undefined || match[2] === undefined) return null
  const dateStamp = match[1]
  const shortId = match[2]
  return {
    id: `ns-${dateStamp}-${shortId}`,
    dateStamp,
    monthBucket: monthBucketFromDateStamp(dateStamp),
    shortId,
  }
}

export function trackForPreset(preset: string | undefined): MemoryTrack {
  return preset === 'companion' ? 'companion' : 'work'
}

export function visibleTracksForPreset(preset: string | undefined): readonly MemoryTrack[] {
  return trackForPreset(preset) === 'companion' ? MEMORY_TRACKS : ['work']
}

export function normalizePresetName(rawPreset: string | undefined): ScenePreset {
  if (rawPreset === undefined || rawPreset.trim().length === 0) return 'unknown'
  const lower = rawPreset.trim().toLowerCase()
  if (
    lower === 'engineering' ||
    lower === 'legal' ||
    lower === 'companion' ||
    lower === 'writing' ||
    lower === 'general' ||
    lower === 'unknown'
  ) {
    return lower
  }
  if (/(?:companion|chat|friend|care|diary)/.test(lower)) return 'companion'
  if (/(?:write|writing|editor|author|novel|essay)/.test(lower)) return 'writing'
  if (/(?:legal|law|compliance|contract)/.test(lower)) return 'legal'
  if (/(?:eng|code|coder|dev|cc|build|debug|architect|lean|ptc)/.test(lower)) return 'engineering'
  return 'general'
}

/** Resolve preset with user-configured companion workspace/preset rules (workspace wins). */
export function resolveScenePreset(
  rawPreset: string | undefined,
  workspaceSlug: string,
  rules?: TrackRules,
): ScenePreset {
  const normalized = normalizePresetName(rawPreset)
  const raw = rawPreset?.trim().toLowerCase()
  if (
    raw !== undefined &&
    raw.length > 0 &&
    (rules?.companionPresets ?? []).some((p) => p.trim().toLowerCase() === raw)
  ) {
    return 'companion'
  }
  const inCompanionWorkspace = (rules?.companionWorkspaces ?? []).some(
    (w) => w.trim().length > 0 && toSafeWorkspaceSlug(w) === workspaceSlug,
  )
  if (inCompanionWorkspace) return 'companion'
  return normalized
}

export function resolveVaultRoot(baseOrVaultDir: string): string {
  const abs = resolve(baseOrVaultDir)
  return basename(abs).toLowerCase() === VAULT_DIR_NAME.toLowerCase()
    ? abs
    : join(abs, VAULT_DIR_NAME)
}

function assertInsideRoot(root: string, candidate: string): string {
  const resolved = resolve(candidate)
  const rel = relative(root, resolved)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes NarrativeVault root: "${candidate}"`)
  }
  return resolved
}

export function createVaultPaths(vaultRootDir: string): VaultPaths {
  const root = resolve(vaultRootDir)
  const safeJoin = (...segments: string[]): string => assertInsideRoot(root, join(root, ...segments))

  const sessionMonthDir = (monthBucket: string): string => {
    if (!MONTH_BUCKET_RE.test(monthBucket)) {
      throw new Error(`Invalid YYYY-MM month bucket: "${monthBucket}"`)
    }
    return safeJoin('Sessions', monthBucket)
  }

  return {
    root,
    readmeFile: () => safeJoin('README.md'),
    usFile: () => safeJoin('Us.md'),
    horizonFile: () => safeJoin('Horizon.md'),
    portraitFile: () => safeJoin('Portrait.md'),
    workspacesDir: () => safeJoin('Workspaces'),
    workspaceClimateFile: (workspaceSlug) =>
      safeJoin('Workspaces', `${toSafeWorkspaceSlug(workspaceSlug)}.md`),
    sessionsDir: () => safeJoin('Sessions'),
    sessionMonthDir,
    sessionFolioFile: (ref) => {
      const id = formatSessionId(ref)
      const bucket = ref.monthBucket ?? monthBucketFromDateStamp(ref.dateStamp)
      return assertInsideRoot(root, join(sessionMonthDir(bucket), `${id}.md`))
    },
    memoriesRoot: () => safeJoin('Memories'),
    memoriesTrackDir: (track) => safeJoin('Memories', TRACK_DIR_NAMES[track]),
    memoryFile: (track, kind, ref) => {
      if (!DATE_STAMP_RE.test(ref.dateStamp) || !SHORT_ID_RE.test(ref.shortId)) {
        throw new Error(`Invalid memory ref: ${ref.dateStamp}-${ref.shortId}`)
      }
      const slug = toSafeSlug(ref.slug, { maxLength: 48, fallback: kind })
      return safeJoin('Memories', TRACK_DIR_NAMES[track], `${kind}-${ref.dateStamp}-${ref.shortId}-${slug}.md`)
    },
    dreamsRoot: () => safeJoin('Dreams'),
    dreamsTrackDir: (track) => safeJoin('Dreams', TRACK_DIR_NAMES[track]),
    dreamFile: (track, ref) => {
      if (!DATE_STAMP_RE.test(ref.dateStamp) || !SHORT_ID_RE.test(ref.shortId)) {
        throw new Error(`Invalid dream ref: ${ref.dateStamp}-${ref.shortId}`)
      }
      return safeJoin('Dreams', TRACK_DIR_NAMES[track], `dr-${ref.dateStamp}-${ref.shortId}.md`)
    },
    backstageDir: () => safeJoin(BACKSTAGE_DIR_NAME),
    styleFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'style.json'),
    settingsFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'settings.json'),
    settingsBackupFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'settings.backup.json'),
    dreamsBackstageDir: () => safeJoin(BACKSTAGE_DIR_NAME, 'dreams'),
    dreamTombstonesFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'dreams', 'tombstones.json'),
    dreamTombstonesBackupFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'dreams', 'tombstones.backup.json'),
    dreamRunsDir: () => safeJoin(BACKSTAGE_DIR_NAME, 'dreams', 'runs'),
    dreamRunFile: (runId) => {
      if (!DREAM_RUN_ID_RE.test(runId)) throw new Error(`Invalid dream runId: "${runId}"`)
      return safeJoin(BACKSTAGE_DIR_NAME, 'dreams', 'runs', `${runId}.json`)
    },
    hostMapFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'host-map.json'),
    journalFile: () => safeJoin(BACKSTAGE_DIR_NAME, 'journal.jsonl'),
    rawTurnsDir: () => safeJoin(BACKSTAGE_DIR_NAME, 'raw-turns'),
    rawTurnsFile: (sessionId) => {
      const parsed = parseSessionId(sessionId)
      if (parsed === null) throw new Error(`Invalid sessionId for raw turns: "${sessionId}"`)
      return safeJoin(BACKSTAGE_DIR_NAME, 'raw-turns', `${parsed.id}.jsonl`)
    },
    evidenceDir: () => safeJoin(BACKSTAGE_DIR_NAME, 'evidence'),
    evidenceFile: (sessionId) => {
      const parsed = parseSessionId(sessionId)
      if (parsed === null) throw new Error(`Invalid sessionId for evidence: "${sessionId}"`)
      return safeJoin(BACKSTAGE_DIR_NAME, 'evidence', `${parsed.id}.jsonl`)
    },
    historyDir: () => safeJoin(BACKSTAGE_DIR_NAME, 'history'),
    historySnapshotFile: (target, stamp, workspaceSlug) => {
      const safeStamp = toSafeSlug(stamp, { maxLength: 24, fallback: formatTimestampCompact() })
      const prefix =
        target === 'climate' && workspaceSlug !== undefined
          ? `climate-${toSafeWorkspaceSlug(workspaceSlug)}`
          : target
      return safeJoin(BACKSTAGE_DIR_NAME, 'history', `${prefix}-${safeStamp}.md`)
    },
    sealedDir: () => safeJoin(BACKSTAGE_DIR_NAME, 'sealed'),
    sealedFile: (dateStamp, shortId) => {
      if (!DATE_STAMP_RE.test(dateStamp) || !SHORT_ID_RE.test(shortId)) {
        throw new Error(`Invalid sealed ref: ${dateStamp}-${shortId}`)
      }
      return safeJoin(BACKSTAGE_DIR_NAME, 'sealed', `sealed-${dateStamp}-${shortId}.json`)
    },
  }
}
