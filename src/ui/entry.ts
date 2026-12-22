/**
 * DSH Client Plugin Registration Entry (`src/ui/entry.ts`):
 * Preserves all verified DSH slot contracts, including dual registration for
 * `dsh-better-sidebar` and automatic header button hiding.
 */

import './react-env.js'
import type { VNode } from './react-env.js'
import { GardenIcon } from './components.js'
import { GardenArchivePage } from './garden-archive.js'
import { SessionFolioTab } from './session-folio.js'
import { CLIENT_CSS } from './theme.js'

const PANEL_ID = 'narrative-memory'
const TAB_ID = 'dsh-narrative-memory/session'
const TAB_KIND = 'narrativeSession'
const BETTER_TAB_TYPE = 'narrative:session'
const LOG = '[narrative-memory]'

interface ClientCtxLike {
  effect: (fn: () => unknown, label?: string) => unknown
  inject?: (names: string[], cb: (scoped: { get: (n: string) => unknown }) => unknown) => unknown
  get?: (name: string) => unknown
  slots: {
    inject: (name: string, cb: () => unknown) => unknown
    register: (spec: Record<string, unknown>, component: (props: Record<string, unknown>) => unknown) => unknown
  }
}

let activeClientCtx: ClientCtxLike | null = null

function openNarrativeTab(sessionId: string): void {
  const peer = activeClientCtx?.get?.('betterSidebar') as { openTab?: (spec: unknown) => void } | undefined
  if (typeof peer?.openTab === 'function') {
    try {
      peer.openTab({ type: BETTER_TAB_TYPE, params: { sessionId } })
      return
    } catch {
      // fall through to native sidebar
    }
  }
  const native = activeClientCtx?.get?.('sidebarRight') as
    | {
        openTab?: (kind: string, opts: { params: Record<string, string> }) => void
        openTabIn?: (sid: string, kind: string, opts: { params: Record<string, string> }) => void
      }
    | undefined
  try {
    if (typeof native?.openTab === 'function') {
      native.openTab(TAB_KIND, { params: sessionId ? { sessionId } : {} })
      return
    }
  } catch {
    // fall through
  }
  if (sessionId && typeof native?.openTabIn === 'function') {
    native.openTabIn(sessionId, TAB_KIND, { params: { sessionId } })
  }
}

function TabTitle(): VNode {
  return h('span', null, '本场叙事')
}

function HeaderAction(props: Record<string, unknown>): VNode | null {
  const hasBetter = Boolean(activeClientCtx?.get?.('betterSidebar'))
  if (hasBetter) return null
  const onClick = props['openNarrativeTab'] as (() => void) | undefined
  return h(
    'button',
    {
      type: 'button',
      className: 'nm-btn nm-btn-ghost nm-btn-sm',
      title: '打开本场叙事',
      onClick: () => onClick?.(),
    },
    '本场叙事',
  )
}

export function createClientPlugin() {
  return {
    inject: ['slots'],
    apply(ctx: ClientCtxLike) {
      activeClientCtx = ctx

      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-narrative-memory', 'client')
        style.textContent = CLIENT_CSS
        document.head.appendChild(style)
        return () => style.remove()
      }, 'narrative-memory: client styles')

      if (typeof ctx.inject === 'function') {
        ctx.effect(
          () =>
            ctx.inject?.(['sidebarRightTabs'], (injected) => {
              const tabs = injected.get('sidebarRightTabs') as { register?: (s: unknown) => unknown } | undefined
              return typeof tabs?.register === 'function'
                ? tabs.register({ id: TAB_ID, kind: TAB_KIND, title: () => '本场叙事' })
                : undefined
            }),
          'narrative-memory: session tab type',
        )
        ctx.effect(
          () =>
            ctx.inject?.(['betterSidebar'], (injected) => {
              const peer = injected.get('betterSidebar') as { registerTab?: (s: unknown) => unknown } | undefined
              return typeof peer?.registerTab === 'function'
                ? peer.registerTab({
                    id: BETTER_TAB_TYPE,
                    title: () => '本场叙事',
                    description: () => '这一场的此刻在场、第一现场与页边交织',
                    icon: (size: number) => GardenIcon({ size }),
                    order: 60,
                    single: true,
                    component: SessionFolioTab,
                  })
                : undefined
            }),
          'narrative-memory: better-sidebar tab',
        )
      }

      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => '记忆花园' },
          GardenIcon as (props: Record<string, unknown>) => unknown,
        ),
      )
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, GardenArchivePage))
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, SessionFolioTab),
      )
      ctx.slots.inject('sidebar.right.pane.tab.title', () =>
        ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID }, TabTitle),
      )
      ctx.slots.inject('conversation.session.header.utilities', () =>
        ctx.slots.register(
          {
            name: 'conversation.session.header.utilities',
            id: 'narrative-session-tab',
            order: -5,
            inject: (sessionId: string) => ({ openNarrativeTab: () => openNarrativeTab(sessionId) }),
          },
          HeaderAction,
        ),
      )

      console.log(`${LOG} Narrative & Garden client mounted`)
    },
  }
}
