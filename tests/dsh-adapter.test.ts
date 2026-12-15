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
      style: { ...DEFAULT_NARRATIVE_STYLE, userReferenceLabel: '溪泠' },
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

    const cover = await invokeRoute(handler, 'GET', '/assets/cover-celestial.jpg')
    expect(cover.status).toBe(200)
    expect(cover.headers['content-type']).toBe('image/jpeg')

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

    // Two real turns without any page/notes: eligible for a last digest, never wiped as an empty draft
    const hChatty = { id: 'session-chatty-1', title: '安静聊了两轮' }
    emitEvent(hChatty, { type: 'user/message', data: { text: '今天有点累。' } })
    emitEvent(hChatty, { type: 'assistant/message', data: { text: '我在。' } })
    emitEvent(hChatty, { type: 'turn/end', data: { turn: 1 } })
    emitEvent(hChatty, { type: 'user/message', data: { text: '陪我一小会儿就好。' } })
    emitEvent(hChatty, { type: 'assistant/message', data: { text: '好。' } })
    emitEvent(hChatty, { type: 'turn/end', data: { turn: 2 } })
    await new Promise((r) => setTimeout(r, 80))
    const chattyNs = (await readMap())['session-chatty-1']!
    expect(chattyNs).toBeTruthy()
    await dispose(hChatty)
    expect(await rt.engine.folioStore.hasSession(chattyNs)).toBe(true)
    expect((await rt.engine.folioStore.readFolio(chattyNs))?.meta.status).toBe('archived')

    // Formed: has a live page + a memory -> archived but memory kept intact
    const hFormed = { id: 'session-formed-1', title: '有痕会话' }
    emitEvent(hFormed, { type: 'user/message', data: { text: '我们把这件事定下来。' } })
    emitEvent(hFormed, { type: 'assistant/message', data: { text: '好的。' } })
    emitEvent(hFormed, { type: 'turn/end', data: { turn: 1 } })
    await new Promise((r) => setTimeout(r, 80))
    const formedNs = (await readMap())['session-formed-1']!
    await rt.engine.folioStore.updatePage(formedNs, { now: '我正在验证成册生命周期。' }, { turn: 1 })
    const memory = await rt.engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '保留的记忆卡片',
      body: '删掉会话后这条记忆卡片仍然保留。',
      provenance: 'derived',
      originSessionId: formedNs,
      workspace: 'ws',
    })
    await dispose(hFormed)
    expect(await rt.engine.folioStore.hasSession(formedNs)).toBe(true)
    expect((await rt.engine.folioStore.readFolio(formedNs))?.meta.status).toBe('archived')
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
})
