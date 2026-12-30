/**
 * A row's status and the open count (with WB77's Needs attention): pure. Priced used to mean only
 * that a family had an assembly, so a row could read Priced beside $0.00. Now a row says what the
 * bid chosen above it does with it: In bid, Excluded or Not priced. With no bid it says what a bid
 * would find: Ready or Not priced. A blank size wins over all of those.
 *
 * **Other estimate** (PO26): a row the bid does not hold, priced from a book that is another
 * estimate's scope. The bid answers which books those are (`otherBooks`), by PO10's one rule
 * (`isOtherBook` in `src/estimator/link/auto-bind.ts`, which this folder may not import), so a word
 * cannot say other than auto-binding does. A row the bid does hold reads what it held: Bind to
 * takeoff is the manual way in (CF7).
 *
 * **Open** is the work a person still has: conditions with takeoff where any row reads Not priced or
 * Needs attention. Excluded is a decision, Ready is waiting for a bid and Other estimate is another
 * bid's work, so none is open. It counts conditions, not rows, as the Takeoff panel and Unsorted do
 * (log 12). The count reads no
 * rows, since the reader has no whole-project row list: `TakeoffConditionStanding` and the bid's own
 * reads answer it, by condition. So a blank size each row fills for itself reads well on the rows and
 * stays open in the count until the condition has it.
 *
 * **Reading a bid's way of holding a row.** Auto-bind and the bind dialogs give a row a pass of its
 * own. A pass of a condition source (an older way, and the agent's) reads the whole condition, so no
 * row joins it, yet the bid holds them and auto-bind leaves them be: they read In bid, not open.
 * What a bid does with its copies (WB83) moves prices, never a word.
 */
import type { TakeoffElement, TakeoffRowBids } from './reader'
import type { TakeoffRow, TakeoffRowBid } from './row'

export type TakeoffStatusWord =
  | 'Needs attention'
  | 'In bid'
  | 'Excluded'
  | 'Not priced'
  | 'Other estimate'
  | 'Ready'

/** A condition in a scope, as a key. */
export const conditionKey = (scopeId: string | null, conditionId: string | null) =>
  `${scopeId}\u0000${conditionId}`

/** What a chosen bid does with the rows on hand. */
export interface TakeoffBidStanding {
  rows: ReadonlyMap<string, TakeoffRowBid>
  /** Rows it reads under another split, so they join no `TakeoffRowBid` (`unjoinedRows`). */
  elsewhere?: ReadonlySet<string>
  /** The conditions left out of it, by `conditionKey`: no line says so (`EstimateDocument.leftOut`). */
  leftOut?: ReadonlySet<string>
  /** The conditions it reads whole by `conditionKey`, each with whether it counts them. */
  whole?: ReadonlyMap<string, boolean>
  /** PO26: the books that are another estimate's, whose rows it does not hold (`otherBooks`). */
  otherBooks?: ReadonlySet<string>
}

const sum = (a: number | undefined, b: number | undefined) =>
  a === undefined ? b : b === undefined ? a : a + b

/** One row's reads by two lines of the bid as one: its money added up, in the bid by either. */
const joinedRowBid = (held: TakeoffRowBid, next: TakeoffRowBid): TakeoffRowBid => {
  const { amount: _held, ...first } = held
  const amount = sum(held.amount, next.amount)
  return {
    ...first,
    included: held.included || next.included,
    counted: held.counted || next.counted,
    pendingChange: held.pendingChange || next.pendingChange,
    values: { ...next.values, ...held.values },
    overrides: { ...next.overrides, ...held.overrides },
    memberQuantities: { ...next.memberQuantities, ...held.memberQuantities },
    ...(amount === undefined ? {} : { amount }),
    ...(held.formulas || next.formulas ? { formulas: { ...next.formulas, ...held.formulas } } : {}),
    ...(held.formulaUnits || next.formulaUnits
      ? { formulaUnits: { ...next.formulaUnits, ...held.formulaUnits } }
      : {}),
  }
}

/** The bid's reads by row: a row its work items price on several lines is one entry. */
function rowBidsById(rows: readonly TakeoffRowBid[]): Map<string, TakeoffRowBid> {
  const out = new Map<string, TakeoffRowBid>()
  for (const row of rows) {
    const held = out.get(row.rowId)
    out.set(row.rowId, held ? joinedRowBid(held, row) : row)
  }
  return out
}

/** `side`, one bid's answer for rows, as what the status reads. */
export const bidStanding = (
  side: Pick<
    TakeoffRowBids,
    'rows' | 'unjoinedRows' | 'leftOut' | 'wholeConditions' | 'otherBooks'
  >,
): TakeoffBidStanding => ({
  rows: rowBidsById(side.rows),
  elsewhere: new Set(side.unjoinedRows),
  leftOut: new Set(
    side.leftOut?.map(({ scopeId, conditionId }) => conditionKey(scopeId, conditionId)),
  ),
  whole: new Map(
    side.wholeConditions?.map(({ scopeId, conditionId, included }) => [
      conditionKey(scopeId, conditionId),
      included,
    ]),
  ),
  otherBooks: new Set(side.otherBooks),
})

/** What a bid reads, by condition: enough to count open conditions with no row read. */
export interface TakeoffBidReads {
  /** How many of a condition's rows hold a pass of the bid; `whole`: it reads them all at once. */
  conditionReads?: readonly {
    scopeId: string
    conditionId: string
    rows: number
    whole?: true
  }[]
  leftOut?: readonly { scopeId: string; conditionId: string }[]
  /** PO26: the books that are another estimate's (`TakeoffRowBids.otherBooks`). */
  otherBooks?: readonly string[]
}

/**
 * takeoff-fields.md F4, F5 with WB77: the fields of `row` that ask for work: a required field left
 * blank where the row's family uses it, or a formula default that cannot run (a cycle). Each reads
 * Needs attention, as a blank size does. Empty for a row with no `fields`.
 */
export function rowFieldsNeedingAttention(
  row: Pick<TakeoffRow, 'fields'>,
  required: ReadonlySet<string> = new Set(),
): string[] {
  const out: string[] = []
  for (const [fieldId, cell] of Object.entries(row.fields ?? {})) {
    if (cell.notUsed) continue
    if (cell.error || (required.has(fieldId) && cell.value === null && !cell.parts?.length))
      out.push(fieldId)
  }
  return out
}

/** `row`'s word. `bid`: the chosen bid's side of the rows; null: no bid chosen. */
export function rowStatusWord(row: TakeoffRow, bid: TakeoffBidStanding | null): TakeoffStatusWord {
  if (row.blankSizes?.length || rowFieldsNeedingAttention(row).length) return 'Needs attention'
  if (!bid) return row.priced ? 'Ready' : 'Not priced'
  const own = bid.rows.get(row.id)
  if (own) return own.included && own.role !== 'excluded' ? 'In bid' : 'Excluded'
  if (bid.elsewhere?.has(row.id)) return 'In bid'
  const key = conditionKey(row.source.scope.id, row.condition.id)
  const whole = bid.whole?.get(key)
  if (whole !== undefined) return whole ? 'In bid' : 'Excluded'
  if (bid.leftOut?.has(key)) return 'Excluded'
  return row.bookId !== undefined && bid.otherBooks?.has(row.bookId)
    ? 'Other estimate'
    : 'Not priced'
}

/** The words that ask for work, first what asks most: a condition reads the first of its rows'. */
const ORDER: readonly TakeoffStatusWord[] = [
  'Needs attention',
  'Not priced',
  'In bid',
  'Other estimate',
  'Ready',
  'Excluded',
]

/** A condition's word from its rows' words; null with none. */
export const conditionStatusWord = (
  words: readonly (TakeoffStatusWord | null)[],
): TakeoffStatusWord | null => ORDER.find((word) => words.includes(word)) ?? null

export const isOpenWord = (word: TakeoffStatusWord | null): boolean =>
  word === 'Needs attention' || word === 'Not priced'

/**
 * How many conditions of `element` are open. `bid`: what the chosen bid reads; null: no bid chosen,
 * as in the rail, which has no bid in hand. A condition of another estimate's book is not open
 * however many of its rows the bid holds: those read In bid and the rest Other estimate (PO26).
 */
export function openConditionCount(
  element: Pick<TakeoffElement, 'standing'>,
  bid: TakeoffBidReads | null,
): number {
  const reads = new Map(
    bid?.conditionReads?.map((entry) => [conditionKey(entry.scopeId, entry.conditionId), entry]),
  )
  const leftOut = new Set(
    bid?.leftOut?.map((entry) => conditionKey(entry.scopeId, entry.conditionId)),
  )
  const otherBooks = new Set(bid?.otherBooks)
  return element.standing.filter((entry) => {
    if (entry.blank) return true
    if (!bid) return !entry.priced
    if (entry.bookId !== undefined && otherBooks.has(entry.bookId)) return false
    const key = conditionKey(entry.scopeId, entry.conditionId)
    const read = reads.get(key)
    return !leftOut.has(key) && !read?.whole && (read?.rows ?? 0) < entry.rows
  }).length
}
