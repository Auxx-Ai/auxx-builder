/** The props of `PdfApp` (moved out of `pdf-app.tsx`). */
import type { PdfSetHandoff } from '../../../shell/document-handoff'
import type { RenderLeftPanel } from '../ports'

export interface PdfAppProps {
  /** The route's document (`/pdf/$id`): opened in a tab and made active. */
  documentId?: string
  /** Files handed over from the start page or the library (`/pdf/new`, P1-j), opened once. */
  initialFiles?: readonly File[]
  /** A set to show in the Set panel (`/project/$id`); a new object per request. */
  setRequest?: PdfSetHandoff | null
  /** Shows the New PDF dialog (the design app's library New › PDF); a new object per request. */
  newPdfRequest?: object | null
  /**
   * Markups to select once their PDF is the active tab (the Estimator's takeoff sheet); a new
   * object per request.
   */
  markupsRequest?: {
    documentId: string
    markupIds: readonly string[]
    /** The condition shown, selected, in the Pricing table (the Estimator's Issues). */
    conditionId?: string
    /** Families to make from cost book assemblies (the Estimator's Make conditions). */
    families?: readonly {
      bookId: string
      assemblyCode: string
      name?: string
    }[]
  } | null
  /**
   * A sheet to show (the project rail's Files, project routes plan `PRM-10`): page `pageId` of
   * `documentId`, its tab opened or switched to as a followed link shows a place; a new object
   * per request.
   */
  pageRequest?: { sheetId?: string; documentId: string; pageId: string } | null
  /** The active tab's document changed (the route follows it, P1-j). */
  onActiveDocumentChange?: (
    documentId: string | null,
    /** `follow: false`: the route is not to follow (a tab closed as its project was left). */
    options?: { follow: boolean },
  ) => void
  /** The route's detail board (`/board/$id`): opened as a board tab and made active. */
  boardId?: string
  /** A board tab became the active tab (the route follows it to `/board/$id`). */
  onActiveBoardChange?: (boardId: string) => void
  /** It closed into its project, whose route is on the way: no welcome screen in between. */
  closingIntoProject?: boolean
  /**
   * No tab of any kind is left (Close, ⌘W, a tab's ×, Trash; tile close, TC2): the route goes on, in
   * a project to the next app (TC3), else to the empty workspace (TC4).
   */
  onAllClosed?: () => void
  /** A closed PDF's save failed, so its tab came back with its message; the route shows it again. */
  onCloseRefused?: (documentId: string) => void
  /** The route's PDF or board closed and only other tabs stay (TC2): the route names none now. */
  onRouteTabClosed?: () => void
  /** Shows a project's overview (the library's Open on a project with no PDF on this device). */
  onOpenProjectOverview?: (projectId: string) => void
  /**
   * Opens a design of the library in the design app; the library of both kinds is then shown in
   * this app (File › Library, `PdfLibraryDialog`). Absent: File › Library is hidden.
   */
  onOpenDesign?: (designId: string) => void
  /** The library's New Design: the design app's New Design dialog. */
  onNewDesign?: () => void
  /** A design's `.auxx` was picked in Import: the design app opens it (P1-j). */
  onOpenDesignBackup?: (file: File) => void
  /**
   * The app switcher's Design side (PDF editor plan, "App switcher"): the route
   * goes to the last design or the library's Designs; absent: no switch (never framed).
   */
  onSwitchToDesign?: () => void
  /** The app switcher's Estimator side (`ES-1`): the Estimator's welcome screen; absent: not offered. */
  onSwitchToEstimator?: () => void
  /**
   * The library's estimates and cost books (`ES-1`): a stored one (`id`) or the Estimator's New
   * dialog of `kind` (no `id`); absent: they are not listed.
   */
  onOpenEstimatorDocument?: (kind: 'estimate' | 'cost-book' | 'guide', id?: string) => void
  /** MOUNT POINT for `P1-k`: the left panel's sections (Pages, Bookmarks, Layers, search). */
  renderLeftPanel?: RenderLeftPanel
}
