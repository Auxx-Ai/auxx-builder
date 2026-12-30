/** Picking on drawn labels: a moved label still selects its markup. */
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import { markupCandidatesAt, markupsByPage } from '../interaction/picking'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { pageToStack, stackPages } from '../view/page-layout'
import { markupHitsAt } from './geometry/hits'
import { drawnLabelBox, markupLabelTest } from './label-pick'

function setup(labelOffset?: PdfMarkup['labelOffset']) {
  const document = structuredClone(markupHistory().document)
  const length = createMeasurementMarkup(
    document,
    {
      kind: 'measure-length',
      pageId: 'page-1',
      geometry: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, offsetMm: 10 },
      author: 'T',
    },
    () => 'len',
  ) as PdfMarkup
  const markup = labelOffset ? ({ ...length, labelOffset } as PdfMarkup) : length
  document.records.markups.push(markup)
  return { document, markup, page: { id: 'page-1', markups: [markup] } }
}

const MOVED = { alongMm: 40, acrossMm: 80 }

describe('markupLabelTest', () => {
  it('picks a markup on its moved label, as a box', () => {
    const { document, markup, page } = setup(MOVED)
    const at = drawnLabelBox(document, markup)?.center
    if (!at) throw new Error('no label')
    expect(markupHitsAt(page, at, 0.25)).toEqual([])
    expect(markupHitsAt(page, at, 0.25, markupLabelTest(document))[0]).toMatchObject({
      itemId: markup.id,
      hit: 'box',
    })
  })

  it('misses beside the label', () => {
    const { document, markup, page } = setup(MOVED)
    const box = drawnLabelBox(document, markup)
    if (!box) throw new Error('no label')
    const beside = { x: box.center.x, y: box.center.y + 3 * box.halfHeightMm + 2 }
    expect(markupHitsAt(page, beside, 0.25, markupLabelTest(document))).toEqual([])
  })

  it('leaves no label to pick with the values hidden', () => {
    const { document, markup, page } = setup(MOVED)
    const at = drawnLabelBox(document, markup)?.center
    if (!at) throw new Error('no label')
    const test = markupLabelTest(document, { hideValues: true })
    expect(markupHitsAt(page, at, 0.25, test)).toEqual([])
  })

  it('skips a hidden layer and keeps one candidate per markup', () => {
    const { document, markup, page } = setup()
    const box = drawnLabelBox(document, markup)
    if (!box) throw new Error('no label')
    const test = markupLabelTest(document)
    // Pressed on the dimension line, where the label also stands.
    const on = { x: box.center.x, y: 10 }
    expect(markupHitsAt(page, on, 1, test)).toHaveLength(1)
    const hidden = { ...page, hiddenLayerIds: new Set([markup.layerId]) }
    expect(markupHitsAt(hidden, box.center, 0.25, test)).toEqual([])
  })

  it('leaves a stacked dimension its line under the label of the one drawn over it', () => {
    const { document, markup: outer } = setup()
    const over = { ...structuredClone(outer), id: 'over' } as PdfMarkup
    if (over.kind !== 'measure-length') throw new Error('no length')
    over.geometry.offsetMm = 4
    document.records.markups.push(over)
    const box = drawnLabelBox(document, over)
    if (!box) throw new Error('no label')
    // Through the top label: the line of the dimension drawn under it.
    const crossing = { x: box.center.x, y: 10 }
    const stack = stackPages(
      [{ id: 'page-1', sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 as const }],
      0,
      undefined,
      10,
    )
    const pick = (at: { x: number; y: number }) =>
      markupCandidatesAt(
        stack,
        { byPage: markupsByPage([outer, over]), onLabel: markupLabelTest(document) },
        pageToStack(stack.slots[0], at),
        0.05,
      )
    const clear = { x: box.center.x, y: box.center.y }
    const list = pick(crossing)
    expect(list[0]?.itemId).toBe(outer.id)
    expect(pick(clear)[0]?.itemId).toBeDefined()
  })

  it('reaches a label moved past the page and its markups', () => {
    const { document, markup } = setup({ alongMm: 40, acrossMm: 400 })
    const at = drawnLabelBox(document, markup)?.center
    if (!at) throw new Error('no label')
    const stack = stackPages(
      [{ id: 'page-1', sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 as const }],
      0,
      undefined,
      10,
    )
    const byPage = markupsByPage([markup])
    const point = pageToStack(stack.slots[0], at)
    const onLabel = markupLabelTest(document)
    expect(markupCandidatesAt(stack, { byPage }, point, 0.25)).toEqual([])
    expect(markupCandidatesAt(stack, { byPage, onLabel }, point, 0.25)[0]?.itemId).toBe(markup.id)
  })
})
