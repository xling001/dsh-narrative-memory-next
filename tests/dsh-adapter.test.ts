/**
 * DSH Thin Adapter & HTTP API Test Suite (`tests/dsh-adapter.test.ts`):
 *  - Verifies tool description budget <= 320 tokens & DSH `output: { schema, render }`.
 *  - Verifies interweaving `reply_note` & open-note tool-tail reminders.
 *  - Verifies HTTP endpoints: session-page, notes, workspace-sessions, memory-neighborhood,
 *    style corruption 409 lock, and irreversible seal shortId confirmation.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDshLlmAdapter, probeHostModelCatalog } from '../src/adapters/dsh/llm.js'
import {
  apply,
  createDshToolHandlers,
  createNarrativeHttpHandler,
  DEFAULT_NARRATIVE_STYLE,
  DSH_TOOL_SPECS,
  isIdleDigestEligible,
  isSubagentHostSession,
  MAX_COMBINED_TOOL_DESCRIPTION_TOKENS,
  measureToolDescriptionTokens,
  NARRATIVE_API_PREFIX,
  NarrativeEngine,
  throttleReasoningControls,
  type CordisLike,
} from '../src/index.js'

interface MockResponse {
  status: number
  headers: Record<string, string>
  buffer: Buffer
  body: string
  json: () => Record<string, unknown>
}

async function invokeRoute(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  path: string,
  payload?: unknown,
): Promise<MockResponse> {
  const raw = payload === undefined ? '' : JSON.stringify(payload)
  const req = Readable.from(raw.length > 0 ? [Buffer.from(raw, 'utf8')] : []) as unknown as IncomingMessage
  req.method = method
  req.url = `${NARRATIVE_API_PREFIX}${path}`

  let status = 200
  let headers: Record<string, string> = {}
  const chunks: Buffer[] = []
  const res = {
    writeHead(code: number, hdrs?: Record<string, string>) {
      status = code
      if (hdrs !== undefined) headers = hdrs
      return this
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'))
      }
    },
  } as unknown as ServerResponse

  await handler(req, res)
  const buffer = Buffer.concat(chunks)
  const body = buffer.toString('utf8')
  return { status, headers, buffer, body, json: () => JSON.parse(body) as Record<string, unknown> }
}

describe('DSH Thin Adapter (src/adapters/dsh/)', () => {
  let tmpDir: string
  let engine: NarrativeEngine

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-adapter-'))
    engine = new NarrativeEngine({ vaultPath: tmpDir })
    await engine.ensureInitialized()
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('keeps 5 tool descriptions <= 320 tokens and includes DSH output schema+render', () => {
    expect(DSH_TOOL_SPECS).toHaveLength(5)
    expect(measureToolDescriptionTokens()).toBeLessThanOrEqual(MAX_COMBINED_TOOL_DESCRIPTION_TOKENS)
    for (const spec of DSH_TOOL_SPECS) {
      expect(spec.output.schema).toBeTruthy()
      expect(typeof spec.output.render).toBe('function')
      expect(spec.output.render({}, { message: 'ok' })[0]?.type).toBe('text')
    }
  })

  it('throttles only existing reasoning fields without inventing unsupported keys', () => {
    expect(throttleReasoningControls({ temperature: 0.7 })).toEqual({ temperature: 0.7 })
    expect(throttleReasoningControls({ reasoningEffort: 'high', thinkingBudget: 8192 })).toEqual({
      reasoningEffort: 'low',
      thinkingBudget: 1024,
    })
  })

  it('surfaces open user notes at tool tail and allows direct reply_note write-back', async () => {
    const folio = await engine.folioStore.createSession({
      title: '工具交织测试',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    await engine.folioStore.appendNote(folio.meta.id, { text: '记得检查浅色主题对比度', target: 'theme.ts' })

    const tools = createDshToolHandlers({ engine })
    const first = await tools.narrative_page_update(
      { sessionId: folio.meta.id, turn: 1, preset: 'engineering' },
      { now: '我正在检查主题配色。' },
    )
    expect(first.message).toContain('页边交织')
    expect(first.message).toContain('记得检查浅色主题对比度')

    const replied = await tools.memory_recall(
      { sessionId: folio.meta.id, turn: 2, preset: 'engineering' },
      { reply_note: { index: 0, reply: '已复核，浅色下改用深鸢尾紫 #6E5D96。' } },
    )
    expect(replied.text).toContain('已向批注 [0] 写入回执')
    expect(replied.text).not.toContain('未回批注')

    const notesAfter = await engine.folioStore.readNotes(folio.meta.id)
    expect(notesAfter[0]?.replies).toEqual(['已复核，浅色下改用深鸢尾紫 #6E5D96。'])

    // memory_verdict: verbal supersede & revisit with strict track isolation + cross-session guard
    const sameSessionMem = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '本场刚记下的手记',
      body: '本场刚记下的一句话。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
    })
    const sameSessionRev = await tools.memory_verdict(
      { sessionId: folio.meta.id, turn: 2, preset: 'companion' },
      { memory_id: sameSessionMem.id, action: 'revisit', text: '后来再看，本场不能自己回望自己。' },
    )
    expect(sameSessionRev.ok).toBe(false)

    const compMem = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '陪伴手记',
      body: '一条陪伴轨手记。',
      provenance: 'derived',
      originSessionId: 'ns-20261210-old123',
    })
    const blocked = await tools.memory_verdict(
      { sessionId: folio.meta.id, turn: 2, preset: 'engineering' },
      { memory_id: compMem.id, action: 'supersede', reason: '越轨尝试' },
    )
    expect(blocked.ok).toBe(false)

    const revOk = await tools.memory_verdict(
      { sessionId: folio.meta.id, turn: 2, preset: 'companion' },
      { memory_id: compMem.id, action: 'revisit', text: '后来再看，那天其实只是累了。' },
    )
    expect(revOk.ok).toBe(true)
    const supOk = await tools.memory_verdict(
      { sessionId: folio.meta.id, turn: 2, preset: 'companion' },
      { memory_id: compMem.id, action: 'supersede', reason: '用户口头确认这条记错了' },
    )
    expect(supOk.ok).toBe(true)
    expect((await engine.memoryStore.getMemory(compMem.id))?.status).toBe('superseded')
  })

  it('serves all HTTP routes including workspace-sessions, neighborhood, style corruption 409 lock, and seal confirmation', async () => {
    const folio = await engine.folioStore.createSession({
      title: '花园面板验证',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    const m1 = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '旧方案',
      body: '旧方案正文',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '新方案',
      body: '原以为旧方案可行，后来改为新方案。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
      supersedes: [m1.id],
    })

    const handler = createNarrativeHttpHandler({
      engine,
      resolveSessionId: (id) => (id === 'host-1' ? folio.meta.id : null),
    })

    // 1. Workspace sessions list
    const wsSess = await invokeRoute(handler, 'GET', '/workspace-sessions?slug=dshproject')
    expect(wsSess.status).toBe(200)
    const wsVal = wsSess.json()['value'] as { sessions: { id: string }[] }
    expect(wsVal.sessions.map((s) => s.id)).toContain(folio.meta.id)

    // 2. 1-hop neighborhood graph
    const hood = await invokeRoute(handler, 'GET', `/memory-neighborhood?id=${encodeURIComponent(m2.id)}`)
    expect(hood.status).toBe(200)
    const hoodVal = hood.json()['value'] as { edges: { relation: string; targetId: string }[] }
    expect(hoodVal.edges.some((e) => e.relation === 'supersedes' && e.targetId === m1.id)).toBe(true)

    // 3. Style corruption lock (409) & backup-and-reset recovery
    await writeFile(engine.paths.styleFile(), '{ bad json', 'utf8')
    const styleGet = await invokeRoute(handler, 'GET', '/style')
    expect((styleGet.json()['value'] as { source: string }).source).toBe('corrupted')

    const styleBlocked = await invokeRoute(handler, 'POST', '/style', { style: DEFAULT_NARRATIVE_STYLE })
    expect(styleBlocked.status).toBe(409)

    const styleReset = await invokeRoute(handler, 'POST', '/style', {
      style: { ...DEFAULT_NARRATIVE_STYLE, userReferenceLabel: '小岚' },
      backupAndResetCorrupted: true,
    })
    expect(styleReset.status).toBe(200)

    // 4. Horizon snapshot returns parsed standing & season prose (no YAML noise)
    await engine.livingDocs.writeHorizon({ actor: 'human', standing: '第一版底盘', reason: 'v1' })
    await engine.livingDocs.writeHorizon({ actor: 'human', standing: '第二版底盘', reason: 'v2' })
    const hList = await invokeRoute(handler, 'GET', '/horizon')
    const hListVal = hList.json()['value'] as { snapshots: string[] }
    const snapName = hListVal.snapshots[0]!
    const hSnap = await invokeRoute(handler, 'GET', `/horizon-snapshot?name=${encodeURIComponent(snapName)}`)
    expect(hSnap.status).toBe(200)
    expect((hSnap.json()['value'] as { standing: string }).standing).toBe('第一版底盘')

    // 5. /memory-delete blocks active and permanently removes superseded
    const delActive = await invokeRoute(handler, 'POST', '/memory-delete', { id: m2.id })
    expect(delActive.status).toBe(400)
    const delSup = await invokeRoute(handler, 'POST', '/memory-delete', { id: m1.id })
    expect(delSup.status).toBe(200)
    expect(await engine.memoryStore.getMemory(m1.id)).toBeNull()

    // 6. Irreversible seal requires exact 6-char shortId
    const badSeal = await invokeRoute(handler, 'POST', '/seal', { hostId: 'host-1', confirmShortId: 'wrong' })
    expect(badSeal.status).toBe(400)

    const goodSeal = await invokeRoute(handler, 'POST', '/seal', {
      hostId: 'host-1',
      confirmShortId: folio.meta.shortId,
      reason: '测试封存',
    })
    expect(goodSeal.status).toBe(200)
    expect((await engine.folioStore.readFolio(folio.meta.id))?.meta.status).toBe('sealed')
  })

  it('serves runtime settings with validation, source labels, atomic save and reset', async () => {
    const handler = createNarrativeHttpHandler({
      engine,
      hostConfig: {
        vaultPath: engine.paths.root,
        enablePromptSection: true,
        enableTools: true,
        enableTurnCapture: true,
        companionPresets: ['companion-preset'],
        companionWorkspaces: ['dshCompanion'],
      },
      resolveSessionId: () => null,
    })

    const initial = await invokeRoute(handler, 'GET', '/settings')
    expect(initial.status).toBe(200)
    const initialValue = initial.json()['value'] as {
      effective: Record<string, number | boolean>
      sources: Record<string, string>
      definitions: { key: string }[]
      host: { vaultPath: string; companionPresets: string[] }
    }
    expect(initialValue.effective['standingBudgetTokens']).toBe(2000)
    expect(initialValue.sources['standingBudgetTokens']).toBe('default')
    expect(initialValue.host.vaultPath).toBe(engine.paths.root)
    expect(initialValue.host.companionPresets).toEqual(['companion-preset'])
    expect(initialValue.definitions.map((d) => d.key)).toContain('recallBudgetTokens')

    const bad = await invokeRoute(handler, 'POST', '/settings', {
      values: { standingBudgetTokens: 99999 },
    })
    expect(bad.status).toBe(400)
    expect(bad.json()['error']).toBe('invalid_settings')
    await expect(readFile(engine.paths.settingsFile(), 'utf8')).rejects.toThrow()

    const unknown = await invokeRoute(handler, 'POST', '/settings', { values: { nope: 1 } })
    expect(unknown.status).toBe(400)
    expect(unknown.json()['error']).toBe('invalid_settings')

    const good = await invokeRoute(handler, 'POST', '/settings', {
      values: { standingBudgetTokens: 1600, workRecallIncludeCompanion: true },
    })
    expect(good.status).toBe(200)
    const goodValue = good.json()['value'] as {
      effective: Record<string, number | boolean>
      sources: Record<string, string>
    }
    expect(goodValue.effective['standingBudgetTokens']).toBe(1600)
    expect(goodValue.effective['workRecallIncludeCompanion']).toBe(true)
    expect(goodValue.sources['standingBudgetTokens']).toBe('file')
    expect(goodValue.sources['recallBudgetTokens']).toBe('default')
    expect(await readFile(engine.paths.settingsFile(), 'utf8')).toContain('1600')

    const reset = await invokeRoute(handler, 'POST', '/settings', { reset: true })
    expect(reset.status).toBe(200)
    const resetValue = reset.json()['value'] as {
      effective: Record<string, number | boolean>
      sources: Record<string, string>
    }
    expect(resetValue.effective['standingBudgetTokens']).toBe(2000)
    expect(resetValue.sources['standingBudgetTokens']).toBe('default')
  })

  it('serves the unified journal ledger newest-first with limit validation and no seal entries', async () => {
    const handler = createNarrativeHttpHandler({ engine, resolveSessionId: () => null })
    await engine.livingDocs.appendJournal({
      target: 'us',
      targetId: 'us',
      actor: 'human',
      reason: '旧行',
      diffSummary: '旧摘要',
      now: new Date('2026-12-01T00:00:00.000Z'),
    })
    await engine.livingDocs.appendJournal({
      target: 'dream',
      targetId: 'dr-1',
      actor: 'model',
      reason: '梦行',
      diffSummary: '梦摘要',
      runType: 'dream',
      event: 'dream.run',
      track: 'work',
      meta: { produced: 1 },
      now: new Date('2026-12-02T00:00:00.000Z'),
    })
    await engine.livingDocs.appendJournal({
      target: 'seal',
      targetId: 'ns-20261201-aaaaaa',
      actor: 'human',
      reason: '封存',
      diffSummary: '封存摘要',
      now: new Date('2026-12-03T00:00:00.000Z'),
    })

    const res = await invokeRoute(handler, 'GET', '/journal?limit=5')
    expect(res.status).toBe(200)
    const value = res.json()['value'] as {
      entries: { target: string; event?: string }[]
      limit: number
    }
    expect(value.limit).toBe(5)
    expect(value.entries.map((entry) => entry.target)).toEqual(['dream', 'us'])
    expect(value.entries.some((entry) => entry.target === 'seal')).toBe(false)

    const limited = await invokeRoute(handler, 'GET', '/journal?limit=1')
    expect(limited.status).toBe(200)
    expect((limited.json()['value'] as { entries: unknown[] }).entries).toHaveLength(1)

    const defaulted = await invokeRoute(handler, 'GET', '/journal')
    expect(defaulted.status).toBe(200)
    expect((defaulted.json()['value'] as { limit: number }).limit).toBe(100)

    const bad = await invokeRoute(handler, 'GET', '/journal?limit=abc')
    expect(bad.status).toBe(400)
    expect(bad.json()['error']).toBe('invalid_input')
    const zero = await invokeRoute(handler, 'GET', '/journal?limit=0')
    expect(zero.status).toBe(400)
  })

  it('serves dream HTTP routes: board, manual run, confirm, dismiss, tombstone remove and echo', async () => {
    const s1 = await engine.folioStore.createSession({
      title: '梦工作场一',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'dream1',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const s2 = await engine.folioStore.createSession({
      title: '梦工作场二',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'dream2',
      date: new Date('2026-12-02T04:00:00.000Z'),
    })
    const m1 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '梦候选一',
      body: '这是用于梦路由测试的第一条手记正文。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      tones: ['镜面', '缓行'],
      shortId: 'dm0001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '梦候选二',
      body: '这是用于梦路由测试的第二条手记正文。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      tones: ['镜面', '缓行'],
      shortId: 'dm0002',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m3 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '梦候选三',
      body: '这是用于梦路由测试的第三条手记正文。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws',
      tones: ['镜面', '缓行'],
      shortId: 'dm0003',
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    const futureExpiry = new Date(Date.now() + 5 * 86_400_000).toISOString()
    const threadCard = {
      kind: 'thread',
      title: '梦路由固化线索',
      body: '她总先把边界写清，再动手改最小的一处，这是从两场会话里看到的节奏。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
    }
    const doubtCard = {
      kind: 'doubt',
      title: '梦路由复审旧记忆',
      body: '这条旧记忆值得独立审校一次，看看是否仍然成立。',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [s2.meta.id],
      suggestedAction: 'archive',
      targetMemoryId: m3.id,
    }
    const goodLlm = {
      async completeText() {
        return {
          provider: 'fake',
          model: 'dream-http',
          text: JSON.stringify({ dreams: [threadCard, doubtCard] }),
        }
      },
    }
    const handler = createNarrativeHttpHandler({
      engine,
      llm: goodLlm,
      resolveSessionId: (id) => (id === 'host-s1' ? s1.meta.id : null),
    })

    // No LLM configured => clear 503
    const noLlmHandler = createNarrativeHttpHandler({ engine, resolveSessionId: () => null })
    const noLlm = await invokeRoute(noLlmHandler, 'POST', '/dreams/run', { track: 'work' })
    expect(noLlm.status).toBe(503)
    expect(noLlm.json()['error']).toBe('llm_unavailable')

    // Invalid input validation
    expect((await invokeRoute(handler, 'POST', '/dreams/run', { track: 'nope' })).status).toBe(400)
    expect((await invokeRoute(handler, 'GET', '/dreams?track=nope')).status).toBe(400)
    expect((await invokeRoute(handler, 'POST', '/dreams/confirm', {})).status).toBe(400)
    expect(
      (await invokeRoute(handler, 'POST', '/dreams/confirm', { dreamId: 'x', mergeSources: 'no' })).status,
    ).toBe(400)
    expect((await invokeRoute(handler, 'POST', '/dreams/dismiss', {})).status).toBe(400)
    expect((await invokeRoute(handler, 'POST', '/dreams/delete', {})).status).toBe(400)
    expect((await invokeRoute(handler, 'POST', '/dreams/tombstone/remove', {})).status).toBe(400)

    // Empty board
    const emptyBoard = await invokeRoute(handler, 'GET', '/dreams?track=work')
    expect(emptyBoard.status).toBe(200)
    expect(emptyBoard.json()['value']).toEqual({
      dreams: [],
      tombstones: [],
      lastRun: null,
      warnings: [],
    })

    // Bad JSON => 500 dream_run_failed
    const badLlmHandler = createNarrativeHttpHandler({
      engine,
      llm: {
        async completeText() {
          return { text: 'not json at all' }
        },
      },
      resolveSessionId: () => null,
    })
    const badRun = await invokeRoute(badLlmHandler, 'POST', '/dreams/run', { track: 'work' })
    expect(badRun.status).toBe(500)
    expect(badRun.json()['error']).toBe('dream_run_failed')

    // Manual run => completed with two created cards
    const runRes = await invokeRoute(handler, 'POST', '/dreams/run', { track: 'work' })
    expect(runRes.status).toBe(200)
    const runValue = runRes.json()['value'] as {
      runId: string
      status: string
      createdDreamIds: string[]
      run: { status: string; model?: string; candidateCount: number }
    }
    expect(runValue.status).toBe('completed')
    expect(runValue.createdDreamIds).toHaveLength(2)
    expect(runValue.run.status).toBe('completed')
    expect(runValue.run.model).toBe('fake/dream-http')
    expect(runValue.run.candidateCount).toBeGreaterThan(0)

    // Board shows the cards + lastRun, track filter works
    const board = await invokeRoute(handler, 'GET', '/dreams?track=work')
    const boardValue = board.json()['value'] as {
      dreams: { id: string; kind: string; status: string }[]
      tombstones: unknown[]
      lastRun: { runId: string }
      warnings: unknown[]
    }
    expect(boardValue.dreams).toHaveLength(2)
    expect(boardValue.lastRun.runId).toBe(runValue.runId)
    expect(boardValue.tombstones).toEqual([])
    expect(boardValue.warnings).toEqual([])
    const compBoard = await invokeRoute(handler, 'GET', '/dreams?track=companion')
    expect((compBoard.json()['value'] as { dreams: unknown[] }).dreams).toEqual([])
    const threadDream = boardValue.dreams.find((dream) => dream.kind === 'thread')!
    const doubtDream = boardValue.dreams.find((dream) => dream.kind === 'doubt')!

    // Echo and session-page dreamEcho include active same-track card for s1
    const echoRes = await invokeRoute(handler, 'GET', `/dreams/echo?sessionId=${s1.meta.id}`)
    expect(echoRes.status).toBe(200)
    const echoValue = echoRes.json()['value'] as {
      sessionId: string
      echoes: { id: string; title: string; confidenceHash: string; sourceMemoryIds: string[] }[]
    }
    expect(echoValue.sessionId).toBe(s1.meta.id)
    const echoThread = echoValue.echoes.find((item) => item.id === threadDream.id)
    expect(echoThread?.title).toBe('梦路由固化线索')
    expect(echoThread?.sourceMemoryIds).toEqual([m1.id, m2.id])
    expect(echoThread?.confidenceHash).toMatch(/^sha256:/)
    expect(echoValue.echoes.some((item) => item.id === doubtDream.id)).toBe(false)
    expect((await invokeRoute(handler, 'GET', '/dreams/echo?sessionId=missing')).status).toBe(404)

    const sessionPage = await invokeRoute(handler, 'GET', '/session-page?hostId=host-s1')
    expect(sessionPage.status).toBe(200)
    expect(
      (sessionPage.json()['value'] as { dreamEcho: { id: string }[] }).dreamEcho.some(
        (item) => item.id === threadDream.id,
      ),
    ).toBe(true)

    // Confirm thread via HTTP => L1 habit created, sources digested
    const confirmRes = await invokeRoute(handler, 'POST', '/dreams/confirm', {
      dreamId: threadDream.id,
    })
    expect(confirmRes.status).toBe(200)
    const confirmValue = confirmRes.json()['value'] as {
      kind: string
      createdMemoryId?: string
      dream: { status: string }
    }
    expect(confirmValue.kind).toBe('thread')
    expect(confirmValue.dream.status).toBe('confirmed')
    const created = await engine.memoryStore.getMemory(confirmValue.createdMemoryId!)
    expect(created?.kind).toBe('habit')
    expect((await engine.memoryStore.getMemory(m1.id))?.status).toBe('digested')
    expect((await engine.memoryStore.getMemory(m2.id))?.status).toBe('digested')

    // Re-confirm => 400, missing dream => 404
    expect(
      (await invokeRoute(handler, 'POST', '/dreams/confirm', { dreamId: threadDream.id })).status,
    ).toBe(400)
    const missingConfirm = await invokeRoute(handler, 'POST', '/dreams/confirm', {
      dreamId: 'dr-20261216-missing',
    })
    expect(missingConfirm.status).toBe(404)
    expect(missingConfirm.json()['error']).toBe('not_found')

    // Echo after confirm excludes the now-confirmed card
    const echoAfter = await invokeRoute(handler, 'GET', `/dreams/echo?sessionId=${s1.meta.id}`)
    expect((echoAfter.json()['value'] as { echoes: unknown[] }).echoes).toEqual([])

    // Drift has no confirm entry; dismiss writes a tombstone
    const drift = await engine.dreamStore.createDream({
      kind: 'drift',
      track: 'work',
      title: '梦路由漂流梦',
      body: '这条漂流梦记只能驳回或等待到期。',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [s2.meta.id],
      expiresAt: futureExpiry,
      dreamRunId: 'run-20261216-http01',
      shortId: 'drx001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const driftConfirm = await invokeRoute(handler, 'POST', '/dreams/confirm', {
      dreamId: drift.id,
    })
    expect(driftConfirm.status).toBe(400)
    expect((driftConfirm.json() as { message: string }).message).toContain('没有固化入口')
    const dismissDrift = await invokeRoute(handler, 'POST', '/dreams/dismiss', { dreamId: drift.id })
    expect(dismissDrift.status).toBe(200)
    const dismissDriftValue = dismissDrift.json()['value'] as {
      dream: { status: string }
      tombstone: { id: string; kind: string }
    }
    expect(dismissDriftValue.dream.status).toBe('dismissed')
    expect(dismissDriftValue.tombstone.kind).toBe('drift')

    // Dismiss doubt => second tombstone
    const dismissDoubt = await invokeRoute(handler, 'POST', '/dreams/dismiss', {
      dreamId: doubtDream.id,
    })
    expect(dismissDoubt.status).toBe(200)
    const dismissDoubtValue = dismissDoubt.json()['value'] as { tombstone: { id: string; kind: string } }
    expect(dismissDoubtValue.tombstone.kind).toBe('doubt')
    const boardAfterDismiss = await invokeRoute(handler, 'GET', '/dreams?track=work')
    expect((boardAfterDismiss.json()['value'] as { tombstones: unknown[] }).tombstones).toHaveLength(2)

    // Remove tombstone + missing handling
    const removeRes = await invokeRoute(handler, 'POST', '/dreams/tombstone/remove', {
      tombstoneId: dismissDriftValue.tombstone.id,
    })
    expect(removeRes.status).toBe(200)
    expect((removeRes.json()['value'] as { removed: boolean }).removed).toBe(true)
    const boardAfterRemove = await invokeRoute(handler, 'GET', '/dreams?track=work')
    expect((boardAfterRemove.json()['value'] as { tombstones: unknown[] }).tombstones).toHaveLength(1)
    expect(
      (await invokeRoute(handler, 'POST', '/dreams/tombstone/remove', { tombstoneId: 'tb-missing' }))
        .status,
    ).toBe(404)

    // Delete an unconfirmed dream file: file is gone, other cards and tombstones stay; confirmed cards are protected.
    const deleteDrift = await invokeRoute(handler, 'POST', '/dreams/delete', { dreamId: drift.id })
    expect(deleteDrift.status).toBe(200)
    expect(deleteDrift.json()['value']).toMatchObject({
      deleted: true,
      dreamId: drift.id,
      kind: 'drift',
      previousStatus: 'dismissed',
    })
    expect(await engine.dreamStore.getDream(drift.id)).toBeNull()
    expect((await invokeRoute(handler, 'POST', '/dreams/delete', { dreamId: threadDream.id })).status).toBe(400)
    expect(
      (await invokeRoute(handler, 'POST', '/dreams/delete', { dreamId: 'dr-20261216-missing' })).status,
    ).toBe(404)
    const boardAfterDelete = await invokeRoute(handler, 'GET', '/dreams?track=work')
    const afterDeleteValue = boardAfterDelete.json()['value'] as {
      dreams: { id: string }[]
      tombstones: unknown[]
    }
    expect(afterDeleteValue.dreams.some((item) => item.id === drift.id)).toBe(false)
    expect(afterDeleteValue.tombstones).toHaveLength(1)

    // Sealed source session hides echo for active cards (both current and cross-source)
    const sealedSource = await engine.folioStore.createSession({
      title: '将被封存的梦来源',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'dream3',
      date: new Date('2026-12-03T04:00:00.000Z'),
    })
    const crossSourceDream = await engine.dreamStore.createDream({
      kind: 'drift',
      track: 'work',
      title: '引用封存来源的漂流梦',
      body: '这张梦记的一个来源会话将要被封存，余响应实时隐藏。',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [s1.meta.id, sealedSource.meta.id],
      expiresAt: futureExpiry,
      dreamRunId: 'run-20261216-http01',
      shortId: 'drx002',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const echoBeforeSeal = await invokeRoute(handler, 'GET', `/dreams/echo?sessionId=${s1.meta.id}`)
    expect(
      (echoBeforeSeal.json()['value'] as { echoes: { id: string }[] }).echoes.some(
        (item) => item.id === crossSourceDream.id,
      ),
    ).toBe(true)
    const boardBeforeSeal = await invokeRoute(handler, 'GET', '/dreams?track=work')
    expect(
      (boardBeforeSeal.json()['value'] as { dreams: { id: string }[] }).dreams.some(
        (item) => item.id === crossSourceDream.id,
      ),
    ).toBe(true)
    const sealedTombstone = await engine.dreamStore.addTombstone({
      kind: 'thread',
      track: 'work',
      title: '引用封存来源的墓碑',
      evidenceMemoryIds: [m3.id],
      sourceSessionIds: [sealedSource.meta.id],
      reason: '封存测试墓碑',
      now: new Date('2026-12-16T05:00:00.000Z'),
    })
    const boardBeforeSealTombstone = await invokeRoute(handler, 'GET', '/dreams?track=work')
    expect(
      (boardBeforeSealTombstone.json()['value'] as { tombstones: { id: string }[] }).tombstones.some(
        (item) => item.id === sealedTombstone.id,
      ),
    ).toBe(true)
    await engine.sealSession(sealedSource.meta.id, '封存测试')
    const echoAfterSeal = await invokeRoute(handler, 'GET', `/dreams/echo?sessionId=${s1.meta.id}`)
    expect(
      (echoAfterSeal.json()['value'] as { echoes: { id: string }[] }).echoes.some(
        (item) => item.id === crossSourceDream.id,
      ),
    ).toBe(false)
    const boardAfterSeal = await invokeRoute(handler, 'GET', '/dreams?track=work')
    expect(
      (boardAfterSeal.json()['value'] as { dreams: { id: string }[] }).dreams.some(
        (item) => item.id === crossSourceDream.id,
      ),
    ).toBe(false)
    expect(
      (boardAfterSeal.json()['value'] as { tombstones: { id: string }[] }).tombstones.some(
        (item) => item.id === sealedTombstone.id,
      ),
    ).toBe(false)
    const sealedEcho = await invokeRoute(
      handler,
      'GET',
      `/dreams/echo?sessionId=${sealedSource.meta.id}`,
    )
    expect((sealedEcho.json()['value'] as { echoes: unknown[] }).echoes).toEqual([])
  })

  it('routes thread insight-only confirm and revision confirm through HTTP', async () => {
    const s1 = await engine.folioStore.createSession({
      title: '工作场一',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'v36a01',
      date: new Date('2026-12-16T04:00:00.000Z'),
    })
    const s2 = await engine.folioStore.createSession({
      title: '工作场二',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'v36a02',
      date: new Date('2026-12-17T04:00:00.000Z'),
    })
    const m1 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '手记一',
      body: '第一条手记，记录先定边界再动手的节奏。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'v36m01',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '手记二',
      body: '第二条手记，记录同一节奏在另一场里的出现。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws',
      shortId: 'v36m02',
      now: new Date('2026-12-17T04:00:00.000Z'),
    })
    const thread = await engine.dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '先定边界再动手',
      body: '两场工作里她都先把边界写清，再动手改最小的一处。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261221-v36a1',
      shortId: 'v36t01',
      now: new Date('2026-12-20T04:00:00.000Z'),
    })
    await engine.livingDocs.writePortrait({
      actor: 'human',
      body: '旧画像：她喜欢先把边界说清楚。',
      reason: '测试初始化 Portrait',
      now: new Date('2026-12-20T04:00:00.000Z'),
    })
    const revision = await engine.dreamStore.createDream({
      kind: 'revision',
      track: 'work',
      title: '画像补充验证节奏',
      body: '两条手记都显示她定清边界后会先做最小验证。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      targetDoc: 'portrait',
      suggestedText: '她习惯先定清边界，再动手做最小验证，并会把未定项说明白。',
      dreamRunId: 'run-20261221-v36a1',
      shortId: 'v36r01',
      now: new Date('2026-12-20T04:00:00.000Z'),
    })
    const handler = createNarrativeHttpHandler({ engine, resolveSessionId: () => null })

    const threadRes = await invokeRoute(handler, 'POST', '/dreams/confirm', {
      dreamId: thread.id,
      mergeSources: false,
    })
    expect(threadRes.status).toBe(200)
    expect(threadRes.json()['value']).toMatchObject({ kind: 'thread', mergeSources: false })
    expect((await engine.memoryStore.getMemory(m1.id))?.status).toBe('active')
    expect((await engine.memoryStore.getMemory(m2.id))?.status).toBe('active')

    const revisionRes = await invokeRoute(handler, 'POST', '/dreams/confirm', {
      dreamId: revision.id,
    })
    expect(revisionRes.status).toBe(200)
    expect(revisionRes.json()['value']).toMatchObject({ kind: 'revision', targetDoc: 'portrait' })
    expect((await engine.livingDocs.readPortrait())?.body).toBe(
      '她习惯先定清边界，再动手做最小验证，并会把未定项说明白。',
    )
    expect((await engine.dreamStore.getDream(revision.id))?.status).toBe('confirmed')
  })

  it('registers cleanly on Cordis via ctx.inject, reads AssembleContext.scope, and sealing A never wipes B', async () => {
    let registeredPrefix = ''
    let registeredTools = 0
    let registeredSection = false
    let capturedHttpHandler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null
    const webServer = {
      tag: 'ok',
      register(
        this: { tag: string },
        spec: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> },
      ) {
        if (this.tag !== 'ok') throw new Error('lost this')
        registeredPrefix = spec.path
        capturedHttpHandler = spec.handler
      },
    }
    const services: Record<string, unknown> = {
      webServer,
      systemPrompt: {
        section() {
          registeredSection = true
        },
      },
      tools: {
        register() {
          registeredTools += 1
        },
      },
    }
    const ctx: CordisLike = {
      get: (k) => services[k],
      on: () => undefined,
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx),
    }

    const rt = apply(ctx, { vaultPath: tmpDir })
    const nsA = await rt.ensureMappedSession({ id: 'session-abc', title: 'Cordis 启动测试 A' })
    const nsB = await rt.ensureMappedSession({ id: 'session-def', title: 'Cordis 启动测试 B' })
    expect(nsA).toMatch(/^ns-\d{8}-[a-z0-9]+$/)
    expect(nsB).toMatch(/^ns-\d{8}-[a-z0-9]+$/)
    expect(registeredPrefix).toBe(NARRATIVE_API_PREFIX)
    expect(registeredTools).toBe(5)
    expect(registeredSection).toBe(true)

    // P0-1: Simulate DSH restart & real host AssembleContext = { scope: { sessionId }, signal }
    let sectionTextFn: ((context?: unknown) => string) | null = null
    let httpHandler2: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null
    const webServer2 = {
      tag: 'ok',
      register(
        this: { tag: string },
        spec: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> },
      ) {
        if (this.tag !== 'ok') throw new Error('lost this')
        httpHandler2 = spec.handler
      },
    }
    const services2: Record<string, unknown> = {
      webServer: webServer2,
      systemPrompt: {
        section(spec: { text: (context?: unknown) => string }) {
          sectionTextFn = spec.text
        },
      },
      tools: { register() {} },
    }
    const ctx2: CordisLike = {
      get: (k) => services2[k],
      on: () => undefined,
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx2),
    }
    const rt2 = apply(ctx2, { vaultPath: tmpDir })
    await rt2.ready
    expect(sectionTextFn).not.toBeNull()
    const firstTurnViaScope = sectionTextFn!({
      scope: { sessionId: 'session-abc' },
      signal: new AbortController().signal,
    })
    expect(firstTurnViaScope).toContain('【记忆使用说明（服从当前预设）】')

    // P0-2: Sealing session A only evicts A's standing text; session B stays intact!
    const folioA = (await rt2.engine.folioStore.readFolio(nsA))!
    expect(httpHandler2 ?? capturedHttpHandler).not.toBeNull()
    const sealRes = await invokeRoute(httpHandler2!, 'POST', '/seal', {
      hostId: 'session-abc',
      confirmShortId: folioA.meta.shortId,
      reason: '只封存 A',
    })
    expect(sealRes.status).toBe(200)
    expect(sectionTextFn!({ scope: { sessionId: 'session-abc' } })).toBe('')
    expect(sectionTextFn!({ scope: { sessionId: 'session-def' } })).toContain('【记忆使用说明（服从当前预设）】')
  })

  it('does not misfire auto-consolidation on turn 1 when resuming an old DSH thread with high turn index (e.g. turn 73)', async () => {
    const listeners: ((hostSession: unknown, event: unknown) => void)[] = []
    let llmCalls = 0
    const ctx: CordisLike = {
      get: (k) =>
        k === 'llm'
          ? {
              complete: async () => {
                llmCalls += 1
                return { text: '{}' }
              },
            }
          : undefined,
      on: (ev, fn) => {
        if (ev === 'session/event') listeners.push(fn as (h: unknown, e: unknown) => void)
      },
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx),
    }

    const rt = apply(ctx, { vaultPath: tmpDir, turnRhythmInterval: 12, idleConsolidationMs: 0 })
    await rt.ready
    const emit = listeners[0]!
    const hostSess = { id: 'session-resumed-73', title: '老会话续聊' }
    emit(hostSess, { type: 'user/message', data: { text: '接着上次继续看一个细节' } })
    emit(hostSess, { type: 'assistant/message', data: { text: '好的，我们接着看。' } })
    emit(hostSess, { type: 'turn/end', data: { turn: 73 } })

    await new Promise((r) => setTimeout(r, 80))
    const nsId = await rt.ensureMappedSession(hostSess)
    const turns = await rt.engine.folioStore.listTurns(nsId)
    expect(turns).toHaveLength(1)
    expect(turns[0]?.turn).toBe(73)
    expect(llmCalls).toBe(0)
  })

  it('auto-backfills placeholder "新会话" title from first user message and syncs late DSH sessionTitle', async () => {
    let liveTitle: string | null = null
    let httpHandler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null
    const services: Record<string, unknown> = {
      sessionTitle: {
        get: () => liveTitle,
      },
      webServer: {
        register(spec: { handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }) {
          httpHandler = spec.handler
        },
      },
    }
    const ctx: CordisLike = {
      get: (k) => services[k],
      on: () => undefined,
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx),
    }

    const rt = apply(ctx, { vaultPath: tmpDir })
    // 1. Session starts before any message or DSH title -> starts as '新会话'
    const nsId = await rt.ensureMappedSession({ id: 'session-late-title', cwd: 'E:/work/dshproject' })
    expect((await rt.engine.folioStore.readFolio(nsId))?.meta.title).toBe('新会话')

    // 2. First real turn arrives before DSH generates a title -> auto-backfills from first user message
    await rt.ensureMappedSession({ id: 'session-late-title' }, '帮我看一下 DRC 重构方案应该怎么切分')
    expect((await rt.engine.folioStore.readFolio(nsId))?.meta.title).toBe('帮我看一下 DRC 重构方案应该怎么…')

    // 3. Later DSH generates a real title -> opening /workspace-sessions or /session-page syncs & persists it
    liveTitle = 'DRC 重构咨询'
    const wsRes = await invokeRoute(httpHandler!, 'GET', '/workspace-sessions?slug=dshproject')
    expect(wsRes.status).toBe(200)
    const wsSessions = (wsRes.json()['value'] as { sessions: { id: string; title: string }[] }).sessions
    expect(wsSessions.find((s) => s.id === nsId)?.title).toBe('DRC 重构咨询')
    expect((await rt.engine.folioStore.readFolio(nsId))?.meta.title).toBe('DRC 重构咨询')

    // 4. Manual rename via POST /session-title updates vault immediately without consolidation
    const renameRes = await invokeRoute(httpHandler!, 'POST', '/session-title', {
      hostId: 'session-late-title',
      title: '-1 测试',
    })
    expect(renameRes.status).toBe(200)
    expect((await rt.engine.folioStore.readFolio(nsId))?.meta.title).toBe('-1 测试')
  })

  it('serves bundled offline visual assets safely and blocks path traversal or non-image files', async () => {
    const handler = createNarrativeHttpHandler({
      engine,
      resolveSessionId: () => null,
    })

    const seal = await invokeRoute(handler, 'GET', '/assets/prop-wax-seal.png')
    expect(seal.status).toBe(200)
    expect(seal.headers['content-type']).toBe('image/png')
    expect(seal.buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true)

    const cover = await invokeRoute(handler, 'GET', '/assets/cover-rosemary.jpg')
    expect(cover.status).toBe(200)
    expect(cover.headers['content-type']).toBe('image/jpeg')

    const classicCover = await invokeRoute(handler, 'GET', '/assets/cover-celestial.jpg')
    expect(classicCover.status).toBe(200)
    expect(classicCover.headers['content-type']).toBe('image/jpeg')

    const stamp = await invokeRoute(handler, 'GET', '/assets/stamp-motif.jpg')
    expect(stamp.status).toBe(200)
    expect(stamp.headers['content-type']).toBe('image/jpeg')

    const classicStamp = await invokeRoute(handler, 'GET', '/assets/stamp-decision-classic.jpg')
    expect(classicStamp.status).toBe(200)
    expect(classicStamp.headers['content-type']).toBe('image/jpeg')

    const traversal = await invokeRoute(handler, 'GET', '/assets/%2e%2e%2fpackage.json')
    expect(traversal.status).toBe(400)

    const nonImage = await invokeRoute(handler, 'GET', '/assets/CREDITS.md')
    expect(nonImage.status).toBe(400)

    const missing = await invokeRoute(handler, 'GET', '/assets/does-not-exist.png')
    expect(missing.status).toBe(404)
  })

  it('serves /graph memory relation constellation, /memory-link, and /memory-metabolism archive/wake', async () => {
    const folio = await engine.folioStore.createSession({ title: '图谱接口场', workspace: 'atlas', preset: 'engineering' })
    const mA = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '决定 A',
      body: '正文 A',
      provenance: 'original',
      workspace: 'atlas',
      originSessionId: folio.meta.id,
    })
    const mB = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '手记 B',
      body: '正文 B',
      provenance: 'derived',
      workspace: 'atlas',
      originSessionId: folio.meta.id,
    })
    const handler = createNarrativeHttpHandler({ engine, resolveSessionId: () => null })

    const linkRes = await invokeRoute(handler, 'POST', '/memory-link', { sourceId: mA.id, targetId: mB.id, action: 'link' })
    expect(linkRes.status).toBe(200)

    const graphRes = await invokeRoute(handler, 'GET', '/graph')
    expect(graphRes.status).toBe(200)
    const val = graphRes.json()['value'] as {
      graph: { edges: { kind: string }[]; stats: { manualEdges: number; totalNodes: number } }
      memoriesById: Record<string, { relatedIds?: string[] }>
    }
    expect(val.graph.stats.totalNodes).toBe(2)
    expect(val.graph.stats.manualEdges).toBe(1)
    expect(val.graph.edges.some((e) => e.kind === 'manual')).toBe(true)
    expect(val.memoriesById[mA.id]?.relatedIds).toContain(mB.id)

    const archRes = await invokeRoute(handler, 'POST', '/memory-metabolism', { id: mB.id, action: 'archive' })
    expect(archRes.status).toBe(200)
    const graphCold = await invokeRoute(handler, 'GET', '/graph')
    expect((graphCold.json()['value'] as { graph: { stats: { totalNodes: number } } }).graph.stats.totalNodes).toBe(1)

    const wakeRes = await invokeRoute(handler, 'POST', '/memory-metabolism', { id: mB.id, action: 'wake' })
    expect(wakeRes.status).toBe(200)

    const unlinkRes = await invokeRoute(handler, 'POST', '/memory-link', { sourceId: mA.id, targetId: mB.id, action: 'unlink' })
    expect(unlinkRes.status).toBe(200)

    const graphAfter = await invokeRoute(handler, 'GET', '/graph')
    const valAfter = graphAfter.json()['value'] as { graph: { stats: { manualEdges: number } } }
    expect(valAfter.graph.stats.manualEdges).toBe(0)
  })

  it('P1-2: deferred page updates flush only once the 4-turn interval is met, or immediately when forced', async () => {
    const folio = await engine.folioStore.createSession({ title: '暂存页刷新', workspace: 'dshproject', preset: 'engineering' })
    const tools = createDshToolHandlers({ engine })
    const first = await tools.narrative_page_update(
      { sessionId: folio.meta.id, turn: 1, preset: 'engineering' },
      { now: '我正在做第一轮的主线任务。' },
    )
    expect(first.deferred).toBe(false)
    const deferred = await tools.narrative_page_update(
      { sessionId: folio.meta.id, turn: 2, preset: 'engineering' },
      { open: '还没验证暂存改动会不会落盘。' },
    )
    expect(deferred.deferred).toBe(true)

    // Below interval -> non-force flush keeps the buffer and leaves disk untouched
    const early = await tools.flushPendingPageUpdate(folio.meta.id, 2)
    expect(early.flushed).toBe(false)
    expect((await engine.folioStore.readFolio(folio.meta.id))?.page.open).toBe('')

    // Reaching a 4-turn gap -> flush writes the buffered patch
    const late = await tools.flushPendingPageUpdate(folio.meta.id, 5)
    expect(late.flushed).toBe(true)
    const after = await engine.folioStore.readFolio(folio.meta.id)
    expect(after?.page.open).toBe('还没验证暂存改动会不会落盘。')
    expect(after?.meta.pageUpdatedAtTurn).toBe(5)

    // Force flush writes even inside the interval
    await tools.narrative_page_update(
      { sessionId: folio.meta.id, turn: 6, preset: 'engineering' },
      { now: '我正在收尾暂存逻辑的测试。' },
    )
    const forced = await tools.flushPendingPageUpdate(folio.meta.id, 6, true)
    expect(forced.flushed).toBe(true)
  })

  it('P1-2: adapter resolves the in-progress turn (+1) when execCtx carries no valid turn', async () => {
    const listeners: ((hostSession: unknown, event: unknown) => void)[] = []
    const registered = new Map<string, { execute: (args: Record<string, unknown>, ctx?: unknown) => Promise<unknown> }>()
    const ctx: CordisLike = {
      get: (k) =>
        k === 'tools'
          ? {
              register(spec: { name: string; execute: (args: Record<string, unknown>, ctx?: unknown) => Promise<unknown> }) {
                registered.set(spec.name, spec)
              },
            }
          : undefined,
      on: (ev, fn) => {
        if (ev === 'session/event') listeners.push(fn as (h: unknown, e: unknown) => void)
      },
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx),
    }
    const rt = apply(ctx, { vaultPath: tmpDir, idleConsolidationMs: 0 })
    await rt.ready
    const host = { id: 'session-turn-test', title: '轮次测试会话' }
    listeners[0]!(host, { type: 'user/message', data: { text: '帮我看一下这个模块的实现细节' } })
    const nsId = await rt.ensureMappedSession(host)
    const result = await registered.get('narrative_page_update')!.execute(
      { now: '我正在检查轮次解析逻辑。' },
      { scope: { sessionId: host.id } },
    )
    expect((result as { ok: boolean }).ok).toBe(true)
    const folio = await rt.engine.folioStore.readFolio(nsId)
    expect(folio?.meta.pageUpdatedAtTurn).toBe(1)
    expect(folio?.page.now).toContain('我正在检查轮次解析逻辑。')
  })

  it('memory_verdict matches a unique title substring but refuses ambiguous matches', async () => {
    const folio = await engine.folioStore.createSession({ title: '表态匹配测试', workspace: 'dshproject', preset: 'engineering' })
    const tools = createDshToolHandlers({ engine })
    const mem = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '关于旧接口弃用的结论',
      body: '这条手记记录旧接口已经弃用不再启用。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
    })
    const byTitle = await tools.memory_verdict(
      { sessionId: folio.meta.id, turn: 1, preset: 'engineering' },
      { memory_id: '旧接口弃用的结论', action: 'supersede', reason: '用户确认旧接口其实仍在使用' },
    )
    expect(byTitle.ok).toBe(true)
    expect((await engine.memoryStore.getMemory(mem.id))?.status).toBe('superseded')

    const m1 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '评审结论甲',
      body: '关于评审结论甲的具体说明文字。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '评审结论乙',
      body: '关于评审结论乙的具体说明文字。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
    })
    const ambiguous = await tools.memory_verdict(
      { sessionId: folio.meta.id, turn: 1, preset: 'engineering' },
      { memory_id: '评审结论', action: 'supersede', reason: '试图模糊作废' },
    )
    expect(ambiguous.ok).toBe(false)
    expect(ambiguous.message).toContain(m1.id)
    expect(ambiguous.message).toContain(m2.id)
    expect((await engine.memoryStore.getMemory(m1.id))?.status).toBe('active')
    expect((await engine.memoryStore.getMemory(m2.id))?.status).toBe('active')
  })

  it('P1-5: narrative_consolidate surfaces warnings and force-flushes buffered page updates first', async () => {
    const folio = await engine.folioStore.createSession({ title: '整理回执测试', workspace: 'dshproject', preset: 'engineering' })
    await engine.folioStore.appendTurn(folio.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '把结论记下来。',
      assistantText: '好。',
    })
    const mockLlm = {
      async completeText() {
        return {
          provider: 'mock',
          model: 'test-model',
          text: JSON.stringify({
            memories: [{ kind: 'note', title: '太短条目', body: '短', provenance: 'derived' }],
            horizon: { decision: 'no_change', reason: '无变化' },
          }),
        }
      },
    }
    const tools = createDshToolHandlers({ engine, llm: mockLlm })
    await tools.narrative_page_update(
      { sessionId: folio.meta.id, turn: 1, preset: 'engineering' },
      { now: '我正在核对整理回执。' },
    )
    await tools.narrative_page_update(
      { sessionId: folio.meta.id, turn: 2, preset: 'engineering' },
      { open: '待核验的暂存未完事项。' },
    )
    const res = await tools.narrative_consolidate({
      sessionId: folio.meta.id,
      turn: 2,
      preset: 'engineering',
    })
    expect(res.ok).toBe(true)
    expect(Array.isArray(res.warnings)).toBe(true)
    expect(res.warnings.length).toBeGreaterThan(0)
    expect(res.message).toContain('提示：')
    const after = await engine.folioStore.readFolio(folio.meta.id)
    expect(after?.page.open).toBe('待核验的暂存未完事项。')
  })

  it('detects DSH subagent headers and gates idle digests on <2 real turns without any trace', async () => {
    expect(isSubagentHostSession({ header: { origin: 'subagent' } })).toBe(true)
    expect(isSubagentHostSession({ agent: { session: { header: { origin: 'subagent' } } } })).toBe(true)
    expect(isSubagentHostSession({ id: 'x', header: { origin: 'user' } })).toBe(false)
    expect(isSubagentHostSession({ id: 'x' })).toBe(false)

    const f = await engine.folioStore.createSession({ title: '空闲门槛', workspace: 'ws', preset: 'general' })
    const folio0 = (await engine.folioStore.readFolio(f.meta.id))!
    expect(isIdleDigestEligible(folio0, [])).toBe(false)
    const t1 = await engine.folioStore.appendTurn(f.meta.id, {
      turn: 1,
      userText: '返回你的模型型号？',
      assistantText: '我是模型。',
    })
    expect(isIdleDigestEligible(folio0, [t1])).toBe(false)
    const t2 = await engine.folioStore.appendTurn(f.meta.id, {
      turn: 2,
      userText: '再聊一句试试。',
      assistantText: '好。',
    })
    expect(isIdleDigestEligible(folio0, [t1, t2])).toBe(true)
    expect(isIdleDigestEligible({ ...folio0, page: { ...folio0.page, now: '我正在写此刻页测试。' } }, [t1])).toBe(true)
  })

  it('session/disposed cleans traceless drafts, archives formed books, keeps memories and ignores subagents', async () => {
    const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
    const ctx: CordisLike = {
      get: () => undefined,
      on: (ev, fn) => {
        const list = listeners.get(ev) ?? []
        list.push(fn as (...args: unknown[]) => void)
        listeners.set(ev, list)
      },
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx),
    }
    const rt = apply(ctx, { vaultPath: tmpDir, idleConsolidationMs: 0 })
    await rt.ready
    const emitEvent = (hostSession: unknown, event: unknown): void => {
      for (const fn of listeners.get('session/event') ?? []) fn(hostSession, event)
    }
    const dispose = async (hostSession: unknown): Promise<void> => {
      for (const fn of listeners.get('session/disposed') ?? []) fn(hostSession)
      await new Promise((r) => setTimeout(r, 150))
    }
    const readMap = async (): Promise<Record<string, string>> => {
      const parsed = JSON.parse(await readFile(rt.engine.paths.hostMapFile(), 'utf8')) as { hostToNs: Record<string, string> }
      return parsed.hostToNs
    }

    // Draft: one real turn, no traces -> physically removed on dispose
    const hDraft = { id: 'session-draft-1', title: '随手试一句' }
    emitEvent(hDraft, { type: 'user/message', data: { text: '返回版本号' } })
    emitEvent(hDraft, { type: 'assistant/message', data: { text: 'v1' } })
    emitEvent(hDraft, { type: 'turn/end', data: { turn: 1 } })
    await new Promise((r) => setTimeout(r, 80))
    const draftNs = (await readMap())['session-draft-1']!
    expect(draftNs).toBeTruthy()
    expect(await rt.engine.folioStore.hasSession(draftNs)).toBe(true)
    await dispose(hDraft)
    expect(await rt.engine.folioStore.hasSession(draftNs)).toBe(false)
    expect(await rt.engine.folioStore.listTurns(draftNs)).toEqual([])
    expect((await readMap())['session-draft-1']).toBeUndefined()

    // Two real turns without any page/notes: eligible for a last digest, never wiped and keeps host-map binding across restarts
    const hChatty = { id: 'session-chatty-1', title: '安静聊了两轮' }
    emitEvent(hChatty, { type: 'user/message', data: { text: '今天有点累。' } })
    emitEvent(hChatty, { type: 'assistant/message', data: { text: '我在。' } })
    emitEvent(hChatty, { type: 'turn/end', data: { turn: 1 } })
    emitEvent(hChatty, { type: 'user/message', data: { text: '陪我一小会儿就好。' } })
    emitEvent(hChatty, { type: 'assistant/message', data: { text: '好。' } })
    emitEvent(hChatty, { type: 'turn/end', data: { turn: 2 } })
    await new Promise((r) => setTimeout(r, 150))
    const chattyNs = (await readMap())['session-chatty-1']!
    expect(chattyNs).toBeTruthy()
    await dispose(hChatty)
    expect(await rt.engine.folioStore.hasSession(chattyNs)).toBe(true)
    expect((await rt.engine.folioStore.readFolio(chattyNs))?.meta.status).not.toBe('archived')
    expect((await readMap())['session-chatty-1']).toBe(chattyNs)

    // Formed: has a live page + a memory -> stays on shelf & preserves host-map binding across DSH restarts
    const hFormed = { id: 'session-formed-1', title: '有痕会话' }
    emitEvent(hFormed, { type: 'user/message', data: { text: '我们把这件事定下来。' } })
    emitEvent(hFormed, { type: 'assistant/message', data: { text: '好的。' } })
    emitEvent(hFormed, { type: 'turn/end', data: { turn: 1 } })
    await new Promise((r) => setTimeout(r, 150))
    const formedNs = (await readMap())['session-formed-1']!
    await rt.engine.folioStore.updatePage(formedNs, { now: '我正在验证成册生命周期。' }, { turn: 1 })
    const memory = await rt.engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '保留的记忆卡片',
      body: '卸载会话后这条记忆卡片与书架绑定仍然保留。',
      provenance: 'derived',
      originSessionId: formedNs,
      workspace: 'ws',
    })
    await dispose(hFormed)
    expect(await rt.engine.folioStore.hasSession(formedNs)).toBe(true)
    expect((await rt.engine.folioStore.readFolio(formedNs))?.meta.status).not.toBe('archived')
    expect((await readMap())['session-formed-1']).toBe(formedNs)
    expect((await rt.engine.memoryStore.getMemory(memory.id))?.status).toBe('active')

    // Subagent session events never create a booking
    const hSub = { id: 'session-sub-1', header: { origin: 'subagent', parentSession: 'session-formed-1' } }
    emitEvent(hSub, { type: 'user/message', data: { text: '帮我看一下这个模块' } })
    emitEvent(hSub, { type: 'assistant/message', data: { text: '好' } })
    emitEvent(hSub, { type: 'turn/end', data: { turn: 1 } })
    await new Promise((r) => setTimeout(r, 80))
    expect((await readMap())['session-sub-1']).toBeUndefined()
  })

  it('shelf formation gate, archive/restore, delete-empty endpoint, and lazy note creation', async () => {
    const draft = await engine.folioStore.createSession({ title: '草稿场', workspace: 'shelfws', preset: 'general' })
    const formed = await engine.folioStore.createSession({ title: '成册场', workspace: 'shelfws', preset: 'engineering' })
    await engine.folioStore.updatePage(formed.meta.id, { now: '我正在测试成册门槛。' }, { turn: 1 })
    const handler = createNarrativeHttpHandler({ engine, resolveSessionId: () => null })

    const ws = await invokeRoute(handler, 'GET', '/workspaces')
    const wsItem = (ws.json()['value'] as { workspaces: { slug: string; sessionCount: number; draftCount: number }[] }).workspaces.find(
      (w) => w.slug === 'shelfws',
    )!
    expect(wsItem.sessionCount).toBe(1)
    expect(wsItem.draftCount).toBe(1)

    const list = await invokeRoute(handler, 'GET', '/workspace-sessions?slug=shelfws')
    const sess = (list.json()['value'] as { sessions: { id: string; formed: boolean }[] }).sessions
    expect(sess.find((s) => s.id === draft.meta.id)?.formed).toBe(false)
    expect(sess.find((s) => s.id === formed.meta.id)?.formed).toBe(true)

    const delFormed = await invokeRoute(handler, 'POST', '/session-delete-empty', { hostId: formed.meta.id })
    expect(delFormed.status).toBe(400)
    const delDraft = await invokeRoute(handler, 'POST', '/session-delete-empty', { hostId: draft.meta.id })
    expect(delDraft.status).toBe(200)
    expect(await engine.folioStore.hasSession(draft.meta.id)).toBe(false)

    const arch = await invokeRoute(handler, 'POST', '/session-archive', { hostId: formed.meta.id, archived: true })
    expect(arch.status).toBe(200)
    expect((await engine.folioStore.readFolio(formed.meta.id))?.meta.status).toBe('archived')
    const ws2 = await invokeRoute(handler, 'GET', '/workspaces')
    const item2 = (ws2.json()['value'] as { workspaces: { slug: string; sessionCount: number }[] }).workspaces.find(
      (w) => w.slug === 'shelfws',
    )!
    expect(item2.sessionCount).toBe(0)
    const rest = await invokeRoute(handler, 'POST', '/session-archive', { hostId: formed.meta.id, archived: false })
    expect(rest.status).toBe(200)
    expect((await engine.folioStore.readFolio(formed.meta.id))?.meta.status).toBe('active')

    // Lazy creation: annotating a fresh host session invokes ensureSessionId
    const lazyTarget = await engine.folioStore.createSession({ title: '批注成册场', workspace: 'shelfws', preset: 'general' })
    let ensureCalls = 0
    const handler2 = createNarrativeHttpHandler({
      engine,
      resolveSessionId: () => null,
      ensureSessionId: async () => {
        ensureCalls += 1
        return lazyTarget.meta.id
      },
    })
    const noteRes = await invokeRoute(handler2, 'POST', '/notes', { hostId: 'host-fresh-1', text: '写下第一则批注' })
    expect(noteRes.status).toBe(200)
    expect(ensureCalls).toBe(1)
    expect((await engine.folioStore.readNotes(lazyTarget.meta.id)).length).toBe(1)
  })

  it('POST /session-digest runs silent background digest and GET /settings returns hostModels', async () => {
    const folio = await engine.folioStore.createSession({
      title: '手动静默整理测试',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    await engine.folioStore.appendTurn(folio.meta.id, {
      turn: 1,
      userText: '今天先做到这里，把这轮的核心结论收进记忆库吧。',
      assistantText: '好的，已经整理清楚。',
    })

    let beforeCalled = 0
    let afterCalled = 0
    const fakeLlm = {
      completeText: async () => ({
        text: JSON.stringify({
          memories: [
            {
              kind: 'note',
              title: '手动整理按钮验证',
              body: '右侧栏的手动静默整理按钮通过独立后台接口完成增量整理，不占主会话对话。',
              provenance: 'derived',
              originTurnIds: ['turn-1'],
              tones: ['静默', '收尾'],
            },
          ],
          horizon: { decision: 'no_change', reason: '单场短测试' },
          portrait: { changed: false, reason: '无变化' },
          revisit: null,
        }),
      }),
    }

    // 1. Real DSH 0.3.0 host shape: modelController.catalog() + provider-scoped llm.listModels(provider)
    const catalog = await probeHostModelCatalog({
      get: (name: string) => {
        if (name === 'modelController') {
          return {
            catalog: () => ({
              default: { provider: 'deepseek', model: 'deepseek-chat' },
              groups: [
                {
                  id: 'anthropic',
                  name: 'Anthropic',
                  models: [{ id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' }],
                },
                {
                  id: 'deepseek',
                  name: 'DeepSeek',
                  models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
                },
              ],
            }),
          }
        }
        if (name === 'agentDefaultModel') {
          return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        }
        if (name === 'llm') {
          return {
            listProviders: () => [
              { id: 'anthropic', name: 'Anthropic' },
              { id: 'deepseek', name: 'DeepSeek' },
            ],
            listModels: (provider?: string) => {
              if (!provider) throw new Error('provider is required')
              return []
            },
          }
        }
        return undefined
      },
    })
    expect(catalog.defaultModel).toBe('deepseek/deepseek-chat')
    expect(catalog.availableModels.map((m) => m.id)).toEqual([
      'anthropic/claude-haiku-4-5',
      'deepseek/deepseek-chat',
    ])

    // 2. Fallback when modelController is absent: llm.listProviders() -> llm.listModels(provider.id)
    const fallbackCatalog = await probeHostModelCatalog({
      get: (name: string) => {
        if (name === 'agentDefaultModel') {
          return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
        }
        if (name === 'llm') {
          return {
            listProviders: () => [
              { id: 'anthropic', name: 'Anthropic' },
              { id: 'deepseek', name: 'DeepSeek' },
            ],
            listModels: (provider?: string) => {
              if (!provider) throw new Error('provider is required')
              if (provider === 'anthropic') return [{ id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' }]
              if (provider === 'deepseek') return [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }]
              return []
            },
          }
        }
        return undefined
      },
    })
    expect(fallbackCatalog.availableModels.map((m) => m.id)).toEqual([
      'anthropic/claude-haiku-4-5',
      'deepseek/deepseek-chat',
    ])

    const handler = createNarrativeHttpHandler({
      engine,
      llm: fakeLlm,
      getHostModels: async () => catalog,
      resolveSessionId: (id) => (id === 'host-digest-1' ? folio.meta.id : null),
      onBeforeDigest: () => {
        beforeCalled += 1
      },
      onAfterDigest: () => {
        afterCalled += 1
      },
    })

    const settingsRes = await invokeRoute(handler, 'GET', '/settings')
    expect(settingsRes.status).toBe(200)
    const settingsVal = settingsRes.json()['value'] as { hostModels: typeof catalog }
    expect(settingsVal.hostModels.defaultModel).toBe('deepseek/deepseek-chat')

    // Reject unknown provider/model when live catalog is populated; accept known model
    const badModelRes = await invokeRoute(handler, 'POST', '/settings', {
      values: { backgroundModel: 'ghost/no-such-model' },
    })
    expect(badModelRes.status).toBe(400)
    const okModelRes = await invokeRoute(handler, 'POST', '/settings', {
      values: { backgroundModel: 'anthropic/claude-haiku-4-5' },
    })
    expect(okModelRes.status).toBe(200)

    // Dynamic resolveModelOverride path through createDshLlmAdapter -> prepareCall
    const preparedCalls: { provider: string; model: string }[] = []
    let overrideSpec: { provider: string; model: string } | null = {
      provider: 'anthropic',
      model: 'claude-haiku-4-5',
    }
    const realAdapter = createDshLlmAdapter(
      {
        get: (name: string) => {
          if (name === 'agentDefaultModel') {
            return { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) }
          }
          if (name === 'llm') {
            return {
              prepareCall: async (cfg: { provider: string; model: string }) => {
                preparedCalls.push({ provider: cfg.provider, model: cfg.model })
                return {
                  config: {},
                  stream: async function* () {
                    yield { type: 'text-delta', text: 'ok' }
                  },
                }
              },
            }
          }
          return undefined
        },
      },
      {
        resolveModelOverride: () => overrideSpec,
        createUserMessage: (input) => input,
      },
    )
    const ac = new AbortController()
    const r1 = await realAdapter.completeText(
      { system: 's', user: 'u', step: 'digest', maxOutputTokens: 200, thinkingBudget: 512 },
      ac.signal,
    )
    expect(r1.provider).toBe('anthropic')
    expect(r1.model).toBe('claude-haiku-4-5')

    overrideSpec = null
    const r2 = await realAdapter.completeText(
      { system: 's', user: 'u', step: 'digest', maxOutputTokens: 200, thinkingBudget: 512 },
      ac.signal,
    )
    expect(r2.provider).toBe('deepseek')
    expect(r2.model).toBe('deepseek-chat')
    expect(preparedCalls).toEqual([
      { provider: 'anthropic', model: 'claude-haiku-4-5' },
      { provider: 'deepseek', model: 'deepseek-chat' },
    ])

    const digestRes = await invokeRoute(handler, 'POST', '/session-digest', { hostId: 'host-digest-1' })
    expect(digestRes.status).toBe(200)
    const digestVal = digestRes.json()['value'] as { skipped: boolean; createdCount: number }
    expect(digestVal.skipped).toBe(false)
    expect(digestVal.createdCount).toBe(1)
    expect(beforeCalled).toBe(1)
    expect(afterCalled).toBe(1)

    // Second immediate run with no new turns skips cleanly
    const secondRes = await invokeRoute(handler, 'POST', '/session-digest', { hostId: 'host-digest-1' })
    expect(secondRes.status).toBe(200)
    expect((secondRes.json()['value'] as { skipped: boolean }).skipped).toBe(true)

    // Sealed session cannot be digested
    await engine.sealSession(folio.meta.id, '测试封存拦截')
    const sealedRes = await invokeRoute(handler, 'POST', '/session-digest', { hostId: 'host-digest-1' })
    expect(sealedRes.status).toBe(400)
  })

  it('awaits async resolveSessionId on /session-page (restart race guard) and serves GET /recall-preview', async () => {
    const folio = await engine.folioStore.createSession({
      title: '重启竞态修复测试',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    const mem = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '重启后等待 host-map 加载完成',
      body: '所有依赖 hostToNs 的路由必须先等待 loadHostMap 完成，防止重启瞬间误返 404。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
    })

    const handler = createNarrativeHttpHandler({
      engine,
      resolveSessionId: async (id) => {
        await new Promise((r) => setTimeout(r, 15))
        return id === 'host-restart-1' ? folio.meta.id : null
      },
    })

    const pageRes = await invokeRoute(handler, 'GET', '/session-page?hostId=host-restart-1')
    expect(pageRes.status).toBe(200)
    expect((pageRes.json()['value'] as { id: string }).id).toBe(folio.meta.id)

    const previewRes = await invokeRoute(handler, 'GET', '/recall-preview?query=host-map&track=work')
    expect(previewRes.status).toBe(200)
    const previewVal = previewRes.json()['value'] as {
      includedCount: number
      hits: { id: string; score: number }[]
    }
    expect(previewVal.includedCount).toBe(1)
    expect(previewVal.hits[0]?.id).toBe(mem.id)
    expect(previewVal.hits[0]!.score).toBeGreaterThan(0)
    // Read-only preview must not increment recallCount
    expect((await engine.memoryStore.getMemory(mem.id))?.recallCount ?? 0).toBe(0)
  })

  it('serializes dual host-id variants (session-<uuid> vs <uuid>), manual HTTP digest, and tool consolidate on one canonical queue', async () => {
    const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
    let httpHandler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null
    const registeredTools = new Map<
      string,
      { execute: (args: Record<string, unknown>, ctx?: unknown) => Promise<{ ok: boolean; skipped?: boolean }> }
    >()

    const ctx: CordisLike = {
      get: (name: string) => {
        if (name === 'webServer') {
          return {
            register: (spec: { handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }) => {
              httpHandler = spec.handler
            },
          }
        }
        if (name === 'tools') {
          return {
            register: (spec: {
              name: string
              execute: (args: Record<string, unknown>, ctx?: unknown) => Promise<{ ok: boolean; skipped?: boolean }>
            }) => {
              registeredTools.set(spec.name, spec)
            },
          }
        }
        return undefined
      },
      on: (ev, fn) => {
        const list = listeners.get(ev) ?? []
        list.push(fn as (...args: unknown[]) => void)
        listeners.set(ev, list)
      },
      effect: (fn) => fn(),
      inject: (_names, cb) => cb(ctx),
    }

    const rt = apply(ctx, { vaultPath: tmpDir, idleConsolidationMs: 0 })
    await rt.ready
    expect(httpHandler).not.toBeNull()

    // Ensure memory_recall tool spec exposes id:<id> syntax and stays well within 320-token budget
    const recallSpec = DSH_TOOL_SPECS.find((s) => s.name === 'memory_recall')!
    expect(recallSpec.description).toContain('id:<id>')
    expect(measureToolDescriptionTokens()).toBeLessThanOrEqual(320)

    // Emit user/message with `session-dual-1` and turn/end with bare `dual-1` -> same canonical accumulator & queue!
    const emitEvent = (hostSession: unknown, event: unknown): void => {
      for (const fn of listeners.get('session/event') ?? []) fn(hostSession, event)
    }
    emitEvent({ id: 'session-dual-1', title: '双别名队列测试' }, { type: 'user/message', data: { text: '第一轮消息内容。' } })
    emitEvent({ id: 'dual-1' }, { type: 'assistant/message', data: { text: '好的。' } })
    emitEvent({ id: 'dual-1' }, { type: 'turn/end', data: { turn: 1 } })
    await new Promise((r) => setTimeout(r, 80))

    const sessions = await rt.engine.folioStore.listSessions()
    expect(sessions.length).toBe(1)
    const nsId = sessions[0]!.id
    expect((await rt.engine.folioStore.listTurns(nsId)).length).toBe(1)

    // Stub rt.llm so real HTTP `/session-digest` and tool `narrative_consolidate` execute end-to-end
    const callOrder: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let llmCallIdx = 0
    Object.defineProperty(rt.llm, 'available', { get: () => true, configurable: true })
    rt.llm.init = async () => undefined
    rt.llm.completeText = async () => {
      llmCallIdx += 1
      const idx = llmCallIdx
      callOrder.push(`start-${String(idx)}`)
      if (idx === 1) await firstGate
      callOrder.push(`end-${String(idx)}`)
      return {
        provider: 'mock',
        model: 'm1',
        text: JSON.stringify({
          memories: [],
          horizon: { decision: 'no_change', reason: 'test' },
          portrait: { changed: false, reason: 'test' },
          revisit: null,
        }),
      }
    }

    const consolidateTool = registeredTools.get('narrative_consolidate')!
    expect(consolidateTool).toBeDefined()

    // Launch 3 concurrent digests across `session-<uuid>`, bare `<uuid>`, and the model tool
    const pHttp1 = invokeRoute(httpHandler!, 'POST', '/session-digest', { hostId: 'session-dual-1', force: true })
    const pHttp2 = invokeRoute(httpHandler!, 'POST', '/session-digest', { hostId: 'dual-1', force: true })
    const pTool3 = consolidateTool.execute({ force: true }, { session: { id: 'dual-1' } })

    await new Promise((r) => setTimeout(r, 40))
    // While call #1 holds the gate, calls #2 and #3 must stay queued behind it
    expect(callOrder).toEqual(['start-1'])

    releaseFirst()
    const [r1, r2, r3] = await Promise.all([pHttp1, pHttp2, pTool3])
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(r3.ok).toBe(true)
    expect(callOrder).toEqual(['start-1', 'end-1', 'start-2', 'end-2', 'start-3', 'end-3'])

    // Direct bridge check: canonicalization & idle queue map cleanup after all tasks settle
    const { createHostSessionBridge, canonicalHostId } = await import('../src/adapters/dsh/host-bridge.js')
    expect(canonicalHostId('session-abc-123')).toBe('abc-123')
    expect(canonicalHostId('abc-123')).toBe('abc-123')

    const bridge = createHostSessionBridge({ ctx, engine: rt.engine, trackRules: {} })
    await bridge.loadHostMap()
    const seqOrder: string[] = []
    const q1 = bridge.enqueueResult('session-dual-1', async () => {
      seqOrder.push('a-start')
      await new Promise((r) => setTimeout(r, 30))
      seqOrder.push('a-end')
      return 1
    })
    const q2 = bridge.enqueueResult('dual-1', async () => {
      seqOrder.push('b-start')
      seqOrder.push('b-end')
      return 2
    })
    const q3 = bridge.enqueueResult(nsId, async () => {
      seqOrder.push('c-start')
      seqOrder.push('c-end')
      return 3
    })
    expect(bridge.activeQueueCount()).toBe(1)
    expect(await Promise.all([q1, q2, q3])).toEqual([1, 2, 3])
    await new Promise((r) => setTimeout(r, 10))
    expect(seqOrder).toEqual(['a-start', 'a-end', 'b-start', 'b-end', 'c-start', 'c-end'])
    expect(bridge.activeQueueCount()).toBe(0)
  })

  it('does not poison real human turns as synthetic when mid-turn harness reminders or prior pure-synthetic turns occur', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const ctx = {
      on: (event: string, fn: (...args: unknown[]) => unknown) => {
        handlers.set(event, fn)
        return () => handlers.delete(event)
      },
      effect: (fn: () => unknown) => {
        fn()
        return () => undefined
      },
      inject: () => undefined,
      get: () => undefined,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    }
    const rt = apply(ctx as never, {
      vaultPath: tmpDir,
      enableTools: false,
      enablePromptSection: false,
      enableTurnCapture: true,
    })
    await rt.ready

    const onEvent = handlers.get('session/event')!
    expect(onEvent).toBeDefined()
    const sess = { id: 'host-synth-guard', cwd: 'E:/ws/demo', title: '合成防误标测试' }

    // Turn A: pure-synthetic wakeup followed by turn/end — must NOT record or bleed into next turn
    onEvent(sess, { type: 'user/message', data: { text: '<system-reminder>idle ping</system-reminder>' } })
    onEvent(sess, { type: 'assistant/message', data: { text: '绝不该泄漏到下一轮的合成回复' } })
    onEvent(sess, { type: 'turn/end', data: { turn: 1 } })

    // Turn B: real user turn + mid-turn harness reminder — MUST record as non-synthetic real turn
    onEvent(sess, { type: 'user/message', data: { text: '帮我核对一下本机技能列表，留下需要的。' } })
    onEvent(sess, { type: 'user/message', data: { text: '<system-reminder>tool output notice</system-reminder>' } })
    onEvent(sess, { type: 'assistant/message', data: { text: '好的，已经核对完并给出精简清单。' } })
    onEvent(sess, { type: 'turn/end', data: { turn: 2 } })

    await new Promise((r) => setTimeout(r, 80))
    const sessions = await rt.engine.folioStore.listSessions()
    expect(sessions).toHaveLength(1)
    const turns = await rt.engine.folioStore.listTurns(sessions[0]!.id)
    expect(turns).toHaveLength(1)
    expect(turns[0]!.synthetic).toBeFalsy()
    expect(turns[0]!.userText).toContain('帮我核对一下本机技能列表')
    expect(turns[0]!.assistantText).toContain('核对完')
    expect(turns[0]!.assistantText).not.toContain('绝不该泄漏')
  })
})
