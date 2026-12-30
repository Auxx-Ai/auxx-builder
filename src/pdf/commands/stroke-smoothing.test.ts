/**
 * The Smoothing of selected pen and highlighter strokes: one undo step for every markup,
 * re-smoothed from the points as drawn (never cumulative), other kinds left, locked strokes
 * refused, the value or Mixed for the sliders; the drawn points follow a Move.
 */
import { describe, expect, it } from 'vitest'
import { INK_MM_PER_PIXEL, smoothInk } from '../markups/geometry/ink'
import { roundMarkupCoordinate } from '../model/markup'
import { PdfHistory, runPdfCommand } from './history'
import { transformMarkupsMutation } from './markups'
import {
  SMOOTHING_NOTHING,
  setStrokeSmoothingMutation,
  strokeSmoothingState,
} from './stroke-smoothing'
import { markupHistory, testMarkup, testRectangle } from './test-fixtures'

const stroke = Array.from({ length: 60 }, (_, i) => ({ x: 10 + i * 0.4, y: 20 + (i % 3) * 0.3 }))
const onGrid = (points: { x: number; y: number }[]) =>
  points.map((p) => ({ x: roundMarkupCoordinate(p.x), y: roundMarkupCoordinate(p.y) }))

function history() {
  const locked = testMarkup('pen', { strokes: [stroke] }, 'locked')
  locked.locked = true
  return new PdfHistory(
    structuredClone(
      markupHistory([
        testMarkup('pen', { strokes: [stroke] }, 'p1'),
        testMarkup('highlighter', { strokes: [stroke] }, 'h1'),
        testRectangle('r1'),
        locked,
      ]).document,
    ),
  )
}
const ink = (h: PdfHistory, id: string) => {
  const markup = h.document.records.markups.find((m) => m.id === id)!
  if (markup.kind !== 'pen' && markup.kind !== 'highlighter') throw new Error('no stroke')
  return markup.geometry
}

describe('setStrokeSmoothingMutation', () => {
  it('smooths every pen and highlighter in one undo step, from the points as drawn', () => {
    const h = history()
    const before = structuredClone(h.document.records)
    expect(runPdfCommand(h, setStrokeSmoothingMutation(['p1', 'h1', 'r1'], 90)).status).toBe(
      'committed',
    )
    for (const id of ['p1', 'h1']) {
      expect(ink(h, id).drawn).toEqual({
        strokes: [onGrid(stroke)],
        straight: [[]],
        smoothing: 90,
        mmPerPixel: INK_MM_PER_PIXEL,
      })
      expect(ink(h, id).strokes[0]).toEqual(onGrid(smoothInk(stroke, 90, INK_MM_PER_PIXEL)))
    }
    expect(h.document.records.markups[2]).toEqual(before.markups[2])
    // Never cumulative: 20 after 90 is 20 from the points as drawn.
    runPdfCommand(h, setStrokeSmoothingMutation(['p1'], 20))
    expect(ink(h, 'p1').strokes[0]).toEqual(onGrid(smoothInk(stroke, 20, INK_MM_PER_PIXEL)))
    h.undo()
    h.undo()
    expect(h.document.records).toEqual(before)
  })

  it('refuses without strokes and with a locked one', () => {
    const h = history()
    expect(runPdfCommand(h, setStrokeSmoothingMutation(['r1'], 50))).toMatchObject({
      status: 'rejected',
      errors: [SMOOTHING_NOTHING],
    })
    expect(runPdfCommand(h, setStrokeSmoothingMutation(['p1', 'locked'], 50)).status).toBe(
      'rejected',
    )
  })

  it('answers the value or Mixed', () => {
    const h = history()
    const markups = () => h.document.records.markups
    expect(strokeSmoothingState(markups())).toEqual({ value: 0, mixed: false })
    runPdfCommand(h, setStrokeSmoothingMutation(['p1'], 40))
    expect(strokeSmoothingState(markups())).toEqual({ value: undefined, mixed: true })
    expect(strokeSmoothingState(markups().filter((m) => m.id === 'p1'))).toEqual({
      value: 40,
      mixed: false,
    })
    expect(strokeSmoothingState(markups().filter((m) => m.id === 'r1'))).toBeNull()
  })

  it('re-smooths a moved stroke where it now is', () => {
    const h = history()
    runPdfCommand(h, setStrokeSmoothingMutation(['p1'], 60))
    runPdfCommand(h, transformMarkupsMutation(['p1'], { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 5 }))
    expect(ink(h, 'p1').drawn!.strokes[0][0]).toEqual({ x: 60, y: 25 })
    runPdfCommand(h, setStrokeSmoothingMutation(['p1'], 61))
    expect(ink(h, 'p1').strokes[0][0]).toEqual({ x: 60, y: 25 })
  })
})
