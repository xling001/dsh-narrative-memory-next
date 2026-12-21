/**
 * DreamConfirm — the ONLY human-gated L2 -> L1 promotion path (`src/core/dream-confirm.ts`).
 *
 *  - `thread` confirm: create one L1 `habit`/`motif` memory and mark source memories
 *    `digested`/`digestedInto` in one snapshot/rollback transaction.
 *  - `doubt` confirm: adopt `supersede` / `revisit` / `archive` via existing MemoryStore
 *    semantics only; original prose is never lost and self-revisit is rejected.
 *  - `dismiss`: mark card dismissed and persist a tombstone fingerprint.
 *  - `removeTombstone`: lift suppression and journal it.
 *
 * Only this module (invoked by the human HTTP route) calls L1 write methods.
 */

import { unlink } from 'node:fs/promises'
import {
  expectedRevisionDocForTrack,
  restoreFileSnapshot,
  snapshotFiles,
  validateDreamRevisionText,
  validateDreamSuggestedText,
  validateDreamText,
  type DreamStore,
} from './dream-store.js'
import type { FolioStore } from './folio-store.js'
import type { LivingDocStore } from './living-doc.js'
import type { MemoryStore } from './memory-store.js'
import type { VaultPaths } from './paths.js'
import type {
  DreamKind,
  DreamRecord,
  DreamRevisionDoc,
  DreamStatus,
  DreamSuggestedAction,
  DreamTombstone,
  MemoryKind,
  MemoryRecord,
  SessionMeta,
} from './types.js'
import { isKindAllowedForTrack, lintCandidate } from './voice.js'

export class DreamConfirmError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DreamConfirmError'
  }
}

export interface DreamConfirmInput {
  readonly dreamId: string
  readonly targetKind?: MemoryKind
  /** thread only: true (default) marks evidence sources digested; false adopts the perspective without merging. */
  readonly mergeSources?: boolean
  readonly now?: Date
  readonly sealedSnippets?: readonly string[]
}

export interface DreamConfirmResult {
  readonly dream: DreamRecord
  readonly kind: 'thread' | 'doubt' | 'revision'
  readonly createdMemoryId?: string
  readonly targetMemoryId?: string
  readonly action?: DreamSuggestedAction
  readonly mergeSources?: boolean
  readonly targetDoc?: DreamRevisionDoc
}

export interface DreamDismissResult {
  readonly dream: DreamRecord
  readonly tombstone: DreamTombstone
}

export interface DreamDeleteResult {
  readonly dreamId: string
  readonly kind: DreamKind
  readonly previousStatus: DreamStatus
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function uniqueSortedIds(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))].sort()
}

export class DreamConfirmService {
  constructor(
    private readonly paths: VaultPaths,
    private readonly dreamStore: DreamStore,
    private readonly memoryStore: MemoryStore,
    private readonly folioStore: FolioStore,
    private readonly livingDocs: Pick<
      LivingDocStore,
      'appendJournal' | 'readPortrait' | 'readUs' | 'takeSnapshot' | 'restoreSnapshot' | 'writePortrait' | 'writeUsSeason'
    >,
  ) {}

  async confirm(input: DreamConfirmInput): Promise<DreamConfirmResult> {
    const now = input.now ?? new Date()
    const sealedSnippets = input.sealedSnippets ?? []
    const dream = await this.dreamStore.getDream(input.dreamId)
    if (dream === null) throw new DreamConfirmError(`未找到梦记：${input.dreamId}`)
    if (dream.status !== 'active') {
      throw new DreamConfirmError(`仅 active 梦记可确认（当前状态：${dream.status}）`)
    }
    if (dream.staleEvidence === true) {
      throw new DreamConfirmError('梦记证据有变，待复核，暂不可确认')
    }
    if (dream.kind === 'drift') {
      throw new DreamConfirmError('drift 梦记没有固化入口，只能驳回或等待到期')
    }
    if (dream.kind === 'thread') {
      return this.confirmThread(dream, input, now, sealedSnippets)
    }
    if (dream.kind === 'doubt') {
      return this.confirmDoubt(dream, now, sealedSnippets)
    }
    return this.confirmRevision(dream, now, sealedSnippets)
  }

  private async confirmThread(
    dream: DreamRecord,
    input: DreamConfirmInput,
    now: Date,
    sealedSnippets: readonly string[],
  ): Promise<DreamConfirmResult> {
    const targetKind = input.targetKind ?? 'habit'
    if (targetKind !== 'habit' && targetKind !== 'motif') {
      throw new DreamConfirmError('thread 固化只能选择 habit 或 motif')
    }
    if (!isKindAllowedForTrack(targetKind, dream.track)) {
      throw new DreamConfirmError(`${dream.track} 轨不允许固化为 ${targetKind}`)
    }

    const [allMemories, sessions] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
    ])
    const memoryById = new Map(allMemories.map((memory) => [memory.id, memory]))
    const sessionById = new Map(sessions.map((session) => [session.id, session]))
    const sourceSessionIds = uniqueSortedIds(dream.sourceSessionIds)
    const evidenceIds = uniqueSortedIds(dream.evidenceMemoryIds)
    if (sourceSessionIds.length < 2) {
      throw new DreamConfirmError('thread 固化至少需要 2 个不同来源会话')
    }
    if (evidenceIds.length === 0) {
      throw new DreamConfirmError('thread 梦记缺少证据记忆')
    }
    this.assertSessionsUsable(sourceSessionIds, dream.track, sessionById)
    const evidenceRecords: MemoryRecord[] = []
    for (const evidenceId of evidenceIds) {
      const memory = memoryById.get(evidenceId)
      if (memory === undefined) throw new DreamConfirmError(`证据记忆不存在：${evidenceId}`)
      if (memory.track !== dream.track) throw new DreamConfirmError(`证据记忆不在本轨：${evidenceId}`)
      if (memory.status !== 'active') {
        throw new DreamConfirmError(`证据记忆不是 active（${memory.status}）：${evidenceId}`)
      }
      if (memory.kind === 'verbatim') throw new DreamConfirmError(`证据记忆不可为原话：${evidenceId}`)
      const originSession = sessionById.get(memory.originSessionId)
      if (
        originSession === undefined ||
        originSession.track !== dream.track ||
        originSession.status === 'sealed'
      ) {
        throw new DreamConfirmError(`证据记忆来源会话不可用：${evidenceId}`)
      }
      evidenceRecords.push(memory)
    }

    const textCheck = validateDreamText({
      title: dream.title,
      body: dream.body,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    if (!textCheck.passed) {
      throw new DreamConfirmError(`梦记未通过固化校验：${textCheck.errors.join('；')}`)
    }
    const originSessionId = sourceSessionIds[0]!
    const lint = lintCandidate({
      target: targetKind,
      body: dream.body,
      track: dream.track,
      provenance: 'derived',
      originSessionId,
      originTurnIds: [],
      evidenceSessionIds: sourceSessionIds,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    if (!lint.passed) {
      throw new DreamConfirmError(`梦记未通过固化校验：${lint.errors.join('；')}`)
    }
    const workspace = evidenceRecords.find((memory) => memory.workspace.trim().length > 0)?.workspace ?? ''
    const mergeSources = input.mergeSources !== false

    const touchedFiles = [
      ...new Set([
        ...(mergeSources ? evidenceRecords.map((memory) => memory.filePath) : []),
        dream.filePath,
        this.paths.journalFile(),
      ]),
    ]
    const snapshot = await snapshotFiles(touchedFiles)
    let created: MemoryRecord | null = null
    try {
      created = await this.memoryStore.createMemory({
        kind: targetKind,
        track: dream.track,
        title: dream.title,
        body: dream.body,
        provenance: 'derived',
        originSessionId,
        originTurnIds: [],
        originSceneIds: [],
        evidenceSessionIds: sourceSessionIds,
        workspace,
        binding: 'detached',
        supersedes: [],
        digestedIds: mergeSources ? evidenceIds : [],
        now,
      })
      if (mergeSources) {
        const afterMemories = await this.memoryStore.listMemories()
        const afterById = new Map(afterMemories.map((memory) => [memory.id, memory]))
        const notDigested = evidenceIds.filter((id) => {
          const source = afterById.get(id)
          return source === undefined || source.status !== 'digested' || source.digestedInto !== created!.id
        })
        if (notDigested.length > 0) {
          throw new Error(`源手记未能全部标记为已归并：${notDigested.join('、')}`)
        }
      }

      const confirmed = await this.dreamStore.updateDream(
        dream,
        {
          status: 'confirmed',
          confirmedTargetId: created.id,
          confirmedAt: now.toISOString(),
        },
        now,
      )
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: dream.id,
        actor: 'human',
        reason: mergeSources
          ? `人工确认 thread 梦记，固化为 ${targetKind}`
          : `人工确认 thread 梦记（仅采纳视角），固化为 ${targetKind}`,
        diffSummary: mergeSources
          ? `新建 ${targetKind} 记忆 ${created.id}，归并 ${String(evidenceIds.length)} 条源手记`
          : `新建 ${targetKind} 记忆 ${created.id}，仅采纳视角，保留 ${String(evidenceIds.length)} 条源手记原状`,
        runType: 'dream',
        event: 'dream.confirm',
        track: dream.track,
        meta: {
          dreamId: dream.id,
          targetId: created.id,
          targetKind,
          evidenceMemoryIds: evidenceIds,
          sourceSessionIds,
          mergeSources,
          digestedCount: mergeSources ? evidenceIds.length : 0,
        },
        now,
      })
      return {
        dream: confirmed,
        kind: 'thread',
        createdMemoryId: created.id,
        mergeSources,
      }
    } catch (error) {
      if (created !== null) {
        try {
          await unlink(created.filePath)
        } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') {
            // Best-effort cleanup; snapshot restore below still restores touched files.
          }
        }
      }
      await restoreFileSnapshot(snapshot)
      throw new DreamConfirmError(`thread 固化失败，已完整回滚：${errorMessage(error)}`)
    }
  }

  private async confirmDoubt(
    dream: DreamRecord,
    now: Date,
    sealedSnippets: readonly string[],
  ): Promise<DreamConfirmResult> {
    const actionRaw = dream.suggestedAction
    if (actionRaw !== 'supersede' && actionRaw !== 'revisit' && actionRaw !== 'archive') {
      throw new DreamConfirmError('doubt 梦记缺少有效的 suggestedAction')
    }
    const action: DreamSuggestedAction = actionRaw
    const targetMemoryId = dream.targetMemoryId?.trim() ?? ''
    if (targetMemoryId.length === 0) throw new DreamConfirmError('doubt 梦记缺少 targetMemoryId')
    const evidenceIds = uniqueSortedIds(dream.evidenceMemoryIds)
    if (!evidenceIds.includes(targetMemoryId)) {
      throw new DreamConfirmError('doubt 的 targetMemoryId 必须在 evidenceMemoryIds 中')
    }
    const sourceSessionIds = [...new Set(dream.sourceSessionIds.map((id) => id.trim()).filter((id) => id.length > 0))]
    if (sourceSessionIds.length === 0) throw new DreamConfirmError('doubt 梦记缺少来源会话')

    const [allMemories, sessions] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
    ])
    const memoryById = new Map(allMemories.map((memory) => [memory.id, memory]))
    const sessionById = new Map(sessions.map((session) => [session.id, session]))
    this.assertSessionsUsable(sourceSessionIds, dream.track, sessionById)

    for (const evidenceId of evidenceIds) {
      const memory = memoryById.get(evidenceId)
      if (memory === undefined) throw new DreamConfirmError(`证据记忆不存在：${evidenceId}`)
      if (memory.track !== dream.track) throw new DreamConfirmError(`证据记忆不在本轨：${evidenceId}`)
      if (memory.status !== 'active') {
        throw new DreamConfirmError(`证据记忆不是 active（${memory.status}）：${evidenceId}`)
      }
      if (memory.kind === 'verbatim') throw new DreamConfirmError(`证据记忆不可为原话：${evidenceId}`)
    }
    const target = memoryById.get(targetMemoryId)
    if (target === undefined) throw new DreamConfirmError(`未找到目标记忆：${targetMemoryId}`)
    if (target.track !== dream.track) throw new DreamConfirmError('目标记忆不在本轨')
    if (target.status !== 'active') {
      throw new DreamConfirmError(`目标记忆不是 active（${target.status}）`)
    }
    if (target.kind === 'verbatim') throw new DreamConfirmError('目标记忆不可为原话（verbatim）')

    const suggestedText = dream.suggestedText?.trim() ?? ''
    const suggestedCheck = validateDreamSuggestedText({
      action,
      text: suggestedText,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    if (!suggestedCheck.passed) {
      throw new DreamConfirmError(`doubt 采纳建议未通过校验：${suggestedCheck.errors.join('；')}`)
    }

    let fromSessionId: string | undefined
    if (action === 'revisit') {
      fromSessionId = sourceSessionIds.find((sessionId) => {
        if (sessionId === target.originSessionId) return false
        const session = sessionById.get(sessionId)
        return session !== undefined && session.track === dream.track && session.status !== 'sealed'
      })
      if (fromSessionId === undefined) {
        throw new DreamConfirmError('缺少跨场来源：找不到可用的非本场来源会话')
      }
    }

    const snapshot = await snapshotFiles([target.filePath, dream.filePath, this.paths.journalFile()])
    try {
      if (action === 'supersede') {
        const updated = await this.memoryStore.markSuperseded({
          memoryId: target.id,
          reason: suggestedText.length > 0 ? suggestedText : dream.title,
          now,
        })
        if (updated === null) throw new Error(`未找到目标记忆：${target.id}`)
      } else if (action === 'revisit') {
        const updated = await this.memoryStore.appendRevisit({
          memoryId: target.id,
          fromSessionId: fromSessionId!,
          text: suggestedText,
          now,
        })
        if (updated === null) throw new Error(`未找到目标记忆：${target.id}`)
      } else {
        const updated = await this.memoryStore.setArchived(target.id, true, now)
        if (updated === null) throw new Error(`未找到目标记忆：${target.id}`)
      }

      const confirmed = await this.dreamStore.updateDream(
        dream,
        {
          status: 'confirmed',
          confirmedTargetId: target.id,
          confirmedAt: now.toISOString(),
        },
        now,
      )
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: dream.id,
        actor: 'human',
        reason: `人工采纳 doubt 梦记（${action}）`,
        diffSummary: `采纳 ${action} 建议，作用于记忆 ${target.id}`,
        runType: 'dream',
        event: 'dream.confirm',
        track: dream.track,
        meta: {
          dreamId: dream.id,
          targetMemoryId: target.id,
          action,
          ...(fromSessionId === undefined ? {} : { fromSessionId }),
        },
        now,
      })
      return { dream: confirmed, kind: 'doubt', targetMemoryId: target.id, action }
    } catch (error) {
      await restoreFileSnapshot(snapshot)
      throw new DreamConfirmError(`doubt 采纳失败，已完整回滚：${errorMessage(error)}`)
    }
  }

  private async confirmRevision(
    dream: DreamRecord,
    now: Date,
    sealedSnippets: readonly string[],
  ): Promise<DreamConfirmResult> {
    const targetDoc = dream.targetDoc
    const expectedDoc = expectedRevisionDocForTrack(dream.track)
    if (targetDoc !== expectedDoc) {
      throw new DreamConfirmError(
        `revision 梦记的 targetDoc 必须是 ${expectedDoc}（轨道 ${dream.track}）`,
      )
    }
    const dreamTextCheck = validateDreamText({
      title: dream.title,
      body: dream.body,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    if (!dreamTextCheck.passed) {
      throw new DreamConfirmError(`revision 梦记未通过校验：${dreamTextCheck.errors.join('；')}`)
    }
    const suggestedText = dream.suggestedText?.trim() ?? ''
    const textCheck = validateDreamRevisionText({
      targetDoc,
      text: suggestedText,
      ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
    })
    if (!textCheck.passed) {
      throw new DreamConfirmError(`revision 建议未通过校验：${textCheck.errors.join('；')}`)
    }

    const [allMemories, sessions] = await Promise.all([
      this.memoryStore.listMemories(),
      this.folioStore.listSessions(),
    ])
    const sessionById = new Map(sessions.map((session) => [session.id, session]))
    const memoryById = new Map(allMemories.map((memory) => [memory.id, memory]))
    const sourceSessionIds = uniqueSortedIds(dream.sourceSessionIds)
    if (sourceSessionIds.length === 0) throw new DreamConfirmError('revision 梦记缺少来源会话')
    this.assertSessionsUsable(sourceSessionIds, dream.track, sessionById)
    const evidenceIds = uniqueSortedIds(dream.evidenceMemoryIds)
    if (evidenceIds.length === 0) throw new DreamConfirmError('revision 梦记缺少证据记忆')
    for (const evidenceId of evidenceIds) {
      const memory = memoryById.get(evidenceId)
      if (memory === undefined) throw new DreamConfirmError(`证据记忆不存在：${evidenceId}`)
      if (memory.track !== dream.track) throw new DreamConfirmError(`证据记忆不在本轨：${evidenceId}`)
      if (memory.status !== 'active') {
        throw new DreamConfirmError(`证据记忆不是 active（${memory.status}）：${evidenceId}`)
      }
      if (memory.kind === 'verbatim') throw new DreamConfirmError(`证据记忆不可为原话：${evidenceId}`)
      const originSession = sessionById.get(memory.originSessionId)
      if (
        originSession === undefined ||
        originSession.track !== dream.track ||
        originSession.status === 'sealed'
      ) {
        throw new DreamConfirmError(`证据记忆来源会话不可用：${evidenceId}`)
      }
    }

    const currentText =
      targetDoc === 'portrait'
        ? ((await this.livingDocs.readPortrait())?.body.trim() ?? '')
        : ((await this.livingDocs.readUs())?.season.trim() ?? '')
    if (currentText === suggestedText) {
      throw new DreamConfirmError('改写建议与当前底稿正文一致，无需写入')
    }

    const docsSnapshot = await this.livingDocs.takeSnapshot()
    const dreamSnapshot = await snapshotFiles([dream.filePath])
    try {
      const reason = `人工确认 revision 梦记 ${dream.id}（${targetDoc}）`
      if (targetDoc === 'portrait') {
        await this.livingDocs.writePortrait({
          actor: 'human',
          body: suggestedText,
          reason,
          ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
          now,
        })
      } else {
        await this.livingDocs.writeUsSeason({
          season: suggestedText,
          actor: 'human',
          reason,
          ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
          now,
        })
      }
      const confirmed = await this.dreamStore.updateDream(
        dream,
        {
          status: 'confirmed',
          confirmedTargetId: targetDoc,
          confirmedAt: now.toISOString(),
        },
        now,
      )
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: dream.id,
        actor: 'human',
        reason: `人工采纳底稿改写建议（${targetDoc}）`,
        diffSummary: `用 revision 梦记 ${dream.id} 的完整正文替换 ${targetDoc}；旧稿已存入历史备份`,
        runType: 'dream',
        event: 'dream.confirm',
        track: dream.track,
        meta: {
          dreamId: dream.id,
          targetDoc,
          evidenceMemoryIds: evidenceIds,
          sourceSessionIds,
        },
        now,
      })
      return { dream: confirmed, kind: 'revision', targetDoc }
    } catch (error) {
      await restoreFileSnapshot(dreamSnapshot)
      await this.livingDocs.restoreSnapshot(docsSnapshot)
      throw new DreamConfirmError(`revision 采纳失败，已完整回滚：${errorMessage(error)}`)
    }
  }

  /** Dismiss an active dream card (drift uses this as its 「知道了」 action) and write a tombstone. */
  async dismiss(dreamId: string, now: Date = new Date()): Promise<DreamDismissResult> {
    const dream = await this.dreamStore.getDream(dreamId)
    if (dream === null) throw new DreamConfirmError(`未找到梦记：${dreamId}`)
    if (dream.status !== 'active') {
      throw new DreamConfirmError(`仅 active 梦记可驳回（当前状态：${dream.status}）`)
    }
    const snapshot = await snapshotFiles([
      dream.filePath,
      this.paths.dreamTombstonesFile(),
      this.paths.dreamTombstonesBackupFile(),
      this.paths.journalFile(),
    ])
    try {
      const reason = dream.kind === 'drift' ? '知道了（drift 驳回）' : '用户驳回'
      const tombstone = await this.dreamStore.addTombstone({
        kind: dream.kind,
        track: dream.track,
        title: dream.title,
        evidenceMemoryIds: dream.evidenceMemoryIds,
        sourceSessionIds: dream.sourceSessionIds,
        reason,
        now,
      })
      const updated = await this.dreamStore.updateDream(dream, { status: 'dismissed' }, now)
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: dream.id,
        actor: 'human',
        reason: dream.kind === 'drift' ? '人工确认 drift 梦记（知道了）' : '人工驳回梦记',
        diffSummary: `dream ${dream.id} 状态 active → dismissed，并写入墓碑 ${tombstone.id}`,
        runType: 'dream',
        event: 'dream.dismiss',
        track: dream.track,
        meta: {
          dreamId: dream.id,
          kind: dream.kind,
          tombstoneId: tombstone.id,
          fingerprint: tombstone.fingerprint,
        },
        now,
      })
      return { dream: updated, tombstone }
    } catch (error) {
      await restoreFileSnapshot(snapshot)
      throw new DreamConfirmError(`驳回失败，已完整回滚：${errorMessage(error)}`)
    }
  }

  /**
   * Permanently remove one unconfirmed L2 dream card file. Never touches L0/L1,
   * never writes or removes tombstones. Confirmed cards stay as provenance for
   * their promoted L1 memory.
   */
  async deleteDream(dreamId: string, now: Date = new Date()): Promise<DreamDeleteResult> {
    const dream = await this.dreamStore.getDream(dreamId)
    if (dream === null) throw new DreamConfirmError(`未找到梦记：${dreamId}`)
    if (dream.status === 'confirmed') {
      throw new DreamConfirmError('已固化的梦记是 L1 记忆的来源记录，不能删除')
    }
    const snapshot = await snapshotFiles([dream.filePath, this.paths.journalFile()])
    try {
      await unlink(dream.filePath)
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: dream.id,
        actor: 'human',
        reason: '人工删除梦记',
        diffSummary: `删除梦记文件 ${dream.id}（${dream.kind}/${dream.track}，原状态 ${dream.status}）；未改动正式记忆与墓碑`,
        runType: 'dream',
        event: 'dream.delete',
        track: dream.track,
        meta: {
          dreamId: dream.id,
          kind: dream.kind,
          previousStatus: dream.status,
        },
        now,
      })
      return { dreamId: dream.id, kind: dream.kind, previousStatus: dream.status }
    } catch (error) {
      await restoreFileSnapshot(snapshot)
      throw new DreamConfirmError(`删除梦记失败，已回滚：${errorMessage(error)}`)
    }
  }

  async removeTombstone(tombstoneId: string, now: Date = new Date()): Promise<DreamTombstone | null> {
    const snapshot = await snapshotFiles([
      this.paths.dreamTombstonesFile(),
      this.paths.dreamTombstonesBackupFile(),
      this.paths.journalFile(),
    ])
    try {
      const removed = await this.dreamStore.removeTombstone(tombstoneId)
      if (removed === null) return null
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: removed.id,
        actor: 'human',
        reason: '人工解除墓碑抑制',
        diffSummary: `移除墓碑 ${removed.id}（${removed.kind}/${removed.track}）`,
        runType: 'dream',
        event: 'dream.tombstone',
        track: removed.track,
        meta: {
          tombstoneId: removed.id,
          kind: removed.kind,
          fingerprint: removed.fingerprint,
        },
        now,
      })
      return removed
    } catch (error) {
      await restoreFileSnapshot(snapshot)
      throw new DreamConfirmError(`解除墓碑失败，已完整回滚：${errorMessage(error)}`)
    }
  }

  private assertSessionsUsable(
    sessionIds: readonly string[],
    track: DreamRecord['track'],
    sessionById: ReadonlyMap<string, SessionMeta>,
  ): void {
    for (const sessionId of sessionIds) {
      const session = sessionById.get(sessionId)
      if (session === undefined) throw new DreamConfirmError(`来源会话不存在：${sessionId}`)
      if (session.track !== track) throw new DreamConfirmError(`来源会话不在本轨：${sessionId}`)
      if (session.status === 'sealed') throw new DreamConfirmError(`来源会话已封存：${sessionId}`)
    }
  }
}
