/**
 * A count condition's quantity by point mark: the Summary's By mark rows ("Mark: D1 42") under a
 * count condition whose points carry marks (`PdfMeasureCountGeometry.marks`, Visual Search's tags,
 * or marks typed by hand). Each object's count is shared out by its points' marks, so the Repeat
 * factor applied to the object carries over and the lines add up to the condition's count. Pure.
 */
import { naturalCollator } from '../../units/collation'
import { countPointValues } from '../model/count-geometry'
import type { TakeoffObjectQuantities } from './quantities'

/** The Summary's label prefix of a By mark row: "Mark: D1". */
export const MARK_ROW_PREFIX = 'Mark: '
/** The By mark line (and Visual Search's totals) of the points without a mark. */
export const NO_MARK_LABEL = 'No tag'

/** One By mark line: a mark ('' for none), its share of the count, the markups holding it. */
export interface CountMarkLine {
  mark: string
  count: number
  markupIds: string[]
}

/** Marks in natural order (D2 before D10), any case; points without a mark last. */
export const compareMarks = (a: string, b: string): number =>
  a === b ? 0 : a === '' ? 1 : b === '' ? -1 : naturalCollator.compare(a, b) || (a < b ? -1 : 1)

/**
 * The count objects' Quantity 1 (Count) by point mark, in mark order, no mark last. Objects that
 * are not counts, or have no points, add nothing. Empty when no point has a mark.
 */
export function countMarkLines(objects: readonly TakeoffObjectQuantities[]): CountMarkLine[] {
  const lines = new Map<string, CountMarkLine>()
  let marked = false
  for (const object of objects) {
    const { markup } = object
    if (markup.kind !== 'measure-count') continue
    const n = markup.geometry.points.length
    const count = object.values[1]
    if (!n || count === undefined) continue
    const byMark = new Map<string, number>()
    for (const mark of countPointValues(markup.geometry).marks) {
      const key = mark.trim()
      if (key) marked = true
      byMark.set(key, (byMark.get(key) ?? 0) + 1)
    }
    for (const [mark, points] of byMark) {
      let line = lines.get(mark)
      if (!line) lines.set(mark, (line = { mark, count: 0, markupIds: [] }))
      line.count += (count * points) / n
      if (!line.markupIds.includes(markup.id)) line.markupIds.push(markup.id)
    }
  }
  if (!marked) return []
  return [...lines.values()].sort((a, b) => compareMarks(a.mark, b.mark))
}
