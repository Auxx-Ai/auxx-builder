import { describe, expect, it } from 'vitest'
import { ANNOTATION_SIZING } from '../config/editor-policy'
import {
  DRAFTING_FILL_PATTERNS,
  FILL_PATTERN_GEOMETRY,
  fillPatternDotRadius,
  fillPatternElements,
  fillPatternLineAlpha,
  fillPatternParams,
  fillPatternThumbnail,
  isDraftingFillPattern,
  REGION_FILL_PATTERNS,
} from './fill-patterns'

const box = { minX: 1, minY: 2, maxX: 21, maxY: 12 }

describe('shared fill patterns (FP-0)', () => {
  it('lists the drafting patterns as every pattern but none and solid', () => {
    expect(DRAFTING_FILL_PATTERNS).toEqual(
      REGION_FILL_PATTERNS.filter((p) => p !== 'none' && p !== 'solid'),
    )
    expect(isDraftingFillPattern('concrete')).toBe(true)
    expect(isDraftingFillPattern('solid')).toBe(false)
    expect(isDraftingFillPattern('custom')).toBe(false)
  })

  it('describes each pattern as the builder did', () => {
    expect(fillPatternParams('none', 3, 45)).toEqual({ kind: 'none' })
    expect(fillPatternParams('solid', 3, 45)).toEqual({ kind: 'solid' })
    const diagonal = fillPatternParams('diagonal', 3, 45)
    expect(diagonal).toMatchObject({ kind: 'lines', spacingMm: 3 })
    if (diagonal.kind === 'lines') expect(diagonal.anglesRad[0]).toBeCloseTo(Math.PI / 4)
    const cross = fillPatternParams('cross-hatch', 2, 0)
    expect(cross).toMatchObject({ kind: 'lines', anglesRad: [0, Math.PI / 2] })
    expect(fillPatternParams('horizontal', 2, 30)).toMatchObject({ anglesRad: [0] })
    expect(fillPatternParams('grid', 2, 30)).toMatchObject({ anglesRad: [0, Math.PI / 2] })
    expect(fillPatternParams('dots', 2, 30)).toEqual({ kind: 'dots', spacingMm: 2 })
    expect(fillPatternParams('brick', 2, 90)).toMatchObject({ kind: 'motif', spacingMm: 2 })
  })

  it('anchors line families at the origin: line k lies k × spacing away', () => {
    const elements = fillPatternElements(fillPatternParams('horizontal', 3, 0), box)
    expect(elements.kind).toBe('elements')
    if (elements.kind !== 'elements') return
    expect(elements.lines.map(([a]) => a.y)).toEqual([3, 6, 9, 12])
    for (const [a, b] of elements.lines) {
      expect(a.x).toBeCloseTo(1)
      expect(b.x).toBeCloseTo(21)
    }
    // A box shifted by a whole spacing has the same lines, shifted.
    const shifted = fillPatternElements(fillPatternParams('horizontal', 3, 0), {
      ...box,
      minY: box.minY + 3,
      maxY: box.maxY + 3,
    })
    if (shifted.kind === 'elements') expect(shifted.lines.map(([a]) => a.y)).toEqual([6, 9, 12, 15])
  })

  it('puts dots on the spacing grid and motifs on tiles turned by the angle', () => {
    const dots = fillPatternElements(fillPatternParams('dots', 5, 0), box)
    expect(dots.kind === 'elements' && dots.dots).toEqual([
      { x: 5, y: 5 },
      { x: 5, y: 10 },
      { x: 10, y: 5 },
      { x: 10, y: 10 },
      { x: 15, y: 5 },
      { x: 15, y: 10 },
      { x: 20, y: 5 },
      { x: 20, y: 10 },
    ])
    const tiles = fillPatternElements(fillPatternParams('tiles', 5, 0), box)
    expect(tiles.kind).toBe('elements')
    if (tiles.kind === 'elements') {
      expect(tiles.lines.length).toBeGreaterThan(0)
      // Every stroke of the square tiles lies on the 5 mm grid.
      for (const [a, b] of tiles.lines)
        for (const v of [a.x, a.y, b.x, b.y])
          expect(Math.abs(v / 5 - Math.round(v / 5))).toBeLessThan(1e-9)
    }
    expect(fillPatternDotRadius(1)).toBeCloseTo(0.2)
    expect(fillPatternDotRadius(100)).toBeLessThan(1)
  })

  it('is a tint past the element limit, and none and solid as themselves', () => {
    expect(fillPatternElements(fillPatternParams('dots', 0.01, 0), box)).toEqual({
      kind: 'tint',
      coverage: ANNOTATION_SIZING.patternTintOpacity,
    })
    expect(fillPatternElements(fillPatternParams('grid', 1, 0), box, 10).kind).toBe('tint')
    expect(fillPatternElements(fillPatternParams('none', 1, 0), box)).toEqual({ kind: 'none' })
    expect(fillPatternElements(fillPatternParams('solid', 1, 0), box)).toEqual({ kind: 'solid' })
    expect(FILL_PATTERN_GEOMETRY.maxElements).toBe(20000)
  })

  it('fades lines too close on screen to the tint coverage', () => {
    expect(fillPatternLineAlpha(10, 1)).toBe(1)
    expect(fillPatternLineAlpha(ANNOTATION_SIZING.minPatternPx, 1)).toBe(1)
    const alpha = fillPatternLineAlpha(2, 1)
    expect(alpha * (1 / 2)).toBeCloseTo(ANNOTATION_SIZING.patternTintOpacity)
    expect(fillPatternLineAlpha(0.5, 1)).toBeCloseTo(ANNOTATION_SIZING.patternTintOpacity)
  })

  it('draws thumbnails: lines for hatches and motifs, dots for dots, nothing for solid', () => {
    expect(fillPatternThumbnail('diagonal').lines.length).toBeGreaterThan(0)
    expect(fillPatternThumbnail('concrete').lines.length).toBeGreaterThan(0)
    expect(fillPatternThumbnail('dots')).toEqual({
      lines: [],
      dots: [2, 6, 10].flatMap((x) => [2, 6, 10].map((y) => [x, y])),
    })
    expect(fillPatternThumbnail('solid')).toEqual({ lines: [], dots: [] })
  })
})
