/**
 * Dream stage 2 — manual single-shot LLM dreaming (`src/core/dream-runner.ts`).
 *
 *  - Runs deterministic stage 1 first; zero candidates => zero LLM calls.
 *  - Performs exactly ONE `LlmClient.completeText` call (no tool loop, no retry,
 *    `maxOutputTokens` <= 4000) and only writes L2 dream cards + run records.
 *  - Receives ONLY read-only memory/folio ports plus a journal append port.
 *    It can never call L1 write methods (`createMemory` / `markSuperseded` /
 *    `appendRevisit` / `setArchived` / LivingDocs writes); only the human
 *    `DreamConfirmService` route holds L2 -> L1 promotion power.
 *  - Hard-validates each output card; invalid cards are discarded with reasons,
 *    valid cards are committed atomically with snapshot + rollback.
 */

import { unlink } from 'node:fs/promises'
import { getDreamEligibleMemories } from './dream-candidates.js'
import {
  dreamFingerprint,
  dreamRecordFingerprint,
  expectedRevisionDocForTrack,
  isDreamRevisionDoc,
  isValidIsoTimestamp,
  restoreFileSnapshot,
  snapshotFiles,
  validateDreamRevisionText,
  validateDreamSuggestedText,
  validateDreamText,
  type DreamStore,
} from './dream-store.js'
import type { DreamStage1Result, DreamStage1Runner } from './dream-stage1.js'
import { extractJsonObject } from './digest.js'
import { redactSecrets } from './fs-atomic.js'
import { buildGardenGraph } from './graph.js'
import type { FolioStore } from './folio-store.js'
import type { LivingDocStore } from './living-doc.js'
import { LENGTH_LIMITS } from './voice.js'
import type { MemoryStore } from './memory-store.js'
import type { VaultPaths } from './paths.js'
import type {
  DreamKind,
  DreamRevisionDoc,
  DreamRunCandidate,
  DreamRunDiscard,
  DreamRunRecord,
  DreamSuggestedAction,
  GardenGraphNode,
  LlmClient,
  MemoryRecord,
  MemoryTrack,
  SessionMeta,
} from './types.js'

const MAX_DREAM_CARDS = 3
const MAX_DREAM_OUTPUT_TOKENS = 4000
const DREAM_THINKING_BUDGET = 512
const MAX_DREAM_USER_CHARS = 12_000
const MAX_EVIDENCE_EXCERPT_CHARS = 3000
const MAX_TURN_EXCERPT_CHARS = 160
const MAX_MEMORY_BODY_EXCERPT_CHARS = 240
const MAX_EXPIRY_DAYS = 30
const MS_PER_DAY = 86_400_000

export class DreamRunError extends Error {
  constructor(
    message: string,
    readonly runId: string,
  ) {
    super(message)
    this.name = 'DreamRunError'
  }
}

export interface DreamRunInput {
  readonly track: MemoryTrack
  readonly llm: LlmClient
  readonly signal?: AbortSignal
  readonly now?: Date
  readonly runId?: string
  readonly sealedSnippets?: readonly string[]
  readonly maxCandidates?: number
}

export interface DreamRunResult {
  readonly runId: string
  readonly track: MemoryTrack
  readonly status: 'completed' | 'no_candidates'
  readonly createdDreamIds: readonly string[]
  readonly discarded: readonly DreamRunDiscard[]
  readonly warnings: readonly string[]
  readonly run: DreamRunRecord
}

interface AcceptedDream {
  readonly kind: DreamKind
  readonly title: string
  readonly body: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly fingerprint: string
  readonly expiresAt?: string
  readonly suggestedAction?: DreamSuggestedAction
  readonly targetMemoryId?: string
  readonly targetDoc?: DreamRevisionDoc
  readonly suggestedText?: string
}

interface DreamValidationContext {
  readonly track: MemoryTrack
  readonly now: Date
  readonly sealedSnippets: readonly string[]
  readonly evidenceWhitelist: ReadonlySet<string>
  readonly eligibleById: ReadonlyMap<string, MemoryRecord>
  readonly sessionById: ReadonlyMap<string, SessionMeta>
  readonly communityByMemoryId: ReadonlyMap<string, number>
  readonly threadCandidateMemoryIds: readonly (readonly string[])[]
  readonly tombstoneFingerprints: ReadonlySet<string>
  readonly activeFingerprints: Set<string>
}

type CardValidation =
  | { readonly ok: true; readonly card: AcceptedDream }
  | { readonly ok: false; readonly reason: string }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function clipText(text: string, maxChars: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  return `${trimmed.slice(0, Math.max(0, maxChars - 1))}…`
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function readTrimmedString(rec: Record<string, unknown>, key: string): string {
  const value = rec[key]
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeIdList(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed.length === 0 || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function hasSecretShape(text: string): boolean {
  return redactSecrets(text) !== text
}

function validateRawCard(raw: unknown, ctx: DreamValidationContext): CardValidation {
  const rec = asRecord(raw)
  if (rec === null) return { ok: false, reason: '梦记条目不是对象' }

  const kindRaw = readTrimmedString(rec, 'kind')
  if (
    kindRaw !== 'thread' &&
    kindRaw !== 'doubt' &&
    kindRaw !== 'drift' &&
    kindRaw !== 'revision'
  ) {
    return { ok: false, reason: `未知梦记类型：${kindRaw || '（空）'}` }
  }
  const kind: DreamKind = kindRaw

  const title = readTrimmedString(rec, 'title')
  const body = readTrimmedString(rec, 'body')
  const textCheck = validateDreamText({
    title,
    body,
    ...(ctx.sealedSnippets.length === 0 ? {} : { sealedSnippets: ctx.sealedSnippets }),
  })
  if (!textCheck.passed) return { ok: false, reason: textCheck.errors.join('；') }
  if (hasSecretShape(title) || hasSecretShape(body)) {
    return { ok: false, reason: '标题或正文检测到疑似密钥形态' }
  }

  const evidenceMemoryIds = normalizeIdList(rec['evidenceMemoryIds'])
  if (evidenceMemoryIds.length === 0) return { ok: false, reason: '缺少证据记忆（evidenceMemoryIds）' }
  for (const evidenceId of evidenceMemoryIds) {
    if (!ctx.evidenceWhitelist.has(evidenceId)) {
      return { ok: false, reason: `证据记忆不在本次输入白名单或不可用：${evidenceId}` }
    }
    const memory = ctx.eligibleById.get(evidenceId)
    if (memory === undefined) return { ok: false, reason: `证据记忆不可用：${evidenceId}` }
    if (memory.kind === 'verbatim') return { ok: false, reason: `证据记忆不可为原话（verbatim）：${evidenceId}` }
    const originSession = ctx.sessionById.get(memory.originSessionId)
    if (
      originSession === undefined ||
      originSession.track !== ctx.track ||
      originSession.status === 'sealed'
    ) {
      return { ok: false, reason: `证据记忆来源会话不可用：${evidenceId}` }
    }
  }

  const sourceSessionIds = normalizeIdList(rec['sourceSessionIds'])
  if (sourceSessionIds.length === 0) return { ok: false, reason: '缺少来源会话（sourceSessionIds）' }
  for (const sessionId of sourceSessionIds) {
    const session = ctx.sessionById.get(sessionId)
    if (session === undefined) return { ok: false, reason: `来源会话不存在：${sessionId}` }
    if (session.track !== ctx.track) return { ok: false, reason: `来源会话不在本轨：${sessionId}` }
    if (session.status === 'sealed') return { ok: false, reason: `来源会话已封存：${sessionId}` }
  }
  const evidenceOrigins = new Set(
    evidenceMemoryIds.map((id) => ctx.eligibleById.get(id)!.originSessionId),
  )
  if (!sourceSessionIds.some((id) => evidenceOrigins.has(id))) {
    return { ok: false, reason: '来源会话未覆盖任何证据记忆的来源会话' }
  }

  let expiresAt: string | undefined
  let suggestedAction: DreamSuggestedAction | undefined
  let targetMemoryId: string | undefined
  let targetDoc: DreamRevisionDoc | undefined
  let suggestedText: string | undefined

  if (kind === 'thread') {
    if (evidenceMemoryIds.length < 2) {
      return { ok: false, reason: 'thread 梦记至少需要 2 条证据记忆' }
    }
    if (sourceSessionIds.length < 2) {
      return { ok: false, reason: 'thread 梦记的来源会话至少覆盖 2 个不同会话' }
    }
    const communityCounts = new Map<number, number>()
    for (const evidenceId of evidenceMemoryIds) {
      const community = ctx.communityByMemoryId.get(evidenceId)
      if (community !== undefined) {
        communityCounts.set(community, (communityCounts.get(community) ?? 0) + 1)
      }
    }
    const maxCommunityCount = Math.max(0, ...communityCounts.values())
    const majoritySameCommunity =
      evidenceMemoryIds.length > 0 && maxCommunityCount * 3 >= evidenceMemoryIds.length * 2
    const allInThreadCandidatePool = ctx.threadCandidateMemoryIds.some((memberIds) =>
      evidenceMemoryIds.every((id) => memberIds.includes(id)),
    )
    if (!majoritySameCommunity && !allInThreadCandidatePool) {
      return { ok: false, reason: '证据记忆不来自同一社区簇，也不全属于本次 thread 候选池' }
    }
  } else if (kind === 'doubt') {
    const actionRaw = readTrimmedString(rec, 'suggestedAction')
    if (actionRaw !== 'supersede' && actionRaw !== 'revisit' && actionRaw !== 'archive') {
      return { ok: false, reason: `doubt 的 suggestedAction 无效：${actionRaw || '（空）'}` }
    }
    suggestedAction = actionRaw
    targetMemoryId = readTrimmedString(rec, 'targetMemoryId')
    if (targetMemoryId.length === 0) return { ok: false, reason: 'doubt 梦记缺少 targetMemoryId' }
    if (!evidenceMemoryIds.includes(targetMemoryId)) {
      return { ok: false, reason: 'doubt 的 targetMemoryId 必须在 evidenceMemoryIds 中' }
    }
    const targetMemory = ctx.eligibleById.get(targetMemoryId)
    if (targetMemory === undefined || targetMemory.kind === 'verbatim') {
      return { ok: false, reason: `doubt 的目标记忆不可采纳：${targetMemoryId}` }
    }
    const suggestedRaw = readTrimmedString(rec, 'suggestedText')
    if ((suggestedAction === 'supersede' || suggestedAction === 'revisit') && suggestedRaw.length === 0) {
      return { ok: false, reason: `doubt 的 ${suggestedAction} 建议必须带 suggestedText` }
    }
    if (suggestedRaw.length > 0 || suggestedAction !== 'archive') {
      const textCheckResult = validateDreamSuggestedText({
        action: suggestedAction,
        text: suggestedRaw,
        ...(ctx.sealedSnippets.length === 0 ? {} : { sealedSnippets: ctx.sealedSnippets }),
      })
      if (!textCheckResult.passed) return { ok: false, reason: textCheckResult.errors.join('；') }
    }
    if (suggestedAction === 'revisit') {
      const hasCrossSessionSource = sourceSessionIds.some(
        (sessionId) => sessionId !== targetMemory.originSessionId,
      )
      if (!hasCrossSessionSource) {
        return {
          ok: false,
          reason: `doubt 的 revisit 缺少跨场来源：至少需要一个不同于目标记忆来源会话的 sourceSessionId（${targetMemory.originSessionId}）`,
        }
      }
    }
    if (suggestedRaw.length > 0) suggestedText = suggestedRaw
  } else if (kind === 'drift') {
    const expiresRaw = readTrimmedString(rec, 'expiresAt')
    if (expiresRaw.length === 0 || !isValidIsoTimestamp(expiresRaw)) {
      return { ok: false, reason: 'drift 梦记必须带有效的 expiresAt' }
    }
    const expiresMs = Date.parse(expiresRaw)
    if (expiresMs <= ctx.now.getTime()) {
      return { ok: false, reason: 'drift 的 expiresAt 必须在未来' }
    }
    if (expiresMs > ctx.now.getTime() + MAX_EXPIRY_DAYS * MS_PER_DAY) {
      return { ok: false, reason: `drift 的 expiresAt 不能超过 ${String(MAX_EXPIRY_DAYS)} 天` }
    }
    expiresAt = expiresRaw
  } else {
    const docRaw = readTrimmedString(rec, 'targetDoc')
    if (!isDreamRevisionDoc(docRaw)) {
      return { ok: false, reason: `revision 的 targetDoc 无效：${docRaw || '（空）'}` }
    }
    const expectedDoc = expectedRevisionDocForTrack(ctx.track)
    if (docRaw !== expectedDoc) {
      return {
        ok: false,
        reason: `revision 的 targetDoc 必须是 ${expectedDoc}（${ctx.track} 轨），模型不能跨轨改写底稿`,
      }
    }
    const suggestedRaw = readTrimmedString(rec, 'suggestedText')
    if (suggestedRaw.length === 0) {
      return { ok: false, reason: 'revision 梦记必须带 suggestedText（完整替换正文）' }
    }
    const revisionCheck = validateDreamRevisionText({
      targetDoc: docRaw,
      text: suggestedRaw,
      ...(ctx.sealedSnippets.length === 0 ? {} : { sealedSnippets: ctx.sealedSnippets }),
    })
    if (!revisionCheck.passed) return { ok: false, reason: revisionCheck.errors.join('；') }
    targetDoc = docRaw
    suggestedText = suggestedRaw
  }

  const fingerprint = dreamFingerprint({
    kind,
    track: ctx.track,
    evidenceMemoryIds,
    sourceSessionIds,
  })
  if (ctx.tombstoneFingerprints.has(fingerprint)) {
    return { ok: false, reason: '梦记指纹命中驳回墓碑，禁止再次提出' }
  }
  if (ctx.activeFingerprints.has(fingerprint)) {
    return { ok: false, reason: '已存在同轨、同类型、同指纹的 active 梦记' }
  }
  ctx.activeFingerprints.add(fingerprint)

  return {
    ok: true,
    card: {
      kind,
      title,
      body,
      evidenceMemoryIds,
      sourceSessionIds,
      fingerprint,
      ...(expiresAt === undefined ? {} : { expiresAt }),
      ...(suggestedAction === undefined ? {} : { suggestedAction }),
      ...(targetMemoryId === undefined ? {} : { targetMemoryId }),
      ...(targetDoc === undefined ? {} : { targetDoc }),
      ...(suggestedText === undefined ? {} : { suggestedText }),
    },
  }
}

function buildDreamPrompt(input: {
  readonly track: MemoryTrack
  readonly now: Date
  readonly candidates: readonly DreamRunCandidate[]
  readonly memoriesById: ReadonlyMap<string, MemoryRecord>
  readonly graphNodesById: ReadonlyMap<string, GardenGraphNode>
  readonly tombstones: readonly { readonly fingerprint: string; readonly title: string }[]
  readonly excerptBySession: ReadonlyMap<string, string>
  readonly targetDoc: DreamRevisionDoc
  readonly targetDocText: string
}): { system: string; user: string } {
  const targetLabel = input.targetDoc === 'portrait' ? 'Portrait（协作画像）' : 'Us 近况'
  const targetMax = input.targetDoc === 'portrait' ? LENGTH_LIMITS.portraitMax : LENGTH_LIMITS.usSeasonMax
  const system = [
    '你是记忆花园梦层的整理者，只输出候选 JSON；你不修改原文、不写正式记忆、不写配置、不扮演任何角色。',
    '任务：对一个轨道的候选材料做跨会话整理与重审。thread 用提炼视角（从同一主题簇提炼跨会话的长期习惯/织线候选）；doubt 用独立审校视角（旧判断是否仍成立、证据是什么、若错了怎样留来路）；drift 是一条会过期的待验证念头；revision 用克制编辑视角，对照下方只读底稿，只在证据确有必要时提出一份完整替换建议。各类型不要混写。',
    '硬规则：',
    '1. 只输出严格 JSON：{"dreams":[...]}，dreams 最多 3 条，允许空数组 []（没把握就不要硬凑）；不要输出 Markdown 代码围栏或解释。',
    '2. 每条必须含 kind（thread|doubt|drift|revision）、title、body、evidenceMemoryIds、sourceSessionIds；track 固定由本次运行决定，不要填写或改动轨道。',
    '3. evidenceMemoryIds 非空，只能取下方【可引用记忆】列出的 ID（且 status=active）；【仅上下文记忆】只用于理解来路，绝不能写入 evidenceMemoryIds 或 targetMemoryId。sourceSessionIds 非空，必须来自存在的同轨未封存会话，且至少覆盖一条证据记忆的来源会话。',
    '4. thread：evidenceMemoryIds ≥ 2、sourceSessionIds 覆盖 ≥ 2 个不同会话；证据记忆须来自同一社区簇（多数一致）或全部属于同一 thread 候选池。',
    '5. doubt：必须带 suggestedAction（supersede|revisit|archive）与 targetMemoryId（必须在 evidenceMemoryIds 中）；supersede/revisit 必须带 suggestedText，revisit 的 suggestedText ≤ 200 字；不得以 verbatim 为目标。revisit 还必须至少有一个不同于 targetMemoryId 来源会话（origin）的 sourceSessionId；若该候选只有单场来源，只能选 archive 或 supersede，或不要为它出卡。',
    '6. drift：必须带 expiresAt，为未来 30 天内的 ISO 时间。',
    `7. revision：必须带 targetDoc="${input.targetDoc}" 与 suggestedText（给 ${targetLabel} 的完整替换正文，不是修改说明；≤ ${String(targetMax)} 字，Portrait 不得写成「我记得/那天我」等回忆独白）；没有真实证据表明底稿需要更新就不要出这种卡；它只是提案，只有人类确认才会写入底稿。`,
    '8. 标题 ≤ 80 字、正文 8–600 字；禁止任何密钥/凭据形态；不得写入封存内容或引用未列出的记忆/会话。',
    '9. 下方列出指纹的已驳回墓碑，指纹相同的卡不要提出。',
    '10. 写具体动作、原话与来路，不写空泛升华；title/body 会被原样展示给人类确认。',
    '输出结构示例：',
    '{"dreams":[{"kind":"thread","title":"...","body":"...","evidenceMemoryIds":["..."],"sourceSessionIds":["..."]},{"kind":"doubt","title":"...","body":"...","evidenceMemoryIds":["..."],"sourceSessionIds":["..."],"suggestedAction":"supersede|revisit|archive","targetMemoryId":"...","suggestedText":"..."},{"kind":"drift","title":"...","body":"...","evidenceMemoryIds":["..."],"sourceSessionIds":["..."],"expiresAt":"2030-01-01T00:00:00.000Z"},{"kind":"revision","title":"...","body":"...","evidenceMemoryIds":["..."],"sourceSessionIds":["..."],"targetDoc":"' + input.targetDoc + '","suggestedText":"..."}]}',
  ].join('\n')

  const lines: string[] = []
  lines.push(`【轨道】${input.track}｜现在：${input.now.toISOString()}`)
  lines.push('')
  lines.push('【候选（只可引用下方列出的记忆与来源会话）】')
  input.candidates.forEach((candidate, index) => {
    lines.push(
      `候选 ${String(index + 1)}：kind=${candidate.kind}｜candidateId=${candidate.candidateId}｜fingerprint=${candidate.fingerprint}`,
    )
    if (candidate.reasons !== undefined && candidate.reasons.length > 0) {
      lines.push(`理由：${candidate.reasons.join('；')}`)
    }
    if (candidate.metrics !== undefined) {
      const metrics = Object.entries(candidate.metrics)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join('，')
      lines.push(`指标：${metrics}`)
    }
    if (candidate.community !== undefined) lines.push(`community=${String(candidate.community)}`)
    lines.push(`memoryIds：${candidate.memoryIds.join('、')}`)
    if (candidate.contextMemoryIds !== undefined && candidate.contextMemoryIds.length > 0) {
      lines.push(`contextMemoryIds：${candidate.contextMemoryIds.join('、')}`)
    }
    lines.push(`sourceSessionIds：${candidate.sourceSessionIds.join('、')}`)
    const pushMemoryLine = (id: string): void => {
      const memory = input.memoriesById.get(id)
      if (memory === undefined) {
        lines.push(`- ${id}｜（未找到记忆记录）`)
        return
      }
      const node = input.graphNodesById.get(id)
      const vitality = node === undefined ? '—' : `${node.vitality.phase}:${String(node.vitality.score)}`
      const degree = node === undefined ? '—' : String(node.degree)
      const evidenceSessions =
        memory.evidenceSessionIds !== undefined && memory.evidenceSessionIds.length > 0
          ? memory.evidenceSessionIds.join(',')
          : '—'
      lines.push(
        `- ${memory.id}｜kind=${memory.kind}｜status=${memory.status}｜origin=${memory.originSessionId}｜evidenceSessions=${evidenceSessions}｜workspace=${memory.workspace || '—'}｜createdAt=${memory.createdAt}｜vitality=${vitality}｜degree=${degree}｜title=「${clipText(memory.title, 60)}」｜body=「${clipText(memory.body.replace(/\s+/g, ' '), MAX_MEMORY_BODY_EXCERPT_CHARS)}」`,
      )
    }
    lines.push('可引用记忆（evidenceMemoryIds / targetMemoryId 只能从这里取）：')
    for (const id of candidate.memoryIds) pushMemoryLine(id)
    const contextOnlyIds = (candidate.contextMemoryIds ?? []).filter(
      (id) => !candidate.memoryIds.includes(id),
    )
    if (contextOnlyIds.length > 0) {
      lines.push('仅上下文记忆（只用于理解来路，禁止写入 evidenceMemoryIds / targetMemoryId）：')
      for (const id of contextOnlyIds) pushMemoryLine(id)
    }
    const excerpts: string[] = []
    for (const sessionId of candidate.sourceSessionIds) {
      const excerpt = input.excerptBySession.get(sessionId) ?? ''
      if (excerpt.length > 0) excerpts.push(`- ${sessionId}：${excerpt}`)
    }
    if (excerpts.length > 0) {
      lines.push('证据摘录：')
      lines.push(...excerpts)
    }
  })
  lines.push('')
  lines.push('【只读底稿（仅用于 revision 建议；禁止越轨或直接改写）】')
  lines.push(`targetDoc=${input.targetDoc}｜${targetLabel}｜当前正文：`)
  lines.push(input.targetDocText.trim().length > 0 ? clipText(input.targetDocText, 1200) : '（当前为空）')
  lines.push('')
  lines.push('【已驳回墓碑（以下指纹对应的卡不要再提出）】')
  if (input.tombstones.length === 0) {
    lines.push('（无）')
  } else {
    for (const tombstone of input.tombstones.slice(0, 20)) {
      lines.push(`- ${tombstone.fingerprint}｜「${clipText(tombstone.title, 60)}」`)
    }
  }

  let user = lines.join('\n')
  if (user.length > MAX_DREAM_USER_CHARS) {
    user = `${user.slice(0, MAX_DREAM_USER_CHARS)}\n…（输入超限已截断）`
  }
  return { system, user }
}

export class DreamRunner {
  constructor(
    private readonly paths: VaultPaths,
    private readonly dreamStore: DreamStore,
    private readonly stage1Runner: DreamStage1Runner,
    private readonly memoryReader: Pick<MemoryStore, 'listMemories'>,
    private readonly folioReader: Pick<FolioStore, 'listSessions' | 'listTurns' | 'listEvidence'>,
    private readonly livingDocs: Pick<LivingDocStore, 'appendJournal' | 'readPortrait' | 'readUs'>,
  ) {}

  async run(input: DreamRunInput): Promise<DreamRunResult> {
    const track = input.track
    const now = input.now ?? new Date()
    const sealedSnippets = input.sealedSnippets ?? []
    const stage1 = await this.stage1Runner.run({
      track,
      now,
      ...(input.runId === undefined ? {} : { runId: input.runId }),
      ...(input.maxCandidates === undefined ? {} : { maxCandidates: input.maxCandidates }),
    })
    const warnings = [...stage1.warnings]
    const discarded: DreamRunDiscard[] = []

    if (stage1.status === 'no_candidates' || stage1.candidates.length === 0) {
      return {
        runId: stage1.runId,
        track,
        status: 'no_candidates',
        createdDreamIds: [],
        discarded: [],
        warnings,
        run: stage1.run,
      }
    }

    const [allMemories, sessions, tombstoneRead] = await Promise.all([
      this.memoryReader.listMemories(),
      this.folioReader.listSessions(),
      this.dreamStore.readTombstones(),
    ])
    const tombstones = tombstoneRead.entries
    const sessionById = new Map(sessions.map((session) => [session.id, session]))
    const allMemoryById = new Map(allMemories.map((memory) => [memory.id, memory]))
    const eligibleMemories = getDreamEligibleMemories({ track, memories: allMemories, sessions })
    const eligibleById = new Map(eligibleMemories.map((memory) => [memory.id, memory]))
    const graph = buildGardenGraph({ memories: eligibleMemories, now })
    const graphNodesById = new Map(graph.nodes.map((node) => [node.id, node]))
    const communityByMemoryId = new Map(graph.nodes.map((node) => [node.id, node.community]))

    const promptMemoryIds = new Set<string>()
    for (const candidate of stage1.candidates) {
      for (const id of candidate.memoryIds) promptMemoryIds.add(id)
      for (const id of candidate.contextMemoryIds ?? []) promptMemoryIds.add(id)
    }
    const promptMemoryIdList = [...promptMemoryIds].sort()
    const evidenceWhitelist = new Set<string>()
    for (const id of promptMemoryIdList) {
      if (eligibleById.has(id)) evidenceWhitelist.add(id)
    }

    // Read-only bounded evidence excerpts from raw-turns / evidence
    let remainingExcerptChars = MAX_EVIDENCE_EXCERPT_CHARS
    const excerptBySession = new Map<string, string>()
    for (const candidate of stage1.candidates) {
      for (const sessionId of candidate.sourceSessionIds) {
        if (excerptBySession.has(sessionId)) continue
        const session = sessionById.get(sessionId)
        if (session === undefined || session.track !== track || session.status === 'sealed') {
          excerptBySession.set(sessionId, '')
          continue
        }
        if (remainingExcerptChars <= 0) {
          excerptBySession.set(sessionId, '')
          continue
        }
        const [turns, evidence] = await Promise.all([
          this.folioReader.listTurns(sessionId),
          this.folioReader.listEvidence(sessionId),
        ])
        const pieces: string[] = []
        for (const turn of turns.filter((item) => !item.sealed && !item.synthetic).slice(-2)) {
          const excerpt = clipText(turn.userText.replace(/\s+/g, ' '), MAX_TURN_EXCERPT_CHARS)
          if (excerpt.length > 0) pieces.push(`第${String(turn.turn)}轮用户：${excerpt}`)
        }
        for (const item of evidence.slice(-2)) {
          const excerpt = clipText(item.userText.replace(/\s+/g, ' '), MAX_TURN_EXCERPT_CHARS)
          if (excerpt.length > 0) pieces.push(`证据第${String(item.turn)}轮：${excerpt}`)
        }
        let excerpt = pieces.join(' ｜ ')
        if (excerpt.length > remainingExcerptChars) excerpt = excerpt.slice(0, remainingExcerptChars)
        remainingExcerptChars -= excerpt.length
        excerptBySession.set(sessionId, excerpt)
      }
    }

    const targetDoc = expectedRevisionDocForTrack(track)
    const targetDocText =
      targetDoc === 'portrait'
        ? ((await this.livingDocs.readPortrait())?.body.trim() ?? '')
        : ((await this.livingDocs.readUs())?.season.trim() ?? '')
    const prompt = buildDreamPrompt({
      track,
      now,
      candidates: stage1.candidates,
      memoriesById: allMemoryById,
      graphNodesById,
      tombstones,
      excerptBySession,
      targetDoc,
      targetDocText,
    })

    const controller = new AbortController()
    const signal = input.signal ?? controller.signal
    let llmResp
    try {
      llmResp = await input.llm.completeText(
        {
          step: `dream-${track}`,
          system: prompt.system,
          user: prompt.user,
          maxOutputTokens: MAX_DREAM_OUTPUT_TOKENS,
          thinkingBudget: DREAM_THINKING_BUDGET,
        },
        signal,
      )
    } catch (error) {
      const message = `做梦模型调用失败：${errorMessage(error)}`
      return this.failRun(stage1, message, warnings, discarded, undefined, now)
    }

    const modelTag =
      llmResp.provider !== undefined && llmResp.model !== undefined
        ? `${llmResp.provider}/${llmResp.model}`
        : llmResp.model

    let parsedPayload: unknown
    try {
      parsedPayload = extractJsonObject<unknown>(llmResp.text)
    } catch (error) {
      const message = `模型输出不是合法 JSON：${errorMessage(error)}`
      warnings.push(message)
      discarded.push({ reason: '模型输出不是合法 JSON' })
      return this.failRun(stage1, message, warnings, discarded, modelTag, now)
    }
    const payloadRec = asRecord(parsedPayload)
    if (payloadRec === null || !Array.isArray(payloadRec['dreams'])) {
      const message = '模型输出顶层缺少 dreams 数组'
      warnings.push(message)
      discarded.push({ reason: '顶层 dreams 必须是数组' })
      return this.failRun(stage1, message, warnings, discarded, modelTag, now)
    }
    const rawDreams = payloadRec['dreams'] as readonly unknown[]

    const existingActive = await this.dreamStore.listDreams({ tracks: [track], status: 'active' })
    const activeFingerprints = new Set(existingActive.dreams.map((dream) => dreamRecordFingerprint(dream)))
    const threadCandidateMemoryIds = stage1.candidates
      .filter((candidate) => candidate.kind === 'thread')
      .map((candidate) => candidate.memoryIds)
    const validationContext: DreamValidationContext = {
      track,
      now,
      sealedSnippets,
      evidenceWhitelist,
      eligibleById,
      sessionById,
      communityByMemoryId,
      threadCandidateMemoryIds,
      tombstoneFingerprints: new Set(tombstones.map((entry) => entry.fingerprint)),
      activeFingerprints,
    }

    const accepted: AcceptedDream[] = []
    rawDreams.forEach((rawCard, index) => {
      const rec = asRecord(rawCard)
      const rawTitle = rec === null ? '' : readTrimmedString(rec, 'title')
      if (index >= MAX_DREAM_CARDS) {
        const reason = `第 ${String(index + 1)} 条超出单次 ${String(MAX_DREAM_CARDS)} 条上限`
        discarded.push({ ...(rawTitle.length > 0 ? { title: clipText(rawTitle, 60) } : {}), reason })
        warnings.push(`丢弃梦记${rawTitle.length > 0 ? `「${clipText(rawTitle, 60)}」` : ''}：${reason}`)
        return
      }
      const validation = validateRawCard(rawCard, validationContext)
      if (!validation.ok) {
        const cleanTitle = clipText(rawTitle, 60)
        discarded.push({ ...(cleanTitle.length > 0 ? { title: cleanTitle } : {}), reason: validation.reason })
        warnings.push(`丢弃梦记${cleanTitle.length > 0 ? `「${cleanTitle}」` : ''}：${validation.reason}`)
        return
      }
      accepted.push(validation.card)
    })

    const snapshot = await snapshotFiles([this.paths.journalFile(), this.paths.dreamRunFile(stage1.runId)])
    const createdPaths: string[] = []
    const createdDreamIds: string[] = []
    try {
      for (const card of accepted) {
        const created = await this.dreamStore.createDream({
          kind: card.kind,
          track,
          title: card.title,
          body: card.body,
          evidenceMemoryIds: card.evidenceMemoryIds,
          sourceSessionIds: card.sourceSessionIds,
          dreamRunId: stage1.runId,
          ...(card.expiresAt === undefined ? {} : { expiresAt: card.expiresAt }),
          ...(card.suggestedAction === undefined ? {} : { suggestedAction: card.suggestedAction }),
          ...(card.targetMemoryId === undefined ? {} : { targetMemoryId: card.targetMemoryId }),
          ...(card.targetDoc === undefined ? {} : { targetDoc: card.targetDoc }),
          ...(card.suggestedText === undefined ? {} : { suggestedText: card.suggestedText }),
          ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
          now,
        })
        createdPaths.push(created.filePath)
        createdDreamIds.push(created.id)
      }

      const finishedAt = new Date()
      const finalRun: DreamRunRecord = {
        ...stage1.run,
        status: 'completed',
        finishedAt: finishedAt.toISOString(),
        durationMs: Math.max(0, finishedAt.getTime() - Date.parse(stage1.run.startedAt)),
        createdDreamIds,
        discarded,
        warnings,
        ...(modelTag === undefined ? {} : { model: modelTag }),
      }
      await this.dreamStore.writeRun(finalRun)
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: stage1.runId,
        actor: 'model',
        reason: '做梦阶段 2：模型生成候选梦记',
        diffSummary: `run ${stage1.runId} 产出 ${String(createdDreamIds.length)} 张梦记，丢弃 ${String(discarded.length)} 条`,
        runType: 'dream',
        event: 'dream.run',
        track,
        meta: {
          runId: stage1.runId,
          status: 'completed',
          candidateCount: stage1.candidates.length,
          produced: createdDreamIds.length,
          discarded: discarded.length,
          createdDreamIds,
        },
        now,
      })
      return {
        runId: stage1.runId,
        track,
        status: 'completed',
        createdDreamIds,
        discarded,
        warnings,
        run: finalRun,
      }
    } catch (error) {
      for (const filePath of createdPaths) {
        try {
          await unlink(filePath)
        } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') {
            // Best-effort cleanup; still restore the rest below.
          }
        }
      }
      await restoreFileSnapshot(snapshot)
      const message = `做梦提交失败，已完整回滚：${errorMessage(error)}`
      return this.failRun(stage1, message, warnings, discarded, modelTag, now)
    }
  }

  private async failRun(
    stage1: DreamStage1Result,
    message: string,
    warnings: readonly string[],
    discarded: readonly DreamRunDiscard[],
    modelTag: string | undefined,
    now: Date,
  ): Promise<never> {
    const finishedAt = new Date()
    const failedRun: DreamRunRecord = {
      ...stage1.run,
      status: 'failed',
      finishedAt: finishedAt.toISOString(),
      durationMs: Math.max(0, finishedAt.getTime() - Date.parse(stage1.run.startedAt)),
      createdDreamIds: [],
      discarded: [...discarded],
      warnings: [...warnings],
      error: message,
      ...(modelTag === undefined ? {} : { model: modelTag }),
    }
    try {
      await this.dreamStore.writeRun(failedRun)
      await this.livingDocs.appendJournal({
        target: 'dream',
        targetId: stage1.runId,
        actor: 'system',
        reason: '做梦运行失败',
        diffSummary: `run ${stage1.runId} 失败：${clipText(message, 120)}`,
        runType: 'dream',
        event: 'dream.run',
        track: stage1.track,
        meta: {
          runId: stage1.runId,
          status: 'failed',
          candidateCount: stage1.candidates.length,
          produced: 0,
          discarded: discarded.length,
        },
        now,
      })
    } catch {
      // Failure already recorded in thrown error; do not mask it with journal errors.
    }
    throw new DreamRunError(message, stage1.runId)
  }
}
