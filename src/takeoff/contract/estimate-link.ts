/**
 * The structural answers of the estimate link the Estimator's core writes and the PDF app and the
 * workbook read (`src/shell/estimate-link.ts`, which re-exports them). They sit here since the
 * core may read this folder and not the shell (`estimator-walled-off`).
 */

/** What one bid did with the item and assembly copies its books moved (WB73). */
export interface EstimateBookCopies {
  bidId: string
  name: string
  currency: string
  /**
   * What `moved` did. `taken`: written, the bid closed. `open`: its tab takes them, through its own
   * history. `later`: it may be open and cannot be told, so they are taken when it next reads.
   * `waits`: the bid is Issued and they wait in its Source changes.
   */
  arrives: 'taken' | 'open' | 'later' | 'waits'
  /** The copies that followed, or that wait, by name. */
  moved: readonly string[]
  /** What `moved` does to the bid's total; null: not known, never shown as no effect. */
  delta: number | null
  /** Copies edited in the bid: kept, flagged in Source changes. */
  edited: readonly string[]
  /** Copies saved before they had a base: they stay in Source changes. */
  unbased: readonly string[]
  /** Copies that could not follow, with why: they stay in Source changes. */
  held: readonly { name: string; reason: string }[]
}

/** One work item of one condition in one combination of values, summed. */
export interface EstimateWorkItemCell {
  /** The work item: the same across split lines of one assembly member. */
  itemKey: string
  /** The takeoff condition; null: a pass with none (typed in the bid, a model). */
  scopeId: string | null
  conditionId: string | null
  /** Category set or choice input name → value; null or absent: "(No value)". */
  values: Readonly<Record<string, string | null>>
  quantity: number
  /** Its share of the line's cost. */
  amount: number
}

/** Whose code a work item prices under: a member classed apart from its own assembly (WB45). */
export interface EstimateWorkItemHost {
  /** The code on the class axis it differs by. */
  code: string
  /** The assemblies of the bid's books on that code: where a tab finds it holds the host. */
  assemblyIds: readonly string[]
}

/** A condition whose work on another element's code wants a look (WB45, WB46). */
export interface EstimateHostCheck {
  scopeId: string | null
  conditionId: string | null
  /**
   * `no-host`: a part no Built on holds. `nothing`: no part of the condition has any. `formula`: a
   * row of its assembly checks and came out above 0 on a part (`ROW_CHECK_UNIT`).
   */
  kind: 'no-host' | 'nothing' | 'formula'
  /** The work item, as the member says; `formula`: the row's name. */
  name: string
  unit: string
  /** `no-host`: what no host took. `formula`: the row's value, added over the parts. */
  quantity: number
}

/** A work item of a bid: an assembly member, or an item line with no assembly (WB4). */
export interface EstimateWorkItem {
  key: string
  name: string
  unit: string
  /** The member's item code. */
  code?: string
  /** The assembly and member of the book, by id (WB-T4's note: a table finds it by these). */
  assemblyId?: string
  memberId?: string
  /** Priced under another element's code (WB45); absent on the owner's own. */
  host?: EstimateWorkItemHost
  /** What the bid prices, per condition: what `cells` must add up to (the summary's check). */
  totals: readonly {
    scopeId: string | null
    conditionId: string | null
    quantity: number
    amount: number
  }[]
}

/** A company ratio check on a bid (`BenchmarkResult`). */
export interface EstimateRatioCheck {
  id: string
  name: string
  unit: string
  value?: number
  min?: number
  max?: number
  status: 'ok' | 'low' | 'high' | 'noRange' | 'error'
}

/**
 * One bid's calculated work items by condition and category: the member quantities only a bid can
 * give, since an assembly prices per pass, so no sum of the takeoff makes them. A summed answer of
 * the bid's own result, with no row of the project in it.
 */
export interface EstimateWorkItems {
  bidId: string
  revision: string
  currency: string
  items: readonly EstimateWorkItem[]
  cells: readonly EstimateWorkItemCell[]
  /** The category sets the bid sorts by, in its order: what its cells can be spread over. */
  sets: readonly string[]
  /** The bid's direct cost, which also holds lines reading no takeoff. */
  direct: number
  checks: readonly EstimateRatioCheck[]
  /** WB45, WB46: only on assemblies with members on another element's code. */
  hostChecks?: readonly EstimateHostCheck[]
  /** WB74: how many rows of each condition hold a pass of the bid (`openConditionCount`). */
  conditionReads?: readonly {
    scopeId: string
    conditionId: string
    rows: number
    whole?: true
  }[]
  /** WB74: the conditions left out of the bid. */
  leftOut?: readonly { scopeId: string; conditionId: string }[]
  /** PO26: the books of the project's pricings that are another estimate's (`otherBookIds`). */
  otherBooks?: readonly string[]
}
