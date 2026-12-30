/**
 * The PDF app's workspace (PDF-1 brief, P1-f, contract first). Tabs are documents: each
 * presentation shows one PDF document and holds its current page, camera, view rotation and PDF
 * layer visibility. The workspace is the app's own, not one document's: the open documents, the
 * pane layout and the active tab, remembered locally (the reducer and preference are `P1-h`'s). It
 * is the shell's `WorkspaceState`, so the shell's layout and selectors work on it unchanged.
 */
import type { WorkspacePresentation, WorkspaceState } from '../../shell/workspace/contracts'
import { TAKEOFF_TILE_KIND, type TakeoffTileTarget } from '../../takeoff/contract/tile'

/**
 * Camera of a page view. `zoom` is a share of the pages' actual size: 1 is 100 %, one page
 * millimetre drawn as one millimetre of the screen (96 CSS px per inch). `pan` is the point at
 * the pane's centre in the page stack's millimetres: the pages stacked top to bottom with the
 * policy gap, each page already turned by the view rotation. Rotate view turns every page in
 * place, as Bluebeam does, and the stack still runs top to bottom on screen; the stack is laid
 * out again for each rotation, so a `pan` belongs to the presentation's current `rotation`.
 */
export interface PdfCamera {
  zoom: number
  pan: { x: number; y: number }
}

/** Clockwise view rotation in degrees (Rotate view); the pages' saved rotation is unchanged. */
export type PdfViewRotation = 0 | 90 | 180 | 270

/**
 * How a tab lays out its pages (plan decision 21, Bluebeam's page display modes): `single` one page
 * at a time, `continuous` every page in one scrolling column, `side-by-side` one spread of two
 * pages at a time, `continuous-side-by-side` the spreads in a scrolling column. In the two paged
 * modes (`single`, `side-by-side`) scrolling past the shown page or spread, or Page Up/Down, moves
 * to the previous or next one; no neighbouring page is drawn.
 */
export type PdfPageMode = 'single' | 'continuous' | 'side-by-side' | 'continuous-side-by-side'

export const PDF_PAGE_MODES: readonly PdfPageMode[] = [
  'single',
  'continuous',
  'side-by-side',
  'continuous-side-by-side',
]

/** The `WorkspaceState.documentId` of the PDF app's workspace, which belongs to no one document. */
export const PDF_WORKSPACE_ID = 'pdf-workspace'

/**
 * What a PDF tab shows: a document's pages, or the Markups List, which shows the document of the
 * followed pages tab (`followedPresentationId`; Markups List as a tile, L3 and L6). There is at
 * most one Markups List tab. The takeoff Summary and the Drawing index follow the pages tab the
 * same way, one tab each.
 */
export type PdfPresentationTarget =
  | { kind: 'document'; documentId: string }
  /**
   * A detail board: a library document of its own, not a PDF, shown on its own canvas
   * (`src/pdf/board/`); the page fields stay unused. It is no pages tab: the followers keep
   * following the last PDF.
   */
  | { kind: 'board'; documentId: string }
  | { kind: 'markups-list' }
  | { kind: 'takeoff-summary' }
  | { kind: 'drawing-index' }
  | { kind: 'estimate-cost' }
  | { kind: 'agent-activity' }
  | { kind: 'takeoff-guide' }
  /** Takeoff in 3D: the followed pages tab's sheet, drawn read-only. */
  | { kind: 'takeoff-3d' }
  /** What changed in <issue>: the issue chosen last, for the session. */
  | { kind: 'issue-impact' }
  /**
   * The Changes tile: a project's drawing changes and the markups to check, every sheet of the
   * followed project tab.
   */
  | { kind: 'project-changes' }
  /**
   * The takeoff workbook: holds its project and tab, follows no pages tab, one per project.
   */
  | TakeoffTileTarget

export const PDF_PRESENTATION_TARGET_KINDS: readonly PdfPresentationTarget['kind'][] = [
  'document',
  'board',
  'markups-list',
  'takeoff-summary',
  'drawing-index',
  'estimate-cost',
  'agent-activity',
  'takeoff-guide',
  'takeoff-3d',
  'issue-impact',
  'project-changes',
  TAKEOFF_TILE_KIND,
]

/**
 * The tabs that follow the pages tab's document (the Markups List, the takeoff Summary and the
 * Drawing index, the Cost tile).
 */
export type PdfFollowerKind =
  | 'markups-list'
  | 'takeoff-summary'
  | 'drawing-index'
  | 'estimate-cost'
  | 'agent-activity'
  | 'takeoff-guide'
  | 'takeoff-3d'
  | 'issue-impact'
  | 'project-changes'
export const PDF_FOLLOWER_KINDS: readonly PdfFollowerKind[] = [
  'markups-list',
  'takeoff-summary',
  'drawing-index',
  'estimate-cost',
  'agent-activity',
  'takeoff-guide',
  'takeoff-3d',
  'issue-impact',
  'project-changes',
]

/**
 * One tab: a PDF document's pages or the Markups List, shown in a pane. Several tabs may show the
 * same document. The Markups List tab keeps the page fields below unused, so moving between kinds
 * needs no other shape.
 */
export interface PdfPresentation extends WorkspacePresentation<PdfCamera> {
  target: PdfPresentationTarget
  /** The page in the middle of the pane; null until the document's pages are known. */
  pageId: string | null
  rotation: PdfViewRotation
  /** The page display mode (decision 21); a `pan` belongs to the current mode's layout. */
  pageMode: PdfPageMode
  /** Side-by-side modes: the first page shown alone as a cover (Bluebeam's Show Cover Page). */
  coverPage: boolean
  /**
   * Visibility of the PDF's optional content groups by group id, per tab; a group left out shows
   * as the PDF's own default (plan decision 12).
   */
  layerVisibility: Record<string, boolean>
  /**
   * Stitch view on this pane, view state only: never in the project, and not restored with the
   * workspace, which takes its `turn` off the rotation instead. Absent: off.
   */
  stitch?: PdfStitchState | null
  /**
   * Show original colors on this pane, view state only: never saved or copied with the tab, so it
   * ends with the pane and never changes `general.pdfAppearance`. Absent: off.
   */
  showOriginalColors?: boolean
  /** The camera of a Takeoff in 3D tile; absent: its starting view. */
  takeoff3dCamera?: { turn: number; tilt: number; roll: number; zoom: number }
  /** The solids' opacity in that tile, 0 to 1; absent: solid. */
  takeoff3dSolidOpacity?: number
  /**
   * The conditions switched off in that tile's Conditions panel, by id, `''` for the row of markups
   * with no condition. Applies while no Color by is chosen. Ids of conditions not on the sheet
   * shown stay and are ignored. Absent: none. Never in the PDF.
   */
  takeoff3dHiddenConditions?: string[]
  /**
   * The Color by values switched off in that panel, by field id, each value by its `categoryKey`,
   * `''` for no value (the same decision's Color by half). Only the chosen field's list applies, and
   * then in place of `takeoff3dHiddenConditions`. Absent: none. Never in the PDF.
   */
  takeoff3dHiddenColorValues?: Record<string, string[]>
}

/** The stitched plan of a pane (`PdfPresentation.stitch`). */
export interface PdfStitchState {
  /** The active member (`StitchMember.key`) and its group; null until a group is read. */
  memberKey: string | null
  groupId: string | null
  /** What Stitch has added to the view rotation for turned sheets, taken back when it goes off. */
  turn: PdfViewRotation
}

export interface PdfWorkspaceState extends WorkspaceState<PdfCamera> {
  /** Always `PDF_WORKSPACE_ID`. */
  documentId: typeof PDF_WORKSPACE_ID
  presentations: Record<string, PdfPresentation>
  /**
   * The pages tab markup editing works in and the Markups List follows: the active tab when it
   * shows pages, else the pages tab last active (L6). Null only with no pages tab open, which the
   * reducer never leaves with a Markups List open.
   */
  followedPresentationId: string | null
}

/** Whether a tab follows the pages tab's document (the Markups List or the Summary). */
export const isFollowerPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean =>
  !!presentation && (PDF_FOLLOWER_KINDS as readonly string[]).includes(presentation.target.kind)

/** Whether a tab shows the Drawing index. */
export const isDrawingIndexPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'drawing-index'

/** Whether a tab shows the Cost tile (`ES-3`). */
export const isEstimateCostPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'estimate-cost'

/** Whether a tab shows the Agent activity tile. */
export const isAgentActivityPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'agent-activity'
/** Whether a tab shows the Guide tile. */
export const isGuidePresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'takeoff-guide'

/** Whether a tab shows the Takeoff in 3D tile. */
export const isTakeoff3dPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'takeoff-3d'

/** Whether a tab shows What changed in <issue>. */
export const isIssueImpactPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'issue-impact'

/** Whether a tab shows the Changes tile. */
export const isProjectChangesPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'project-changes'

/** The workbook tile's target; null for every other tab. */
export const takeoffTileTarget = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): TakeoffTileTarget | null =>
  presentation?.target.kind === TAKEOFF_TILE_KIND ? presentation.target : null

/** Whether a tab shows the takeoff Summary. */
export const isSummaryPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'takeoff-summary'

/** The id of the follower tab of `kind`, or null when it is closed. */
export const followerPresentationId = (
  state: PdfWorkspaceState,
  kind: PdfFollowerKind,
): string | null =>
  Object.values(state.presentations).find((entry) => entry.target.kind === kind)?.id ?? null

/** Whether a tab shows the Markups List rather than a document's pages. */
export const isMarkupsListPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'markups-list'

/** The document whose pages a tab shows; null for the Markups List or a missing tab. */
export const pagesDocumentId = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): string | null =>
  presentation?.target.kind === 'document' ? presentation.target.documentId : null

/** The board a tab shows; null for every other tab. */
export const boardDocumentId = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): string | null => (presentation?.target.kind === 'board' ? presentation.target.documentId : null)

/** Whether a tab shows a detail board. */
export const isBoardPresentation = (
  presentation: Pick<PdfPresentation, 'target'> | null | undefined,
): boolean => presentation?.target.kind === 'board'

/** The boards the workspace has open, in the order of the panes and their tabs, once each. */
export function openBoardIds(state: PdfWorkspaceState): string[] {
  const ids: string[] = []
  for (const tile of state.tiles)
    for (const presentationId of tile.presentationIds) {
      const id = boardDocumentId(state.presentations[presentationId])
      if (id !== null && !ids.includes(id)) ids.push(id)
    }
  return ids
}

/** The Markups List tab's id, or null when the list is closed. */
export const markupsListPresentationId = (state: PdfWorkspaceState): string | null =>
  Object.values(state.presentations).find(isMarkupsListPresentation)?.id ?? null

/** The document ids the workspace has open, in the order of the panes and their tabs, once each. */
export function openPdfDocumentIds(state: PdfWorkspaceState): string[] {
  const ids: string[] = []
  for (const tile of state.tiles)
    for (const presentationId of tile.presentationIds) {
      const documentId = pagesDocumentId(state.presentations[presentationId])
      if (documentId !== null && !ids.includes(documentId)) ids.push(documentId)
    }
  return ids
}

/** The tabs of the workspace an app's close reads: its PDFs and boards, and every tab of any kind. */
export interface PdfOpenTabs {
  documents: readonly string[]
  tabs: number
}

/**
 * What a change of the open tabs means for the route (tile close, TC2). `all-closed`: no tab of any
 * kind is left. `route-tab-closed`: the route's PDF or board closed, no PDF or board is active to
 * follow, and other tabs stay (the takeoff workbook): the app stays, but not on an address that
 * opens the closed tab again. Null for anything else, and for what closed for a project or a
 * workspace left (`leaving`), where the shell is already taking the route elsewhere.
 */
export function pdfTabsClosing(
  before: PdfOpenTabs,
  after: PdfOpenTabs & { active: string | null },
  /** The route's PDF or board, once it has been open as a tab; else null. */
  routeTab: string | null,
  leaving: ReadonlySet<string>,
): 'all-closed' | 'route-tab-closed' | null {
  if (before.tabs > 0 && after.tabs === 0) {
    const left = before.documents.length > 0 && before.documents.every((id) => leaving.has(id))
    return left ? null : 'all-closed'
  }
  if (!routeTab || after.tabs === 0 || after.active !== null) return null
  if (after.documents.includes(routeTab) || leaving.has(routeTab)) return null
  return 'route-tab-closed'
}

/**
 * The document the app works on: the active tab's, or with the Markups List active the followed
 * pages tab's (the document the list shows); null with no tab open.
 */
export function activePdfDocumentId(state: PdfWorkspaceState): string | null {
  return (
    pagesDocumentId(state.presentations[state.activePresentationId]) ??
    pagesDocumentId(
      state.followedPresentationId ? state.presentations[state.followedPresentationId] : null,
    )
  )
}
