/**
 * Dream layer L2 storage (`src/core/dream-store.ts`):
 *  - Foreground `Dreams/Work|Companion/dr-*.md` proposal cards (human-editable Markdown).
 *  - Backstage `.narrative/dreams/tombstones.json` dismiss/suppression fingerprints.
 *  - Backstage `.narrative/dreams/runs/<runId>.json` per-run audit records.
 *  - Snapshot/rollback helpers shared by dream transactions.
 *
 * This store ONLY touches L2 + backstage dream files. It never imports or calls
 * `MemoryStore` / `LivingDocStore` write paths; only the human `DreamConfirm`
 * route may promote a card into L1.
 */

import { createHash } from 'node:crypto'
import { readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { readTextIfExists, redactSecrets, writeFileAtomic, writeJsonAtomic } from './fs-atomic.js'
import {
  parseFrontmatterDoc,
  readFmBoolean,
  readFmString,
  readFmStringArray,
  serializeFrontmatterDoc,
  type FrontmatterMap,
  type FrontmatterValue,
} from './markdown.js'
import { formatDateStamp, formatDreamId, generateShortId, type VaultPaths } from './paths.js'
import {
  DREAM_KINDS,
  DREAM_REVISION_DOCS,
  DREAM_STATUSES,
  DREAM_SUGGESTED_ACTIONS,
  MEMORY_TRACKS,
  type DreamKind,
  type DreamRecord,
  type DreamRevisionDoc,
  type DreamRunRecord,
  type DreamStatus,
  type DreamSuggestedAction,
  type DreamTombstone,
  type DreamTombstoneFile,
  type MemoryRecord,
  type MemoryTrack,
  type SessionMeta,
} from './types.js'
import { countVisibleChars, detectSealedLeak, LENGTH_LIMITS, lintCandidate } from './voice.js'

const KNOWN_DREAM_FM_KEYS = new Set([
  'id',
  'track',
  'kind',
  'status',
  'title',
  'evidenceMemoryIds',
  'sourceSessionIds',
  'dreamRunId',
  'createdAt',
  'updatedAt',
  'expiresAt',
  'reviewAfter',
  'suggestedAction',
  'targetMemoryId',
  'targetDoc',
  'suggestedText',
  'confirmedTargetId',
  'confirmedAt',
  'supersededBy',
  'staleEvidence',
  'staleReason',
])

const DREAM_RUN_STATUSES = ['running', 'completed', 'no_candidates', 'failed'] as const

export function isDreamKind(value: string): value is DreamKind {
  return (DREAM_KINDS as readonly string[]).includes(value)
}

export function isDreamStatus(value: string): value is DreamStatus {
  return (DREAM_STATUSES as readonly string[]).includes(value)
}

export function isDreamSuggestedAction(value: string): value is DreamSuggestedAction {
  return (DREAM_SUGGESTED_ACTIONS as readonly string[]).includes(value)
}

export function isDreamRevisionDoc(value: string): value is DreamRevisionDoc {
  return (DREAM_REVISION_DOCS as readonly string[]).includes(value)
}

/** Work dreams may only suggest Portrait; companion dreams may only suggest Us 近况. */
export function expectedRevisionDocForTrack(track: MemoryTrack): DreamRevisionDoc {
  return track === 'work' ? 'portrait' : 'us_season'
}

function isMemoryTrack(value: string): value is MemoryTrack {
  return (MEMORY_TRACKS as readonly string[]).includes(value)
}

export function isValidIsoTimestamp(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  return Number.isFinite(Date.parse(trimmed))
}

/** Canonical fingerprint: `sha256:kind|track|sorted(evidenceMemoryIds)|sorted(sourceSessionIds)`. */
export function dreamFingerprint(input: {
  readonly kind: DreamKind
  readonly track: MemoryTrack
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
}): string {
  const evidence = normalizeIdList(input.evidenceMemoryIds).sort()
  const sessions = normalizeIdList(input.sourceSessionIds).sort()
  const payload = `${input.kind}|${input.track}|${evidence.join(',')}|${sessions.join(',')}`
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`
}

export function dreamRecordFingerprint(dream: DreamRecord): string {
  return dreamFingerprint({
    kind: dream.kind,
    track: dream.track,
    evidenceMemoryIds: dream.evidenceMemoryIds,
    sourceSessionIds: dream.sourceSessionIds,
  })
}

function normalizeIdList(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    if (trimmed.length === 0 || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

// ── Dream card text gate & serialization ─────────────────────────────────────

export interface DreamTextValidationInput {
  readonly title: string
  readonly body: string
  readonly sealedSnippets?: readonly string[]
}

export interface DreamTextValidationResult {
  readonly passed: boolean
  readonly errors: readonly string[]
}

export function validateDreamText(input: DreamTextValidationInput): DreamTextValidationResult {
  const errors: string[] = []
  const title = input.title.trim()
  const body = input.body.trim()

  if (title.length === 0) {
    errors.push('梦记标题不能为空')
  } else {
    const titleChars = countVisibleChars(title)
    if (titleChars > LENGTH_LIMITS.dreamTitleMax) {
      errors.push(
        `LENGTH_OVER_LIMIT: 梦记标题 ${String(titleChars)} 字，超过上限 ${String(LENGTH_LIMITS.dreamTitleMax)} 字`,
      )
    }
  }

  if (body.length === 0) {
    errors.push('梦记正文不能为空')
  } else {
    const visible = countVisibleChars(body)
    if (visible < LENGTH_LIMITS.memoryMin) {
      errors.push(
        `LENGTH_UNDER_LIMIT: 梦记正文 ${String(visible)} 字，少于下限 ${String(LENGTH_LIMITS.memoryMin)} 字`,
      )
    }
    if (visible > LENGTH_LIMITS.dreamBodyMax) {
      errors.push(
        `LENGTH_OVER_LIMIT: 梦记正文 ${String(visible)} 字，超过上限 ${String(LENGTH_LIMITS.dreamBodyMax)} 字`,
      )
    }
  }

  const titleLeak = detectSealedLeak(title, input.sealedSnippets ?? [])
  if (titleLeak !== null) errors.push(`梦记标题检测到封存泄漏：${titleLeak}`)
  const bodyLeak = detectSealedLeak(body, input.sealedSnippets ?? [])
  if (bodyLeak !== null) errors.push(`梦记正文检测到封存泄漏：${bodyLeak}`)

  return { passed: errors.length === 0, errors }
}

export function validateDreamSuggestedText(input: {
  readonly action: DreamSuggestedAction
  readonly text: string
  readonly sealedSnippets?: readonly string[]
}): DreamTextValidationResult {
  const errors: string[] = []
  const text = input.text.trim()
  if (text.length === 0) {
    if (input.action !== 'archive') {
      errors.push(`doubt 的 ${input.action} 建议必须带 suggestedText`)
    }
    return { passed: errors.length === 0, errors }
  }
  const visible = countVisibleChars(text)
  const limit = input.action === 'revisit' ? LENGTH_LIMITS.revisitMax : LENGTH_LIMITS.memoryMax
  if (visible > limit) {
    errors.push(`LENGTH_OVER_LIMIT: suggestedText ${String(visible)} 字，超过上限 ${String(limit)} 字`)
  }
  if (redactSecrets(text) !== text) errors.push('检测到疑似密钥形态')
  const leak = detectSealedLeak(text, input.sealedSnippets ?? [])
  if (leak !== null) errors.push(`suggestedText 检测到封存泄漏：${leak}`)
  return { passed: errors.length === 0, errors }
}

/** Validate a revision card's full replacement text against the target living-doc gates. */
export function validateDreamRevisionText(input: {
  readonly targetDoc: DreamRevisionDoc
  readonly text: string
  readonly sealedSnippets?: readonly string[]
}): DreamTextValidationResult {
  const errors: string[] = []
  const text = input.text.trim()
  if (text.length === 0) {
    errors.push('revision 必须带 suggestedText（完整替换正文）')
    return { passed: false, errors }
  }
  if (redactSecrets(text) !== text) errors.push('检测到疑似密钥形态')
  const lint = lintCandidate({
    target: input.targetDoc === 'portrait' ? 'portrait' : 'us',
    body: text,
    isHumanEdit: false,
    ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
  })
  errors.push(...lint.errors)
  return { passed: errors.length === 0, errors }
}

export function serializeDreamDoc(dream: DreamRecord): string {
  const fm: FrontmatterMap = {
    id: dream.id,
    track: dream.track,
    kind: dream.kind,
    status: dream.status,
    title: dream.title,
    evidenceMemoryIds: [...dream.evidenceMemoryIds],
    sourceSessionIds: [...dream.sourceSessionIds],
    dreamRunId: dream.dreamRunId,
    createdAt: dream.createdAt,
    updatedAt: dream.updatedAt,
    ...(dream.expiresAt !== undefined && dream.expiresAt.length > 0 ? { expiresAt: dream.expiresAt } : {}),
    ...(dream.reviewAfter !== undefined && dream.reviewAfter.length > 0 ? { reviewAfter: dream.reviewAfter } : {}),
    ...(dream.suggestedAction !== undefined ? { suggestedAction: dream.suggestedAction } : {}),
    ...(dream.targetMemoryId !== undefined && dream.targetMemoryId.length > 0
      ? { targetMemoryId: dream.targetMemoryId }
      : {}),
    ...(dream.targetDoc !== undefined ? { targetDoc: dream.targetDoc } : {}),
    ...(dream.suggestedText !== undefined && dream.suggestedText.length > 0
      ? { suggestedText: dream.suggestedText }
      : {}),
    ...(dream.confirmedTargetId !== undefined && dream.confirmedTargetId.length > 0
      ? { confirmedTargetId: dream.confirmedTargetId }
      : {}),
    ...(dream.confirmedAt !== undefined && dream.confirmedAt.length > 0 ? { confirmedAt: dream.confirmedAt } : {}),
    ...(dream.supersededBy !== undefined && dream.supersededBy.length > 0
      ? { supersededBy: dream.supersededBy }
      : {}),
    ...(dream.staleEvidence === true ? { staleEvidence: true } : {}),
    ...(dream.staleEvidence === true && dream.staleReason !== undefined && dream.staleReason.length > 0
      ? { staleReason: dream.staleReason }
      : {}),
  }

  if (dream.extraFrontmatter !== undefined) {
    for (const [key, value] of Object.entries(dream.extraFrontmatter)) {
      if (!KNOWN_DREAM_FM_KEYS.has(key)) fm[key] = value
    }
  }

  return serializeFrontmatterDoc(fm, dream.body)
}

export type DreamParseResult =
  | { readonly ok: true; readonly record: DreamRecord }
  | { readonly ok: false; readonly reason: string }

export function parseDreamDoc(filePath: string, trackHint: MemoryTrack, raw: string): DreamParseResult {
  const { frontmatter, body } = parseFrontmatterDoc(raw)
  const id = readFmString(frontmatter, 'id', '').trim()
  if (id.length === 0) return { ok: false, reason: '缺少 id' }

  const kindRaw = readFmString(frontmatter, 'kind', '').trim()
  if (!isDreamKind(kindRaw)) return { ok: false, reason: `未知 kind: ${kindRaw || '（空）'}` }

  const statusRaw = readFmString(frontmatter, 'status', 'active').trim()
  if (!isDreamStatus(statusRaw)) return { ok: false, reason: `未知 status: ${statusRaw || '（空）'}` }

  const trackRaw = readFmString(frontmatter, 'track', trackHint).trim()
  if (!isMemoryTrack(trackRaw)) return { ok: false, reason: `未知 track: ${trackRaw || '（空）'}` }

  const suggestedActionRaw = readFmString(frontmatter, 'suggestedAction', '').trim()
  if (suggestedActionRaw.length > 0 && !isDreamSuggestedAction(suggestedActionRaw)) {
    return { ok: false, reason: `未知 suggestedAction: ${suggestedActionRaw}` }
  }
  const targetDocRaw = readFmString(frontmatter, 'targetDoc', '').trim()
  if (targetDocRaw.length > 0 && !isDreamRevisionDoc(targetDocRaw)) {
    return { ok: false, reason: `未知 targetDoc: ${targetDocRaw}` }
  }

  const extra: Record<string, FrontmatterValue> = {}
  for (const [key, value] of Object.entries(frontmatter)) {
    if (!KNOWN_DREAM_FM_KEYS.has(key)) extra[key] = value
  }

  const updatedAtRaw = readFmString(frontmatter, 'updatedAt', '')
  const createdAtRaw = readFmString(frontmatter, 'createdAt', '')
  const createdAt = createdAtRaw.length > 0 ? createdAtRaw : updatedAtRaw.length > 0 ? updatedAtRaw : '1970-01-01T00:00:00.000Z'
  const updatedAt = updatedAtRaw.length > 0 ? updatedAtRaw : createdAt
  const title = readFmString(frontmatter, 'title', '').trim() || id
  const expiresAt = readFmString(frontmatter, 'expiresAt', '')
  const reviewAfter = readFmString(frontmatter, 'reviewAfter', '')
  const targetMemoryId = readFmString(frontmatter, 'targetMemoryId', '')
  const suggestedText = readFmString(frontmatter, 'suggestedText', '')
  const confirmedTargetId = readFmString(frontmatter, 'confirmedTargetId', '')
  const confirmedAt = readFmString(frontmatter, 'confirmedAt', '')
  const supersededBy = readFmString(frontmatter, 'supersededBy', '')
  const staleReason = readFmString(frontmatter, 'staleReason', '')

  return {
    ok: true,
    record: {
      id,
      track: trackRaw,
      kind: kindRaw,
      status: statusRaw,
      title,
      body: body.trim(),
      evidenceMemoryIds: readFmStringArray(frontmatter, 'evidenceMemoryIds'),
      sourceSessionIds: readFmStringArray(frontmatter, 'sourceSessionIds'),
      dreamRunId: readFmString(frontmatter, 'dreamRunId', ''),
      createdAt,
      updatedAt,
      ...(expiresAt.length > 0 ? { expiresAt } : {}),
      ...(reviewAfter.length > 0 ? { reviewAfter } : {}),
      ...(suggestedActionRaw.length > 0 ? { suggestedAction: suggestedActionRaw as DreamSuggestedAction } : {}),
      ...(targetMemoryId.length > 0 ? { targetMemoryId } : {}),
      ...(targetDocRaw.length > 0 ? { targetDoc: targetDocRaw as DreamRevisionDoc } : {}),
      ...(suggestedText.length > 0 ? { suggestedText } : {}),
      ...(confirmedTargetId.length > 0 ? { confirmedTargetId } : {}),
      ...(confirmedAt.length > 0 ? { confirmedAt } : {}),
      ...(supersededBy.length > 0 ? { supersededBy } : {}),
      ...(readFmBoolean(frontmatter, 'staleEvidence', false) ? { staleEvidence: true } : {}),
      ...(staleReason.length > 0 ? { staleReason } : {}),
      filePath,
      ...(Object.keys(extra).length > 0 ? { extraFrontmatter: extra } : {}),
    },
  }
}

// ── Tombstones & run records parsing ─────────────────────────────────────────

function stringArrayFromUnknown(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)
}

function parseTombstoneEntry(raw: unknown): DreamTombstone | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  const id = typeof rec['id'] === 'string' ? rec['id'].trim() : ''
  const fingerprint = typeof rec['fingerprint'] === 'string' ? rec['fingerprint'].trim() : ''
  const kindRaw = typeof rec['kind'] === 'string' ? rec['kind'].trim() : ''
  const trackRaw = typeof rec['track'] === 'string' ? rec['track'].trim() : ''
  if (id.length === 0 || fingerprint.length === 0 || !isDreamKind(kindRaw) || !isMemoryTrack(trackRaw)) {
    return null
  }
  return {
    id,
    track: trackRaw,
    kind: kindRaw,
    fingerprint,
    title: typeof rec['title'] === 'string' ? rec['title'] : '',
    evidenceMemoryIds: stringArrayFromUnknown(rec['evidenceMemoryIds']),
    sourceSessionIds: stringArrayFromUnknown(rec['sourceSessionIds']),
    reason: typeof rec['reason'] === 'string' ? rec['reason'] : '',
    createdAt: typeof rec['createdAt'] === 'string' ? rec['createdAt'] : '',
  }
}

function parseRunRecord(raw: string): DreamRunRecord | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const rec = parsed as Record<string, unknown>
    const runId = typeof rec['runId'] === 'string' ? rec['runId'] : ''
    const trackRaw = typeof rec['track'] === 'string' ? rec['track'] : ''
    const statusRaw = typeof rec['status'] === 'string' ? rec['status'] : ''
    if (runId.length === 0 || !isMemoryTrack(trackRaw)) return null
    if (!(DREAM_RUN_STATUSES as readonly string[]).includes(statusRaw)) return null
    if (
      !Array.isArray(rec['candidates']) ||
      !Array.isArray(rec['createdDreamIds']) ||
      !Array.isArray(rec['discarded']) ||
      !Array.isArray(rec['warnings'])
    ) {
      return null
    }
    return parsed as DreamRunRecord
  } catch {
    return null
  }
}

// ── Store ────────────────────────────────────────────────────────────────────

export interface DreamReadResult {
  readonly dreams: readonly DreamRecord[]
  readonly warnings: readonly string[]
}

export interface DreamListFilter {
  readonly tracks?: readonly MemoryTrack[]
  readonly kind?: DreamKind
  readonly status?: DreamStatus | readonly DreamStatus[]
}

export interface CreateDreamInput {
  readonly kind: DreamKind
  readonly track: MemoryTrack
  readonly title: string
  readonly body: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly dreamRunId: string
  readonly expiresAt?: string
  readonly reviewAfter?: string
  readonly suggestedAction?: DreamSuggestedAction
  readonly targetMemoryId?: string
  readonly targetDoc?: DreamRevisionDoc
  readonly suggestedText?: string
  readonly sealedSnippets?: readonly string[]
  readonly shortId?: string
  readonly now?: Date
}

export interface DreamMutation {
  readonly status?: DreamStatus
  readonly confirmedTargetId?: string
  readonly confirmedAt?: string
  readonly supersededBy?: string
  readonly staleEvidence?: boolean
  readonly staleReason?: string
}

export interface DreamTombstoneReadResult {
  readonly entries: readonly DreamTombstone[]
  readonly warnings: readonly string[]
}

export interface AddTombstoneInput {
  readonly kind: DreamKind
  readonly track: MemoryTrack
  readonly title: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly reason: string
  readonly now?: Date
}

export interface DreamTombstoneLookup {
  readonly kind: DreamKind
  readonly track: MemoryTrack
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
}

export class DreamStore {
  constructor(private readonly paths: VaultPaths) {}

  // ── Dreams ────────────────────────────────────────────────────────────────

  async listDreams(filter?: DreamListFilter): Promise<DreamReadResult> {
    const tracks = filter?.tracks ?? MEMORY_TRACKS
    const statusSet =
      filter?.status === undefined
        ? null
        : new Set(Array.isArray(filter.status) ? filter.status : [filter.status])
    const warnings: string[] = []
    const dreams: DreamRecord[] = []

    for (const track of tracks) {
      const dir = this.paths.dreamsTrackDir(track)
      let files: string[]
      try {
        files = await readdir(dir)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      for (const file of files.sort()) {
        if (!file.startsWith('dr-') || !file.endsWith('.md')) continue
        const fullPath = join(dir, file)
        const raw = await readTextIfExists(fullPath)
        if (raw === null) continue
        const parsed = parseDreamDoc(fullPath, track, raw)
        if (!parsed.ok) {
          warnings.push(`梦记 ${file} 已跳过：${parsed.reason}`)
          continue
        }
        const record = parsed.record
        if (filter?.kind !== undefined && record.kind !== filter.kind) continue
        if (statusSet !== null && !statusSet.has(record.status)) continue
        dreams.push(record)
      }
    }

    dreams.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    return { dreams, warnings }
  }

  async getDream(dreamId: string): Promise<DreamRecord | null> {
    const { dreams } = await this.listDreams()
    return dreams.find((d) => d.id === dreamId) ?? null
  }

  async createDream(input: CreateDreamInput): Promise<DreamRecord> {
    const now = input.now ?? new Date()
    const evidenceMemoryIds = normalizeIdList(input.evidenceMemoryIds)
    const sourceSessionIds = normalizeIdList(input.sourceSessionIds)
    const dreamRunId = input.dreamRunId.trim()
    if (evidenceMemoryIds.length === 0) throw new Error('梦记缺少证据记忆（evidenceMemoryIds）')
    if (sourceSessionIds.length === 0) throw new Error('梦记缺少来源会话（sourceSessionIds）')
    if (dreamRunId.length === 0) throw new Error('梦记缺少 dreamRunId')

    const title = redactSecrets(input.title.trim())
    const body = redactSecrets(input.body.trim())
    const textCheck = validateDreamText({
      title,
      body,
      ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
    })
    if (!textCheck.passed) throw new Error(`梦记未通过校验：${textCheck.errors.join('；')}`)

    if (input.kind === 'drift') {
      if (input.expiresAt === undefined || !isValidIsoTimestamp(input.expiresAt)) {
        throw new Error('drift 梦记必须带有效的 expiresAt')
      }
    }
    if (input.kind === 'doubt') {
      if (input.suggestedAction === undefined) throw new Error('doubt 梦记必须带 suggestedAction')
      const target = input.targetMemoryId?.trim() ?? ''
      if (target.length === 0) throw new Error('doubt 梦记必须带 targetMemoryId')
      if (!evidenceMemoryIds.includes(target)) {
        throw new Error('doubt 梦记的 targetMemoryId 必须在 evidenceMemoryIds 中')
      }
      if (
        (input.suggestedAction === 'supersede' || input.suggestedAction === 'revisit') &&
        (input.suggestedText === undefined || input.suggestedText.trim().length === 0)
      ) {
        throw new Error(`doubt 的 ${input.suggestedAction} 建议必须带 suggestedText`)
      }
    }
    if (input.kind === 'revision') {
      const expected = expectedRevisionDocForTrack(input.track)
      if (input.targetDoc !== expected) {
        throw new Error(`revision 梦记的 targetDoc 必须是 ${expected}`)
      }
      const suggested = input.suggestedText?.trim() ?? ''
      const revisionCheck = validateDreamRevisionText({
        targetDoc: input.targetDoc,
        text: suggested,
        ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
      })
      if (!revisionCheck.passed) throw new Error(`revision 建议未通过校验：${revisionCheck.errors.join('；')}`)
    }

    const dateStamp = formatDateStamp(now)
    let shortId = input.shortId ?? generateShortId(6)
    let filePath = this.paths.dreamFile(input.track, { dateStamp, shortId })
    if (input.shortId === undefined) {
      for (let attempt = 0; attempt < 5 && (await readTextIfExists(filePath)) !== null; attempt += 1) {
        shortId = generateShortId(6)
        filePath = this.paths.dreamFile(input.track, { dateStamp, shortId })
      }
    }
    if ((await readTextIfExists(filePath)) !== null) {
      throw new Error(`梦记文件已存在：${filePath}`)
    }

    const id = formatDreamId(dateStamp, shortId)
    const createdAt = now.toISOString()
    const expiresAt = input.expiresAt?.trim()
    const reviewAfter = input.reviewAfter?.trim()
    const targetMemoryId = input.targetMemoryId?.trim()
    const targetDoc = input.targetDoc
    const suggestedText = input.suggestedText?.trim()
    const record: DreamRecord = {
      id,
      track: input.track,
      kind: input.kind,
      status: 'active',
      title,
      body,
      evidenceMemoryIds,
      sourceSessionIds,
      dreamRunId,
      createdAt,
      updatedAt: createdAt,
      ...(expiresAt !== undefined && expiresAt.length > 0 ? { expiresAt } : {}),
      ...(reviewAfter !== undefined && reviewAfter.length > 0 ? { reviewAfter } : {}),
      ...(input.suggestedAction !== undefined ? { suggestedAction: input.suggestedAction } : {}),
      ...(targetMemoryId !== undefined && targetMemoryId.length > 0 ? { targetMemoryId } : {}),
      ...(targetDoc !== undefined ? { targetDoc } : {}),
      ...(suggestedText !== undefined && suggestedText.length > 0
        ? { suggestedText: redactSecrets(suggestedText) }
        : {}),
      filePath,
    }

    await writeFileAtomic(filePath, serializeDreamDoc(record))
    return record
  }

  async updateDream(dream: DreamRecord, mutation: DreamMutation, now: Date = new Date()): Promise<DreamRecord> {
    const raw = await readTextIfExists(dream.filePath)
    if (raw === null) throw new Error(`梦记文件不存在，无法更新：${dream.filePath}`)

    const staleFlag = mutation.staleEvidence ?? dream.staleEvidence === true
    const staleReasonCandidate = mutation.staleReason ?? dream.staleReason
    const staleReason =
      staleFlag && staleReasonCandidate !== undefined && staleReasonCandidate.trim().length > 0
        ? staleReasonCandidate.trim()
        : undefined
    const confirmedTargetId = mutation.confirmedTargetId ?? dream.confirmedTargetId
    const confirmedAt = mutation.confirmedAt ?? dream.confirmedAt
    const supersededBy = mutation.supersededBy ?? dream.supersededBy

    const {
      confirmedTargetId: _oldConfirmedTargetId,
      confirmedAt: _oldConfirmedAt,
      supersededBy: _oldSupersededBy,
      staleEvidence: _oldStaleEvidence,
      staleReason: _oldStaleReason,
      updatedAt: _oldUpdatedAt,
      ...base
    } = dream

    const next: DreamRecord = {
      ...base,
      status: mutation.status ?? dream.status,
      updatedAt: now.toISOString(),
      ...(confirmedTargetId !== undefined && confirmedTargetId.length > 0 ? { confirmedTargetId } : {}),
      ...(confirmedAt !== undefined && confirmedAt.length > 0 ? { confirmedAt } : {}),
      ...(supersededBy !== undefined && supersededBy.length > 0 ? { supersededBy } : {}),
      ...(staleFlag ? { staleEvidence: true } : {}),
      ...(staleReason !== undefined ? { staleReason } : {}),
    }

    await writeFileAtomic(dream.filePath, serializeDreamDoc(next))
    return next
  }

  // ── Tombstones ────────────────────────────────────────────────────────────

  async readTombstones(): Promise<DreamTombstoneReadResult> {
    const raw = await readTextIfExists(this.paths.dreamTombstonesFile())
    if (raw === null) return { entries: [], warnings: [] }
    const warnings: string[] = []

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      warnings.push(
        `tombstones.json 已损坏，按空墓碑读取：${error instanceof Error ? error.message : String(error)}`,
      )
      return { entries: [], warnings }
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      warnings.push('tombstones.json 根对象无效，按空墓碑读取')
      return { entries: [], warnings }
    }
    const rec = parsed as Record<string, unknown>
    if (!Array.isArray(rec['entries'])) {
      warnings.push('tombstones.json 缺少 entries 数组，按空墓碑读取')
      return { entries: [], warnings }
    }

    const entries: DreamTombstone[] = []
    const seenFingerprints = new Set<string>()
    rec['entries'].forEach((item, index) => {
      const entry = parseTombstoneEntry(item)
      if (entry === null) {
        warnings.push(`tombstones.json 第 ${String(index + 1)} 条无效，已跳过`)
        return
      }
      if (seenFingerprints.has(entry.fingerprint)) {
        warnings.push(`tombstones.json 第 ${String(index + 1)} 条指纹重复，已跳过`)
        return
      }
      seenFingerprints.add(entry.fingerprint)
      entries.push(entry)
    })
    return { entries, warnings }
  }

  private async persistTombstones(entries: readonly DreamTombstone[]): Promise<void> {
    const file = this.paths.dreamTombstonesFile()
    const previousRaw = await readTextIfExists(file)
    if (previousRaw !== null) {
      await writeFileAtomic(this.paths.dreamTombstonesBackupFile(), previousRaw)
    }
    const payload: DreamTombstoneFile = { version: 1, entries: [...entries] }
    await writeJsonAtomic(file, payload)
  }

  async addTombstone(input: AddTombstoneInput): Promise<DreamTombstone> {
    const evidenceMemoryIds = normalizeIdList(input.evidenceMemoryIds)
    const sourceSessionIds = normalizeIdList(input.sourceSessionIds)
    const fingerprint = dreamFingerprint({
      kind: input.kind,
      track: input.track,
      evidenceMemoryIds,
      sourceSessionIds,
    })
    const current = await this.readTombstones()
    const existing = current.entries.find((entry) => entry.fingerprint === fingerprint)
    if (existing !== undefined) return existing

    const now = input.now ?? new Date()
    let id = `tb-${formatDateStamp(now)}-${generateShortId(6)}`
    for (let attempt = 0; attempt < 5 && current.entries.some((entry) => entry.id === id); attempt += 1) {
      id = `tb-${formatDateStamp(now)}-${generateShortId(6)}`
    }
    if (current.entries.some((entry) => entry.id === id)) {
      throw new Error(`墓碑 id 冲突：${id}`)
    }

    const entry: DreamTombstone = {
      id,
      track: input.track,
      kind: input.kind,
      fingerprint,
      title: redactSecrets(input.title.trim()),
      evidenceMemoryIds,
      sourceSessionIds,
      reason: input.reason.trim(),
      createdAt: now.toISOString(),
    }
    await this.persistTombstones([...current.entries, entry])
    return entry
  }

  async findTombstone(lookup: DreamTombstoneLookup): Promise<DreamTombstone | null> {
    const fingerprint = dreamFingerprint(lookup)
    const { entries } = await this.readTombstones()
    return entries.find((entry) => entry.fingerprint === fingerprint) ?? null
  }

  async isTombstoned(lookup: DreamTombstoneLookup): Promise<boolean> {
    return (await this.findTombstone(lookup)) !== null
  }

  async removeTombstone(tombstoneId: string): Promise<DreamTombstone | null> {
    const current = await this.readTombstones()
    const target = current.entries.find((entry) => entry.id === tombstoneId)
    if (target === undefined) return null
    await this.persistTombstones(current.entries.filter((entry) => entry.id !== tombstoneId))
    return target
  }

  // ── Run records ───────────────────────────────────────────────────────────

  async writeRun(record: DreamRunRecord): Promise<void> {
    await writeJsonAtomic(this.paths.dreamRunFile(record.runId), record)
  }

  async readRun(runId: string): Promise<DreamRunRecord | null> {
    const raw = await readTextIfExists(this.paths.dreamRunFile(runId))
    if (raw === null) return null
    return parseRunRecord(raw)
  }

  async listRuns(track?: MemoryTrack): Promise<DreamRunRecord[]> {
    const dir = this.paths.dreamRunsDir()
    let files: string[]
    try {
      files = await readdir(dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const runs: DreamRunRecord[] = []
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      const raw = await readTextIfExists(join(dir, file))
      if (raw === null) continue
      const parsed = parseRunRecord(raw)
      if (parsed === null) continue
      if (track !== undefined && parsed.track !== track) continue
      runs.push(parsed)
    }
    runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.runId.localeCompare(b.runId))
    return runs
  }
}

// ── Snapshot / rollback helpers ──────────────────────────────────────────────

export interface FileSnapshot {
  readonly files: ReadonlyMap<string, string | null>
}

/** Capture original raw content (or absence) of every touched file before a transaction. */
export async function snapshotFiles(filePaths: readonly string[]): Promise<FileSnapshot> {
  const files = new Map<string, string | null>()
  for (const filePath of filePaths) {
    if (files.has(filePath)) continue
    files.set(filePath, await readTextIfExists(filePath))
  }
  return { files }
}

/** Restore every snapshotted file; files that did not exist before are deleted. */
export async function restoreFileSnapshot(snapshot: FileSnapshot): Promise<void> {
  for (const [filePath, raw] of snapshot.files) {
    if (raw === null) {
      try {
        await unlink(filePath)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    } else {
      await writeFileAtomic(filePath, raw)
    }
  }
}

// ── Shared read-only evidence & source session validation ────────────────────

export interface InspectDreamEvidenceInput {
  readonly evidenceMemoryIds: readonly string[]
  readonly track: MemoryTrack
  readonly memoryById: ReadonlyMap<string, MemoryRecord>
  readonly sessionById: ReadonlyMap<string, SessionMeta>
  readonly disallowVerbatim?: boolean
  readonly checkOriginSession?: boolean
  readonly whitelist?: ReadonlySet<string>
}

export interface DreamEvidenceInspection {
  readonly problems: readonly string[]
  readonly records: readonly MemoryRecord[]
}

/**
 * Shared read-only validator for dream source session refs across stage 1,
 * stage 2 runner, and human confirmation.
 */
export function inspectDreamSessionRefs(
  sessionIds: readonly string[],
  track: MemoryTrack,
  sessionById: ReadonlyMap<string, SessionMeta>,
): string[] {
  const problems: string[] = []
  for (const sessionId of sessionIds) {
    const session = sessionById.get(sessionId)
    if (session === undefined) {
      problems.push(`来源会话不存在：${sessionId}`)
      continue
    }
    if (session.track !== track) {
      problems.push(`来源会话不在本轨：${sessionId}`)
      continue
    }
    if (session.status === 'sealed') {
      problems.push(`来源会话已封存：${sessionId}`)
    }
  }
  return problems
}

/**
 * Shared read-only validator for dream evidence memory refs across stage 1
 * stale checks, stage 2 LLM card validation, and human confirmation.
 */
export function inspectDreamEvidenceRefs(input: InspectDreamEvidenceInput): DreamEvidenceInspection {
  const problems: string[] = []
  const records: MemoryRecord[] = []
  const checkOrigin = input.checkOriginSession !== false
  for (const evidenceId of input.evidenceMemoryIds) {
    if (input.whitelist !== undefined && !input.whitelist.has(evidenceId)) {
      problems.push(`证据记忆不在本次输入白名单或不可用：${evidenceId}`)
      continue
    }
    const memory = input.memoryById.get(evidenceId)
    if (memory === undefined) {
      problems.push(`证据记忆不存在：${evidenceId}`)
      continue
    }
    if (memory.track !== input.track) {
      problems.push(`证据记忆不在本轨：${evidenceId}`)
      continue
    }
    if (memory.status !== 'active') {
      problems.push(`证据记忆状态为 ${memory.status}：${evidenceId}`)
    }
    if (input.disallowVerbatim === true && memory.kind === 'verbatim') {
      problems.push(`证据记忆不可为原话（verbatim）：${evidenceId}`)
    }
    if (checkOrigin) {
      const originSession = input.sessionById.get(memory.originSessionId)
      if (originSession === undefined) {
        problems.push(`证据记忆来源会话不存在：${evidenceId}`)
      } else if (originSession.track !== input.track) {
        problems.push(`证据记忆来源会话不在本轨：${evidenceId}`)
      } else if (originSession.status === 'sealed') {
        problems.push(`证据记忆来源会话已封存：${evidenceId}`)
      }
    }
    records.push(memory)
  }
  return { problems, records }
}
