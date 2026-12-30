/**
 * A placed signature in the three renderers' shared pieces: the nonzero triangulation of a shape
 * with holes, its batch item and page batches, and the Canvas 2D painting of the thumbnails. Export
 * has its own test (`export/export-signature.test.ts`).
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { pointInPolygon } from '../../../geometry/vec2'
import { testMarkup } from '../../commands/test-fixtures'
import type { PdfMarkup } from '../../model/markup'
import type { PdfStampSource, PdfVectorArt } from '../../model/stamp'
import { buildPageBatches, collectBatchItem, type FillBatch, type LineBatch } from './batch-model'
import { type MarkupCanvasContext, paintMarkups } from './canvas-markups'
import { markupBatchItem } from './markup-batch-drawing'
import { type FillTriangles, triangulateNonzero, windingNumber } from './nonzero-fill'
import { markupPicture } from './picture'

const rect = (x0: number, y0: number, x1: number, y1: number, clockwise = false): Point2[] => {
  const ring = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]
  return clockwise ? ring.reverse() : ring
}

/** The area the triangles cover (no triangle counted twice where they do not overlap). */
function area({ points, index }: FillTriangles): number {
  let sum = 0
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [points[index[i]], points[index[i + 1]], points[index[i + 2]]]
    sum += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2
  }
  return sum
}

/** Whether some triangle covers `p`. */
function covers({ points, index }: FillTriangles, p: Point2): boolean {
  for (let i = 0; i < index.length; i += 3)
    if (pointInPolygon(p, [points[index[i]], points[index[i + 1]], points[index[i + 2]]]))
      return true
  return false
}

describe('nonzero triangulation', () => {
  it('winds +1 inside a counterclockwise ring, -1 inside a clockwise one', () => {
    expect(windingNumber({ x: 5, y: 5 }, rect(0, 0, 10, 10))).toBe(1)
    expect(windingNumber({ x: 5, y: 5 }, rect(0, 0, 10, 10, true))).toBe(-1)
    expect(windingNumber({ x: 15, y: 5 }, rect(0, 0, 10, 10))).toBe(0)
  })

  it('leaves a counter wound the other way open, whichever way the outline winds', () => {
    for (const clockwise of [false, true]) {
      const mesh = triangulateNonzero([rect(0, 0, 10, 10, clockwise), rect(3, 3, 7, 7, !clockwise)])
      expect(area(mesh)).toBeCloseTo(100 - 16, 9)
      expect(covers(mesh, { x: 5, y: 5 })).toBe(false)
      expect(covers(mesh, { x: 1.5, y: 5 })).toBe(true)
      expect(mesh.points).toHaveLength(8)
      expect(mesh.index).toHaveLength(8 * 3)
    }
  })

  it('fills a ring wound the same way inside another, and an island in a counter', () => {
    // Nonzero: a ring inside another wound the same way is ink (even-odd would cut a hole).
    const same = triangulateNonzero([rect(0, 0, 10, 10), rect(3, 3, 7, 7)])
    expect(covers(same, { x: 5, y: 5 })).toBe(true)
    // An outline, its counter and an island inside the counter (a ring in a ring in a ring).
    const island = triangulateNonzero([
      rect(0, 0, 20, 20),
      rect(4, 4, 16, 16, true),
      rect(8, 8, 12, 12),
    ])
    expect(area(island)).toBeCloseTo(400 - 144 + 16, 9)
    expect(covers(island, { x: 10, y: 10 })).toBe(true)
    expect(covers(island, { x: 6, y: 10 })).toBe(false)
  })

  it('gives each of two outlines side by side its own counter', () => {
    const mesh = triangulateNonzero([
      rect(0, 0, 10, 10),
      rect(20, 0, 30, 10),
      rect(22, 2, 28, 8, true),
      rect(2, 2, 8, 8, true),
    ])
    expect(area(mesh)).toBeCloseTo(2 * (100 - 36), 9)
    expect(covers(mesh, { x: 5, y: 5 })).toBe(false)
    expect(covers(mesh, { x: 25, y: 5 })).toBe(false)
  })

  it('drops rings without an area and a repeated closing point', () => {
    const closed = [...rect(0, 0, 10, 10), { x: 0, y: 0 }]
    const mesh = triangulateNonzero([
      closed,
      [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
      ],
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    ])
    expect(mesh.points).toHaveLength(4)
    expect(area(mesh)).toBeCloseTo(100, 9)
    expect(triangulateNonzero([])).toEqual({ points: [], index: [] })
  })
})

const DRAWN: PdfVectorArt = {
  paint: 'stroke',
  width: 100,
  height: 20,
  strokeWidth: 2,
  paths: [
    [0, 0, 50, 20, 100, 0],
    [50, 10, 50, 10],
  ],
}
/** An "o" with its counter, an "l" and a bar: three glyphs. */
const TYPED: PdfVectorArt = {
  paint: 'fill',
  width: 100,
  height: 50,
  shapes: [
    [
      [0, 0, 0, 50, 40, 50, 40, 0],
      [10, 10, 30, 10, 30, 40, 10, 40],
    ],
    [[45, 0, 55, 0, 55, 50, 45, 50]],
    [[60, 0, 100, 0, 100, 10, 60, 10]],
  ],
}
const BOX = { center: { x: 100, y: 50 }, widthMm: 50, heightMm: 30, rotationDeg: 0 }

type Art = Extract<PdfStampSource, { kind: 'signature' }>['art']
const signature = (art: Art, style: Partial<PdfMarkup['style']> = {}, id?: string): PdfMarkup => {
  const markup = testMarkup(
    'stamp',
    { box: BOX, source: { kind: 'signature', name: 'Ann Lee', mark: 'signature', art } },
    id,
  )
  return { ...markup, style: { ...markup.style, strokeColor: '#0000ff', ...style } }
}

describe('a signature as a batch item', () => {
  it('writes stroke art as solid lines at the scaled width, the halo on the box', () => {
    const item = markupBatchItem(signature(DRAWN, { linePattern: 'dashed' }))
    const lines = item.primitives.filter((p) => p.kind === 'line')
    expect(item.primitives).toHaveLength(2)
    expect(lines.map((line) => [line.pairs.length / 2, line.widthMm, line.color])).toEqual([
      [2, 3, '#0000ff'],
      [1, 3, '#0000ff'],
    ])
    expect(item.outline).toHaveLength(1)
    expect(item.outline[0].points).toHaveLength(4)
    const page = buildPageBatches([item])
    expect(page.batches).toHaveLength(1)
    expect((page.batches[0] as LineBatch).positions).toHaveLength(3 * 6)
    expect(page.pictures.size).toBe(0)
  })

  it('writes fill art as shapes cut once, counters open, in the ink color', () => {
    const markup = signature(TYPED, { opacity: 0.5 })
    const item = markupBatchItem(markup)
    const fills = item.primitives.filter((p) => p.kind === 'fill')
    expect(item.primitives).toHaveLength(2)
    // The two one-ring glyphs share a primitive; the "o" is a shape of its own, cut with its hole.
    expect(fills.map((fill) => [fill.rings.length, !!fill.nonzero])).toEqual([
      [2, false],
      [2, true],
    ])
    const mesh = fills[1].nonzero!
    // The "o" in the box: 20 × 30 mm less its 10 × 18 mm counter.
    expect(area(mesh)).toBeCloseTo(20 * 30 - 10 * 18, 9)
    expect(covers(mesh, { x: 85, y: 50 })).toBe(false)
    // Cached with the item: a page rebuild does not cut again.
    expect(markupBatchItem(markup)).toBe(item)
    const page = buildPageBatches([item])
    expect(page.batches).toHaveLength(1)
    const batch = page.batches[0] as FillBatch
    // 4 + 4 vertices and 2 + 2 triangles of the single rings, 8 vertices and 8 triangles of the "o".
    expect(batch.positions).toHaveLength(16 * 3)
    expect(batch.index).toHaveLength(12 * 3)
    expect(Math.max(...batch.index)).toBe(15)
    expect(batch.colors.filter((_, i) => i % 4 === 3).every((alpha) => alpha === 0.5)).toBe(true)
    expect(buildPageBatches([item]).batches[0]).toEqual(batch)
  })

  it('draws in black without a stroke color, and a picture as a picture', () => {
    const item = markupBatchItem(signature(TYPED, { strokeColor: null }))
    expect(item.primitives.map((p) => p.kind === 'fill' && p.color)).toEqual(['#000000', '#000000'])
    const picture = signature({ assetId: 'f'.repeat(64), mediaType: 'image/jpeg' })
    expect(markupPicture(picture)).toEqual({ assetId: 'f'.repeat(64), mediaType: 'image/jpeg' })
    expect(markupPicture(signature(DRAWN))).toBeNull()
    expect(markupBatchItem(picture).primitives.map((p) => p.kind)).toEqual(['picture'])
    expect(markupBatchItem(signature(DRAWN)).primitives.some((p) => p.kind === 'picture')).toBe(
      false,
    )
  })

  it('keeps single rings filled on their own', () => {
    const item = collectBatchItem('a', (out) =>
      out.fill([rect(0, 0, 10, 10), rect(3, 3, 7, 7, true)], { color: '#ff0000', opacity: 1 }),
    )
    expect(item.primitives[0]).not.toHaveProperty('nonzero')
    expect((buildPageBatches([item]).batches[0] as FillBatch).index).toHaveLength(4 * 3)
  })
})

describe('a signature on a thumbnail', () => {
  /** A 2D context that records paths and paints. */
  function recordingContext() {
    const calls: string[] = []
    const ctx = {
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      save() {},
      restore() {},
      beginPath: () => calls.push('begin'),
      closePath: () => calls.push('close'),
      moveTo: () => calls.push('move'),
      lineTo: () => calls.push('line'),
      fill: (rule?: string) => calls.push(`fill ${rule ?? 'default'} ${ctx.fillStyle}`),
      stroke: () => calls.push(`stroke ${ctx.strokeStyle} ${ctx.lineWidth} ${ctx.lineCap}`),
    }
    return { ctx: ctx as unknown as MarkupCanvasContext, calls }
  }
  const toPx = [2, 0, 0, -2, 0, 200] as const

  it('fills a shape of several rings as one nonzero path', () => {
    const { ctx, calls } = recordingContext()
    paintMarkups(ctx, [signature(TYPED)], [...toPx])
    expect(calls.filter((call) => call.startsWith('fill'))).toEqual([
      'fill default #0000ff',
      'fill default #0000ff',
      'fill nonzero #0000ff',
    ])
    // The "o": both rings traced into one path before its fill.
    const last = calls.lastIndexOf('begin')
    expect(calls.slice(last)).toEqual([
      'begin',
      ...['move', 'line', 'line', 'line', 'close'],
      ...['move', 'line', 'line', 'line', 'close'],
      'fill nonzero #0000ff',
    ])
  })

  it('strokes drawn art with round caps at the scaled width', () => {
    const { ctx, calls } = recordingContext()
    paintMarkups(ctx, [signature(DRAWN)], [...toPx])
    expect(calls.filter((call) => call.startsWith('stroke'))).toEqual([
      'stroke #0000ff 6 round',
      'stroke #0000ff 6 round',
    ])
  })
})
