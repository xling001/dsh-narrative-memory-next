/**
 * Unified Markdown helpers:
 *  1. Obsidian-compatible YAML-subset frontmatter parser & serializer
 *     (tolerates UTF-8 BOM, block lists, flow lists, and preserves unknown user keys).
 *  2. Immutable English HTML-comment anchor reader & partial section replacer
 *     (`<!-- narrative:xxx --> ... <!-- /narrative:xxx -->`), so human edits to
 *     visible Chinese headings never break machine updates.
 */

export type FrontmatterValue = string | number | boolean | readonly string[]
export type FrontmatterMap = Record<string, FrontmatterValue>

export interface ParsedMarkdownDoc {
  readonly frontmatter: Record<string, FrontmatterValue>
  readonly body: string
}

export class AnchorNotFoundError extends Error {
  constructor(anchorName: string, filePath?: string) {
    super(
      `Anchor "<!-- ${anchorName} -->" not found${filePath === undefined ? '' : ` in ${filePath}`}`,
    )
    this.name = 'AnchorNotFoundError'
  }
}

function serializeScalar(value: string | number | boolean): string {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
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

export function parseFrontmatterDoc(markdown: string): ParsedMarkdownDoc {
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

export function readFmString(fm: Record<string, FrontmatterValue>, key: string, fallback = ''): string {
  const val = fm[key]
  return typeof val === 'string' ? val : fallback
}

export function readFmNumber(fm: Record<string, FrontmatterValue>, key: string, fallback = 0): number {
  const val = fm[key]
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

export function readFmBoolean(fm: Record<string, FrontmatterValue>, key: string, fallback = false): boolean {
  const val = fm[key]
  return typeof val === 'boolean' ? val : fallback
}

export function readFmStringArray(fm: Record<string, FrontmatterValue>, key: string): string[] {
  const val = fm[key]
  if (Array.isArray(val)) return val.map((item) => String(item)).filter((s) => s.length > 0)
  if (typeof val === 'string' && val.trim().length > 0) return [val.trim()]
  return []
}

// ── Immutable HTML Comment Anchors ───────────────────────────────────────────

function openTag(anchorName: string): string {
  return `<!-- ${anchorName} -->`
}

function closeTag(anchorName: string): string {
  return `<!-- /${anchorName} -->`
}

export function formatAnchoredSection(heading: string, anchorName: string, content: string): string {
  const trimmed = content.trim()
  return trimmed.length === 0
    ? `${heading}\n${openTag(anchorName)}\n${closeTag(anchorName)}`
    : `${heading}\n${openTag(anchorName)}\n${trimmed}\n${closeTag(anchorName)}`
}

interface AnchorSpan {
  readonly openStart: number
  readonly contentStart: number
  readonly contentEnd: number
  readonly closeEnd: number
}

function locateAnchorSpan(markdown: string, anchorName: string): AnchorSpan | null {
  const open = openTag(anchorName)
  const close = closeTag(anchorName)
  const openStart = markdown.indexOf(open)
  if (openStart === -1) return null
  const contentStart = openStart + open.length
  const closeStart = markdown.indexOf(close, contentStart)
  if (closeStart !== -1) {
    return { openStart, contentStart, contentEnd: closeStart, closeEnd: closeStart + close.length }
  }
  const remainder = markdown.slice(contentStart)
  const nextBoundary = /\n(?:##\s|<!--\s*narrative:)/.exec(remainder)
  const contentEnd = nextBoundary === null ? markdown.length : contentStart + nextBoundary.index
  return { openStart, contentStart, contentEnd, closeEnd: contentEnd }
}

export function readAnchorSection(markdown: string, anchorName: string): string | null {
  const span = locateAnchorSpan(markdown, anchorName)
  return span === null ? null : markdown.slice(span.contentStart, span.contentEnd).trim()
}

export function replaceAnchorSection(
  markdown: string,
  anchorName: string,
  nextContent: string,
  filePath?: string,
): string {
  const span = locateAnchorSpan(markdown, anchorName)
  if (span === null) throw new AnchorNotFoundError(anchorName, filePath)
  const trimmed = nextContent.trim()
  const replacement =
    trimmed.length === 0
      ? `${openTag(anchorName)}\n${closeTag(anchorName)}`
      : `${openTag(anchorName)}\n${trimmed}\n${closeTag(anchorName)}`
  return `${markdown.slice(0, span.openStart)}${replacement}${markdown.slice(span.closeEnd)}`
}

/** Extract bare session id from `"[[ns-20261213-8c35a4]]"` or legacy `"[[ns-20261213-8c35a4-page]]"`. */
export function unwrapWikiLinkId(raw: string): string {
  const trimmed = raw.trim().replace(/^\[\[/, '').replace(/\]\]$/, '')
  return trimmed.endsWith('-page') ? trimmed.slice(0, -5) : trimmed
}

export function wrapWikiLink(id: string): string {
  const clean = id.trim().replace(/^\[\[/, '').replace(/\]\]$/, '')
  return `[[${clean}]]`
}
