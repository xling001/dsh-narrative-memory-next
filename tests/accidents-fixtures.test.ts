/**
 * Golden accident fixtures archive guard:
 * Keeps the four reference fixtures readable and self-consistent instead of dead files.
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const FIXTURE_DIR = fileURLToPath(new URL('./fixtures/accidents/', import.meta.url))

describe('Golden accident fixtures archive', () => {
  it('keeps all four accident fixtures readable, valid JSON, and self-consistent', async () => {
    const files = (await readdir(FIXTURE_DIR)).filter((f) => f.endsWith('.json')).sort()
    expect(files).toEqual([
      'case-01-echo-chamber.json',
      'case-02-anti-apophenia.json',
      'case-03-cross-scene-isolation.json',
      'case-04-sealed-and-gap.json',
    ])
    for (const file of files) {
      const raw = await readFile(join(FIXTURE_DIR, file), 'utf8')
      const parsed = JSON.parse(raw) as { id?: unknown; title?: unknown; description?: unknown }
      expect(parsed.id).toBe(file.replace(/\.json$/, ''))
      expect(typeof parsed.title).toBe('string')
      expect(typeof parsed.description).toBe('string')
    }
  })
})
