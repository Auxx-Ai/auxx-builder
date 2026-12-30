/**
 * Visual Search's raster fallback matcher: a template found on a page rendered as gray pixels, for
 * pages the vector matcher cannot read (`notSearched`: too dense, scans, image pages) and templates
 * boxed on an image.
 *
 * Method: zero-mean normalized cross-correlation (NCC) of ink over an image pyramid (2 × 2
 * averages per level) after a slight blur of both. The template is posed at 0°, 90°, 180° and
 * 270°, each also mirrored (identical poses are searched once; finer angles with `fineAngles`, more
 * scales with Any size, each a time cost). A coarse pass scores every position at the most reduced
 * level where the template is still `coarseMinPx` across, skipping windows with too little ink; its
 * local maxima are followed down the pyramid (a short climb per level, dropped under
 * `refineMinScore`) and scored at full resolution. Hits overlapping more than `suppressOverlap`
 * keep the best; bands per `PDF_VISUAL_SEARCH.raster` (a raster hit is never Exact). Positions come
 * back in page mm (origin lower left, Y up; the bitmap's rows run from the top).
 *
 * Pure and platform-neutral (no canvas, no pdf.js): the `pdf.visual-search` job calls it per page in
 * its worker (`searchRasterPage`, `./raster-search.ts`), tests call it on synthetic bitmaps. Nothing
 * is allocated per pixel; the coarse window sums slide along rows.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type {
  VisualBand,
  VisualHit,
  VisualPageResult,
  VisualSearchOptions,
  VisualTemplate,
} from './model'
import {
  type InkBitmap,
  type RasterLinear,
  type RasterPage,
  templateInk,
  transformInk,
} from './raster-template'

const P = PDF_VISUAL_SEARCH.raster

/** One level of a pyramid: ink, 0 white to 255 black. */
interface Level {
  width: number
  height: number
  ink: Uint8Array
}

/** A level of a template's pyramid with the sums its NCC needs. */
interface TemplateLevel extends Level {
  sum: number
  /** Σ t² − (Σ t)² / n. */
  variance: number
}

/** A pose of the template and its bitmap at each level of the pyramid. */
interface Variant {
  rotation: number
  mirrored: boolean
  scale: number
  levels: TemplateLevel[]
  /** The coarse level's bitmap as nonzero entries: flat offsets in the page's row stride, values. */
  coarse: { level: number; offsets: Int32Array; values: Uint8Array; sum: number; sum2: number }
  /** The template centroid and corners relative to the bitmap's centre, page pixels (Y down). */
  origin: { x: number; y: number }
  corners: { x: number; y: number }[]
}

interface Candidate {
  variant: Variant
  x: number
  y: number
  score: number
}

const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now())

/** A page's ink and its pyramid: smoothed (`smooth`), then each level the 2 × 2 average of the one before. */
function pagePyramid(page: RasterPage, levels: number): Level[] {
  const ink = smooth(page.pixels, page.width, page.height, true)
  const pyramid: Level[] = [{ width: page.width, height: page.height, ink }]
  for (let l = 1; l <= levels; l++) {
    const below = pyramid[l - 1]
    const width = below.width >> 1
    const height = below.height >> 1
    if (width < 1 || height < 1) break
    pyramid.push({ width, height, ink: halve(below, width, height) })
  }
  return pyramid
}

/**
 * `values` smoothed by the binomial kernel 1-4-6-4-1 across and down (≈ a Gaussian of 1 pixel;
 * outside counts as white), as ink: gray inverted first when `gray`. A line a fraction of a pixel
 * off, or a pen a little wider than the template's, still correlates.
 */
function smooth(values: Uint8Array, width: number, height: number, gray: boolean): Uint8Array {
  const tmp = new Uint16Array(values.length)
  const out = new Uint8Array(values.length)
  const blank = gray ? 255 : 0
  const at = (i: number) => (gray ? 255 - values[i] : values[i])
  for (let r = 0; r < height; r++) {
    const row = r * width
    if (width < 5) {
      for (let c = 0; c < width; c++) {
        let sum = 0
        for (let k = -2; k <= 2; k++) {
          const cc = c + k
          if (cc >= 0 && cc < width) sum += KERNEL[k + 2] * at(row + cc)
        }
        tmp[row + c] = sum
      }
      continue
    }
    tmp[row] = 6 * at(row) + 4 * at(row + 1) + at(row + 2)
    tmp[row + 1] = 4 * at(row) + 6 * at(row + 1) + 4 * at(row + 2) + at(row + 3)
    const end = row + width - 2
    if (gray)
      for (let i = row + 2; i < end; i++)
        tmp[i] =
          16 * blank -
          (values[i - 2] + 4 * values[i - 1] + 6 * values[i] + 4 * values[i + 1] + values[i + 2])
    else
      for (let i = row + 2; i < end; i++)
        tmp[i] =
          values[i - 2] + 4 * values[i - 1] + 6 * values[i] + 4 * values[i + 1] + values[i + 2]
    tmp[end] = at(end - 2) + 4 * at(end - 1) + 6 * at(end) + 4 * at(end + 1)
    tmp[end + 1] = at(end - 1) + 4 * at(end) + 6 * at(end + 1)
  }
  for (let r = 0; r < height; r++) {
    const row = r * width
    if (r >= 2 && r + 2 < height) {
      const u2 = row - 2 * width
      const u1 = row - width
      const d1 = row + width
      const d2 = row + 2 * width
      for (let c = 0; c < width; c++)
        out[row + c] =
          (tmp[u2 + c] +
            4 * tmp[u1 + c] +
            6 * tmp[row + c] +
            4 * tmp[d1 + c] +
            tmp[d2 + c] +
            128) >>
          8
      continue
    }
    for (let c = 0; c < width; c++) {
      let sum = 0
      for (let k = -2; k <= 2; k++) {
        const rr = r + k
        if (rr >= 0 && rr < height) sum += KERNEL[k + 2] * tmp[rr * width + c]
      }
      out[row + c] = (sum + 128) >> 8
    }
  }
  return out
}

const KERNEL = [1, 4, 6, 4, 1] as const

/** The 2 × 2 average of `level` into `width` × `height` (outside counts as white). */
function halve(level: Level, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height)
  const { width: w, height: h, ink } = level
  for (let r = 0; r < height; r++) {
    const r0 = 2 * r
    const r1 = Math.min(h - 1, r0 + 1)
    const both = r1 !== r0
    for (let c = 0; c < width; c++) {
      const c0 = 2 * c
      const c1 = c0 + 1 < w ? c0 + 1 : -1
      let sum = ink[r0 * w + c0]
      if (c1 >= 0) sum += ink[r0 * w + c1]
      if (both) sum += ink[r1 * w + c0] + (c1 >= 0 ? ink[r1 * w + c1] : 0)
      out[r * width + c] = (sum + 2) >> 2
    }
  }
  return out
}

/** A template bitmap's pyramid, halved with rounding up so no ink is lost at an odd edge. */
function templatePyramid(bitmap: InkBitmap, levels: number): TemplateLevel[] {
  const withSums = (level: Level): TemplateLevel => {
    let sum = 0
    let sum2 = 0
    for (const value of level.ink) {
      sum += value
      sum2 += value * value
    }
    return { ...level, sum, variance: sum2 - (sum * sum) / level.ink.length }
  }
  const pyramid = [withSums({ width: bitmap.width, height: bitmap.height, ink: bitmap.ink })]
  for (let l = 1; l <= levels; l++) {
    const below = pyramid[l - 1]
    const width = Math.ceil(below.width / 2)
    const height = Math.ceil(below.height / 2)
    pyramid.push(withSums({ width, height, ink: halve(below, width, height) }))
  }
  return pyramid
}

/** The poses a search tries: turns, mirrors and scales per the options and the policy. */
function poses(
  options: VisualSearchOptions,
): { rotation: number; mirrored: boolean; scale: number }[] {
  const step = options.fineAngles ? P.fineAngleStepDeg : 90
  const angles: number[] = []
  if (options.sameRotation) angles.push(0)
  else for (let degrees = 0; degrees < 360 - 1e-9; degrees += step) angles.push(degrees)
  const scales: readonly number[] = options.anySize ? P.anySizeScales : [1]
  const out: { rotation: number; mirrored: boolean; scale: number }[] = []
  for (const scale of scales)
    for (const mirrored of [false, true])
      for (const degrees of angles)
        out.push({ rotation: (degrees * Math.PI) / 180, mirrored, scale })
  return out
}

/** Exact zero for multiples of a quarter turn, so those poses resample without blur. */
const trig = (value: number) => (Math.abs(value) < 1e-12 ? 0 : value)

/**
 * The template's variants for a page at `pxPerMm` whose pyramid has `pageLevels` levels above the
 * full resolution; identical bitmaps (symmetric symbols) are kept once.
 */
function variants(
  template: VisualTemplate,
  options: VisualSearchOptions,
  pxPerMm: number,
  pageLevels: number,
  stride: number[],
): Variant[] {
  const drawn = templateInk(template, pxPerMm)
  if (!drawn) return []
  const ratio = pxPerMm / drawn.pxPerMm
  const out: Variant[] = []
  for (const pose of poses(options)) {
    const cos = trig(Math.cos(pose.rotation))
    const sin = trig(Math.sin(pose.rotation))
    const f = ratio * pose.scale
    const flip = pose.mirrored ? -1 : 1
    // R(θ) · F, F = (x, y) → (−x, y) when mirrored; [a, b, c, d] maps (x, y) → (a x + c y, b x + d y).
    const linear: RasterLinear = [f * cos * flip, f * sin * flip, -f * sin, f * cos]
    const turned = transformInk(drawn.bitmap, linear)
    const bitmap = { ...turned, ink: smooth(turned.ink, turned.width, turned.height, false) }
    if (out.some((v) => sameInk(v.levels[0], bitmap))) continue
    const shorter = Math.min(bitmap.width, bitmap.height)
    let level = 0
    while (level < pageLevels && shorter / 2 ** (level + 1) >= P.coarseMinPx) level++
    const levels = templatePyramid(bitmap, level)
    const pixel: RasterLinear = [linear[0], -linear[1], -linear[2], linear[3]]
    const source = drawn.bitmap
    const toPage = (u: number, v: number) => ({
      x: pixel[0] * u + pixel[2] * v,
      y: pixel[1] * u + pixel[3] * v,
    })
    const hw = source.width / 2
    const hh = source.height / 2
    out.push({
      ...pose,
      levels,
      coarse: sparse(levels[level], level, stride[level]),
      origin: toPage(source.originX - hw, source.originY - hh),
      corners: [toPage(-hw, -hh), toPage(hw, -hh), toPage(hw, hh), toPage(-hw, hh)],
    })
  }
  return out
}

function sameInk(a: Level, b: InkBitmap): boolean {
  if (a.width !== b.width || a.height !== b.height) return false
  for (let i = 0; i < a.ink.length; i++) if (a.ink[i] !== b.ink[i]) return false
  return true
}

/** A level's nonzero pixels as flat offsets in a page row `stride`, with the sums NCC needs. */
function sparse(level: Level, index: number, stride: number): Variant['coarse'] {
  const offsets: number[] = []
  const values: number[] = []
  let sum = 0
  let sum2 = 0
  for (let r = 0; r < level.height; r++)
    for (let c = 0; c < level.width; c++) {
      const value = level.ink[r * level.width + c]
      if (value === 0) continue
      offsets.push(r * stride + c)
      values.push(value)
      sum += value
      sum2 += value * value
    }
  return {
    level: index,
    offsets: Int32Array.from(offsets),
    values: Uint8Array.from(values),
    sum,
    sum2,
  }
}

/**
 * The coarse pass of one variant: NCC at every position of its coarse level whose window holds at
 * least `coarseMinInk` of the template's ink; local maxima at or above `coarseMinScore` are pushed
 * to `out`. `scores` is scratch of the level's size.
 */
function coarsePass(variant: Variant, page: Level, scores: Float32Array, out: Candidate[]): void {
  const { level, offsets, values, sum: tSum, sum2: tSum2 } = variant.coarse
  const tmpl = variant.levels[level]
  const tw = tmpl.width
  const th = tmpl.height
  const W = page.width
  const H = page.height
  if (tw > W || th > H || offsets.length === 0) return
  const n = tw * th
  const tVar = tSum2 - (tSum * tSum) / n
  if (tVar <= 0) return
  const minInk = P.coarseMinInk * tSum
  const ink = page.ink
  const xs = W - tw + 1
  const ys = H - th + 1
  scores.fill(-1, 0, xs * ys)
  const colSum = new Float64Array(W)
  const colSum2 = new Float64Array(W)
  for (let r = 0; r < th; r++)
    for (let c = 0; c < W; c++) {
      const value = ink[r * W + c]
      colSum[c] += value
      colSum2[c] += value * value
    }
  const count = offsets.length
  for (let y = 0; y < ys; y++) {
    if (y > 0) {
      const gone = (y - 1) * W
      const added = (y + th - 1) * W
      for (let c = 0; c < W; c++) {
        const a = ink[gone + c]
        const b = ink[added + c]
        colSum[c] += b - a
        colSum2[c] += b * b - a * a
      }
    }
    let s = 0
    let s2 = 0
    for (let c = 0; c < tw; c++) {
      s += colSum[c]
      s2 += colSum2[c]
    }
    const row = y * W
    for (let x = 0; x < xs; x++) {
      if (x > 0) {
        s += colSum[x + tw - 1] - colSum[x - 1]
        s2 += colSum2[x + tw - 1] - colSum2[x - 1]
      }
      if (s < minInk) continue
      const iVar = s2 - (s * s) / n
      if (iVar <= 0) continue
      const base = row + x
      let dot = 0
      for (let k = 0; k < count; k++) dot += values[k] * ink[base + offsets[k]]
      scores[y * xs + x] = (dot - (s * tSum) / n) / Math.sqrt(iVar * tVar)
    }
  }
  for (let y = 0; y < ys; y++)
    for (let x = 0; x < xs; x++) {
      const score = scores[y * xs + x]
      if (score < P.coarseMinScore) continue
      let peak = true
      for (let dy = -1; dy <= 1 && peak; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const yy = y + dy
          const xx = x + dx
          if (yy < 0 || xx < 0 || yy >= ys || xx >= xs) continue
          const other = scores[yy * xs + xx]
          // Ties go to the first in reading order.
          if (other > score || (other === score && (dy < 0 || (dy === 0 && dx < 0)))) {
            peak = false
            break
          }
        }
      if (peak) out.push({ variant, x, y, score })
    }
}

/** NCC of `tmpl` with `page` at top-left (x, y), the window wholly inside; −1 for a blank window. */
function scoreAt(tmpl: TemplateLevel, page: Level, x: number, y: number): number {
  const tw = tmpl.width
  const th = tmpl.height
  const W = page.width
  const t = tmpl.ink
  const ink = page.ink
  let s = 0
  let s2 = 0
  let dot = 0
  for (let r = 0; r < th; r++) {
    const pr = (y + r) * W + x
    const tr = r * tw
    for (let c = 0; c < tw; c++) {
      const b = ink[pr + c]
      s += b
      s2 += b * b
      dot += t[tr + c] * b
    }
  }
  const n = tw * th
  const iVar = s2 - (s * s) / n
  if (iVar <= 0 || tmpl.variance <= 0) return -1
  return (dot - (s * tmpl.sum) / n) / Math.sqrt(iVar * tmpl.variance)
}

/**
 * A candidate followed from its coarse level down to full resolution: at each level the doubled
 * position climbs to the best neighbour (3 × 3) until none is better, at most `refinePx` steps.
 * Null when it falls under `refineMinScore` above full resolution, or nowhere fits.
 */
function refine(candidate: Candidate, pyramid: Level[]): Candidate | null {
  let { x, y } = candidate
  let score = candidate.score
  for (let level = candidate.variant.coarse.level - 1; level >= 0; level--) {
    const tmpl = candidate.variant.levels[level]
    const page = pyramid[level]
    const maxX = page.width - tmpl.width
    const maxY = page.height - tmpl.height
    if (maxX < 0 || maxY < 0) return null
    x = Math.min(Math.max(0, 2 * x), maxX)
    y = Math.min(Math.max(0, 2 * y), maxY)
    score = scoreAt(tmpl, page, x, y)
    for (let step = 0; step < P.refinePx; step++) {
      let bestX = x
      let bestY = y
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if ((dx === 0 && dy === 0) || xx < 0 || yy < 0 || xx > maxX || yy > maxY) continue
          const value = scoreAt(tmpl, page, xx, yy)
          if (value > score) {
            score = value
            bestX = xx
            bestY = yy
          }
        }
      if (bestX === x && bestY === y) break
      x = bestX
      y = bestY
    }
    if (level > 0 && score < P.refineMinScore) return null
  }
  return { ...candidate, x, y, score }
}

function bandOf(score: number): VisualBand | null {
  if (score >= P.strong) return 'strong'
  if (score >= P.review) return 'review'
  return null
}

/** Area of the overlap of two pixel boxes over the smaller one's area. */
function overlapShare(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (w <= 0 || h <= 0) return 0
  return (w * h) / Math.min(a.w * a.h, b.w * b.h)
}

/**
 * `template` found on `gray` (one page rendered at `gray.pxPerMm`, rows from the top): hits in the
 * raster bands, best first, with their pose and outline in page mm, `source: 'raster'`. A text
 * template, or one that does not fit on the page, finds nothing. `similar` stays empty: a raster
 * hit has no anchor to group near-misses by (P9).
 */
export function matchRasterPage(
  gray: RasterPage,
  template: VisualTemplate,
  options: VisualSearchOptions,
  page: { documentId: string; pageIndex: number },
): VisualPageResult {
  const started = now()
  const pyramid = pagePyramid(gray, P.maxLevels)
  const all = variants(
    template,
    options,
    gray.pxPerMm,
    pyramid.length - 1,
    pyramid.map((level) => level.width),
  )
  let candidates: Candidate[] = []
  const scratch = new Map<number, Float32Array>()
  for (const variant of all) {
    const level = pyramid[variant.coarse.level]
    let scores = scratch.get(variant.coarse.level)
    if (!scores) {
      scores = new Float32Array(level.width * level.height)
      scratch.set(variant.coarse.level, scores)
    }
    coarsePass(variant, level, scores, candidates)
  }
  scratch.clear()
  if (candidates.length > P.maxCandidates) {
    candidates.sort((a, b) => b.score - a.score)
    candidates = candidates.slice(0, P.maxCandidates)
  }
  const found: (Candidate & { band: VisualBand })[] = []
  for (const candidate of candidates) {
    const refined = refine(candidate, pyramid)
    const band = refined && bandOf(refined.score)
    if (refined && band) found.push({ ...refined, band })
  }
  found.sort((a, b) => b.score - a.score)
  const kept: (Candidate & { band: VisualBand })[] = []
  const box = (c: Candidate) => ({
    x: c.x,
    y: c.y,
    w: c.variant.levels[0].width,
    h: c.variant.levels[0].height,
  })
  for (const hit of found)
    if (!kept.some((k) => overlapShare(box(k), box(hit)) > P.suppressOverlap)) kept.push(hit)
  const ppm = gray.pxPerMm
  const heightMm = gray.height / ppm
  const toMm = (px: number, py: number) => ({ x: px / ppm, y: heightMm - py / ppm })
  const hits: VisualHit[] = kept.map((hit) => {
    const v = hit.variant
    const cx = hit.x + v.levels[0].width / 2
    const cy = hit.y + v.levels[0].height / 2
    const centroid = toMm(cx + v.origin.x, cy + v.origin.y)
    return {
      id: `${page.documentId}:${page.pageIndex}:${Math.round(centroid.x)}:${Math.round(centroid.y)}`,
      documentId: page.documentId,
      pageIndex: page.pageIndex,
      pose: {
        x: centroid.x,
        y: centroid.y,
        rotation: v.rotation,
        mirrored: v.mirrored,
        scale: v.scale,
      },
      score: Math.min(1, Math.max(0, hit.score)),
      band: hit.band,
      source: 'raster',
      outlineMm: v.corners.map((corner) => toMm(cx + corner.x, cy + corner.y)),
    }
  })
  return {
    documentId: page.documentId,
    pageIndex: page.pageIndex,
    hits,
    similar: [],
    ms: now() - started,
  }
}
