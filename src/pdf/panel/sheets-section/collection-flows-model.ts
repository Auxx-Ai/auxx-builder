/**
 * What the Collections flows and the row menu decide, without React.
 */
import { countText } from '../count'

/** The sheets a row menu acts on, once each: two revisions of one sheet are that sheet. */
export const collectionTargets = (sheetIds: readonly string[]): readonly string[] => [
  ...new Set(sheetIds),
]

/** A collection's check box in the row menu, for `targets` (SC9). */
export interface CollectionCheck {
  /** Every target is in it: the box is ticked and a click takes them all out. */
  all: boolean
  /** "2 of 3" when some of several targets are in it; else null. */
  note: string | null
}

export function collectionCheck(
  collectionSheetIds: readonly string[],
  targets: readonly string[],
): CollectionCheck {
  const members = new Set(collectionSheetIds)
  const inIt = targets.filter((sheetId) => members.has(sheetId)).length
  const all = targets.length > 0 && inIt === targets.length
  return { all, note: inIt > 0 && !all ? `${inIt} of ${targets.length}` : null }
}

/**
 * What Edit sheets… writes (SC11): the picked sheets, plus the earlier members the picker did not
 * offer. A hidden sheet (HS1, personal) or one no longer in the register has no row to tick, so
 * leaving it out would take it from the collection for everyone.
 */
export function mergedCollectionSheets(
  earlier: readonly string[],
  picked: readonly string[],
  offered: readonly string[],
): string[] {
  const shown = new Set(offered)
  return [...new Set([...picked, ...earlier.filter((sheetId) => !shown.has(sheetId))])]
}

/** The row menu's first entry: from one sheet it needs no count. */
export const newCollectionMenuLabel = (count: number): string =>
  count > 1 ? `New collection from ${count} sheets…` : 'New collection…'

export const newCollectionTitle = (count: number): string =>
  `New collection from ${countText(count, 'sheet', 'sheets')}`

/** The short message after creating from a right-click (SC17). */
export const collectionCreatedMessage = (name: string, count: number): string =>
  `${name.trim()} created · ${countText(count, 'sheet', 'sheets')}`
