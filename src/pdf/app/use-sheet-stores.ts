/**
 * One sheet store per open document (`PS-1` step 4): the app asks `storeFor(id)` where it handed
 * out the document, its reader, a query, page contents or `session.run`, and every answer comes
 * from the store `sheetStoreFor` chose. In the file store the view is the document itself, so
 * nothing changes.
 *
 * A store lives while its document's reader does: it reads the document lazily (each edit is seen
 * at once) and is made again when the reader opens or changes (a drawing copy's reader).
 */
import { mainWindow } from '../../app-windows/registry'
import { useMemo, useRef, useSyncExternalStore } from 'react'
import {
  createSheetStoreChanges,
  selectedSheetStoreSnapshot,
  type SheetStoreChanges,
} from './sheet-store-changes'
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import type { PdfReader } from '../../integrations/pdf'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import { pdfCommandRefusal, type PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { PdfSession } from '../session/pdf-session'
import { sheetStoreFor } from '../store/factory'
import { NO_PAGE_CONTENT } from '../store/file-store'
import { runOrLoad } from '../store/run-loading'
import type { ProjectFlushResult } from '../store/project-types'
import type { PageContent, PageContentOf, SheetQuery, SheetStore } from '../store/types'
import {
  createProjectSheetTabs,
  type ProjectSheetTab,
  type ProjectSheetTabDeps,
  type ProjectSheetTabs,
} from './project-sheet-tab'

/** What the app hands out per open document, from its store. */
export interface SheetStores {
  /** Consumers select document data or drawing readiness, rather than rendering the app for every notice. */
  readonly changes: SheetStoreChanges
  /**
   * The store of the open document `id`; null when none is open there. For a Sheets tab the
   * project's shared store scoped to that tab (`ProjectSheetTab.store`): calls without a scroll
   * filter read the tab's own, views carry the tab's id.
   */
  storeFor(id: string | null | undefined): SheetStore | null
  /**
   * The open document's view (`store.viewOf()`: the document itself for a single PDF; a Sheets
   * tab's view of its own scroll, `tab.scrollNow()`).
   */
  viewOf(id: string | null | undefined): PdfDocument | null
  /** Its whole-set queries (`store.query`). */
  queryOf(id: string | null | undefined): SheetQuery | null
  /** One command on it as one undo step (`store.run`); refused when it is not open. */
  run(id: string, mutate: HistoryMutation<PdfDocument>, options?: CommitOptions): PdfCommandResult
  /** One command on it as one undo step (`store.run`), answered as a panel's refusal text. */
  runFor(id: string | null | undefined): PdfRunCommand
  /**
   * What each of its pages is drawn from (`store.contentOf` per page id), one function per page
   * list and reader so views' memos hold; `NO_PAGE_CONTENT` while the reader opens.
   */
  pageContentOf(id: string | null | undefined): PageContentOf
  /** Undo of the open document's store (its history); false when nothing was undone. */
  undo(id: string | null | undefined): boolean
  redo(id: string | null | undefined): boolean
  /**
   * Makes `pageIds` part of the open document's view when its scroll filter hides them (a project
   * tab widens its filter, as an `openProjectSheets` request for a hidden sheet does); true when the
   * view changes and the caller should wait for it. A single PDF shows every page: false.
   */
  revealPages(id: string | null | undefined, pageIds: readonly string[]): boolean
  /**
   * Saves the open document now (an agent edit returns once it is stored): the session's
   * `saveNow`, a project tab's flush.
   */
  saveNow(id: string): Promise<SheetStoreSaveOutcome>
  /**
   * The open project tab of `id` (a project's sheets, `projectSheetsTabId`: any of a project's
   * Sheets tabs), never made here; null for any other document or a tab not open
   * (`openProjectTab`). The project itself (store, flush) is `projectTabs.sessionOf`.
   */
  projectTab(id: string | null | undefined): ProjectSheetTab | null
  /**
   * The project tab of `id`, made on first ask: only for a tab the workspace shows (its open
   * effect, a new tab asked for); null for any other document or while project tabs cannot open
   * (`ProjectTabsInput` null).
   */
  openProjectTab(id: string | null | undefined): ProjectSheetTab | null
  /** The open project tabs (closing, flushing). */
  readonly projectTabs: ProjectSheetTabs
  // ── SG-15: the store's project ──
  /**
   * The project whose own view open document `id` is (a project's Sheets tab), known at once from
   * its tab, before its store opens (`store.projectId()` once open); null for a single PDF.
   */
  projectIdOf(id: string | null | undefined): string | null
}

/** What `saveNow` came to (`PdfSaveOutcome`'s shape). */
export type SheetStoreSaveOutcome =
  | { saved: true; revisionId: string; savedAt: string | null }
  | { saved: false; reason: string; paused: boolean }

/** A project tab's flush as a save outcome: saved unless it failed or met a conflict. */
export function flushSaveOutcome(
  result: ProjectFlushResult | null,
  revisionId: string,
): SheetStoreSaveOutcome {
  if (!result) return { saved: false, reason: 'The project is not open yet.', paused: false }
  if (result.error) return { saved: false, reason: result.error, paused: false }
  if (result.setup === 'conflict')
    return { saved: false, reason: 'Another tab changed this project’s setup.', paused: true }
  if (result.conflicts.length)
    return {
      saved: false,
      reason: `Sheet ${result.conflicts[0].number} was changed by someone else or in another tab.`,
      paused: true,
    }
  return { saved: true, revisionId, savedAt: null }
}

/** What project tabs are made with (null: none can open, as without a session). */
export type ProjectTabsInput = Omit<ProjectSheetTabDeps, 'onChange'> | null

/** A command on a document that is not open (`PdfSession.run`'s refusal). */
const NOT_OPEN_MESSAGE = 'This PDF is not open.'

interface Kept {
  session: PdfSession | null
  reader: PdfReader | null
  store: SheetStore
  /** What else page contents follow (a project store's version: its readers open later). */
  contentKey?: () => unknown
  /** The page contents, by the page list and versions they were made for. */
  contents?: { pages: unknown; versions: unknown; key: unknown; contentOf: PageContentOf }
}

/** A command on tab `id` as a stitched plan runs it. */
export type SheetStoreSeams = (
  id: string,
  mutate: HistoryMutation<PdfDocument>,
) => HistoryMutation<PdfDocument>

/**
 * The stores of `session`'s open documents over `readers` (the app's reader per document id);
 * `fileKeyOfReader` is the drawn file a reader was opened for (absent: the document's now).
 */
export function useSheetStores(
  session: PdfSession | null,
  readers: Readonly<Record<string, PdfReader>>,
  fileKeyOfReader: (reader: PdfReader) => string | undefined,
  projectTabs: ProjectTabsInput = null,
  /** What a stitched plan adds to a command on tab `id`; absent: nothing. */
  withSeams?: SheetStoreSeams,
): SheetStores {
  const kept = useRef(new Map<string, Kept>())
  const changes = useRef<SheetStoreChanges | null>(null)
  changes.current ??= createSheetStoreChanges()
  // Deliver at most once per frame. A notice lets each consumer compare its own snapshot; it
  // does not itself render the app. Reader readiness and changed document data have different readers.
  const onChange = useRef<(() => void) | null>(null)
  onChange.current ??= coalescedPerFrame(changes.current.publish)
  const latest = useRef({ session, readers, fileKeyOfReader, projectTabs, withSeams })
  latest.current = { session, readers, fileKeyOfReader, projectTabs, withSeams }
  const api = useRef<SheetStores | null>(null)
  api.current ??= createSheetStores(
    kept.current,
    () => latest.current,
    createProjectSheetTabs(() => {
      const input = latest.current.projectTabs
      return input ? { ...input, onChange: onChange.current! } : null
    }, projectOfSheetsTab),
    (message) => latest.current.projectTabs?.onNotice?.(message),
    (id, mutate) => latest.current.withSeams?.(id, mutate) ?? mutate,
    changes.current,
  )
  return api.current
}

/**
 * The app reads the active document, its whole-set query and history, and the other tabs' names.
 * Opening a drawing reader with the same view does not change this snapshot. Panes subscribe to
 * drawing readiness separately, so a reader arriving still draws without rendering PdfApp.
 */
export function useSheetStoreAppSnapshot(
  stores: SheetStores,
  activeId: string | null,
  shownIds: readonly string[],
) {
  const idsKey = shownIds.join('\u0000')
  const read = useMemo(
    () =>
      selectedSheetStoreSnapshot(() => {
        const store = stores.storeFor(activeId)
        const project = stores.projectTab(activeId)?.store()
        return [
          store?.viewOf() ?? null,
          store?.query ?? null,
          store?.canUndo ?? false,
          store?.canRedo ?? false,
          project?.historyRefusal ?? null,
          ...idsKey
            .split('\u0000')
            .filter(Boolean)
            .map((id) => stores.viewOf(id)?.name ?? null),
        ]
      }),
    [stores, activeId, idsKey],
  )
  useSyncExternalStore(stores.changes.subscribe, read, read)
}

/** `drawn` is the legacy count of coalesced notices; `pdfAppRenders` counts actual app calls. */
const changes = { asked: 0, drawn: 0 }
registerPerfProbe('projectTabChanges', () => ({ ...changes }))

/**
 * `draw` once at the next animation frame however many times the result is called before it
 * (a timer where there are no frames: Node, tests).
 */
export function coalescedPerFrame(draw: () => void): () => void {
  let scheduled = false
  const run = () => {
    scheduled = false
    changes.drawn++
    draw()
  }
  return () => {
    changes.asked++
    if (scheduled) return
    scheduled = true
    // The main window's frames: the stores are shared by every window, and it keeps drawing (TW10).
    const win = mainWindow()
    if (win) win.requestAnimationFrame(run)
    else setTimeout(run, 0)
  }
}

/** `useSheetStores` without React: `current()` answers the session and readers now. */
export function createSheetStores(
  kept: Map<string, Kept>,
  current: () => {
    session: PdfSession | null
    readers: Readonly<Record<string, PdfReader>>
    fileKeyOfReader: (reader: PdfReader) => string | undefined
  },
  projectTabs: ProjectSheetTabs = createProjectSheetTabs(() => null, projectOfSheetsTab),
  /** A command's refusal after it loaded the sheets it writes on (`runFor`). */
  onLateRefusal?: (message: string) => void,
  /** What a stitched plan adds to a command on tab `id`; absent: nothing. */
  withSeams?: SheetStoreSeams,
  changes: SheetStoreChanges = createSheetStoreChanges(),
): SheetStores {
  // A single PDF's `onContent` listeners, told when its reader arrives or changes.
  const readerListeners = new Map<string, Set<() => void>>()
  const onReader = (id: string) => (listener: () => void) => {
    let listeners = readerListeners.get(id)
    if (!listeners) readerListeners.set(id, (listeners = new Set()))
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) readerListeners.delete(id)
    }
  }
  const readerArrived = (id: string) =>
    // After the render that found the reader: listeners set state.
    queueMicrotask(() => {
      for (const listener of [...(readerListeners.get(id) ?? [])]) listener()
    })
  const entryFor = (id: string | null | undefined): Kept | null => {
    const { session, readers, fileKeyOfReader } = current()
    if (!id || !session) return null
    // A project's sheets (SH2, SH7): its tab's project store, the same interface. Only an open tab
    // answers (a lookup never makes one: it would keep the session alive).
    if (projectOfSheetsTab(id)) {
      const tab = projectTabs.tabOf(id)
      if (!tab) {
        kept.delete(id)
        return null
      }
      const store = tab.store()
      if (!store) return null
      const entry = kept.get(id)
      if (entry?.store === store) return entry
      const next: Kept = { session: null, reader: null, store, contentKey: () => store.version }
      kept.set(id, next)
      return next
    }
    const open = session.get(id)
    if (!open) {
      kept.delete(id)
      return null
    }
    const reader = readers[id] ?? null
    const entry = kept.get(id)
    if (entry && entry.session === session && entry.reader === reader) return entry
    if (entry && entry.session === session && reader) readerArrived(id)
    // The last document seen, so a store held past its document's close still answers.
    let last = open.document
    const store = sheetStoreFor({
      kind: 'file',
      document: () => (last = session.get(id)?.document ?? last),
      reader: () => reader,
      fileKey: () => (reader ? (fileKeyOfReader(reader) ?? null) : null),
      run: (mutate, options) => session.run(id, mutate, options),
      undo: () => session.undo(id),
      redo: () => session.redo(id),
      // (`?.` on the history too: a store is printed by test failures through these getters.)
      canUndo: () => !!session.get(id)?.history?.canUndo,
      canRedo: () => !!session.get(id)?.history?.canRedo,
      // The source file (Snapshot, the `/VP` viewports).
      fileBytes: () => session.fileBytes(id),
      // File › Rename and the document's name field.
      rename: (name) => {
        const result = session.rename(id, name)
        return result.status === 'rejected' ? (result.errors[0] ?? null) : null
      },
      // The search and the caches over `contentOf` read again when the reader arrives.
      onReader: onReader(id),
    })
    const next: Kept = { session, reader, store }
    kept.set(id, next)
    return next
  }
  const storeFor = (id: string | null | undefined) => entryFor(id)?.store ?? null
  return {
    changes,
    storeFor,
    // A Sheets tab's store is scoped: `viewOf()` is the tab's scroll (`tab.scrollNow()`).
    viewOf: (id) => storeFor(id)?.viewOf() ?? null,
    queryOf: (id) => storeFor(id)?.query ?? null,
    run: (id, mutate, options) =>
      storeFor(id)?.run(withSeams ? withSeams(id, mutate) : mutate, options) ?? {
        status: 'rejected',
        errors: [NOT_OPEN_MESSAGE],
      },
    runFor: (id) => (mutate) => {
      if (!id || !current().session) return 'Open a PDF first.'
      const store = storeFor(id)
      if (!store) return NOT_OPEN_MESSAGE
      // A command writing on sheets not loaded loads them, then applies; a refusal after that is
      // told (the panel took the command as done).
      const run = runOrLoad(store, withSeams ? withSeams(id, mutate) : mutate)
      if ('result' in run) return pdfCommandRefusal(run.result)
      void run.pending.then((result) => {
        const refusal = pdfCommandRefusal(result)
        if (refusal) onLateRefusal?.(refusal)
      })
      return null
    },
    pageContentOf(id) {
      const entry = entryFor(id)
      if (!entry || (!entry.reader && !entry.contentKey)) return NO_PAGE_CONTENT
      const view = entry.store.viewOf()
      const contents = entry.contents
      const key = entry.contentKey?.()
      if (
        contents &&
        contents.pages === view.pages &&
        contents.versions === view.pageVersions &&
        contents.key === key
      )
        return contents.contentOf
      // One content object per page (as `filePageContentOf`), so memos keyed on it hold.
      const { store } = entry
      const cached = new Map<string, PageContent | null>()
      const contentOf: PageContentOf = (pageId) => {
        let content = cached.get(pageId)
        if (content === undefined) {
          content = store.contentOf({ documentId: view.documentId, pageId })
          cached.set(pageId, content)
        }
        return content
      }
      entry.contents = { pages: view.pages, versions: view.pageVersions, key, contentOf }
      return contentOf
    },
    undo: (id) => storeFor(id)?.undo() ?? false,
    redo: (id) => storeFor(id)?.redo() ?? false,
    projectTab: (id) => projectTabs.tabOf(id),
    openProjectTab: (id) => projectTabs.tabFor(id),
    revealPages: (id, pageIds) => projectTabs.tabOf(id)?.revealPages(pageIds) ?? false,
    async saveNow(id) {
      const tab = projectTabs.tabOf(id)
      if (tab) return flushSaveOutcome(await tab.flushNow(), tab.project()?.revisionId ?? id)
      const session = current().session
      return session
        ? session.saveNow(id)
        : { saved: false, reason: 'This PDF is not open.', paused: false }
    },
    projectTabs,
    // A project tab knows its project before its store opens, and before the workspace's open
    // effect makes the tab (STB8): its id names the project, so the set rule sees the Sheets tab as
    // its project's own view from the first render (the Project menu's Drawing register…, Bring in
    // issue… and Previous/Next sheet follow the project it shows).
    projectIdOf(id) {
      if (!id || !current().session) return null
      return (
        projectTabs.tabOf(id)?.projectId ??
        projectOfSheetsTab(id) ??
        storeFor(id)?.projectId() ??
        null
      )
    },
  }
}
