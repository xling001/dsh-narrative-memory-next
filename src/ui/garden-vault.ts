/**
 * «02 全库» Babel Collector's Vault & Read-Only Recall Sandbox (`src/ui/garden-vault.ts`):
 *  - Dark-ground gilded postage stamp ticket wall / collapsible catalogue list
 *  - Pinning (max 3 per track), 1-hop relationship drawer, cold-archive wake, superseded delete
 *  - Toggleable zero-LLM BM25 + 1-hop recall preview sandbox (`VaultRecallSandbox`)
 */

import './react-env.js'
import {
  apiRequest,
  assetUrl,
  formatShortStubDate,
  kindLabel,
  shortTicketCode,
  trackLabel,
  type NeighborhoodEdge,
  type PanelMemory,
  type RecallPreviewPayload,
} from './api.js'
import { CollectorTicket, PROP_ASSETS, SpecimenCrest } from './components.js'
import type { VNode } from './react-env.js'

/** Guard against stale `/recall-preview` responses when switching tracks or editing queries mid-flight. */
let recallPreviewSeq = 0

function VaultRecallSandbox(props: { query: string; includeCold: boolean }): VNode {
  const [recallTrack, setRecallTrack] = useState<'work' | 'companion'>('work')
  const [recallBusy, setRecallBusy] = useState(false)
  const [recallPreview, setRecallPreview] = useState<RecallPreviewPayload | null>(null)
  const [recallErr, setRecallErr] = useState<string | null>(null)

  const runPreview = async (trackOverride?: 'work' | 'companion'): Promise<void> => {
    const q = props.query.trim()
    const track = trackOverride ?? recallTrack
    const seq = (recallPreviewSeq += 1)
    if (q.length === 0) {
      setRecallBusy(false)
      setRecallPreview(null)
      setRecallErr('先在上方输入框填一个问题或关键词，再点「模拟召回」。')
      return
    }
    setRecallBusy(true)
    setRecallErr(null)
    const res = await apiRequest<RecallPreviewPayload>(
      `/recall-preview?query=${encodeURIComponent(q)}&track=${track}&includeCold=${props.includeCold ? '1' : '0'}`,
    )
    if (seq !== recallPreviewSeq) return
    setRecallBusy(false)
    if (res.ok && res.value) {
      setRecallPreview(res.value)
    } else {
      setRecallErr(res.message ?? '模拟召回失败')
    }
  }

  return h(
    'div',
    { className: 'nm-note-card', style: { marginBottom: '12px' } },
    h(
      'div',
      { className: 'nm-row', style: { marginBottom: '8px' } },
      h('span', { className: 'nm-sec-title', style: { fontSize: '13px' } }, '模拟召回（零模型 BM25 + 1 跳边预览，不改动热度）'),
      h('span', { className: 'nm-spacer' }),
      h(
        'button',
        {
          type: 'button',
          className: `nm-btn nm-btn-sm ${recallTrack === 'work' ? '' : 'nm-btn-ghost'}`,
          onClick: () => {
            setRecallTrack('work')
            if (props.query.trim().length > 0) void runPreview('work')
          },
        },
        '工作轨',
      ),
      h(
        'button',
        {
          type: 'button',
          className: `nm-btn nm-btn-sm ${recallTrack === 'companion' ? '' : 'nm-btn-ghost'}`,
          onClick: () => {
            setRecallTrack('companion')
            if (props.query.trim().length > 0) void runPreview('companion')
          },
        },
        '陪伴轨',
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'nm-btn nm-btn-sm',
          disabled: recallBusy,
          onClick: () => void runPreview(),
        },
        recallBusy ? '计算中…' : '测试召回',
      ),
    ),
    recallErr !== null ? h('div', { className: 'nm-muted' }, recallErr) : null,
    recallPreview !== null
      ? h(
          'div',
          null,
          h(
            'div',
            { className: 'nm-sec-sub', style: { marginBottom: '8px' } },
            `查询「${recallPreview.query}」· ${trackLabel(recallPreview.track)} · 命中 ${String(recallPreview.hits.length)} 条（装入预算 ${String(recallPreview.includedCount)} 条${recallPreview.omittedCount > 0 ? `，超预算略去 ${String(recallPreview.omittedCount)} 条` : ''} · 约 ${String(recallPreview.totalTokens)} / ${String(recallPreview.budgetTokens)} tok）`,
          ),
          recallPreview.hits.length === 0
            ? h('div', { className: 'nm-muted' }, '本次查询未命中任何活跃记忆（实际调用时会降级返回最近 10 条目录）。')
            : h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                ...recallPreview.hits.map((hit, idx) =>
                  h(
                    'div',
                    {
                      key: hit.id,
                      className: 'nm-cat-item',
                      style: { padding: '8px 10px', opacity: hit.included ? 1 : 0.55 },
                    },
                    h(
                      'div',
                      { className: 'nm-row', style: { marginBottom: '4px' } },
                      h('span', { className: 'nm-row-num' }, String(idx + 1).padStart(2, '0')),
                      h('strong', null, hit.title),
                      h('span', { className: 'nm-stamp' }, kindLabel(hit.kind)),
                      h('span', { className: 'nm-spacer' }),
                      h(
                        'span',
                        { className: 'nm-sec-sub' },
                        `分值 ${String(hit.score)} · ${trackLabel(hit.track)}${hit.included ? '' : ' · 超预算未装入'}`,
                      ),
                    ),
                    h('div', { className: 'nm-muted', style: { fontSize: '12px' } }, hit.excerpt),
                    ...hit.edges.map((e, ei) =>
                      h(
                        'div',
                        { key: `${hit.id}-e-${String(ei)}`, className: 'nm-sec-sub', style: { marginTop: '3px' } },
                        e.relation === 'superseded_by'
                          ? `⚠️ 已被取代 → ${e.label}`
                          : e.relation === 'supersedes'
                            ? `↳ 翻案来路：${e.label}`
                            : `↳ 页边批注：${e.excerpt}`,
                      ),
                    ),
                  ),
                ),
              ),
        )
      : null,
  )
}

export function GardenVaultPane(): VNode {
  const [vaultMemories, setVaultMemories] = useState<readonly PanelMemory[]>([])
  const [pinnedInfo, setPinnedInfo] = useState({ max: 3, active: 0 })
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [viewMode, setViewMode] = useState<'list' | 'tickets'>('tickets')
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [hoodById, setHoodById] = useState<Record<string, readonly NeighborhoodEdge[]>>({})
  const [showSuperseded, setShowSuperseded] = useState(false)
  const [confirmDeleteMem, setConfirmDeleteMem] = useState<string | null>(null)
  const [recallMode, setRecallMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const loadVault = async (): Promise<void> => {
    const res = await apiRequest<{ memories: PanelMemory[]; maxPinnedItems: number; activePinnedCount: number }>('/vault')
    if (res.ok && res.value) {
      setVaultMemories(res.value.memories)
      setPinnedInfo({ max: res.value.maxPinnedItems, active: res.value.activePinnedCount })
    }
  }

  useEffect(() => {
    void loadVault()
  }, [])

  const togglePin = async (m: PanelMemory): Promise<void> => {
    setBusy(true)
    const res = await apiRequest<{ maxPinnedItems: number; activePinnedCount: number }>('/memory-pin', {
      method: 'POST',
      body: { id: m.id, pinned: !m.pinned },
    })
    setBusy(false)
    if (res.ok && res.value) {
      setPinnedInfo({ max: res.value.maxPinnedItems, active: res.value.activePinnedCount })
      setNotice(
        !m.pinned
          ? `已置顶（开场只带最近 ${String(res.value.maxPinnedItems)} 条，当前本轨已置顶 ${String(res.value.activePinnedCount)} 条）。`
          : '已取消置顶。',
      )
      await loadVault()
    } else {
      setNotice(res.message ?? '置顶失败')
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
      setNotice(`已彻底移出已作废条目《${m.title}》。`)
      await loadVault()
    } else {
      setNotice(res.message ?? '删除失败')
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
      setNotice(`已从冷库重新唤醒《${m.title}》。`)
      await loadVault()
    } else {
      setNotice(res.message ?? '唤醒失败')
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

  const handleJumpEdge = (edge: NeighborhoodEdge): void => {
    if (edge.relation === 'origin_session') {
      setNotice(`出自会话 ${edge.targetId}，可在「01 工作区」历史名录中翻阅该场会话本。`)
    } else {
      setQuery(edge.label)
    }
  }

  return h(
    'section',
    { className: 'nm-frame' },
    notice !== null ? h('div', { className: 'nm-notice', style: { marginTop: '0', marginBottom: '10px' } }, notice) : null,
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
      h(
        'span',
        { className: 'nm-sec-sub' },
        `共 ${String(filteredVault.length)} 条 · 每轨开场置顶上限 ${String(pinnedInfo.max)} 条（当前已置顶 ${String(pinnedInfo.active)}）`,
      ),
    ),
    h(
      'div',
      { className: 'nm-row', style: { marginBottom: '10px' } },
      h('input', {
        type: 'search',
        className: 'nm-input',
        style: { flex: '1 1 220px' },
        placeholder: recallMode
          ? '输入任意问题或关键词，点下方「测试召回」看模型实际会召回哪些记忆…'
          : '按标题、正文、原话或工作区筛选…',
        value: query,
        onInput: (e: Event) => setQuery((e.target as HTMLInputElement).value),
      }),
      h(
        'button',
        {
          type: 'button',
          className: `nm-btn nm-btn-sm ${recallMode ? '' : 'nm-btn-ghost'}`,
          onClick: () => setRecallMode(!recallMode),
        },
        recallMode ? '收起模拟召回' : '模拟召回',
      ),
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
    recallMode ? h(VaultRecallSandbox, { query, includeCold: showSuperseded }) : null,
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
                onJumpEdge: handleJumpEdge,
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
                        onJumpEdge: handleJumpEdge,
                        actions: renderVaultActions(m),
                      }),
                    )
                  : null,
              )
            }),
          ),
  )
}
