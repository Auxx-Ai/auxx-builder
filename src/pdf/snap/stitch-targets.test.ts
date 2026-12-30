import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { markupHistory, testMarkup } from '../commands/test-fixtures'
import type { FitTransform } from '../drawing-index/view-fits'
import { defaultLineEnds, type PdfMarkup } from '../model/markup'
import type { StitchView } from '../overlay/stitch-view'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkState,
  noJoinedLines,
  type PageLinework,
} from '../view/linework-cache'
import type { PdfSnapContent } from './content'
import { pdfSnapPoint } from './provider'
import { pdfSnapStitchOf, stitchSnapSource } from './stitch-targets'

/*
 * The plan: page-1 is active, its cell x 0..100, y 0..100. page-2 is the neighbour, turned a
 * quarter and drawn at twice its size: (x, y) → (300 − 2y, 2x). Its cell, x 0..50 and y 60..100 on
 * its page, lands at x 100..180, y 0..100 beside the active one; its part past y = 100 lies under
 * the active cell (covered), its part below y = 60 past x = 180 (outside every cell).
 */
const TO_ACTIVE: FitTransform = [0, 2, -2, 0, 300, 0]
const toActive = ({ x, y }: Point2): Point2 => ({ x: 300 - 2 * y, y: 2 * x })

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

function stitchView(neighbourDocument = 'doc-1'): StitchView {
  const cell = rect(0, 60, 50, 100)
  return {
    groupId: 'g',
    member: { key: 'doc-1|v1', documentId: 'doc-1', pageId: 'page-1' },
    polygon: rect(0, 0, 100, 100),
    holes: [],
    neighbours: [
      {
        member: { key: 'doc-1|v2', documentId: neighbourDocument, pageId: 'page-2' },
        transform: TO_ACTIVE,
        scale: 2,
        pageMm: cell,
        holesPageMm: [],
        polygon: cell.map(toActive),
        square: true,
      },
    ],
    seams: [],
    boxMm: { minX: 0, minY: 0, maxX: 180, maxY: 100 },
  } as unknown as StitchView
}

/** A page's linework from straight segments, each end a path vertex. */
function linework(segments: [Point2, Point2][]): PageLinework {
  const n = segments.length
  const coords = new Float64Array(4 * n)
  segments.forEach(([a, b], i) => coords.set([a.x, a.y, b.x, b.y], 4 * i))
  return {
    pageIndex: 0,
    segmentCount: n,
    coords,
    segmentGroups: new Int32Array(n).fill(-1),
    segmentArcs: new Int32Array(n).fill(-1),
    segmentFlags: new Uint8Array(n).fill(LINEWORK_START_VERTEX | LINEWORK_END_VERTEX),
    arcs: [],
    groups: [],
    ...noJoinedLines(n),
    tooDense: false,
  }
}

const ready = (segments: [Point2, Point2][]): LineworkState => ({
  status: 'ready',
  index: createLineworkIndex(linework(segments), () => undefined),
})

/** page-1: a line from inside its cell into the neighbour's. page-2: an L, and a stroke covered. */
const PAGES: Record<string, LineworkState> = {
  'page-1': ready([
    [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
    ],
  ]),
  'page-2': ready([
    [
      { x: 10, y: 70 },
      { x: 40, y: 70 },
    ],
    [
      { x: 10, y: 70 },
      { x: 10, y: 90 },
    ],
    [
      { x: 20, y: 105 },
      { x: 30, y: 105 },
    ],
    [
      { x: 45, y: 40 },
      { x: 45, y: 50 },
    ],
  ]),
}

function content(view: StitchView, extra: Partial<PdfSnapContent> = {}) {
  const asked: string[] = []
  const value: PdfSnapContent = {
    linework: (pageId) => {
      asked.push(pageId)
      return PAGES[pageId] ?? null
    },
    stitch: stitchSnapSource(() => view),
    ...extra,
  }
  return { value, asked }
}

const neighbourLine = (): PdfMarkup =>
  testMarkup(
    'line',
    { start: { x: 20, y: 80 }, end: { x: 30, y: 80 }, lineEnds: defaultLineEnds('line') },
    'n1',
    'page-2',
  )

const snap = (point: Point2, snapContent: PdfSnapContent, markups: PdfMarkup[] = []) =>
  pdfSnapPoint({
    document: markupHistory(markups).document,
    pageId: 'page-1',
    point,
    mmPerPixel: 0.1,
    content: snapContent,
  })

const close = (a: Point2, b: Point2) => {
  expect(a.x).toBeCloseTo(b.x, 6)
  expect(a.y).toBeCloseTo(b.y, 6)
}

describe('stitched snaps: the neighbours through their fit (STS-4)', () => {
  it("snaps to a turned, scaled neighbour's corner at its place on the active page", () => {
    const corner = toActive({ x: 10, y: 70 })
    const result = snap({ x: corner.x + 0.3, y: corner.y + 0.2 }, content(stitchView()).value)
    expect(result.glyph).toBe('endpoint')
    close(result.point, corner)
    // Its reference, mapped as well: the midpoint of the L's long leg.
    const middle = toActive({ x: 25, y: 70 })
    const mid = snap({ x: middle.x + 0.2, y: middle.y - 0.3 }, content(stitchView()).value)
    expect(mid.glyph).toBe('midpoint')
    close(mid.point, middle)
    const reference = mid.reference
    if (reference?.kind !== 'segment') throw new Error('expected a segment reference')
    close(reference.start, toActive({ x: 10, y: 70 }))
    close(reference.end, toActive({ x: 40, y: 70 }))
  })

  it("snaps to a neighbour's markup, and not to one the tab conceals", () => {
    const end = toActive({ x: 20, y: 80 })
    const near = { x: end.x + 0.2, y: end.y - 0.2 }
    const shown = snap(near, content(stitchView()).value, [neighbourLine()])
    expect(shown.glyph).toBe('endpoint')
    close(shown.point, end)
    const concealed = new Set(['n1'])
    const hidden = snap(near, content(stitchView(), { concealedIds: () => concealed }).value, [
      neighbourLine(),
    ])
    expect(hidden.glyph).toBeNull()
  })

  it("offers nothing of the neighbour's part the active cell covers", () => {
    const covered = toActive({ x: 20, y: 105 })
    const result = snap({ x: covered.x + 0.2, y: covered.y + 0.2 }, content(stitchView()).value)
    expect(result.glyph).toBeNull()
  })

  it("offers nothing of the active page's part under the neighbour's cell", () => {
    const result = snap({ x: 150.2, y: 50.2 }, content(stitchView()).value)
    expect(result.glyph).toBeNull()
    const inside = snap({ x: 50.2, y: 50.2 }, content(stitchView()).value)
    expect(inside.glyph).toBe('endpoint')
  })

  it('reads nothing of a neighbour far from the cursor', () => {
    const { value, asked } = content(stitchView())
    snap({ x: 20, y: 20 }, value)
    expect(asked).toContain('page-1')
    expect(asked).not.toContain('page-2')
    snap(toActive({ x: 10, y: 70 }), value)
    expect(asked).toContain('page-2')
  })

  it('leaves out a neighbour on another PDF', () => {
    const { value, asked } = content(stitchView('doc-2'))
    expect(pdfSnapStitchOf(stitchView('doc-2')).neighbours).toHaveLength(0)
    const corner = toActive({ x: 10, y: 70 })
    expect(snap(corner, value).glyph).toBeNull()
    expect(asked).not.toContain('page-2')
  })
})
