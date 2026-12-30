import { describe, expect, it } from 'vitest'
import { signedArea } from '../../../geometry/vec2'
import {
  type GlyphPathCommand,
  glyphRings,
  layoutGlyphs,
  missingCharacters,
  outlineArt,
  type SignatureFont,
  signatureLine,
  typedArt,
} from './type'

const move = (x: number, y: number): GlyphPathCommand => ({ command: 'moveTo', args: [x, y] })
const line = (x: number, y: number): GlyphPathCommand => ({ command: 'lineTo', args: [x, y] })
const close: GlyphPathCommand = { command: 'closePath', args: [] }

/** A square of `size` font units at the glyph's origin. */
const square = (size: number): GlyphPathCommand[] => [
  move(0, 0),
  line(size, 0),
  line(size, size),
  line(0, size),
  close,
]

/** An "O": an outer square with an inner one wound the other way. */
const ring = (): GlyphPathCommand[] => [
  ...square(1000),
  move(250, 250),
  line(250, 750),
  line(750, 750),
  line(750, 250),
  close,
]

describe('glyphRings', () => {
  it('turns lines into closed rings without repeating the first point', () => {
    const rings = glyphRings(
      [...square(10), move(0, 0), line(5, 0), line(5, 5), line(0, 0)],
      0,
      0,
      1,
    )
    expect(rings).toEqual([
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      // Not closed by a command, and its last point repeats the first.
      [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 5, y: 5 },
      ],
    ])
  })

  it('moves the glyph to its place on the line', () => {
    expect(glyphRings(square(10), 100, -20, 1)[0][2]).toEqual({ x: 110, y: -10 })
  })

  it('drops contours of fewer than three points', () => {
    expect(glyphRings([move(0, 0), line(5, 5), close, move(1, 1), close], 0, 0, 1)).toEqual([])
  })

  it('flattens a quadratic curve within the tolerance', () => {
    // A parabola from (0,0) to (100,0) with its apex at (50,50).
    const commands: GlyphPathCommand[] = [
      move(0, 0),
      { command: 'quadraticCurveTo', args: [50, 100, 100, 0] },
      close,
    ]
    const tolerance = 0.5
    const [points] = glyphRings(commands, 0, 0, tolerance)
    expect(points.length).toBeGreaterThan(5)
    expect(points.length).toBeLessThan(20)
    // Every point lies on the curve y = x (100 - x) / 50, and so does every chord's middle, nearly.
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]
      const b = points[i + 1]
      expect(a.y).toBeCloseTo((a.x * (100 - a.x)) / 50, 9)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      expect(Math.abs((mid.x * (100 - mid.x)) / 50 - mid.y)).toBeLessThanOrEqual(tolerance)
    }
    // A finer tolerance takes more points.
    expect(glyphRings(commands, 0, 0, 0.05)[0].length).toBeGreaterThan(points.length)
  })

  it('flattens a cubic curve to its end point', () => {
    const [points] = glyphRings(
      [move(0, 0), { command: 'bezierCurveTo', args: [0, 100, 100, 100, 100, 0] }, close],
      0,
      0,
      0.5,
    )
    expect(points.length).toBeGreaterThan(5)
    expect(points.at(-1)).toEqual({ x: 100, y: 0 })
    // The curve's top is at three quarters of the control points' height.
    expect(Math.max(...points.map((p) => p.y))).toBeGreaterThan(74)
    expect(Math.max(...points.map((p) => p.y))).toBeLessThanOrEqual(75)
  })
})

describe('outlineArt', () => {
  it('returns null without ink', () => {
    expect(outlineArt([])).toBeNull()
    expect(outlineArt([{ commands: [], x: 0, y: 0 }])).toBeNull()
  })

  it('makes one shape per glyph, keeping a hole as a second ring wound the other way', () => {
    const art = outlineArt([
      { commands: ring(), x: 0, y: 0 },
      { commands: [], x: 1000, y: 0 }, // a space
      { commands: square(500), x: 1500, y: 0 },
    ])!
    expect(art).toEqual({
      paint: 'fill',
      width: 200,
      height: 100,
      shapes: [
        [
          [0, 0, 100, 0, 100, 100, 0, 100],
          [25, 25, 25, 75, 75, 75, 75, 25],
        ],
        [[150, 0, 200, 0, 200, 50, 150, 50]],
      ],
    })
    const area = (path: number[]) =>
      signedArea(
        Array.from({ length: path.length / 2 }, (_, i) => ({ x: path[2 * i], y: path[2 * i + 1] })),
      )
    expect(Math.sign(area(art.shapes[0][0]))).toBe(-Math.sign(area(art.shapes[0][1])))
  })

  it('crops to the ink: a descender moves the box, not the glyphs apart', () => {
    const art = outlineArt([
      { commands: square(100), x: 50, y: 0 },
      { commands: square(100), x: 250, y: -100 },
    ])!
    // Ink from x 50 to 350 and y -100 to 100: 300 by 200 font units.
    expect(art.width).toBe(150)
    expect(art.shapes[0][0]).toEqual([0, 50, 50, 50, 50, 100, 0, 100])
    expect(art.shapes[1][0]).toEqual([100, 0, 150, 0, 150, 50, 100, 50])
  })
})

describe('with a font', () => {
  /** A font of squares: every character but the space is a square, advancing 1200 units. */
  const font: SignatureFont = {
    layout: (text) => ({
      glyphs: [...text].map((c) => ({ path: { commands: c === ' ' ? [] : square(1000) } })),
      positions: [...text].map(() => ({ xAdvance: 1200, yAdvance: 0, xOffset: 0, yOffset: 0 })),
    }),
    hasGlyphForCodePoint: (codePoint) => codePoint < 128,
  }

  it('lays text out as one trimmed line', () => {
    expect(signatureLine('  Ada \n Lovelace ')).toBe('Ada Lovelace')
  })

  it('places glyphs by their advances and offsets', () => {
    const offset: SignatureFont = {
      ...font,
      layout: () => ({
        glyphs: [{ path: { commands: square(10) } }, { path: { commands: square(10) } }],
        positions: [
          { xAdvance: 100, yAdvance: 5, xOffset: 0, yOffset: 0 },
          { xAdvance: 100, yAdvance: 0, xOffset: -7, yOffset: 3 },
        ],
      }),
    }
    expect(layoutGlyphs(offset, 'ab').map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 0, y: 0 },
      { x: 93, y: 8 },
    ])
  })

  it('types text into one shape per inked glyph', () => {
    const art = typedArt(font, ' A B ')!
    expect(art.shapes).toHaveLength(2)
    expect(art.width).toBe(340)
    expect(art.height).toBe(100)
  })

  it('returns null for blank text', () => {
    expect(typedArt(font, '')).toBeNull()
    expect(typedArt(font, ' \n ')).toBeNull()
  })

  it('names the characters the font lacks', () => {
    expect(missingCharacters(font, 'Zoë Łoś')).toEqual(['ë', 'Ł', 'ś'])
    expect(missingCharacters(font, 'Zoe Los')).toEqual([])
  })
})
