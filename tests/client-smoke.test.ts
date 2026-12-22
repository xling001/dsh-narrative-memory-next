/**
 * Client UI Smoke, SVG Hygiene & Dual-Theme Contrast Suite (`tests/client-smoke.test.ts`).
 */

import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

interface VNode {
  type: unknown
  props: Record<string, unknown>
  children: unknown[]
}

interface Registration {
  slot: string
  props: Record<string, unknown>
  component: (props: Record<string, unknown>) => unknown
}

function isNode(v: unknown): v is VNode {
  return typeof v === 'object' && v !== null && 'type' in v && 'children' in v
}

function textOf(value: unknown, depth = 0): string {
  if (depth > 30) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map((c) => textOf(c, depth + 1)).join(' ')
  if (!isNode(value)) return ''
  if (typeof value.type === 'function') {
    return textOf((value.type as (p: Record<string, unknown>) => unknown)(value.props), depth + 1)
  }
  return value.children.map((c) => textOf(c, depth + 1)).join(' ')
}

function imgSrcsOf(value: unknown, depth = 0): string[] {
  if (depth > 30) return []
  if (Array.isArray(value)) return value.flatMap((c) => imgSrcsOf(c, depth + 1))
  if (!isNode(value)) return []
  if (typeof value.type === 'function') {
    return imgSrcsOf((value.type as (p: Record<string, unknown>) => unknown)(value.props), depth + 1)
  }
  const own = value.type === 'img' && typeof value.props['src'] === 'string' ? [value.props['src']] : []
  return [...own, ...value.children.flatMap((c) => imgSrcsOf(c, depth + 1))]
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '')
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = hexLuminance(fgHex)
  const l2 = hexLuminance(bgHex)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

async function loadBuiltClient(seed: unknown[]): Promise<{
  registrations: Registration[]
  styleText: string
  resetHooks: () => void
}> {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const registrations: Registration[] = []
  let hookIdx = 0
  let styleText = ''

  const React = {
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): VNode => ({
      type,
      props: props ?? {},
      children,
    }),
    useState: (initial: unknown) => {
      const value = hookIdx < seed.length ? seed[hookIdx] : initial
      hookIdx += 1
      return [value, () => undefined] as const
    },
    useEffect: () => undefined,
  }

  let def: { id: string; factory: (req: (n: string) => unknown) => { apply: (c: unknown) => void } } | undefined
  const sandbox = {
    window: { __ModuleLoader__: { load: (d: typeof def) => { def = d } } },
    document: {
      createElement: () => ({
        setAttribute: () => undefined,
        remove: () => undefined,
        set textContent(v: string) {
          styleText += v
        },
        get textContent() {
          return styleText
        },
      }),
      head: { appendChild: () => undefined },
    },
    console: { log: () => undefined, warn: () => undefined, error: () => undefined },
    fetch: () => Promise.reject(new Error('offline')),
  }

  const vm = await import('node:vm')
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  expect(def?.id).toBe('dsh-narrative-memory')

  const ctx = {
    effect: (fn: () => unknown) => {
      fn()
      return () => undefined
    },
    inject: (_names: string[], cb: (s: unknown) => unknown) => cb({ get: () => undefined }),
    get: () => undefined,
    slots: {
      inject: (_n: string, cb: () => unknown) => cb(),
      register: (props: Record<string, unknown>, component: Registration['component']) => {
        registrations.push({ slot: String(props['name']), props, component })
        return () => undefined
      },
    },
  }

  def!.factory((n) => (n === 'react' ? React : undefined)).apply(ctx)
  return {
    registrations,
    styleText,
    resetHooks: () => {
      hookIdx = 0
    },
  }
}

describe('Narrative & Garden Client UI (built from src/ui/*.ts)', () => {
  it('registers all 5 DSH seats and injects single-encoded paper grain + dual-theme tokens', async () => {
    const { registrations, styleText } = await loadBuiltClient([])
    expect(registrations.map((r) => r.slot).sort()).toEqual([
      'conversation.session.header.utilities',
      'main',
      'sidebar.panellist',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab.title',
    ])
    expect(styleText).toContain('.nm-collector-ticket')
    expect(styleText).toContain('data:image/svg+xml,')
    expect(styleText).toContain('%23g')
    expect(styleText).not.toContain('%2523')
    expect(styleText).toContain('prefers-color-scheme: light')

    // Contrast ratio guard (WCAG AA >= 4.5 for body/accent on both dark & light themes)
    expect(contrastRatio('#ECE7F2', '#1B1820')).toBeGreaterThanOrEqual(7)
    expect(contrastRatio('#B5A8D5', '#1B1820')).toBeGreaterThanOrEqual(6)
    expect(contrastRatio('#241F29', '#F7F3EB')).toBeGreaterThanOrEqual(7)
    expect(contrastRatio('#574F63', '#F7F3EB')).toBeGreaterThanOrEqual(6)
    expect(contrastRatio('#6A5594', '#FDFBF6')).toBeGreaterThanOrEqual(5)
  })

  it('renders right Session Folio with interweaving marginalia, Collector Ticket, and Seal drawer', async () => {
    const sampleSession = {
      phase: 'ok',
      msg: '',
      data: {
        id: 'ns-20261213-8c35a4',
        shortId: '8c35a4',
        title: '叙事与花园前端验证',
        vaultTitle: '叙事与花园前端验证',
        workspace: 'dshproject',
        track: 'work',
        preset: 'engineering',
        status: 'active',
        turnCount: 8,
        updatedAt: '2026-12-13T15:30:00.000Z',
        page: { now: '我正在检查花园细线与票根卡片。', facts: '第 5 轮：对比度通过。', open: '还没验证真机。' },
        scenes: [{ id: 'scene-1', turn: 4, title: '博尔赫斯意象定调', body: '全局设置做成小径分叉的花园。', provenance: 'original', quote: '小径分叉的花园' }],
        notes: [{ index: 0, text: '浅色下的紫要深一点', target: 'theme.ts', replies: ['已调深至 #6A5594'] }],
        dreamEcho: [
          {
            id: 'dr-20261216-echo01',
            kind: 'thread',
            title: '梦的余响线索',
            body: '从两场会话里浮出的节奏，只读呈现。',
            sourceMemoryIds: ['note-20261213-aa11', 'note-20261214-bb22'],
            sourceSessionIds: ['ns-20261213-8c35a4'],
            createdAt: '2026-12-16T00:00:00.000Z',
            confidenceHash: 'sha256:abcdef0123456789',
          },
        ],
        decisions: [
          {
            id: 'decision-20261213-aa11-合并账本',
            kind: 'decision',
            title: '决定账本并入 Markdown',
            track: 'work',
            provenance: 'original',
            status: 'active',
            workspace: 'dshproject',
            originSessionId: 'ns-20261213-8c35a4',
            dateStamp: '2026-12-13',
            createdAt: '2026-12-13T15:20:00.000Z',
            body: '原以为需要单独 claims.json，后来统一成可读 Markdown 决定票根。',
            pinned: true,
          },
        ],
        memories: [],
        climate: null,
      },
    }
    const { registrations, resetHooks } = await loadBuiltClient([sampleSession])
    const tab = registrations.find((r) => r.slot === 'sidebar.right.pane.tab')!
    resetHooks()
    // Verify `props.scope.sessionId` (the exact prop shape passed by dsh-better-sidebar!)
    const text = textOf({ type: tab.component, props: { scope: { sessionId: 'ns-20261213-8c35a4' } }, children: [] })
    expect(text).not.toContain('未绑定会话')
    expect(text).toContain('页边交织')
    expect(text).toContain('浅色下的紫要深一点')
    expect(text).toContain('已调深至 #6A5594')
    expect(text).toContain('决定账本并入 Markdown')
    expect(text).toContain('博尔赫斯意象定调')
    expect(text).toContain('梦的余响')
    expect(text).toContain('梦的余响线索')
    expect(text).toContain('来自梦层的只读提案')
    expect(text).toContain('确认请到「记忆花园 · 07 梦」')
    expect(text).toContain('✦ 整理本场')
    expect(text).toContain('↻ 刷新')
    expect(text).toContain('封存本场敏感对话')
    // Verify inline note editor expands directly below the clicked decision ticket
    const { registrations: regsInline, resetHooks: resetInline } = await loadBuiltClient([
      sampleSession,
      'decision-20261213-aa11-合并账本',
      '决定账本并入 Markdown',
    ])
    const tabInline = regsInline.find((r) => r.slot === 'sidebar.right.pane.tab')!
    resetInline()
    const inlineText = textOf({ type: tabInline.component, props: { scope: { sessionId: 'ns-20261213-8c35a4' } }, children: [] })
    expect(inlineText).toContain('正在给《决定账本并入 Markdown》留批注')
  })

  it('renders left «Garden of Forking Paths» style settings page with corrupted-file read-only protection', async () => {
    const corruptedStyle = {
      source: 'corrupted',
      error: 'Unexpected token B in JSON at position 18',
      style: {
        version: 4,
        userReferenceLabel: '她',
        writingFloor: ['表达落回具体动作。'],
        contrastExamples: [{ aspect: '情绪停顿', prefer: '话说到一半她安静下来。', avoid: '情绪强度0.7', why: '留白' }],
      },
    }
    // GardenArchivePage hook order:
    // 0:pane, 1:notice, 2:busy, 3:workspaces, 4:selectedWs, 5:climateDraft, 6:wsSessions,
    // 7:previewSession, 8:vaultMemories, 9:pinnedInfo, 10:query, 11:kindFilter, 12:viewMode,
    // 13:expandedIds, 14:hoodById, 15:horizon, 16:hStandingDraft, 17:snapView, 18:usDoc,
    // 19:usDraft, 20:styleState, 21:styleDraft
    const seed = [
      'garden', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '',
      corruptedStyle,
      {
        userReferenceLabel: '她',
        personaSupplement: '',
        writingFloorText: '表达落回具体动作。',
        contrastExamples: corruptedStyle.style.contrastExamples,
      },
    ]
    const { registrations, resetHooks } = await loadBuiltClient(seed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('记忆花园')
    expect(text).toContain('记事笔法与预设补充')
    expect(text).toContain('对主对话预设的轻量补充')
    expect(text).toContain('检测到 .narrative/style.json 语法损坏')
    expect(text).toContain('备份损坏原稿并重置写入')
    expect(text).toContain('+ 新增写法参考')
    expect(text).toContain('避开（可选，可留空）')
  })

  it('renders runtime settings pane in 08 设置 with source labels and host read-only section', async () => {
    const settingsPayload = {
      file: { status: 'ok', values: { standingBudgetTokens: 1600 }, warnings: [] },
      plugin: { recallBudgetTokens: 800 },
      defaults: {
        standingBudgetTokens: 2000,
        recallBudgetTokens: 900,
        turnRhythmInterval: 12,
        idleConsolidationMs: 900000,
        turnsRetentionDays: 30,
        workRecallIncludeCompanion: false,
        dreamEnabled: false,
        dreamIntervalMs: 86400000,
        dreamCandidateLimit: 5,
        backgroundModel: '',
      },
      effective: {
        standingBudgetTokens: 1600,
        recallBudgetTokens: 800,
        turnRhythmInterval: 12,
        idleConsolidationMs: 900000,
        turnsRetentionDays: 30,
        workRecallIncludeCompanion: false,
        dreamEnabled: false,
        dreamIntervalMs: 86400000,
        dreamCandidateLimit: 5,
        backgroundModel: '',
      },
      sources: {
        standingBudgetTokens: 'file',
        recallBudgetTokens: 'plugin',
        turnRhythmInterval: 'default',
        idleConsolidationMs: 'default',
        turnsRetentionDays: 'default',
        workRecallIncludeCompanion: 'default',
        dreamEnabled: 'default',
        dreamIntervalMs: 'default',
        dreamCandidateLimit: 'default',
        backgroundModel: 'default',
      },
      definitions: [
        {
          key: 'standingBudgetTokens',
          label: '常驻快照预算',
          description: '注入主对话的常驻记忆快照上限。',
          kind: 'number',
          defaultValue: 2000,
          min: 1200,
          max: 4000,
          step: 50,
          unit: 'token',
        },
        {
          key: 'recallBudgetTokens',
          label: '按需召回预算',
          description: '单次返回上限。',
          kind: 'number',
          defaultValue: 900,
          min: 600,
          max: 1500,
          step: 50,
          unit: 'token',
        },
        {
          key: 'idleConsolidationMs',
          label: '空闲整理等待',
          description: '空闲多久后整理。',
          kind: 'number',
          defaultValue: 900000,
          min: 300000,
          max: 7200000,
          step: 60000,
          unit: '分钟',
          displayDivisor: 60000,
        },
        {
          key: 'workRecallIncludeCompanion',
          label: '工作轨召回可读陪伴轨',
          description: '布尔开关。',
          kind: 'boolean',
          defaultValue: false,
        },
        {
          key: 'dreamEnabled',
          label: '自动做梦',
          description: '只写 L2 提案，绝不自动确认。',
          kind: 'boolean',
          defaultValue: false,
        },
        {
          key: 'dreamIntervalMs',
          label: '自动做梦间隔',
          description: '按轨独立计时。',
          kind: 'number',
          defaultValue: 86400000,
          min: 21600000,
          max: 604800000,
          step: 3600000,
          unit: '小时',
          displayDivisor: 3600000,
        },
        {
          key: 'dreamCandidateLimit',
          label: '单次做梦候选上限',
          description: '候选队列上限。',
          kind: 'number',
          defaultValue: 5,
          min: 1,
          max: 5,
          step: 1,
          unit: '个',
        },
        {
          key: 'backgroundModel',
          label: '后台整理与做梦模型',
          description: '留空则跟随 DSH 当前默认模型。',
          kind: 'string',
          defaultValue: '',
          placeholder: '留空 = 跟随 DSH 默认模型（格式：provider/model）',
        },
      ],
      host: {
        vaultPath: '/path/to/narrative-vault',
        enablePromptSection: true,
        enableTools: true,
        enableTurnCapture: true,
        companionPresets: ['companion-preset'],
        companionWorkspaces: ['dshCompanion'],
      },
      hostModels: {
        defaultModel: 'deepseek/deepseek-chat',
        availableModels: [
          { id: 'anthropic/claude-haiku-4-5', label: 'Claude Haiku 4.5 (anthropic/claude-haiku-4-5)' },
          { id: 'deepseek/deepseek-chat', label: 'deepseek/deepseek-chat' },
        ],
      },
    }
    const seed: unknown[] = [
      'settings', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false, false,
      settingsPayload,
      {
        standingBudgetTokens: 1600,
        recallBudgetTokens: 800,
        turnRhythmInterval: 12,
        idleConsolidationMs: 900000,
        turnsRetentionDays: 30,
        workRecallIncludeCompanion: false,
      },
    ]
    const { registrations, resetHooks } = await loadBuiltClient(seed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('记忆节奏 · 运行设置')
    expect(text).toContain('库内设置')
    expect(text).toContain('插件配置')
    expect(text).toContain('默认值')
    expect(text).toContain('自动做梦')
    expect(text).toContain('自动做梦间隔')
    expect(text).toContain('单次做梦候选上限')
    expect(text).toContain('后台整理与做梦模型')
    expect(text).toContain('跟随 DSH 默认模型（当前：deepseek/deepseek-chat）')
    expect(text).toContain('Claude Haiku 4.5')
    expect(text).toContain('只写 L2 提案，绝不自动确认。')
    expect(text).toContain('保存运行设置')
    expect(text).toContain('恢复默认（清空库内覆盖）')
    expect(text).toContain('宿主级只读（请在 DSH 插件配置中修改）')
    expect(text).toContain('companion-preset')
  })

  it('renders 07 梦 dream timeline, confirmation summary, tombstones and ledger', async () => {
    const threadId = 'dr-20261216-thread1'
    const doubtId = 'dr-20261216-doubt01'
    const driftId = 'dr-20261216-drift01'
    const endedId = 'dr-20261215-ended01'
    const sampleBoard = {
      dreams: [
        {
          id: threadId,
          track: 'work',
          kind: 'thread',
          status: 'active',
          title: '跨场反复的取舍节奏',
          body: '她总先把边界写清，再动手改最小的一处。',
          evidenceMemoryIds: ['note-20261201-aa11', 'note-20261205-bb22'],
          sourceSessionIds: ['ns-20261201-1a2b3c', 'ns-20261205-4d5e6f'],
          dreamRunId: 'run-20261216-aaaaaa',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
          fingerprint: 'sha256:thumb1',
        },
        {
          id: doubtId,
          track: 'work',
          kind: 'doubt',
          status: 'active',
          title: '旧决定是否仍成立',
          body: '这条旧决定值得回头核对证据与来路。',
          evidenceMemoryIds: ['decision-20261120-aa11'],
          sourceSessionIds: ['ns-20261120-1a2b3c', 'ns-20261201-1a2b3c'],
          dreamRunId: 'run-20261216-aaaaaa',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
          fingerprint: 'sha256:thumb2',
          suggestedAction: 'revisit',
          targetMemoryId: 'decision-20261120-aa11',
          suggestedText: '现在回头看，这条旧决定仍成立但边界要收紧。',
        },
        {
          id: driftId,
          track: 'work',
          kind: 'drift',
          status: 'active',
          title: '一条会过期的念头',
          body: '先记下这个念头，几天后再看是否还成立。',
          evidenceMemoryIds: ['note-20261205-bb22'],
          sourceSessionIds: ['ns-20261205-4d5e6f'],
          dreamRunId: 'run-20261216-aaaaaa',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
          fingerprint: 'sha256:thumb3',
          expiresAt: '2026-12-31T00:00:00.000Z',
        },
        {
          id: endedId,
          track: 'work',
          kind: 'thread',
          status: 'confirmed',
          title: '已确认的旧梦',
          body: '这张已经确认并固化为正式记忆。',
          evidenceMemoryIds: ['note-20261201-aa11'],
          sourceSessionIds: ['ns-20261201-1a2b3c'],
          dreamRunId: 'run-20261215-bbbbbb',
          createdAt: '2026-12-15T00:00:00.000Z',
          updatedAt: '2026-12-15T00:00:00.000Z',
          fingerprint: 'sha256:thumb4',
          confirmedTargetId: 'habit-20261215-cccc',
        },
      ],
      tombstones: [
        {
          id: 'tb-20261215-aa11',
          track: 'work',
          kind: 'thread',
          fingerprint: 'sha256:deadbeef',
          title: '被驳回的旧梦',
          evidenceMemoryIds: ['note-20261201-aa11'],
          sourceSessionIds: ['ns-20261201-1a2b3c'],
          reason: '用户驳回',
          createdAt: '2026-12-15T00:00:00.000Z',
        },
      ],
      lastRun: {
        runId: 'run-20261216-aaaaaa',
        track: 'work',
        status: 'completed',
        startedAt: '2026-12-16T00:00:00.000Z',
        finishedAt: '2026-12-16T00:00:05.000Z',
        durationMs: 5000,
        candidateCount: 3,
        createdDreamIds: [threadId, doubtId, driftId],
        discarded: [{ title: '坏卡', reason: 'LENGTH_OVER_LIMIT' }],
        warnings: ['有一条警告'],
        model: 'fake/dream-test',
      },
      warnings: [],
    }
    const sampleJournal = {
      limit: 60,
      entries: [
        {
          id: 'jrn-1',
          target: 'digest',
          targetId: 'ns-20261216-1a2b3c',
          actor: 'model',
          timestamp: '2026-12-16T01:00:00.000Z',
          reason: '单场增量整理完成',
          diffSummary: '整理 ns-20261216-1a2b3c：新增 1 条、作废 0 条、回看 0 条、警告 0 条',
          runType: 'digest',
          event: 'digest.run',
          track: 'work',
        },
        {
          id: 'jrn-2',
          target: 'dream',
          targetId: 'run-20261216-aaaaaa',
          actor: 'model',
          timestamp: '2026-12-16T02:00:00.000Z',
          reason: '做梦阶段 2：模型生成候选梦记',
          diffSummary: 'run run-20261216-aaaaaa 产出 3 张梦记，丢弃 1 条',
          runType: 'dream',
          event: 'dream.run',
          track: 'work',
        },
        {
          id: 'jrn-3',
          target: 'dream',
          targetId: threadId,
          actor: 'human',
          timestamp: '2026-12-16T03:00:00.000Z',
          reason: '人工确认 thread 梦记，固化为 habit',
          diffSummary: '新建 habit 记忆 habit-1，归并 2 条源手记',
          runType: 'dream',
          event: 'dream.confirm',
          track: 'work',
        },
        {
          id: 'jrn-4',
          target: 'dream',
          targetId: 'dr-20261214-deleted',
          actor: 'human',
          timestamp: '2026-12-16T04:00:00.000Z',
          reason: '人工删除梦记',
          diffSummary: '删除梦记文件 dr-20261214-deleted；未改动正式记忆与墓碑',
          runType: 'dream',
          event: 'dream.delete',
          track: 'work',
        },
      ],
    }
    const seed: unknown[] = [
      'dream', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false, false,
      'work',
      sampleBoard,
      sampleJournal,
      false,
      true,
      threadId,
      true,
      doubtId,
      true,
    ]
    const { registrations, resetHooks } = await loadBuiltClient(seed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('梦 · 跨会话的提案层')
    expect(text).toContain('做个梦')
    expect(text).toContain('工作轨')
    expect(text).toContain('陪伴轨')
    expect(text).toContain('上次运行：完成')
    expect(text).toContain('丢弃原因')
    expect(text).toContain('坏卡')
    expect(text).toContain('跨场反复的取舍节奏')
    expect(text).toContain('旧决定是否仍成立')
    expect(text).toContain('一条会过期的念头')
    expect(text).toContain('知道了')
    expect(text).toContain('二次确认：将新建一条正式 habit（习惯）记忆')
    expect(text).toContain('仅采纳视角（不归并源手记）')
    expect(text).toContain('仅采纳视角，不归并源手记（2 条源手记保持 active）')
    expect(text).toContain('固化为习惯')
    expect(text).not.toContain('固化为织线')
    expect(text).toContain('驳回')
    expect(text).toContain('已抑制提案')
    expect(text).toContain('解除抑制')
    expect(text).toContain('被驳回的旧梦')
    expect(text).toContain('整理账本（昨夜整理）')
    expect(text).toContain('单场整理')
    expect(text).toContain('做梦')
    expect(text).toContain('固化/采纳')
    expect(text).toContain('删除梦记')
    expect(text).toContain('删除…')
    expect(text).toContain('确认删除：从 Dreams/ 移除这张梦记文件')
    expect(text).toContain('确认删除')
    expect(text).toContain('隐藏已结束梦记 (1)')
    expect(text).toContain('已确认的旧梦')
  })

  it('renders 07 梦 doubt confirmation summary and companion-track motif option', async () => {
    const doubtBoard = {
      dreams: [
        {
          id: 'dr-20261216-doubt01',
          track: 'work',
          kind: 'doubt',
          status: 'active',
          title: '旧决定是否仍成立',
          body: '这条旧决定值得回头核对证据与来路。',
          evidenceMemoryIds: ['decision-20261120-aa11'],
          sourceSessionIds: ['ns-20261120-1a2b3c'],
          dreamRunId: 'run-20261216-aaaaaa',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
          fingerprint: 'sha256:doubt1',
          suggestedAction: 'revisit',
          targetMemoryId: 'decision-20261120-aa11',
          suggestedText: '现在回头看，这条旧决定仍成立但边界要收紧。',
        },
      ],
      tombstones: [],
      lastRun: null,
      warnings: [],
    }
    const doubtSeed: unknown[] = [
      'dream', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false, false,
      'work', doubtBoard, { entries: [], limit: 60 }, false, false, 'dr-20261216-doubt01', false,
    ]
    const { registrations: regsDoubt, resetHooks: resetDoubt } = await loadBuiltClient(doubtSeed)
    const mainDoubt = regsDoubt.find((r) => r.slot === 'main')!
    resetDoubt()
    const doubtText = textOf({ type: mainDoubt.component, props: {}, children: [] })
    expect(doubtText).toContain('二次确认：将采纳「追加后来再看」')
    expect(doubtText).toContain('确认采纳')
    expect(doubtText).toContain('尚未做过梦。')

    const companionBoard = {
      dreams: [
        {
          id: 'dr-20261216-threadc',
          track: 'companion',
          kind: 'thread',
          status: 'active',
          title: '陪伴轨的跨场线索',
          body: '她总在夜里把话放慢，先听我说完再回应。',
          evidenceMemoryIds: ['note-20261201-cc11', 'note-20261205-dd22'],
          sourceSessionIds: ['ns-20261201-3c4d5e', 'ns-20261205-6f7a8b'],
          dreamRunId: 'run-20261216-cccccc',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
          fingerprint: 'sha256:threadc',
        },
      ],
      tombstones: [],
      lastRun: null,
      warnings: [],
    }
    const compSeed: unknown[] = [
      'dream', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false, false,
      'companion', companionBoard, { entries: [], limit: 60 }, false, false, 'dr-20261216-threadc', false,
    ]
    const { registrations: regsComp, resetHooks: resetComp } = await loadBuiltClient(compSeed)
    const mainComp = regsComp.find((r) => r.slot === 'main')!
    resetComp()
    const compText = textOf({ type: mainComp.component, props: {}, children: [] })
    expect(compText).toContain('二次确认：将新建一条正式 habit（习惯）或 motif（织线）记忆')
    expect(compText).toContain('固化为习惯')
    expect(compText).toContain('固化为织线')
  })

  it('renders 07 梦 revision rewrite card with target doc and explicit confirm summary', async () => {
    const revisionId = 'dr-20261221-revise'
    const revisionBoard = {
      dreams: [
        {
          id: revisionId,
          track: 'work',
          kind: 'revision',
          status: 'active',
          title: '补充协作画像的验证节奏',
          body: '最近几条手记都提到她定清边界后会先做最小验证，画像可以补上这一点。',
          evidenceMemoryIds: ['note-20261220-aa11'],
          sourceSessionIds: ['ns-20261220-1a2b3c'],
          dreamRunId: 'run-20261221-rev001',
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
          fingerprint: 'sha256:revise1',
          targetDoc: 'portrait',
          suggestedText: '她做事先定清边界，再做最小验证；拿不准时会直接说出卡点。',
        },
      ],
      tombstones: [],
      lastRun: null,
      warnings: [],
    }
    const revisionSeed: unknown[] = [
      'dream', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false, false,
      'work', revisionBoard, { entries: [], limit: 60 }, false, false, revisionId, false, null, false,
    ]
    const { registrations, resetHooks } = await loadBuiltClient(revisionSeed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('底稿改写')
    expect(text).toContain('目标底稿：Portrait（协作画像）')
    expect(text).toContain('建议正文：她做事先定清边界，再做最小验证；拿不准时会直接说出卡点。')
    expect(text).toContain('二次确认：将用这份完整改写替换 Portrait（协作画像） 的当前正文；原稿会存入历史备份。')
    expect(text).toContain('确认写入底稿')
  })

  it('renders vault collapsible catalogue list collapsed by default and expanded on selection', async () => {
    const sampleMemories = [
      {
        id: 'note-20261214-aa11-测试折叠',
        kind: 'note',
        title: '名录里的第一条手记',
        track: 'work',
        provenance: 'derived',
        status: 'active',
        workspace: 'dshproject',
        originSessionId: 'ns-20261214-1cfe28',
        dateStamp: '2026-12-14',
        createdAt: '2026-12-14T00:00:00.000Z',
        body: '这段正文只有在点开这条名录行时才应该展开显示。',
        pinned: false,
      },
    ]
    const collapsedSeed: unknown[] = [
      'vault', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      sampleMemories, { max: 3, active: 0 }, '', 'all', 'list', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
    ]
    const { registrations, resetHooks } = await loadBuiltClient(collapsedSeed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const collapsedText = textOf({ type: main.component, props: {}, children: [] })
    expect(collapsedText).toContain('名录里的第一条手记')
    expect(collapsedText).not.toContain('这段正文只有在点开这条名录行时才应该展开显示')

    const expandedSeed = [...collapsedSeed]
    expandedSeed[13] = { 'note-20261214-aa11-测试折叠': true }
    const { registrations: regs2, resetHooks: reset2 } = await loadBuiltClient(expandedSeed)
    const main2 = regs2.find((r) => r.slot === 'main')!
    reset2()
    const expandedText = textOf({ type: main2.component, props: {}, children: [] })
    expect(expandedText).toContain('这段正文只有在点开这条名录行时才应该展开显示')
  })

  it('diffs Horizon snapshots by parsed prose only without YAML frontmatter noise', async () => {
    const horizonSeed: unknown[] = [
      'horizon', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      { standing: '现在的底盘', season: '现在的主线', version: 2, seasonMaxChars: 300, snapshots: ['horizon-v1.md'] },
      '现在的底盘',
      {
        name: 'horizon-v1.md',
        content: '---\nlast_edited_by: human\nversion: 1\n---\n\n## 常驻底盘\n<!-- narrative:horizon-standing:start -->\n旧版底盘\n<!-- narrative:horizon-standing:end -->',
        standing: '旧版底盘',
        season: '现在的主线',
      },
      null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
    ]
    const { registrations, resetHooks } = await loadBuiltClient(horizonSeed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('− 旧版底盘')
    expect(text).toContain('+ 现在的底盘')
    expect(text).not.toContain('last_edited_by')
    expect(text).not.toContain('narrative:horizon-standing')
  })

  it('hides superseded vault memories by default and shows permanent delete button when toggled on', async () => {
    const mixedMemories = [
      {
        id: 'note-20261214-aa11-有效条目',
        kind: 'note',
        title: '仍在生效的手记',
        track: 'work',
        provenance: 'derived',
        status: 'active',
        workspace: 'dshproject',
        originSessionId: 'ns-20261214-1cfe28',
        dateStamp: '2026-12-14',
        createdAt: '2026-12-14T00:00:00.000Z',
        body: '有效正文。',
        pinned: false,
      },
      {
        id: 'decision-20261214-bb22-已作废错条',
        kind: 'decision',
        title: '被标作废的错误记录',
        track: 'work',
        provenance: 'derived',
        status: 'superseded',
        supersededReason: '总结错了',
        workspace: 'dshproject',
        originSessionId: 'ns-20261214-1cfe28',
        dateStamp: '2026-12-14',
        createdAt: '2026-12-14T00:00:00.000Z',
        body: '错误正文。',
        pinned: false,
      },
    ]
    const hiddenSeed: unknown[] = [
      'vault', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      mixedMemories, { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null,
    ]
    const { registrations, resetHooks } = await loadBuiltClient(hiddenSeed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const hiddenText = textOf({ type: main.component, props: {}, children: [] })
    expect(hiddenText).toContain('仍在生效的手记')
    expect(hiddenText).not.toContain('被标作废的错误记录')
    expect(hiddenText).toContain('显示已作废/冷库 (1)')

    const shownSeed = [...hiddenSeed]
    shownSeed[22] = true
    const { registrations: regs2, resetHooks: reset2 } = await loadBuiltClient(shownSeed)
    const main2 = regs2.find((r) => r.slot === 'main')!
    reset2()
    const shownText = textOf({ type: main2.component, props: {}, children: [] })
    expect(shownText).toContain('被标作废的错误记录')
    expect(shownText).toContain('彻底删除')
    expect(shownText).toContain('隐藏已作废/冷库 (1)')
  })

  it('renders «One Session, One Book» hardcover shelf and opened reading book with categorized TOC', async () => {
    const wsList = [
      {
        slug: 'dshproject',
        sessionCount: 1,
        lastActiveAt: '2026-12-14T15:00:00.000Z',
        pitfalls: '',
        rhythm: '',
        tone: '',
        userReferenceLabel: '她',
        climateUpdatedAt: '',
        climatePath: 'Workspaces/dshproject.md',
      },
    ]
    const wsSessions = [
      {
        id: 'ns-20261214-aca0a7',
        shortId: 'aca0a7',
        title: 'DRC 重构咨询',
        track: 'work',
        preset: 'engineering',
        status: 'promoted',
        turnCount: 5,
        sceneCount: 1,
        updatedAt: '2026-12-14T15:15:00.000Z',
        formed: true,
      },
    ]
    const previewBook = {
      id: 'ns-20261214-aca0a7',
      shortId: 'aca0a7',
      title: 'DRC 重构咨询',
      vaultTitle: 'DRC 重构咨询',
      workspace: 'dshproject',
      track: 'work',
      preset: 'engineering',
      status: 'promoted',
      turnCount: 5,
      updatedAt: '2026-12-14T15:15:00.000Z',
      page: { now: '已实测仓库，结论为渐进绞杀而非重写。', facts: '', open: '' },
      scenes: [],
      notes: [],
      decisions: [],
      memories: [],
      climate: null,
    }
    const seed: unknown[] = [
      'workspaces', null, false, wsList, 'dshproject', { pitfalls: '', rhythm: '', tone: '' }, wsSessions, previewBook,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now',
    ]
    const { registrations, styleText, resetHooks } = await loadBuiltClient(seed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('藏书书架')
    expect(text).toContain('DRC 重构咨询')
    expect(text).toContain('合上此书')
    expect(text).toContain('已实测仓库，结论为渐进绞杀而非重写')
    resetHooks()
    const bookImgs = imgSrcsOf({ type: main.component, props: {}, children: [] })
    expect(bookImgs.some((s) => /^\/dsh-narrative-memory\/api\/assets\/cover-[a-z]+\.jpg$/.test(s))).toBe(true)
    expect(styleText).toContain('.nm-book-shelf')
    expect(styleText).toContain('.nm-ticket-stamp-frame')
    expect(styleText).toContain('.nm-wax-seal-img')
    expect(styleText).not.toContain('.nm-watermark')
    expect(styleText).not.toContain('.nm-ticket-lace')
    expect(styleText).not.toContain('position: fixed')
  })

  it('keeps right sidebar tickets clean while embedding gilded collector stamps in Vault and wax seal in Seal drawer', async () => {
    const sampleSession = {
      phase: 'ok',
      msg: '',
      data: {
        id: 'ns-20261215-7a1b2c',
        shortId: '7a1b2c',
        title: '内外分治与火漆验证',
        vaultTitle: '内外分治与火漆验证',
        workspace: 'dshproject',
        track: 'work',
        preset: 'engineering',
        status: 'active',
        turnCount: 4,
        updatedAt: '2026-12-15T12:00:00.000Z',
        page: { now: '核验中。', facts: '', open: '' },
        scenes: [],
        notes: [],
        decisions: [
          {
            id: 'decision-20261215-aa11-右侧纯净验证',
            kind: 'decision',
            title: '右侧栏纯净票根测试',
            track: 'work',
            provenance: 'original',
            status: 'active',
            workspace: 'dshproject',
            originSessionId: 'ns-20261215-7a1b2c',
            dateStamp: '2026-12-15',
            createdAt: '2026-12-15T12:00:00.000Z',
            body: '右侧窄栏保持通栏正文不放邮票，保留火漆封存抽屉。',
            pinned: false,
          },
        ],
        memories: [],
        climate: null,
      },
    }
    const { registrations, resetHooks } = await loadBuiltClient([
      sampleSession, null, '', '', -1, null, '', {}, true,
    ])
    const tab = registrations.find((r) => r.slot === 'sidebar.right.pane.tab')!
    resetHooks()
    const sidebarImgs = imgSrcsOf({ type: tab.component, props: { scope: { sessionId: 'ns-20261215-7a1b2c' } }, children: [] })
    expect(sidebarImgs).toContain('/dsh-narrative-memory/api/assets/prop-wax-seal.png')
    expect(sidebarImgs.some((s) => s.includes('/assets/stamp-'))).toBe(false)

    // Left Vault wall displays gilded collector's postage stamps & brass key
    const vaultSeed: unknown[] = [
      'vault', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      sampleSession.data.decisions, { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now',
    ]
    const { registrations: vRegs, resetHooks: vReset } = await loadBuiltClient(vaultSeed)
    const main = vRegs.find((r) => r.slot === 'main')!
    vReset()
    const vaultImgs = imgSrcsOf({ type: main.component, props: {}, children: [] })
    expect(vaultImgs).toContain('/dsh-narrative-memory/api/assets/prop-brass-key.png')
    expect(vaultImgs).toContain('/dsh-narrative-memory/api/assets/stamp-decision.jpg')
  })

  it('renders 03 Atlas memory constellation workbench with inferred edges, path finder, and metabolism lens', async () => {
    const atlasSeed: unknown[] = [
      'atlas', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now',
    ]
    const { registrations, styleText, resetHooks } = await loadBuiltClient(atlasSeed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('03')
    expect(text).toContain('图谱')
    expect(text).toContain('正在计算记忆之间的关联与星图坐标')
    expect(styleText).toContain('.nm-atlas-svg')
    expect(styleText).toContain('.nm-edge-inferred')
    expect(styleText).toContain('.nm-metab-card')
    // Card-pill constellation board: navy dot grid, aligned zone captions, route highlights.
    expect(styleText).toContain('.nm-node-pill')
    expect(styleText).toContain('.nm-atlas-zone-label')
    expect(styleText).toContain('.nm-atlas-divider')
    expect(styleText).toContain('--nm-atlas-canvas')
    expect(styleText).toContain('--nm-edge-inf')
    expect(styleText).toContain('--nm-atlas-pill-text')
  })

  it('keeps unformed drafts and archived books out of the main shelf with collapsed drawers', async () => {
    const wsList = [
      {
        slug: 'dshproject',
        sessionCount: 1,
        draftCount: 1,
        lastActiveAt: '2026-12-15T12:00:00.000Z',
        pitfalls: '',
        rhythm: '',
        tone: '',
        userReferenceLabel: '她',
        climateUpdatedAt: '',
        climatePath: 'Workspaces/dshproject.md',
      },
    ]
    const wsSessions = [
      { id: 'ns-20261214-aca0a7', shortId: 'aca0a7', title: '成册正册', track: 'work', preset: 'engineering', status: 'promoted', turnCount: 5, sceneCount: 1, updatedAt: '2026-12-14T15:15:00.000Z', formed: true },
      { id: 'ns-20261214-3c2c9e', shortId: '3c2c9e', title: '只点开过的草稿', track: 'work', preset: 'engineering', status: 'dirty', turnCount: 1, sceneCount: 0, updatedAt: '2026-12-14T15:10:00.000Z', formed: false },
      { id: 'ns-20261214-aaaaaa', shortId: 'aaaaaa', title: '已移出的书', track: 'work', preset: 'engineering', status: 'archived', turnCount: 6, sceneCount: 0, updatedAt: '2026-12-14T15:05:00.000Z', formed: true },
    ]
    const seed: unknown[] = [
      'workspaces', null, false, wsList, 'dshproject', { pitfalls: '', rhythm: '', tone: '' }, wsSessions, null,
      [], { max: 3, active: 0 }, '', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false,
    ]
    const { registrations, styleText, resetHooks } = await loadBuiltClient(seed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const collapsedText = textOf({ type: main.component, props: {}, children: [] })
    expect(collapsedText).toContain('成册正册')
    expect(collapsedText).toContain('未成册草稿（1）')
    expect(collapsedText).toContain('已移出书架（1）')
    expect(collapsedText).toContain('1 册会话 · 草稿 1 · 已移出 1')
    expect(collapsedText).not.toContain('只点开过的草稿')
    expect(collapsedText).not.toContain('已移出的书')

    const expandedSeed = [...seed]
    expandedSeed[26] = true
    expandedSeed[27] = true
    const { registrations: regs2, resetHooks: reset2 } = await loadBuiltClient(expandedSeed)
    const main2 = regs2.find((r) => r.slot === 'main')!
    reset2()
    const expandedText = textOf({ type: main2.component, props: {}, children: [] })
    expect(expandedText).toContain('只点开过的草稿')
    expect(expandedText).toContain('清空未成册草稿')
    expect(expandedText).toContain('已移出的书')
    expect(expandedText).toContain('放回书架')
    expect(styleText).toContain('.nm-drawer-head')
  })

  it('renders 02 Vault recall sandbox preview and right sidebar empty-state refresh recovery', async () => {
    const recallSeed: unknown[] = [
      'vault', null, false, [], '', { pitfalls: '', rhythm: '', tone: '' }, [], null,
      [], { max: 3, active: 0 }, '红线', 'all', 'tickets', {}, {},
      null, '', null, null, '', null,
      { userReferenceLabel: '她', personaSupplement: '', writingFloorText: '', contrastExamples: [] },
      false, null, 'books', 'now', false, false, true,
      'work', false,
      {
        query: '红线',
        track: 'work',
        totalTokens: 86,
        budgetTokens: 900,
        includedCount: 1,
        omittedCount: 0,
        hits: [
          {
            id: 'note-20261222-aa11',
            kind: 'note',
            title: '维护红线清单',
            track: 'work',
            status: 'active',
            score: 4.52,
            excerpt: '绝对不要直接覆盖生产目录。',
            included: true,
            edges: [{ relation: 'supersedes', label: '旧版说明', excerpt: '' }],
          },
        ],
      },
      null,
    ]
    const { registrations, resetHooks } = await loadBuiltClient(recallSeed)
    const main = registrations.find((r) => r.slot === 'main')!
    resetHooks()
    const text = textOf({ type: main.component, props: {}, children: [] })
    expect(text).toContain('模拟召回（零模型 BM25 + 1 跳边预览，不改动热度）')
    expect(text).toContain('测试召回')
    expect(text).toContain('维护红线清单')
    expect(text).toContain('分值 4.52')
    expect(text).toContain('约 86 / 900 tok')

    // Empty phase in right sidebar exposes ↻ 重新读取 recovery button
    const { registrations: emptyRegs, resetHooks: emptyReset } = await loadBuiltClient([
      { phase: 'empty', data: null, msg: '' },
    ])
    const tab = emptyRegs.find((r) => r.slot === 'sidebar.right.pane.tab')!
    emptyReset()
    const emptyText = textOf({ type: tab.component, props: { scope: { sessionId: 'session-new' } }, children: [] })
    expect(emptyText).toContain('本场尚未落笔')
    expect(emptyText).toContain('↻ 重新读取')
  })
})
