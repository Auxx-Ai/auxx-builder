/**
 * Documents as files in the main process (desktop app plan): the IPC handlers behind
 * `window.auxxDesktop.documents` and `.files`, the periodic file write, the flush on close and
 * quit, recovery on start, recent files and the files the system asks the app to open. The
 * decisions themselves live in small modules with their own tests (`working-copies.ts`,
 * `file-writer.ts`, `write-interval.ts`, `recovery.ts`, `recent-files.ts`, `open-requests.ts`);
 * this file only connects them to Electron.
 *
 * Who packs the `.auxx`: the renderer. It has the document, its assets (IndexedDB) and
 * `writeAuxx` / `writePdfAuxx`; it sends the bytes and main writes them atomically. Main parses
 * a document only to compact a design's change journal into it (`working-copies.ts`, PRS8).
 */
import { APP_NAME } from './app-edition.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { copyFile, readFile, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  app,
  type BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  shell,
  type WebContents,
} from 'electron'
import type {
  DesktopDocumentKind,
  DesktopFileFilter,
  DesktopFlushRequest,
  DesktopRecoveryChoice,
  DesktopSettings,
  DesktopUserFile,
  DesktopWorkingChange,
  DesktopWorkingFileKind,
  DesktopWriteRequest,
} from '../../src/platform/desktop/bridge-types.ts'
import { AgentFolderGrants, listGrantedImages, readGrantedImage } from './agent-folders.ts'
import { agentImportAnswer, readAgentImport } from './agent-import.ts'
import { fileStamp, writeFileAtomic } from './atomic-write.ts'
import { ChunkedWrites } from './chunked-write.ts'
import { DOCUMENT_CHANNELS as C } from './document-channels.ts'
import type { FlushAssignment } from './document-windows-policy.ts'
import { FileWriter, freeFileName } from './file-writer.ts'
import { folderFilePath, isPlainFileName } from './folder-files.ts'
import { isOpenablePath, OpenRequestQueue } from './open-requests.ts'
import {
  archiveExportRequest,
  exportProjectArchive,
  importProjectArchive,
  readArchiveProject,
  readAuxxHead,
} from './project-archive.ts'
import { ProjectSheetFolders, sheetFlushItems } from './project-sheets.ts'
import { AppSettings, newDocumentFolder, RecentFiles } from './recent-files.ts'
import { recoveryCandidates, recoveryMessage, unwrittenFiles } from './recovery.ts'
import { registerUnwrittenChangesSource } from './unwritten-changes.ts'
import { applyDesignRecordChanges } from '../../src/persistence/design-rows/apply-changes.ts'
import { WorkingCopyStore } from './working-copies.ts'
import { FileWriteScheduler } from './write-interval.ts'

/** Test switch: answers the recovery question without a dialog (`restore` or `file`). */
const RECOVERY_ANSWER = process.env.AUXX_DESKTOP_RECOVERY
/** Test switch: a Save dialog answers this path (a folder: the suggested name in it). */
const SAVE_ANSWER = process.env.AUXX_DESKTOP_SAVE_PATH
/** Test switch: a folder dialog answers this folder (Export set). */
const FOLDER_ANSWER = process.env.AUXX_DESKTOP_FOLDER_PATH

/**
 * The app windows as documents need them: every renderer holds documents of its own (DW3), so
 * flushes go to each, sheets attach to the window that asked, and one window's working-copy writes
 * are forwarded to the others.
 */
export interface DocumentsWindows {
  /** Every app window whose renderer holds documents: the document windows and the hidden one. */
  all(): BrowserWindow[]
  /** The registry id of an app window (every app window has one). */
  idOf(window: BrowserWindow): string | undefined
  /** The app window `contents` belongs to (its own, or a tile window's owner). */
  fromContents(contents: WebContents): BrowserWindow | undefined
  /** Who answers a flush (`assignFlush`) among the listening windows' ids. */
  assignFlush(listening: string[], only?: string): FlushAssignment[]
  /** The window a sheet attaches to when no request names one (the most recent document window). */
  mostRecent(): BrowserWindow | undefined
  /** The window a sheet for `window` attaches to: its tile window in use, else itself. */
  sheetParent(window: BrowserWindow): BrowserWindow
}

export interface DesktopDocuments {
  /** Window `window`'s files to open; queued until its renderer listens. */
  openRequestsFor(window: BrowserWindow): OpenRequestQueue
  /**
   * Asks renderers to write what needs writing and waits for their answers: `window`'s only
   * (closing or reloading it), else every window in parallel (quitting, the updater, the interval
   * write; `assignFlush` says who writes what). Resolves at once when no renderer can answer.
   */
  flush(reason: DesktopFlushRequest['reason'], window?: BrowserWindow): Promise<void>
  /** The files with changes not yet written to them (`DW-2` maps them to windows). */
  unwrittenFiles(): Promise<string[]>
  /** Called after anything that may change `unwrittenFiles`; returns the unsubscribe. */
  onFilesChanged(listener: () => void): () => void
  /** The recent files that still exist, newest first (the Dock, Jump List and tray menus). */
  recentFiles(): Promise<DesktopUserFile[]>
  /** Called after the recent files changed; returns the unsubscribe. */
  onRecentFilesChanged(listener: () => void): () => void
}

export function installDocuments(windows: DocumentsWindows): DesktopDocuments {
  const userData = app.getPath('userData')
  // PRS8: a design's saves reach its journal; main compacts it with the renderer's own apply.
  const store = new WorkingCopyStore(join(userData, 'working'), {
    applyChanges: applyDesignRecordChanges as never,
  })
  // A project's sheet files and records beside its project.json.
  const sheets = new ProjectSheetFolders(join(userData, 'working'))
  const settings = new AppSettings(join(userData, 'settings.json'))
  // The folders agents may read images in (`agent-folders.ts`).
  const agentFolders = new AgentFolderGrants(join(userData, 'agent-folders.json'))
  const recent = new RecentFiles(join(userData, 'recent-files.json'), async (path) =>
    Boolean(await fileStamp(path)),
  )
  /** Open requests per window, by its renderer's `WebContents` id (stable across reloads). */
  const openQueues = new Map<number, OpenRequestQueue>()
  const openRequestsFor = (window: BrowserWindow) => {
    const id = window.webContents.id
    let queue = openQueues.get(id)
    if (!queue) {
      queue = new OpenRequestQueue()
      openQueues.set(id, queue)
      window.webContents.once('destroyed', () => openQueues.delete(id))
    }
    return queue
  }
  const filesListeners = new Set<() => void>()
  const filesChanged = () => {
    for (const listener of [...filesListeners]) listener()
  }
  /** Paths a Save dialog returned in this run: the only ones the renderer may write directly. */
  const writable = new Set<string>()
  /** Folders a folder dialog returned in this run: the only ones the renderer may write into. */
  const writableFolders = new Set<string>()

  /**
   * The app window whose renderer made the request being answered (every handler runs in it), so
   * a sheet attaches to the window that asked, also across the awaits of a file write.
   */
  const asking = new AsyncLocalStorage<BrowserWindow | undefined>()
  const live = (window: BrowserWindow | undefined) =>
    window && !window.isDestroyed() ? window : undefined
  const parent = () => live(asking.getStore()) ?? live(windows.mostRecent())
  /** The window a native sheet attaches to: the asking window's tile window in use, or itself. */
  const sheetParent = () => {
    const window = parent()
    return window ? (live(windows.sheetParent(window)) ?? window) : undefined
  }
  const messageBox = (options: Electron.MessageBoxOptions) => {
    const window = sheetParent()
    return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)
  }
  const saveDialog = async (defaultPath: string, filters: DesktopFileFilter[]) => {
    if (SAVE_ANSWER) {
      const answer = (await fileStamp(SAVE_ANSWER))
        ? SAVE_ANSWER
        : SAVE_ANSWER.endsWith('.auxx') || SAVE_ANSWER.endsWith('.pdf')
          ? SAVE_ANSWER
          : join(SAVE_ANSWER, defaultPath.split(/[\\/]/).pop() ?? 'Untitled.auxx')
      writable.add(answer)
      return answer
    }
    const window = sheetParent()
    const options: Electron.SaveDialogOptions = { defaultPath, filters }
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    writable.add(result.filePath)
    return result.filePath
  }
  const recentListeners = new Set<() => void>()
  const recentChanged = () => {
    for (const listener of [...recentListeners]) listener()
  }
  const addRecent = async (path: string) => {
    await recent.add(path)
    app.addRecentDocument(path)
    recentChanged()
  }

  const writer = new FileWriter(store, {
    // Save As of a PDF document offers PDF only.
    askLocation: (suggested, format) =>
      saveDialog(
        suggested,
        format === 'pdf'
          ? [{ name: 'PDF', extensions: ['pdf'] }]
          : [{ name: 'Auxx document', extensions: ['auxx'] }],
      ),
    // D9: a new document's file goes into a folder main handed out (the Save in row's).
    mayCreateIn: (folder) => writableFolders.has(folder),
    askChangedOnDisk: async (path, name) => {
      const { response } = await messageBox({
        type: 'warning',
        buttons: ['Save as new copy', 'Overwrite', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        message: `“${name}” was changed on disk by another program.`,
        detail: `${path} is no longer the file ${APP_NAME} last wrote. Save your version as a new copy, overwrite the file (the other changes are lost), or cancel. Nothing is merged.`,
      })
      return response === 0 ? 'copy' : response === 1 ? 'overwrite' : 'cancel'
    },
    documentsFolder: () => app.getPath('documents'),
    written: addRecent,
  })

  // Flushes: one request per token; a renderer that is gone answers nothing. An interval write that
  // gets no answer gives up after a while so the next one can run; closing and quitting wait (a
  // write may ask what to do with a file changed on disk; never where to save, D8). Document
  // windows: each renderer answers for itself; `assignFlush` says which one writes the documents no
  // window holds.
  /** Renderers answering flush requests, by `WebContents` id. */
  const listening = new Set<number>()
  const waiting = new Map<string, () => void>()
  const flushOne = (window: BrowserWindow, request: Omit<DesktopFlushRequest, 'token'>) =>
    new Promise<void>((resolve) => {
      const contents = window.webContents
      const token = randomUUID()
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = () => {
        waiting.delete(token)
        clearTimeout(timer)
        if (!contents.isDestroyed()) contents.removeListener('render-process-gone', done)
        resolve()
      }
      waiting.set(token, done)
      contents.send(C.flushRequest, {
        ...request,
        token,
      } satisfies DesktopFlushRequest)
      contents.once('render-process-gone', done)
      contents.once('destroyed', done)
      if (request.reason === 'interval') timer = setTimeout(done, 5 * 60_000)
    })
  const flush = async (reason: DesktopFlushRequest['reason'], only?: BrowserWindow) => {
    const answering = new Map<string, BrowserWindow>()
    for (const window of windows.all())
      if (
        !window.isDestroyed() &&
        !window.webContents.isCrashed() &&
        listening.has(window.webContents.id)
      )
        answering.set(windows.idOf(window) ?? `contents-${window.webContents.id}`, window)
    const onlyId = only ? (windows.idOf(only) ?? `contents-${only.webContents.id}`) : undefined
    const assignments = windows.assignFlush([...answering.keys()], onlyId)
    await Promise.all(
      assignments.map(({ windowId, scope, skip }) => {
        const window = answering.get(windowId)
        return window ? flushOne(window, { reason, scope, skip }) : undefined
      }),
    )
  }

  // Several renderers share one library (DW3): each working-copy write is forwarded to the other
  // windows before its answer, so a window taking the library's writer lock next has it already
  // (`WorkingCopyStorage.applyChange`; `workingGeneration` orders a read after them).
  let generation = 0
  const forward = (sender: WebContents, change: DesktopWorkingChange) => {
    for (const window of windows.all()) {
      const contents = window.isDestroyed() ? null : window.webContents
      if (contents && contents.id !== sender.id && !contents.isDestroyed())
        contents.send(C.workingChanged, change)
    }
  }

  // The updater's Restart to update waits while a working copy holds changes its file does not
  // (DT-5's contract): the same test as recovery's, on what the renderer has written so far.
  registerUnwrittenChangesSource(
    'document-files',
    async () => recoveryCandidates(await store.documents(), await store.links()).length > 0,
  )
  // A project with a file whose sheet records changed since the file was last written
  // (`unwritten.json`); the renderer's file write takes them off (`markSheetsWritten`).
  registerUnwrittenChangesSource('project-sheets', async () => {
    const documents = await store.documents()
    const linked = Object.keys(await store.links()).filter(
      (id) => documents[id]?.kind === 'project' && !documents[id].trashed,
    )
    return (await sheets.unwrittenProjects(linked)).length > 0
  })

  const scheduler = new FileWriteScheduler(() => flush('interval'))
  void settings.get().then((value) => scheduler.setInterval(value.fileWriteIntervalMinutes))

  /** An invoke handler, run as its asking window (`asking`), with the event first. */
  const handleFrom = <A extends unknown[], R>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>,
  ) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) =>
      asking.run(windows.fromContents(event.sender), () => handler(event, ...(args as A))),
    )
  const handle = <A extends unknown[], R>(
    channel: string,
    handler: (...args: A) => R | Promise<R>,
  ) => handleFrom<A, R>(channel, (_event, ...args) => handler(...args))

  handle(C.loadWorkingCopies, () => store.load())
  handleFrom(C.writeWorkingIndex, async (event, json: string) => {
    await store.writeIndex(String(json))
    generation++
    forward(event.sender, { type: 'index', json: String(json), generation })
    filesChanged()
  })
  handleFrom(C.writeWorkingDesign, async (event, id: string, json: string, kind?: unknown) => {
    const fileKind: DesktopWorkingFileKind = kind === 'project' ? 'project' : 'design'
    if (fileKind === 'project') await store.writeProject(id, String(json))
    else await store.writeDesign(id, String(json))
    forward(event.sender, {
      type: 'design',
      documentId: String(id),
      json: String(json),
      kind: fileKind,
    })
  })
  // PRS8: a save of a few records, as a journal entry; forwarded as the whole writes are. The
  // journals a window wrote are compacted when it goes (its designs close with it).
  const journaled = new Map<number, Set<string>>()
  handleFrom(
    C.appendWorkingChanges,
    async (event, id: string, base: string, revision: string, json: string) => {
      const appended = await store.appendChanges(
        String(id),
        String(base),
        String(revision),
        String(json),
      )
      if (!appended) return false
      const sender = event.sender
      let ids = journaled.get(sender.id)
      if (!ids) {
        const own = new Set<string>()
        journaled.set(sender.id, own)
        sender.once('destroyed', () => {
          journaled.delete(sender.id)
          for (const each of own) void store.compact(each)
        })
        ids = own
      }
      ids.add(String(id))
      forward(sender, {
        type: 'changes',
        documentId: String(id),
        baseRevisionId: String(base),
        revisionId: String(revision),
        json: String(json),
      })
      return true
    },
  )
  handle(C.readWorkingDesign, (id: string) => store.readDesign(String(id)))
  handle(C.workingGeneration, () => generation)
  handle(C.removeWorkingCopy, (id: string) => store.remove(id, 'all'))
  handle(C.readPdfBody, (id: string) => store.readPdfBody(id))
  handle(C.writePdfBody, (id: string, json: string) => store.writePdfBody(id, String(json)))
  // A PDF body goes only when its document is deleted: its whole folder goes with it.
  handle(C.removePdfBody, (key: string) => store.removePdfBody(key))
  handle(C.pdfBodyIds, () => store.pdfBodyIds())
  handle(C.links, () => store.links())
  // Project sheet files and records. Ids are checked in `ProjectSheetFolders`; bytes and lists are
  // taken as the renderer sent them only after a type check here.
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  handle(C.sheetWriteFile, (projectId: string, sha256: string, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('A sheet file is sent as bytes.')
    return sheets.writeFile(projectId, sha256, bytes)
  })
  handle(C.sheetReadFile, (projectId: string, sha256: string) => sheets.readFile(projectId, sha256))
  handle(C.sheetMissingFiles, (projectId: string, sha256s: unknown) =>
    sheets.missingFiles(projectId, strings(sha256s)),
  )
  handle(C.sheetReleaseFiles, (projectId: string, referenced: unknown, graceMs: unknown) =>
    sheets.releaseFiles(
      projectId,
      strings(referenced),
      typeof graceMs === 'number' && Number.isFinite(graceMs) ? graceMs : Number.POSITIVE_INFINITY,
    ),
  )
  handle(C.sheetFileSizes, (projectId: string, sha256s: unknown) =>
    sheets.fileSizes(projectId, strings(sha256s)),
  )
  handle(C.sheetDeleteFiles, (projectId: string, sha256s: unknown) =>
    sheets.deleteFiles(projectId, strings(sha256s)),
  )
  handle(C.sheetReadRecords, (projectId: string, sheetIds: unknown) =>
    sheets.readRecords(projectId, strings(sheetIds)),
  )
  handle(C.sheetIds, (projectId: string) => sheets.sheetIds(projectId))
  handle(C.sheetSaveRecords, async (projectId: string, items: unknown) => {
    const answers = await sheets.saveRecords(projectId, sheetFlushItems(items))
    filesChanged()
    return answers
  })
  handle(C.sheetSummaries, (projectId: string) => sheets.summaries(projectId))
  handle(C.sheetReadSummaries, (projectId: string, sheetIds: unknown) =>
    sheets.readSummaries(projectId, strings(sheetIds)),
  )
  handle(C.sheetProjectIds, () => sheets.projectIds())
  handle(C.sheetDeleteProject, (projectId: string) => sheets.deleteProject(projectId))
  handle(C.sheetUnwritten, (projectId: string) => sheets.unwritten(projectId))
  handle(C.sheetMarkWritten, async (projectId: string, sheetIds: unknown) => {
    await sheets.markWritten(projectId, strings(sheetIds))
    filesChanged()
  })
  handle(C.sheetRecover, () => sheets.recover())
  handle(C.sheetReadSync, (projectId: string) => sheets.readSync(projectId))
  handle(C.sheetApplySync, (projectId: string, patch: unknown) =>
    sheets.applySync(projectId, patch),
  )
  handle(C.sheetReadHeads, (projectId: string) => sheets.readHeads(projectId))
  handle(C.sheetWriteHeads, (projectId: string, heads: unknown) =>
    sheets.writeHeads(projectId, heads),
  )
  // The intake journal; ids are checked in `ProjectSheetFolders`, the entry is only read for its
  // revision there and validated by the renderer.
  handle(C.sheetIntakeJournals, (projectId: unknown) =>
    sheets.intakeJournals(typeof projectId === 'string' ? projectId : null),
  )
  handle(
    C.sheetPutIntakeJournal,
    (projectId: string, id: string, revision: unknown, json: unknown) => {
      if (typeof revision !== 'number' || typeof json !== 'string')
        throw new Error('An intake journal entry is sent as its revision and JSON.')
      return sheets.putIntakeJournal(projectId, id, revision, json)
    },
  )
  handle(C.sheetDeleteIntakeJournal, (projectId: string, id: string) =>
    sheets.deleteIntakeJournal(projectId, id),
  )
  // The full archive, streamed here; written only to a path a Save dialog returned.
  handle(C.sheetExportArchive, (projectId: string, request: unknown) => {
    if (!writable.has(archiveExportRequest(request).path))
      throw new Error('Choose where to save the file first.')
    return exportProjectArchive(sheets, projectId, request, app.getVersion())
  })
  handle(C.sheetReadArchiveProject, (path: unknown) => readArchiveProject(path))
  handle(C.sheetImportArchive, (path: unknown, projectId: string) =>
    importProjectArchive(sheets, projectId, path),
  )
  handle(C.auxxHead, (path: unknown) => readAuxxHead(path))
  handle(C.linkFile, async (id: string, path: string, revisionId: string | null) => {
    const link = await writer.link(
      id,
      String(path),
      revisionId === null ? null : String(revisionId),
    )
    await addRecent(link.path)
    filesChanged()
    return link
  })
  // Move to project: document `id`'s linked file moved into the folder of document `besideId`'s
  // file (the project's), under a free name there, and linked again. Only linked files move, and
  // only beside another linked file; null when either has no file.
  handle(C.moveBeside, async (id: string, besideId: string) => {
    const links = await store.links()
    const from = links[String(id)]
    const beside = links[String(besideId)]
    if (!from || !beside) return null
    const folder = dirname(beside.path)
    if (dirname(from.path) === folder) return from
    const target = await freeFileName(folder, basename(from.path))
    try {
      await rename(from.path, target)
    } catch (error) {
      // Another volume: copied, then the old file removed.
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
      await copyFile(from.path, target)
      await unlink(from.path)
    }
    const link = await writer.link(String(id), target, from.fileRevisionId)
    await addRecent(link.path)
    filesChanged()
    return link
  })
  handle(C.writeFile, async (request: DesktopWriteRequest) => {
    const result = await writer.write({
      ...request,
      bytes: new Uint8Array(request.bytes),
    })
    // The folder a document of this kind was created in is the next one's default (D9).
    if (result.status === 'written' && request.reason === 'create' && request.location) {
      const current = await settings.get()
      await settings.set({
        lastFolders: {
          ...current.lastFolders,
          [request.kind]: request.location.folder,
        },
      })
    }
    filesChanged()
    return result
  })

  let recovered = false
  handle(C.recover, async (): Promise<DesktopRecoveryChoice[]> => {
    // Asked once per run: a reload of the renderer does not ask again.
    if (recovered) return []
    recovered = true
    const choices: DesktopRecoveryChoice[] = []
    for (const candidate of recoveryCandidates(await store.documents(), await store.links())) {
      let choice: DesktopRecoveryChoice['choice']
      if (RECOVERY_ANSWER === 'restore' || RECOVERY_ANSWER === 'file') choice = RECOVERY_ANSWER
      else {
        const { response } = await messageBox({
          type: 'warning',
          buttons: ['Restore unsaved changes', 'Open the file as saved'],
          defaultId: 0,
          cancelId: 0,
          ...recoveryMessage(candidate),
        })
        choice = response === 1 ? 'file' : 'restore'
      }
      choices.push({
        documentId: candidate.documentId,
        kind: candidate.kind,
        path: candidate.path,
        choice,
      })
    }
    return choices
  })

  ipcMain.on(C.flushDone, (_event: IpcMainEvent, token: string) => {
    waiting.get(token)?.()
  })
  ipcMain.on(C.listenFlush, (event: IpcMainEvent, answers: boolean) => {
    if (answers) listening.add(event.sender.id)
    else listening.delete(event.sender.id)
  })
  ipcMain.on(C.listenOpenFiles, (event: IpcMainEvent, listens: boolean) => {
    const window = windows.fromContents(event.sender)
    if (!window) return
    const sender = event.sender
    openRequestsFor(window).listen(
      listens ? (paths) => !sender.isDestroyed() && sender.send(C.openFiles, paths) : null,
    )
  })

  handle(
    C.showOpenDialog,
    async (options: { filters: DesktopFileFilter[]; multiple?: boolean }) => {
      const window = sheetParent()
      const dialogOptions: Electron.OpenDialogOptions = {
        filters: options.filters,
        properties: options.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      }
      const result = window
        ? await dialog.showOpenDialog(window, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)
      return result.canceled ? [] : result.filePaths
    },
  )
  handle(C.showSaveDialog, (options: { suggestedName: string; filters: DesktopFileFilter[] }) =>
    saveDialog(join(app.getPath('documents'), String(options.suggestedName)), options.filters),
  )
  handle(C.newDocumentFolder, async (kind: DesktopDocumentKind): Promise<string> => {
    const folder = await newDocumentFolder(
      await settings.get(),
      kind,
      // Under test the folder dialog's answer stands in for Documents.
      FOLDER_ANSWER ?? app.getPath('documents'),
      async (path) => Boolean((await stat(path).catch(() => null))?.isDirectory()),
    )
    writableFolders.add(folder)
    return folder
  })
  handle(C.freeFileName, async (folder: string, fileName: string) => {
    const name = String(fileName)
    if (!isPlainFileName(name)) throw new Error(`“${name}” is not a file name that can be written.`)
    return freeFileName(String(folder), name)
  })
  handle(
    C.showFolderDialog,
    async (options: { title: string; defaultPath?: string; buttonLabel?: string }) => {
      if (FOLDER_ANSWER) {
        writableFolders.add(FOLDER_ANSWER)
        return FOLDER_ANSWER
      }
      const window = sheetParent()
      const dialogOptions: Electron.OpenDialogOptions = {
        title: String(options.title),
        buttonLabel: options.buttonLabel ? String(options.buttonLabel) : 'Export here',
        defaultPath: options.defaultPath ? String(options.defaultPath) : app.getPath('documents'),
        properties: ['openDirectory', 'createDirectory'],
      }
      const result = window
        ? await dialog.showOpenDialog(window, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)
      const folder = result.canceled ? undefined : result.filePaths[0]
      if (!folder) return null
      writableFolders.add(folder)
      return folder
    },
  )
  handle(C.readFile, async (path: string) => {
    // The renderer reads documents, PDFs, Revit projects and families (for the Revit route) and AutoCAD
    // drawings (for the DWG route, DWED3) only, never arbitrary files.
    if (!isOpenablePath(String(path)))
      throw new Error('Only .auxx, .pdf, .rvt, .rfa and .dwg files can be read.')
    return new Uint8Array(await readFile(String(path)))
  })
  handle(C.writeUserFile, async (path: string, bytes: Uint8Array) => {
    if (!writable.has(String(path))) throw new Error('Choose where to save the file first.')
    await writeFileAtomic(String(path), new Uint8Array(bytes))
  })
  // RD14: a large file the renderer keeps on disk (a converted Revit file) is sent in pieces.
  const chunkedWrites = new ChunkedWrites()
  const writingWindows = new Set<number>()
  handleFrom(C.beginUserWrite, async (event, path: string) => {
    if (!writable.has(String(path))) throw new Error('Choose where to save the file first.')
    const sender = event.sender
    if (!writingWindows.has(sender.id)) {
      writingWindows.add(sender.id)
      const id = sender.id
      sender.once('destroyed', () => {
        writingWindows.delete(id)
        void chunkedWrites.abortOwner(id)
      })
    }
    return chunkedWrites.begin(String(path), sender.id)
  })
  handleFrom(C.writeUserChunk, (event, token: string, bytes: Uint8Array) =>
    chunkedWrites.write(String(token), new Uint8Array(bytes), event.sender.id),
  )
  handleFrom(C.endUserWrite, (event, token: string) =>
    chunkedWrites.end(String(token), event.sender.id),
  )
  handleFrom(C.abortUserWrite, (event, token: string) =>
    chunkedWrites.abort(String(token), event.sender.id),
  )
  handle(C.writeFolderFile, async (folder: string, name: string, bytes: Uint8Array) => {
    if (!writableFolders.has(String(folder)))
      throw new Error('Choose the folder to export to first.')
    await writeFileAtomic(folderFilePath(String(folder), String(name)), new Uint8Array(bytes))
  })
  // An agent's export (decision 3): written into the folder of the document's own file, else into
  // the Save in folder of its kind, under a free name, without a dialog.
  handle(
    C.writeBesideDocument,
    async (documentId: string, fileName: string, bytes: Uint8Array, kind: DesktopDocumentKind) => {
      const name = String(fileName)
      if (!isPlainFileName(name))
        throw new Error(`“${name}” is not a file name that can be written.`)
      const link = (await store.links())[String(documentId)]
      const folder = link
        ? dirname(link.path)
        : await newDocumentFolder(
            await settings.get(),
            kind,
            FOLDER_ANSWER ?? app.getPath('documents'),
            async (path) => Boolean((await stat(path).catch(() => null))?.isDirectory()),
          )
      const free = await freeFileName(folder, name)
      const path = join(folder, free)
      await writeFileAtomic(path, new Uint8Array(bytes))
      return { path, name: free }
    },
  )
  handle(C.addRecentFile, (path: string) => addRecent(String(path)))
  handle(C.removeRecentFile, async (path: string) => {
    await recent.remove(String(path))
    recentChanged()
  })
  handle(C.recentFiles, () => recent.list())
  handle(C.revealInFolder, (path: string) => shell.showItemInFolder(String(path)))
  handle(
    C.showMessage,
    async (options: { type: 'info' | 'warning' | 'error'; message: string; detail?: string }) => {
      await messageBox({
        type: options.type,
        message: options.message,
        detail: options.detail,
      })
    },
  )
  // An agent's import (improvement plan IM-7; decision 6: asked per file): the real file is named
  // to the user, then read here once and handed to the renderer for the library.
  const agentImport = agentImportAnswer(app.isPackaged, process.env)
  handle(C.importAgentFile, (path: string) =>
    readAgentImport(String(path), {
      answer: agentImport,
      async ask(question) {
        const window = parent()
        if (window?.isMinimized()) window.restore()
        window?.focus()
        return (await messageBox(question)).response === 0
      },
    }),
  )
  // Images for agents, read only inside folders the user granted here. A grant is added only
  // through this dialog, never from a path the renderer names.
  handle(C.agentFolders, () => agentFolders.list())
  handle(C.addAgentFolder, async () => {
    const window = parent()
    const dialogOptions: Electron.OpenDialogOptions = {
      title: 'Choose a folder AI agents may read images in',
      buttonLabel: 'Allow agents',
      defaultPath: app.getPath('pictures'),
      properties: ['openDirectory'],
    }
    const folder = FOLDER_ANSWER
      ? FOLDER_ANSWER
      : ((window
          ? await dialog.showOpenDialog(window, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        ).filePaths[0] ?? null)
    return folder ? agentFolders.add(folder) : agentFolders.list()
  })
  handle(C.removeAgentFolder, (folder: string) => agentFolders.remove(String(folder)))
  handle(C.readAgentImage, async (path: string) =>
    readGrantedImage(path, await agentFolders.list()),
  )
  handle(C.listAgentImages, async (folder: string) =>
    listGrantedImages(folder, await agentFolders.list()),
  )
  handle(C.settings, () => settings.get())
  handle(C.setSettings, async (change: Partial<DesktopSettings>) => {
    const next = await settings.set(change)
    scheduler.setInterval(next.fileWriteIntervalMinutes)
    return next
  })

  return {
    openRequestsFor,
    flush,
    async unwrittenFiles() {
      const documents = await store.documents()
      const links = await store.links()
      const projects = Object.keys(links).filter(
        (id) => documents[id]?.kind === 'project' && !documents[id].trashed,
      )
      return unwrittenFiles(documents, links, await sheets.unwrittenProjects(projects))
    },
    onFilesChanged(listener) {
      filesListeners.add(listener)
      return () => void filesListeners.delete(listener)
    },
    recentFiles: () => recent.list(),
    onRecentFilesChanged(listener) {
      recentListeners.add(listener)
      return () => void recentListeners.delete(listener)
    },
  }
}
