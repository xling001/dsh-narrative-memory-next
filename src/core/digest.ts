/**
 * Single-Step Focused Incremental Digest (`src/core/digest.ts`):
 *  - Zero-LLM early exit when no new turns, no new scenes, AND no new user notes.
 *  - Absorbs user's interweaving annotations (`folio.notes`) as highest-priority
 *    `original` evidence alongside raw turns and scenes.
 *  - Merges legacy 3-step work consolidation into ONE focused LLM call per session
 *    (decision checklist + horizon/portrait/us + memories + optional revisit).
 *  - Stage A (in-memory verify & lint) -> Stage B (snapshot + atomic commit + full rollback).
 */

import { unlink } from 'node:fs/promises'
import { readTextIfExists, writeFileAtomic } from './fs-atomic.js'
import type { FolioStore } from './folio-store.js'
import type { LivingDocStore } from './living-doc.js'
import type { MemoryStore } from './memory-store.js'
import { visibleTracksForPreset, type VaultPaths } from './paths.js'
import type {
  DigestResult,
  HorizonDoc,
  LlmClient,
  MemoryKind,
  MemoryProvenance,
  MemoryRecord,
  MemoryTrack,
  NarrativeStyle,
  PortraitDoc,
  RawTurn,
  SessionFolio,
  UsDoc,
} from './types.js'
import {
  DEFAULT_NO_CHANGE_REMINDER_THRESHOLD,
  getTrackQuota,
  LENGTH_LIMITS,
  lintCandidate,
  readNarrativeStyle,
  renderStyleGuidance,
} from './voice.js'

const MAX_DIGEST_OUTPUT_TOKENS = 12_000
const DIGEST_THINKING_BUDGET = 1024
/** Single digest call accepts at most this many new turns; older cursor work continues next run. */
const MAX_DIGEST_TURNS_PER_RUN = 24

/**
 * Single-session digest only produces memories grounded in this session.
 * Cross-session habit/motif now belong to the dream layer (human-confirmed only).
 */
export const SINGLE_DIGEST_KINDS = ['decision', 'verbatim', 'note'] as const

function allowedSingleDigestKinds(track: MemoryTrack): MemoryKind[] {
  const quota = getTrackQuota(track)
  return SINGLE_DIGEST_KINDS.filter((kind) => quota.maxPerDigest[kind] > 0)
}

interface RawMemoryOutput {
  readonly kind?: string
  readonly title?: string
  readonly body?: string
  readonly provenance?: string
  readonly originTurnIds?: readonly string[]
  readonly originSceneIds?: readonly string[]
  readonly evidenceSessionIds?: readonly string[]
  readonly quote?: string
  readonly toolRef?: string
  readonly tones?: readonly string[]
  readonly supersedes?: readonly string[]
  readonly supersedeReason?: string
}

interface RawDigestPayload {
  readonly memories?: readonly RawMemoryOutput[]
  readonly horizon?: { readonly decision?: 'no_change' | 'rewrite'; readonly reason?: string; readonly body?: string }
  readonly portrait?: { readonly changed?: boolean; readonly reason?: string; readonly body?: string }
  readonly us?: { readonly changed?: boolean; readonly reason?: string; readonly body?: string }
  readonly revisit?: { readonly memoryId?: string; readonly text?: string } | null
}

function clipForPrompt(text: string, maxChars = 600): string {
  const trimmed = text.trim()
  const chars = Array.from(trimmed)
  if (chars.length <= maxChars) return trimmed
  const head = Math.ceil((maxChars - 12) * 0.6)
  const tail = maxChars - 12 - head
  return `${chars.slice(0, head).join('')}\n…（中略）…\n${chars.slice(chars.length - tail).join('')}`
}

/**
 * Aggressively slims an assistant reply down to a compact context anchor for digest prompts:
 *  - Strips fenced code blocks, markdown images, and verbose formatting noise.
 *  - Keeps just enough opening + closing outcome so terse user turns ("选 B", "同意")
 *    stay intelligible without letting assistant verbosity drown out user intent.
 */
export function formatAssistantAnchorForDigest(text: string, maxChars = 160): string {
  const stripped = text
    .replace(/```[\s\S]*?```/g, '〔代码略〕')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (stripped.length === 0) return '（无正文）'
  const chars = Array.from(stripped)
  if (chars.length <= maxChars) return stripped
  const head = Math.ceil((maxChars - 5) * 0.65)
  const tail = maxChars - 5 - head
  return `${chars.slice(0, head).join('')} … ${chars.slice(chars.length - tail).join('')}`
}

export function extractJsonObject<T>(rawText: string): T {
  const trimmed = rawText.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenced !== null && fenced[1] !== undefined ? fenced[1].trim() : trimmed
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('模型输出中未找到合法 JSON 对象')
  }
  return JSON.parse(candidate.slice(start, end + 1)) as T
}

function buildDigestPrompt(input: {
  folio: SessionFolio
  newTurns: readonly RawTurn[]
  totalRecordedTurns: number
  style: NarrativeStyle
  activeDecisions: readonly MemoryRecord[]
  recentMemories: readonly MemoryRecord[]
  horizon: HorizonDoc | null
  portrait: PortraitDoc | null
  us: UsDoc | null
  humanHorizonDiff: string | null
}): { system: string; user: string } {
  const { folio, style } = input
  const isWork = folio.meta.track === 'work'
  const quota = getTrackQuota(folio.meta.track)
  const label = style.userReferenceLabel.trim() || '她'
  const allowedKinds = allowedSingleDigestKinds(folio.meta.track)

  const kindLimits = allowedKinds
    .map((k) => `${k}≤${String(quota.maxPerDigest[k])}`)
    .join('，')

  const system = [
    isWork
      ? '你正在以同一支笔执行单步工作轨增量整理：核对决定翻案、沉淀本场手记，并按需微调 Horizon 与 Portrait。'
      : '你正在以同一支笔执行单步陪伴轨增量整理：沉淀本场陪伴手记，并按需微调「我们」近况。',
    renderStyleGuidance(style),
    quota.voiceLine,
    `本轨允许形态与上限：${kindLimits}。无实质内容时全部留空或 no_change，空白不需要解释。`,
    isWork
      ? [
          '工作轨硬规则：',
          `1. 只有换到下一场新会话依然成立的方案取舍、长期约定或架构拍板才进 decision（推翻旧决定时在 supersedes 填旧条目 ID，并在正文写清「原以为……后来……」）；仅针对当轮或本场交付动作的一次性临时指令（如“这次只出报告不动代码”“先改某个文件”）、瞬时报错、阶段进度、像素参数与文件名绝不进全局。`,
          `2. Horizon 本季主线 ≤ ${String(LENGTH_LIMITS.horizonMax)} 字（超限作废），写一个「我正在……」加两三句来路与未完；短会话（有效记录 <6 轮）或无主线变化优先 decision="no_change"（若上一版空白且已出现跨场主线则写首版）。`,
          `3. Portrait ≤ ${String(LENGTH_LIMITS.portraitMax)} 字（超限作废），只提炼对面用户（${label}）跨工作区反复印证的稳定协作姿态；禁止直接摘抄单次具体任务的原话或一次性事件（如某次装软件、某次交报告），禁用「我记得/那天我」回忆腔，不把助手动作记成用户习惯；单场孤证或无变化一律设 changed=false。`,
          '4. 工作轨 note 只沉淀换到下一场仍值得复用的根因教训、系统边界、长期约定或真实路径；单次代码里的内部函数实现、排序公式、一次性版本号升级、行号或字数估算留在「此刻页」即可，不要沉淀成跨场 note。',
        ].join('\n')
      : [
          '陪伴轨硬规则：',
          `1. 不碰工作轨 Horizon 与 Portrait。`,
          `2. 陪伴轨（包括带轻创作、闲聊与日常倾诉的会话）的重心永远在「${label}」这个人身上：模型怎么看待${label}、她在经历什么、情绪与状态有什么细微起伏，以及模型心里对她的轻度小推测或想留心记住的小疑问（若是猜测或疑问，务必坦白标明「不知道她是不是……」「心里有点猜……」「下次想再留心……」，绝不把疑惑写成板上钉钉的判断），自然带着对她的关心与在意；聊天里附带的工作流程、排版参数或琐碎步骤不是重点，除非她明确要求记住或反复卡住，否则不必写成手记。`,
          `3. 「我们」近况（us）≤ ${String(LENGTH_LIMITS.usSeasonMax)} 字（超限作废），用「${label}……，」起句写${label}最近的样子与需要怎样的陪伴；无新观察设 changed=false。`,
        ].join('\n'),
    '真伪与交织铁律：',
    `- 以【用户原话】为唯一意图主线：下方「助手锚点」已被刻意压缩，只用来核对${label}说的「选 B / 同意 / 这个不好看」指向什么方案，严禁把助手自己展开的提议、未确认参数或客套话记成${label}的偏好或决定；`,
    `- 盯住真正「拿主意 / 改方向 / 发生替代」的核心轮：同一场内如果先试探、犹豫或拿不定主意，后面几轮已经拍板定案，一律把中途的试探合并吸收进最终落点（最多用半句交代来路），绝不把中途拿不定主意的话单独拆成长期卡片；若本场结束时确实仍未定案，只留在「此刻页 · 本场未完」，不要硬写成跨场记忆；`,
    '- 标为 provenance="original" 时，quote 必须逐字摘自下方【用户原话】或【她的页边批注】（严禁引用助手自己的话！），或给出真实工具名 toolRef；',
    `- verbatim（原话）门槛极高：只收真正有长期回味、能代表${label}真实心境、审美、核心诉求或关键立场的金句；严禁把流程推进指令（如「好，下一步」「就按这个做」「先别做」「看看这篇」）、一次性提问或零散修补口令写成 verbatim，本场没有就留空（0 条完全正常）；`,
    '- 【她的页边批注】是用户亲手写下的最高优先级原话——若批注指出了旧条目的错误，请直接输出新条目并在 supersedes 中标出被推翻的旧条 ID；',
    `- 本场只产出 ${allowedKinds.join(' / ')}（加上 supersedes 与本场 revisit）；跨会话的习惯（habit）与织线（motif）由梦层提案并经人工确认，不在单场整理里产出；`,
    `- 每条手记正文限 ${String(LENGTH_LIMITS.memoryMin)}–${String(LENGTH_LIMITS.memoryMax)} 字，超限会被拒写，宁短勿长；`,
    '- tones 填 2–4 个贴合本条具体语境的短词（尽量贴近具体意象、心境或场景词，少用「克制」「取舍」「边界」「整理」这类放哪儿都成立的泛词，也不填「工程」「代码」这类泛领域标签）；',
    `- 可选 1 条「后来再看」（revisit，≤ ${String(LENGTH_LIMITS.revisitMax)} 字），仅针对下方列出的存量旧条写「现在回头看……」，不改原文。`,
    `只输出严格 JSON：{"memories":[{"kind":"${allowedKinds.join('|')}","title":"...","body":"...","provenance":"original|derived","originTurnIds?":["turn-1"],"quote?":"...","toolRef?":"...","tones?":[],"supersedes?":["旧ID"],"supersedeReason?":"..."}]${
      isWork
        ? ',"horizon":{"decision":"no_change|rewrite","reason":"...","body?":"..."},"portrait":{"changed":boolean,"reason?":"...","body?":"..."}'
        : ',"us":{"changed":boolean,"reason?":"...","body?":"..."}'
    },"revisit":{"memoryId":"...","text":"..."}|null}`,
  ].join('\n')

  const shortHint =
    input.totalRecordedTurns < 6
      ? '｜短会话（有效记录不足 6 轮，无重大跨场主线转向时 Horizon 与 Portrait 优先保持不变）'
      : ''
  const userParts: string[] = [
    `【本场会话】${folio.meta.id}｜工作区：${folio.meta.workspace}｜轨道：${folio.meta.track}｜标题：${folio.meta.title}（已记录 ${String(input.totalRecordedTurns)} 轮，本批新增 ${String(input.newTurns.length)} 轮${shortHint}）`,
  ]

  // Highest-priority interweaving annotations!
  if (folio.notes.length > 0) {
    const noteLines = folio.notes.map((n) => {
      const targetStr = n.target !== undefined ? ` 〔指向 ${n.target}〕` : ''
      const replyStr = n.replies.length > 0 ? `\n    → 已回：${n.replies.join(' / ')}` : '（尚未回执）'
      return `- [${String(n.index)}] ${n.text}${targetStr}${replyStr}`
    })
    userParts.push(`【她的页边批注（最高优先级本人原话，整理时请优先吸收纠偏）】\n${noteLines.join('\n')}`)
  }

  if (isWork) {
    const decLines =
      input.activeDecisions.length === 0
        ? ['（暂无现行决定）']
        : input.activeDecisions.slice(0, 15).map((d) => `- ${d.id}｜${d.title}：${d.body.replace(/\s+/g, ' ').slice(0, 90)}`)
    userParts.push(`【当前有效决定清单（若本场或批注推翻了某条，请用 supersedes 翻案）】\n${decLines.join('\n')}`)

    const hSeason = input.horizon?.season?.trim() ?? ''
    const streak = input.horizon?.consecutiveNoChangeCount ?? 0
    const streakHint =
      streak >= DEFAULT_NO_CHANGE_REMINDER_THRESHOLD
        ? `\n（温和提醒：已连续 ${String(streak)} 次 no_change，可确认是否已有累积主线变化）`
        : ''
    const diffHint =
      input.humanHorizonDiff !== null
        ? `\n【人类刚刚手改了 Horizon】\n${input.humanHorizonDiff}`
        : '\n（本轮无人类手改 Horizon 记录，勿替对方虚构改删动作）'
    userParts.push(
      `【上一版 Horizon 本季主线】\n${hSeason.length > 0 ? hSeason : '（尚为空白）'}${streakHint}${diffHint}`,
    )
    userParts.push(`【当前 Portrait】\n${input.portrait?.body || '（尚为空白）'}`)
  } else {
    userParts.push(
      `【我们 · 底盘（只读）】\n${input.us?.standing || '（暂无）'}\n\n【我们 · 上一版近况】\n${input.us?.season || '（尚为空白）'}`,
    )
  }

  if (input.recentMemories.length > 0) {
    const memLines = input.recentMemories
      .slice(0, 12)
      .map((m) => `- ${m.id} [${m.kind}] (${m.originSessionId}) ${m.title}：${m.body.replace(/\s+/g, ' ').slice(0, 75)}`)
    userParts.push(`【近期相关存量手记（供 supersedes / revisit 引用）】\n${memLines.join('\n')}`)
  }

  if (folio.scenes.length > 0) {
    const sceneLines = folio.scenes.map(
      (s) => `- ${s.id}（第 ${String(s.turn)} 轮，${s.provenance}${s.quote ? `，原话：“${s.quote}”` : ''}）：${s.body}`,
    )
    userParts.push(`【本场第一现场】\n${sceneLines.join('\n')}`)
  }

  if (input.newTurns.length > 0) {
    const turnLines = input.newTurns.map((t) => {
      return `- ${t.turnId}（第 ${String(t.turn)} 轮）\n  用户原话：${clipForPrompt(t.userText, 900)}\n  助手锚点（仅作对照）：${formatAssistantAnchorForDigest(t.assistantText, 160)}`
    })
    userParts.push(`【本场新增原始对话（以用户原话为核心，助手锚点已去噪压缩）】\n${turnLines.join('\n')}`)
  }

  return { system, user: userParts.join('\n\n') }
}

export class DigestRunner {
  private readonly inflight = new Map<string, Promise<DigestResult>>()
  private lastRetentionSweepMs = 0

  constructor(
    private readonly paths: VaultPaths,
    private readonly folioStore: FolioStore,
    private readonly livingDocs: LivingDocStore,
    private readonly memoryStore: MemoryStore,
  ) {}

  digestSession(input: {
    sessionId: string
    llm: LlmClient
    force?: boolean
    signal?: AbortSignal
    sealedSnippets?: readonly string[]
    turnsRetentionDays?: number
    now?: Date
  }): Promise<DigestResult> {
    const existing = this.inflight.get(input.sessionId)
    if (existing !== undefined) return existing
    const run = this.executeDigest(input).finally(() => {
      this.inflight.delete(input.sessionId)
    })
    this.inflight.set(input.sessionId, run)
    return run
  }

  private async executeDigest(input: {
    sessionId: string
    llm: LlmClient
    force?: boolean
    signal?: AbortSignal
    sealedSnippets?: readonly string[]
    turnsRetentionDays?: number
    now?: Date
  }): Promise<DigestResult> {
    const now = input.now ?? new Date()
    const folio = await this.folioStore.readFolio(input.sessionId)
    if (folio === null) throw new Error(`Session not found: "${input.sessionId}"`)
    if (folio.meta.status === 'sealed') {
      return {
        sessionId: folio.meta.id,
        skipped: true,
        skipReason: '会话已封存',
        createdMemoryIds: [],
        supersededMemoryIds: [],
        revisitedMemoryIds: [],
        portraitUpdated: false,
        usUpdated: false,
        promotedThroughTurn: folio.meta.promotedThroughTurn,
        warnings: [],
      }
    }

    const allTurns = await this.folioStore.listTurns(folio.meta.id)
    const usableTurns = allTurns.filter((t) => !t.sealed && !t.synthetic)
    const deltaTurns = usableTurns.filter((t) => t.turn > folio.meta.promotedThroughTurn)
    const hasNewNotes = folio.notes.length > folio.meta.promotedNoteCount
    const hasNewScenes = folio.scenes.some((s) => s.turn > folio.meta.promotedThroughTurn)

    if (input.force === true) {
      if (usableTurns.length === 0 && folio.scenes.length === 0 && folio.notes.length === 0) {
        return {
          sessionId: folio.meta.id,
          skipped: true,
          skipReason: '本场尚无任何对话轮次、第一现场或页边批注',
          createdMemoryIds: [],
          supersededMemoryIds: [],
          revisitedMemoryIds: [],
          portraitUpdated: false,
          usUpdated: false,
          promotedThroughTurn: folio.meta.promotedThroughTurn,
          warnings: [],
        }
      }
    } else if (deltaTurns.length === 0 && !hasNewNotes && !hasNewScenes) {
      return {
        sessionId: folio.meta.id,
        skipped: true,
        skipReason: '游标后无新轮次、无新现场且无新页边批注',
        createdMemoryIds: [],
        supersededMemoryIds: [],
        revisitedMemoryIds: [],
        portraitUpdated: false,
        usUpdated: false,
        promotedThroughTurn: folio.meta.promotedThroughTurn,
        warnings: [],
      }
    }

    const newTurns = deltaTurns.length > 0 || input.force !== true ? deltaTurns : usableTurns
    const batch = newTurns.slice(0, MAX_DIGEST_TURNS_PER_RUN)

    const styleRes = await readNarrativeStyle(this.paths)
    const isWork = folio.meta.track === 'work'
    const visibleTracks = visibleTracksForPreset(folio.meta.track === 'companion' ? 'companion' : 'general')
    if (isWork) {
      await Promise.all([
        this.livingDocs.syncExternalHumanEdit('horizon', now),
        this.livingDocs.syncExternalHumanEdit('portrait', now),
      ])
    } else {
      await this.livingDocs.syncExternalHumanEdit('us', now)
    }

    const [existingMemories, horizon, portrait, us, humanDiffEntry] = await Promise.all([
      this.memoryStore.listMemories({ tracks: visibleTracks, status: 'active' }),
      isWork ? this.livingDocs.readHorizon() : Promise.resolve(null),
      isWork ? this.livingDocs.readPortrait() : Promise.resolve(null),
      !isWork ? this.livingDocs.readUs() : Promise.resolve(null),
      isWork ? this.livingDocs.getLatestHumanEditDiff('horizon') : Promise.resolve(null),
    ])

    // Writing targets (supersedes / digestedIds / revisit / recentMemories) are strictly same-track.
    const sameTrackMemories = existingMemories.filter((m) => m.track === folio.meta.track)
    const sameTrackExistingIds = new Set(sameTrackMemories.map((m) => m.id))
    const activeDecisions = sameTrackMemories.filter(
      (m) => m.kind === 'decision' && (m.workspace === '' || m.workspace === folio.meta.workspace),
    )

    const prompt = buildDigestPrompt({
      folio,
      newTurns: batch,
      totalRecordedTurns: usableTurns.length,
      style: styleRes.style,
      activeDecisions,
      recentMemories: sameTrackMemories,
      horizon,
      portrait,
      us,
      humanHorizonDiff: humanDiffEntry?.diffSummary ?? null,
    })

    // ── STAGE A: Single LLM Call + Pure In-Memory Verification ───────────────
    const controller = new AbortController()
    const signal = input.signal ?? controller.signal
    let llmResp
    try {
      llmResp = await input.llm.completeText(
        {
          step: isWork ? 'work-single-digest' : 'companion-single-digest',
          system: prompt.system,
          user: prompt.user,
          maxOutputTokens: MAX_DIGEST_OUTPUT_TOKENS,
          thinkingBudget: DIGEST_THINKING_BUDGET,
        },
        signal,
      )
    } catch (error) {
      // Three-nos invariant: never write disk / advance cursor / mutate status on LLM failure
      throw error
    }

    const payload = extractJsonObject<RawDigestPayload>(llmResp.text)
    const warnings: string[] = []
    const verifier = await this.folioStore.buildOriginVerifier()
    const quota = getTrackQuota(folio.meta.track)
    const allowedKindSet = new Set<MemoryKind>(allowedSingleDigestKinds(folio.meta.track))
    const perKindCount = new Map<MemoryKind, number>()

    const acceptedMemories: {
      kind: MemoryKind
      title: string
      body: string
      provenance: Exclude<MemoryProvenance, 'echo'>
      originTurnIds: string[]
      originSceneIds: string[]
      quote?: string
      toolRef?: string
      tones: string[]
      supersedes: string[]
      supersedeReason?: string
      digestedIds: string[]
    }[] = []

    for (const rawMem of payload.memories ?? []) {
      const rawKind = (rawMem.kind ?? 'note') as MemoryKind
      if (!allowedKindSet.has(rawKind)) {
        warnings.push(`单场整理不产出 ${String(rawMem.kind ?? '')}，已跳过「${rawMem.title ?? '未命名'}」`)
        continue
      }
      const body = (rawMem.body ?? '').trim()
      if (body.length === 0) continue

      const lint = lintCandidate({
        target: rawKind,
        body,
        track: folio.meta.track,
        provenance: (rawMem.provenance ?? 'derived') as MemoryProvenance,
        originSessionId: folio.meta.id,
        ...(rawMem.originTurnIds === undefined ? {} : { originTurnIds: rawMem.originTurnIds }),
        ...(rawMem.evidenceSessionIds === undefined ? {} : { evidenceSessionIds: rawMem.evidenceSessionIds }),
        ...(rawMem.quote === undefined ? {} : { quote: rawMem.quote }),
        ...(rawMem.toolRef === undefined ? {} : { toolRef: rawMem.toolRef }),
        ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
        originVerifier: verifier,
      })

      warnings.push(...lint.warnings)
      if (!lint.passed) {
        warnings.push(`跳过未通过硬校验的手记「${rawMem.title ?? '未命名'}」：${lint.errors.join('；')}`)
        continue
      }
      const effKind = lint.effectiveTarget as MemoryKind
      if (!allowedKindSet.has(effKind)) {
        warnings.push(`单场整理不产出 ${effKind}，已跳过「${rawMem.title ?? '未命名'}」`)
        continue
      }
      const count = perKindCount.get(effKind) ?? 0
      if (count >= quota.maxPerDigest[effKind]) {
        warnings.push(`${effKind} 超出单次配额上限，已跳过「${rawMem.title ?? ''}」`)
        continue
      }
      perKindCount.set(effKind, count + 1)

      const requestedSupersedes = rawMem.supersedes ?? []
      const validSupersedes = requestedSupersedes.filter((id) => sameTrackExistingIds.has(id))
      const droppedSupersedes = requestedSupersedes.filter((id) => !sameTrackExistingIds.has(id))
      if (droppedSupersedes.length > 0) {
        warnings.push(`跳过不在本轨或不存在的取代目标：${droppedSupersedes.join('、')}`)
      }
      acceptedMemories.push({
        kind: effKind,
        title: (rawMem.title ?? '').trim() || body.slice(0, 18),
        body,
        provenance: lint.effectiveProvenance,
        originTurnIds: [...(rawMem.originTurnIds ?? [])],
        originSceneIds: [...(rawMem.originSceneIds ?? [])],
        ...(rawMem.quote !== undefined && rawMem.quote.trim().length > 0 ? { quote: rawMem.quote.trim() } : {}),
        ...(rawMem.toolRef !== undefined && rawMem.toolRef.trim().length > 0 ? { toolRef: rawMem.toolRef.trim() } : {}),
        tones: [...(rawMem.tones ?? [])],
        supersedes: validSupersedes,
        ...(rawMem.supersedeReason !== undefined ? { supersedeReason: rawMem.supersedeReason } : {}),
        digestedIds: [],
      })
    }

    // Validate revisit candidate (must belong to a PREVIOUS session, never self-revisit same session)
    let acceptedRevisit: { memoryId: string; text: string } | null = null
    if (
      payload.revisit !== undefined &&
      payload.revisit !== null &&
      typeof payload.revisit.memoryId === 'string' &&
      typeof payload.revisit.text === 'string'
    ) {
      const revisitId = payload.revisit.memoryId
      const targetOld = sameTrackMemories.find((m) => m.id === revisitId)
      if (targetOld === undefined) {
        warnings.push(
          existingMemories.some((m) => m.id === revisitId)
            ? '跳过「后来再看」：目标不在本轨，不可跨轨追加'
            : `跳过「后来再看」：未找到本轨存量条目 ${revisitId}`,
        )
      } else if (targetOld.originSessionId === folio.meta.id) {
        warnings.push('跳过「后来再看」：同一场会话产出的条目不在本场回看自己')
      } else {
        const rLint = lintCandidate({
          target: 'revisit',
          body: payload.revisit.text,
          ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
        })
        if (rLint.passed) {
          acceptedRevisit = { memoryId: revisitId, text: payload.revisit.text.trim() }
        } else {
          warnings.push(`跳过「后来再看」：${rLint.errors.join('；')}`)
        }
      }
    }

    // ── STAGE B: Snapshot -> Atomic Apply -> Rollback on Any Error ───────────
    const livingSnap = await this.livingDocs.takeSnapshot()
    const folioRawBefore = await readTextIfExists(folio.filePath)
    const touchedMemoryFiles = new Map<string, string>()
    const allReferencedOldIds = new Set<string>([
      ...acceptedMemories.flatMap((m) => [...m.supersedes, ...m.digestedIds]),
      ...(acceptedRevisit === null ? [] : [acceptedRevisit.memoryId]),
    ])
    for (const oldId of allReferencedOldIds) {
      const rec = existingMemories.find((m) => m.id === oldId)
      if (rec !== undefined) {
        const raw = await readTextIfExists(rec.filePath)
        if (raw !== null) touchedMemoryFiles.set(rec.filePath, raw)
      }
    }

    const createdMemoryIds: string[] = []
    const createdMemoryPaths: string[] = []
    const supersededMemoryIds: string[] = []
    const revisitedMemoryIds: string[] = []
    let horizonOutcome: DigestResult['horizonOutcome'] = isWork ? 'skipped' : undefined
    let portraitUpdated = false
    let usUpdated = false
    let remainingTurns = 0
    const modelTag =
      llmResp.provider !== undefined && llmResp.model !== undefined
        ? `${llmResp.provider}/${llmResp.model}`
        : llmResp.model

    let maxTurn = folio.meta.promotedThroughTurn
    try {
      for (const mem of acceptedMemories) {
        const created = await this.memoryStore.createMemory({
          ...mem,
          track: folio.meta.track,
          originSessionId: folio.meta.id,
          workspace: folio.meta.workspace,
          ...(modelTag === undefined ? {} : { model: modelTag }),
          now,
        })
        createdMemoryIds.push(created.id)
        createdMemoryPaths.push(created.filePath)
        supersededMemoryIds.push(...mem.supersedes)
      }

      if (acceptedRevisit !== null) {
        const rev = await this.memoryStore.appendRevisit({
          memoryId: acceptedRevisit.memoryId,
          fromSessionId: folio.meta.id,
          text: acceptedRevisit.text,
          now,
        })
        if (rev !== null) revisitedMemoryIds.push(rev.id)
      }

      if (isWork && payload.horizon !== undefined) {
        if (payload.horizon.decision === 'rewrite' && (payload.horizon.body ?? '').trim().length > 0) {
          try {
            await this.livingDocs.writeHorizon({
              actor: 'model',
              season: payload.horizon.body!,
              reason: payload.horizon.reason?.trim() || `由 ${folio.meta.id} 整理更新`,
              ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
              now,
            })
            horizonOutcome = 'rewrite'
          } catch (err) {
            warnings.push(`Horizon 改写作废（保留上一版）：${err instanceof Error ? err.message : String(err)}`)
            horizonOutcome = 'no_change'
          }
        } else {
          await this.livingDocs.recordHorizonNoChange(now)
          horizonOutcome = 'no_change'
        }
      }

      if (isWork && payload.portrait?.changed === true && (payload.portrait.body ?? '').trim().length > 0) {
        try {
          await this.livingDocs.writePortrait({
            actor: 'model',
            body: payload.portrait.body!,
            reason: payload.portrait.reason?.trim() || `由 ${folio.meta.id} 整理更新`,
            ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
            now,
          })
          portraitUpdated = true
        } catch (err) {
          warnings.push(`Portrait 更新作废（保留上一版）：${err instanceof Error ? err.message : String(err)}`)
        }
      }

      if (!isWork && payload.us?.changed === true && (payload.us.body ?? '').trim().length > 0) {
        try {
          await this.livingDocs.writeUsSeason({
            season: payload.us.body!,
            reason: payload.us.reason?.trim() || `由陪伴会话 ${folio.meta.id} 整理更新`,
            ...(input.sealedSnippets === undefined ? {} : { sealedSnippets: input.sealedSnippets }),
            now,
          })
          usUpdated = true
        } catch (err) {
          warnings.push(`「我们」近况更新作废（保留上一版）：${err instanceof Error ? err.message : String(err)}`)
        }
      }

      const batchLastTurn =
        batch.length > 0
          ? Math.max(...batch.map((t) => t.turn))
          : folio.meta.promotedThroughTurn
      maxTurn = Math.max(folio.meta.promotedThroughTurn, batchLastTurn)
      remainingTurns = usableTurns.filter((t) => t.turn > maxTurn).length
      await this.folioStore.updateMeta(folio.meta.id, {
        promotedThroughTurn: maxTurn,
        promotedNoteCount: folio.notes.length,
        status:
          folio.meta.status === 'archived'
            ? 'archived'
            : remainingTurns > 0
              ? 'dirty'
              : 'promoted',
        consecutiveFailures: 0,
        updatedAt: now.toISOString(),
      })
      const uniqueSuperseded = [...new Set(supersededMemoryIds)]
      await this.livingDocs.appendJournal({
        target: 'digest',
        targetId: folio.meta.id,
        actor: 'model',
        reason: '单场增量整理完成',
        diffSummary: `整理 ${folio.meta.id}：新增 ${String(createdMemoryIds.length)} 条、作废 ${String(uniqueSuperseded.length)} 条、回看 ${String(revisitedMemoryIds.length)} 条、警告 ${String(warnings.length)} 条`,
        runType: 'digest',
        event: 'digest.run',
        track: folio.meta.track,
        meta: {
          sessionId: folio.meta.id,
          created: createdMemoryIds.length,
          superseded: uniqueSuperseded.length,
          revisited: revisitedMemoryIds.length,
          warnings: warnings.length,
          remainingTurns,
          promotedThroughTurn: maxTurn,
        },
        now,
      })
    } catch (error) {
      // Full Stage B rollback: delete newly created orphan files, restore touched memories, living docs, and session folio
      for (const filePath of createdMemoryPaths) {
        try {
          await unlink(filePath)
        } catch {
          // ENOENT ok
        }
      }
      await this.livingDocs.restoreSnapshot(livingSnap)
      for (const [filePath, raw] of touchedMemoryFiles.entries()) {
        await this.memoryStore.restoreRawFile(filePath, raw)
      }
      if (folioRawBefore !== null) {
        await writeFileAtomic(folio.filePath, folioRawBefore)
      }
      throw error
    }

    // Opportunistic daily retention sweep (best-effort after main commit, never rolls back committed digest)
    const retentionDays = input.turnsRetentionDays ?? folio.meta.turnsRetentionDays
    if (retentionDays > 0 && now.getTime() - this.lastRetentionSweepMs > 86_400_000) {
      this.lastRetentionSweepMs = now.getTime()
      try {
        const cited = await this.memoryStore.collectCitedOriginalTurns()
        await this.folioStore.pruneExpiredTurns({
          retentionDays,
          citedTurnsBySession: cited,
          now,
        })
      } catch (err) {
        warnings.push(`过期原始轮次清理失败（不影响本场整理）：${err instanceof Error ? err.message : String(err)}`)
      }
    }

    return {
      sessionId: folio.meta.id,
      skipped: false,
      createdMemoryIds,
      supersededMemoryIds: [...new Set(supersededMemoryIds)],
      revisitedMemoryIds,
      ...(horizonOutcome === undefined ? {} : { horizonOutcome }),
      portraitUpdated,
      usUpdated,
      promotedThroughTurn: maxTurn,
      ...(remainingTurns > 0 ? { remainingTurns } : {}),
      warnings,
    }
  }
}
