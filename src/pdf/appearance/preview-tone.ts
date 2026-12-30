/**
 * A sheet preview's pixels in Dim or Dark: the rules of `tone.ts`, run once over a copy of a
 * preview's pixels. Pure: pixels in, pixels out, no canvas. The copy is what is shown
 * (`preview-tone-cache.ts`); the preview itself, its bytes and its caches stay the original.
 *
 * **Photos (PA7):**
 *
 * - Where a page's answer is known (`PagePhotos`: the page view read its placements), the same photos
 *   stay out, through `maskOfPagePhotos`.
 * - Elsewhere `findPreviewPhotos` looks at the preview's pixels alone: a preview has no placements,
 *   and reading an operator list per thumbnail costs too much (`PA-6`'s report). It finds a picture
 *   as a rectangle with no paper in it and many colors or, if neutral, a wide range, and then asks `readCluster`, the page rule. It is a
 *   heuristic and errs toward toning: a high-key or a small photo tones with the sheet.
 */
import type { PdfRotation } from '../../integrations/pdf'
import {
  NO_PAGE_PHOTOS,
  type PagePhoto,
  type PagePhotos,
  type PagePixels,
  pageToShown,
  type PhotoCluster,
  readCluster,
  shownToPage,
} from './page-photos'
import { keyedPhotoPixel, type PageToneMode, type Rgb, tonePixel } from './tone'

const lumaOfBytes = (r: number, g: number, b: number) =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/** What a preview pixel is, in `PreviewPhotoMask.values`. */
const MASK_TONED = 0
const MASK_PHOTO = 1
const MASK_KEYED = 2

/** Which pixels of a preview are left out of the tone; top row first. */
export interface PreviewPhotoMask {
  width: number
  height: number
  values: Uint8Array
}

/** How one pixel is toned: a memo per color, as a sheet holds few of them. */
interface PixelToner {
  /** RGB packed `0xrrggbb`, toned. */
  tone(packed: number): number
  key(packed: number): number
}

const toByte = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255)))
const pack = (rgb: Rgb) => (toByte(rgb[0]) << 16) | (toByte(rgb[1]) << 8) | toByte(rgb[2])
const unpack = (packed: number): Rgb => [
  ((packed >> 16) & 255) / 255,
  ((packed >> 8) & 255) / 255,
  (packed & 255) / 255,
]

/** A memo this long is dropped and started again; a scan has at most a preview's pixels of colors. */
const MEMO_LIMIT = 1 << 18

function createPixelToner(mode: PageToneMode, white: Rgb | undefined): PixelToner {
  let toned = new Map<number, number>()
  let keyed = new Map<number, number>()
  return {
    tone(packed) {
      const known = toned.get(packed)
      if (known !== undefined) return known
      const out = pack(tonePixel(mode, unpack(packed), white))
      if (toned.size >= MEMO_LIMIT) toned = new Map()
      toned.set(packed, out)
      return out
    },
    key(packed) {
      const known = keyed.get(packed)
      if (known !== undefined) return known
      const out = pack(keyedPhotoPixel(mode, unpack(packed)))
      if (keyed.size >= MEMO_LIMIT) keyed = new Map()
      keyed.set(packed, out)
      return out
    },
  }
}

/** The toner of a page on white paper, kept: most colors repeat between sheets. */
const plainToners = new Map<PageToneMode, PixelToner>()

function tonerFor(mode: PageToneMode, white: Rgb | undefined): PixelToner {
  if (white) return createPixelToner(mode, white)
  let toner = plainToners.get(mode)
  if (!toner) {
    toner = createPixelToner(mode, undefined)
    plainToners.set(mode, toner)
  }
  return toner
}

/** A white that is not one a page view would use: a page's paper this near white stays `[1, 1, 1]`. */
const NEAR_WHITE = 0.97

const isPlainWhite = (white: Rgb | undefined) =>
  !white || Math.min(white[0], white[1], white[2]) >= NEAR_WHITE

export interface PreviewToneOptions {
  /** The page's paper color; white when absent. */
  white?: Rgb
  /** What stays out of the tone. */
  mask?: PreviewPhotoMask | null
}

/**
 * Tones rows `[fromRow, toRow)` of RGBA `data` (`width` wide) in place. The alpha is left: a preview
 * is drawn on white before it comes here. Original changes nothing. Called in parts for a large one.
 */
export function tonePreviewRows(
  data: Uint8ClampedArray,
  width: number,
  fromRow: number,
  toRow: number,
  mode: PageToneMode,
  options: PreviewToneOptions = {},
): void {
  if (mode === 'original') return
  const toner = tonerFor(mode, isPlainWhite(options.white) ? undefined : options.white)
  const mask = options.mask?.values
  let lastIn = -1
  let lastOut = 0
  for (let row = fromRow; row < toRow; row++) {
    const start = row * width * 4
    const end = start + width * 4
    for (let at = start; at < end; at += 4) {
      const packed = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2]
      const kind = mask ? mask[at >> 2] : MASK_TONED
      if (kind === MASK_PHOTO) continue
      let out: number
      if (kind === MASK_KEYED) out = toner.key(packed)
      else if (packed === lastIn) out = lastOut
      else {
        out = toner.tone(packed)
        lastIn = packed
        lastOut = out
      }
      data[at] = out >> 16
      data[at + 1] = (out >> 8) & 255
      data[at + 2] = out & 255
    }
  }
}

/** A preview's page point for a pixel's center: the unit square, as `PagePhoto` is placed. */
type PixelToPage = (u: number, v: number) => { x: number; y: number }

/** The pixels to visit for a photo: `x0` to `x1`, `y0` to `y1`, whole, past its edge by one. */
interface PixelBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

function pixelBoxOf(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  width: number,
  height: number,
): PixelBox {
  return {
    x0: Math.max(0, Math.floor(Math.min(u0, u1) * width) - 1),
    y0: Math.max(0, Math.floor(Math.min(v0, v1) * height) - 1),
    x1: Math.min(width, Math.ceil(Math.max(u0, u1) * width) + 1),
    y1: Math.min(height, Math.ceil(Math.max(v0, v1) * height) + 1),
  }
}

function markPhoto(mask: PreviewPhotoMask, photo: PagePhoto, toPage: PixelToPage, box: PixelBox) {
  const { width, height, values } = mask
  const { origin, edgeS, edgeT, clip } = photo
  const determinant = edgeS.x * edgeT.y - edgeS.y * edgeT.x
  if (determinant === 0) return
  // A pixel, in the photo's unit square along each edge: the width of the keyed rim.
  const pixel = 1 / Math.max(width, height)
  const rimS = (1.5 * pixel) / Math.max(Math.hypot(edgeS.x, edgeS.y), 1e-6)
  const rimT = (1.5 * pixel) / Math.max(Math.hypot(edgeT.x, edgeT.y), 1e-6)
  for (let row = box.y0; row < box.y1; row++) {
    const v = (row + 0.5) / height
    for (let column = box.x0; column < box.x1; column++) {
      const page = toPage((column + 0.5) / width, v)
      const dx = page.x - origin.x
      const dy = page.y - origin.y
      const s = (dx * edgeT.y - dy * edgeT.x) / determinant
      const t = (dy * edgeS.x - dx * edgeS.y) / determinant
      if (s < 0 || s > 1 || t < 0 || t > 1) continue
      if (
        clip &&
        (page.x < clip.minX || page.x > clip.maxX || page.y < clip.minY || page.y > clip.maxY)
      )
        continue
      const rim = s < rimS || s > 1 - rimS || t < rimT || t > 1 - rimT
      const at = row * width + column
      const kind = rim || photo.keyed ? MASK_KEYED : MASK_PHOTO
      if (values[at] !== MASK_PHOTO) values[at] = kind
    }
  }
}

const emptyMask = (width: number, height: number): PreviewPhotoMask => ({
  width,
  height,
  values: new Uint8Array(width * height),
})

/** The photos of a page's answer over its preview, drawn at `rotation`; null with none. */
export function maskOfPagePhotos(
  answer: PagePhotos,
  width: number,
  height: number,
  rotation: PdfRotation,
): PreviewPhotoMask | null {
  if (answer.photos.length === 0) return null
  const mask = emptyMask(width, height)
  // A preview's row 0 is its top; a shown point has Y up.
  const toPage: PixelToPage = (u, v) => shownToPage(rotation, { x: u, y: 1 - v })
  for (const photo of answer.photos) {
    const { minX, minY, maxX, maxY } = photo.bounds
    const a = pageToShown(rotation, { x: minX, y: minY })
    const b = pageToShown(rotation, { x: maxX, y: maxY })
    markPhoto(mask, photo, toPage, pixelBoxOf(a.x, 1 - a.y, b.x, 1 - b.y, width, height))
  }
  return mask
}

/** The smallest picture looked for, as a share of the page. */
const MIN_PHOTO_COVER = 0.01
/** A region fills this much of its box: a photo is a rectangle, a dense drawing rarely is. */
const MIN_BOX_FILL = 0.75
/** Pixels of a block on the paper, at most, for the block to count. */
const MAX_BLOCK_PAPER = 0.15
/** A neutral region's luma range (10th to 90th percentile), from which it has a photo's range. */
const MIN_LUMA_RANGE = 0.2
/** A neutral region this bright is dense linework. */
const MAX_NEUTRAL_MEAN = 0.72
/** A region of this much color, in this many colors: a few touching fills have far fewer. */
const MIN_COLOR_MEAN = 0.08
const MIN_COLORS = 32
/** A block this colored, on average, can stand apart from dense neutral linework around a photo. */
const COLORED_BLOCK = 0.12
/** The most blocks along a preview's longer side. */
const BLOCKS_LONG_EDGE = 48
const MIN_BLOCK_PX = 4
/** How far under the paper's level a pixel is still paper. */
const PAPER_BAND = 0.07

/** The brightest level holding at least 8% of the sampled pixels: a sheet's paper, as `readCluster`. */
function paperLevelOf(pixels: PagePixels): number {
  const { data, width, height } = pixels
  const bins = new Uint32Array(64)
  let count = 0
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20_000)))
  for (let row = 0; row < height; row += step)
    for (let column = 0; column < width; column += step) {
      const at = 4 * (row * width + column)
      const luma = lumaOfBytes(data[at], data[at + 1], data[at + 2])
      bins[Math.min(63, Math.floor(luma * 64))]++
      count++
    }
  for (let bin = 63; bin >= 0; bin--)
    if (bins[bin] + (bin > 0 ? bins[bin - 1] : 0) >= 0.08 * count) return (bin + 0.5) / 64
  return 1
}

interface Region {
  minColumn: number
  maxColumn: number
  minRow: number
  maxRow: number
  blocks: number
}

/** The 4-connected regions of inked blocks. */
function inkedRegions(inked: Uint8Array, columns: number, rows: number): Region[] {
  const seen = new Uint8Array(columns * rows)
  const regions: Region[] = []
  const stack: number[] = []
  for (let first = 0; first < inked.length; first++) {
    if (seen[first] || !inked[first]) continue
    const region: Region = {
      minColumn: columns,
      maxColumn: 0,
      minRow: rows,
      maxRow: 0,
      blocks: 0,
    }
    seen[first] = 1
    stack.push(first)
    while (stack.length > 0) {
      const at = stack.pop() as number
      const column = at % columns
      const row = (at - column) / columns
      region.minColumn = Math.min(region.minColumn, column)
      region.maxColumn = Math.max(region.maxColumn, column)
      region.minRow = Math.min(region.minRow, row)
      region.maxRow = Math.max(region.maxRow, row)
      region.blocks++
      const visit = (next: number) => {
        if (!seen[next] && inked[next]) {
          seen[next] = 1
          stack.push(next)
        }
      }
      if (column > 0) visit(at - 1)
      if (column < columns - 1) visit(at + 1)
      if (row > 0) visit(at - columns)
      if (row < rows - 1) visit(at + columns)
    }
    regions.push(region)
  }
  return regions
}

/** Whether a box of a preview has the range and the color of a picture, not of dense linework. */
function hasPhotoRange(pixels: PagePixels, x0: number, y0: number, x1: number, y1: number) {
  const { data, width } = pixels
  const bins = new Uint32Array(32)
  const colors = new Set<number>()
  let count = 0
  let lumaSum = 0
  let colorSum = 0
  for (let row = y0; row < y1; row++)
    for (let column = x0; column < x1; column++) {
      const at = 4 * (row * width + column)
      const r = data[at]
      const g = data[at + 1]
      const b = data[at + 2]
      const luma = lumaOfBytes(r, g, b)
      bins[Math.min(31, Math.floor(luma * 32))]++
      lumaSum += luma
      colorSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255
      colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4))
      count++
    }
  if (count === 0) return false
  let seen = 0
  let low = -1
  let high = -1
  for (let bin = 0; bin < 32; bin++) {
    seen += bins[bin]
    if (low < 0 && seen >= 0.1 * count) low = bin
    if (high < 0 && seen >= 0.9 * count) high = bin
  }
  // Color: many colors tell a picture from flat fills, whatever its brightness range; a hazy or
  // sepia photo has a narrow one.
  if (colorSum / count >= MIN_COLOR_MEAN) return colors.size >= MIN_COLORS
  return (high - low) / 32 >= MIN_LUMA_RANGE && lumaSum / count <= MAX_NEUTRAL_MEAN
}

type FractionBox = PhotoCluster['bounds']

const boxesOverlap = (a: FractionBox, b: FractionBox) =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY

/** A rectangle of `pixels`, as fractions with Y down, seen as one cluster by `readCluster`. */
function clusterOfBox(minX: number, minY: number, maxX: number, maxY: number): PhotoCluster {
  const bounds = { minX, minY, maxX, maxY }
  return {
    origin: { x: minX, y: minY },
    edgeS: { x: maxX - minX, y: 0 },
    edgeT: { x: 0, y: maxY - minY },
    clip: null,
    bounds,
    merged: false,
    fill: 1,
    cover: (maxX - minX) * (maxY - minY),
  }
}

/**
 * A preview's photos and paper color from its pixels alone (see the file comment). Fractions with Y
 * down, row 0 first, as `maskOfFoundPhotos` reads them. The white is the page rule's, on the whole
 * preview: a scan on yellowed paper reaches the page view's paper.
 */
export function findPreviewPhotos(pixels: PagePixels): PagePhotos {
  const { data, width, height } = pixels
  if (!(width > 0 && height > 0)) return NO_PAGE_PHOTOS
  const blockPx = Math.max(MIN_BLOCK_PX, Math.ceil(Math.max(width, height) / BLOCKS_LONG_EDGE))
  const columns = Math.floor(width / blockPx)
  const rows = Math.floor(height / blockPx)
  if (columns < 1 || rows < 1) return NO_PAGE_PHOTOS
  const paperFloor = paperLevelOf(pixels) - PAPER_BAND
  const inked = new Uint8Array(columns * rows)
  const colored = new Uint8Array(columns * rows)
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      let paper = 0
      let chroma = 0
      for (let y = row * blockPx; y < (row + 1) * blockPx; y++)
        for (let x = column * blockPx; x < (column + 1) * blockPx; x++) {
          const at = 4 * (y * width + x)
          const luma = lumaOfBytes(data[at], data[at + 1], data[at + 2])
          if (luma >= paperFloor) paper++
          const r = data[at]
          const g = data[at + 1]
          const b = data[at + 2]
          chroma += (Math.max(r, g, b) - Math.min(r, g, b)) / 255
        }
      const counted = blockPx * blockPx
      const isInked = paper / counted <= MAX_BLOCK_PAPER
      inked[row * columns + column] = isInked ? 1 : 0
      colored[row * columns + column] = isInked && chroma / counted >= COLORED_BLOCK ? 1 : 0
    }

  const photos: PagePhoto[] = []
  // Colored blocks alone first: dense linework touching a photo joins it into a larger region.
  const regions = [...inkedRegions(colored, columns, rows), ...inkedRegions(inked, columns, rows)]
  for (const region of regions) {
    const spanColumns = region.maxColumn - region.minColumn + 1
    const spanRows = region.maxRow - region.minRow + 1
    if (region.blocks < MIN_PHOTO_COVER * columns * rows) continue
    if (region.blocks / (spanColumns * spanRows) < MIN_BOX_FILL) continue
    const x0 = region.minColumn * blockPx
    const y0 = region.minRow * blockPx
    const x1 = (region.maxColumn + 1) * blockPx
    const y1 = (region.maxRow + 1) * blockPx
    if (!hasPhotoRange(pixels, x0, y0, x1, y1)) continue
    const cluster = clusterOfBox(x0 / width, y0 / height, x1 / width, y1 / height)
    if (photos.some(({ bounds }) => boxesOverlap(bounds, cluster.bounds))) continue
    if (readCluster(cluster, pixels, 0).kind !== 'photo') continue
    const { origin, edgeS, edgeT, clip, bounds, cover } = cluster
    photos.push({ origin, edgeS, edgeT, clip, bounds, cover, keyed: false })
  }
  photos.sort((a, b) => b.cover - a.cover)

  const whole = readCluster(clusterOfBox(0, 0, 1, 1), pixels, 0)
  const white: Rgb =
    whole.kind === 'drawing' && !isPlainWhite(whole.white) && whole.paperLevel >= 0.55
      ? whole.white
      : [1, 1, 1]
  return photos.length === 0 && isPlainWhite(white) ? NO_PAGE_PHOTOS : { photos, white }
}

/** The mask of `findPreviewPhotos`' answer: its fractions are the preview's own, Y down. */
export function maskOfFoundPhotos(
  found: PagePhotos,
  width: number,
  height: number,
): PreviewPhotoMask | null {
  if (found.photos.length === 0) return null
  const mask = emptyMask(width, height)
  const toPage: PixelToPage = (u, v) => ({ x: u, y: v })
  for (const photo of found.photos) {
    const { minX, minY, maxX, maxY } = photo.bounds
    markPhoto(mask, photo, toPage, pixelBoxOf(minX, minY, maxX, maxY, width, height))
  }
  return mask
}
