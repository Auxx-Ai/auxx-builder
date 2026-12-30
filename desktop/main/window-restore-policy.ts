/**
 * Windows restored at launch, free of Electron so `window-restore-policy.test.ts` runs it with
 * `node --test`. `window-restore.ts` wires it to `BrowserWindow`, `screen` and the data folder.
 *
 * - `<userData>/windows.json` (`WINDOWS_FILE_NAME`, version `WINDOWS_FILE_VERSION`): per document
 *   window its target, workspace, bounds out of full screen and maximized, display, full screen and
 *   maximized; and the last reported "Open the last document at startup" (`restore`).
 * - **Gate**: restore follows "Open the last document at startup", a renderer preference
 *   (`startup.openLast`) that every window reports to the main process, which keeps the last value
 *   in the file so the next launch knows it before any renderer runs. On desktop it is on by
 *   default (`RESTORE_BY_DEFAULT`, the open point of the plan); a launch for an agent in the
 *   background restores nothing.
 * - **Targets**: a project window reopens its project; another window the file of its focused
 *   document, else of the first document it holds (`holds`: one file, one window; another window
 *   may list the same file as a kept tab), else of its first; the library document when it has no
 *   file; a window still loading reopens
 *   what it was opened for; else Home. A file gone since is Home with the notice naming it (`restorableTarget`).
 * - **Bounds**: kept while they lie enough on a display's work area; else on the saved display
 *   when it is still there, else on the primary one, at their size, centered and fitted (TW9's
 *   rules, `placeTileWindow`).
 */
import type { DocumentWindowTarget } from '../../src/app-windows/document-window-host.ts'
import type { WindowBounds } from '../../src/app-windows/window-bounds.ts'
import type { TileWindowDisplay } from '../../src/app-windows/tile-window-host.ts'
import type { DocumentWindowEntry } from './document-windows-policy.ts'
import { isWindowBounds, placeTileWindow } from './tile-windows-policy.ts'

export const WINDOWS_FILE_NAME = 'windows.json'
export const WINDOWS_FILE_VERSION = 1

/** Restore when no window ever reported the preference (the desktop's default, open point). */
export const RESTORE_BY_DEFAULT = true

/** A burst of moves, resizes and reports is written once it has rested this long. */
export const RESTORE_WRITE_DELAY_MS = 500

/** A document window's size when nothing is known of it (`createWindow`'s). */
export const DOCUMENT_WINDOW_SIZE = Object.freeze({ width: 1440, height: 900 })

/** One window of the last session. */
export interface RestoreEntry {
  /** Its id in that session (`w1`, …); for reading the file only, a new run gives new ids. */
  readonly id: string
  readonly target: DocumentWindowTarget
  /** The window's active workspace (DW11), when it reported one. */
  readonly workspaceId?: string
  /** Out of full screen and maximized (`getNormalBounds`). */
  readonly bounds: WindowBounds
  readonly displayId: string
  readonly fullScreen: boolean
  readonly maximized: boolean
}

export interface WindowsFile {
  readonly version: typeof WINDOWS_FILE_VERSION
  /** The last reported "Open the last document at startup"; absent: never reported. */
  readonly restore?: boolean
  readonly windows: readonly RestoreEntry[]
}

export const EMPTY_WINDOWS_FILE: WindowsFile = Object.freeze({
  version: WINDOWS_FILE_VERSION,
  windows: [],
})

const objectOf = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)

/** A target read from the file or the renderer; anything malformed is null. */
export function parseTarget(value: unknown): DocumentWindowTarget | null {
  const target = objectOf(value)
  switch (target?.kind) {
    case 'home':
      return { kind: 'home' }
    case 'file': {
      const path = text(target.path)
      return path ? { kind: 'file', path } : null
    }
    case 'project': {
      const projectId = text(target.projectId)
      if (!projectId) return null
      const documentId = text(target.documentId)
      const documentKind = text(target.documentKind)
      return {
        kind: 'project',
        projectId,
        ...(documentId ? { documentId } : {}),
        ...(documentKind ? { documentKind } : {}),
      }
    }
    case 'document': {
      const libraryId = text(target.libraryId)
      const documentKind = text(target.documentKind)
      if (!libraryId || !documentKind) return null
      const projectId = text(target.projectId)
      return { kind: 'document', libraryId, documentKind, ...(projectId ? { projectId } : {}) }
    }
    default:
      return null
  }
}

function parseEntry(value: unknown, index: number): RestoreEntry | null {
  const entry = objectOf(value)
  if (!entry) return null
  const target = parseTarget(entry.target)
  if (!target || !isWindowBounds(entry.bounds)) return null
  const { x, y, width, height } = entry.bounds
  const workspaceId = text(entry.workspaceId)
  return {
    id: text(entry.id) ?? `w${index + 1}`,
    target,
    ...(workspaceId ? { workspaceId } : {}),
    bounds: { x, y, width, height },
    displayId: text(entry.displayId) ?? '',
    fullScreen: entry.fullScreen === true,
    maximized: entry.maximized === true,
  }
}

/**
 * The file's content (null: no file); a file that cannot be read, of another version or with no
 * window list is empty. Malformed windows are dropped one by one.
 */
export function parseWindowsFile(content: string | null): WindowsFile {
  if (content === null) return EMPTY_WINDOWS_FILE
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch {
    return EMPTY_WINDOWS_FILE
  }
  const file = objectOf(raw)
  if (!file || file.version !== WINDOWS_FILE_VERSION) return EMPTY_WINDOWS_FILE
  const windows = Array.isArray(file.windows)
    ? file.windows.flatMap((value, index) => parseEntry(value, index) ?? [])
    : []
  return {
    version: WINDOWS_FILE_VERSION,
    ...(typeof file.restore === 'boolean' ? { restore: file.restore } : {}),
    windows,
  }
}

export const serializeWindowsFile = (file: WindowsFile): string =>
  `${JSON.stringify(file, null, 2)}\n`

/** Whether the windows of `file` reopen at this launch (DW5, the gate). */
export function shouldRestore(file: WindowsFile, launch: { background: boolean }): boolean {
  if (launch.background) return false
  return file.restore ?? RESTORE_BY_DEFAULT
}

/** What a window entry of the registry is reopened on (see the module's comment). */
export function restoreTargetOf(
  entry: Pick<DocumentWindowEntry, 'projectId' | 'documents' | 'pending'> & {
    readonly activeDocumentId?: string
  },
  holds: (path: string) => boolean = () => true,
): DocumentWindowTarget {
  if (entry.projectId) return { kind: 'project', projectId: entry.projectId }
  const document =
    (entry.activeDocumentId
      ? entry.documents.find(
          (candidate) =>
            candidate.libraryId === entry.activeDocumentId &&
            (!candidate.filePath || holds(candidate.filePath)),
        )
      : undefined) ??
    entry.documents.find((candidate) => !candidate.filePath || holds(candidate.filePath)) ??
    entry.documents[0]
  if (document) {
    if (document.filePath) return { kind: 'file', path: document.filePath }
    if (document.kind === 'project') return { kind: 'project', projectId: document.libraryId }
    return { kind: 'document', libraryId: document.libraryId, documentKind: document.kind }
  }
  return entry.pending?.target ?? { kind: 'home' }
}

/** A target that can still open: a file gone since the last session is Home. */
export function restorableTarget(
  target: DocumentWindowTarget,
  fileExists: (path: string) => boolean,
): DocumentWindowTarget {
  if (target.kind === 'file' && !fileExists(target.path))
    return { kind: 'home', missing: target.path }
  // A Home window reopens on Home: never a new document again, never an old notice.
  if (target.kind === 'home') return { kind: 'home' }
  return target
}

/** Adjustable policy: at most this many windows reopen at launch (a damaged list never floods). */
export const MAX_RESTORED_WINDOWS = 12

const targetKey = (target: DocumentWindowTarget): string | null => {
  switch (target.kind) {
    case 'home':
      return null
    case 'file':
      return `file:${target.path}`
    case 'project':
      return `project:${target.projectId}`
    case 'document':
      return `document:${target.libraryId}`
  }
}

/**
 * The windows reopened at launch: each entry's target made restorable (`restorableTarget`), a
 * target another entry already reopens left out (one file, one window; two windows on one target
 * would fight over it), and at most `MAX_RESTORED_WINDOWS`. Home windows are kept, as many as
 * there were (up to the cap).
 */
export function windowsToRestore(
  windows: readonly RestoreEntry[],
  fileExists: (path: string) => boolean,
  max: number = MAX_RESTORED_WINDOWS,
): RestoreEntry[] {
  const seen = new Set<string>()
  const result: RestoreEntry[] = []
  for (const entry of windows) {
    if (result.length >= max) break
    const target = restorableTarget(entry.target, fileExists)
    const key = targetKey(target)
    if (key !== null) {
      if (seen.has(key)) continue
      seen.add(key)
    }
    result.push({ ...entry, target })
  }
  return result
}

/** The restore entries and the preference as the file keeps them. */
export function windowsFileOf(
  windows: readonly RestoreEntry[],
  restore: boolean | undefined,
): WindowsFile {
  return {
    version: WINDOWS_FILE_VERSION,
    ...(restore === undefined ? {} : { restore }),
    windows: windows.map((entry) => ({ ...entry })),
  }
}

const centeredIn = (area: WindowBounds, size: { width: number; height: number }): WindowBounds => {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  }
}

/**
 * Where a restored window opens (DW5 with TW9's rules): its saved bounds while they lie enough on
 * a display's work area (fitted into it); else its size centered on the saved display when it is
 * still there, else on the primary display.
 */
export function restoredBounds(
  saved: Pick<RestoreEntry, 'bounds' | 'displayId'>,
  displays: readonly Pick<TileWindowDisplay, 'id' | 'workArea' | 'primary'>[],
): WindowBounds {
  const size = isWindowBounds(saved.bounds) ? saved.bounds : DOCUMENT_WINDOW_SIZE
  const area =
    displays.find((display) => display.id === saved.displayId)?.workArea ??
    displays.find((display) => display.primary)?.workArea ??
    displays[0]?.workArea
  if (!area) return isWindowBounds(saved.bounds) ? { ...saved.bounds } : { x: 0, y: 0, ...size }
  const fallback = centeredIn(area, size)
  // `placeTileWindow` keeps a rectangle that lies on a display, fitted into its work area.
  const onDisplay = displays.some((display) => overlaps(saved.bounds, display.workArea))
  return placeTileWindow(onDisplay ? saved.bounds : fallback, fallback, displays)
}

/** Mirrors `tile-windows-policy.ts`'s rule: at least 64 px of the window on the area. */
function overlaps(a: WindowBounds, b: WindowBounds): boolean {
  if (!isWindowBounds(a)) return false
  return (
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >= 64 &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >= 64
  )
}
