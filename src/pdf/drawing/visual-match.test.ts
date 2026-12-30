import { describe, expect, it } from 'vitest'
import type { VisualSearchOptions } from '../visual-search/model'
import { DrawnPage, run } from './test-fixtures'
import { tagPatternSource } from '../visual-search/tags'
import { makeTemplate, matchTemplate, visualBand } from './visual-match'

const OPTIONS: VisualSearchOptions = {
  anySize: false,
  sameRotation: false,
  scope: { kind: 'page' },
  countedViewKinds: ['plan', 'rcp'],
}

/** A 4 × 2 mm box with a slanted tick on its top (not symmetric), at (x, y), scaled by `k`. */
function tag(page: DrawnPage, x: number, y: number, turn = 0, mirror = false, k = 1) {
  const pose = ([px, py]: [number, number]): [number, number] => {
    const mx = (mirror ? -px : px) * k
    const my = py * k
    return [
      x + mx * Math.cos(turn) - my * Math.sin(turn),
      y + mx * Math.sin(turn) + my * Math.cos(turn),
    ]
  }
  page.line(
    (
      [
        [-2, -1],
        [2, -1],
        [2, 1],
        [-2, 1],
      ] as [number, number][]
    ).map(pose),
    {},
    true,
  )
  page.line(
    (
      [
        [1, 1],
        [1.5, 2],
      ] as [number, number][]
    ).map(pose),
  )
}

const box = (x: number, y: number, r = 2.6) => ({
  minX: x - r,
  minY: y - r,
  maxX: x + r,
  maxY: y + r,
})

function search(
  page: DrawnPage,
  at: { x: number; y: number },
  options = OPTIONS,
  runs = [] as ReturnType<typeof run>[],
) {
  const linework = page.linework()
  const text = { pageIndex: 0, runs }
  const template = makeTemplate({ linework, text }, box(at.x, at.y), 'doc', 0)
  if (!template) throw new Error('no template')
  return {
    template,
    result: matchTemplate({ linework, text, documentId: 'doc', pageIndex: 0 }, template, options),
  }
}

describe('Visual Search matching (SSR-1)', () => {
  it('normalizes the template around its centroid with hashes, widths and the tag', () => {
    const page = new DrawnPage()
    tag(page, 10, 10)
    const { template } = search(page, { x: 10, y: 10 }, OPTIONS, [run('D1', 9, 9.5, 1)])
    expect(template.kind).toBe('vector')
    expect(template.segments).toHaveLength(5 * 4)
    expect(template.hash).not.toBe(template.mirrorHash)
    expect(template.widths).toEqual([0.25, 0.25, 0.25, 0.25, 0.25])
    expect(template.tag?.literal).toBe('D1')
    expect(template.tag?.pattern).toBe('^[A-Z]\\d+$')
    expect(tagPatternSource('F-3a')).toBe('^[A-Z]\\-\\d+[a-z]$')
  })

  it('finds exact copies turned, mirrored and crossed by a wall, at their pose', () => {
    const page = new DrawnPage()
    tag(page, 10, 10)
    tag(page, 30, 10, 0.7)
    tag(page, 50, 10, Math.PI / 2, true)
    page.segment(70, 0, 70, 20, { widthMm: 0.5 })
    tag(page, 70, 10)
    const { result } = search(page, { x: 10, y: 10 })
    const at = (x: number) => result.hits.find((h) => Math.abs(h.pose.x - x) < 0.3)
    expect(result.hits).toHaveLength(4)
    expect(at(10)?.band).toBe('exact')
    expect(at(30)?.pose.rotation).toBeCloseTo(0.7, 3)
    expect(at(50)?.pose.mirrored).toBe(true)
    expect(at(70)?.band).toBe('exact')
    expect(at(70)?.outlineMm).toHaveLength(4)
  })

  it('keeps a variant with an extra stroke and another pen out of the bands', () => {
    const page = new DrawnPage()
    tag(page, 10, 10)
    tag(page, 30, 10)
    page.segment(29, 9.5, 31, 9.5) // a mark inside: extra ink
    page.line(
      [
        [48, 9],
        [52, 9],
        [52, 11],
        [48, 11],
      ],
      { widthMm: 0.7 },
      true,
    ) // the same box drawn with a heavy pen
    page.line([
      [51, 11],
      [51.5, 12],
    ])
    const { result } = search(page, { x: 10, y: 10 })
    const banded = result.hits.map((h) => Math.round(h.pose.x))
    expect(banded).toContain(10)
    const variant = result.hits.find((h) => Math.abs(h.pose.x - 30) < 0.5)
    expect(variant?.band ?? 'similar').not.toBe('exact')
    expect(banded).not.toContain(50)
  })

  it('treats fill as a property', () => {
    const page = new DrawnPage()
    page.fill([
      [
        [8, 9],
        [12, 9],
        [12, 11],
        [8, 11],
      ],
    ])
    tag(page, 10, 10)
    tag(page, 30, 10) // the same outline, not filled
    const { template, result } = search(page, { x: 10, y: 10 })
    expect(template.filled).toBe(true)
    expect(result.hits.map((h) => Math.round(h.pose.x))).toEqual([10])
    expect(result.similar.flatMap((g) => g.hits).map((h) => Math.round(h.pose.x))).toEqual([30])
    expect(`hash:${result.nearMisses?.[0]?.hash}`).toBe(result.similar[0].signature)
  })

  it('honours Same rotation and Any size', () => {
    const page = new DrawnPage()
    tag(page, 10, 10)
    tag(page, 30, 10, Math.PI / 2)
    tag(page, 50, 10, 0, false, 2)
    const same = search(page, { x: 10, y: 10 }, { ...OPTIONS, sameRotation: true }).result
    expect(same.hits.map((h) => Math.round(h.pose.x))).toEqual([10])
    const plain = search(page, { x: 10, y: 10 }).result
    expect(plain.hits.map((h) => Math.round(h.pose.x)).sort()).toEqual([10, 30])
    const any = search(page, { x: 10, y: 10 }, { ...OPTIONS, anySize: true }).result
    const big = any.hits.find((h) => Math.abs(h.pose.x - 50) < 0.5)
    expect(big?.pose.scale).toBeCloseTo(2, 3)
  })

  it('finds symbols drawn with circles, whose curve pieces are the rarest lengths', () => {
    const turned = (x: number, y: number, turn: number, k: number) => (px: number, py: number) =>
      [
        x + k * (px * Math.cos(turn) - py * Math.sin(turn)),
        y + k * (px * Math.sin(turn) + py * Math.cos(turn)),
      ] as [number, number]
    // A larger circle is flattened into more pieces, as the reader does.
    const round = (page: DrawnPage, x: number, y: number, r: number, k: number) =>
      page.arc(x, y, r * k, 0, 360, { pieces: 20 * k, recognised: true })
    const symbols = {
      circle: (page: DrawnPage, x: number, y: number, _turn: number, k: number) => {
        round(page, x, y, 2.5, k)
      },
      'circle with an X': (page: DrawnPage, x: number, y: number, turn: number, k: number) => {
        const at = turned(x, y, turn, k)
        const d = 3.8 * Math.SQRT1_2
        round(page, x, y, 3.8, k)
        page.line([at(-d, -d), at(d, d)]).line([at(-d, d), at(d, -d)])
      },
      outlet: (page: DrawnPage, x: number, y: number, turn: number, k: number) => {
        const at = turned(x, y, turn, k)
        round(page, x, y, 2.5, k)
        page.line([at(-4.4, -0.8), at(4.4, -0.8)]).line([at(-4.4, 0.8), at(4.4, 0.8)])
      },
    }
    for (const [name, draw] of Object.entries(symbols)) {
      const page = new DrawnPage()
      draw(page, 10, 10, 0, 1)
      draw(page, 30, 10, 0, 1)
      draw(page, 50, 10, 0.5, 1)
      draw(page, 75, 10, 0, 2)
      // Walls and dimension lines: the page's long lines outnumber the symbols'.
      for (let i = 0; i < 60; i++) page.segment(0, 40 + i, 9 + i / 10, 40 + i)
      const linework = page.linework()
      const text = { pageIndex: 0, runs: [] }
      const template = makeTemplate({ linework, text }, box(10, 10, 5), 'doc', 0)!
      const found = (options: VisualSearchOptions) =>
        matchTemplate({ linework, text, documentId: 'doc', pageIndex: 0 }, template, options)
          .hits.filter((h) => h.band === 'exact')
          .map((h) => Math.round(h.pose.x))
          .sort()
      expect(found(OPTIONS), name).toEqual([10, 30, 50])
      expect(found({ ...OPTIONS, anySize: true }), `${name}, any size`).toContain(75)
    }
  })

  it('matches a text symbol through the text layer and reports pages it cannot search', () => {
    const page = new DrawnPage()
    page.segment(0, 0, 1, 0)
    const runs = [run('Ø', 10, 10, 2), run('Ø', 40, 10, 2), run('X', 60, 10, 2)]
    const linework = page.linework()
    const text = { pageIndex: 0, runs }
    const template = makeTemplate({ linework, text }, box(10.6, 10.8, 1.5), 'doc', 0)
    expect(template?.kind).toBe('text')
    const result = matchTemplate(
      { linework, text, documentId: 'doc', pageIndex: 0 },
      template!,
      OPTIONS,
    )
    expect(result.hits.map((h) => Math.round(h.pose.x))).toEqual([11, 41])
    const vector = makeTemplate({ linework, text }, box(0.5, 0, 1), 'doc', 0)!
    const dense = matchTemplate(
      {
        linework: { ...linework, tooDense: true, segmentCount: 0 },
        text,
        documentId: 'doc',
        pageIndex: 0,
      },
      vector,
      OPTIONS,
    )
    expect(dense.notSearched).toBe('too-dense')
  })

  it('bands per P5 with the clutter guard on Strong', () => {
    expect(visualBand(1, 0, 0)).toBe('exact')
    expect(visualBand(0.95, 0.01, 0.1)).toBe('strong')
    expect(visualBand(0.95, 0.01, 0.3)).toBe('review')
    expect(visualBand(1, 0.05, 0.6)).toBe('strong')
    expect(visualBand(0.7, 0, 0)).toBeNull()
  })
})
