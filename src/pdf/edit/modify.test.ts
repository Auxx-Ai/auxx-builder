import { describe, expect, it } from 'vitest'
import type { PdfHistory } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import {
  markupHistory,
  testLine,
  testMarkup,
  testRectangle,
  testTextBox,
  T1,
} from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { runPdfCommand } from '../commands/history'
import { createPdfSelectionStore } from '../interaction/selection'
import type { PdfMarkup, PdfShapeGeometry, PdfLineGeometry } from '../model/markup'
import { groupPdfMarkups } from '../commands/groups'
import { createPdfPointSnap } from '../snap/provider'
import { markupDragDrop, markupDragPoints, markupDragPreview } from './drag'
import {
  markupModifyOwnPoints,
  markupModifySnapPlan,
  MODIFY_BASE_POINT_KEY,
  snapMarkupModifyPointer,
} from './modify-snap'
import {
  beginMarkupModify,
  markupModifyKey,
  markupModifyPointer,
  markupModifyPrompt,
  markupModifyTyped,
  markupModifyView,
  type MarkupModifySession,
} from './modify-session'
import {
  applyPdfModifyStep,
  beginPdfMarkupModify,
  createPdfModifyStore,
  pdfMarkupModifyKey,
  type PdfModifyHost,
} from './modify-store'
import {
  MARKUP_MODIFY_REFUSALS,
  MARKUP_MODIFY_TARGET,
  type MarkupModifyContext,
} from './modify-target'

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }
const ctx = (history: PdfHistory, ids: string[]): MarkupModifyContext => ({
  document: history.document,
  ids,
  commandOptions: options,
})
const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((m) => m.id === id) as PdfMarkup
const click = (x: number, y: number) => ({ phase: 'click' as const, point: { x, y } })
const hover = (x: number, y: number) => ({ phase: 'move' as const, point: { x, y } })

/** Runs a session step's commit on the history. */
function run(
  history: PdfHistory,
  step: { commit?: { mutation: Parameters<typeof runPdfCommand>[1] } },
): string | null {
  return step.commit ? pdfCommandRefusal(runPdfCommand(history, step.commit.mutation)) : null
}

describe('markup modify target', () => {
  it('refuses an empty selection, markups on two pages and locked markups (but copies them)', () => {
    const other = { ...testLine('p2'), pageId: 'page-2' }
    const locked = { ...testRectangle('lk'), locked: true }
    const history = markupHistory([testLine('a'), other, locked])
    expect(MARKUP_MODIFY_TARGET.available(ctx(history, []))).toEqual({
      allowed: false,
      reason: MARKUP_MODIFY_REFUSALS.nothingSelected,
    })
    expect(beginMarkupModify('move', ctx(history, ['a', 'p2'])).error).toBe(
      MARKUP_MODIFY_REFUSALS.onePage,
    )
    expect(beginMarkupModify('rotate', ctx(history, ['lk'])).error).toBe(LOCKED_MARKUP_MESSAGE)
    expect(beginMarkupModify('copy', ctx(history, ['lk'])).error).toBeUndefined()
  })
})

describe('Move and Copy on markups', () => {
  it('moves the selection by base and destination as one undo step', () => {
    const history = markupHistory([testLine('a')])
    let session = beginMarkupModify('move', ctx(history, ['a'])).session
    expect(markupModifyPrompt(session)).toMatch(/start point/)
    session = markupModifyPointer(session, click(10, 10), ctx(history, ['a'])).session
    const moved = markupModifyPointer(session, hover(20, 30), ctx(history, ['a']))
    expect(markupModifyView(moved.session, ctx(history, ['a'])).markups[0].geometry).toMatchObject({
      start: { x: 20, y: 30 },
    })
    const step = markupModifyPointer(moved.session, click(20, 30), ctx(history, ['a']))
    expect(step.done).toBe(true)
    expect(run(history, step)).toBeNull()
    expect(byId(history, 'a').geometry).toMatchObject({
      start: { x: 20, y: 30 },
      end: { x: 60, y: 30 },
    })
    expect(history.canUndo).toBe(true)
  })

  it('moves a markup past the page edge, on its own page', () => {
    const history = markupHistory([testLine('a')])
    let session = beginMarkupModify('move', ctx(history, ['a'])).session
    session = markupModifyPointer(session, click(10, 10), ctx(history, ['a'])).session
    const over = markupModifyPointer(session, hover(-50, 10), ctx(history, ['a'])).session
    expect(markupModifyView(over, ctx(history, ['a'])).error).toBeFalsy()
    const step = markupModifyPointer(over, click(-50, 10), ctx(history, ['a']))
    expect(run(history, step)).toBeNull()
    expect(byId(history, 'a').pageId).toBe('page-1')
    expect((byId(history, 'a').geometry as PdfLineGeometry).start).toEqual({ x: -50, y: 10 })
  })

  it('copies from the last copy, several times, selecting each copy', () => {
    const history = markupHistory([testLine('a')])
    const store = createPdfModifyStore()
    const selection = createPdfSelectionStore()
    selection.select(['a'])
    const host: PdfModifyHost = {
      store,
      selection,
      run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
      context: () => ctx(history, [...selection.get().ids]),
    }
    beginPdfMarkupModify(host, 'copy')
    const step = (pointer: ReturnType<typeof click>) =>
      applyPdfModifyStep(host, markupModifyPointer(store.get().session!, pointer, host.context()))
    step(click(10, 10))
    step(click(10, 20))
    step(click(10, 30))
    expect(history.document.records.markups).toHaveLength(3)
    const [, first, second] = history.document.records.markups
    expect((first.geometry as PdfLineGeometry).start).toEqual({ x: 10, y: 20 })
    // From the last copy: the second copy is 10 mm from the first, not from the original.
    expect((second.geometry as PdfLineGeometry).start).toEqual({ x: 10, y: 30 })
    expect(selection.get().ids).toEqual([second.id])
    expect(store.get().session?.tool).toBe('copy')
    expect(pdfMarkupModifyKey(host, 'escape')).toBe(true)
    expect(store.get().session).toBeNull()
  })

  it('moves by a held distance and angle', () => {
    const history = markupHistory([testLine('a')])
    let session = beginMarkupModify('move', ctx(history, ['a'])).session
    session = markupModifyPointer(session, click(10, 10), ctx(history, ['a'])).session
    session = markupModifyPointer(session, hover(11, 11), ctx(history, ['a'])).session
    session = markupModifyTyped(session, { move: { lengthMm: 5, angleDegrees: 90 } })
    const step = markupModifyKey(session, 'enter', ctx(history, ['a']))!
    expect(run(history, step)).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).start).toEqual({ x: 10, y: 15 })
  })
})

describe('Rotate and Scale on markups', () => {
  const turn = (
    history: PdfHistory,
    ids: string[],
    degrees: number,
    origin = { x: 100, y: 100 },
  ) => {
    let session: MarkupModifySession = beginMarkupModify('rotate', ctx(history, ids)).session
    session = markupModifyPointer(session, click(origin.x, origin.y), ctx(history, ids)).session
    session = markupModifyTyped(session, { degrees })
    return markupModifyKey(session, 'enter', ctx(history, ids))!
  }

  it('turns a box about a picked origin: the centre moves and rotationDeg adds up', () => {
    const history = markupHistory([testRectangle('r'), testTextBox('t')])
    const step = turn(history, ['r', 't'], 30, { x: 100, y: 150 })
    expect(step.done).toBe(true)
    expect(run(history, step)).toBeNull()
    const rect = (byId(history, 'r').geometry as PdfShapeGeometry).box
    expect(rect.rotationDeg).toBeCloseTo(30)
    // (100, 100) turned 30° about (100, 150): (125, 106.70).
    expect(rect.center.x).toBeCloseTo(125, 2)
    expect(rect.center.y).toBeCloseTo(106.7, 2)
    // A turned box turns again from its own rotation.
    expect(run(history, turn(history, ['r'], 345, rect.center))).toBeNull()
    expect((byId(history, 'r').geometry as PdfShapeGeometry).box.rotationDeg).toBeCloseTo(15)
    expect(history.canUndo).toBe(true)
  })

  it('turns a box past the page edge', () => {
    const history = markupHistory([testRectangle('r')])
    expect(run(history, turn(history, ['r'], 90, { x: 5, y: 5 }))).toBeNull()
    const box = (byId(history, 'r').geometry as PdfShapeGeometry).box
    expect(box.center.x).toBeCloseTo(-90)
    expect(box.center.y).toBeCloseTo(100)
  })

  it('scales a turned box about an origin by reference and new length', () => {
    const turned = testRectangle('r')
    ;(turned.geometry as PdfShapeGeometry).box.rotationDeg = 45
    const history = markupHistory([turned])
    let session = beginMarkupModify('scale', ctx(history, ['r'])).session
    session = markupModifyPointer(session, click(100, 100), ctx(history, ['r'])).session
    session = markupModifyPointer(session, click(110, 100), ctx(history, ['r'])).session
    const step = markupModifyPointer(session, click(115, 100), ctx(history, ['r']))
    expect(run(history, step)).toBeNull()
    const box = (byId(history, 'r').geometry as PdfShapeGeometry).box
    expect(box.widthMm).toBeCloseTo(60)
    expect(box.heightMm).toBeCloseTo(30)
    expect(box.rotationDeg).toBeCloseTo(45)
  })
})

describe('the marks of Rotate and Scale (pdf-transform-glyphs.md, TG-2)', () => {
  const history = () => markupHistory([testRectangle('r')])
  const placed = (
    h: PdfHistory,
    tool: 'rotate' | 'scale',
    points: readonly (readonly [number, number])[],
  ) => {
    let session: MarkupModifySession = beginMarkupModify(tool, ctx(h, ['r'])).session
    for (const [x, y] of points)
      session = markupModifyPointer(session, click(x, y), ctx(h, ['r'])).session
    return session
  }

  it('Rotate carries the origin, the reference, the angle ray and the angle', () => {
    const h = history()
    expect(markupModifyView(placed(h, 'rotate', []), ctx(h, ['r'])).marks).toMatchObject({
      tool: 'rotate',
      origin: null,
    })
    let session = placed(h, 'rotate', [
      [100, 100],
      [150, 100],
    ])
    session = markupModifyPointer(session, hover(100, 130), ctx(h, ['r'])).session
    const marks = markupModifyView(session, ctx(h, ['r'])).marks
    expect(marks).toEqual({
      tool: 'rotate',
      origin: { x: 100, y: 100 },
      reference: { x: 1, y: 0 },
      direction: { x: 0, y: 1 },
      pointer: null,
      angleRadians: Math.PI / 2,
    })
  })

  it('a held angle draws the arc without an angle ray, wherever the pointer is', () => {
    const h = history()
    let session = placed(h, 'rotate', [
      [100, 100],
      [150, 100],
    ])
    session = markupModifyPointer(session, hover(100, 130), ctx(h, ['r'])).session
    session = markupModifyTyped(session, { degrees: 330 })
    const marks = markupModifyView(session, ctx(h, ['r'])).marks
    expect(marks).toMatchObject({ reference: { x: 1, y: 0 }, direction: null })
    // Held degrees wrap: 330 is 30 clockwise.
    expect(marks).toHaveProperty('angleRadians', expect.closeTo(-Math.PI / 6, 12))
  })

  it('Scale carries the origin, the reference point and where the factor line ends', () => {
    const h = history()
    let session = placed(h, 'scale', [
      [100, 100],
      [110, 100],
    ])
    session = markupModifyPointer(session, hover(115, 100), ctx(h, ['r'])).session
    expect(markupModifyView(session, ctx(h, ['r'])).marks).toEqual({
      tool: 'scale',
      origin: { x: 100, y: 100 },
      reference: { x: 110, y: 100 },
      factorEnd: { x: 115, y: 100 },
      pointer: null,
    })
  })

  it('a held factor ends the line where the reference point lands', () => {
    const h = history()
    let session = placed(h, 'scale', [
      [100, 100],
      [110, 100],
    ])
    session = markupModifyPointer(session, hover(115, 100), ctx(h, ['r'])).session
    session = markupModifyTyped(session, { factor: 3 })
    expect(markupModifyView(session, ctx(h, ['r'])).marks).toMatchObject({
      factorEnd: { x: 130, y: 100 },
    })
  })

  it('Move has no such marks and no reference', () => {
    const h = history()
    const session = beginMarkupModify('move', ctx(h, ['r'])).session
    expect(markupModifyView(session, ctx(h, ['r']))).toMatchObject({
      marks: null,
      reference: null,
    })
  })
})

describe('Mirror and Array on markups (PSM-1)', () => {
  const edge = (x1: number, y1: number, x2: number, y2: number) => ({
    phase: 'click' as const,
    point: { x: x1, y: y1 },
    edge: { start: { x: x1, y: y1 }, end: { x: x2, y: y2 } },
  })

  it('mirrors about a picked edge with Copy on by default, selecting the copy', () => {
    const history = markupHistory([testLine('a')])
    const store = createPdfModifyStore()
    const selection = createPdfSelectionStore()
    selection.select(['a'])
    const host: PdfModifyHost = {
      store,
      selection,
      run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
      context: () => ctx(history, [...selection.get().ids]),
    }
    beginPdfMarkupModify(host, 'mirror')
    const session = store.get().session!
    expect(session.tool === 'mirror' && session.copy).toBe(true)
    expect(markupModifyPrompt(session)).toMatch(/^Pick a markup edge/)
    // A point pick without an edge is refused; the vertical edge x = 100 mirrors.
    const miss = markupModifyPointer(session, click(5, 5), host.context())
    expect(miss.error).toMatch(/^Pick a markup edge/)
    applyPdfModifyStep(host, markupModifyPointer(session, edge(100, 0, 100, 50), host.context()))
    expect(store.get().session).toBeNull()
    const [original, copy] = history.document.records.markups
    expect((original.geometry as PdfLineGeometry).start).toEqual({ x: 10, y: 10 })
    expect(copy.geometry).toMatchObject({ start: { x: 190, y: 10 }, end: { x: 150, y: 10 } })
    expect(selection.get().ids).toEqual([copy.id])
    expect(history.canUndo).toBe(true)
  })

  it('mirrors in place about a drawn axis with Copy off, the preview showing the axis', () => {
    const history = markupHistory([testRectangle('r')])
    let session = beginMarkupModify('mirror-draw', ctx(history, ['r']), {
      mirrorCopy: false,
    }).session
    expect(markupModifyPrompt(session)).toMatch(/first point.*mirror axis/)
    session = markupModifyPointer(session, click(0, 0), ctx(history, ['r'])).session
    expect(markupModifyPointer(session, click(0, 0), ctx(history, ['r'])).error).toBe(
      'Pick a second point away from the first.',
    )
    session = markupModifyPointer(session, hover(10, 10), ctx(history, ['r'])).session
    const view = markupModifyView(session, ctx(history, ['r']))
    expect(view.axis).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ])
    expect((view.markups[0].geometry as PdfShapeGeometry).box.center).toEqual({ x: 100, y: 100 })
    const step = markupModifyPointer(session, click(0, 10), ctx(history, ['r']))
    expect(run(history, step)).toBeNull()
    expect(history.document.records.markups).toHaveLength(1)
    expect((byId(history, 'r').geometry as PdfShapeGeometry).box.center).toEqual({
      x: -100,
      y: 100,
    })
  })

  it('refuses locked markups and text markups', () => {
    const locked = { ...testRectangle('lk'), locked: true }
    const text = testMarkup(
      'text-markup',
      {
        variant: 'highlight',
        quads: [
          [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
            { x: 0, y: 1 },
          ],
        ],
        text: 'x',
        note: null,
      },
      'tm',
    )
    const history = markupHistory([locked, text])
    expect(beginMarkupModify('mirror', ctx(history, ['lk'])).error).toBe(LOCKED_MARKUP_MESSAGE)
    expect(beginMarkupModify('array', ctx(history, ['lk'])).error).toBe(LOCKED_MARKUP_MESSAGE)
    expect(beginMarkupModify('mirror', ctx(history, ['tm'])).error).toBe(
      MARKUP_MODIFY_REFUSALS.textMarkup,
    )
    expect(beginMarkupModify('array', ctx(history, ['tm'])).error).toBe(
      MARKUP_MODIFY_REFUSALS.textMarkupArray,
    )
  })

  it('arrays with spacing and fit as one undo step, previewing every copy', () => {
    const at = (mode: 'spacing' | 'fit') => {
      const history = markupHistory([testLine('a')])
      let session = beginMarkupModify('array', ctx(history, ['a']), {
        array: { count: 4, mode },
      }).session
      session = markupModifyPointer(session, click(10, 10), ctx(history, ['a'])).session
      session = markupModifyPointer(session, hover(10, 40), ctx(history, ['a'])).session
      expect(markupModifyView(session, ctx(history, ['a'])).markups).toHaveLength(3)
      const step = markupModifyPointer(session, click(10, 40), ctx(history, ['a']))
      expect(step.done).toBe(true)
      expect(step.commit?.selectIds).toHaveLength(3)
      expect(run(history, step)).toBeNull()
      return history.document.records.markups.map((m) => (m.geometry as PdfLineGeometry).start.y)
    }
    expect(at('spacing')).toEqual([10, 40, 70, 100])
    expect(at('fit')).toEqual([10, 20, 30, 40])
  })

  it('snaps the picked axis to a markup edge or a page edge', () => {
    const history = markupHistory([testLine('a'), testRectangle('b')])
    const session = beginMarkupModify('mirror', ctx(history, ['a'])).session
    const plan = markupModifySnapPlan(session)
    expect(plan).toEqual({ kind: 'edge' })
    const snap = createPdfPointSnap()
    const query = (x: number, y: number) => ({
      document: history.document,
      pageId: 'page-1',
      point: { x, y },
      mmPerPixel: 0.1,
    })
    const onRectangle = snapMarkupModifyPointer({ kind: 'edge' }, snap, query(80, 100.2))
    expect(onRectangle.pointer.edge).toBeDefined()
    expect(onRectangle.pointer.label).toBe('Markup edge')
    const onPage = snapMarkupModifyPointer({ kind: 'edge' }, snap, query(209.8, 150))
    expect(onPage.pointer).toMatchObject({
      label: 'Page edge',
      edge: { start: { x: 210, y: 0 }, end: { x: 210, y: 297 } },
    })
    expect(snapMarkupModifyPointer({ kind: 'edge' }, snap, query(150, 150)).pointer.edge).toBe(
      undefined,
    )
  })
})

describe('modify tool snapping (pdf-edit-snapping.md, PES-2)', () => {
  // The line `a` runs (10, 10)–(50, 10); the rectangle `b` spans (80, 90)–(120, 110).
  const fixture = () => markupHistory([testLine('a'), testRectangle('b')])
  const begin = (tool: 'move' | 'copy' | 'rotate' | 'scale', history: PdfHistory) =>
    beginMarkupModify(tool, ctx(history, ['a'])).session
  const next = (history: PdfHistory, session: MarkupModifySession, x: number, y: number) =>
    markupModifyPointer(session, click(x, y), ctx(history, ['a'])).session
  const query = (history: PdfHistory, x: number, y: number) => ({
    document: history.document,
    pageId: 'page-1',
    point: { x, y },
    mmPerPixel: 0.1,
  })
  const pointPlan = (session: MarkupModifySession) => {
    const plan = markupModifySnapPlan(session)
    if (plan.kind === 'none') throw new Error('no plan')
    return plan
  }

  it('leaves the members out of the targets only at the destination of Move (E4)', () => {
    const history = fixture()
    const except = (session: MarkupModifySession) => {
      const plan = markupModifySnapPlan(session)
      return plan.kind === 'none' || plan.kind === 'edge' || plan.kind === 'line'
        ? null
        : [...plan.exceptIds]
    }
    // Move: base point with the members, destination without.
    let move = begin('move', history)
    expect(markupModifySnapPlan(move)).toMatchObject({ kind: 'point', from: null, moving: false })
    expect(except(move)).toEqual([])
    move = next(history, move, 10, 10)
    expect(markupModifySnapPlan(move)).toMatchObject({ kind: 'point', moving: true })
    expect(except(move)).toEqual(['a'])
    // Copy: the original stays a reference at both picks.
    let copy = begin('copy', history)
    expect(except(copy)).toEqual([])
    copy = next(history, copy, 10, 10)
    expect(markupModifySnapPlan(copy)).toMatchObject({ kind: 'point', moving: true })
    expect(except(copy)).toEqual([])
    // Rotate: the origin as a point, then the reference and angle rays, all with the members.
    let rotate = begin('rotate', history)
    expect(markupModifySnapPlan(rotate)).toMatchObject({ kind: 'point', from: null })
    rotate = next(history, rotate, 10, 10)
    expect(markupModifySnapPlan(rotate)).toMatchObject({ kind: 'ray', reference: null })
    expect(except(rotate)).toEqual([])
    rotate = next(history, rotate, 50, 10)
    expect(markupModifySnapPlan(rotate)).toMatchObject({ kind: 'ray', reference: { x: 1, y: 0 } })
    expect(except(rotate)).toEqual([])
    // Scale: origin and both factor picks with the members, never by own points.
    let scale = begin('scale', history)
    expect(except(scale)).toEqual([])
    scale = next(history, scale, 10, 10)
    expect(markupModifySnapPlan(scale)).toMatchObject({ kind: 'point', moving: false })
    expect(except(scale)).toEqual([])
    // No selection yet: nothing to snap.
    expect(markupModifySnapPlan(beginMarkupModify('move', ctx(history, [])).session)).toEqual({
      kind: 'none',
    })
  })

  it("picks the base point on the selection's own midpoint", () => {
    const history = fixture()
    const snap = createPdfPointSnap()
    const picked = snapMarkupModifyPointer(
      pointPlan(begin('move', history)),
      snap,
      query(history, 30.3, 10.2),
    )
    expect(picked.glyph).toBe('midpoint')
    expect(picked.pointer.point).toEqual({ x: 30, y: 10 })
    expect(picked.pointer.label).toBe('Midpoint')
  })

  it('lands a Move by any own point, the base point first on a tie', () => {
    const history = fixture()
    const snap = createPdfPointSnap()
    const own = markupModifyOwnPoints(history.document, ['a'], snap)
    expect(own.map((p) => p.key)).toEqual(['markup:a:v0', 'markup:a:v1', 'markup:a:s0:mid'])
    // Base on the midpoint (30, 10); the cursor brings the end (50, 10) to the rectangle's corner
    // (80, 90): travel (30, 80), cursor near (60, 90).
    const session = next(history, begin('move', history), 30, 10)
    const moved = snapMarkupModifyPointer(pointPlan(session), snap, query(history, 60.3, 89.8), own)
    expect(moved.glyph).toBe('endpoint')
    expect(moved.activeKeys).toEqual(['markup:a:v1'])
    expect(moved.pointer.point.x).toBeCloseTo(60)
    expect(moved.pointer.point.y).toBeCloseTo(90)
    expect(moved.glyphAt.x).toBeCloseTo(80)
    expect(moved.glyphAt.y).toBeCloseTo(90)
    // The base point itself on a corner: it wins the tie against nothing else, and is the key.
    const base = snapMarkupModifyPointer(pointPlan(session), snap, query(history, 80.2, 90.3), own)
    expect(base.activeKeys).toEqual([MODIFY_BASE_POINT_KEY])
    expect(base.pointer.point.x).toBeCloseTo(80)
    // Alt: free.
    const free = snapMarkupModifyPointer(
      pointPlan(session),
      snap,
      { ...query(history, 60.3, 89.8), free: true },
      own,
    )
    expect(free.glyph).toBeNull()
    expect(free.pointer.point).toEqual({ x: 60.3, y: 89.8 })
    // Orthogonal held hard (Shift): the direction from the base point is kept.
    const held = snapMarkupModifyPointer(
      pointPlan(session),
      snap,
      { ...query(history, 60.3, 89.8), shift: true },
      own,
    )
    expect(held.activeKeys).toEqual([])
    expect(held.pointer.point.x).toBeCloseTo(30)
  })

  it('refuses a Copy whose destination snaps onto its own original at zero travel', () => {
    const history = fixture()
    const snap = createPdfPointSnap()
    const own = markupModifyOwnPoints(history.document, ['a'], snap)
    const session = next(history, begin('copy', history), 10, 10)
    // The original is a target (E4): the cursor near the base point snaps back onto it.
    const back = snapMarkupModifyPointer(pointPlan(session), snap, query(history, 10.3, 10.2), own)
    expect(back.pointer.point.x).toBeCloseTo(10)
    expect(back.pointer.point.y).toBeCloseTo(10)
    const step = markupModifyPointer(
      session,
      { phase: 'click', ...back.pointer },
      ctx(history, ['a']),
    )
    expect(step.commit).toBeUndefined()
    expect(step.error).toBe(MARKUP_MODIFY_REFUSALS.zeroDistance)
    expect(history.document.records.markups).toHaveLength(2)
  })

  it("takes Rotate's rays through a point and parallel to a segment", () => {
    const history = markupHistory([
      testLine('a'),
      testRectangle('b'),
      testMarkup(
        'line',
        {
          start: { x: 150, y: 20 },
          end: { x: 180, y: 50 },
          lineEnds: (testLine().geometry as PdfLineGeometry).lineEnds,
        },
        'd',
      ),
    ])
    const snap = createPdfPointSnap()
    // Origin on the line's start; the reference ray through its own end (E4: with the members).
    let session = next(history, begin('rotate', history), 10, 10)
    const reference = snapMarkupModifyPointer(pointPlan(session), snap, query(history, 50.2, 10.3))
    expect(reference.glyph).toBe('endpoint')
    expect(reference.pointer.ray?.direction).toEqual({ x: 1, y: 0 })
    expect(reference.pointer.ray?.radians).toBeUndefined()
    session = markupModifyPointer(
      session,
      { phase: 'click', ...reference.pointer },
      ctx(history, ['a']),
    ).session
    // The angle ray parallel to the diagonal `d` (45°), picked on its body.
    const angle = snapMarkupModifyPointer(pointPlan(session), snap, query(history, 160.2, 29.8))
    expect(angle.pointer.label).toBe('Along edge')
    expect(angle.pointer.ray?.key).toBe('markup:d:s0:parallel')
    expect(angle.pointer.ray?.radians).toBeCloseTo(Math.PI / 4)
    const step = markupModifyPointer(
      session,
      { phase: 'click', ...angle.pointer },
      ctx(history, ['a']),
    )
    expect(run(history, step)).toBeNull()
    const end = (byId(history, 'a').geometry as PdfLineGeometry).end
    expect(end.x).toBeCloseTo(10 + 40 * Math.SQRT1_2)
    expect(end.y).toBeCloseTo(10 + 40 * Math.SQRT1_2)
  })

  it("gives the preview's transform for the own points to follow", () => {
    const history = fixture()
    let session = next(history, begin('move', history), 10, 10)
    session = markupModifyPointer(session, hover(15, 30), ctx(history, ['a'])).session
    const view = markupModifyView(session, ctx(history, []))
    expect(view.transform).toMatchObject({ tx: 5, ty: 20 })
    expect(markupModifyView(begin('move', history), ctx(history, [])).transform).toBeNull()
  })
})

describe('drag move', () => {
  it('moves, copies with a modifier, past the page edge too, and refuses locked', () => {
    const history = markupHistory([testLine('a'), { ...testRectangle('lk'), locked: true }])
    expect(markupDragDrop(ctx(history, ['a']), { x: 0, y: 0 }, false)).toBeNull()
    expect(markupDragPreview(ctx(history, ['a']), { x: -100, y: 0 }, false).error).toBe('')
    expect(markupDragDrop(ctx(history, ['a']), { x: -100, y: 0 }, false)).toHaveProperty('commit')
    expect(markupDragDrop(ctx(history, ['lk']), { x: 5, y: 0 }, false)).toEqual({
      error: LOCKED_MARKUP_MESSAGE,
    })
    const moved = markupDragDrop(ctx(history, ['a']), { x: 5, y: 5 }, false)!
    expect('commit' in moved && run(history, moved)).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).start).toEqual({ x: 15, y: 15 })
    const copied = markupDragDrop(ctx(history, ['lk']), { x: 5, y: 0 }, true)!
    expect('commit' in copied && run(history, copied)).toBeNull()
    expect(history.document.records.markups).toHaveLength(3)
    expect(history.document.records.markups[2].locked).toBe(false)
  })

  it('snaps by the pressed markup, by the pressed point, a whole group by its box (E1 to E3)', () => {
    // The line runs (10, 10)–(50, 10); the rectangle spans (80, 90)–(120, 110).
    const history = markupHistory([testLine('a'), testRectangle('b')])
    const keys = (ids: string[], itemId: string, x: number, y: number) =>
      markupDragPoints(history.document, ids, itemId, { x, y }, 0.8).map((p) => p.key)
    // On the body: every own point of the line, the nearest to the press first.
    expect(keys(['a'], 'a', 22, 10)).toEqual(['markup:a:s0:mid', 'markup:a:v0', 'markup:a:v1'])
    // On an own point: that point alone.
    expect(keys(['a'], 'a', 10.3, 10.2)).toEqual(['markup:a:v0'])
    // Several selected: the pressed markup's points only.
    const several = keys(['a', 'b'], 'b', 95, 90)
    expect(several).toHaveLength(9)
    expect(several.every((key) => key.startsWith('markup:b:'))).toBe(true)
    // A group dragged as a whole: the corners and center of its box, (10, 10)–(120, 110).
    expect(groupPdfMarkups(history, ['a', 'b'], options).groupId).not.toBeNull()
    const box = markupDragPoints(history.document, ['a', 'b'], 'a', { x: 30, y: 10 }, 0.8)
    expect(box.map((p) => p.key).sort()).toEqual([
      'bounds:c',
      'bounds:c0',
      'bounds:c1',
      'bounds:c2',
      'bounds:c3',
    ])
    expect(box[0]).toEqual({ key: 'bounds:c0', point: { x: 10, y: 10 } })
  })
})
