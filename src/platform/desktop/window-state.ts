/**
 * Document windows on the desktop platform: `desktopDocumentWindows` makes the neutral
 * `DocumentWindowHost` over the preload's `window.auxxDesktop.windows`, and `reportWindowState`
 * tells the main process's window registry what this window shows whenever it changes: its project
 * (`shownProject()`), its active workspace, every document its apps have open (`windowDocuments()`)
 * with the file each is written to, and whether it is empty (Home with nothing open, DW2). The
 * desktop entry (`src/app/main-desktop.tsx`) hands it the shell's sources.
 */
import {
  type DocumentWindowDocument,
  type DocumentWindowHost,
  type DocumentWindowRecentReport,
  type DocumentWindowState,
  documentWindowStart,
} from '../../app-windows/document-window-host'
import type { WindowAppDocument } from '../../app-windows/window-documents'
import type { AuxxDesktopWindows } from './bridge-types'

/** The neutral host over the bridge; `search` is the window's start URL's query. */
export function desktopDocumentWindows(
  bridge: AuxxDesktopWindows,
  search: string = globalThis.location?.search ?? '',
): DocumentWindowHost {
  let last = ''
  let lastRecent = ''
  const start = documentWindowStart(search)
  return {
    windowId: bridge.windowId,
    start,
    report(state) {
      const key = JSON.stringify(state)
      if (key === last) return
      last = key
      bridge.report(state)
    },
    setTitle: (title) => bridge.setTitle(title),
    openInNewWindow: (target) => bridge.open(target),
    newWindow: () => bridge.newWindow(),
    closeWindow: () => bridge.close(),
    focusWindow: (windowId) => bridge.focus(windowId),
    onWindowsChanged(listener) {
      let stopped = false
      const stop = bridge.onChanged((windows) => listener(windows))
      void bridge.list().then((windows) => {
        if (!stopped) listener(windows)
      })
      return () => {
        stopped = true
        stop()
      }
    },
    claimFile: (path) => bridge.claimFile(path),
    releaseFile: (path) => bridge.releaseFile(path),
    onOpenTarget: (listener) => bridge.onOpenTarget(listener),
    setRestoreAtStartup: (on) => bridge.setRestoreAtStartup?.(on),
    reportRecent(report) {
      const key = JSON.stringify(report)
      if (key === lastRecent || !bridge.reportRecent) return
      lastRecent = key
      bridge.reportRecent(report)
    },
  }
}

/** A recent project's id and the library's rows it is named from. */
export interface RecentProjectsInput {
  /** The projects shown most recently, newest first (`recentSets()`). */
  recentIds: readonly string[]
  /** The library's rows (`libraryEntriesStore(…).entries()`). */
  entries: readonly { id: string; kind: string; name: string; trashed: boolean }[]
}

/** The recent projects the native menus list: named by the library, gone ones left out. */
export function recentProjectsReport(input: RecentProjectsInput): DocumentWindowRecentReport {
  const projects = new Map(
    input.entries
      .filter((entry) => entry.kind === 'project' && !entry.trashed)
      .map((entry) => [entry.id, entry.name]),
  )
  return {
    projects: input.recentIds.flatMap((id) => {
      const name = projects.get(id)
      return name ? [{ id, name }] : []
    }),
  }
}

/**
 * Reports the recent projects to `host` now and whenever the recent list or the library changes
 * (a burst is one report). Every window reports; main keeps the last.
 */
export function reportRecentProjects(
  host: Pick<DocumentWindowHost, 'reportRecent'>,
  sources: {
    recentIds: WindowStateSource<readonly string[]>
    entries: WindowStateSource<RecentProjectsInput['entries']>
  },
  schedule: (run: () => void) => void = queueMicrotask,
): () => void {
  let scheduled = false
  let stopped = false
  const report = () => {
    scheduled = false
    if (stopped) return
    host.reportRecent?.(
      recentProjectsReport({ recentIds: sources.recentIds.get(), entries: sources.entries.get() }),
    )
  }
  const changed = () => {
    if (scheduled) return
    scheduled = true
    schedule(report)
  }
  const stops = [sources.recentIds.subscribe(changed), sources.entries.subscribe(changed)]
  report()
  return () => {
    stopped = true
    for (const stop of stops) stop()
  }
}

/** What a window's report is made of. */
export interface WindowStateInput {
  projectId: string | null
  workspaceId: string | null
  documents: readonly WindowAppDocument[]
  /** The focused tab's document, if any. */
  activeDocumentId?: string | null
  /** The file `libraryId` is written to, if any. */
  filePathOf(libraryId: string): string | null | undefined
}

/** The state a window reports (pure; `reportWindowState` calls it on every change). */
export function windowStateOf(input: WindowStateInput): DocumentWindowState {
  const documents: DocumentWindowDocument[] = input.documents.map((document) => {
    const filePath = input.filePathOf(document.libraryId)
    return { kind: document.kind, libraryId: document.libraryId, ...(filePath ? { filePath } : {}) }
  })
  // A project shown holds its own file too (its `.auxx`), so it counts as one of the documents.
  if (input.projectId && !documents.some((document) => document.libraryId === input.projectId)) {
    const filePath = input.filePathOf(input.projectId)
    documents.push({
      kind: 'project',
      libraryId: input.projectId,
      ...(filePath ? { filePath } : {}),
    })
  }
  return {
    documents,
    empty: !input.projectId && documents.length === 0,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    ...(input.activeDocumentId ? { activeDocumentId: input.activeDocumentId } : {}),
  }
}

/** A value and its change notices. */
export interface WindowStateSource<T> {
  get(): T
  subscribe(listener: () => void): () => void
}

export interface WindowStateSources {
  projectId: WindowStateSource<string | null>
  workspaceId: WindowStateSource<string | null>
  documents: WindowStateSource<readonly WindowAppDocument[]>
  /** The focused tab's document (notified with `documents`); absent: not reported. */
  activeDocumentId?: () => string | null
  /** The file of a library document (the desktop's `DocumentFileHost.status`), and its changes. */
  files: { pathOf(libraryId: string): string | null | undefined } & Pick<
    WindowStateSource<unknown>,
    'subscribe'
  >
}

/**
 * Reports the window's state to `host` now and after every change of `sources`, at most once per
 * task (a burst of changes is one report; `host.report` drops a state equal to the last).
 */
export function reportWindowState(
  host: Pick<DocumentWindowHost, 'report'>,
  sources: WindowStateSources,
  schedule: (run: () => void) => void = queueMicrotask,
): () => void {
  let scheduled = false
  let stopped = false
  const report = () => {
    scheduled = false
    if (stopped) return
    host.report(
      windowStateOf({
        projectId: sources.projectId.get(),
        workspaceId: sources.workspaceId.get(),
        documents: sources.documents.get(),
        activeDocumentId: sources.activeDocumentId?.() ?? null,
        filePathOf: (id) => sources.files.pathOf(id),
      }),
    )
  }
  const changed = () => {
    if (scheduled || stopped) return
    scheduled = true
    schedule(report)
  }
  const stops = [
    sources.projectId.subscribe(changed),
    sources.workspaceId.subscribe(changed),
    sources.documents.subscribe(changed),
    sources.files.subscribe(changed),
  ]
  report()
  return () => {
    stopped = true
    for (const stop of stops) stop()
  }
}
