/**
 * A count's points in the Markups List: a count's row expands into one row per point with its mark,
 * page, zone (the zone holding its center, SC10), its condition's size, its rotation (Rectangular)
 * and its own quantities: Count 1 and, for a sized count, one footprint's area and perimeter and,
 * with a Height, its contact area and volume. Point quantities take no waste (the count's own row
 * and the totals do). The per-point CSV writes the same values, one row per point. An item with
 * values of its own shows them: its Height, inputs, zone columns and quantities are its own.
 */
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMarkupsListColumnId } from '../model/markups-list'
import {
  countFootprintMeasure,
  countFootprintOf,
  countPointMark,
  countPointRotation,
} from '../measure/count-footprint'
import { formatMeasureQuantity } from '../measure/format'
import { countedQuantities, realQuantities } from '../measure/quantities'
import { countItemPieceOf, normalizeCountRotation } from '../model/count-geometry'
import { COLUMN_QUANTITY, type MarkupsListQuantityColumn } from './columns'
import type { MarkupsListEntry } from './entries'

/** The columns a point row fills from the point itself (the others are its count's). */
export const POINT_COLUMNS = [
  'page',
  'mark',
  'size',
  'rotation',
  'height',
  'inputs',
  'count',
  'footprint-area',
  'count-perimeter',
  'contact-area',
  'volume',
] as const satisfies readonly PdfMarkupsListColumnId[]
export type MarkupsListPointColumn = (typeof POINT_COLUMNS)[number]

export const isPointColumn = (id: string): id is MarkupsListPointColumn =>
  (POINT_COLUMNS as readonly string[]).includes(id)

/** One point of a count as the list writes it. */
export interface MarkupsListPoint {
  index: number
  /** `Point 3` (the label cell when its column has no value of the point's). */
  name: string
  /** Each point column's text ('' for none). */
  text: Readonly<Record<MarkupsListPointColumn, string>>
  /** Real quantities of the point (as the entry's `quantities`). */
  quantities: Partial<Record<MarkupsListQuantityColumn, number>>
}

type CountMarkup = Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>

/** Whether a list entry is a count with points (its row expands). */
export const isCountEntry = (
  entry: MarkupsListEntry,
): entry is MarkupsListEntry & { markup: CountMarkup } =>
  isCount(entry.markup) && entry.markup.geometry.points.length > 0

const isCount = (markup: PdfMarkup): markup is CountMarkup => markup.kind === 'measure-count'

/** The points of a count entry, in point order; [] for any other entry. */
export function markupsListPoints(entry: MarkupsListEntry): MarkupsListPoint[] {
  if (!isCountEntry(entry) || !entry.value) return []
  // Each item by its own values: the points of a count with item groups, piece by piece.
  if (entry.pieces) {
    const points = new Array<MarkupsListPoint>(entry.markup.geometry.points.length)
    for (const piece of entry.pieces) {
      const indexes = countItemPieceOf(piece.markup)?.indexes ?? []
      markupsListPoints(piece).forEach((point, at) => {
        points[indexes[at]] = { ...point, index: indexes[at], name: `Point ${indexes[at] + 1}` }
      })
    }
    return points
  }
  const { markup, value, format } = entry
  const type = value.settings.type
  const footprint = countFootprintOf(type)
  const one = countedQuantities(
    realQuantities(
      'measure-count',
      { count: 1 },
      1,
      { ...value.settings.quantities, wastePercent: 0 },
      null,
      countFootprintMeasure(type),
    ),
    value.quantities?.countsAs ?? 'areaAndVolume',
  )
  const quantities: Partial<Record<MarkupsListQuantityColumn, number>> = { count: one.count ?? 1 }
  if (format) {
    if (one.footprintAreaMm2 !== undefined) quantities['footprint-area'] = one.footprintAreaMm2
    if (one.footprintPerimeterMm !== undefined)
      quantities['count-perimeter'] = one.footprintPerimeterMm
    if (one.contactAreaMm2 !== undefined) quantities['contact-area'] = one.contactAreaMm2
    if (one.volumeMm3 !== undefined) quantities.volume = one.volumeMm3
  }
  const quantityText = (column: MarkupsListQuantityColumn) => {
    const number = quantities[column]
    if (number === undefined) return ''
    return column === 'count' || !format
      ? String(number)
      : formatMeasureQuantity(number, COLUMN_QUANTITY[column], format)
  }
  const shared = {
    page: entry.text.page,
    size: entry.text.size,
    height: entry.text.height,
    inputs: entry.text.inputs,
    count: quantityText('count'),
    'footprint-area': quantityText('footprint-area'),
    'count-perimeter': quantityText('count-perimeter'),
    'contact-area': quantityText('contact-area'),
    volume: quantityText('volume'),
  }
  return markup.geometry.points.map((_, index) => ({
    index,
    name: `Point ${index + 1}`,
    text: {
      ...shared,
      mark: countPointMark(markup.geometry, index),
      rotation:
        footprint?.shape === 'rectangular' && format
          ? formatMeasureQuantity(
              normalizeCountRotation(countPointRotation(markup.geometry, index)),
              'angle',
              format,
            )
          : '',
    },
    quantities,
  }))
}
