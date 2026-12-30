/**
 * Windows restored at launch, wired to `BrowserWindow`, `screen` and `<userData>/windows.json`. The
 * rules are in `window-restore-policy.ts`.
 *
 * - The file is written (atomically, `writeFileAtomic`) a moment after windows move, resize, go in
 *   or out of full screen or maximized, open, close or report, and at quit: `freeze` takes the
 *   windows as they are before quitting closes them and stops recording, so a quit never writes an
 *   empty list. A run that never had a document window (a launch for an agent) keeps the last
 *   session's windows.
 * - The renderer reports "Open the last document at startup" (`restoreAtStartup`), kept in the
 *   file as the gate of the next launch.
 * - `main.ts` reads the file at launch (`read`) and reopens its windows (`createWindow` takes the
 *   entry's bounds, display, full screen, maximized and workspace).
 */
import { ipcMain, screen, type BrowserWindow } from 'electron'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from './atomic-write.ts'
import type { DocumentWindows } from './document-windows.ts'
import { DOCUMENT_WINDOW_CHANNELS as C } from './document-window-channels.ts'
import {
  EMPTY_WINDOWS_FILE,
  parseWindowsFile,
  RESTORE_WRITE_DELAY_MS,
  type RestoreEntry,
  restoreTargetOf,
  serializeWindowsFile,
  type WindowsFile,
  windowsFileOf,
} from './window-restore-policy.ts'

export interface WindowRestore {
  /** The last session's file (an empty one when there is none or it cannot be read). */
  read(): Promise<WindowsFile>
  /** Follows a document window's moves, resizes and states. */
  track(window: BrowserWindow): void
  /** Quitting: the windows as they are now are written, and nothing after. */
  freeze(): Promise<void>
}

/** Where `window` is: bounds out of full screen and maximized, display, states. */
function placementOf(window: BrowserWindow) {
  const bounds = window.getNormalBounds()
  return {
    bounds,
    displayId: String(screen.getDisplayMatching(bounds).id),
    fullScreen: window.isFullScreen(),
    maximized: window.isMaximized(),
  }
}

/** Registers the IPC handler; call once, before the first window opens. */
export function installWindowRestore(options: {
  path: string
  documentWindows: DocumentWindows
}): WindowRestore {
  const { path, documentWindows } = options
  let launchFile: WindowsFile = EMPTY_WINDOWS_FILE
  let restore: boolean | undefined
  /** A document window was shown in this run: its windows replace the last session's. */
  let hadWindows = false
  let frozen = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let writing: Promise<void> = Promise.resolve()

  const entries = (): RestoreEntry[] =>
    documentWindows.registry.entries().flatMap((entry) => {
      const window = documentWindows.windowOf(entry.windowId)
      if (!window || window.isDestroyed()) return []
      return [
        {
          id: entry.windowId,
          target: restoreTargetOf(
            entry,
            (path) => documentWindows.registry.holderOf(path) === entry.windowId,
          ),
          ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
          ...placementOf(window),
        },
      ]
    })
  const snapshot = (): WindowsFile =>
    windowsFileOf(hadWindows ? entries() : launchFile.windows, restore)
  const write = (file: WindowsFile) => {
    const bytes = new TextEncoder().encode(serializeWindowsFile(file))
    writing = writing
      .then(() => writeFileAtomic(path, bytes))
      .catch((error: unknown) => console.warn('Could not write the window list.', error))
    return writing
  }
  const schedule = () => {
    if (frozen) return
    if (documentWindows.documentWindows().length) hadWindows = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (!frozen) void write(snapshot())
    }, RESTORE_WRITE_DELAY_MS)
  }

  documentWindows.onChange(schedule)
  ipcMain.on(C.restoreAtStartup, (_event, on: unknown) => {
    if (typeof on !== 'boolean' || on === restore) return
    restore = on
    schedule()
  })

  return {
    async read() {
      const content = await readFile(path, 'utf8').catch(() => null)
      launchFile = parseWindowsFile(content)
      restore = launchFile.restore
      return launchFile
    },
    track(window) {
      for (const event of [
        'move',
        'resize',
        'maximize',
        'unmaximize',
        'enter-full-screen',
        'leave-full-screen',
        'show',
      ] as const)
        window.on(event as 'move', schedule)
    },
    freeze() {
      if (frozen) return writing
      if (timer) clearTimeout(timer)
      timer = null
      if (documentWindows.documentWindows().length) hadWindows = true
      const file = snapshot()
      frozen = true
      return write(file)
    },
  }
}
