import { describe, expect, it } from 'vitest'
import { orderedCandidates } from '../../../editor/cursor-candidates'
import {
  plainTextFrame,
  type PdfMarkup,
  type PdfMarkupGeometryMap,
  type PdfMarkupKind,
  defaultMarkupStyle,
} from '../../model/markup'
import { boxCorners, boxFromCorners, ellipseRing, pageToBox } from './box'
import { cloudArcBeziers, cloudArcs, cloudRing } from './cloud'
import { markupDashMm } from './dash'
import { markupDrawing, trimmedPath } from './drawing'
import {
  markupBounds,
  markupCrossesRect,
  markupHitsAt,
  markupInsideRect,
  markupsInDrawOrder,
  markupsInMarquee,
} from './hits'
import { simplifyStroke, smoothStroke } from './ink'
import { lineEndShape, lineEndSizeMm } from './line-ends'
import { MARKUP_GEOMETRY } from './policy'
import { boxFittedToText, boxRichTextLayout, noteIconRing } from './text'

const close = (a: { x: number; y: number }, b: { x: number; y: number }, d = 1e-9) =>
  Math.hypot(a.x - b.x, a.y - b.y) <= d

let counter = 0
function markup<K extends PdfMarkupKind>(
  kind: K,
  geometry: PdfMarkupGeometryMap[K],
  extra: Partial<PdfMarkup> = {},
): PdfMarkup {
  counter++
  return {
    id: `m${counter}`,
    pageId: 'p1',
    kind,
    geometry,
    subject: kind,
    author: 'A',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: `2026-10-11T00:00:${String(counter % 60).padStart(2, '0')}Z`,
    modifiedAt: '2026-10-11T00:00:00Z',
    locked: false,
    style: defaultMarkupStyle(kind),
    ...extra,
  } as PdfMarkup
}

const square = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 20 },
  { x: 0, y: 20 },
]

describe('rotated boxes', () => {
  const box = { center: { x: 10, y: 5 }, widthMm: 8, heightMm: 4, rotationDeg: 90 }
  it('turns corners counter-clockwise about the centre', () => {
    const [ll, lr, ur, ul] = boxCorners(box)
    expect(close(ll, { x: 12, y: 1 })).toBe(true)
    expect(close(lr, { x: 12, y: 9 })).toBe(true)
    expect(close(ur, { x: 8, y: 9 })).toBe(true)
    expect(close(ul, { x: 8, y: 1 })).toBe(true)
  })
  it('maps page points back into the box', () => {
    expect(close(pageToBox(box, { x: 12, y: 9 }), { x: 4, y: -2 })).toBe(true)
  })
  it('builds a box from two corners in its own axes', () => {
    const b = boxFromCorners({ x: 0, y: 0 }, { x: 0, y: 10 }, 45)
    expect(b.widthMm).toBeCloseTo(Math.SQRT2 * 5 * 1)
    expect(b.heightMm).toBeCloseTo(Math.SQRT2 * 5)
    expect(boxCorners(b).some((c) => close(c, { x: 0, y: 0 }, 1e-9))).toBe(true)
  })
  it('bounds of a rotated rectangle cover its turned corners plus half the pen', () => {
    const m = markup('rectangle', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 30 },
      cloudy: false,
      arcLengthMm: 10,
    })
    const half = m.style.lineWidthMm / 2
    const corners = boxCorners((m.geometry as PdfMarkupGeometryMap['rectangle']).box)
    const b = markupBounds(m)
    expect(b.minX).toBeCloseTo(Math.min(...corners.map((c) => c.x)) - half)
    expect(b.maxY).toBeCloseTo(Math.max(...corners.map((c) => c.y)) + half)
  })
  it('ellipse rings lie on the ellipse within the tolerance', () => {
    const ring = ellipseRing({ center: { x: 0, y: 0 }, widthMm: 100, heightMm: 40, rotationDeg: 0 })
    for (const p of ring) expect((p.x / 50) ** 2 + (p.y / 20) ** 2).toBeCloseTo(1)
    expect(ring.length).toBeGreaterThanOrEqual(16)
  })
})

describe('clouds', () => {
  it('divides each edge into chords of about the arc length and closes', () => {
    const arcs = cloudArcs(square, 10)
    expect(arcs).toHaveLength(4 + 2 + 4 + 2)
    for (let i = 0; i < arcs.length; i++)
      expect(close(arcs[i].end, arcs[(i + 1) % arcs.length].start)).toBe(true)
    expect(close(arcs[0].start, square[0])).toBe(true)
  })
  it('keeps one arc per short edge and corners as chord ends', () => {
    const arcs = cloudArcs(square, 1000)
    expect(arcs).toHaveLength(4)
    expect(arcs.map((a) => a.start)).toEqual(square)
  })
  it('scallops outward for both orientations', () => {
    for (const ring of [square, [...square].reverse()]) {
      for (const arc of cloudArcs(ring, 10)) {
        const mid = arc.startAngle + arc.sweep / 2
        const p = {
          x: arc.center.x + arc.radius * Math.cos(mid),
          y: arc.center.y + arc.radius * Math.sin(mid),
        }
        const outside = p.x < 0 || p.x > 40 || p.y < 0 || p.y > 20
        expect(outside).toBe(true)
      }
    }
  })
  it('spreads chords evenly along an ellipse', () => {
    const ring = ellipseRing({ center: { x: 0, y: 0 }, widthMm: 40, heightMm: 40, rotationDeg: 0 })
    const arcs = cloudArcs(ring, 10, false)
    expect(arcs.length).toBe(Math.round((Math.PI * 40) / 10))
    const chords = arcs.map((a) => Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y))
    expect(Math.max(...chords) - Math.min(...chords)).toBeLessThan(0.2)
    expect(close(arcs.at(-1)!.end, arcs[0].start)).toBe(true)
  })
  it('flattens to a ring without a repeated point and Béziers meet the arc ends', () => {
    const arcs = cloudArcs(square, 10)
    const ring = cloudRing(arcs)
    expect(close(ring[0], ring.at(-1)!)).toBe(false)
    for (const arc of arcs) {
      const pieces = cloudArcBeziers(arc)
      expect(pieces).toHaveLength(2)
      expect(close(pieces[0][0], arc.start)).toBe(true)
      expect(close(pieces.at(-1)![3], arc.end)).toBe(true)
    }
  })
  it('a cloudy rectangle draws its cloud', () => {
    const m = markup('rectangle', {
      box: { center: { x: 20, y: 10 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
      cloudy: true,
      arcLengthMm: 10,
    })
    const ring = markupDrawing(m).strokes[0].points
    expect(ring.length).toBeGreaterThan(12)
    expect(markupBounds(m).maxY).toBeGreaterThan(20 + 4)
  })
})

describe('line ends', () => {
  const tip = { x: 10, y: 0 }
  const from = { x: 0, y: 0 }
  it('an open arrow is two strokes meeting at the tip, behind it', () => {
    const shape = lineEndShape('open', tip, from, 0.5)!
    expect(shape.closed).toBe(false)
    expect(shape.points[1]).toEqual(tip)
    expect(shape.points[0].x).toBeCloseTo(10 - lineEndSizeMm(0.5))
    expect(shape.points[0].y).toBeGreaterThan(0)
    expect(shape.points[2].y).toBeLessThan(0)
  })
  it('closed shapes are filled; none and zero-length yield nothing', () => {
    for (const end of ['closed', 'circle', 'square', 'diamond'] as const)
      expect(lineEndShape(end, tip, from, 1)).toMatchObject({ closed: true, filled: true })
    expect(lineEndShape('slash', tip, from, 1)!.points).toHaveLength(2)
    expect(lineEndShape('none', tip, from, 1)).toBeNull()
    expect(lineEndShape('open', tip, tip, 1)).toBeNull()
  })
  it('sizes follow the pen with a floor', () => {
    expect(lineEndSizeMm(0.1)).toBe(MARKUP_GEOMETRY.lineEndMinMm)
    expect(lineEndSizeMm(2)).toBe(2 * MARKUP_GEOMETRY.lineEndWidths)
  })
  it('a set size is drawn as it is, whatever the line width (ES1)', () => {
    expect(lineEndSizeMm(0.25, 3)).toBe(3)
    expect(lineEndSizeMm(2, 3)).toBe(3)
    expect(lineEndSizeMm(2, null)).toBe(lineEndSizeMm(2))
    const thin = lineEndShape('closed', tip, from, 0.25, 3)!
    const thick = lineEndShape('closed', tip, from, 2, 3)!
    expect(thin.points).toEqual(thick.points)
    expect(thin.points[0].x).toBeCloseTo(10 - 3)
    // Wider than its segment: drawn whole, never clamped (ES11).
    expect(lineEndShape('closed', tip, from, 0.25, 15)!.points[0].x).toBeCloseTo(10 - 15)
  })
  it('stops a line at a closed arrow’s base, its halo the whole line (ES12)', () => {
    const m = markup('arrow', {
      start: from,
      end: tip,
      lineEnds: ['none', 'closed'],
      endSizesMm: [null, 3],
    })
    const drawing = markupDrawing(m)
    expect(drawing.strokes[0].points.map((p) => p.x)).toEqual([0, 7])
    expect(drawing.outline[0].points).toEqual([from, tip])
    // Other ends keep the line to the tip; ends longer than the line leave only the halo.
    const open = markup('arrow', { start: from, end: tip, lineEnds: ['none', 'open'] })
    expect(markupDrawing(open).strokes[0].points).toEqual([from, tip])
    const long = markup('line', {
      start: from,
      end: tip,
      lineEnds: ['closed', 'closed'],
      endSizesMm: [6, 6],
    })
    const longDrawing = markupDrawing(long)
    expect(longDrawing.strokes.every((s) => s.closed)).toBe(true)
    expect(longDrawing.outline).toContainEqual({ points: [from, tip], closed: false })
  })
  it('trims a path along its length from either end', () => {
    const path = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    expect(trimmedPath(path, 2, 4)).toEqual([
      { x: 2, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 6 },
    ])
    expect(trimmedPath(path, 0, 12)).toEqual([
      { x: 0, y: 0 },
      { x: 8, y: 0 },
    ])
    expect(trimmedPath(path, 10, 10)).toBeNull()
  })
  it('sizes every leader end of a text box or callout by its leader end size', () => {
    const box = { center: { x: 0, y: 0 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
    const leaders = [{ side: 'right' as const, knee: { x: 16, y: 0 }, tips: [{ x: 50, y: 0 }] }]
    const sized = markup('callout', {
      box,
      ...plainTextFrame('x'),
      leaders,
      leaderEnd: 'closed',
      leaderEndSizeMm: 4,
    })
    const head = markupDrawing(sized).fills.at(-1)!.ring
    expect(Math.min(...head.map((p) => p.x))).toBeCloseTo(50 - 4)
  })
  it('an arrow markup draws its line and head', () => {
    const m = markup('arrow', { start: from, end: tip, lineEnds: ['none', 'open'] })
    expect(markupDrawing(m).strokes).toHaveLength(2)
    const closed = markup('line', { start: from, end: tip, lineEnds: ['closed', 'closed'] })
    expect(markupDrawing(closed).fills.map((f) => f.color)).toEqual(['stroke', 'stroke'])
  })
})

describe('callouts, notes and text', () => {
  it('draws every leader of a text box or callout with the end at each tip', () => {
    const box = { center: { x: 0, y: 0 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
    const leaders = [
      {
        side: 'right' as const,
        knee: { x: 16, y: 0 },
        tips: [
          { x: 50, y: 0 },
          { x: 50, y: 20 },
        ],
      },
      { side: 'top' as const, knee: { x: 0, y: 11 }, tips: [{ x: 0, y: 40 }] },
    ]
    const callout = markup('callout', { box, ...plainTextFrame('x'), leaders, leaderEnd: 'none' })
    // The box and three leader strokes (no heads).
    expect(markupDrawing(callout).strokes).toHaveLength(4)
    const textBox = markup('text-box', { box, ...plainTextFrame('x'), leaders })
    // And an open arrow at each of the three tips.
    expect(markupDrawing(textBox).strokes).toHaveLength(7)
  })
  it('text boxes lay their text out inside the padding', () => {
    const m = markup('text-box', {
      box: { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
      ...plainTextFrame('A rather long line of text that has to wrap inside the box'),
      leaders: [],
    })
    const text = markupDrawing(m).richText!
    const pad = MARKUP_GEOMETRY.textPaddingMm
    expect(text.layout.lines.length).toBeGreaterThan(1)
    // The layout's origin is the box's top-left corner; the text starts inside the padding.
    expect(text.at.x).toBeCloseTo(30)
    expect(text.at.y).toBeCloseTo(60)
    expect(text.layout.glyphRuns[0].x).toBeCloseTo(pad)
    expect(text.layout.lines[0].top).toBeCloseTo(-pad)
    for (const line of text.layout.lines) expect(line.x + line.widthMm).toBeLessThan(40 - pad)
  })
  it('Fit box to text takes the longest line’s width and the height it needs, top-left kept', () => {
    const font = defaultMarkupStyle('text-box').font!
    const pad = MARKUP_GEOMETRY.textPaddingMm
    const box = { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 30, rotationDeg: 0 }
    const frame = { box, ...plainTextFrame('A rather long line of text\nshort') }
    const fitted = boxFittedToText(frame, font)
    const layout = boxRichTextLayout({ ...frame, box: fitted }, font)
    // One line per paragraph, the first reaching the right padding.
    expect(layout.lines).toHaveLength(2)
    expect(layout.lines[0].x + layout.lines[0].widthMm).toBeCloseTo(fitted.widthMm - pad, 1)
    expect(fitted.heightMm).toBeCloseTo(layout.fitHeightMm)
    expect(fitted.heightMm).toBeLessThan(30)
    expect(fitted.center.x - fitted.widthMm / 2).toBeCloseTo(30)
    expect(fitted.center.y + fitted.heightMm / 2).toBeCloseTo(65)
    // Fitted again, it stays.
    expect(boxFittedToText({ ...frame, box: fitted }, font)).toBe(fitted)
  })
  it('a note icon hangs from its anchor', () => {
    const ring = noteIconRing({ x: 10, y: 100 })
    expect(Math.min(...ring.map((p) => p.y))).toBeCloseTo(100 - MARKUP_GEOMETRY.noteIconMm)
    expect(Math.max(...ring.map((p) => p.x))).toBeCloseTo(10 + MARKUP_GEOMETRY.noteIconMm)
  })
})

describe('ink', () => {
  it('simplifies collinear samples to their ends and keeps corners', () => {
    const line = Array.from({ length: 11 }, (_, i) => ({ x: i, y: 0 }))
    expect(simplifyStroke(line, 0.1)).toEqual([line[0], line[10]])
    const corner = [...line, { x: 10, y: 10 }]
    expect(simplifyStroke(corner, 0.1)).toHaveLength(3)
  })
  it('smoothing keeps both ends', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    const smooth = smoothStroke(points, 2)
    expect(smooth[0]).toEqual(points[0])
    expect(smooth.at(-1)).toEqual(points[2])
    expect(smooth.length).toBeGreaterThan(3)
  })
})

describe('dashes', () => {
  it('scales with the pen and has four values for dash-dot', () => {
    expect(markupDashMm('solid', 1)).toBeNull()
    expect(markupDashMm('dashed', 1)).toEqual([8, 4])
    expect(markupDashMm('dash-dot', 1)).toHaveLength(4)
  })
})

describe('picking', () => {
  const line = markup('line', {
    start: { x: 0, y: 0 },
    end: { x: 100, y: 0 },
    lineEnds: ['none', 'none'],
  })
  const filled = markup('rectangle', {
    box: { center: { x: 50, y: 10 }, widthMm: 40, heightMm: 40, rotationDeg: 0 },
    cloudy: false,
    arcLengthMm: 10,
  })
  filled.style.fillColor = '#00ff00'
  const hollow = markup('ellipse', {
    box: { center: { x: 200, y: 200 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
    cloudy: false,
    arcLengthMm: 10,
  })
  const textBox = markup('text-box', {
    box: { center: { x: 300, y: 300 }, widthMm: 40, heightMm: 20, rotationDeg: 0 },
    ...plainTextFrame('Hi'),
    leaders: [],
  })
  textBox.style.strokeColor = null
  const other = markup(
    'line',
    { start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, lineEnds: ['none', 'none'] },
    {
      pageId: 'p2',
    },
  )
  const page = { id: 'p1', markups: [filled, line, hollow, textBox, other] }

  it('hits an edge within the pixel tolerance and orders by draw order', () => {
    const hits = markupHitsAt(page, { x: 50, y: 0.5 }, 0.25)
    const ordered = orderedCandidates(hits)
    // The line's edge beats the rectangle's fill.
    expect(ordered.map((c) => c.itemId)).toEqual([line.id, filled.id])
    expect(hits.find((h) => h.itemId === filled.id)!.hit).toBe('fill')
    expect(markupHitsAt(page, { x: 50, y: -15 }, 0.25)).toEqual([])
  })
  it('a hollow shape picks on its outline only; a box anywhere inside', () => {
    expect(markupHitsAt(page, { x: 200, y: 200 }, 0.25)).toEqual([])
    expect(markupHitsAt(page, { x: 220, y: 200 }, 0.25)[0]).toMatchObject({
      itemId: hollow.id,
      hit: 'edge',
    })
    expect(markupHitsAt(page, { x: 300, y: 300 }, 0.25)[0]).toMatchObject({
      itemId: textBox.id,
      hit: 'box',
    })
  })
  it('skips other pages and hidden layers', () => {
    expect(markupsInDrawOrder(page).map((m) => m.id)).not.toContain(other.id)
    const hidden = { ...page, hiddenLayerIds: new Set(['markups']) }
    expect(markupHitsAt(hidden, { x: 50, y: 0 }, 0.25)).toEqual([])
  })
  it('later markups draw and pick on top', () => {
    const a = markup('line', {
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      lineEnds: ['none', 'none'],
    })
    const b = markup('line', {
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      lineEnds: ['none', 'none'],
    })
    const hits = orderedCandidates(
      markupHitsAt({ id: 'p1', markups: [a, b] }, { x: 5, y: 0 }, 0.25),
    )
    expect(hits[0].itemId).toBe(b.id)
  })
})

describe('a Length with witness starts', () => {
  const line = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, offsetMm: 10 }
  const hitsOn = (length: PdfMarkup, at: { x: number; y: number }) =>
    markupHitsAt({ id: 'p1', markups: [length] }, at, 0.1)

  it('picks and bounds its witness lines from their starts', () => {
    const started = markup('measure-length', { ...line, witnessAMm: -30, witnessBMm: 25 })
    expect(hitsOn(started, { x: 0, y: -20 }).length).toBeGreaterThan(0)
    expect(hitsOn(started, { x: 100, y: 20 }).length).toBeGreaterThan(0)
    // Past the start, nothing is drawn.
    expect(hitsOn(started, { x: 0, y: -35 })).toEqual([])
    const width = started.style.lineWidthMm / 2
    const bounds = markupBounds(started)
    expect(bounds.minY).toBeCloseTo(-30 - width)
    expect(bounds.maxY).toBeCloseTo(25 + width)
  })

  it('picks a witness line that starts off the measured line only from there', () => {
    const started = markup('measure-length', { ...line, witnessAMm: 8, witnessBMm: 8 })
    expect(hitsOn(started, { x: 0, y: 4 })).toEqual([])
    expect(hitsOn(started, { x: 0, y: 9 }).length).toBeGreaterThan(0)
  })

  it('has the bounds of a Length without them at 0', () => {
    const zero = markup('measure-length', { ...line, witnessAMm: 0, witnessBMm: 0 })
    expect(markupBounds(zero)).toEqual(markupBounds(markup('measure-length', line)))
  })
})

describe('marquee', () => {
  const line = markup('line', {
    start: { x: 10, y: 10 },
    end: { x: 30, y: 10 },
    lineEnds: ['none', 'none'],
  })
  const box = markup('text-box', {
    box: { center: { x: 100, y: 100 }, widthMm: 60, heightMm: 60, rotationDeg: 0 },
    ...plainTextFrame('x'),
    leaders: [],
  })
  const page = { id: 'p1', markups: [line, box] }
  it('window takes markups wholly inside', () => {
    expect(markupInsideRect(line, { minX: 0, minY: 0, maxX: 40, maxY: 20 })).toBe(true)
    expect(markupsInMarquee(page, { minX: 0, minY: 0, maxX: 20, maxY: 20 }, 'window')).toEqual([])
  })
  it('crossing takes markups the rectangle touches or lies within', () => {
    expect(markupsInMarquee(page, { minX: 0, minY: 0, maxX: 20, maxY: 20 }, 'crossing')).toEqual([
      line.id,
    ])
    expect(markupCrossesRect(box, { minX: 95, minY: 95, maxX: 105, maxY: 105 })).toBe(true)
    expect(markupCrossesRect(line, { minX: 0, minY: 12, maxX: 40, maxY: 20 })).toBe(false)
  })
})
