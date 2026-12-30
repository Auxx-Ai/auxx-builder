/**
 * The native state of document windows, free of Electron so `document-window-native-policy.test.ts`
 * runs it with `node --test`. `document-windows.ts` applies it to each `BrowserWindow`.
 *
 * - **Title**: what the renderer names the window (`setTitle`) followed by ` — Auxx Builder`; on
 *   Windows and Linux `• ` before it while the window has a file not yet written (DW6). macOS shows
 *   the dot in the close button instead (`setDocumentEdited`).
 * - **Edited**: a window is edited while one of its files has unwritten changes
 *   (`unwrittenFilesByWindow`); cloud and library documents without a file never are.
 * - **Represented file** (macOS, DW7): a project window's project file or folder, else the file of
 *   the focused tab (`activeDocumentId`, when the renderer reports it), else the first file the
 *   window holds (one file, one window: another window may list the same file as a kept tab), else
 *   its first file; none clears it.
 * - **Recent documents** (DW7): every file a window shows that it did not show before goes to
 *   `app.addRecentDocument`.
 * - **Native tabs** (DW4): `tabbingIdentifier` on every keeper window (the hidden one too, so it can
 *   tab once revealed), never on tile windows; ⌃⇥ and ⌃⇧⇥ switch tabs (`windowTabKey`).
 */
import { APP_NAME } from './app-edition.ts'
import type {
  DocumentWindowDocument,
  DocumentWindowState,
} from '../../src/app-windows/document-window-host.ts'
import { type PathPlatform, pathKey } from './document-windows-policy.ts'
import type { KeyInput } from './reload-keys.ts'

/** The app's name, after every document window's title. */
export const APP_TITLE = APP_NAME

/** The title separator (an em dash with spaces, as macOS document apps). */
export const TITLE_SEPARATOR = ' — '

/** The mark before the title of an edited window where `setDocumentEdited` does nothing (DW6). */
export const EDITED_TITLE_MARK = '• '

/** The macOS tab group of document windows (DW4): "Prefer tabs" and Merge All Windows use it. */
export const DOCUMENT_TABBING_IDENTIFIER = 'auxx-document'

/** Whether the system shows the edited state itself (`setDocumentEdited`): macOS only. */
export const nativeEditedMark = (platform: PathPlatform): boolean => platform === 'darwin'

/**
 * The native title of a document window: `<title> — Auxx Builder`, or `Auxx Builder` while the
 * renderer named none; a title that already ends with the app's name is kept as it is. Edited on
 * Windows and Linux: `• ` before it.
 */
export function nativeWindowTitle(
  title: string | undefined,
  options: { platform: PathPlatform; edited: boolean },
): string {
  const name = title?.trim() ?? ''
  const full =
    !name || name === APP_TITLE
      ? APP_TITLE
      : name.endsWith(`${TITLE_SEPARATOR}${APP_TITLE}`)
        ? name
        : `${name}${TITLE_SEPARATOR}${APP_TITLE}`
  return options.edited && !nativeEditedMark(options.platform)
    ? `${EDITED_TITLE_MARK}${full}`
    : full
}

/** DW6: edited while one of the window's files has unwritten changes. */
export const windowEdited = (unwrittenFiles: readonly string[] | undefined): boolean =>
  (unwrittenFiles?.length ?? 0) > 0

/** What the represented file is chosen from: a window's last report and its active tab. */
export type RepresentedSource = Pick<DocumentWindowState, 'projectId' | 'documents'> & {
  readonly activeDocumentId?: string
}

/**
 * DW7: the file a window stands for (`setRepresentedFilename`, macOS), or null to clear it. A
 * project window: the project's own file (its folder or `.auxx`, reported as the `project`
 * document), else the focused tab's file. Another window: the focused tab's file, else its first
 * file.
 */
export function representedFileOf(
  source: RepresentedSource,
  holds: (path: string) => boolean = () => true,
): string | null {
  const withFile = source.documents.filter(
    (document): document is DocumentWindowDocument & { filePath: string } =>
      typeof document.filePath === 'string' && document.filePath !== '',
  )
  if (source.projectId) {
    const project = withFile.find((document) => document.libraryId === source.projectId)
    if (project) return project.filePath
  }
  if (source.activeDocumentId) {
    const active = withFile.find((document) => document.libraryId === source.activeDocumentId)
    // Another window's file (a kept tab) is that window's to represent.
    if (active && holds(active.filePath)) return active.filePath
    // A project window's focused tab without a file: nothing (not some other tab's file).
    if (source.projectId) return null
  }
  if (source.projectId) return null
  return (withFile.find((document) => holds(document.filePath)) ?? withFile[0])?.filePath ?? null
}

/**
 * DW7: the files `next` shows that `previous` did not (paths compared as the registry compares
 * them), for `app.addRecentDocument`; in `next`'s order, each once.
 */
export function newlyOpenedFiles(
  previous: readonly DocumentWindowDocument[],
  next: readonly DocumentWindowDocument[],
  platform: PathPlatform,
): string[] {
  const known = new Set(
    previous.flatMap((document) =>
      document.filePath ? [pathKey(document.filePath, platform)] : [],
    ),
  )
  const added: string[] = []
  for (const document of next) {
    if (!document.filePath) continue
    const key = pathKey(document.filePath, platform)
    if (known.has(key)) continue
    known.add(key)
    added.push(document.filePath)
  }
  return added
}

/**
 * The extra `BrowserWindow` options of an app window by role (DW4): on macOS every window of the
 * keeper joins the native tab group, the hidden one too, since it becomes a document window when
 * revealed and Electron reads `tabbingIdentifier` only when a window is made (without one the
 * window's tabbing is disallowed for good). A window never shown is never merged into a group. Tile
 * windows are made elsewhere and never get one.
 */
export function documentWindowChrome(platform: PathPlatform): { tabbingIdentifier?: string } {
  return platform === 'darwin' ? { tabbingIdentifier: DOCUMENT_TABBING_IDENTIFIER } : {}
}

/**
 * The tab a key switches to in a macOS window tab group (DW4): ⌃⇥ the next, ⌃⇧⇥ the previous,
 * as Finder, Terminal and Safari. The apps never read the physical Control key with Tab on macOS
 * (their ⌘ is `mod`; the workspace keeps off Ctrl+Tab), so main takes it from every document
 * window; ⇧⌘[ and ⇧⌘] stay the PDF app's Bring to front and Send to back.
 */
export function windowTabKey(platform: PathPlatform, input: KeyInput): 'next' | 'previous' | null {
  if (platform !== 'darwin' || input.type !== 'keyDown' || input.key !== 'Tab') return null
  if (!input.control || input.meta || input.alt) return null
  return input.shift ? 'previous' : 'next'
}
