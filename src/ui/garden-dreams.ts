/**
 * «07 梦» Dream Proposal Timeline, Tombstones & Unified Ledger (`src/ui/garden-dreams.ts`):
 *  - Track switcher (工作轨 / 陪伴轨) + manual single-shot dream trigger.
 *  - Active/ended dream proposal cards with two-step human confirmation (thread with
 *    optional insight-only mode, doubt actions, revision full-text preview) and delete.
 *  - Dismissed tombstone list with one-click suppression removal.
 *  - Collapsible unified audit ledger (digest + dream runs & decisions).
 */

import './react-env.js'
import {
  apiRequest,
  trackLabel,
  type DreamBoardPayload,
  type DreamCardItem,
  type DreamRunPayload,
  type DreamTombstoneItem,
  type JournalEntryItem,
  type JournalPayload,
} from './api.js'
import type { VNode } from './react-env.js'
import { FrameCorners } from './components.js'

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

export function GardenDreamsPane(): VNode {
  const [dreamTrack, setDreamTrack] = useState<'work' | 'companion'>('work')
  const [dreamBoard, setDreamBoard] = useState<DreamBoardPayload | null>(null)
  const [dreamJournal, setDreamJournal] = useState<JournalPayload | null>(null)
  const [dreamBusy, setDreamBusy] = useState(false)
  const [dreamLedgerOpen, setDreamLedgerOpen] = useState(false)
  const [dreamConfirmId, setDreamConfirmId] = useState<string | null>(null)
  const [dreamShowEnded, setDreamShowEnded] = useState(false)
  const [dreamDeleteId, setDreamDeleteId] = useState<string | null>(null)
  const [dreamThreadInsightOnly, setDreamThreadInsightOnly] = useState(false)
  const [dreamNotice, setDreamNotice] = useState<string | null>(null)

  const loadDreams = async (track: 'work' | 'companion'): Promise<void> => {
    const [boardRes, ledgerRes] = await Promise.all([
      apiRequest<DreamBoardPayload>(`/dreams?track=${track}`),
      apiRequest<JournalPayload>('/journal?limit=60'),
    ])
    if (boardRes.ok && boardRes.value) {
      setDreamBoard(boardRes.value)
    } else {
      setDreamNotice(boardRes.message ?? '读取梦层失败')
    }
    if (ledgerRes.ok && ledgerRes.value) {
      setDreamJournal(ledgerRes.value)
    } else if (boardRes.ok) {
      setDreamNotice(ledgerRes.message ?? '读取整理账本失败')
    }
  }

  useEffect(() => {
    void loadDreams(dreamTrack)
  }, [])

  const switchDreamTrack = (next: 'work' | 'companion'): void => {
    if (next === dreamTrack) return
    setDreamTrack(next)
    setDreamBoard(null)
    setDreamConfirmId(null)
    setDreamThreadInsightOnly(false)
    setDreamNotice(null)
    void loadDreams(next)
  }

  const runDreamNow = async (): Promise<void> => {
    if (dreamBusy) return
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
        setDreamNotice('这一轨暂时没有可做的梦：候选为 0，没有调用模型。')
      } else if (res.value.discarded.length > 0) {
        setDreamNotice(
          `做完一场梦：留下 ${String(res.value.createdDreamIds.length)} 张梦记，丢弃 ${String(res.value.discarded.length)} 张。`,
        )
      } else {
        setDreamNotice(`做完一场梦：留下 ${String(res.value.createdDreamIds.length)} 张梦记。`)
      }
    } else {
      setDreamNotice(res.message ?? '做梦失败')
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
      setDreamNotice(
        dream.kind === 'thread'
          ? insightOnly
            ? `已确认固化：新建${targetKind === 'motif' ? '织线' : '习惯'}记忆 ${res.value?.createdMemoryId ?? ''}；仅采纳视角，源手记保持原状。`
            : `已确认固化：新建${targetKind === 'motif' ? '织线' : '习惯'}记忆 ${res.value?.createdMemoryId ?? ''}。`
          : dream.kind === 'revision'
            ? `已确认改写并写入 ${dreamDocLabel(res.value?.targetDoc ?? dream.targetDoc)}；旧稿已留历史备份。`
            : `已采纳建议（${dreamActionLabel(dream.suggestedAction)}）。`,
      )
    } else {
      setDreamNotice(res.message ?? '确认失败')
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
    setDreamNotice(
      res.ok
        ? dream.kind === 'drift'
          ? '已记下「知道了」，并写入抑制墓碑。'
          : '已驳回并写入抑制墓碑。'
        : (res.message ?? '驳回失败'),
    )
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
    setDreamNotice(res.ok ? `已删除梦记：${dream.title}` : (res.message ?? '删除失败'))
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
    setDreamNotice(
      res.ok
        ? `已解除抑制：${tombstone.title || tombstone.kind}。之后相同证据可以再次被提出。`
        : (res.message ?? '解除抑制失败'),
    )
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
        h('div', { className: 'nm-dream-sub' }, `建议正文：${dream.suggestedText ?? '（空）'}`),
        h(
          'div',
          { className: 'nm-row', style: { marginTop: '6px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'nm-btn nm-btn-sm',
              disabled: dreamBusy,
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
              disabled: dreamBusy,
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
                  disabled: dreamBusy,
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
            disabled: dreamBusy,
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
            disabled: dreamBusy,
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
                    disabled: dreamBusy,
                    onClick: () => void submitDreamDismiss(dream),
                  },
                  '知道了',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'nm-btn nm-btn-sm',
                    disabled: dreamBusy,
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
                    disabled: dreamBusy,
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
                disabled: dreamBusy,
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
                disabled: dreamBusy,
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

  const renderBody = (): VNode => {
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
              disabled: dreamBusy,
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
        dreamNotice !== null ? h('div', { className: 'nm-notice' }, dreamNotice) : null,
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
                      disabled: dreamBusy,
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

  return h(
    'section',
    { className: 'nm-frame' },
    h(FrameCorners, null),
    h(
      'div',
      { className: 'nm-sec-head' },
      h('span', { className: 'nm-sec-title' }, '梦 · 跨会话的提案层'),
      h('span', { className: 'nm-sec-sub' }, '手动做梦 · 仅人工确认'),
    ),
    renderBody(),
  )
}
