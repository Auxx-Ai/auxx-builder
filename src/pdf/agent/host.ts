/**
 * The PDF app's agent host. `usePdfAgentHost` (`./use-pdf-agent-host.ts`) registers it with
 * `registerAgentHost` while a PDF is open in the PDF app, and the PDF tools (`./tools.ts`) with
 * `registerAgentTools('pdf', PDF_AGENT_TOOLS)`. Edits go through the session's `run`
 * (`runPdfCommand` on the document's `PdfHistory`), one undo step labelled "Agent: <label>" each,
 * validated and refused like the user's own edits.
 */
import type { AgentChangeCounts, AgentHostBase } from '../../agent/core/types'
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PdfPageText } from '../../integrations/pdf/text'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult, PdfHistory } from '../commands/history'
import type { PdfDocument } from '../model/document'
import { createFileSheetStore } from '../store/file-store'
import { storeFileView } from '../store/store-holding'
import type {
  PageContent,
  PageRef,
  SheetQuery,
  SheetStore,
  SheetStorePreview,
} from '../store/types'
import { pdfChangeCounts } from './changes'
import { drawnPageContent, storePageContent } from './page-content'
import type { PdfAgentServices } from './services'

/** The refusal while a drawing tool, a sketch or modify session or a text edit is open. */
export const PDF_AGENT_BUSY_REASON = 'Finish or cancel the current tool first.'

/**
 * What the app answers an agent edit made while a tool, a modify session or a text edit runs:
 * `ended`, the name of what it ended as Escape would (with `dryRun`: what it would end, left
 * running); `refusal`, why it cannot be ended safely, naming it and how to cancel it; null when
 * nothing runs.
 */
export type PdfAgentToolEnd = { ended: string } | { refusal: string } | null

/** The note of an agent edit that ended the tool running in the app. */
export const pdfToolEndedNote = (tool: string, dryRun?: boolean): string =>
  dryRun
    ? `${tool} is running in the app; the edit would end it, as Escape does.`
    : `${tool} was running in the app; the edit ended it, as Escape does.`

/** The undo step name of an agent edit. */
export const pdfAgentStepLabel = (label: string): string => `Agent: ${label}`

/**
 * What an agent edit came to: committed as one undo step named `label`, nothing to change, or
 * refused with the PDF app's own reason (validation, locked markups, an open tool).
 */
export type PdfAgentEditOutcome =
  | {
      ok: true
      changed: true
      label: string
      /** The document after the edit: committed, or the preview a dry run dropped. */
      document?: PdfDocument
      /** A dry run: previewed and checked, nothing committed. */
      dryRun?: true
      /** What the edit adds, changes and removes, counted per kind. */
      changes?: AgentChangeCounts
      /** The tool the edit ended first, as Escape would. */
      endedTool?: string
    }
  | { ok: true; changed: false; endedTool?: string }
  | { ok: false; reason: string }

/**
 * What saving the open PDF came to (IL-94 d): the stored revision and when it was saved, or why
 * nothing was (`paused`: another tab's save, a read-only or a cloud pause holds it).
 */
export type PdfAgentSaveOutcome =
  | { saved: true; revisionId: string; savedAt: string | null }
  | { saved: false; reason: string; paused: boolean }

/** How an agent edit runs. */
export interface PdfAgentEditOptions {
  /** Preview and check the edit, then drop it: nothing is committed. */
  dryRun?: boolean
}

/** A rendered page (`renderPage`). */
export interface PdfAgentPagePicture {
  png: Uint8Array
  width: number
  height: number
  /**
   * The image markups drawn: with their files, and those whose file was not available here (drawn
   * as a placeholder with the file name). Absent: none shown.
   */
  images?: { drawn: number; notLoaded: number }
}

/** What `renderPage` is asked for. */
export interface PdfAgentPageRequest {
  /** The picture's width in pixels (of the region when there is one). */
  width: number
  /** A part of the page in page millimetres (unrotated page, origin lower left, y up). */
  regionMm?: { minX: number; minY: number; maxX: number; maxY: number }
  /** Draw the markups on shown layers, and headers and footers, over the page (default true). */
  markups?: boolean
  /** Lines drawn over everything, page mm (the model on a linked sheet). */
  overlay?: PdfAgentPageOverlay
}

/** Lines over a page picture: rings (closed) or open lines, page mm, in one color. */
export interface PdfAgentPageOverlay {
  /** `#rrggbb`. */
  color: string
  /** Line width, pixels (default 2). */
  widthPx?: number
  paths: { points: { x: number; y: number }[]; closed: boolean }[]
}

/** The PDF app's host (A2). Tools read only through it and change the PDF only through `edit`. */
export interface PdfAgentHost extends AgentHostBase {
  readonly kind: 'pdf'
  /**
   * The committed document of the active tab: its setup, and the records of a page or markup a
   * tool names. Whole-set reads (every page or markup, totals) go through `query`.
   */
  document(): PdfDocument
  /**
   * The sheet store's whole-set queries (Seam 3) for `documentId` (absent: the open PDF), at its
   * current revision; throws for another document. The open PDF's store's
   * (`PdfAgentBindings.store`); without one, a file store over the bindings, whose `searchText`
   * reads through the bindings' reader once a page's content has lent it.
   */
  query(documentId?: string): SheetQuery
  /**
   * The open PDF's store's view of some pages (Seam 1): the pages `refs` name with their sheets'
   * loaded records and scales; a single PDF's is its document. Absent: none.
   */
  viewOf?(refs: readonly PageRef[]): PdfDocument
  /** The cloud document the open PDF is the working copy of, or null (a local PDF). */
  cloudDocumentId(): string | null
  /**
   * The cloud id of the project whose own view the open PDF is (a project's Sheets tab of an
   * organization project), or null; the tools take it as the tab's `documentId` too.
   */
  projectCloudId?(): string | null
  /**
   * Runs `mutate` as one command on the open PDF (previewed on a copy, validated whole, committed
   * as one undo step `Agent: <label>`, autosaved). A tool or session running in the app is ended
   * first as Escape would, or refuses it.
   */
  edit(
    label: string,
    mutate: HistoryMutation<PdfDocument>,
    options?: PdfAgentEditOptions,
  ): PdfAgentEditOutcome
  undo(): PdfAgentEditOutcome
  redo(): PdfAgentEditOutcome
  /**
   * Readies the app for an edit that does not go through `edit` at once (the asynchronous edit
   * tools): what runs in it is ended as Escape would when that is safe (with `dryRun` only named),
   * else the refusal naming it. `edit`, `undo` and `redo` do this themselves.
   */
  endActiveTool(dryRun: boolean): { ok: true; endedTool?: string } | { ok: false; reason: string }
  /** The selected markup ids. */
  selection(): readonly string[]
  /** Replaces the selection; ids the document does not hold are left out. */
  select(ids: readonly string[]): void
  /** The page the active tab shows, or null. */
  activePageId(): string | null
  /** The running drawing tool or session, null when idle. */
  activeTool(): string | null
  /** The name written on new markups (the PDF author, or Guest). */
  author(): string
  /** The text runs of a page, in page millimetres. */
  pageText(pageId: string): Promise<PdfPageText>
  /** The page, or a region of it, as a PNG `width` pixels wide, with its markups by default. */
  renderPage(pageId: string, request: PdfAgentPageRequest): Promise<PdfAgentPagePicture>
  /**
   * The content of page `pageId` (Seam 2): the reader of the file it is drawn from, its index there
   * and the file's key; rejects for an unknown page or when the app lends no reader. A single PDF's
   * pages are its drawn file's, at their own `sourceIndex`.
   */
  contentOf(pageId: string): Promise<PageContent>
  /**
   * `contentOf` by reference: any page the open store resolves (a project's `sf-` documents too).
   * Absent: the open PDF's pages only (`contentOf`).
   */
  contentAt?(ref: PageRef): Promise<PageContent>
  /** Pages, assets, the library and export; null when not lent. */
  services(): PdfAgentServices | null
  /**
   * The active tab's PDF layer overrides (optional content group id → shown), over the file's
   * defaults; undefined: the file's defaults only.
   */
  layerVisibility?(): Readonly<Record<string, boolean>> | undefined
  /**
   * Saves the open PDF now: an edit tool returns only once its change is stored (`definePdfTool`).
   * Absent where the app lends no saving (tests): edits return at once.
   */
  save?(): Promise<PdfAgentSaveOutcome>
  /** Why saving the open PDF is paused (the app's own message), or null while it saves. */
  savePaused?(): string | null
  /**
   * The edge rules of the open PDF's set (Not an edge, Ignore similar, annotation layer names) as
   * Fill area and Detect rooms and walls read them, or null; absent: none.
   */
  edgeRules?(): Promise<SetRegionEdges | null>
  /**
   * The open document's sheet store (the app's, else one over the bindings): the read tools ask it
   * for a page's index in its real document, its real reference and its file
   * (`PdfReadTarget.store`), Auto-setup for its index and capabilities. Absent: none lent.
   */
  store?(): SheetStore
}

/** What the PDF app lends `createPdfAgentHost`; read at call time. */
export interface PdfAgentBindings {
  document(): PdfDocument | null
  /** The open PDF's cloud document id; absent or null: a local PDF. */
  cloudDocumentId?(): string | null
  /** The cloud id of the project the open PDF is the own view of; absent or null: none. */
  projectCloudId?(): string | null
  history(): PdfHistory | null
  /** Why the app takes no edit now (a tool, a session, a text edit), or null. */
  busy(): string | null
  /**
   * Ends what makes the app busy as Escape would, when that is safe: an idle drawing tool or a
   * modify session; with `dryRun` only says what it would end. Absent: an agent edit is refused
   * with `busy`'s reason while the app is busy.
   */
  endActiveTool?(options: { dryRun: boolean }): PdfAgentToolEnd
  activeTool(): string | null
  /** The session's command on the open document (autosaved and redrawn). */
  run(mutate: HistoryMutation<PdfDocument>, options: CommitOptions): PdfCommandResult
  /**
   * The open document's sheet store (`PS-1` step 4): its `query`, `contentOf` and `run` serve the
   * tools. Absent or null: a file store over `document`, `reader` and `run` (tests, the headless
   * runner).
   */
  store?(): SheetStore | null
  undo(): boolean
  redo(): boolean
  selection(): readonly string[]
  select(ids: readonly string[]): void
  activePageId(): string | null
  author(): string
  pageText(pageId: string): Promise<PdfPageText>
  renderPage(pageId: string, request: PdfAgentPageRequest): Promise<PdfAgentPagePicture>
  /** The open document's reader; absent: the readers that need it refuse. */
  reader?(): Promise<PdfReader>
  /** Pages, assets, the library and export (`./services.ts`); absent: those tools refuse. */
  services?(): PdfAgentServices | null
  /** The active tab's PDF layer overrides; absent: the file's defaults. */
  layerVisibility?(): Readonly<Record<string, boolean>> | undefined
  /** Saves the open document now (`PdfSession.saveNow`); absent: edits do not wait. */
  save?(): Promise<PdfAgentSaveOutcome>
  /** Why saving the open document is paused (`PdfSession.savePaused`), or null. */
  savePaused?(): string | null
  /** The edge rules of the open document's set (`PdfAgentHost.edgeRules`); absent: none. */
  edgeRules?(): Promise<SetRegionEdges | null>
}

/** The refusal of a dry run where nothing can preview the edit (no history, no store preview). */
export const PDF_NO_DRY_RUN = 'This PDF cannot preview edits: make the edit without dryRun.'

const outcomeOf = (
  result: PdfCommandResult,
  label: string,
  before: PdfDocument,
): PdfAgentEditOutcome => {
  switch (result.status) {
    case 'committed':
      return {
        ok: true,
        changed: true,
        label,
        document: result.document,
        changes: pdfChangeCounts(before, result.document),
      }
    case 'no-change':
      return { ok: true, changed: false }
    case 'stale':
      return { ok: false, reason: 'The PDF changed. Try again.' }
    case 'rejected':
      return { ok: false, reason: result.errors[0] ?? 'The edit was refused.' }
  }
}

/** The host over `bindings`. */
export function createPdfAgentHost(bindings: PdfAgentBindings): PdfAgentHost {
  const document = (): PdfDocument => {
    const open = bindings.document()
    if (!open) throw new Error('No PDF is open.')
    return open
  }
  /**
   * Whether an edit may run now: the app idle, or what runs in it ended first as Escape would (with
   * `dryRun` left running), else the refusal naming it.
   */
  const clear = (
    dryRun: boolean,
  ): { ok: true; endedTool?: string } | { ok: false; reason: string } => {
    const busy = bindings.busy()
    if (!busy) return { ok: true }
    const end = bindings.endActiveTool?.({ dryRun }) ?? null
    if (!end) return { ok: false, reason: busy }
    if ('refusal' in end) return { ok: false, reason: end.refusal }
    if (!dryRun) {
      const still = bindings.busy()
      if (still) return { ok: false, reason: still }
    }
    return { ok: true, endedTool: end.ended }
  }
  // The reader `reader()` lent, for the own store's `searchText` (one per open document).
  let lent: { document: string; reader: PdfReader } | null = null
  // The own store's `onContent` listeners, told when a reader is lent.
  const readerListeners = new Set<() => void>()
  // Without the app's store: the file store over the bindings (it reads them at call time).
  const own = createFileSheetStore({
    document,
    reader: () => (lent && lent.document === bindings.document()?.documentId ? lent.reader : null),
    onReader: (listener) => {
      readerListeners.add(listener)
      return () => readerListeners.delete(listener)
    },
    run: (mutate, options) => bindings.run(mutate, options ?? {}),
  })
  /** The open document's store: the app's, else the own one. */
  const store = (): SheetStore => bindings.store?.() ?? own
  const query = (documentId?: string): SheetQuery => {
    const open = document()
    if (documentId !== undefined && documentId !== open.documentId)
      throw new Error(`"${documentId}" is not the open PDF.`)
    return store().query
  }
  const lend = async (): Promise<PdfReader> => {
    if (!bindings.reader) throw new Error('The PDF reader is not available here.')
    const id = bindings.document()?.documentId
    const reader = await bindings.reader()
    if (id !== undefined && (lent?.document !== id || lent.reader !== reader)) {
      lent = { document: id, reader }
      for (const listener of [...readerListeners]) listener()
    }
    return reader
  }
  /** Page `ref`'s content through the store (`storePageContent`). */
  const contentAt = (ref: PageRef): Promise<PageContent> => {
    const open = bindings.document()
    return storePageContent(
      store(),
      ref,
      open && {
        documentId: open.documentId,
        contentOf: (pageId) => drawnPageContent(open, pageId, lend),
      },
    )
  }
  const withEnded = (outcome: PdfAgentEditOutcome, endedTool?: string): PdfAgentEditOutcome =>
    outcome.ok && endedTool ? { ...outcome, endedTool } : outcome
  const step = (redo: boolean): PdfAgentEditOutcome => {
    // A tool that cannot be ended refuses first; one that can is ended only when there is a step.
    const check = clear(true)
    if (!check.ok) return check
    // The document's history, else the store's (a project's sheets: one history across sheets).
    const can = () => {
      const history = bindings.history()
      if (history) return redo ? history.canRedo : history.canUndo
      const own = bindings.store?.()
      return own ? (redo ? own.canRedo : own.canUndo) : false
    }
    if (!can())
      return { ok: false, reason: redo ? 'There is nothing to redo.' : 'There is nothing to undo.' }
    const cleared = clear(false)
    if (!cleared.ok) return cleared
    if (!can())
      return { ok: false, reason: redo ? 'There is nothing to redo.' : 'There is nothing to undo.' }
    const history = bindings.history()
    const label = (history ? (redo ? history.redoLabel : history.undoLabel) : null) ?? 'Edit'
    const done = redo ? bindings.redo() : bindings.undo()
    return done
      ? withEnded({ ok: true, changed: true, label }, cleared.endedTool)
      : { ok: false, reason: redo ? 'Redo did not run.' : 'Undo did not run.' }
  }
  const pdfHost: PdfAgentHost = {
    kind: 'pdf',
    // The history's own gate (`DocumentHistory.setViewOnly`): a viewer's cloud PDF.
    // A project's Sheets tab has no session history: its store's gate (a cloud project's Viewer).
    viewOnly: () => bindings.history()?.viewOnly ?? bindings.store?.()?.viewOnly?.() ?? null,
    document,
    query,
    store,
    viewOf: (refs) => store().viewOf(refs),
    cloudDocumentId: () => bindings.cloudDocumentId?.() ?? null,
    projectCloudId: () => bindings.projectCloudId?.() ?? null,
    edit(label, mutate, options = {}) {
      const cleared = clear(!!options.dryRun)
      if (!cleared.ok) return cleared
      const ended = cleared.endedTool
      const before = bindings.document()
      if (!before) return { ok: false, reason: 'No PDF is open.' }
      const stepLabel = pdfAgentStepLabel(label)
      if (options.dryRun) {
        // The document's history, else the store's preview (a project's Sheets tab has no
        // session history: its Undo is the project's, across sheets).
        const history = bindings.history()
        let preview: SheetStorePreview | undefined
        if (history) {
          preview = history.preview(mutate)
          history.cancel()
        } else preview = bindings.store?.()?.preview?.(mutate)
        if (!preview) return { ok: false, reason: PDF_NO_DRY_RUN }
        if (preview.status === 'no-change') return withEnded({ ok: true, changed: false }, ended)
        if (preview.status === 'rejected')
          return { ok: false, reason: preview.errors[0] ?? 'The edit was refused.' }
        return {
          ok: true,
          changed: true,
          label: stepLabel,
          dryRun: true,
          document: preview.candidate,
          // Against the view the candidate was made from (a project's: every loaded sheet).
          changes: pdfChangeCounts(preview.before ?? before, preview.candidate),
          ...(ended ? { endedTool: ended } : {}),
        }
      }
      return withEnded(
        outcomeOf(store().run(mutate, { label: stepLabel }), stepLabel, before),
        ended,
      )
    },
    undo: () => step(false),
    redo: () => step(true),
    endActiveTool: (dryRun) => clear(dryRun),
    selection: () => bindings.selection(),
    select(ids) {
      const markups = new Set(
        query()
          .recordRefs({ ids })
          .map((row) => row.id),
      )
      bindings.select(ids.filter((id) => markups.has(id)))
    },
    activePageId: () => bindings.activePageId(),
    activeTool: () => bindings.activeTool(),
    author: () => bindings.author(),
    pageText: (pageId) => bindings.pageText(pageId),
    renderPage: (pageId, request) => bindings.renderPage(pageId, request),
    // The store's content; a single PDF's, while its reader opens (or without one), through the
    // reader lent on demand. A store that opens its own files (a project's) has no such fallback.
    contentOf: (pageId) => contentAt({ documentId: bindings.document()?.documentId ?? '', pageId }),
    contentAt,
    services: () => bindings.services?.() ?? null,
    layerVisibility: () => bindings.layerVisibility?.(),
    ...(bindings.save && { save: () => bindings.save!() }),
    ...(bindings.savePaused && { savePaused: () => bindings.savePaused?.() ?? null }),
    ...(bindings.edgeRules && {
      edgeRules: async () => (await bindings.edgeRules?.()) ?? null,
    }),
    // DW12: the desktop asks whether a call's document is this one (no PDF open: no).
    names(documentId) {
      try {
        return namesOpenDocument(pdfHost, documentId)
      } catch {
        return false
      }
    },
  }
  return pdfHost
}

/**
 * Whether `documentId` names the project whose own view the PDF on screen is (the agent addresses a
 * project's Sheets tab by the project), by its library id or its cloud id.
 */
export function namesScreenProject(host: PdfAgentHost, documentId: string): boolean {
  const projectId = host.store?.().projectId() ?? null
  if (!projectId) return false
  return documentId === projectId || documentId === (host.projectCloudId?.() ?? null)
}

/**
 * Whether `documentId` names the PDF on screen, by library or cloud id; on a project's Sheets tab
 * also by its tab id, its project's library or cloud id (`namesScreenProject`) or a sheet file it
 * draws from (`storeHolds`). The edit and read tools take the PDF by any of these; the desktop
 * routes a call to the window whose PDF it names (`PdfAgentHost.names`).
 */
export function namesOpenDocument(host: PdfAgentHost, documentId: string): boolean {
  return (
    documentId === host.document().documentId ||
    documentId === host.cloudDocumentId() ||
    namesScreenProject(host, documentId) ||
    storeHolds(host, documentId)
  )
}

/**
 * Whether the open store draws a page from document `documentId`: a Sheets tab's sheet files
 * (`sf-…`, as the read tools name a page's real document) are edited through the tab, those
 * scrolled out of view too (the store's view of the file, `storeFileView`), never an earlier
 * revision's file, which the view does not show.
 */
function storeHolds(host: PdfAgentHost, documentId: string): boolean {
  const store = host.store?.()
  if (!store) return false
  if (host.document().pages.some((page) => store.refOf(page.id)?.documentId === documentId))
    return true
  return storeFileView(store, documentId) !== null
}
