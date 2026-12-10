/**
 * Project Climate Store (`Projects/<slug>/narrative-climate-<slug>.md`):
 * Fixed three-column climate sheet ("这里的坑 / 她的节奏 / 我的语气") with
 * immutable English comment anchors so human edits to headings never break
 * partial overwrites.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { writeFileAtomic } from '../fs-atomic.js'
import { detectSealedLeak } from '../linguistics/lint.js'
import { toSafeProjectSlug } from '../paths.js'
import type { VaultPaths } from '../paths.js'
import {
  buildClimateHeadings,
  CLIMATE_ANCHORS,
  formatAnchoredSection,
  readAnchorSection,
  replaceAnchorSection,
} from './anchors.js'
import {
  parseFrontmatterDoc,
  readFrontmatterString,
  serializeFrontmatterDoc,
} from './frontmatter.js'
import { CLIMATE_SECTION_KEYS } from './types.js'
import type { ClimateSectionKey, ProjectClimateData, ProjectClimateSections } from './types.js'

function renderInitialClimateBody(
  sections: Partial<Record<ClimateSectionKey, string>>,
  userReferenceLabel = '她',
): string {
  const headings = buildClimateHeadings(userReferenceLabel)
  return CLIMATE_SECTION_KEYS.map((key) =>
    formatAnchoredSection(headings[key], CLIMATE_ANCHORS[key], sections[key] ?? ''),
  ).join('\n\n')
}

export class ProjectClimateStore {
  readonly paths: VaultPaths

  constructor(paths: VaultPaths) {
    this.paths = paths
  }

  /** Initialize a project's three-column climate file under `Projects/<slug>/`. */
  async initClimate(
    projectSlug: string,
    initial: Partial<Record<ClimateSectionKey, string>> = {},
    options?: { now?: Date; userReferenceLabel?: string; sealedSnippets?: readonly string[] },
  ): Promise<ProjectClimateData> {
    const safeSlug = toSafeProjectSlug(projectSlug)
    const userReferenceLabel = options?.userReferenceLabel?.trim() || '她'
    for (const key of CLIMATE_SECTION_KEYS) {
      const value = initial[key]
      if (value === undefined) continue
      const leak = detectSealedLeak(value, options?.sealedSnippets)
      if (leak !== null) {
        throw new Error(`Refused to write Sealed content into project climate (${key}): ${leak}`)
      }
    }

    const isoNow = (options?.now ?? new Date()).toISOString()
    await mkdir(this.paths.projectDir(safeSlug), { recursive: true })
    const doc = serializeFrontmatterDoc(
      {
        projectSlug: safeSlug,
        userReferenceLabel,
        updatedAt: isoNow,
      },
      renderInitialClimateBody(initial, userReferenceLabel),
    )
    await writeFileAtomic(this.paths.projectClimateFile(safeSlug), doc)
    return this.readClimate(safeSlug)
  }

  /**
   * R3.3: create an empty three-column climate file for a workspace the first
   * time it is seen, so it is visible in Obsidian; never overwrites (`wx`).
   */
  async ensureClimate(projectSlug: string, options?: { now?: Date; userReferenceLabel?: string }): Promise<boolean> {
    const safeSlug = toSafeProjectSlug(projectSlug)
    if (safeSlug === 'unknown' || safeSlug === 'default-project') return false
    const userReferenceLabel = options?.userReferenceLabel?.trim() || '她'
    await mkdir(this.paths.projectDir(safeSlug), { recursive: true })
    const doc = serializeFrontmatterDoc(
      { projectSlug: safeSlug, userReferenceLabel, updatedAt: (options?.now ?? new Date()).toISOString() },
      renderInitialClimateBody({}, userReferenceLabel),
    )
    try {
      await writeFile(this.paths.projectClimateFile(safeSlug), doc, { encoding: 'utf8', flag: 'wx' })
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw error
    }
  }

  /**
   * Workspaces that already have a climate file on disk. Read from the folder rather
   * than from session metadata, so a workspace stays listed after its sessions go.
   */
  async listProjects(): Promise<string[]> {
    let entries: string[]
    try {
      entries = await readdir(this.paths.projectsRoot())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const found: string[] = []
    for (const slug of entries.sort()) {
      try {
        await readFile(this.paths.projectClimateFile(slug), 'utf8')
        found.push(slug)
      } catch {
        /* no climate sheet in that folder */
      }
    }
    return found
  }

  /** Read and parse a project's climate file, returning `null` if it does not exist yet. */
  async readClimateOrNull(projectSlug: string): Promise<ProjectClimateData | null> {
    try {
      return await this.readClimate(projectSlug)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  /** Read and parse a project's climate file by immutable English anchors. */
  async readClimate(projectSlug: string): Promise<ProjectClimateData> {
    const safeSlug = toSafeProjectSlug(projectSlug)
    const filePath = this.paths.projectClimateFile(safeSlug)
    const raw = await readFile(filePath, 'utf8')
    const parsed = parseFrontmatterDoc(raw)

    const sections: ProjectClimateSections = {
      pitfalls: readAnchorSection(parsed.body, CLIMATE_ANCHORS.pitfalls) ?? '',
      rhythm: readAnchorSection(parsed.body, CLIMATE_ANCHORS.rhythm) ?? '',
      tone: readAnchorSection(parsed.body, CLIMATE_ANCHORS.tone) ?? '',
    }

    return {
      projectSlug: readFrontmatterString(parsed.frontmatter, 'projectSlug', safeSlug),
      userReferenceLabel: readFrontmatterString(parsed.frontmatter, 'userReferenceLabel', '她'),
      updatedAt: readFrontmatterString(parsed.frontmatter, 'updatedAt'),
      sections,
      raw,
    }
  }

  /**
   * Partially overwrite specified columns (`pitfalls`, `rhythm`, `tone`) by anchor.
   * Automatically initializes the file if it does not exist yet, and preserves
   * any human-edited Chinese headings on existing files.
   */
  async updateClimate(
    projectSlug: string,
    patch: Partial<Record<ClimateSectionKey, string>>,
    options?: { now?: Date; userReferenceLabel?: string; sealedSnippets?: readonly string[] },
  ): Promise<ProjectClimateData> {
    const safeSlug = toSafeProjectSlug(projectSlug)
    const existing = await this.readClimateOrNull(safeSlug)
    if (existing === null) {
      return this.initClimate(safeSlug, patch, options)
    }

    const filePath = this.paths.projectClimateFile(safeSlug)
    const parsed = parseFrontmatterDoc(existing.raw)
    let nextBody = parsed.body

    for (const key of CLIMATE_SECTION_KEYS) {
      const value = patch[key]
      if (value === undefined) continue
      const leak = detectSealedLeak(value, options?.sealedSnippets)
      if (leak !== null) {
        throw new Error(`Refused to write Sealed content into project climate (${key}): ${leak}`)
      }
      nextBody = replaceAnchorSection(nextBody, CLIMATE_ANCHORS[key], value, filePath)
    }

    const isoNow = (options?.now ?? new Date()).toISOString()
    const nextDoc = serializeFrontmatterDoc(
      {
        ...parsed.frontmatter,
        ...(options?.userReferenceLabel === undefined
          ? {}
          : { userReferenceLabel: options.userReferenceLabel.trim() || '她' }),
        projectSlug: safeSlug,
        updatedAt: isoNow,
      },
      nextBody,
    )
    await writeFileAtomic(filePath, nextDoc)
    return this.readClimate(safeSlug)
  }
}
