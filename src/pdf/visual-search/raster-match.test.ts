/**
 * The raster fallback on synthetic pages: symbols drawn as antialiased lines into a gray bitmap,
 * shifted, turned, mirrored, under noise and beside a lookalike.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import { describe, expect, it } from 'vitest'
import type { VisualSearchOptions, VisualTemplate } from './model'
import { matchRasterPage } from './raster-match'
import { rasterResolution, searchRasterPage } from './raster-search'
import {
  type RasterPage,
  rasterTemplateFromPage,
  rasterTemplateFromVector,
} from './raster-template'

const PPM = 100 / 25.4

/** A circle of `r` as `n` chords around (cx, cy). */
function circle(cx: number, cy: number, r: number, n = 24): number[] {
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    const b = (2 * Math.PI * (i + 1)) / n
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a), cx + r * Math.cos(b), cy + r * Math.sin(b))
  }
  return out
}

/** A flag: a circle, a stem to the right and a flag up at its end; no turn or mirror maps it onto itself. */
const FLAG = [...circle(0, 0, 2.5), 2.5, 0, 6, 0, 6, 0, 6, 3, 6, 3, 4, 3]
/** The lookalike: the same circle with a cross inside and the stem, no tick. */
const LOOKALIKE = [...circle(0, 0, 2.5), -1.8, -1.8, 1.8, 1.8, -1.8, 1.8, 1.8, -1.8, 2.5, 0, 5.5, 0]

const vectorTemplate = (segments: number[]): VisualTemplate => ({
  kind: 'vector',
  source: { documentId: 'd', pageIndex: 0, boxMm: { minX: -3, minY: -3, maxX: 6, maxY: 3 } },
  segments,
  arcRadii: [2.5],
  filled: false,
  radiusMm: 5.9,
  hash: null,
  mirrorHash: null,
  tag: null,
})

const OPTIONS: VisualSearchOptions = {
  anySize: false,
  sameRotation: false,
  scope: { kind: 'page' },
  countedViewKinds: ['plan', 'rcp'],
}

/** A white page `widthMm` × `heightMm` at `PPM`. */
function blank(widthMm: number, heightMm: number): RasterPage {
  const width = Math.round(widthMm * PPM)
  const height = Math.round(heightMm * PPM)
  return { width, height, pxPerMm: PPM, pixels: new Uint8Array(width * height).fill(255) }
}

/** Draws page-mm segments (Y up) onto `page`, `lineMm` wide, antialiased, darkest wins. */
function draw(page: RasterPage, segments: number[], lineMm = 0.3): void {
  const half = Math.max(0.5, (lineMm * PPM) / 2)
  const heightMm = page.height / PPM
  for (let i = 0; i < segments.length; i += 4) {
    const ax = segments[i] * PPM
    const ay = (heightMm - segments[i + 1]) * PPM
    const bx = segments[i + 2] * PPM
    const by = (heightMm - segments[i + 3]) * PPM
    const dx = bx - ax
    const dy = by - ay
    const l2 = dx * dx + dy * dy
    for (let r = Math.floor(Math.min(ay, by) - half - 1); r <= Math.max(ay, by) + half + 1; r++)
      for (let c = Math.floor(Math.min(ax, bx) - half - 1); c <= Math.max(ax, bx) + half + 1; c++) {
        if (r < 0 || c < 0 || r >= page.height || c >= page.width) continue
        const px = c + 0.5 - ax
        const py = r + 0.5 - ay
        const t = l2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0
        const cover = Math.max(0, Math.min(1, half + 0.5 - Math.hypot(px - t * dx, py - t * dy)))
        const gray = Math.round(255 * (1 - cover))
        if (gray < page.pixels[r * page.width + c]) page.pixels[r * page.width + c] = gray
      }
  }
}

/** `segments` turned by `degrees` counterclockwise (after mirroring across Y), moved to (x, y). */
function place(segments: number[], x: number, y: number, degrees = 0, mirrored = false): number[] {
  const a = (degrees * Math.PI) / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  const out: number[] = []
  for (let i = 0; i < segments.length; i += 2) {
    const sx = mirrored ? -segments[i] : segments[i]
    const sy = segments[i + 1]
    out.push(x + cos * sx - sin * sy, y + sin * sx + cos * sy)
  }
  return out
}

/** A small deterministic generator for noise. */
function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const PAGE = { documentId: 'd', pageIndex: 2 }

describe('matchRasterPage', () => {
  it('finds shifted copies of a vector template, with poses in page mm (Y up)', () => {
    const page = blank(160, 100)
    const spots = [
      [20.3, 20.1],
      [80, 70.4],
      [131.7, 45],
    ]
    for (const [x, y] of spots) draw(page, place(FLAG, x, y))
    const result = matchRasterPage(page, vectorTemplate(FLAG), OPTIONS, PAGE)
    expect(result.hits).toHaveLength(3)
    expect(result.similar).toEqual([])
    for (const [x, y] of spots) {
      const hit = result.hits.find((h) => Math.hypot(h.pose.x - x, h.pose.y - y) < 0.5)
      expect(hit, `hit at ${x}, ${y}`).toBeDefined()
      expect(hit?.band).toBe('strong')
      expect(hit?.source).toBe('raster')
      expect(hit?.pose.rotation).toBe(0)
      expect(hit?.pose.mirrored).toBe(false)
      expect(hit?.id).toBe(`d:2:${Math.round(hit?.pose.x ?? 0)}:${Math.round(hit?.pose.y ?? 0)}`)
      // The outline holds the symbol: its stem end lies inside the outline's box.
      const xs = hit?.outlineMm.map((p) => p.x) ?? []
      const ys = hit?.outlineMm.map((p) => p.y) ?? []
      expect(Math.min(...xs)).toBeLessThan(x - 2.5)
      expect(Math.max(...xs)).toBeGreaterThan(x + 6)
      expect(Math.max(...ys)).toBeGreaterThan(y + 2.5)
    }
  })

  it('finds quarter turns and mirrors with their pose, and none of them with Same rotation', () => {
    const page = blank(160, 60)
    const placed: [number, number, number, boolean][] = [
      [20, 30, 90, false],
      [50, 30, 180, false],
      [80, 30, 270, true],
      [110, 30, 0, true],
      [140, 30, 90, true],
    ]
    for (const [x, y, degrees, mirrored] of placed) draw(page, place(FLAG, x, y, degrees, mirrored))
    const result = matchRasterPage(page, vectorTemplate(FLAG), OPTIONS, PAGE)
    expect(result.hits).toHaveLength(placed.length)
    for (const [x, y, degrees, mirrored] of placed) {
      const hit = result.hits.find((h) => Math.hypot(h.pose.x - x, h.pose.y - y) < 0.5)
      expect(hit, `hit at ${x}`).toBeDefined()
      expect(hit?.band).toBe('strong')
      expect(hit?.pose.mirrored).toBe(mirrored)
      expect(hit?.pose.rotation).toBeCloseTo((degrees * Math.PI) / 180, 6)
    }
    const same = matchRasterPage(
      page,
      vectorTemplate(FLAG),
      { ...OPTIONS, sameRotation: true },
      PAGE,
    )
    // Only the copy mirrored at 0° keeps the template's rotation; the others share the circle and
    // stem at most, below Strong.
    const strong = same.hits.filter((h) => h.band === 'strong')
    expect(strong.map((h) => Math.round(h.pose.x))).toEqual([110])
  })

  it('finds a turn between the quarter turns only with fine angles', () => {
    const page = blank(60, 40)
    draw(page, place(FLAG, 30, 20, 45))
    const quarter = matchRasterPage(page, vectorTemplate(FLAG), OPTIONS, PAGE)
    expect(quarter.hits.filter((h) => h.band === 'strong')).toHaveLength(0)
    const fine = matchRasterPage(page, vectorTemplate(FLAG), { ...OPTIONS, fineAngles: true }, PAGE)
    expect(fine.hits).toHaveLength(1)
    expect(fine.hits[0].band).toBe('strong')
    expect(fine.hits[0].pose.rotation).toBeCloseTo(Math.PI / 4, 6)
  })

  it('keeps symbols under noise and crossed by a wall, and leaves a lookalike out of Strong', () => {
    const page = blank(160, 80)
    draw(page, place(FLAG, 30, 40))
    draw(page, place(FLAG, 80, 40, 90))
    // A wall through the second copy.
    draw(page, [60, 38, 100, 38], 0.5)
    draw(page, place(LOOKALIKE, 130, 40))
    const next = random(7)
    for (let i = 0; i < page.pixels.length; i++) {
      const value = page.pixels[i] + Math.round((next() - 0.5) * 60)
      page.pixels[i] = Math.max(0, Math.min(255, value))
    }
    const result = matchRasterPage(page, vectorTemplate(FLAG), OPTIONS, PAGE)
    const at = (x: number) => result.hits.find((h) => Math.abs(h.pose.x - x) < 1)
    expect(at(30)?.band).toBe('strong')
    expect(at(80)).toBeDefined()
    expect(at(130)?.band).not.toBe('strong')
    expect(result.hits.every((h) => h.band !== 'exact')).toBe(true)
  })

  it('finds a raster template boxed on the page, the wall crossing the box left out', () => {
    const page = blank(160, 80)
    draw(page, place(FLAG, 30, 40))
    draw(page, [10, 46, 50, 46], 0.5)
    draw(page, place(FLAG, 90, 20, 180))
    draw(page, place(FLAG, 130, 60, 0, true))
    const template = rasterTemplateFromPage(
      page,
      { minX: 26, minY: 36, maxX: 37, maxY: 47 },
      { documentId: 'd', pageIndex: 2 },
    )
    expect(template?.kind).toBe('raster')
    // The wall at y 46 is gone: the template is no taller than the flag and its margin.
    const raster = template?.raster
    expect((raster?.height ?? 0) / PPM).toBeLessThan(
      5.5 + 2 * PDF_VISUAL_SEARCH.raster.templateMarginMm + 1,
    )
    const result = matchRasterPage(page, template as VisualTemplate, OPTIONS, PAGE)
    const strong = result.hits.filter((h) => h.band === 'strong')
    expect(strong).toHaveLength(3)
    const turned = strong.find((h) => Math.abs(h.pose.x - 90) < 4)
    expect(turned?.pose.rotation).toBeCloseTo(Math.PI, 6)
    const mirrored = strong.find((h) => Math.abs(h.pose.x - 130) < 4)
    expect(mirrored?.pose.mirrored).toBe(true)
    // The centroid moves with the pose: the boxed copy's centroid lands where it was boxed.
    const boxed = strong.find((h) => Math.abs(h.pose.x - 30) < 4)
    expect(boxed?.pose.rotation).toBe(0)
    const dx = (boxed?.pose.x ?? 0) - 30
    const dy = (boxed?.pose.y ?? 0) - 40
    expect(Math.abs((turned?.pose.x ?? 0) - 90 + dx)).toBeLessThan(0.6)
    expect(Math.abs((turned?.pose.y ?? 0) - 20 + dy)).toBeLessThan(0.6)
  })

  it('carries a vector template to a raster template at another resolution', () => {
    const page = blank(80, 40)
    draw(page, place(FLAG, 20, 20))
    draw(page, place(FLAG, 60, 20, 270))
    const template = rasterTemplateFromVector(vectorTemplate(FLAG), 2 * PPM)
    expect(template?.kind).toBe('raster')
    const result = matchRasterPage(page, template as VisualTemplate, OPTIONS, PAGE)
    expect(result.hits).toHaveLength(2)
    for (const hit of result.hits) expect(hit.band).toBe('strong')
    expect(result.hits.some((h) => Math.hypot(h.pose.x - 20, h.pose.y - 20) < 0.5)).toBe(true)
  })

  it('finds nothing for a text template or on a blank page', () => {
    const text: VisualTemplate = { ...vectorTemplate([]), kind: 'text' }
    expect(matchRasterPage(blank(40, 40), text, OPTIONS, PAGE).hits).toEqual([])
    expect(matchRasterPage(blank(40, 40), vectorTemplate(FLAG), OPTIONS, PAGE).hits).toEqual([])
  })
})

describe('searchRasterPage', () => {
  it('renders the page at the raster resolution and searches it', async () => {
    const page = blank(60, 40)
    draw(page, place(FLAG, 20, 20))
    const asked: number[] = []
    const source = {
      render: async (pageIndex: number, resolution: (w: number, h: number) => number) => {
        asked.push(pageIndex, resolution(page.width / PPM, page.height / PPM))
        return {
          pageIndex,
          widthPx: page.width,
          heightPx: page.height,
          pixels: page.pixels,
          pxPerMm: PPM,
          widthMm: page.width / PPM,
          heightMm: page.height / PPM,
        }
      },
    }
    const result = await searchRasterPage(source, vectorTemplate(FLAG), OPTIONS, PAGE)
    expect(asked).toEqual([2, PDF_VISUAL_SEARCH.raster.dpi / 25.4])
    expect(result.hits).toHaveLength(1)
    expect(result.ms).toBeGreaterThan(0)
  })

  it('caps the pixels of a large page', () => {
    // 42 × 30 in fits at 100 dpi; a 60 × 42 in roll sheet drops below it.
    expect(rasterResolution()(1066.8, 762)).toBeCloseTo(100 / 25.4, 6)
    const roll = rasterResolution()(1524, 1066.8)
    expect(1524 * 1066.8 * roll * roll).toBeCloseTo(PDF_VISUAL_SEARCH.raster.maxPixels, -3)
  })
})
