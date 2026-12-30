import { describe, expect, it } from 'vitest'
import type { LineworkPathStyle } from '../../integrations/pdf/linework'
import { detectShxText, shxFromAnnotations, shxNoTextMask, shxText } from './shx-text'
import { DrawnPage } from './test-fixtures'

/** Stroke glyphs in a unit box (0.7 wide, 1 high): each a list of polylines. */
const FONT: Record<string, [number, number][][]> = {
  A: [
    [
      [0, 0],
      [0.35, 1],
      [0.7, 0],
    ],
    [
      [0.17, 0.45],
      [0.53, 0.45],
    ],
  ],
  E: [
    [
      [0.7, 1],
      [0, 1],
      [0, 0],
      [0.7, 0],
    ],
    [
      [0, 0.5],
      [0.5, 0.5],
    ],
  ],
  L: [
    [
      [0, 1],
      [0, 0],
      [0.6, 0],
    ],
  ],
  N: [
    [
      [0, 0],
      [0, 1],
      [0.7, 0],
      [0.7, 1],
    ],
  ],
  T: [
    [
      [0, 1],
      [0.7, 1],
    ],
    [
      [0.35, 1],
      [0.35, 0],
    ],
  ],
  W: [
    [
      [0, 1],
      [0.18, 0],
      [0.35, 0.6],
      [0.52, 0],
      [0.7, 1],
    ],
  ],
  Y: [
    [
      [0, 1],
      [0.35, 0.5],
      [0.7, 1],
    ],
    [
      [0.35, 0.5],
      [0.35, 0],
    ],
  ],
  P: [
    [
      [0, 0],
      [0, 1],
      [0.6, 1],
      [0.7, 0.85],
      [0.7, 0.65],
      [0.6, 0.5],
      [0, 0.5],
    ],
  ],
  '1': [
    [
      [0.35, 0],
      [0.35, 1],
    ],
  ],
  '4': [
    [
      [0.5, 0],
      [0.5, 1],
      [0, 0.3],
      [0.7, 0.3],
    ],
  ],
  '-': [
    [
      [0.1, 0.5],
      [0.6, 0.5],
    ],
  ],
}

/**
 * `text` drawn as SHX does, one painted path per glyph, from (x, y) at height `h`; turned 90°
 * counterclockwise when `vertical` (reads bottom to top).
 */
function shx(
  page: DrawnPage,
  text: string,
  x: number,
  y: number,
  h = 2.5,
  options: { vertical?: boolean; style?: Partial<LineworkPathStyle> } = {},
) {
  const advance = h * 0.95
  ;[...text].forEach((ch, k) => {
    if (ch === ' ') return
    const ox = k * advance
    const at = ([u, v]: [number, number]): [number, number] =>
      options.vertical ? [x - v * h, y + ox + u * h] : [x + ox + u * h, y + v * h]
    // One path per glyph: its polylines as segments of one path, drawn one after the other.
    for (const line of FONT[ch]) page.line(line.map(at), options.style)
  })
}

const segmentsIn = (page: DrawnPage, fn: () => void): number[] => {
  const first = page.segmentCount
  fn()
  return Array.from({ length: page.segmentCount - first }, (_, k) => first + k)
}

describe('detectShxText', () => {
  it('accepts a row of glyph strokes, with its box, direction and height', () => {
    const page = new DrawnPage()
    const text = segmentsIn(page, () => shx(page, 'WALLTYPE-A4', 50, 50))
    page.segment(0, 0, 200, 0) // a wall
    const found = detectShxText(page.linework())
    expect([...found.segments]).toEqual(text)
    expect(found.rows).toHaveLength(1)
    expect(found.rows[0]).toMatchObject({ direction: 'h', segmentCount: text.length })
    expect(found.rows[0].heightMm).toBeCloseTo(2.5, 1)
    expect(found.rows[0].box.minX).toBeCloseTo(50)
    expect(found.rows[0].box.minY).toBeCloseTo(50)
  })

  it('finds words as rows of their own, and misses a lone character (a known limit)', () => {
    const page = new DrawnPage()
    const words = segmentsIn(page, () => shx(page, 'WALL TYPE', 50, 50))
    shx(page, '4', 120, 50)
    const found = detectShxText(page.linework())
    expect([...found.segments]).toEqual(words)
    expect(found.rows).toHaveLength(2)
  })

  it('accepts vertical text', () => {
    const page = new DrawnPage()
    const text = segmentsIn(page, () => shx(page, 'NEW WALL', 80, 20, 3, { vertical: true }))
    const found = detectShxText(page.linework())
    expect([...found.segments]).toEqual(text)
    expect(found.rows.map((r) => r.direction)).toEqual(['v', 'v'])
    for (const row of found.rows) expect(row.heightMm).toBeCloseTo(3, 1)
  })

  it('rejects a dashed line drawn dash by dash, with or without its dash style', () => {
    for (const dashed of [false, true]) {
      const page = new DrawnPage()
      for (let x = 0; x < 100; x += 4.5) page.segment(x, 10, x + 3, 10, { dashed })
      // Dash-dot: short dots between the dashes.
      for (let x = 0; x < 100; x += 4.5) page.segment(x + 3.6, 20, x + 3.9, 20, { dashed })
      expect(detectShxText(page.linework()).segments).toHaveLength(0)
    }
  })

  it('rejects hatch, flagged or drawn as short parallel strokes', () => {
    const page = new DrawnPage()
    page.hatch(0, 0, 3, 30, 0.8)
    for (let k = 0; k < 30; k++) page.segment(10 + k * 0.6, 40, 12 + k * 0.6, 42)
    expect(detectShxText(page.linework()).segments).toHaveLength(0)
  })

  it('rejects dimension ticks and their dimension line', () => {
    const page = new DrawnPage()
    page.segment(0, 0, 60, 0)
    for (const x of [0, 20, 40, 60]) {
      page.segment(x - 0.75, -0.75, x + 0.75, 0.75) // tick
      page.segment(x, -1, x, 3) // witness line end
    }
    expect(detectShxText(page.linework()).segments).toHaveLength(0)
  })

  it('rejects rebar dots: identical shapes repeated in a line', () => {
    const page = new DrawnPage()
    for (let k = 0; k < 8; k++) page.arc(10 + k * 2.5, 10, 0.6, 0, 360, { pieces: 8 })
    expect(detectShxText(page.linework()).segments).toHaveLength(0)
  })

  it('rejects a sink: bowls nesting their drains inside a rim', () => {
    const page = new DrawnPage()
    const rect = (x: number, y: number, w: number, h: number) =>
      page.line(
        [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
        {},
        true,
      )
    rect(0, 0, 5.4, 4) // rim
    for (const x of [0.4, 2.9]) {
      rect(x, 0.5, 2.1, 3) // bowl
      page.arc(x + 1.05, 2, 0.6, 0, 360, { pieces: 8 }) // drain
    }
    expect(detectShxText(page.linework()).segments).toHaveLength(0)
  })

  it('leaves white strokes (MTEXT masks) out, and takes a mask when read without paths', () => {
    const page = new DrawnPage()
    shx(page, 'WALL', 10, 10, 2.5, { style: { stroke: '#ffffff' } })
    const text = segmentsIn(page, () => shx(page, 'TYPE', 10, 30))
    const linework = page.linework()
    expect([...detectShxText(linework).segments]).toEqual(text)
    const mask = shxNoTextMask(linework)!
    const bare = { ...linework, paths: undefined }
    expect(detectShxText(bare).segments.length).toBeGreaterThan(text.length)
    expect([...detectShxText(bare, { noText: mask }).segments]).toEqual(text)
  })
})

describe('shxFromAnnotations and shxText', () => {
  it('takes the short strokes inside an annotation box, not long lines through it', () => {
    const page = new DrawnPage()
    const text = segmentsIn(page, () => shx(page, '4', 20, 20))
    page.segment(0, 21, 100, 21) // a pipe passing through the label
    page.segment(60, 60, 61, 61) // a stroke elsewhere
    const box = { minX: 19.9, minY: 19.9, maxX: 23, maxY: 22.6 }
    const found = shxFromAnnotations(page.linework(), [{ box, text: '4' }])
    expect([...found.segments]).toEqual(text)
    expect(found.rows).toEqual([
      { box, direction: 'h', heightMm: box.maxY - box.minY, segmentCount: text.length, text: '4' },
    ])
  })

  it('uses the annotation boxes where present and the detector elsewhere', () => {
    const page = new DrawnPage()
    const boxed = segmentsIn(page, () => shx(page, 'P-1', 10, 10))
    const detected = segmentsIn(page, () => shx(page, 'NEWWALL', 10, 60))
    const box = { minX: 9.8, minY: 9.8, maxX: 18, maxY: 12.8 }
    const found = shxText(page.linework(), [{ box, text: 'P-1' }])
    expect([...found.segments]).toEqual([...boxed, ...detected])
    expect(found.rows.map((r) => r.text ?? 'detected')).toEqual(['P-1', 'detected'])
    // Without boxes, the same as the detector.
    expect(shxText(page.linework()).segments).toEqual(detectShxText(page.linework()).segments)
  })
})
