/**
 * Comprehensive verification suite for the portable, zero-host `src/core/` kernel:
 *  - Four Golden Accidents (echo & forged-quote rejection, calm no_change, track isolation +
 *    2000-token at-limits snapshot, 0-byte physical seal).
 *  - Interweaving full loop (user note -> model reply -> digest absorbs note as `original` & supersedes).
 *  - Style corruption read-only guard (`ENOENT` vs malformed JSON).
 *  - Zero-model BM25 + 1-hop hard-edge recall & neighborhood graph.
 *  - Unified LivingDoc length gate, 20-gen backups, and human diff detection.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assembleStandingSnapshot,
  CorruptedStyleFileError,
  DEFAULT_NARRATIVE_STYLE,
  EMPTY_SESSION_PAGE_SCAFFOLD,
  estimateTokens,
  formatAssistantAnchorForDigest,
  inferAllMemoryLinks,
  LENGTH_LIMITS,
  lintCandidate,
  NarrativeEngine,
  parseBackgroundModelSpec,
  renderMemoryReadingFrame,
  renderRecallPayload,
  renderStyleGuidance,
  selectRecentUserEchoLines,
  SESSION_PAGE_FRAMING_LINE,
  SealedLeakError,
  sessionQualifiesForShelf,
  SettingsValidationError,
  smartRecallExcerpt,
  TOOL_TRIGGER_REMINDER,
  type LlmClient,
  type RankedMemoryHit,
} from '../src/core/index.js'

async function collectForegroundFiles(rootDir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === '.narrative') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) out.push(full)
    }
  }
  await walk(rootDir)
  return out
}

describe('Portable Core Engine (src/core/)', () => {
  let tmpDir: string
  let engine: NarrativeEngine

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-core-'))
    engine = new NarrativeEngine({ vaultPath: tmpDir })
    await engine.ensureInitialized()
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('Golden Case 01: rejects echo and assistant self-quote, accepts verified user quote & user note', async () => {
    const folio = await engine.folioStore.createSession({
      title: '核验测试',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    await engine.folioStore.appendTurn(folio.meta.id, {
      turn: 1,
      userText: '我们决定把判断账本合并进可读的 Markdown 手记，不再用 claims.json 了。',
      assistantText: '记忆里最危险的不是写错的，是没人跟它吵架的那条。',
      actions: ['read_file', 'write_file'],
    })

    const verifier = await engine.folioStore.buildOriginVerifier([folio.meta.id])

    // Echo is rejected
    const echoRes = lintCandidate({
      target: 'note',
      provenance: 'echo',
      body: '旧摘要说迁移卡住了。',
      originSessionId: folio.meta.id,
      originVerifier: verifier,
    })
    expect(echoRes.passed).toBe(false)

    // Assistant's own sentence MUST NOT pass as `original` user quote!
    const assistantSelfQuote = lintCandidate({
      target: 'verbatim',
      provenance: 'original',
      quote: '记忆里最危险的不是写错的，是没人跟它吵架的那条',
      body: '记录一条精彩发言。',
      originSessionId: folio.meta.id,
      originVerifier: verifier,
    })
    expect(assistantSelfQuote.passed).toBe(false)
    expect(assistantSelfQuote.effectiveProvenance).toBe('derived')

    // Real user quote passes as `original`
    const realUserQuote = lintCandidate({
      target: 'decision',
      provenance: 'original',
      quote: '把判断账本合并进可读的 Markdown 手记',
      body: '原以为需要单独的 JSON 数据库，后来确认合并成 Markdown 决定手记更干净。',
      originSessionId: folio.meta.id,
      originVerifier: verifier,
    })
    expect(realUserQuote.passed).toBe(true)
    expect(realUserQuote.effectiveProvenance).toBe('original')
  })

  it('Interweaving full loop: user note -> model reply -> single-step digest absorbs note as original & supersedes old decision', async () => {
    const folio = await engine.folioStore.createSession({
      title: '交织闭环',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    const oldDecision = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '前端去掉所有植物线条装饰',
      body: '此前决定前端只留纸纹，不画任何花枝装饰。',
      provenance: 'derived',
      originSessionId: folio.meta.id,
      workspace: 'dshproject',
    })

    // User writes an interweaving annotation in the side folio
    const added = await engine.folioStore.appendNote(folio.meta.id, {
      text: '全局设置我希望是一个小径分叉的花园，可以有古典细线花卉纹',
      target: oldDecision.id,
    })
    expect(added.index).toBe(0)
    expect(added.target).toBe(oldDecision.id)

    // Model writes reply directly under the user's annotation
    const replied = await engine.folioStore.replyToNote(
      folio.meta.id,
      0,
      '读到了，改用极细单色铜版植物线稿。',
    )
    expect(replied.replies).toHaveLength(1)

    // Single-step digest runs even with 0 raw turns because there is a new user note!
    let seenPromptUser = ''
    const mockLlm: LlmClient = {
      async completeText(req) {
        seenPromptUser = req.user
        return {
          provider: 'mock',
          model: 'neon-test',
          text: JSON.stringify({
            memories: [
              {
                kind: 'decision',
                title: '全局面板采用花园细线花卉纹与典藏票根',
                body: '原以为要去掉所有花卉纹，后来她在页边批注里明确全局设置要做成小径分叉的花园并保留古典细线花卉纹。',
                provenance: 'original',
                quote: '全局设置我希望是一个小径分叉的花园，可以有古典细线花卉纹',
                supersedes: [oldDecision.id],
                supersedeReason: '用户页边批注明确希望保留古典细线花卉纹',
              },
            ],
            horizon: { decision: 'no_change', reason: '单条视觉偏好更新，暂不重写主线' },
            portrait: { changed: false },
            revisit: null,
          }),
        }
      },
    }

    const digest = await engine.digestSession({ sessionId: folio.meta.id, llm: mockLlm })
    expect(digest.skipped).toBe(false)
    expect(seenPromptUser).toContain('她的页边批注')
    expect(digest.createdMemoryIds).toHaveLength(1)
    expect(digest.supersededMemoryIds).toEqual([oldDecision.id])

    const updatedOld = await engine.memoryStore.getMemory(oldDecision.id)
    expect(updatedOld?.status).toBe('superseded')
    expect(updatedOld?.supersededBy).toBe(digest.createdMemoryIds[0])

    // Second digest with no new turns/scenes/notes exits with 0 LLM calls
    let secondCalled = false
    const second = await engine.digestSession({
      sessionId: folio.meta.id,
      llm: {
        async completeText() {
          secondCalled = true
          return { text: '{}' }
        },
      },
    })
    expect(second.skipped).toBe(true)
    expect(secondCalled).toBe(false)

    // BM25 + 1-hop hard-edge recall surfaces anti-resurrection warning on cold recall
    const recallCold = await engine.recall({
      sessionId: folio.meta.id,
      query: '植物线条 花卉纹 花园',
      callerPreset: 'engineering',
      includeCold: true,
    })
    expect(recallCold.text).toContain('翻案来路')
    expect(recallCold.text).toContain('已被推翻取代')

    const hood = await engine.getMemoryNeighborhood(digest.createdMemoryIds[0]!)
    expect(hood?.edges.some((e) => e.relation === 'supersedes' && e.targetId === oldDecision.id)).toBe(true)
  })

  it('Golden Case 03: dual-track isolation & at-limits 2000-token snapshot omits zero blocks', async () => {
    const workFolio = await engine.folioStore.createSession({
      title: '工作场',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    const compFolio = await engine.folioStore.createSession({
      title: '陪伴场',
      workspace: 'companionroom',
      preset: 'companion',
    })

    await engine.memoryStore.createMemory({
      kind: 'verbatim',
      track: 'companion',
      title: '深夜散步私密心事',
      body: '今晚聊了很多关于身体与情绪的私密感受。',
      provenance: 'derived',
      originSessionId: compFolio.meta.id,
    })

    // Work recall must NOT leak companion memories by default
    const workRecall = await engine.recall({
      sessionId: workFolio.meta.id,
      query: '深夜散步 私密',
      callerPreset: 'engineering',
    })
    expect(workRecall.includedCount).toBe(0)

    // Work session cannot borrow companion session folio
    const borrowRefused = await engine.recall({
      sessionId: workFolio.meta.id,
      query: `session:${compFolio.meta.id}`,
      callerPreset: 'engineering',
    })
    expect(borrowRefused.text).toContain('未找到可借阅')

    // At-limits 2000-token budget check: every block filled to constitution max must fit
    const fill = (n: number): string => '字'.repeat(n)
    const snap = assembleStandingSnapshot({
      style: DEFAULT_NARRATIVE_STYLE,
      track: 'work',
      us: { standing: fill(80) },
      horizon: fill(LENGTH_LIMITS.horizonMax),
      portrait: fill(LENGTH_LIMITS.portraitMax),
      climate: {
        workspace: 'dshproject',
        pitfalls: fill(80),
        rhythm: fill(80),
        tone: fill(80),
        userReferenceLabel: '她',
        updatedAt: new Date().toISOString(),
        lastEditedBy: 'human',
        version: 1,
      },
      sessionPage: {
        now: fill(LENGTH_LIMITS.pageNowMax),
        open: fill(LENGTH_LIMITS.pageOpenMax),
        facts: '（第 2 轮）核对完成。',
      },
    })
    expect(snap.omittedSections).toEqual([])
    expect(snap.text).toContain('服从当前预设')
    expect(snap.text).toContain('【轻量提醒】')
    expect(snap.text).toContain('narrative_page_update')
    expect(snap.text).not.toContain('表达落回具体的动作')
    expect(snap.text).not.toContain('核对完成')
    expect(snap.text).toContain('session:facts')

    // Optional personaSupplement enters snapshot ONLY when user fills it in
    const withSupplement = assembleStandingSnapshot({
      style: { ...DEFAULT_NARRATIVE_STYLE, personaSupplement: '称呼她宝宝，保持直率温和。' },
      track: 'companion',
    })
    expect(withSupplement.text).toContain('称呼她宝宝，保持直率温和。')
    expect(withSupplement.includedSections).toContain('writingFloor')
  })

  it('Snapshot index: no omission keeps byte-identical text without any index line', () => {
    const snap = assembleStandingSnapshot({ style: DEFAULT_NARRATIVE_STYLE, track: 'work' })
    expect(snap.omittedSections).toEqual([])
    const floor = `${renderMemoryReadingFrame(DEFAULT_NARRATIVE_STYLE)}\n${TOOL_TRIGGER_REMINDER}`
    const page = ['【本场此刻页】', SESSION_PAGE_FRAMING_LINE, EMPTY_SESSION_PAGE_SCAFFOLD].join('\n')
    expect(snap.text).toBe(`${floor}\n\n${page}`)
    expect(snap.text).not.toContain('【快照索引】')
  })

  it('Snapshot index: trimming appends a deterministic static pointer and stays inside budget', () => {
    const input = {
      style: DEFAULT_NARRATIVE_STYLE,
      track: 'work' as const,
      us: { standing: '字'.repeat(300) },
      horizon: '字'.repeat(LENGTH_LIMITS.horizonMax),
      portrait: '字'.repeat(LENGTH_LIMITS.portraitMax),
      budgetTokens: 400,
    }
    const snap = assembleStandingSnapshot(input)
    expect(snap.omittedSections.length).toBeGreaterThan(0)
    expect(snap.omittedSections).toContain('horizon')
    expect(snap.omittedSections).toContain('portrait')
    expect(snap.text).toContain('【快照索引】本场未载入：')
    expect(snap.text).toContain('此刻视界')
    expect(snap.text).toContain('协作画像')
    expect(snap.text).toContain('memory_recall("session:facts")')
    expect(snap.totalTokens).toBeLessThanOrEqual(400)
    expect(snap.text).not.toContain('字'.repeat(10))
    const again = assembleStandingSnapshot(input)
    expect(again.text).toBe(snap.text)
    expect(again.omittedSections).toEqual(snap.omittedSections)
  })

  it('Runtime settings: precedence chain, file fallback, validation, backup and reset', async () => {
    const withPlugin = new NarrativeEngine({
      vaultPath: tmpDir,
      standingBudgetTokens: 1800,
      recallBudgetTokens: 800,
      turnRhythmInterval: 10,
      idleConsolidationMs: 600_000,
      turnsRetentionDays: 20,
      workRecallIncludeCompanion: true,
    })
    const base = await withPlugin.getRuntimeSettings()
    expect(base.file.status).toBe('missing')
    expect(base.effective.standingBudgetTokens).toBe(1800)
    expect(base.effective.recallBudgetTokens).toBe(800)
    expect(base.sources.standingBudgetTokens).toBe('plugin')
    expect(base.sources.workRecallIncludeCompanion).toBe('plugin')

    const mixed = JSON.stringify(
      { standingBudgetTokens: 1600, recallBudgetTokens: 'oops', turnRhythmInterval: 999, unknownKey: true },
      null,
      2,
    )
    await writeFile(withPlugin.paths.settingsFile(), mixed, 'utf8')
    const snap = await withPlugin.getRuntimeSettings()
    expect(snap.file.status).toBe('ok')
    expect(snap.effective.standingBudgetTokens).toBe(1600)
    expect(snap.sources.standingBudgetTokens).toBe('file')
    expect(snap.effective.recallBudgetTokens).toBe(800)
    expect(snap.sources.recallBudgetTokens).toBe('plugin')
    expect(snap.effective.turnRhythmInterval).toBe(24)
    expect(snap.sources.turnRhythmInterval).toBe('file')
    expect(snap.file.warnings.length).toBeGreaterThan(0)

    const updated = await withPlugin.updateRuntimeSettings({
      values: { standingBudgetTokens: 2400, turnRhythmInterval: null, workRecallIncludeCompanion: false },
    })
    expect(updated.effective.standingBudgetTokens).toBe(2400)
    expect(updated.sources.standingBudgetTokens).toBe('file')
    expect(updated.sources.turnRhythmInterval).toBe('plugin')
    expect(updated.effective.turnRhythmInterval).toBe(10)
    expect(updated.effective.workRecallIncludeCompanion).toBe(false)
    expect(await readFile(withPlugin.paths.settingsFile(), 'utf8')).toContain('2400')
    expect(await readFile(withPlugin.paths.settingsBackupFile(), 'utf8')).toContain('unknownKey')

    await expect(withPlugin.updateRuntimeSettings({ values: { unknownKey: 1 } })).rejects.toThrow(SettingsValidationError)
    await expect(withPlugin.updateRuntimeSettings({ values: { standingBudgetTokens: 100 } })).rejects.toThrow(SettingsValidationError)
    const afterBad = await withPlugin.getRuntimeSettings()
    expect(afterBad.effective.standingBudgetTokens).toBe(2400)

    const reset = await withPlugin.updateRuntimeSettings({ reset: true })
    expect(reset.file.status).toBe('ok')
    expect(reset.file.values).toEqual({})
    expect(reset.sources.standingBudgetTokens).toBe('plugin')
    expect(reset.effective.standingBudgetTokens).toBe(1800)
  })

  it('Runtime settings: auto-dream keys default off and validate/clamp independently of manual dreaming', async () => {
    const defaults = await engine.getRuntimeSettings()
    expect(defaults.effective.dreamEnabled).toBe(false)
    expect(defaults.effective.dreamIntervalMs).toBe(24 * 60 * 60_000)
    expect(defaults.effective.dreamCandidateLimit).toBe(5)
    expect(defaults.sources.dreamEnabled).toBe('default')

    const updated = await engine.updateRuntimeSettings({
      values: { dreamEnabled: true, dreamIntervalMs: 6 * 60 * 60_000, dreamCandidateLimit: 2 },
    })
    expect(updated.effective.dreamEnabled).toBe(true)
    expect(updated.effective.dreamIntervalMs).toBe(6 * 60 * 60_000)
    expect(updated.effective.dreamCandidateLimit).toBe(2)
    expect(updated.sources.dreamIntervalMs).toBe('file')
    expect(await readFile(engine.paths.settingsFile(), 'utf8')).toContain('dreamEnabled')

    await expect(
      engine.updateRuntimeSettings({ values: { dreamIntervalMs: 60_000 } }),
    ).rejects.toThrow(SettingsValidationError)
    await expect(
      engine.updateRuntimeSettings({ values: { dreamCandidateLimit: 6 } }),
    ).rejects.toThrow(SettingsValidationError)
    await expect(
      engine.updateRuntimeSettings({ values: { dreamEnabled: 'yes' } }),
    ).rejects.toThrow(SettingsValidationError)
    const afterBad = await engine.getRuntimeSettings()
    expect(afterBad.effective.dreamCandidateLimit).toBe(2)

    await writeFile(
      engine.paths.settingsFile(),
      JSON.stringify({ dreamEnabled: true, dreamIntervalMs: 1, dreamCandidateLimit: 99 }),
      'utf8',
    )
    const clamped = await engine.getRuntimeSettings()
    expect(clamped.file.status).toBe('ok')
    expect(clamped.effective.dreamIntervalMs).toBe(6 * 60 * 60_000)
    expect(clamped.effective.dreamCandidateLimit).toBe(5)
    expect(clamped.file.warnings.length).toBe(2)
  })

  it('Runtime settings: corrupted file falls back safely and dynamic budgets / recall toggle apply', async () => {
    await writeFile(engine.paths.settingsFile(), '{ broken', 'utf8')
    const corrupted = await engine.getRuntimeSettings()
    expect(corrupted.file.status).toBe('corrupted')
    expect(corrupted.file.error).toBeTruthy()
    expect(corrupted.effective.standingBudgetTokens).toBe(2000)

    const folio = await engine.folioStore.createSession({
      title: '设置生效测试',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    await engine.memoryStore.createMemory({
      kind: 'verbatim',
      track: 'companion',
      title: '雨夜散步',
      body: '雨夜散步时她说想慢一点。',
      provenance: 'derived',
      originSessionId: 'ns-20261210-old123',
    })

    const before = await engine.recall({ sessionId: folio.meta.id, query: '雨夜散步', callerPreset: 'engineering' })
    expect(before.includedCount).toBe(0)

    const repaired = await engine.updateRuntimeSettings({
      values: { standingBudgetTokens: 1500, workRecallIncludeCompanion: true },
    })
    expect(repaired.file.status).toBe('ok')
    expect(repaired.effective.standingBudgetTokens).toBe(1500)
    expect(await readFile(engine.paths.settingsBackupFile(), 'utf8')).toBe('{ broken')

    const after = await engine.recall({ sessionId: folio.meta.id, query: '雨夜散步', callerPreset: 'engineering' })
    expect(after.includedCount).toBeGreaterThan(0)
    expect(after.text).toContain('雨夜散步时她说想慢一点')

    const snapshot = await engine.getStandingSnapshot(folio.meta.id)
    expect(snapshot.result.budgetTokens).toBe(1500)
    expect(snapshot.text).not.toContain('standingBudgetTokens')
  })

  it('Golden Case 04: irreversible seal leaves 0 bytes of sensitive text in foreground & throws on leak', async () => {
    const secret = '极其私密的争吵原话片段9917'
    const folio = await engine.folioStore.createSession({
      title: `关于${secret}的对话`,
      workspace: 'companionroom',
      preset: 'companion',
    })
    await engine.folioStore.appendTurn(folio.meta.id, {
      turn: 1,
      userText: `今天发生了${secret}`,
      assistantText: '我陪你坐一会儿。',
    })
    await engine.folioStore.appendNote(folio.meta.id, { text: `请忘掉${secret}` })

    const sealed = await engine.sealSession(folio.meta.id, '用户主动封存')
    expect(sealed.scrubbedSnippets.length).toBeGreaterThan(0)

    // Scan every foreground file outside `.narrative/` -> 0 bytes of secret!
    const fgFiles = await collectForegroundFiles(engine.paths.root)
    for (const f of fgFiles) {
      const content = await readFile(f, 'utf8')
      expect(content).not.toContain(secret)
    }

    // Attempting to inject a sealed snippet trips SealedLeakError
    expect(() =>
      assembleStandingSnapshot({
        track: 'companion',
        sessionPage: { now: `不小心带出了${secret}` },
        sealedSnippets: [secret],
      }),
    ).toThrow(SealedLeakError)
  })

  it('Style corruption guard: blocks overwrite when style.json is malformed until explicit backup-and-reset', async () => {
    const missing = await engine.readStyle()
    expect(missing.source).toBe('default')

    await writeFile(engine.paths.styleFile(), '{ "userReferenceLabel": "她", BROKEN', 'utf8')
    const broken = await engine.readStyle()
    expect(broken.source).toBe('corrupted')
    expect(broken.error).toBeTruthy()

    await expect(engine.writeStyle(DEFAULT_NARRATIVE_STYLE)).rejects.toThrow(CorruptedStyleFileError)

    const recovered = await engine.writeStyle(
      { ...DEFAULT_NARRATIVE_STYLE, userReferenceLabel: '宝宝' },
      { backupAndResetCorrupted: true },
    )
    expect(recovered.userReferenceLabel).toBe('宝宝')
    const after = await engine.readStyle()
    expect(after.source).toBe('file')
  })

  it('LivingDoc: enforces model length gate (refuses over-limit rewrite) and tracks human diff', async () => {
    await engine.livingDocs.writeHorizon({
      actor: 'model',
      season: '我正在搭叙事与花园记忆的轻量化内核。',
      reason: '首版主线',
    })
    await expect(
      engine.livingDocs.writeHorizon({
        actor: 'model',
        season: '超'.repeat(LENGTH_LIMITS.horizonMax + 10),
        reason: '故意超限',
      }),
    ).rejects.toThrow('LENGTH_OVER_LIMIT')

    // Previous version stays intact!
    const h = await engine.livingDocs.readHorizon()
    expect(h?.season).toBe('我正在搭叙事与花园记忆的轻量化内核。')

    // Human edits standing -> visible in human edit diff
    await engine.livingDocs.writeHorizon({
      actor: 'human',
      standing: '只保留有温度的真实判断。',
      reason: '写入底盘',
    })
    const diff = await engine.livingDocs.getLatestHumanEditDiff('horizon')
    expect(diff?.actor).toBe('human')
    expect(diff?.diffSummary).toContain('只保留有温度的真实判断')
  })

  it('Runtime sealed-leak guard automatically loads .narrative/sealed across restarts without manual params', async () => {
    const secretPhrase = '绝密口令木星九号'
    const s1 = await engine.folioStore.createSession({ title: '敏感私密会话', workspace: 'ws', preset: 'companion' })
    await engine.folioStore.appendTurn(s1.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: `请不要告诉任何人：${secretPhrase}`,
      assistantText: '好的，我记下了。',
    })
    // A separate stray memory that accidentally echoes the phrase before sealing
    const s2 = await engine.folioStore.createSession({ title: '普通会话', workspace: 'ws', preset: 'companion' })
    const stray = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '含泄露句的普通手记',
      body: `后来又有人提起了${secretPhrase}这件事。`,
      provenance: 'derived',
      workspace: 'ws',
      originSessionId: s2.meta.id,
    })
    await engine.memoryStore.setPinned(stray.id, true)

    await engine.sealSession(s1.meta.id, '敏感封存')

    // Simulate a fresh process restart: brand new NarrativeEngine instance with zero manual sealedSnippets passed
    const restarted = new NarrativeEngine({ vaultPath: tmpDir })
    await expect(
      restarted.recall({
        sessionId: s2.meta.id,
        query: '木星九号',
        callerPreset: 'companion',
      }),
    ).rejects.toThrow(SealedLeakError)

    await expect(restarted.getStandingSnapshot(s2.meta.id)).rejects.toThrow(SealedLeakError)
  })

  it('P0-3 Stage B rollback deletes newly created memories, restores superseded old memory & folio cursor on error', async () => {
    const s = await engine.folioStore.createSession({ title: '回滚测试场', workspace: 'ws', preset: 'general' })
    await engine.folioStore.appendTurn(s.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '我们改用单页会话本，旧的多文件方案作废。',
      assistantText: '好，统一成单页会话本。',
    })
    const oldDec = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '旧多文件方案',
      body: '原本打算每场建子文件夹拆成五个文件。',
      provenance: 'derived',
      workspace: 'ws',
      originSessionId: s.meta.id,
    })

    // Inject a failure right after memory creation (when updateMeta tries to advance promotedThroughTurn)
    const origUpdateMeta = engine.folioStore.updateMeta.bind(engine.folioStore)
    engine.folioStore.updateMeta = async () => {
      throw new Error('simulated disk failure during Stage B')
    }

    const fakeLlm: LlmClient = {
      async completeText() {
        return {
          text: JSON.stringify({
            memories: [
              {
                kind: 'decision',
                title: '改用单页会话本',
                body: '原本打算拆多文件，后来统一为单页会话本。',
                provenance: 'original',
                quote: '我们改用单页会话本',
                originTurnIds: ['turn-1'],
                supersedes: [oldDec.id],
                supersedesReason: '用户当场拍板改用单页方案',
              },
            ],
            horizon: { decision: 'no_change', reason: '无变动' },
          }),
        }
      },
    }

    await expect(engine.digestSession({ sessionId: s.meta.id, llm: fakeLlm })).rejects.toThrow('simulated disk failure')
    engine.folioStore.updateMeta = origUpdateMeta

    // Disk must be 100% restored: zero orphan new memory, old decision still active & clean, cursor still 0
    const allMems = await engine.memoryStore.listMemories()
    expect(allMems).toHaveLength(1)
    expect(allMems[0]?.id).toBe(oldDec.id)
    expect(allMems[0]?.status).toBe('active')
    expect(allMems[0]?.supersededBy).toBeUndefined()
    const folioAfter = await engine.folioStore.readFolio(s.meta.id)
    expect(folioAfter?.meta.promotedThroughTurn).toBe(0)
  })

  it('P1-1 LivingDocs & SessionFolio preserve custom user Obsidian frontmatter keys on rewrite', async () => {
    await engine.livingDocs.writeHorizon({ actor: 'human', standing: '初始底盘', reason: 'init' })
    const rawH = await readFile(engine.paths.horizonFile(), 'utf8')
    await writeFile(
      engine.paths.horizonFile(),
      rawH.replace(/^---\n/, '---\ntags:\n  - garden\nmood: calm\n'),
      'utf8',
    )
    await engine.livingDocs.writeHorizon({ actor: 'model', season: '本季收尾中。', reason: 'model update' })
    const afterH = await readFile(engine.paths.horizonFile(), 'utf8')
    expect(afterH).toContain('mood: "calm"')
    expect(afterH).toContain('garden')

    await engine.livingDocs.writeWorkspaceClimate({
      workspace: 'demo',
      pitfalls: '坑一',
      rhythm: '慢一点',
      tone: '简洁',
    })
    const rawC = await readFile(engine.paths.workspaceClimateFile('demo'), 'utf8')
    await writeFile(rawC ? engine.paths.workspaceClimateFile('demo') : '', rawC.replace(/^---\n/, '---\nowner: xling\n'), 'utf8')
    await engine.livingDocs.writeWorkspaceClimate({
      workspace: 'demo',
      pitfalls: '坑二',
      rhythm: '慢一点',
      tone: '简洁',
    })
    const afterC = await readFile(engine.paths.workspaceClimateFile('demo'), 'utf8')
    expect(afterC).toContain('owner: "xling"')
  })

  it('P1-2 Length gate enforces pageNow/pageFacts/pageOpen and memory body max while keeping previous version intact', async () => {
    const s = await engine.folioStore.createSession({ title: '字数门测试', workspace: 'ws', preset: 'general' })
    await engine.folioStore.updatePage(s.meta.id, { now: '第一版合法此刻在场。' }, { turn: 1 })
    await expect(
      engine.folioStore.updatePage(s.meta.id, { now: '超'.repeat(LENGTH_LIMITS.pageNowMax + 5) }, { turn: 2 }),
    ).rejects.toThrow('LENGTH_OVER_LIMIT')
    const folio = await engine.folioStore.readFolio(s.meta.id)
    expect(folio?.page.now).toBe('第一版合法此刻在场。')

    const tooLongMem = lintCandidate({
      target: 'note',
      track: 'work',
      body: '长'.repeat(LENGTH_LIMITS.memoryMax + 10),
    })
    expect(tooLongMem.passed).toBe(false)
    expect(tooLongMem.errors.some((e) => e.includes('LENGTH_OVER_LIMIT'))).toBe(true)
  })

  it('P1-3 toolRef verification rejects short or arbitrary substrings and accepts exact/prefix tool names', async () => {
    const s = await engine.folioStore.createSession({ title: '工具核验测试', workspace: 'ws', preset: 'general' })
    await engine.folioStore.appendTurn(s.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '帮我看一下配置文件。',
      assistantText: '已查看。',
      actions: ['read_file', 'write_file'],
    })
    const verifier = await engine.folioStore.buildOriginVerifier([s.meta.id])
    expect(verifier.matchesToolRef(s.meta.id, 'e')).toBe(false)
    expect(verifier.matchesToolRef(s.meta.id, 'file')).toBe(false)
    expect(verifier.matchesToolRef(s.meta.id, 're')).toBe(false)
    expect(verifier.matchesToolRef(s.meta.id, 'read_file')).toBe(true)
    expect(verifier.matchesToolRef(s.meta.id, 'read')).toBe(true)
  })

  it('session:list returns track-isolated, non-sealed catalogue; force digest re-runs; deleteSupersededMemory guards active', async () => {
    const sw = await engine.folioStore.createSession({ title: '工作架构会', workspace: 'dshproject', preset: 'engineering' })
    const sc = await engine.folioStore.createSession({ title: '深夜陪伴聊', workspace: 'dshcompanion', preset: 'companion' })
    const ss = await engine.folioStore.createSession({ title: '已封存私密会', workspace: 'dshproject', preset: 'general' })
    await engine.sealSession(ss.meta.id, '隐私封存')

    // Work caller sees work sessions only (never companion, never sealed)
    const workList = await engine.recall({ sessionId: sw.meta.id, query: 'session:list', callerPreset: 'engineering' })
    expect(workList.text).toContain(sw.meta.id)
    expect(workList.text).not.toContain(sc.meta.id)
    expect(workList.text).not.toContain(ss.meta.id)

    // Companion caller sees both work & companion (still never sealed)
    const compList = await engine.recall({ sessionId: sc.meta.id, query: 'session:list', callerPreset: 'companion' })
    expect(compList.text).toContain(sw.meta.id)
    expect(compList.text).toContain(sc.meta.id)
    expect(compList.text).not.toContain(ss.meta.id)

    // Workspace filter works
    const filteredList = await engine.recall({
      sessionId: sc.meta.id,
      query: 'session:list dshproject',
      callerPreset: 'companion',
    })
    expect(filteredList.text).toContain(sw.meta.id)
    expect(filteredList.text).not.toContain(sc.meta.id)

    // Force digest re-runs even when no new turns arrived after prior digest
    await engine.folioStore.appendTurn(sw.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '确定用单页 Markdown 存会话本。',
      assistantText: '好的，按这个执行。',
    })
    let calls = 0
    const mockLlm: LlmClient = {
      async completeText() {
        calls += 1
        return { text: JSON.stringify({ memories: [], horizon: { decision: 'no_change', reason: '无变化' } }) }
      },
    }
    const r1 = await engine.digestSession({ sessionId: sw.meta.id, llm: mockLlm })
    expect(r1.skipped).toBe(false)
    const r2 = await engine.digestSession({ sessionId: sw.meta.id, llm: mockLlm })
    expect(r2.skipped).toBe(true)
    const r3 = await engine.digestSession({ sessionId: sw.meta.id, llm: mockLlm, force: true })
    expect(r3.skipped).toBe(false)
    expect(calls).toBe(2)

    // deleteSupersededMemory blocks active, deletes superseded, and prunes dangling supersedes links
    const oldMem = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '错误总结',
      body: '这是一条总结错的旧记录。',
      provenance: 'derived',
      workspace: 'dshproject',
      originSessionId: sw.meta.id,
    })
    await expect(engine.deleteSupersededMemory(oldMem.id)).rejects.toThrow('仅允许彻底删除已作废')

    const newMem = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '更正后的结论',
      body: '原以为旧方案成立，后来核实改为新方案。',
      provenance: 'derived',
      workspace: 'dshproject',
      originSessionId: sw.meta.id,
      supersedes: [oldMem.id],
    })
    const deleted = await engine.deleteSupersededMemory(oldMem.id, '用户删除硬伤条目')
    expect(deleted).toBe(true)
    expect(await engine.memoryStore.getMemory(oldMem.id)).toBeNull()
    const reloadedNew = await engine.memoryStore.getMemory(newMem.id)
    expect(reloadedNew?.supersedes).toEqual([])
  })

  it('detects external Obsidian edits on Horizon.md before digest, blocks same-session revisit, and prunes all dangling edges', async () => {
    const s1 = await engine.folioStore.createSession({
      title: '首场沉淀',
      workspace: 'dshproject',
      preset: 'engineering',
    })
    await engine.livingDocs.writeHorizon({
      actor: 'model',
      season: '我正在梳理旧版流程。',
      reason: '初始本季',
    })

    // User opens Horizon.md directly in Obsidian and edits the prose outside DSH panel!
    const rawHorizon = await readFile(engine.paths.horizonFile(), 'utf8')
    const obsidianEdited = rawHorizon.replace('我正在梳理旧版流程。', '我正在准备 3.0.0 正式封板，砍掉多余分支。')
    await writeFile(engine.paths.horizonFile(), obsidianEdited, 'utf8')

    await engine.folioStore.appendTurn(s1.meta.id, {
      turn: 1,
      userText: '我们今天正式封板 3.0.0。',
      assistantText: '好的，马上收尾。',
    })

    let promptSeen = ''
    await engine.digestSession({
      sessionId: s1.meta.id,
      llm: {
        async completeText(req) {
          promptSeen = req.user
          return { text: JSON.stringify({ memories: [], horizon: { decision: 'no_change', reason: '尊重手改' } }) }
        },
      },
    })
    expect(promptSeen).toContain('【人类刚刚手改了 Horizon】')
    expect(promptSeen).toContain('正式封板')
    expect(promptSeen).toContain('短会话')
    const snapshots = await engine.livingDocs.listHistorySnapshots('horizon')
    expect(snapshots.length).toBeGreaterThanOrEqual(1)
    expect(snapshots.every((n) => !n.startsWith('.'))).toBe(true)

    // Same-session self-revisit is rejected; cross-session revisit succeeds
    const memA = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '本场新记',
      body: '记录一件事。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'dshproject',
    })
    await expect(
      engine.memoryStore.appendRevisit({
        memoryId: memA.id,
        fromSessionId: s1.meta.id,
        text: '不该在同一场回看自己。',
      }),
    ).rejects.toThrow('同一场会话沉淀的条目不可在本场追加')

    // Full pointer pruning when a replacement memory is itself superseded and deleted
    const memB = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '曾取代 A 的条目',
      body: '原以为 A，后来 B。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'dshproject',
      supersedes: [memA.id],
    })
    expect((await engine.memoryStore.getMemory(memA.id))?.supersededBy).toBe(memB.id)
    await engine.memoryStore.markSuperseded({ memoryId: memB.id, reason: 'B 也作废并删掉' })
    await engine.deleteSupersededMemory(memB.id, '清理 B')
    expect((await engine.memoryStore.getMemory(memA.id))?.supersededBy).toBeUndefined()

    // `callerTrack: 'companion'` works even when `callerPreset` is `'engineering'` (companionWorkspaces)
    const compSess = await engine.folioStore.createSession({
      title: '陪伴房间里的 CC-Flash 会话',
      workspace: 'companionroom',
      preset: 'engineering',
      track: 'companion',
    })
    const listRes = await engine.recall({
      sessionId: compSess.meta.id,
      query: 'session:list',
      callerPreset: 'engineering',
      callerTrack: 'companion',
    })
    expect(listRes.text).toContain(compSess.meta.id)
  })

  it('supports customizable contrastExamples with optional/blank avoid and explicit empty list', async () => {
    const saved = await engine.writeStyle({
      ...DEFAULT_NARRATIVE_STYLE,
      contrastExamples: [
        { aspect: '只写好写法', prefer: '留住具体动作和停顿。', avoid: '', why: '' },
        { aspect: '只写避开', prefer: '', avoid: '禁止周报腔。', why: '' },
      ],
    })
    expect(saved.contrastExamples).toHaveLength(2)
    expect(saved.contrastExamples[0]?.avoid).toBe('')

    const guidance = renderStyleGuidance(saved)
    expect(guidance).toContain('【只写好写法】好写法：「留住具体动作和停顿。」')
    expect(guidance).not.toContain('避开：「」')
    expect(guidance).toContain('【只写避开】避开：「禁止周报腔。」')

    // Non-empty `why` is restored into the rendered guidance
    const guidanceWithWhy = renderStyleGuidance({
      ...DEFAULT_NARRATIVE_STYLE,
      contrastExamples: [{ aspect: '缘由测试', prefer: '把动作写具体。', avoid: '', why: '具体才有人在现场。' }],
    })
    expect(guidanceWithWhy).toContain('（缘由：具体才有人在现场。）')

    // Explicit empty array stays empty instead of silently resetting to built-in examples
    const cleared = await engine.writeStyle({ ...DEFAULT_NARRATIVE_STYLE, contrastExamples: [] })
    expect(cleared.contrastExamples).toHaveLength(0)
    expect(renderStyleGuidance(cleared)).not.toContain('写法参考：')
  })

  it('builds true memory-to-memory graph with offline explainable auto-linking, track isolation, and dual-track vitality', async () => {
    const s = await engine.folioStore.createSession({ title: '关系星图测试场', workspace: 'garden', preset: 'engineering' })
    const oldDec = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '旧单文件路由方案',
      body: '原本打算把全部路由塞进一个大文件里。',
      provenance: 'original',
      workspace: 'garden',
      originSessionId: s.meta.id,
      now: new Date('2026-09-01T00:00:00Z'),
    })
    const newDec = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '拆成纯核心与薄适配层',
      body: '采用零宿主依赖的核心层，参考旧单文件路由方案的教训做清晰分层。',
      provenance: 'original',
      workspace: 'garden',
      originSessionId: s.meta.id,
      supersedes: [oldDec.id],
      now: new Date('2026-12-14T00:00:00Z'),
    })
    const relatedNote = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '核心层移植边界手记',
      body: '关于拆成纯核心与薄适配层这件事，核心层零宿主依赖方便日后移植到其他平台。',
      provenance: 'derived',
      workspace: 'garden',
      originSessionId: s.meta.id,
      now: new Date('2026-12-14T12:00:00Z'),
    })
    const compNote = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '深夜散步后的情绪留白',
      body: '关于拆成纯核心与薄适配层只是她顺口提了一句，更多是深夜散步后的安静。',
      provenance: 'derived',
      originSessionId: s.meta.id,
      now: new Date('2026-09-01T00:00:00Z'),
    })
    const motif = await engine.memoryStore.createMemory({
      kind: 'motif',
      track: 'work',
      title: '轻量可移植架构织线',
      body: '跨会话沉淀出的轻量架构原则。',
      provenance: 'derived',
      workspace: 'garden',
      originSessionId: s.meta.id,
      digestedIds: [newDec.id],
      now: new Date('2026-12-15T00:00:00Z'),
    })

    // 1. Offline auto-linking connects work memories with human-readable reasons, NEVER crossing work <-> companion
    const { graph } = await engine.buildGardenGraph({ now: new Date('2026-12-15T12:00:00Z') })
    expect(graph.stats.totalNodes).toBe(5)
    expect(graph.edges.some((e) => e.kind === 'supersedes' && e.source === oldDec.id && e.target === newDec.id)).toBe(true)
    expect(graph.edges.some((e) => e.kind === 'digested' && e.source === newDec.id && e.target === motif.id)).toBe(true)
    const autoEdge = graph.edges.find(
      (e) =>
        e.kind === 'inferred' &&
        ((e.source === newDec.id && e.target === relatedNote.id) || (e.source === relatedNote.id && e.target === newDec.id)),
    )
    expect(autoEdge).toBeDefined()
    expect(autoEdge?.reason).toContain('正文提及')
    expect(graph.edges.some((e) => e.kind === 'inferred' && (e.source === compNote.id || e.target === compNote.id))).toBe(false)

    // 2. Dual-track metabolic vitality: old companion memory gently fades (`faded`), vivid new work memory stays `vivid`
    const compNode = graph.nodes.find((n) => n.id === compNote.id)!
    const newNode = graph.nodes.find((n) => n.id === newDec.id)!
    expect(compNode.vitality.phase).toBe('faded')
    expect(compNode.vitality.score).toBeGreaterThanOrEqual(0.3)
    expect(newNode.vitality.phase).toBe('vivid')

    // 3. Manual link works across any pair & shows up in neighborhood, and unlinks cleanly
    await engine.linkMemories(newDec.id, compNote.id)
    const { graph: linkedGraph } = await engine.buildGardenGraph({ now: new Date('2026-12-15T12:00:00Z') })
    expect(linkedGraph.stats.manualEdges).toBe(1)
    const hood = await engine.getMemoryNeighborhood(compNote.id)
    expect(hood?.edges.some((e) => e.relation === 'manual_link' && e.targetId === newDec.id)).toBe(true)

    await engine.unlinkMemories(newDec.id, compNote.id)
    const { graph: unlinkedGraph } = await engine.buildGardenGraph({ now: new Date('2026-12-15T12:00:00Z') })
    expect(unlinkedGraph.stats.manualEdges).toBe(0)

    // 4. Editorial archive & wake metabolism
    await engine.setMemoryArchived(relatedNote.id, true)
    const { graph: afterArchive } = await engine.buildGardenGraph({ now: new Date('2026-12-15T12:00:00Z') })
    expect(afterArchive.stats.totalNodes).toBe(4)
    await engine.setMemoryArchived(relatedNote.id, false)
    const { graph: afterWake } = await engine.buildGardenGraph({ now: new Date('2026-12-15T12:00:00Z') })
    expect(afterWake.stats.totalNodes).toBe(5)
  })

  it('P1-1: multiline notes collapse to one line on round-trip; deleteSupersededMemory prunes relatedIds', async () => {
    const s = await engine.folioStore.createSession({ title: '批注多行测试', workspace: 'ws', preset: 'general' })
    const added = await engine.folioStore.appendNote(s.meta.id, {
      text: '第一行写到这里\n- 第二行以列表符号开头\r\n第三行收尾',
    })
    expect(added.text).not.toContain('\n')
    const reread = await engine.folioStore.readNotes(s.meta.id)
    expect(reread).toHaveLength(1)
    expect(reread[0]?.text).toContain('第一行写到这里')
    expect(reread[0]?.text).toContain('- 第二行以列表符号开头')
    expect(reread[0]?.text).toContain('第三行收尾')

    await engine.folioStore.replyToNote(s.meta.id, 0, '回执第一行\n回执第二行')
    const reread2 = await engine.folioStore.readNotes(s.meta.id)
    expect(reread2[0]?.replies).toEqual(['回执第一行 回执第二行'])

    const a = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '会被删除的条目',
      body: '这是一条将被作废删除的手记。',
      provenance: 'derived',
      originSessionId: s.meta.id,
    })
    const b = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '保留的手记',
      body: '这条手记与另一条手动牵过线。',
      provenance: 'derived',
      originSessionId: s.meta.id,
    })
    await engine.memoryStore.linkMemories(a.id, b.id)
    await engine.memoryStore.markSuperseded({ memoryId: a.id, reason: '测试作废后删除' })
    await engine.memoryStore.deleteSupersededMemory(a.id)
    expect((await engine.memoryStore.getMemory(b.id))?.relatedIds).toBeUndefined()
  })

  it('P2: lintCandidate enforces memoryMin while accepting normal-length notes', () => {
    const short = lintCandidate({ target: 'note', track: 'work', body: '太短' })
    expect(short.passed).toBe(false)
    expect(short.errors.some((e) => e.includes('LENGTH_UNDER_LIMIT'))).toBe(true)
    const ok = lintCandidate({ target: 'note', track: 'work', body: '这是一条长度足够的手记正文。' })
    expect(ok.passed).toBe(true)
  })

  it('P1-3: digest batches at most 24 turns, pins cursor at the batch end, and reports remainingTurns', async () => {
    const s = await engine.folioStore.createSession({ title: '长会话分批整理', workspace: 'ws', preset: 'engineering' })
    for (let i = 1; i <= 30; i += 1) {
      await engine.folioStore.appendTurn(s.meta.id, {
        turn: i,
        turnId: `turn-${String(i)}`,
        userText: `第 ${String(i)} 轮继续讨论架构分层的问题。`,
        assistantText: `第 ${String(i)} 轮继续推进。`,
      })
    }
    const prompts: string[] = []
    const makeLlm = (): LlmClient => ({
      async completeText(req) {
        prompts.push(req.user)
        return { text: JSON.stringify({ memories: [], horizon: { decision: 'no_change', reason: '无变化' } }) }
      },
    })
    const first = await engine.digestSession({ sessionId: s.meta.id, llm: makeLlm() })
    expect(first.promotedThroughTurn).toBe(24)
    expect(first.remainingTurns).toBe(6)
    expect(prompts[0]).toContain('turn-1（')
    expect(prompts[0]).not.toContain('turn-25（')
    expect((await engine.folioStore.readFolio(s.meta.id))?.meta.promotedThroughTurn).toBe(24)

    const second = await engine.digestSession({ sessionId: s.meta.id, llm: makeLlm() })
    expect(second.promotedThroughTurn).toBe(30)
    expect(second.remainingTurns).toBeUndefined()
    expect(prompts[1]).toContain('turn-25（')
    expect((await engine.folioStore.readFolio(s.meta.id))?.meta.status).toBe('promoted')
  })

  it('P1-4: companion digest cannot supersede, digest, or revisit work-track memories', async () => {
    const c = await engine.folioStore.createSession({ title: '陪伴场', workspace: 'companionroom', preset: 'companion' })
    const workSession = await engine.folioStore.createSession({ title: '工作场', workspace: 'ws', preset: 'engineering' })
    const workDecision = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '工作轨道上的旧决定',
      body: '只在工作场景生效的一条决定，不该被陪伴整理改写。',
      provenance: 'derived',
      originSessionId: workSession.meta.id,
      workspace: 'ws',
    })
    const workNote = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '工作轨道手记',
      body: '一条工作轨的手记正文，配合测试跨轨保护。',
      provenance: 'derived',
      originSessionId: workSession.meta.id,
      workspace: 'ws',
    })
    await engine.folioStore.appendTurn(c.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '今晚随便聊了聊。',
      assistantText: '嗯，我在。',
    })
    let seenPrompt = ''
    const res = await engine.digestSession({
      sessionId: c.meta.id,
      llm: {
        async completeText(req) {
          seenPrompt = req.user
          return {
            text: JSON.stringify({
              memories: [
                {
                  kind: 'note',
                  title: '陪伴手记一条',
                  body: '这是一条陪伴场合里留下的手记。',
                  provenance: 'derived',
                  supersedes: [workDecision.id],
                },
                {
                  kind: 'motif',
                  title: '陪伴织线一条',
                  body: '把几处旧片段织成的一条温度织线。',
                  provenance: 'derived',
                  digestedIds: [workNote.id],
                },
              ],
              us: { changed: false },
              revisit: { memoryId: workNote.id, text: '现在回头看，这条工作手记和今晚无关。' },
            }),
          }
        },
      },
    })
    expect(seenPrompt).not.toContain(workDecision.id)
    expect(seenPrompt).not.toContain(workNote.id)
    expect((await engine.memoryStore.getMemory(workDecision.id))?.status).toBe('active')
    expect((await engine.memoryStore.getMemory(workNote.id))?.status).toBe('active')
    expect(res.warnings.some((w) => w.includes('不在本轨'))).toBe(true)
    const created = await Promise.all(res.createdMemoryIds.map((id) => engine.memoryStore.getMemory(id)))
    expect(created.every((m) => m !== null && m.supersedes.length === 0 && m.digestedIds.length === 0)).toBe(true)
    expect(created.every((m) => m !== null && m.kind !== 'motif' && m.kind !== 'habit')).toBe(true)
    expect(res.warnings.some((w) => w.includes('单场整理不产出 motif'))).toBe(true)
    const workNoteAfter = await engine.memoryStore.getMemory(workNote.id)
    expect(await readFile(workNoteAfter!.filePath, 'utf8')).not.toContain('后来再看')
    expect(res.revisitedMemoryIds).toHaveLength(0)
  })

  it('single-session digest only produces decision/verbatim/note and leaves habit/motif to the dream layer', async () => {
    const s = await engine.folioStore.createSession({ title: '单场收口测试', workspace: 'ws', preset: 'engineering' })
    await engine.folioStore.appendTurn(s.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '我们决定先把梦层的存储层写好，再动整理逻辑。',
      assistantText: '好，先写存储层。',
    })
    let seenSystem = ''
    let seenUser = ''
    const res = await engine.digestSession({
      sessionId: s.meta.id,
      llm: {
        async completeText(req) {
          seenSystem = req.system
          seenUser = req.user
          return {
            text: JSON.stringify({
              memories: [
                {
                  kind: 'decision',
                  title: '梦层存储先行',
                  body: '决定先把梦层存储层写完，再动整理逻辑。',
                  provenance: 'derived',
                },
                {
                  kind: 'note',
                  title: '单场收口小记',
                  body: '这轮只做了单场收口测试的小场景。',
                  provenance: 'derived',
                },
                {
                  kind: 'verbatim',
                  title: '她的原话',
                  body: '她说先把梦层的存储层写好再动整理逻辑。',
                  provenance: 'original',
                  quote: '先把梦层的存储层写好',
                  originTurnIds: ['turn-1'],
                },
                {
                  kind: 'habit',
                  title: '不该出现的手记',
                  body: '单场整理不该产出习惯条目，这是越界测试。',
                  provenance: 'derived',
                  evidenceSessionIds: ['ns-20261201-1a2b3c', 'ns-20261205-4d5e6f'],
                },
                {
                  kind: 'motif',
                  title: '不该出现的织线',
                  body: '单场整理不该产出织线条目，这是越界测试。',
                  provenance: 'derived',
                  digestedIds: ['note-20261201-aa11-1234'],
                },
              ],
              horizon: { decision: 'no_change', reason: '无变化' },
            }),
          }
        },
      },
    })

    expect(seenSystem).toContain('本场只产出 decision / verbatim / note')
    expect(seenSystem).not.toContain('habit 必须具备')
    expect(seenSystem).not.toContain('digestedIds')
    expect(seenUser).not.toContain('motif digestedIds')
    expect(res.warnings.some((w) => w.includes('单场整理不产出 habit'))).toBe(true)
    expect(res.warnings.some((w) => w.includes('单场整理不产出 motif'))).toBe(true)

    const created = await Promise.all(res.createdMemoryIds.map((id) => engine.memoryStore.getMemory(id)))
    expect(created.every((m) => m !== null)).toBe(true)
    expect(created.map((m) => m!.kind).sort()).toEqual(['decision', 'note', 'verbatim'])
    const all = await engine.memoryStore.listMemories({ tracks: ['work'] })
    expect(all.some((m) => m.kind === 'habit' || m.kind === 'motif')).toBe(false)
  })

  it('companion single digest narrows the prompt to verbatim/note and skips decision/habit/motif outputs', async () => {
    const c = await engine.folioStore.createSession({ title: '陪伴轨收口测试', workspace: 'companionroom', preset: 'companion' })
    await engine.folioStore.appendTurn(c.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '今晚就随便聊聊。',
      assistantText: '嗯，我在。',
    })
    let seenSystem = ''
    const res = await engine.digestSession({
      sessionId: c.meta.id,
      llm: {
        async completeText(req) {
          seenSystem = req.system
          return {
            text: JSON.stringify({
              memories: [
                {
                  kind: 'note',
                  title: '陪伴小记',
                  body: '今晚只是安静聊了几句，没别的。',
                  provenance: 'derived',
                },
                {
                  kind: 'decision',
                  title: '越界决定',
                  body: '陪伴轨不该产出决定条目，这是越界测试。',
                  provenance: 'derived',
                },
                {
                  kind: 'habit',
                  title: '越界习惯',
                  body: '陪伴轨单场整理不该产出习惯条目，这是越界测试。',
                  provenance: 'derived',
                },
                {
                  kind: 'motif',
                  title: '越界织线',
                  body: '陪伴轨单场整理不该产出织线条目，这是越界测试。',
                  provenance: 'derived',
                },
              ],
              us: { changed: false },
            }),
          }
        },
      },
    })

    expect(seenSystem).toContain('本场只产出 verbatim / note')
    expect(seenSystem).toContain('"kind":"verbatim|note"')
    expect(seenSystem).not.toContain('"kind":"decision|verbatim|note"')
    expect(res.warnings.filter((w) => w.includes('单场整理不产出'))).toHaveLength(3)
    const created = await Promise.all(res.createdMemoryIds.map((id) => engine.memoryStore.getMemory(id)))
    expect(created.map((m) => m!.kind)).toEqual(['note'])
  })

  it('P2/recall: zero-hit recall returns track-isolated catalogue; includedIds matches rendered hits', async () => {
    const w = await engine.folioStore.createSession({ title: '工作场', workspace: 'ws', preset: 'engineering' })
    const c = await engine.folioStore.createSession({ title: '陪伴场', workspace: 'companionroom', preset: 'companion' })
    const workMem = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '工作轨目录条目',
      body: '一条在工作轨可见的手记正文。',
      provenance: 'derived',
      originSessionId: w.meta.id,
    })
    await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '陪伴轨目录条目',
      body: '一条只在陪伴轨可见的手记正文。',
      provenance: 'derived',
      originSessionId: c.meta.id,
    })
    const miss = await engine.recall({ sessionId: w.meta.id, query: '完全不匹配的搜索词', callerPreset: 'engineering' })
    expect(miss.text).toContain('记忆库目录')
    expect(miss.text).toContain(workMem.id)
    expect(miss.text).not.toContain('陪伴轨目录条目')
    expect(miss.includedCount).toBeGreaterThanOrEqual(1)

    const mkHit = (id: string, title: string, body: string): RankedMemoryHit => ({
      memory: {
        id,
        kind: 'note',
        track: 'work',
        title,
        body,
        provenance: 'derived',
        originSessionId: 'ns-20261210-abc123',
        originTurnIds: ['turn-1'],
        originSceneIds: [],
        workspace: '',
        binding: 'detached',
        status: 'active',
        tones: [],
        pinned: false,
        supersedes: [],
        digestedIds: [],
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
        filePath: '',
      },
      score: 1,
      neighborhood: { memoryId: id, edges: [] },
    })
    const h1 = mkHit('id-a', '甲一', '短一')
    const h2 = mkHit('id-b', '乙一', '很'.repeat(200))
    const h3 = mkHit('id-c', '丙一', '短三')
    const blockText = (h: RankedMemoryHit): string =>
      `- [note|derived|active] ${h.memory.title}（来源:ns-20261210-abc123#turn-1）\n  ${h.memory.body}`
    const budget = estimateTokens(blockText(h1)) + estimateTokens(blockText(h3)) + 2
    const payload = renderRecallPayload({ hits: [h1, h2, h3], budgetTokens: budget })
    expect(payload.includedIds).toEqual(['id-a', 'id-c'])
    expect(payload.includedCount).toBe(2)
    expect(payload.omittedCount).toBe(1)
  })

  it('limits active pinned memories to 3 per track and rejects the 4th with a clear error', async () => {
    const s = await engine.folioStore.createSession({ title: '置顶上限测试', workspace: 'ws', preset: 'engineering' })
    const make = async (track: 'work' | 'companion', i: number) =>
      engine.memoryStore.createMemory({
        kind: 'note',
        track,
        title: `${track} 置顶测试手记 ${String(i)}`,
        body: `这是${track}轨用于置顶上限测试的第 ${String(i)} 条手记正文。`,
        provenance: 'derived',
        originSessionId: s.meta.id,
      })
    for (let i = 1; i <= 3; i += 1) {
      const m = await make('work', i)
      await expect(engine.memoryStore.setPinned(m.id, true)).resolves.not.toBeNull()
    }
    const fourthWork = await make('work', 4)
    await expect(engine.memoryStore.setPinned(fourthWork.id, true)).rejects.toThrow('置顶已达上限')
    expect((await engine.memoryStore.getMemory(fourthWork.id))?.pinned).toBe(false)

    // The other track keeps its own 3 slots
    const comp = await make('companion', 1)
    await expect(engine.memoryStore.setPinned(comp.id, true)).resolves.not.toBeNull()
  })

  it('shelf qualification + deleteEmptySession guard remove only traceless, memory-less drafts', async () => {
    const draft = await engine.folioStore.createSession({ title: '空草稿会话', workspace: 'ws', preset: 'general' })
    expect(sessionQualifiesForShelf((await engine.folioStore.readFolio(draft.meta.id))!, 0)).toBe(false)
    await engine.folioStore.appendTurn(draft.meta.id, {
      turn: 1,
      userText: '只是随手试了一句。',
      assistantText: '好。',
    })
    expect(await engine.folioStore.hasSession(draft.meta.id)).toBe(true)
    const del = await engine.deleteEmptySession(draft.meta.id)
    expect(del.deleted).toBe(true)
    expect(await engine.folioStore.hasSession(draft.meta.id)).toBe(false)
    expect(await engine.folioStore.listTurns(draft.meta.id)).toEqual([])

    const formed = await engine.folioStore.createSession({ title: '有此刻页的会话', workspace: 'ws', preset: 'general' })
    await engine.folioStore.updatePage(formed.meta.id, { now: '我正在写一条主线任务。' }, { turn: 1 })
    const formedFolio = (await engine.folioStore.readFolio(formed.meta.id))!
    expect(sessionQualifiesForShelf(formedFolio, 0)).toBe(true)
    await expect(engine.deleteEmptySession(formed.meta.id)).rejects.toThrow('拒绝物理删除')

    const withMemory = await engine.folioStore.createSession({ title: '有记忆的会话', workspace: 'ws', preset: 'general' })
    await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '记忆让会话成册',
      body: '有记忆的会话会自动成册上架。',
      provenance: 'derived',
      originSessionId: withMemory.meta.id,
      workspace: 'ws',
    })
    const memFolio = (await engine.folioStore.readFolio(withMemory.meta.id))!
    expect(sessionQualifiesForShelf(memFolio, 1)).toBe(true)
    await expect(engine.deleteEmptySession(withMemory.meta.id)).rejects.toThrow('拒绝物理删除')
  })

  it('autolink suppresses generic editorial tones while preserving genuine rare motifs and content overlap', async () => {
    const s1 = await engine.folioStore.createSession({ title: '无关主题甲', workspace: 'ws-a', preset: 'engineering' })
    const s2 = await engine.folioStore.createSession({ title: '无关主题乙', workspace: 'ws-b', preset: 'engineering' })
    const s3 = await engine.folioStore.createSession({ title: '同主题丙', workspace: 'ws-c', preset: 'engineering' })

    const m1 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '数据库索引迁移要点',
      body: '在 PostgreSQL 表结构调整时，新增复合索引应避免全表锁阻塞线上查询。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws-a',
      tones: ['克制', '取舍', '边界'],
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '商经法真题与错题本安排',
      body: '民法与商经法交替推进，每天固定两小时刷商经法真题并整理错题本。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws-b',
      tones: ['克制', '取舍', '边界', '错题复盘'],
    })
    const m3 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '商经法错题本复盘节奏',
      body: '商经法真题刷完后按章归档错题本，复盘高频考点，避免重复掉进法条陷阱。',
      provenance: 'derived',
      originSessionId: s3.meta.id,
      workspace: 'ws-c',
      tones: ['克制', '错题复盘'],
    })

    const inferred = inferAllMemoryLinks([m1, m2, m3])
    const m1Targets = (inferred.get(m1.id) ?? []).map((x) => x.targetId)
    expect(m1Targets).not.toContain(m2.id)
    const m2Links = inferred.get(m2.id) ?? []
    expect(m2Links.map((x) => x.targetId)).toContain(m3.id)
    expect(m2Links.find((x) => x.targetId === m3.id)?.reason).toContain('错题复盘')
  })

  it('companion digest prompt centers on the user herself and explicitly flags small guesses/questions as tentative', async () => {
    const compSession = await engine.folioStore.createSession({
      title: '夜里轻聊与随笔',
      workspace: 'dshcompanion',
      preset: 'companion',
    })
    await engine.folioStore.appendTurn(compSession.meta.id, {
      turn: 1,
      userText: '今晚写了两段短句又删掉了，总觉得有点累，但说不上来是不是在躲什么。',
      assistantText: '那就先歇着，不急着把那句话逼出来。',
    })

    let capturedSystem = ''
    const fakeLlm: LlmClient = {
      completeText: async (req) => {
        capturedSystem = req.system
        return { text: JSON.stringify({ memories: [], us: { changed: false, reason: 'no change' }, revisit: null }) }
      },
    }
    await engine.digestRunner.digestSession({ sessionId: compSession.meta.id, llm: fakeLlm })
    expect(capturedSystem).toContain('verbatim（原话）门槛极高')
    expect(capturedSystem).toContain('严禁把流程推进指令')
    expect(capturedSystem).toContain('小推测或想留心记住的小疑问')
    expect(capturedSystem).toContain('绝不把疑惑写成板上钉钉的判断')
  })

  it('Runtime settings: backgroundModel defaults empty, validates provider/model specs, and follows precedence', async () => {
    expect(parseBackgroundModelSpec('')).toBeNull()
    expect(parseBackgroundModelSpec('deepseek/deepseek-chat')).toEqual({
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(parseBackgroundModelSpec('openrouter/google/gemini-2.5-flash')).toEqual({
      provider: 'openrouter',
      model: 'google/gemini-2.5-flash',
    })
    expect(parseBackgroundModelSpec('missing-slash')).toBeNull()
    expect(parseBackgroundModelSpec('bad /model')).toBeNull()

    const initial = await engine.getRuntimeSettings()
    expect(initial.effective.backgroundModel).toBe('')
    expect(initial.sources.backgroundModel).toBe('default')

    const saved = await engine.updateRuntimeSettings({
      values: { backgroundModel: 'deepseek/deepseek-chat' },
    })
    expect(saved.effective.backgroundModel).toBe('deepseek/deepseek-chat')
    expect(saved.sources.backgroundModel).toBe('file')

    await expect(
      engine.updateRuntimeSettings({ values: { backgroundModel: 'not-a-valid-model' } }),
    ).rejects.toThrow(SettingsValidationError)

    const cleared = await engine.updateRuntimeSettings({
      values: { backgroundModel: '' },
    })
    expect(cleared.effective.backgroundModel).toBe('')
  })

  it('smartRecallExcerpt preserves tail redlines, id:<memoryId> fetches lossless body, and previewRecall is read-only', async () => {
    const longBody = `${'这是一段用于测试长文召回摘要截断行为的背景铺垫说明。'.repeat(16)}最后务必记住：绝对不要直接覆盖生产目录，切勿跳过备份步骤。`
    const excerpt = smartRecallExcerpt(longBody, 220)
    expect(excerpt).toContain('绝对不要直接覆盖生产目录')

    const s = await engine.folioStore.createSession({ title: '直取与预览测试', workspace: 'ws', preset: 'engineering' })
    const m = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '长文红线核对清单',
      body: longBody,
      provenance: 'derived',
      originSessionId: s.meta.id,
      workspace: 'ws',
    })

    // Read-only preview does not increment recallCount
    const preview = await engine.previewRecall({ query: '红线 核对', track: 'work' })
    expect(preview.hits.length).toBe(1)
    expect(preview.hits[0]!.id).toBe(m.id)
    expect(preview.hits[0]!.excerpt).toContain('绝对不要直接覆盖生产目录')
    expect((await engine.memoryStore.getMemory(m.id))?.recallCount ?? 0).toBe(0)

    // Direct id:<memoryId> returns full untruncated body and records recall
    const direct = await engine.recall({
      sessionId: s.meta.id,
      query: `id:${m.id}`,
      callerPreset: 'engineering',
    })
    expect(direct.includedCount).toBe(1)
    expect(direct.text).toContain('【单卡原文直取')
    expect(direct.text).toContain('绝对不要直接覆盖生产目录')
    expect((await engine.memoryStore.getMemory(m.id))?.recallCount).toBe(1)

    // Zero-hit catalog exposes exact `query: "id:<...>"` syntax
    const zeroHit = await engine.recall({
      sessionId: s.meta.id,
      query: '完全不存在的关键词xyz',
      callerPreset: 'engineering',
    })
    expect(zeroHit.text).toContain('query: "id:')

    // Archived (cold) memory: hidden from default BM25 recall, but directly readable via id:<id> with [archived] marker
    await engine.setMemoryArchived(m.id, true)
    const coldBm25 = await engine.recall({
      sessionId: s.meta.id,
      query: '红线 核对',
      callerPreset: 'engineering',
    })
    expect(coldBm25.text).not.toContain('长文红线核对清单')
    const coldDirect = await engine.recall({
      sessionId: s.meta.id,
      query: `id:${m.id}`,
      callerPreset: 'engineering',
    })
    expect(coldDirect.includedCount).toBe(1)
    expect(coldDirect.text).toContain('|archived]')
    expect(coldDirect.text).toContain('绝对不要直接覆盖生产目录')
  })

  it('smartRecallExcerpt enforces strict hard maxChars and code-point safety across 120/220/340, punctuationless, and emoji inputs', () => {
    const hasLoneSurrogate = (s: string): boolean => {
      for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i)
        if (c >= 0xd800 && c <= 0xdbff) {
          const next = s.charCodeAt(i + 1)
          if (!(next >= 0xdc00 && next <= 0xdfff)) return true
          i += 1
        } else if (c >= 0xdc00 && c <= 0xdfff) {
          return true
        }
      }
      return false
    }

    const withRedline = `${'这是一段用于验证摘要严格上限的背景说明文本。'.repeat(20)}最后务必记住：绝对不要覆盖正式库路径 E:\\Vault\\prod。`
    for (const limit of [120, 220, 340]) {
      const out = smartRecallExcerpt(withRedline, limit)
      expect(Array.from(out).length).toBeLessThanOrEqual(limit)
      expect(hasLoneSurrogate(out)).toBe(false)
      expect(out).toContain('要点：')
    }

    const noPunct = '字'.repeat(500)
    for (const limit of [120, 220, 340]) {
      const out = smartRecallExcerpt(noPunct, limit)
      expect(Array.from(out).length).toBeLessThanOrEqual(limit)
      expect(out.endsWith('…')).toBe(true)
    }

    const emojiBody = `${'🌸'.repeat(199)}🔥${'✨'.repeat(200)}`
    for (const limit of [120, 220, 340]) {
      const out = smartRecallExcerpt(emojiBody, limit)
      expect(Array.from(out).length).toBeLessThanOrEqual(limit)
      expect(hasLoneSurrogate(out)).toBe(false)
    }
  })

  it('previewRecall stays strictly aligned with live recall ranking and budget while remaining read-only', async () => {
    const s = await engine.folioStore.createSession({ title: '同源一致性测试', workspace: 'ws', preset: 'engineering' })
    const m1 = await engine.memoryStore.createMemory({
      kind: 'decision',
      track: 'work',
      title: '同源召回排序主决策',
      body: '同源召回必须共享一套 BM25 打分与预算装配逻辑，防止预览与真实结果漂移。',
      provenance: 'original',
      originSessionId: s.meta.id,
      workspace: 'ws',
    })
    const m2 = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '同源召回补充手记',
      body: '关于同源召回的补充说明，权重应低于同名决定卡。',
      provenance: 'derived',
      originSessionId: s.meta.id,
      workspace: 'ws',
    })

    const preview = await engine.previewRecall({ query: '同源召回', track: 'work' })
    const live = await engine.recall({
      sessionId: s.meta.id,
      query: '同源召回',
      callerPreset: 'engineering',
    })

    expect(preview.includedCount).toBe(live.includedCount)
    expect(preview.omittedCount).toBe(live.omittedCount)
    expect(preview.hits.map((h) => h.id)).toEqual([m1.id, m2.id])
    expect(live.text.indexOf(m1.title)).toBeLessThan(live.text.indexOf(m2.title))
    // Preview did not touch recallCount, while live recall incremented both included memories once
    expect((await engine.memoryStore.getMemory(m1.id))?.recallCount).toBe(1)
    expect((await engine.memoryStore.getMemory(m2.id))?.recallCount).toBe(1)
  })

  it('slims assistant verbosity to a compact anchor in digest prompts while prioritizing user turns and core-turn consolidation', async () => {
    const noisyReply = [
      '## 方案说明',
      '我给你准备了三个选项：A 是暖草纸、B 是夏夜紫藤、C 是深林绿。',
      '```ts\nconst giantCodeWall = "' + 'x'.repeat(500) + '"\n```',
      '![预览图](preview.png)',
      '- 如果选 B，我就把背景改成温暖暮紫色并保留苔绿点缀。',
    ].join('\n')
    const anchor = formatAssistantAnchorForDigest(noisyReply, 160)
    expect(Array.from(anchor).length).toBeLessThanOrEqual(160)
    expect(anchor).toContain('〔代码略〕')
    expect(anchor).not.toContain('giantCodeWall')
    expect(anchor).not.toContain('preview.png')

    const s = await engine.folioStore.createSession({ title: '非对称整理测试', workspace: 'ws', preset: 'companion' })
    await engine.folioStore.appendTurn(s.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      userText: '我觉得夜间可以带一点夏夜温暖的暮紫色，不要太冷硬。',
      assistantText: noisyReply,
      actions: ['read_file', 'write_file'],
    })
    let seenSystem = ''
    let seenUser = ''
    await engine.digestSession({
      sessionId: s.meta.id,
      llm: {
        async completeText(req) {
          seenSystem = req.system
          seenUser = req.user
          return { text: JSON.stringify({ memories: [], us: { changed: false } }) }
        },
      },
    })
    expect(seenSystem).toContain('拿主意 / 改方向 / 发生替代')
    expect(seenSystem).toContain('助手锚点')
    expect(seenUser).toContain('用户原话：我觉得夜间可以带一点夏夜温暖的暮紫色')
    expect(seenUser).toContain('助手锚点（仅作对照）')
    expect(seenUser).not.toContain('giantCodeWall')
    expect(seenUser).not.toContain('工具：[read_file')
  })

  it('injects pure user-authored recent echo stream into companion standing snapshots only, skipping commands, sealed, and work turns', async () => {
    const filtered = selectRecentUserEchoLines([
      { dateLabel: '12-23', text: '同意，执行' },
      { dateLabel: '12-23', text: '/compact' },
      { dateLabel: '12-23', text: '1、B  2、可以' },
      { dateLabel: '12-23', text: '今晚散步回来吹了会儿洞箫，突然觉得节奏慢下来真舒服。' },
      { dateLabel: '12-23', text: '今晚散步回来吹了会儿洞箫，突然觉得节奏慢下来真舒服。' },
      { dateLabel: '12-22', text: '最近一直在给草园博客调宣纸底色，想留出安静的呼吸感。' },
    ])
    expect(filtered).toHaveLength(2)
    expect(filtered[0]?.text).toContain('洞箫')
    expect(filtered[1]?.text).toContain('宣纸底色')

    const now = new Date('2026-12-24T00:00:00.000Z')
    const oldCompanion = await engine.folioStore.createSession({
      title: '前几天散步闲聊',
      workspace: 'companionroom',
      preset: 'companion',
      date: new Date('2026-12-22T12:00:00.000Z'),
    })
    await engine.folioStore.appendTurn(oldCompanion.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      now: new Date('2026-12-22T12:05:00.000Z'),
      userText: '晚饭后带小狗在楼下转了两圈，风吹过来特别舒服。',
      assistantText: '这是绝对不能出现在近期原话水流里的助手回复段落。',
    })
    const sealedCompanion = await engine.folioStore.createSession({
      title: '已封存陪伴场',
      workspace: 'companionroom',
      preset: 'companion',
      date: new Date('2026-12-23T10:00:00.000Z'),
    })
    await engine.folioStore.appendTurn(sealedCompanion.meta.id, {
      turn: 1,
      turnId: 'turn-1',
      now: new Date('2026-12-23T10:05:00.000Z'),
      userText: '这是物理封存后的绝密倾诉原话，绝不可泄漏进水流。',
      assistantText: '收到。',
    })
    await engine.sealSession(sealedCompanion.meta.id, sealedCompanion.meta.shortId, now)

    const curCompanion = await engine.folioStore.createSession({
      title: '今夜新陪伴场',
      workspace: 'companionroom',
      preset: 'companion',
      date: now,
    })
    const curWork = await engine.folioStore.createSession({
      title: '今夜新工作场',
      workspace: 'ws',
      preset: 'engineering',
      date: now,
    })

    const compSnap = await engine.getStandingSnapshot(curCompanion.meta.id, { now })
    const compSnapAgain = await engine.getStandingSnapshot(curCompanion.meta.id, { now })
    expect(compSnap.text).toBe(compSnapAgain.text)
    expect(compSnap.text).toContain('【近期原话水流')
    expect(compSnap.text).toContain('晚饭后带小狗在楼下转了两圈')
    expect(compSnap.text).not.toContain('助手回复段落')
    expect(compSnap.text).not.toContain('绝密倾诉原话')

    // Work track never injects companion recent user echo
    const workSnap = await engine.getStandingSnapshot(curWork.meta.id, { now })
    expect(workSnap.text).not.toContain('【近期原话水流')
    expect(workSnap.text).not.toContain('带小狗')
  })
})
