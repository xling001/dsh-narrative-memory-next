/**
 * Dream Layer & Unified Ledger HTTP Sub-Router (`src/adapters/dsh/http-dreams.ts`):
 * Handles human-only `/dreams*` and `/journal` routes (never exposed as model tools).
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  DreamConfirmError,
  DreamRunError,
  dreamRecordFingerprint,
  type DreamRecord,
  type DreamRunRecord,
  type DreamTombstone,
  type LlmClient,
  type MemoryKind,
  type NarrativeEngine,
} from '../../core/index.js'

export interface HttpDreamRouteHelpers {
  readonly engine: NarrativeEngine
  readonly llm?: LlmClient
  readonly resolveNsId: (rawId: string | null) => Promise<string | null>
  readonly readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>
  readonly ok: (res: ServerResponse, value: unknown) => void
  readonly fail: (res: ServerResponse, status: number, error: string, message: string) => void
}

function toPanelDream(dream: DreamRecord) {
  return {
    id: dream.id,
    track: dream.track,
    kind: dream.kind,
    status: dream.status,
    title: dream.title,
    body: dream.body,
    evidenceMemoryIds: dream.evidenceMemoryIds,
    sourceSessionIds: dream.sourceSessionIds,
    dreamRunId: dream.dreamRunId,
    createdAt: dream.createdAt,
    updatedAt: dream.updatedAt,
    fingerprint: dreamRecordFingerprint(dream),
    ...(dream.expiresAt === undefined ? {} : { expiresAt: dream.expiresAt }),
    ...(dream.reviewAfter === undefined ? {} : { reviewAfter: dream.reviewAfter }),
    ...(dream.suggestedAction === undefined ? {} : { suggestedAction: dream.suggestedAction }),
    ...(dream.targetMemoryId === undefined ? {} : { targetMemoryId: dream.targetMemoryId }),
    ...(dream.targetDoc === undefined ? {} : { targetDoc: dream.targetDoc }),
    ...(dream.suggestedText === undefined ? {} : { suggestedText: dream.suggestedText }),
    ...(dream.confirmedTargetId === undefined ? {} : { confirmedTargetId: dream.confirmedTargetId }),
    ...(dream.confirmedAt === undefined ? {} : { confirmedAt: dream.confirmedAt }),
    ...(dream.supersededBy === undefined ? {} : { supersededBy: dream.supersededBy }),
    ...(dream.staleEvidence === true ? { staleEvidence: true } : {}),
    ...(dream.staleReason === undefined ? {} : { staleReason: dream.staleReason }),
  }
}

function toPanelTombstone(tombstone: DreamTombstone) {
  return {
    id: tombstone.id,
    track: tombstone.track,
    kind: tombstone.kind,
    fingerprint: tombstone.fingerprint,
    title: tombstone.title,
    evidenceMemoryIds: tombstone.evidenceMemoryIds,
    sourceSessionIds: tombstone.sourceSessionIds,
    reason: tombstone.reason,
    createdAt: tombstone.createdAt,
  }
}

function toPanelRun(run: DreamRunRecord) {
  return {
    runId: run.runId,
    track: run.track,
    status: run.status,
    startedAt: run.startedAt,
    ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
    ...(run.durationMs === undefined ? {} : { durationMs: run.durationMs }),
    candidateCount: run.candidates.length,
    createdDreamIds: run.createdDreamIds,
    discarded: run.discarded,
    warnings: run.warnings,
    ...(run.model === undefined ? {} : { model: run.model }),
    ...(run.error === undefined ? {} : { error: run.error }),
  }
}

function failDreamConfirmError(
  fail: HttpDreamRouteHelpers['fail'],
  res: ServerResponse,
  err: DreamConfirmError,
  fallbackCode: string,
): void {
  const notFound = err.message.includes('未找到')
  fail(res, notFound ? 404 : 400, notFound ? 'not_found' : fallbackCode, err.message)
}

/** Returns `true` if the route was handled, `false` otherwise. */
export async function handleDreamAndLedgerRoutes(
  helpers: HttpDreamRouteHelpers,
  route: string,
  method: string,
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const { engine, llm, resolveNsId, readJsonBody, ok, fail } = helpers

  if (route === '/dreams' && method === 'GET') {
    const trackRaw = (url.searchParams.get('track') ?? '').trim()
    if (trackRaw.length > 0 && trackRaw !== 'work' && trackRaw !== 'companion') {
      fail(res, 400, 'invalid_input', 'track 必须是 work 或 companion')
      return true
    }
    const trackFilter = trackRaw === 'work' || trackRaw === 'companion' ? trackRaw : undefined
    const [dreamsRes, tombstoneRes, runs] = await Promise.all([
      engine.listDreamCards(trackFilter === undefined ? undefined : { track: trackFilter }),
      engine.listDreamTombstones(trackFilter === undefined ? undefined : { track: trackFilter }),
      engine.dreamStore.listRuns(trackFilter),
    ])
    const lastRun = runs[0]
    ok(res, {
      dreams: dreamsRes.dreams.map(toPanelDream),
      tombstones: tombstoneRes.entries.map(toPanelTombstone),
      lastRun: lastRun === undefined ? null : toPanelRun(lastRun),
      warnings: [...dreamsRes.warnings, ...tombstoneRes.warnings],
    })
    return true
  }

  if (route === '/dreams/run' && method === 'POST') {
    const body = await readJsonBody(req)
    const trackRaw = typeof body['track'] === 'string' ? body['track'].trim() : ''
    if (trackRaw !== 'work' && trackRaw !== 'companion') {
      fail(res, 400, 'invalid_input', 'track 必须是 work 或 companion')
      return true
    }
    if (llm === undefined) {
      fail(res, 503, 'llm_unavailable', '宿主模型不可用，无法做梦')
      return true
    }
    try {
      const result = await engine.runDream({ track: trackRaw, llm })
      ok(res, {
        runId: result.runId,
        track: result.track,
        status: result.status,
        createdDreamIds: result.createdDreamIds,
        discarded: result.discarded,
        warnings: result.warnings,
        run: toPanelRun(result.run),
      })
    } catch (err) {
      if (err instanceof DreamRunError) {
        fail(res, 500, 'dream_run_failed', err.message)
        return true
      }
      throw err
    }
    return true
  }

  if (route === '/dreams/confirm' && method === 'POST') {
    const body = await readJsonBody(req)
    const dreamId = typeof body['dreamId'] === 'string' ? body['dreamId'].trim() : ''
    if (dreamId.length === 0) {
      fail(res, 400, 'invalid_input', '缺少 dreamId')
      return true
    }
    const targetKindRaw = body['targetKind']
    if (targetKindRaw !== undefined && targetKindRaw !== null && typeof targetKindRaw !== 'string') {
      fail(res, 400, 'invalid_input', 'targetKind 不合法')
      return true
    }
    const targetKind =
      typeof targetKindRaw === 'string' && targetKindRaw.trim().length > 0
        ? (targetKindRaw.trim() as MemoryKind)
        : undefined
    const mergeSourcesRaw = body['mergeSources']
    if (mergeSourcesRaw !== undefined && mergeSourcesRaw !== null && typeof mergeSourcesRaw !== 'boolean') {
      fail(res, 400, 'invalid_input', 'mergeSources 必须是布尔值')
      return true
    }
    const mergeSources = typeof mergeSourcesRaw === 'boolean' ? mergeSourcesRaw : undefined
    try {
      const result = await engine.confirmDream({
        dreamId,
        ...(targetKind === undefined ? {} : { targetKind }),
        ...(mergeSources === undefined ? {} : { mergeSources }),
      })
      ok(res, {
        kind: result.kind,
        dream: toPanelDream(result.dream),
        ...(result.createdMemoryId === undefined ? {} : { createdMemoryId: result.createdMemoryId }),
        ...(result.targetMemoryId === undefined ? {} : { targetMemoryId: result.targetMemoryId }),
        ...(result.action === undefined ? {} : { action: result.action }),
        ...(result.mergeSources === undefined ? {} : { mergeSources: result.mergeSources }),
        ...(result.targetDoc === undefined ? {} : { targetDoc: result.targetDoc }),
      })
    } catch (err) {
      if (err instanceof DreamConfirmError) {
        failDreamConfirmError(fail, res, err, 'dream_confirm_failed')
        return true
      }
      throw err
    }
    return true
  }

  if (route === '/dreams/dismiss' && method === 'POST') {
    const body = await readJsonBody(req)
    const dreamId = typeof body['dreamId'] === 'string' ? body['dreamId'].trim() : ''
    if (dreamId.length === 0) {
      fail(res, 400, 'invalid_input', '缺少 dreamId')
      return true
    }
    try {
      const result = await engine.dismissDream(dreamId)
      ok(res, { dream: toPanelDream(result.dream), tombstone: toPanelTombstone(result.tombstone) })
    } catch (err) {
      if (err instanceof DreamConfirmError) {
        failDreamConfirmError(fail, res, err, 'dream_dismiss_failed')
        return true
      }
      throw err
    }
    return true
  }

  if (route === '/dreams/delete' && method === 'POST') {
    const body = await readJsonBody(req)
    const dreamId = typeof body['dreamId'] === 'string' ? body['dreamId'].trim() : ''
    if (dreamId.length === 0) {
      fail(res, 400, 'invalid_input', '缺少 dreamId')
      return true
    }
    try {
      const result = await engine.deleteDream(dreamId)
      ok(res, { deleted: true, ...result })
    } catch (err) {
      if (err instanceof DreamConfirmError) {
        failDreamConfirmError(fail, res, err, 'dream_delete_failed')
        return true
      }
      throw err
    }
    return true
  }

  if (route === '/dreams/tombstone/remove' && method === 'POST') {
    const body = await readJsonBody(req)
    const fromPrimary = typeof body['tombstoneId'] === 'string' ? body['tombstoneId'].trim() : ''
    const fromAlias = typeof body['id'] === 'string' ? body['id'].trim() : ''
    const tombstoneId = fromPrimary.length > 0 ? fromPrimary : fromAlias
    if (tombstoneId.length === 0) {
      fail(res, 400, 'invalid_input', '缺少 tombstoneId')
      return true
    }
    try {
      const removed = await engine.removeDreamTombstone(tombstoneId)
      if (removed === null) {
        fail(res, 404, 'not_found', `未找到墓碑：${tombstoneId}`)
        return true
      }
      ok(res, { removed: true, tombstone: toPanelTombstone(removed) })
    } catch (err) {
      if (err instanceof DreamConfirmError) {
        fail(res, 400, 'dream_tombstone_failed', err.message)
        return true
      }
      throw err
    }
    return true
  }

  if (route === '/dreams/echo' && method === 'GET') {
    const rawId = url.searchParams.get('sessionId') ?? url.searchParams.get('hostId')
    const nsId = await resolveNsId(rawId)
    if (nsId === null) {
      fail(res, 404, 'not_found', `未找到会话映射：${rawId ?? ''}`)
      return true
    }
    const echoes = await engine.getDreamEcho(nsId)
    ok(res, { sessionId: nsId, echoes })
    return true
  }

  if (route === '/journal' && method === 'GET') {
    const DEFAULT_LEDGER_LIMIT = 100
    const MAX_LEDGER_LIMIT = 500
    const limitRaw = url.searchParams.get('limit')
    let limit = DEFAULT_LEDGER_LIMIT
    if (limitRaw !== null && limitRaw.trim().length > 0) {
      if (!/^\d+$/.test(limitRaw.trim())) {
        fail(res, 400, 'invalid_input', 'limit 必须是正整数')
        return true
      }
      const parsed = Number(limitRaw.trim())
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        fail(res, 400, 'invalid_input', 'limit 必须是正整数')
        return true
      }
      limit = Math.min(parsed, MAX_LEDGER_LIMIT)
    }
    const entries = await engine.listLedgerEntries({ limit })
    ok(res, { entries, limit })
    return true
  }

  return false
}
