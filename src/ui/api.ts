/**
 * Shared client API helpers, Chinese editorial date/stamp formatters,
 * and strict envelope handling (`src/ui/api.ts`).
 */

export const API_PREFIX = '/dsh-narrative-memory/api'

/** Builds an offline local URL for bundled plugin visual assets served by http.ts. */
export function assetUrl(file: string): string {
  return `${API_PREFIX}/assets/${file}`
}

export interface PanelNote {
  readonly index: number
  readonly text: string
  readonly target?: string
  readonly replies: readonly string[]
}

export interface PanelScene {
  readonly id: string
  readonly turn: number
  readonly title: string
  readonly body: string
  readonly provenance: string
  readonly quote?: string
  readonly quoteVerified?: boolean
}

export interface PanelMemory {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly track: string
  readonly provenance: string
  readonly status: string
  readonly workspace: string
  readonly originSessionId: string
  readonly dateStamp: string
  readonly createdAt: string
  readonly body: string
  readonly quote?: string
  readonly tones?: readonly string[]
  readonly pinned: boolean
  readonly supersedes?: readonly string[]
  readonly supersededBy?: string
  readonly supersededReason?: string
  readonly digestedIds?: readonly string[]
  readonly digestedInto?: string
  readonly relatedIds?: readonly string[]
  readonly recallCount?: number
  readonly lastRecalledAt?: string
}

export interface GraphVitality {
  readonly score: number
  readonly phase: 'vivid' | 'settling' | 'faded' | 'dormant'
  readonly ageDays: number
  readonly reason: string
}

export interface GraphNodeItem {
  readonly id: string
  readonly memoryId: string
  readonly label: string
  readonly subtitle: string
  readonly track: 'work' | 'companion'
  readonly kind: string
  readonly status: string
  readonly workspace: string
  readonly originSessionId: string
  readonly dateStamp: string
  readonly pinned: boolean
  readonly degree: number
  readonly community: number
  readonly vitality: GraphVitality
  readonly recallCount: number
  readonly lastRecalledAt?: string
}

export interface GraphEdgeItem {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly kind: 'supersedes' | 'digested' | 'manual' | 'wikilink' | 'inferred'
  readonly label: string
  readonly reason?: string
  readonly score?: number
}

export interface GraphPayload {
  readonly graph: {
    readonly nodes: readonly GraphNodeItem[]
    readonly edges: readonly GraphEdgeItem[]
    readonly hubIds: readonly string[]
    readonly isolatedIds: readonly string[]
    readonly stats: {
      readonly totalNodes: number
      readonly workNodes: number
      readonly companionNodes: number
      readonly hardEdges: number
      readonly inferredEdges: number
      readonly manualEdges: number
      readonly isolatedCount: number
      readonly fadedCount: number
      readonly communityCount: number
    }
  }
  readonly memoriesById: Readonly<Record<string, PanelMemory>>
}

export interface PanelClimate {
  readonly workspace: string
  readonly pitfalls: string
  readonly rhythm: string
  readonly tone: string
  readonly userReferenceLabel: string
  readonly updatedAt: string
}

export interface SessionPagePayload {
  readonly id: string
  readonly shortId: string
  readonly title: string
  readonly vaultTitle: string
  readonly workspace: string
  readonly track: string
  readonly preset: string
  readonly status: string
  readonly turnCount: number
  readonly updatedAt: string
  readonly page: { readonly now: string; readonly facts: string; readonly open: string }
  readonly scenes: readonly PanelScene[]
  readonly notes: readonly PanelNote[]
  readonly dreamEcho?: readonly DreamEchoItem[]
  readonly decisions: readonly PanelMemory[]
  readonly memories: readonly PanelMemory[]
  readonly climate: PanelClimate | null
}

export interface DreamCardItem {
  readonly id: string
  readonly track: 'work' | 'companion'
  readonly kind: 'thread' | 'doubt' | 'drift' | 'revision'
  readonly status: 'active' | 'confirmed' | 'dismissed' | 'expired' | 'superseded'
  readonly title: string
  readonly body: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly dreamRunId: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly fingerprint: string
  readonly expiresAt?: string
  readonly reviewAfter?: string
  readonly suggestedAction?: 'supersede' | 'revisit' | 'archive'
  readonly targetMemoryId?: string
  readonly targetDoc?: 'portrait' | 'us_season'
  readonly suggestedText?: string
  readonly confirmedTargetId?: string
  readonly confirmedAt?: string
  readonly supersededBy?: string
  readonly staleEvidence?: boolean
  readonly staleReason?: string
}

export interface DreamTombstoneItem {
  readonly id: string
  readonly track: 'work' | 'companion'
  readonly kind: 'thread' | 'doubt' | 'drift' | 'revision'
  readonly fingerprint: string
  readonly title: string
  readonly evidenceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly reason: string
  readonly createdAt: string
}

export interface DreamRunSummary {
  readonly runId: string
  readonly track: 'work' | 'companion'
  readonly status: 'running' | 'completed' | 'no_candidates' | 'failed'
  readonly startedAt: string
  readonly finishedAt?: string
  readonly durationMs?: number
  readonly candidateCount: number
  readonly createdDreamIds: readonly string[]
  readonly discarded: readonly { readonly title?: string; readonly reason: string }[]
  readonly warnings: readonly string[]
  readonly model?: string
  readonly error?: string
}

export interface DreamBoardPayload {
  readonly dreams: readonly DreamCardItem[]
  readonly tombstones: readonly DreamTombstoneItem[]
  readonly lastRun: DreamRunSummary | null
  readonly warnings: readonly string[]
}

export interface DreamRunPayload {
  readonly runId: string
  readonly track: 'work' | 'companion'
  readonly status: 'completed' | 'no_candidates'
  readonly createdDreamIds: readonly string[]
  readonly discarded: readonly { readonly title?: string; readonly reason: string }[]
  readonly warnings: readonly string[]
  readonly run: DreamRunSummary
}

export interface DreamEchoItem {
  readonly id: string
  readonly kind: 'thread' | 'doubt' | 'drift'
  readonly title: string
  readonly body: string
  readonly sourceMemoryIds: readonly string[]
  readonly sourceSessionIds: readonly string[]
  readonly createdAt: string
  readonly confidenceHash: string
}

export interface JournalEntryItem {
  readonly id: string
  readonly target: string
  readonly targetId?: string
  readonly actor: string
  readonly timestamp: string
  readonly reason: string
  readonly diffSummary: string
  readonly historyFile?: string
  readonly runType?: string
  readonly event?: string
  readonly track?: string
  readonly meta?: Readonly<Record<string, unknown>>
}

export interface JournalPayload {
  readonly entries: readonly JournalEntryItem[]
  readonly limit: number
}

export interface WorkspaceSummary {
  readonly slug: string
  readonly sessionCount: number
  readonly draftCount?: number
  readonly lastActiveAt: string
  readonly pitfalls: string
  readonly rhythm: string
  readonly tone: string
  readonly userReferenceLabel: string
  readonly climateUpdatedAt: string
  readonly climatePath: string
}

export interface WorkspaceSessionItem {
  readonly id: string
  readonly shortId: string
  readonly title: string
  readonly track: string
  readonly preset: string
  readonly status: string
  readonly turnCount: number
  readonly sceneCount: number
  readonly updatedAt: string
  readonly formed: boolean
}

export interface NeighborhoodEdge {
  readonly relation: string
  readonly targetId: string
  readonly label: string
  readonly excerpt: string
  readonly status?: string
}

export interface ContrastExampleItem {
  readonly aspect: string
  readonly prefer: string
  readonly avoid: string
  readonly why: string
}

export interface StylePayload {
  readonly source: 'file' | 'default' | 'corrupted'
  readonly error?: string
  readonly rawText?: string
  readonly style: {
    readonly version: number
    readonly userReferenceLabel: string
    readonly personaSupplement?: string
    readonly writingFloor: readonly string[]
    readonly contrastExamples: readonly ContrastExampleItem[]
  }
  readonly defaults?: {
    readonly writingFloor: readonly string[]
    readonly contrastExamples: readonly ContrastExampleItem[]
  }
}

export interface RuntimeSettingDefinition {
  readonly key: string
  readonly label: string
  readonly description: string
  readonly kind: 'number' | 'boolean' | 'string'
  readonly defaultValue: number | boolean | string
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly unit?: string
  readonly displayDivisor?: number
  readonly placeholder?: string
}

export interface HostModelOptionItem {
  readonly id: string
  readonly label: string
}

export interface RuntimeSettingsPayload {
  readonly file: {
    readonly status: 'missing' | 'ok' | 'corrupted'
    readonly error?: string
    readonly values: Readonly<Record<string, number | boolean | string>>
    readonly warnings: readonly string[]
  }
  readonly plugin: Readonly<Record<string, number | boolean | string>>
  readonly defaults: Readonly<Record<string, number | boolean | string>>
  readonly effective: Readonly<Record<string, number | boolean | string>>
  readonly sources: Readonly<Record<string, 'file' | 'plugin' | 'default'>>
  readonly definitions: readonly RuntimeSettingDefinition[]
  readonly host: {
    readonly vaultPath: string
    readonly enablePromptSection: boolean
    readonly enableTools: boolean
    readonly enableTurnCapture: boolean
    readonly companionPresets: readonly string[]
    readonly companionWorkspaces: readonly string[]
  } | null
  readonly hostModels?: {
    readonly defaultModel: string | null
    readonly availableModels: readonly HostModelOptionItem[]
  } | null
}

export interface RecallPreviewHit {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly track: 'work' | 'companion'
  readonly status: string
  readonly score: number
  readonly excerpt: string
  readonly included: boolean
  readonly edges: readonly { readonly relation: string; readonly label: string; readonly excerpt: string }[]
}

export interface RecallPreviewPayload {
  readonly query: string
  readonly track: 'work' | 'companion'
  readonly totalTokens: number
  readonly budgetTokens: number
  readonly includedCount: number
  readonly omittedCount: number
  readonly hits: readonly RecallPreviewHit[]
}

export interface ApiResult<T> {
  readonly ok: boolean
  readonly value?: T
  readonly error?: string
  readonly message?: string
  readonly status?: number
}

export async function apiRequest<T>(
  path: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown },
): Promise<ApiResult<T>> {
  const method = options?.method ?? 'GET'
  try {
    const resp = await fetch(`${API_PREFIX}${path}`, {
      method,
      headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify(options?.body ?? {}) : undefined,
    })
    const parsed = (await resp.json().catch(() => ({}))) as Record<string, unknown>
    if (parsed['ok'] === true) {
      return { ok: true, value: parsed['value'] as T, status: resp.status }
    }
    const errCode = typeof parsed['error'] === 'string' ? parsed['error'] : `http_${String(resp.status)}`
    const msg =
      errCode === 'route_not_found'
        ? `宿主仍是旧进程（未注册路由 ${String(parsed['message'] ?? path)}），请重启 DSH 后再试。`
        : typeof parsed['message'] === 'string'
          ? parsed['message']
          : `请求失败（HTTP ${String(resp.status)}）`
    return { ok: false, error: errCode, message: msg, status: resp.status }
  } catch (err) {
    return {
      ok: false,
      error: 'network_error',
      message: err instanceof Error ? err.message : '无法连接宿主插件接口',
    }
  }
}

const CN_MONTHS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const CN_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

function cnDay(n: number): string {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
  if (n <= 10) return n === 10 ? '十' : (digits[n] ?? String(n))
  if (n < 20) return `十${digits[n - 10] ?? ''}`
  const tens = Math.floor(n / 10)
  const ones = n % 10
  return `${digits[tens] ?? ''}十${ones === 0 ? '' : (digits[ones] ?? '')}`
}

export function formatCnDate(d?: Date): string {
  const now = d instanceof Date ? d : new Date()
  const month = CN_MONTHS[now.getMonth()] ?? String(now.getMonth() + 1)
  return `${month}月${cnDay(now.getDate())}日 · ${CN_WEEKDAYS[now.getDay()] ?? ''}`
}

export function formatShortStubDate(isoOrStamp: string): string {
  const clean = isoOrStamp.replace(/[^0-9]/g, '')
  if (clean.length >= 8) return `${clean.slice(0, 4)}.${clean.slice(4, 6)}.${clean.slice(6, 8)}`
  return isoOrStamp.slice(0, 10) || '—'
}

export function shortTicketCode(id: string): string {
  const parts = id.split('-')
  return (parts[2] ?? parts[parts.length - 1] ?? id.slice(0, 4)).toUpperCase().slice(0, 6)
}

export function kindLabel(kind: string): string {
  if (kind === 'decision') return '决定'
  if (kind === 'verbatim') return '原话'
  if (kind === 'habit') return '习惯'
  if (kind === 'motif') return '织线'
  if (kind === 'note') return '手记'
  return kind || '手记'
}

export function provLabel(prov: string): string {
  if (prov === 'original') return '原话'
  if (prov === 'migrated') return '迁入'
  if (prov === 'derived') return '整理'
  return prov || ''
}

export function trackLabel(track: string): string {
  return track === 'companion' ? '陪伴' : '工作'
}

export function relationLabel(rel: string): string {
  if (rel === 'supersedes') return '推翻旧认知'
  if (rel === 'superseded_by') return '已被新决定取代'
  if (rel === 'digested_from') return '织合自旧事'
  if (rel === 'digested_into') return '已归入织线'
  if (rel === 'origin_session') return '出自会话'
  if (rel === 'user_note') return '她的页边批注'
  if (rel === 'manual_link') return '手牵关联'
  return rel
}

export function isSubmitKey(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && e.key === 'Enter'
}

export function computeParagraphDiff(prevText: string, nextText: string): { kind: 'del' | 'add'; text: string }[] {
  const split = (s: string) =>
    s
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0)
  const prev = split(prevText)
  const next = split(nextText)
  const prevSet = new Set(prev)
  const nextSet = new Set(next)
  const rows: { kind: 'del' | 'add'; text: string }[] = []
  for (const p of prev) {
    if (!nextSet.has(p)) rows.push({ kind: 'del', text: p })
  }
  for (const p of next) {
    if (!prevSet.has(p)) rows.push({ kind: 'add', text: p })
  }
  return rows
}
