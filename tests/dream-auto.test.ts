/**
 * Auto-dream trigger tests (`src/adapters/dsh/dream-auto.ts`):
 *  - disabled by default: tick does nothing and never calls the model
 *  - when enabled: each track runs independently, produces only L2 proposals (never confirms),
 *    and a recent run (manual or auto) suppresses repeats until the interval elapses
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NarrativeEngine, type LlmRequest } from '../src/core/index.js'
import {
  createAutoDreamController,
  isDreamAutoDue,
  type AutoDreamLlm,
} from '../src/adapters/dsh/dream-auto.js'

const NOW = new Date('2026-12-21T04:00:00.000Z')
const SIX_HOURS = 6 * 60 * 60_000

describe('auto dream controller', () => {
  let tmpDir: string
  let engine: NarrativeEngine

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dsh-garden-auto-dream-'))
    engine = new NarrativeEngine({ vaultPath: tmpDir })
    await engine.ensureInitialized()
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('computes due checks deterministically', () => {
    expect(isDreamAutoDue({ intervalMs: SIX_HOURS, now: NOW })).toBe(true)
    expect(
      isDreamAutoDue({
        latestRunStartedAt: new Date(NOW.getTime() - SIX_HOURS + 1).toISOString(),
        intervalMs: SIX_HOURS,
        now: NOW,
      }),
    ).toBe(false)
    expect(
      isDreamAutoDue({
        latestRunStartedAt: new Date(NOW.getTime() - SIX_HOURS).toISOString(),
        intervalMs: SIX_HOURS,
        now: NOW,
      }),
    ).toBe(true)
    expect(isDreamAutoDue({ intervalMs: 0, now: NOW })).toBe(false)
  })

  it('stays silent while disabled, then runs each track on schedule and never auto-confirms', async () => {
    const s1 = await engine.folioStore.createSession({
      title: '自动做梦测试场',
      workspace: 'ws',
      preset: 'engineering',
      shortId: 'auto01',
      date: new Date('2026-12-20T04:00:00.000Z'),
    })
    const oldMemory = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '旧参数',
      body: '旧参数手记，稍后会被新参数替换。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'old001',
      now: new Date('2026-12-20T04:00:00.000Z'),
    })
    const newMemory = await engine.memoryStore.createMemory({
      kind: 'note',
      track: 'work',
      title: '新参数',
      body: '新参数手记，替换旧参数但仍属于同一场会话。',
      provenance: 'derived',
      originSessionId: s1.meta.id,
      workspace: 'ws',
      shortId: 'new001',
      supersedes: [oldMemory.id],
      now: new Date('2026-12-20T05:00:00.000Z'),
    })

    let now = NOW
    let llmCalls = 0
    const requests: LlmRequest[] = []
    const llm: AutoDreamLlm = {
      available: true,
      async init() {},
      async completeText(req) {
        llmCalls += 1
        requests.push(req)
        return { text: JSON.stringify({ dreams: [] }), provider: 'fake', model: 'auto-test' }
      },
    }
    const controller = createAutoDreamController({
      engine,
      llm,
      now: () => now,
      pollMs: 3_600_000,
    })

    // Default dreamEnabled=false: no runs and no LLM call.
    await controller.tick()
    expect(llmCalls).toBe(0)
    expect(await engine.dreamStore.listRuns()).toHaveLength(0)

    // Manual runs still work regardless of the auto switch.
    const manual = await engine.runDream({ track: 'work', llm, now: new Date(NOW.getTime() - 3 * 60 * 60_000) })
    expect(manual.status).toBe('completed')
    expect(llmCalls).toBe(1)

    await engine.updateRuntimeSettings({
      values: { dreamEnabled: true, dreamIntervalMs: SIX_HOURS, dreamCandidateLimit: 1 },
    })
    await controller.tick()
    // Work's last run was 3h ago (< 6h) so only companion runs (it has no candidates -> zero LLM).
    const afterFirstTick = await engine.dreamStore.listRuns()
    expect(afterFirstTick.filter((run) => run.track === 'companion')).toHaveLength(1)
    expect(afterFirstTick.filter((run) => run.track === 'work')).toHaveLength(1)
    expect(llmCalls).toBe(1)

    // After the interval elapses, work runs again; candidate limit is honored, LLM returns empty proposal.
    now = new Date(NOW.getTime() + SIX_HOURS)
    await controller.tick()
    const workRuns = await engine.dreamStore.listRuns('work')
    expect(workRuns).toHaveLength(2)
    expect(workRuns[0]?.status).toBe('completed')
    expect(workRuns[0]?.model).toBe('fake/auto-test')
    expect(workRuns[0]?.candidates.length).toBeLessThanOrEqual(1)
    expect(workRuns[0]?.createdDreamIds).toEqual([])
    expect(llmCalls).toBe(2)
    expect(requests.at(-1)?.step).toBe('dream-work')
    // Auto runs never promote: L1 remains untouched (old superseded, new active, no new cards).
    expect((await engine.memoryStore.getMemory(newMemory.id))?.status).toBe('active')
    expect((await engine.memoryStore.getMemory(oldMemory.id))?.status).toBe('superseded')
    expect((await engine.dreamStore.listDreams()).dreams).toEqual([])

    // A same-now tick is throttled by the recent automatic run.
    await controller.tick()
    expect((await engine.dreamStore.listRuns('work'))).toHaveLength(2)
  })

  it('skips quietly when the host model is unavailable', async () => {
    await engine.updateRuntimeSettings({ values: { dreamEnabled: true, dreamIntervalMs: SIX_HOURS } })
    const llm: AutoDreamLlm = {
      available: false,
      async init() {},
      async completeText() {
        throw new Error('should not be called')
      },
    }
    const controller = createAutoDreamController({ engine, llm, now: () => NOW })
    await controller.tick()
    expect(await engine.dreamStore.listRuns()).toHaveLength(0)
  })
})
