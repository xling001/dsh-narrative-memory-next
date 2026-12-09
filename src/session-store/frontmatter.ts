/**
 * Lightweight, deterministic YAML-subset frontmatter serializer and parser.
 * Stores ISO timestamps and metadata cleanly in frontmatter (never leaking
 * raw ISO timestamps into narrative prose bodies).
 */

export type FrontmatterValue = string | number | boolean | readonly string[]
export type FrontmatterMap = Record<string, FrontmatterValue>

export interface ParsedMarkdownDoc {
  readonly frontmatter: Record<string, FrontmatterValue>
  readonly body: string
}

function serializeScalar(value: string | number | boolean): string {
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value)
  }
  return JSON.stringify(value)
}

function parseScalar(raw: string): string | number | boolean {
  const trimmed = raw.trim()
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed === 'string') return parsed
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  return trimmed
}

/** Serialize frontmatter key-value pairs and markdown body into a canonical document. */
export function serializeFrontmatterDoc(frontmatter: FrontmatterMap, body: string): string {
  const lines: string[] = ['---']
  for (const [key, value] of Object.entries(frontmatter)) {
    if (Array.isArray(value)) {
      lines.push(`${key}: ${JSON.stringify(value)}`)
    } else {
      lines.push(`${key}: ${serializeScalar(value as string | number | boolean)}`)
    }
  }
  lines.push('---')
  const normalizedBody = body.replace(/\r\n/g, '\n').replace(/^\n+/, '')
  const out = `${lines.join('\n')}\n\n${normalizedBody}`
  return out.endsWith('\n') ? out : `${out}\n`
}

/** Parse YAML-subset frontmatter from a markdown document (handles `\n---` at EOF too). */
export function parseFrontmatterDoc(markdown: string): ParsedMarkdownDoc {
  // Tolerate a UTF-8 BOM from Windows editors/Obsidian write-back.
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: {}, body: normalized }
  }
  const rest = normalized.slice(4)
  const closeMatch = /\n---(?:\n|$)/.exec(rest)
  if (closeMatch === null) {
    return { frontmatter: {}, body: normalized }
  }

  const headerBlock = rest.slice(0, closeMatch.index)
  const body = rest.slice(closeMatch.index + closeMatch[0].length).replace(/^\n+/, '')
  const frontmatter: Record<string, FrontmatterValue> = {}

  // Tolerates what Obsidian's Properties editor writes back: block lists
  // (`key:` followed by `  - item` lines) and unquoted flow lists (`[a, b]`).
  const lines = headerBlock.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#') || trimmed.startsWith('- ')) continue
    const sepIdx = trimmed.indexOf(':')
    if (sepIdx === -1) continue
    const key = trimmed.slice(0, sepIdx).trim()
    const rawVal = trimmed.slice(sepIdx + 1).trim()
    if (key.length === 0) continue

    if (rawVal.length === 0) {
      const items: string[] = []
      while (i + 1 < lines.length && /^\s*-\s/.test(lines[i + 1]!)) {
        i += 1
        items.push(String(parseScalar(lines[i]!.trim().slice(1))))
      }
      frontmatter[key] = items.length > 0 ? items.filter((item) => item.length > 0) : ''
      continue
    }

    if (rawVal.startsWith('[') && rawVal.endsWith(']') && !rawVal.startsWith('[[')) {
      try {
        const parsed: unknown = JSON.parse(rawVal)
        if (Array.isArray(parsed)) {
          frontmatter[key] = parsed.map((item) => String(item))
          continue
        }
      } catch {
        const inner = rawVal.slice(1, -1).trim()
        frontmatter[key] =
          inner.length === 0
            ? []
            : inner
                .split(',')
                .map((part) => String(parseScalar(part)))
                .filter((part) => part.length > 0)
        continue
      }
    }
    frontmatter[key] = parseScalar(rawVal)
  }

  return { frontmatter, body }
}

/** Read a string field from parsed frontmatter with fallback. */
export function readFrontmatterString(
  fm: Record<string, FrontmatterValue>,
  key: string,
  fallback = '',
): string {
  const value = fm[key]
  return typeof value === 'string' ? value : fallback
}

/** Read a number field from parsed frontmatter with fallback. */
export function readFrontmatterNumber(
  fm: Record<string, FrontmatterValue>,
  key: string,
  fallback = 0,
): number {
  const value = fm[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Read a boolean field from parsed frontmatter with fallback. */
export function readFrontmatterBoolean(
  fm: Record<string, FrontmatterValue>,
  key: string,
  fallback = false,
): boolean {
  const value = fm[key]
  return typeof value === 'boolean' ? value : fallback
}
