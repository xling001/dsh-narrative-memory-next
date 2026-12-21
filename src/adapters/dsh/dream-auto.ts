/**
 * Low-frequency automatic dream trigger (adapter-side only).
 *
 * Dream content is still produced by the same `NarrativeEngine.runDream` facade:
 * one bounded model call, L2 proposals only, never auto-confirmed, never writing
 * L0/L1 or LivingDocs. Enabling `dreamEnabled` only replaces the manual trigger;
 * each track is scheduled independently and any recent run (manual or auto)
 * postpones the next automatic attempt for that track.
 */

import type { LlmClient, MemoryTrack, NarrativeEngine } from '../../core/index.js'

const AUTO_DREAM_TRACKS: readonly MemoryTrack[] = ['work', 'companion']
const DEFAULT_POLL_MS = 60_000

export interface AutoDreamLlm extends LlmClient {
  init?: () => Promise<void>
  readonly available?: boolean
}

export interface AutoDreamDriver {
  readonly engine: Pick<NarrativeEngine, 'getRuntimeSettings' | 'runDream' | 'dreamStore'>
  readonly llm: AutoDreamLlm
  readonly tracks?: readonly MemoryTrack[]
  readonly now?: () => Date
  readonly pollMs?: number
  readonly onError?: (message: string) => void
}

export interface AutoDreamController {
  start(): void
  stop(): void
  /** Exposed for deterministic tests; a normal host calls this from the timer. */
  tick(): Promise<void>
}

/** Pure due-check shared by the controller and tests. */
export function isDreamAutoDue(input: {
  readonly latestRunStartedAt?: string
  readonly intervalMs: number
  readonly now: Date
}): boolean {
  if (!Number.isFinite(input.intervalMs) || input.intervalMs <= 0) return false
  if (input.latestRunStartedAt === undefined) return true
  const lastMs = Date.parse(input.latestRunStartedAt)
  if (!Number.isFinite(lastMs)) return true
  return input.now.getTime() - lastMs >= input.intervalMs
}

export function createAutoDreamController(driver: AutoDreamDriver): AutoDreamController {
  const tracks = driver.tracks ?? AUTO_DREAM_TRACKS
  const pollMs = Math.max(1000, driver.pollMs ?? DEFAULT_POLL_MS)
  const inFlight = new Set<MemoryTrack>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = true
  let ticking = false

  const reportError = (message: string): void => {
    driver.onError?.(message)
  }

  const tick = async (): Promise<void> => {
    if (ticking) return
    ticking = true
    try {
      const snapshot = await driver.engine.getRuntimeSettings()
      const settings = snapshot.effective
      if (!settings.dreamEnabled) return
      if (typeof driver.llm.init === 'function') await driver.llm.init()
      if (driver.llm.available === false) return
      for (const track of tracks) {
        if (inFlight.has(track)) continue
        const now = driver.now?.() ?? new Date()
        const runs = await driver.engine.dreamStore.listRuns(track)
        const latest = runs[0]
        if (
          !isDreamAutoDue({
            ...(latest === undefined ? {} : { latestRunStartedAt: latest.startedAt }),
            intervalMs: settings.dreamIntervalMs,
            now,
          })
        ) {
          continue
        }
        inFlight.add(track)
        try {
          await driver.engine.runDream({
            track,
            llm: driver.llm,
            now,
            maxCandidates: settings.dreamCandidateLimit,
          })
        } catch (error) {
          reportError(
            `auto dream (${track}) failed: ${error instanceof Error ? error.message : String(error)}`,
          )
        } finally {
          inFlight.delete(track)
        }
      }
    } catch (error) {
      reportError(`auto dream tick failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      ticking = false
    }
  }

  const scheduleNext = (): void => {
    if (stopped) return
    timer = setTimeout(() => {
      timer = undefined
      void tick().finally(() => scheduleNext())
    }, pollMs)
    const maybeUnref = timer as unknown as { unref?: () => void }
    if (typeof maybeUnref.unref === 'function') maybeUnref.unref()
  }

  return {
    start() {
      if (!stopped) return
      stopped = false
      void tick().finally(() => scheduleNext())
    },
    stop() {
      stopped = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    },
    tick,
  }
}
