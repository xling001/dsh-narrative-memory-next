/**
 * Unified Dual-Track Memory Store (`src/core/memory-store.ts`):
 * Manages foreground Obsidian Markdown files in `Memories/Work/` and
 * `Memories/Companion/` across the 5 unified kinds:
 *   `decision` | `verbatim` | `note` | `habit` | `motif`
 *
 * Guarantees:
 *  - Slim Obsidian frontmatter (omits empty fields, preserves unknown user properties).
 *  - Superseding only updates status + pointer + reason; original prose is NEVER edited.
 *  - Revisit (`## 后来再看`) is a pure byte-level append to the file tail.
 */

import { appendFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { readTextIfExists, redactSecrets, writeFileAtomic } from './fs-atomic.js'
import {
  parseFrontmatterDoc,
  readFmBoolean,
  readFmString,
  readFmStringArray,
  serializeFrontmatterDoc,
  unwrapWikiLinkId,
  wrapWikiLink,
  type FrontmatterMap,
  type FrontmatterValue,
} from './markdown.js'
import {
  formatDateStamp,
  generateShortId,
  toSafeSlug,
  toSafeWorkspaceSlug,
  type VaultPaths,
} from './paths.js'
import {
  MEMORY_TRACKS,
  type MemoryBinding,
  type MemoryKind,
  type MemoryProvenance,
  type MemoryRecord,
  type MemoryStatus,
  type MemoryTrack,
} from './types.js'

/** At most this many active memories per track may be pinned for opening injection. */
export const MAX_PINNED_PER_TRACK = 3

const KNOWN_FM_KEYS = new Set([
  'id',
  'kind',
  'track',
  'title',
  'createdAt',
  'updatedAt',
  'provenance',
  'origin',
  'turns',
  'scenes',
  'evidenceSessionIds',
  'workspace',
  'binding',
  'status',
  'quote',
  'toolRef',
  'tones',
  'pinned',
  'pinnedAt',
  'supersedes',
  'supersededBy',
  'supersededReason',
  'digested',
  'digestedInto',
  'related',
  'recallCount',
  'lastRecalledAt',
  'model',
])

function formatLocalDate(date: Date): string {
  const y = String(date.getFullYear())
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function serializeMemoryDoc(mem: MemoryRecord): string {
  const fm: FrontmatterMap = {
    id: mem.id,
    kind: mem.kind,
    track: mem.track,
    title: mem.title,
    createdAt: mem.createdAt,
    ...(mem.updatedAt !== mem.createdAt ? { updatedAt: mem.updatedAt } : {}),
    provenance: mem.provenance,
    origin: wrapWikiLink(mem.originSessionId),
    ...(mem.originTurnIds.length > 0 ? { turns: [...mem.originTurnIds] } : {}),
    ...(mem.originSceneIds.length > 0 ? { scenes: [...mem.originSceneIds] } : {}),
    ...(mem.evidenceSessionIds !== undefined && mem.evidenceSessionIds.length > 0
      ? { evidenceSessionIds: [...mem.evidenceSessionIds] }
      : {}),
    ...(mem.track === 'work' && mem.workspace.length > 0 && mem.workspace !== 'unknown'
      ? { workspace: mem.workspace }
      : {}),
    ...(mem.binding !== 'detached' ? { binding: mem.binding } : {}),
    status: mem.status,
    ...(mem.quote !== undefined && mem.quote.length > 0 ? { quote: mem.quote } : {}),
    ...(mem.toolRef !== undefined && mem.toolRef.length > 0 ? { toolRef: mem.toolRef } : {}),
    ...(mem.tones.length > 0 ? { tones: [...mem.tones] } : {}),
    ...(mem.pinned ? { pinned: true } : {}),
    ...(mem.pinned && mem.pinnedAt !== undefined ? { pinnedAt: mem.pinnedAt } : {}),
    ...(mem.supersedes.length > 0 ? { supersedes: mem.supersedes.map(wrapWikiLink) } : {}),
    ...(mem.supersededBy !== undefined && mem.supersededBy.length > 0
      ? { supersededBy: wrapWikiLink(mem.supersededBy) }
      : {}),
    ...(mem.supersededReason !== undefined && mem.supersededReason.length > 0
      ? { supersededReason: mem.supersededReason }
      : {}),
    ...(mem.digestedIds.length > 0 ? { digested: mem.digestedIds.map(wrapWikiLink) } : {}),
    ...(mem.digestedInto !== undefined && mem.digestedInto.length > 0
      ? { digestedInto: wrapWikiLink(mem.digestedInto) }
      : {}),
    ...(mem.relatedIds !== undefined && mem.relatedIds.length > 0
      ? { related: mem.relatedIds.map(wrapWikiLink) }
      : {}),
    ...(mem.recallCount !== undefined && mem.recallCount > 0 ? { recallCount: mem.recallCount } : {}),
    ...(mem.lastRecalledAt !== undefined && mem.lastRecalledAt.length > 0
      ? { lastRecalledAt: mem.lastRecalledAt }
      : {}),
    ...(mem.model !== undefined && mem.model.length > 0 ? { model: mem.model } : {}),
  }

  // Preserve any custom Obsidian Properties added by the user
  if (mem.extraFrontmatter !== undefined) {
    for (const [key, value] of Object.entries(mem.extraFrontmatter)) {
      if (!KNOWN_FM_KEYS.has(key)) fm[key] = value
    }
  }

  return serializeFrontmatterDoc(fm, mem.body)
}

function parseMemoryDoc(filePath: string, track: MemoryTrack, raw: string): MemoryRecord | null {
  const { frontmatter, body } = parseFrontmatterDoc(raw)
  const id = readFmString(frontmatter, 'id', '')
  if (id.length === 0) return null

  const extra: Record<string, FrontmatterValue> = {}
  for (const [k, v] of Object.entries(frontmatter)) {
    if (!KNOWN_FM_KEYS.has(k)) extra[k] = v
  }

  const createdAt = readFmString(frontmatter, 'createdAt', '')
  const updatedAt = readFmString(frontmatter, 'updatedAt', createdAt)
  const originRaw = readFmString(frontmatter, 'origin', readFmString(frontmatter, 'originSessionId', ''))
  const workspace = readFmString(frontmatter, 'workspace', readFmString(frontmatter, 'project', ''))
  const quote = readFmString(frontmatter, 'quote', '')
  const toolRef = readFmString(frontmatter, 'toolRef', '')
  const pinnedAt = readFmString(frontmatter, 'pinnedAt', '')
  const supersededByRaw = readFmString(frontmatter, 'supersededBy', '')
  const supersededReason = readFmString(frontmatter, 'supersededReason', '')
    const digestedIntoRaw = readFmString(frontmatter, 'digestedInto', '')
  const relatedIds = readFmStringArray(frontmatter, 'related').map(unwrapWikiLinkId)
  const recallCountRaw = frontmatter['recallCount']
  const recallCount = typeof recallCountRaw === 'number' && Number.isFinite(recallCountRaw) && recallCountRaw > 0
    ? Math.floor(recallCountRaw)
    : 0
  const lastRecalledAt = readFmString(frontmatter, 'lastRecalledAt', '')
  const model = readFmString(frontmatter, 'model', '')

  return {
    id,
    kind: (readFmString(frontmatter, 'kind', 'note') as MemoryKind),
    track: (readFmString(frontmatter, 'track', track) as MemoryTrack),
    title: readFmString(frontmatter, 'title', id),
    body: body.trim(),
    provenance: (readFmString(frontmatter, 'provenance', 'derived') as Exclude<MemoryProvenance, 'echo'>),
    originSessionId: unwrapWikiLinkId(originRaw),
    originTurnIds: readFmStringArray(frontmatter, 'turns'),
    originSceneIds: readFmStringArray(frontmatter, 'scenes'),
    ...(readFmStringArray(frontmatter, 'evidenceSessionIds').length > 0
      ? { evidenceSessionIds: readFmStringArray(frontmatter, 'evidenceSessionIds') }
      : {}),
    workspace,
    binding: (readFmString(frontmatter, 'binding', 'detached') as MemoryBinding),
    status: (readFmString(frontmatter, 'status', 'active') as MemoryStatus),
    ...(quote.length > 0 ? { quote } : {}),
    ...(toolRef.length > 0 ? { toolRef } : {}),
    tones: readFmStringArray(frontmatter, 'tones'),
    pinned: readFmBoolean(frontmatter, 'pinned', false),
    ...(pinnedAt.length > 0 ? { pinnedAt } : {}),
    ...(supersededByRaw.length > 0 ? { supersededBy: unwrapWikiLinkId(supersededByRaw) } : {}),
    ...(supersededReason.length > 0 ? { supersededReason } : {}),
    supersedes: readFmStringArray(frontmatter, 'supersedes').map(unwrapWikiLinkId),
    digestedIds: readFmStringArray(frontmatter, 'digested').map(unwrapWikiLinkId),
    ...(digestedIntoRaw.length > 0 ? { digestedInto: unwrapWikiLinkId(digestedIntoRaw) } : {}),
    ...(relatedIds.length > 0 ? { relatedIds } : {}),
    ...(recallCount > 0 ? { recallCount } : {}),
    ...(lastRecalledAt.length > 0 ? { lastRecalledAt } : {}),
    ...(model.length > 0 ? { model } : {}),
    createdAt,
    updatedAt,
    filePath,
    ...(Object.keys(extra).length > 0 ? { extraFrontmatter: extra } : {}),
  }
}

export interface CreateMemoryInput {
  readonly kind: MemoryKind
  readonly track: MemoryTrack
  readonly title: string
  readonly body: string
  readonly provenance: Exclude<MemoryProvenance, 'echo'>
  readonly originSessionId: string
  readonly originTurnIds?: readonly string[]
  readonly originSceneIds?: readonly string[]
  readonly evidenceSessionIds?: readonly string[]
  readonly workspace?: string
  readonly binding?: MemoryBinding
  readonly quote?: string
  readonly toolRef?: string
  readonly tones?: readonly string[]
  readonly supersedes?: readonly string[]
  readonly supersedeReason?: string
  readonly digestedIds?: readonly string[]
  readonly model?: string
  readonly shortId?: string
  readonly now?: Date
}

export class MemoryStore {
  constructor(private readonly paths: VaultPaths) {}

  async listMemories(filter?: {
    tracks?: readonly MemoryTrack[]
    kind?: MemoryKind
    status?: MemoryStatus | readonly MemoryStatus[]
    workspace?: string
    originSessionId?: string
    pinnedOnly?: boolean
  }): Promise<MemoryRecord[]> {
    const tracks = filter?.tracks ?? MEMORY_TRACKS
    const statusSet =
      filter?.status === undefined
        ? null
        : new Set(Array.isArray(filter.status) ? filter.status : [filter.status])
    const results: MemoryRecord[] = []

    for (const track of tracks) {
      const dir = this.paths.memoriesTrackDir(track)
      let files: string[]
      try {
        files = await readdir(dir)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      for (const file of files) {
        if (!file.endsWith('.md')) continue
        const fullPath = join(dir, file)
        const raw = await readTextIfExists(fullPath)
        if (raw === null) continue
        const parsed = parseMemoryDoc(fullPath, track, raw)
        if (parsed === null) continue
        if (filter?.kind !== undefined && parsed.kind !== filter.kind) continue
        if (statusSet !== null && !statusSet.has(parsed.status)) continue
        if (
          filter?.workspace !== undefined &&
          parsed.workspace !== toSafeWorkspaceSlug(filter.workspace)
        ) {
          continue
        }
        if (filter?.originSessionId !== undefined && parsed.originSessionId !== filter.originSessionId) {
          continue
        }
        if (filter?.pinnedOnly === true && !parsed.pinned) continue
        results.push(parsed)
      }
    }

    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getMemory(memoryId: string): Promise<MemoryRecord | null> {
    const all = await this.listMemories()
    return all.find((m) => m.id === memoryId) ?? null
  }

  async createMemory(input: CreateMemoryInput): Promise<MemoryRecord> {
    const now = input.now ?? new Date()
    const dateStamp = formatDateStamp(now)
    const shortId = input.shortId ?? generateShortId(4)
    const cleanTitle = redactSecrets(input.title.trim() || `${input.kind}-${shortId}`)
    const slug = toSafeSlug(cleanTitle, { maxLength: 48, fallback: input.kind })
    const id = `${input.kind}-${dateStamp}-${shortId}-${slug}`
    const workspace =
      input.track === 'companion'
        ? ''
        : input.workspace !== undefined && input.workspace.trim().length > 0
          ? toSafeWorkspaceSlug(input.workspace)
          : ''
    const binding: MemoryBinding =
      input.binding ?? (input.track === 'companion' ? 'detached' : workspace.length > 0 ? 'workspace' : 'detached')

    const filePath = this.paths.memoryFile(input.track, input.kind, { dateStamp, shortId, slug })
    const record: MemoryRecord = {
      id,
      kind: input.kind,
      track: input.track,
      title: cleanTitle,
      body: redactSecrets(input.body.trim()),
      provenance: input.provenance,
      originSessionId: input.originSessionId,
      originTurnIds: [...(input.originTurnIds ?? [])],
      originSceneIds: [...(input.originSceneIds ?? [])],
      ...(input.evidenceSessionIds !== undefined && input.evidenceSessionIds.length > 0
        ? { evidenceSessionIds: [...input.evidenceSessionIds] }
        : {}),
      workspace,
      binding,
      status: 'active',
      ...(input.quote !== undefined && input.quote.trim().length > 0
        ? { quote: redactSecrets(input.quote.trim()) }
        : {}),
      ...(input.toolRef !== undefined && input.toolRef.trim().length > 0
        ? { toolRef: redactSecrets(input.toolRef.trim()) }
        : {}),
      tones: [...(input.tones ?? [])],
      pinned: false,
      supersedes: [...(input.supersedes ?? [])],
      digestedIds: [...(input.digestedIds ?? [])],
      ...(input.model !== undefined && input.model.trim().length > 0 ? { model: input.model.trim() } : {}),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      filePath,
    }

    await writeFileAtomic(filePath, serializeMemoryDoc(record))

    // Mark superseded old entries (never altering their prose!)
    for (const oldId of record.supersedes) {
      await this.markSuperseded({
        memoryId: oldId,
        supersededBy: record.id,
        reason: input.supersedeReason?.trim() || `已被 [[${record.id}]] 推翻取代`,
        now,
      })
    }

    // Mark digested source entries for motif
    for (const srcId of record.digestedIds) {
      await this.markDigested(srcId, record.id, now)
    }

    return record
  }

  async markSuperseded(input: {
    memoryId: string
    reason: string
    supersededBy?: string
    now?: Date
  }): Promise<MemoryRecord | null> {
    const cleanReason = input.reason.trim()
    if (cleanReason.length === 0) throw new Error('标作废必须写明理由')
    const mem = await this.getMemory(input.memoryId)
    if (mem === null) return null
    const now = input.now ?? new Date()
    const next: MemoryRecord = {
      ...mem,
      status: 'superseded',
      pinned: false,
      supersededReason: cleanReason,
      ...(input.supersededBy === undefined ? {} : { supersededBy: input.supersededBy }),
      updatedAt: now.toISOString(),
    }
    await writeFileAtomic(mem.filePath, serializeMemoryDoc(next))
    return next
  }

  async restoreSuperseded(memoryId: string, now: Date = new Date()): Promise<MemoryRecord | null> {
    const mem = await this.getMemory(memoryId)
    if (mem === null) return null
    if (mem.supersededBy !== undefined && mem.supersededBy.length > 0) {
      throw new Error(`该条目已被新条目 ${mem.supersededBy} 正式推翻取代，不支持直接恢复`)
    }
    const next: MemoryRecord = {
      ...mem,
      status: 'active',
      updatedAt: now.toISOString(),
    }
    // Strip supersededReason via destructuring copy
    const { supersededReason: _dropReason, supersededBy: _dropBy, ...rest } = next
    await writeFileAtomic(mem.filePath, serializeMemoryDoc(rest))
    return rest
  }

  /**
   * Permanently delete a memory file ONLY when it is already marked `superseded`.
   * Also prunes dangling `supersedes` pointers in other memories so vault links stay consistent.
   */
  async deleteSupersededMemory(memoryId: string, now: Date = new Date()): Promise<MemoryRecord | null> {
    const mem = await this.getMemory(memoryId)
    if (mem === null) return null
    if (mem.status !== 'superseded') {
      throw new Error('仅允许彻底删除已作废（superseded）的记忆条目，请先标作废')
    }
    try {
      await unlink(mem.filePath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const all = await this.listMemories()
    for (const other of all) {
      const dropSupersedes = other.supersedes.includes(memoryId)
      const dropSupersededBy = other.supersededBy === memoryId
      const dropDigested = other.digestedIds.includes(memoryId)
      const dropDigestedInto = other.digestedInto === memoryId
      const dropRelated = other.relatedIds?.includes(memoryId) ?? false
      if (dropSupersedes || dropSupersededBy || dropDigested || dropDigestedInto || dropRelated) {
        const { supersededBy: prevBy, digestedInto: prevInto, relatedIds: prevRelated, ...rest } = other
        const nextRelated = dropRelated
          ? (prevRelated ?? []).filter((id) => id !== memoryId)
          : prevRelated
        const cleaned: MemoryRecord = {
          ...rest,
          supersedes: dropSupersedes ? other.supersedes.filter((id) => id !== memoryId) : other.supersedes,
          digestedIds: dropDigested ? other.digestedIds.filter((id) => id !== memoryId) : other.digestedIds,
          ...(!dropSupersededBy && prevBy !== undefined ? { supersededBy: prevBy } : {}),
          ...(!dropDigestedInto && prevInto !== undefined ? { digestedInto: prevInto } : {}),
          ...(nextRelated !== undefined && nextRelated.length > 0 ? { relatedIds: nextRelated } : {}),
          updatedAt: now.toISOString(),
        }
        await writeFileAtomic(other.filePath, serializeMemoryDoc(cleaned))
      }
    }
    return mem
  }

  async markDigested(memoryId: string, motifId: string, now: Date = new Date()): Promise<MemoryRecord | null> {
    const mem = await this.getMemory(memoryId)
    if (mem === null || mem.status !== 'active') return null
    const next: MemoryRecord = {
      ...mem,
      status: 'digested',
      digestedInto: motifId,
      updatedAt: now.toISOString(),
    }
    await writeFileAtomic(mem.filePath, serializeMemoryDoc(next))
    return next
  }

  async setPinned(memoryId: string, pinned: boolean, now: Date = new Date()): Promise<MemoryRecord | null> {
    const mem = await this.getMemory(memoryId)
    if (mem === null) return null
    if (pinned && mem.status !== 'active') {
      throw new Error('只有有效（active）状态的记忆才能置顶')
    }
    if (pinned) {
      const othersPinned = await this.listMemories({
        tracks: [mem.track],
        status: 'active',
        pinnedOnly: true,
      })
      if (othersPinned.filter((m) => m.id !== mem.id).length >= MAX_PINNED_PER_TRACK) {
        throw new Error(`置顶已达上限（每轨最多 ${String(MAX_PINNED_PER_TRACK)} 条），请先取消一条`)
      }
    }
    const { pinnedAt: _prevPin, ...base } = mem
    const next: MemoryRecord = {
      ...base,
      pinned,
      ...(pinned ? { pinnedAt: now.toISOString() } : {}),
      updatedAt: now.toISOString(),
    }
    await writeFileAtomic(mem.filePath, serializeMemoryDoc(next))
    return next
  }

  async listPinned(tracks?: readonly MemoryTrack[]): Promise<MemoryRecord[]> {
    const pinned = await this.listMemories({
      ...(tracks === undefined ? {} : { tracks }),
      status: 'active',
      pinnedOnly: true,
    })
    return pinned.sort((a, b) => (b.pinnedAt ?? b.updatedAt).localeCompare(a.pinnedAt ?? a.updatedAt))
  }

  /**
   * Byte-level append of `## 后来再看 · YYYY-MM-DD · 来自 [[ns-...]]` so the
   * original memory text stays strictly untouched byte-for-byte.
   */
  async appendRevisit(input: {
    memoryId: string
    fromSessionId: string
    text: string
    now?: Date
  }): Promise<MemoryRecord | null> {
    const mem = await this.getMemory(input.memoryId)
    if (mem === null) return null
    if (mem.originSessionId.length > 0 && mem.originSessionId === input.fromSessionId) {
      throw new Error('同一场会话沉淀的条目不可在本场追加「后来再看」')
    }
    const now = input.now ?? new Date()
    const raw = await readTextIfExists(mem.filePath)
    if (raw === null) return null
    const prefix = raw.endsWith('\n\n') ? '' : raw.endsWith('\n') ? '\n' : '\n\n'
    const block = `${prefix}## 后来再看 · ${formatLocalDate(now)} · 来自 ${wrapWikiLink(input.fromSessionId)}\n\n${redactSecrets(input.text.trim())}\n`
    await appendFile(mem.filePath, block, 'utf8')
    return this.getMemory(input.memoryId)
  }

  /** Creates a symmetric human-authored manual thread (`related: [[id]]`) between two memories. */
  async linkMemories(
    sourceId: string,
    targetId: string,
    now: Date = new Date(),
  ): Promise<{ source: MemoryRecord; target: MemoryRecord }> {
    const cleanA = sourceId.trim()
    const cleanB = targetId.trim()
    if (cleanA.length === 0 || cleanB.length === 0) {
      throw new Error('牵线需要两条有效的记忆 ID')
    }
    if (cleanA === cleanB) {
      throw new Error('不能把一条记忆连向它自己')
    }
    const [a, b] = await Promise.all([this.getMemory(cleanA), this.getMemory(cleanB)])
    if (a === null) throw new Error(`未找到起始记忆：${cleanA}`)
    if (b === null) throw new Error(`未找到目标记忆：${cleanB}`)

    const iso = now.toISOString()
    const addLink = (rec: MemoryRecord, peerId: string): MemoryRecord => {
      const existing = rec.relatedIds ?? []
      if (existing.includes(peerId)) return rec
      return { ...rec, relatedIds: [...existing, peerId], updatedAt: iso }
    }

    const nextA = addLink(a, b.id)
    const nextB = addLink(b, a.id)
    if (nextA !== a) await writeFileAtomic(nextA.filePath, serializeMemoryDoc(nextA))
    if (nextB !== b) await writeFileAtomic(nextB.filePath, serializeMemoryDoc(nextB))
    return { source: nextA, target: nextB }
  }

  /** Removes a human-authored manual thread between two memories. */
  async unlinkMemories(sourceId: string, targetId: string, now: Date = new Date()): Promise<boolean> {
    const cleanA = sourceId.trim()
    const cleanB = targetId.trim()
    const [a, b] = await Promise.all([this.getMemory(cleanA), this.getMemory(cleanB)])
    const iso = now.toISOString()
    let changed = false

    const dropLink = async (rec: MemoryRecord | null, peerId: string): Promise<void> => {
      if (rec === null || rec.relatedIds === undefined || !rec.relatedIds.includes(peerId)) return
      const nextList = rec.relatedIds.filter((x) => x !== peerId)
      const { relatedIds: _omit, ...rest } = rec
      const nextRec: MemoryRecord =
        nextList.length > 0
          ? { ...rest, relatedIds: nextList, updatedAt: iso }
          : { ...rest, updatedAt: iso }
      await writeFileAtomic(nextRec.filePath, serializeMemoryDoc(nextRec))
      changed = true
    }

    await dropLink(a, cleanB)
    await dropLink(b, cleanA)
    return changed
  }

  /** Records lightweight recall footprints so vitality & metabolic forgetting stay grounded in real usage. */
  async touchRecalled(ids: readonly string[], now: Date = new Date()): Promise<void> {
    if (ids.length === 0) return
    const iso = now.toISOString()
    for (const id of new Set(ids)) {
      const mem = await this.getMemory(id)
      if (mem === null) continue
      const next: MemoryRecord = {
        ...mem,
        recallCount: (mem.recallCount ?? 0) + 1,
        lastRecalledAt: iso,
      }
      await writeFileAtomic(next.filePath, serializeMemoryDoc(next))
    }
  }

  /** Editorial metabolism: send a stale memory to cold archive or wake an archived memory back to active. */
  async setArchived(memoryId: string, archived: boolean, now: Date = new Date()): Promise<MemoryRecord | null> {
    const mem = await this.getMemory(memoryId)
    if (mem === null) return null
    if (mem.status === 'superseded') return mem
    const nextStatus: MemoryStatus = archived ? 'archived' : 'active'
    if (mem.status === nextStatus) return mem
    const next: MemoryRecord = {
      ...mem,
      status: nextStatus,
      ...(archived ? { pinned: false } : {}),
      updatedAt: now.toISOString(),
    }
    await writeFileAtomic(next.filePath, serializeMemoryDoc(next))
    return next
  }

  async restoreRawFile(filePath: string, raw: string): Promise<void> {
    await writeFileAtomic(filePath, raw)
  }

  async archiveCascade(filter: { originSessionId?: string; workspace?: string; now?: Date }): Promise<number> {
    const now = filter.now ?? new Date()
    const all = await this.listMemories({ status: 'active' })
    let count = 0
    for (const mem of all) {
      if (mem.binding === 'detached' || mem.track === 'companion') continue
      const matchSession =
        filter.originSessionId !== undefined &&
        mem.binding === 'session' &&
        mem.originSessionId === filter.originSessionId
      const matchWorkspace =
        filter.workspace !== undefined &&
        mem.binding === 'workspace' &&
        mem.workspace === toSafeWorkspaceSlug(filter.workspace)
      if (!matchSession && !matchWorkspace) continue
      const next: MemoryRecord = { ...mem, status: 'archived', pinned: false, updatedAt: now.toISOString() }
      await writeFileAtomic(mem.filePath, serializeMemoryDoc(next))
      count += 1
    }
    return count
  }

  /** Collect every `(sessionId -> Set<turnId>)` cited by `original` memories (for retention preservation). */
  async collectCitedOriginalTurns(): Promise<Map<string, Set<string>>> {
    const map = new Map<string, Set<string>>()
    const all = await this.listMemories()
    for (const mem of all) {
      if (mem.provenance !== 'original' || mem.originSessionId.length === 0) continue
      let set = map.get(mem.originSessionId)
      if (set === undefined) {
        set = new Set<string>()
        map.set(mem.originSessionId, set)
      }
      for (const tid of mem.originTurnIds) set.add(tid)
    }
    return map
  }
}
