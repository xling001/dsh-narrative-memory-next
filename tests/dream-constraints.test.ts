/**
 * Structural constraints for the dream layer:
 *  - candidate/stage1/runner paths never call L1 write methods
 *  - DreamRunner only receives read-only memory/folio ports + journal append port
 *  - only dream-confirm.ts invokes the L1 write methods
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const FORBIDDEN_L1_WRITE_CALL =
  /\b(?:createMemory|markSuperseded|markDigested|appendRevisit|setArchived|setPinned|linkMemories|unlinkMemories|deleteSupersededMemory|writeHorizon|writePortrait|writeUsSeason|writeWorkspaceClimate|updatePage|appendScene|appendNote|replyToNote|sealSession)\s*\(/

async function readCoreSource(file: string): Promise<string> {
  return readFile(join(process.cwd(), 'src', 'core', file), 'utf8')
}

describe('Dream layer architectural constraints', () => {
  for (const file of ['dream-candidates.ts', 'dream-stage1.ts', 'dream-runner.ts']) {
    it(`${file} never calls an L1 write method`, async () => {
      const source = await readCoreSource(file)
      expect(source).not.toMatch(FORBIDDEN_L1_WRITE_CALL)
    })
  }

  it('DreamRunner only accepts read-only memory/folio/living-doc ports plus journal append', async () => {
    const source = await readCoreSource('dream-runner.ts')
    expect(source).toContain("memoryReader: Pick<MemoryStore, 'listMemories'>")
    expect(source).toContain(
      "folioReader: Pick<FolioStore, 'listSessions' | 'listTurns' | 'listEvidence'>",
    )
    expect(source).toContain(
      "livingDocs: Pick<LivingDocStore, 'appendJournal' | 'readPortrait' | 'readUs'>",
    )
    expect(source).not.toContain('writePortrait(')
    expect(source).not.toContain('writeUsSeason(')
    expect(source).not.toContain('writeHorizon(')
    expect(source).not.toContain('new MemoryStore')
    expect(source).not.toContain('new FolioStore')
    expect(source).not.toContain('new LivingDocStore')
  })

  it('dream-confirm.ts is the human promotion module invoking L1 writes', async () => {
    const source = await readCoreSource('dream-confirm.ts')
    expect(source).toMatch(FORBIDDEN_L1_WRITE_CALL)
    expect(source).toContain('createMemory(')
    expect(source).toContain("markSuperseded(")
    expect(source).toContain('appendRevisit(')
    expect(source).toContain('setArchived(')
    expect(source).toContain('writePortrait(')
    expect(source).toContain('writeUsSeason(')
  })
})
