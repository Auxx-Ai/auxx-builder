/**
 * The workbook's tile (delivery brief, "Contracts" 5): a tile tab of the PDF app's project view,
 * opened from the rail's Takeoff section or from Open in workbook. The project tab bar stays one
 * tab per app (R13). `WB-2a` owns everything in this file.
 *
 * The tile holds no data of its own: a view of the project, not a saved document. `WB-2a` adds
 * `TakeoffTileTarget` to `PdfPresentationTarget`, `PDF_PRESENTATION_TARGET_KINDS` and
 * `recoverPresentation` (a browser preference, no schema step), and it is not a `PdfFollowerKind`:
 * it holds its project and does not follow the pages tab. One per project, in a pane of its own,
 * beside a drawing or in a tile window. Its tab reads "Takeoff · <label>" (WB10).
 */

import type { TakeoffRowId } from './row'

/** The rail's section after Sheets, for `PROJECT_RAIL_SECTIONS` (WB18). */
export const TAKEOFF_RAIL_SECTION = 'takeoff'

/** The rail section's and the tab's visible word (WB10; "workbook" stays the plan's word). */
export const TAKEOFF_LABEL = 'Takeoff'

/** The tab kind, as `PdfPresentationTarget['kind']`. */
export const TAKEOFF_TILE_KIND = 'takeoff-workbook'

/** What the workbook shows. `elementId` is `TakeoffElement.id`; `tableId` a saved table's. */
export type TakeoffWorkbookTab =
  | { kind: 'summary' }
  | { kind: 'element'; elementId: string }
  | { kind: 'table'; tableId: string }

/** What the tile shows: the workbook, or a book's Takeoff template, company-wide (WB71). */
export type TakeoffTabRef = TakeoffWorkbookTab | { kind: 'template'; bookId: string }

/** The tile's `PdfPresentation.target`. */
export interface TakeoffTileTarget {
  kind: typeof TAKEOFF_TILE_KIND
  projectId: string
  tab: TakeoffTabRef
}

/**
 * The tile in the project route: a search parameter beside `tabs` on any `/project/:pid/pdf/:id`
 * address, so a reload, Back and a shared link bring it back. No new route and no new document id:
 * the PDF tab beneath stays what it was, `sheets.<pid>` when the project shows none yet. Absent:
 * the tile is not open.
 */
export const PROJECT_TAKEOFF_PARAM = 'takeoff'

export interface ProjectTakeoffRouteState {
  tab: TakeoffTabRef
}

/**
 * `state` as the parameter's text: `summary`, `element.<id>`, `table.<id>` or `template.<bookId>`,
 * the id escaped so the router leaves the value as it is.
 */
export function encodeProjectTakeoff(state: ProjectTakeoffRouteState): string {
  const { tab } = state
  if (tab.kind === 'summary') return 'summary'
  if (tab.kind === 'template') return `template.${encodeURIComponent(tab.bookId)}`
  return tab.kind === 'element'
    ? `element.${encodeURIComponent(tab.elementId)}`
    : `table.${encodeURIComponent(tab.tableId)}`
}

/** The parameter read back; null for anything else. */
export function decodeProjectTakeoff(value: unknown): ProjectTakeoffRouteState | null {
  if (typeof value !== 'string') return null
  if (value === 'summary') return { tab: { kind: 'summary' } }
  const at = value.indexOf('.')
  if (at < 0) return null
  let id: string
  try {
    id = decodeURIComponent(value.slice(at + 1))
  } catch {
    return null
  }
  if (!id) return null
  const kind = value.slice(0, at)
  if (kind === 'element') return { tab: { kind, elementId: id } }
  if (kind === 'template') return { tab: { kind, bookId: id } }
  return kind === 'table' ? { tab: { kind, tableId: id } } : null
}

/**
 * What Open in workbook asks (from the Estimator and the project; TK19), sent beside the navigation
 * as `takeProjectSheetsRequest` is.
 */
export interface OpenInWorkbookRequest {
  projectId: string
  /** The tab, when the sender knows it; it rarely does, since grouping is the template's. */
  tab?: TakeoffTabRef
  /** What the sheet followed: the workbook finds their element when `tab` is absent. */
  conditions?: readonly { scopeId: string; conditionId: string }[]
  /** Rows to select (`takeoffRowId` of the sheet's passes); `WB-2b` selects them. */
  rowIds?: readonly TakeoffRowId[]
  /** The bid it came from: the grid shows this bid's columns. */
  bidId?: string
  /** In a new tile beside the current one; absent: the current pane. */
  beside?: boolean
}

/** The request waiting for each project's PDF app (the newest; a request is taken once). */
const requests = new Map<string, OpenInWorkbookRequest>()
const listeners = new Set<() => void>()
let navigator: ((projectId: string, tab?: TakeoffTabRef) => void) | null = null

/** Sends the request and navigates; false where nothing can open it (the embed). */
export function openInWorkbook(request: OpenInWorkbookRequest): boolean {
  if (!navigator) return false
  requests.set(request.projectId, request)
  for (const listener of [...listeners]) listener()
  navigator(request.projectId, request.tab)
  return true
}

/** The router lends the navigation; returns the unregistration. */
export function registerOpenInWorkbookNavigator(
  navigate: (projectId: string, tab?: TakeoffTabRef) => void,
): () => void {
  navigator = navigate
  return () => {
    if (navigator === navigate) navigator = null
  }
}

/** The request for project `projectId`, once; null when there is none. */
export function takeOpenInWorkbookRequest(projectId: string): OpenInWorkbookRequest | null {
  const request = requests.get(projectId) ?? null
  requests.delete(projectId)
  return request
}

/** Calls `listener` when a request is made (a tile already shown takes it). */
export function onOpenInWorkbookRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
