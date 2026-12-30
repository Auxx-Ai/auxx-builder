import { describe, expect, it } from 'vitest'
import { markupHistory, testLine, testRectangle, testTextBox } from '../commands/test-fixtures'
import type { PdfMarkup } from '../model/markup'
import { plainLabelBox, plainLabelLook, plainMarkupLabel } from '../markups/render/plain-labels'
import { labelButtonPlace, labelKeepOut, labelKeepOutBoxes, takesLabelButton } from './label-button'
import { labelGripPoint, labelGripTarget } from './label-grip'

const doc = (markups: PdfMarkup[]) => markupHistory(markups).document

describe('the T button (LB25)', () => {
  it('is offered on labelled kinds only, never on locked markups', () => {
    expect(takesLabelButton(testRectangle())).toBe(true)
    expect(takesLabelButton(testLine())).toBe(true)
    expect(takesLabelButton(testTextBox())).toBe(false)
    expect(takesLabelButton({ ...testRectangle(), locked: true } as PdfMarkup)).toBe(false)
  })

  it('stands at the default place of an empty plain label, a text height ahead', () => {
    const line = testLine('l')
    const at = labelButtonPlace(doc([line]), line)!
    const h = plainLabelLook(line).textHeightMm
    // The line runs from (10, 10) to (50, 10): its middle, ahead along it.
    expect(at.x).toBeCloseTo(30 + h)
    expect(at.y).toBeCloseTo(10)
  })

  it('stands past a plain label as drawn, moved with it', () => {
    const markup = {
      ...testRectangle('r'),
      labelText: 'Room',
      labelOffset: { alongMm: 0, acrossMm: 30 },
    } as PdfMarkup
    const document = doc([markup])
    const box = plainLabelBox(plainMarkupLabel(document, markup)!)
    const at = labelButtonPlace(document, markup)!
    expect(at.x).toBeCloseTo(box.center.x + box.halfWidthMm + plainLabelLook(markup).textHeightMm)
    expect(at.y).toBeCloseTo(130)
  })

  it('has no place on a locked markup or a kind without a label', () => {
    const locked = { ...testRectangle('r'), locked: true } as PdfMarkup
    expect(labelButtonPlace(doc([locked]), locked)).toBeNull()
    const box = testTextBox('t')
    expect(labelButtonPlace(doc([box]), box)).toBeNull()
  })

  it('gives what badges stay clear of: the label box and the row of buttons', () => {
    const markup = { ...testRectangle('r'), labelText: 'Room' } as PdfMarkup
    const document = doc([markup])
    const keepOut = labelKeepOut(document, markup)
    const box = plainLabelBox(plainMarkupLabel(document, markup)!)
    expect(keepOut.buttons).toBe(1)
    expect(keepOut.buttonsAt).toEqual(labelButtonPlace(document, markup))
    const [label, buttons] = labelKeepOutBoxes(keepOut, (point) => point)
    expect(label.left).toBeCloseTo(box.center.x - box.halfWidthMm)
    expect(label.right).toBeCloseTo(box.center.x + box.halfWidthMm)
    expect(buttons.left).toBeCloseTo(keepOut.buttonsAt!.x)
    expect(buttons.right - buttons.left).toBe(18)
    expect(buttons.bottom - buttons.top).toBe(18)
  })

  it('keeps badges off the label’s move grip, where it is drawn', () => {
    const markup = { ...testRectangle('r'), labelText: 'Room' } as PdfMarkup
    const document = doc([markup])
    const keepOut = labelKeepOut(document, markup)
    expect(keepOut.gripAt).toEqual(labelGripPoint(labelGripTarget(document, markup)!, [], 1))
    const boxes = labelKeepOutBoxes(keepOut, (point) => point)
    expect(boxes).toHaveLength(3)
    const grip = boxes[2]
    expect(grip.right - grip.left).toBe(10)
    expect(grip.bottom - grip.top).toBe(10)
    expect((grip.left + grip.right) / 2).toBeCloseTo(keepOut.gripAt!.x)
    expect((grip.top + grip.bottom) / 2).toBeCloseTo(keepOut.gripAt!.y)
  })

  it('keeps no grip for an empty label or a locked markup', () => {
    const empty = testRectangle('e')
    expect(labelKeepOut(doc([empty]), empty).gripAt).toBeNull()
    const locked = { ...testRectangle('r'), labelText: 'Room', locked: true } as PdfMarkup
    expect(labelKeepOut(doc([locked]), locked).gripAt).toBeNull()
  })

  it('keeps no button row for a locked markup', () => {
    const markup = { ...testRectangle('r'), labelText: 'Room', locked: true } as PdfMarkup
    expect(labelKeepOut(doc([markup]), markup).buttonsAt).toBeNull()
  })
})
