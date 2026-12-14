/**
 * Atomic UTF-8 file helpers (with Windows NTFS lock backoff) and high-risk
 * secret redaction used before persisting any live chat or page text.
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const WINDOWS_RENAME_RETRY_DELAYS_MS = [20, 50, 100] as const

async function renameWithRetry(tmpPath: string, filePath: string): Promise<void> {
  let attempt = 0
  for (;;) {
    try {
      await rename(tmpPath, filePath)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if ((code === 'EPERM' || code === 'EBUSY') && attempt < WINDOWS_RENAME_RETRY_DELAYS_MS.length) {
        const delayMs = WINDOWS_RENAME_RETRY_DELAYS_MS[attempt]!
        attempt += 1
        await new Promise((resolve) => setTimeout(resolve, delayMs))
        continue
      }
      throw error
    }
  }
}

/** Atomically overwrite `filePath` with UTF-8 content via sibling temp file + rename. */
export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const suffix = `${String(process.pid)}-${randomBytes(4).toString('hex')}`
  const tmpPath = `${filePath}.${suffix}.tmp`
  try {
    await writeFile(tmpPath, content, 'utf8')
    await renameWithRetry(tmpPath, filePath)
  } catch (error) {
    try {
      await unlink(tmpPath)
    } catch {
      // Best-effort cleanup of temp file
    }
    throw error
  }
}

/** Atomically write pretty-printed JSON with trailing newline. */
export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`)
}

/** Read UTF-8 text or return `null` when file does not exist (`ENOENT`). */
export async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const REDACTION_PATTERNS: readonly { readonly pattern: RegExp; readonly replacement: string }[] = [
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    pattern: /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replacement: '[REDACTED_GH_TOKEN]',
  },
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_AWS_KEY]',
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  {
    pattern: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}\b/gi,
    replacement: '$1[REDACTED_TOKEN]',
  },
  {
    pattern: /\b((?:api[_-]?key|password|passwd|secret|access[_-]?token|refresh[_-]?token)\s*[:=]\s*['"]?)[^\s'",;]{8,}(['"]?)/gi,
    replacement: '$1[REDACTED]$2',
  },
]

/** Redact high-risk credentials before persisting text to disk. */
export function redactSecrets(input: string): string {
  let text = input
  for (const { pattern, replacement } of REDACTION_PATTERNS) {
    pattern.lastIndex = 0
    text = text.replace(pattern, (...args: unknown[]) => {
      if (replacement.includes('$1')) {
        const g1 = typeof args[1] === 'string' ? args[1] : ''
        const g2 = typeof args[2] === 'string' ? args[2] : ''
        return replacement.replace('$1', g1).replace('$2', g2)
      }
      return replacement
    })
  }
  return text
}
