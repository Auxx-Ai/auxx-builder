/**
 * The preload script (desktop app plan, D4). It runs sandboxed with context isolation, so it can
 * reach only `electron`'s renderer modules and a reduced `process`; everything the renderer gets
 * from the desktop app goes through the one `window.auxxDesktop` object built here, typed by
 * `src/platform/desktop/bridge-types.ts`.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent, webUtils } from 'electron'
import type { AnalyticalSolveRequest } from '../../src/cloud/contract/analytical-solve.ts'
import type {
  AuxxDesktopAgent,
  AuxxDesktopAgentClients,
  AuxxDesktopCloud,
  AuxxDesktopBridge,
  AuxxDesktopDocuments,
  AuxxDesktopFiles,
  AuxxDesktopProjectFolders,
  AuxxDesktopSheets,
  AuxxDesktopTileWindows,
  AuxxDesktopUserRoom,
  AuxxDesktopWindows,
  DesktopWindowOpenDocument,
  DesktopFlushRequest,
  DesktopWorkingChange,
  DesktopAgentStatus,
  DesktopOs,
} from '../../src/platform/desktop/bridge-types.ts'
import type { DefaultPdfAppHost } from '../../src/platform/default-pdf-app.ts'
import type { TileWindowPlacement } from '../../src/app-windows/tile-window-host.ts'
import type { NewVersionHost } from '../../src/platform/new-version.ts'
import type { UpdateHost, UpdateStatus } from '../../src/platform/update-status.ts'
import { AGENT_CHANNELS as A, type AgentRendererRequest } from '../main/agent-channels.ts'
import { APP_VERSION_ARGUMENT } from '../main/arguments.ts'
import { API_BASE_ARGUMENT, CLOUD_CHANNELS } from '../main/cloud-channels.ts'
import { DEFAULT_APP_ARGUMENT, DEFAULT_APP_CHANNELS } from '../main/default-app-policy.ts'
import { DOCUMENT_CHANNELS as C } from '../main/document-channels.ts'
import {
  DOCUMENT_WINDOW_CHANNELS as W,
  WINDOW_ID_ARGUMENT,
} from '../main/document-window-channels.ts'
import type {
  DocumentWindowSummary,
  DocumentWindowTarget,
} from '../../src/app-windows/document-window-host.ts'
import { PROJECT_FOLDER_CHANNELS as PF } from '../main/project-folder-channels.ts'
import { TILE_WINDOW_CHANNELS as T } from '../main/tile-windows-policy.ts'
import { NEW_VERSION_ARGUMENT, NEW_VERSION_CHANNELS } from '../main/new-version-policy.ts'
import { UPDATE_CHANNELS, UPDATES_ARGUMENT } from '../main/update-policy.ts'

function argument(prefix: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(prefix))
  return found?.slice(prefix.length)
}

function desktopOs(platform: NodeJS.Platform): DesktopOs {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

// ---------------------------------------------------------------------------------------------
// DT-3: documents as files
// ---------------------------------------------------------------------------------------------

/** Subscribes `listener` to a main-process event; returns the unsubscribe. */
function on<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const documents: AuxxDesktopDocuments = {
  loadWorkingCopies: () => ipcRenderer.invoke(C.loadWorkingCopies),
  writeWorkingIndex: (json) => ipcRenderer.invoke(C.writeWorkingIndex, json),
  writeWorkingDesign: (id, json, kind) => ipcRenderer.invoke(C.writeWorkingDesign, id, json, kind),
  removeWorkingCopy: (id) => ipcRenderer.invoke(C.removeWorkingCopy, id),
  appendWorkingChanges: (id, base, revision, json) =>
    ipcRenderer.invoke(C.appendWorkingChanges, id, base, revision, json),
  readWorkingDesign: (id) => ipcRenderer.invoke(C.readWorkingDesign, id),
  readPdfBody: (id) => ipcRenderer.invoke(C.readPdfBody, id),
  writePdfBody: (id, json) => ipcRenderer.invoke(C.writePdfBody, id, json),
  removePdfBody: (id) => ipcRenderer.invoke(C.removePdfBody, id),
  pdfBodyIds: () => ipcRenderer.invoke(C.pdfBodyIds),
  links: () => ipcRenderer.invoke(C.links),
  linkFile: (id, path, revisionId) => ipcRenderer.invoke(C.linkFile, id, path, revisionId),
  moveBeside: (id, besideId) => ipcRenderer.invoke(C.moveBeside, id, besideId),
  writeFile: (request) => ipcRenderer.invoke(C.writeFile, request),
  recover: () => ipcRenderer.invoke(C.recover),
  onFlushRequest: (listener) => {
    const stop = on<DesktopFlushRequest>(C.flushRequest, listener)
    ipcRenderer.send(C.listenFlush, true)
    return () => {
      stop()
      ipcRenderer.send(C.listenFlush, false)
    }
  },
  flushDone: (token) => ipcRenderer.send(C.flushDone, token),
  onOpenFiles: (listener) => {
    const stop = on<string[]>(C.openFiles, listener)
    ipcRenderer.send(C.listenOpenFiles, true)
    return () => {
      stop()
      ipcRenderer.send(C.listenOpenFiles, false)
    }
  },
  // Other windows' working-copy writes, and the generation that orders them.
  onWorkingCopiesChanged: (listener) => on<DesktopWorkingChange>(C.workingChanged, listener),
  workingGeneration: () => ipcRenderer.invoke(C.workingGeneration),
}

// A project's sheet files and records in its working folder (SH11).
const sheets: AuxxDesktopSheets = {
  writeFile: (projectId, sha256, bytes) =>
    ipcRenderer.invoke(C.sheetWriteFile, projectId, sha256, bytes),
  readFile: (projectId, sha256) => ipcRenderer.invoke(C.sheetReadFile, projectId, sha256),
  missingFiles: (projectId, sha256s) => ipcRenderer.invoke(C.sheetMissingFiles, projectId, sha256s),
  releaseFiles: (projectId, referenced, graceMs) =>
    ipcRenderer.invoke(C.sheetReleaseFiles, projectId, referenced, graceMs),
  readRecords: (projectId, sheetIds) => ipcRenderer.invoke(C.sheetReadRecords, projectId, sheetIds),
  sheetIds: (projectId) => ipcRenderer.invoke(C.sheetIds, projectId),
  saveRecords: (projectId, items) => ipcRenderer.invoke(C.sheetSaveRecords, projectId, items),
  summaries: (projectId) => ipcRenderer.invoke(C.sheetSummaries, projectId),
  fileSizes: (projectId, sha256s) => ipcRenderer.invoke(C.sheetFileSizes, projectId, sha256s),
  deleteFiles: (projectId, sha256s) => ipcRenderer.invoke(C.sheetDeleteFiles, projectId, sha256s),
  readSummaries: (projectId, sheetIds) =>
    ipcRenderer.invoke(C.sheetReadSummaries, projectId, sheetIds),
  projectIds: () => ipcRenderer.invoke(C.sheetProjectIds),
  deleteProject: (projectId) => ipcRenderer.invoke(C.sheetDeleteProject, projectId),
  unwritten: (projectId) => ipcRenderer.invoke(C.sheetUnwritten, projectId),
  markWritten: (projectId, sheetIds) => ipcRenderer.invoke(C.sheetMarkWritten, projectId, sheetIds),
  recover: () => ipcRenderer.invoke(C.sheetRecover),
  readSync: (projectId) => ipcRenderer.invoke(C.sheetReadSync, projectId),
  applySync: (projectId, patch) => ipcRenderer.invoke(C.sheetApplySync, projectId, patch),
  readHeads: (projectId) => ipcRenderer.invoke(C.sheetReadHeads, projectId),
  writeHeads: (projectId, heads) => ipcRenderer.invoke(C.sheetWriteHeads, projectId, heads),
  intakeJournals: (projectId) => ipcRenderer.invoke(C.sheetIntakeJournals, projectId),
  putIntakeJournal: (projectId, id, revision, json) =>
    ipcRenderer.invoke(C.sheetPutIntakeJournal, projectId, id, revision, json),
  deleteIntakeJournal: (projectId, id) =>
    ipcRenderer.invoke(C.sheetDeleteIntakeJournal, projectId, id),
  exportArchive: (projectId, request) =>
    ipcRenderer.invoke(C.sheetExportArchive, projectId, request),
  readArchiveProject: (path) => ipcRenderer.invoke(C.sheetReadArchiveProject, path),
  importArchive: (path, projectId) => ipcRenderer.invoke(C.sheetImportArchive, path, projectId),
}

const files: AuxxDesktopFiles = {
  showOpenDialog: (options) => ipcRenderer.invoke(C.showOpenDialog, options),
  showSaveDialog: (options) => ipcRenderer.invoke(C.showSaveDialog, options),
  showFolderDialog: (options) => ipcRenderer.invoke(C.showFolderDialog, options),
  newDocumentFolder: (kind) => ipcRenderer.invoke(C.newDocumentFolder, kind),
  freeFileName: (folder, fileName) => ipcRenderer.invoke(C.freeFileName, folder, fileName),
  readFile: (path) => ipcRenderer.invoke(C.readFile, path),
  auxxHead: (path) => ipcRenderer.invoke(C.auxxHead, path),
  writeFile: (path, bytes) => ipcRenderer.invoke(C.writeUserFile, path, bytes),
  beginWrite: (path) => ipcRenderer.invoke(C.beginUserWrite, path),
  writeChunk: (token, bytes) => ipcRenderer.invoke(C.writeUserChunk, token, bytes),
  endWrite: (token) => ipcRenderer.invoke(C.endUserWrite, token),
  abortWrite: (token) => ipcRenderer.invoke(C.abortUserWrite, token),
  writeFolderFile: (folder, name, bytes) =>
    ipcRenderer.invoke(C.writeFolderFile, folder, name, bytes),
  writeBesideDocument: (documentId, fileName, bytes, kind) =>
    ipcRenderer.invoke(C.writeBesideDocument, documentId, fileName, bytes, kind),
  addRecentFile: (path) => ipcRenderer.invoke(C.addRecentFile, path),
  removeRecentFile: (path) => ipcRenderer.invoke(C.removeRecentFile, path),
  recentFiles: () => ipcRenderer.invoke(C.recentFiles),
  revealInFolder: (path) => ipcRenderer.invoke(C.revealInFolder, path),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  showMessage: (options) => ipcRenderer.invoke(C.showMessage, options),
  importAgentFile: (path) => ipcRenderer.invoke(C.importAgentFile, path),
  agentFolders: () => ipcRenderer.invoke(C.agentFolders),
  addAgentFolder: () => ipcRenderer.invoke(C.addAgentFolder),
  removeAgentFolder: (folder) => ipcRenderer.invoke(C.removeAgentFolder, folder),
  readAgentImage: (path) => ipcRenderer.invoke(C.readAgentImage, path),
  listAgentImages: (folder) => ipcRenderer.invoke(C.listAgentImages, folder),
  settings: () => ipcRenderer.invoke(C.settings),
  setSettings: (change) => ipcRenderer.invoke(C.setSettings, change),
}

// --- Updates ---
/** The updater's API, only when the main process turned updates on (a packaged app). */
function updatesBridge(): UpdateHost | undefined {
  if (!process.argv.includes(UPDATES_ARGUMENT)) return undefined
  return Object.freeze({
    status: () => ipcRenderer.invoke(UPDATE_CHANNELS.status) as Promise<UpdateStatus>,
    subscribe(listener: (status: UpdateStatus) => void) {
      const handler = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => listener(status)
      ipcRenderer.on(UPDATE_CHANNELS.changed, handler)
      return () => {
        ipcRenderer.removeListener(UPDATE_CHANNELS.changed, handler)
      }
    },
    restartToUpdate: () => ipcRenderer.invoke(UPDATE_CHANNELS.restart),
  })
}

const updates = updatesBridge()

// --- New version notice ---
/** Only when the main process looks for new versions (packaged Auxx PDF as its own app). */
function newVersionBridge(): NewVersionHost | undefined {
  if (!process.argv.includes(NEW_VERSION_ARGUMENT)) return undefined
  return Object.freeze({
    found: () => ipcRenderer.invoke(NEW_VERSION_CHANNELS.found),
    subscribe(listener: (version: string | null) => void) {
      const handler = (_event: Electron.IpcRendererEvent, version: string | null) =>
        listener(version)
      ipcRenderer.on(NEW_VERSION_CHANNELS.changed, handler)
      return () => {
        ipcRenderer.removeListener(NEW_VERSION_CHANNELS.changed, handler)
      }
    },
    enabled: () => ipcRenderer.invoke(NEW_VERSION_CHANNELS.enabled),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke(NEW_VERSION_CHANNELS.setEnabled, enabled),
    openDownload: () => ipcRenderer.invoke(NEW_VERSION_CHANNELS.openDownload),
  })
}

const newVersion = newVersionBridge()

// --- Default PDF app ---
/** Which app opens PDFs and Make default, on macOS and Windows only. */
function defaultPdfAppBridge(): DefaultPdfAppHost | undefined {
  if (!process.argv.includes(DEFAULT_APP_ARGUMENT)) return undefined
  return Object.freeze({
    status: () => ipcRenderer.invoke(DEFAULT_APP_CHANNELS.status),
    makeDefault: () => ipcRenderer.invoke(DEFAULT_APP_CHANNELS.makeDefault),
    answer: (answer) => ipcRenderer.invoke(DEFAULT_APP_CHANNELS.answer, answer),
  } satisfies DefaultPdfAppHost)
}

const defaultPdfApp = defaultPdfAppBridge()

// --- Tile windows ---
/** The renderer opens a tile window with `window.open`; these place, name and report it. */
const tileWindows: AuxxDesktopTileWindows = {
  configure: (id, settings) => ipcRenderer.send(T.configure, id, settings),
  close: (id) => ipcRenderer.send(T.close, id),
  setBounds: (id, bounds) => ipcRenderer.send(T.setBounds, id, bounds),
  focus: (id) => ipcRenderer.send(T.focus, id),
  placement: (id) => ipcRenderer.invoke(T.placement, id),
  displays: () => ipcRenderer.invoke(T.displays),
  onClosed: (listener) => on<string>(T.closed, listener),
  onPlacementChanged: (listener) =>
    on<{ id: string; placement: TileWindowPlacement }>(T.placementChanged, ({ id, placement }) =>
      listener(id, placement),
    ),
  ghostPrepare: (windowId, rect) => ipcRenderer.send(T.ghostPrepare, windowId, rect),
  ghostMove: (at) => ipcRenderer.send(T.ghostMove, at),
  ghostEnd: () => ipcRenderer.send(T.ghostEnd),
}

// --- Document windows ---
/** The window registry, for a window the main process gave an id (every app window). */
function windowsBridge(): AuxxDesktopWindows | undefined {
  const windowId = argument(WINDOW_ID_ARGUMENT)
  if (!windowId) return undefined
  return Object.freeze({
    windowId,
    report: (state) => ipcRenderer.send(W.report, state),
    setTitle: (title) => ipcRenderer.send(W.setTitle, title),
    open: (target) => ipcRenderer.invoke(W.open, target),
    newWindow: () => ipcRenderer.send(W.newWindow),
    close: () => ipcRenderer.send(W.close),
    focus: (id) => ipcRenderer.send(W.focus, id),
    list: () => ipcRenderer.invoke(W.list),
    onChanged: (listener) => on<DocumentWindowSummary[]>(W.changed, listener),
    claimFile: (path) => ipcRenderer.invoke(W.claimFile, path),
    releaseFile: (path) => ipcRenderer.send(W.releaseFile, path),
    setRestoreAtStartup: (on) => ipcRenderer.send(W.restoreAtStartup, on === true),
    onOpenTarget: (listener) => {
      const stop = on<DocumentWindowTarget>(W.openTarget, listener)
      ipcRenderer.send(W.listenOpenTarget, true)
      return () => {
        stop()
        ipcRenderer.send(W.listenOpenTarget, false)
      }
    },
    reportRecent: (report) => ipcRenderer.send(W.reportRecent, report),
  } satisfies AuxxDesktopWindows)
}

const windows = windowsBridge()

// --- Agents ---
const agent: AuxxDesktopAgent = {
  serve(handlers) {
    const answer = (requestId: string, value: unknown) =>
      ipcRenderer.send(A.answer, requestId, value)
    const stops = [
      on<AgentRendererRequest>(A.listTools, ({ requestId }) => {
        // OP3: the list may wait for the in-app runner's descriptions.
        void Promise.resolve()
          .then(() => handlers.listTools())
          .catch(() => [])
          .then((tools) => answer(requestId, tools))
      }),
      on<AgentRendererRequest>(A.call, ({ requestId, name, input, held }) => {
        void handlers
          .call(String(name), input, held === true ? { held: true } : undefined)
          .catch((error: unknown) => ({
            ok: false as const,
            reason: error instanceof Error ? error.message : String(error),
          }))
          .then((result) => answer(requestId, result))
      }),
      on<AgentRendererRequest>(A.holds, ({ requestId, documentId }) => {
        let holds = false
        try {
          holds = handlers.holds?.(String(documentId)) === true
        } catch {
          /* Not held. */
        }
        answer(requestId, holds)
      }),
      on<AgentRendererRequest>(A.consent, ({ requestId, clientId, clientName }) => {
        void handlers
          .consent({
            clientId: String(clientId),
            clientName: String(clientName),
          })
          .catch(() => false)
          .then((allowed) => answer(requestId, allowed === true))
      }),
    ]
    ipcRenderer.send(A.listen, true)
    return () => {
      for (const stop of stops) stop()
      ipcRenderer.send(A.listen, false)
    }
  },
  toolsChanged: () => ipcRenderer.send(A.toolsChanged),
  setEnabled: (enabled) => ipcRenderer.invoke(A.setEnabled, enabled),
  status: () => ipcRenderer.invoke(A.status),
  onStatus: (listener) => on<DesktopAgentStatus>(A.statusChanged, listener),
  disconnect: (sessionId) => ipcRenderer.invoke(A.disconnect, sessionId),
  allow: (sessionId) => ipcRenderer.invoke(A.allow, sessionId),
  configuration: () => ipcRenderer.invoke(A.configuration),
  // One-click setup of the AI apps.
  clients: Object.freeze({
    scan: (remote) => ipcRenderer.invoke(A.clientsScan, remote),
    write: (paths, remote) => ipcRenderer.invoke(A.clientsWrite, [...paths], remote),
    installClaudeExtension: () => ipcRenderer.invoke(A.clientsClaudeExtension),
    claudeExtensionStatus: () => ipcRenderer.invoke(A.clientsClaudeExtensionStatus),
    openClaudeDesktop: () => ipcRenderer.invoke(A.clientsOpenClaude),
  } satisfies AuxxDesktopAgentClients),
  // The user room host election and its relays.
  userRoom: Object.freeze({
    candidate(listener) {
      const stop = on<boolean>(A.roomHost, (host) => listener(host === true))
      ipcRenderer.send(A.roomCandidate, true)
      return () => {
        stop()
        ipcRenderer.send(A.roomCandidate, false)
      }
    },
    onOthers: (listener) =>
      on<DesktopWindowOpenDocument[]>(A.roomOthers, (documents) =>
        listener(Array.isArray(documents) ? documents : []),
      ),
    forward: (libraryId, call) => ipcRenderer.invoke(A.roomForward, { libraryId, call }),
    serve(run) {
      const stop = on<AgentRendererRequest>(A.roomCall, ({ requestId, call }) => {
        void run(call)
          .catch((error: unknown) => ({
            ok: false as const,
            reason: error instanceof Error ? error.message : String(error),
          }))
          .then((result) => ipcRenderer.send(A.answer, requestId, result))
      })
      ipcRenderer.send(A.roomServe, true)
      return () => {
        stop()
        ipcRenderer.send(A.roomServe, false)
      }
    },
    setClients: (names) => ipcRenderer.send(A.roomClients, names),
    onClients: (listener) =>
      on<string[]>(A.roomClientsChanged, (names) => listener(Array.isArray(names) ? names : [])),
  } satisfies AuxxDesktopUserRoom),
}

// --- Project folders ---
const projectFolders: AuxxDesktopProjectFolders = {
  bind: (projectId, options) => ipcRenderer.invoke(PF.bind, projectId, options),
  setExisting: (folderId, choice) => ipcRenderer.invoke(PF.setExisting, folderId, choice),
  update: (folderId, change) => ipcRenderer.invoke(PF.update, folderId, change),
  unbind: (folderId) => ipcRenderer.invoke(PF.unbind, folderId),
  list: (projectId) => ipcRenderer.invoke(PF.list, projectId),
  files: (projectId, states) =>
    ipcRenderer.invoke(PF.files, projectId, states ? [...states] : undefined),
  scanNow: (folderId) => ipcRenderer.invoke(PF.scanNow, folderId),
  ignore: (folderId, relativePaths, ignored) =>
    ipcRenderer.invoke(PF.ignore, folderId, [...relativePaths], ignored),
  setKnownSources: (folderId, keys) => ipcRenderer.invoke(PF.setKnownSources, folderId, [...keys]),
  read: (folderId, relativePath) => ipcRenderer.invoke(PF.read, folderId, relativePath),
  connect: (folderId) => ipcRenderer.invoke(PF.connect, folderId),
  reveal: (folderId, relativePath) => ipcRenderer.invoke(PF.reveal, folderId, relativePath),
  resolveHint: (place, options) => ipcRenderer.invoke(PF.resolveHint, place, options),
  onChanged: (listener) => on<string>(PF.changed, (projectId) => listener(String(projectId))),
}

// --- Cloud ---
/** The account through the main process, when it has an API; the token never comes here. */
function cloudBridge(): AuxxDesktopCloud | undefined {
  const apiBase = argument(API_BASE_ARGUMENT)
  if (!apiBase) return undefined
  return Object.freeze({
    apiBase,
    fetch: (request) => ipcRenderer.invoke(CLOUD_CHANNELS.fetch, request),
    signIn: () => ipcRenderer.invoke(CLOUD_CHANNELS.signIn),
    cancelSignIn: () => ipcRenderer.send(CLOUD_CHANNELS.cancelSignIn),
    signOut: () => ipcRenderer.invoke(CLOUD_CHANNELS.signOut),
    onSessionChanged: (listener) =>
      on<boolean>(CLOUD_CHANNELS.sessionChanged, (signedIn) => listener(signedIn === true)),
  } satisfies AuxxDesktopCloud)
}

const cloud = cloudBridge()

const bridge: AuxxDesktopBridge = Object.freeze({
  bridgeVersion: 6,
  platform: desktopOs(process.platform),
  appVersion: argument(APP_VERSION_ARGUMENT) ?? '0.0.0',
  documents: Object.freeze(documents),
  files: Object.freeze(files),
  sheets: Object.freeze(sheets),
  projectFolders: Object.freeze(projectFolders),
  agent: Object.freeze(agent),
  tileWindows: Object.freeze(tileWindows),
  ...(updates ? { updates } : {}),
  ...(newVersion ? { newVersion } : {}),
  ...(defaultPdfApp ? { defaultPdfApp } : {}),
  ...(cloud ? { cloud } : {}),
  ...(windows ? { windows } : {}),
  analyticalSolve: (request: AnalyticalSolveRequest) =>
    ipcRenderer.invoke('analytical:solve', request),
})

contextBridge.exposeInMainWorld('auxxDesktop', bridge)
