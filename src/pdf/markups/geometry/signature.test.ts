import { describe, expect, it } from 'vitest'
import { testMarkup } from '../../commands/test-fixtures'
import type { PdfMarkup, PdfMarkupBox } from '../../model/markup'
import type { PdfStampSource, PdfVectorArt } from '../../model/stamp'
import { boxCorners } from './box'
import { markupDrawing, markupRoleColor } from './drawing'
import { markupBounds, markupCrossesRect, markupHit } from './hits'
import { signatureArtDrawing, signatureDefaultSizeMm, vectorArtAspect } from './signature'

const DRAWN: PdfVectorArt = {
  paint: 'stroke',
  width: 100,
  height: 20,
  strokeWidth: 2,
  paths: [
    [0, 0, 100, 20],
    [50, 10, 50, 10],
  ],
}
/** An "o" (a ring with its counter, wound the other way) and a bar. */
const TYPED: PdfVectorArt = {
  paint: 'fill',
  width: 100,
  height: 50,
  shapes: [
    [
      [0, 0, 0, 50, 40, 50, 40, 0],
      [10, 10, 30, 10, 30, 40, 10, 40],
    ],
    [[60, 0, 100, 0, 100, 10, 60, 10]],
  ],
}

const signature = (
  art: PdfStampSource extends infer S ? (S extends { art: infer A } ? A : never) : never,
  box: PdfMarkupBox,
  strokeColor: string | null = '#0000ff',
): PdfMarkup => {
  const markup = testMarkup('stamp', {
    box,
    source: { kind: 'signature', name: 'Ann Lee', mark: 'signature', art },
  })
  return { ...markup, subject: 'Signature', style: { ...markup.style, strokeColor } }
}

const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9)
  expect(a.y).toBeCloseTo(b.y, 9)
}

describe('signature art in a box', () => {
  it('stretches stroke art over the box and scales the width by the height', () => {
    const box = { center: { x: 100, y: 50 }, widthMm: 50, heightMm: 30, rotationDeg: 0 }
    const { strokes, fills } = signatureArtDrawing(box, DRAWN)
    expect(fills).toEqual([])
    expect(strokes).toHaveLength(2)
    // The art's lower-left corner is the box's, its upper-right the box's.
    near(strokes[0].points[0], { x: 75, y: 35 })
    near(strokes[0].points[1], { x: 125, y: 65 })
    // 2 art units × (30 mm ÷ 20 art units).
    expect(strokes[0].widthMm).toBeCloseTo(3, 9)
    // A dot keeps two points, a hair apart, so round caps have a direction.
    const [a, b] = strokes[1].points
    near(a, { x: 100, y: 50 })
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(0)
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.05)
  })

  it('maps fill art with its holes into a turned box', () => {
    // Turned a quarter: the box's own x runs up the page.
    const box = { center: { x: 100, y: 50 }, widthMm: 40, heightMm: 20, rotationDeg: 90 }
    const { strokes, fills } = signatureArtDrawing(box, TYPED)
    expect(strokes).toEqual([])
    expect(fills.map((shape) => shape.map((ring) => ring.length))).toEqual([[4, 4], [4]])
    const [lowerLeft, lowerRight, upperRight, upperLeft] = boxCorners(box)
    const [outer, counter] = fills[0]
    near(outer[0], lowerLeft)
    near(outer[1], upperLeft)
    // The counter's first point: art (10, 10) is 4 mm along and 4 mm up in the box.
    near(counter[0], { x: 100 + 10 - 4, y: 50 - 20 + 4 })
    near(fills[1][0][1], lowerRight)
    expect(upperRight.x).toBeCloseTo(90, 9)
  })

  it('places a mark at its default height with the width by its aspect', () => {
    expect(vectorArtAspect(DRAWN)).toBe(5)
    expect(signatureDefaultSizeMm('signature', 5)).toEqual({ widthMm: 60, heightMm: 12 })
    expect(signatureDefaultSizeMm('initials', 1.5)).toEqual({ widthMm: 12, heightMm: 8 })
    expect(signatureDefaultSizeMm('initials', Number.NaN)).toEqual({ widthMm: 8, heightMm: 8 })
  })
})

describe('a signature stamp as a drawing', () => {
  const box = { center: { x: 100, y: 50 }, widthMm: 50, heightMm: 30, rotationDeg: 30 }

  it('draws stroke art solid in the ink color, the halo and picks by its box', () => {
    const markup = signature(DRAWN, box)
    const drawing = markupDrawing(markup)
    expect(drawing.fills).toEqual([])
    expect(drawing.strokes).toHaveLength(2)
    for (const stroke of drawing.strokes)
      expect(stroke).toMatchObject({ closed: false, patterned: false, color: 'ink', widthMm: 3 })
    // The box alone: no art point joins the outline.
    expect(drawing.outline).toEqual([{ points: boxCorners(box), closed: true }])
    expect(drawing.boxes).toEqual([boxCorners(box)])
    expect(drawing.richText).toBeNull()
    expect(markupDrawing(markup)).toBe(drawing)
  })

  it('draws fill art as shapes with their other rings', () => {
    const drawing = markupDrawing(signature(TYPED, box))
    expect(drawing.strokes).toEqual([])
    expect(drawing.fills.map((fill) => [fill.color, fill.otherRings?.length ?? 0])).toEqual([
      ['ink', 1],
      ['ink', 0],
    ])
    expect('otherRings' in drawing.fills[1]).toBe(false)
  })

  it('takes the stroke color, black without one', () => {
    expect(markupRoleColor(signature(DRAWN, box).style, 'ink')).toBe('#0000ff')
    expect(markupRoleColor(signature(DRAWN, box, null).style, 'ink')).toBe('#000000')
    expect(markupRoleColor(signature(DRAWN, box, null).style, 'stroke')).toBeNull()
  })

  it('picks anywhere inside the box and bounds by it', () => {
    const flat = { ...box, rotationDeg: 0 }
    const markup = signature(TYPED, flat)
    // Inside the counter of the "o" and in the gap between the shapes: still the box.
    expect(markupHit(markup, { x: 85, y: 50 }, 0.5)).toEqual({ hit: 'box', distanceMm: 0 })
    expect(markupHit(markup, { x: 100, y: 62 }, 0.5)).toEqual({ hit: 'box', distanceMm: 0 })
    expect(markupHit(markup, { x: 100, y: 70 }, 0.5)).toBeNull()
    expect(markupBounds(markup)).toEqual({ minX: 75, minY: 35, maxX: 125, maxY: 65 })
    expect(markupCrossesRect(markup, { minX: 99, minY: 49, maxX: 101, maxY: 51 })).toBe(true)
    expect(markupCrossesRect(markup, { minX: 130, minY: 49, maxX: 140, maxY: 51 })).toBe(false)
  })

  it('leaves a picture signature to the picture layer: a box, as a custom stamp', () => {
    const markup = signature({ assetId: 'f'.repeat(64), mediaType: 'image/png' }, box)
    const drawing = markupDrawing(markup)
    expect(drawing.fills).toEqual([])
    expect(drawing.strokes).toEqual([])
    expect(drawing.boxes).toEqual([boxCorners(box)])
  })
})
