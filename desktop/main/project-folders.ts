/**
 * Project folders in the main process (desktop D-6): the Electron side of
 * `project-folders-service.ts`. It gives the service the folder scanner as an Electron utility
 * process (`desktop/folder-scanner/`, I2, restarted when it hangs: `client.ts`), `fs.watch` on
 * local and synced folders (PF4), the mount table and mapped letters (`network-paths.ts`, PF3), and
 * answers every `PROJECT_FOLDER_CHANNELS` call from the app's own pages.
 *
 * - `bind` opens a folder dialog attached to the asking window (or takes `options.path`, a PF2 hint
 *   translated by the renderer), binds and runs the first scan; PF12's question follows with
 *   `setExisting`. `AUXX_DESKTOP_PROJECT_FOLDER_PATH` answers the dialog under test.
 * - Which projects are open comes from the document windows' registry: each window's reported
 *   `projectId`, or the project it was opened for while it loads (`openProjectIds`).
 * - `connect` opens the share (`shell.openExternal` of the `smb://` URL on macOS, which mounts it;
 *   `shell.openPath` of the UNC path on Windows, which asks for credentials), waits and rescans.
 * - `resolveHint` (Watch here…) finds a folder hint's folder here; with `connect` it opens the
 *   hint's share first, as `connect` does.
 * - `reveal` shows a file with `shell.showItemInFolder`, the folder itself with `shell.openPath`.
 * - `changed` goes to every app window with the project's id.
 * - PF11: nothing here writes into a bound folder.
 */
import { APP_NAME } from './app-edition.ts'
import { watch } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  shell,
  utilityProcess,
  type WebContents,
} from 'electron'
import type { FolderFileState } from '../../src/platform/project-folders.ts'
import type { DocumentWindowEntry } from './document-windows-policy.ts'
import { createScannerClient, type ScannerProcess } from '../folder-scanner/client.ts'
import { decideNavigation } from './navigation.ts'
import { readMappedDrives, readMounts } from './network-paths.ts'
import { PROJECT_FOLDER_CHANNELS as C } from './project-folder-channels.ts'
import { parseDropboxInfo } from './project-folders-policy.ts'
import {
  cleanHintPlace,
  type FolderWatcher,
  ProjectFolderService,
} from './project-folders-service.ts'

/** The scanner's bundle, beside `main/` in `dist-desktop/` (`scripts/desktop-build.mjs`). */
const SCANNER_PATH = join(__dirname, '..', 'folder-scanner', 'scanner.cjs')
/** Under test: the folder the dialog answers. */
const FOLDER_ANSWER = process.env.AUXX_DESKTOP_PROJECT_FOLDER_PATH

export interface ProjectFoldersOptions {
  /** The app's origins: only its own pages may call (`navigation.ts`). */
  readonly origins: readonly string[]
  /** Every app window, for `changed`. */
  windows(): BrowserWindow[]
  /** The app window `contents` belongs to (a tile window's owner). */
  fromContents(contents: WebContents): BrowserWindow | undefined
  /** The document windows as the registry knows them (their `projectId`). */
  entries(): readonly DocumentWindowEntry[]
  /** Windows opened, closed or reporting. */
  onWindowsChange(listener: () => void): () => void
}

export interface ProjectFolders {
  /** Reads the saved bindings and starts scanning; call once the app is ready. */
  start(): Promise<void>
  stop(): void
}

/** The projects shown in a window, or that a window is opening (PF4: their folders are scanned). */
export function openProjectIds(entries: readonly DocumentWindowEntry[]): Set<string> {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (entry.projectId) ids.add(entry.projectId)
    const target = entry.pending?.target
    if (target?.kind === 'project') ids.add(target.projectId)
  }
  return ids
}

/** Dropbox's folders from its `info.json` (PF4, synced). */
async function dropboxPaths(): Promise<string[]> {
  const files =
    process.platform === 'win32'
      ? [process.env.APPDATA, process.env.LOCALAPPDATA]
          .filter((dir): dir is string => Boolean(dir))
          .map((dir) => join(dir, 'Dropbox', 'info.json'))
      : [join(homedir(), '.dropbox', 'info.json')]
  const paths: string[] = []
  for (const file of files)
    paths.push(...parseDropboxInfo(await readFile(file, 'utf8').catch(() => '')))
  return paths
}

/** `fs.watch` for the service: recursive on macOS and Windows (FSEvents, ReadDirectoryChangesW). */
function watchFolder(
  path: string,
  recursive: boolean,
  onEvent: () => void,
  onError: () => void,
): FolderWatcher | null {
  try {
    const watcher = watch(path, { recursive, persistent: false }, () => onEvent())
    watcher.on('error', onError)
    return watcher
  } catch {
    return null
  }
}

/** macOS: the names in `~/Library/CloudStorage` (a synced hint's provider folders). */
async function cloudStorage(): Promise<string[]> {
  if (process.platform !== 'darwin') return []
  return readdir(join(homedir(), 'Library', 'CloudStorage')).catch(() => [])
}

/** PF3, PF10: opens a share, the `smb://` URL (Finder mounts it) or the UNC path (Explorer). */
async function openShare(target: string): Promise<void> {
  if (target.startsWith('smb://')) await shell.openExternal(target)
  else {
    const failure = await shell.openPath(target)
    if (failure) console.warn(`${APP_NAME}: could not open ${target}: ${failure}`)
  }
}

export function installProjectFolders(options: ProjectFoldersOptions): ProjectFolders {
  const scanner = createScannerClient({
    spawn: () =>
      utilityProcess.fork(SCANNER_PATH, [], {
        serviceName: `${APP_NAME} folder scanner`,
        stdio: 'ignore',
      }) as unknown as ScannerProcess,
  })
  const service = new ProjectFolderService({
    dir: join(app.getPath('userData'), 'project-folders'),
    scanner,
    home: homedir(),
    env: process.env,
    system: async () => ({ mounts: await readMounts(), drives: await readMappedDrives() }),
    dropboxPaths,
    cloudStorage,
    watch: watchFolder,
    onChanged(projectId) {
      for (const window of options.windows())
        if (!window.isDestroyed() && !window.webContents.isDestroyed())
          window.webContents.send(C.changed, projectId)
    },
  })
  let resolveReady = () => {}
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve
  })

  const trusted = (event: IpcMainInvokeEvent) =>
    decideNavigation(event.senderFrame?.url ?? '', options.origins) === 'allow'
  /** Answers `channel` for the app's own pages, once the saved bindings are read. */
  const handle = <A extends unknown[], R>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>,
  ) =>
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Not allowed.')
      await ready
      return handler(event, ...(args as A))
    })

  handle(
    C.bind,
    async (event, projectId: string, bindOptions?: { path?: unknown; hintId?: unknown }) => {
      let path = typeof bindOptions?.path === 'string' ? bindOptions.path : FOLDER_ANSWER
      if (!path) {
        const window = options.fromContents(event.sender)
        const dialogOptions: Electron.OpenDialogOptions = {
          title: 'Choose a folder to watch for this project',
          buttonLabel: 'Watch folder',
          properties: ['openDirectory'],
        }
        const result = window
          ? await dialog.showOpenDialog(window, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        path = result.canceled ? undefined : result.filePaths[0]
      }
      if (!path) return null
      return service.bind(String(projectId), path, {
        ...(typeof bindOptions?.hintId === 'string' ? { hintId: bindOptions.hintId } : {}),
      })
    },
  )
  handle(C.setExisting, (_event, folderId: string, choice: 'offer' | 'from-now') =>
    service.setExisting(String(folderId), choice),
  )
  handle(C.update, (_event, folderId: string, change: object) =>
    service.update(String(folderId), change ?? {}),
  )
  handle(C.unbind, (_event, folderId: string) => service.unbind(String(folderId)))
  handle(C.list, (_event, projectId: string) => service.list(String(projectId)))
  handle(C.files, (_event, projectId: string, states?: unknown) =>
    service.files(
      String(projectId),
      Array.isArray(states)
        ? (states.filter((state) => typeof state === 'string') as FolderFileState[])
        : undefined,
    ),
  )
  handle(C.scanNow, (_event, folderId: string) => service.scanNow(String(folderId)))
  handle(C.ignore, (_event, folderId: string, paths: unknown, ignored: unknown) =>
    service.ignore(String(folderId), Array.isArray(paths) ? paths : [], ignored === true),
  )
  handle(C.setKnownSources, (_event, folderId: string, keys: unknown) =>
    service.setKnownSources(String(folderId), Array.isArray(keys) ? keys : []),
  )
  handle(C.read, (_event, folderId: string, relativePath: string) =>
    service.read(String(folderId), String(relativePath)),
  )
  handle(C.connect, (_event, folderId: string) => service.connect(String(folderId), openShare))
  handle(C.resolveHint, (_event, place: unknown, resolveOptions?: { connect?: unknown }) =>
    service.resolveHint(
      cleanHintPlace(place) ?? {},
      resolveOptions?.connect === true ? openShare : undefined,
    ),
  )
  handle(C.reveal, async (_event, folderId: string, relativePath?: unknown) => {
    if (typeof relativePath === 'string' && relativePath) {
      shell.showItemInFolder(await service.locate(String(folderId), relativePath))
    } else {
      const failure = await shell.openPath(await service.locate(String(folderId)))
      if (failure) throw new Error(failure)
    }
  })

  const followWindows = () => service.setOpenProjects(openProjectIds(options.entries()))
  const onFocus = () => service.onFocus()
  let stopWindows: (() => void) | null = null

  return {
    async start() {
      try {
        await service.load()
      } finally {
        resolveReady()
      }
      service.start()
      followWindows()
      stopWindows = options.onWindowsChange(followWindows)
      // PF4: the app coming to the front (a window focused, at most every 30 s per folder).
      app.on('browser-window-focus', onFocus)
    },
    stop() {
      stopWindows?.()
      app.off('browser-window-focus', onFocus)
      service.stop()
      scanner.dispose()
    },
  }
}
