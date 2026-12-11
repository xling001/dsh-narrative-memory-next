import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildLegalEntityPool,
  ClaimHardConflictError,
  ClaimsStore,
  DEFAULT_GLOBAL_HISTORY_MAX_GENERATIONS,
  GlobalStore,
  isTransientStatusAttribute,
  normalizeAttributeKey,
  TransientStatusClaimError,
} from '../src/global-store/index.js'
import { createVaultPaths, visibleTracksForPreset } from '../src/paths.js'

describe('M3 global-store & bitemporal claims ledger', () => {
  let tempDir: string
  let globalStore: GlobalStore
  let claimsStore: ClaimsStore

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-nm-v2-m3-'))
    const paths = createVaultPaths(join(tempDir, 'NarrativeVault'))
    globalStore = new GlobalStore(paths)
    claimsStore = new ClaimsStore(paths)
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('tracks Horizon, Portrait, and Climate edits in shared audit journal and detects external human Horizon edits', async () => {
    const h1 = await globalStore.writeHorizon({
      body: '我正推进 v2 灵魂地基，先把契约和单测钉死。',
      actor: 'model',
      reason: '初始视界',
      now: new Date('2026-12-07T08:00:00.000Z'),
    })
    expect(h1.lastEditedBy).toBe('model')
    expect(h1.version).toBe(1)

    // Simulate direct external human edit on narrative-horizon.md (e.g., in Obsidian/VSCode)
    const raw = await readFile(globalStore.paths.horizonFile(), 'utf8')
    await writeFile(
      globalStore.paths.horizonFile(),
      raw.replace('先把契约和单测钉死。', '先把契约、单测和防失真地基钉死，节奏放慢一点。'),
      'utf8',
    )

    const synced = await globalStore.syncExternalHumanHorizonEdit(
      new Date('2026-12-07T09:00:00.000Z'),
    )
    expect(synced).not.toBeNull()
    expect(synced!.actor).toBe('human')
    expect(synced!.target).toBe('horizon')
    expect(synced!.diffSummary).toContain('节奏放慢一点')

    const latestHuman = await globalStore.getLatestHumanEditDiff('horizon')
    expect(latestHuman?.id).toBe(synced!.id)

    // Portrait write enforces Hard Gate & logs target='portrait' to shared journal
    await expect(
      globalStore.writePortrait({
        body: '我记得那天她加班到很晚。',
        actor: 'model',
      }),
    ).rejects.toThrow(/PORTRAIT_FIRST_PERSON_MEMOIR/)

    await globalStore.writePortrait({
      body: '做事看重边界与可核验证据；近两周在密集推进插件开发 <!-- seen:2026-12-07 -->',
      actor: 'human',
      reason: '人工校准画像',
    })

    // Climate edit also logs to shared journal with target='climate' (P1-9)
    await globalStore.recordClimateEdit({
      projectSlug: 'dsh-narrative-memory',
      actor: 'human',
      previousText: '语气偏直',
      nextText: '工程时干脆利落',
    })

    const allJournal = await globalStore.listJournal()
    expect(allJournal.map((e) => e.target)).toEqual(['horizon', 'horizon', 'portrait', 'climate'])

    // recordHorizonNoChange increments streak without altering prose
    const afterNoChange = await globalStore.recordHorizonNoChange()
    expect(afterNoChange?.consecutiveNoChangeCount).toBe(1)
    expect(afterNoChange?.body).toContain('节奏放慢一点')
  })

  it('persists full v2.1 zero-migration metadata, supports 2-step motif digestion, and cascades archival cold state while keeping detached memories active', async () => {
    const vRes = await globalStore.createMemory({
      kind: 'verbatim',
      title: '测试全绿那一句',
      body: '第 14 轮测试全绿时，她说“终于不用盯着旧 fork 绕路了”。',
      quote: '终于不用盯着旧 fork 绕路了',
      provenance: 'original',
      originSessionId: 'ns-20261207-aaa111',
      originSceneIds: ['scene-20261207-t014-a1b2-测试全绿'],
      originTurnIds: ['turn-14'],
      tinted: true,
      tones: ['笃定', '轻松'],
      binding: 'session',
      projectSlug: 'dsh-narrative-memory',
      date: new Date('2026-12-07T10:00:00.000Z'),
      shortId: 'c3d4',
    })
    expect(vRes.accepted).toBe(true)
    expect(vRes.memory).toBeDefined()

    // Verify v2.1 zero-migration metadata persisted cleanly to disk
    const listed = await globalStore.listMemories()
    expect(listed).toHaveLength(1)
    const saved = listed[0]!
    expect(saved.originSessionId).toBe('ns-20261207-aaa111')
    expect(saved.originSceneIds).toEqual(['scene-20261207-t014-a1b2-测试全绿'])
    expect(saved.tinted).toBe(true)
    expect(saved.tones).toEqual(['笃定', '轻松'])
    expect(saved.binding).toBe('session')
    expect(saved.digestedIds).toEqual([])

    // Create a detached habit (2 distinct sessions) & a motif digesting the verbatim
    const hRes = await globalStore.createMemory({
      kind: 'habit',
      title: '先跑最小单测再重构',
      body: '每当要动核心模块，往往先把最小单测跑绿再改下一步。',
      provenance: 'original',
      originSessionId: 'ns-20261207-bbb222',
      evidenceIds: ['scene-a', 'scene-b'],
      evidenceSessionIds: ['ns-20261201-aaa111', 'ns-20261207-bbb222'],
      binding: 'detached',
      tones: ['稳当'],
      date: new Date('2026-12-07T11:00:00.000Z'),
      shortId: 'f6a7',
    })
    expect(hRes.accepted).toBe(true)
    expect(hRes.memory?.binding).toBe('detached')
    expect(hRes.memory?.track).toBe('work')

    // R1 slim on-disk frontmatter: no empty fields, origin as an Obsidian link, round-trips.
    const habitRaw = await readFile(hRes.memory!.filePath, 'utf8')
    expect(hRes.memory!.filePath).toContain(join('Global', 'Work', 'habit-'))
    expect(habitRaw).toContain('origin: "[[ns-20261207-bbb222-page]]"')
    expect(habitRaw).not.toMatch(/: \[\]|: ""|detachedAt|dateStamp|shortId|slug:/)
    expect(habitRaw).not.toContain('binding:')
    const reread = (await globalStore.listMemories({ kind: 'habit' })).find((m) => m.id === hRes.memory!.id)
    expect(reread?.originSessionId).toBe('ns-20261207-bbb222')
    expect(reread?.shortId).toBe('f6a7')
    expect(reread?.tones).toEqual(['稳当'])

    // A property added by hand in Obsidian survives a status rewrite (pin).
    await writeFile(hRes.memory!.filePath, habitRaw.replace('status: "active"', 'status: "active"\nmood: "想留着"'), 'utf8')
    await globalStore.setMemoryPinned(hRes.memory!.id, true)
    const afterPin = await readFile(hRes.memory!.filePath, 'utf8')
    expect(afterPin).toContain('mood: "想留着"')
    expect(afterPin).toContain('pinned: true')
    await globalStore.setMemoryPinned(hRes.memory!.id, false)

    // Motif digests vRes.memory.id + ignores a hallucinated sourceId
    const mRes = await globalStore.createMemory({
      kind: 'motif',
      title: '脱离旧包袱后的轻快感',
      body: '回头看这几次从零重建的节点，我每次最踏实的时刻都不是写完新功能，而是亲手甩掉旧 fork 包袱、测试全绿的那一秒。',
      provenance: 'derived',
      originSessionId: 'ns-20261207-bbb222',
      motifSources: [
        { sourceId: saved.id, clause: '那次测试全绿后终于不用绕路' },
        { sourceId: 'non-existent-id', clause: '编造来源' },
      ],
      binding: 'detached',
      tinted: true,
      tones: ['释然'],
      date: new Date('2026-12-07T12:00:00.000Z'),
      shortId: 'b8c9',
    })
    expect(mRes.accepted).toBe(true)
    expect(mRes.digestedIds).toEqual([saved.id])

    // Digested L1 stepped out of default listMemories, visible when includeDigested=true
    const activeAfterDigest = await globalStore.listMemories()
    expect(activeAfterDigest.map((m) => m.id)).not.toContain(saved.id)
    const withDigested = await globalStore.listMemories({ includeDigested: true })
    expect(withDigested.find((m) => m.id === saved.id)?.status).toBe('digested')

    // Session-bound note turns cold on archiveCascade, while detached habit/motif stay active
    const nRes = await globalStore.createMemory({
      kind: 'note',
      title: '临时调试端口记录',
      body: '本次调试临时使用了 5179 端口。',
      provenance: 'original',
      originSessionId: 'ns-20261207-ccc333',
      binding: 'session',
      date: new Date('2026-12-07T13:00:00.000Z'),
      shortId: 'd4e5',
    })
    expect(nRes.accepted).toBe(true)

    const cooled = await globalStore.archiveCascade({ sessionId: 'ns-20261207-ccc333' })
    expect(cooled).toBe(1)

    // Default recall hides cold memory; includeCold=true surfaces it
    expect(await globalStore.recallMemories('5179 端口')).toHaveLength(0)
    const coldHit = await globalStore.recallMemories('5179 端口', { includeCold: true })
    expect(coldHit).toHaveLength(1)
    expect(coldHit[0]!.label).toContain('冷存')
    expect(coldHit[0]!.originSessionId).toBe('ns-20261207-ccc333')

    // P1-1 pinned toggle & P1-3 migrated provenance persistence
    const pinnedRes = await globalStore.setMemoryPinned(mRes.memory!.id, true)
    expect(pinnedRes?.pinned).toBe(true)
    const pinnedList = await globalStore.listPinnedMemories(3)
    expect(pinnedList.map((m) => m.id)).toEqual([mRes.memory!.id])

    const migratedRes = await globalStore.createMemory({
      kind: 'verbatim',
      title: '旧仓带回源原话',
      body: '迁移自旧仓，带真实原话“作者不可外包”。',
      quote: '作者不可外包',
      provenance: 'migrated',
      originSessionId: 'ns-20261207-legacy',
      originSceneIds: ['ep_20261207_001'],
      binding: 'detached',
      shortId: 'm1g1',
    })
    expect(migratedRes.accepted).toBe(true)
    expect(migratedRes.memory?.provenance).toBe('migrated')
  })

  it('enforces normalized subjectKey claims, legal entity pool, hard_conflict supersede, soft_candidate synonyms, and verification checklist', async () => {
    expect(normalizeAttributeKey('BufferDirStatus')).toBe('buffer_dir_status')
    const pool = buildLegalEntityPool({
      projectSlug: 'dsh-narrative-memory',
      preset: 'engineering',
      platform: 'win32',
    })
    expect(pool).toContain('project:dsh-narrative-memory')
    expect(pool).toContain('user:global')

    // Echo claim rejected
    await expect(
      claimsStore.upsertClaim(
        {
          entity: 'project:dsh-narrative-memory',
          attribute: 'buffer_dir_exists',
          value: 'false',
          statement: 'buffer 目录从未创建',
          provenance: 'echo',
          originSessionId: 'ns-20261207-c101aa',
          binding: 'project',
        },
        { legalEntityPool: pool },
      ),
    ).rejects.toThrow(/echo/)

    // Entity outside legal pool rejected
    await expect(
      claimsStore.upsertClaim(
        {
          entity: 'invented:alias',
          attribute: 'buffer_dir_exists',
          value: 'false',
          statement: '自由发明的实体名',
          provenance: 'original',
          originSessionId: 'ns-20261207-c101aa',
          binding: 'project',
        },
        { legalEntityPool: pool },
      ),
    ).rejects.toThrow(/outside legal entity pool/)

    // Record initial claim
    const first = await claimsStore.upsertClaim(
      {
        entity: 'project:dsh-narrative-memory',
        attribute: 'buffer_dir_exists',
        value: 'false',
        statement: '旧判断：buffer 目录未创建',
        provenance: 'original',
        originSessionId: 'ns-20261207-c101aa',
        originTurnId: 'turn-4',
        binding: 'project',
        projectSlug: 'dsh-narrative-memory',
      },
      { legalEntityPool: pool },
    )
    expect(first.conflict.kind).toBe('none')

    // Code-extracted verification checklist surfaces active claim
    const checklist = await claimsStore.buildVerificationChecklist({ entities: pool })
    expect(checklist).toHaveLength(1)
    expect(checklist[0]!.subjectKey).toBe('project:dsh-narrative-memory::buffer_dir_exists')

    // Conflicting value WITHOUT explicit resolution throws ClaimHardConflictError
    await expect(
      claimsStore.upsertClaim(
        {
          entity: 'project:dsh-narrative-memory',
          attribute: 'buffer_dir_exists',
          value: 'true',
          statement: '第 18 轮核对目录已存在',
          provenance: 'original',
          originSessionId: 'ns-20261207-c101aa',
          originTurnId: 'turn-18',
          binding: 'project',
          projectSlug: 'dsh-narrative-memory',
        },
        { legalEntityPool: pool },
      ),
    ).rejects.toThrow(ClaimHardConflictError)

    // Explicit supersede marks old claim `superseded` with validTo + supersededBy
    const resolved = await claimsStore.upsertClaim(
      {
        entity: 'project:dsh-narrative-memory',
        attribute: 'buffer_dir_exists',
        value: 'true',
        statement: '原来这么以为目录未建，后来核对 ls 发现早已创建，是采样吞行。',
        provenance: 'original',
        originSessionId: 'ns-20261207-c101aa',
        originTurnId: 'turn-18',
        binding: 'project',
        projectSlug: 'dsh-narrative-memory',
      },
      {
        legalEntityPool: pool,
        resolution: { mode: 'supersede', correctionNote: '第 18 轮 ls 回执更正' },
      },
    )
    expect(resolved.supersededIds).toEqual([first.claim.id])

    const allClaims = await claimsStore.listClaims({ includeSuperseded: true })
    const oldClaim = allClaims.find((c) => c.id === first.claim.id)!
    expect(oldClaim.status).toBe('superseded')
    expect(oldClaim.supersededBy).toBe(resolved.claim.id)
    expect(oldClaim.validTo).toBeDefined()

    // Soft synonym candidate detection on similar attribute key under same entity
    const synonym = await claimsStore.upsertClaim(
      {
        entity: 'project:dsh-narrative-memory',
        attribute: 'buffer_dir_exist_flag',
        value: 'true',
        statement: '同义属性测试',
        provenance: 'original',
        originSessionId: 'ns-20261207-c101aa',
        binding: 'project',
        projectSlug: 'dsh-narrative-memory',
      },
      { legalEntityPool: pool },
    )
    expect(synonym.conflict.kind).toBe('soft_candidate')
    expect(synonym.conflict.synonymCandidates.length).toBeGreaterThan(0)
  })

  it('Phase 2.8 P0-2, P0-3 & P0-4: dual-anchor Horizon protects standing from model, excludes initial import from latestHumanEditDiff, and safely coerces non-string claims', async () => {
    // 1. P0-3: Initial human import (previousText === '') must NOT count as latestHumanEditDiff
    const imported = await globalStore.writeHorizon({
      standing: '只凭实证，不替对方主张，保持克制而有温度的声线。',
      season: '正在收口 v2 叙事记忆真机验收。',
      actor: 'human',
      reason: '首次导入初始 Horizon',
    })
    expect(imported.hasDualAnchors).toBe(true)
    expect(imported.standing).toContain('只凭实证')
    expect(imported.season).toContain('真机验收')
    expect(await globalStore.getLatestHumanEditDiff('horizon')).toBeNull()

    // 2. P0-2: Model attempting to overwrite `standing` MUST be rejected at code level
    await expect(
      globalStore.writeHorizon({
        standing: '模型擅自改写常驻底盘',
        season: '更新本季主线',
        actor: 'model',
      }),
    ).rejects.toThrow(/human-only/)

    // Model updating `season` leaves `standing` byte-for-byte intact!
    const modelUpdated = await globalStore.writeHorizon({
      season: '我正推进 Phase 2.8 全局治理与分叉尺子统一。',
      actor: 'model',
      reason: '更新本季主线',
    })
    expect(modelUpdated.standing).toBe('只凭实证，不替对方主张，保持克制而有温度的声线。')
    expect(modelUpdated.season).toBe('我正推进 Phase 2.8 全局治理与分叉尺子统一。')

    // Genuine human edit on existing Horizon DOES return from getLatestHumanEditDiff
    await globalStore.writeHorizon({
      season: '我正推进 Phase 2.8，节奏放稳。',
      actor: 'human',
      reason: '人工微调本季主线',
    })
    const realHumanDiff = await globalStore.getLatestHumanEditDiff('horizon')
    expect(realHumanDiff).not.toBeNull()
    expect(realHumanDiff!.previousText.trim().length).toBeGreaterThan(0)

    // 3. P0-4: Non-string claim values (boolean / number / array) safely coerce with Soft Warning
    const nonStrRes = await claimsStore.upsertClaim({
      entity: 'project:demo-project',
      attribute: 'tools_registered',
      value: true as unknown as string,
      statement: 4 as unknown as string,
      provenance: 'original',
      originSessionId: 'ns-20261208-c0399f',
      binding: 'project',
      projectSlug: 'demo-project',
    })
    expect(nonStrRes.claim.value).toBe('true')
    expect(nonStrRes.claim.statement).toBe('4')
    expect(nonStrRes.warnings.length).toBeGreaterThanOrEqual(2)

    const arrayValRes = await claimsStore.upsertClaim({
      entity: 'project:demo-project',
      attribute: 'active_tools',
      value: ['narrative_capture', 'memory_recall'] as unknown as string,
      statement: '已注册工具数组',
      provenance: 'original',
      originSessionId: 'ns-20261208-c0399f',
      binding: 'project',
      projectSlug: 'demo-project',
    })
    expect(arrayValRes.claim.value).toBe('["narrative_capture","memory_recall"]')
    expect(arrayValRes.warnings.length).toBeGreaterThanOrEqual(1)
  })

  it('Phase 2.9: rejects transient *_status/*_state claims, downgrades original without evidenceRef to derived, tracks lastVerifiedAt, and rotates Global/_history/ snapshots', async () => {
    // 1. Transient status attributes are rejected deterministically
    expect(isTransientStatusAttribute('narrative_consolidate_status')).toBe(true)
    expect(isTransientStatusAttribute('memory_tools_status')).toBe(true)
    expect(isTransientStatusAttribute('current_status')).toBe(true)
    expect(isTransientStatusAttribute('status')).toBe(true)
    expect(isTransientStatusAttribute('build_state')).toBe(true)
    expect(isTransientStatusAttribute('buffer_dir_exists')).toBe(false)

    await expect(
      claimsStore.upsertClaim({
        entity: 'project:demo-project',
        attribute: 'narrative_consolidate_status',
        value: 'failed',
        statement: '某次运行失败的瞬时状态不应进 claims',
        provenance: 'original',
        evidenceRef: 'turn-3',
        originSessionId: 'ns-20261208-c0399f',
        binding: 'project',
      }),
    ).rejects.toThrow(TransientStatusClaimError)

    // 2. original WITHOUT evidenceRef auto-downgrades to derived + Soft Warning; WITH evidenceRef stays original + sets lastVerifiedAt
    const emptyEvidence = await claimsStore.upsertClaim({
      entity: 'project:demo-project',
      attribute: 'default_branch_policy',
      value: 'main_protected',
      statement: '缺依据的 original 必须降级',
      provenance: 'original',
      originSessionId: 'ns-20261208-c0399f',
      binding: 'project',
      now: new Date('2026-12-08T05:00:00.000Z'),
    })
    expect(emptyEvidence.claim.provenance).toBe('derived')
    expect(emptyEvidence.claim.lastVerifiedAt).toBe('2026-12-08T05:00:00.000Z')
    expect(emptyEvidence.warnings.some((w) => w.includes('evidenceRef'))).toBe(true)

    const withEvidence = await claimsStore.upsertClaim({
      entity: 'project:demo-project',
      attribute: 'vault_isolation_rule',
      value: 'strict_readonly_legacy',
      statement: '旧记忆库严格只读',
      provenance: 'original',
      evidenceRef: 'turn-2: 用户明确要求旧库只读不碰',
      originSessionId: 'ns-20261208-c0399f',
      binding: 'project',
      now: new Date('2026-12-08T05:01:00.000Z'),
    })
    expect(withEvidence.claim.provenance).toBe('original')
    expect(withEvidence.claim.lastVerifiedAt).toBe('2026-12-08T05:01:00.000Z')

    const confirmed = await claimsStore.confirmClaim(
      withEvidence.claim.id,
      new Date('2026-12-08T06:00:00.000Z'),
    )
    expect(confirmed?.lastVerifiedAt).toBe('2026-12-08T06:00:00.000Z')

    // 3. Global/_history/ full generational backup before overwrite + 20-gen rotation (Horizon & Portrait)
    expect(DEFAULT_GLOBAL_HISTORY_MAX_GENERATIONS).toBe(20)
    const baseMs = Date.parse('2026-12-08T05:00:00.000Z')

    // Write initial Horizon (no snapshot yet since no prior file)
    await globalStore.writeHorizon({
      standing: '常驻底盘 v0',
      season: '第 0 代主线',
      actor: 'human',
      now: new Date(baseMs),
    })
    expect(await globalStore.listHistorySnapshots('horizon')).toHaveLength(0)

    // Overwrite 22 more times -> triggers 22 snapshots, rotated down to exact 20 newest!
    for (let i = 1; i <= 22; i += 1) {
      await globalStore.writeHorizon({
        season: `第 ${String(i)} 代主线`,
        actor: i % 5 === 0 ? 'human' : 'model',
        now: new Date(baseMs + i * 1000),
      })
    }
    const horizonHistory = await globalStore.listHistorySnapshots('horizon')
    expect(horizonHistory).toHaveLength(20)
    expect(horizonHistory.some((f) => f.includes('rewritebak'))).toBe(true)
    expect(horizonHistory.some((f) => f.includes('humanbak'))).toBe(true)
    // Oldest surviving snapshot should be generation 2 (generations 0 and 1 were pruned!)
    const oldestKeptRaw = await readFile(
      join(globalStore.paths.globalHistoryRoot(), horizonHistory[0]!),
      'utf8',
    )
    expect(oldestKeptRaw).toContain('第 2 代主线')
    const newestKeptRaw = await readFile(
      join(globalStore.paths.globalHistoryRoot(), horizonHistory[horizonHistory.length - 1]!),
      'utf8',
    )
    expect(newestKeptRaw).toContain('第 21 代主线')

    // Portrait overwrite also snapshots previous generation into Global/_history/
    await globalStore.writePortrait({
      body: '做事看重实证与清晰边界。',
      actor: 'human',
      now: new Date(baseMs),
    })
    await globalStore.writePortrait({
      body: '做事看重实证、清晰边界与克制节奏。',
      actor: 'model',
      now: new Date(baseMs + 5000),
    })
    const portraitHistory = await globalStore.listHistorySnapshots('portrait')
    expect(portraitHistory).toHaveLength(1)
    expect(portraitHistory[0]).toMatch(/^portrait-rewritebak-\d{8}-\d{6}\.md$/)
    const portraitSnapRaw = await readFile(
      join(globalStore.paths.globalHistoryRoot(), portraitHistory[0]!),
      'utf8',
    )
    expect(portraitSnapRaw).toContain('做事看重实证与清晰边界。')

    // 4. Phase 2.10: Same-value claim deduplicates (refreshes lastVerifiedAt) + Chinese 2-gram & quote recall + NarrativeStyle persistence
    const dupClaim = await claimsStore.upsertClaim({
      entity: 'project:demo-project',
      attribute: 'vault_isolation_rule',
      value: 'strict_readonly_legacy',
      statement: '重复确认旧库只读',
      provenance: 'original',
      evidenceRef: 'turn-9: 再次确认',
      originSessionId: 'ns-20261208-c0399f',
      binding: 'project',
      now: new Date('2026-12-08T07:00:00.000Z'),
    })
    expect(dupClaim.deduplicated).toBe(true)
    expect(dupClaim.claim.lastVerifiedAt).toBe('2026-12-08T07:00:00.000Z')
    const allVaultRuleClaims = (await claimsStore.listClaims()).filter(
      (c) => c.attribute === 'vault_isolation_rule',
    )
    expect(allVaultRuleClaims).toHaveLength(1)

    // Chinese 2-gram + quote recall matches unspaced Chinese queries
    await globalStore.createMemory({
      kind: 'verbatim',
      title: '核验工具面',
      body: '下午重编后工具面立刻正常了。',
      quote: '不要凭印象猜测构建缓存路径',
      provenance: 'derived',
      originSessionId: 'ns-20261208-c0399f',
      binding: 'detached',
      shortId: 'q2g1',
    })
    const bigramHit = await globalStore.recallMemories('构建缓存路径猜测')
    expect(bigramHit.some((n) => n.quote === '不要凭印象猜测构建缓存路径')).toBe(true)

    // GlobalNarrativeStyle persists cleanly to narrative-persona.json and falls back gracefully
    await globalStore.writeNarrativeStyle({
      version: 3,
      userReferenceLabel: '你',
      writingFloor: { lines: ['落回具体动作与真实细节。'] },
      contrastExamples: [
        { aspect: '克制', prefer: '直接说清现象。', avoid: '宏大空泛升华。', why: '去套话' },
      ],
    })
    const loadedStyle = await globalStore.readNarrativeStyle()
    expect(loadedStyle.userReferenceLabel).toBe('你')
    expect(loadedStyle.writingFloor.lines).toEqual(['落回具体动作与真实细节。'])

    // 5. Phase 2.10+: Auto-retire legacy valid `*_status` claims on load/checklist to break uncontested deadlock
    const ledgerPath = claimsStore.paths.claimsFile()
    const currentLedger = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
      version: number
      updatedAt: string
      claims: Record<string, unknown>[]
    }
    currentLedger.claims.push({
      id: 'claim-20261208-legacy01',
      entity: 'project:demo-project',
      attribute: 'narrative_consolidate_status',
      subjectKey: 'project:demo-project::narrative_consolidate_status',
      value: 'step_2_failed',
      statement: '旧版写入的瞬时运行状态',
      status: 'valid',
      provenance: 'original',
      originSessionId: 'ns-20261208-c0399f',
      originSceneIds: [],
      validFrom: '2026-12-08T01:00:00.000Z',
      recordedAt: '2026-12-08T01:00:00.000Z',
      binding: 'project',
      projectSlug: 'demo-project',
      cold: false,
    })
    await writeFile(ledgerPath, JSON.stringify(currentLedger, null, 2) + '\n', 'utf8')

    const checklist = await claimsStore.buildVerificationChecklist()
    expect(checklist.some((item) => item.attribute === 'narrative_consolidate_status')).toBe(false)

    const allWithRetired = await claimsStore.listClaims({ includeSuperseded: true, includeCold: true })
    const retired = allWithRetired.find((c) => c.id === 'claim-20261208-legacy01')
    expect(retired?.status).toBe('superseded')
    expect(retired?.cold).toBe(true)
    expect(retired?.validTo).toBeTruthy()
  })
  it('R2: work sessions never see companion-track memories in recall or pinned anchors', async () => {
    const work = await globalStore.createMemory({
      kind: 'note', title: '雨天也要跑测试', body: '下雨那天也先把测试跑绿。', provenance: 'derived',
      originSessionId: 'ns-20261209-work01', binding: 'detached', preset: 'engineering', pinned: true,
    })
    const comp = await globalStore.createMemory({
      kind: 'verbatim', title: '她说下雨天想睡', body: '她说“下雨天只想睡觉”。', quote: '下雨天只想睡觉', provenance: 'derived',
      originSessionId: 'ns-20261209-comp01', binding: 'detached', preset: 'companion', pinned: true,
    })
    expect(work.memory?.track).toBe('work')
    expect(comp.memory?.track).toBe('companion')

    const workRecall = await globalStore.recallMemories('下雨', { tracks: visibleTracksForPreset('engineering') })
    expect(workRecall.map((n) => n.id)).toEqual([work.memory!.id])
    const compRecall = await globalStore.recallMemories('下雨', { tracks: visibleTracksForPreset('companion') })
    expect(compRecall.map((n) => n.id).sort()).toEqual([work.memory!.id, comp.memory!.id].sort())

    const workPinned = await globalStore.listPinnedMemories(3, visibleTracksForPreset('legal'))
    expect(workPinned.map((m) => m.id)).toEqual([work.memory!.id])
  })
  it('R3: 「我们」 page — default base is created once, model only rewrites 近况, human edits survive, over-limit is refused', async () => {
    expect(await globalStore.ensureUsPage('阿苓')).toBe(true)
    expect(await globalStore.ensureUsPage('阿苓')).toBe(false)
    const fresh = await globalStore.readUs()
    expect(fresh?.standing).toContain('阿苓是和我一起做事')
    expect(fresh?.season).toBe('')

    // Human edits the base in Obsidian.
    const usPath = createVaultPaths(join(tempDir, 'NarrativeVault')).usFile()
    const raw = await readFile(usPath, 'utf8')
    await writeFile(usPath, raw.replace('阿苓是和我一起做事、也一起说话的人。', '阿苓是我的恋人。'), 'utf8')

    const written = await globalStore.writeUsSeason({ season: '阿苓这几天，说话总在半句停下来，我就不催。', actor: 'model' })
    expect(written.standing).toContain('阿苓是我的恋人。')
    expect(written.season).toBe('阿苓这几天，说话总在半句停下来，我就不催。')

    await globalStore.writeUsSeason({ season: '阿苓今天，提到想换本书看，语气是轻的。', actor: 'model' })
    expect(await globalStore.listHistorySnapshots('us')).toHaveLength(1)
    const journal = await globalStore.listJournal({ target: 'us' })
    expect(journal.length).toBe(2)

    await expect(
      globalStore.writeUsSeason({ season: '她今天，'.repeat(40), actor: 'model' }),
    ).rejects.toThrow(/LENGTH_OVER_LIMIT/)
    expect((await globalStore.readUs())?.season).toBe('阿苓今天，提到想换本书看，语气是轻的。')
  })
  it('R3.1: a memory without quote or tool receipt can never be original', async () => {
    const res = await globalStore.createMemory({
      kind: 'note', title: '无原话的判断', body: '这条没有任何可核对的原话。', provenance: 'original',
      originSessionId: 'ns-20261209-abc123', binding: 'detached',
    })
    expect(res.accepted).toBe(true)
    expect(res.memory?.provenance).toBe('derived')
  })
  it('R4: 后来再看 appends a dated section and leaves the original text byte-for-byte; refuses the same session and over-limit text', async () => {
    const res = await globalStore.createMemory({
      kind: 'verbatim', title: '雨天', body: '那天她说“下雨天只想睡觉”。', quote: '下雨天只想睡觉', provenance: 'derived',
      originSessionId: 'ns-20261201-old001', binding: 'detached', preset: 'companion', shortId: 'rv01',
    })
    const before = await readFile(res.memory!.filePath, 'utf8')
    const beforeBody = before.slice(before.indexOf('---', 3) + 3).trim()

    const out = await globalStore.appendRevisit({
      memoryId: res.memory!.id,
      text: '现在回头看，那句不是困，是想被允许什么都不做。',
      fromSessionId: 'ns-20261209-new002',
      now: new Date(2026, 11, 9, 10, 0, 0),
    })
    const after = await readFile(res.memory!.filePath, 'utf8')
    const afterBody = after.slice(after.indexOf('---', 3) + 3).trim()
    // Byte-level append: the whole previous file must be an untouched prefix,
    // not merely the body (re-serialization would rewrite frontmatter too).
    expect(after.startsWith(before)).toBe(true)
    expect(afterBody.startsWith(beforeBody)).toBe(true)
    expect(afterBody).toContain('## 后来再看 · 2026-12-09 · 来自 [[ns-20261209-new002-page]]')
    expect(out.previousRaw).toBe(before)

    await expect(
      globalStore.appendRevisit({ memoryId: res.memory!.id, text: '同一场不能回看自己。', fromSessionId: 'ns-20261201-old001' }),
    ).rejects.toThrow(/后来再看/)
    await expect(
      globalStore.appendRevisit({ memoryId: res.memory!.id, text: '太长了。'.repeat(80), fromSessionId: 'ns-20261209-new003' }),
    ).rejects.toThrow(/LENGTH_OVER_LIMIT/)

    await globalStore.restoreMemoryRaw(res.memory!.filePath, out.previousRaw)
    expect(await readFile(res.memory!.filePath, 'utf8')).toBe(before)
  })

  it('标旧的: a verdict plus a pointer, the body untouched, and the previous text handed back for rollback', async () => {
    const wrong = await globalStore.createMemory({
      kind: 'note', title: '旧的理解', body: '她以前以为顺序是先查日志再复现。', provenance: 'derived',
      originSessionId: 'ns-20261201-old001', binding: 'detached', preset: 'engineering', shortId: 'sp01',
    })
    const right = await globalStore.createMemory({
      kind: 'note', title: '新的理解', body: '她说顺序反了：先复现再查日志。', provenance: 'derived',
      originSessionId: 'ns-20261209-new002', binding: 'detached', preset: 'engineering', shortId: 'sp02',
    })
    const before = await readFile(wrong.memory!.filePath, 'utf8')

    const changed = await globalStore.markSuperseded({
      ids: [wrong.memory!.id, 'note-19990101-zzzz'],
      by: right.memory!.id,
      now: new Date('2026-12-10T10:00:00.000Z'),
    })
    // Unknown ids are ignored; only the real one comes back with its previous text.
    expect(changed.map((c) => c.id)).toEqual([wrong.memory!.id])
    expect(changed[0]?.previousRaw).toBe(before)

    const after = await readFile(wrong.memory!.filePath, 'utf8')
    expect(after).toContain('status: "superseded"')
    expect(after).toContain(`supersededBy: "${right.memory!.id}"`)
    expect(after.slice(after.indexOf('---', 3) + 3).trim()).toBe(
      before.slice(before.indexOf('---', 3) + 3).trim(),
    )

    // Wrong entries leave the default view; asking for them still finds them.
    expect((await globalStore.listMemories()).some((m) => m.id === wrong.memory!.id)).toBe(false)
    expect(
      (await globalStore.listMemories({ includeSuperseded: true })).find((m) => m.id === wrong.memory!.id)
        ?.supersededBy,
    ).toBe(right.memory!.id)
    expect((await globalStore.listMemories()).some((m) => m.id === right.memory!.id)).toBe(true)

    // Idempotent: the same verdict twice changes nothing more.
    expect(await globalStore.markSuperseded({ ids: [wrong.memory!.id], by: right.memory!.id })).toEqual([])

    // A human verdict carries a reason and, when nothing replaced the entry, no pointer.
    const alone = await globalStore.createMemory({
      kind: 'note', title: '没人替换的一条', body: '这条只是记错了，没有新的顶上来。', provenance: 'derived',
      originSessionId: 'ns-20261201-old001', binding: 'detached', preset: 'engineering', shortId: 'sp03',
    })
    await globalStore.markSuperseded({ ids: [alone.memory!.id], reason: '顺序是反的' })
    const byHand = (await globalStore.listMemories({ includeSuperseded: true })).find(
      (m) => m.id === alone.memory!.id,
    )
    expect(byHand?.status).toBe('superseded')
    expect(byHand?.supersededReason).toBe('顺序是反的')
    expect(byHand?.supersededBy).toBeUndefined()
    // Re-marking a replaced entry keeps the pointer: what replaced it is still true.
    await globalStore.markSuperseded({ ids: [wrong.memory!.id], reason: '顺序是反的' })
    const stillPointed = (await globalStore.listMemories({ includeSuperseded: true })).find(
      (m) => m.id === wrong.memory!.id,
    )
    expect(stillPointed?.supersededBy).toBe(right.memory!.id)

    const restored = await globalStore.restoreSuperseded([alone.memory!.id])
    expect(restored.map((r) => r.id)).toEqual([alone.memory!.id])
    const back = (await globalStore.listMemories()).find((m) => m.id === alone.memory!.id)
    expect(back?.status).toBe('active')
    expect(back?.supersededReason).toBeUndefined()
    // The file keeps every word through all of it.
    expect(await readFile(alone.memory!.filePath, 'utf8')).toContain('这条只是记错了，没有新的顶上来。')

    await globalStore.restoreMemoryRaw(changed[0]!.filePath, changed[0]!.previousRaw)
  })

  it('人写底盘: the base is written by hand and the 近况 paragraph is left alone', async () => {
    await globalStore.ensureUsPage('她', new Date('2026-12-09T10:00:00.000Z'))
    await globalStore.writeUsSeason({
      season: '她近来在读博尔赫斯。',
      actor: 'model',
      now: new Date('2026-12-09T11:00:00.000Z'),
    })

    const written = await globalStore.writeUsStanding({
      standing: '我们之间不客套，说短一点。',
      now: new Date('2026-12-10T10:00:00.000Z'),
    })
    expect(written.standing).toBe('我们之间不客套，说短一点。')
    // The model's paragraph survives a base edit — they are separate anchors.
    expect(written.season).toBe('她近来在读博尔赫斯。')
    expect(written.lastEditedBy).toBe('human')

    const journal = await globalStore.listJournal({ target: 'us' })
    expect(journal[journal.length - 1]?.actor).toBe('human')
    expect(journal[journal.length - 1]?.nextText).toBe('我们之间不客套，说短一点。')

    // Replacing a non-empty base keeps the previous version on disk.
    await globalStore.writeUsStanding({ standing: '第二版底盘', now: new Date('2026-12-11T10:00:00.000Z') })
    const history = await globalStore.listHistorySnapshots('us')
    expect(history.length).toBeGreaterThan(0)
    const snapshot = await globalStore.readHistorySnapshot(history[history.length - 1]!)
    expect(snapshot?.raw).toContain('我们之间不客套，说短一点。')
    expect((await globalStore.readUs())?.season).toBe('她近来在读博尔赫斯。')
  })

  it('读回上一版: a snapshot reads back by its section, and only by a name on disk', async () => {
    await globalStore.writeHorizon({
      standing: '第一版底盘',
      season: '第一季',
      actor: 'human',
      now: new Date('2026-12-09T10:00:00.000Z'),
    })
    await globalStore.writeHorizon({
      standing: '第二版底盘',
      season: '第二季',
      actor: 'human',
      now: new Date('2026-12-10T10:00:00.000Z'),
    })

    const history = await globalStore.listHistorySnapshots('horizon')
    expect(history).toHaveLength(1)
    const snap = await globalStore.readHistorySnapshot(history[0]!)
    expect(snap?.standing).toBe('第一版底盘')
    expect(snap?.season).toBe('第一季')

    // A name that is not in the listing never resolves, however it is spelled: the
    // panel supplies this string, so it must not be able to walk out of the folder.
    expect(await globalStore.readHistorySnapshot('../../narrative-horizon.md')).toBeNull()
    expect(await globalStore.readHistorySnapshot('horizon-nope-20260101.md')).toBeNull()
    expect(await globalStore.readHistorySnapshot(`${history[0]!}/../x.md`)).toBeNull()
  })

  it('人的作废: a decision keeps its statement, gains the reason, and only an unreplaced one comes back', async () => {
    const alone = await claimsStore.upsertClaim({
      entity: 'project:dshproject',
      attribute: 'panel_scope',
      value: 'session-only',
      statement: '右栏只看本场',
      provenance: 'derived',
      originSessionId: 'ns-20261210-abcd',
      binding: 'session',
    })
    const replaced = await claimsStore.upsertClaim({
      entity: 'project:dshproject',
      attribute: 'tone',
      value: 'stiff',
      statement: '语气该正式一点',
      provenance: 'derived',
      originSessionId: 'ns-20261210-abcd',
      binding: 'session',
    })
    // The model replaced this one, so the pointer it carries is not hers to undo.
    await claimsStore.upsertClaim(
      {
        entity: 'project:dshproject',
        attribute: 'tone',
        value: 'plain',
        statement: '语气该直说',
        provenance: 'derived',
        originSessionId: 'ns-20261210-abcd',
        binding: 'session',
      },
      { resolution: { mode: 'supersede', correctionNote: '她当场说别绕' } },
    )

    // Status and reason move; the statement is what was concluded, so it stays.
    const voided = await claimsStore.markSuperseded(
      [alone.claim.id, 'claim-19990101-zzzz'],
      '  这条判断反了  ',
      new Date('2026-12-11T10:00:00.000Z'),
    )
    expect(voided.map((c) => c.id)).toEqual([alone.claim.id])
    expect(voided[0]!.status).toBe('superseded')
    expect(voided[0]!.correctionNote).toBe('这条判断反了')
    expect(voided[0]!.supersededBy).toBeUndefined()
    expect(voided[0]!.validTo).toBe('2026-12-11T10:00:00.000Z')
    expect(voided[0]!.statement).toBe('右栏只看本场')

    // Idempotent, and a voided decision leaves the default list while staying in the ledger.
    expect(await claimsStore.markSuperseded([alone.claim.id], '这条判断反了')).toEqual([])
    expect((await claimsStore.listClaims()).some((c) => c.id === alone.claim.id)).toBe(false)
    expect(
      (await claimsStore.listClaims({ includeSuperseded: true })).find((c) => c.id === alone.claim.id)
        ?.correctionNote,
    ).toBe('这条判断反了')

    // A replaced decision is not revivable: two live claims cannot share a subject.
    expect(await claimsStore.restoreSuperseded([replaced.claim.id])).toEqual([])
    expect(
      (await claimsStore.listClaims({ includeSuperseded: true })).find((c) => c.id === replaced.claim.id)
        ?.status,
    ).toBe('superseded')

    // Hers comes back: valid again, reason and end-time dropped, re-verified now.
    const restored = await claimsStore.restoreSuperseded(
      [alone.claim.id],
      new Date('2026-12-11T11:00:00.000Z'),
    )
    expect(restored.map((c) => c.id)).toEqual([alone.claim.id])
    expect(restored[0]!.status).toBe('valid')
    expect(restored[0]!.correctionNote).toBeUndefined()
    expect(restored[0]!.validTo).toBeUndefined()
    expect(restored[0]!.lastVerifiedAt).toBe('2026-12-11T11:00:00.000Z')
    expect(restored[0]!.statement).toBe('右栏只看本场')
  })
})
