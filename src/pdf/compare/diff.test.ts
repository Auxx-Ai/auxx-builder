import { describe, expect, it } from 'vitest'
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import { similarityAffine } from './alignment'
import {
  type CompareAffine,
  type CompareBitmap,
  compareDiffOptions,
  comparePxPerMm,
  composeAffine,
  diffBitmaps,
  invertAffine,
  regionChange,
  resampleInto,
} from './diff'

const IDENTITY: CompareAffine = [1, 0, 0, 1, 0, 0]
/** 4 px per mm (about 100 dpi), a 200 × 150 mm page. */
const K = 4
const W_MM = 200
const H_MM = 150

function page(): CompareBitmap {
  const widthPx = W_MM * K
  const heightPx = H_MM * K
  return {
    widthPx,
    heightPx,
    pixels: new Uint8Array(widthPx * heightPx).fill(255),
    pxPerMm: K,
    heightMm: H_MM,
  }
}

/**
 * Paints a box given in page mm (lower-left origin) with `gray`, partial cover antialiased: each
 * pixel takes the share of its area inside the box, as a renderer would.
 */
function paint(bitmap: CompareBitmap, x: number, y: number, w: number, h: number, gray = 0) {
  const k = bitmap.pxPerMm
  const left = x * k
  const right = (x + w) * k
  const top = (bitmap.heightMm - (y + h)) * k
  const bottom = (bitmap.heightMm - y) * k
  for (
    let py = Math.max(0, Math.floor(top));
    py < Math.min(bitmap.heightPx, Math.ceil(bottom));
    py++
  ) {
    const cy = Math.min(py + 1, bottom) - Math.max(py, top)
    for (
      let px = Math.max(0, Math.floor(left));
      px < Math.min(bitmap.widthPx, Math.ceil(right));
      px++
    ) {
      const cx = Math.min(px + 1, right) - Math.max(px, left)
      const cover = cx * cy
      const p = py * bitmap.widthPx + px
      bitmap.pixels[p] = Math.round(bitmap.pixels[p] * (1 - cover) + gray * cover)
    }
  }
}

/** A plan of a room (0.5 mm walls) and a line of text-like ticks, shifted by (dx, dy) mm. */
function plan(bitmap: CompareBitmap, dx = 0, dy = 0) {
  paint(bitmap, 20 + dx, 20 + dy, 120, 0.5)
  paint(bitmap, 20 + dx, 100 + dy, 120, 0.5)
  paint(bitmap, 20 + dx, 20 + dy, 0.5, 80)
  paint(bitmap, 140 + dx, 20 + dy, 0.5, 80.5)
  for (let i = 0; i < 20; i++) paint(bitmap, 150 + i * 2 + dx, 120 + dy, 0.3, 2.5)
  // A thin 0.18 mm (half a pixel) hatch line, faint gray.
  paint(bitmap, 30 + dx, 60 + dy, 100, 0.18, 120)
}

const medium = compareDiffOptions('medium')

describe('diffBitmaps', () => {
  it('finds nothing on identical pages', () => {
    const a = page()
    const b = page()
    plan(a)
    plan(b)
    expect(diffBitmaps(a, b, IDENTITY, medium)).toEqual([])
  })

  it('finds nothing on a reprint with sub-pixel jitter at every sensitivity', () => {
    const a = page()
    const b = page()
    plan(a)
    // 0.1 mm is 0.4 px: the antialiasing of every edge differs.
    plan(b, 0.1, -0.07)
    for (const sensitivity of ['low', 'medium', 'high'] as const)
      expect(diffBitmaps(a, b, IDENTITY, compareDiffOptions(sensitivity)), sensitivity).toEqual([])
  })

  it('finds a moved rectangle as one removed and one added region', () => {
    const a = page()
    const b = page()
    plan(a)
    plan(b)
    paint(a, 40, 40, 10, 6)
    paint(b, 90, 40, 10, 6)
    const regions = diffBitmaps(a, b, IDENTITY, medium)
    expect(regions.map((r) => r.change).sort()).toEqual(['added', 'removed'])
    const added = regions.find((r) => r.change === 'added')!
    const removed = regions.find((r) => r.change === 'removed')!
    expect(added.newerMm.minX).toBeCloseTo(90, 0)
    expect(added.newerMm.maxX).toBeCloseTo(100, 0)
    expect(added.newerMm.minY).toBeCloseTo(40, 0)
    expect(added.newerMm.maxY).toBeCloseTo(46, 0)
    expect(removed.olderMm.minX).toBeCloseTo(40, 0)
    expect(removed.olderMm.maxX).toBeCloseTo(50, 0)
    // Not aligned: both sides' bounds are the same.
    expect(removed.olderMm).toEqual(removed.newerMm)
  })

  it('finds an added thin line (one pixel) and keeps it however thin', () => {
    const a = page()
    const b = page()
    plan(a)
    plan(b)
    paint(b, 30, 80, 60, 0.25)
    const regions = diffBitmaps(a, b, IDENTITY, medium)
    expect(regions).toHaveLength(1)
    expect(regions[0].change).toBe('added')
    expect(regions[0].newerMm.minX).toBeCloseTo(30, 0)
    expect(regions[0].newerMm.maxX).toBeCloseTo(90, 0)
  })

  it('calls a region with both kinds changed, and lets a sliver take the larger kind', () => {
    const a = page()
    const b = page()
    // A symbol redrawn in place: a square becomes a cross of the same size.
    paint(a, 60, 60, 8, 8)
    paint(b, 60, 63.5, 12, 1)
    paint(b, 65.5, 58, 1, 12)
    const [region] = diffBitmaps(a, b, IDENTITY, medium)
    expect(region.change).toBe('changed')
    expect(regionChange(100, 5, PDF_COMPARE.changedMinShare)).toBe('added')
    expect(regionChange(5, 100, PDF_COMPARE.changedMinShare)).toBe('removed')
  })

  it('drops regions below the minimum size', () => {
    const a = page()
    const b = page()
    paint(b, 50, 50, 1, 1)
    expect(diffBitmaps(a, b, IDENTITY, { ...medium, minChangeMm: 0.5 })).toHaveLength(1)
    expect(diffBitmaps(a, b, IDENTITY, { ...medium, minChangeMm: 2 })).toHaveLength(0)
  })

  it('finds a faint change only at high sensitivity', () => {
    const a = page()
    const b = page()
    paint(b, 50, 50, 20, 20, 200)
    expect(diffBitmaps(a, b, IDENTITY, compareDiffOptions('low'))).toHaveLength(0)
    expect(diffBitmaps(a, b, IDENTITY, compareDiffOptions('medium'))).toHaveLength(0)
    expect(diffBitmaps(a, b, IDENTITY, compareDiffOptions('high'))).toHaveLength(1)
  })

  it('a shifted page differs everywhere without alignment and only in the change with it', () => {
    const a = page()
    const b = page()
    plan(a)
    plan(b, 10, 10)
    paint(b, 100, 60, 5, 5)
    const unaligned = diffBitmaps(a, b, IDENTITY, medium)
    expect(unaligned.length).toBeGreaterThan(1)
    const shift = similarityAffine({ scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 10 } })
    const aligned = diffBitmaps(a, b, shift, medium)
    expect(aligned).toHaveLength(1)
    expect(aligned[0].change).toBe('added')
    expect(aligned[0].newerMm.minX).toBeCloseTo(100, 0)
    expect(aligned[0].newerMm.minY).toBeCloseTo(60, 0)
    // The older side's bounds are moved back by the shift.
    expect(aligned[0].olderMm.minX).toBeCloseTo(90, 0)
    expect(aligned[0].olderMm.minY).toBeCloseTo(50, 0)
  })

  it('aligns pages rendered at different resolutions', () => {
    const a: CompareBitmap = { ...page(), widthPx: W_MM * 3, heightPx: H_MM * 3, pxPerMm: 3 }
    a.pixels = new Uint8Array(a.widthPx * a.heightPx).fill(255)
    const b = page()
    plan(a)
    plan(b)
    expect(diffBitmaps(a, b, IDENTITY, medium)).toEqual([])
  })
})

describe('affines and resampling', () => {
  it('inverts and composes', () => {
    const m: CompareAffine = similarityAffine({
      scale: 1.2,
      rotationDeg: 30,
      translateMm: { x: 5, y: -3 },
    })
    const id = composeAffine(m, invertAffine(m))
    expect(id.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([1, 0, 0, 1, 0, 0])
    expect(() => invertAffine([0, 0, 0, 0, 1, 1])).toThrow(RangeError)
  })

  it('resamples white outside the older page', () => {
    const a = page()
    a.pixels.fill(0)
    const b = page()
    const out = resampleInto(a, b, [1, 0, 0, 1, 100, 0])
    // Left half (x < 100 mm) is outside the moved older page.
    expect(out[10 * b.widthPx + 10]).toBe(255)
    expect(out[10 * b.widthPx + b.widthPx - 10]).toBe(0)
  })

  it('caps the resolution by the pixel budget', () => {
    expect(comparePxPerMm(914.4, 609.6)).toBeCloseTo(150 / 25.4, 9)
    const k = comparePxPerMm(914.4 * 2, 1219.2)
    expect(914.4 * 2 * 1219.2 * k * k).toBeCloseTo(PDF_COMPARE.maxPixels, -2)
  })
})
