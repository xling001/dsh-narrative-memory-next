import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Consolidator } from '../src/consolidator/index.js'
import { buildStep2HorizonPrompt, PROMPT_VERSION } from '../src/consolidator/prompts.js'
import type {
  ConsolidationLlmClient,
  ConsolidationLlmRequest,
} from '../src/consolidator/index.js'
import { ClaimsStore, GlobalStore } from '../src/global-store/index.js'
import { createVaultPaths } from '../src/paths.js'
import { SessionStore } from '../src/session-store/index.js'
import { SessionMailbox } from '../src/session-store/mailbox.js'

describe('M5 step-wise consolidator', () => {
  let tempDir: string
  let sessionStore: SessionStore
  let globalStore: GlobalStore
  let claimsStore: ClaimsStore

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-nm-v2-m5-'))
    const paths = createVaultPaths(join(tempDir, 'NarrativeVault'))
    sessionStore = new SessionStore(paths)
    globalStore = new GlobalStore(paths)
    claimsStore = new ClaimsStore(paths)
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('runs 3-step focused calls with DSH reasoning throttle, feeds human Horizon diff, enforces Hard Gates & quotas, and digests motif', async () => {
    // Seed existing Horizon edited by human + 1 existing old claim + 1 existing L1 verbatim
    await globalStore.writeHorizon({
      body: '我先把旧版视界记在这里，等下一场工程收尾再看。',
      actor: 'model',
    })
    await globalStore.writeHorizon({
      body: '我先把旧版视界记在这里，节奏放稳一点，不急着凑故事。',
      actor: 'human',
      reason: '人类微调语气',
    })

    const oldClaim = await claimsStore.upsertClaim({
      entity: 'project:dsh-narrative-memory',
      attribute: 'buffer_dir_exists',
      value: 'false',
      statement: '旧判断：buffer 未建',
      provenance: 'original',
      originSessionId: 'ns-20261206-old001',
      binding: 'project',
      projectSlug: 'dsh-narrative-memory',
    })

    const existingL1 = await globalStore.createMemory({
      kind: 'verbatim',
      title: '之前那次查日志',
      body: '上次查日志时她说“别猜，直接看真实输出”。',
      quote: '别猜，直接看真实输出',
      provenance: 'original',
      originSessionId: 'ns-20261206-old001',
      binding: 'detached',
      shortId: '11aa',
    })

    // Create engineering session with verified raw turn + scene
    const meta = await sessionStore.createSession({
      title: '核对采样吞行并推进 Phase 2',
      projectSlug: 'dsh-narrative-memory',
      preset: 'engineering',
      date: new Date('2026-12-07T10:00:00.000Z'),
      shortId: 'm501aa',
    })
    await sessionStore.appendTurn(meta.id, {
      turnId: 'turn-18',
      turn: 18,
      userText: '核对过 ls 了，其实是输出采样吞了一行，目录早就建好了。',
      assistantText: '已确认并更正旧判断。',
      actions: ['run_command: ls NarrativeVault/'],
    })
    const scene = await sessionStore.appendScene(meta.id, {
      turn: 18,
      turnId: 'turn-18',
      title: '第18轮澄清',
      slug: '澄清采样吞行',
      quote: '其实是输出采样吞了一行，目录早就建好了',
      toolRef: 'run_command: ls NarrativeVault/',
      body: '第 18 轮核对 ls 后确认其实是输出采样吞了一行。',
      shortId: 's18a',
    })

    const recordedRequests: ConsolidationLlmRequest[] = []
    const mockLlm: ConsolidationLlmClient = {
      async completeText(req) {
        recordedRequests.push(req)
        if (req.step === 'claims') {
          return {
            provider: 'mock',
            model: 'mock-fast',
            text: JSON.stringify({
              claimUpdates: [
                {
                  entity: 'project:dsh-narrative-memory',
                  attribute: 'buffer_dir_exists',
                  value: 'true',
                  statement: '第 18 轮 ls 核对目录已存在，实为采样吞行',
                  provenance: 'original',
                  originTurnId: 'turn-18',
                  originSceneIds: [scene.id],
                  action: 'supersede',
                  correctionNote: '原来这么以为目录未建，后来发现不是：是输出采样吞了一行。',
                },
                {
                  entity: 'project:dsh-narrative-memory',
                  attribute: 'echo_should_reject',
                  value: 'bad',
                  statement: '来自回声的错误判断',
                  provenance: 'echo',
                },
              ],
            }),
          }
        }
        if (req.step === 'horizon') {
          return {
            provider: 'mock',
            model: 'mock-fast',
            text: JSON.stringify({
              decision: 'rewrite',
              reason: '顺着人类微调后的稳健节奏，记录第 18 轮翻案教训',
              body: '我沿着上一页稳下来的节奏继续往前走。原来这么以为目录没建，第 18 轮核对真实命令行回执后才确认是输出采样吞了一行——这提醒我以后拿不准就先查真实原料，绝不顺着旧摘要往下编。',
            }),
          }
        }
        return {
          provider: 'mock',
          model: 'mock-fast',
          text: JSON.stringify({
            memories: [
              {
                kind: 'verbatim',
                title: '第18轮原话澄清',
                body: '第 18 轮核对目录时她说“其实是输出采样吞了一行，目录早就建好了”。',
                quote: '其实是输出采样吞了一行，目录早就建好了',
                provenance: 'original',
                originSceneIds: [scene.id],
                originTurnIds: ['turn-18'],
                binding: 'session',
              },
              {
                kind: 'verbatim',
                title: '编造原话应被拒',
                body: '她根本没说过这句编造的话。',
                quote: '把整个仓库删了重写',
                provenance: 'original',
                originTurnIds: ['turn-18'],
              },
              {
                kind: 'dream',
                title: '工程预设禁止做梦',
                body: '仿佛终端在梦里闪烁，并非实事。',
                provenance: 'derived',
              },
              {
                kind: 'motif',
                title: '以真实输出为准的习惯',
                body: '把之前查日志和今天第 18 轮翻案串在一起看，我每次真正站稳脚跟都是因为回到了真实输出本身。',
                provenance: 'derived',
                motifSources: [{ sourceId: existingL1.memory!.id, clause: '上次查日志说别猜直接看真实输出' }],
                binding: 'detached',
                tinted: true,
                tones: ['清醒'],
              },
            ],
            portraitUpdate: { changed: false },
          }),
        }
      },
    }

    const consolidator = new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      llm: mockLlm,
    })

    const report = await consolidator.consolidateSession(meta.id)
    expect(report.status).toBe('completed')
    expect(report.promptVersion).toBe(PROMPT_VERSION)
    expect(report.promotedThroughTurn).toBe(18)
    expect(report.llmCallsCount).toBe(3)
    expect(report.horizonDecision).toBe('rewrite')
    expect(report.claimsChecked).toBe(1)
    expect(report.claimsUpdated).toBe(1)
    expect(report.claimsSuperseded).toEqual([oldClaim.claim.id])
    expect(report.memoriesCreated).toHaveLength(1) // 1 verified verbatim; R2: motif is off on the work track
    expect(report.memoriesRejected.length).toBeGreaterThanOrEqual(2) // forged verbatim + dream blocked
    expect(report.motifDigestedIds).toEqual([])
    expect(report.warnings.some((w) => w.includes('motif'))).toBe(true)

    // Verify all 3 LLM calls respected DSH reasoning throttle + Step 2 received human edit diff
    for (const req of recordedRequests) {
      expect(req.reasoningEffort).toBe('low')
      expect(req.thinkingBudget).toBeLessThanOrEqual(1024)
      expect(req.maxOutputTokens).toBeGreaterThanOrEqual(12_000)
    }
    const step2Req = recordedRequests.find((r) => r.step === 'horizon')!
    expect(step2Req.user).toContain('人类刚刚亲手微调了上一页 Horizon')
    expect(step2Req.user).not.toContain('【首版提示】')
    expect(step2Req.user).toContain('节奏放稳一点')
    const step3Req = recordedRequests.find((r) => r.step === 'memories')!
    expect(step3Req.system).toContain('能从产物文件里直接读到的东西')
    expect(step3Req.user).toContain('【本场已记入判断账本】')
    const step1Req = recordedRequests.find((r) => r.step === 'claims')!
    expect(step1Req.system).toContain('能从产物文件里直接读到的东西')

    expect((await sessionStore.getSessionMeta(meta.id)).status).toBe('promoted')

    // Archive cascade cools session-bound verbatim & keeps the detached one active
    const cascade = await consolidator.archiveAndCascade(meta.id)
    expect(cascade.cooledMemories).toBe(1)
    const stillActive = await globalStore.listMemories()
    expect(stillActive.some((m) => m.id === existingL1.memory!.id)).toBe(true)
    expect(stillActive.some((m) => m.title === '第18轮原话澄清')).toBe(false)
  })

  it('enforces Failure Three-Nos (writes 0 bytes on failure) and opens circuit breaker after 2 consecutive failures', async () => {
    const meta = await sessionStore.createSession({
      title: '失败三不原则与熔断测试',
      projectSlug: 'dsh-narrative-memory',
      preset: 'engineering',
      shortId: 'm502bb',
    })
    await sessionStore.appendTurn(meta.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '跑一下测试',
      assistantText: '已完成',
    })

    let callCount = 0
    const failingLlm: ConsolidationLlmClient = {
      async completeText(req) {
        callCount += 1
        if (req.step === 'claims') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({
              claimUpdates: [
                {
                  entity: 'project:dsh-narrative-memory',
                  attribute: 'should_not_commit',
                  value: 'nope',
                  statement: '步骤2失败时绝不应落盘',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                },
              ],
            }),
          }
        }
        throw new Error('simulated upstream timeout on step 2')
      },
    }

    const consolidator = new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      llm: failingLlm,
    })

    // Failure #1: Three-Nos verified (no claims written, no Horizon written, status still dirty, turns intact)
    const r1 = await consolidator.consolidateSession(meta.id)
    expect(r1.status).toBe('failed')
    expect(await claimsStore.listClaims()).toHaveLength(0)
    expect(await globalStore.readHorizon()).toBeNull()
    expect((await sessionStore.getSessionMeta(meta.id)).status).toBe('dirty')
    expect((await sessionStore.listTurns(meta.id))).toHaveLength(1)
    expect(consolidator.isCircuitOpen()).toBe(false)

    // Failure #2 -> opens circuit breaker
    const r2 = await consolidator.consolidateSession(meta.id)
    expect(r2.status).toBe('failed')
    expect(consolidator.isCircuitOpen()).toBe(true)

    // Attempt #3 -> immediately blocked with `circuit_open` without calling LLM
    const callsBefore = callCount
    const r3 = await consolidator.consolidateSession(meta.id)
    expect(r3.status).toBe('circuit_open')
    expect(callCount).toBe(callsBefore)
  })

  it('respects local-only / session-only capture modes and legal no_change outcome', async () => {
    const localMeta = await sessionStore.createSession({
      title: '一次性脚本',
      projectSlug: 'dsh-narrative-memory',
      mode: 'local-only',
      shortId: 'm503cc',
    })
    const stdMeta = await sessionStore.createSession({
      title: '平淡工程微调',
      projectSlug: 'dsh-narrative-memory',
      preset: 'engineering',
      shortId: 'm504dd',
    })
    await globalStore.writeHorizon({ body: '我当前保持原样。', actor: 'model' })

    const noChangeLlm: ConsolidationLlmClient = {
      async completeText(req) {
        if (req.step === 'claims') return { provider: 'm', model: 'm', text: '{"claimUpdates":[]}' }
        if (req.step === 'horizon') {
          return { provider: 'm', model: 'm', text: '{"decision":"no_change","reason":"平淡微调，不必改"}' }
        }
        return { provider: 'm', model: 'm', text: '{"memories":[],"portraitUpdate":{"changed":false}}' }
      },
    }

    const consolidator = new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      llm: noChangeLlm,
    })

    const skipped = await consolidator.consolidateSession(localMeta.id)
    expect(skipped.status).toBe('skipped_mode')
    expect(skipped.llmCallsCount).toBe(0)

    await sessionStore.appendTurn(stdMeta.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '顺手看了一眼版本状态。',
      assistantText: '一切正常。',
    })
    const nc = await consolidator.consolidateSession(stdMeta.id)
    expect(nc.status).toBe('no_change')
    expect(nc.horizonDecision).toBe('no_change')
    expect((await globalStore.readHorizon())?.consecutiveNoChangeCount).toBe(1)

    // Phase 2.10 Bug B4: Zero-delta second call exits early with 0 LLM calls!
    const zeroDelta = await consolidator.consolidateSession(stdMeta.id)
    expect(zeroDelta.status).toBe('no_change')
    expect(zeroDelta.llmCallsCount).toBe(0)
  })

  it('P0-3: advances promotedThroughTurn cursor so second consolidation feeds ONLY newly added turns 11..15', async () => {
    const meta = await sessionStore.createSession({
      title: '增量游标防重复提炼测试',
      projectSlug: 'dsh-narrative-memory',
      preset: 'engineering',
      shortId: 'm505ee',
    })

    for (let t = 1; t <= 10; t += 1) {
      await sessionStore.appendTurn(meta.id, {
        turnId: `turn-${String(t)}`,
        turn: t,
        userText: `第 ${String(t)} 轮前半段对话标记_EARLY_${String(t)}`,
        assistantText: `收到第 ${String(t)} 轮`,
      })
    }

    const seenTurnPrompts: string[] = []
    const trackingLlm: ConsolidationLlmClient = {
      async completeText(req) {
        if (req.step === 'claims') {
          seenTurnPrompts.push(req.user)
          return { provider: 'm', model: 'm', text: '{"claimUpdates":[]}' }
        }
        if (req.step === 'horizon') {
          return { provider: 'm', model: 'm', text: '{"decision":"no_change","reason":"增量测试"}' }
        }
        return { provider: 'm', model: 'm', text: '{"memories":[],"portraitUpdate":{"changed":false}}' }
      },
    }

    const consolidator = new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      llm: trackingLlm,
    })

    // First consolidation: feeds turns 1..10, advances cursor to 10
    const first = await consolidator.consolidateSession(meta.id)
    expect(first.promotedThroughTurn).toBe(10)
    expect((await sessionStore.getSessionMeta(meta.id)).promotedThroughTurn).toBe(10)
    expect(seenTurnPrompts[0]).toContain('EARLY_1')
    expect(seenTurnPrompts[0]).toContain('EARLY_10')

    // Continue chatting: turns 11..15
    for (let t = 11; t <= 15; t += 1) {
      await sessionStore.appendTurn(meta.id, {
        turnId: `turn-${String(t)}`,
        turn: t,
        userText: `第 ${String(t)} 轮后半段对话标记_LATE_${String(t)}`,
        assistantText: `收到第 ${String(t)} 轮`,
      })
    }

    // Second consolidation: MUST feed ONLY turns 11..15 (zero turns 1..10 re-fed!)
    const second = await consolidator.consolidateSession(meta.id)
    expect(second.promotedThroughTurn).toBe(15)
    expect((await sessionStore.getSessionMeta(meta.id)).promotedThroughTurn).toBe(15)
    expect(seenTurnPrompts[1]).toContain('LATE_11')
    expect(seenTurnPrompts[1]).toContain('LATE_15')
    expect(seenTurnPrompts[1]).not.toContain('EARLY_1')
    expect(seenTurnPrompts[1]).not.toContain('EARLY_10')
  })

  it('P1-7: archiveProjectAndCascade archives project sessions and cools project/session-bound memories & claims while keeping detached active', async () => {
    const s1 = await sessionStore.createSession({
      title: '项目内会话1',
      projectSlug: 'alpha-project',
      preset: 'engineering',
      shortId: 'p701aa',
    })
    await globalStore.createMemory({
      kind: 'note',
      title: '项目专属结论',
      body: 'alpha-project 使用定制打包脚本。',
      provenance: 'original',
      originSessionId: s1.id,
      binding: 'project',
      projectSlug: 'alpha-project',
      shortId: 'p1a1',
    })
    await globalStore.createMemory({
      kind: 'habit',
      title: '跨项目通用习惯',
      body: '每当切分支前，往往先跑一次类型检查。',
      provenance: 'original',
      originSessionId: s1.id,
      evidenceIds: ['e1', 'e2'],
      evidenceSessionIds: [s1.id, 'ns-20261201-other1'],
      binding: 'detached',
      projectSlug: 'alpha-project',
      shortId: 'p2b2',
    })
    await claimsStore.upsertClaim({
      entity: 'project:alpha-project',
      attribute: 'bundler',
      value: 'custom',
      statement: 'alpha-project 用定制打包器',
      provenance: 'original',
      originSessionId: s1.id,
      binding: 'project',
      projectSlug: 'alpha-project',
    })

    const noopLlm: ConsolidationLlmClient = {
      async completeText() {
        return { provider: 'm', model: 'm', text: '{}' }
      },
    }
    const consolidator = new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      llm: noopLlm,
    })

    const res = await consolidator.archiveProjectAndCascade('alpha-project')
    expect(res.archivedSessions).toBe(1)
    expect(res.cooledMemories).toBe(1)
    expect(res.cooledClaims).toBe(1)
    expect((await sessionStore.getSessionMeta(s1.id)).status).toBe('archived')

    const active = await globalStore.listMemories()
    expect(active.map((m) => m.title)).toEqual(['跨项目通用习惯'])
    expect(await claimsStore.listClaims()).toHaveLength(0)
    expect(await claimsStore.listClaims({ includeCold: true })).toHaveLength(1)
  })

  it('Phase 2.8 P0-2, P0-3 & P0-4: feeds multi-project context, blocks unbacked user-edit Horizon, and atomically rolls back claims.json on Stage B crash', async () => {
    const now = new Date('2026-12-08T04:30:00.000Z')
    // Seed an initial human-imported Horizon (previousText === '' -> latestHumanDiff MUST be null!)
    await globalStore.writeHorizon({
      standing: '常驻底盘：只凭证据说话。',
      season: '初始主线。',
      actor: 'human',
      reason: '首次导入',
      now,
    })

    // Seed another active project session within 72h so multi-project guard triggers
    await sessionStore.createSession({
      title: '陪伴窗口晚安闲聊',
      projectSlug: 'companion-diary',
      preset: 'companion',
      date: now,
      shortId: 'oth01a',
    })

    const target = await sessionStore.createSession({
      title: '核验全局治理',
      projectSlug: 'demo-project',
      preset: 'engineering',
      date: now,
      shortId: 'gov01a',
    })
    await sessionStore.appendTurn(target.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '帮我测一下非字符串 claim 和事务回滚。',
      assistantText: '好的，马上核验。',
    })

    // Case A: Model tries to fabricate user edit ("你把这页剪短了") without human diff -> Hard Gate rejects Horizon,
    // while non-string claim value (boolean) coerces cleanly and multi-project prompt is fed!
    const seenReqs: ConsolidationLlmRequest[] = []
    const llmUnbacked: ConsolidationLlmClient = {
      async completeText(req) {
        seenReqs.push(req)
        if (req.step === 'claims') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({
              claimUpdates: [
                {
                  entity: 'project:demo-project',
                  attribute: 'non_string_bool_flag',
                  value: false,
                  statement: '模型吐出布尔值不会崩溃',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                },
              ],
            }),
          }
        }
        if (req.step === 'horizon') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({
              decision: 'rewrite',
              reason: '测试编造用户删改',
              body: '你把这页剪短了，我顺着你删掉的部分重新写。',
            }),
          }
        }
        return {
          provider: 'mock',
          model: 'mock',
          text: JSON.stringify({ memories: [], portraitUpdate: { changed: false } }),
        }
      },
    }

    const consA = new Consolidator({ sessionStore, globalStore, claimsStore, llm: llmUnbacked })
    const repA = await consA.consolidateSession(target.id, { now })
    expect(repA.status).toBe('completed')
    expect(repA.claimsUpdated).toBe(1)
    expect(repA.horizonDecision).toBe('unchanged')
    expect(repA.hardGateRejections).toContain('horizon: UNBACKED_USER_EDIT_ATTRIBUTION')
    expect(repA.warnings.some((w) => w.includes('非字符串'))).toBe(true)

    const step2Req = seenReqs.find((r) => r.step === 'horizon')!
    expect(step2Req.user).toContain('[companion-diary] 陪伴窗口晚安闲聊')
    expect(step2Req.user).toContain('短会话提示')

    // Case B: Transactional Stage B rollback — B1 writes a new claim, then B2 (writeHorizon) crashes ->
    // claims.json MUST roll back to exact pre-commit state (no half-baked claim left behind)!
    const target2 = await sessionStore.createSession({
      title: 'Stage B 崩溃事务回滚验证',
      projectSlug: 'demo-project',
      preset: 'engineering',
      date: now,
      shortId: 'rb001a',
    })
    await sessionStore.appendTurn(target2.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '触发一次 Stage B 中途异常。',
      assistantText: '准备验证回滚。',
    })
    const claimsBeforeCrash = await claimsStore.listClaims({ includeSuperseded: true, includeCold: true })

    const llmCrash: ConsolidationLlmClient = {
      async completeText(req) {
        if (req.step === 'claims') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({
              claimUpdates: [
                {
                  entity: 'project:demo-project',
                  attribute: 'should_rollback_on_crash',
                  value: 'dirty_half_baked',
                  statement: '若 B2 抛错，此条必须原子回滚',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                },
              ],
            }),
          }
        }
        if (req.step === 'horizon') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({
              decision: 'rewrite',
              reason: '合法重写',
              body: '我把本季主线往前推了一步。',
            }),
          }
        }
        return {
          provider: 'mock',
          model: 'mock',
          text: JSON.stringify({ memories: [], portraitUpdate: { changed: false } }),
        }
      },
    }

    const origWriteHorizon = globalStore.writeHorizon.bind(globalStore)
    globalStore.writeHorizon = async () => {
      throw new Error('simulated disk crash during Horizon commit')
    }
    try {
      const consB = new Consolidator({ sessionStore, globalStore, claimsStore, llm: llmCrash })
      const repB = await consB.consolidateSession(target2.id, { now })
      expect(repB.status).toBe('failed')
    } finally {
      globalStore.writeHorizon = origWriteHorizon
    }

    // Claims ledger MUST be rolled back identically & cursor MUST remain 0!
    const claimsAfterCrash = await claimsStore.listClaims({ includeSuperseded: true, includeCold: true })
    expect(claimsAfterCrash).toHaveLength(claimsBeforeCrash.length)
    expect(claimsAfterCrash.some((c) => c.attribute === 'should_rollback_on_crash')).toBe(false)
    expect((await sessionStore.getSessionMeta(target2.id)).promotedThroughTurn).toBe(0)
  })

  it('Phase 2.9: Consolidator Stage B1 hard-rejects *_status claims and downgrades evidenceRef-less original claims to derived', async () => {
    const now = new Date('2026-12-08T05:10:00.000Z')
    const session = await sessionStore.createSession({
      title: 'Phase 2.9 claims 护栏验证',
      projectSlug: 'demo-project',
      preset: 'engineering',
      date: now,
      shortId: 'p29a01',
    })
    await sessionStore.appendTurn(session.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '检查 claims 拒收瞬时状态栏与 evidenceRef 降级规则。',
      assistantText: '已检查。',
    })

    const mockLlm: ConsolidationLlmClient = {
      async completeText(req) {
        if (req.step === 'claims') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({
              claimUpdates: [
                {
                  entity: 'project:demo-project',
                  attribute: 'memory_tools_status',
                  value: 'ok',
                  statement: '瞬时工具状态应被拒收',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                  evidenceRef: 'turn-1',
                },
                {
                  entity: 'project:demo-project',
                  attribute: 'no_evidence_original_rule',
                  value: 'yes',
                  statement: '缺 evidenceRef 的 original 应降级为 derived',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                },
                {
                  entity: 'project:demo-project',
                  attribute: 'backed_original_rule',
                  value: 'yes',
                  statement: '逐字命中用户原话的 original 保持 original',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                  evidenceRef: '拒收瞬时状态栏与 evidenceRef 降级规则',
                },
                {
                  entity: 'project:demo-project',
                  attribute: 'paraphrased_original_rule',
                  value: 'yes',
                  statement: '改写过的依据不算原话',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                  evidenceRef: 'turn-1: 检查 claims 护栏规则',
                },
                {
                  entity: 'project:demo-project',
                  attribute: 'assistant_original_rule',
                  value: 'yes',
                  statement: '助手自述不算原话',
                  provenance: 'original',
                  originTurnId: 'turn-1',
                  evidenceRef: '已检查。',
                },
              ],
            }),
          }
        }
        if (req.step === 'horizon') {
          return {
            provider: 'mock',
            model: 'mock',
            text: JSON.stringify({ decision: 'no_change', reason: '无需重写' }),
          }
        }
        return {
          provider: 'mock',
          model: 'mock',
          text: JSON.stringify({ memories: [], portraitUpdate: { changed: false } }),
        }
      },
    }

    const cons = new Consolidator({ sessionStore, globalStore, claimsStore, llm: mockLlm })
    const report = await cons.consolidateSession(session.id, { now })
    expect(report.status).toBe('completed')
    expect(report.claimsUpdated).toBe(4)
    expect(
      report.hardGateRejections.some((r) => r.includes('TRANSIENT_STATUS_ATTRIBUTE_FORBIDDEN')),
    ).toBe(true)
    expect(report.warnings.some((w) => w.includes('evidenceRef'))).toBe(true)

    const saved = await claimsStore.listClaims()
    expect(saved.some((c) => c.attribute === 'memory_tools_status')).toBe(false)
    expect(saved.find((c) => c.attribute === 'no_evidence_original_rule')?.provenance).toBe('derived')
    expect(saved.find((c) => c.attribute === 'backed_original_rule')?.provenance).toBe('original')
    expect(saved.find((c) => c.attribute === 'paraphrased_original_rule')?.provenance).toBe('derived')
    expect(saved.find((c) => c.attribute === 'assistant_original_rule')?.provenance).toBe('derived')
    expect(saved.find((c) => c.attribute === 'backed_original_rule')?.lastVerifiedAt).toBeDefined()
  })

  it('Phase 2.10 (work track): filters expired Portrait lines before Step 3, injects affirmative style examples, and rolls back Horizon + new memories on B4 crash', async () => {
    const now = new Date('2026-12-08T06:00:00.000Z')
    await globalStore.writeNarrativeStyle({
      version: 3,
      userReferenceLabel: '你',
      writingFloor: { lines: ['用自然直白的第一人称把当下写清。'] },
      contrastExamples: [
        { aspect: '直说', prefer: '改完测试后明显松了口气。', avoid: '这是一次充满意义的深刻对话。', why: '落回具体动作' },
      ],
    })
    await globalStore.writeHorizon({ standing: '底盘不变。', season: '旧本季主线。', actor: 'human', now })
    await globalStore.writePortrait({
      body: ['做事偏好先定边界再写代码。', '三个月前的一次临时加班疲劳 <!-- seen:2026-09-01 -->', '近几天在精简记忆内核 <!-- seen:2026-12-07 -->'].join('\n'),
      actor: 'human',
      now,
    })
    const s = await sessionStore.createSession({
      title: 'Phase 2.10 综合验证',
      projectSlug: 'demo-project',
      preset: 'engineering',
      date: now,
      shortId: 'p210aa',
    })
    await sessionStore.appendTurn(s.id, { turnId: 'turn-1', turn: 1, userText: '把边界先定下来再写代码。', assistantText: '好，我记下来。' })

    const capturedPrompts: ConsolidationLlmRequest[] = []
    const mockLlm: ConsolidationLlmClient = {
      async completeText(req) {
        capturedPrompts.push(req)
        if (req.step === 'claims') return { provider: 'm', model: 'm', text: '{"claimUpdates":[]}' }
        if (req.step === 'horizon') {
          return { provider: 'm', model: 'm', text: JSON.stringify({ decision: 'rewrite', reason: '测试全要素回滚', body: '我正在先定边界再写代码，若 B4 崩溃必须整体回滚。' }) }
        }
        return {
          provider: 'm',
          model: 'm',
          text: JSON.stringify({
            memories: [{ kind: 'note', title: '边界先于代码', body: '这一场先把边界定下来，再动手写代码。', provenance: 'derived' }],
            portraitUpdate: { changed: true, body: '做事偏好先定边界再写代码，节奏稳健。' },
          }),
        }
      },
    }

    const origWritePortrait = globalStore.writePortrait.bind(globalStore)
    globalStore.writePortrait = async () => {
      throw new Error('simulated B4 Portrait write crash')
    }
    try {
      const cons = new Consolidator({ sessionStore, globalStore, claimsStore, llm: mockLlm })
      const failed = await cons.consolidateSession(s.id, { now })
      expect(failed.status).toBe('failed')
    } finally {
      globalStore.writePortrait = origWritePortrait
    }

    const step3Req = capturedPrompts.find((r) => r.step === 'memories')!
    expect(step3Req.user).not.toContain('三个月前的一次临时加班疲劳')
    expect(step3Req.user).toContain('近几天在精简记忆内核')
    expect(step3Req.system).toContain('改完测试后明显松了口气')
    expect(step3Req.system).toContain('不用比喻')

    expect((await globalStore.readHorizon())?.season).toBe('旧本季主线。')
    expect((await globalStore.listMemories()).some((m) => m.title === '边界先于代码')).toBe(false)

    const okRep = await new Consolidator({ sessionStore, globalStore, claimsStore, llm: mockLlm }).consolidateSession(s.id, { now })
    expect(okRep.status).toBe('completed')
    const created = (await globalStore.listMemories()).find((m) => m.title === '边界先于代码')
    expect(created?.track).toBe('work')
    expect(created?.model).toBe('m/m')
  })

  it('R2 (companion track): only Step 3 runs; Horizon, Portrait and claims stay untouched; motif `sources` alias digests and rolls back on crash', async () => {
    const now = new Date('2026-12-08T06:00:00.000Z')
    await globalStore.writeHorizon({ standing: '底盘不变。', season: '工作上的本季主线。', actor: 'human', now })
    await globalStore.writePortrait({ body: '做事偏好先定边界再写代码。', actor: 'human', now })
    const oldMem = await globalStore.createMemory({
      kind: 'verbatim',
      title: '旧现场',
      body: '上次她说“先看真实日志”。',
      quote: '先看真实日志',
      provenance: 'derived',
      originSessionId: 'ns-20261201-old001',
      binding: 'detached',
      preset: 'companion',
      tinted: true,
      tones: ['清醒'],
      shortId: 'aa99',
    })
    expect(oldMem.memory?.track).toBe('companion')
    const s = await sessionStore.createSession({ title: '夜里聊天', projectSlug: 'demo-project', preset: 'companion', date: now, shortId: 'cmp01a' })
    await sessionStore.appendTurn(s.id, { turnId: 'turn-1', turn: 1, userText: '今天有点累，想随便聊聊。', assistantText: '好，我在。' })

    const steps: string[] = []
    const mockLlm: ConsolidationLlmClient = {
      async completeText(req) {
        steps.push(req.step)
        return {
          provider: 'm',
          model: 'm',
          text: JSON.stringify({
            memories: [
              {
                kind: 'motif',
                title: '用 sources 别名消化',
                body: '把之前先看真实日志那次和今天串起来，我越来越习惯先看她当下的样子再开口。',
                provenance: 'derived',
                sources: [{ sourceId: oldMem.memory!.id, clause: '上次说先看真实日志' }],
              },
            ],
            portraitUpdate: { changed: true, body: '这一句不该写进工作画像。' },
            usUpdate: { changed: true, body: '她今天，说累了也还是陪我把话说完。', reason: '新的观察' },
          }),
        }
      },
    }

    const origAdvance = sessionStore.advancePromotedThroughTurn.bind(sessionStore)
    sessionStore.advancePromotedThroughTurn = async () => {
      throw new Error('simulated cursor crash')
    }
    try {
      const failed = await new Consolidator({ sessionStore, globalStore, claimsStore, llm: mockLlm }).consolidateSession(s.id, { now })
      expect(failed.status).toBe('failed')
    } finally {
      sessionStore.advancePromotedThroughTurn = origAdvance
    }
    expect((await globalStore.readUs())?.season ?? '').toBe('')
    const afterCrash = await globalStore.listMemories({ includeDigested: false })
    expect(afterCrash.some((m) => m.id === oldMem.memory!.id)).toBe(true)
    expect(afterCrash.some((m) => m.title === '用 sources 别名消化')).toBe(false)

    steps.length = 0
    const ok = await new Consolidator({ sessionStore, globalStore, claimsStore, llm: mockLlm }).consolidateSession(s.id, { now })
    expect(ok.status).toBe('completed')
    expect(steps).toEqual(['memories'])
    expect(ok.llmCallsCount).toBe(1)
    expect(ok.horizonDecision).toBe('unchanged')
    expect(ok.motifDigestedIds).toEqual([oldMem.memory!.id])
    expect((await globalStore.readHorizon())?.season).toBe('工作上的本季主线。')
    expect((await globalStore.readPortrait())?.body).toBe('做事偏好先定边界再写代码。')
    expect(await claimsStore.listClaims()).toHaveLength(0)
    expect(ok.usUpdated).toBe(true)
    expect((await globalStore.readUs())?.season).toBe('她今天，说累了也还是陪我把话说完。')
    expect((await globalStore.readUs())?.standing).toContain('是和我一起做事')
    const motif = (await globalStore.listMemories()).find((m) => m.title === '用 sources 别名消化')
    expect(motif?.track).toBe('companion')
    expect(motif?.projectSlug).toBeUndefined()
    expect(motif?.binding).toBe('detached')
    expect(motif?.filePath).toContain(join('Global', 'Companion'))
  })
  it('R3.3: an empty Horizon gets a first-version hint, because no_change would keep it empty forever', async () => {
    const meta = await sessionStore.createSession({ title: '首版', projectSlug: 'demo-project', preset: 'engineering', shortId: 'hz001a' })
    const base = { meta, turns: [], scenes: [], latestHumanDiff: null, step1Result: { claimUpdates: [] } }
    expect(buildStep2HorizonPrompt({ ...base, currentHorizon: null }).user).toContain('【首版提示】')
    await globalStore.writeHorizon({ season: '我正在收拾分支。', actor: 'model' })
    const existing = await globalStore.readHorizon()
    expect(buildStep2HorizonPrompt({ ...base, currentHorizon: existing }).user).not.toContain('【首版提示】')
  })
  it('R4: a companion session may re-read one shown memory; unknown ids are refused; a crash restores the file; work prompts never see companion memories', async () => {
    const now = new Date('2026-12-09T06:00:00.000Z')
    const old = await globalStore.createMemory({
      kind: 'verbatim', title: '雨天', body: '那天她说“下雨天只想睡觉”。', quote: '下雨天只想睡觉', provenance: 'derived',
      originSessionId: 'ns-20261201-old001', binding: 'detached', preset: 'companion', shortId: 'rv02',
    })
    const oldRaw = await readFile(old.memory!.filePath, 'utf8')
    const s = await sessionStore.createSession({ title: '又下雨', projectSlug: 'demo-project', preset: 'companion', date: now, shortId: 'rv0001' })
    await sessionStore.appendTurn(s.id, { turnId: 'turn-1', turn: 1, userText: '又下雨了，这次我反而想出门走走。', assistantText: '那就去。' })

    const reply = {
      memories: [],
      revisits: [
        { memoryId: old.memory!.id, text: '现在回头看，那次想睡也许不是困，是那阵子太累；这次下雨她想出门，对不上了。' },
        { memoryId: 'verbatim-20990101-zzzz-编造', text: '第二条应被截掉。' },
      ],
      portraitUpdate: { changed: false },
    }
    const llm: ConsolidationLlmClient = { async completeText() { return { provider: 'm', model: 'm', text: JSON.stringify(reply) } } }

    const origAdvance = sessionStore.advancePromotedThroughTurn.bind(sessionStore)
    sessionStore.advancePromotedThroughTurn = async () => { throw new Error('simulated crash') }
    try {
      const failed = await new Consolidator({ sessionStore, globalStore, claimsStore, llm }).consolidateSession(s.id, { now })
      expect(failed.status).toBe('failed')
    } finally {
      sessionStore.advancePromotedThroughTurn = origAdvance
    }
    expect(await readFile(old.memory!.filePath, 'utf8')).toBe(oldRaw)

    const ok = await new Consolidator({ sessionStore, globalStore, claimsStore, llm }).consolidateSession(s.id, { now })
    expect(ok.status).toBe('completed')
    expect(ok.revisitedIds).toEqual([old.memory!.id])
    const after = await readFile(old.memory!.filePath, 'utf8')
    expect(after).toContain(`## 后来再看 · `)
    expect(after).toContain('[[ns-20261209-rv0001-page]]')

    // Unknown id is refused when it is the only one.
    const bad = { memories: [], revisits: [{ memoryId: 'verbatim-20990101-zzzz-编造', text: '不存在。' }], portraitUpdate: { changed: false } }
    await sessionStore.appendTurn(s.id, { turnId: 'turn-2', turn: 2, userText: '嗯。', assistantText: '嗯。' })
    const badRep = await new Consolidator({
      sessionStore, globalStore, claimsStore,
      llm: { async completeText() { return { provider: 'm', model: 'm', text: JSON.stringify(bad) } } },
    }).consolidateSession(s.id, { now })
    expect(badRep.revisitedIds).toEqual([])
    expect(badRep.hardGateRejections.some((r) => r.includes('not among the memories shown'))).toBe(true)

    // A work session's Step 3 prompt never lists companion memories.
    const w = await sessionStore.createSession({ title: '干活', projectSlug: 'demo-project', preset: 'engineering', date: now, shortId: 'rv0002' })
    await sessionStore.appendTurn(w.id, { turnId: 'turn-1', turn: 1, userText: '下雨也要把测试跑完。', assistantText: '好。' })
    const seen: ConsolidationLlmRequest[] = []
    await new Consolidator({
      sessionStore, globalStore, claimsStore,
      llm: {
        async completeText(req) {
          seen.push(req)
          if (req.step === 'claims') return { provider: 'm', model: 'm', text: '{"claimUpdates":[]}' }
          if (req.step === 'horizon') return { provider: 'm', model: 'm', text: '{"decision":"no_change","reason":"无"}' }
          return { provider: 'm', model: 'm', text: '{"memories":[],"portraitUpdate":{"changed":false}}' }
        },
      },
    }).consolidateSession(w.id, { now })
    expect(seen.find((r) => r.step === 'memories')!.user).not.toContain(old.memory!.id)
  })
  it('R5: retention sweep prunes finished sessions (archived, or promoted and idle) past the configured days, keeps cited original turns in Evidence, never touches unconsolidated turns', async () => {
    const day0 = new Date('2026-11-01T00:00:00.000Z')
    const mk = async (shortId: string) => {
      const m = await sessionStore.createSession({ title: shortId, projectSlug: 'demo-project', preset: 'engineering', date: day0, shortId })
      await sessionStore.appendTurn(m.id, { turnId: 'turn-1', turn: 1, userText: '我决定以后周报都用表格。', assistantText: '好。' })
      return m
    }
    const promoted = await mk('rt0001')
    // Truly consolidated (cursor covers the only turn) before marking promoted:
    // a bare status flip with the cursor at 0 must never be pruned.
    await sessionStore.advancePromotedThroughTurn(promoted.id, 1, day0)
    await sessionStore.transitionStatus(promoted.id, 'promoted', day0)
    const pending = await mk('rt0002') // still dirty: raw material not consolidated yet
    const archived = await mk('rt0003')
    await sessionStore.archiveSession(archived.id, day0)

    // An original memory cites promoted#turn-1 -> it must survive in Evidence.
    await globalStore.createMemory({
      kind: 'verbatim', title: '表格', body: '她说“我决定以后周报都用表格。”', quote: '我决定以后周报都用表格。',
      provenance: 'original', originSessionId: promoted.id, originTurnIds: ['turn-1'], binding: 'detached',
    }, { originVerifier: await sessionStore.buildOriginVerifier([promoted.id]) })

    const cons = new Consolidator({ sessionStore, globalStore, claimsStore, llm: { async completeText() { throw new Error('unused') } } })
    // Day 10 with a 30-day window: nothing goes.
    const early = await cons.sweepExpiredTurns(new Date('2026-11-11T00:00:00.000Z'), 30)
    expect(early.purged).toBe(0)
    // Day 10 with a 7-day window: promoted + archived go, pending stays.
    const res = await cons.sweepExpiredTurns(new Date('2026-11-11T00:00:00.000Z'), 7)
    expect(res.purged).toBe(2)
    expect(res.preservedEvidence).toBe(1)
    expect(await sessionStore.listTurns(pending.id)).toHaveLength(1)
    expect(await sessionStore.listTurns(promoted.id)).toHaveLength(0)
    const evidence = await sessionStore.listArchivedEvidence()
    expect(evidence.map((e) => `${e.originSessionId}#${e.turnId}`)).toEqual([`${promoted.id}#turn-1`])
  })
  it('answers the letters it actually acted on, and leaves the rest of the mailbox alone', async () => {
    const mailbox = new SessionMailbox(createVaultPaths(join(tempDir, 'NarrativeVault')))
    const now = new Date('2026-12-10T10:00:00.000Z')
    const oldClaim = await claimsStore.upsertClaim({
      entity: 'project:demo-project',
      attribute: 'build_passes',
      value: 'false',
      statement: '旧判断：构建还是红的',
      provenance: 'original',
      originSessionId: 'ns-20261206-old001',
      binding: 'project',
      projectSlug: 'demo-project',
    })
    const meta = await sessionStore.createSession({
      title: '信箱回执',
      projectSlug: 'demo-project',
      preset: 'engineering',
      date: now,
      shortId: 'mbx001',
    })
    await sessionStore.appendTurn(meta.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '构建已经绿了，那条旧判断该翻了。',
      assistantText: '收到。',
    })

    const pointed = await mailbox.append(meta.id, { text: '这条结论是错的', target: `claim:${oldClaim.claim.id}` })
    const aboutPage = await mailbox.append(meta.id, { text: '这一段再收一收' })
    const aboutHorizon = await mailbox.append(meta.id, { text: '季节那段太长', target: 'horizon' })

    const report = await new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      mailbox,
      llm: {
        async completeText(req) {
          if (req.step === 'claims') {
            return {
              provider: 'm',
              model: 'm',
              text: JSON.stringify({
                claimUpdates: [
                  {
                    entity: 'project:demo-project',
                    attribute: 'build_passes',
                    value: 'true',
                    statement: '构建已经绿了',
                    provenance: 'original',
                    originTurnId: 'turn-1',
                    evidenceRef: '构建已经绿了',
                    action: 'supersede',
                    correctionNote: '原来以为还是红的，后来发现已经绿了。',
                  },
                ],
              }),
            }
          }
          if (req.step === 'horizon') {
            return { provider: 'm', model: 'm', text: '{"decision":"no_change","reason":"这一轮不必改"}' }
          }
          return { provider: 'm', model: 'm', text: '{"memories":[],"portraitUpdate":{"changed":false}}' }
        },
      },
    }).consolidateSession(meta.id, { now })

    expect(report.status).toBe('completed')
    expect(report.claimsSuperseded).toEqual([oldClaim.claim.id])

    const all = await mailbox.list(meta.id)
    const byId = new Map(all.map((entry) => [entry.id, entry]))
    expect(byId.get(pointed.id)).toMatchObject({ state: 'acked', receipt: '这条结论被更正了' })
    // The receipt carries the pointer, not a paraphrase of it.
    expect(byId.get(pointed.id)?.ref).toMatch(/^claim:claim-/)
    // Horizon did not change and consolidation never touches the page, so those two
    // stay open — an unanswered note must keep reaching the model.
    expect(byId.get(aboutPage.id)?.state).toBe('open')
    expect(byId.get(aboutHorizon.id)?.state).toBe('open')
    expect((await mailbox.listOpen(meta.id)).map((entry) => entry.id)).toEqual([
      aboutPage.id,
      aboutHorizon.id,
    ])
  })

  it('marks an old entry wrong instead of rewriting it, and only when this run was shown it', async () => {
    const mailbox = new SessionMailbox(createVaultPaths(join(tempDir, 'NarrativeVault')))
    const now = new Date('2026-12-10T11:00:00.000Z')
    const old = await globalStore.createMemory({
      kind: 'note',
      title: '旧教训：先查日志再改',
      body: '她说过拿不准就先查日志再动手。',
      provenance: 'derived',
      originSessionId: 'ns-20261205-old001',
      binding: 'detached',
      preset: 'engineering',
      shortId: 'old1',
    })
    const oldRaw = await readFile(old.memory!.filePath, 'utf8')

    const meta = await sessionStore.createSession({
      title: '标旧的',
      projectSlug: 'demo-project',
      preset: 'engineering',
      date: now,
      shortId: 'sup001',
    })
    await sessionStore.appendTurn(meta.id, {
      turnId: 'turn-1',
      turn: 1,
      userText: '不是先查日志，是先复现再查日志，顺序反了。',
      assistantText: '记下了。',
    })
    const pointed = await mailbox.append(meta.id, {
      text: '这条顺序记反了',
      target: `memory:${old.memory!.id}`,
    })

    const report = await new Consolidator({
      sessionStore,
      globalStore,
      claimsStore,
      mailbox,
      llm: {
        async completeText(req) {
          if (req.step === 'claims') return { provider: 'm', model: 'm', text: '{"claimUpdates":[]}' }
          if (req.step === 'horizon') {
            return { provider: 'm', model: 'm', text: '{"decision":"no_change","reason":"不必改"}' }
          }
          return {
            provider: 'm',
            model: 'm',
            text: JSON.stringify({
              memories: [
                {
                  kind: 'note',
                  title: '新顺序：先复现再查日志',
                  body: '她说顺序反了：先复现问题，再去查日志。',
                  provenance: 'derived',
                  supersedes: [old.memory!.id],
                },
                {
                  kind: 'note',
                  title: '没见过的旧条不能标',
                  body: '这条新记想标掉一条这次没给它看的旧记。',
                  provenance: 'derived',
                  supersedes: ['note-19990101-zzzz'],
                },
              ],
              portraitUpdate: { changed: false },
            }),
          }
        },
      },
    }).consolidateSession(meta.id, { now })

    expect(report.status).toBe('completed')
    const newId = report.memoriesCreated[0]!
    // The old entry keeps every word; it only gains a verdict and a pointer.
    const supersededRaw = await readFile(old.memory!.filePath, 'utf8')
    expect(supersededRaw).toContain('status: "superseded"')
    expect(supersededRaw).toContain(`supersededBy: "${newId}"`)
    expect(supersededRaw).toContain('她说过拿不准就先查日志再动手。')
    expect(oldRaw).toContain('她说过拿不准就先查日志再动手。')

    // Wrong entries step out of recall by default; the panel asks for them explicitly.
    expect((await globalStore.listMemories()).some((m) => m.id === old.memory!.id)).toBe(false)
    expect(
      (await globalStore.listMemories({ includeSuperseded: true })).some((m) => m.id === old.memory!.id),
    ).toBe(true)

    // An id this run was never shown cannot be marked.
    expect(
      report.hardGateRejections.some((r) => r.includes('supersede(note-19990101-zzzz)')),
    ).toBe(true)

    const [entry] = (await mailbox.list(meta.id)).filter((e) => e.id === pointed.id)
    expect(entry).toMatchObject({ state: 'acked', receipt: '这条被标作废了' })
    expect(entry?.ref).toBe(`memory:${newId}`)
  })
})
