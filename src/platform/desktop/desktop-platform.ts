/**
 * The `desktop` platform (desktop app and build targets plan, D1, D2, D4 and D5): the Electron
 * app's renderer, started by `src/app/main-desktop.tsx` and by Auxx PDF's own
 * entry, `src/pdf-app/main.tsx`. It reads the preload's `window.auxxDesktop`
 * bridge (typed by `bridge-types.ts`) and refuses a bridge of another shape.
 *
 * DT-3 state: documents are files (`userFiles`). The library is the working copies in the app's
 * data folder (`WorkingCopyStorage`, loaded before the app renders, then mirrored on every save),
 * PDF bodies live beside them, and `documentFiles` writes them to their `.auxx` files. The asset
 * store stays the browser's IndexedDB (under the same data folder). Recovery runs before the app
 * renders, so the sessions load what the user chose. `DT-5`: `autoUpdate` and `updates` come from
 * the bridge's `updates`, which the preload exposes only in a packaged app. `AG-3`:
 * `agentEndpoint`, the MCP endpoint for AI agents (`agent-endpoint.ts`). `CL-4`: the cloud account
 * when the entry hands one in, made over `desktopCloudHost()` (the bridge's `cloud`, the main
 * process holding the token); its cloud documents are working copies in the same library, as on
 * web. `TW-B4`: `tileWindows` from the bridge's. `DW-1`: `documentWindows` from the bridge's
 * `windows`; the library follows the other windows' working-copy writes
 * (`WorkingCopyStorage.follow`), and the repositories read and write through `storage.library()`.
 */
import { browserAssetStore } from '../../persistence/asset-store'
import { browserLastOpen, LAST_OPEN_KEY } from '../../persistence/last-open'
import {
  LibraryRepository,
  libraryWriteHub,
  type WriterLocks,
} from '../../persistence/library-store'
import { PdfBodyStore } from '../../persistence/pdf-body-store'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { DesktopProjectSheetStorage } from './project-sheet-storage'
import { desktopUserRoomHost } from './user-room-host'
import type { Cloud, CloudDocuments } from '../../cloud/types'
import type { DesignLibraryStore, Platform } from '../platform'
import { browserFileHost } from '../browser/file-host'
import { browserImportHost } from '../browser/imports'
import { desktopAgentEndpoint } from './agent-endpoint'
import {
  createDesktopSolverTransport,
  isDesktopAnalyticalSolverAvailable,
} from './analytical-solver'
import type { AuxxDesktopBridge, AuxxDesktopCloud } from './bridge-types'
import { desktopDesignParts, unsupportedDocument } from './design-parts'
import { DesktopDocumentFiles } from './document-files'
import { desktopFileHost } from './file-host'
import { desktopPdfBodyBackend } from './pdf-body-backend'
import { desktopProjectFolders } from './project-folders-host'
import { desktopTileWindows } from './tile-windows'
import { desktopDocumentWindows } from './window-state'
import { windowDocuments } from '../../app-windows/window-documents'
import { openWorkingCopies } from './working-copy-storage'

declare global {
  interface Window {
    /** Set by the desktop app's preload script; absent in every browser target. */
    readonly auxxDesktop?: AuxxDesktopBridge
  }
}

const BRIDGE_VERSION: AuxxDesktopBridge['bridgeVersion'] = 6

/** The preload's bridge, checked; throws outside the desktop app or with another bridge version. */
export function desktopBridge(
  bridge: AuxxDesktopBridge | undefined = globalThis.window?.auxxDesktop,
): AuxxDesktopBridge {
  if (!bridge)
    throw new Error('The desktop platform needs the desktop app (no window.auxxDesktop).')
  if (bridge.bridgeVersion !== BRIDGE_VERSION) {
    throw new Error(
      `The desktop bridge is version ${String(bridge.bridgeVersion)}; this renderer needs ${BRIDGE_VERSION}.`,
    )
  }
  return bridge
}

/**
 * The main process's cloud API, or null outside the desktop app, when it has no API or when the
 * build has the cloud switched off (`enabled`: `VITE_AUXX_CLOUD`, `src/cloud/build-switch.ts`,
 * which the full app's entry reads). The entry makes the platform's `Cloud` over it (`desktopCloud`
 * of `src/cloud`).
 */
export function desktopCloudHost(
  bridge: AuxxDesktopBridge | undefined = globalThis.window?.auxxDesktop,
  enabled = true,
): AuxxDesktopCloud | null {
  if (!enabled) return null
  return bridge?.bridgeVersion === BRIDGE_VERSION ? (bridge.cloud ?? null) : null
}

/** What the desktop entry hands the platform for the cloud. */
export interface DesktopCloudOptions {
  cloud: Cloud
  cloudDocuments?: (platform: Platform) => CloudDocuments
  syncedSheets?: (local: ProjectSheetStorage, platform: () => Platform) => ProjectSheetStorage
}

/**
 * The desktop platform, once its working copies are loaded and recovery is answered. `window` is
 * where Save and Save As are heard (none in a test); file drops are the shell's drop layer's.
 */
export async function desktopPlatform(
  candidate?: AuxxDesktopBridge,
  window: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = globalThis.window ??
    null,
  cloudOptions: DesktopCloudOptions | null = null,
): Promise<Platform> {
  const bridge = desktopBridge(candidate)
  const { updates, newVersion, defaultPdfApp, tileWindows } = bridge
  const working = await bridge.documents.loadWorkingCopies()
  const storage = openWorkingCopies(bridge.documents, working)
  // Document windows (DW3): other windows' writes come in as they are made.
  const { onWorkingCopiesChanged, workingGeneration } = bridge.documents
  if (onWorkingCopiesChanged && workingGeneration)
    storage.follow({ onWorkingCopiesChanged, workingGeneration })
  const changes = (listener: () => void) => storage.subscribeExternal(listener)
  const documentWindows = bridge.windows ? desktopDocumentWindows(bridge.windows) : null
  const locks: WriterLocks | null =
    typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks as WriterLocks) : null
  const pdfBodies = new PdfBodyStore(async () => desktopPdfBodyBackend(bridge.documents))
  const assets = browserAssetStore()
  // SH11: the project's folder; interrupted saves are replayed by main before any read.
  const projectSheets = new DesktopProjectSheetStorage(bridge.sheets, { assets })
  // Set below; the document files may run before (`recover`), with this computer's own.
  let readingSheets: ProjectSheetStorage | null = null
  const documentFiles = new DesktopDocumentFiles({
    bridge,
    storage,
    locks,
    pdfBodies,
    assets,
    links: await bridge.documents.links(),
    // A project's file holds its sheet records (format 10); its full archive (format 11).
    projectSheets,
    readingSheets: () => readingSheets,
    windows: documentWindows,
    openDocumentIds: () => windowDocuments().map((document) => document.libraryId),
  })
  await documentFiles.recover()
  documentFiles.connect(window)

  // The working copies stay the desktop library: the same asynchronous repositories as in the
  // browser, over the working-copy storage. This page's own writes, from both repositories (the
  // cloud sync step on desktop).
  const ownWrites = libraryWriteHub()
  // The last open document kept in this app's storage.
  const lastOpen = browserLastOpen(`${LAST_OPEN_KEY}:desktop`)
  const library = new LibraryRepository(
    storage.library(),
    locks,
    null,
    pdfBodies,
    changes,
    ownWrites,
    lastOpen,
  )
  let designs: Promise<DesignLibraryStore> | undefined
  let loadedDesigns: DesignLibraryStore | null = null
  const cloud = cloudOptions?.cloud
  const platform: Platform = {
    target: 'desktop',
    capabilities: Object.freeze({
      pdfApp: true,
      hostBridge: false,
      userFiles: true,
      autoUpdate: Boolean(updates),
      agentApi: true,
      // Signing in goes through the system browser.
      cloud: Boolean(cloud),
      designShapes: false,
      planRangeDefault: null,
    }),
    library,
    designLibrary() {
      const parts = desktopDesignParts()
      if (!parts) return Promise.reject(unsupportedDocument('design'))
      designs ??= parts
        .library(storage.library(), locks, pdfBodies, changes, ownWrites, lastOpen)
        .then((store) => (loadedDesigns = store))
      return designs
    },
    loadedDesignLibrary: () => loadedDesigns,
    assets,
    pdfBodies,
    // A cloud project's sheets follow it.
    projectSheets:
      cloud && cloudOptions?.syncedSheets
        ? cloudOptions.syncedSheets(projectSheets, () => platform)
        : projectSheets,
    files: (() => {
      const browser = browserFileHost()
      return desktopFileHost(bridge.files, browser.pickFiles, browser.pickFolder)
    })(),
    documentFiles,
    imports: browserImportHost(),
    ...(updates ? { updates } : {}),
    ...(newVersion ? { newVersion } : {}),
    ...(defaultPdfApp ? { defaultPdfApp } : {}),
    ...(tileWindows ? { tileWindows: desktopTileWindows(tileWindows) } : {}),
    ...(documentWindows ? { documentWindows } : {}),
    ...(bridge.projectFolders
      ? { projectFolders: desktopProjectFolders(bridge.projectFolders) }
      : {}),
    // With document windows, one window joins the user room (only with a cloud).
    ...(cloud && documentWindows && bridge.agent.userRoom
      ? { userRoomHost: desktopUserRoomHost(bridge.agent.userRoom, library) }
      : {}),
    ...(isDesktopAnalyticalSolverAvailable(bridge)
      ? { offlineAnalyticalSolver: () => createDesktopSolverTransport(bridge) }
      : {}),
    agentEndpoint: desktopAgentEndpoint(bridge.agent),
    ...(cloud ? { cloud } : {}),
  }
  readingSheets = platform.projectSheets ?? null
  // Cloud documents are made on first use (the sync step starts with the first app), as on web.
  const factory = cloudOptions?.cloudDocuments
  if (cloud && factory) {
    let documents: CloudDocuments | undefined
    Object.defineProperty(platform, 'cloudDocuments', {
      enumerable: true,
      get: () => {
        documents ??= factory(platform)
        return documents
      },
    })
  }
  return platform
}
