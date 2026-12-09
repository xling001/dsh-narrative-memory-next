import { describe, expect, it } from 'vitest'
import { parseFrontmatterDoc, serializeFrontmatterDoc } from '../src/session-store/frontmatter.js'
import { sessionIdFromLink, sessionPageLink } from '../src/global-store/global-store.js'

describe('frontmatter — tolerates what Obsidian writes back', () => {
  it('round-trips our own canonical output', () => {
    const doc = serializeFrontmatterDoc(
      { id: 'note-20261209-bc97-x', tones: ['稳当', '轻'], origin: '[[ns-20261209-dd256c-page]]', pinned: true },
      '正文',
    )
    const parsed = parseFrontmatterDoc(doc)
    expect(parsed.frontmatter['tones']).toEqual(['稳当', '轻'])
    expect(parsed.frontmatter['origin']).toBe('[[ns-20261209-dd256c-page]]')
    expect(parsed.frontmatter['pinned']).toBe(true)
    expect(parsed.body).toBe('正文\n')
  })

  it('tolerates a UTF-8 BOM before the opening fence (Windows editor write-back)', () => {
    const doc = '\uFEFF---\nid: "note-20261209-bc97-x"\n---\n\n正文'
    const parsed = parseFrontmatterDoc(doc)
    expect(parsed.frontmatter['id']).toBe('note-20261209-bc97-x')
    expect(parsed.body).toBe('正文')
  })

  it('reads block lists, unquoted flow lists and unquoted links', () => {
    const raw = [
      '---',
      'id: note-20261209-bc97-x',
      'tones:',
      '  - 稳当',
      '  - "轻"',
      'turns: [turn-3, turn-4]',
      'origin: "[[ns-20261209-dd256c-page]]"',
      'createdAt: 2026-12-08T17:14:23.408Z',
      '---',
      '',
      '正文',
    ].join('\n')
    const fm = parseFrontmatterDoc(raw).frontmatter
    expect(fm['tones']).toEqual(['稳当', '轻'])
    expect(fm['turns']).toEqual(['turn-3', 'turn-4'])
    expect(fm['createdAt']).toBe('2026-12-08T17:14:23.408Z')
    expect(sessionIdFromLink(String(fm['origin']))).toBe('ns-20261209-dd256c')
  })

  it('maps session ids to Obsidian page links and back', () => {
    expect(sessionPageLink('ns-20261209-dd256c')).toBe('[[ns-20261209-dd256c-page]]')
    expect(sessionIdFromLink('[[ns-20261209-dd256c-page|那场]]')).toBe('ns-20261209-dd256c')
    expect(sessionIdFromLink('ns-20261209-dd256c')).toBe('ns-20261209-dd256c')
  })
})
