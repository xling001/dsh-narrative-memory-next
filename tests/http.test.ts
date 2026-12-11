/**
 * The panel's only host-side surface. These tests pin the envelope and the id
 * mapping, because the client branches on `ok` and falls back to the raw host
 * UUID when no mapping exists — both are easy to break silently.
 */
import { describe, expect, it } from 'vitest'

import { createNarrativeApiHandler, NARRATIVE_API_PREFIX } from '../src/dsh-bridge/http.js'
import type { HostSessionMap } from '../src/dsh-bridge/host-session-map.js'
import type { SessionPageData } from '../src/session-store/types.js'

interface Captured {
  status?: number
  body: unknown
}

function call(
  handler: (req: never, res: never) => Promise<void>,
  url: string,
  method = 'GET',
): Promise<Captured> {
  const captured: Captured = { body: undefined }
  const res = {
    set statusCode(value: number) {
      captured.status = value
    },
    get statusCode() {
      return captured.status ?? 0
    },
    setHeader: () => undefined,
    end: (text: string) => {
      captured.body = JSON.parse(text) as unknown
    },
  }
  return handler({ url, method } as never, res as never).then(() => captured)
}

function callPost(
  handler: (req: never, res: never) => Promise<void>,
  url: string,
  body: unknown,
): Promise<Captured> {
  const captured: Captured = { body: undefined }
  const res = {
    set statusCode(value: number) {
      captured.status = value
    },
    get statusCode() {
      return captured.status ?? 0
    },
    setHeader: () => undefined,
    end: (text: string) => {
      captured.body = JSON.parse(text) as unknown
    },
  }
  const req = {
    url,
    method: 'POST',
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body), 'utf8')
    },
  }
  return handler(req as never, res as never).then(() => captured)
}

const page: SessionPageData = {
  id: 'ns-20261210-abcd',
  title: '前端探针',
  projectSlug: 'dshproject',
  preset: 'general',
  updatedAt: '2026-12-10T11:00:00.000Z',
  sections: { now: '在接数据', facts: '', open: '等重启' },
  raw: '',
}

/**
 * A memory born in a session other than this one. The vault route must show it; the
 * session routes must not — that difference is the whole point of the wide view.
 */
const otherSessionNote = {
  id: 'note-2',
  kind: 'note' as const,
  track: 'work' as const,
  title: '别的场次写的手记',
  slug: 'elsewhere',
  dateStamp: '20261201',
  shortId: '2b34',
  filePath: 'ignored',
  createdAt: '2026-12-01T11:00:00.000Z',
  updatedAt: '2026-12-01T11:00:00.000Z',
  provenance: 'derived' as const,
  originSessionId: 'ns-other',
  originSceneIds: [],
  originTurnIds: [],
  digestedIds: [],
  tinted: false,
  tones: [],
  binding: 'session' as const,
  status: 'active' as const,
  body: '她说构建要跑两次才稳。',
}

function deps(mapped: Record<string, string>) {
  return {
    hostSessionMap: {
      getNsIdSync: (hostId: string) => mapped[hostId],
    } as unknown as HostSessionMap,
    readPage: (nsId: string) =>
      Promise.resolve(nsId === page.id ? page : null),
    listScenes: (nsId: string) =>
      Promise.resolve(
        nsId === page.id
          ? [
              {
                id: 'scene-1',
                filePath: 'ignored',
                originSessionId: page.id,
                turn: 7,
                dateStamp: '20261210',
                shortId: 'wxyz',
                slug: 'sandbox',
                title: '别看错时文档',
                createdAt: '2026-12-10T11:00:00.000Z',
                provenance: 'original' as const,
                tinted: false,
                body: '她把旧稿摁住了。',
              },
            ]
          : [],
      ),
    listClaims: () =>
      Promise.resolve([
        {
          id: 'claim-1',          entity: 'project:dshproject',
          attribute: 'panel_scope',
          subjectKey: 'project:dshproject::panel_scope',
          value: 'session-only',
          statement: '右栏只看本场',
          status: 'valid' as const,
          provenance: 'original' as const,
          originSessionId: page.id,
          originSceneIds: [],
          validFrom: '2026-12-10T10:00:00.000Z',
          recordedAt: '2026-12-10T10:00:00.000Z',
          binding: 'session' as const,
          cold: false,
        },
        {
          id: 'claim-2',
          entity: 'project:dshproject',
          attribute: 'panel_scope',
          subjectKey: 'project:dshproject::panel_scope',
          value: 'whole-vault',
          statement: '右栏给全库',
          status: 'superseded' as const,
          provenance: 'original' as const,
          originSessionId: 'ns-other',
          originSceneIds: [],
          validFrom: '2026-12-09T10:00:00.000Z',
          recordedAt: '2026-12-09T10:00:00.000Z',
          binding: 'session' as const,
          cold: false,
        },
      ]),
    listMemories: () =>
      Promise.resolve([
        {
          id: 'note-1',
          kind: 'note' as const,
          track: 'work' as const,
          title: '错误边界接住渲染崩溃',
          slug: 'boundary',
          dateStamp: '20261210',
          shortId: '1a12',
          filePath: 'ignored',
          createdAt: '2026-12-10T11:00:00.000Z',
          updatedAt: '2026-12-10T11:00:00.000Z',
          provenance: 'derived' as const,
          originSessionId: page.id,
          originSceneIds: [],
          originTurnIds: [],
          digestedIds: [],
          tinted: false,
          tones: [],
          binding: 'session' as const,
          status: 'active' as const,
          body: '她把红卡片看成了坏事。',
        },
      ]),
  }
}

describe('panel api', () => {
  it('maps a host session id to its canonical ns id and returns the page', async () => {
    const handler = createNarrativeApiHandler(deps({ 'host-uuid': page.id }))
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/session-page?hostId=host-uuid`)
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      ok: true,
      value: { hostId: 'host-uuid', nsId: page.id, page: { id: page.id } },
    })
  })

  it('prefers the live host title over the one recorded at capture time', async () => {
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      resolveHostTitle: () => Promise.resolve('00a 叙事记忆前端'),
    })
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/session-page?hostId=host-uuid`)
    const value = (result.body as { value: { displayTitle?: string; page: { title: string } } }).value
    expect(value.displayTitle).toBe('00a 叙事记忆前端')
    expect(value.page.title).toBe(page.title)
  })

  it('falls back to the raw id when no mapping exists, and reports a missing page honestly', async () => {
    const handler = createNarrativeApiHandler(deps({}))
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/session-page?hostId=unmapped`)
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ ok: true, value: { nsId: 'unmapped', page: null } })
  })

  it('tolerates the two host id shapes stored in the map', async () => {
    // The map holds bare UUIDs for some sessions and `session-` prefixed ids for
    // others; the route must not depend on which shape the renderer sends.
    const handler = createNarrativeApiHandler(deps({ 'bare-uuid': page.id }))
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/session-page?hostId=session-bare-uuid`)
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ ok: true, value: { nsId: page.id, page: { id: page.id } } })
  })

  it('projects scenes without exposing host file paths', async () => {
    const handler = createNarrativeApiHandler(deps({ 'host-uuid': page.id }))
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/scenes?hostId=host-uuid`)
    expect(result.status).toBe(200)
    const value = (result.body as { value: { scenes: Record<string, unknown>[] } }).value
    expect(value.scenes).toHaveLength(1)
    expect(value.scenes[0]).toMatchObject({ id: 'scene-1', turn: 7, title: '别看错时文档' })
    expect(value.scenes[0]).not.toHaveProperty('filePath')
  })

  it('returns only this session\'s decisions, plus whole-vault totals', async () => {
    const handler = createNarrativeApiHandler(deps({ 'host-uuid': page.id }))
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/claims?hostId=host-uuid`)
    expect(result.status).toBe(200)
    const value = (result.body as { value: { claims: { id: string }[]; totals: { active: number; superseded: number } } }).value
    expect(value.claims.map((claim) => claim.id)).toEqual(['claim-1'])
    expect(value.totals).toEqual({ active: 1, superseded: 1 })
  })

  it('projects this session\'s memories without leaking file paths', async () => {
    const handler = createNarrativeApiHandler(deps({ 'host-uuid': page.id }))
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/memories?hostId=host-uuid`)
    expect(result.status).toBe(200)
    const value = (result.body as { value: { memories: Record<string, unknown>[] } }).value
    expect(value.memories).toHaveLength(1)
    expect(value.memories[0]).toMatchObject({ id: 'note-1', kind: 'note', title: '错误边界接住渲染崩溃' })
    expect(value.memories[0]).not.toHaveProperty('filePath')
  })

  it('adds one note to the working record and deletes one by its index', async () => {
    const writes: { nsId: string; text: string; target?: string }[] = []
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      appendNote: (nsId, input) => {
        writes.push({ nsId, text: input.text, ...(input.target === undefined ? {} : { target: input.target }) })
        return Promise.resolve({ index: 0, text: input.text.trim(), replies: [] })
      },
      removeNote: (_nsId, index) => Promise.resolve(index === 0),
    })
    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/notes`, {
      hostId: 'host-uuid',
      text: ' 这条顺序记反了 ',
      target: 'memory:note-1',
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, value: { nsId: page.id, entry: { text: '这条顺序记反了' } } })
    expect(writes).toEqual([{ nsId: page.id, text: ' 这条顺序记反了 ', target: 'memory:note-1' }])

    const removed = await callPost(handler, `${NARRATIVE_API_PREFIX}/notes/remove`, {
      hostId: 'host-uuid',
      index: 0,
    })
    expect(removed.body).toMatchObject({ ok: true, value: { removed: true } })

    const badIndex = await callPost(handler, `${NARRATIVE_API_PREFIX}/notes/remove`, {
      hostId: 'host-uuid',
      index: -1,
    })
    expect(badIndex.status).toBe(400)
    expect(badIndex.body).toMatchObject({ ok: false, error: 'BAD_INDEX' })

    const refused = await call(handler, `${NARRATIVE_API_PREFIX}/notes`)
    expect(refused.status).toBe(405)
  })

  it('carries the workspace climate as read-only context, and null when there is none', async () => {
    const without = await call(
      createNarrativeApiHandler(deps({ 'host-uuid': page.id })),
      `${NARRATIVE_API_PREFIX}/session-page?hostId=host-uuid`,
    )
    expect((without.body as { value: { climate: unknown } }).value.climate).toBeNull()

    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      readClimate: () =>
        Promise.resolve({
          projectSlug: 'dshproject',
          userReferenceLabel: '她',
          pitfalls: '这个工作区的构建要跑两次才稳。',
          rhythm: '她习惯先说结论再补理由。',
          tone: '直说，别绕。',
          updatedAt: '2026-12-09T20:29:21.963Z',
        }),
    })
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/session-page?hostId=host-uuid`)
    expect((result.body as { value: { climate: unknown } }).value.climate).toMatchObject({
      projectSlug: 'dshproject',
      pitfalls: '这个工作区的构建要跑两次才稳。',
    })
  })

  it('lists workspaces without a hostId, and saves a climate over POST', async () => {
    const withoutDeps = await call(
      createNarrativeApiHandler(deps({})),
      `${NARRATIVE_API_PREFIX}/workspaces`,
    )
    expect(withoutDeps.status).toBe(200)
    expect(withoutDeps.body).toMatchObject({ ok: true, value: { workspaces: [] } })

    const saved: { slug: string; patch: Record<string, string> }[] = []
    const handler = createNarrativeApiHandler({
      ...deps({}),
      listWorkspaces: () =>
        Promise.resolve([
          {
            slug: 'dshproject',
            sessionCount: 2,
            lastActiveAt: '2026-12-10T11:00:00.000Z',
            pitfalls: '',
            rhythm: '',
            tone: '',
            userReferenceLabel: '她',
            climateUpdatedAt: '2026-12-09T20:29:21.963Z',
            climatePath: 'Projects/dshproject/climate-dshproject.md',
          },
        ]),
      saveWorkspaceClimate: (slug, patch) => {
        saved.push({ slug, patch: patch as Record<string, string> })
        return Promise.resolve({
          slug,
          sessionCount: 0,
          lastActiveAt: '',
          pitfalls: patch.pitfalls ?? '',
          rhythm: patch.rhythm ?? '',
          tone: patch.tone ?? '',
          userReferenceLabel: '她',
          climateUpdatedAt: '2026-12-11T00:00:00.000Z',
          climatePath: `Projects/${slug}/climate-${slug}.md`,
        })
      },
    })
    const listed = await call(handler, `${NARRATIVE_API_PREFIX}/workspaces`)
    expect((listed.body as { value: { workspaces: { slug: string }[] } }).value.workspaces[0]?.slug).toBe(
      'dshproject',
    )

    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/workspace-climate`, {
      slug: 'dshproject',
      tone: '直说，别绕。',
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, value: { workspace: { tone: '直说，别绕。' } } })
    expect(saved).toEqual([{ slug: 'dshproject', patch: { tone: '直说，别绕。' } }])

    const noSlug = await callPost(handler, `${NARRATIVE_API_PREFIX}/workspace-climate`, { tone: 'x' })
    expect(noSlug.status).toBe(400)
    expect(noSlug.body).toMatchObject({ ok: false, error: 'MISSING_SLUG' })

    const nothing = await callPost(handler, `${NARRATIVE_API_PREFIX}/workspace-climate`, { slug: 'x' })
    expect(nothing.status).toBe(400)
    expect(nothing.body).toMatchObject({ ok: false, error: 'NOTHING_TO_SAVE' })
  })

  it('takes her verdict on one entry, and refuses a verdict without a reason', async () => {
    const seen: { id: string; voided: boolean; reason?: string }[] = []
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      setMemoryVerdict: (_nsId, input) => {
        seen.push({ id: input.id, voided: input.voided, ...(input.reason === undefined ? {} : { reason: input.reason }) })
        if (input.id === 'ghost') return Promise.resolve(null)
        return Promise.resolve({
          id: input.id,
          status: input.voided ? 'superseded' : 'active',
          ...(input.voided && input.reason !== undefined ? { supersededReason: input.reason } : {}),
        })
      },
    })

    const noReason = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-verdict`, {
      hostId: 'host-uuid',
      id: 'note-1',
      voided: true,
    })
    expect(noReason.status).toBe(400)
    expect(noReason.body).toMatchObject({ ok: false, error: 'MISSING_REASON' })
    expect(seen).toEqual([])

    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-verdict`, {
      hostId: 'host-uuid',
      id: 'note-1',
      voided: true,
      reason: ' 这条把顺序记反了 ',
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({
      ok: true,
      value: { nsId: page.id, memory: { id: 'note-1', status: 'superseded', supersededReason: '这条把顺序记反了' } },
    })

    const restored = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-verdict`, {
      hostId: 'host-uuid',
      id: 'note-1',
      voided: false,
    })
    expect(restored.body).toMatchObject({ ok: true, value: { memory: { status: 'active' } } })

    const ghost = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-verdict`, {
      hostId: 'host-uuid',
      id: 'ghost',
      voided: false,
    })
    expect(ghost.status).toBe(404)
  })
  it('takes her verdict on one decision, keyed by the claim id alone', async () => {
    const seen: { id: string; voided: boolean; reason?: string }[] = []
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      setClaimVerdict: (input) => {
        seen.push({
          id: input.id,
          voided: input.voided,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        })
        if (input.id === 'ghost') return Promise.resolve(null)
        return Promise.resolve({
          id: input.id,
          entity: 'project:dshproject',
          attribute: 'panel_scope',
          subjectKey: 'project:dshproject::panel_scope',
          value: 'session-only',
          statement: '右栏只看本场',
          status: input.voided ? 'superseded' : 'valid',
          provenance: 'derived',
          originSessionId: page.id,
          originSceneIds: [],
          validFrom: '2026-12-10T10:00:00.000Z',
          recordedAt: '2026-12-10T10:00:00.000Z',
          binding: 'session',
          cold: false,
          ...(input.voided && input.reason !== undefined ? { correctionNote: input.reason } : {}),
        })
      },
    })

    const noReason = await callPost(handler, `${NARRATIVE_API_PREFIX}/claim-verdict`, {
      id: 'claim-1',
      voided: true,
    })
    expect(noReason.status).toBe(400)
    expect(noReason.body).toMatchObject({ ok: false, error: 'MISSING_REASON' })
    expect(seen).toEqual([])

    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/claim-verdict`, {
      id: 'claim-1',
      voided: true,
      reason: ' 这条把范围记反了 ',
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({
      ok: true,
      value: { claim: { id: 'claim-1', status: 'superseded', correctionNote: '这条把范围记反了' } },
    })
    // No hostId in the body: a decision belongs to the ledger, not to one session.
    expect(seen).toEqual([{ id: 'claim-1', voided: true, reason: '这条把范围记反了' }])

    const ghost = await callPost(handler, `${NARRATIVE_API_PREFIX}/claim-verdict`, {
      id: 'ghost',
      voided: false,
    })
    expect(ghost.status).toBe(404)
  })
  it('reads the whole vault in one call: every memory and the full ledger, no hostId', async () => {
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      listAllMemories: () => Promise.resolve([otherSessionNote]),
    })
    const result = await call(handler, `${NARRATIVE_API_PREFIX}/vault`)
    expect(result.status).toBe(200)
    const value = (
      result.body as {
        value: {
          memories: { id: string; title: string; dateStamp: string; originSessionId: string }[]
          claims: { id: string; entity: string; attribute: string; status: string }[]
        }
      }
    ).value

    // A memory born elsewhere still shows up here: this view is not session-scoped.
    expect(value.memories.map((memory) => memory.id)).toEqual(['note-2'])
    expect(value.memories[0]).toMatchObject({
      title: '别的场次写的手记',
      dateStamp: '20261201',
      originSessionId: 'ns-other',
    })
    // And the ledger arrives whole, superseded entries included.
    expect(value.claims.map((claim) => claim.id)).toEqual(['claim-1', 'claim-2'])
    expect(value.claims[0]).toMatchObject({
      entity: 'project:dshproject',
      attribute: 'panel_scope',
      status: 'valid',
    })

    // Without a reader on the host side the route says so instead of pretending empty.
    const blind = createNarrativeApiHandler(deps({}))
    const missing = await call(blind, `${NARRATIVE_API_PREFIX}/vault`)
    expect(missing.status).toBe(503)
    expect(missing.body).toMatchObject({ ok: false, error: 'READ_UNAVAILABLE' })
  })

  it('pins a memory for the opening snapshot, and says how many actually travel', async () => {
    const seen: { id: string; pinned: boolean }[] = []
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      setMemoryPin: (input) => {
        seen.push(input)
        if (input.id === 'ghost') return Promise.resolve(null)
        return Promise.resolve({
          memory: { ...otherSessionNote, pinned: input.pinned },
          pinnedCount: 4,
        })
      },
    })

    const missing = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-pin`, { pinned: true })
    expect(missing.status).toBe(400)
    expect(missing.body).toMatchObject({ ok: false, error: 'MISSING_ID' })

    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-pin`, {
      id: 'note-2',
      pinned: true,
    })
    expect(ok.status).toBe(200)
    // The limit rides along: four pins exist, so the panel must be able to say that
    // the snapshot only carries three.
    expect(ok.body).toMatchObject({
      ok: true,
      value: { memory: { id: 'note-2', pinned: true }, pinnedCount: 4, pinnedLimit: 3 },
    })
    expect(seen).toEqual([{ id: 'note-2', pinned: true }])

    const ghost = await callPost(handler, `${NARRATIVE_API_PREFIX}/memory-pin`, {
      id: 'ghost',
      pinned: false,
    })
    expect(ghost.status).toBe(404)

    const unwired = await callPost(
      createNarrativeApiHandler(deps({})),
      `${NARRATIVE_API_PREFIX}/memory-pin`,
      { id: 'note-2', pinned: true },
    )
    expect(unwired.status).toBe(503)
  })

  it('lets her read and write the Horizon, and look at the version before this one', async () => {
    const saved: { standing?: string; season?: string }[] = []
    const horizon = {
      standing: '我一直按证据说话',
      season: '这一季在接前端数据',
      version: 7,
      updatedAt: '2026-12-11T10:00:00.000Z',
      lastEditedBy: 'human',
      history: ['horizon-humanbak-20261211-100000.md'],
    }
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      readHorizon: () => Promise.resolve(horizon),
      saveHorizon: (input) => {
        saved.push({ ...input })
        return Promise.resolve({
          ...horizon,
          version: 8,
          ...(input.standing === undefined ? {} : { standing: input.standing }),
        })
      },
      readHorizonSnapshot: (name) =>
        Promise.resolve(
          name === 'horizon-humanbak-20261211-100000.md'
            ? { name, standing: '旧底盘', season: '旧本季' }
            : null,
        ),
    })

    const read = await call(handler, `${NARRATIVE_API_PREFIX}/horizon`)
    expect(read.status).toBe(200)
    expect(read.body).toMatchObject({
      ok: true,
      value: { horizon: { version: 7, standing: '我一直按证据说话' }, limit: 300 },
    })

    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/horizon`, { season: '这一季改了' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, value: { horizon: { version: 8 } } })
    expect(saved).toEqual([{ season: '这一季改了' }])

    const nothing = await callPost(handler, `${NARRATIVE_API_PREFIX}/horizon`, {})
    expect(nothing.status).toBe(400)
    expect(nothing.body).toMatchObject({ ok: false, error: 'NOTHING_TO_SAVE' })

    const snap = await call(
      handler,
      `${NARRATIVE_API_PREFIX}/horizon-snapshot?name=horizon-humanbak-20261211-100000.md`,
    )
    expect(snap.status).toBe(200)
    expect(snap.body).toMatchObject({ ok: true, value: { snapshot: { standing: '旧底盘' } } })

    const noName = await call(handler, `${NARRATIVE_API_PREFIX}/horizon-snapshot`)
    expect(noName.status).toBe(400)
    expect(noName.body).toMatchObject({ ok: false, error: 'MISSING_NAME' })

    const ghost = await call(handler, `${NARRATIVE_API_PREFIX}/horizon-snapshot?name=horizon-nope.md`)
    expect(ghost.status).toBe(404)
  })

  it('reads 「我们」 and takes only her base text, never the 近况 paragraph', async () => {
    const saved: string[] = []
    const us = {
      standing: '我们之间不客套。',
      season: '她近来在读博尔赫斯。',
      updatedAt: '2026-12-10T10:00:00.000Z',
      lastEditedBy: 'human',
    }
    const handler = createNarrativeApiHandler({
      ...deps({ 'host-uuid': page.id }),
      readUs: () => Promise.resolve(us),
      saveUsStanding: (standing) => {
        saved.push(standing)
        return Promise.resolve({ ...us, standing })
      },
    })

    const read = await call(handler, `${NARRATIVE_API_PREFIX}/us`)
    expect(read.status).toBe(200)
    expect(read.body).toMatchObject({
      ok: true,
      value: { us: { standing: '我们之间不客套。' }, seasonLimit: 120 },
    })

    const ok = await callPost(handler, `${NARRATIVE_API_PREFIX}/us`, { standing: '新的底盘' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, value: { us: { standing: '新的底盘' } } })
    expect(saved).toEqual(['新的底盘'])

    // A stray `season` key is not read: this route has no way to touch that paragraph.
    const ignored = await callPost(handler, `${NARRATIVE_API_PREFIX}/us`, {
      standing: 'x',
      season: 'y',
    })
    expect(ignored.status).toBe(200)
    expect(saved).toEqual(['新的底盘', 'x'])

    const nothing = await callPost(handler, `${NARRATIVE_API_PREFIX}/us`, {})
    expect(nothing.status).toBe(400)
    expect(nothing.body).toMatchObject({ ok: false, error: 'NOTHING_TO_SAVE' })
  })

  it('rejects a missing hostId and an unknown route with readable envelopes', async () => {
    const handler = createNarrativeApiHandler(deps({}))
    const missing = await call(handler, `${NARRATIVE_API_PREFIX}/session-page`)
    expect(missing.status).toBe(400)
    expect(missing.body).toMatchObject({ ok: false, error: 'MISSING_HOST_ID' })

    const unknown = await call(handler, `${NARRATIVE_API_PREFIX}/nope`)
    expect(unknown.status).toBe(404)
    expect(unknown.body).toMatchObject({ ok: false, error: 'NOT_FOUND' })
  })
})
