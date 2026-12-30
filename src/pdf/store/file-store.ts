/**
 * The file store: a single PDF as today, an adapter over the open document, its reader and the
 * session's commit. The view is the document itself (a view of some pages is the whole file),
 * `applyView` is today's commit, every page's content is the one reader, and the project-only
 * capabilities are unavailable.
 *
 * It takes what it reads as functions (the app's `session.get(id)?.document`, its reader and
 * `session.run` bound to the document), so it never imports the app or the session.
 */
import { deleteFieldMutation, editFieldMutation } from '../commands/field-list'
import type { PdfReader } from '../../integrations/pdf'
import type { PageRef } from '../../persistence/page-ref'
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import { refuse } from '../commands/markups'
import { deleteConditionMutation } from '../commands/takeoff'
import { pdfCommandRefusal } from '../inspector/run-command'
import { deleteCustomColumnsMutation, editCustomColumnMutation } from '../list/commands'
import type { PdfDocument, PdfPage } from '../model/document'
import { clonePdfDocument } from '../model/document'
import { currentPageIdOf, earlierVersions, findPdfPage } from '../model/page-versions'
import { validatePdfDocument } from '../model/validation'
import { fileSheetQuery } from './file-query'
import { fileStoreIndexing } from './store-index'
import type {
  CascadeOutcome,
  PageContent,
  PageContentOf,
  PageFile,
  PageRevision,
  ResolvedPage,
  SheetStore,
  SheetStoreCapabilities,
  SheetStoreCascades,
  SheetStoreExportOutcome,
} from './types'
import { PAGE_DOCUMENT_TEXT } from './types'

/** What the file store adapts: the open document, its reader and the session's commit. */
export interface FileSheetStoreInput {
  /** The current committed document (`session.get(id)?.document`); the store lives while it is open. */
  document(): PdfDocument
  /** The document's reader, null until it is open (`readers[id]`). */
  reader(): PdfReader | null
  /**
   * The key `reader()` was opened for (`fileKeyOf` of the document then): the reader of a document
   * whose drawn file just changed (an import's drawing copy, an adopted form) lags its document, and
   * its pages must not be cached under the new file's key. Absent: `fileKeyOf` of the document now.
   */
  fileKey?(): string | null
  /** One command as one undo step (`session.run` bound to the document). */
  run(mutate: HistoryMutation<PdfDocument>, options?: CommitOptions): PdfCommandResult
  /** Undo and Redo of the document's history (`session.undo`/`redo` bound to it); absent: none. */
  undo?(): boolean
  redo?(): boolean
  /** Whether the document's history can undo or redo now. */
  canUndo?(): boolean
  canRedo?(): boolean
  // SG-2
  /** The source file's bytes (`session.fileBytes(id)`); absent: `pageFileOf` gives none. */
  fileBytes?(): Promise<Uint8Array | null>
  // SG-9
  /** Renames the document (`session.rename`): the refusal, or null. Absent: not renamed here. */
  rename?(name: string): string | null
  // SG-20
  /**
   * Calls `listener` when the document's reader arrives or changes (the app's reader opening, the
   * agent host's lent reader); returns the unsubscribe. The store tells its `onContent` listeners
   * then (L11: the search reads the text again). Absent: the reader never changes under the store.
   */
  onReader?(listener: () => void): () => void
}

/** What a single PDF can do that a project cannot (and the reverse). */
export const FILE_STORE_CAPABILITIES: Readonly<SheetStoreCapabilities> = Object.freeze({
  mode: 'file',
  insertPages: true,
  deletePages: true,
  reorderPages: true,
  slipSheet: true,
  forms: true,
  outline: true,
  optionalContent: true,
  headerFooters: true,
  snapshotSourceBytes: true,
  sheets: false,
})

/** The refusal of `applyView` when the document moved on since the view was taken. */
export const STALE_VIEW_MESSAGE = 'The PDF changed. Try again.'

/**
 * The key a file's caches use (tiles, linework, text, snap content): the bytes the reader draws (the
 * drawing copy's, else the source's), marked when the form is owned, whose pages are drawn without
 * widgets: `pdfDrawingKey`, the key the session opens the document's reader for.
 */
export const fileKeyOf = (document: Pick<PdfDocument, 'source' | 'records'>): string =>
  // `pdfDrawingKey` (`import/drawing-copy.ts`), written out so the store does not load pdf-lib.
  `${document.source.drawingAssetId ?? document.source.assetId}${document.records.form ? '#owned-form' : ''}`

/** No page has content (no reader yet). */
export const NO_PAGE_CONTENT: PageContentOf = () => null

/**
 * The content of a single PDF's pages (Seam 2 in the file store): every page of `document`, its
 * earlier versions included, drawn by `reader` at its own `sourceIndex` under `fileKey` (the key the
 * reader was opened for; by default `fileKeyOf` of the document). Null for a page not in the
 * document, and for every page without a reader. Each page's content is one object, so memos keyed
 * on it hold.
 */
export function filePageContentOf(
  document: Pick<PdfDocument, 'source' | 'records' | 'pages' | 'pageVersions'>,
  reader: PdfReader | null,
  fileKey: string = fileKeyOf(document),
): PageContentOf {
  if (!reader) return NO_PAGE_CONTENT
  const contents = new Map<string, PageContent | null>()
  return (pageId) => {
    let content = contents.get(pageId)
    if (content === undefined) {
      const page = findPdfPage(document, pageId)
      content = page ? { reader, sourceIndex: page.sourceIndex, fileKey } : null
      contents.set(pageId, content)
    }
    return content
  }
}

/** The fields of a document `applyView` takes from the edited view (the history stamps the rest). */
const STAMPED = new Set<string>(['revisionId', 'parentRevisionId', 'modifiedAt'])

/** `candidate` made into `after` in place, keeping the fields the commit stamps. */
function becomeView(candidate: PdfDocument, after: PdfDocument): void {
  const next = clonePdfDocument(after) as unknown as Record<string, unknown>
  const target = candidate as unknown as Record<string, unknown>
  for (const key of Object.keys(target)) if (!STAMPED.has(key) && !(key in next)) delete target[key]
  for (const [key, value] of Object.entries(next)) if (!STAMPED.has(key)) target[key] = value
}

/**
 * The eager cascades as one command each through `apply`: the file store's (everywhere at once,
 * one undo step).
 */
export function cascadesOver(
  apply: (mutate: HistoryMutation<PdfDocument>) => CascadeOutcome,
): SheetStoreCascades {
  return {
    deleteCondition: (typeId, withObjects = false) =>
      apply(deleteConditionMutation(typeId, withObjects)),
    editCustomColumn: (columnId, patch) => apply(editCustomColumnMutation(columnId, patch)),
    deleteCustomColumns: (columnIds) => apply(deleteCustomColumnsMutation(columnIds)),
    editField: (fieldId, patch) => apply(editFieldMutation(fieldId, patch)),
    deleteField: (fieldId) => apply(deleteFieldMutation(fieldId)),
  }
}

/**
 * A cascade's outcome as a panel's refusal text: the refusal, else null (done, nothing to change,
 * or running over the sheets that are not loaded: the job shows its own progress).
 */
export const cascadeRefusal = (outcome: CascadeOutcome): string | null =>
  outcome.status === 'refused' ? outcome.message : null

/** The file store over one open PDF. */
export function createFileSheetStore(input: FileSheetStoreInput): SheetStore {
  const run = (mutate: HistoryMutation<PdfDocument>, options?: CommitOptions) =>
    options ? input.run(mutate, options) : input.run(mutate)
  const cascade = (mutate: HistoryMutation<PdfDocument>): CascadeOutcome => {
    const result = run(mutate)
    if (result.status === 'committed') return { status: 'done' }
    if (result.status === 'no-change') return { status: 'no-change' }
    return { status: 'refused', message: pdfCommandRefusal(result) ?? STALE_VIEW_MESSAGE }
  }
  const pageOf = (ref: PageRef): PdfPage | null => {
    const document = input.document()
    if (ref.documentId !== document.documentId) return null
    return findPdfPage(document, ref.pageId) ?? null
  }
  const refOfPage = (pageId: string): PageRef => ({
    documentId: input.document().documentId,
    pageId,
  })

  const cascades = cascadesOver(cascade)

  return {
    mode: 'file',
    capabilities: FILE_STORE_CAPABILITIES,
    // The tab is the PDF itself.
    tab: { ownFile: true, rename: input.rename ? (name) => input.rename!(name) : null },
    get query() {
      return fileSheetQuery(input.document(), input.reader())
    },
    // The whole file whatever is asked: a view of some pages is the document itself.
    viewOf: () => input.document(),
    undo: () => input.undo?.() ?? false,
    redo: () => input.redo?.() ?? false,
    get canUndo() {
      return input.canUndo?.() ?? false
    },
    get canRedo() {
      return input.canRedo?.() ?? false
    },
    applyView: (before, after, options) =>
      run((candidate, base) => {
        if (base.revisionId !== before.revisionId) refuse(STALE_VIEW_MESSAGE)
        becomeView(candidate, after)
      }, options),
    run,
    contentOf(ref): PageContent | null {
      const page = pageOf(ref)
      const reader = input.reader()
      if (!page || !reader) return null
      const fileKey = input.fileKey?.() ?? fileKeyOf(input.document())
      return { reader, sourceIndex: page.sourceIndex, fileKey }
    },
    resolve(ref): ResolvedPage | null {
      const page = pageOf(ref)
      if (!page) return null
      const currentPageId = currentPageIdOf(input.document(), page.id)
      return {
        ref: refOfPage(page.id),
        documentId: ref.documentId,
        pageId: page.id,
        current: currentPageId === page.id,
        currentPageId,
      }
    },
    refOf: (pageId) => (findPdfPage(input.document(), pageId) ? refOfPage(pageId) : null),
    revisionsOf(ref): PageRevision[] {
      const page = pageOf(ref)
      if (!page) return []
      const document = input.document()
      // From the current version of the page back through its earlier versions.
      const currentId = currentPageIdOf(document, page.id)
      const current = currentId ? findPdfPage(document, currentId) : page
      const chain = [current ?? page, ...earlierVersions(document, (current ?? page).id)]
      return chain.reverse().map((version) => ({
        ref: refOfPage(version.id),
        pageId: version.id,
        label: version.label,
        ...(version.issue ? { issue: version.issue } : {}),
        current: !version.supersededBy,
      }))
    },
    cascades,

    // ── SG-1: the drawing index through the store (the PDF's own file) ──
    ...fileStoreIndexing(input.document, pageOf),

    // The source file, every page at its own `sourceIndex`.
    pageFileOf(ref): PageFile | null {
      const page = pageOf(ref)
      const bytes = input.fileBytes
      if (!page || !bytes) return null
      return {
        assetId: input.document().source.assetId,
        sourceIndex: page.sourceIndex,
        bytes: () => bytes(),
      }
    },
    // Told when the reader arrives (`onReader`), so the search and other caches over `contentOf`
    // read again; the app also makes the store again then (`useSheetStores`).
    onContent: (listener) => input.onReader?.(listener) ?? (() => {}),
    // Nothing loads into a single PDF's view, so whatever it gained came from its history.
    createdMarkups: (markupIds) => [...markupIds],
    // A single PDF is no project's own (its project, if any, is the library's answer).
    projectId: () => null,

    // ── SG-13: what a commit would refuse (Auto-setup's partial Apply, L2) ──
    // The whole file is the view: only validation refuses.
    checkView: (_before, after) => validatePdfDocument(after)[0] ?? null,

    // ── SG-14: reads through the store ──
    // A single PDF has no register of its own (a member PDF's is the library's answer).
    register: () => null,

    // ── SG-17: a page as a document of its own file; Export ──
    // The PDF is the page's file: Snapshot cuts from it, and Export writes it as today.
    async pageDocumentOf(ref) {
      if (!pageOf(ref)) return { refusal: PAGE_DOCUMENT_TEXT.page }
      const bytes = await input.fileBytes?.()
      return bytes ? { document: input.document(), bytes } : { refusal: PAGE_DOCUMENT_TEXT.file }
    },
    async exportPdf({ split: _split, writers, ...request }): Promise<SheetStoreExportOutcome> {
      const document = input.document()
      const bytes = await input.fileBytes?.()
      if (!bytes) return { status: 'failed', message: PAGE_DOCUMENT_TEXT.file }
      const outcome = await writers.pdf(document, bytes, request)
      if (outcome.status !== 'done') return outcome
      const file = { name: outcome.fileName, bytes: outcome.bytes }
      return { status: 'done', files: [file], pages: outcome.pages, notes: [] }
    },
    // ── SG-16: edits on sheets not loaded (L9) ──
    // The view holds every page's records: nothing to load, nothing out of reach.
    ensureLoaded: () => Promise.resolve(),
    unloadedReach: () => [],
  }
}
