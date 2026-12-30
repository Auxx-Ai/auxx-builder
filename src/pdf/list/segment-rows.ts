/**
 * A Linear's value sets in the Markups List (decision 6): a Linear whose segments hold values of
 * their own expands into one row per set, as a count's row expands into its points
 * (`point-rows.ts`); non-adjacent segments with equal values share one row. A set's row reads its
 * piece: its segments' length, Wall area, Plan area (the Area column of a band) and Volume, with
 * and without waste, its Height, inputs, field columns, Factor and custom columns. The Linear's own
 * row reads Varies where the sets differ (`measurementValueColumns`) and alone goes into totals.
 * The per-point CSV writes the same rows, the Linear's other columns filled in.
 */
import { countItemPieceOf, countItemPieces } from '../model/count-geometry'
import type { PdfMarkupsListColumnId } from '../model/markups-list'
import { segmentsName } from '../takeoff/count-item-texts'
import type { MarkupsListEntry } from './entries'

/** The built-in columns a set's row fills from its set (the others are its Linear's). */
export const SEGMENT_COLUMNS = [
  'page',
  'height',
  'inputs',
  'length',
  'area',
  'volume',
  'wall-area',
  'length-waste',
  'area-waste',
  'volume-waste',
  'wall-area-waste',
] as const satisfies readonly PdfMarkupsListColumnId[]
export type MarkupsListSegmentColumn = (typeof SEGMENT_COLUMNS)[number]

export const isSegmentColumn = (id: string): id is MarkupsListSegmentColumn =>
  (SEGMENT_COLUMNS as readonly string[]).includes(id)

/** One value set of a Linear as the list writes it. */
export interface MarkupsListSegmentGroup {
  /** The set's id; '' for the segments on the Linear's own values. */
  groupId: string
  /** Its segments, by the index of the vertex each starts from (ascending). */
  indexes: readonly number[]
  /** "Segment 2", "Segments 1, 3". */
  name: string
  /** The piece's entry: what the row's cells read. */
  entry: MarkupsListEntry
}

/** Whether a list entry is a Linear whose segments hold values (its row expands into sets). */
export const isSegmentEntry = (entry: MarkupsListEntry): boolean =>
  entry.markup.kind === 'measure-polylength' && !!entry.pieces?.length

/**
 * The value sets of a Linear entry, in its pieces' order (the segments on the Linear's own values
 * first); [] for any other entry. A piece names its segments (`countItemPieceOf`); a piece that lost
 * that (an entry read across a worker) takes them from the record's pieces in the same order.
 */
export function markupsListSegmentGroups(entry: MarkupsListEntry): MarkupsListSegmentGroup[] {
  if (!isSegmentEntry(entry) || !entry.pieces) return []
  const fromRecord = countItemPieces(entry.markup)
  return entry.pieces.map((piece, at) => {
    const of = countItemPieceOf(piece.markup) ?? countItemPieceOf(fromRecord[at])
    const indexes = of?.indexes ?? []
    return { groupId: of?.groupId ?? '', indexes, name: segmentsName(indexes), entry: piece }
  })
}
