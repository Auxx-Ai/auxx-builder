/** The text grip's target and drag. */
import { describe, expect, it } from 'vitest'
import { markupHistory, testRectangle, testTextBox, testZone } from '../commands/test-fixtures'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { inMeasurementLabelBox } from '../markups/render/measurements'
import { screenToStack, stackToPageMm } from '../view/page-layout'
import {
  draggedLabelOffset,
  labelCentreOnClient,
  labelGripHome,
  labelGripPoint,
  labelGripTarget,
  takesLabelGrip,
} from './label-grip'

function setup() {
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
  document.records.markups.push(length)
  return { document, length }
}

describe('labelGripTarget', () => {
  it('moves a dimension label by exactly as much as the grip, from the grip’s new place', () => {
    const { document, length } = setup()
    const target = labelGripTarget(document, length)
    if (!target) throw new Error('no target')
    expect(target.anchor).toEqual({ x: 50, y: 10 })
    expect(target.box.center.y).toBeGreaterThan(10)
    const grip = labelGripPoint(target, [], 0.1)
    const offset = draggedLabelOffset(target, grip, { x: grip.x + 20, y: grip.y + 15 }, 0.1)
    expect(offset?.alongMm).toBeCloseTo(20)
    expect(offset?.acrossMm).toBeCloseTo(15)
  })

  it('does not jump at the press: at the grip the label is home, or where it was moved to', () => {
    const { document, length } = setup()
    const target = labelGripTarget(document, length)!
    const grip = labelGripPoint(target, [], 0.1)
    expect(draggedLabelOffset(target, grip, grip, 0.1)).toBeUndefined()
    const moved = { ...length, labelOffset: { alongMm: 30, acrossMm: 40 } } as PdfMarkup
    const movedTarget = labelGripTarget(document, moved)!
    const movedGrip = labelGripPoint(movedTarget, [], 0.1)
    expect(draggedLabelOffset(movedTarget, movedGrip, movedGrip, 0.1)).toEqual({
      alongMm: expect.closeTo(30),
      acrossMm: expect.closeTo(40),
    })
    // The grip goes with the label.
    expect(movedGrip.x - grip.x).toBeCloseTo(30)
    expect(movedGrip.y - grip.y).toBeCloseTo(40)
  })

  it('snaps home near the default place', () => {
    const { document, length } = setup()
    const target = labelGripTarget(document, length)
    if (!target) throw new Error('no target')
    const grip = labelGripPoint(target, [], 0.01)
    expect(draggedLabelOffset(target, grip, { x: grip.x + 0.5, y: grip.y }, 0.01)).toBeUndefined()
  })
})

describe('where the grip stands', () => {
  const box = { center: { x: 100, y: 50 }, halfWidthMm: 20, halfHeightMm: 3, rotationRad: 0 }
  const target = { box, textHeightMm: 5, place: null as never, anchor: { x: 100, y: 50 } }

  it('stands a text height before the label’s start, at its middle, off the text', () => {
    expect(labelGripHome(target)).toEqual({ x: 75, y: 50 })
    expect(labelGripPoint(target, [], 0.1)).toEqual({ x: 75, y: 50 })
    expect(inMeasurementLabelBox(box, labelGripPoint(target, [], 0.1), 5 * 0.1)).toBe(false)
  })

  it('turns with the label', () => {
    const at = labelGripHome({ ...target, box: { ...box, rotationRad: Math.PI / 2 } })
    expect(at.x).toBeCloseTo(100)
    expect(at.y).toBeCloseTo(25)
  })

  it('has a place beside an empty box', () => {
    const empty = { ...box, halfWidthMm: 0, halfHeightMm: 0 }
    expect(labelGripHome({ ...target, box: empty })).toEqual({ x: 95, y: 50 })
  })

  it('takes real labels’ boxes: a dimension’s home is clear of its text', () => {
    const { document, length } = setup()
    const real = labelGripTarget(document, length)!
    const home = labelGripPoint(real, [], 0.01)
    expect(home.y).toBeCloseTo(real.box.center.y)
    expect(home.x).toBeCloseTo(real.box.center.x - real.box.halfWidthMm - real.textHeightMm)
  })

  it('stays home when the dimension’s own grips are far enough on screen', () => {
    expect(labelGripPoint(target, [{ x: 74, y: 50 }], 0.01)).toEqual({ x: 75, y: 50 })
  })

  it('is pushed straight away from a grip beside it, when that is clear of the text', () => {
    // 1 mm per pixel: the other grip stands 3 px above the home.
    const at = labelGripPoint(target, [{ x: 75, y: 53 }], 1)
    expect(at.x).toBeCloseTo(75)
    expect(at.y).toBeCloseTo(53 - 12)
  })

  it('is not pushed onto the text by a grip farther out than the label’s start', () => {
    // Straight away from (72, 50) is (84, 50), on the box (80 to 120) grown by the grip's half.
    const at = labelGripPoint(target, [{ x: 72, y: 50 }], 1)
    expect(inMeasurementLabelBox(box, at, 5)).toBe(false)
    expect(at).toEqual({ x: 60, y: 50 })
  })

  it('goes up off a grip exactly under it, and past a second grip there', () => {
    const under = labelGripPoint(target, [{ x: 75, y: 50 }], 1)
    expect(under.x).toBeCloseTo(75)
    expect(under.y).toBeCloseTo(62)
    const second = labelGripPoint(
      target,
      [
        { x: 75, y: 50 },
        { x: 75, y: 62 },
      ],
      1,
    )
    expect(second).toEqual({ x: 63, y: 50 })
  })

  it('clears a dimension’s real line grip when zoomed out, and never stands on the text', () => {
    const { document, length } = setup()
    const real = labelGripTarget(document, length)!
    const home = labelGripHome(real)
    // A grip right beside the home at 1 mm per pixel.
    const other = { x: home.x + 2, y: home.y }
    const at = labelGripPoint(real, [other], 1)
    expect(Math.hypot(at.x - other.x, at.y - other.y)).toBeCloseTo(12)
    expect(inMeasurementLabelBox(real.box, at, 5)).toBe(false)
  })

  it('sends a double-click on the grip to the label’s middle on the client', () => {
    const slot = {
      left: 10,
      top: 400,
      rotation: 0,
      pageSize: { widthMm: 300, heightMm: 400 },
    } as never
    const view = { camera: { pan: { x: 40, y: 60 }, zoom: 1.5 }, size: { width: 800, height: 600 } }
    const rect = { left: 33, top: 44 }
    const { clientX, clientY } = labelCentreOnClient({ box }, slot, view, rect)
    const stack = screenToStack(view.camera, view.size, {
      x: clientX - rect.left,
      y: clientY - rect.top,
    })
    const page = stackToPageMm(slot, stack)
    expect(page.x).toBeCloseTo(box.center.x)
    expect(page.y).toBeCloseTo(box.center.y)
  })
})

describe('which markups take the grip', () => {
  it('takes measurements, zones and the plain kinds of LB8, not text boxes', () => {
    const { length } = setup()
    expect(takesLabelGrip(length)).toBe(true)
    expect(takesLabelGrip(testZone({ setId: 's', name: 'Z', outline: [] }))).toBe(true)
    expect(takesLabelGrip(testRectangle())).toBe(true)
    expect(takesLabelGrip(testTextBox())).toBe(false)
  })
})

describe('plain markup text grips (LB8, LB18)', () => {
  it('stands before a plain label and drags it, snapping home', () => {
    const markup = { ...testRectangle('r'), labelText: 'Room' } as PdfMarkup
    const document = markupHistory([markup]).document
    const target = labelGripTarget(document, markup)!
    expect(target.anchor).toEqual({ x: 100, y: 100 })
    const grip = labelGripPoint(target, [], 0.01)
    expect(grip.x).toBeCloseTo(100 - target.box.halfWidthMm - target.textHeightMm)
    const moved = draggedLabelOffset(target, grip, { x: grip.x, y: grip.y + 40 }, 0.01)!
    expect(moved.alongMm).toBeCloseTo(0)
    expect(moved.acrossMm).toBeCloseTo(40)
    expect(draggedLabelOffset(target, grip, grip, 0.01)).toBeUndefined()
    // An empty label has no grip.
    expect(labelGripTarget(document, testRectangle('e'))).toBeNull()
  })
})
