/**
 * DSH Host LLM Adapter (`src/adapters/dsh/llm.ts`):
 * Zero static `@deepseek-ai/*` imports; dynamically probes `ctx.get('llm')`,
 * `ctx.get('agentDefaultModel')`, and `@deepseek-ai/dsh-llm` while enforcing
 * background reasoning throttling (`reasoningEffort: 'low'`, `thinkingBudget <= 1024`).
 */

import type { LlmClient, LlmRequest, LlmResponse } from '../../core/types.js'

export interface CordisLike {
  get: (name: string) => unknown
  on: (name: string, listener: (...args: never[]) => unknown, options?: unknown) => unknown
  effect: (execute: () => unknown, label?: string) => unknown
  inject: (names: string[], callback: (context: CordisLike) => unknown) => unknown
  logger?: {
    info: (message: string, ...rest: unknown[]) => void
    warn: (message: string, ...rest: unknown[]) => void
  }
}

interface LlmServiceLike {
  prepareCall: (
    config: { provider: string; model: string; maxTokens?: number },
    signal: AbortSignal | undefined,
    configure?: (controls: Record<string, unknown>, model: unknown) => Record<string, unknown>,
  ) => Promise<{
    config: Record<string, unknown>
    stream: (options: Record<string, unknown>) => AsyncIterable<unknown>
  }>
}

interface DefaultModelLike {
  currentSelection: () => { provider: string; model: string }
}

type CreateUserMessageFn = (input: Record<string, unknown>) => unknown

const MAX_THINKING_BUDGET = 1024
const MIN_OUTPUT_TOKENS = 12_000

/** ONLY lowers reasoning keys already present on `controls` (never invents unsupported fields). */
export function throttleReasoningControls(
  controls: Record<string, unknown>,
  maxThinkingBudget = MAX_THINKING_BUDGET,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...controls }
  const cap = Math.min(maxThinkingBudget, MAX_THINKING_BUDGET)

  if ('reasoningEffort' in next) {
    const v = next['reasoningEffort']
    if (v === 'high' || v === 'medium' || v === 'xhigh' || v === undefined) {
      next['reasoningEffort'] = 'low'
    }
  }
  if ('thinkingBudget' in next && typeof next['thinkingBudget'] === 'number' && Number.isFinite(next['thinkingBudget'])) {
    next['thinkingBudget'] = Math.min(next['thinkingBudget'], cap)
  }
  const reasoning = next['reasoning']
  if (reasoning !== null && typeof reasoning === 'object' && !Array.isArray(reasoning)) {
    const r = reasoning as Record<string, unknown>
    if ('effort' in r && (r['effort'] === 'high' || r['effort'] === 'medium' || r['effort'] === 'xhigh')) {
      next['reasoning'] = { ...r, effort: 'low' }
    }
  }
  return next
}

export function inspectStreamChunks(chunks: readonly unknown[]): {
  text: string
  reasoningChars: number
  errorMessage: string | null
} {
  const parts: string[] = []
  let reasoningChars = 0
  let errorMessage: string | null = null

  const visit = (item: unknown): void => {
    if (typeof item === 'string') {
      parts.push(item)
      return
    }
    if (item === null || typeof item !== 'object') return
    const rec = item as Record<string, unknown>
    const kind = typeof rec['type'] === 'string' ? rec['type'] : undefined
    if (kind === 'error') {
      errorMessage =
        typeof rec['message'] === 'string'
          ? rec['message']
          : rec['error'] instanceof Error
            ? rec['error'].message
            : String(rec['error'] ?? 'unknown stream error')
      return
    }
    if (kind === 'text-delta' || kind === 'content-delta' || kind === 'output_text_delta' || kind === 'text') {
      if (typeof rec['text'] === 'string') parts.push(rec['text'])
      else if (typeof rec['delta'] === 'string') parts.push(rec['delta'])
      return
    }
    if (kind === 'reasoning-delta' || kind === 'thinking-delta' || kind === 'reasoning') {
      const t = typeof rec['text'] === 'string' ? rec['text'] : typeof rec['delta'] === 'string' ? rec['delta'] : ''
      reasoningChars += t.length
      return
    }
    if (rec['chunk'] !== null && typeof rec['chunk'] === 'object') visit(rec['chunk'])
  }

  for (const chunk of chunks) visit(chunk)
  return { text: parts.join(''), reasoningChars, errorMessage }
}

export interface HostModelOption {
  readonly id: string
  readonly label: string
}

export interface HostModelCatalog {
  readonly defaultModel: string | null
  readonly availableModels: readonly HostModelOption[]
}

function pushModelCandidate(
  into: Map<string, HostModelOption>,
  providerRaw: unknown,
  modelRaw: unknown,
  labelRaw?: unknown,
): void {
  const provider = typeof providerRaw === 'string' ? providerRaw.trim() : ''
  const model = typeof modelRaw === 'string' ? modelRaw.trim() : ''
  if (provider.length === 0 || model.length === 0) return
  const id = `${provider}/${model}`
  if (into.has(id)) return
  const label = typeof labelRaw === 'string' && labelRaw.trim().length > 0 ? `${labelRaw.trim()} (${id})` : id
  into.set(id, { id, label })
}

function collectModelCandidatesFrom(into: Map<string, HostModelOption>, value: unknown, depth = 0): void {
  if (depth > 3 || value === null || value === undefined) return
  if (Array.isArray(value)) {
    for (const item of value) collectModelCandidatesFrom(into, item, depth + 1)
    return
  }
  if (value instanceof Map) {
    for (const [k, v] of value.entries()) {
      if (typeof k === 'string' && Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === 'string') pushModelCandidate(into, k, item)
          else if (item !== null && typeof item === 'object') {
            const rec = item as Record<string, unknown>
            pushModelCandidate(into, rec['provider'] ?? k, rec['model'] ?? rec['id'] ?? rec['name'], rec['label'] ?? rec['displayName'])
          }
        }
      } else {
        collectModelCandidatesFrom(into, v, depth + 1)
      }
    }
    return
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>
    if (typeof rec['provider'] === 'string' && (typeof rec['model'] === 'string' || typeof rec['id'] === 'string')) {
      pushModelCandidate(into, rec['provider'], rec['model'] ?? rec['id'], rec['label'] ?? rec['displayName'] ?? rec['name'])
      return
    }
    if (typeof rec['providerId'] === 'string' && (typeof rec['modelId'] === 'string' || typeof rec['id'] === 'string')) {
      pushModelCandidate(into, rec['providerId'], rec['modelId'] ?? rec['id'], rec['label'] ?? rec['displayName'] ?? rec['name'])
      return
    }
    if (typeof rec['id'] === 'string' && rec['id'].includes('/')) {
      const slash = rec['id'].indexOf('/')
      pushModelCandidate(into, rec['id'].slice(0, slash), rec['id'].slice(slash + 1), rec['label'] ?? rec['displayName'] ?? rec['name'])
      return
    }
    if (Array.isArray(rec['models'])) {
      const parentProvider = typeof rec['id'] === 'string' ? rec['id'] : typeof rec['provider'] === 'string' ? rec['provider'] : undefined
      for (const item of rec['models']) {
        if (typeof item === 'string' && parentProvider !== undefined) {
          pushModelCandidate(into, parentProvider, item)
        } else if (item !== null && typeof item === 'object') {
          const m = item as Record<string, unknown>
          pushModelCandidate(
            into,
            m['provider'] ?? m['providerId'] ?? parentProvider,
            m['model'] ?? m['modelId'] ?? m['id'] ?? m['name'],
            m['label'] ?? m['displayName'],
          )
        }
      }
    }
  }
}

/**
 * Best-effort dynamic discovery of DSH's current default model and available `provider/model`
 * selections without any static `@deepseek-ai/*` import.
 */
export async function probeHostModelCatalog(ctx: Pick<CordisLike, 'get'>): Promise<HostModelCatalog> {
  const found = new Map<string, HostModelOption>()
  let defaultModel: string | null = null

  try {
    const dm = ctx.get('agentDefaultModel') as
      | {
          currentSelection?: () => { provider?: string; model?: string }
          list?: () => unknown
          availableModels?: () => unknown
          getAvailableModels?: () => unknown
        }
      | undefined
    const sel = dm?.currentSelection?.()
    if (sel && typeof sel.provider === 'string' && typeof sel.model === 'string') {
      const p = sel.provider.trim()
      const m = sel.model.trim()
      if (p.length > 0 && m.length > 0) {
        defaultModel = `${p}/${m}`
        pushModelCandidate(found, p, m)
      }
    }
    for (const fn of [dm?.list, dm?.availableModels, dm?.getAvailableModels]) {
      if (typeof fn === 'function') {
        try {
          collectModelCandidatesFrom(found, await Promise.resolve(fn.call(dm)))
        } catch {
          // optional host shape
        }
      }
    }
  } catch {
    // optional
  }

  for (const svcName of ['llm', 'models', 'modelRegistry', 'providers']) {
    try {
      const svc = ctx.get(svcName) as Record<string, unknown> | undefined
      if (svc === undefined || svc === null || typeof svc !== 'object') continue
      for (const method of ['listModels', 'getModels', 'list', 'listProviders', 'getProviders']) {
        const fn = svc[method]
        if (typeof fn === 'function') {
          try {
            collectModelCandidatesFrom(found, await Promise.resolve((fn as () => unknown).call(svc)))
          } catch {
            // optional host shape
          }
        }
      }
      if ('models' in svc) collectModelCandidatesFrom(found, svc['models'])
      if ('providers' in svc) collectModelCandidatesFrom(found, svc['providers'])
    } catch {
      // optional
    }
  }

  const availableModels = [...found.values()].sort((a, b) => a.id.localeCompare(b.id))
  return { defaultModel, availableModels }
}

export interface DshLlmAdapter extends LlmClient {
  readonly available: boolean
  readonly reason: string | undefined
  init(): Promise<void>
}

export function createDshLlmAdapter(
  ctx: Pick<CordisLike, 'get'>,
  options?: {
    timeoutMs?: number
    modelOverride?: { provider: string; model: string } | null
    resolveModelOverride?: () => Promise<{ readonly provider: string; readonly model: string } | null> | { readonly provider: string; readonly model: string } | null
  },
): DshLlmAdapter {
  const timeoutMs = options?.timeoutMs ?? 120_000
  let createUserMessage: CreateUserMessageFn | undefined
  let reason: string | undefined = '宿主模型尚未初始化'
  let initialized = false

  const init = async (): Promise<void> => {
    if (initialized) return
    try {
      const modName = ['@deepseek-ai', 'dsh-llm'].join('/')
      const loaded = (await import(/* @vite-ignore */ modName)) as { createUserMessage?: CreateUserMessageFn }
      if (typeof loaded.createUserMessage !== 'function') {
        reason = '无法从宿主获取 createUserMessage'
        return
      }
      createUserMessage = loaded.createUserMessage
      if (ctx.get('llm') === undefined) {
        reason = '宿主未提供 ctx.llm'
        return
      }
      const dynamicOverride = options?.resolveModelOverride ? await Promise.resolve(options.resolveModelOverride()) : null
      if (ctx.get('agentDefaultModel') === undefined && !options?.modelOverride && !dynamicOverride) {
        reason = '宿主未提供 ctx.agentDefaultModel'
        return
      }
      reason = undefined
      initialized = true
    } catch (error) {
      reason = `动态加载宿主 LLM 工具失败：${error instanceof Error ? error.message : String(error)}`
    }
  }

  return {
    get available() {
      return initialized && createUserMessage !== undefined && reason === undefined
    },
    get reason() {
      return reason
    },
    init,
    async completeText(request: LlmRequest, signal: AbortSignal): Promise<LlmResponse> {
      if (!initialized) await init()
      if (createUserMessage === undefined) throw new Error(reason ?? '宿主模型不可用')
      const llm = ctx.get('llm') as LlmServiceLike | undefined
      if (llm === undefined) throw new Error('宿主未提供 ctx.llm')

      const dynamicOverride = options?.resolveModelOverride ? await Promise.resolve(options.resolveModelOverride()) : null
      const chosenOverride = dynamicOverride ?? options?.modelOverride ?? null
      let provider = chosenOverride?.provider.trim() ?? ''
      let model = chosenOverride?.model.trim() ?? ''
      if (provider.length === 0 || model.length === 0) {
        const dm = ctx.get('agentDefaultModel') as DefaultModelLike | undefined
        if (dm === undefined) throw new Error('宿主未提供 ctx.agentDefaultModel')
        const sel = dm.currentSelection()
        provider = sel.provider
        model = sel.model
      }

      const maxTokens = Math.max(request.maxOutputTokens, MIN_OUTPUT_TOKENS)
      const controller = new AbortController()
      const onAbort = (): void => controller.abort(signal.reason)
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => controller.abort(new Error(`记忆整理超时（${String(timeoutMs)}ms）`)), timeoutMs)

      try {
        const call = await llm.prepareCall(
          { provider, model, maxTokens },
          controller.signal,
          (controls) => throttleReasoningControls(controls, request.thinkingBudget),
        )
        const msg = createUserMessage({
          content: [{ type: 'text', text: request.user }],
          source: { kind: 'dsh-narrative-memory', form: `digest:${request.step}` },
        })
        const chunks: unknown[] = []
        for await (const chunk of call.stream({
          ...call.config,
          messages: [msg],
          system: request.system,
          signal: controller.signal,
        })) {
          if (controller.signal.aborted) break
          chunks.push(chunk)
        }
        const inspected = inspectStreamChunks(chunks)
        if (inspected.errorMessage !== null) {
          throw new Error(`模型流错误（${provider}/${model}）：${inspected.errorMessage}`)
        }
        if (inspected.text.trim().length === 0) {
          throw new Error(
            inspected.reasoningChars > 0
              ? `${provider}/${model} 仅输出思考过程而无正文`
              : `${provider}/${model} 返回空正文`,
          )
        }
        return { text: inspected.text, provider, model }
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
      }
    },
  }
}
