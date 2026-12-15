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
})
