/**
 * Five compact DSH-compliant model tools (capped at 5; `src/adapters/dsh/tools.ts`):
 *  - Combined description budget strictly <= 320 tokens.
 *  - Every tool defines DSH-required `output: { schema, render }`.
 *  - Carries interweaving open-note reminders at tool tails (never mutating systemPrompt)
 *    and lets the model write `→` replies directly via `memory_recall`'s `reply_note`.
 */

import {
  estimateTokens,
  getOpenNotes,
  lintCandidate,
  trackForPreset,
  type LlmClient,
  type MemoryTrack,
  type NarrativeEngine,
  type ScenePreset,
  type SessionPageSections,
} from '../../core/index.js'

export const PAGE_UPDATE_MIN_TURN_INTERVAL = 4
export const MAX_COMBINED_TOOL_DESCRIPTION_TOKENS = 320

export interface ToolTextBlock {
  readonly type: 'text'
  readonly text: string
}

export interface ToolSpec {
  readonly name:
    | 'narrative_capture'
    | 'narrative_page_update'
    | 'memory_recall'
    | 'memory_verdict'
    | 'narrative_consolidate'
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: Record<string, unknown>
    readonly render: (args: unknown, value: unknown) => ToolTextBlock[]
  }
}

function renderResultText(value: unknown): ToolTextBlock[] {
  if (typeof value === 'string') return [{ type: 'text', text: value }]
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>
    if (typeof rec['text'] === 'string' && rec['text'].length > 0) return [{ type: 'text', text: rec['text'] }]
    if (typeof rec['message'] === 'string' && rec['message'].length > 0) {
      return [{ type: 'text', text: rec['message'] }]
    }
  }
  return [{ type: 'text', text: JSON.stringify(value ?? { ok: true }) }]
}

export const DSH_TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: 'narrative_capture',
    description: '记值得留存的第一现场（≤80字，附用户原话或工具回执）；工程克制，杂问不记。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        quote: { type: 'string' },
        toolRef: { type: 'string' },
        tinted: { type: 'boolean' },
      },
      required: ['title', 'body'],
    },
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, sceneId: { type: 'string' }, provenance: { type: 'string' }, message: { type: 'string' } },
        required: ['ok', 'message'],
      },
      render: (_a, v) => renderResultText(v),
    },
  },
  {
    name: 'narrative_page_update',
    description: '覆写本场此刻页：now写正在推进的一件事（主线/分岔/搁置），可附facts/open；首版随时写，此后≥4轮。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        now: { type: 'string' },
        facts: { type: 'string' },
        open: { type: 'string' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, deferred: { type: 'boolean' }, message: { type: 'string' } },
        required: ['ok', 'message'],
      },
      render: (_a, v) => renderResultText(v),
    },
  },
  {
    name: 'memory_recall',
    description: '按需借阅记忆（BM25+1跳翻案边；"session:facts"看更正与批注，"session:list"翻目录，"session:<nsId>"借阅历史，"id:<id>"直取单卡全文含冷库，reply_note给批注写回执）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string' },
        include_cold: { type: 'boolean' },
        reply_note: {
          type: 'object',
          additionalProperties: false,
          properties: {
            index: { type: 'number' },
            reply: { type: 'string' },
          },
          required: ['index', 'reply'],
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, text: { type: 'string' }, includedCount: { type: 'number' } },
        required: ['ok', 'text'],
      },
      render: (_a, v) => renderResultText(v),
    },
  },
  {
    name: 'memory_verdict',
    description: '仅在用户明确纠偏时调用：标记忆作废（不动原文，必填reason；有新决定替代时后续整理会立新条）或追加跨场「后来再看」。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        memory_id: { type: 'string' },
        action: { type: 'string', enum: ['supersede', 'revisit'] },
        reason: { type: 'string' },
        text: { type: 'string' },
      },
      required: ['memory_id', 'action'],
    },
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, message: { type: 'string' } },
        required: ['ok', 'message'],
      },
      render: (_a, v) => renderResultText(v),
    },
  },
  {
    name: 'narrative_consolidate',
    description: '手动触发本场单步增量整理沉淀（同时吸收页边批注；force=true可强制重整）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { force: { type: 'boolean' } },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          skipped: { type: 'boolean' },
          warnings: { type: 'array', items: { type: 'string' } },
          message: { type: 'string' },
        },
        required: ['ok', 'message'],
      },
      render: (_a, v) => renderResultText(v),
    },
  },
]

export function measureToolDescriptionTokens(): number {
  return DSH_TOOL_SPECS.reduce((sum, s) => sum + estimateTokens(s.description), 0)
}

export interface ToolExecContext {
  readonly sessionId: string
  readonly turn: number
  readonly turnId?: string
  readonly preset: ScenePreset
  readonly track?: MemoryTrack
  readonly liveUserText?: string
  readonly liveActions?: readonly string[]
}

export function createDshToolHandlers(deps: {
  engine: NarrativeEngine
  llm?: LlmClient
  onAfterDigest?: (sessionId: string) => Promise<void>
}) {
  const bufferedPageUpdates = new Map<string, Partial<SessionPageSections>>()

  const buildOpenNotesTail = async (sessionId: string): Promise<string> => {
    const notes = await deps.engine.folioStore.readNotes(sessionId)
    const open = getOpenNotes(notes)
    if (open.length === 0) return ''
    const lines = open.slice(0, 5).map(
      (n) => `  [${String(n.index)}] ${n.text}${n.target ? ` 〔指向 ${n.target}〕` : ''}`,
    )
    return `\n\n【页边交织：她在工作记录里留了 ${String(open.length)} 条未回批注】\n${lines.join('\n')}\n（可在回复后用 memory_recall 的 reply_note 参数写回执）`
  }

  const flushPendingPageUpdate = async (
    sessionId: string,
    turn: number,
    force = false,
  ): Promise<{ flushed: boolean; message: string }> => {
    const pending = bufferedPageUpdates.get(sessionId)
    if (pending === undefined) return { flushed: false, message: '没有暂存的此刻页更新。' }
    const folio = await deps.engine.folioStore.readFolio(sessionId)
    if (folio === null) {
      bufferedPageUpdates.delete(sessionId)
      return { flushed: false, message: `未找到会话本 ${sessionId}，已丢弃暂存页更新。` }
    }
    const gap = turn - folio.meta.pageUpdatedAtTurn
    if (!force && gap < PAGE_UPDATE_MIN_TURN_INTERVAL) {
      return { flushed: false, message: '暂存页更新尚未到写入间隔，继续保留。' }
    }
    const sealedSnippets = await deps.engine.getSealedSnippets()
    try {
      await deps.engine.folioStore.updatePage(sessionId, pending, {
        turn,
        ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
      })
    } catch (err) {
      return {
        flushed: false,
        message: `暂存此刻页未写入（整次作废，上一版保持不动）：${err instanceof Error ? err.message : String(err)}`,
      }
    }
    bufferedPageUpdates.delete(sessionId)
    return { flushed: true, message: `已将暂存改动并入此刻页（第 ${String(turn)} 轮）。` }
  }

  return {
    flushPendingPageUpdate,
    async narrative_capture(
      ctx: ToolExecContext,
      args: { title: string; body: string; quote?: string; toolRef?: string; tinted?: boolean },
    ) {
      const scene = await deps.engine.folioStore.appendScene(ctx.sessionId, {
        turn: ctx.turn,
        ...(ctx.turnId === undefined ? {} : { turnId: ctx.turnId }),
        title: args.title,
        body: args.body,
        ...(args.quote === undefined ? {} : { quote: args.quote }),
        ...(args.toolRef === undefined ? {} : { toolRef: args.toolRef }),
        ...(args.tinted === undefined ? {} : { tinted: args.tinted }),
        ...(ctx.liveUserText === undefined ? {} : { liveUserText: ctx.liveUserText }),
        ...(ctx.liveActions === undefined ? {} : { liveActions: ctx.liveActions }),
      })
      const tail = await buildOpenNotesTail(ctx.sessionId)
      return {
        ok: true,
        sceneId: scene.id,
        provenance: scene.provenance,
        message: `已记录第一现场 ${scene.id}（provenance=${scene.provenance}）。${tail}`,
      }
    },

    async narrative_page_update(
      ctx: ToolExecContext,
      args: { now?: string; facts?: string; open?: string },
    ) {
      const folio = await deps.engine.folioStore.readFolio(ctx.sessionId)
      if (folio === null) return { ok: false, deferred: false, message: `未找到会话本 ${ctx.sessionId}` }
      const pending = bufferedPageUpdates.get(ctx.sessionId) ?? {}
      const merged: Partial<SessionPageSections> = {
        ...pending,
        ...(args.now === undefined ? {} : { now: args.now }),
        ...(args.facts === undefined ? {} : { facts: args.facts }),
        ...(args.open === undefined ? {} : { open: args.open }),
      }
      const isFirstWrite = folio.meta.pageUpdatedAtTurn === 0 && folio.page.now.trim().length === 0
      const gap = ctx.turn - folio.meta.pageUpdatedAtTurn
      if (!isFirstWrite && gap >= 0 && gap < PAGE_UPDATE_MIN_TURN_INTERVAL) {
        bufferedPageUpdates.set(ctx.sessionId, merged)
        const tail = await buildOpenNotesTail(ctx.sessionId)
        return {
          ok: true,
          deferred: true,
          message: `距上次写页不足 ${String(PAGE_UPDATE_MIN_TURN_INTERVAL)} 轮，改动已暂存并将自动并入下次写页。${tail}`,
        }
      }
      const sealedSnippets = await deps.engine.getSealedSnippets()
      try {
        await deps.engine.folioStore.updatePage(ctx.sessionId, merged, {
          turn: ctx.turn,
          ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
        })
      } catch (err) {
        return {
          ok: false,
          deferred: false,
          message: `本场此刻页未写入（整次作废，上一版保持不动）：${err instanceof Error ? err.message : String(err)}`,
        }
      }
      bufferedPageUpdates.delete(ctx.sessionId)
      const tail = await buildOpenNotesTail(ctx.sessionId)
      return { ok: true, deferred: false, message: `已更新本场此刻页（第 ${String(ctx.turn)} 轮）。${tail}` }
    },

    async memory_recall(
      ctx: ToolExecContext,
      args: { query?: string; include_cold?: boolean; reply_note?: { index: number; reply: string } },
    ) {
      const blocks: string[] = []
      if (args.reply_note !== undefined) {
        const updated = await deps.engine.folioStore.replyToNote(
          ctx.sessionId,
          args.reply_note.index,
          args.reply_note.reply,
        )
        blocks.push(`已向批注 [${String(updated.index)}] 写入回执：→ ${args.reply_note.reply.trim()}`)
      }

      let includedCount = args.reply_note !== undefined ? 1 : 0
      const q = (args.query ?? '').trim()
      if (q.length > 0) {
        const res = await deps.engine.recall({
          sessionId: ctx.sessionId,
          query: q,
          callerPreset: ctx.preset,
          ...(ctx.track === undefined ? {} : { callerTrack: ctx.track }),
          ...(args.include_cold === undefined ? {} : { includeCold: args.include_cold }),
        })
        blocks.push(res.text)
        includedCount += res.includedCount
      }

      if (q !== 'session:facts') {
        const tail = await buildOpenNotesTail(ctx.sessionId)
        if (tail.length > 0) blocks.push(tail.trim())
      }
      return {
        ok: true,
        text: blocks.join('\n\n') || '请提供 query 或 reply_note 参数。',
        includedCount,
      }
    },

    async memory_verdict(
      ctx: ToolExecContext,
      args: { memory_id: string; action: 'supersede' | 'revisit'; reason?: string; text?: string },
    ) {
      const requestedId = args.memory_id.trim()
      if (requestedId.length === 0) return { ok: false, message: '缺少 memory_id。' }
      const callerTrack: MemoryTrack = ctx.track ?? trackForPreset(ctx.preset)
      const allowedTracks = new Set<MemoryTrack>(
        callerTrack === 'companion' ? ['work', 'companion'] : ['work'],
      )
      let target = await deps.engine.memoryStore.getMemory(requestedId)
      if (target === null) {
        // Fallback: unique ID-prefix or title-substring match within the visible active/cold pool.
        const pool = (await deps.engine.memoryStore.listMemories({ tracks: [...allowedTracks] })).filter(
          (m) => m.status === 'active' || m.status === 'archived',
        )
        const needle = requestedId.toLowerCase()
        const matches = pool.filter(
          (m) => m.id.toLowerCase().startsWith(needle) || m.title.toLowerCase().includes(needle),
        )
        if (matches.length === 1) {
          target = matches[0]!
        } else if (matches.length > 1) {
          const candidates = matches.slice(0, 8).map((m) => `- ${m.id}｜${m.title}`).join('\n')
          return { ok: false, message: `「${requestedId}」匹配到多条记忆，请用完整 id 确认：\n${candidates}` }
        } else {
          return { ok: false, message: `未找到记忆条目：${requestedId}` }
        }
      }
      if (!allowedTracks.has(target.track)) {
        return { ok: false, message: `当前轨道无权修改该记忆条目：${target.id}` }
      }
      const memoryId = target.id

      const tail = await buildOpenNotesTail(ctx.sessionId)
      if (args.action === 'supersede') {
        const reason = (args.reason ?? '').trim()
        if (reason.length === 0) return { ok: false, message: '标作废必须写明纠偏理由（reason）。' }
        await deps.engine.memoryStore.markSuperseded({ memoryId, reason })
        await deps.engine.livingDocs.appendJournal({
          target: 'memory',
          targetId: memoryId,
          actor: 'model',
          reason,
          diffSummary: `应用户口头纠偏将《${target.title}》标为已作废（原文保留）`,
        })
        if (target.pinned && deps.onAfterDigest !== undefined) {
          deps.engine.snapshotManager.invalidate(ctx.sessionId, 'post_consolidation')
          await deps.onAfterDigest(ctx.sessionId)
        }
        return {
          ok: true,
          message: `已将《${target.title}》标为已作废（退出日常召回，原文保留）。${tail}`,
        }
      }

      if (args.action === 'revisit') {
        const text = (args.text ?? args.reason ?? '').trim()
        if (text.length === 0) return { ok: false, message: '追加「后来再看」必须提供 text。' }
        const sealedSnippets = await deps.engine.getSealedSnippets()
        const check = lintCandidate({
          target: 'revisit',
          body: text,
          ...(sealedSnippets.length === 0 ? {} : { sealedSnippets }),
        })
        if (!check.passed) {
          return { ok: false, message: `未写入「后来再看」：${check.errors.join('；')}` }
        }
        try {
          await deps.engine.memoryStore.appendRevisit({
            memoryId,
            fromSessionId: ctx.sessionId,
            text,
          })
        } catch (err) {
          return {
            ok: false,
            message: `未写入「后来再看」：${err instanceof Error ? err.message : String(err)}`,
          }
        }
        await deps.engine.livingDocs.appendJournal({
          target: 'memory',
          targetId: memoryId,
          actor: 'model',
          reason: '用户口头要求追加后来再看',
          diffSummary: `向《${target.title}》追加「后来再看」`,
        })
        return { ok: true, message: `已向《${target.title}》追加「后来再看」（原文一字未改）。${tail}` }
      }

      return { ok: false, message: `不支持的操作：${String(args.action)}` }
    },

    async narrative_consolidate(ctx: ToolExecContext, args?: { force?: boolean }) {
      if (deps.llm === undefined) {
        return { ok: false, skipped: true, warnings: [], message: '当前环境未挂载模型适配器，无法执行整理。' }
      }
      const folioBefore = await deps.engine.folioStore.readFolio(ctx.sessionId)
      if (folioBefore !== null) {
        await flushPendingPageUpdate(
          ctx.sessionId,
          Math.max(folioBefore.meta.turnCount, ctx.turn),
          true,
        )
      }
      const res = await deps.engine.digestSession({
        sessionId: ctx.sessionId,
        llm: deps.llm,
        ...(args?.force === true ? { force: true } : {}),
      })
      if (!res.skipped && deps.onAfterDigest !== undefined) {
        await deps.onAfterDigest(ctx.sessionId)
      }
      const remainingHint =
        res.remainingTurns !== undefined && res.remainingTurns > 0
          ? `；尚余 ${String(res.remainingTurns)} 轮待下次整理`
          : ''
      const warningHint =
        res.warnings.length > 0
          ? `；提示：${res.warnings.slice(0, 3).join('；')}${res.warnings.length > 3 ? `等 ${String(res.warnings.length)} 条` : ''}`
          : ''
      return {
        ok: true,
        skipped: res.skipped,
        warnings: res.warnings,
        message: res.skipped
          ? `无需整理：${res.skipReason ?? '无增量'}${warningHint}`
          : `整理完成：游标至第 ${String(res.promotedThroughTurn)} 轮；新增 ${String(res.createdMemoryIds.length)} 条，翻案 ${String(res.supersededMemoryIds.length)} 条，后来再看 ${String(res.revisitedMemoryIds.length)} 条${remainingHint}${warningHint}。`,
      }
    },
  }
}
