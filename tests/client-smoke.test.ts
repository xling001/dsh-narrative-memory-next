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

async function loadClient(seed: unknown[]): Promise<Registration[]> {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const registrations: Registration[] = []
  let hookIndex = 0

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
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: (input: typeof definition) => {
          definition = input
        },
      },
    },
    document: {
      createElement: () => ({ setAttribute: () => undefined, remove: () => undefined, textContent: '', style: {} }),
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
    effect: () => () => undefined,
    inject: (_names: string[], callback: (scoped: unknown) => unknown) =>
      callback({ get: () => undefined, logger: {} }),
    get: () => undefined,
    slots,
    logger: { info: () => undefined, warn: () => undefined },
  }

  const module = definition?.factory(requireModule) as { apply: (context: unknown) => void }
  module.apply(ctx)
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
        memories: [{ id: 'note-1', kind: 'note', title: '错误边界接住渲染崩溃', body: '她把红卡片看成了坏事。', provenance: 'derived', status: 'active' }],
      },
      '',
      [{ id: 'mail-1', at: '2026-12-10T12:00:00.000Z', target: 'page', text: '你看一下第一条，我觉得它记反了。', state: 'open' }],
    ])
    const tab = registrations.find((entry) => entry.slot === 'sidebar.right.pane.tab')
    expect(tab).toBeTruthy()
    const text = textOf({ type: tab?.component as never, props: { params: { sessionId: 'session-1' } }, children: [] })
    expect(text).toContain('决定账本')
    expect(text).toContain('右栏只看本场')
    expect(text).toContain('第一现场')
    expect(text).toContain('别看错时文档')
    expect(text).toContain('全库另有')
    expect(text).toContain('本场手记')
    expect(text).toContain('错误边界接住渲染崩溃')
    expect(text).toContain('信箱')
    expect(text).toContain('你看一下第一条')
    expect(text).toContain('撤下')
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
