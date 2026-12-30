/**
 * Where a condition is used: the pages holding its objects, in reading order, and the step from a
 * page to the next of them. Pure. The store's pages are the current ones, so sheets replaced by a
 * newer revision are never listed (CL4).
 */
import type { MarkupRow, SheetQuery } from '../store/types'

/** A page holding objects of a condition. */
export interface ConditionPlace {
  pageId: string
  label: string
  /** Its place in the reading order (`PageRow.index`). */
  index: number
  widthMm: number
  heightMm: number
  /** The condition's objects on the page. */
  markupIds: readonly string[]
}

/** The pages holding objects of `conditionId`, in reading order. */
export const conditionPlaces = (sheets: SheetQuery, conditionId: string): ConditionPlace[] =>
  placesOf(sheets, (row) => row.typeId === conditionId)

/** The pages holding the markups `ids` (a category value's objects), in reading order. */
export function markupPlaces(sheets: SheetQuery, ids: readonly string[]): ConditionPlace[] {
  const wanted = new Set(ids)
  return placesOf(sheets, (row) => wanted.has(row.id))
}

/**
 * The pages holding the zones `ids` (the Zones section), from the zone rows: `markups()` leaves
 * zones out, as the Markups List's rows do.
 */
export function zonePlaces(sheets: SheetQuery, ids: readonly string[]): ConditionPlace[] {
  const wanted = new Set(ids)
  const seen = new Set<string>()
  // A zone giving two fields has a row per field.
  const rows = sheets.zones().filter((row) => {
    if (!wanted.has(row.id) || seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })
  return placesOfRows(sheets, rows)
}

function placesOf(sheets: SheetQuery, holds: (row: MarkupRow) => boolean): ConditionPlace[] {
  return placesOfRows(sheets, sheets.markups().filter(holds))
}

function placesOfRows(
  sheets: SheetQuery,
  rows: readonly { id: string; pageId: string }[],
): ConditionPlace[] {
  const onPage = new Map<string, string[]>()
  for (const row of rows) {
    const ids = onPage.get(row.pageId)
    if (ids) ids.push(row.id)
    else onPage.set(row.pageId, [row.id])
  }
  if (!onPage.size) return []
  return sheets.pages({ ids: [...onPage.keys()] }).flatMap((page) => {
    const markupIds = onPage.get(page.id)
    if (!markupIds) return []
    const { label, index, widthMm, heightMm } = page
    return [{ pageId: page.id, label, index, widthMm, heightMm, markupIds }]
  })
}

/**
 * The place `by` steps from the page at reading order `index`, wrapping at the ends. A page that is
 * not a place steps to the nearest one in that direction; null without places.
 */
export function steppedPlace(
  places: readonly ConditionPlace[],
  index: number,
  by: 1 | -1,
): ConditionPlace | null {
  if (!places.length) return null
  const here = places.findIndex((place) => place.index === index)
  if (here >= 0) return places[(here + by + places.length) % places.length]
  const next =
    by > 0
      ? places.find((place) => place.index > index)
      : places.filter((place) => place.index < index).at(-1)
  return next ?? (by > 0 ? places[0] : places[places.length - 1])
}

/** Where item-by-item stepping stands among `places`' items in order. */
export interface LocatedItem {
  /** Its place among the items. */
  at: number
  /** The item itself was gone to; else its page, so that Next gives the item at `at`. */
  shown: boolean
}

/** The item `by` steps from `from` over `count` items, wrapping; null: the first step. */
export function steppedItem(count: number, from: LocatedItem | null, by: 1 | -1): number {
  if (!from) return by > 0 ? 0 : count - 1
  const next = from.shown || by < 0 ? from.at + by : from.at
  return (next + count) % count
}
