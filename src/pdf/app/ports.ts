/**
 * What the PDF app frame (P1-h) gives the left panel's sections (`P1-k`, `src/pdf/panel`): the
 * frame owns the panel host and its search field; `PdfApp`'s `renderLeftPanel` prop mounts the
 * sections. The session (`src/pdf/session`) and the page view (`src/pdf/view`) are wired directly.
 */
import type { ReactNode } from 'react'
import type { PdfBox, PdfReader } from '../../integrations/pdf'
import type { CompareResultPair } from '../compare/compare-model'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { PagesBrowserStore } from '../panel/pages-browser/pages-browser-store'
import type {
  PageContentOf,
  PageRevision,
  SheetQuery,
  SheetStore,
  SheetStoreCapabilities,
} from '../store/types'
import type { PdfGoToPlacement, PdfPageHighlight } from '../view'
import type { PdfPresentation } from '../workspace/contracts'
import type { ProjectSheetTab } from './project-sheet-tab'

/**
 * One presentation's pages, as the pages browser reads them: made for any presentation by
 * `pagesBrowserSource`, so the left panel and a tile's sheet bar read the same things, and a tile's
 * list is its own, active or not.
 */
export interface PdfPagesSource {
  /** The presentation's document (a Sheets tab's view) and the presentation. */
  document: PdfDocument
  presentation: PdfPresentation
  /** The document's shared reader; null while it opens or when the file is missing. */
  reader: PdfReader | null
  /**
   * Each page's content (its file's reader and page there) from the tab's sheet store (SH7, Seam 2):
   * thumbnails draw through it, so a project tab's sheets (no one reader) draw too. Absent: `reader`
   * at the page's `sourceIndex`.
   */
  contentOf?: PageContentOf
  /** A bookmark passes `top-left`: its destination comes to the pane's upper left. */
  goToPage(pageId: string, pointMm?: { x: number; y: number }, placement?: PdfGoToPlacement): void
  /**
   * One atomic command on the presentation's document (the Markups group of Layers, P2-k):
   * `pdfCommandRefusal(session.run(activeId, mutate))`.
   */
  runCommand?: PdfRunCommand
  /** Insert, copy, paste, duplicate, delete and move pages (the Pages section); absent: none. */
  pages?: PdfPageOperations
  /**
   * A page to show in the Pages section (the page menu's Show in Pages and Rename, PDF context menu
   * plan): the section opens, the page's row is selected and scrolled into view, and with `rename`
   * its label is edited; the section calls `done` once it has taken the request. Beside a hidden
   * section the tile's sheet bar is asked instead.
   */
  revealPage?: { pageId: string; rename?: boolean; done(): void }
  /** The scale commands of the Pages section's row menu; absent: none. */
  scales?: PdfPageScaleOperations
  /**
   * The active takeoff condition: the Pages section marks the pages without its objects (without
   * any condition's for null or absent).
   */
  activeConditionId?: string | null
  /**
   * The tab is a project's sheets: the Pages section is the Sheets section (filters driving the
   * tab's scroll, discipline groups, earlier revisions, intake), and page operations that do not
   * apply to sheet files are hidden. Absent: a PDF's Pages section.
   */
  projectSheets?: ProjectSheetTab
  /**
   * What the tab's store can do: the page operations it cannot do are hidden, and Bookmarks and PDF
   * layers say why they are unavailable. Absent: everything.
   */
  capabilities?: SheetStoreCapabilities
  /** The row selection, rename and takeoff filter per presentation (the app's one store). */
  browserState: PagesBrowserStore
  /** This presentation is the one being read: only then a New mark clears. Absent: it is. */
  reading?: boolean
}

/** MOUNT POINT for `P1-k`: the props the frame gives the left panel's sections. */
export interface PdfLeftPanelProps extends PdfPagesSource {
  /** The panel's search field (pages, bookmarks and text). */
  query: string
  /**
   * The document's whole-set queries (layer uses on every page), from its sheet store (`PS-1` step
   * 4).
   */
  sheets: SheetQuery
  /** Fits a region of a page to the pane (a document outline entry's, AS16); absent: the page. */
  fitRegion?(pageId: string, box: PdfBox): void
  /**
   * Locates a text hit: the view flies to `boxMm` of `pageId` (page mm) and a ring homes in on it;
   * absent: `goToPage` to its centre.
   */
  locateText?(pageId: string, boxMm: PdfBox): void
  setLayerVisibility(groupId: string, visible: boolean): void
  /** Search hits to highlight in the active tab's page view. */
  setHighlights(highlights: readonly PdfPageHighlight[]): void
  /**
   * The tab's locks over markup layers (`pick-locks.ts`): a locked layer's markups are drawn but
   * not selected on the page. Absent: no lock buttons in the Markups section.
   */
  markupLayerLocks?: MarkupLayerLocks
  /** The Compare results section; absent: not shown. */
  compare?: PdfCompareResultsPanel
  /** The Visual Search section, shown beside Search; absent: none. */
  visualSearch?: ReactNode
  /**
   * Shows a markup of the active tab as a Markups List row click does (framed on its page,
   * selected), its sheet's records already loaded: the search's Markups group. Absent: the markup's
   * page is shown.
   */
  goToMarkup?(markupId: string): void
  /**
   * A text hit was chosen: a panel that covers the page closes and the page shows the hit at a size
   * to read. True where it did, so the hits stay marked while the panel is closed.
   */
  onHitChosen?(pageId: string, boxMm: PdfBox): boolean
  /**
   * The active tab's sheet store: the search section reads it (pages or sheets, text, markups).
   * Absent: no search section.
   */
  store?: SheetStore
}

/**
 * The scale commands of a page row (PDF scales across pages): on the selection when the row is
 * selected, else on the row's page. The dialogs open with their page picker on Selected pages,
 * naming these pages.
 */
export interface PdfPageScaleOperations {
  /** Set scale…: the Calibrate dialog without points. */
  setScale(pageIds: readonly string[]): void
  /** Copy scale from…: the Copy scale dialog. */
  copyScaleFrom(pageIds: readonly string[]): void
  /**
   * Copy takeoff to…: the Copy takeoff dialog from the row's page, to the other selected pages when
   * the row is part of a selection; absent: not offered.
   */
  copyTakeoff?(sourcePageId: string, pageIds: readonly string[]): void
  /** Remove scale: the page scales (not the regions), one undo step. */
  removeScale(pageIds: readonly string[]): void
  /** Detect scales…: the Detect scales dialog. */
  detectScales(pageIds: readonly string[]): void
}

/** What the Compare results section shows and does (`src/pdf/panel`). */
export interface PdfCompareResultsPanel {
  /** The last run per page pair, newest first (kept while the app is open, not saved). */
  pairs: readonly CompareResultPair[]
  /** Remove compare results: the run's clouds from every open PDF, one undo step in each. */
  remove(runId: string): void
}

/**
 * The page operations of the Pages section. `index` is where new pages go in the page order. Each
 * resolves to the ids of the pages it added (to select them), or null when nothing was added
 * (refused: the app says why).
 */
export interface PdfPageOperations {
  insertBlank(index: number): Promise<string[] | null>
  insertFromFile(index: number): Promise<string[] | null>
  /**
   * Insert pages from images: `files` (dropped on the Pages section), else picked ones, become
   * pages after the page size dialog; null when cancelled.
   */
  insertFromImages(index: number, files?: readonly File[]): Promise<string[] | null>
  copy(pageIds: readonly string[]): void
  cut(pageIds: readonly string[]): void
  paste(index: number): Promise<string[] | null>
  duplicate(pageIds: readonly string[]): Promise<string[] | null>
  /** Deletes the pages and their markups in one undoable step; false when refused. */
  delete(pageIds: readonly string[]): boolean
  /**
   * Moves the pages together, in document order, to before `beforePageId` (`null`: to the end),
   * in one undoable step; false when refused.
   */
  move(pageIds: readonly string[], beforePageId: string | null): boolean
  /** Opens an earlier version of a page read-only (Versions, slip sheets). */
  openVersion?(pageId: string): void
  /**
   * Every revision of the page, oldest first (the tab's store's `revisionsOf`): a PDF's slip-sheet
   * versions or a register sheet's revisions. Absent: the document's own versions.
   */
  revisionsOf?(pageId: string): PageRevision[]
  /** Compare with previous version: the Compare dialog on the page and its earlier version. */
  comparePreviousVersion?(pageId: string): void
}

export type RenderLeftPanel = (props: PdfLeftPanelProps) => ReactNode

/** The tab's locks over markup layers as the Markups section reads and writes them. */
export interface MarkupLayerLocks {
  isLocked(layerId: string): boolean
  setLocked(layerIds: readonly string[], locked: boolean): void
}
