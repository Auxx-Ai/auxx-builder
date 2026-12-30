/**
 * The recent files of the start screen (desktop app plan, owner decision 1 and D5) and the app's
 * own settings (the file write interval), each one small JSON file in `userData`, written
 * atomically. The operating system's recent documents (Dock, Jump List) are told as well by the
 * caller (`app.addRecentDocument`).
 */
import { readFile } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import type {
  DesktopDocumentKind,
  DesktopSettings,
  DesktopUserFile,
} from '../../src/platform/desktop/bridge-types.ts'
import { writeFileAtomic } from './atomic-write.ts'
import { DEFAULT_WRITE_INTERVAL_MINUTES, normalizeWriteInterval } from './write-interval.ts'

export const MAX_RECENT_FILES = 12

/** The list with `path` first, without duplicates (paths compared as given), at most `max` long. */
export function withRecent(
  list: readonly string[],
  path: string,
  max = MAX_RECENT_FILES,
): string[] {
  return [path, ...list.filter((entry) => entry !== path)].slice(0, max)
}

export const readJson = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}
export const writeJson = (path: string, value: unknown) =>
  writeFileAtomic(path, new TextEncoder().encode(JSON.stringify(value, null, 2)))

export class RecentFiles {
  private paths: string[] | null = null
  private readonly file: string
  /** Whether a recent file still exists; missing ones are left out of the list shown. */
  private readonly exists: (path: string) => Promise<boolean>
  constructor(file: string, exists: (path: string) => Promise<boolean>) {
    this.file = file
    this.exists = exists
  }

  private async load(): Promise<string[]> {
    if (!this.paths) {
      const value = await readJson(this.file)
      this.paths = Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : []
    }
    return this.paths
  }

  async add(path: string): Promise<void> {
    this.paths = withRecent(await this.load(), path)
    await writeJson(this.file, this.paths)
  }

  /** Takes `path` off the recent files (the system's recent documents keep it). */
  async remove(path: string): Promise<void> {
    const paths = await this.load()
    if (!paths.includes(path)) return
    this.paths = paths.filter((entry) => entry !== path)
    await writeJson(this.file, this.paths)
  }

  /** The recent files that still exist, newest first. */
  async list(): Promise<DesktopUserFile[]> {
    const found: DesktopUserFile[] = []
    for (const path of await this.load())
      if (await this.exists(path)) found.push({ path, name: basename(path) })
    return found
  }
}

export const DEFAULT_SETTINGS: DesktopSettings = Object.freeze({
  fileWriteIntervalMinutes: DEFAULT_WRITE_INTERVAL_MINUTES,
  newDocumentFolder: null,
  lastFolders: {},
})

const DOCUMENT_KINDS: readonly DesktopDocumentKind[] = [
  'design',
  'pdf',
  'project',
  'template',
  'cost-book',
  'estimate',
  'guide',
  'board',
  'directory',
]
const isFolder = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && isAbsolute(value)

/** Stored settings, each value checked; unknown keys are dropped. */
export function normalizeSettings(value: unknown): DesktopSettings {
  const stored = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >
  const lastStored = (
    typeof stored.lastFolders === 'object' && stored.lastFolders !== null ? stored.lastFolders : {}
  ) as Record<string, unknown>
  const lastFolders: DesktopSettings['lastFolders'] = {}
  for (const kind of DOCUMENT_KINDS)
    if (isFolder(lastStored[kind])) lastFolders[kind] = lastStored[kind]
  return {
    fileWriteIntervalMinutes:
      'fileWriteIntervalMinutes' in stored
        ? normalizeWriteInterval(stored.fileWriteIntervalMinutes)
        : DEFAULT_SETTINGS.fileWriteIntervalMinutes,
    newDocumentFolder: isFolder(stored.newDocumentFolder) ? stored.newDocumentFolder : null,
    lastFolders,
  }
}

/**
 * The folder the **Save in** row of a new `kind` starts in: the default folder setting, else the
 * folder last used for that kind, else `documents`. A folder that no longer exists (`exists`) is
 * skipped.
 */
export async function newDocumentFolder(
  settings: DesktopSettings,
  kind: DesktopDocumentKind,
  documents: string,
  exists: (folder: string) => Promise<boolean>,
): Promise<string> {
  for (const folder of [settings.newDocumentFolder, settings.lastFolders[kind]])
    if (folder && (await exists(folder))) return folder
  return documents
}

export class AppSettings {
  private value: DesktopSettings | null = null
  private readonly file: string
  constructor(file: string) {
    this.file = file
  }

  async get(): Promise<DesktopSettings> {
    this.value ??= normalizeSettings(await readJson(this.file))
    return this.value
  }
  async set(change: Partial<DesktopSettings>): Promise<DesktopSettings> {
    this.value = normalizeSettings({ ...(await this.get()), ...change })
    await writeJson(this.file, this.value)
    return this.value
  }
}
