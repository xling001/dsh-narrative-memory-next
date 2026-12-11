/**
 * HTTP face for the panel.
 *
 * The panel never reads or writes vault files itself: it asks this host-side route,
 * which wraps the same store methods the agent tools use. Most routes only read; the
 * few that write are each the human's own act — a note of hers, a verdict, a climate
 * column, a pin. The model has no route here.
 *
 * Envelope is the reading-companion convention: `{ ok: true, value }` or
 * `{ ok: false, error, message }`, so the client can branch on one field.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { ClaimRecord, GlobalMemoryRecord } from '../global-store/types.js'
import { MAX_PINNED_ITEMS } from '../injector/index.js'
import { getLinguisticRule } from '../linguistics/constitution.js'
import type { NoteEntry } from '../session-store/notes.js'
import type { SceneRecord, SessionPageData } from '../session-store/types.js'

import type { HostSessionMap } from './host-session-map.js'

/** Must match the client half's fetch prefix exactly. */
export const NARRATIVE_API_PREFIX = '/dsh-narrative-memory/api'

/** What the panel is allowed to see of one scene: the record minus host file paths. */
export interface PanelScene {
  readonly id: string
  readonly title: string
  readonly turn: number
  readonly dateStamp: string
  readonly provenance: string
  readonly body: string
  readonly quote?: string
  readonly quoteVerified?: boolean
}

/** One decision, trimmed to what a reader needs to see it was decided and then overruled. */
export interface PanelClaim {
  readonly id: string
  readonly statement: string
  readonly status: string
  readonly provenance: string
  readonly validFrom: string
  readonly supersededBy?: string
  readonly correctionNote?: string
}

/**
 * The workspace's climate sheet: how things usually go in this workspace, in three
 * columns. Read-only here on purpose — it spans every session of the workspace, so
 * this panel shows it and does not own it.
 */
export interface PanelClimate {
  readonly projectSlug: string
  /** How the human is called in the middle column's heading ('她' by default). */
  readonly userReferenceLabel: string
  readonly pitfalls: string
  readonly rhythm: string
  readonly tone: string
  readonly updatedAt: string
}

/**
 * One workspace as the left panel lists it. The climate columns belong to the
 * workspace, so this is where a human edits them — one session cannot own them.
 */
export interface PanelWorkspace {
  readonly slug: string
  readonly sessionCount: number
  readonly lastActiveAt: string
  /** Empty string when nobody has written that column yet. */
  readonly pitfalls: string
  readonly rhythm: string
  readonly tone: string
  readonly userReferenceLabel: string
  readonly climateUpdatedAt: string
  /** The climate file's path, relative to the vault root, so she can open it. */
  readonly climatePath: string
}

/** One hand-written memory this session produced, as the panel reads it. */
export interface PanelMemory {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly track: string
  readonly provenance: string
  readonly status: string
  /** Present when the entry was declared wrong; points at what replaced it. */
  readonly supersededBy?: string
  /** Why it was declared wrong — always present when a human marked it by hand. */
  readonly supersededReason?: string
  readonly body: string
  readonly pinned: boolean
}

/** One memory as the vault view lists it: the same record, plus where and when it was born. */
export interface PanelVaultMemory extends PanelMemory {
  readonly dateStamp: string
  readonly originSessionId: string
}

/** One decision with the subject it is about — that is how a ledger reads from above. */
export interface PanelVaultClaim extends PanelClaim {
  readonly entity: string
  readonly attribute: string
  readonly recordedAt: string
}

/**
 * The Horizon: the one document both of us write. `standing` is hers alone — the store
 * refuses the model there — while `season` is what consolidation keeps current.
 */
export interface PanelHorizon {
  readonly standing: string
  readonly season: string
  readonly version: number
  readonly updatedAt: string
  readonly lastEditedBy: string
  /** Generational snapshots in `Global/_history/`, oldest first. */
  readonly history: readonly string[]
}

/** One earlier version, split the same way, so the panel can show what changed. */
export interface PanelHorizonSnapshot {
  readonly name: string
  readonly standing: string
  readonly season: string
}

/**
 * 「我们」: her base text, plus the recent-condition paragraph the model keeps. Only the
 * base is written from the panel — the paragraph has a length gate of its own and
 * editing it here would walk around that gate.
 */
export interface PanelUs {
  readonly standing: string
  readonly season: string
  readonly updatedAt: string
  readonly lastEditedBy: string
}

export interface NarrativeHttpDeps {
  readonly hostSessionMap: HostSessionMap
  /** Resolves a canonical `ns-…` id to its page; null when the id is unknown. */
  readonly readPage: (nsId: string) => Promise<SessionPageData | null>
  /** Sealed scenes are excluded by the store itself, never filtered in the browser. */
  readonly listScenes: (nsId: string) => Promise<SceneRecord[]>
  /**
   * Every claim in the ledger, superseded ones included. The route narrows this to
   * the session's own decisions — the right column is not a second vault browser.
   */
  readonly listClaims: () => Promise<ClaimRecord[]>
  /** Memories this session gave birth to, whatever track or lifecycle state. */
  readonly listMemories: (nsId: string) => Promise<GlobalMemoryRecord[]>
  /**
   * Every memory in the vault, whatever track or lifecycle state. The session tab
   * shows one session's own; the left panel is the only place that sees them all.
   */
  readonly listAllMemories?: () => Promise<GlobalMemoryRecord[]>
  /**
   * Current host title for a session id. The vault records the title as it was
   * when the page was created; renames never reach it, so the panel asks the host
   * for the title it should display now.
   */
  readonly resolveHostTitle?: (hostId: string) => Promise<string | undefined>
  /** Her working record for this session: her notes plus the model's answers. */
  readonly readNotes?: (nsId: string) => Promise<NoteEntry[]>
  /** Adds one note of hers; returns the folded entry. */
  readonly appendNote?: (nsId: string, input: { text: string; target?: string }) => Promise<NoteEntry>
  /** Deletes one note and its answers, the way she would delete the lines. */
  readonly removeNote?: (nsId: string, index: number) => Promise<boolean>
  /** This session's workspace climate, read-only. Null when the session has none. */
  readonly readClimate?: (nsId: string) => Promise<PanelClimate | null>
  /** Every workspace with a climate sheet, for the left panel. */
  readonly listWorkspaces?: () => Promise<PanelWorkspace[]>
  /**
   * Her own edit of a workspace's climate. Only a human writes this file — the
   * model has no path to it by design.
   */
  readonly saveWorkspaceClimate?: (
    slug: string,
    patch: { pitfalls?: string; rhythm?: string; tone?: string },
  ) => Promise<PanelWorkspace | null>
  /**
   * Her own verdict on one entry. Marking needs a reason because a status change
   * without one is just a missing memory; restoring drops the reason with it.
   */
  readonly setMemoryVerdict?: (
    nsId: string,
    input: { id: string; voided: boolean; reason?: string },
  ) => Promise<{ id: string; status: string; supersededReason?: string } | null>
  /**
   * The same verdict on one decision in the ledger. Claims are global records with
   * no session of their own, so this one takes no `nsId`.
   */
  readonly setClaimVerdict?: (input: {
    id: string
    voided: boolean
    reason?: string
  }) => Promise<ClaimRecord | null>
  /**
   * Pin or unpin a memory. Pinned memories are what every later session is handed at
   * the start, so this is the one lever here that reaches beyond the moment. The count
   * comes back with it because only the most recently touched few are injected — the
   * panel must be able to say that instead of implying every pin travels.
   */
  readonly setMemoryPin?: (input: {
    id: string
    pinned: boolean
  }) => Promise<{ memory: GlobalMemoryRecord; pinnedCount: number } | null>
  /** The Horizon as it stands, history filenames included. Null when there is none yet. */
  readonly readHorizon?: () => Promise<PanelHorizon | null>
  /** Her hand edit of it. Over-limit text is not refused here: the length rule binds the model. */
  readonly saveHorizon?: (input: {
    standing?: string
    season?: string
  }) => Promise<PanelHorizon | null>
  readonly readHorizonSnapshot?: (name: string) => Promise<PanelHorizonSnapshot | null>
  /** 「我们」: the base is hers, the 近况 paragraph is the model's. */
  readonly readUs?: () => Promise<PanelUs | null>
  readonly saveUsStanding?: (standing: string) => Promise<PanelUs>
}

function toPanelMemory(record: GlobalMemoryRecord): PanelMemory {
  return {
    id: record.id,
    kind: record.kind,
    title: record.title,
    track: record.track,
    provenance: record.provenance,
    status: record.status,
    ...(record.supersededBy === undefined ? {} : { supersededBy: record.supersededBy }),
    ...(record.supersededReason === undefined ? {} : { supersededReason: record.supersededReason }),
    body: record.body,
    pinned: record.pinned === true,
  }
}

/** One decision, trimmed to what a reader needs to see it was decided and then overruled. */
function toPanelClaim(claim: ClaimRecord): PanelClaim {
  return {
    id: claim.id,
    statement: claim.statement,
    status: claim.status,
    provenance: claim.provenance,
    validFrom: claim.validFrom,
    ...(claim.supersededBy === undefined ? {} : { supersededBy: claim.supersededBy }),
    ...(claim.correctionNote === undefined ? {} : { correctionNote: claim.correctionNote }),
  }
}

/** Small JSON body reader; refuses anything oversized instead of buffering it. */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
      size += buf.length
      if (size > 64 * 1024) return null
      chunks.push(buf)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    if (text.trim().length === 0) return null
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

type Envelope = { ok: true; value: unknown } | { ok: false; error: string; message?: string }

function sendJson(res: ServerResponse, status: number, body: Envelope): void {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

/**
 * Host ids arrive both as `session-<uuid>` and as the bare `<uuid>`
 * (see `Sessions/host-session-map.json`, which holds both shapes). The map is an
 * exact-key table, so the route tries the shape it was given and the other one.
 */
function resolveNsId(map: HostSessionMap, hostId: string): string | undefined {
  const exact = map.getNsIdSync(hostId)
  if (exact !== undefined) return exact
  const bare = hostId.startsWith('session-') ? hostId.slice('session-'.length) : hostId
  const withPrefix = `session-${bare}`
  return map.getNsIdSync(bare) ?? map.getNsIdSync(withPrefix)
}

export function createNarrativeApiHandler(
  deps: NarrativeHttpDeps,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      sendJson(res, 400, { ok: false, error: 'BAD_URL' })
      return
    }

    const suffix = url.pathname.startsWith(NARRATIVE_API_PREFIX)
      ? url.pathname.slice(NARRATIVE_API_PREFIX.length)
      : url.pathname
    const route = suffix === '' ? '/' : suffix

    if (
      route !== '/session-page' &&
      route !== '/scenes' &&
      route !== '/claims' &&
      route !== '/memories' &&
      route !== '/notes' &&
      route !== '/notes/remove' &&
      route !== '/memory-verdict' &&
      route !== '/claim-verdict' &&
      route !== '/memory-pin' &&
      route !== '/horizon' &&
      route !== '/horizon-snapshot' &&
      route !== '/us' &&
      route !== '/vault' &&
      route !== '/workspaces' &&
      route !== '/workspace-climate'
    ) {
      sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: `${req.method ?? 'GET'} ${route}` })
      return
    }

    // The whole vault, in one read: every memory of every session and the full
    // ledger. The session tab is deliberately narrower; this is the only wide view.
    if (route === '/vault') {
      if (deps.listAllMemories === undefined) {
        sendJson(res, 503, { ok: false, error: 'READ_UNAVAILABLE' })
        return
      }
      const [records, claims] = await Promise.all([deps.listAllMemories(), deps.listClaims()])
      const memories = records.map(
        (record): PanelVaultMemory => ({
          ...toPanelMemory(record),
          dateStamp: record.dateStamp,
          originSessionId: record.originSessionId,
        }),
      )
      const ledger = claims.map(
        (claim): PanelVaultClaim => ({
          ...toPanelClaim(claim),
          entity: claim.entity,
          attribute: claim.attribute,
          recordedAt: claim.recordedAt,
        }),
      )
      sendJson(res, 200, {
        ok: true,
        value: { memories, claims: ledger, pinnedLimit: MAX_PINNED_ITEMS },
      })
      return
    }

    // The workspace climate is the one document a human owns outright, so saving it
    // is a POST with no hostId: it belongs to no session.
    if (route === '/workspace-climate') {
      if ((req.method ?? 'GET') !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
        return
      }
      const body = await readJsonBody(req)
      const slug = typeof body?.slug === 'string' ? body.slug.trim() : ''
      if (slug.length === 0) {
        sendJson(res, 400, { ok: false, error: 'MISSING_SLUG' })
        return
      }
      if (deps.saveWorkspaceClimate === undefined) {
        sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
        return
      }
      const patch: { pitfalls?: string; rhythm?: string; tone?: string } = {}
      for (const key of ['pitfalls', 'rhythm', 'tone'] as const) {
        const value = body?.[key]
        if (typeof value === 'string') patch[key] = value
      }
      if (Object.keys(patch).length === 0) {
        sendJson(res, 400, { ok: false, error: 'NOTHING_TO_SAVE' })
        return
      }
      try {
        const saved = await deps.saveWorkspaceClimate(slug, patch)
        if (saved === null) {
          sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: slug })
          return
        }
        sendJson(res, 200, { ok: true, value: { workspace: saved } })
      } catch (error) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }

    // 「我们」 lives at the vault root and belongs to no session either. Only the base
    // text is writable here: the 近况 paragraph carries the model's own length gate,
    // and a panel that overwrote it would be walking around that gate.
    if (route === '/us') {
      if ((req.method ?? 'GET') === 'POST') {
        if (deps.saveUsStanding === undefined) {
          sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
          return
        }
        const body = await readJsonBody(req)
        if (typeof body?.standing !== 'string') {
          sendJson(res, 400, { ok: false, error: 'NOTHING_TO_SAVE' })
          return
        }
        try {
          const saved = await deps.saveUsStanding(body.standing)
          sendJson(res, 200, { ok: true, value: { us: saved } })
        } catch (error) {
          sendJson(res, 500, {
            ok: false,
            error: 'INTERNAL',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        return
      }
      if (deps.readUs === undefined) {
        sendJson(res, 503, { ok: false, error: 'READ_UNAVAILABLE' })
        return
      }
      const us = await deps.readUs()
      sendJson(res, 200, {
        ok: true,
        value: { us, seasonLimit: getLinguisticRule('us').length.maxChars ?? 120 },
      })
      return
    }

    // The Horizon belongs to the vault, not to a session, so none of these need a hostId.
    // Without it there is simply nothing to show — the panel says so.
    if (route === '/horizon' || route === '/horizon-snapshot') {
      if (route === '/horizon-snapshot') {
        if ((req.method ?? 'GET') !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
          return
        }
        if (deps.readHorizonSnapshot === undefined) {
          sendJson(res, 503, { ok: false, error: 'READ_UNAVAILABLE' })
          return
        }
        const name = url.searchParams.get('name') ?? ''
        if (name.trim().length === 0) {
          sendJson(res, 400, { ok: false, error: 'MISSING_NAME' })
          return
        }
        const snapshot = await deps.readHorizonSnapshot(name.trim())
        if (snapshot === null) {
          sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: name })
          return
        }
        sendJson(res, 200, { ok: true, value: { snapshot } })
        return
      }
      if ((req.method ?? 'GET') === 'POST') {
        if (deps.saveHorizon === undefined) {
          sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
          return
        }
        const body = await readJsonBody(req)
        const patch: { standing?: string; season?: string } = {}
        for (const key of ['standing', 'season'] as const) {
          const value = body?.[key]
          if (typeof value === 'string') patch[key] = value
        }
        if (Object.keys(patch).length === 0) {
          sendJson(res, 400, { ok: false, error: 'NOTHING_TO_SAVE' })
          return
        }
        try {
          const saved = await deps.saveHorizon(patch)
          if (saved === null) {
            sendJson(res, 500, { ok: false, error: 'INTERNAL', message: 'horizon missing after write' })
            return
          }
          sendJson(res, 200, { ok: true, value: { horizon: saved } })
        } catch (error) {
          sendJson(res, 500, {
            ok: false,
            error: 'INTERNAL',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        return
      }
      if (deps.readHorizon === undefined) {
        sendJson(res, 503, { ok: false, error: 'READ_UNAVAILABLE' })
        return
      }
      const horizon = await deps.readHorizon()
      sendJson(res, 200, {
        ok: true,
        value: { horizon, limit: getLinguisticRule('horizon').length.maxChars ?? 300 },
      })
      return
    }

    // A claim belongs to the ledger, not to a session, so her verdict on one needs no
    // hostId either — the id is unique across the vault.
    if (route === '/claim-verdict') {
      if ((req.method ?? 'GET') !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
        return
      }
      if (deps.setClaimVerdict === undefined) {
        sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
        return
      }
      const body = await readJsonBody(req)
      const id = typeof body?.id === 'string' ? body.id.trim() : ''
      if (id.length === 0) {
        sendJson(res, 400, { ok: false, error: 'MISSING_ID' })
        return
      }
      const voided = body?.voided === true
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
      if (voided && reason.length === 0) {
        sendJson(res, 400, { ok: false, error: 'MISSING_REASON' })
        return
      }
      try {
        const updated = await deps.setClaimVerdict({
          id,
          voided,
          ...(reason.length === 0 ? {} : { reason }),
        })
        if (updated === null) {
          sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: id })
          return
        }
        sendJson(res, 200, { ok: true, value: { claim: toPanelClaim(updated) } })
      } catch (error) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }

    // Pinning changes what every later session is handed, so it takes no hostId: it
    // is not a property of this conversation.
    if (route === '/memory-pin') {
      if ((req.method ?? 'GET') !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
        return
      }
      if (deps.setMemoryPin === undefined) {
        sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
        return
      }
      const body = await readJsonBody(req)
      const id = typeof body?.id === 'string' ? body.id.trim() : ''
      if (id.length === 0) {
        sendJson(res, 400, { ok: false, error: 'MISSING_ID' })
        return
      }
      try {
        const saved = await deps.setMemoryPin({ id, pinned: body?.pinned === true })
        if (saved === null) {
          sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: id })
          return
        }
        sendJson(res, 200, {
          ok: true,
          value: {
            memory: toPanelMemory(saved.memory),
            pinnedCount: saved.pinnedCount,
            pinnedLimit: MAX_PINNED_ITEMS,
          },
        })
      } catch (error) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }

    // The panel writes in exactly four places: one note of hers in the working record,
    // deleting one she no longer wants, her verdict on an entry (status + reason only),
    // and a pin. Everything else stays read-only.
    if (route === '/notes' || route === '/notes/remove' || route === '/memory-verdict') {
      if ((req.method ?? 'GET') !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
        return
      }
      const body = await readJsonBody(req)
      const hostId = typeof body?.hostId === 'string' ? body.hostId.trim() : ''
      if (hostId.length === 0) {
        sendJson(res, 400, { ok: false, error: 'MISSING_HOST_ID' })
        return
      }
      try {
        const nsId = resolveNsId(deps.hostSessionMap, hostId) ?? hostId
        if (route === '/memory-verdict') {
          if (deps.setMemoryVerdict === undefined) {
            sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
            return
          }
          const id = typeof body?.id === 'string' ? body.id.trim() : ''
          if (id.length === 0) {
            sendJson(res, 400, { ok: false, error: 'MISSING_ID' })
            return
          }
          const voided = body?.voided === true
          const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
          if (voided && reason.length === 0) {
            sendJson(res, 400, { ok: false, error: 'MISSING_REASON' })
            return
          }
          const updated = await deps.setMemoryVerdict(nsId, {
            id,
            voided,
            ...(reason.length === 0 ? {} : { reason }),
          })
          if (updated === null) {
            sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: id })
            return
          }
          sendJson(res, 200, { ok: true, value: { hostId, nsId, memory: updated } })
          return
        }
        if (route === '/notes') {
          if (deps.appendNote === undefined) {
            sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
            return
          }
          const text = typeof body?.text === 'string' ? body.text : ''
          const target = typeof body?.target === 'string' ? body.target : undefined
          const entry = await deps.appendNote(nsId, {
            text,
            ...(target === undefined ? {} : { target }),
          })
          sendJson(res, 200, { ok: true, value: { hostId, nsId, entry } })
          return
        }
        if (deps.removeNote === undefined) {
          sendJson(res, 503, { ok: false, error: 'WRITE_UNAVAILABLE' })
          return
        }
        const index = typeof body?.index === 'number' ? body.index : Number.NaN
        if (!Number.isInteger(index) || index < 0) {
          sendJson(res, 400, { ok: false, error: 'BAD_INDEX' })
          return
        }
        const removed = await deps.removeNote(nsId, index)
        sendJson(res, 200, { ok: true, value: { hostId, nsId, removed } })
      } catch (error) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }

    if ((req.method ?? 'GET') !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
      return
    }

    // Workspaces are not a session, so this route needs no hostId.
    if (route === '/workspaces') {
      if (deps.listWorkspaces === undefined) {
        sendJson(res, 200, { ok: true, value: { workspaces: [] } })
        return
      }
      try {
        sendJson(res, 200, { ok: true, value: { workspaces: await deps.listWorkspaces() } })
      } catch (error) {
        sendJson(res, 500, {
          ok: false,
          error: 'INTERNAL',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }

    const hostId = url.searchParams.get('hostId')?.trim() ?? ''
    if (hostId.length === 0) {
      sendJson(res, 400, { ok: false, error: 'MISSING_HOST_ID' })
      return
    }

    try {
      const nsId = resolveNsId(deps.hostSessionMap, hostId) ?? hostId
      if (route === '/session-page') {
        const page = await deps.readPage(nsId)
        let hostTitle: string | undefined
        try {
          hostTitle = deps.resolveHostTitle === undefined ? undefined : await deps.resolveHostTitle(hostId)
        } catch {
          hostTitle = undefined
        }
        let notes: NoteEntry[] = []
        try {
          notes = deps.readNotes === undefined ? [] : await deps.readNotes(nsId)
        } catch {
          notes = []
        }
        let climate: PanelClimate | null = null
        try {
          climate = deps.readClimate === undefined ? null : await deps.readClimate(nsId)
        } catch {
          climate = null
        }
        sendJson(res, 200, {
          ok: true,
          value: {
            hostId,
            nsId,
            page,
            notes,
            climate,
            ...(hostTitle === undefined || hostTitle.length === 0 ? {} : { displayTitle: hostTitle }),
          },
        })
        return
      }
      if (route === '/claims') {
        const all = await deps.listClaims()
        const mine = all.filter((claim) => claim.originSessionId === nsId).map(toPanelClaim)
        const active = all.filter((claim) => claim.status !== 'superseded' && !claim.cold).length
        const superseded = all.filter((claim) => claim.status === 'superseded').length
        sendJson(res, 200, {
          ok: true,
          value: { hostId, nsId, claims: mine, totals: { active, superseded } },
        })
        return
      }
      if (route === '/memories') {
        const records = await deps.listMemories(nsId)
        sendJson(res, 200, { ok: true, value: { hostId, nsId, memories: records.map(toPanelMemory) } })
        return
      }
      const scenes = await deps.listScenes(nsId)
      const value = scenes.map((scene): PanelScene => {
        const projection: PanelScene = {
          id: scene.id,
          title: scene.title,
          turn: scene.turn,
          dateStamp: scene.dateStamp,
          provenance: scene.provenance,
          body: scene.body,
          ...(scene.quote === undefined ? {} : { quote: scene.quote }),
          ...(scene.quoteVerified === undefined ? {} : { quoteVerified: scene.quoteVerified }),
        }
        return projection
      })
      sendJson(res, 200, { ok: true, value: { hostId, nsId, scenes: value } })
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: 'INTERNAL',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
