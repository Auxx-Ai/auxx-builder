/**
 * Which level the Inspector's Height, Inputs and Categories rows read and write on a count. With
 * items picked (`countItemScope`) they are the items': the rows read the picks by the one order
 * (CI9, item first) and write them through `setCountItemValuesMutation`. With none picked they are
 * the count's own (`countOwnRead`): edits change the count, items keep what they hold, and the
 * section says how many do (`ownValueNote`).
 *
 * Takeoff fields: the Fields rows (`field-rows.ts`) read the picked items as parts (`{ pointIndex
 * }`) through stream A's resolver and write them through `setFieldValueMutation`'s items target, so
 * they need no read-only counts. Height is one of them (M5); the Measurement section has no Height
 * row of its own any more.
 */
import type { PdfCountPointTarget } from '../commands/count-points'
import {
  countGeometry,
  countItemGroupOf,
  countItemPieceOf,
  countItemPieces,
  countPointValues,
  hasCountItemPieces,
} from '../model/count-geometry'
import type { PdfMarkup } from '../model/markup'
import type { PdfCountItemGroup } from '../model/measurement'

type CountMarkup = Extract<PdfMarkup, { kind: 'measure-count' }>

/** The picked items of the one selected count. */
export interface PdfCountItemScope {
  /** What the rows write. */
  target: PdfCountPointTarget
  /**
   * What the rows read: one read-only count per group the picks fall in, holding only the picks,
   * so a zone or a value reads as these items', not as their group's others.
   */
  reads: readonly CountMarkup[]
}

/** The scope of `points` on `markups`; null unless they are valid picks of one selected count. */
export function countItemScope(
  markups: readonly PdfMarkup[],
  points: readonly number[] | null | undefined,
): PdfCountItemScope | null {
  const [markup, ...others] = markups
  if (!markup || others.length || markup.kind !== 'measure-count') return null
  const { geometry } = markup
  const indexes = [...new Set(points ?? [])]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < geometry.points.length)
    .sort((a, b) => a - b)
  if (!indexes.length) return null
  const byGroup = new Map<string, number[]>()
  for (const index of indexes) {
    const id = countItemGroupOf(geometry, index)?.id ?? ''
    const list = byGroup.get(id)
    if (list) list.push(index)
    else byGroup.set(id, [index])
  }
  const pieces = countItemPieces(markup)
  const { rotations, marks } = countPointValues(geometry)
  return {
    target: { markupId: markup.id, indexes },
    reads: [...byGroup].map(([id, items]) => ({
      ...(pieces.find((piece) => (countItemPieceOf(piece)?.groupId ?? '') === id) ?? markup),
      geometry: countGeometry(
        items.map((index) => geometry.points[index]),
        {
          rotations: items.map((index) => rotations[index]),
          marks: items.map((index) => marks[index]),
        },
      ),
    })),
  }
}

/** `markup` as the count alone reads, whatever its items hold; any other markup as it is. */
export function countOwnRead<M extends PdfMarkup>(markup: M): M {
  if (markup.kind !== 'measure-count' || !hasCountItemPieces(markup)) return markup
  const { itemGroupIds: _ids, itemGroups: _groups, ...geometry } = markup.geometry
  return { ...markup, geometry }
}

/** The group `read` (of a `PdfCountItemScope`) reads; null: the count's own values. */
export const scopeGroupOf = (read: PdfMarkup): PdfCountItemGroup | null =>
  countItemPieceOf(read)?.group ?? null

/** How many items of the counts among `markups` hold what `holds` asks. */
export function countItemsHolding(
  markups: readonly PdfMarkup[],
  holds: (group: PdfCountItemGroup, markup: PdfMarkup) => boolean,
): number {
  let total = 0
  for (const markup of markups) {
    if (markup.kind !== 'measure-count') continue
    for (const piece of countItemPieces(markup)) {
      const held = countItemPieceOf(piece)
      if (held?.group && holds(held.group, markup)) total += held.indexes.length
    }
  }
  return total
}

/** "3 items have their own Height"; null for none. */
export function ownValueNote(items: number, name: string): string | null {
  if (!items) return null
  return items === 1 ? `1 item has its own ${name}` : `${items} items have their own ${name}`
}

/** All, some or none of `total` by `own`, as the rows' override marks read. */
export const ownShare = (own: number, total: number): 'all' | 'some' | 'none' =>
  own === 0 ? 'none' : own === total ? 'all' : 'some'
