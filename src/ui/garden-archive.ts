/**
 * Left Panel: «Memory Garden» (`src/ui/garden-archive.ts`)
 * Six classical editorial panes:
 *   01 工作区（气候编辑 + 一会话即一本书精装书架与五章藏书阅读器）
 *   02 全库（巴别典藏馆：暗底鎏金邮票卡片墙 / 折叠名录 + 置顶 + 1 跳脉络 + 冷库唤醒）
 *   03 图谱（记忆关系星图：离线可解释推断 + 局部聚焦 + 两点寻路 + 双轨新陈代谢）
 *   04 视界（Horizon 底盘可写 + 本季只读 + 近 6 代纯正文快照对比）
 *   05 我们（Us 底盘可写 + 陪伴近况只读）
 *   06 笔法（记事笔法、自定义写法参考与预设补充 + style.json 损坏只读保护）
 */

import './react-env.js'
import {
  apiRequest,
  assetUrl,
  computeParagraphDiff,
  formatCnDate,
  formatShortStubDate,
  isSubmitKey,
  kindLabel,
  shortTicketCode,
  trackLabel,
  type ContrastExampleItem,
  type DreamBoardPayload,
  type DreamCardItem,
  type DreamRunPayload,
  type DreamTombstoneItem,
  type JournalEntryItem,
  type JournalPayload,
  type NeighborhoodEdge,
  type PanelMemory,
  type RuntimeSettingsPayload,
  type SessionPagePayload,
  type StylePayload,
  type WorkspaceSessionItem,
  type WorkspaceSummary,
} from './api.js'
import type { VNode } from './react-env.js'
import { GardenAtlasPane } from './garden-atlas.js'
import {
  BotanicalFlourish,
  CollectorTicket,
  FrameCorners,
  OpenBookFolio,
  PROP_ASSETS,
  SessionBookCard,
  SpecimenCrest,
  type BookChapterKey,
} from './theme.js'

type PaneId = 'workspaces' | 'vault' | 'atlas' | 'horizon' | 'us' | 'garden' | 'dream' | 'settings'
type NoticeState = { area: 'global' | 'climate' | 'vault' | 'horizon' | 'us' | 'style' | 'settings' | 'dream'; text: string } | null

/** Guard against stale `/workspace-sessions` responses after a quick close/switch. */
let wsRequestSeq = 0

function visibleCharCount(text: string): number {
  return text.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, '').length
}

function dreamKindLabel(kind: string): string {
  if (kind === 'thread') return '跨场线索'
  if (kind === 'doubt') return '旧记忆重审'
  if (kind === 'drift') return '漂流念头'
  if (kind === 'revision') return '底稿改写'
  return kind
}

function dreamDocLabel(doc: string | undefined): string {
  if (doc === 'portrait') return 'Portrait（协作画像）'
  if (doc === 'us_season') return 'Us 近况'
  return doc ?? '—'
}

function dreamStatusLabel(status: string): string {
  if (status === 'active') return '待确认'
  if (status === 'confirmed') return '已确认'
  if (status === 'dismissed') return '已驳回'
  if (status === 'expired') return '已过期'
  if (status === 'superseded') return '已取代'
  return status
}

function dreamActionLabel(action: string | undefined): string {
  if (action === 'supersede') return '标作废'
  if (action === 'revisit') return '追加后来再看'
  if (action === 'archive') return '沉入冷库'
  return '无动作'
}

function dreamRunStatusLabel(status: string): string {
  if (status === 'completed') return '完成'
  if (status === 'no_candidates') return '无候选'
  if (status === 'failed') return '失败'
  if (status === 'running') return '进行中'
  return status
}

function dreamActorLabel(actor: string): string {
  if (actor === 'human') return '人工'
  if (actor === 'model') return '模型'
  if (actor === 'system') return '系统'
  return actor
}

function dreamJournalEventLabel(entry: JournalEntryItem): string {
  if (entry.event === 'digest.run') return '单场整理'
  if (entry.event === 'dream.run') return '做梦'
  if (entry.event === 'dream.confirm') return '固化/采纳'
  if (entry.event === 'dream.dismiss') return '驳回'
  if (entry.event === 'dream.expire') return '过期'
  if (entry.event === 'dream.dedupe') return '去重'
  if (entry.event === 'dream.suppress') return '墓碑抑制'
  if (entry.event === 'dream.tombstone') return '解除抑制'
  if (entry.event === 'dream.delete') return '删除梦记'
  if (entry.target === 'memory') return '记忆'
  return entry.target
}

export function GardenArchivePage(): VNode {
  const [pane, setPane] = useState<PaneId>('workspaces')
  const [notice, setNotice] = useState<NoticeState>(null)
  const [busy, setBusy] = useState(false)

  // 01 Workspaces + Historical Sessions
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceSummary[]>([])
  const [selectedWs, setSelectedWs] = useState('')
  const [climateDraft, setClimateDraft] = useState({ pitfalls: '', rhythm: '', tone: '' })
  const [wsSessions, setWsSessions] = useState<readonly WorkspaceSessionItem[]>([])
  const [previewSession, setPreviewSession] = useState<SessionPagePayload | null>(null)

  // 02 Collector's Vault (Babel)
  const [vaultMemories, setVaultMemories] = useState<readonly PanelMemory[]>([])
  const [pinnedInfo, setPinnedInfo] = useState({ max: 3, active: 0 })
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [viewMode, setViewMode] = useState<'list' | 'tickets'>('tickets')
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [hoodById, setHoodById] = useState<Record<string, readonly NeighborhoodEdge[]>>({})

  // 03 Horizon
  const [horizon, setHorizon] = useState<{
    standing: string
    season: string
    version: number
    seasonMaxChars: number
    snapshots: readonly string[]
  } | null>(null)
  const [hStandingDraft, setHStandingDraft] = useState('')
  const [snapView, setSnapView] = useState<{ name: string; content: string; standing?: string; season?: string } | null>(null)

  // 04 Us
  const [usDoc, setUsDoc] = useState<{ standing: string; season: string; seasonMaxChars: number } | null>(null)
  const [usDraft, setUsDraft] = useState('')

  // 05 Pen & Memory Style Settings
  const [styleState, setStyleState] = useState<StylePayload | null>(null)
  const [styleDraft, setStyleDraft] = useState<{
    userReferenceLabel: string
    personaSupplement: string
    writingFloorText: string
    contrastExamples: ContrastExampleItem[]
  }>({ userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] })

  // 02 Vault superseded visibility & two-step delete confirmation (appended at tail to keep hook indices stable)
  const [showSuperseded, setShowSuperseded] = useState(false)
  const [confirmDeleteMem, setConfirmDeleteMem] = useState<string | null>(null)
  // 01 Bookshelf cover wall & opened reading book chapter
  const [shelfView, setShelfView] = useState<'books' | 'list'>('books')
  const [bookChapter, setBookChapter] = useState<BookChapterKey>('now')
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [archivedOpen, setArchivedOpen] = useState(false)
  // 06 Runtime settings collapsible section (appended at tail to keep hook indices stable)
  const [settingsState, setSettingsState] = useState<RuntimeSettingsPayload | null>(null)
  const [settingsDraft, setSettingsDraft] = useState<Record<string, number | boolean>>({})
  // 07 Dream layer (appended at tail to keep hook indices stable: 30..36)
  const [dreamTrack, setDreamTrack] = useState<'work' | 'companion'>('work')
  const [dreamBoard, setDreamBoard] = useState<DreamBoardPayload | null>(null)
  const [dreamJournal, setDreamJournal] = useState<JournalPayload | null>(null)
  const [dreamBusy, setDreamBusy] = useState(false)
  const [dreamLedgerOpen, setDreamLedgerOpen] = useState(false)
  const [dreamConfirmId, setDreamConfirmId] = useState<string | null>(null)
  const [dreamShowEnded, setDreamShowEnded] = useState(false)
  const [dreamDeleteId, setDreamDeleteId] = useState<string | null>(null)
  const [dreamThreadInsightOnly, setDreamThreadInsightOnly] = useState(false)

  const loadWorkspaces = async (): Promise<void> => {
    const res = await apiRequest<{ workspaces: WorkspaceSummary[] }>('/workspaces')
    if (res.ok && res.value) setWorkspaces(res.value.workspaces)
  }

  const openWorkspace = async (ws: WorkspaceSummary): Promise<void> => {
    if (selectedWs === ws.slug) {
      wsRequestSeq += 1
      setSelectedWs('')
      setClimateDraft({ pitfalls: '', rhythm: '', tone: '' })
      setWsSessions([])
      setPreviewSession(null)
      if (notice?.area === 'climate') setNotice(null)
      return
    }
    const seq = (wsRequestSeq += 1)
    setSelectedWs(ws.slug)
    setClimateDraft({ pitfalls: ws.pitfalls, rhythm: ws.rhythm, tone: ws.tone })
    setPreviewSession(null)
    const res = await apiRequest<{ sessions: WorkspaceSessionItem[] }>(
      `/workspace-sessions?slug=${encodeURIComponent(ws.slug)}`,
    )
    if (seq !== wsRequestSeq) return
    if (res.ok && res.value) setWsSessions(res.value.sessions)
  }

  const openHistoricalSession = async (nsId: string): Promise<void> => {
    const res = await apiRequest<SessionPagePayload>(`/session-page?hostId=${encodeURIComponent(nsId)}`)
    if (res.ok && res.value) {
      const p = res.value
      const defaultCh: BookChapterKey =
        p.page.now || p.page.open || p.page.facts
          ? 'now'
          : p.memories.length > 0
            ? 'memories'
            : p.decisions.length > 0
              ? 'decisions'
              : p.notes.length > 0
                ? 'notes'
                : p.scenes.length > 0
                  ? 'scenes'
                  : 'now'
      setBookChapter(defaultCh)
      setPreviewSession(p)
    } else {
      setNotice({ area: 'global', text: res.message ?? '无法读取历史会话本' })
    }
  }

  const loadVault = async (): Promise<void> => {
    const res = await apiRequest<{ memories: PanelMemory[]; maxPinnedItems: number; activePinnedCount: number }>('/vault')
    if (res.ok && res.value) {
      setVaultMemories(res.value.memories)
      setPinnedInfo({ max: res.value.maxPinnedItems, active: res.value.activePinnedCount })
    }
  }

  const loadHorizon = async (): Promise<void> => {
    const res = await apiRequest<{
      standing: string
      season: string
      version: number
      seasonMaxChars: number
      snapshots: readonly string[]
    }>('/horizon')
    if (res.ok && res.value) {
      setHorizon(res.value)
      setHStandingDraft(res.value.standing)
    }
  }

  const loadUs = async (): Promise<void> => {
    const res = await apiRequest<{ standing: string; season: string; seasonMaxChars: number }>('/us')
    if (res.ok && res.value) {
      setUsDoc(res.value)
      setUsDraft(res.value.standing)
    }
  }

  const loadStyle = async (): Promise<void> => {
    const res = await apiRequest<StylePayload>('/style')
    if (res.ok && res.value) {
      setStyleState(res.value)
      setStyleDraft({
        userReferenceLabel: res.value.style.userReferenceLabel,
        personaSupplement: res.value.style.personaSupplement ?? '',
        writingFloorText: res.value.style.writingFloor.join('\n'),
        contrastExamples: res.value.style.contrastExamples.map((x) => ({ ...x })),
      })
    }
  }

  const loadSettings = async (): Promise<void> => {
    const res = await apiRequest<RuntimeSettingsPayload>('/settings')
    if (res.ok && res.value) {
      setSettingsState(res.value)
      setSettingsDraft({ ...res.value.effective })
    } else {
      setNotice({ area: 'settings', text: res.message ?? '读取运行设置失败' })
    }
  }

  const loadDreams = async (track: 'work' | 'companion'): Promise<void> => {
    const [boardRes, ledgerRes] = await Promise.all([
      apiRequest<DreamBoardPayload>(`/dreams?track=${track}`),
      apiRequest<JournalPayload>('/journal?limit=60'),
    ])
    if (boardRes.ok && boardRes.value) {
      setDreamBoard(boardRes.value)
    } else {
      setNotice({ area: 'dream', text: boardRes.message ?? '读取梦层失败' })
    }
    if (ledgerRes.ok && ledgerRes.value) {
      setDreamJournal(ledgerRes.value)
    } else if (boardRes.ok) {
      setNotice({ area: 'dream', text: ledgerRes.message ?? '读取整理账本失败' })
    }
  }

  useEffect(() => {
    setNotice(null)
    if (pane === 'workspaces') void loadWorkspaces()
    else if (pane === 'vault') void loadVault()
    else if (pane === 'horizon') void loadHorizon()
    else if (pane === 'us') void loadUs()
    else if (pane === 'garden') void loadStyle()
    else if (pane === 'dream') void loadDreams(dreamTrack)
    else if (pane === 'settings') void loadSettings()
  }, [pane])

  const saveClimate = async (): Promise<void> => {
    if (!selectedWs || busy) return
    setBusy(true)
    const res = await apiRequest('/workspace-climate', {
      method: 'POST',
      body: { slug: selectedWs, ...climateDraft },
    })
    setBusy(false)
    setNotice({ area: 'climate', text: res.ok ? `已保存 ${selectedWs} 气候。` : (res.message ?? '保存失败') })
    if (res.ok) await loadWorkspaces()
  }

  const refreshWsSessions = async (slug: string): Promise<void> => {
    if (slug.length === 0) return
    const res = await apiRequest<{ sessions: WorkspaceSessionItem[] }>(
      `/workspace-sessions?slug=${encodeURIComponent(slug)}`,
    )
    if (res.ok && res.value) setWsSessions(res.value.sessions)
  }

  const deleteEmptySession = async (nsId: string): Promise<void> => {
    const res = await apiRequest<{ deleted: boolean }>('/session-delete-empty', {
      method: 'POST',
      body: { hostId: nsId },
    })
    if (!res.ok) {
      setNotice({ area: 'global', text: res.message ?? '删除空会话本失败' })
      return
    }
    if (previewSession?.id === nsId) setPreviewSession(null)
    setNotice({ area: 'global', text: '已物理删除空会话本，不留墓碑。' })
    await refreshWsSessions(selectedWs)
    await loadWorkspaces()
  }

  const deleteDraftSession = async (nsId: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    await deleteEmptySession(nsId)
    setBusy(false)
  }

  const clearDrafts = async (ids: readonly string[]): Promise<void> => {
    if (busy || ids.length === 0) return
    setBusy(true)
    let removed = 0
    let failed = ''
    for (const id of ids) {
      const res = await apiRequest<{ deleted: boolean }>('/session-delete-empty', {
        method: 'POST',
        body: { hostId: id },
      })
      if (res.ok) removed += 1
      else failed = res.message ?? '删除失败'
      if (previewSession?.id === id) setPreviewSession(null)
    }
    setBusy(false)
    setNotice({
      area: 'global',
      text: failed.length > 0 ? `已清理 ${String(removed)} 篇；${failed}` : `已清空 ${String(removed)} 篇未成册草稿。`,
    })
    await refreshWsSessions(selectedWs)
    await loadWorkspaces()
  }

  const setSessionArchived = async (nsId: string, archived: boolean): Promise<void> => {
    if (busy) return
    setBusy(true)
    const res = await apiRequest<{ id: string; status: string }>('/session-archive', {
      method: 'POST',
      body: { hostId: nsId, archived },
    })
    setBusy(false)
    if (!res.ok) {
      setNotice({ area: 'global', text: res.message ?? '更新书架状态失败' })
      return
    }
    setNotice({
      area: 'global',
      text: archived
        ? '已移出书架；记忆卡片完整保留，可在下方「已移出书架」抽屉再查看。'
        : '已放回书架。',
    })
    if (previewSession?.id === nsId) {
      setPreviewSession({ ...previewSession, status: archived ? 'archived' : 'active' })
    }
    await refreshWsSessions(selectedWs)
    await loadWorkspaces()
  }

  const togglePin = async (m: PanelMemory): Promise<void> => {
    setBusy(true)
    const res = await apiRequest<{ maxPinnedItems: number; activePinnedCount: number }>('/memory-pin', {
      method: 'POST',
      body: { id: m.id, pinned: !m.pinned },
    })
    setBusy(false)
    if (res.ok && res.value) {
      setPinnedInfo({ max: res.value.maxPinnedItems, active: res.value.activePinnedCount })
      setNotice({
        area: 'vault',
        text: !m.pinned
          ? `已置顶（开场只带最近 ${String(res.value.maxPinnedItems)} 条，当前本轨已置顶 ${String(res.value.activePinnedCount)} 条）。`
          : '已取消置顶。',
      })
      await loadVault()
    } else {
      setNotice({ area: 'vault', text: res.message ?? '置顶失败' })
    }
  }

  const toggleHood = async (id: string): Promise<void> => {
    if (hoodById[id] !== undefined) {
      const copy = { ...hoodById }
      delete copy[id]
      setHoodById(copy)
      return
    }
    const res = await apiRequest<{ edges: readonly NeighborhoodEdge[] }>(
      `/memory-neighborhood?id=${encodeURIComponent(id)}`,
    )
    if (res.ok && res.value) {
      setHoodById((prev) => ({ ...prev, [id]: res.value!.edges }))
    }
  }

  const saveHorizonStanding = async (): Promise<void> => {
    setBusy(true)
    const res = await apiRequest('/horizon', { method: 'POST', body: { standing: hStandingDraft } })
    setBusy(false)
    setNotice({ area: 'horizon', text: res.ok ? '已保存常驻底盘（已留存上一代备份）。' : (res.message ?? '保存失败') })
    if (res.ok) await loadHorizon()
  }

  const loadSnapshot = async (name: string): Promise<void> => {
    const res = await apiRequest<{ name: string; content: string; standing?: string; season?: string }>(
      `/horizon-snapshot?name=${encodeURIComponent(name)}`,
    )
    if (res.ok && res.value) setSnapView(res.value)
  }

  const saveUsStanding = async (): Promise<void> => {
    setBusy(true)
    const res = await apiRequest('/us', { method: 'POST', body: { standing: usDraft } })
    setBusy(false)
    setNotice({ area: 'us', text: res.ok ? '已保存「我们」关系底盘。' : (res.message ?? '保存失败') })
    if (res.ok) await loadUs()
  }

  const saveGardenStyle = async (backupAndResetCorrupted = false): Promise<void> => {
    setBusy(true)
    const lines = styleDraft.writingFloorText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
    const res = await apiRequest('/style', {
      method: 'POST',
      body: {
        backupAndResetCorrupted,
        style: {
          version: styleState?.style.version ?? 4,
          userReferenceLabel: styleDraft.userReferenceLabel.trim() || '她',
          ...(styleDraft.personaSupplement.trim().length > 0
            ? { personaSupplement: styleDraft.personaSupplement.trim() }
            : {}),
          writingFloor: lines,
          contrastExamples: styleDraft.contrastExamples,
        },
      },
    })
    setBusy(false)
    if (res.ok) {
      setNotice({
        area: 'style',
        text: backupAndResetCorrupted ? '已备份损坏原稿并写入新配置。' : '已写入 .narrative/style.json。',
      })
      await loadStyle()
    } else {
      setNotice({ area: 'style', text: res.message ?? '保存配置失败' })
    }
  }

  const saveRuntimeSettings = async (reset: boolean): Promise<void> => {
    if (busy || settingsState === null) return
    let body: Record<string, unknown>
    if (reset) {
      body = { reset: true }
    } else {
      const values: Record<string, number | boolean | null> = {}
      for (const def of settingsState.definitions) {
        const draftValue = settingsDraft[def.key]
        if (draftValue === undefined) continue
        const effectiveValue = settingsState.effective[def.key]
        if (draftValue === effectiveValue) continue
        if (settingsState.sources[def.key] === 'file') {
          const pluginValue = settingsState.plugin[def.key]
          const lowerValue = pluginValue !== undefined ? pluginValue : settingsState.defaults[def.key]
          if (draftValue === lowerValue) {
            values[def.key] = null
            continue
          }
        }
        values[def.key] = draftValue
      }
      if (Object.keys(values).length === 0) {
        setNotice({ area: 'settings', text: '没有需要保存的改动。' })
        return
      }
      body = { values }
    }
    setBusy(true)
    const res = await apiRequest<RuntimeSettingsPayload>('/settings', { method: 'POST', body })
    setBusy(false)
    if (res.ok && res.value) {
      setSettingsState(res.value)
      setSettingsDraft({ ...res.value.effective })
      setNotice({
        area: 'settings',
        text: reset ? '已恢复默认：库内设置覆盖已清空。' : '已保存运行设置（下一次会话 / 整理生效）。',
      })
    } else {
      setNotice({ area: 'settings', text: res.message ?? '保存运行设置失败' })
    }
  }

  const renderRuntimeSettings = (): VNode => {
    if (settingsState === null) {
      return h('div', { className: 'nm-muted' }, '读取运行设置中…')
    }
    const sourceLabel = (source: string): string =>
      source === 'file' ? '库内设置' : source === 'plugin' ? '插件配置' : '默认值'
    const rows = settingsState.definitions.map((def) => {
      const divisor = def.displayDivisor ?? 1
      const draftValue = settingsDraft[def.key] ?? settingsState.effective[def.key] ?? def.defaultValue
      const source = settingsState.sources[def.key] ?? 'default'
      let hint = ''
      if (def.kind === 'boolean') {
        hint = `默认${def.defaultValue ? '开启' : '关闭'}`
      } else {
        hint = `默认 ${String(Number(def.defaultValue) / divisor)}${def.unit ?? ''}`
        if (def.min !== undefined && def.max !== undefined) {
          hint += ` · 范围 ${String(def.min / divisor)}–${String(def.max / divisor)}${def.unit ?? ''}`
        }
      }
      const control = def.kind === 'boolean'
        ? h('input', {
            type: 'checkbox',
            checked: Boolean(draftValue),
            onChange: (e: Event) =>
              setSettingsDraft({ ...settingsDraft, [def.key]: (e.target as HTMLInputElement).checked }),
          })
        : h('input', {
            className: 'nm-input',
            type: 'number',
            min: def.min !== undefined ? def.min / divisor : undefined,
            max: def.max !== undefined ? def.max / divisor : undefined,
            step: def.step !== undefined ? def.step / divisor : 1,
            value: String(Number(draftValue) / divisor),
            onInput: (e: Event) => {
              const raw = (e.target as HTMLInputElement).value.trim()
              const parsed = Number(raw)
              if (raw.length === 0 || !Number.isFinite(parsed)) return
              setSettingsDraft({ ...settingsDraft, [def.key]: Math.round(parsed * divisor) })
            },
          })
      return h(
        'div',
        { key: def.key, className: 'nm-setting-row' },
        h(
          'div',
          { className: 'nm-setting-head' },
          h('span', { className: 'nm-setting-label' }, def.label),
          h('span', { className: 'nm-setting-source' }, sourceLabel(source)),
        ),
        h('div', { className: 'nm-setting-key' }, def.key),
        h('div', { className: 'nm-setting-control' }, control),
        h('div', { className: 'nm-setting-desc' }, def.description),
        h('div', { className: 'nm-setting-hint' }, hint),
      )
    })
    const host = settingsState.host
    const hostRows = host === null
      ? []
      : [
          h('div', { key: 'vault', className: 'nm-setting-host-row' }, `vaultPath：${host.vaultPath}`),
          h(
            'div',
            { key: 'flags', className: 'nm-setting-host-row' },
            `提示词段：${host.enablePromptSection ? '开' : '关'} · 模型工具：${host.enableTools ? '开' : '关'} · 轮次采集：${host.enableTurnCapture ? '开' : '关'}`,
          ),
          h(
            'div',
            { key: 'presets', className: 'nm-setting-host-row' },
            `陪伴预设：${host.companionPresets.length > 0 ? host.companionPresets.join('、') : '（空）'} · 陪伴工作区：${host.companionWorkspaces.length > 0 ? host.companionWorkspaces.join('、') : '（空）'}`,
          ),
        ]
    return h(
      'div',
      { className: 'nm-settings' },
      settingsState.file.status === 'corrupted'
        ? h(
            'div',
            { className: 'nm-alert-warn' },
            `检测到 .narrative/settings.json 损坏，已安全回退到插件配置 / 默认值：${settingsState.file.error ?? 'JSON 格式有误'}。保存会覆盖并留下备份。`,
          )
        : null,
      settingsState.file.warnings.length > 0
        ? h('div', { className: 'nm-alert-warn' }, `读取 .narrative/settings.json 有提示：${settingsState.file.warnings.join('；')}`)
        : null,
      h(
        'div',
        { className: 'nm-muted', style: { marginTop: '8px' } },
        '这些是库内运行参数：库内显式保存的值 > DSH 插件配置 > 默认值。改动在下一次会话 / 整理生效，无需重载插件。',
      ),
      h('div', { className: 'nm-settings-grid' }, ...rows),
      host !== null
        ? h(
            'div',
            { className: 'nm-setting-host' },
            h('div', { className: 'nm-muted', style: { marginBottom: '4px' } }, '宿主级只读（请在 DSH 插件配置中修改）'),
            ...hostRows,
          )
        : null,
      h(
        'div',
        { className: 'nm-row', style: { marginTop: '12px' } },
        h(
          'button',
          { type: 'button', className: 'nm-btn', disabled: busy, onClick: () => void saveRuntimeSettings(false) },
          '保存运行设置',
        ),
        h(
          'button',
          { type: 'button', className: 'nm-btn nm-btn-ghost', disabled: busy, onClick: () => void saveRuntimeSettings(true) },
          '恢复默认（清空库内覆盖）',
        ),
        notice?.area === 'settings'
          ? h('span', { className: 'nm-inline-msg' }, notice.text)
          : h('span', { className: 'nm-muted' }, '写入 .narrative/settings.json'),
      ),
    )
  }

  const switchDreamTrack = (next: 'work' | 'companion'): void => {
    if (next === dreamTrack) return
    setDreamTrack(next)
    setDreamBoard(null)
    setDreamConfirmId(null)
    setDreamThreadInsightOnly(false)
    setNotice(null)
    void loadDreams(next)
  }

  const runDreamNow = async (): Promise<void> => {
    if (dreamBusy || busy) return
    setDreamBusy(true)
    setDreamConfirmId(null)
    setDreamThreadInsightOnly(false)
    const res = await apiRequest<DreamRunPayload>('/dreams/run', {
      method: 'POST',
      body: { track: dreamTrack },
    })
    setDreamBusy(false)
    if (res.ok && res.value) {
      if (res.value.status === 'no_candidates') {
        setNotice({ area: 'dream', text: '这一轨暂时没有可做的梦：候选为 0，没有调用模型。' })
      } else if (res.value.discarded.length > 0) {
        setNotice({
          area: 'dream',
          text: `做完一场梦：留下 ${String(res.value.createdDreamIds.length)} 张梦记，丢弃 ${String(res.value.discarded.length)} 张。`,
        })
      } else {
        setNotice({
          area: 'dream',
          text: `做完一场梦：留下 ${String(res.value.createdDreamIds.length)} 张梦记。`,
        })
      }
    } else {
      setNotice({ area: 'dream', text: res.message ?? '做梦失败' })
    }
    await loadDreams(dreamTrack)
  }

  const submitDreamConfirm = async (
    dream: DreamCardItem,
    targetKind?: 'habit' | 'motif',
  ): Promise<void> => {
    if (dreamBusy) return
    const insightOnly = dream.kind === 'thread' && dreamThreadInsightOnly
    setDreamBusy(true)
    const res = await apiRequest<{ kind: string; createdMemoryId?: string; targetDoc?: string }>(
      '/dreams/confirm',
      {
        method: 'POST',
        body: {
          dreamId: dream.id,
          ...(targetKind === undefined ? {} : { targetKind }),
          ...(dream.kind === 'thread' ? { mergeSources: !insightOnly } : {}),
        },
      },
    )
    setDreamBusy(false)
    setDreamConfirmId(null)
    setDreamThreadInsightOnly(false)
    if (res.ok) {
      setNotice({
        area: 'dream',
        text:
          dream.kind === 'thread'
            ? insightOnly
              ? `已确认固化：新建${targetKind === 'motif' ? '织线' : '习惯'}记忆 ${res.value?.createdMemoryId ?? ''}；仅采纳视角，源手记保持原状。`
              : `已确认固化：新建${targetKind === 'motif' ? '织线' : '习惯'}记忆 ${res.value?.createdMemoryId ?? ''}。`
            : dream.kind === 'revision'
              ? `已确认改写并写入 ${dreamDocLabel(res.value?.targetDoc ?? dream.targetDoc)}；旧稿已留历史备份。`
              : `已采纳建议（${dreamActionLabel(dream.suggestedAction)}）。`,
      })
    } else {
      setNotice({ area: 'dream', text: res.message ?? '确认失败' })
    }
    await loadDreams(dreamTrack)
  }

  const submitDreamDismiss = async (dream: DreamCardItem): Promise<void> => {
    if (dreamBusy) return
    setDreamBusy(true)
    const res = await apiRequest('/dreams/dismiss', {
      method: 'POST',
      body: { dreamId: dream.id },
    })
    setDreamBusy(false)
    setDreamConfirmId(null)
    setNotice({
      area: 'dream',
      text: res.ok
        ? dream.kind === 'drift'
          ? '已记下「知道了」，并写入抑制墓碑。'
          : '已驳回并写入抑制墓碑。'
        : (res.message ?? '驳回失败'),
    })
    await loadDreams(dreamTrack)
  }

  const submitDreamDelete = async (dream: DreamCardItem): Promise<void> => {
    if (dreamBusy) return
    setDreamBusy(true)
    const res = await apiRequest('/dreams/delete', {
      method: 'POST',
      body: { dreamId: dream.id },
    })
    setDreamBusy(false)
    setDreamDeleteId(null)
    setDreamConfirmId(null)
    setNotice({
      area: 'dream',
      text: res.ok ? `已删除梦记：${dream.title}` : (res.message ?? '删除失败'),
    })
    await loadDreams(dreamTrack)
  }

  const submitDreamRemoveTombstone = async (tombstone: DreamTombstoneItem): Promise<void> => {
    if (dreamBusy) return
    setDreamBusy(true)
    const res = await apiRequest('/dreams/tombstone/remove', {
      method: 'POST',
      body: { tombstoneId: tombstone.id },
    })
    setDreamBusy(false)
    setNotice({
      area: 'dream',
      text: res.ok
        ? `已解除抑制：${tombstone.title || tombstone.kind}。之后相同证据可以再次被提出。`
        : (res.message ?? '解除抑制失败'),
    })
    await loadDreams(dreamTrack)
  }

  const renderDreamConfirmBox = (dream: DreamCardItem): VNode => {
    if (dream.kind === 'revision') {
      return h(
        'div',
        { className: 'nm-dream-confirm' },
        h(
          'div',
          { className: 'nm-dream-sub' },
          `二次确认：将用这份完整改写替换 ${dreamDocLabel(dream.targetDoc)} 的当前正文；原稿会存入历史备份。`,
        ),
        h(
          'div',
          { className: 'nm-dream-sub' },
          `建议正文：${dream.suggestedText ?? '（空）'}`,
        ),
        h(
          'div',
          { className: 'nm-row', style: { marginTop: '6px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-sm',
              disabled: dreamBusy || busy,
              onClick: () => void submitDreamConfirm(dream),
            },
            '确认写入底稿',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-ghost nm-btn-sm',
              onClick: () => {
                setDreamConfirmId(null)
                setDreamThreadInsightOnly(false)
              },
            },
            '取消',
          ),
        ),
      )
    }
    if (dream.kind === 'thread') {
      const evidenceCount = dream.evidenceMemoryIds.length
      const targetWord =
        dream.track === 'companion' ? ' habit（习惯）或 motif（织线）' : ' habit（习惯）'
      return h(
        'div',
        { className: 'nm-dream-confirm' },
        h(
          'div',
          { className: 'nm-dream-sub' },
          dreamThreadInsightOnly
            ? `二次确认：将新建一条正式${targetWord}记忆；仅采纳视角，不归并源手记（${String(evidenceCount)} 条源手记保持 active）。`
            : `二次确认：将新建一条正式${targetWord}记忆，并把 ${String(evidenceCount)} 条源手记标为已归并（digested）。`,
        ),
        h(
          'label',
          { className: 'nm-dream-sub', style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' } },
          h('input', {
            type: 'checkbox',
            checked: dreamThreadInsightOnly,
            onChange: (e: Event) => setDreamThreadInsightOnly((e.target as HTMLInputElement).checked),
          }),
          '仅采纳视角（不归并源手记）',
        ),
        h(
          'div',
          { className: 'nm-row', style: { marginTop: '6px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-sm',
              disabled: dreamBusy || busy,
              onClick: () => void submitDreamConfirm(dream, 'habit'),
            },
            '固化为习惯',
          ),
          dream.track === 'companion'
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn nm-btn-sm',
                  disabled: dreamBusy || busy,
                  onClick: () => void submitDreamConfirm(dream, 'motif'),
                },
                '固化为织线',
              )
            : null,
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-ghost nm-btn-sm',
              onClick: () => {
                setDreamConfirmId(null)
                setDreamThreadInsightOnly(false)
              },
            },
            '取消',
          ),
        ),
      )
    }
    return h(
      'div',
      { className: 'nm-dream-confirm' },
      h(
        'div',
        { className: 'nm-dream-sub' },
        `二次确认：将采纳「${dreamActionLabel(dream.suggestedAction)}」，作用于目标记忆 ${dream.targetMemoryId ?? '—'}${dream.suggestedText ? `；建议内容：${dream.suggestedText}` : ''}。`,
      ),
      h(
        'div',
        { className: 'nm-row', style: { marginTop: '6px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-sm',
            disabled: dreamBusy || busy,
            onClick: () => void submitDreamConfirm(dream),
          },
          '确认采纳',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-ghost nm-btn-sm',
            onClick: () => setDreamConfirmId(null),
          },
          '取消',
        ),
      ),
    )
  }

  const renderDreamDeleteBox = (dream: DreamCardItem): VNode =>
    h(
      'div',
      { className: 'nm-dream-confirm' },
      h(
        'div',
        { className: 'nm-dream-sub' },
        '确认删除：从 Dreams/ 移除这张梦记文件，不改动任何正式记忆。',
      ),
      h(
        'div',
        { className: 'nm-dream-sub' },
        dream.status === 'dismissed'
          ? '已有的抑制墓碑会保留在「已抑制提案」里；删除卡片不会解除抑制。'
          : '删除不会写入墓碑；以后相同证据与来源仍可能再次被提出。',
      ),
      h(
        'div',
        { className: 'nm-row', style: { marginTop: '6px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-sm',
            disabled: dreamBusy || busy,
            onClick: () => void submitDreamDelete(dream),
          },
          '确认删除',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-ghost nm-btn-sm',
            onClick: () => setDreamDeleteId(null),
          },
          '取消',
        ),
      ),
    )

  const renderDreamCard = (dream: DreamCardItem): VNode => {
    const isActive = dream.status === 'active'
    const canDelete = dream.status !== 'confirmed'
    const metaParts = [dreamKindLabel(dream.kind), dreamStatusLabel(dream.status)]
    if (dream.kind === 'drift' && dream.expiresAt !== undefined) {
      metaParts.push(`到期 ${dream.expiresAt.slice(0, 10)}`)
    }
    if (dream.kind === 'doubt') metaParts.push(`建议 ${dreamActionLabel(dream.suggestedAction)}`)
    if (dream.kind === 'revision') metaParts.push(`改写 ${dreamDocLabel(dream.targetDoc)}`)
    const pendingConfirm = isActive && dreamConfirmId === dream.id
    const pendingDelete = canDelete && dreamDeleteId === dream.id
    return h(
      'div',
      { key: dream.id, className: `nm-dream-card ${isActive ? '' : 'nm-dream-ended'}` },
      h(
        'div',
        { className: 'nm-dream-head' },
        h('span', { className: 'nm-stamp' }, dreamKindLabel(dream.kind)),
        h('strong', { className: 'nm-dream-title' }, dream.title),
        h('span', { className: 'nm-dream-status' }, metaParts.slice(1).join(' · ')),
      ),
      h('p', { className: 'nm-ticket-body', style: { marginTop: '6px' } }, dream.body),
      dream.staleEvidence === true
        ? h(
            'div',
            { className: 'nm-alert-warn' },
            `证据有变，待复核：${dream.staleReason ?? '证据记忆或来源会话已不可用'}`,
          )
        : null,
      dream.kind === 'doubt'
        ? h(
            'div',
            { className: 'nm-dream-sub' },
            `目标记忆：${dream.targetMemoryId ?? '—'}${dream.suggestedText ? ` · 建议内容：${dream.suggestedText}` : ''}`,
          )
        : null,
      dream.kind === 'revision'
        ? h(
            'div',
            { className: 'nm-dream-sub' },
            `目标底稿：${dreamDocLabel(dream.targetDoc)}${dream.suggestedText ? ` · 建议正文：${dream.suggestedText}` : ''}`,
          )
        : null,
      h(
        'div',
        { className: 'nm-dream-sub' },
        `证据手记 ${String(dream.evidenceMemoryIds.length)} 条：${dream.evidenceMemoryIds.join('、') || '—'}`,
      ),
      h(
        'div',
        { className: 'nm-dream-sub' },
        `来源会话 ${String(dream.sourceSessionIds.length)} 场：${dream.sourceSessionIds.join('、') || '—'}`,
      ),
      dream.confirmedTargetId !== undefined
        ? h(
            'div',
            { className: 'nm-dream-sub' },
            `已确认目标：${dream.kind === 'revision' ? dreamDocLabel(dream.confirmedTargetId) : dream.confirmedTargetId}`,
          )
        : null,
      dream.supersededBy !== undefined
        ? h('div', { className: 'nm-dream-sub' }, `已被 ${dream.supersededBy} 取代`)
        : null,
      pendingConfirm ? renderDreamConfirmBox(dream) : null,
      pendingDelete ? renderDreamDeleteBox(dream) : null,
      isActive && !pendingConfirm && !pendingDelete
        ? h(
            'div',
            { className: 'nm-row', style: { marginTop: '8px' } },
            dream.kind === 'drift'
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-btn nm-btn-sm',
                    disabled: dreamBusy || busy,
                    onClick: () => void submitDreamDismiss(dream),
                  },
                  '知道了',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-btn nm-btn-sm',
                    disabled: dreamBusy || busy,
                    onClick: () => {
                      setDreamDeleteId(null)
                      setDreamThreadInsightOnly(false)
                      setDreamConfirmId(dream.id)
                    },
                  },
                  dream.kind === 'thread'
                    ? '确认固化…'
                    : dream.kind === 'revision'
                      ? '查看改写…'
                      : '采纳…',
                ),
            dream.kind !== 'drift'
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-btn nm-btn-ghost nm-btn-sm',
                    disabled: dreamBusy || busy,
                    onClick: () => void submitDreamDismiss(dream),
                  },
                  '驳回',
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'nm-btn nm-btn-ghost nm-btn-sm',
                disabled: dreamBusy || busy,
                onClick: () => {
                  setDreamConfirmId(null)
                  setDreamDeleteId(dream.id)
                },
              },
              '删除…',
            ),
          )
        : null,
      !isActive && canDelete && !pendingDelete
        ? h(
            'div',
            { className: 'nm-row', style: { marginTop: '8px' } },
            h(
              'button',
              {
                type: 'button',
                className: 'nm-btn nm-btn-ghost nm-btn-sm',
                disabled: dreamBusy || busy,
                onClick: () => {
                  setDreamConfirmId(null)
                  setDreamDeleteId(dream.id)
                },
              },
              '删除梦记…',
            ),
          )
        : null,
    )
  }

  const renderDreamPane = (): VNode => {
    if (dreamBoard === null) {
      return h('div', { className: 'nm-muted' }, '读取梦层中…')
    }
    const board = dreamBoard
    const activeDreams = board.dreams.filter((dream) => dream.status === 'active')
    const endedDreams = board.dreams.filter((dream) => dream.status !== 'active')
    const ledgerEntries = dreamJournal?.entries ?? []
    const run = board.lastRun
    const runLine =
      run === null
        ? '尚未做过梦。'
        : `上次运行：${dreamRunStatusLabel(run.status)} · 候选 ${String(run.candidateCount)} 个 · 产出 ${String(run.createdDreamIds.length)} 张 · 丢弃 ${String(run.discarded.length)} 条`
    return h(
      'div',
      { className: 'nm-dream' },
      h(
        'div',
        { className: 'nm-dream-toolbar' },
        h(
          'div',
          { className: 'nm-row' },
          h(
            'button',
            {
              type: 'button',
              className: `nm-btn nm-btn-sm ${dreamTrack === 'work' ? '' : 'nm-btn-ghost'}`,
              onClick: () => switchDreamTrack('work'),
            },
            '工作轨',
          ),
          h(
            'button',
            {
              type: 'button',
              className: `nm-btn nm-btn-sm ${dreamTrack === 'companion' ? '' : 'nm-btn-ghost'}`,
              onClick: () => switchDreamTrack('companion'),
            },
            '陪伴轨',
          ),
          h('span', { className: 'nm-spacer' }),
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn',
              disabled: dreamBusy || busy,
              onClick: () => void runDreamNow(),
            },
            dreamBusy ? '做梦中的…' : '做个梦',
          ),
        ),
        h(
          'div',
          { className: 'nm-dream-sub', style: { marginTop: '6px' } },
          '手动触发：先做确定性整理，再单次限额模型调用。梦记只是提案，只有你确认才会写入正式记忆或底稿；自动做梦可在 08 设置开启（默认关闭，只产提案）。',
        ),
        h('div', { className: 'nm-dream-run-line', style: { marginTop: '4px' } }, runLine),
        run !== null && run.error !== undefined
          ? h('div', { className: 'nm-alert-warn' }, `上次运行失败：${run.error}`)
          : null,
        run !== null && run.discarded.length > 0
          ? h(
              'div',
              { className: 'nm-dream-sub' },
              `丢弃原因：${run.discarded
                .map((item) => `${item.title ? `「${item.title}」` : ''}${item.reason}`)
                .join('；')}`,
            )
          : null,
        board.warnings.length > 0
          ? h('div', { className: 'nm-dream-sub' }, `读取提示：${board.warnings.join('；')}`)
          : null,
        notice?.area === 'dream' ? h('div', { className: 'nm-notice' }, notice.text) : null,
      ),
      h(
        'div',
        { className: 'nm-dream-block' },
        h(
          'div',
          { className: 'nm-sec-head' },
          h('span', { className: 'nm-sec-title' }, '梦记时间线'),
          h(
            'span',
            { className: 'nm-sec-sub' },
            `待确认 ${String(activeDreams.length)} · 已结束 ${String(endedDreams.length)}`,
          ),
        ),
        activeDreams.length === 0
          ? h(
              'div',
              { className: 'nm-muted', style: { marginTop: '8px' } },
              '这一轨暂时没有待确认的梦记。点「做个梦」试试，或先积累几条跨场手记。',
            )
          : h('div', { className: 'nm-dream-list' }, ...activeDreams.map(renderDreamCard)),
        endedDreams.length > 0
          ? h(
              'div',
              null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn nm-btn-ghost nm-btn-sm',
                  style: { marginTop: '8px' },
                  onClick: () => setDreamShowEnded(!dreamShowEnded),
                },
                dreamShowEnded
                  ? `隐藏已结束梦记 (${String(endedDreams.length)})`
                  : `显示已结束梦记 (${String(endedDreams.length)})`,
              ),
              dreamShowEnded
                ? h('div', { className: 'nm-dream-list' }, ...endedDreams.map(renderDreamCard))
                : null,
            )
          : null,
      ),
      board.tombstones.length > 0
        ? h(
            'div',
            { className: 'nm-dream-block' },
            h(
              'div',
              { className: 'nm-sec-head' },
              h('span', { className: 'nm-sec-title' }, '已抑制提案'),
              h(
                'span',
                { className: 'nm-sec-sub' },
                `${String(board.tombstones.length)} 条 · 相同证据不再提出`,
              ),
            ),
            ...board.tombstones.map((tombstone) =>
              h(
                'div',
                { key: tombstone.id, className: 'nm-dream-tombstone' },
                h(
                  'div',
                  { className: 'nm-row' },
                  h('span', { className: 'nm-stamp' }, dreamKindLabel(tombstone.kind)),
                  h('strong', { className: 'nm-dream-title' }, tombstone.title || '（无标题）'),
                  h('span', { className: 'nm-spacer' }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'nm-btn nm-btn-ghost nm-btn-sm',
                      disabled: dreamBusy || busy,
                      onClick: () => void submitDreamRemoveTombstone(tombstone),
                    },
                    '解除抑制',
                  ),
                ),
                h(
                  'div',
                  { className: 'nm-dream-sub' },
                  `${tombstone.reason || '用户驳回'} · ${tombstone.createdAt.slice(0, 10)} · 指纹 ${tombstone.fingerprint.slice(0, 22)}…`,
                ),
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'nm-dream-block' },
        h(
          'button',
          {
            type: 'button',
            className: 'nm-btn nm-btn-ghost',
            style: { width: '100%' },
            onClick: () => setDreamLedgerOpen(!dreamLedgerOpen),
          },
          `${dreamLedgerOpen ? '收起' : '展开'}整理账本（昨夜整理） · ${String(ledgerEntries.length)} 条`,
        ),
        dreamLedgerOpen
          ? ledgerEntries.length === 0
            ? h(
                'div',
                { className: 'nm-muted', style: { marginTop: '8px' } },
                '账本还是空的：单场整理或做梦后会在这里留下摘要。',
              )
            : h(
                'div',
                { className: 'nm-dream-ledger' },
                ...ledgerEntries.map((entry) =>
                  h(
                    'div',
                    { key: entry.id, className: 'nm-dream-ledger-row' },
                    h(
                      'div',
                      { className: 'nm-dream-ledger-head' },
                      h('span', { className: 'nm-dream-ledger-time' }, entry.timestamp.replace('T', ' ').slice(0, 16)),
                      h('span', { className: 'nm-stamp' }, dreamJournalEventLabel(entry)),
                      entry.track !== undefined
                        ? h('span', { className: 'nm-dream-sub' }, trackLabel(entry.track))
                        : null,
                      h('span', { className: 'nm-dream-sub' }, dreamActorLabel(entry.actor)),
                    ),
                    h('div', { className: 'nm-dream-ledger-reason' }, entry.reason),
                    h('div', { className: 'nm-dream-ledger-diff' }, entry.diffSummary),
                  ),
                ),
              )
          : null,
      ),
    )
  }

  const deleteSuperseded = async (m: PanelMemory): Promise<void> => {
    if (busy) return
    setBusy(true)
    const res = await apiRequest('/memory-delete', {
      method: 'POST',
      body: { id: m.id, reason: '人工在记忆花园全库彻底删除已作废条目' },
    })
    setBusy(false)
    setConfirmDeleteMem(null)
    if (res.ok) {
      setNotice({ area: 'vault', text: `已彻底移出已作废条目《${m.title}》。` })
      await loadVault()
    } else {
      setNotice({ area: 'vault', text: res.message ?? '删除失败' })
    }
  }

  const wakeArchived = async (m: PanelMemory): Promise<void> => {
    if (busy) return
    setBusy(true)
    const res = await apiRequest('/memory-metabolism', {
      method: 'POST',
      body: { id: m.id, action: 'wake' },
    })
    setBusy(false)
    if (res.ok) {
      setNotice({ area: 'vault', text: `已从冷库重新唤醒《${m.title}》。` })
      await loadVault()
    } else {
      setNotice({ area: 'vault', text: res.message ?? '唤醒失败' })
    }
  }

  const supersededCount = vaultMemories.filter((m) => m.status === 'superseded' || m.status === 'archived').length

  const filteredVault = vaultMemories.filter((m) => {
    if (!showSuperseded && (m.status === 'superseded' || m.status === 'archived')) return false
    if (kindFilter !== 'all' && m.kind !== kindFilter) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return `${m.title} ${m.body} ${m.quote ?? ''} ${m.workspace} ${m.id}`.toLowerCase().includes(q)
  })

  const renderVaultActions = (m: PanelMemory): VNode =>
    h(
      'div',
      { className: 'nm-row' },
      h(
        'button',
        { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => void toggleHood(m.id) },
        hoodById[m.id] ? '收起关联' : '关联',
      ),
      m.status === 'active'
        ? h(
            'button',
            { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => void togglePin(m) },
            m.pinned ? '✦ 已置顶' : '置顶',
          )
        : null,
      m.status === 'archived'
        ? h(
            'button',
            { type: 'button', className: 'nm-btn nm-btn-sm', disabled: busy, onClick: () => void wakeArchived(m) },
            '从冷库唤醒',
          )
        : null,
      m.status === 'superseded'
        ? confirmDeleteMem === m.id
          ? h(
              'span',
              { className: 'nm-row' },
              h(
                'button',
                { type: 'button', className: 'nm-btn nm-btn-danger nm-btn-sm', disabled: busy, onClick: () => void deleteSuperseded(m) },
                '确认删除？',
              ),
              h(
                'button',
                { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setConfirmDeleteMem(null) },
                '算了',
              ),
            )
          : h(
              'button',
              { type: 'button', className: 'nm-btn nm-btn-danger nm-btn-sm', onClick: () => setConfirmDeleteMem(m.id) },
              '彻底删除',
            )
        : null,
    )

  const navItem = (id: PaneId, num: string, label: string): VNode =>
    h(
      'button',
      {
        type: 'button',
        className: `nm-navbtn ${pane === id ? 'nm-on' : ''}`,
        onClick: () => setPane(id),
      },
      h('span', { className: 'nm-navnum' }, num),
      label,
    )

  const shelfSessions = wsSessions.filter((s) => s.formed && s.status !== 'archived')
  const draftSessions = wsSessions.filter((s) => !s.formed && s.status !== 'archived' && s.status !== 'sealed')
  const archivedSessions = wsSessions.filter((s) => s.status === 'archived')

  return h(
    'div',
    { className: 'nm-page' },
    h(
      'div',
      { className: 'nm-shell' },
      h(
        'header',
        { className: 'nm-masthead' },
        h('div', { className: 'nm-mast-meta' }, h('span', null, 'MEMORY GARDEN'), h('span', null, formatCnDate())),
        h('h1', { className: 'nm-mast-title' }, '记忆花园'),
        h(BotanicalFlourish, { wide: true }),
      ),
      h(
        'nav',
        { className: 'nm-nav' },
        navItem('workspaces', '01', '工作区'),
        navItem('vault', '02', '全库'),
        navItem('atlas', '03', '图谱'),
        navItem('horizon', '04', '视界'),
        navItem('us', '05', '我们'),
        navItem('garden', '06', '笔法'),
        navItem('dream', '07', '梦'),
        navItem('settings', '08', '设置'),
      ),
      notice && (notice.area === 'global' || notice.area === 'vault')
        ? h('div', { className: 'nm-notice' }, notice.text)
        : null,

      // ── 01 Workspaces + Historical Sessions ────────────────────────────────
      pane === 'workspaces'
        ? h(
            'div',
            null,
            h(
              'section',
              { className: 'nm-frame' },
              h(FrameCorners, null),
              h('div', { className: 'nm-sec-head' }, h('span', { className: 'nm-sec-title' }, '工作区名录'), h('span', { className: 'nm-sec-sub' }, 'WORKSPACES')),
              workspaces.length === 0
                ? h('div', { className: 'nm-muted' }, '尚无已记录的工作区。开启一场对话后将自动浮现。')
                : h(
                    'div',
                    null,
                    ...workspaces.map((ws, i) =>
                      h(
                        'button',
                        {
                          key: ws.slug,
                          type: 'button',
                          className: `nm-catalog-row ${selectedWs === ws.slug ? 'nm-on' : ''}`,
                          'aria-expanded': selectedWs === ws.slug,
                          onClick: () => void openWorkspace(ws),
                        },
                        h('span', { className: 'nm-row-num' }, String(i + 1).padStart(2, '0')),
                        h('strong', null, ws.slug),
                        h('span', { className: 'nm-leader' }),
                        h(
                          'span',
                          { className: 'nm-row-meta' },
                          `${String(ws.sessionCount)} 场会话${(ws.draftCount ?? 0) > 0 ? ` · 草稿 ${String(ws.draftCount ?? 0)}` : ''} · ${ws.pitfalls || ws.rhythm || ws.tone ? '已写气候' : '气候未起笔'}${selectedWs === ws.slug ? ' · 点击收起' : ''}`,
                        ),
                      ),
                    ),
                  ),
            ),
            selectedWs
              ? h(
                  'div',
                  null,
                  h(
                    'section',
                    { className: 'nm-frame' },
                    h(FrameCorners, null),
                    h('div', { className: 'nm-sec-head' }, h('span', { className: 'nm-sec-title' }, `${selectedWs} · 工作区气候`), h('span', { className: 'nm-sec-sub' }, `人写唯一入口 · 建议 ≤250 字 · 当前 ${String(visibleCharCount(climateDraft.pitfalls + climateDraft.rhythm + climateDraft.tone))} 字`)),
                    h('div', { className: 'nm-muted' }, '这里的坑'),
                    h('textarea', {
                      className: 'nm-textarea',
                      rows: 2,
                      value: climateDraft.pitfalls,
                      onInput: (e: Event) => setClimateDraft({ ...climateDraft, pitfalls: (e.target as HTMLTextAreaElement).value }),
                    }),
                    h('div', { className: 'nm-muted', style: { marginTop: '8px' } }, '她的节奏'),
                    h('textarea', {
                      className: 'nm-textarea',
                      rows: 2,
                      value: climateDraft.rhythm,
                      onInput: (e: Event) => setClimateDraft({ ...climateDraft, rhythm: (e.target as HTMLTextAreaElement).value }),
                    }),
                    h('div', { className: 'nm-muted', style: { marginTop: '8px' } }, '我的语气'),
                    h('textarea', {
                      className: 'nm-textarea',
                      rows: 2,
                      value: climateDraft.tone,
                      onInput: (e: Event) => setClimateDraft({ ...climateDraft, tone: (e.target as HTMLTextAreaElement).value }),
                      onKeyDown: (e: KeyboardEvent) => { if (isSubmitKey(e)) void saveClimate() },
                    }),
                    h(
                      'div',
                      { className: 'nm-row', style: { marginTop: '10px' } },
                      h('button', { type: 'button', className: 'nm-btn', disabled: busy, onClick: () => void saveClimate() }, '写进气候文件'),
                      notice?.area === 'climate' ? h('span', { className: 'nm-inline-msg' }, notice.text) : null,
                    ),
                  ),
                  h(
                    'section',
                    { className: 'nm-frame' },
                    h(FrameCorners, null),
                    h(
                      'div',
                      { className: 'nm-sec-head' },
                      h('span', { className: 'nm-sec-title' }, `${selectedWs} · 藏书书架`),
                      h(
                        'div',
                        { className: 'nm-row' },
                        h('span', { className: 'nm-sec-sub' }, `${String(shelfSessions.length)} 册会话${draftSessions.length > 0 ? ` · 草稿 ${String(draftSessions.length)}` : ''}${archivedSessions.length > 0 ? ` · 已移出 ${String(archivedSessions.length)}` : ''}`),
                        shelfSessions.length > 0
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'nm-btn nm-btn-ghost nm-btn-sm',
                                onClick: () => setShelfView(shelfView === 'books' ? 'list' : 'books'),
                              },
                              shelfView === 'books' ? '切名录清单' : '切书架封面',
                            )
                          : null,
                      ),
                    ),
                    shelfSessions.length === 0
                      ? h('div', { className: 'nm-muted' }, '尚无成册会话：写过此刻页、抓过第一现场、留过批注、完成整理或沉淀过记忆的会话才会成册上架。')
                      : shelfView === 'books'
                        ? h(
                            'div',
                            { className: 'nm-book-shelf' },
                            ...shelfSessions.map((s) =>
                              h(SessionBookCard, {
                                key: s.id,
                                session: s,
                                active: previewSession?.id === s.id,
                                onOpen: () => void openHistoricalSession(s.id),
                              }),
                            ),
                          )
                        : h(
                            'div',
                            null,
                            ...shelfSessions.map((s, idx) =>
                              h(
                                'button',
                                {
                                  key: s.id,
                                  type: 'button',
                                  className: `nm-catalog-row ${previewSession?.id === s.id ? 'nm-on' : ''}`,
                                  onClick: () => void openHistoricalSession(s.id),
                                },
                                h('span', { className: 'nm-row-num' }, String(idx + 1).padStart(2, '0')),
                                h('span', null, s.title),
                                h('span', { className: 'nm-leader' }),
                                h('span', { className: 'nm-row-meta' }, `${s.shortId} · ${String(s.turnCount)} 轮 · ${trackLabel(s.track)}`),
                              ),
                            ),
                          ),
                    previewSession
                      ? h(OpenBookFolio, {
                          session: previewSession,
                          chapter: bookChapter,
                          onSelectChapter: setBookChapter,
                          onClose: () => setPreviewSession(null),
                          ...(previewSession.status !== 'archived' &&
                          previewSession.status !== 'sealed' &&
                          wsSessions.some((s) => s.id === previewSession.id && s.formed)
                            ? { onArchive: () => void setSessionArchived(previewSession.id, true) }
                            : {}),
                          ...(previewSession.status === 'archived'
                            ? { onRestore: () => void setSessionArchived(previewSession.id, false) }
                            : {}),
                          ...(wsSessions.some((s) => s.id === previewSession.id && !s.formed)
                            ? { onDeleteEmpty: () => void deleteDraftSession(previewSession.id) }
                            : {}),
                        })
                      : null,
                  ),
                  draftSessions.length > 0
                    ? h(
                        'section',
                        { className: 'nm-frame nm-drawer' },
                        h(FrameCorners, null),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'nm-drawer-head',
                            'aria-expanded': draftsOpen,
                            onClick: () => setDraftsOpen(!draftsOpen),
                          },
                          h('span', { className: 'nm-sec-title' }, `未成册草稿（${String(draftSessions.length)}）`),
                          h('span', { className: 'nm-sec-sub' }, '只聊过一句或点开看过；未写此刻页、无现场、无批注、未整理'),
                          h('span', { className: 'nm-row-meta' }, draftsOpen ? '收起' : '展开'),
                        ),
                        draftsOpen
                          ? h(
                              'div',
                              { className: 'nm-drawer-body' },
                              h(
                                'div',
                                { className: 'nm-row', style: { marginBottom: '6px' } },
                                h(
                                  'button',
                                  { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', disabled: busy, onClick: () => void clearDrafts(draftSessions.map((s) => s.id)) },
                                  '清空未成册草稿',
                                ),
                                h('span', { className: 'nm-sec-sub' }, '点会话名可翻看；后续聊深或留痕后会自动浮上主书架'),
                              ),
                              ...draftSessions.map((s) =>
                                h(
                                  'div',
                                  { key: s.id, className: 'nm-catalog-row nm-draft-row' },
                                  h(
                                    'button',
                                    { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', style: { flex: '1', textAlign: 'left' }, onClick: () => void openHistoricalSession(s.id) },
                                    `${s.title} · ${s.shortId} · ${String(s.turnCount)} 轮`,
                                  ),
                                  h(
                                    'button',
                                    { type: 'button', className: 'nm-btn nm-btn-danger nm-btn-sm', disabled: busy, onClick: () => void deleteDraftSession(s.id) },
                                    '删除',
                                  ),
                                ),
                              ),
                            )
                          : null,
                      )
                    : null,
                  archivedSessions.length > 0
                    ? h(
                        'section',
                        { className: 'nm-frame nm-drawer' },
                        h(FrameCorners, null),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'nm-drawer-head',
                            'aria-expanded': archivedOpen,
                            onClick: () => setArchivedOpen(!archivedOpen),
                          },
                          h('span', { className: 'nm-sec-title' }, `已移出书架（${String(archivedSessions.length)}）`),
                          h('span', { className: 'nm-sec-sub' }, '原会话本与已沉淀记忆都还在，只是不再占主书架'),
                          h('span', { className: 'nm-row-meta' }, archivedOpen ? '收起' : '展开'),
                        ),
                        archivedOpen
                          ? h(
                              'div',
                              { className: 'nm-drawer-body' },
                              ...archivedSessions.map((s) =>
                                h(
                                  'div',
                                  { key: s.id, className: 'nm-catalog-row nm-draft-row' },
                                  h(
                                    'button',
                                    { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', style: { flex: '1', textAlign: 'left' }, onClick: () => void openHistoricalSession(s.id) },
                                    `${s.title} · ${s.shortId} · ${String(s.turnCount)} 轮`,
                                  ),
                                  h(
                                    'button',
                                    { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', disabled: busy, onClick: () => void setSessionArchived(s.id, false) },
                                    '放回书架',
                                  ),
                                ),
                              ),
                            )
                          : null,
                      )
                    : null,
                )
              : null,
          )
        : null,

      // ── 02 Babel Collector's Vault ─────────────────────────────────────────
      pane === 'vault'
        ? h(
            'section',
            { className: 'nm-frame' },
            h(FrameCorners, null),
            h(
              'div',
              { className: 'nm-sec-head', style: { alignItems: 'center' } },
              h(
                'div',
                { className: 'nm-row' },
                h('img', {
                  className: 'nm-brass-key-accent',
                  src: assetUrl(PROP_ASSETS.brassKey),
                  alt: '',
                  'aria-hidden': 'true',
                }),
                h('span', { className: 'nm-sec-title' }, '全库记忆'),
              ),
              h('span', { className: 'nm-sec-sub' }, `共 ${String(filteredVault.length)} 条 · 每轨开场置顶上限 ${String(pinnedInfo.max)} 条（当前已置顶 ${String(pinnedInfo.active)}）`),
            ),
            h(
              'div',
              { className: 'nm-row', style: { marginBottom: '10px' } },
              h('input', {
                type: 'search',
                className: 'nm-input',
                style: { flex: '1 1 220px' },
                placeholder: '按标题、正文、原话或工作区筛选…',
                value: query,
                onInput: (e: Event) => setQuery((e.target as HTMLInputElement).value),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn nm-btn-ghost nm-btn-sm',
                  onClick: () => setViewMode(viewMode === 'tickets' ? 'list' : 'tickets'),
                },
                viewMode === 'tickets' ? '切名录视图' : '切卡片墙',
              ),
            ),
            h(
              'div',
              { className: 'nm-row', style: { marginBottom: '12px' } },
              ...(['all', 'decision', 'verbatim', 'note', 'habit', 'motif'] as const).map((k) =>
                h(
                  'button',
                  {
                    key: k,
                    type: 'button',
                    className: `nm-btn nm-btn-sm ${kindFilter === k ? '' : 'nm-btn-ghost'}`,
                    onClick: () => setKindFilter(k),
                  },
                  k === 'all' ? '全部' : kindLabel(k),
                ),
              ),
              supersededCount > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: `nm-btn nm-btn-sm ${showSuperseded ? '' : 'nm-btn-ghost'}`,
                      style: { marginLeft: 'auto' },
                      onClick: () => {
                        setShowSuperseded(!showSuperseded)
                        setConfirmDeleteMem(null)
                      },
                    },
                    showSuperseded ? `隐藏已作废/冷库 (${String(supersededCount)})` : `显示已作废/冷库 (${String(supersededCount)})`,
                  )
                : null,
            ),
            filteredVault.length === 0
              ? h('div', { className: 'nm-muted' }, '未检索到匹配的记忆卡片。')
              : viewMode === 'tickets'
                ? h(
                    'div',
                    { className: 'nm-ticket-grid' },
                    ...filteredVault.map((m) =>
                      h(CollectorTicket, {
                        key: m.id,
                        memory: m,
                        showStamp: true,
                        neighborhood: hoodById[m.id] ?? null,
                        onJumpEdge: (edge: NeighborhoodEdge) => {
                          if (edge.relation === 'origin_session') {
                            setNotice({ area: 'vault', text: `出自会话 ${edge.targetId}，可在「01 工作区」历史名录中翻阅该场会话本。` })
                          } else {
                            setQuery(edge.label)
                          }
                        },
                        actions: renderVaultActions(m),
                      }),
                    ),
                  )
                : h(
                    'div',
                    { className: 'nm-cat-list' },
                    ...filteredVault.map((m) => {
                      const open = Boolean(expandedIds[m.id])
                      return h(
                        'div',
                        { key: m.id, className: `nm-cat-item ${m.status === 'superseded' || m.status === 'archived' ? 'nm-cat-void' : ''}` },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'nm-cat-row',
                            'aria-expanded': open,
                            onClick: () =>
                              setExpandedIds((prev) => ({
                                ...prev,
                                [m.id]: !prev[m.id],
                              })),
                          },
                          h('span', { className: 'nm-cat-chevron' }, open ? '▾' : '▸'),
                          h(SpecimenCrest, { kind: m.kind }),
                          h('span', { className: 'nm-cat-title' }, `${m.pinned ? '✦ ' : ''}${m.title}`),
                          h('span', { className: 'nm-stamp' }, kindLabel(m.kind)),
                          h(
                            'span',
                            { className: 'nm-cat-meta' },
                            `${trackLabel(m.track)} · ${formatShortStubDate(m.dateStamp || m.createdAt)} · ${shortTicketCode(m.id)}`,
                          ),
                        ),
                        open
                          ? h(
                              'div',
                              { className: 'nm-cat-body' },
                              h(CollectorTicket, {
                                memory: m,
                                showStamp: true,
                                neighborhood: hoodById[m.id] ?? null,
                                onJumpEdge: (edge: NeighborhoodEdge) => {
                                  if (edge.relation === 'origin_session') {
                                    setNotice({ area: 'vault', text: `出自会话 ${edge.targetId}，可在「01 工作区」历史名录中翻阅该场会话本。` })
                                  } else {
                                    setQuery(edge.label)
                                  }
                                },
                                actions: renderVaultActions(m),
                              }),
                            )
                          : null,
                      )
                    }),
                  ),
          )
        : null,

      // ── 03 Memory Constellation Atlas ──────────────────────────────────────
      pane === 'atlas' ? h(GardenAtlasPane, {}) : null,

      // ── 04 Horizon ─────────────────────────────────────────────────────────
      pane === 'horizon'
        ? h(
            'section',
            { className: 'nm-frame' },
            h(FrameCorners, null),
            h(
              'div',
              { className: 'nm-sec-head' },
              h('span', { className: 'nm-sec-title' }, '此刻视界 · Horizon'),
              h('span', { className: 'nm-sec-sub' }, `第 ${String(horizon?.version ?? 0)} 版 · 模型上限 ${String(horizon?.seasonMaxChars ?? 300)} 字`),
            ),
            h('div', { className: 'nm-muted' }, '常驻底盘（只有你能写，模型永不覆写）'),
            h('textarea', {
              className: 'nm-textarea',
              rows: 4,
              placeholder: '写下长期不变的约定与底色，空着也完全可以…',
              value: hStandingDraft,
              onInput: (e: Event) => setHStandingDraft((e.target as HTMLTextAreaElement).value),
              onKeyDown: (e: KeyboardEvent) => { if (isSubmitKey(e)) void saveHorizonStanding() },
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '8px', marginBottom: '16px' } },
              h('button', { type: 'button', className: 'nm-btn', disabled: busy, onClick: () => void saveHorizonStanding() }, '保存常驻底盘'),
              notice?.area === 'horizon' ? h('span', { className: 'nm-inline-msg' }, notice.text) : null,
            ),
            h('div', { className: 'nm-muted' }, '本季主线（工作轨整理时由模型更新，此处只读）'),
            h('blockquote', { className: 'nm-quote' }, horizon?.season || '（尚为空白）'),
            horizon && horizon.snapshots.length > 0
              ? h(
                  'div',
                  { style: { marginTop: '12px' } },
                  h(
                    'div',
                    { className: 'nm-row' },
                    h('span', { className: 'nm-sec-sub' }, '看上一次（近 6 代整代备份）：'),
                    ...horizon.snapshots.map((name) =>
                      h(
                        'button',
                        { key: name, type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => void loadSnapshot(name) },
                        name.replace(/^horizon-|\.md$/g, ''),
                      ),
                    ),
                    snapView ? h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setSnapView(null) }, '合上') : null,
                  ),
                  snapView
                    ? h(
                        'div',
                        { className: 'nm-note-card', style: { marginTop: '8px' } },
                        h('div', { className: 'nm-sec-sub' }, `对比快照（仅正文）· ${snapView.name}`),
                        ...(() => {
                          const prevText =
                            snapView.standing !== undefined || snapView.season !== undefined
                              ? [snapView.standing ?? '', snapView.season ?? ''].filter((s) => s.trim().length > 0).join('\n\n')
                              : snapView.content
                          const currText = [horizon.standing, horizon.season].filter((s) => s.trim().length > 0).join('\n\n')
                          const rows = computeParagraphDiff(prevText, currText)
                          return rows.length === 0
                            ? [h('div', { key: 'same', className: 'nm-muted' }, '（与当前正文无段落差异）')]
                            : rows.map((r, i) =>
                                h('div', { key: `d-${String(i)}`, className: r.kind === 'del' ? 'nm-diff-del' : 'nm-diff-add' }, `${r.kind === 'del' ? '−' : '+'} ${r.text}`),
                              )
                        })(),
                      )
                    : null,
                )
              : null,
          )
        : null,

      // ── 04 Us ──────────────────────────────────────────────────────────────
      pane === 'us'
        ? h(
            'section',
            { className: 'nm-frame' },
            h(FrameCorners, null),
            h(
              'div',
              { className: 'nm-sec-head', style: { alignItems: 'center' } },
              h(
                'div',
                { className: 'nm-row' },
                h('img', {
                  className: 'nm-brass-key-accent',
                  src: assetUrl(PROP_ASSETS.brassKey),
                  alt: '',
                  'aria-hidden': 'true',
                }),
                h('span', { className: 'nm-sec-title' }, '我们 · Us.md'),
              ),
              h('span', { className: 'nm-sec-sub' }, '关系底盘与陪伴近况'),
            ),
            h('div', { className: 'nm-muted' }, '关系底盘（只有你能写，模型没有通向这里的写路径）'),
            h('textarea', {
              className: 'nm-textarea',
              rows: 4,
              value: usDraft,
              onInput: (e: Event) => setUsDraft((e.target as HTMLTextAreaElement).value),
              onKeyDown: (e: KeyboardEvent) => { if (isSubmitKey(e)) void saveUsStanding() },
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '8px', marginBottom: '16px' } },
              h('button', { type: 'button', className: 'nm-btn', disabled: busy, onClick: () => void saveUsStanding() }, '保存「我们」底盘'),
              notice?.area === 'us' ? h('span', { className: 'nm-inline-msg' }, notice.text) : null,
            ),
            h('div', { className: 'nm-muted' }, `近况（陪伴轨整理时由模型写入，硬上限 ${String(usDoc?.seasonMaxChars ?? 120)} 字，界面不绕过长度门）`),
            h('blockquote', { className: 'nm-quote' }, usDoc?.season || '（尚未在陪伴轨写下近况）'),
          )
        : null,

      // ── 05 Pen & Memory Style Settings ─────────────────────────────────────
      pane === 'garden'
        ? h(
            'section',
            { className: 'nm-frame' },
            h(FrameCorners, null),
            h(
              'div',
              { className: 'nm-sec-head' },
              h('span', { className: 'nm-sec-title' }, '记事笔法与预设补充'),
              h('span', { className: 'nm-sec-sub' }, styleState?.source === 'file' ? '已读取 .narrative/style.json' : styleState?.source === 'corrupted' ? '文件损坏保护中' : '内置默认笔法'),
            ),
            styleState?.source === 'corrupted'
              ? h(
                  'div',
                  { className: 'nm-alert-warn' },
                  h('strong', null, '检测到 .narrative/style.json 语法损坏，已锁定常规保存以保护你的原稿'),
                  h('p', { style: { margin: '4px 0 8px' } }, `错误详情：${styleState.error ?? 'JSON 格式有误'}。请先在编辑器中修复，或点击下方按钮将损坏文件留存备份后再以当前表单重置。`),
                  h(
                    'button',
                    { type: 'button', className: 'nm-btn nm-btn-danger nm-btn-sm', disabled: busy, onClick: () => void saveGardenStyle(true) },
                    '备份损坏原稿并重置写入',
                  ),
                )
              : null,
            h('div', { className: 'nm-muted' }, '一、对主对话预设的轻量补充（可选，默认留空；聊天口吻始终以当前 DSH 预设为主，仅在需要跨预设补充统一默契时填写）：'),
            h('textarea', {
              className: 'nm-textarea',
              rows: 2,
              style: { marginTop: '4px', marginBottom: '14px' },
              placeholder: '留空则完全不干涉 DSH 预设的对话风格…',
              value: styleDraft.personaSupplement,
              onInput: (e: Event) => setStyleDraft({ ...styleDraft, personaSupplement: (e.target as HTMLTextAreaElement).value }),
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginBottom: '12px' } },
              h('span', { className: 'nm-muted' }, '二、写记忆的笔法（一支笔 · 仅管整理写记忆，不规定聊天口吻）｜称谓：'),
              h('input', {
                className: 'nm-input',
                style: { width: '110px' },
                value: styleDraft.userReferenceLabel,
                onInput: (e: Event) => setStyleDraft({ ...styleDraft, userReferenceLabel: (e.target as HTMLInputElement).value }),
              }),
            ),
            h('div', { className: 'nm-muted' }, '写记忆底线（每行一条，仅用于后台整理与写手记）：'),
            h('textarea', {
              className: 'nm-textarea',
              rows: 5,
              value: styleDraft.writingFloorText,
              onInput: (e: Event) => setStyleDraft({ ...styleDraft, writingFloorText: (e.target as HTMLTextAreaElement).value }),
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '14px', justifyContent: 'space-between' } },
              h('span', { className: 'nm-muted' }, '写法参考（可自定义增删；「好写法」与「避开」可只填一边，不想写直接留空）：'),
              h(
                'div',
                { className: 'nm-row' },
                styleDraft.contrastExamples.length < 8
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'nm-btn nm-btn-ghost nm-btn-sm',
                        onClick: () =>
                          setStyleDraft({
                            ...styleDraft,
                            contrastExamples: [
                              ...styleDraft.contrastExamples,
                              {
                                aspect: `自定义参考 ${String(styleDraft.contrastExamples.length + 1)}`,
                                prefer: '',
                                avoid: '',
                                why: '',
                              },
                            ],
                          }),
                      },
                      '+ 新增写法参考',
                    )
                  : null,
                styleState?.defaults
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'nm-btn nm-btn-ghost nm-btn-sm',
                        onClick: () =>
                          setStyleDraft({
                            ...styleDraft,
                            contrastExamples: styleState.defaults!.contrastExamples.map((e) => ({ ...e })),
                          }),
                      },
                      '恢复默认例',
                    )
                  : null,
              ),
            ),
            h(
              'div',
              { className: 'nm-spec-grid' },
              ...styleDraft.contrastExamples.map((ex, idx) =>
                h(
                  'div',
                  { key: `ex-${String(idx)}`, className: 'nm-spec-card' },
                  h(
                    'div',
                    { className: 'nm-row', style: { marginBottom: '6px' } },
                    h('span', { className: 'nm-stamp' }, String(idx + 1).padStart(2, '0')),
                    h('input', {
                      className: 'nm-input',
                      style: { flex: '1', padding: '3px 7px', fontSize: '12px' },
                      placeholder: '这条参考的标题（如：留白与停顿）…',
                      value: ex.aspect,
                      onInput: (e: Event) => {
                        const next = styleDraft.contrastExamples.map((item, i) =>
                          i === idx ? { ...item, aspect: (e.target as HTMLInputElement).value } : item,
                        )
                        setStyleDraft({ ...styleDraft, contrastExamples: next })
                      },
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'nm-btn nm-btn-ghost nm-btn-sm',
                        onClick: () =>
                          setStyleDraft({
                            ...styleDraft,
                            contrastExamples: styleDraft.contrastExamples.filter((_, i) => i !== idx),
                          }),
                      },
                      '删掉',
                    ),
                  ),
                  h('div', { className: 'nm-muted', style: { fontSize: '11px' } }, '好写法（可选，与“避开”至少填一项）'),
                  h('textarea', {
                    className: 'nm-textarea',
                    rows: 3,
                    placeholder: '写一句你喜欢的记事样子…',
                    value: ex.prefer,
                    onInput: (e: Event) => {
                      const next = styleDraft.contrastExamples.map((item, i) =>
                        i === idx ? { ...item, prefer: (e.target as HTMLTextAreaElement).value } : item,
                      )
                      setStyleDraft({ ...styleDraft, contrastExamples: next })
                    },
                  }),
                  h('div', { className: 'nm-muted', style: { fontSize: '11px', marginTop: '6px' } }, '避开（可选，可留空）'),
                  h('textarea', {
                    className: 'nm-textarea',
                    rows: 3,
                    placeholder: '不想写可以直接留空…',
                    value: ex.avoid,
                    onInput: (e: Event) => {
                      const next = styleDraft.contrastExamples.map((item, i) =>
                        i === idx ? { ...item, avoid: (e.target as HTMLTextAreaElement).value } : item,
                      )
                      setStyleDraft({ ...styleDraft, contrastExamples: next })
                    },
                  }),
                ),
              ),
            ),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '14px' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn',
                  disabled: busy || styleState?.source === 'corrupted',
                  onClick: () => void saveGardenStyle(false),
                },
                '保存笔法配置',
              ),
              notice?.area === 'style'
                ? h('span', { className: 'nm-inline-msg' }, notice.text)
                : h('span', { className: 'nm-muted' }, '写入 .narrative/style.json'),
            ),
          )
        : null,

      // ── 07 Dream Layer ─────────────────────────────────────────────────────
      pane === 'dream'
        ? h(
            'section',
            { className: 'nm-frame' },
            h(FrameCorners, null),
            h(
              'div',
              { className: 'nm-sec-head' },
              h('span', { className: 'nm-sec-title' }, '梦 · 跨会话的提案层'),
              h('span', { className: 'nm-sec-sub' }, '手动做梦 · 仅人工确认'),
            ),
            renderDreamPane(),
          )
        : null,

      // ── 08 Runtime Settings ────────────────────────────────────────────────
      pane === 'settings'
        ? h(
            'section',
            { className: 'nm-frame' },
            h(FrameCorners, null),
            h(
              'div',
              { className: 'nm-sec-head' },
              h('span', { className: 'nm-sec-title' }, '记忆节奏 · 运行设置'),
              h(
                'span',
                { className: 'nm-sec-sub' },
                settingsState === null
                  ? '读取中…'
                  : settingsState.file.status === 'corrupted'
                    ? 'settings.json 损坏，已安全回退'
                    : '写入 .narrative/settings.json',
              ),
            ),
            renderRuntimeSettings(),
          )
        : null,

      h('div', { className: 'nm-footer-mark' }, '— • —'),
    ),
  )
}
