/**
 * Where a project's sheets came from on disk (project schema 32): the **source records** a project
 * keeps of the PDFs it took in from a bound folder, and the **folder hints** (written by `PF-5`:
 * `src/ui/project-folders/folder-hints.ts`). Both are saved on the project document (`sourceFiles`,
 * `folderHints`, `src/persistence/project-document.ts`), so they sync with the project and travel
 * in its `.auxx` like every other project record.
 *
 * A source record names the folder it came from by the binding's `folderId` on the computer that
 * took the file in (the folder key, stable on that computer), and by `folderHintId` once the folder
 * has a hint, which every computer bound to the same folder shares. `relativePath` is relative to
 * the bound folder with `/` separators (`Addendum 2/A2.1.pdf`), as the scanner lists it. `size` and
 * `mtimeMs` are the file as listed when it was taken in, so a scan recognizes it by path, size and
 * time without reading it (`setKnownSources`); `sha256` is the bytes taken in. `issueId` and
 * `revisions` are what it became: the issue and the register revisions (a sheet id and the
 * revision's sheet file document id). `removedAt` marks a file gone from the folder; `movedFrom`
 * (PF9) the path it had before it moved.
 *
 * Pure: the shapes, their validation and the edits on a project draft. No storage.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'

/** One revision a source file became: its register sheet and the revision's sheet file document. */
export interface ProjectSourceRevision {
  sheetId: string
  /** The revision's `documentId` (a sheet file's, `sf-<sha256>`). */
  documentId: string
}

/** A PDF taken in from a bound folder (PF7). */
export interface ProjectSourceFile {
  id: string
  /** The bound folder's id on the computer that took the file in (or last updated the record). */
  folderId: string
  /** The project's folder hint the binding follows; absent: none yet. */
  folderHintId?: string
  /** Relative to the bound folder, `/` separated, never absolute or with `..`. */
  relativePath: string
  /** Bytes, as listed when taken in. */
  size: number
  /** Modification time in whole milliseconds, as listed when taken in. */
  mtimeMs: number
  /** The SHA-256 of the bytes taken in (lowercase hex). */
  sha256: string
  /** The issue its revisions name; absent when it became no revision. */
  issueId?: string
  /** The register revisions it became, in the file's order; absent when none. */
  revisions?: ProjectSourceRevision[]
  /** ISO 8601: when it was taken in (or taken in again). */
  addedAt: string
  /** ISO 8601: when the file was found gone from the folder; absent: there. */
  removedAt?: string
  /** The path it had before it moved (PF9); absent: never moved. */
  movedFrom?: string
}

/** The synced cloud providers a hint may name (the platform's `ProjectFolderProvider`). */
export const PROJECT_FOLDER_HINT_PROVIDERS = [
  'onedrive',
  'dropbox',
  'google-drive',
  'icloud',
] as const
export type ProjectFolderHintProvider = (typeof PROJECT_FOLDER_HINT_PROVIDERS)[number]

/**
 * A folder hint (PF2, PF13): the folder a teammate's computer can bind too, by its network name or
 * its path inside a cloud provider's folder (project schema 32). Every binding gets one: a network
 * folder its network name, a synced folder its provider and path inside, a folder on one computer
 * only its name (another computer can still bind a folder to it with Choose folder…).
 */
export interface ProjectFolderHint {
  id: string
  /** The folder's display name ("Received"). */
  name: string
  /** The network name (PF3): the UNC path, or the `smb://` URL and the path inside the share. */
  network?: { unc: string } | { smbUrl: string; inside: string }
  /** A synced cloud folder's provider and the path inside its folder. */
  provider?: ProjectFolderHintProvider
  providerPath?: string
}

/** Which folder a record belongs to: a binding's id and the hint it follows, when any. */
export interface SourceFolderKey {
  folderId: string
  hintId?: string
}

const SHA256 = /^[0-9a-f]{64}$/
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value))

/** A relative path inside a folder: `/` separated, no empty, `.` or `..` part, not absolute. */
export function isFolderRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\\')) return false
  if (/^[A-Za-z]:/.test(value)) return false
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

const SOURCE_KEYS = keysOf<ProjectSourceFile>()([
  'id',
  'folderId',
  'folderHintId',
  'relativePath',
  'size',
  'mtimeMs',
  'sha256',
  'issueId',
  'revisions',
  'addedAt',
  'removedAt',
  'movedFrom',
])
const HINT_KEYS = keysOf<ProjectFolderHint>()(['id', 'name', 'network', 'provider', 'providerPath'])

/** Whether `record` is of `folder`: the same binding, or the same hint. */
export const isSourceOf = (
  record: Pick<ProjectSourceFile, 'folderId' | 'folderHintId'>,
  folder: SourceFolderKey,
): boolean =>
  record.folderId === folder.folderId ||
  (!!folder.hintId && !!record.folderHintId && record.folderHintId === folder.hintId)

/** The key a record is unique by: its folder (hint, else binding) and its path. */
const placeKey = (record: Pick<ProjectSourceFile, 'folderId' | 'folderHintId' | 'relativePath'>) =>
  `${record.folderHintId ? `h:${record.folderHintId}` : `f:${record.folderId}`}\n${record.relativePath}`

/** The errors of a project's `sourceFiles` (absent is valid; present, at least one). */
export function projectSourceFilesErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length)
    return ['A project’s source files must be a list of at least one, or absent.']
  const errors: string[] = []
  const ids = new Set<string>()
  const places = new Set<string>()
  for (const [index, record] of value.entries()) {
    const where = `Source file ${index + 1}`
    if (!isPlainObject(record)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(record, SOURCE_KEYS).length) errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(record.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(record.id)) errors.push(`${where} repeats the id “${record.id}”.`)
    else ids.add(record.id)
    if (!isSafeId(record.folderId)) errors.push(`${where} needs its folder.`)
    if (record.folderHintId !== undefined && !isSafeId(record.folderHintId))
      errors.push(`${where} needs a valid folder hint id, or none.`)
    if (!isFolderRelativePath(record.relativePath))
      errors.push(`${where} needs a path inside its folder.`)
    else if (isSafeId(record.folderId)) {
      const key = placeKey(record as unknown as ProjectSourceFile)
      if (places.has(key)) errors.push(`${where} repeats the file “${record.relativePath}”.`)
      places.add(key)
    }
    if (!isWhole(record.size)) errors.push(`${where} needs its size.`)
    if (!isWhole(record.mtimeMs)) errors.push(`${where} needs its modification time.`)
    if (typeof record.sha256 !== 'string' || !SHA256.test(record.sha256))
      errors.push(`${where} needs its SHA-256.`)
    if (record.issueId !== undefined && !isSafeId(record.issueId))
      errors.push(`${where} needs a valid issue id, or none.`)
    if (record.revisions !== undefined) {
      const revisions = record.revisions
      if (
        !Array.isArray(revisions) ||
        !revisions.length ||
        !revisions.every(
          (revision) =>
            isPlainObject(revision) &&
            !unsupportedKeys(revision, ['sheetId', 'documentId']).length &&
            isSafeId(revision.sheetId) &&
            isSafeId(revision.documentId),
        )
      )
        errors.push(`${where} needs its revisions as sheet and document ids, or none.`)
    }
    if (!isDate(record.addedAt)) errors.push(`${where} needs the time it was taken in.`)
    if (record.removedAt !== undefined && !isDate(record.removedAt))
      errors.push(`${where} needs a valid time it was found gone, or none.`)
    if (record.movedFrom !== undefined && !isFolderRelativePath(record.movedFrom))
      errors.push(`${where} needs the path it moved from inside its folder, or none.`)
  }
  return errors
}

/** The errors of a project's `folderHints` (absent is valid; present, at least one). */
export function projectFolderHintsErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length)
    return ['A project’s folder hints must be a list of at least one, or absent.']
  const errors: string[] = []
  const ids = new Set<string>()
  for (const [index, hint] of value.entries()) {
    const where = `Folder hint ${index + 1}`
    if (!isPlainObject(hint)) {
      errors.push(`${where} must be an object.`)
      continue
    }
    if (unsupportedKeys(hint, HINT_KEYS).length) errors.push(`${where} has unsupported fields.`)
    if (!isSafeId(hint.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(hint.id)) errors.push(`${where} repeats the id “${hint.id}”.`)
    else ids.add(hint.id)
    if (!isNonBlankText(hint.name)) errors.push(`${where} needs a name.`)
    if (hint.network !== undefined) {
      const network = hint.network
      const ok =
        isPlainObject(network) &&
        ((!unsupportedKeys(network, ['unc']).length && isNonBlankText(network.unc)) ||
          (!unsupportedKeys(network, ['smbUrl', 'inside']).length &&
            isNonBlankText(network.smbUrl) &&
            typeof network.inside === 'string'))
      if (!ok) errors.push(`${where} needs a UNC path, or an smb:// URL and the path inside it.`)
    }
    if (
      hint.provider !== undefined &&
      !(PROJECT_FOLDER_HINT_PROVIDERS as readonly unknown[]).includes(hint.provider)
    )
      errors.push(`${where} names a cloud provider the app does not know.`)
    if (
      hint.providerPath !== undefined &&
      (hint.provider === undefined || !isNonBlankText(hint.providerPath))
    )
      errors.push(`${where} needs a provider for its path inside the provider’s folder.`)
  }
  return errors
}

/** The project's records of `folder` (removed ones included). */
export const sourceFilesOf = (
  project: { sourceFiles?: readonly ProjectSourceFile[] },
  folder: SourceFolderKey,
): ProjectSourceFile[] => (project.sourceFiles ?? []).filter((record) => isSourceOf(record, folder))

/**
 * What a scan of `folder` must know (`setKnownSources`): each record's path, size and time, removed
 * ones included (a file that comes back is still recognized).
 */
export const knownSourceKeys = (
  project: { sourceFiles?: readonly ProjectSourceFile[] },
  folder: SourceFolderKey,
): { relativePath: string; size: number; mtimeMs: number }[] =>
  sourceFilesOf(project, folder).map(({ relativePath, size, mtimeMs }) => ({
    relativePath,
    size,
    mtimeMs,
  }))

/** What `putSourceFile` records: a file as listed, the bytes' SHA-256 and what it became. */
export interface SourceFileTaken {
  folder: SourceFolderKey
  relativePath: string
  size: number
  mtimeMs: number
  sha256: string
  issueId?: string
  revisions?: readonly ProjectSourceRevision[]
}

/**
 * Records `taken` on a project draft: the record of the same folder and path is replaced (its id
 * kept; taken in again it is there, so `removedAt` goes, and its `movedFrom` stays), else a new
 * record is added. The folder's hint, when given, is kept on the record.
 */
export function putSourceFile(
  draft: { sourceFiles?: ProjectSourceFile[] },
  taken: SourceFileTaken,
  options: { now?: Date; newId?: () => string } = {},
): ProjectSourceFile {
  const list = draft.sourceFiles ?? []
  const at = list.findIndex(
    (record) => isSourceOf(record, taken.folder) && record.relativePath === taken.relativePath,
  )
  const before = at >= 0 ? list[at] : undefined
  const hintId = taken.folder.hintId ?? before?.folderHintId
  const record: ProjectSourceFile = {
    id: before?.id ?? options.newId?.() ?? `source-${crypto.randomUUID()}`,
    folderId: taken.folder.folderId,
    ...(hintId ? { folderHintId: hintId } : {}),
    relativePath: taken.relativePath,
    size: taken.size,
    mtimeMs: taken.mtimeMs,
    sha256: taken.sha256,
    ...(taken.issueId ? { issueId: taken.issueId } : {}),
    ...(taken.revisions?.length ? { revisions: taken.revisions.map((each) => ({ ...each })) } : {}),
    addedAt: (options.now ?? new Date()).toISOString(),
    ...(before?.movedFrom ? { movedFrom: before.movedFrom } : {}),
  }
  draft.sourceFiles =
    at >= 0 ? list.map((each, i) => (i === at ? record : each)) : [...list, record]
  return record
}

/**
 * PF8, same SHA-256 (touched, not changed): the record of `folder` at `relativePath` takes the new
 * size and time, nothing else. False when there is no such record or its SHA-256 differs.
 */
export function restampSourceFile(
  draft: { sourceFiles?: ProjectSourceFile[] },
  folder: SourceFolderKey,
  file: { relativePath: string; size: number; mtimeMs: number; sha256: string },
): boolean {
  const record = draft.sourceFiles?.find(
    (each) => isSourceOf(each, folder) && each.relativePath === file.relativePath,
  )
  if (!record || record.sha256 !== file.sha256) return false
  record.size = file.size
  record.mtimeMs = file.mtimeMs
  delete record.removedAt
  return true
}

/**
 * PF9: records of `folder` follow their files, each `{ from, to }` one move (the scanner's
 * `movedFrom`). A record already at `to`, or none at `from`, is left. Returns the number moved.
 */
export function moveSourceFiles(
  draft: { sourceFiles?: ProjectSourceFile[] },
  folder: SourceFolderKey,
  moves: readonly { from: string; to: string }[],
): number {
  let moved = 0
  const records = draft.sourceFiles ?? []
  for (const { from, to } of moves) {
    if (from === to || !isFolderRelativePath(to)) continue
    const mine = records.filter((record) => isSourceOf(record, folder))
    if (mine.some((record) => record.relativePath === to)) continue
    const record = mine.find((each) => each.relativePath === from)
    if (!record) continue
    record.relativePath = to
    record.movedFrom = from
    delete record.removedAt
    moved++
  }
  return moved
}

/**
 * PF9: records of `folder` follow what a complete scan found: a path in `removed` (the scanner's
 * `removed`, missing from two complete scans) is marked gone at its time, unless marked already; a
 * marked one whose path is in `present` (listed again) is there again. Records are never dropped.
 * Returns the number of records changed.
 */
export function markRemovedSourceFiles(
  draft: { sourceFiles?: ProjectSourceFile[] },
  folder: SourceFolderKey,
  found: {
    removed: readonly { relativePath: string; at: string }[]
    present: readonly string[]
  },
): number {
  let changed = 0
  const present = new Set(found.present)
  const removed = new Map(found.removed.map((each) => [each.relativePath, each.at]))
  for (const record of draft.sourceFiles ?? []) {
    if (!isSourceOf(record, folder)) continue
    if (record.removedAt) {
      if (!present.has(record.relativePath)) continue
      delete record.removedAt
      changed++
    } else {
      const at = removed.get(record.relativePath)
      if (!at || present.has(record.relativePath)) continue
      record.removedAt = at
      changed++
    }
  }
  return changed
}

// ---------------------------------------------------------------------------------------------
// Folder hints
// ---------------------------------------------------------------------------------------------

/** Where a hint is (its network name, or its provider and the path inside), without its name. */
export type FolderHintPlace = Pick<ProjectFolderHint, 'network' | 'provider' | 'providerPath'>

const decodeName = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * The key two hints at the same place share, case-folded: a network name as `smb:server/share/…`
 * whether written as a UNC path or an `smb://` URL; a synced folder as `provider:path`. Null for a
 * hint with neither (a folder on one computer only: never the same as another).
 */
export function folderHintPlaceKey(place: FolderHintPlace): string | null {
  const fold = (parts: readonly string[]) =>
    parts
      .filter(Boolean)
      .map((part) => part.normalize('NFC').toLowerCase())
      .join('/')
  if (place.network) {
    if ('unc' in place.network) {
      const parts = place.network.unc.replace(/^\\\\\?\\UNC\\/i, '\\\\').split(/[\\/]+/)
      return `smb:${fold(parts)}`
    }
    const match = /^smb:\/\/(?:[^@/]*@)?([^/]+)\/?(.*)$/i.exec(place.network.smbUrl)
    if (!match) return null
    const host = (match[1] as string).replace(/\._smb\._tcp\.local\.?$/i, '').replace(/:\d+$/, '')
    return `smb:${fold([host, ...(match[2] as string).split('/').map(decodeName), ...place.network.inside.split('/')])}`
  }
  if (place.provider && place.providerPath)
    return `${place.provider}:${fold(place.providerPath.split('/'))}`
  return null
}

/**
 * The project's hint for a binding being given one: the hint at the same place (`folderHintPlaceKey`),
 * else the hint the binding's own records already name (a hint written before its binding was
 * told), else none.
 */
export function folderHintFor(
  project: {
    folderHints?: readonly ProjectFolderHint[]
    sourceFiles?: readonly ProjectSourceFile[]
  },
  folderId: string,
  place: FolderHintPlace,
): ProjectFolderHint | undefined {
  const hints = project.folderHints ?? []
  const key = folderHintPlaceKey(place)
  if (key) {
    const same = hints.find((hint) => folderHintPlaceKey(hint) === key)
    if (same) return same
  }
  const named = (project.sourceFiles ?? []).find(
    (record) => record.folderId === folderId && record.folderHintId,
  )?.folderHintId
  return named ? hints.find((hint) => hint.id === named) : undefined
}

/**
 * Gives binding `folderId` hint `hint` on a project draft: the hint is added when the project does
 * not have it, and the binding's records without a hint take its id, except one whose path the
 * hint's records have already (a teammate took the same file in; it stays the binding's own, still
 * recognized by `isSourceOf`). Returns whether anything changed.
 */
export function adoptFolderHint(
  draft: { folderHints?: ProjectFolderHint[]; sourceFiles?: ProjectSourceFile[] },
  folderId: string,
  hint: ProjectFolderHint,
): boolean {
  let changed = false
  if (!(draft.folderHints ?? []).some((each) => each.id === hint.id)) {
    draft.folderHints = [...(draft.folderHints ?? []), structuredClone(hint)]
    changed = true
  }
  const records = draft.sourceFiles ?? []
  const taken = new Set(
    records
      .filter((record) => record.folderHintId === hint.id)
      .map((record) => record.relativePath),
  )
  for (const record of records) {
    if (record.folderId !== folderId || record.folderHintId || taken.has(record.relativePath))
      continue
    record.folderHintId = hint.id
    taken.add(record.relativePath)
    changed = true
  }
  return changed
}
