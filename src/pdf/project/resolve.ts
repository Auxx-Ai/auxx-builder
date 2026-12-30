/**
 * Finding a set's members (PDF-5 plan): pure. On the web a member is its document id in the
 * library. On desktop a set is an `.auxx` file and its members are files beside it: a member is
 * looked for by its path relative to the set's file first, then by its id among the documents open
 * in the app (the library holds the working copies of open and recent files), then among the recent
 * files of the same name; when nothing is left the member is unresolved and the Set panel offers
 * **Locate file…** (P5-l).
 *
 * The result is a list of places to try in order: a `path` must still be opened
 * (`documentFiles.openPaths`) and its document id compared with the member's, since a file at the
 * old place may hold another document now.
 */
import type { DocumentKind } from '../../persistence/library-entry'
import { type ProjectMember, projectMemberKind } from '../../persistence/project-document'
import { fileNameOf } from '../../units/file-name'

export type SetMemberLocation =
  /** In the library now: open it as a tab. */
  | { kind: 'document'; documentId: string }
  /** A file to open first (desktop). */
  | { kind: 'path'; path: string }

export interface SetMemberContext {
  /** The library's documents by id (`listLibrary`), Trash included. */
  documents: ReadonlyMap<string, { kind: DocumentKind; trashed: boolean }>
  /** Desktop: the set's `.auxx` file; null or absent on the web and before the set's first Save. */
  setFilePath?: string | null
  /** Desktop: the file a library document is written to (`documentFiles.status(id).file`). */
  filePathOf?: (documentId: string) => string | null
  /** Desktop: the recent files, newest first (`documentFiles.recentFiles`). */
  recentFiles?: readonly { path: string; name: string }[]
}

/** The places to look for `member`, in order; empty: unresolved (Locate file…). */
export function setMemberLocations(
  member: ProjectMember,
  context: SetMemberContext,
): SetMemberLocation[] {
  const locations: SetMemberLocation[] = []
  const add = (location: SetMemberLocation) => {
    const same = locations.some((other) =>
      other.kind === 'document' && location.kind === 'document'
        ? other.documentId === location.documentId
        : other.kind === 'path' && location.kind === 'path' && samePath(other.path, location.path),
    )
    if (!same) locations.push(location)
  }
  // A PDF member is found as a PDF document, a design member (set schema 2) as a design.
  const kind = projectMemberKind(member)
  const isPdf = (id: string) => {
    const entry = context.documents.get(id)
    return !!entry && entry.kind === kind && !entry.trashed
  }
  const { setFilePath, filePathOf } = context

  // 1. Desktop: the path relative to the set's file (a document already open from it first).
  if (setFilePath && member.relativePath) {
    const path = resolveRelativePath(setFilePath, member.relativePath)
    const open = filePathOf
      ? [...context.documents.keys()].find((id) => {
          const file = isPdf(id) ? filePathOf(id) : null
          return file !== null && samePath(file, path)
        })
      : undefined
    add(open ? { kind: 'document', documentId: open } : { kind: 'path', path })
  }
  // 2. By id among the documents in the library (on desktop: those open or opened before).
  if (isPdf(member.documentId)) add({ kind: 'document', documentId: member.documentId })
  // 3. Desktop: a recent file of the same name (its id is checked once it is open).
  if (setFilePath && member.relativePath && context.recentFiles) {
    const name = fileNameOf(member.relativePath).toLowerCase()
    for (const file of context.recentFiles)
      if (fileNameOf(file.path).toLowerCase() === name) add({ kind: 'path', path: file.path })
  }
  return locations
}

/** The first place to look for `member`, or null when it is unresolved. */
export function resolveSetMember(
  member: ProjectMember,
  context: SetMemberContext,
): SetMemberLocation | null {
  return setMemberLocations(member, context)[0] ?? null
}

/** Paths compared as the file systems of macOS and Windows do (case-insensitive, either separator). */
export const samePath = (a: string, b: string): boolean =>
  a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()

const segments = (path: string) => path.split(/[\\/]/)
const separatorOf = (path: string) => (path.includes('\\') && !path.includes('/') ? '\\' : '/')

/**
 * The absolute path of `relativePath` (either separator, `..` and `.` allowed) from the folder of
 * `setFilePath`, written with `setFilePath`'s separator. `..` never climbs above the root.
 */
export function resolveRelativePath(setFilePath: string, relativePath: string): string {
  const parts = segments(setFilePath).slice(0, -1)
  const root = parts.length && /^([a-zA-Z]:)?$/.test(parts[0]) ? 1 : 0
  for (const part of segments(relativePath)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length > root) parts.pop()
    } else parts.push(part)
  }
  return parts.join(separatorOf(setFilePath))
}

/**
 * The path of `memberFilePath` relative to the folder of `setFilePath`, with `/` separators (as a
 * set saves it), or null when there is none (another drive or volume root).
 */
export function relativePathBetween(setFilePath: string, memberFilePath: string): string | null {
  const from = segments(setFilePath).slice(0, -1)
  const to = segments(memberFilePath)
  if ((from[0] ?? '').toLowerCase() !== (to[0] ?? '').toLowerCase()) return null
  let common = 0
  while (
    common < from.length &&
    common < to.length - 1 &&
    from[common].toLowerCase() === to[common].toLowerCase()
  )
    common++
  return [...from.slice(common).map(() => '..'), ...to.slice(common)].join('/')
}
