/**
 * Count points off their shapes: the rule shared with the Drawing index check, the points found
 * over a page's linework, and the Markups List's flag on the count's row and its point rows.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0 } from '../commands/test-fixtures'
import {
  type MarkupsListRow,
  markupsListRowCells,
  markupsListTable,
  OFF_SHAPE_POINT_WARNING,
  offShapeCountWarning,
} from '../list/table'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import { countPointsOffShape, countPointsOffShapeIn } from './count-on-shape'
import { fillIndex, rectangleCorners } from './fill-test-fixtures'
import { fileSheetQuery } from '../store/file-query'

describe('countPointsOffShape (IL-76)', () => {
  it('lists the points off a shape only when some point of the count is on one', () => {
    const on = (p: { x: number }) => p.x < 10
    expect(
      countPointsOffShape(
        [
          { x: 1, y: 0 },
          { x: 20, y: 0 },
          { x: 2, y: 0 },
        ],
        on,
      ),
    ).toEqual([1])
    expect(
      countPointsOffShape(
        [
          { x: 20, y: 0 },
          { x: 30, y: 0 },
        ],
        on,
      ),
    ).toEqual([])
    expect(countPointsOffShape([{ x: 1, y: 0 }], on)).toEqual([])
  })
})

/** Page 1 with one count of three points: two on filled columns, the middle one in empty mat. */
function countDocument(): PdfDocument {
  const document = structuredClone(markupHistory().document)
  const count = createMeasurementMarkup(
    document,
    {
      kind: 'measure-count',
      pageId: 'page-1',
      geometry: {
        points: [
          { x: 20, y: 20 },
          { x: 40, y: 20 },
          { x: 60.5, y: 20 },
        ],
      },
      author: 'Ann',
      at: T0,
    },
    () => 'count',
  )
  document.records.markups = [count]
  document.records.markupsList.groupBy = 'none'
  document.records.markupsList.columns = [
    { id: 'subject', widthPx: null },
    { id: 'count', widthPx: null },
    { id: 'warning', widthPx: null },
  ]
  return document
}

const columns = fillIndex([
  { points: rectangleCorners({ x: 20, y: 20 }, 4, 4) },
  { points: rectangleCorners({ x: 60, y: 20 }, 4, 4) },
  // A stroked outline is no shape.
  { points: rectangleCorners({ x: 40, y: 20 }, 4, 4), filled: false },
])

describe('count points off their shapes over the linework (IL-76)', () => {
  it('finds the point in empty mat, on read pages only', () => {
    const document = countDocument()
    expect(countPointsOffShapeIn(document, () => columns)).toEqual(new Map([['count', [1]]]))
    expect(countPointsOffShapeIn(document, () => null)).toEqual(new Map())
  })

  it('flags the count’s row and the point’s row in the Markups List', () => {
    const document = countDocument()
    const offShape = countPointsOffShapeIn(document, () => columns)
    const table = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['count'],
      offShape,
    })
    const cells = (r: MarkupsListRow) => markupsListRowCells(table, r)
    const row = table.rows.find((r) => r.kind === 'line')!
    expect(cells(row)[0].warning).toBe('Point 2 has no shape under it')
    expect(cells(row)[2].text).toBe('Point 2 has no shape under it')
    const points = table.rows.filter((r) => r.kind === 'child')
    expect(points.map((r) => cells(r)[0].warning)).toEqual([
      undefined,
      OFF_SHAPE_POINT_WARNING,
      undefined,
    ])
    expect(cells(points[1])[2].text).toBe(OFF_SHAPE_POINT_WARNING)
    expect(offShapeCountWarning([1, 4])).toBe('Points 2, 5 have no shape under them')
    // Without the flag nothing is marked.
    const plain = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['count'],
    })
    expect(
      plain.rows.some((r) => Object.values(r.marks ?? {}).some((m) => m.kind === 'warning')),
    ).toBe(false)
  })
})
