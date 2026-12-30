/**
 * The diff of Compare (brief P5-h): two pages rendered as grayscale bitmaps, the older resampled
 * into the newer page's pixels through the alignment (C14), the pixels that differ by more than the
 * sensitivity's threshold marked as added (darker on the newer page) or removed (darker on the
 * older), grown and grouped into regions, and each region's bounds given in both pages' mm.
 *
 * Pure and platform-neutral: no canvas, no pdf.js. The rendering is the job's
 * (`../jobs/compare.ts`), so the diff runs in Node tests on synthetic bitmaps and in the worker on
 * rendered pages alike. Every step is linear in the pixels with typed-array buffers allocated once
 * per pair; nothing is allocated per pixel.
 *
 * Noise: a pixel counts as different only when it is darker than all the ink of the other page
 * within `noisePx` of it, that ink summed over 2 × 2 boxes so a line spread over two pixels by a
 * sub-pixel shift counts as dark as the line on one pixel. A reprint whose lines land a fraction of
 * a pixel apart, or antialias differently, gives no difference; a real line, however thin, does,
 * unless it lies within `noisePx` of ink on the other page.
 */
import { PDF_COMPARE, type PdfCompareSensitivity } from '../../config/pdf-compare-policy'
import { type Affine2, multiplyAffine, tryInvertAffine } from '../../geometry/affine2'
import type { Point2 } from '../../geometry/vec2'
import type { PdfCompareChange } from '../model/link'

/** An affine `[a, b, c, d, e, f]`: (x, y) → (a x + c y + e, b x + d y + f). */
export type CompareAffine = Affine2

/**
 * A page rendered for Compare: one byte per pixel, 0 black to 255 white, rows from the top of the
 * unrotated page. Pixel (0, 0) covers page mm x in [0, 1 / pxPerMm), y in (heightMm − 1 / pxPerMm,
 * heightMm].
 */
export interface CompareBitmap {
  widthPx: number
  heightPx: number
  pixels: Uint8Array
  /** Pixels per mm, the same across and down. */
  pxPerMm: number
  /** The unrotated page's height, mm (the bitmap's top edge). */
  heightMm: number
}

/** An axis-aligned box in page mm (lower-left origin, Y up). */
export interface CompareBoxMm {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** One changed region of a page pair. */
export interface CompareRegion {
  change: PdfCompareChange
  /** Bounds of the differing ink on the newer page, mm. */
  newerMm: CompareBoxMm
  /** The same bounds on the older page, mm (through the inverse alignment). */
  olderMm: CompareBoxMm
  /** Pixels darker on the newer page (added ink) and on the older (removed ink). */
  addedPx: number
  removedPx: number
}

export interface CompareDiffOptions {
  /** Gray-level difference (0 to 255) above which a pixel differs. */
  threshold: number
  /** Distance in pixels within which ink on the other page hides a difference (≥ 0). */
  noisePx: number
  /** Differences are grown by this many pixels before grouping (≥ 0). */
  dilationPx: number
  /** A region narrower and lower than this is dropped, mm. */
  minChangeMm: number
  /** A region is `changed` when its smaller kind is at least this share of its pixels. */
  changedMinShare: number
}

/** The diff options of a sensitivity, with the policy's defaults. */
export function compareDiffOptions(
  sensitivity: PdfCompareSensitivity = PDF_COMPARE.defaultSensitivity,
  minChangeMm: number = PDF_COMPARE.minChangeMm,
): CompareDiffOptions {
  return {
    threshold: PDF_COMPARE.thresholds[sensitivity],
    noisePx: PDF_COMPARE.noisePx,
    dilationPx: PDF_COMPARE.dilationPx,
    minChangeMm,
    changedMinShare: PDF_COMPARE.changedMinShare,
  }
}

/**
 * Pixels per mm for a page of `widthMm` × `heightMm` at `dpi`, lowered so the bitmap has at most
 * `maxPixels` pixels (L7: `PDF_COMPARE.dpi` capped by `maxPixels`).
 */
export function comparePxPerMm(
  widthMm: number,
  heightMm: number,
  dpi: number = PDF_COMPARE.dpi,
  maxPixels: number = PDF_COMPARE.maxPixels,
): number {
  const wanted = dpi / 25.4
  const pixels = widthMm * heightMm * wanted * wanted
  return pixels > maxPixels ? wanted * Math.sqrt(maxPixels / pixels) : wanted
}

/** The inverse of an affine; throws for one that collapses the plane. */
export function invertAffine(m: CompareAffine): CompareAffine {
  const det = m[0] * m[3] - m[1] * m[2]
  const inverse = Number.isFinite(det) ? tryInvertAffine(m, 1e-12) : null
  if (!inverse) throw new RangeError('The alignment cannot be inverted.')
  return inverse
}

/** `second` after `first`. */
export const composeAffine = (first: CompareAffine, second: CompareAffine): CompareAffine =>
  multiplyAffine(second, first)

/** A bitmap's pixel coordinates (corner-based, Y down) to its page mm. */
const pxToMm = (page: CompareBitmap): CompareAffine => [
  1 / page.pxPerMm,
  0,
  0,
  -1 / page.pxPerMm,
  0,
  page.heightMm,
]

/** Page mm to a bitmap's pixel coordinates (corner-based, Y down). */
const mmToPx = (page: CompareBitmap): CompareAffine => [
  page.pxPerMm,
  0,
  0,
  -page.pxPerMm,
  0,
  page.heightMm * page.pxPerMm,
]

/**
 * `older` resampled into `newer`'s pixels (nearest pixel at each pixel centre); white outside the
 * older page. `olderToNewerMm` maps the older page's mm onto the newer's.
 */
export function resampleInto(
  older: CompareBitmap,
  newer: Pick<CompareBitmap, 'widthPx' | 'heightPx' | 'pxPerMm' | 'heightMm'>,
  olderToNewerMm: CompareAffine,
  out: Uint8Array = new Uint8Array(newer.widthPx * newer.heightPx),
): Uint8Array {
  // Newer pixel corner → newer mm → older mm → older pixel corner.
  const map = composeAffine(
    composeAffine(pxToMm(newer as CompareBitmap), invertAffine(olderToNewerMm)),
    mmToPx(older),
  )
  const [a, b, c, d, e, f] = map
  const W = newer.widthPx
  const H = newer.heightPx
  const ow = older.widthPx
  const oh = older.heightPx
  const src = older.pixels
  for (let y = 0; y < H; y++) {
    // The pixel centre (x + 0.5, y + 0.5).
    let sx = a * 0.5 + c * (y + 0.5) + e
    let sy = b * 0.5 + d * (y + 0.5) + f
    let p = y * W
    for (let x = 0; x < W; x++, p++, sx += a, sy += b) {
      const ix = Math.floor(sx)
      const iy = Math.floor(sy)
      out[p] = ix >= 0 && iy >= 0 && ix < ow && iy < oh ? src[iy * ow + ix] : 255
    }
  }
  return out
}

/**
 * The gray of each 2 × 2 box of pixels with the box's darkness summed (255 minus the sum of
 * 255 − gray, at least 0), the box at (x, y) covering x to x + 1 and y to y + 1. A line that a
 * sub-pixel shift spreads over two pixels keeps its darkness here, where each of its pixels alone
 * is lighter than the line drawn on one pixel.
 */
function boxGray(src: Uint8Array, width: number, height: number, out: Uint8Array): Uint8Array {
  for (let y = 0; y < height; y++) {
    const row = y * width
    if (y + 1 < height) {
      const below = row + width
      // Each pair of a column's two pixels, summed once and reused by the box to its left.
      let left = 510 - src[row] - src[below]
      for (let x = 0; x + 1 < width; x++) {
        const right = 510 - src[row + x + 1] - src[below + x + 1]
        const dark = left + right
        out[row + x] = dark >= 255 ? 0 : 255 - dark
        left = right
      }
      out[row + width - 1] = left >= 255 ? 0 : 255 - left
    } else {
      for (let x = 0; x < width; x++) {
        const dark = 255 - src[row + x] + (x + 1 < width ? 255 - src[row + x + 1] : 0)
        out[row + x] = dark >= 255 ? 0 : 255 - dark
      }
    }
  }
  return out
}

/** The darkest value of row `row` (its first index) from x − before to x + after, clipped. */
function clippedMin(
  src: Uint8Array,
  row: number,
  x: number,
  width: number,
  before: number,
  after: number,
): number {
  const to = row + Math.min(width - 1, x + after)
  let m = 255
  for (let k = row + Math.max(0, x - before); k <= to; k++) if (src[k] < m) m = src[k]
  return m
}

/**
 * The darkest value of `src` in the window from `before` pixels before to `after` pixels after
 * each pixel, across and down, into `out` (which may be `src`; `scratch` may not).
 */
function minFilter(
  src: Uint8Array,
  width: number,
  height: number,
  before: number,
  after: number,
  scratch: Uint8Array,
  out: Uint8Array,
): Uint8Array {
  // Across, into scratch: the window clipped near the row's ends, unclipped in between.
  const span = before + after
  const innerFrom = Math.min(before, width)
  const innerTo = Math.max(innerFrom, width - after)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < innerFrom; x++)
      scratch[row + x] = clippedMin(src, row, x, width, before, after)
    for (let x = innerFrom; x < innerTo; x++) {
      const from = row + x - before
      let m = src[from]
      for (let k = from + 1; k <= from + span; k++) if (src[k] < m) m = src[k]
      scratch[row + x] = m
    }
    for (let x = innerTo; x < width; x++)
      scratch[row + x] = clippedMin(src, row, x, width, before, after)
  }
  // Down, a row at a time, into out.
  for (let y = 0; y < height; y++) {
    const row = y * width
    const from = (y < before ? 0 : y - before) * width
    const to = (y + after >= height ? height - 1 : y + after) * width
    out.set(scratch.subarray(from, from + width), row)
    for (let k = from + width; k <= to; k += width) {
      for (let x = 0; x < width; x++) {
        const v = scratch[k + x]
        if (v < out[row + x]) out[row + x] = v
      }
    }
  }
  return out
}

/**
 * For each pixel, the darkest 2 × 2 box (`boxGray`) of `src` that reaches within `radius` of it:
 * what ink of this page lies near the pixel, however a renderer spread it over pixels.
 */
function nearInk(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number,
  scratch: Uint8Array,
  out: Uint8Array,
): Uint8Array {
  boxGray(src, width, height, out)
  // The boxes reaching pixels x − radius to x + radius start at x − radius − 1 to x + radius.
  return minFilter(out, width, height, radius + 1, radius, scratch, out)
}

const ADDED = 1
const REMOVED = 2
const GROWN = 4

/**
 * Sets `GROWN` on every pixel within `radius` (a square) of a pixel marked `ADDED` or `REMOVED`.
 * Linear whatever the radius: the distance to the nearest mark is carried along each row, then
 * down each column.
 */
function grow(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
  scratch: Uint8Array,
) {
  const FAR = 0x3fffffff
  // Across: scratch[p] = 1 where a mark lies within radius on the row.
  for (let y = 0; y < height; y++) {
    const row = y * width
    let last = -FAR
    for (let x = 0; x < width; x++) {
      if (mask[row + x] & (ADDED | REMOVED)) last = x
      scratch[row + x] = x - last <= radius ? 1 : 0
    }
    let next = FAR
    for (let x = width - 1; x >= 0; x--) {
      if (mask[row + x] & (ADDED | REMOVED)) next = x
      if (next - x <= radius) scratch[row + x] = 1
    }
  }
  // Down, row by row with the last and next marked row per column.
  const last = new Int32Array(width).fill(-FAR)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (scratch[row + x]) last[x] = y
      if (y - last[x] <= radius) mask[row + x] |= GROWN
    }
  }
  const next = last.fill(FAR)
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (scratch[row + x]) next[x] = y
      if (next[x] - y <= radius) mask[row + x] |= GROWN
    }
  }
}

/**
 * Marks each pixel of `mask` as `ADDED` (the newer page is darker, by more than `threshold`, than
 * all the older page's ink within `noisePx`: `nearInk`), `REMOVED` (the other way round) or
 * neither. Returns the counts.
 */
export function markDifferences(
  olderAligned: Uint8Array,
  newer: Uint8Array,
  width: number,
  height: number,
  threshold: number,
  noisePx: number,
  mask: Uint8Array = new Uint8Array(width * height),
): { mask: Uint8Array; added: number; removed: number } {
  const n = width * height
  const scratch = new Uint8Array(n)
  // One buffer for both neighbourhoods: the older side's first, then the newer side's. The two
  // tests exclude each other: the near ink of a side is at least as dark as its own pixel.
  const near = nearInk(olderAligned, width, height, noisePx, scratch, new Uint8Array(n))
  let added = 0
  let removed = 0
  for (let p = 0; p < n; p++) {
    if (newer[p] + threshold < near[p]) {
      mask[p] = ADDED
      added++
    } else mask[p] = 0
  }
  nearInk(newer, width, height, noisePx, scratch, near)
  for (let p = 0; p < n; p++) {
    if (olderAligned[p] + threshold < near[p]) {
      mask[p] = REMOVED
      removed++
    }
  }
  return { mask, added, removed }
}

/** Growable run list: start, end (inclusive), row, parent (union-find). */
class Runs {
  start = new Int32Array(1024)
  end = new Int32Array(1024)
  row = new Int32Array(1024)
  parent = new Int32Array(1024)
  length = 0

  push(start: number, end: number, row: number): number {
    if (this.length === this.start.length) {
      const grown = (a: Int32Array) => {
        const b = new Int32Array(a.length * 2)
        b.set(a)
        return b
      }
      this.start = grown(this.start)
      this.end = grown(this.end)
      this.row = grown(this.row)
      this.parent = grown(this.parent)
    }
    const i = this.length++
    this.start[i] = start
    this.end[i] = end
    this.row[i] = row
    this.parent[i] = i
    return i
  }

  find(i: number): number {
    const parent = this.parent
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }

  union(i: number, j: number) {
    const a = this.find(i)
    const b = this.find(j)
    if (a !== b) this.parent[Math.max(a, b)] = Math.min(a, b)
  }
}

/** A region in pixels of the newer bitmap, before it is turned into mm. */
interface PixelRegion {
  added: number
  removed: number
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * The 8-connected groups of `GROWN` pixels, as runs joined by union-find, each with the bounds and
 * counts of the `ADDED` and `REMOVED` pixels inside it (the undilated ink).
 */
function pixelRegions(mask: Uint8Array, width: number, height: number): PixelRegion[] {
  const runs = new Runs()
  let previousFrom = 0
  let previousTo = 0
  for (let y = 0; y < height; y++) {
    const row = y * width
    const from = runs.length
    let x = 0
    while (x < width) {
      if (!(mask[row + x] & GROWN)) {
        x++
        continue
      }
      const start = x
      while (x < width && mask[row + x] & GROWN) x++
      runs.push(start, x - 1, y)
    }
    const to = runs.length
    // Join with the overlapping (or diagonally touching) runs of the row above.
    let j = previousFrom
    for (let i = from; i < to; i++) {
      const s = runs.start[i]
      const e = runs.end[i]
      while (j < previousTo && runs.end[j] + 1 < s) j++
      for (let k = j; k < previousTo && runs.start[k] <= e + 1; k++) runs.union(i, k)
    }
    previousFrom = from
    previousTo = to
  }
  const byRoot = new Map<number, PixelRegion>()
  for (let i = 0; i < runs.length; i++) {
    const root = runs.find(i)
    let region = byRoot.get(root)
    if (!region) {
      region = { added: 0, removed: 0, minX: width, minY: height, maxX: -1, maxY: -1 }
      byRoot.set(root, region)
    }
    const y = runs.row[i]
    const row = y * width
    for (let x = runs.start[i], e = runs.end[i]; x <= e; x++) {
      const v = mask[row + x]
      if (!(v & (ADDED | REMOVED))) continue
      if (v & ADDED) region.added++
      else region.removed++
      if (x < region.minX) region.minX = x
      if (x > region.maxX) region.maxX = x
      if (y < region.minY) region.minY = y
      if (y > region.maxY) region.maxY = y
    }
  }
  return [...byRoot.values()].filter((region) => region.added + region.removed > 0)
}

/** The axis-aligned bounds of a box's corners mapped by `m`. */
function mappedBox(box: CompareBoxMm, m: CompareAffine): CompareBoxMm {
  const [a, b, c, d, e, f] = m
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const x of [box.minX, box.maxX]) {
    for (const y of [box.minY, box.maxY]) {
      const mx = a * x + c * y + e
      const my = b * x + d * y + f
      minX = Math.min(minX, mx)
      minY = Math.min(minY, my)
      maxX = Math.max(maxX, mx)
      maxY = Math.max(maxY, my)
    }
  }
  return { minX, minY, maxX, maxY }
}

/** What a region is: one kind, or `changed` when the smaller kind has a share of its own. */
export function regionChange(
  addedPx: number,
  removedPx: number,
  changedMinShare: number,
): PdfCompareChange {
  const total = addedPx + removedPx
  if (addedPx > 0 && removedPx > 0 && Math.min(addedPx, removedPx) >= changedMinShare * total)
    return 'changed'
  return addedPx >= removedPx ? 'added' : 'removed'
}

/**
 * Whites out, in place, every pixel of `page` whose centre lies outside `polygonMm` (page mm,
 * even-odd), so a diff sees only the ink inside it: the levels and grids plan's linework diff
 * inside an area (`../drawing-index/area-changes.ts`). Returns `page`. Linear in the pixels: one
 * scanline per row with the polygon's crossings sorted.
 */
export function whiteOutside(page: CompareBitmap, polygonMm: readonly Point2[]): CompareBitmap {
  const { widthPx: W, heightPx: H, pixels, pxPerMm, heightMm } = page
  const n = polygonMm.length
  if (n < 3) {
    pixels.fill(255)
    return page
  }
  const crossings: number[] = []
  for (let y = 0; y < H; y++) {
    const my = heightMm - (y + 0.5) / pxPerMm
    crossings.length = 0
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = polygonMm[i]
      const b = polygonMm[j]
      if (a.y > my !== b.y > my) crossings.push(a.x + ((my - a.y) * (b.x - a.x)) / (b.y - a.y))
    }
    crossings.sort((p, q) => p - q)
    const row = y * W
    let x = 0
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      // Pixels whose centre (x + 0.5) / pxPerMm lies in [from, to) are inside.
      const from = Math.max(0, Math.min(W, Math.ceil(crossings[k] * pxPerMm - 0.5)))
      const to = Math.max(from, Math.min(W, Math.ceil(crossings[k + 1] * pxPerMm - 0.5)))
      if (from > x) pixels.fill(255, row + x, row + from)
      x = Math.max(x, to)
    }
    if (x < W) pixels.fill(255, row + x, row + W)
  }
  return page
}

/**
 * The changed regions of `newer` against `older`, largest first. `olderToNewerMm` is the
 * alignment (older page mm → newer page mm; identity when the pages are not aligned).
 */
export function diffBitmaps(
  older: CompareBitmap,
  newer: CompareBitmap,
  olderToNewerMm: CompareAffine,
  options: CompareDiffOptions,
): CompareRegion[] {
  const { widthPx: W, heightPx: H } = newer
  if (newer.pixels.length !== W * H || older.pixels.length !== older.widthPx * older.heightPx)
    throw new RangeError('A compare bitmap does not have its size.')
  const aligned = resampleInto(older, newer, olderToNewerMm)
  const { mask, added, removed } = markDifferences(
    aligned,
    newer.pixels,
    W,
    H,
    options.threshold,
    options.noisePx,
  )
  if (!added && !removed) return []
  // `aligned` is no longer needed: it is the scratch of the growing.
  grow(mask, W, H, options.dilationPx, aligned)
  const toMm = pxToMm(newer)
  const newerToOlder = invertAffine(olderToNewerMm)
  const regions: CompareRegion[] = []
  for (const region of pixelRegions(mask, W, H)) {
    // Pixel bounds are inclusive: the box runs to the far edge of the last pixel.
    const newerMm = mappedBox(
      { minX: region.minX, minY: region.minY, maxX: region.maxX + 1, maxY: region.maxY + 1 },
      toMm,
    )
    if (
      newerMm.maxX - newerMm.minX < options.minChangeMm &&
      newerMm.maxY - newerMm.minY < options.minChangeMm
    )
      continue
    regions.push({
      change: regionChange(region.added, region.removed, options.changedMinShare),
      newerMm,
      olderMm: mappedBox(newerMm, newerToOlder),
      addedPx: region.added,
      removedPx: region.removed,
    })
  }
  return regions.sort((a, b) => b.addedPx + b.removedPx - (a.addedPx + a.removedPx))
}
