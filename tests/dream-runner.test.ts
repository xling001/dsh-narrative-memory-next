/**
 * Stage 2 dream runner tests (`src/core/dream-runner.ts`):
 *  - single bounded LLM call, valid thread/doubt/drift commit, run record + journal
 *  - hard validation discards bad cards with reasons (whitelist/cross-track/sealed/expiry/limit)
 *  - tombstone/duplicate/existing-active suppression, empty output, bad JSON, LLM failure
 *  - zero LLM calls when no candidates; commit failure rollback
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createVaultPaths,
  DreamRunError,
  DreamRunner,
  DreamStage1Runner,
  DreamStore,
  FolioStore,
  LivingDocStore,
  MemoryStore,
  type LlmClient,
  type LlmRequest,
  type VaultPaths,
} from '../src/core/index.js'

const NOW = new Date('2026-12-17T04:00:00.000Z')
const RUN_ID = 'run-20261217-aaaaaa'

interface SeededCluster {
  readonly s1: { readonly meta: { readonly id: string } }
  readonly s2: { readonly meta: { readonly id: string } }
  readonly m1: { readonly id: string }
  readonly m2: { readonly id: string }
  readonly m3: { readonly id: string }
}

describe('DreamRunner (stage 2)', () => {
  let tmpDir: string
  let paths: VaultPaths
  let folioStore: FolioStore
  let livingDocs: LivingDocStore
  let memoryStore: MemoryStore
  let dreamStore: DreamStore
  let stage1Runner: DreamStage1Runner
  let runner: DreamRunner

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-runner-'))
    paths = createVaultPaths(tmpDir)
    folioStore = new FolioStore(paths)
    livingDocs = new LivingDocStore(paths)
    memoryStore = new MemoryStore(paths)
    dreamStore = new DreamStore(paths)
    stage1Runner = new DreamStage1Runner(paths, dreamStore, memoryStore, folioStore, livingDocs)
    runner = new DreamRunner(
      paths,
      dreamStore,
      stage1Runner,
      memoryStore,
      folioStore,
      livingDocs,
    )
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  async function seedCluster(): Promise<SeededCluster> {
    const s1 = await folioStore.createSession({
      title: '工作场一',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const s2 = await folioStore.createSession({
      title: '工作场二',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'bbbbbb',
      date: new Date('2026-12-02T04:00:00.000Z'),
    })
    const m1 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '记忆一',
      body: '这是用于梦境测试的第一条手记正文。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      tones: ['镜面', '缓行'],
      shortId: 'm00001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m2 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '记忆二',
      body: '这是用于梦境测试的第二条手记正文。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      tones: ['镜面', '缓行'],
      shortId: 'm00002',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const m3 = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '记忆三',
      body: '这是用于梦境测试的第三条手记正文。',
      provenance: 'derived',
      originSessionId: s2.meta.id,
      workspace: 'ws',
      tones: ['镜面', '缓行'],
      shortId: 'm00003',
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    return { s1, s2, m1, m2, m3 }
  }

  function fakeLlm(
    respond: () => string | Promise<string>,
    requests?: LlmRequest[],
  ): LlmClient {
    return {
      async completeText(req) {
        requests?.push(req)
        const text = await respond()
        return { text, provider: 'fake', model: 'dream-test' }
      },
    }
  }

  it('calls the LLM once with bounded output and commits valid thread/doubt/drift cards', async () => {
    const { s1, s2, m1, m2, m3 } = await seedCluster()
    const requests: LlmRequest[] = []
    const cards = [
      {
        kind: 'thread',
        title: '跨场反复的取舍节奏',
        body: '她总先把边界写清，再动手改最小的一处。',
        evidenceMemoryIds: [m1.id, m2.id],
        sourceSessionIds: [s1.meta.id, s2.meta.id],
      },
      {
        kind: 'doubt',
        title: '旧决定是否仍成立',
        body: '这条旧决定值得回头核对证据与来路。',
        evidenceMemoryIds: [m1.id],
        sourceSessionIds: [s1.meta.id, s2.meta.id],
        suggestedAction: 'revisit',
        targetMemoryId: m1.id,
        suggestedText: '现在回头看，这条旧决定仍成立但边界要收紧。',
      },
      {
        kind: 'drift',
        title: '一条会过期的念头',
        body: '先记下这个念头，几天后再看是否还成立。',
        evidenceMemoryIds: [m3.id],
        sourceSessionIds: [s2.meta.id],
        expiresAt: '2026-12-25T00:00:00.000Z',
      },
    ]
    const llm = fakeLlm(() => JSON.stringify({ dreams: cards }), requests)

    const result = await runner.run({ track: 'work', llm, now: NOW, runId: RUN_ID })
    expect(result.status).toBe('completed')
    expect(result.runId).toBe(RUN_ID)
    expect(result.discarded).toEqual([])
    expect(result.createdDreamIds).toHaveLength(3)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.maxOutputTokens).toBeLessThanOrEqual(4000)
    expect(requests[0]?.step).toBe('dream-work')
    expect(requests[0]?.system).toContain('只输出严格 JSON')
    expect(requests[0]?.user).toContain(m1.id)
    expect(requests[0]?.user).toContain('这是用于梦境测试的第一条手记正文')

    const savedRun = await dreamStore.readRun(RUN_ID)
    expect(savedRun).toEqual(result.run)
    expect(savedRun?.status).toBe('completed')
    expect(savedRun?.model).toBe('fake/dream-test')
    expect(savedRun?.createdDreamIds).toEqual(result.createdDreamIds)
    expect(savedRun?.candidates.length).toBeGreaterThan(0)
    expect(savedRun?.finishedAt).toBeDefined()
    expect(savedRun?.durationMs).toBeGreaterThanOrEqual(0)

    const allDreams = await dreamStore.listDreams({ tracks: ['work'], status: 'active' })
    expect(allDreams.dreams.map((dream) => dream.kind).sort()).toEqual(['doubt', 'drift', 'thread'])
    for (const dream of allDreams.dreams) {
      expect(dream.dreamRunId).toBe(RUN_ID)
      expect(dream.filePath.startsWith(join(tmpDir, 'Dreams', 'Work'))).toBe(true)
    }
    const doubt = allDreams.dreams.find((dream) => dream.kind === 'doubt')
    expect(doubt?.suggestedAction).toBe('revisit')
    expect(doubt?.targetMemoryId).toBe(m1.id)
    expect(doubt?.suggestedText).toBe('现在回头看，这条旧决定仍成立但边界要收紧。')

    const journalEntries = await livingDocs.listJournal('dream')
    const completed = journalEntries.filter((entry) => entry.event === 'dream.run' && entry.actor === 'model')
    expect(completed).toHaveLength(1)
    expect(completed[0]?.meta).toMatchObject({
      runId: RUN_ID,
      status: 'completed',
      produced: 3,
      createdDreamIds: result.createdDreamIds,
    })
    const rawJournal = await readFile(paths.journalFile(), 'utf8')
    expect(rawJournal).not.toContain('跨场反复的取舍节奏')
  })

  it('discards invalid cards with explicit reasons and never writes rejected cards', async () => {
    const { s1, s2, m1, m2, m3 } = await seedCluster()
    const companionSession = await folioStore.createSession({
      title: '陪伴场',
      workspace: 'companionroom',
      preset: 'companion',
      shortId: 'cccccc',
      date: new Date('2026-12-03T04:00:00.000Z'),
    })
    const companionMemory = await memoryStore.createMemory({
      kind: 'note',
      track: 'companion',
      title: '陪伴记忆',
      body: '陪伴轨的一条手记正文，不该被工作轨梦层引用。',
      provenance: 'derived',
      originSessionId: companionSession.meta.id,
      shortId: 'c00001',
      now: new Date('2026-12-03T04:00:00.000Z'),
    })
    const sealedSession = await folioStore.createSession({
      title: '已封存场',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'dddddd',
      date: new Date('2026-12-04T04:00:00.000Z'),
    })
    await folioStore.sealSession(sealedSession.meta.id, {
      reason: '测试封存',
      now: new Date('2026-12-05T04:00:00.000Z'),
    })

    const cards = [
      {
        kind: 'thread',
        title: '跨轨证据',
        body: '引用陪伴轨记忆的证据不该通过硬校验。',
        evidenceMemoryIds: [m1.id, companionMemory.id],
        sourceSessionIds: [s1.meta.id, s2.meta.id],
      },
      {
        kind: 'doubt',
        title: '封存来源',
        body: '来源会话已封存时不该通过硬校验。',
        evidenceMemoryIds: [m1.id],
        sourceSessionIds: [s1.meta.id, sealedSession.meta.id],
        suggestedAction: 'archive',
        targetMemoryId: m1.id,
      },
      {
        kind: 'drift',
        title: '过期太远',
        body: '这条漂流梦记的过期时间超过了三十天上限。',
        evidenceMemoryIds: [m3.id],
        sourceSessionIds: [s2.meta.id],
        expiresAt: '2027-01-17T04:00:00.000Z',
      },
      {
        kind: 'thread',
        title: '超出上限的第四张',
        body: '超过单次三条上限的卡应当被丢弃并记原因。',
        evidenceMemoryIds: [m1.id, m2.id],
        sourceSessionIds: [s1.meta.id, s2.meta.id],
      },
    ]
    const result = await runner.run({
      track: 'work',
      llm: fakeLlm(() => JSON.stringify({ dreams: cards })),
      now: NOW,
      runId: RUN_ID,
    })
    expect(result.status).toBe('completed')
    expect(result.createdDreamIds).toEqual([])
    expect(result.discarded).toHaveLength(4)
    const reasons = result.discarded.map((item) => item.reason).join('\n')
    expect(reasons).toContain('不在本次输入白名单或不可用')
    expect(reasons).toContain('来源会话已封存')
    expect(reasons).toContain('不能超过 30 天')
    expect(reasons).toContain('超出单次 3 条上限')
    expect((await dreamStore.listDreams()).dreams).toEqual([])
    expect(result.run.status).toBe('completed')
    expect(result.run.createdDreamIds).toEqual([])
    expect(result.run.discarded).toHaveLength(4)
  })

  it('accepts empty output as a successful run with zero cards', async () => {
    await seedCluster()
    const requests: LlmRequest[] = []
    const result = await runner.run({
      track: 'work',
      llm: fakeLlm(() => JSON.stringify({ dreams: [] }), requests),
      now: NOW,
      runId: RUN_ID,
    })
    expect(result.status).toBe('completed')
    expect(result.createdDreamIds).toEqual([])
    expect(result.discarded).toEqual([])
    expect(requests).toHaveLength(1)
    expect((await dreamStore.listDreams()).dreams).toEqual([])
    expect((await dreamStore.readRun(RUN_ID))?.status).toBe('completed')
    const entries = await livingDocs.listJournal('dream')
    expect(entries.some((entry) => entry.event === 'dream.run' && entry.actor === 'model')).toBe(true)
  })

  it('discards cards hitting a tombstone, and rejects bad JSON or LLM failure as failed runs', async () => {
    const { s1, s2, m1, m2 } = await seedCluster()
    await dreamStore.addTombstone({
      kind: 'thread',
      track: 'work',
      title: '被驳回的旧梦',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      reason: '用户驳回',
      now: NOW,
    })
    const tombstonedCard = {
      kind: 'thread',
      title: '墓碑命中卡',
      body: '这张梦记的指纹命中了已驳回墓碑。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
    }
    const tombstoneResult = await runner.run({
      track: 'work',
      llm: fakeLlm(() => JSON.stringify({ dreams: [tombstonedCard] })),
      now: NOW,
      runId: 'run-20261217-bbbbbb',
    })
    expect(tombstoneResult.createdDreamIds).toEqual([])
    expect(tombstoneResult.discarded[0]?.reason).toContain('墓碑')
    expect(tombstoneResult.discarded[0]?.reason).toContain('禁止再次提出')

    // Bad JSON => failed run record + DreamRunError
    await expect(
      runner.run({
        track: 'work',
        llm: fakeLlm(() => '这不是 JSON'),
        now: NOW,
        runId: 'run-20261217-dddddd',
      }),
    ).rejects.toBeInstanceOf(DreamRunError)
    const badJsonRun = await dreamStore.readRun('run-20261217-dddddd')
    expect(badJsonRun?.status).toBe('failed')
    expect(badJsonRun?.error).toContain('不是合法 JSON')
    expect(badJsonRun?.createdDreamIds).toEqual([])

    // LLM failure => failed run record + DreamRunError
    const failingLlm: LlmClient = {
      async completeText() {
        throw new Error('network down')
      },
    }
    await expect(
      runner.run({ track: 'work', llm: failingLlm, now: NOW, runId: 'run-20261217-eeeeee' }),
    ).rejects.toThrow(/模型调用失败/)
    const failedRun = await dreamStore.readRun('run-20261217-eeeeee')
    expect(failedRun?.status).toBe('failed')
    expect(failedRun?.error).toContain('network down')
    const failedEvents = (await livingDocs.listJournal('dream')).filter(
      (entry) => entry.event === 'dream.run' && entry.actor === 'system' && entry.meta?.['status'] === 'failed',
    )
    expect(failedEvents.length).toBeGreaterThanOrEqual(2)
  })

  it('rejects a duplicate active fingerprint (without tombstone) and reports the reason', async () => {
    const { s1, s2, m1, m2 } = await seedCluster()
    await dreamStore.createDream({
      kind: 'thread',
      track: 'work',
      title: '已有的 active 梦记',
      body: '这是一张已经存在的同指纹 active 梦记。',
      evidenceMemoryIds: [m1.id, m2.id],
      sourceSessionIds: [s1.meta.id, s2.meta.id],
      dreamRunId: 'run-20261216-aaaaaa',
      shortId: 'e00001',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const result = await runner.run({
      track: 'work',
      llm: fakeLlm(() =>
        JSON.stringify({
          dreams: [
            {
              kind: 'thread',
              title: '重复的活跃梦记',
              body: '这张梦记与已有 active 梦记同指纹，应当跳过。',
              evidenceMemoryIds: [m1.id, m2.id],
              sourceSessionIds: [s1.meta.id, s2.meta.id],
            },
          ],
        }),
      ),
      now: NOW,
      runId: 'run-20261217-ffffff',
    })
    expect(result.createdDreamIds).toEqual([])
    expect(result.discarded[0]?.reason).toContain('已存在同轨、同类型、同指纹的 active 梦记')
    expect((await dreamStore.listDreams()).dreams).toHaveLength(1)
  })

  it('makes zero LLM calls when stage 1 finds no candidates', async () => {
    let calls = 0
    const llm: LlmClient = {
      async completeText() {
        calls += 1
        return { text: JSON.stringify({ dreams: [] }) }
      },
    }
    const result = await runner.run({ track: 'companion', llm, now: NOW, runId: RUN_ID })
    expect(result.status).toBe('no_candidates')
    expect(result.createdDreamIds).toEqual([])
    expect(calls).toBe(0)
    expect((await dreamStore.readRun(RUN_ID))?.status).toBe('no_candidates')
  })

  it('separates context-only memory in the prompt and rejects single-session revisit cards', async () => {
    const s1 = await folioStore.createSession({
      title: '单场来源工作场',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'aaaaaa',
      date: new Date('2026-12-01T04:00:00.000Z'),
    })
    const oldMemory = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '旧参数',
      body: '旧参数正文，很快就会被新参数取代。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'old001',
      now: new Date('2026-12-01T04:00:00.000Z'),
    })
    const newMemory = await memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '新参数',
      body: '新参数正文，取代旧参数但来源仍是同一场会话。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'new001',
      supersedes: [oldMemory.id],
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    const requests: LlmRequest[] = []
    const cards = [
      {
        kind: 'doubt',
        title: '错把旧条当证据',
        body: '旧条只是上下文，不该被写成证据与目标。',
        evidenceMemoryIds: [oldMemory.id],
        sourceSessionIds: [s1.meta.id],
        suggestedAction: 'archive',
        targetMemoryId: oldMemory.id,
      },
      {
        kind: 'doubt',
        title: '单场来源的复读建议',
        body: '只有同一场来源时不能提出 revisit 建议。',
        evidenceMemoryIds: [newMemory.id],
        sourceSessionIds: [s1.meta.id],
        suggestedAction: 'revisit',
        targetMemoryId: newMemory.id,
        suggestedText: '同场来源没有第二场会话可作跨场来路，不应给出复读建议。',
      },
    ]
    const result = await runner.run({
      track: 'work',
      llm: fakeLlm(() => JSON.stringify({ dreams: cards }), requests),
      now: NOW,
      runId: RUN_ID,
    })
    expect(result.createdDreamIds).toEqual([])
    expect(result.discarded).toHaveLength(2)
    const reasons = result.discarded.map((item) => item.reason).join('\n')
    expect(reasons).toContain('不在本次输入白名单或不可用')
    expect(reasons).toContain('缺少跨场来源')
    expect(requests).toHaveLength(1)
    const userPrompt = requests[0]!.user
    const contextMarker = '仅上下文记忆（只用于理解来路，禁止写入 evidenceMemoryIds / targetMemoryId）'
    const contextAt = userPrompt.indexOf(contextMarker)
    expect(contextAt).toBeGreaterThan(0)
    expect(userPrompt.slice(0, contextAt)).toContain(newMemory.id)
    expect(userPrompt.slice(contextAt)).toContain(oldMemory.id)
    expect(requests[0]!.system).toContain('仅上下文记忆')
    expect(requests[0]!.system).toContain('revisit 还必须至少有一个不同于')
  })

  it('accepts revision cards against the read-only Portrait context and rejects wrong-doc, overlong and memoir rewrites', async () => {
    const { s1, m1 } = await seedCluster()
    await livingDocs.writePortrait({
      actor: 'human',
      body: '旧画像：她做事喜欢先把边界说清。',
      reason: '测试初始化画像',
      now: new Date('2026-12-16T04:00:00.000Z'),
    })
    const requests: LlmRequest[] = []
    const validRevision = {
      kind: 'revision',
      title: '补充画像里的验证节奏',
      body: '最近的手记显示她定清边界后会先做最小验证，再决定下一步。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      targetDoc: 'portrait',
      suggestedText: '她做事先定清边界，再做最小验证；拿不准时会直接说出卡点。',
    }
    const wrongDoc = {
      kind: 'revision',
      title: '越轨写 Us 近况',
      body: '工作轨的梦不能把改写目标指向 Us 近况。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      targetDoc: 'us_season',
      suggestedText: '工作轨不应该能改写 Us 近况。',
    }
    const overlong = {
      kind: 'revision',
      title: '超长画像',
      body: '超过 Portrait 三百字上限的改写建议应当被丢弃。',
      evidenceMemoryIds: [m1.id],
      sourceSessionIds: [s1.meta.id],
      targetDoc: 'portrait',
      suggestedText: '画像'.repeat(180),
    }
    const first = await runner.run({
      track: 'work',
      llm: fakeLlm(() => JSON.stringify({ dreams: [validRevision, wrongDoc, overlong] }), requests),
      now: NOW,
      runId: 'run-20261217-rev001',
    })
    expect(first.status).toBe('completed')
    expect(first.createdDreamIds).toHaveLength(1)
    expect(first.discarded).toHaveLength(2)
    const reasons = first.discarded.map((item) => item.reason).join('\n')
    expect(reasons).toContain('targetDoc 必须是 portrait')
    expect(reasons).toContain('LENGTH_OVER_LIMIT')
    expect(requests[0]?.user).toContain('【只读底稿')
    expect(requests[0]?.user).toContain('旧画像：她做事喜欢先把边界说清')
    expect(requests[0]?.system).toContain('targetDoc="portrait"')
    const saved = (await dreamStore.listDreams({ tracks: ['work'], kind: 'revision' })).dreams
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      kind: 'revision',
      status: 'active',
      targetDoc: 'portrait',
      suggestedText: validRevision.suggestedText,
    })

    const memoir = await runner.run({
      track: 'work',
      llm: fakeLlm(() =>
        JSON.stringify({
          dreams: [
            {
              kind: 'revision',
              title: '回忆独白式画像',
              body: 'Portrait 不能写成第一人称回忆独白，否则应被丢弃。',
              evidenceMemoryIds: [m1.id],
              sourceSessionIds: [s1.meta.id],
              targetDoc: 'portrait',
              suggestedText: '我记得那天她先定清了边界，然后才慢慢开始验证。',
            },
          ],
        }),
      ),
      now: NOW,
      runId: 'run-20261217-rev002',
    })
    expect(memoir.createdDreamIds).toEqual([])
    expect(memoir.discarded[0]?.reason).toContain('PORTRAIT_MEMOIR_FORBIDDEN')
  })

  it('rolls back created dream files, run record and journal when commit fails midway', async () => {
    const { s1, s2, m1, m2, m3 } = await seedCluster()
    const cards = [
      {
        kind: 'thread',
        title: '将创建的第一张',
        body: '第一张合法梦记，用于提交失败回滚测试。',
        evidenceMemoryIds: [m1.id, m2.id],
        sourceSessionIds: [s1.meta.id, s2.meta.id],
      },
      {
        kind: 'drift',
        title: '将创建的第二张',
        body: '第二张合法梦记，写入时模拟失败并整体回滚。',
        evidenceMemoryIds: [m3.id],
        sourceSessionIds: [s2.meta.id],
        expiresAt: '2026-12-25T00:00:00.000Z',
      },
    ]
    const originalCreate = dreamStore.createDream.bind(dreamStore)
    let calls = 0
    dreamStore.createDream = async (input) => {
      calls += 1
      if (calls === 2) throw new Error('simulated dream disk failure')
      return originalCreate(input)
    }

    await expect(
      runner.run({
        track: 'work',
        llm: fakeLlm(() => JSON.stringify({ dreams: cards })),
        now: NOW,
        runId: RUN_ID,
      }),
    ).rejects.toThrow(/已完整回滚/)

    expect(calls).toBe(2)
    expect((await dreamStore.listDreams({ tracks: ['work'] })).dreams).toEqual([])
    const failedRun = await dreamStore.readRun(RUN_ID)
    expect(failedRun?.status).toBe('failed')
    expect(failedRun?.createdDreamIds).toEqual([])
    expect(failedRun?.error).toContain('simulated dream disk failure')
    const entries = await livingDocs.listJournal('dream')
    expect(entries.some((entry) => entry.event === 'dream.run' && entry.meta?.['status'] === 'failed')).toBe(true)
    expect(entries.some((entry) => entry.event === 'dream.run' && entry.meta?.['status'] === 'completed')).toBe(false)
  })

  it('deduplicates concurrent dream runs on the same track so manual and auto triggers never race', async () => {
    const { s1, s2, m1, m2 } = await seedCluster()
    let llmCalls = 0
    let releaseLlm!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseLlm = resolve
    })
    const slowLlm: LlmClient = {
      async completeText() {
        llmCalls += 1
        await gate
        return {
          text: JSON.stringify({
            dreams: [
              {
                kind: 'thread',
                title: '并发去重测试梦记',
                body: '两条并发同轨请求应当共享同一轮做梦，不重复调用模型也不覆写账本。',
                evidenceMemoryIds: [m1.id, m2.id],
                sourceSessionIds: [s1.meta.id, s2.meta.id],
              },
            ],
          }),
          provider: 'mock',
          model: 'dream-test',
        }
      },
    }

    const p1 = runner.run({ track: 'work', llm: slowLlm, now: NOW, runId: 'run-20261217-conc01' })
    const p2 = runner.run({ track: 'work', llm: slowLlm, now: NOW, runId: 'run-20261217-conc02' })
    releaseLlm()
    const [r1, r2] = await Promise.all([p1, p2])

    expect(llmCalls).toBe(1)
    expect(r1.runId).toBe('run-20261217-conc01')
    expect(r2.runId).toBe(r1.runId)
    expect(r1.createdDreamIds).toHaveLength(1)
    expect((await dreamStore.listDreams({ tracks: ['work'] })).dreams).toHaveLength(1)
  })
})
