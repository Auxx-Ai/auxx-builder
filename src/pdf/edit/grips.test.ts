import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { setMarkupGeometriesMutation } from '../commands/markups'
import {
  markupHistory,
  testLine,
  testMarkup,
  testNote,
  testRectangle,
} from '../commands/test-fixtures'
import {
  defaultLineEnds,
  type PdfMarkup,
  type PdfShapeGeometry,
  type PdfTextFrameGeometry,
  plainTextFrame,
} from '../model/markup'
import { createMeasurementMarkup, createPdfDocument } from '../model/factory'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../editor/snap/settings'
import { createPdfPointSnap } from '../snap/provider'
import {
  groupMoveGripPoints,
  markupMoveGripPoints,
  snapMoveGrip,
  snapRotateGrip,
} from './grip-snap'
import {
  gripSnapMode,
  leaderGripTarget,
  markupGripAnchor,
  markupGripEdit,
  markupGrips,
  markupKeepsRatio,
} from './grips'
import { groupGripTransform } from './group-grips'

const P = { mmPerPixel: 0.25 }
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 6)
  expect(a.y).toBeCloseTo(b.y, 6)
}
const box = (m: PdfMarkup) => (m.geometry as PdfShapeGeometry).box

describe('markup grips', () => {
  it('gives a box a move, four corner, four side and a rotate grip; none when locked', () => {
    const rect = testRectangle('r')
    const keys = markupGrips(rect, 0.25).map((g) => g.key)
    expect(keys).toEqual([
      'move',
      'corner-0',
      'corner-1',
      'corner-2',
      'corner-3',
      'side-0',
      'side-1',
      'side-2',
      'side-3',
      'rotate',
    ])
    // The rotate grip sits above the top side by its pixel offset at this zoom.
    close(markupGrips(rect, 0.25).at(-1)!.point, { x: 100, y: 110 + 22 * 0.25 })
    expect(markupGrips({ ...rect, locked: true }, 0.25)).toEqual([])
  })

  it('gives lines both ends, polylines their vertices, notes the anchor, pens none', () => {
    expect(markupGrips(testLine('l'), 1).map((g) => g.key)).toEqual(['start', 'end'])
    const poly = testMarkup('polygon', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    })
    expect(markupGrips(poly, 1).map((g) => g.key)).toEqual(['vertex-0', 'vertex-1', 'vertex-2'])
    expect(markupGrips(testNote('n'), 1).map((g) => g.key)).toEqual(['anchor'])
    const pen = testMarkup('pen', {
      strokes: [
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      ],
    })
    expect(markupGrips(pen, 1)).toEqual([])
  })

  it('resizes a box from a corner with the opposite corner fixed', () => {
    // Box 40 × 20 at (100, 100): corners (80, 90) … (120, 110).
    const edited = markupGripEdit(testRectangle(), 'corner-2', { x: 130, y: 120 }, P)
    expect(edited).not.toBeNull()
    const b = (edited as PdfShapeGeometry).box
    close(b.center, { x: 105, y: 105 })
    expect(b.widthMm).toBeCloseTo(50)
    expect(b.heightMm).toBeCloseTo(30)
  })

  it('resizes a turned box in its own axes and keeps the turn', () => {
    const rect = testRectangle()
    ;(rect.geometry as PdfShapeGeometry).box.rotationDeg = 90
    // Turned 90°: the box's right side (side-1) faces +y on the page, at y = 120.
    const edited = markupGripEdit(rect, 'side-1', { x: 100, y: 130 }, P) as PdfShapeGeometry
    expect(edited.box.rotationDeg).toBe(90)
    expect(edited.box.widthMm).toBeCloseTo(50)
    expect(edited.box.heightMm).toBeCloseTo(20)
    close(edited.box.center, { x: 100, y: 105 })
  })

  it('keeps a minimum size when a side is dragged past the opposite one', () => {
    const edited = markupGripEdit(
      testRectangle(),
      'side-1',
      { x: 0, y: 100 },
      P,
    ) as PdfShapeGeometry
    expect(edited.box.widthMm).toBeCloseTo(1)
    close(edited.box.center, { x: 80.5, y: 100 })
  })

  it('rotates a box toward the pointer, in 15° steps with Shift', () => {
    const rect = testRectangle()
    const left = markupGripEdit(rect, 'rotate', { x: 90, y: 100 }, P) as PdfShapeGeometry
    expect(left.box.rotationDeg).toBeCloseTo(90)
    const near = markupGripEdit(rect, 'rotate', { x: 99, y: 110 }, { ...P, shiftKey: true })
    expect((near as PdfShapeGeometry).box.rotationDeg).toBe(0)
  })

  it('moves a line end, a vertex, a callout tip and knee', () => {
    const line = markupGripEdit(testLine(), 'end', { x: 60, y: 20 }, P)
    expect(line).toMatchObject({ start: { x: 10, y: 10 }, end: { x: 60, y: 20 } })
    const callout = testMarkup('callout', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      ...plainTextFrame('A'),
      leaders: [{ side: 'right', knee: { x: 70, y: 70 }, tips: [{ x: 90, y: 90 }] }],
    })
    expect(markupGripEdit(callout, 'tip-right-0', { x: 95, y: 80 }, P)).toMatchObject({
      leaders: [{ side: 'right', knee: { x: 70, y: 70 }, tips: [{ x: 95, y: 80 }] }],
    })
    // A knee moves alone and keeps its side.
    expect(markupGripEdit(callout, 'knee-right', { x: 75, y: 40 }, P)).toMatchObject({
      leaders: [{ side: 'right', knee: { x: 75, y: 40 }, tips: [{ x: 90, y: 90 }] }],
    })
    expect(markupGripEdit(callout, 'knee-left', { x: 75, y: 40 }, P)).toBeNull()
    expect(markupGripEdit(callout, 'tip-right-1', { x: 75, y: 40 }, P)).toBeNull()
    // Moving the box carries the knee; the tip stays.
    expect(markupGripEdit(callout, 'move', { x: 60, y: 50 }, P)).toMatchObject({
      box: { center: { x: 60, y: 50 } },
      leaders: [{ knee: { x: 80, y: 70 }, tips: [{ x: 90, y: 90 }] }],
    })
    // Resizing the right side by 10 moves its midpoint, and the knee with it, by 10.
    const wider = markupGripEdit(callout, 'side-1', { x: 70, y: 50 }, P) as PdfTextFrameGeometry
    close(wider.leaders[0].knee, { x: 80, y: 70 })
    close(wider.leaders[0].tips[0], { x: 90, y: 90 })
    // Turning the box a quarter turns the knee about the box with it.
    const turned = markupGripEdit(callout, 'rotate', { x: 40, y: 50 }, P) as PdfTextFrameGeometry
    expect(turned.box.rotationDeg).toBeCloseTo(90)
    close(turned.leaders[0].knee, { x: 30, y: 70 })
    close(turned.leaders[0].tips[0], { x: 90, y: 90 })
  })

  it('takes a knee dragged nearer another side there, merging into its branch (L4)', () => {
    const box = { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
    const callout = testMarkup('callout', {
      box,
      ...plainTextFrame('A'),
      leaders: [
        { side: 'right', knee: { x: 66, y: 50 }, tips: [{ x: 90, y: 90 }] },
        { side: 'left', knee: { x: 34, y: 50 }, tips: [{ x: 10, y: 50 }] },
      ],
    })
    // Over the top side: the right branch moves there, its knee at the pointer, its tip kept.
    expect(markupGripEdit(callout, 'knee-right', { x: 52, y: 62 }, P)).toMatchObject({
      leaders: [
        { side: 'top', knee: { x: 52, y: 62 }, tips: [{ x: 90, y: 90 }] },
        { side: 'left', knee: { x: 34, y: 50 }, tips: [{ x: 10, y: 50 }] },
      ],
    })
    // Over the left side: the tips join the left branch, which keeps its knee.
    expect(markupGripEdit(callout, 'knee-right', { x: 30, y: 52 }, P)).toMatchObject({
      leaders: [
        {
          side: 'left',
          knee: { x: 34, y: 50 },
          tips: [
            { x: 10, y: 50 },
            { x: 90, y: 90 },
          ],
        },
      ],
    })
  })

  it('gives a text box with leaders and a callout knee and tip grips per branch', () => {
    const box = { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
    const textBox = testMarkup('text-box', {
      box,
      ...plainTextFrame('A'),
      leaders: [
        {
          side: 'left',
          knee: { x: 30, y: 50 },
          tips: [
            { x: 10, y: 40 },
            { x: 10, y: 60 },
          ],
        },
      ],
    })
    const keys = markupGrips(textBox, 0.25).map((grip) => grip.key)
    expect(keys.filter((key) => /^(knee|tip)-/.test(key))).toEqual([
      'knee-left',
      'tip-left-0',
      'tip-left-1',
    ])
    expect(leaderGripTarget('tip-left-1')).toEqual({ side: 'left', tip: 1 })
    expect(leaderGripTarget('knee-top')).toEqual({ side: 'top', tip: null })
    expect(leaderGripTarget('move')).toBeNull()
    const noLeaders = testMarkup('text-box', { box, ...plainTextFrame('A'), leaders: [] })
    expect(markupGrips(noLeaders, 0.25).some((grip) => /^(knee|tip)-/.test(grip.key))).toBe(false)
  })

  it('commits a grip edit as one step, past the page edge too', () => {
    const history = markupHistory([testRectangle('r')])
    const geometry = markupGripEdit(
      history.document.records.markups[0],
      'corner-2',
      { x: 150, y: 150 },
      P,
    )!
    expect(
      runPdfCommand(history, setMarkupGeometriesMutation([{ id: 'r', geometry }])).status,
    ).toBe('committed')
    expect(box(history.document.records.markups[0]).widthMm).toBeCloseTo(70)
    // The centre grip moves the box over the page's left edge.
    const wide = markupGripEdit(history.document.records.markups[0], 'move', { x: 5, y: 115 }, P)!
    const result = runPdfCommand(
      history,
      setMarkupGeometriesMutation([{ id: 'r', geometry: wide }]),
    )
    expect(result.status).toBe('committed')
    expect(box(history.document.records.markups[0]).center).toEqual({ x: 5, y: 115 })
  })
})

describe('measurement grips (PDF-3)', () => {
  const document = createPdfDocument(
    {
      assetId: 'c'.repeat(64),
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 0 }],
    },
    () => 'page-1',
  )
  const make = <K extends 'measure-polylength' | 'measure-count' | 'measure-area'>(
    kind: K,
    geometry: Parameters<typeof createMeasurementMarkup<K>>[1]['geometry'],
  ) =>
    createMeasurementMarkup(
      document,
      { kind, pageId: 'page-1', geometry, author: 'Test' },
      () => `m-${kind}`,
    ) as unknown as PdfMarkup

  it('gives chains vertex grips, a polylength its Continue handles, a count a grip per point', () => {
    const polylength = make('measure-polylength', {
      points: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
      ],
    })
    expect(markupGrips(polylength, 0.25).map((g) => g.key)).toEqual([
      'vertex-0',
      'vertex-1',
      'continue-start',
      'continue-end',
    ])
    const area = make('measure-area', {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
        [
          { x: 60, y: 10 },
          { x: 90, y: 10 },
          { x: 90, y: 40 },
        ],
      ],
    })
    expect(markupGrips(area, 0.25).map((g) => g.key)).toContain('cutout-0-2')
    const count = make('measure-count', {
      points: [
        { x: 1, y: 1 },
        { x: 5, y: 5 },
      ],
    })
    const grips = markupGrips(count, 0.25, [1])
    expect(grips.map((g) => g.key)).toEqual(['point-0', 'point-1'])
    expect(grips[1]).toMatchObject({ shape: 'round', label: 'Selected count point 2' })
    expect(markupGripEdit(count, 'point-1', { x: 9, y: 9 }, P)).toEqual({
      points: [
        { x: 1, y: 1 },
        { x: 9, y: 9 },
      ],
    })
    expect(markupGripEdit(polylength, 'vertex-1', { x: 60, y: 20 }, P)).toMatchObject({
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 20 },
      ],
    })
  })
})

describe('grip angle snapping', () => {
  const callout = () =>
    testMarkup('callout', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      ...plainTextFrame('A'),
      leaders: [{ side: 'right', knee: { x: 70, y: 70 }, tips: [{ x: 90, y: 90 }] }],
    })
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ]

  it('anchors a grip on its fixed neighbour, as the builder sketch vertex drag', () => {
    expect(markupGripAnchor(testLine(), 'end')).toEqual({
      from: { x: 10, y: 10 },
      previousSegment: null,
    })
    expect(markupGripAnchor(testLine(), 'start')?.from).toEqual({ x: 50, y: 10 })
    const polyline = testMarkup('polyline', { points: square })
    expect(markupGripAnchor(polyline, 'vertex-0')).toEqual({
      from: square[1],
      previousSegment: null,
    })
    expect(markupGripAnchor(polyline, 'vertex-2')).toEqual({
      from: square[1],
      previousSegment: { start: square[0], end: square[1] },
    })
    // Closed: the first vertex measures from the last, after the segment before it.
    const polygon = testMarkup('polygon', { points: square })
    expect(markupGripAnchor(polygon, 'vertex-0')).toEqual({
      from: square[3],
      previousSegment: { start: square[2], end: square[3] },
    })
    expect(markupGripAnchor(callout(), 'tip-right-0')).toEqual({
      from: { x: 70, y: 70 },
      previousSegment: { start: { x: 60, y: 50 }, end: { x: 70, y: 70 } },
    })
    // A knee from the middle of the side its landing leaves (Shift: a straight landing), the side
    // the knee would take where the pointer is.
    expect(markupGripAnchor(callout(), 'knee-right')?.from).toEqual({ x: 60, y: 50 })
    expect(markupGripAnchor(callout(), 'knee-right', { x: 50, y: 70 })?.from).toEqual({
      x: 50,
      y: 55,
    })
    expect(markupGripAnchor(callout(), 'knee-left')).toBeNull()
    expect(markupGripAnchor(testRectangle(), 'corner-0')).toBeNull()
    expect(markupGripAnchor(testNote(), 'anchor')).toBeNull()
  })

  const document = markupHistory([]).document
  const snapAt = (settings: SnapSettings, point: { x: number; y: number }, shift = false) => {
    const anchor = markupGripAnchor(testLine(), 'end')!
    return createPdfPointSnap({ settings: () => settings })({
      document,
      pageId: 'page-1',
      point,
      mmPerPixel: 0.25,
      from: anchor.from,
      previousSegment: anchor.previousSegment,
      shift,
    }).point
  }
  const orthogonal: SnapSettings = {
    ...DEFAULT_SNAP_SETTINGS,
    angle: { mode: 'orthogonal', incrementDeg: 90, base: 'absolute', strength: 'hard' },
  }
  const off: SnapSettings = {
    ...DEFAULT_SNAP_SETTINGS,
    angle: { mode: 'off', incrementDeg: 90, base: 'absolute', strength: 'hard' },
  }

  it('holds a dragged line end to the snap menu angle from the fixed end', () => {
    close(snapAt(orthogonal, { x: 60, y: 14 }), { x: 60, y: 10 })
    close(snapAt(orthogonal, { x: 13, y: 70 }), { x: 10, y: 70 })
    // Angle off: the end lands where the cursor is.
    close(snapAt(off, { x: 60, y: 14 }), { x: 60, y: 14 })
  })

  it('inverts orthogonal with Shift held', () => {
    close(snapAt(off, { x: 60, y: 14 }, true), { x: 60, y: 10 })
    close(snapAt(orthogonal, { x: 60, y: 14 }, true), { x: 60, y: 14 })
  })

  it('returns the attracted angle guide for the drag to draw', () => {
    const anchor = markupGripAnchor(testLine(), 'end')!
    const result = createPdfPointSnap({ settings: () => DEFAULT_SNAP_SETTINGS })({
      document,
      pageId: 'page-1',
      point: { x: 60, y: 10.4 },
      mmPerPixel: 0.25,
      from: anchor.from,
    })
    expect(result.guides).toEqual([{ start: { x: 10, y: 10 }, end: { x: 60, y: 10 } }])
  })

  it('leaves a grip with no anchor free of the angle', () => {
    const point = createPdfPointSnap({ settings: () => orthogonal })({
      document,
      pageId: 'page-1',
      point: { x: 60, y: 14 },
      mmPerPixel: 0.25,
    }).point
    close(point, { x: 60, y: 14 })
  })
})

describe('move and rotate grip snapping (pdf-edit-snapping.md, PES-3)', () => {
  // The rectangle `r` spans (80, 90)–(120, 110) about (100, 100); the line `t` ends at (150, 150).
  const target = testMarkup(
    'line',
    {
      start: { x: 150, y: 150 },
      end: { x: 190, y: 150 },
      lineEnds: defaultLineEnds('line'),
    },
    't',
  )
  const rectangle = testRectangle('r')
  const document = markupHistory([rectangle, target]).document
  const page = { document, pageId: 'page-1', mmPerPixel: 0.25, exceptIds: new Set(['r']) }

  it('names how each grip snaps', () => {
    expect(gripSnapMode('move')).toBe('moving')
    expect(gripSnapMode('rotate')).toBe('ray')
    expect(gripSnapMode('corner-0')).toBe('point')
    expect(gripSnapMode('end')).toBe('point')
  })

  it('moves a box by its own points, the center first', () => {
    const snap = createPdfPointSnap()
    const points = markupMoveGripPoints(document, rectangle, snap)
    expect(points[0].key).toBe('markup:r:c')
    expect(points).toHaveLength(9)
    // The upper-right corner (120, 110) travels to the line's start (150, 150).
    const moved = snapMoveGrip(snap, page, points, box(rectangle).center, { x: 130.4, y: 139.7 })
    expect(moved.moved.glyph).toBe('endpoint')
    expect(moved.moved.winner).toBe('markup:r:v2')
    close(moved.point, { x: 130, y: 140 })
    const edited = markupGripEdit(rectangle, 'move', moved.point, P) as PdfShapeGeometry
    close(edited.box.center, { x: 130, y: 140 })
    // Alt: free.
    const free = snapMoveGrip(snap, { ...page, free: true }, points, box(rectangle).center, {
      x: 130.4,
      y: 139.7,
    })
    close(free.point, { x: 130.4, y: 139.7 })
  })

  it("leaves a callout's tip out of its move grip's points", () => {
    const callout = testMarkup('callout', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      ...plainTextFrame('A'),
      leaders: [{ side: 'right', knee: { x: 70, y: 70 }, tips: [{ x: 90, y: 90 }] }],
    })
    const keys = markupMoveGripPoints(document, callout, createPdfPointSnap()).map((p) => p.key)
    expect(keys.some((key) => key.includes(':tip-'))).toBe(false)
    expect(keys.some((key) => key.includes(':knee-'))).toBe(true)
  })

  it('turns a box toward a snapped point, and on the Rotate increments from straight up', () => {
    const snap = createPdfPointSnap()
    // Through the line's start (150, 150): 45° right of up, a turn of −45° (315°).
    const through = snapRotateGrip(
      snap,
      { ...page, point: { x: 150.3, y: 149.8 } },
      { x: 100, y: 100 },
    )
    expect(through.ray.glyph).toBe('endpoint')
    const turned = markupGripEdit(rectangle, 'rotate', through.point, P) as PdfShapeGeometry
    expect(turned.box.rotationDeg).toBeCloseTo(315)
    // Free of targets, 0.4° off 30° left of up: the 15° increments attract.
    const angle = ((90 + 30.4) * Math.PI) / 180
    const at = { x: 100 + 40 * Math.cos(angle), y: 100 + 40 * Math.sin(angle) }
    const stepped = snapRotateGrip(snap, { ...page, point: at }, { x: 100, y: 100 })
    expect(stepped.ray.kind).toBe('angle')
    const stepTurn = markupGripEdit(rectangle, 'rotate', stepped.point, P) as PdfShapeGeometry
    expect(stepTurn.box.rotationDeg).toBeCloseTo(30)
    // Alt: where the cursor is.
    const free = snapRotateGrip(snap, { ...page, point: at, free: true }, { x: 100, y: 100 })
    expect(free.point).toEqual(at)
  })

  it('moves a group by the corners and center of its box, and turns it by the ray', () => {
    // The group of the line (10, 10)–(50, 10) and the rectangle: box (10, 10)–(120, 110).
    const members = [testLine('a'), rectangle]
    const groupDocument = markupHistory([...members, target]).document
    const groupPage = { ...page, document: groupDocument, exceptIds: new Set(['a', 'r']) }
    const points = groupMoveGripPoints(members)
    expect(points.map((p) => p.key)).toEqual([
      'bounds:c',
      'bounds:c0',
      'bounds:c1',
      'bounds:c2',
      'bounds:c3',
    ])
    const snap = createPdfPointSnap()
    // The box's upper-right corner (120, 110) to the line's start (150, 150): travel (30, 40).
    const moved = snapMoveGrip(snap, groupPage, points, { x: 65, y: 60 }, { x: 95.3, y: 100.4 })
    expect(moved.moved.winner).toBe('bounds:c2')
    const transform = groupGripTransform(members, 'move', moved.point)
    expect(transform).toMatchObject({ tx: 30, ty: 40 })
    const turned = snapRotateGrip(
      snap,
      { ...groupPage, point: { x: 150.2, y: 150.3 } },
      { x: 65, y: 60 },
    )
    expect(turned.ray.kind).toBe('point')
    expect(groupGripTransform(members, 'rotate', turned.point)).not.toBeNull()
  })
})

describe('ratio lock of pictures (pdf-images.md, PIM-2, Q6)', () => {
  // A box of 40 × 20 at (100, 100): corners (80, 90) … (120, 110).
  const boxAt = { center: { x: 100, y: 100 }, widthMm: 40, heightMm: 20, rotationDeg: 0 }
  const image = () =>
    testMarkup(
      'image',
      {
        box: structuredClone(boxAt),
        assetId: 'a'.repeat(64),
        mediaType: 'image/png',
        pixelWidth: 400,
        pixelHeight: 200,
      },
      'img',
    )
  const stamp = (source: Extract<PdfMarkup, { kind: 'stamp' }>['geometry']['source']) =>
    testMarkup('stamp', { box: structuredClone(boxAt), source }, 'st')

  it('keeps the ratio on a corner grip, following the larger pull', () => {
    // Pulled 10 right and 30 up: the height asks for more (2.5 times), the width follows.
    const edited = markupGripEdit(image(), 'corner-2', { x: 130, y: 140 }, P) as PdfShapeGeometry
    expect(edited.box.widthMm).toBeCloseTo(100)
    expect(edited.box.heightMm).toBeCloseTo(50)
    // The opposite corner (80, 90) stays.
    close(edited.box.center, { x: 130, y: 115 })
    const smaller = markupGripEdit(image(), 'corner-0', { x: 100, y: 99 }, P) as PdfShapeGeometry
    expect(smaller.box.widthMm / smaller.box.heightMm).toBeCloseTo(2)
    expect(smaller.box.widthMm).toBeCloseTo(22)
    close(smaller.box.center, { x: 109, y: 104.5 })
  })

  it('frees the ratio with Shift, and stretches on a side grip', () => {
    const free = markupGripEdit(
      image(),
      'corner-2',
      { x: 130, y: 140 },
      { ...P, shiftKey: true },
    ) as PdfShapeGeometry
    expect([free.box.widthMm, free.box.heightMm]).toEqual([50, 50])
    const side = markupGripEdit(image(), 'side-1', { x: 140, y: 100 }, P) as PdfShapeGeometry
    expect([side.box.widthMm, side.box.heightMm]).toEqual([60, 20])
  })

  it('keeps the ratio of a turned picture in its own axes, and a least size', () => {
    const turned = image()
    ;(turned.geometry as PdfShapeGeometry).box.rotationDeg = 90
    // Turned 90°: the box's upper-right corner (corner-2) is at (90, 120) on the page.
    const edited = markupGripEdit(turned, 'corner-2', { x: 80, y: 140 }, P) as PdfShapeGeometry
    expect(edited.box.rotationDeg).toBe(90)
    expect(edited.box.widthMm / edited.box.heightMm).toBeCloseTo(2)
    expect(edited.box.widthMm).toBeCloseTo(60)
    const tiny = markupGripEdit(image(), 'corner-2', { x: 0, y: 0 }, P) as PdfShapeGeometry
    expect(tiny.box.heightMm).toBeCloseTo(1)
    expect(tiny.box.widthMm).toBeCloseTo(2)
  })

  it('locks picture stamps and signatures, not standard stamps or shapes', () => {
    const custom = stamp({
      kind: 'custom',
      name: 'Logo',
      assetId: 'b'.repeat(64),
      mediaType: 'image/png',
    })
    const signature = stamp({
      kind: 'signature',
      name: 'A. Reviewer',
      mark: 'signature',
      art: { paint: 'stroke', width: 10, height: 5, strokeWidth: 1, paths: [[1, 1, 9, 4]] },
    })
    const standard = stamp({ kind: 'standard', standardId: 'approved' })
    expect([image(), custom, signature, standard, testRectangle()].map(markupKeepsRatio)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
    for (const markup of [custom, signature]) {
      const edited = markupGripEdit(markup, 'corner-2', { x: 130, y: 140 }, P) as PdfShapeGeometry
      expect(edited.box.widthMm / edited.box.heightMm).toBeCloseTo(2)
    }
    const free = markupGripEdit(standard, 'corner-2', { x: 130, y: 140 }, P) as PdfShapeGeometry
    expect([free.box.widthMm, free.box.heightMm]).toEqual([50, 50])
  })
})
