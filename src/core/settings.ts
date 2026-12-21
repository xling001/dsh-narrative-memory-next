/**
 * In-vault runtime settings (`.narrative/settings.json`):
 *  - Human-editable JSON, validated + atomic write; unknown keys are rejected on write.
 *  - Single precedence chain: explicit vault key > DSH plugin config > code default.
 *  - Host/deployment keys (vaultPath, enableTools, preset rules) never enter this file.
 */

import { readTextIfExists, writeFileAtomic, writeJsonAtomic } from './fs-atomic.js'
import type { VaultPaths } from './paths.js'
import { DEFAULT_STANDING_BUDGET_TOKENS, DEFAULT_TOOL_RECALL_BUDGET_TOKENS } from './recall.js'

export const RUNTIME_SETTING_KEYS = [
  'standingBudgetTokens',
  'recallBudgetTokens',
  'turnRhythmInterval',
  'idleConsolidationMs',
  'turnsRetentionDays',
  'workRecallIncludeCompanion',
  'dreamEnabled',
  'dreamIntervalMs',
  'dreamCandidateLimit',
  'backgroundModel',
] as const

export type RuntimeSettingKey = (typeof RUNTIME_SETTING_KEYS)[number]
export type RuntimeSettingValue = number | boolean | string

export interface RuntimeSettings {
  readonly standingBudgetTokens: number
  readonly recallBudgetTokens: number
  readonly turnRhythmInterval: number
  readonly idleConsolidationMs: number
  readonly turnsRetentionDays: number
  readonly workRecallIncludeCompanion: boolean
  readonly dreamEnabled: boolean
  readonly dreamIntervalMs: number
  readonly dreamCandidateLimit: number
  readonly backgroundModel: string
}

export type RuntimeSettingsOverrides = Partial<RuntimeSettings>
export type RuntimeSettingSource = 'file' | 'plugin' | 'default'

export interface RuntimeSettingDefinition {
  readonly key: RuntimeSettingKey
  readonly label: string
  readonly description: string
  readonly kind: 'number' | 'boolean' | 'string'
  readonly defaultValue: RuntimeSettingValue
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly unit?: string
  readonly displayDivisor?: number
  readonly placeholder?: string
}

export const DEFAULT_RUNTIME_SETTINGS: RuntimeSettings = {
  standingBudgetTokens: DEFAULT_STANDING_BUDGET_TOKENS,
  recallBudgetTokens: DEFAULT_TOOL_RECALL_BUDGET_TOKENS,
  turnRhythmInterval: 12,
  idleConsolidationMs: 15 * 60_000,
  turnsRetentionDays: 30,
  workRecallIncludeCompanion: false,
  dreamEnabled: false,
  dreamIntervalMs: 24 * 60 * 60_000,
  dreamCandidateLimit: 5,
  backgroundModel: '',
}

/**
 * Parse a `provider/model` spec for background digest/dream LLM calls.
 * Empty string means "follow host default model" (returns null).
 * Splits on the first `/` so multi-segment model IDs (e.g. `openrouter/vendor/model`) stay intact.
 */
export function parseBackgroundModelSpec(raw: string): { readonly provider: string; readonly model: string } | null {
  const clean = raw.trim()
  if (clean.length === 0 || clean.length > 160 || /\s/.test(clean)) return null
  const slash = clean.indexOf('/')
  if (slash <= 0 || slash >= clean.length - 1) return null
  return {
    provider: clean.slice(0, slash),
    model: clean.slice(slash + 1),
  }
}

export const RUNTIME_SETTING_DEFINITIONS: readonly RuntimeSettingDefinition[] = [
  {
    key: 'standingBudgetTokens',
    label: '常驻快照预算',
    description: '注入主对话的常驻记忆快照上限（token）；裁剪后尾部会留下索引指针。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.standingBudgetTokens,
    min: 1200,
    max: 4000,
    step: 50,
    unit: 'token',
  },
  {
    key: 'recallBudgetTokens',
    label: '按需召回预算',
    description: 'memory_recall 单次返回内容的 token 上限。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.recallBudgetTokens,
    min: 600,
    max: 1500,
    step: 50,
    unit: 'token',
  },
  {
    key: 'turnRhythmInterval',
    label: '轮次整理间隔',
    description: '未整理的会话轮次达到这个数量时自动整理。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.turnRhythmInterval,
    min: 6,
    max: 24,
    step: 1,
    unit: '轮',
  },
  {
    key: 'idleConsolidationMs',
    label: '空闲整理等待',
    description: '会话空闲多久后触发一次后台整理。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.idleConsolidationMs,
    min: 5 * 60_000,
    max: 120 * 60_000,
    step: 60_000,
    unit: '分钟',
    displayDivisor: 60_000,
  },
  {
    key: 'turnsRetentionDays',
    label: '原始轮次保留期',
    description: 'raw-turns 原文在盘上的保留天数，过期后由整理流程归档引用并清理。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.turnsRetentionDays,
    min: 7,
    max: 180,
    step: 1,
    unit: '天',
  },
  {
    key: 'workRecallIncludeCompanion',
    label: '工作轨召回可读陪伴轨',
    description: '关闭时工作轨只读工作轨记忆；开启后 memory_recall 可同时检索陪伴轨记忆。',
    kind: 'boolean',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.workRecallIncludeCompanion,
  },
  {
    key: 'dreamEnabled',
    label: '自动做梦',
    description:
      '开启后按间隔为工作轨与陪伴轨各自动做一次梦：只生成 L2 梦记提案，绝不自动确认，也不会改动正式记忆或底稿；手动「做个梦」不受此开关影响。',
    kind: 'boolean',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.dreamEnabled,
  },
  {
    key: 'dreamIntervalMs',
    label: '自动做梦间隔',
    description: '自动做梦每隔多久尝试一次（按轨独立判断，刚运行过或手动做过梦的轨道会顺延）。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.dreamIntervalMs,
    min: 6 * 60 * 60_000,
    max: 168 * 60 * 60_000,
    step: 60 * 60_000,
    unit: '小时',
    displayDivisor: 60 * 60_000,
  },
  {
    key: 'dreamCandidateLimit',
    label: '单次做梦候选上限',
    description: '每次进入阶段 2 的候选队列上限（1–5）：跨场线索最多 3 个，其余名额留给旧记忆重审。',
    kind: 'number',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.dreamCandidateLimit,
    min: 1,
    max: 5,
    step: 1,
    unit: '个',
  },
  {
    key: 'backgroundModel',
    label: '后台整理与做梦模型',
    description:
      '留空则跟随 DSH 当前默认模型；填写 provider/model（例如 deepseek/deepseek-chat）后，单场整理与做梦都会改用这个模型，保存后立即生效。注意：将使用该模型服务商处理后台整理与做梦的摘录。',
    kind: 'string',
    defaultValue: DEFAULT_RUNTIME_SETTINGS.backgroundModel,
    placeholder: '留空 = 跟随 DSH 默认模型（格式：provider/model）',
  },
]

const DEFINITION_BY_KEY = new Map<RuntimeSettingKey, RuntimeSettingDefinition>(
  RUNTIME_SETTING_DEFINITIONS.map((d) => [d.key, d]),
)

export interface RuntimeSettingsFileState {
  readonly status: 'missing' | 'ok' | 'corrupted'
  readonly error?: string
  readonly values: Partial<RuntimeSettings>
  readonly warnings: readonly string[]
}

export interface RuntimeSettingsSnapshot {
  readonly file: RuntimeSettingsFileState
  readonly plugin: Partial<RuntimeSettings>
  readonly defaults: RuntimeSettings
  readonly effective: RuntimeSettings
  readonly sources: Readonly<Record<RuntimeSettingKey, RuntimeSettingSource>>
  readonly definitions: readonly RuntimeSettingDefinition[]
}

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettingsValidationError'
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clampValue(def: RuntimeSettingDefinition, raw: number): { value: number; clamped: boolean } {
  let v = Math.round(raw)
  const clamped = v !== raw || (def.min !== undefined && v < def.min) || (def.max !== undefined && v > def.max)
  if (def.min !== undefined) v = Math.max(def.min, v)
  if (def.max !== undefined) v = Math.min(def.max, v)
  return { value: v, clamped }
}

function normalizeFileValue(
  def: RuntimeSettingDefinition,
  raw: unknown,
): { value?: RuntimeSettingValue; warning?: string } {
  if (def.kind === 'boolean') {
    return typeof raw === 'boolean' ? { value: raw } : { warning: `设置项 ${def.key} 需要布尔值，已忽略` }
  }
  if (def.kind === 'string') {
    if (typeof raw !== 'string') {
      return { warning: `设置项 ${def.key} 需要字符串，已忽略` }
    }
    const trimmed = raw.trim()
    if (trimmed.length === 0) return { value: '' }
    if (def.key === 'backgroundModel' && parseBackgroundModelSpec(trimmed) === null) {
      return { warning: `设置项 ${def.key} 格式无效（需留空或 provider/model），已忽略` }
    }
    return { value: trimmed }
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { warning: `设置项 ${def.key} 需要数字，已忽略` }
  }
  const { value, clamped } = clampValue(def, raw)
  if (clamped) {
    return { value, warning: `设置项 ${def.key} 超出范围，已钳制为 ${String(value)}` }
  }
  return { value }
}

function normalizePluginValue(def: RuntimeSettingDefinition, raw: unknown): RuntimeSettingValue | undefined {
  if (def.kind === 'boolean') return typeof raw === 'boolean' ? raw : undefined
  if (def.kind === 'string') {
    if (typeof raw !== 'string') return undefined
    const trimmed = raw.trim()
    if (trimmed.length === 0) return ''
    if (def.key === 'backgroundModel' && parseBackgroundModelSpec(trimmed) === null) return undefined
    return trimmed
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  return clampValue(def, raw).value
}

function validatePatchValue(def: RuntimeSettingDefinition, raw: unknown): RuntimeSettingValue {
  if (def.kind === 'boolean') {
    if (typeof raw !== 'boolean') {
      throw new SettingsValidationError(`设置项 ${def.key} 必须是布尔值`)
    }
    return raw
  }
  if (def.kind === 'string') {
    if (typeof raw !== 'string') {
      throw new SettingsValidationError(`设置项 ${def.key} 必须是字符串`)
    }
    const trimmed = raw.trim()
    if (trimmed.length === 0) return ''
    if (def.key === 'backgroundModel' && parseBackgroundModelSpec(trimmed) === null) {
      throw new SettingsValidationError(
        '设置项 backgroundModel 需留空或写成 provider/model 形式（例如 deepseek/deepseek-chat）',
      )
    }
    return trimmed
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    throw new SettingsValidationError(`设置项 ${def.key} 必须是整数`)
  }
  if ((def.min !== undefined && raw < def.min) || (def.max !== undefined && raw > def.max)) {
    throw new SettingsValidationError(
      `设置项 ${def.key} 需在 ${String(def.min ?? '-∞')}–${String(def.max ?? '+∞')} 之间`,
    )
  }
  return raw
}

export async function readRuntimeSettingsFile(paths: VaultPaths): Promise<RuntimeSettingsFileState> {
  const rawText = await readTextIfExists(paths.settingsFile())
  if (rawText === null) {
    return { status: 'missing', values: {}, warnings: [] }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (error) {
    return {
      status: 'corrupted',
      error: error instanceof Error ? error.message : 'settings.json 不是合法 JSON',
      values: {},
      warnings: [],
    }
  }
  if (!isPlainObject(parsed)) {
    return {
      status: 'corrupted',
      error: 'settings.json 顶层必须是 JSON 对象',
      values: {},
      warnings: [],
    }
  }
  const values: Record<string, RuntimeSettingValue> = {}
  const warnings: string[] = []
  for (const [key, raw] of Object.entries(parsed)) {
    const def = DEFINITION_BY_KEY.get(key as RuntimeSettingKey)
    if (def === undefined) {
      warnings.push(`忽略未知设置键：${key}`)
      continue
    }
    const normalized = normalizeFileValue(def, raw)
    if (normalized.warning !== undefined) warnings.push(normalized.warning)
    if (normalized.value !== undefined) values[key] = normalized.value
  }
  return {
    status: 'ok',
    values: values as Partial<RuntimeSettings>,
    warnings,
  }
}

export async function resolveRuntimeSettings(
  paths: VaultPaths,
  overrides: RuntimeSettingsOverrides = {},
): Promise<RuntimeSettingsSnapshot> {
  const file = await readRuntimeSettingsFile(paths)

  const plugin: Record<string, RuntimeSettingValue> = {}
  for (const def of RUNTIME_SETTING_DEFINITIONS) {
    const raw = overrides[def.key]
    if (raw === undefined) continue
    const normalized = normalizePluginValue(def, raw)
    if (normalized !== undefined) plugin[def.key] = normalized
  }

  const effectiveValues: Record<string, RuntimeSettingValue> = {}
  const sources = {} as Record<RuntimeSettingKey, RuntimeSettingSource>
  for (const def of RUNTIME_SETTING_DEFINITIONS) {
    const fromFile = file.values[def.key]
    const fromPlugin = plugin[def.key]
    if (fromFile !== undefined) {
      effectiveValues[def.key] = fromFile
      sources[def.key] = 'file'
    } else if (fromPlugin !== undefined) {
      effectiveValues[def.key] = fromPlugin
      sources[def.key] = 'plugin'
    } else {
      effectiveValues[def.key] = DEFAULT_RUNTIME_SETTINGS[def.key]
      sources[def.key] = 'default'
    }
  }

  return {
    file,
    plugin: plugin as Partial<RuntimeSettings>,
    defaults: DEFAULT_RUNTIME_SETTINGS,
    effective: effectiveValues as unknown as RuntimeSettings,
    sources,
    definitions: RUNTIME_SETTING_DEFINITIONS,
  }
}

export interface RuntimeSettingsWriteInput {
  readonly values?: Readonly<Record<string, unknown>>
  readonly reset?: boolean
}

/** Validate + atomically persist a human edit to `.narrative/settings.json`. */
export async function writeRuntimeSettings(
  paths: VaultPaths,
  input: RuntimeSettingsWriteInput,
): Promise<void> {
  const reset = input.reset === true
  if (reset && input.values !== undefined) {
    throw new SettingsValidationError('reset 与 values 不能同时使用')
  }
  if (!reset && input.values === undefined) {
    throw new SettingsValidationError('缺少 values 对象')
  }
  if (input.values !== undefined && !isPlainObject(input.values)) {
    throw new SettingsValidationError('values 必须是 JSON 对象')
  }

  const current = await readRuntimeSettingsFile(paths)
  const next: Record<string, RuntimeSettingValue> = {}

  if (!reset) {
    for (const key of RUNTIME_SETTING_KEYS) {
      const existing = current.values[key]
      if (existing !== undefined) next[key] = existing
    }
    for (const [key, raw] of Object.entries(input.values ?? {})) {
      const def = DEFINITION_BY_KEY.get(key as RuntimeSettingKey)
      if (def === undefined) {
        throw new SettingsValidationError(`未知设置键：${key}`)
      }
      if (raw === null) {
        delete next[key]
        continue
      }
      next[key] = validatePatchValue(def, raw)
    }
  }

  const rawBefore = await readTextIfExists(paths.settingsFile())
  if (rawBefore !== null) {
    await writeFileAtomic(paths.settingsBackupFile(), rawBefore)
  }
  const ordered: Record<string, RuntimeSettingValue> = {}
  for (const key of RUNTIME_SETTING_KEYS) {
    const v = next[key]
    if (v !== undefined) ordered[key] = v
  }
  await writeJsonAtomic(paths.settingsFile(), ordered)
}
