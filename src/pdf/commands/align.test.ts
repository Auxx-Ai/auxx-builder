import { describe, expect, it } from 'vitest'
import type { PdfMarkup } from '../model/markup'
import {
  ALIGN_REFUSALS,
  alignAvailability,
  alignMarkupsMutation,
  distributeMarkupsMutation,
} from './align'
import { PdfHistory, runPdfCommand } from './history'
import { LOCKED_MARKUP_MESSAGE, markupExtent } from './markups'
import { markupHistory, testMarkup } from './test-fixtures'

const rect = (id: string, x: number, y: number, w = 10, h = 10, pageId = 'page-1') =>
  testMarkup(
    'rectangle',
    {
      box: { center: { x: x + w / 2, y: y + h / 2 }, widthMm: w, heightMm: h, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    },
    id,
    pageId,
  )

const extentOf = (markups: readonly PdfMarkup[], id: string) =>
  markupExtent(markups.find((m) => m.id === id)!)

describe('align markups', () => {
  it('aligns left, right, top and center on the selection bounds', () => {
    const history = markupHistory([rect('a', 10, 10), rect('b', 40, 30, 20, 5), rect('c', 25, 60)])
    const ids = ['a', 'b', 'c']
    expect(runPdfCommand(history, alignMarkupsMutation(ids, 'left')).status).toBe('committed')
    for (const id of ids) expect(extentOf(history.document.records.markups, id).minX).toBe(10)
    runPdfCommand(history, alignMarkupsMutation(ids, 'top'))
    for (const id of ids) expect(extentOf(history.document.records.markups, id).maxY).toBe(70)
    runPdfCommand(history, alignMarkupsMutation(ids, 'center'))
    const centres = ids.map((id) => {
      const e = extentOf(history.document.records.markups, id)
      return (e.minX + e.maxX) / 2
    })
    expect(new Set(centres).size).toBe(1)
    expect(history.canUndo).toBe(true)
  })

  it('moves a group as one block', () => {
    const document = structuredClone(markupHistory().document)
    document.records.markups = [
      { ...rect('a', 10, 10), groupId: 'g' },
      { ...rect('b', 30, 10), groupId: 'g' },
      rect('c', 50, 40),
    ]
    document.records.groups = [{ id: 'g', pageId: 'page-1', name: 'G', rotationDeg: 0 }]
    const history = new PdfHistory(document)
    // Selecting one member moves its whole group.
    runPdfCommand(history, alignMarkupsMutation(['a', 'c'], 'right'))
    const markups = history.document.records.markups
    expect(extentOf(markups, 'b').maxX).toBe(60)
    expect(extentOf(markups, 'a').minX).toBe(30)
    expect(extentOf(markups, 'c').maxX).toBe(60)
  })

  it('refuses one unit, locked markups and an aligned selection', () => {
    const history = markupHistory([rect('a', 10, 10), { ...rect('b', 30, 10), locked: true }])
    expect(alignAvailability(history.document, ['a']).align.left).toBe(ALIGN_REFUSALS.alignTooFew)
    const locked = runPdfCommand(history, alignMarkupsMutation(['a', 'b'], 'left'))
    expect(locked).toMatchObject({ status: 'rejected', errors: [LOCKED_MARKUP_MESSAGE] })
    expect(alignAvailability(history.document, ['a', 'b']).align.bottom).toBe(ALIGN_REFUSALS.locked)
    const level = markupHistory([rect('a', 10, 10), rect('b', 30, 10)])
    expect(alignAvailability(level.document, ['a', 'b']).align.bottom).toBe(ALIGN_REFUSALS.aligned)
    expect(alignAvailability(level.document, ['a', 'b']).align.left).toBeNull()
  })

  it('acts per page', () => {
    const history = markupHistory([
      rect('a', 10, 10),
      rect('b', 30, 20),
      rect('c', 5, 5, 10, 10, 'page-2'),
      rect('d', 50, 40, 10, 10, 'page-2'),
    ])
    runPdfCommand(history, alignMarkupsMutation(['a', 'b', 'c', 'd'], 'bottom'))
    const markups = history.document.records.markups
    expect(extentOf(markups, 'b').minY).toBe(10)
    expect(extentOf(markups, 'd').minY).toBe(5)
  })
})

describe('distribute markups', () => {
  it('spaces the middle units with equal gaps, the ends kept', () => {
    const history = markupHistory([rect('a', 0, 0, 10), rect('b', 12, 0, 20), rect('c', 90, 0, 10)])
    const result = runPdfCommand(history, distributeMarkupsMutation(['a', 'b', 'c'], 'horizontal'))
    expect(result.status).toBe('committed')
    const markups = history.document.records.markups
    // Span 0..100, sizes 40, gaps (100 - 40) / 2 = 30: b from 40 to 60.
    expect(extentOf(markups, 'a').minX).toBe(0)
    expect(extentOf(markups, 'b').minX).toBe(40)
    expect(extentOf(markups, 'c').minX).toBe(90)
  })

  it('needs three units and refuses an even spacing', () => {
    const history = markupHistory([rect('a', 0, 0), rect('b', 0, 20), rect('c', 0, 40)])
    const reasons = alignAvailability(history.document, ['a', 'b', 'c']).distribute
    expect(reasons.vertical).toBe(ALIGN_REFUSALS.distributed)
    expect(alignAvailability(history.document, ['a', 'b']).distribute.vertical).toBe(
      ALIGN_REFUSALS.distributeTooFew,
    )
  })
})
