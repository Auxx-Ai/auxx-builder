/**
 * What the pages browser reads of one presentation: the left panel and every tile's sheet bar take
 * it from here, so the two cannot drift. Pure; `PdfApp` hands in its stores and commands.
 *
 * A presentation's **own**, active or not: its document's view, reader, page contents, store
 * capabilities and project tab, so the list, its thumbnails, its current sheet and its filter are
 * the tile's; `goToPage` in that tile's pane; commands run on its document (`runCommand`, `pages`).
 * The **active** tab's only, which a press in a bar reaches by activating the tile first: the scale
 * dialogs (`scales`, except Remove scale), the takeoff condition (none on a tile of another
 * document) and a page reveal.
 */
import type { PageContentOf, SheetStoreCapabilities } from '../store/types'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { PagesBrowserStore } from '../panel/pages-browser/pages-browser-store'
import type { PdfPresentation } from '../workspace/contracts'
import { pagesDocumentId } from '../workspace/contracts'
import type { PdfPageOperations, PdfPageScaleOperations, PdfPagesSource } from './ports'
import type { ProjectSheetTab } from './project-sheet-tab'

export interface PagesBrowserSourceDeps {
  presentation(presentationId: string): PdfPresentation | null | undefined
  /** The tab markup editing works in (`followedPresentationId`) and its document. */
  activePresentationId: string | null
  activeDocumentId: string | null
  /** The document's view; null while it opens. */
  viewOf(documentId: string): PdfDocument | null
  reader(documentId: string): PdfPagesSource['reader']
  contentOf(documentId: string): PageContentOf
  runFor(documentId: string): PdfRunCommand
  pageOperations(documentId: string): PdfPageOperations | undefined
  scales(documentId: string): PdfPageScaleOperations
  /** `goToPage` in the presentation's own pane. */
  goToPageIn(presentationId: string): PdfPagesSource['goToPage']
  projectTab(documentId: string): ProjectSheetTab | null
  capabilities(documentId: string): SheetStoreCapabilities | null | undefined
  /** The active tab's takeoff condition. */
  activeConditionId: string | null
  /** The page menu's Show in Pages or Rename, waiting for the active tab's list. */
  pageReveal: PdfPagesSource['revealPage'] | null
  browserState: PagesBrowserStore
}

/** The source of `presentationId`; null for a tab without pages, or until its document opens. */
export function pagesBrowserSource(
  deps: PagesBrowserSourceDeps,
  presentationId: string,
): PdfPagesSource | null {
  const presentation = deps.presentation(presentationId)
  const documentId = pagesDocumentId(presentation)
  const document = documentId ? deps.viewOf(documentId) : null
  if (!presentation || !documentId || !document) return null
  const reading = presentationId === deps.activePresentationId
  const projectSheets = deps.projectTab(documentId)
  const capabilities = deps.capabilities(documentId)
  return {
    document,
    presentation,
    reader: deps.reader(documentId),
    contentOf: deps.contentOf(documentId),
    goToPage: deps.goToPageIn(presentationId),
    runCommand: deps.runFor(documentId),
    pages: deps.pageOperations(documentId),
    scales: deps.scales(documentId),
    // A condition is of its document: another document's pages would all read as without it.
    activeConditionId: documentId === deps.activeDocumentId ? deps.activeConditionId : null,
    ...(reading && deps.pageReveal ? { revealPage: deps.pageReveal } : {}),
    // A project's sheets: Pages is the Sheets section (SR15).
    ...(projectSheets ? { projectSheets } : {}),
    // What the store can do: page operations, Bookmarks, PDF layers.
    ...(capabilities ? { capabilities } : {}),
    browserState: deps.browserState,
    reading,
  }
}
