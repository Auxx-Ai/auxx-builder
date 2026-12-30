import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { PDF_VECTOR_ART_MAX_NUMBERS } from '../../model/stamp'
import { vectorArtErrors } from '../../model/vector-art'
import { vectorArtNumbers } from './art'
import { drawnArt, SIGNATURE_PEN_WIDTH_FRACTIONS, signaturePenWidthPx } from './draw'

/** Every point of the art with half the stroke width around it lies inside the box. */
function expectInkInside(art: NonNullable<ReturnType<typeof drawnArt>>) {
  const half = art.strokeWidth / 2
  for (const path of art.paths)
    for (let i = 0; i < path.length; i += 2) {
      expect(path[i]).toBeGreaterThanOrEqual(half - 1e-9)
      expect(path[i]).toBeLessThanOrEqual(art.width - half + 1e-9)
      expect(path[i + 1]).toBeGreaterThanOrEqual(half - 1e-9)
      expect(path[i + 1]).toBeLessThanOrEqual(art.height - half + 1e-9)
    }
}

describe('signature pen widths', () => {
  it('scale with the field and grow from fine to bold', () => {
    expect(signaturePenWidthPx('medium', 200)).toBe(4)
    expect(signaturePenWidthPx('fine', 200)).toBeLessThan(signaturePenWidthPx('medium', 200))
    expect(signaturePenWidthPx('medium', 200)).toBeLessThan(signaturePenWidthPx('bold', 200))
    expect(Object.keys(SIGNATURE_PEN_WIDTH_FRACTIONS)).toEqual(['fine', 'medium', 'bold'])
  })

  it('are never thinner than a pixel', () => {
    expect(signaturePenWidthPx('fine', 20)).toBe(1)
  })
})

describe('drawnArt', () => {
  it('returns null without ink', () => {
    expect(drawnArt([], 4)).toBeNull()
    expect(drawnArt([[]], 4)).toBeNull()
    expect(drawnArt([[{ x: Number.NaN, y: 1 }]], 4)).toBeNull()
    expect(drawnArt([[{ x: 1, y: 1 }]], 0)).toBeNull()
  })

  it('flips y, crops to the ink with half the pen around it and normalizes the height', () => {
    // A straight stroke from the top left (field y down) to the bottom right, pen 4 px.
    const art = drawnArt(
      [
        [
          { x: 10, y: 20 },
          { x: 106, y: 66 },
        ],
      ],
      4,
    )!
    // Ink box: 96 + 4 by 46 + 4 px, scaled by 100 / 50.
    expect(art).toEqual({
      paint: 'stroke',
      width: 200,
      height: 100,
      strokeWidth: 8,
      paths: [[4, 96, 196, 4]],
    })
    expect(vectorArtErrors(art, 'art')).toEqual([])
  })

  it('keeps a tap as a path of two equal points', () => {
    const art = drawnArt([[{ x: 30, y: 30 }]], 5)!
    expect(art).toEqual({
      paint: 'stroke',
      width: 100,
      height: 100,
      strokeWidth: 100,
      paths: [[50, 50, 50, 50]],
    })
    expect(vectorArtErrors(art, 'art')).toEqual([])
  })

  it('keeps a dot beside a stroke (an i with its dot)', () => {
    const art = drawnArt(
      [
        [
          { x: 50, y: 40 },
          { x: 50, y: 100 },
        ],
        [
          { x: 50, y: 20 },
          { x: 50, y: 20 },
        ],
      ],
      4,
    )!
    expect(art.paths).toHaveLength(2)
    expect(art.paths[1]).toHaveLength(4)
    expect(art.paths[1].slice(0, 2)).toEqual(art.paths[1].slice(2))
    // The dot is the highest ink: half the stroke width under the box's top.
    expect(art.paths[1][1]).toBeCloseTo(100 - art.strokeWidth / 2, 2)
    expectInkInside(art)
  })

  it('drops samples on a straight line and keeps the ends', () => {
    const line: Point2[] = Array.from({ length: 200 }, (_, i) => ({ x: i, y: 50 + i / 2 }))
    const art = drawnArt([line], 2)!
    expect(art.paths).toHaveLength(1)
    expect(art.paths[0]).toHaveLength(4)
    expectInkInside(art)
  })

  it('smooths the corners of the sampling but keeps the ends', () => {
    // A right angle: smoothing cuts the corner, so the corner point itself is gone.
    const art = drawnArt(
      [
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
      ],
      4,
    )!
    const path = art.paths[0]
    expect(path.length).toBeGreaterThan(6)
    // Ends: the top left and the bottom right of the ink (y up).
    expect(path.slice(0, 2)).toEqual([art.strokeWidth / 2, 100 - art.strokeWidth / 2])
    expect(path.slice(-2)).toEqual([art.width - art.strokeWidth / 2, art.strokeWidth / 2])
    // No point sits in the sharp corner (top right) any more.
    const corner = [art.width - art.strokeWidth / 2, 100 - art.strokeWidth / 2]
    for (let i = 0; i < path.length; i += 2)
      expect(Math.hypot(path[i] - corner[0], path[i + 1] - corner[1])).toBeGreaterThan(1)
    expectInkInside(art)
  })

  it('rounds coordinates to two decimals', () => {
    const wave: Point2[] = Array.from({ length: 300 }, (_, i) => ({
      x: i * 1.37,
      y: 80 + 31.7 * Math.sin(i / 9),
    }))
    const art = drawnArt([wave], 3.3)!
    for (const value of [art.width, art.strokeWidth, ...art.paths.flat()])
      expect(Math.abs(value * 100 - Math.round(value * 100))).toBeLessThan(1e-6)
    expect(art.height).toBe(100)
    expectInkInside(art)
    expect(vectorArtErrors(art, 'art')).toEqual([])
  })

  it('simplifies harder to stay under the numbers cap', () => {
    // Noise no tolerance near the usual one can remove: 40 strokes of 600 jagged samples.
    let seed = 7
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const strokes: Point2[][] = Array.from({ length: 40 }, (_, s) =>
      Array.from({ length: 600 }, (_, i) => ({ x: i * 2, y: s * 8 + random() * 6 })),
    )
    const art = drawnArt(strokes, 2)!
    expect(art.paths).toHaveLength(40)
    expect(vectorArtNumbers(art)).toBeLessThanOrEqual(PDF_VECTOR_ART_MAX_NUMBERS)
    expect(vectorArtErrors(art, 'art')).toEqual([])
  })

  it('drops strokes that do not fit even as dots', () => {
    const dots: Point2[][] = Array.from({ length: 12_000 }, (_, i) => [
      { x: i % 400, y: Math.floor(i / 400) * 3 },
    ])
    const art = drawnArt(dots, 1)!
    expect(vectorArtNumbers(art)).toBe(PDF_VECTOR_ART_MAX_NUMBERS)
  })
})
