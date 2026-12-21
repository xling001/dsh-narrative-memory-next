/**
 * One-Pen Linguistic Constitution, Narrative Style I/O (with corruption lock),
 * and Zero-LLM Deterministic Verification (`src/core/voice.ts`).
 *
 * Rules:
 *  - Every length limit lives ONLY in `LENGTH_LIMITS` here; prompts read from it.
 *  - Checks verify truth & bounds (user quote match, sealed leak, standing length)
 *    and NEVER police literary punctuation or emotional fracture.
 */

import { copyFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { readTextIfExists, writeJsonAtomic } from './fs-atomic.js'
import { formatTimestampCompact, trackForPreset, type VaultPaths } from './paths.js'
import type {
  ContrastExample,
  MemoryKind,
  MemoryProvenance,
  MemoryTrack,
  NarrativeStyle,
  ScenePreset,
  StyleReadResult,
  TrackQuota,
} from './types.js'

/** Single source of truth for all length limits across prompts and hard gates. */
export const LENGTH_LIMITS = {
  pageNowMax: 400,
  pageFactsMax: 400,
  pageOpenMax: 240,
  climateMax: 250,
  horizonMax: 300,
  portraitMax: 300,
  usSeasonMax: 120,
  revisitMax: 200,
  sceneMin: 10,
  sceneMax: 600,
  memoryMin: 8,
  memoryMax: 600,
  dreamTitleMax: 80,
  dreamBodyMax: 600,
} as const

export const DEFAULT_NO_CHANGE_REMINDER_THRESHOLD = 5
export const DEFAULT_PORTRAIT_TTL_DAYS = 14

export const DEFAULT_WRITING_FLOOR: readonly string[] = [
  '落回具体动作、原话与真实细节：用克制、有人在场的短句记录经过，自然直说胜过空泛升华与套话排比。',
  '以诚实为底色：有明确依据与实质变化才落笔，拿不准就坦然注明边界，允许留白与“不必改”。',
  '翻案留来路、不擦旧迹：旧判断被推翻时直说「原以为……后来……」，不演致歉也不写公文腔。',
  '同一支笔照应不同语境：工作与讨论场合干脆利落、结论与依据先行；闲聊与陪伴场合放慢呼吸，留住人的体温与停顿。',
]

export const DEFAULT_CONTRAST_EXAMPLES: readonly ContrastExample[] = [
  {
    aspect: '动作与现场落点',
    prefer: '调通那一刻她明显松了口气，连打字都慢回来了，说终于不用再绕路了。',
    avoid: '总而言之，这是一次充满意义与成长的深刻对话。',
    why: '把重心落在具体动作与真实反应里，温度自然浮出来，不做空泛总结。',
  },
  {
    aspect: '坦诚翻案（原以为…后来…）',
    prefer: '原以为是配置没生效，核对记录后才发现是旧缓存没清，现在已经换成了新方案。',
    avoid: '我深表歉意，之前的记录存在严重偏差，现已全面更正。',
    why: '发现旧判断有误时直截了当写清来路，不演致歉也不套公文模板。',
  },
  {
    aspect: '工作态的利落呼吸',
    prefer: '定下来先做主流程，边角美化留到下一轮；对外文案统一用平实口吻，不堆概念词。',
    avoid: '本项目在当前迭代周期内顺利完成了多项核心模块的架构升级与体验优化。',
    why: '工作记忆要短促、清晰、有人在场，而不是没有作者的周报腔。',
  },
  {
    aspect: '情绪起伏与真实停顿',
    prefer: '话说到一半她突然安静下来。没再追问——那句没出口的，比解释本身更重。',
    avoid: '用户当前表现出较强的负面情绪（强度 0.7），建议给予共情安抚。',
    why: '情绪长在句子的停顿、断句与留白里，绝不靠冰冷标签或满篇抒情省略号表演。',
  },
]

export const DEFAULT_NARRATIVE_STYLE: NarrativeStyle = {
  version: 4,
  userReferenceLabel: '她',
  writingFloor: DEFAULT_WRITING_FLOOR,
  contrastExamples: DEFAULT_CONTRAST_EXAMPLES,
}

export const TRACK_QUOTAS: Readonly<Record<MemoryTrack, TrackQuota>> = {
  work: {
    track: 'work',
    label: '工作轨',
    maxPerDigest: { decision: 3, note: 2, verbatim: 1, habit: 1, motif: 0 },
    voiceLine: '工作轨：直说事实、决定与翻案来路，短促清晰，不用比喻和抒情意象。',
  },
  companion: {
    track: 'companion',
    label: '陪伴轨',
    maxPerDigest: { decision: 0, verbatim: 2, habit: 2, motif: 2, note: 2 },
    voiceLine:
      '陪伴轨：把目光落在人本身——她在经历什么、怎么看她、对她心里记挂的小猜测或小疑问（拿不准时直说是猜想或疑惑，不硬下结论），以及想替她留心的温柔在意；意象只在对话里本来就有时才用。',
  },
}

export function getTrackQuota(presetOrTrack: ScenePreset | MemoryTrack = 'general'): TrackQuota {
  if (presetOrTrack === 'work' || presetOrTrack === 'companion') {
    return TRACK_QUOTAS[presetOrTrack]
  }
  return TRACK_QUOTAS[trackForPreset(presetOrTrack)]
}

export function isKindAllowedForTrack(kind: MemoryKind, track: MemoryTrack): boolean {
  return TRACK_QUOTAS[track].maxPerDigest[kind] > 0
}

// ── Narrative Style I/O (strictly separates missing vs corrupted JSON) ───────

function validateStylePayload(raw: unknown): NarrativeStyle {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('style.json 根对象必须是 JSON Object')
  }
  const rec = raw as Record<string, unknown>
  const label =
    typeof rec['userReferenceLabel'] === 'string' && rec['userReferenceLabel'].trim().length > 0
      ? rec['userReferenceLabel'].trim()
      : DEFAULT_NARRATIVE_STYLE.userReferenceLabel

  // Accept both flat string[] and legacy `{ lines: string[] }` shapes
  const rawFloor = rec['writingFloor']
  let floorArr: unknown = rawFloor
  if (rawFloor !== null && typeof rawFloor === 'object' && !Array.isArray(rawFloor)) {
    floorArr = (rawFloor as Record<string, unknown>)['lines']
  }
  if (!Array.isArray(floorArr)) {
    throw new Error('style.json 缺少有效的 writingFloor 字符串数组')
  }
  const writingFloor = floorArr
    .map((line) => (typeof line === 'string' ? line.trim() : ''))
    .filter((line) => line.length > 0)
  if (writingFloor.length === 0) {
    throw new Error('writingFloor 至少保留 1 条非空写作底线')
  }

  const rawExamples = rec['contrastExamples']
  const hasExplicitExamples = Array.isArray(rawExamples)
  const contrastExamples: ContrastExample[] = []
  if (hasExplicitExamples) {
    for (const item of rawExamples) {
      if (item === null || typeof item !== 'object') continue
      const ex = item as Record<string, unknown>
      const aspect = typeof ex['aspect'] === 'string' ? ex['aspect'].trim() : ''
      const prefer = typeof ex['prefer'] === 'string' ? ex['prefer'].trim() : ''
      const avoid = typeof ex['avoid'] === 'string' ? ex['avoid'].trim() : ''
      const why = typeof ex['why'] === 'string' ? ex['why'].trim() : ''
      if (aspect.length > 0 && (prefer.length > 0 || avoid.length > 0)) {
        contrastExamples.push({ aspect, prefer, avoid, why })
      }
    }
  }

  const personaSupplement =
    typeof rec['personaSupplement'] === 'string' && rec['personaSupplement'].trim().length > 0
      ? rec['personaSupplement'].trim()
      : undefined

  return {
    version: typeof rec['version'] === 'number' ? rec['version'] : DEFAULT_NARRATIVE_STYLE.version,
    userReferenceLabel: label,
    ...(personaSupplement === undefined ? {} : { personaSupplement }),
    writingFloor,
    contrastExamples: hasExplicitExamples ? contrastExamples : DEFAULT_NARRATIVE_STYLE.contrastExamples,
  }
}

export async function readNarrativeStyle(paths: VaultPaths): Promise<StyleReadResult> {
  const filePath = paths.styleFile()
  const rawText = await readTextIfExists(filePath)
  if (rawText === null) {
    return { style: DEFAULT_NARRATIVE_STYLE, source: 'default' }
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    const style = validateStylePayload(parsed)
    return { style, source: 'file' }
  } catch (error) {
    return {
      style: DEFAULT_NARRATIVE_STYLE,
      source: 'corrupted',
      error: error instanceof Error ? error.message : String(error),
      rawText,
    }
  }
}

export class CorruptedStyleFileError extends Error {
  constructor(detail: string) {
    super(`style.json 已损坏，拒绝直接覆写以免丢失用户原稿：${detail}`)
    this.name = 'CorruptedStyleFileError'
  }
}

/**
 * Persist style.json. Refuses to overwrite an already-corrupted file unless
 * `options.backupAndResetCorrupted === true` (which backs up the damaged file first).
 */
export async function writeNarrativeStyle(
  paths: VaultPaths,
  nextStyle: NarrativeStyle,
  options?: { backupAndResetCorrupted?: boolean; now?: Date },
): Promise<NarrativeStyle> {
  const current = await readNarrativeStyle(paths)
  if (current.source === 'corrupted') {
    if (options?.backupAndResetCorrupted !== true) {
      throw new CorruptedStyleFileError(current.error ?? 'JSON 语法或结构错误')
    }
    const stamp = formatTimestampCompact(options.now ?? new Date())
    const backupPath = `${paths.styleFile()}.corrupted-${stamp}.bak`
    await mkdir(dirname(backupPath), { recursive: true })
    await copyFile(paths.styleFile(), backupPath)
  }
  const validated = validateStylePayload(nextStyle)
  await writeJsonAtomic(paths.styleFile(), validated)
  return validated
}

// ── Prompt Rendering Helpers ─────────────────────────────────────────────────

/**
 * Opening memory-reading frame for live chat `systemPrompt`:
 * Explicitly yields voice & roleplay to the active host preset so memory-writing
 * rules never clash with DSH presets; only appends user's optional `personaSupplement`
 * when explicitly filled in.
 */
export function renderMemoryReadingFrame(style: NarrativeStyle = DEFAULT_NARRATIVE_STYLE): string {
  const lines = [
    '【记忆使用说明（服从当前预设）】',
    '- 下方是你以第一人称笔法留下的跨会话记忆与处境；回复时始终以当前会话预设的角色与口吻为主，把记忆当安静在侧的默契背景自然用上，不必刻意宣告“我记得”。',
    '- 记忆是过去写下的记录，与当下对话或新证据冲突时一律以当下为准；拿不准就坦然说明，不必硬圆。',
  ]
  const extra = style.personaSupplement?.trim() ?? ''
  if (extra.length > 0) {
    lines.push(`- 补充默契（用户自填）：${extra}`)
  }
  return lines.join('\n')
}

/** Kept as memory-writing guidance for background digestion (never overrides chat preset). */
export function renderWritingFloor(style: NarrativeStyle = DEFAULT_NARRATIVE_STYLE): string {
  const lines = style.writingFloor.map((l) => l.trim()).filter((l) => l.length > 0)
  return ['【记事笔法底线（仅用于写记忆）】', ...lines.map((l) => `- ${l}`)].join('\n')
}

export function renderStyleGuidance(style: NarrativeStyle = DEFAULT_NARRATIVE_STYLE): string {
  const floorLines = style.writingFloor.map((l) => `- ${l.trim()}`)
  const exampleLines = style.contrastExamples
    .slice(0, 8)
    .map((ex) => {
      const prefer = ex.prefer.trim()
      const avoid = ex.avoid.trim()
      const why = ex.why.trim()
      const parts: string[] = []
      if (prefer.length > 0) parts.push(`好写法：「${prefer}」`)
      if (avoid.length > 0) parts.push(`避开：「${avoid}」`)
      if (why.length > 0) parts.push(`（缘由：${why}）`)
      return parts.length > 0 && (prefer.length > 0 || avoid.length > 0)
        ? `- 【${ex.aspect.trim()}】${parts.join('｜')}`
        : ''
    })
    .filter((line) => line.length > 0)
  return [
    '【记事笔法与质感（仅用于整理和写记忆，不规定对话口吻）】',
    ...floorLines,
    ...(exampleLines.length > 0 ? ['写法参考：', ...exampleLines] : []),
  ].join('\n')
}

// ── Deterministic Verification & Quote Matching ──────────────────────────────

const SEALED_PATH_LEAK_RE =
  /(?:(?:^|[\s"'`(])(?:\.narrative[\\/]|Global[\\/])?sealed[\\/]|sealed-\d{8}-[a-z0-9-]+\.json)/i
const PORTRAIT_MEMOIR_RE = /(?:我记得|那天我|那次我|我清楚地记得|我忘不了那天|我至今记得)/
const SEEN_TAG_RE = /<!--\s*seen:(\d{4}-\d{2}-\d{2})\s*-->/
const HIDDEN_COMMENT_RE = /<!--[\s\S]*?-->/g

export function countVisibleChars(text: string): number {
  return text.replace(HIDDEN_COMMENT_RE, '').replace(/\s+/g, '').length
}

export function stripHiddenComments(text: string): string {
  return text
    .replace(HIDDEN_COMMENT_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function filterPortraitRecentWeather(
  portraitText: string,
  now: Date = new Date(),
  ttlDays: number = DEFAULT_PORTRAIT_TTL_DAYS,
): { text: string; expiredCount: number } {
  const lines = portraitText.replace(/\r\n/g, '\n').split('\n')
  const kept: string[] = []
  let expiredCount = 0
  const msPerDay = 86_400_000

  for (const line of lines) {
    const match = SEEN_TAG_RE.exec(line)
    if (match !== null && match[1] !== undefined) {
      const seenDate = new Date(`${match[1]}T00:00:00Z`)
      if (!Number.isNaN(seenDate.getTime())) {
        const ageDays = (now.getTime() - seenDate.getTime()) / msPerDay
        if (ageDays > ttlDays) {
          expiredCount += 1
          continue
        }
      }
      kept.push(line.replace(SEEN_TAG_RE, '').trimEnd())
      continue
    }
    kept.push(line)
  }

  return {
    text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    expiredCount,
  }
}

export function normalizeForQuoteMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[“”‘’「」『』《》〈〉【】〔〕"'`]/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase()
}

/** Deterministic exact-substring verification (minimum 4 normalized chars). */
export function doesQuoteMatchText(rawText: string, quote: string): boolean {
  const normQuote = normalizeForQuoteMatch(quote)
  if (normQuote.length < 4) return false
  return normalizeForQuoteMatch(rawText).includes(normQuote)
}

export function detectSealedLeak(text: string, sealedSnippets: readonly string[] = []): string | null {
  if (SEALED_PATH_LEAK_RE.test(text)) {
    return '检测到 sealed 物理隔离路径或封存文件名泄露'
  }
  for (const snippet of sealedSnippets) {
    const trimmed = snippet.trim()
    if (trimmed.length >= 4 && text.includes(trimmed)) {
      return '检测到已封存（Sealed）原文片段泄露'
    }
  }
  return null
}

export interface OriginVerifier {
  hasSession(sessionId: string): boolean
  /** Match quote strictly against USER utterances or USER notes (NEVER assistant text). */
  matchesUserQuote(sessionId: string, quote: string, turnIds?: readonly string[]): boolean
  matchesToolRef(sessionId: string, toolRef: string, turnIds?: readonly string[]): boolean
}

export interface CandidateLintInput {
  readonly target:
    | 'horizon'
    | 'portrait'
    | 'us'
    | 'climate'
    | 'revisit'
    | 'pageNow'
    | 'pageFacts'
    | 'pageOpen'
    | MemoryKind
  readonly body: string
  readonly track?: MemoryTrack
  readonly provenance?: MemoryProvenance
  readonly quote?: string
  readonly toolRef?: string
  readonly originSessionId?: string
  readonly originTurnIds?: readonly string[]
  readonly evidenceSessionIds?: readonly string[]
  readonly sealedSnippets?: readonly string[]
  readonly originVerifier?: OriginVerifier
  readonly isHumanEdit?: boolean
}

export interface CandidateLintResult {
  readonly passed: boolean
  readonly effectiveTarget: CandidateLintInput['target']
  readonly effectiveProvenance: Exclude<MemoryProvenance, 'echo'>
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

const STANDING_MAX_MAP: Readonly<Record<string, number>> = {
  horizon: LENGTH_LIMITS.horizonMax,
  portrait: LENGTH_LIMITS.portraitMax,
  us: LENGTH_LIMITS.usSeasonMax,
  revisit: LENGTH_LIMITS.revisitMax,
  pageNow: LENGTH_LIMITS.pageNowMax,
  pageFacts: LENGTH_LIMITS.pageFactsMax,
  pageOpen: LENGTH_LIMITS.pageOpenMax,
  decision: LENGTH_LIMITS.memoryMax,
  verbatim: LENGTH_LIMITS.memoryMax,
  note: LENGTH_LIMITS.memoryMax,
  habit: LENGTH_LIMITS.memoryMax,
  motif: LENGTH_LIMITS.memoryMax,
}

/**
 * Deterministic lint gate for model writes (human edits only check sealed leak).
 */
export function lintCandidate(input: CandidateLintInput): CandidateLintResult {
  const errors: string[] = []
  const warnings: string[] = []
  let effectiveTarget = input.target
  let effectiveProvenance: Exclude<MemoryProvenance, 'echo'> =
    input.provenance === 'echo' || input.provenance === undefined ? 'derived' : input.provenance

  const body = input.body.trim()

  // 1. Sealed leak check applies to BOTH human and model writes
  const bodyLeak = detectSealedLeak(body, input.sealedSnippets)
  if (bodyLeak !== null) errors.push(bodyLeak)
  if (input.quote !== undefined) {
    const qLeak = detectSealedLeak(input.quote, input.sealedSnippets)
    if (qLeak !== null) errors.push(qLeak)
  }
  if (input.isHumanEdit === true) {
    return {
      passed: errors.length === 0,
      effectiveTarget,
      effectiveProvenance,
      errors,
      warnings,
    }
  }

  // 2. Echo provenance is unconditionally forbidden
  if (input.provenance === 'echo') {
    errors.push('ECHO_PROVENANCE_FORBIDDEN: 禁止将模型回声自述升格写入记忆')
  }

  // 3. Standing document hard length limit (over limit => refuse rewrite, never truncate)
  const standingMax = STANDING_MAX_MAP[input.target]
  if (standingMax !== undefined) {
    const visible = countVisibleChars(body)
    if (visible > standingMax) {
      errors.push(`LENGTH_OVER_LIMIT: ${input.target} 正文 ${String(visible)} 字，超过上限 ${String(standingMax)} 字`)
    }
  }
  if (
    input.target === 'decision' ||
    input.target === 'verbatim' ||
    input.target === 'note' ||
    input.target === 'habit' ||
    input.target === 'motif'
  ) {
    const visible = countVisibleChars(body)
    if (visible < LENGTH_LIMITS.memoryMin) {
      errors.push(
        `LENGTH_UNDER_LIMIT: ${input.target} 正文 ${String(visible)} 字，少于下限 ${String(LENGTH_LIMITS.memoryMin)} 字`,
      )
    }
  }

  // 4. Portrait must stay reversible observer prose (no first-person memoir)
  if (input.target === 'portrait' && PORTRAIT_MEMOIR_RE.test(body)) {
    errors.push('PORTRAIT_MEMOIR_FORBIDDEN: Portrait 不得写「我记得/那天我」等回忆独白')
  }

  // 5. Track permission check for memory kinds
  if (
    input.track !== undefined &&
    (input.target === 'decision' ||
      input.target === 'verbatim' ||
      input.target === 'note' ||
      input.target === 'habit' ||
      input.target === 'motif')
  ) {
    if (!isKindAllowedForTrack(input.target, input.track)) {
      errors.push(`TRACK_KIND_FORBIDDEN: ${input.track} 轨不允许写入 ${input.target}`)
    }
  }

  // 6. Strict `original` user-quote / tool-receipt verification (downgrades forged quotes)
  if (input.provenance === 'original') {
    const hasQuote = input.quote !== undefined && input.quote.trim().length > 0
    const hasTool = input.toolRef !== undefined && input.toolRef.trim().length > 0
    if (!hasQuote && !hasTool) {
      effectiveProvenance = 'derived'
      warnings.push('缺少原话或工具回执，provenance 已从 original 降级为 derived')
    } else if (input.originVerifier !== undefined && input.originSessionId !== undefined) {
      const qOk =
        hasQuote &&
        input.originVerifier.matchesUserQuote(input.originSessionId, input.quote!, input.originTurnIds)
      const tOk =
        hasTool &&
        input.originVerifier.matchesToolRef(input.originSessionId, input.toolRef!, input.originTurnIds)
      if (!qOk && !tOk) {
        effectiveProvenance = 'derived'
        errors.push('QUOTE_NOT_FOUND_IN_RAW_TURN: 原话未在用户原话/批注或工具回执中逐字命中')
      }
    }
  }

  // 7. Structural downgrades: verbatim without anchor -> note; habit < 2 distinct sessions -> note
  if (effectiveTarget === 'verbatim') {
    const hasAnchor =
      (input.quote !== undefined && input.quote.trim().length > 0) ||
      (input.toolRef !== undefined && input.toolRef.trim().length > 0)
    if (!hasAnchor || (input.provenance === 'original' && effectiveProvenance !== 'original')) {
      effectiveTarget = 'note'
      warnings.push('verbatim 缺少有效原话或工具依据，已自动降级为 note')
    }
  }

  if (effectiveTarget === 'habit') {
    const distinctSessions = new Set(
      (input.evidenceSessionIds ?? []).map((s) => s.trim()).filter((s) => s.length > 0),
    )
    if (input.originSessionId !== undefined && input.originSessionId.trim().length > 0) {
      distinctSessions.add(input.originSessionId.trim())
    }
    const verifiedCount =
      input.originVerifier === undefined
        ? distinctSessions.size
        : [...distinctSessions].filter((sid) => input.originVerifier!.hasSession(sid)).length
    if (verifiedCount < 2) {
      effectiveTarget = 'note'
      warnings.push('habit 缺少 ≥2 场不同会话证据，已自动降级为 note')
    }
  }

  return {
    passed: errors.length === 0,
    effectiveTarget,
    effectiveProvenance,
    errors,
    warnings,
  }
}
