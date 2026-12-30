import type { SetFinding } from '../../persistence/set-findings'
import type { DenseInk } from '../drawing/dense-ink'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { DrawingElement } from './elements'
import type { DocumentIndex } from './index-view'

export type InspectKind =
  | 'column'
  | 'wall'
  | 'slab'
  | 'opening'
  | 'step'
  | 'beam'
  | 'tag'
  | 'text'
  | 'markup'
  | 'record'
  | 'unknown'
export type InspectSource = 'drawn' | 'schedule' | 'callout' | 'model' | 'takeoff' | 'context'
export interface InspectEvidence {
  documentId: string
  pageId: string
  boxMm: PdfBox
  outline?: readonly Point2[]
  entryId?: string
  rowIndex?: number
  recordId?: string
  designId?: string
  label: string
}
export interface InspectValue {
  id: string
  label: string
  value: string
  source: InspectSource
  certainty: 'measured' | 'specified' | 'inferred'
  evidence: InspectEvidence
  warning?: string
  /** Physical measurement; absent for uncalibrated paper readings. */
  numberMm?: number
  /** `numberMm` at the rounding the card writes it; absent: the same. */
  shownMm?: number
  numberMm2?: number
  dimension?: { a: Point2; b: Point2 }
}
export interface InspectRelated {
  id: string
  label: string
  value: string
  current?: boolean
  warning?: string
  evidence?: InspectEvidence
  /** The schedule segment this row is; levels by name and, where known, by order. */
  segment?: { from: string; to: string; fromOrder: number | null; toOrder: number | null }
  /** Where a row read from another drawing is, and what is drawn there. */
  level?: string
  levelOrder?: number | null
  sheet?: string
  drawn?: string
}
export interface InspectTakeoffMark {
  mark: string
  elementKind: string
  /** mm, this level's size: footprint or section sides; empty when the schedule gives none. */
  sides: number[]
  heightMm?: number
  occurrences: { documentId: string; pageId: string; atMm: Point2; scale?: string }[]
}
export interface InspectItem {
  id: string
  kind: InspectKind
  correction?: {
    evidence: InspectEvidence
    field: 'text' | 'thicknessMm'
    label: string
    value: string | number
  }
  scaleRatio?: number
  modelKind?: 'column' | 'wall' | 'slab'
  label: string
  evidence: InspectEvidence
  values: InspectValue[]
  warnings: string[]
  related: InspectRelated[]
  /**
   * The mark this item carries, for a condition of it: its schedule's size in fixed fields (the
   * `values` are the schedule's own headers) and the tags of the mark on the project's pages.
   */
  takeoffMark?: InspectTakeoffMark
  /** Candidates only; never an asserted match. */
  candidateTags?: { id: string; label: string; evidence: InspectEvidence }[]
}
export interface InspectSummary {
  kind: InspectKind
  count: number
  lengthMm?: number
  areaMm2?: number
}
export interface InspectPlace {
  documentId: string
  pageId: string
  sheet: string | null
  view: string | null
  level: string | null
  scale: string | null
  grid: string | null
}
/** A sheet the shapes pass has not read, so its columns and their tags are unknown here. */
export interface InspectUnreadPage {
  documentId: string
  pageId: string
}
/** A mark an untagged column takes from the same grid place on another level. */
export interface InspectAssumedMark {
  mark: string
  /** The tag that gave it, on its own sheet. */
  evidence: InspectEvidence
  /** Where it came from, for the card; never presented as this level's own tag. */
  note: string
}
export interface InspectResult {
  /** Effective scale actually used for this inspection, not merely an indexed label. */
  scale?: {
    ratio: number
    name: string
    source: 'input' | 'calibration' | 'view' | 'scale-text' | 'dimensions'
    detail?: 'region' | 'page' | 'view' | 'sheet'
  }
  place: InspectPlace
  boxMm: PdfBox
  items: InspectItem[]
  summary: InspectSummary[]
  notices: string[]
  /** A list was cut at its limit, so a smaller window reads more. Whole-page limits are notices. */
  truncated: boolean
  /** Sheets to read before the levels of this result's columns can be told. */
  unreadPages?: InspectUnreadPage[]
}
export interface InspectRegionInput {
  documentId: string
  pageId: string
  /** Click uses point; window uses box. All coordinates are unrotated PDF paper mm, Y up. */
  point?: Point2
  box?: PdfBox
  crossing?: boolean
  reachMm?: number
  index?: DocumentIndex | null
  /**
   * The sheet's file is queued or running in the background index: an index missing says it is
   * coming, not that the sheet is not indexed.
   */
  indexing?: boolean
  indexes?: readonly DocumentIndex[]
  elements?: readonly DrawingElement[]
  findings?: readonly SetFinding[]
  linework?: PageLinework | null
  /** 1 per segment of `linework` that is sheet furniture (`furnitureMask`). */
  furniture?: Uint8Array | null
  /** The page's dense ink (`denseInkOf`). */
  denseInk?: readonly DenseInk[]
  runs?: readonly PdfTextRun[]
  realMmPerPaperMm?: number | null
  /** Explicit user refinement when several indexed views overlap. */
  viewId?: string
  levelOrder?: (name: string) => number | null
  /** Adapter-provided items keep building model and markup storage out of the reader. */
  extraItems?: readonly InspectItem[]
  excludedIds?: readonly string[]
  /** Explicit outline/tag refinements; no persisted changes. */
  outline?: readonly Point2[]
  tagId?: string
  /** By item id (`inheritedColumnMarks`): a column read with a mark drawn on another level. */
  assumedMarks?: Readonly<Record<string, InspectAssumedMark>>
  maxItems?: number
  /** Text of a length and an area in the reader's units; millimeters and square meters if absent. */
  formatLength?(mm: number): string
  /** A drawn real length rounded to what the page's print grid supports; absent: as measured. */
  roundDrawnLength?(realMm: number, gridPaperMm: number, ratio: number): number
  formatArea?(mm2: number): string
}
export interface InspectComparison {
  label: string
  left: string | null
  right: string | null
  different: boolean
}
