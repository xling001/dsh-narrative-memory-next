/**
 * Thin HTTP API face for the DSH web panel (`src/adapters/dsh/http.ts`).
 * Envelope: `{ ok: true, value }` or `{ ok: false, error, message }`.
 * All business logic lives in `NarrativeEngine` (`src/core/`).
 */

import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CorruptedStyleFileError,
  DEFAULT_NARRATIVE_STYLE,
  LENGTH_LIMITS,
  MAX_PINNED_ITEMS,
  parseBackgroundModelSpec,
  parseSessionId,
  sessionQualifiesForShelf,
  SettingsValidationError,
  type DigestResult,
  type LlmClient,
  type MemoryRecord,
  type NarrativeEngine,
  type NarrativeStyle,
  type SessionMeta,
} from '../../core/index.js'
import { handleDreamAndLedgerRoutes } from './http-dreams.js'
import type { HostModelCatalog } from './llm.js'

export const NARRATIVE_API_PREFIX = '/dsh-narrative-memory/api'

const PLUGIN_ASSETS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets')
const ASSET_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export interface HostReadonlyConfig {
  readonly vaultPath: string
  readonly enablePromptSection: boolean
  readonly enableTools: boolean
  readonly enableTurnCapture: boolean
  readonly companionPresets: readonly string[]
  readonly companionWorkspaces: readonly string[]
}

export interface HttpAdapterDeps {
  readonly engine: NarrativeEngine
  readonly hostConfig?: HostReadonlyConfig
  /** Host LLM adapter used by human-triggered `POST /dreams/run` and `POST /session-digest` routes. */
  readonly llm?: LlmClient
  readonly getHostModels?: () => Promise<HostModelCatalog>
  readonly resolveSessionId: (hostOrNsId: string) => string | null | Promise<string | null>
  /** Lazily create/mapping a session book when the user annotates a fresh session before any turn. */
  readonly ensureSessionId?: (hostOrNsId: string) => Promise<string | null>
  readonly getLiveHostTitle?: (hostOrNsId: string) => Promise<string | null>
  readonly onBeforeDigest?: (nsId: string) => void | Promise<void>
  readonly onAfterDigest?: (nsId: string) => void | Promise<void>
  /** Optional host-serialized manual digest runner (uses the same per-session queue as auto digest). */
  readonly onManualDigest?: (nsId: string, force: boolean) => Promise<DigestResult>
  readonly onAfterSeal?: (nsId: string) => void
  readonly onAfterSessionDeleted?: (nsId: string) => void | Promise<void>
  readonly onAfterSessionStatusChanged?: (nsId: string) => void
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const raw = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(raw)
}

function ok(res: ServerResponse, value: unknown): void {
  sendJson(res, 200, { ok: true, value })
}

function fail(res: ServerResponse, status: number, error: string, message: string): void {
  sendJson(res, status, { ok: false, error, message })
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buf.length
    if (size > 256_000) throw new Error('请求体超出 256KB 上限')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw.length === 0) return {}
  const parsed: unknown = JSON.parse(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请求体必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

function toPanelMemory(m: MemoryRecord) {
  return {
    id: m.id,
    kind: m.kind,
    title: m.title,
    track: m.track,
    provenance: m.provenance,
    status: m.status,
    workspace: m.workspace,
    originSessionId: m.originSessionId,
    dateStamp: m.createdAt.slice(0, 10),
    createdAt: m.createdAt,
    body: m.body,
    quote: m.quote,
    tones: m.tones,
    pinned: m.pinned,
    supersedes: m.supersedes,
    supersededBy: m.supersededBy,
    supersededReason: m.supersededReason,
    digestedIds: m.digestedIds,
    digestedInto: m.digestedInto,
    relatedIds: m.relatedIds ?? [],
    recallCount: m.recallCount ?? 0,
    ...(m.lastRecalledAt !== undefined ? { lastRecalledAt: m.lastRecalledAt } : {}),
  }
}

export function createNarrativeHttpHandler(deps: HttpAdapterDeps) {
  const { engine } = deps

  const resolveNsId = async (rawId: string | null): Promise<string | null> => {
    if (rawId === null) return null
    const clean = rawId.trim()
    if (clean.length === 0) return null
    if (parseSessionId(clean) !== null) return clean
    return Promise.resolve(deps.resolveSessionId(clean))
  }

  const memoryCountsBySession = async (): Promise<Map<string, number>> => {
    const counts = new Map<string, number>()
    for (const m of await engine.memoryStore.listMemories()) {
      if (m.originSessionId.length > 0) {
        counts.set(m.originSessionId, (counts.get(m.originSessionId) ?? 0) + 1)
      }
    }
    return counts
  }

  /** Fast-path shelf formation check: skips full `readFolio()` when metadata already proves formed. */
  const isFormedSession = async (
    meta: SessionMeta,
    counts: ReadonlyMap<string, number>,
  ): Promise<boolean> => {
    const memCount = counts.get(meta.id) ?? 0
    if (
      meta.status === 'sealed' ||
      meta.sceneCount > 0 ||
      meta.promotedThroughTurn > 0 ||
      memCount > 0
    ) {
      return true
    }
    const folio = await engine.folioStore.readFolio(meta.id)
    return folio !== null && sessionQualifiesForShelf(folio, memCount)
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase()
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const route = url.pathname.startsWith(NARRATIVE_API_PREFIX)
      ? url.pathname.slice(NARRATIVE_API_PREFIX.length) || '/'
      : url.pathname

    try {
      // ── 0. Offline Bundled Visual Assets ───────────────────────────────────
      if (route.startsWith('/assets/') && method === 'GET') {
        let name = ''
        try {
          name = decodeURIComponent(route.slice('/assets/'.length))
        } catch {
          return fail(res, 400, 'invalid_asset', '无效的素材文件名')
        }
        const mime = ASSET_MIME_BY_EXT[extname(name).toLowerCase()]
        if (
          name.length === 0 ||
          basename(name) !== name ||
          name.includes('..') ||
          name.includes('/') ||
          name.includes('\\') ||
          mime === undefined
        ) {
          return fail(res, 400, 'invalid_asset', `不允许访问的素材路径：${name}`)
        }
        try {
          const data = await readFile(join(PLUGIN_ASSETS_DIR, name))
          res.writeHead(200, {
            'content-type': mime,
            'cache-control': 'public, max-age=86400',
            'x-content-type-options': 'nosniff',
          })
          res.end(data)
          return
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
            return fail(res, 404, 'asset_not_found', `未找到素材：${name}`)
          }
          throw err
        }
      }

      // ── 1. Session Folio & Interweaving Routes ─────────────────────────────
      if (route === '/session-page' && method === 'GET') {
        const hostId = url.searchParams.get('hostId')
        const nsId = await resolveNsId(hostId)
        if (nsId === null) return fail(res, 404, 'not_found', `未找到会话映射：${hostId ?? ''}`)
        const folio = await engine.folioStore.readFolio(nsId)
        if (folio === null) return fail(res, 404, 'not_found', `未找到会话本：${nsId}`)

        const [{ style }, allSessionMemories, climate, liveTitle, dreamEcho] = await Promise.all([
          engine.readStyle(),
          engine.memoryStore.listMemories({ originSessionId: nsId }),
          folio.meta.workspace !== 'unknown'
            ? engine.livingDocs.readWorkspaceClimate(folio.meta.workspace)
            : Promise.resolve(null),
          hostId !== null && deps.getLiveHostTitle !== undefined
            ? deps.getLiveHostTitle(hostId).catch(() => null)
            : Promise.resolve(null),
          engine.getDreamEcho(nsId),
        ])

        return ok(res, {
          id: folio.meta.id,
          shortId: folio.meta.shortId,
          title: liveTitle ?? folio.meta.title,
          vaultTitle: folio.meta.title,
          workspace: folio.meta.workspace,
          track: folio.meta.track,
          preset: folio.meta.preset,
          status: folio.meta.status,
          turnCount: folio.meta.turnCount,
          updatedAt: folio.meta.updatedAt,
          page: folio.page,
          scenes: folio.scenes,
          notes: folio.notes,
          dreamEcho,
          decisions: allSessionMemories.filter((m) => m.kind === 'decision').map(toPanelMemory),
          memories: allSessionMemories.filter((m) => m.kind !== 'decision').map(toPanelMemory),
          climate:
            climate === null
              ? null
              : {
                  workspace: climate.workspace,
                  pitfalls: climate.pitfalls,
                  rhythm: climate.rhythm,
                  tone: climate.tone,
                  userReferenceLabel: climate.userReferenceLabel || style.userReferenceLabel,
                  updatedAt: climate.updatedAt,
                },
        })
      }

      if (route === '/notes' && method === 'POST') {
        const body = await readJsonBody(req)
        const hostIdRaw = typeof body['hostId'] === 'string' ? body['hostId'].trim() : ''
        let nsId = await resolveNsId(hostIdRaw.length > 0 ? hostIdRaw : null)
        if (nsId === null && hostIdRaw.length > 0 && deps.ensureSessionId !== undefined) {
          nsId = await deps.ensureSessionId(hostIdRaw)
        }
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        const text = typeof body['text'] === 'string' ? body['text'].trim() : ''
        if (text.length === 0) return fail(res, 400, 'invalid_input', '批注不能为空')
        const target = typeof body['target'] === 'string' ? body['target'].trim() : undefined
        const entry = await engine.folioStore.appendNote(nsId, {
          text,
          ...(target === undefined || target.length === 0 ? {} : { target }),
        })
        return ok(res, { entry, notes: await engine.folioStore.readNotes(nsId) })
      }

      if (route === '/notes/remove' && method === 'POST') {
        const body = await readJsonBody(req)
        const nsId = await resolveNsId(typeof body['hostId'] === 'string' ? body['hostId'] : null)
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        const index = typeof body['index'] === 'number' ? body['index'] : -1
        const removed = await engine.folioStore.removeNote(nsId, index)
        if (!removed) return fail(res, 404, 'not_found', `未找到索引 ${String(index)} 的批注`)
        return ok(res, { removed: true, notes: await engine.folioStore.readNotes(nsId) })
      }

      if (route === '/seal' && method === 'POST') {
        const body = await readJsonBody(req)
        const nsId = await resolveNsId(typeof body['hostId'] === 'string' ? body['hostId'] : null)
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        const folio = await engine.folioStore.readFolio(nsId)
        if (folio === null) return fail(res, 404, 'not_found', `未找到会话本：${nsId}`)
        const confirmShortId = typeof body['confirmShortId'] === 'string' ? body['confirmShortId'].trim() : ''
        if (confirmShortId !== folio.meta.shortId) {
          return fail(res, 400, 'confirm_mismatch', `请输入本场 6 位短 ID「${folio.meta.shortId}」以确认不可逆封存`)
        }
        const reason = typeof body['reason'] === 'string' && body['reason'].trim().length > 0
          ? body['reason'].trim()
          : '用户在前端面板确认封存'
        await engine.sealSession(nsId, reason)
        deps.onAfterSeal?.(nsId)
        return ok(res, { sealed: true, id: nsId })
      }

      if (route === '/session-title' && method === 'POST') {
        const body = await readJsonBody(req)
        const nsId = await resolveNsId(typeof body['hostId'] === 'string' ? body['hostId'] : null)
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        const title = typeof body['title'] === 'string' ? body['title'].trim() : ''
        if (title.length === 0) return fail(res, 400, 'invalid_input', '会话标题不能为空')
        if (title.length > 80) return fail(res, 400, 'invalid_input', '会话标题请控制在 80 字以内')
        const updated = await engine.folioStore.updateMeta(nsId, { title })
        if (updated === null) return fail(res, 404, 'not_found', `未找到会话本：${nsId}`)
        return ok(res, { id: nsId, title: updated.title })
      }

      if (route === '/session-delete-empty' && method === 'POST') {
        const body = await readJsonBody(req)
        const hostId = typeof body['hostId'] === 'string' ? body['hostId'].trim() : ''
        const nsId = await resolveNsId(hostId.length > 0 ? hostId : null)
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        try {
          const result = await engine.deleteEmptySession(nsId)
          if (!result.deleted) return fail(res, 404, 'not_found', result.message)
          await deps.onAfterSessionDeleted?.(nsId)
          return ok(res, { deleted: true, id: nsId, message: result.message })
        } catch (err) {
          return fail(res, 400, 'session_not_empty', err instanceof Error ? err.message : String(err))
        }
      }

      if (route === '/session-archive' && method === 'POST') {
        const body = await readJsonBody(req)
        const hostId = typeof body['hostId'] === 'string' ? body['hostId'].trim() : ''
        const nsId = await resolveNsId(hostId.length > 0 ? hostId : null)
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        const folio = await engine.folioStore.readFolio(nsId)
        if (folio === null) return fail(res, 404, 'not_found', `未找到会话本：${nsId}`)
        if (folio.meta.status === 'sealed') return fail(res, 400, 'sealed_session', '已封存会话不可更改书架状态')
        const archived = body['archived'] !== false
        const updated = await engine.folioStore.updateMeta(nsId, {
          status: archived ? 'archived' : 'active',
        })
        deps.onAfterSessionStatusChanged?.(nsId)
        return ok(res, { id: nsId, status: updated.status })
      }

      if (route === '/session-digest' && method === 'POST') {
        const body = await readJsonBody(req)
        const hostId = typeof body['hostId'] === 'string' ? body['hostId'].trim() : ''
        const nsId = await resolveNsId(hostId.length > 0 ? hostId : null)
        if (nsId === null) return fail(res, 404, 'not_found', '未找到会话')
        const folio = await engine.folioStore.readFolio(nsId)
        if (folio === null) return fail(res, 404, 'not_found', `未找到会话本：${nsId}`)
        if (folio.meta.status === 'sealed') return fail(res, 400, 'sealed_session', '已封存会话不可整理')
        if (deps.llm === undefined && deps.onManualDigest === undefined) {
          return fail(res, 503, 'llm_unavailable', '宿主模型不可用，无法整理本场记忆')
        }
        const force = body['force'] === true
        let result: DigestResult
        if (deps.onManualDigest !== undefined) {
          result = await deps.onManualDigest(nsId, force)
        } else {
          await deps.onBeforeDigest?.(nsId)
          result = await engine.digestSession({
            sessionId: nsId,
            llm: deps.llm!,
            ...(force ? { force: true } : {}),
          })
          if (!result.skipped) {
            await deps.onAfterDigest?.(nsId)
          }
        }
        return ok(res, {
          sessionId: nsId,
          skipped: result.skipped,
          ...(result.skipReason === undefined ? {} : { skipReason: result.skipReason }),
          createdCount: result.createdMemoryIds.length,
          supersededCount: result.supersededMemoryIds.length,
          revisitedCount: result.revisitedMemoryIds.length,
          remainingTurns: result.remainingTurns ?? 0,
          warnings: result.warnings,
        })
      }

      // ── 2. Workspaces & Historical Session List ────────────────────────────
      if (route === '/workspaces' && method === 'GET') {
        const [sessions, climateSlugs, styleRes, memCounts] = await Promise.all([
          engine.folioStore.listSessions(),
          engine.livingDocs.listWorkspaceSlugs(),
          engine.readStyle(),
          memoryCountsBySession(),
        ])
        const allSlugs = new Set<string>(climateSlugs)
        for (const s of sessions) {
          if (s.workspace.length > 0 && s.workspace !== 'unknown') allSlugs.add(s.workspace)
        }
        const formedById = new Map<string, boolean>()
        await Promise.all(
          sessions.map(async (s) => {
            if (!formedById.has(s.id)) formedById.set(s.id, await isFormedSession(s, memCounts))
          }),
        )
        const items = await Promise.all(
          [...allSlugs].sort().map(async (slug) => {
            const wsSessions = sessions.filter((s) => s.workspace === slug)
            const shelfSessions = wsSessions.filter((s) => formedById.get(s.id) === true && s.status !== 'archived')
            const draftCount = wsSessions.filter(
              (s) => formedById.get(s.id) !== true && s.status !== 'archived' && s.status !== 'sealed',
            ).length
            const climate = await engine.livingDocs.readWorkspaceClimate(slug, styleRes.style.userReferenceLabel)
            return {
              slug,
              sessionCount: shelfSessions.length,
              draftCount,
              lastActiveAt: wsSessions[0]?.updatedAt ?? climate?.updatedAt ?? '',
              pitfalls: climate?.pitfalls ?? '',
              rhythm: climate?.rhythm ?? '',
              tone: climate?.tone ?? '',
              userReferenceLabel: climate?.userReferenceLabel ?? styleRes.style.userReferenceLabel,
              climateUpdatedAt: climate?.updatedAt ?? '',
              climatePath: relative(engine.paths.root, engine.paths.workspaceClimateFile(slug)).replace(/\\/g, '/'),
            }
          }),
        )
        return ok(res, { workspaces: items })
      }

      if (route === '/workspace-sessions' && method === 'GET') {
        const slug = (url.searchParams.get('slug') ?? '').trim()
        if (slug.length === 0) return fail(res, 400, 'invalid_input', '缺少工作区 slug')
        const [sessions, memCounts] = await Promise.all([
          engine.folioStore.listSessions({ workspace: slug }),
          memoryCountsBySession(),
        ])
        const hydrated = await Promise.all(
          sessions.map(async (m) => {
            let title = m.title
            if (m.status !== 'sealed' && deps.getLiveHostTitle !== undefined) {
              const live = await deps.getLiveHostTitle(m.id).catch(() => null)
              if (live !== null && live.trim().length > 0) title = live
            }
            const formed = await isFormedSession(m, memCounts)
            return {
              id: m.id,
              shortId: m.shortId,
              title,
              track: m.track,
              preset: m.preset,
              status: m.status,
              turnCount: m.turnCount,
              sceneCount: m.sceneCount,
              updatedAt: m.updatedAt,
              formed,
            }
          }),
        )
        return ok(res, {
          workspace: slug,
          sessions: hydrated,
        })
      }

      if (route === '/workspace-climate' && method === 'POST') {
        const body = await readJsonBody(req)
        const slug = typeof body['slug'] === 'string' ? body['slug'].trim() : ''
        if (slug.length === 0) return fail(res, 400, 'invalid_input', '缺少工作区 slug')
        const { style } = await engine.readStyle()
        const saved = await engine.livingDocs.writeWorkspaceClimate({
          workspace: slug,
          pitfalls: typeof body['pitfalls'] === 'string' ? body['pitfalls'] : '',
          rhythm: typeof body['rhythm'] === 'string' ? body['rhythm'] : '',
          tone: typeof body['tone'] === 'string' ? body['tone'] : '',
          userReferenceLabel: style.userReferenceLabel,
        })
        return ok(res, saved)
      }

      // ── 3. Collector's Vault, Pinning, Verdict & 1-Hop Neighborhood ────────
      if (route === '/vault' && method === 'GET') {
        const [allMemories, pinnedList] = await Promise.all([
          engine.memoryStore.listMemories(),
          engine.memoryStore.listPinned(),
        ])
        return ok(res, {
          memories: allMemories.map(toPanelMemory),
          maxPinnedItems: MAX_PINNED_ITEMS,
          activePinnedCount: pinnedList.length,
        })
      }

      if (route === '/graph' && method === 'GET') {
        const includeArchived = url.searchParams.get('includeArchived') === '1'
        const { graph, memories } = await engine.buildGardenGraph({ includeArchived })
        const memoriesById: Record<string, ReturnType<typeof toPanelMemory>> = {}
        for (const m of memories) {
          if (includeArchived || m.status !== 'archived') memoriesById[m.id] = toPanelMemory(m)
        }
        return ok(res, { graph, memoriesById })
      }

      if (route === '/memory-metabolism' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = typeof body['id'] === 'string' ? body['id'].trim() : ''
        const action = typeof body['action'] === 'string' ? body['action'].trim() : ''
        if (id.length === 0) return fail(res, 400, 'invalid_input', '缺少记忆 id')
        if (action !== 'archive' && action !== 'wake') {
          return fail(res, 400, 'invalid_action', `不支持的代谢操作：${action}`)
        }
        const updated = await engine.setMemoryArchived(id, action === 'archive')
        if (updated === null) return fail(res, 404, 'not_found', `未找到条目：${id}`)
        return ok(res, { memory: toPanelMemory(updated) })
      }

      if (route === '/memory-link' && method === 'POST') {
        const body = await readJsonBody(req)
        const sourceId = typeof body['sourceId'] === 'string' ? body['sourceId'].trim() : ''
        const targetId = typeof body['targetId'] === 'string' ? body['targetId'].trim() : ''
        const action = typeof body['action'] === 'string' ? body['action'].trim() : 'link'
        if (sourceId.length === 0 || targetId.length === 0) {
          return fail(res, 400, 'invalid_input', '需要指定起始与目标两条记忆')
        }
        try {
          if (action === 'unlink') {
            const unlinked = await engine.unlinkMemories(sourceId, targetId)
            return ok(res, { unlinked, sourceId, targetId })
          }
          const linked = await engine.linkMemories(sourceId, targetId)
          return ok(res, {
            linked: true,
            source: toPanelMemory(linked.source),
            target: toPanelMemory(linked.target),
          })
        } catch (err) {
          return fail(res, 400, 'link_failed', err instanceof Error ? err.message : String(err))
        }
      }

      if (route === '/memory-neighborhood' && method === 'GET') {
        const id = (url.searchParams.get('id') ?? '').trim()
        if (id.length === 0) return fail(res, 400, 'invalid_input', '缺少记忆 id')
        const hood = await engine.getMemoryNeighborhood(id)
        if (hood === null) return fail(res, 404, 'not_found', `未找到记忆：${id}`)
        return ok(res, hood)
      }

      if (route === '/memory-pin' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = typeof body['id'] === 'string' ? body['id'].trim() : ''
        const pinned = Boolean(body['pinned'])
        let updated: MemoryRecord | null
        try {
          updated = await engine.memoryStore.setPinned(id, pinned)
        } catch (err) {
          return fail(res, 400, 'pin_failed', err instanceof Error ? err.message : String(err))
        }
        if (updated === null) return fail(res, 404, 'not_found', `未找到记忆：${id}`)
        const allPinned = await engine.memoryStore.listPinned([updated.track])
        return ok(res, {
          memory: toPanelMemory(updated),
          maxPinnedItems: MAX_PINNED_ITEMS,
          activePinnedCount: allPinned.length,
        })
      }

      if (route === '/memory-verdict' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = typeof body['id'] === 'string' ? body['id'].trim() : ''
        const action = typeof body['action'] === 'string' ? body['action'].trim() : ''
        if (action === 'supersede') {
          const reason = typeof body['reason'] === 'string' ? body['reason'].trim() : ''
          if (reason.length === 0) return fail(res, 400, 'reason_required', '标作废必须写明理由')
          const updated = await engine.memoryStore.markSuperseded({ memoryId: id, reason })
          if (updated === null) return fail(res, 404, 'not_found', `未找到条目：${id}`)
          await engine.livingDocs.appendJournal({
            target: 'memory',
            targetId: id,
            actor: 'human',
            reason,
            diffSummary: `人工将 ${id} 标为已作废`,
          })
          return ok(res, { memory: toPanelMemory(updated) })
        }
        if (action === 'restore') {
          const updated = await engine.memoryStore.restoreSuperseded(id)
          if (updated === null) return fail(res, 404, 'not_found', `未找到条目：${id}`)
          return ok(res, { memory: toPanelMemory(updated) })
        }
        return fail(res, 400, 'invalid_action', `不支持的操作：${action}`)
      }

      if (route === '/memory-delete' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = typeof body['id'] === 'string' ? body['id'].trim() : ''
        if (id.length === 0) return fail(res, 400, 'invalid_input', '缺少记忆 id')
        const reason = typeof body['reason'] === 'string' && body['reason'].trim().length > 0
          ? body['reason'].trim()
          : '人工在界面彻底删除已作废条目'
        try {
          const deleted = await engine.deleteSupersededMemory(id, reason)
          if (!deleted) return fail(res, 404, 'not_found', `未找到条目：${id}`)
          return ok(res, { deleted: true, id })
        } catch (err) {
          return fail(res, 400, 'not_superseded', err instanceof Error ? err.message : String(err))
        }
      }

      // ── 4. Horizon, Us, and Garden Style Settings (with corruption guard) ──
      if (route === '/horizon' && method === 'GET') {
        await engine.livingDocs.syncExternalHumanEdit('horizon')
        const [doc, snapshots] = await Promise.all([
          engine.livingDocs.readHorizon(),
          engine.livingDocs.listHistorySnapshots('horizon'),
        ])
        return ok(res, {
          standing: doc?.standing ?? '',
          season: doc?.season ?? '',
          version: doc?.version ?? 0,
          updatedAt: doc?.updatedAt ?? '',
          lastEditedBy: doc?.lastEditedBy ?? '',
          seasonMaxChars: LENGTH_LIMITS.horizonMax,
          snapshots: snapshots.slice(-6).reverse(),
        })
      }

      if (route === '/horizon' && method === 'POST') {
        const body = await readJsonBody(req)
        const standing = typeof body['standing'] === 'string' ? body['standing'] : ''
        const saved = await engine.livingDocs.writeHorizon({
          actor: 'human',
          standing,
          reason: '在视界页更新常驻底盘',
        })
        return ok(res, saved)
      }

      if (route === '/horizon-snapshot' && method === 'GET') {
        const name = (url.searchParams.get('name') ?? '').trim()
        const content = await engine.livingDocs.readHistorySnapshot(name)
        if (content === null) return fail(res, 404, 'not_found', `未找到快照：${name}`)
        const parsed = engine.livingDocs.parseHorizonRaw(content)
        return ok(res, { name, content, standing: parsed.standing, season: parsed.season })
      }

      if (route === '/us' && method === 'GET') {
        await engine.livingDocs.syncExternalHumanEdit('us')
        const doc = await engine.livingDocs.readUs()
        return ok(res, {
          standing: doc?.standing ?? '',
          season: doc?.season ?? '',
          version: doc?.version ?? 0,
          updatedAt: doc?.updatedAt ?? '',
          lastEditedBy: doc?.lastEditedBy ?? '',
          seasonMaxChars: LENGTH_LIMITS.usSeasonMax,
        })
      }

      if (route === '/us' && method === 'POST') {
        const body = await readJsonBody(req)
        const standing = typeof body['standing'] === 'string' ? body['standing'] : ''
        const saved = await engine.livingDocs.writeUsStanding({ standing, reason: '在「我们」页更新关系底盘' })
        return ok(res, saved)
      }

      if (route === '/style' && method === 'GET') {
        const resStyle = await engine.readStyle()
        return ok(res, {
          ...resStyle,
          defaults: DEFAULT_NARRATIVE_STYLE,
          limits: LENGTH_LIMITS,
        })
      }

      if (route === '/style' && method === 'POST') {
        const body = await readJsonBody(req)
        const backupAndResetCorrupted = body['backupAndResetCorrupted'] === true
        const styleInput = body['style'] as NarrativeStyle | undefined
        if (styleInput === undefined || typeof styleInput !== 'object') {
          return fail(res, 400, 'invalid_input', '缺少 style 对象')
        }
        try {
          const saved = await engine.writeStyle(styleInput, { backupAndResetCorrupted })
          return ok(res, { style: saved, source: 'file' })
        } catch (err) {
          if (err instanceof CorruptedStyleFileError) {
            return fail(res, 409, 'style_corrupted', err.message)
          }
          throw err
        }
      }

      if (route === '/settings' && method === 'GET') {
        const [snapshot, hostModels] = await Promise.all([
          engine.getRuntimeSettings(),
          deps.getHostModels ? deps.getHostModels().catch(() => null) : Promise.resolve(null),
        ])
        return ok(res, { ...snapshot, host: deps.hostConfig ?? null, hostModels })
      }

      if (route === '/settings' && method === 'POST') {
        const body = await readJsonBody(req)
        const reset = body['reset'] === true
        const rawValues = body['values']
        if (!reset && (rawValues === null || rawValues === undefined || typeof rawValues !== 'object' || Array.isArray(rawValues))) {
          return fail(res, 400, 'invalid_input', '缺少 values 对象')
        }
        const hostModels = deps.getHostModels ? await deps.getHostModels().catch(() => null) : null
        if (!reset && hostModels !== null && hostModels.availableModels.length > 0) {
          const rawBg = (rawValues as Record<string, unknown>)['backgroundModel']
          if (typeof rawBg === 'string' && rawBg.trim().length > 0) {
            const cleanBg = rawBg.trim()
            if (parseBackgroundModelSpec(cleanBg) !== null) {
              const known = hostModels.availableModels.some((m) => m.id === cleanBg)
              if (!known) {
                return fail(
                  res,
                  400,
                  'invalid_settings',
                  `当前 DSH 模型目录中未找到「${cleanBg}」，请从下拉列表选择或检查 provider/model 拼写`,
                )
              }
            }
          }
        }
        try {
          const snapshot = await engine.updateRuntimeSettings({
            ...(reset ? { reset: true } : { values: rawValues as Record<string, unknown> }),
          })
          return ok(res, { ...snapshot, host: deps.hostConfig ?? null, hostModels })
        } catch (err) {
          if (err instanceof SettingsValidationError) {
            return fail(res, 400, 'invalid_settings', err.message)
          }
          throw err
        }
      }

      if (route === '/recall-preview' && method === 'GET') {
        const q = (url.searchParams.get('query') ?? '').trim()
        const trackRaw = (url.searchParams.get('track') ?? 'work').trim()
        if (trackRaw !== 'work' && trackRaw !== 'companion') {
          return fail(res, 400, 'invalid_input', 'track 必须是 work 或 companion')
        }
        const includeCold = url.searchParams.get('includeCold') === '1' || url.searchParams.get('includeCold') === 'true'
        const preview = await engine.previewRecall({ query: q, track: trackRaw, includeCold })
        return ok(res, preview)
      }

      // ── 5. Dream Layer & Unified Ledger Human Routes ───────────────────────
      if (
        await handleDreamAndLedgerRoutes(
          {
            engine,
            ...(deps.llm === undefined ? {} : { llm: deps.llm }),
            resolveNsId,
            readJsonBody,
            ok,
            fail,
          },
          route,
          method,
          url,
          req,
          res,
        )
      ) {
        return
      }

      return fail(res, 404, 'route_not_found', route)
    } catch (error) {
      return fail(res, 500, 'internal_error', error instanceof Error ? error.message : String(error))
    }
  }
}
