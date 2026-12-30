/**
 * Templates for Visual Search's raster fallback: a template boxed on a rendered page (kind
 * `raster`), and any template as an ink bitmap at a page's resolution, so a vector template also
 * searches raster pages (mixed sets).
 *
 * Pure and platform-neutral (no canvas, no pdf.js): the same code runs in the `pdf.visual-search`
 * job's worker and in Node tests. Bitmaps here are ink, 0 white to 255 black, rows from the top;
 * the saved template keeps gray (0 black to 255 white) as `renderGrayPage` gives it.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf'
import type { VisualTemplate } from './model'

const P = PDF_VISUAL_SEARCH.raster

/** A page as the raster matcher reads it: gray, 0 black to 255 white, rows from the top. */
export interface RasterPage {
  width: number
  height: number
  /** Pixels per mm, across and down. */
  pxPerMm: number
  pixels: Uint8Array
}

/** Ink, 0 white to 255 black, rows from the top, with the template's centroid in pixels. */
export interface InkBitmap {
  width: number
  height: number
  ink: Uint8Array
  originX: number
  originY: number
}

/**
 * A linear map `[a, b, c, d]` in page mm (Y up): (x, y) → (a x + c y, b x + d y). Scale, turn and
 * mirror of a template, and the change of resolution, in one.
 */
export type RasterLinear = readonly [number, number, number, number]

/**
 * `source` mapped by `m` about its centre into a new bitmap just large enough to hold it, sampled
 * bilinearly (quarter turns and mirrors land on pixel centres, so they are exact). The origin moves
 * with it.
 */
export function transformInk(source: InkBitmap, m: RasterLinear): InkBitmap {
  // In pixels (Y down) the map is S m S with S = diag(1, −1).
  const [pa, pb, pc, pd] = [m[0], -m[1], -m[2], m[3]]
  const det = pa * pd - pb * pc
  const hw = source.width / 2
  const hh = source.height / 2
  const ex = Math.abs(pa) * hw + Math.abs(pc) * hh
  const ey = Math.abs(pb) * hw + Math.abs(pd) * hh
  const width = Math.max(1, Math.ceil(2 * ex - 1e-6))
  const height = Math.max(1, Math.ceil(2 * ey - 1e-6))
  const ink = new Uint8Array(width * height)
  // The inverse, pixels of the result → pixels of the source.
  const ia = pd / det
  const ib = -pb / det
  const ic = -pc / det
  const id = pa / det
  const sw = source.width
  const sh = source.height
  const src = source.ink
  for (let r = 0; r < height; r++) {
    const v = r + 0.5 - height / 2
    for (let c = 0; c < width; c++) {
      const u = c + 0.5 - width / 2
      const x = ia * u + ic * v + hw - 0.5
      const y = ib * u + id * v + hh - 0.5
      const x0 = Math.floor(x + 1e-9)
      const y0 = Math.floor(y + 1e-9)
      const fx = Math.max(0, x - x0)
      const fy = Math.max(0, y - y0)
      let sum = 0
      for (let k = 0; k < 4; k++) {
        const xi = x0 + (k & 1)
        const yi = y0 + (k >> 1)
        const w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy)
        if (w > 0 && xi >= 0 && yi >= 0 && xi < sw && yi < sh) sum += w * src[yi * sw + xi]
      }
      ink[r * width + c] = Math.round(sum)
    }
  }
  const ou = source.originX - hw
  const ov = source.originY - hh
  return {
    width,
    height,
    ink,
    originX: pa * ou + pc * ov + width / 2,
    originY: pb * ou + pd * ov + height / 2,
  }
}

/**
 * `template` as ink at its own resolution: a raster template's pixels, or a vector template's
 * segments drawn `PDF_VISUAL_SEARCH.raster.vectorLineMm` wide at `pxPerMm` (the page's). Null for
 * a template with nothing to draw (a text symbol, `kind: 'text'`).
 */
export function templateInk(
  template: VisualTemplate,
  pxPerMm: number,
): { bitmap: InkBitmap; pxPerMm: number } | null {
  const raster = template.raster
  if (raster) {
    const ink = new Uint8Array(raster.width * raster.height)
    for (let i = 0; i < ink.length; i++) ink[i] = 255 - raster.pixels[i]
    const origin = raster.origin ?? { x: raster.width / 2, y: raster.height / 2 }
    return {
      bitmap: {
        width: raster.width,
        height: raster.height,
        ink,
        originX: origin.x,
        originY: origin.y,
      },
      pxPerMm: raster.pxPerMm,
    }
  }
  if (template.segments.length < 4) return null
  return { bitmap: drawSegments(template.segments, pxPerMm, P.vectorLineMm), pxPerMm }
}

/**
 * Segments `[ax, ay, bx, by]` (template mm around the centroid, Y up) drawn as antialiased lines
 * `lineMm` wide (at least a pixel), with `templateMarginMm` of white around them.
 */
export function drawSegments(
  segments: readonly number[],
  pxPerMm: number,
  lineMm: number,
): InkBitmap {
  const half = Math.max(0.5, (lineMm * pxPerMm) / 2)
  const pad = half / pxPerMm + P.templateMarginMm
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < segments.length; i += 2) {
    minX = Math.min(minX, segments[i])
    maxX = Math.max(maxX, segments[i])
    minY = Math.min(minY, segments[i + 1])
    maxY = Math.max(maxY, segments[i + 1])
  }
  minX -= pad
  minY -= pad
  maxX += pad
  maxY += pad
  const width = Math.max(1, Math.ceil((maxX - minX) * pxPerMm))
  const height = Math.max(1, Math.ceil((maxY - minY) * pxPerMm))
  const ink = new Uint8Array(width * height)
  // Pixel space: column = (x − minX) · pxPerMm, row = (maxY − y) · pxPerMm.
  for (let i = 0; i + 3 < segments.length; i += 4) {
    const ax = (segments[i] - minX) * pxPerMm
    const ay = (maxY - segments[i + 1]) * pxPerMm
    const bx = (segments[i + 2] - minX) * pxPerMm
    const by = (maxY - segments[i + 3]) * pxPerMm
    const dx = bx - ax
    const dy = by - ay
    const length2 = dx * dx + dy * dy
    const c0 = Math.max(0, Math.floor(Math.min(ax, bx) - half - 1))
    const c1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + half + 1))
    const r0 = Math.max(0, Math.floor(Math.min(ay, by) - half - 1))
    const r1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + half + 1))
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const px = c + 0.5 - ax
        const py = r + 0.5 - ay
        const t = length2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / length2)) : 0
        const distance = Math.hypot(px - t * dx, py - t * dy)
        const cover = Math.max(0, Math.min(1, half + 0.5 - distance))
        const value = Math.round(cover * 255)
        const at = r * width + c
        if (value > ink[at]) ink[at] = value
      }
    }
  }
  return { width, height, ink, originX: -minX * pxPerMm, originY: maxY * pxPerMm }
}

/**
 * A vector template as a raster template drawn at `pxPerMm`: what a search keeps when it carries
 * one template across the raster pages of a mixed set. Tag and source are kept.
 */
export function rasterTemplateFromVector(
  template: VisualTemplate,
  pxPerMm: number,
): VisualTemplate | null {
  const drawn = templateInk(template, pxPerMm)
  if (!drawn) return null
  return { ...template, kind: 'raster', raster: grayOf(drawn.bitmap, drawn.pxPerMm) }
}

/**
 * A raster template boxed on a rendered page (`boxMm`, page mm, Y up). Ink connected to the box's
 * edge is a wall or a leader and is left out, as segments crossing the box are for vector templates,
 * unless that would leave less than half the ink; the rest is trimmed to its ink with
 * `templateMarginMm` around it. The centroid is the ink-weighted centre. Null when the box holds no
 * ink.
 */
export function rasterTemplateFromPage(
  page: RasterPage,
  boxMm: PdfBox,
  source: { documentId: string | null; pageIndex: number },
): VisualTemplate | null {
  const ppm = page.pxPerMm
  const heightMm = page.height / ppm
  const c0 = Math.max(0, Math.floor(boxMm.minX * ppm))
  const c1 = Math.min(page.width, Math.ceil(boxMm.maxX * ppm))
  const r0 = Math.max(0, Math.floor((heightMm - boxMm.maxY) * ppm))
  const r1 = Math.min(page.height, Math.ceil((heightMm - boxMm.minY) * ppm))
  const w = c1 - c0
  const h = r1 - r0
  if (w <= 0 || h <= 0) return null
  const ink = new Uint8Array(w * h)
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) ink[r * w + c] = 255 - page.pixels[(r0 + r) * page.width + c0 + c]
  dropEdgeInk(ink, w, h)
  // Trim to the ink with a margin; the centroid by ink weight.
  const threshold = 255 - P.inkGray
  let minC = w
  let minR = h
  let maxC = -1
  let maxR = -1
  let total = 0
  let sx = 0
  let sy = 0
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const value = ink[r * w + c]
      if (value === 0) continue
      total += value
      sx += value * (c + 0.5)
      sy += value * (r + 0.5)
      if (value < threshold) continue
      if (c < minC) minC = c
      if (c > maxC) maxC = c
      if (r < minR) minR = r
      if (r > maxR) maxR = r
    }
  if (maxC < 0) return null
  const margin = Math.round(P.templateMarginMm * ppm)
  const tc0 = Math.max(0, minC - margin)
  const tc1 = Math.min(w, maxC + 1 + margin)
  const tr0 = Math.max(0, minR - margin)
  const tr1 = Math.min(h, maxR + 1 + margin)
  const tw = tc1 - tc0
  const th = tr1 - tr0
  const trimmed = new Uint8Array(tw * th)
  for (let r = 0; r < th; r++)
    trimmed.set(ink.subarray((tr0 + r) * w + tc0, (tr0 + r) * w + tc1), r * tw)
  const bitmap: InkBitmap = {
    width: tw,
    height: th,
    ink: trimmed,
    originX: sx / total - tc0,
    originY: sy / total - tr0,
  }
  let radius = 0
  for (let r = 0; r < th; r++)
    for (let c = 0; c < tw; c++)
      if (trimmed[r * tw + c] >= threshold)
        radius = Math.max(radius, Math.hypot(c + 0.5 - bitmap.originX, r + 0.5 - bitmap.originY))
  return {
    kind: 'raster',
    source: { ...source, boxMm },
    segments: [],
    arcRadii: [],
    filled: false,
    radiusMm: radius / ppm,
    hash: null,
    mirrorHash: null,
    tag: null,
    raster: grayOf(bitmap, ppm),
  }
}

function grayOf(bitmap: InkBitmap, pxPerMm: number): NonNullable<VisualTemplate['raster']> {
  const pixels = new Uint8Array(bitmap.ink.length)
  for (let i = 0; i < pixels.length; i++) pixels[i] = 255 - bitmap.ink[i]
  return {
    width: bitmap.width,
    height: bitmap.height,
    pxPerMm,
    pixels,
    origin: { x: bitmap.originX, y: bitmap.originY },
  }
}

/**
 * Clears, in place, the ink connected (8-neighbours, above `inkGray`) to the bitmap's edge and the
 * antialiased pixels beside it, unless less than half the ink would remain.
 */
function dropEdgeInk(ink: Uint8Array, w: number, h: number): void {
  const threshold = 255 - P.inkGray
  const reached = new Uint8Array(w * h)
  const stack: number[] = []
  const seed = (i: number) => {
    if (!reached[i] && ink[i] >= threshold) {
      reached[i] = 1
      stack.push(i)
    }
  }
  for (let c = 0; c < w; c++) {
    seed(c)
    seed((h - 1) * w + c)
  }
  for (let r = 0; r < h; r++) {
    seed(r * w)
    seed(r * w + w - 1)
  }
  while (stack.length) {
    const i = stack.pop() as number
    const r = (i / w) | 0
    const c = i - r * w
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr
        const cc = c + dc
        if (rr >= 0 && cc >= 0 && rr < h && cc < w) seed(rr * w + cc)
      }
  }
  let all = 0
  let dropped = 0
  for (let i = 0; i < ink.length; i++) {
    all += ink[i]
    if (reached[i]) dropped += ink[i]
  }
  if (dropped === 0 || all - dropped < all / 2) return
  // The faint fringe beside dropped ink goes with it; the kept ink's own fringe stays.
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const i = r * w + c
      if (reached[i] || ink[i] >= threshold) continue
      let nearDropped = false
      for (let dr = -1; dr <= 1 && !nearDropped; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr
          const cc = c + dc
          if (rr >= 0 && cc >= 0 && rr < h && cc < w && reached[rr * w + cc] === 1) {
            nearDropped = true
            break
          }
        }
      if (nearDropped) ink[i] = 0
    }
  for (let i = 0; i < ink.length; i++) if (reached[i]) ink[i] = 0
}
