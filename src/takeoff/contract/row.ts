/**
 * The takeoff row (delivery brief, "Contracts" 1). A row belongs to the project and exists without
 * an estimate: a part of a takeoff markup, or a project hand row. What one bid does with it is a
 * separate `TakeoffRowBid`, joined by row id and bid id.
 *
 * Structural types only: `src/takeoff/contract/` imports nothing of `src`
 * (`takeoff-contract-neutral`), so the PDF app, the Estimator, the shell and `src/ui` all read it
 * without importing each other. Values are what each app keeps, never converted here: lengths,
 * areas and volumes in mm, mm², mm³, as `AgentTakeoffMeasure`. Nothing here is saved.
 *
 * Owners: `WB-2b` fills a `TakeoffRow` (the reader), `WB-1` fills a `TakeoffRowBid`. A comment
 * names another owner where a field has one.
 */

import type { TakeoffFieldCell, TakeoffFieldOrigin, TakeoffFieldValue } from './fields'

/** The same shape as `takeoffScopeOf`: a PDF's library id, or a project's id for its own sheets. */
export interface TakeoffScope {
  id: string
  kind: 'document' | 'project'
}

/**
 * A zone a part lies in, as `AgentMarkupPart.zones` and a pass's `zonePart` name it. With takeoff
 * fields `setId` is the id of the choice field the row was split by, whose zone gave the part its
 * value; a project not yet upgraded still names a category set.
 */
export interface TakeoffZoneRef {
  setId: string
  zoneId: string
}

/** What a row reads. `WB-1` owns `hand`; the markup side reads as today (SH6, WB3). */
export type TakeoffRowSource =
  | {
      kind: 'measured'
      /** Project sheets or a member PDF: which store and which history a write goes to. */
      scope: TakeoffScope
      markupId: string
      /** `AgentMarkupPart.pageId`. */
      pageId: string
      /** The register sheet (a project scope). */
      sheetId?: string
      /** The zones of the sets the part was split by; empty for a whole markup. */
      zones: readonly TakeoffZoneRef[]
      /** A linked item across a seam: every piece's markup, `markupId` the first (`WB-Z-rows`). */
      pieces?: readonly string[]
    }
  | {
      kind: 'hand'
      /** The project hand row's id. */
      handRowId: string
      /** Where its condition lives (WB5: tied to a condition, with no page or geometry). */
      scope: TakeoffScope
    }

/** A row's identity, the same from a part, a pass and a hand row. Compared, never parsed. */
export type TakeoffRowId = `markup:${string}` | `hand:${string}`

/** What a row's id is made of: a `TakeoffRowSource`, or a `Pass.source` read into this shape. */
export type TakeoffRowKey =
  | {
      kind: 'measured'
      scope: Pick<TakeoffScope, 'id'>
      markupId: string
      zones: readonly TakeoffZoneRef[]
    }
  | { kind: 'hand'; handRowId: string }

/**
 * The join of a row and a bid, and the follower tile's way to name a row. This one function is
 * real, not a stub: `WB-1` (from a pass) and `WB-2b` (from a part) must make equal ids without
 * seeing each other. From a pass: `scope.id` is `source.documentId` (the takeoff scope id) and
 * `zones` is `split.zones`, else `[zonePart]`, else none. A part's zone with `zoneId` '' (a value
 * by hand or by default) is no zone, so it does not count.
 */
export function takeoffRowId(key: TakeoffRowKey): TakeoffRowId {
  if (key.kind === 'hand') return `hand:${key.handRowId}`
  const zones = key.zones
    .filter((zone) => zone.zoneId)
    .map((zone) => `${zone.setId}=${zone.zoneId}`)
    .sort()
  return `markup:${key.scope.id}:${key.markupId}${zones.length ? `:${zones.join(',')}` : ''}`
}

/**
 * What a row is, for the agent's tools: `priced` when a work item with Priced by reaches it, else
 * `unpriced` (WE23), `hand` for a project hand row, `extra` for a condition in a family marked Extras
 * or one that belongs to another. One value, `hand` then `extra` first; `TakeoffRow.priced` keeps
 * whether those two are priced. A person reads `row-status.ts`
 * instead, whose words follow the chosen bid (WB74).
 */
export type TakeoffRowStatus = 'priced' | 'unpriced' | 'hand' | 'extra'

/**
 * Where a value comes from, strongest first (the plan's "One order for a value"): `corrected` a
 * project correction, `row` the markup's or hand row's own, `zone`, `category`, `condition` and
 * `family` the defaults (`WB-10` owns the order), `measured` the drawing. `none`: nothing gives
 * one.
 */
export type TakeoffValueOrigin =
  | 'corrected'
  | 'row'
  | 'zone'
  | 'category'
  | 'condition'
  | 'family'
  | 'measured'
  | 'none'

/** A cell's value with its origin, for the formula bar and the override dot. */
export interface TakeoffValue<T> {
  value: T | null
  origin: TakeoffValueOrigin
  /** Why it was corrected; `corrected` only. */
  reason?: string
  /** What the drawing reads under a correction; `corrected` only. */
  measured?: T | null
  /** WB69: the condition's value over one of its family's: the dot, and Reset to family. */
  overFamily?: true
}

/** An input's value: a number (a length in mm), a choice, or yes/no (`AgentInputValue`). */
export type TakeoffInputValue = number | string | boolean

/**
 * One part's value of a field inside a row: a number field never splits rows, so a wall across High
 * bay (6 m) and Office (3 m) is one row with two parts, and the cell reads Mixed.
 */
export interface TakeoffRowFieldPart {
  value: TakeoffFieldValue | null
  origin: TakeoffFieldOrigin | null
  /** Its share of the row's quantity, 0 to 1; absent: not known. */
  share?: number
  /** The zone that gave it, as a person reads it ("Office"); absent: none. */
  zone?: string
}

/**
 * A row's value of one field (stream J): the cell the workbook shows under the field's column, with
 * its origin and override dot (`origin` `hand` or `item`), and what Reset would show (one level
 * down).
 */
export interface TakeoffRowField extends TakeoffFieldCell {
  /** F5: the value one level down, what Reset shows. Absent: none below. */
  below?: { value: TakeoffFieldValue | null; origin: TakeoffFieldOrigin | null }
  /** F7: the choice that brought it ("From High bay (zone)"), by field name and choice. */
  broughtBy?: { field: string; choice: string }
  /** `zone`: the zone's label ("Podium · Pour 3"), for the origin's words. */
  zone?: string
  /** F4: a formula default's text (Reset goes back to it). */
  formula?: string
  /** F6: the row's parts when they differ (two or more): the cell reads Mixed. Absent: one value. */
  parts?: readonly TakeoffRowFieldPart[]
  /** U5: the field does not reach the row's family: its value counts for nothing. */
  notUsed?: true
  /** F4: the formula could not run (a cycle names its fields); `value` is null. */
  error?: string
}

/** A takeoff row: project data only, the same for every bid. */
export interface TakeoffRow {
  id: TakeoffRowId
  projectId: string
  source: TakeoffRowSource
  /** As lists show it: "S-201 · Deck 2", a hand row's note. */
  label: string
  condition: {
    id: string
    name: string
    /** `AgentTakeoffConditionInfo.kind`. */
    kind: string
    color?: string
  }
  /**
   * The condition this row belongs to, on whose line it prices; its rows read under that condition.
   * Absent: none.
   */
  hostCondition?: { id: string; name: string }
  /**
   * Its condition belongs to a condition that is gone (`keepHostReferences` keeps the reference):
   * it reads on no line and gets none of its own, so it gives no work item a quantity
   * (`takeoffWorkItemRows`). Absent: its host is there, or it has none.
   */
  hostGone?: true
  /**
   * The top family, the tab's owner, by its label; on Unsorted the folder it sits in (WB75).
   * Absent: none. `WB-10`: Extras read under it.
   */
  family?: { id: string; name: string }
  status: TakeoffRowStatus
  /**
   * A work item with Priced by reaches it (its condition's families, a hosted row its host's; WE23,
   * `pricedByWorkItems`); true or false whatever `status` says.
   */
  priced: boolean
  /**
   * PO26: the book that prices it: the book of the first work item with Priced by reaching its
   * condition, or, for a row that belongs to a condition (WB51), its host's. Absent: none. Compared
   * with a bid's `otherBooks`, never read for a price.
   */
  bookId?: string
  /** Category set id → value name, null: "(No value)". */
  categories: Readonly<Record<string, TakeoffValue<string>>>
  /** TK28: sets, by id, limited to other families: the row has none, and its cell is shut. */
  setsNotUsed?: readonly string[]
  /** Measure name → value (`AgentTakeoffMeasure.name`, sizes among them). `WB-1`: corrections. */
  measures: Readonly<Record<string, TakeoffValue<number>>>
  /** Condition input field id → value. `WB-1`: a hand row's own. */
  inputs: Readonly<Record<string, TakeoffValue<TakeoffInputValue>>>
  /**
   * takeoff-fields.md F20 (stream J): the row's value of every field that reaches its family, by
   * the project's field id, measures left to `measures`. Replaces `categories` and `inputs` once
   * the upgrade has run (stream B); absent from a project not upgraded, and from older sources.
   */
  fields?: Readonly<Record<string, TakeoffRowField>>
  /** F18: the row's Repeat factor (×N), already in its measures; absent: 1. */
  repeat?: number
  /**
   * WB77: the sizes it has no value of, so the row reads Needs attention and has no volume. Absent:
   * none. `fieldId`: an input a row's own value would fill; none: its condition's footprint.
   */
  blankSizes?: readonly { name: string; fieldId?: string }[]
  /** WB80: what its condition's name reads for those sizes, not counted until confirmed. */
  nameSizes?: { text: string; sizes: readonly { name: string; mm: number }[] }
  /** The markup's alignment onto its sheet's revision failed; still shown. */
  unconfirmed?: true
  /**
   * Why the row takes no edits for as long as it is shown (a member with no library copy). The
   * reader's early word; the write port checks again, since the rest can change at any moment.
   */
  readOnly?: { code: 'no-library-copy' | 'bid-owned' | 'condition-line'; message: string }
}

/** A bid of the project, as the grid's bid picker lists it. Filled by `WB-1`. */
export interface TakeoffBidRef {
  /** The estimate's library id. */
  id: string
  name: string
  /** TK20: Live takes takeoff changes, Frozen queues them in Source changes. */
  state: 'live' | 'frozen'
  currency: string
}

/** The estimate's `CategoryRole` (a test keeps the two equal). */
export type TakeoffBidRole = 'base' | 'option' | 'deduct' | 'exercise' | 'excluded'

/** A value typed for this bid only (`Pass.overrides`, WB1's exception). */
export interface TakeoffBidOverride {
  value: number
  reason?: string
  at: string
  by?: string
}

/**
 * What one bid does with one row: the pass that reads it, joined by `rowId` and `bidId`. A row with
 * no pass in the bid has none, and that is not an error. All fields are `WB-1`'s.
 */
export interface TakeoffRowBid {
  rowId: TakeoffRowId
  /** `TakeoffBidRef.id`. */
  bidId: string
  lineId: string
  passId: string
  role: TakeoffBidRole
  /** Include for this bid (`!Pass.excluded`). */
  included: boolean
  /** Priced in the bid: included, and its line counts. */
  counted: boolean
  /** What the bid prices with, by variable id (`passBidValues`; Frozen: the accepted values). */
  values: Readonly<Record<string, number>>
  /** By variable id. */
  overrides: Readonly<Record<string, TakeoffBidOverride>>
  /** A takeoff change waits in Source changes (Frozen). */
  pendingChange: boolean
  /** Member id → this row's quantity (`LineResult.byPass`); empty until computed. */
  memberQuantities: Readonly<Record<string, number>>
  /**
   * What this row prices at in the bid: each counted item's cost per unit × this row's quantity of
   * it, as the work items share a line out. Absent: nothing computed for it yet.
   */
  amount?: number
  /**
   * What the assembly's Formulas give on this row and what they read, by lower-case name
   * (`LineResult.formulaValues`): the calculator columns and the numbers in the formula bar.
   * Absent: its assembly has no list, or nothing computed yet.
   */
  formulas?: Readonly<Record<string, number | string | boolean>>
  /** The unit of what `formulas` holds, by the same name, where it has one: `10 ft - 8 in`. */
  formulaUnits?: Readonly<Record<string, string>>
}
