/**
 * Right Sidebar Session Folio & Interweaving Marginalia (`src/ui/session-folio.ts`):
 *  - Sticky editorial TOC (`交织 · 在场 · 决定 · 现场 · 手记 · 气候 · 封存`)
 *  - `drc`-style interweaving notes with `〔指向 ...〕` target tags, model `→` replies,
 *    and two-step delete confirmation (auto-resets on session switch).
 *  - Collector's Ticket cards with 1-hop Forking Path drawer, manual supersede/restore, pin.
 *  - Irreversible Seal drawer gated by typing the exact 6-char session shortId.
 */

import './react-env.js'
import {
  apiRequest,
  assetUrl,
  formatCnDate,
  isSubmitKey,
  type NeighborhoodEdge,
  type PanelMemory,
  type SessionPagePayload,
} from './api.js'
import type { VNode } from './react-env.js'
import { BotanicalFlourish, CollectorTicket, PROP_ASSETS } from './components.js'

function extractSessionIdFromProps(props: Record<string, unknown>): string {
  const scope = props['scope'] as Record<string, unknown> | undefined
  const params = props['params'] as Record<string, unknown> | undefined
  const tab = props['tab'] as Record<string, unknown> | undefined
  const tabParams = tab?.['params'] as Record<string, unknown> | undefined
  const tabMeta = tab?.['meta'] as Record<string, unknown> | undefined
  const candidates = [
    scope?.['sessionId'],
    params?.['sessionId'],
    tabParams?.['sessionId'],
    tabMeta?.['sessionId'],
    props['sessionId'],
    props['id'],
  ]
  const found = candidates.find((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return found !== undefined ? found.trim() : ''
}

function dreamEchoKindLabel(kind: string): string {
  if (kind === 'thread') return '跨场线索'
  if (kind === 'doubt') return '旧记忆重审'
  if (kind === 'drift') return '漂流念头'
  if (kind === 'revision') return '底稿改写'
  return kind
}

/** Guard against stale `/session-digest` notices after switching sessions mid-flight. */
let digestRequestSeq = 0

export function SessionFolioTab(props: Record<string, unknown>): VNode {
  const hostId = extractSessionIdFromProps(props)
  const [state, setState] = useState<{ phase: 'loading' | 'ok' | 'err' | 'empty'; data: SessionPagePayload | null; msg: string }>({
    phase: hostId ? 'loading' : 'err',
    data: null,
    msg: hostId ? '' : '当前窗口未绑定会话。',
  })
  const [noteOpen, setNoteOpen] = useState<string | null>(null)
  const [noteTarget, setNoteTarget] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const [confirmDel, setConfirmDel] = useState(-1)
  const [voidTarget, setVoidTarget] = useState<string | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [hoodById, setHoodById] = useState<Record<string, readonly NeighborhoodEdge[]>>({})
  const [sealOpen, setSealOpen] = useState(false)
  const [sealInput, setSealInput] = useState('')
  const [notice, setNotice] = useState<{ area: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDeleteMem, setConfirmDeleteMem] = useState<string | null>(null)
  const [titleEditing, setTitleEditing] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [digesting, setDigesting] = useState(false)
  const [activeSec, setActiveSec] = useState<string>('nm-sec-now')

  const refresh = async (): Promise<void> => {
    if (!hostId) return
    const res = await apiRequest<SessionPagePayload>(`/session-page?hostId=${encodeURIComponent(hostId)}`)
    if (res.ok && res.value) {
      setState({ phase: 'ok', data: res.value, msg: '' })
    } else if (res.status === 404 && res.error === 'not_found') {
      setState({ phase: 'empty', data: null, msg: '' })
    } else {
      setState({ phase: 'err', data: null, msg: res.message ?? '未能读取本场会话本' })
    }
  }

  const saveSessionTitle = async (): Promise<void> => {
    const clean = titleDraft.trim()
    if (!clean || !hostId || busy) return
    setBusy(true)
    const res = await apiRequest('/session-title', {
      method: 'POST',
      body: { hostId, title: clean },
    })
    setBusy(false)
    if (res.ok) {
      setTitleEditing(false)
      await refresh()
    } else {
      setNotice({ area: 'notes', text: res.message ?? '修改会话标题失败' })
    }
  }

  const runManualDigest = async (): Promise<void> => {
    if (!hostId || busy || digesting) return
    const seq = (digestRequestSeq += 1)
    setDigesting(true)
    setNotice({ area: 'digest', text: '正在后台静默整理本场记忆…' })
    const res = await apiRequest<{
      skipped: boolean
      skipReason?: string
      createdCount: number
      supersededCount: number
      revisitedCount: number
      remainingTurns: number
      warnings: readonly string[]
    }>('/session-digest', {
      method: 'POST',
      body: { hostId },
    })
    if (seq !== digestRequestSeq) return
    setDigesting(false)
    if (res.ok && res.value) {
      const v = res.value
      if (v.skipped) {
        setNotice({ area: 'digest', text: '本场暂无新的未整理内容。' })
      } else {
        const parts = [`新增 ${String(v.createdCount)} 条`]
        if (v.supersededCount > 0) parts.push(`翻案 ${String(v.supersededCount)} 条`)
        if (v.revisitedCount > 0) parts.push(`后来再看 ${String(v.revisitedCount)} 条`)
        const tail = v.remainingTurns > 0 ? `（还有 ${String(v.remainingTurns)} 轮待下次继续）` : ''
        setNotice({ area: 'digest', text: `已完成本场静默整理：${parts.join('、')}${tail}。` })
        await refresh()
      }
    } else {
      setNotice({ area: 'digest', text: res.message ?? '整理本场失败' })
    }
  }

  useEffect(() => {
    digestRequestSeq += 1
    setConfirmDel(-1)
    setConfirmDeleteMem(null)
    setVoidTarget(null)
    setNoteOpen(null)
    setNoteTarget('')
    setSealOpen(false)
    setSealInput('')
    setTitleEditing(false)
    setDigesting(false)
    setActiveSec('nm-sec-now')
    setNotice(null)
    void refresh()
  }, [hostId])

  const submitNote = async (area = 'notes'): Promise<void> => {
    const text = noteDraft.trim()
    if (!text || !hostId || busy) return
    setBusy(true)
    const res = await apiRequest('/notes', {
      method: 'POST',
      body: { hostId, text, target: noteTarget || undefined },
    })
    setBusy(false)
    if (res.ok) {
      setNoteDraft('')
      setNoteTarget('')
      setNoteOpen(null)
      setNotice({ area, text: '已落入页边交织记录，模型下次调记忆工具或整理时会读到。' })
      await refresh()
    } else {
      setNotice({ area, text: res.message ?? '留批注失败' })
    }
  }

  const deleteNote = async (index: number): Promise<void> => {
    if (!hostId || busy) return
    setBusy(true)
    const res = await apiRequest('/notes/remove', { method: 'POST', body: { hostId, index } })
    setBusy(false)
    setConfirmDel(-1)
    if (res.ok) await refresh()
    else setNotice({ area: 'notes', text: res.message ?? '删除失败' })
  }

  const togglePin = async (m: PanelMemory): Promise<void> => {
    setBusy(true)
    const res = await apiRequest<{ maxPinnedItems: number; activePinnedCount: number }>('/memory-pin', {
      method: 'POST',
      body: { id: m.id, pinned: !m.pinned },
    })
    setBusy(false)
    if (res.ok && res.value) {
      setNotice({
        area: m.id,
        text: !m.pinned
          ? `已置顶（开场最多带最近 ${String(res.value.maxPinnedItems)} 条，当前本轨已置顶 ${String(res.value.activePinnedCount)} 条）。`
          : '已取消置顶。',
      })
      await refresh()
    } else {
      setNotice({ area: m.id, text: res.message ?? '置顶操作失败' })
    }
  }

  const submitVerdict = async (id: string, action: 'supersede' | 'restore'): Promise<void> => {
    if (action === 'supersede' && !voidReason.trim()) {
      setNotice({ area: id, text: '请写一句作废理由（只改状态，不动原文）。' })
      return
    }
    setBusy(true)
    const res = await apiRequest('/memory-verdict', {
      method: 'POST',
      body: { id, action, reason: voidReason.trim() },
    })
    setBusy(false)
    if (res.ok) {
      setVoidTarget(null)
      setVoidReason('')
      setNotice({ area: id, text: action === 'supersede' ? '已标为作废，原文完整保留。' : '已恢复有效状态。' })
      await refresh()
    } else {
      setNotice({ area: id, text: res.message ?? '操作失败' })
    }
  }

  const deleteSuperseded = async (m: PanelMemory): Promise<void> => {
    if (busy) return
    setBusy(true)
    const res = await apiRequest('/memory-delete', {
      method: 'POST',
      body: { id: m.id, reason: '人工在右侧会话面板彻底删除已作废条目' },
    })
    setBusy(false)
    setConfirmDeleteMem(null)
    if (res.ok) {
      setNotice({ area: 'notes', text: `已彻底移出已作废条目《${m.title}》。` })
      await refresh()
    } else {
      setNotice({ area: m.id, text: res.message ?? '删除失败' })
    }
  }

  const loadHood = async (id: string): Promise<void> => {
    if (hoodById[id] !== undefined) {
      const next = { ...hoodById }
      delete next[id]
      setHoodById(next)
      return
    }
    const res = await apiRequest<{ edges: readonly NeighborhoodEdge[] }>(
      `/memory-neighborhood?id=${encodeURIComponent(id)}`,
    )
    if (res.ok && res.value) {
      setHoodById((prev) => ({ ...prev, [id]: res.value!.edges }))
    }
  }

  const submitSeal = async (): Promise<void> => {
    if (!hostId || !state.data || busy) return
    setBusy(true)
    const res = await apiRequest('/seal', {
      method: 'POST',
      body: { hostId, confirmShortId: sealInput.trim(), reason: '前端面板手动确认封存' },
    })
    setBusy(false)
    if (res.ok) {
      setSealOpen(false)
      setSealInput('')
      setNotice({ area: 'seal', text: '本场原文已物理移入封存区，前台已擦洗为 0 字节。' })
      await refresh()
    } else {
      setNotice({ area: 'seal', text: res.message ?? '封存未执行' })
    }
  }

  if (state.phase === 'loading') {
    return h('div', { className: 'nm-tab' }, h('div', { className: 'nm-muted' }, '正在展开本场会话本…'))
  }
  if (state.phase === 'empty') {
    return h(
      'div',
      { className: 'nm-tab' },
      h('div', { className: 'nm-masthead' }, h('div', { className: 'nm-mast-title' }, '本场叙事')),
      h('div', { className: 'nm-muted' }, '本场尚未落笔。聊一轮或写下第一则页边批注后，会自动展开本场叙事。'),
      h(
        'div',
        { className: 'nm-note-card' },
        h('textarea', {
          className: 'nm-textarea',
          rows: 3,
          placeholder: '写给模型的一句眉批或纠偏（落笔即成册）…',
          value: noteDraft,
          onInput: (e: Event) => setNoteDraft((e.target as HTMLTextAreaElement).value),
          onKeyDown: (e: KeyboardEvent) => {
            if (isSubmitKey(e)) void submitNote('notes')
          },
        }),
        h(
          'div',
          { className: 'nm-row', style: { marginTop: '6px' } },
          h('button', { type: 'button', className: 'nm-btn nm-btn-sm', disabled: busy, onClick: () => void submitNote('notes') }, '放下眉批'),
          h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', disabled: busy, onClick: () => void refresh() }, '↻ 重新读取'),
          notice ? h('span', { className: 'nm-inline-msg' }, notice.text) : null,
        ),
      ),
    )
  }
  if (state.phase === 'err' || state.data === null) {
    return h(
      'div',
      { className: 'nm-tab' },
      h('div', { className: 'nm-masthead' }, h('div', { className: 'nm-mast-title' }, '本场叙事')),
      h('div', { className: 'nm-notice' }, state.msg || '这场对话尚无会话本记录。'),
      h('button', { type: 'button', className: 'nm-btn nm-btn-ghost', onClick: () => void refresh() }, '重新读取'),
    )
  }

  const d = state.data
  const openCount = d.notes.filter((n) => n.replies.length === 0).length
  const dreamEcho = d.dreamEcho ?? []
  const scrollToSec = (id: string): void => {
    setActiveSec(id)
    if (typeof document !== 'undefined') {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }
  const secClass = (id: string): string => (activeSec === id ? 'nm-frame nm-sec-lit' : 'nm-frame')
  const bookmarks: Array<{ id: string; cls: string; label: string; empty: boolean; hint: string }> = [
    {
      id: 'nm-sec-notes',
      cls: 'nm-bm-notes',
      label: openCount > 0 ? `交织·${String(openCount)}` : '交织',
      empty: d.notes.length === 0,
      hint: openCount > 0 ? `页边交织（${String(openCount)} 条未回）` : `页边交织（${String(d.notes.length)} 条）`,
    },
    {
      id: 'nm-sec-now',
      cls: 'nm-bm-now',
      label: '在场',
      empty: !d.page.now,
      hint: '此刻在场',
    },
    {
      id: 'nm-sec-decisions',
      cls: 'nm-bm-decisions',
      label: '决定',
      empty: d.decisions.length === 0,
      hint: `本场决定账本（${String(d.decisions.length)} 条）`,
    },
    {
      id: 'nm-sec-scenes',
      cls: 'nm-bm-scenes',
      label: '现场',
      empty: d.scenes.length === 0,
      hint: `第一现场（${String(d.scenes.length)} 处）`,
    },
    {
      id: 'nm-sec-memories',
      cls: 'nm-bm-memories',
      label: '手记',
      empty: d.memories.length === 0,
      hint: `本场手记（${String(d.memories.length)} 条）`,
    },
    ...(dreamEcho.length > 0
      ? [
          {
            id: 'nm-sec-dream-echo',
            cls: 'nm-bm-echo',
            label: '余响',
            empty: false,
            hint: `梦的余响（${String(dreamEcho.length)} 条只读）`,
          },
        ]
      : []),
    {
      id: 'nm-sec-seal',
      cls: 'nm-bm-seal',
      label: '封存',
      empty: d.status !== 'sealed',
      hint: d.status === 'sealed' ? '本场已物理封存' : '物理火漆封存抽屉',
    },
  ]

  const renderMemoryTicket = (m: PanelMemory): VNode =>
    h(
      'div',
      { key: m.id },
      h(CollectorTicket, {
        memory: m,
        neighborhood: hoodById[m.id] ?? null,
        actions: h(
          'div',
          { className: 'nm-row' },
          h(
            'button',
            { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => void loadHood(m.id) },
            hoodById[m.id] ? '收起关联' : '关联',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-ghost nm-btn-sm',
              onClick: () => {
                if (noteOpen === m.id) {
                  setNoteOpen(null)
                  setNoteTarget('')
                } else {
                  setNoteTarget(m.title)
                  setNoteOpen(m.id)
                }
              },
            },
            noteOpen === m.id ? '收起批注' : '留批注',
          ),
          m.status === 'active'
            ? h(
                'button',
                { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => void togglePin(m) },
                m.pinned ? '✦ 已置顶' : '置顶',
              )
            : null,
          m.status === 'active'
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn nm-btn-ghost nm-btn-sm',
                  onClick: () => setVoidTarget(voidTarget === m.id ? null : m.id),
                },
                '标作废',
              )
            : m.status === 'superseded' && !m.supersededBy
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-btn nm-btn-ghost nm-btn-sm',
                    onClick: () => void submitVerdict(m.id, 'restore'),
                  },
                  '恢复',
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
        ),
      }),
      noteOpen === m.id
        ? h(
            'div',
            { className: 'nm-note-card' },
            h('div', { className: 'nm-note-target' }, `正在给《${m.title}》留批注`),
            h('textarea', {
              className: 'nm-textarea',
              rows: 3,
              placeholder: '写一句眉批或纠偏（整理时将作为本人原话吸收）…',
              value: noteDraft,
              onInput: (e: Event) => setNoteDraft((e.target as HTMLTextAreaElement).value),
              onKeyDown: (e: KeyboardEvent) => {
                if (isSubmitKey(e)) void submitNote(m.id)
              },
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '6px' } },
              h('button', { type: 'button', className: 'nm-btn nm-btn-sm', disabled: busy, onClick: () => void submitNote(m.id) }, '放下眉批'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn nm-btn-ghost nm-btn-sm',
                  onClick: () => {
                    setNoteOpen(null)
                    setNoteTarget('')
                  },
                },
                '收起',
              ),
              h('span', { className: 'nm-spacer' }),
              h('span', { className: 'nm-sec-sub' }, 'Ctrl+Enter'),
            ),
          )
        : null,
      notice?.area === m.id ? h('div', { className: 'nm-notice' }, notice.text) : null,
      voidTarget === m.id
        ? h(
            'div',
            { className: 'nm-note-card' },
            h('div', { className: 'nm-muted' }, '只改状态与理由，原文一字不动：'),
            h('textarea', {
              className: 'nm-textarea',
              rows: 2,
              placeholder: '写一句作废理由…',
              value: voidReason,
              onInput: (e: Event) => setVoidReason((e.target as HTMLTextAreaElement).value),
              onKeyDown: (e: KeyboardEvent) => {
                if (isSubmitKey(e)) void submitVerdict(m.id, 'supersede')
              },
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '6px' } },
              h('button', { type: 'button', className: 'nm-btn nm-btn-sm', onClick: () => void submitVerdict(m.id, 'supersede') }, '确认标作废'),
              h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setVoidTarget(null) }, '取消'),
            ),
          )
        : null,
    )

  const onFolioScroll = (e: Event): void => {
    if (typeof document === 'undefined') return
    const container = e.currentTarget as HTMLElement | null
    if (!container) return
    const anchorY = container.getBoundingClientRect().top + 96
    let current = bookmarks[0]?.id ?? 'nm-sec-now'
    for (const bm of bookmarks) {
      const el = document.getElementById(bm.id)
      if (!el) continue
      if (el.getBoundingClientRect().top <= anchorY) {
        current = bm.id
      }
    }
    if (current !== activeSec) setActiveSec(current)
  }

  return h(
    'div',
    { className: 'nm-tab', onScroll: onFolioScroll },
    h(
      'div',
      { className: 'nm-folio-shell' },
      h(
        'div',
        { className: 'nm-folio-paper' },
        h(
          'header',
          { className: 'nm-masthead' },
      h(
        'div',
        { className: 'nm-mast-meta' },
        h('span', null, 'SESSION FOLIO'),
        h('span', null, `${d.workspace} · ${formatCnDate()}`),
      ),
      titleEditing
        ? h(
            'div',
            { className: 'nm-row', style: { justifyContent: 'center', margin: '10px 0 4px' } },
            h('input', {
              className: 'nm-input',
              style: { maxWidth: '220px', textAlign: 'center', padding: '4px 8px' },
              value: titleDraft,
              onInput: (e: Event) => setTitleDraft((e.target as HTMLInputElement).value),
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key === 'Enter') void saveSessionTitle()
                if (e.key === 'Escape') setTitleEditing(false)
              },
            }),
            h('button', { type: 'button', className: 'nm-btn nm-btn-sm', disabled: busy, onClick: () => void saveSessionTitle() }, '保存'),
            h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setTitleEditing(false) }, '取消'),
          )
        : h(
            'div',
            { className: 'nm-mast-title-row' },
            h('div', { className: 'nm-mast-title', style: { fontSize: '17px', margin: 0 } }, d.title),
            d.status !== 'sealed'
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-title-edit-btn',
                    title: '修改本场记忆库标题',
                    onClick: () => {
                      setTitleDraft(d.title)
                      setTitleEditing(true)
                    },
                  },
                  '✎',
                )
              : null,
          ),
      h(BotanicalFlourish, { label: `${d.id} · 第 ${String(d.turnCount)} 轮` }),
      d.status !== 'sealed'
        ? h(
            'div',
            { className: 'nm-row', style: { justifyContent: 'center', marginTop: '6px', gap: '6px' } },
            h(
              'button',
              {
                type: 'button',
                className: 'nm-btn nm-btn-ghost nm-btn-sm',
                title: '静默后台整理本场记忆（不占主会话对话）',
                disabled: busy || digesting,
                onClick: () => void runManualDigest(),
              },
              digesting ? '整理本场中…' : '✦ 整理本场',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'nm-btn nm-btn-ghost nm-btn-sm',
                title: '重新读取本场最新记录',
                disabled: busy || digesting,
                onClick: () => void refresh(),
              },
              '↻ 刷新',
            ),
          )
        : null,
    ),
    notice && (notice.area === 'notes' || notice.area === 'digest') ? h('div', { className: 'nm-notice' }, notice.text) : null,

    // 1. Interweaving Marginalia (工作记录)
    h(
      'section',
      { id: 'nm-sec-notes', className: secClass('nm-sec-notes') },
      h(
        'div',
        { className: 'nm-sec-head' },
        h('span', { className: 'nm-sec-title' }, '页边交织 · 工作记录'),
        h('span', { className: 'nm-sec-sub' }, openCount > 0 ? `未回 ${String(openCount)}` : `${String(d.notes.length)} 条`),
      ),
      ...d.notes.map((n) =>
        h(
          'div',
          { key: `note-${String(n.index)}`, className: 'nm-note-card' },
          n.target ? h('div', { className: 'nm-note-target' }, `指向 ${n.target}`) : null,
          h('p', { className: 'nm-note-text' }, n.text),
          n.replies.length > 0
            ? h(
                'div',
                { className: 'nm-reply-box' },
                ...n.replies.map((r, ri) =>
                  h(
                    'div',
                    { key: `r-${String(ri)}`, className: 'nm-reply-line' },
                    h('span', { className: 'nm-reply-arrow' }, '→'),
                    r,
                  ),
                ),
              )
            : null,
          h(
            'div',
            { className: 'nm-row', style: { marginTop: '6px' } },
            h('span', { className: 'nm-spacer' }),
            confirmDel === n.index
              ? h(
                  'span',
                  { className: 'nm-row' },
                  h('button', { type: 'button', className: 'nm-btn nm-btn-danger nm-btn-sm', onClick: () => void deleteNote(n.index) }, '确认删？'),
                  h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setConfirmDel(-1) }, '算了'),
                )
              : h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setConfirmDel(n.index) }, '删掉'),
          ),
        ),
      ),
      noteOpen === 'top'
        ? h(
            'div',
            { className: 'nm-note-card' },
            noteTarget ? h('div', { className: 'nm-note-target' }, `指向 ${noteTarget}`) : null,
            h('textarea', {
              className: 'nm-textarea',
              rows: 3,
              placeholder: '写给模型的一句眉批或纠偏（整理时将作为本人原话吸收）…',
              value: noteDraft,
              onInput: (e: Event) => setNoteDraft((e.target as HTMLTextAreaElement).value),
              onKeyDown: (e: KeyboardEvent) => {
                if (isSubmitKey(e)) void submitNote('notes')
              },
            }),
            h(
              'div',
              { className: 'nm-row', style: { marginTop: '6px' } },
              h('button', { type: 'button', className: 'nm-btn nm-btn-sm', disabled: busy, onClick: () => void submitNote('notes') }, '放下眉批'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'nm-btn nm-btn-ghost nm-btn-sm',
                  onClick: () => {
                    setNoteOpen(null)
                    setNoteTarget('')
                  },
                },
                '收起',
              ),
              h('span', { className: 'nm-spacer' }),
              h('span', { className: 'nm-sec-sub' }, 'Ctrl+Enter'),
            ),
          )
        : h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-ghost',
              style: { width: '100%' },
              onClick: () => {
                setNoteTarget('')
                setNoteOpen('top')
              },
            },
            '— 留一行眉批给它 —',
          ),
    ),

    // 2. Session Page (此刻在场 / 更正 / 未完)
    h(
      'section',
      { id: 'nm-sec-now', className: secClass('nm-sec-now') },
      h('div', { className: 'nm-sec-head' }, h('span', { className: 'nm-sec-title' }, '此刻在场'), h('span', { className: 'nm-sec-sub' }, 'LIVE PRESENT')),
      h('p', { className: 'nm-ticket-body' }, d.page.now || '（本场此刻页尚未起笔）'),
      d.page.open
        ? h('div', null, h('div', { className: 'nm-sec-sub', style: { marginTop: '8px' } }, '本场未完'), h('p', { className: 'nm-ticket-body' }, d.page.open))
        : null,
      d.page.facts
        ? h('div', null, h('div', { className: 'nm-sec-sub', style: { marginTop: '8px' } }, '本场更正'), h('p', { className: 'nm-ticket-body' }, d.page.facts))
        : null,
    ),

    // 3. Decisions born in this session
    h(
      'section',
      { id: 'nm-sec-decisions', className: secClass('nm-sec-decisions') },
      h('div', { className: 'nm-sec-head' }, h('span', { className: 'nm-sec-title' }, '本场决定账本'), h('span', { className: 'nm-sec-sub' }, `${String(d.decisions.length)} 条`)),
      d.decisions.length === 0
        ? h('div', { className: 'nm-muted' }, '本场尚未沉淀拍板决定。')
        : h('div', null, ...d.decisions.map(renderMemoryTicket)),
    ),

    // 4. First-hand Scenes
    h(
      'section',
      { id: 'nm-sec-scenes', className: secClass('nm-sec-scenes') },
      h('div', { className: 'nm-sec-head' }, h('span', { className: 'nm-sec-title' }, '第一现场'), h('span', { className: 'nm-sec-sub' }, `${String(d.scenes.length)} 处`)),
      d.scenes.length === 0
        ? h('div', { className: 'nm-muted' }, '本场尚未抓取第一现场。')
        : h(
            'div',
            null,
            ...d.scenes.map((s) =>
              h(
                'div',
                { key: s.id, className: 'nm-note-card' },
                h('div', { className: 'nm-row' }, h('span', { className: 'nm-stamp' }, `第 ${String(s.turn)} 轮`), h('strong', null, s.title)),
                h('p', { className: 'nm-ticket-body', style: { marginTop: '4px' } }, s.body),
                s.quote ? h('blockquote', { className: 'nm-quote' }, h('span', { className: 'nm-qmark' }, '“'), s.quote) : null,
              ),
            ),
          ),
    ),

    // 5. Session Memories
    h(
      'section',
      { id: 'nm-sec-memories', className: secClass('nm-sec-memories') },
      h('div', { className: 'nm-sec-head' }, h('span', { className: 'nm-sec-title' }, '本场手记'), h('span', { className: 'nm-sec-sub' }, `${String(d.memories.length)} 条`)),
      d.memories.length === 0
        ? h('div', { className: 'nm-muted' }, '本场尚未提炼跨会话手记。')
        : h('div', null, ...d.memories.map(renderMemoryTicket)),
    ),

    // 5b. Read-only Dream Echo (never copied into the session or counted as memories)
    dreamEcho.length > 0
      ? h(
          'section',
          { id: 'nm-sec-dream-echo', className: secClass('nm-sec-dream-echo') },
          h(
            'div',
            { className: 'nm-sec-head' },
            h('span', { className: 'nm-sec-title' }, '梦的余响'),
            h('span', { className: 'nm-sec-sub' }, `只读 · ${String(dreamEcho.length)} 条`),
          ),
          h(
            'div',
            { className: 'nm-dream-echo-note' },
            '来自梦层的只读提案，尚未写入本场或正式记忆；确认请到「记忆花园 · 07 梦」。',
          ),
          ...dreamEcho.map((echo) =>
            h(
              'div',
              { key: echo.confidenceHash, className: 'nm-dream-echo-card' },
              h(
                'div',
                { className: 'nm-row' },
                h('span', { className: 'nm-stamp' }, dreamEchoKindLabel(echo.kind)),
                h('strong', { className: 'nm-dream-title' }, echo.title),
                h('span', { className: 'nm-spacer' }),
                h('span', { className: 'nm-dream-sub' }, echo.createdAt.slice(0, 10)),
              ),
              h('p', { className: 'nm-ticket-body', style: { marginTop: '6px' } }, echo.body),
              h(
                'div',
                { className: 'nm-dream-sub' },
                `来源手记 ${String(echo.sourceMemoryIds.length)} 条 · 来源会话 ${String(echo.sourceSessionIds.length)} 场`,
              ),
            ),
          ),
        )
      : null,

    // 6. Irreversible Seal Safety Drawer
    h(
      'section',
      { id: 'nm-sec-seal', style: { marginTop: '14px', textAlign: 'center' } },
      notice?.area === 'seal' ? h('div', { className: 'nm-notice', style: { textAlign: 'left' } }, notice.text) : null,
      d.status === 'sealed'
        ? h(
            'div',
            { className: 'nm-muted' },
            h('img', {
              className: 'nm-wax-seal-mini',
              src: assetUrl(PROP_ASSETS.waxSeal),
              alt: '',
              'aria-hidden': 'true',
            }),
            '本场已处于物理封存状态。',
          )
        : !sealOpen
          ? h(
              'button',
              { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => setSealOpen(true) },
              '封存本场敏感对话…',
            )
          : h(
              'div',
              { className: 'nm-alert-warn', style: { textAlign: 'left' } },
              h(
                'div',
                { className: 'nm-seal-head' },
                h('img', {
                  className: 'nm-wax-seal-img',
                  src: assetUrl(PROP_ASSETS.waxSeal),
                  alt: '',
                  'aria-hidden': 'true',
                }),
                h(
                  'div',
                  null,
                  h('strong', null, '不可逆操作 · 物理火漆封存'),
                  h(
                    'p',
                    { style: { margin: '4px 0 0' } },
                    `确认后将把本场原始轮次与前台文字擦洗为 0 字节并移入物理封存区（已提炼进全局的手记需单独标作废）。请输入本场 6 位短 ID「${d.shortId}」以点亮确认键：`,
                  ),
                ),
              ),
              h('input', {
                className: 'nm-input',
                placeholder: `输入 ${d.shortId}`,
                value: sealInput,
                onInput: (e: Event) => setSealInput((e.target as HTMLInputElement).value),
              }),
              h(
                'div',
                { className: 'nm-row', style: { marginTop: '8px' } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-btn nm-btn-danger nm-btn-sm',
                    disabled: busy || sealInput.trim() !== d.shortId,
                    onClick: () => void submitSeal(),
                  },
                  '确认不可逆封存',
                ),
                h('button', { type: 'button', className: 'nm-btn nm-btn-ghost nm-btn-sm', onClick: () => { setSealOpen(false); setSealInput('') } }, '取消'),
              ),
            ),
    ),
    h('div', { className: 'nm-footer-mark' }, '— ❖ —'),
      ),
      h(
        'nav',
        { className: 'nm-bookmark-rail', 'aria-label': '本场手账书签' },
        ...bookmarks.map((bm) =>
          h(
            'button',
            {
              key: bm.id,
              type: 'button',
              title: bm.hint,
              'aria-label': bm.hint,
              className: `nm-bm-tab ${bm.cls} ${activeSec === bm.id ? 'nm-on' : ''} ${bm.empty ? 'nm-bm-empty' : ''}`,
              onClick: () => scrollToSec(bm.id),
            },
            h('span', { className: 'nm-bm-dot', 'aria-hidden': 'true' }),
            bm.label,
          ),
        ),
      ),
    ),
  )
}
