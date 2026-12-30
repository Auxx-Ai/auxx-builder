/**
 * Sheets for the design tools (improvement plan IM-7: `place_underlay`, `render_view { overlay }`):
 * a page of a library PDF as the design side needs it, lent by the PDF read tools' entry
 * (`src/pdf/agent/read-entry.ts`, over the background reader of IM-5), since neither the design
 * tools nor the app may import `src/pdf`. Structural types only, no model types: points are PDF
 * points of the unrotated page from its lower-left corner, Y up, as every PDF read tool gives them
 * (`get_page_text` boxes, `render_page` regions).
 */
import { agentContextPort } from './context'
import type { AgentHostBase } from './types'

/** Two grid names that cross, in either order: `['1', 'A']`. */
export type AgentGridPair = readonly [string, string]

/** A page of a library PDF, ready to draw as an underlay. */
export interface AgentSheetPage {
  documentId: string
  /** The drawn file's name (what an underlay saves as its source). */
  fileName: string
  pageId: string
  /** The page's number in the page order, from 1, and its label (A2.20). */
  number: number
  label: string
  /** The page of the drawn file, from 1 (`PdfPages` and an underlay's `source.page`). */
  filePage: number
  /** The unrotated page box, PDF points. */
  widthPt: number
  heightPt: number
  /** The file page's own `/Rotate`, clockwise: how the drawn image is turned. */
  rotation: 0 | 90 | 180 | 270
  /** The page scale saved on the PDF page (real mm per paper mm), when it has one. */
  scaleRatio?: number
}

/** Where a grid crossing lies on a sheet, with what it was read from. */
export interface AgentSheetCrossing {
  at: AgentGridPair
  /** PDF points of the unrotated page. */
  point: { x: number; y: number }
  /** What the point was read from (bubble labels, lines), for the agent to check. */
  evidence?: unknown
}

/** Where a model record was read from (its `drawingSource`). */
export interface AgentDrawingSourceRef {
  setId?: string
  documentId: string
  pageId: string
  elementId?: string
}

/** A record's drawing as the Inspector and the agent show it. */
export interface AgentDrawingSourceInfo {
  documentId: string
  fileName: string
  pageId: string
  /** The page's label (S2.09) and number from 1 (of the page or, when revised, of its sheet now). */
  label: string
  number: number
  /**
   * "Drawing revised": a slip sheet superseded the page (`currentPageId` is the sheet's page now),
   * or the page is gone from the PDF (no `currentPageId`).
   */
  revised: boolean
  currentPageId?: string
  currentLabel?: string
  /**
   * The document of the sheet's current revision when it is another file (a project's earlier
   * revision followed to the current sheet file); absent: `documentId`.
   */
  currentDocumentId?: string
  /** The element read, as the set's finding names it ("column C3"), when it does. */
  element?: string
}

/**
 * A compare of the model with a linked sheet (`compare_model_to_sheet`): the sheet link by id, or
 * by its PDF page and design level, among the links of the set.
 */
export interface AgentModelCompareRequest {
  setId?: string
  linkId?: string
  documentId?: string
  /** The PDF's page: id, number or sheet number. */
  pageId?: string | number
  designId?: string
  /** The design level, id or name. */
  level?: string
  kinds?: readonly string[]
  toleranceMm?: number
  searchMm?: number
  sizeToleranceMm?: number
  /** Read columns and walls from the sheet's filled shapes too (default true). */
  shapes?: boolean
}

/** What the PDF side lends the design tools. */
export interface AgentSheetSource {
  /**
   * The model compared with a sheet it is linked to: counts per kind, the differences and notes, as
   * `compare_model_to_sheet` returns them, or the refusal. Optional: absent where the PDF side
   * lends no sheet links.
   */
  compareModel?(
    host: AgentHostBase | null,
    request: AgentModelCompareRequest,
  ): Promise<{ comparison: Record<string, unknown> } | { refusal: string }>
  /**
   * Where `source` lies now: the page's label, whether a slip sheet revised it, and the element's
   * name, or the refusal. Optional: absent where the PDF side lends no drawing index.
   */
  describeSource?(
    host: AgentHostBase | null,
    source: AgentDrawingSourceRef,
  ): Promise<AgentDrawingSourceInfo | { refusal: string }>
  /** Page `page` (id, number from 1 or sheet number) of PDF `documentId`, or the refusal. */
  page(
    host: AgentHostBase | null,
    documentId: string,
    page: string | number,
  ): Promise<AgentSheetPage | { refusal: string }>
  /**
   * The bytes of the file page `pageId` of PDF `documentId` is drawn from (a single PDF's drawn
   * file; a project sheet's own file); `AgentSheetPage.filePage` is the page in it.
   */
  fileBytes(host: AgentHostBase | null, documentId: string, pageId: string): Promise<Uint8Array>
  /**
   * Where the crossings `names` lie on page `page` (in drawing `view` of the page, when given), or
   * the refusal: read from the sheet's grid bubbles and lines (`sheetGridCrossings`).
   */
  gridCrossings(
    host: AgentHostBase | null,
    request: {
      documentId: string
      page: string | number
      view?: string
      names: readonly AgentGridPair[]
    },
  ): Promise<{ crossings: AgentSheetCrossing[] } | { refusal: string }>
}

/** Refusal when no PDF read tools are registered (the target has no PDF app). */
export const NO_SHEET_SOURCE = 'Reading PDFs is not available here.'

let current: AgentSheetSource | null = null
const listeners = new Set<() => void>()
const changed = () => {
  for (const listener of [...listeners]) listener()
}

/** Lends the sheet source; returns the unregistration (clears it only while it is still `source`). */
export function registerAgentSheetSource(source: AgentSheetSource): () => void {
  current = source
  changed()
  return () => {
    if (current !== source) return
    current = null
    changed()
  }
}

/** The sheet source: the running call's registry's when it lends one (H3), else the registered one, or null. */
export function agentSheetSource(host?: object | null): AgentSheetSource | null {
  const lent = agentContextPort<AgentSheetSource>('sheets', host)
  return lent === undefined ? current : lent
}

/**
 * Calls `listener` when the sheet source is registered or goes (it loads lazily, after the
 * Inspector may have rendered); returns the unsubscribe.
 */
export function subscribeAgentSheetSource(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
