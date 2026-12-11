/**
 * Offline smoke test for the client half.
 *
 * The client is plain JavaScript — `tsc` never sees it, and `node --check` only
 * validates syntax, so an undeclared identifier inside a component reaches the
 * real panel as a red error card. This test loads `client.js` against a fake
 * React and renders every registered component once, which catches exactly that
 * class of failure (and nothing more — it asserts behaviour, not pixels).
 */
import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

type Node = { type: unknown; props: Record<string, unknown>; children: unknown[] }

interface Registration {
  slot: string
  props: Record<string, unknown>
  component: (props: Record<string, unknown>) => unknown
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value && 'children' in value
}

/**
 * Every helper below re-renders the components it walks, and the fake `useState`
 * hands out seed values by call order — so a second walk of the same tree would
 * see exhausted defaults. Rewind before each walk that asserts anything.
 */
let resetHooks: () => void = () => undefined
/** The stylesheet the client half injected during the last load. */
let lastStyle = ''

async function loadClient(seed: unknown[]): Promise<Registration[]> {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const registrations: Registration[] = []
  let hookIndex = 0
  resetHooks = () => {
    hookIndex = 0
  }

  const React = {
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({
      type,
      props: props ?? {},
      children,
    }),
    useState: (initial: unknown) => {
      const value = hookIndex < seed.length ? seed[hookIndex] : initial
      hookIndex += 1
      return [value, () => undefined] as const
    },
    useEffect: () => undefined,
  }

  const requireModule = (name: string): unknown => {
    if (name === 'react') return React
    throw new Error(`unexpected module: ${name}`)
  }

  let definition: { id: string; factory: (r: (n: string) => unknown) => unknown } | undefined
  // The injected stylesheet is captured so a broken CSS literal (a double-encoded
  // data URI, an unbalanced brace) fails here instead of silently drawing nothing.
  let styleText = ''
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: (input: typeof definition) => {
          definition = input
        },
      },
    },
    document: {
      createElement: () => ({
        setAttribute: () => undefined,
        remove: () => undefined,
        style: {},
        set textContent(value: string) {
          styleText += value
        },
        get textContent() {
          return styleText
        },
      }),
      head: { appendChild: () => undefined },
    },
    console: { log: () => undefined, warn: () => undefined, error: () => undefined },
    fetch: () => Promise.reject(new Error('no network in smoke test')),
  }

  const vm = await import('node:vm')
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  expect(definition).toBeTruthy()

  const slots = {
    inject: (_name: string, callback: () => unknown) => callback(),
    register: (props: Record<string, unknown>, component: Registration['component']) => {
      registrations.push({ slot: String(props.name), props, component })
      return () => undefined
    },
  }
  const ctx = {
    // Run the effect body: that is how the stylesheet actually reaches the page.
    effect: (callback: () => unknown) => {
      callback()
      return () => undefined
    },
    inject: (_names: string[], callback: (scoped: unknown) => unknown) =>
      callback({ get: () => undefined, logger: {} }),
    get: () => undefined,
    slots,
    logger: { info: () => undefined, warn: () => undefined },
  }

  const module = definition?.factory(requireModule) as { apply: (context: unknown) => void }
  module.apply(ctx)
  lastStyle = styleText
  return registrations
}

function textOf(value: unknown, depth = 0): string {
  if (depth > 30) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((child) => textOf(child, depth + 1)).join(' ')
  if (!isNode(value)) return ''
  const { type, props, children } = value
  if (typeof type === 'function') {
    const rendered = (type as (p: Record<string, unknown>) => unknown)(props)
    return textOf(rendered, depth + 1)
  }
  return children.map((child) => textOf(child, depth + 1)).join(' ')
}

/** Every rendered element matching a predicate, at any depth. */
function findNodes(
  value: unknown,
  predicate: (node: Node) => boolean,
  depth = 0,
  found: Node[] = [],
): Node[] {
  if (depth > 30) return found
  if (Array.isArray(value)) {
    for (const child of value) findNodes(child, predicate, depth + 1, found)
    return found
  }
  if (!isNode(value)) return found
  if (predicate(value)) found.push(value)
  const { type, props, children } = value
  if (typeof type === 'function') {
    findNodes((type as (p: Record<string, unknown>) => unknown)(props), predicate, depth + 1, found)
    return found
  }
  findNodes(children, predicate, depth + 1, found)
  return found
}

const page = {
  id: 'ns-20261210-abcd',
  title: '宝宝的会话',
  projectSlug: 'dshproject',
  preset: 'engineering',
  updatedAt: '2026-12-10T11:00:00.000Z',
  sections: { now: '在接数据', facts: '第 3 轮：改对了', open: '等重启' },
  raw: '',
}

describe('client half', () => {
  it('renders the session panel with real page, scenes and claims without throwing', async () => {
    const registrations = await loadClient([
      {
        phase: 'ok',
        page,
        nsId: 'ns-20261210-abcd',
        scenes: [
          { id: 'scene-1', title: '别看错时文档', turn: 7, provenance: 'derived', body: '她把旧稿摁住了。' },
        ],
        claims: [{ id: 'claim-1', statement: '右栏只看本场', status: 'valid', provenance: 'original', validFrom: '2026-12-10' }],
        totals: { active: 3, superseded: 1 },
        memories: [
          { id: 'note-1', kind: 'note', title: '错误边界接住渲染崩溃', body: '她把红卡片看成了坏事。', provenance: 'derived', status: 'active' },
          {
            id: 'note-2',
            kind: 'note',
            title: '旧的顺序理解',
            body: '先查日志再复现。',
            provenance: 'derived',
            status: 'superseded',
            supersededBy: 'note-1',
          },
        ],
      },
      '',
      [
        { index: 0, text: '你看一下第一条，我觉得它记反了。', replies: ['已处理：写成了 note-3'] },
        { index: 1, text: '紫罗兰明天再调', replies: [] },
      ],
    ])
    const tab = registrations.find((entry) => entry.slot === 'sidebar.right.pane.tab')
    expect(tab).toBeTruthy()
    const tree = { type: tab?.component as never, props: { params: { sessionId: 'session-1' } }, children: [] }
    const text = textOf(tree)
    expect(text).toContain('决定账本')
    expect(text).toContain('右栏只看本场')
    expect(text).toContain('第一现场')
    expect(text).toContain('别看错时文档')
    expect(text).toContain('全库另有')
    expect(text).toContain('本场手记')
    expect(text).toContain('错误边界接住渲染崩溃')
    // The working record reads as a slow conversation: her line, then the answer.
    expect(text).toContain('工作记录')
    expect(text).toContain('你看一下第一条')
    expect(text).toContain('已处理：写成了 note-3')
    expect(text).toContain('未回 1')
    expect(text).toContain('删掉')
    // Every section is reachable from the strip at the top.
    resetHooks()
    const nav = findNodes(tree, (node) => node.type === 'nav')
    expect(nav).toHaveLength(1)
    resetHooks()
    const anchors = findNodes(tree, (node) => typeof node.props.id === 'string' && String(node.props.id).startsWith('nm-sec-'))
    expect(anchors.map((node) => node.props.id)).toEqual([
      'nm-sec-notes',
      'nm-sec-now',
      'nm-sec-facts',
      'nm-sec-open',
      'nm-sec-claims',
      'nm-sec-scenes',
      'nm-sec-memories',
      'nm-sec-climate',
    ])
    // Every row she can point a note at carries the affordance.
    expect(text).toContain('留给它')
    // A wrong entry stays on the page with its verdict, not hidden.
    expect(text).toContain('旧的顺序理解')
    expect(text).toContain('已作废')
    // And she can cast that verdict herself, or take it back.
    expect(text).toContain('标作废')
    expect(text).toContain('恢复')
  })

  it('opens the note box on the row she pointed at, not at the top of the tab', async () => {
    // Hook order: state, expanded, notes, draft, editing, saving, notice, mailTarget
    const registrations = await loadClient([
      {
        phase: 'ok',
        page,
        nsId: 'ns-20261210-abcd',
        scenes: [],
        claims: [{ id: 'claim-1', statement: '右栏只看本场', status: 'valid', provenance: 'original' }],
        totals: { active: 1, superseded: 0 },
        memories: [],
      },
      '',
      [],
      '这条记反了',
      true,
      false,
      '',
      'claim:claim-1',
    ])
    const tab = registrations.find((entry) => entry.slot === 'sidebar.right.pane.tab')
    const tree = { type: tab?.component as never, props: { params: { sessionId: 'session-1' } }, children: [] }
    resetHooks()
    const text = textOf(tree)
    expect(text).toContain('指向')
    expect(text).toContain('这条结论')
    // The box follows the target: this textarea only exists inside the claim row.
    resetHooks()
    const boxes = findNodes(tree, (node) => node.type === 'textarea')
    expect(boxes).toHaveLength(1)
    expect(boxes[0]?.props.value).toBe('这条记反了')
  })

  it('shows only the recent end of a long list, and says how many it is holding back', async () => {
    const notes = Array.from({ length: 7 }, (_unused, i) => ({
      index: i,
      text: '第 ' + String(i + 1) + ' 条意见',
      replies: [],
    }))
    const registrations = await loadClient([
      {
        phase: 'ok',
        page,
        nsId: 'ns-20261210-abcd',
        scenes: [],
        claims: [],
        totals: { active: 0, superseded: 0 },
        memories: [],
      },
      '',
      notes,
    ])
    const tab = registrations.find((entry) => entry.slot === 'sidebar.right.pane.tab')
    const text = textOf({ type: tab?.component as never, props: { params: { sessionId: 'session-1' } }, children: [] })
    // The tail is what she just wrote; the four oldest rows stay behind the toggle.
    expect(text).toContain('第 7 条意见')
    expect(text).toContain('第 3 条意见')
    expect(text).not.toContain('第 2 条意见')
    expect(text).toContain('上面还有 2 条')
  })

  it('opens the reason box on the decision she wants to void, and tells disputed ones apart', async () => {
    // Hook order: state, expanded, notes, draft, editing, saving, notice, mailTarget,
    // voiding, voidReason, showAll, folds
    const registrations = await loadClient([
      {
        phase: 'ok',
        page,
        nsId: 'ns-20261210-abcd',
        scenes: [],
        claims: [
          { id: 'claim-1', statement: '右栏只看本场', status: 'valid', provenance: 'original' },
          { id: 'claim-2', statement: '右栏给全库', status: 'disputed', provenance: 'original' },
        ],
        totals: { active: 1, superseded: 0 },
        memories: [],
      },
      '',
      [],
      '',
      false,
      false,
      '',
      'page',
      'claim:claim-1',
      '范围记反了',
    ])
    const tab = registrations.find((entry) => entry.slot === 'sidebar.right.pane.tab')
    const tree = { type: tab?.component as never, props: { params: { sessionId: 'session-1' } }, children: [] }
    resetHooks()
    const text = textOf(tree)
    // Every decision can be voided by hand, and a contested one says so instead of
    // pretending to be current.
    expect(text).toContain('标作废')
    expect(text).toContain('有争议')
    expect(text).toContain('作废理由')
    expect(text).toContain('只改状态，不动判断文本')
    resetHooks()
    const boxes = findNodes(tree, (node) => node.type === 'textarea')
    expect(boxes).toHaveLength(1)
    expect(boxes[0]?.props.value).toBe('范围记反了')
  })

  it('reads the whole vault in the second pane, and narrows it by what she types', async () => {
    // Page hook order: state, selected, drafts, label, saving, notice, pane, vault,
    // query, openRow, all
    const registrations = await loadClient([
      { phase: 'ok', items: [], message: '' },
      '',
      { pitfalls: '', rhythm: '', tone: '' },
      '她',
      false,
      '',
      'vault',
      {
        phase: 'ok',
        message: '',
        memories: [
          {
            id: 'note-1',
            kind: 'note',
            title: '构建要跑两次才稳',
            dateStamp: '20261210',
            track: 'work',
            provenance: 'derived',
            status: 'active',
            body: '第二次才会把 dist 写全。',
          },
          {
            id: 'note-2',
            kind: 'note',
            title: '紫罗兰明天再调',
            dateStamp: '20261209',
            track: 'work',
            provenance: 'derived',
            status: 'superseded',
            body: '后来发现不是颜色的问题。',
          },
        ],
        claims: [
          {
            id: 'claim-1',
            statement: '构建日志只看本场',
            status: 'valid',
            entity: 'project:dshproject',
            attribute: 'panel_scope',
          },
        ],
      },
      '构建',
      'm:note-1',
    ])
    const page = registrations.find((entry) => entry.slot === 'main')
    const tree = { type: page?.component as never, props: {}, children: [] }
    resetHooks()
    const text = textOf(tree)
    expect(text).toContain('全库')
    // The match survives; what she did not ask for is filtered out of both lists.
    expect(text).toContain('构建要跑两次才稳')
    expect(text).toContain('第二次才会把 dist 写全。')
    expect(text).not.toContain('紫罗兰明天再调')
    expect(text).toContain('构建日志只看本场')
    // The row is told by its attribute alone; the entity is repeated once per row
    // otherwise, and it is the same for every judgement in the vault.
    expect(text).toContain('panel_scope')
    expect(text).not.toContain('project:dshproject')
    // Every memory row can be pinned from here; a claim row cannot.
    expect(text).toContain('置顶')
    resetHooks()
    const search = findNodes(tree, (node) => node.props.type === 'search')
    expect(search).toHaveLength(1)
    expect(search[0]?.props.value).toBe('构建')
    // Reading is all this pane does.
    expect(text).not.toContain('写进气候文件')
  })

  it('opens the Horizon with its two sections, and shows what the last version said', async () => {
    // Page hook order: state, selected, drafts, label, saving, notice, pane, vault,
    // query, openRow, all, horizon, hdraft, hopen, hsnap
    const registrations = await loadClient([
      { phase: 'ok', items: [], message: '' },
      '',
      { pitfalls: '', rhythm: '', tone: '' },
      '她',
      false,
      '',
      'horizon',
      { phase: 'ok', memories: [], claims: [], pinnedLimit: 3, message: '' },
      '',
      '',
      false,
      {
        phase: 'ok',
        limit: 300,
        message: '',
        data: {
          standing: '我一直按证据说话',
          season: '这一季在接前端数据',
          version: 7,
          updatedAt: '2026-12-11T10:00:00.000Z',
          lastEditedBy: 'human',
          history: ['horizon-humanbak-20261211.md'],
        },
      },
      { standing: '我一直按证据说话', season: '这一季在接前端数据' },
      true,
      {
        phase: 'ok',
        name: 'horizon-humanbak-20261211.md',
        standing: '旧底盘',
        season: '这一季在接前端数据',
        message: '',
      },
    ])
    const page = registrations.find((entry) => entry.slot === 'main')
    const tree = { type: page?.component as never, props: {}, children: [] }
    resetHooks()
    const text = textOf(tree)
    expect(text).toContain('此刻视界')
    expect(text).toContain('常驻底盘')
    // The boundary between the two sections is the whole point of the page.
    expect(text).toContain('只有你能写这一栏')
    expect(text).toContain('这一栏整理时会由模型更新')
    expect(text).toContain('第 7 版')
    expect(text).toContain('上次改的是你')
    expect(text).toContain('300 字是给模型的约束')
    expect(text).toContain('上一次 · horizon-humanbak-20261211.md')
    // Only the paragraph that moved is listed: one line out, one line in. The season
    // did not change, so it draws no rows at all.
    resetHooks()
    const rows = findNodes(tree, (node) => String(node.props.className || '').includes('nm-diffrow'))
    expect(rows).toHaveLength(2)
    expect(textOf(rows)).toContain('旧底盘')
    expect(textOf(rows)).toContain('我一直按证据说话')
    expect(textOf(rows)).not.toContain('这一季在接前端数据')
  })

  it('opens 「我们」 with her base writable and the 近况 paragraph read-only', async () => {
    // Page hook order: state, selected, drafts, label, saving, notice, pane, vault,
    // query, openRow, all, horizon, hdraft, hopen, hsnap, us, udraft
    const registrations = await loadClient([
      { phase: 'ok', items: [], message: '' },
      '',
      { pitfalls: '', rhythm: '', tone: '' },
      '她',
      false,
      '',
      'us',
      { phase: 'ok', memories: [], claims: [], pinnedLimit: 3, message: '' },
      '',
      '',
      false,
      { phase: 'idle', data: null, limit: 300, message: '' },
      { standing: '', season: '' },
      false,
      { phase: 'idle', name: '', standing: '', season: '', message: '' },
      {
        phase: 'ok',
        seasonLimit: 120,
        message: '',
        data: {
          standing: '我们之间不客套。',
          season: '她近来在读博尔赫斯。',
          updatedAt: '2026-12-10T10:00:00.000Z',
          lastEditedBy: 'human',
        },
      },
      '我们之间不客套。',
    ])
    const page = registrations.find((entry) => entry.slot === 'main')
    const tree = { type: page?.component as never, props: {}, children: [] }
    resetHooks()
    const text = textOf(tree)
    expect(text).toContain('我们')
    expect(text).toContain('底盘')
    expect(text).toContain('只有你能写，模型没有通向这里的路')
    // The paragraph is shown, and the reason it cannot be edited here is stated.
    expect(text).toContain('她近来在读博尔赫斯。')
    expect(text).toContain('最多 120 字；这里只让你看')
    expect(text).toContain('界面不替你绕过去')
    // Exactly one box: the base. The paragraph is a blockquote, not a textarea.
    resetHooks()
    const boxes = findNodes(tree, (node) => node.type === 'textarea')
    expect(boxes).toHaveLength(1)
    expect(boxes[0]?.props.value).toBe('我们之间不客套。')
  })

  it('injects its stylesheet', async () => {
    await loadClient([])
    expect(lastStyle).toContain('.nm-tab{')
    expect(lastStyle).not.toContain('${')
    // One encode: `#` must arrive as %23, never %2523, or the SVG resolves to nothing
    // and the paper grain silently does not draw.
    expect(lastStyle).toContain('background-image:url("data:image/svg+xml,')
    expect(lastStyle).toContain('%23g')
    expect(lastStyle).not.toContain('%2523')
  })

  it('folds a whole section from its heading', async () => {
    const registrations = await loadClient([
      {
        phase: 'ok',
        page,
        nsId: 'ns-20261210-abcd',
        scenes: [],
        claims: [],
        totals: { active: 0, superseded: 0 },
        memories: [],
      },
      '',
      [],
      '',
      false,
      false,
      '',
      'page',
      '',
      '',
      {},
      { now: true },
    ])
    const tab = registrations.find((entry) => entry.slot === 'sidebar.right.pane.tab')
    const tree = { type: tab?.component as never, props: { params: { sessionId: 'session-1' } }, children: [] }
    resetHooks()
    const folded = findNodes(tree, (node) => String(node.props.className || '') === 'nm-tabsec nm-off')
    expect(folded).toHaveLength(1)
    expect(folded[0]?.props.id).toBe('nm-sec-now')
  })

  it('renders the left panel with a workspace and its climate columns', async () => {
    // Page hook order: state, selected, drafts, label, saving, notice
    const registrations = await loadClient([
      {
        phase: 'ok',
        items: [
          {
            slug: 'dshproject',
            sessionCount: 3,
            lastActiveAt: '2026-12-10T11:00:00.000Z',
            pitfalls: '构建要跑两次才稳。',
            rhythm: '',
            tone: '',
            userReferenceLabel: '她',
            climateUpdatedAt: '2026-12-09T20:29:21.963Z',
            climatePath: 'Projects/dshproject/climate-dshproject.md',
          },
        ],
        message: '',
      },
      'dshproject',
      { pitfalls: '构建要跑两次才稳。', rhythm: '', tone: '' },
      '她',
      false,
      '',
    ])
    const page = registrations.find((entry) => entry.slot === 'main')
    expect(page).toBeTruthy()
    const text = textOf({ type: page?.component as never, props: {}, children: [] })
    expect(text).toContain('工作区')
    expect(text).toContain('dshproject')
    expect(text).toContain('3 场会话')
    // The selected workspace opens into its three handwritten columns.
    expect(text).toContain('这里的坑')
    expect(text).toContain('她的节奏')
    expect(text).toContain('我的语气')
    expect(text).toContain('写进气候文件')
    // The columns are textareas, so their contents live in props, not children.
    resetHooks()
    const fields = findNodes(
      { type: page?.component as never, props: {}, children: [] },
      (node) => node.type === 'textarea',
    )
    expect(fields).toHaveLength(3)
    expect(fields[0]?.props.value).toBe('构建要跑两次才稳。')
  })

  it('registers the panel icon, page and tab title seats', async () => {
    const registrations = await loadClient([])
    expect(registrations.map((entry) => entry.slot).sort()).toEqual([
      'conversation.session.header.utilities',
      'main',
      'sidebar.panellist',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab.title',
    ])
  })
})
