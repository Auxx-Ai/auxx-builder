/**
 * The reader (delivery brief, "Contracts" 3, at the `WB-0` checkpoint): how the grid and the rail
 * get a project's rows. There is **no whole-project row list**: reading every row through the
 * quantity port took 10 to 79 s at 24,000 markups, while `get_takeoff` on one condition of 9,000
 * took 22 to 51 ms. So:
 *
 * - `summary` is an aggregate: `query.group`, never `objects`, and never `markupParts` for every
 *   condition. It carries no rows.
 * - `elementRows` loads one element tab's rows on demand, cached by revision. `WB-2b` owns the
 *   cache and the zone scans (`setZonesOnPage`, `zoneNamed`).
 * - `takeoffScopeOf` tells a project's own view from a PDF; the quantity port reads the parts. Both
 *   stay on the PDF side, which lends this reader, so nothing here names them.
 *
 * Bids come apart from rows, because a row exists without one and computing an estimate costs up to
 * a second: `rowBids` is asked per bid, for the rows on hand. Owners: `WB-2b`, but for bids and for
 * `tables`.
 */
import type { TakeoffBidRef, TakeoffRow, TakeoffRowBid, TakeoffRowId, TakeoffScope } from './row'
import type { TakeoffTemplateGroup } from './template'

/**
 * Opaque: equal strings are equal answers. Made from what the answer read: each store's
 * `query.revision`, a closed file's `revisionId`, the project record's revision. Never saved.
 */
export type TakeoffRevision = string

/**
 * Which rows an answer covers. A project query can read the loaded sheets only: `complete` false
 * is shown, never passed off as the whole (`QueryCoverage`, `AgentPartialCoverage`).
 */
export interface TakeoffCoverage {
  complete: boolean
  sheets: number
  covered: number
  /** The sentence to show when not complete. */
  message?: string
}

/** Which rows an element holds: `ObjectFilter`'s words, across every scope of the project. */
export interface TakeoffElementSelector {
  /** Conditions by scope: an element can span project sheets and member PDFs. */
  conditions: readonly { scopeId: string; conditionId: string }[]
}

/** A summed measure (`AgentTakeoffMeasure`'s shape, from `Group.measures`). */
export interface TakeoffMeasureTotal {
  name: string
  quantity: 'length' | 'area' | 'wall-area' | 'volume' | 'count' | 'mass' | 'number'
  value: number | null
  /** A work item's plain `number`: its unit label ("ea"), as a saved table shows it. */
  unit?: string
}

/**
 * An element's id: the top-level group's (`TakeoffTemplateGroup.id`, WB20), so a tab stands with no
 * rows and two trades that share a name stay apart. A project with no template has tabs by family
 * (WB39), and conditions no family has taken on yet are `TAKEOFF_UNSORTED_ELEMENT` (WB22, WB75),
 * which no group's id may equal.
 */
export type TakeoffElementId = TakeoffTemplateGroup['id']

/**
 * Unsorted (WB75): the conditions no family gives anything yet. At the top of the tree, right in a
 * template's tab, or in a family with nothing set on it, not priced yet, of no template. Saved
 * projects keep the tabs they had: a family with anything set has its tab, priced or not.
 */
export const TAKEOFF_UNSORTED_ELEMENT: TakeoffElementId = 'unsorted'

/**
 * WB74: how a condition with takeoff stands, read with no row of it (`openConditionCount`). `blank`:
 * it leaves a required size blank, so its rows read Needs attention unless each fills it itself.
 */
export interface TakeoffConditionStanding {
  scopeId: string
  conditionId: string
  rows: number
  priced: boolean
  blank: boolean
  /** PO26: the book its rows are priced from (`TakeoffRow.bookId`). Absent: none. */
  bookId?: string
}

/**
 * One element: a rail row and a tab. No concrete names: labels come from the company's records. A
 * template's tab stands with no rows (`rowCount` 0: "not started", WB26).
 */
export interface TakeoffElement {
  /** Stable across reloads (the route holds it); a stale one opens the Summary. */
  id: TakeoffElementId
  label: string
  /** Given when `id` is a group's: its book, and the trade the workbook groups by (WB44). */
  template?: { bookId: string; trade?: string }
  selector: TakeoffElementSelector
  /** What `elementRows` would answer for now. */
  revision: TakeoffRevision
  rowCount: number
  /** Its conditions with takeoff, for the open count of the rail, the tab and the status bar. */
  standing: readonly TakeoffConditionStanding[]
  totals: readonly TakeoffMeasureTotal[]
  /**
   * WE36: its work items summed as its rows read them (a hosted row's worked out on its host's
   * tab), apart from `totals`; absent: none. Read before `totals` for a work item.
   */
  workItems?: readonly TakeoffMeasureTotal[]
}

/**
 * The trade headings over `elements` (WB44): each index that starts a trade, with its name. None
 * for one book, whose tabs need no heading, nor for a tab of no trade. The strip and the rail share
 * it, so they cannot disagree.
 */
export function tradeHeadings(
  elements: readonly Pick<TakeoffElement, 'template'>[],
): ReadonlyMap<number, string> {
  const headings = new Map<number, string>()
  if (new Set(elements.flatMap((element) => element.template?.bookId ?? [])).size < 2)
    return headings
  let last: string | undefined
  elements.forEach(({ template }, at) => {
    if (template?.trade && template.bookId !== last) headings.set(at, template.trade)
    last = template?.bookId
  })
  return headings
}

/** The project's takeoff at a glance. Every element the project has, priced or not, begun or not. */
export interface TakeoffSummary {
  projectId: string
  revision: TakeoffRevision
  /** The project's own sheets, if any, and each member PDF. */
  scopes: readonly TakeoffScope[]
  elements: readonly TakeoffElement[]
  /** Saved tables. */
  tables: readonly { id: string; label: string }[]
  /** The project's estimates; empty is a project with no estimate. */
  bids: readonly TakeoffBidRef[]
  coverage: TakeoffCoverage
}

export interface TakeoffElementRowsRequest {
  projectId: string
  elementId: string
  /** The revision held: answers `unchanged` with no read when it still stands. */
  knownRevision?: TakeoffRevision
  /** Leaving the tab cancels the read. */
  signal?: AbortSignal
}

/** One element's rows, by condition then drawing order. */
export type TakeoffElementRows =
  | {
      status: 'rows'
      elementId: string
      revision: TakeoffRevision
      rows: readonly TakeoffRow[]
      coverage: TakeoffCoverage
    }
  | { status: 'unchanged'; elementId: string; revision: TakeoffRevision }

export interface TakeoffRowBidsRequest {
  projectId: string
  bidId: string
  rowIds: readonly TakeoffRowId[]
}

/** One bid's side of some rows. `WB-1` answers through `EstimateLinkSource.takeoffRowBids`. */
export interface TakeoffRowBids {
  bidId: string
  revision: TakeoffRevision
  rows: readonly TakeoffRowBid[]
  /**
   * Passes of those rows' markups that join no row: the bid split the markup by other sets than the
   * condition's Lines by, which split the rows. Shown as a count, never dropped silently.
   */
  unjoinedPasses: number
  /** WB74: the rows of those passes: in the bid, though no `TakeoffRowBid` joins them. */
  unjoinedRows?: readonly TakeoffRowId[]
  /** WB74: conditions left out of this bid, whose rows hold no pass to say so. */
  leftOut?: readonly { scopeId: string; conditionId: string }[]
  /** WB74: conditions it reads whole by a condition source, with whether it counts them. */
  wholeConditions?: readonly { scopeId: string; conditionId: string; included: boolean }[]
  /** PO26: the books of the project's pricings that are another estimate's (`otherBookIds`). */
  otherBooks?: readonly string[]
}

/** An answer, or why there is none (as `AgentQuantitySource`). */
export type TakeoffRead<T> = T | { refusal: string }

/** What the grid and the rail read. Lent by the PDF side (`ports.ts`). */
export interface TakeoffReader {
  summary(projectId: string): Promise<TakeoffRead<TakeoffSummary>>
  elementRows(request: TakeoffElementRowsRequest): Promise<TakeoffRead<TakeoffElementRows>>
  rowBids(request: TakeoffRowBidsRequest): Promise<TakeoffRead<TakeoffRowBids>>
  /** Calls `listener` when an answer may have changed; ask again, with `knownRevision`. */
  subscribe(projectId: string, listener: () => void): () => void
}
