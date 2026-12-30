import { describe, expect, it } from 'vitest'
import { line, rectangle, SHEET, textRun } from './test-fixtures'
import { drawingFrame, findViews, pageToReal, realToPage, viewOrigin } from './views'

/*
 * The views of a sheet over synthetic sheets: titles found by their bubble number or the scale
 * under them, boxes from the drawing above each title (bounded by its underline), a view turned 90°
 * on the sheet, a sheet with no titles, and the page-to-real conversion.
 */

const border = rectangle(20, 20, 894, 590)
/** Small notes text, so the titles stand out. */
const notes = Array.from({ length: 12 }, (_, i) => textRun(`NOTE ${i}`, 100, 380 - i * 5, 2.5))

const twoViews = () => ({
  ...SHEET,
  runs: [
    textRun('1', 40, 38, 6),
    textRun('LEVEL 20-32', 50, 42, 6),
    textRun('1/8" = 1\'-0"', 50, 35, 3),
    textRun('2', 440, 38, 6),
    textRun('SECTION A', 450, 42, 6),
    textRun('1/4" = 1\'-0"', 450, 35, 3),
    textRun('GRID A', 100, 420, 3),
    textRun('WALL', 500, 200, 3),
    ...notes,
  ],
  lines: [
    ...border,
    line(38, 40.5, 380, 40.5),
    line(438, 40.5, 780, 40.5),
    ...rectangle(60, 80, 350, 400),
    ...rectangle(460, 80, 780, 300),
  ],
})

describe('list_views reader', () => {
  it('finds the sheet border inside the page outline', () => {
    const frame = drawingFrame(SHEET.widthMm, SHEET.heightMm, [
      ...rectangle(0, 0, SHEET.widthMm, SHEET.heightMm),
      ...border,
    ])
    expect(frame.boxMm).toEqual({ minX: 20, minY: 20, maxX: 894, maxY: 590 })
  })

  it('takes a title underline over half the page wide for no border, and reads the scale under it', () => {
    const input = {
      ...SHEET,
      runs: [
        textRun('1', 40, 28, 6),
        textRun('LEVEL 1', 50, 32, 6),
        textRun('1/8" = 1\'-0"', 50, 25, 3),
        ...notes,
      ],
      // The border's bottom is drawn in short pieces.
      lines: [
        line(20, 20, 20, 590),
        line(894, 20, 894, 590),
        line(20, 590, 894, 590),
        line(38, 30.5, 700, 30.5),
        ...rectangle(60, 80, 350, 400),
      ],
      sheet: {
        title: 'PLANS',
        scale: { text: '1:50', ratio: 50, family: 'metric', label: '1:50' },
      },
    } as const
    expect(drawingFrame(SHEET.widthMm, SHEET.heightMm, input.lines).boxMm.minY).toBe(20)
    expect(findViews(input)[0].scale).toMatchObject({ ratio: 96, source: 'view' })
  })

  it('finds titled views with their numbers, scales and boxes', () => {
    const views = findViews(twoViews())
    expect(views).toHaveLength(2)
    const [a, b] = views
    expect(a).toMatchObject({
      id: 'v1',
      number: '1',
      title: 'LEVEL 20-32',
      rotation: 0,
      source: 'title',
    })
    expect(a.scale).toMatchObject({ ratio: 96, source: 'view' })
    expect(a.confidence).toBe('high')
    expect(b).toMatchObject({ id: 'v2', number: '2', title: 'SECTION A' })
    expect(b.scale?.ratio).toBe(48)
    // Each drawing goes to its own title: the underline of view 1 ends before view 2.
    expect(a.boxMm.maxX).toBeLessThan(440)
    expect(a.boxMm.maxY).toBeGreaterThanOrEqual(420)
    expect(b.boxMm.minX).toBeGreaterThan(430)
    expect(b.boxMm.maxX).toBeCloseTo(780, 0)
    expect(b.boxMm.maxY).toBeCloseTo(300, 0)
  })

  it('keeps a plan whole where its title underline is shorter than the drawing', () => {
    const plan = (lines: ReturnType<typeof line>[]) =>
      findViews({
        ...SHEET,
        runs: [
          textRun('LEVEL 2 FRAMING PLAN', 50, 42, 6),
          textRun('1/8" = 1\'-0"', 50, 35, 3),
          textRun('GENERAL NOTES', 720, 300, 3),
          ...notes,
        ],
        lines: [...border, line(48, 40.5, 200, 40.5), ...lines],
      })
    // Grid lines and slab edges run on past the underline: the whole plan is the view.
    const grids = [100, 200, 300].map((y) => line(60, y, 640, y))
    expect(plan([...grids, line(620, 90, 620, 320)])[0]!.boxMm.maxX).toBeGreaterThanOrEqual(640)
    // Nothing crosses the underline's end: what lies past it is not the view's.
    expect(plan(rectangle(60, 80, 190, 300))[0]!.boxMm.maxX).toBeLessThan(210)
  })

  it("takes no room's area for a title", () => {
    const input = twoViews()
    const views = findViews({ ...input, runs: [...input.runs, textRun('615 SF', 100, 250, 6)] })
    expect(views.map((view) => view.title)).toEqual(['LEVEL 20-32', 'SECTION A'])
  })

  it('reads a title with its number on one line, and the sheet scale for a view without one', () => {
    const views = findViews({
      ...SHEET,
      runs: [textRun('16 TYPICAL DETAILS', 40, 40, 6), textRun('1', 41, 33, 3), ...notes],
      lines: [...border, line(38, 39, 400, 39)],
      sheet: {
        title: 'DETAILS',
        scale: { text: '1/2" = 1\'-0"', ratio: 24, family: 'imperial', label: null },
      },
    })
    // "1" under the title is not a scale, so only the number makes it a title.
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({ number: '16', title: 'TYPICAL DETAILS', confidence: 'medium' })
    expect(views[0].scale).toMatchObject({ ratio: 24, source: 'sheet' })
  })

  it('finds a view turned 90° on the sheet', () => {
    const views = findViews({
      ...SHEET,
      runs: [
        textRun('3', 702, 100, 6, 90),
        textRun('FRAMING PLAN', 700, 110, 6, 90),
        textRun('1/8" = 1\'-0"', 707, 110, 3, 90),
        textRun('GRID 1', 600, 300, 3, 90),
        ...notes,
      ],
      lines: [...border, ...rectangle(500, 110, 690, 400)],
    })
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({ number: '3', title: 'FRAMING PLAN', rotation: 90 })
    expect(views[0].scale?.ratio).toBe(96)
    expect(views[0].boxMm.minX).toBeLessThanOrEqual(500)
    expect(views[0].boxMm.maxY).toBeGreaterThanOrEqual(400)
  })

  it('takes a sheet with no view titles as one view', () => {
    const views = findViews({
      ...SHEET,
      runs: [textRun('GRID A', 100, 300, 3), textRun('OUTSIDE THE BORDER', 5, 5, 3), ...notes],
      lines: [...border, ...rectangle(80, 100, 500, 450)],
      titleBlockMm: { minX: 810, minY: 0, maxX: 914, maxY: 610 },
      sheet: {
        title: 'LEVEL 9-17 FRAMING PLAN',
        scale: { text: '1/8" = 1\'-0"', ratio: 96, family: 'imperial', label: null },
      },
    })
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({
      id: 'v1',
      title: 'LEVEL 9-17 FRAMING PLAN',
      source: 'sheet',
      rotation: 0,
    })
    expect(views[0].scale).toMatchObject({ ratio: 96, source: 'sheet' })
    // The drawing, not the border or the text outside it.
    expect(views[0].boxMm).toEqual({ minX: 80, minY: 100, maxX: 500, maxY: 450 })
  })
})

describe('to_real conversion', () => {
  const box = { minX: 100, minY: 100, maxX: 200, maxY: 150 }

  it('measures from the view origin in its own axes through its scale', () => {
    expect(pageToReal({ boxMm: box, rotation: 0, ratio: 48 }, { x: 110, y: 120 })).toEqual({
      x: 480,
      y: 960,
    })
    // Turned 90°: x runs up the page and y to the left, from the lower right corner.
    expect(viewOrigin(box, 90)).toEqual({ x: 200, y: 100 })
    expect(pageToReal({ boxMm: box, rotation: 90, ratio: 48 }, { x: 190, y: 130 })).toEqual({
      x: 1440,
      y: 480,
    })
    expect(
      pageToReal({ boxMm: box, rotation: 0, ratio: 10 }, { x: 105, y: 100 }, { x: 105, y: 90 }),
    ).toEqual({
      x: 0,
      y: 100,
    })
  })

  it('goes back from real to page', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const view = { boxMm: box, rotation, ratio: 96 }
      const back = realToPage(view, pageToReal(view, { x: 123, y: 141 }))
      expect(back.x).toBeCloseTo(123, 9)
      expect(back.y).toBeCloseTo(141, 9)
    }
  })
})

describe('a title bubble with the sheet number under the detail number', () => {
  it('takes the detail number ("1" over "A405"), not the sheet number nearer the title', () => {
    const views = findViews({
      ...SHEET,
      runs: [
        textRun('1', 41, 44, 5),
        textRun('A405', 38, 36, 4.5),
        textRun('BLDG SECTION 8', 50, 42, 7),
        textRun('1/16" = 1\'-0"', 50, 33, 3),
        ...notes,
      ],
      lines: border,
    })
    expect(views.map((view) => [view.number, view.title])).toEqual([['1', 'BLDG SECTION 8']])
  })
})
