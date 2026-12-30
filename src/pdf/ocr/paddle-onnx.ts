/**
 * Local PaddleOCR ONNX Runtime engine: lazy-loads `onnxruntime-web` so initial bundles pay zero
 * cost when OCR is unused, caches downloaded PP-OCR mobile models in Cache Storage, prefers WebGPU
 * with automatic WASM fallback, and exports pure pre/post-processing helpers for unit testing.
 */
import type { PdfBox } from '../../integrations/pdf'
import { ocrRunInBox, type OcrReadingAngle } from './tiling'
import { OCR_POLICY, type OcrEngine, type OcrTileImage, type OcrTileRun } from './types'

const MODEL_CACHE_NAME = 'auxx-ocr-models-v1'
const DET_MEAN = [0.485, 0.456, 0.406] as const
const DET_STD = [0.229, 0.224, 0.225] as const
const DEFAULT_DET_MAX_SIDE = 1280
const DEFAULT_DET_THRESHOLD = 0.3
const DEFAULT_REC_HEIGHT = 48
const DEFAULT_REC_MAX_WIDTH = 2048
/**
 * Shorter lines are filled up to this width with gray, as the recognizer was trained on lines 320
 * wide: single letters and marks read far better. 320 gains little more and costs a third more time.
 */
const REC_FILL_WIDTH = 240
/** Room added around a finished line box, in line heights: the detector stops short of letters. */
const DET_END_ROOM = 0.2
const DET_SIDE_ROOM = 0.1
/** A box up to this many times taller than wide can be one upright letter as well as turned text. */
const UPRIGHT_MAX_RATIO = 3
const DEFAULT_MIN_CONFIDENCE = 0.2

/** URLs and version for one PP-OCR ONNX model bundle (served from our own origin or bundled on desktop). */
export interface PaddleModelManifest {
  modelVersion: string
  detUrl: string
  recUrl: string
  clsUrl?: string
  dictUrl: string
}

export const DEFAULT_PADDLE_MANIFEST: Readonly<PaddleModelManifest> = Object.freeze({
  modelVersion: OCR_POLICY.modelVersion,
  detUrl: '/models/ocr/ppocr_v4_det.onnx',
  recUrl: '/models/ocr/ppocr_v5_rec_en.onnx',
  dictUrl: '/models/ocr/ppocr_v5_keys_en.txt',
})

/** Minimal tensor shape shared with `onnxruntime-web` so tests can inject a mock runtime cleanly. */
export interface OrtTensorLike {
  readonly data: Float32Array | ArrayLike<number>
  readonly dims: readonly number[]
}

/** Minimal inference session contract shared with `onnxruntime-web`. */
export interface OrtSessionLike {
  readonly inputNames: readonly string[]
  readonly outputNames: readonly string[]
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike>>
  release?(): Promise<void> | void
}

/** Minimal `onnxruntime-web` module surface used by `PaddleOnnxEngine`. */
export interface OrtModuleLike {
  env?: { wasm?: { wasmPaths?: string | Record<string, string> } }
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => OrtTensorLike
  InferenceSession: {
    create(
      buffer: Uint8Array,
      options?: { executionProviders?: readonly string[] },
    ): Promise<OrtSessionLike>
  }
}

export interface PaddleOnnxEngineOptions {
  manifest?: Partial<PaddleModelManifest>
  /** Custom loader for model bytes (desktop bundled models or unit tests). */
  loadModelBytes?: (url: string, signal?: AbortSignal) => Promise<Uint8Array>
  /** Custom loader for the character dictionary (desktop or unit tests). */
  loadCharset?: (url: string, signal?: AbortSignal) => Promise<string[]>
  /** Prefer WebGPU when `navigator.gpu` is present (default true); falls back to WASM automatically. */
  preferWebGpu?: boolean
  detThreshold?: number
  minConfidence?: number
  /** Inject an ONNX runtime module (unit tests); defaults to lazy `import('onnxruntime-web')`. */
  ort?: OrtModuleLike
}

export interface PreprocessedDet {
  data: Float32Array
  width: number
  height: number
  ratioX: number
  ratioY: number
}

export interface CropRectPx {
  x: number
  y: number
  w: number
  h: number
}

export interface DetectedTextBox {
  /** Crop rectangle in tile pixel coordinates (top-left origin, Y down). */
  cropPx: CropRectPx
  /** Bounding box in page mm (bottom-left origin, Y up). */
  boxMm: PdfBox
  /** Mean detector probability inside the component, in [0, 1]. */
  score: number
}

export interface PreprocessedRec {
  data: Float32Array
  width: number
  /** Width the text takes from the left; the rest is fill. */
  textWidth: number
  height: number
}

export interface DecodedCtc {
  text: string
  confidence: number
  /** Where each UTF-16 unit of `text` was read, as a share of the line's length. */
  positions: number[]
}

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('OCR aborted', 'AbortError')
    : Object.assign(new Error('OCR aborted'), { name: 'AbortError' })
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

/** Rounds `n` to the nearest positive multiple of 32 (minimum 32). */
function roundTo32(n: number): number {
  return Math.max(32, Math.round(n / 32) * 32)
}

/** Bilinearly samples channel `c` (0=R, 1=G, 2=B) from an RGBA buffer at floating-point `(sx, sy)`. */
function sampleBilinear(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  sx: number,
  sy: number,
  c: number,
): number {
  const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)))
  const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)))
  const x1 = Math.min(srcW - 1, x0 + 1)
  const y1 = Math.min(srcH - 1, y0 + 1)
  const fx = Math.max(0, Math.min(1, sx - x0))
  const fy = Math.max(0, Math.min(1, sy - y0))
  const v00 = rgba[(y0 * srcW + x0) * 4 + c]!
  const v10 = rgba[(y0 * srcW + x1) * 4 + c]!
  const v01 = rgba[(y1 * srcW + x0) * 4 + c]!
  const v11 = rgba[(y1 * srcW + x1) * 4 + c]!
  const top = v00 + (v10 - v00) * fx
  const bot = v01 + (v11 - v01) * fx
  return top + (bot - top) * fy
}

/**
 * Preprocesses an RGBA tile for PaddleOCR DB text detection: resizes to multiples of 32 (capped
 * at `maxSideLen`) and writes an ImageNet-normalized NCHW `Float32Array` (`[1, 3, height, width]`).
 */
export function preprocessDet(
  tile: OcrTileImage,
  options: { maxSideLen?: number } = {},
): PreprocessedDet {
  const maxSide = options.maxSideLen ?? DEFAULT_DET_MAX_SIDE
  const longest = Math.max(tile.width, tile.height)
  const scale = longest > maxSide ? maxSide / longest : 1
  const width = roundTo32(tile.width * scale)
  const height = roundTo32(tile.height * scale)
  const plane = width * height
  const data = new Float32Array(3 * plane)
  const scaleX = tile.width / width
  const scaleY = tile.height / height

  for (let y = 0; y < height; y++) {
    const sy = (y + 0.5) * scaleY - 0.5
    const rowOffset = y * width
    for (let x = 0; x < width; x++) {
      const sx = (x + 0.5) * scaleX - 0.5
      const idx = rowOffset + x
      const r = sampleBilinear(tile.data, tile.width, tile.height, sx, sy, 0) / 255
      const g = sampleBilinear(tile.data, tile.width, tile.height, sx, sy, 1) / 255
      const b = sampleBilinear(tile.data, tile.width, tile.height, sx, sy, 2) / 255
      data[idx] = (r - DET_MEAN[0]) / DET_STD[0]
      data[plane + idx] = (g - DET_MEAN[1]) / DET_STD[1]
      data[2 * plane + idx] = (b - DET_MEAN[2]) / DET_STD[2]
    }
  }
  return { data, width, height, ratioX: scaleX, ratioY: scaleY }
}

/**
 * Extracts text bounding boxes from a DBNet probability map via 4-connected components, expands
 * slightly for DBNet unclip, and maps back to both tile pixel coordinates and page mm (Y up).
 */
export function extractDetBoxes(
  probMap: Float32Array,
  mapW: number,
  mapH: number,
  tile: OcrTileImage,
  threshold: number = DEFAULT_DET_THRESHOLD,
): DetectedTextBox[] {
  if (mapW <= 0 || mapH <= 0 || tile.width <= 0 || tile.height <= 0) return []
  const total = mapW * mapH
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)
  const scaleX = tile.width / mapW
  const scaleY = tile.height / mapH
  const boxes: DetectedTextBox[] = []

  for (let start = 0; start < total; start++) {
    if (visited[start] || (probMap[start] ?? 0) < threshold) continue
    visited[start] = 1
    let head = 0
    let tail = 0
    queue[tail++] = start
    let minX = start % mapW
    let maxX = minX
    let minY = (start - minX) / mapW
    let maxY = minY
    let sumProb = 0
    let count = 0

    while (head < tail) {
      const idx = queue[head++]!
      const x = idx % mapW
      const y = (idx - x) / mapW
      sumProb += probMap[idx]!
      count++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y

      if (x > 0) {
        const n = idx - 1
        if (!visited[n] && (probMap[n] ?? 0) >= threshold) {
          visited[n] = 1
          queue[tail++] = n
        }
      }
      if (x + 1 < mapW) {
        const n = idx + 1
        if (!visited[n] && (probMap[n] ?? 0) >= threshold) {
          visited[n] = 1
          queue[tail++] = n
        }
      }
      if (y > 0) {
        const n = idx - mapW
        if (!visited[n] && (probMap[n] ?? 0) >= threshold) {
          visited[n] = 1
          queue[tail++] = n
        }
      }
      if (y + 1 < mapH) {
        const n = idx + mapW
        if (!visited[n] && (probMap[n] ?? 0) >= threshold) {
          visited[n] = 1
          queue[tail++] = n
        }
      }
    }

    if (count < 4) continue
    const score = sumProb / count
    if (score < threshold) continue

    const compW = maxX - minX + 1
    const compH = maxY - minY + 1
    // DBNet predicts shrunk text kernels (~unclip_ratio 1.5); expand by ~0.45 * shortSide per edge.
    const pad = Math.max(1, Math.round(0.45 * Math.min(compW, compH)))
    const x0Map = Math.max(0, minX - pad)
    const y0Map = Math.max(0, minY - pad)
    const x1Map = Math.min(mapW, maxX + 1 + pad)
    const y1Map = Math.min(mapH, maxY + 1 + pad)

    const pxX0 = Math.max(0, Math.floor(x0Map * scaleX))
    const pxY0 = Math.max(0, Math.floor(y0Map * scaleY))
    const pxX1 = Math.min(tile.width, Math.ceil(x1Map * scaleX))
    const pxY1 = Math.min(tile.height, Math.ceil(y1Map * scaleY))
    const cropW = Math.max(1, pxX1 - pxX0)
    const cropH = Math.max(1, pxY1 - pxY0)

    const cropPx = { x: pxX0, y: pxY0, w: cropW, h: cropH }
    boxes.push({
      cropPx,
      boxMm: cropBoxMm(tile, cropPx),
      score,
    })
  }

  const merged = mergeAdjacentDetBoxes(boxes, tile).map((box) => withRoom(box, tile))
  // Reading order: top-to-bottom in tile pixels, then left-to-right.
  merged.sort((a, b) => a.cropPx.y - b.cropPx.y || a.cropPx.x - b.cropPx.x)
  return merged
}

/** The page region of a crop of `tile`: pixel Y runs down, page mm Y up. */
function cropBoxMm(tile: OcrTileImage, { x, y, w, h }: CropRectPx): PdfBox {
  const { minX, minY, maxX, maxY } = tile.boxMm
  const mmPerPxX = (maxX - minX) / tile.width
  const mmPerPxY = (maxY - minY) / tile.height
  return {
    minX: minX + x * mmPerPxX,
    maxX: minX + (x + w) * mmPerPxX,
    maxY: maxY - y * mmPerPxY,
    minY: maxY - (y + h) * mmPerPxY,
  }
}

/** Widens a finished line box, most at its ends, so its first and last letters are not cut. */
function withRoom(box: DetectedTextBox, tile: OcrTileImage): DetectedTextBox {
  const { x, y, w, h } = box.cropPx
  const ends = Math.ceil(DET_END_ROOM * Math.min(w, h))
  const sides = Math.ceil(DET_SIDE_ROOM * Math.min(w, h))
  const [roomX, roomY] = isTall(box.cropPx) ? [sides, ends] : [ends, sides]
  const x0 = Math.max(0, x - roomX)
  const y0 = Math.max(0, y - roomY)
  const cropPx = {
    x: x0,
    y: y0,
    w: Math.min(tile.width, x + w + roomX) - x0,
    h: Math.min(tile.height, y + h + roomY) - y0,
  }
  return { ...box, cropPx, boxMm: cropBoxMm(tile, cropPx) }
}

/** Whether a box is tall enough to hold text turned upward or downward. */
const isTall = (crop: CropRectPx): boolean => crop.h > crop.w * 1.5

/**
 * Returns true when two detected crop boxes are collinear and nearly touching along the same
 * vertical or horizontal text line, while refusing to merge separate stacked lines across their
 * line-height axis.
 */
function canMergeDetPair(a: CropRectPx, b: CropRectPx): boolean {
  const minW = Math.min(a.w, b.w)
  const maxW = Math.max(a.w, b.w)
  const minH = Math.min(a.h, b.h)
  const maxH = Math.max(a.h, b.h)
  const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const xGap = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w))
  const yGap = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h))

  // Vertical text: aligned in the same narrow column with a small vertical gap.
  // Never merge clearly horizontal lines vertically.
  const eitherClearlyHorizontal = a.w > a.h * 1.5 || b.w > b.h * 1.5
  const verticalOrient =
    !eitherClearlyHorizontal &&
    (a.h > a.w * 1.3 || b.h > b.w * 1.3 || (a.h >= a.w * 0.8 && b.h >= b.w * 0.8))
  if (verticalOrient && xOverlap >= 0.5 * minW && maxW <= 1.8 * minW && yGap <= 0.6 * minW) {
    return true
  }

  // Horizontal text: aligned in the same row with a small horizontal gap.
  // Never merge clearly vertical lines horizontally.
  const eitherClearlyVertical = a.h > a.w * 1.5 || b.h > b.w * 1.5
  const horizontalOrient =
    !eitherClearlyVertical &&
    (a.w > a.h * 1.3 || b.w > b.h * 1.3 || (a.w >= a.h * 0.8 && b.w >= b.h * 0.8))
  if (horizontalOrient && yOverlap >= 0.5 * minH && maxH <= 1.8 * minH && xGap <= 0.6 * minH) {
    return true
  }

  return false
}

/**
 * Merges collinear adjacent DBNet boxes before CTC recognition (e.g. split vertical sheet numbers
 * like `"sw-"` + `"08"` -> `"SW-08"` or split horizontal words on the same baseline).
 */
export function mergeAdjacentDetBoxes(
  boxes: readonly DetectedTextBox[],
  tile: OcrTileImage,
): DetectedTextBox[] {
  if (boxes.length <= 1) return [...boxes]

  interface MergeItem {
    cropPx: CropRectPx
    boxMm: PdfBox
    weightedScore: number
    totalArea: number
    merged: boolean
  }

  const items: MergeItem[] = boxes.map((box) => {
    const area = Math.max(1, box.cropPx.w * box.cropPx.h)
    return {
      cropPx: { ...box.cropPx },
      boxMm: box.boxMm,
      weightedScore: box.score * area,
      totalArea: area,
      merged: false,
    }
  })

  let changed = true
  while (changed) {
    changed = false
    for (let i = 0; i < items.length; i++) {
      const a = items[i]!
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j]!
        if (!canMergeDetPair(a.cropPx, b.cropPx)) continue
        const x0 = Math.min(a.cropPx.x, b.cropPx.x)
        const y0 = Math.min(a.cropPx.y, b.cropPx.y)
        const x1 = Math.max(a.cropPx.x + a.cropPx.w, b.cropPx.x + b.cropPx.w)
        const y1 = Math.max(a.cropPx.y + a.cropPx.h, b.cropPx.y + b.cropPx.h)
        a.cropPx = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
        a.weightedScore += b.weightedScore
        a.totalArea += b.totalArea
        a.merged = true
        items.splice(j, 1)
        changed = true
        j--
      }
    }
  }

  return items.map((item) => {
    const score = item.weightedScore / item.totalArea
    if (!item.merged || tile.width <= 0 || tile.height <= 0) {
      return { cropPx: item.cropPx, boxMm: item.boxMm, score }
    }
    return { cropPx: item.cropPx, boxMm: cropBoxMm(tile, item.cropPx), score }
  })
}

/**
 * Crops one detected text region from `tile` and resizes it to a 48px-high `[-1, 1]`-normalized
 * NCHW tensor (`[1, 3, height, width]`) for PaddleOCR recognition.
 */
export function preprocessRec(
  tile: OcrTileImage,
  crop: CropRectPx,
  options: { targetHeight?: number; maxWidth?: number; rotate?: 0 | 90 | 270 } = {},
): PreprocessedRec {
  const height = options.targetHeight ?? DEFAULT_REC_HEIGHT
  const maxWidth = options.maxWidth ?? DEFAULT_REC_MAX_WIDTH
  const rotate = options.rotate ?? 0
  const cx = Math.max(0, Math.min(tile.width - 1, Math.floor(crop.x)))
  const cy = Math.max(0, Math.min(tile.height - 1, Math.floor(crop.y)))
  const cw = Math.max(1, Math.min(tile.width - cx, Math.ceil(crop.w)))
  const ch = Math.max(1, Math.min(tile.height - cy, Math.ceil(crop.h)))
  const rotated = rotate === 90 || rotate === 270
  const srcW = rotated ? ch : cw
  const srcH = rotated ? cw : ch
  const textWidth = Math.max(1, Math.min(maxWidth, Math.round((srcW / srcH) * height)))
  // The fill is 0, mid gray after normalization, as in PaddleOCR.
  const width = Math.max(REC_FILL_WIDTH, textWidth)
  const plane = width * height
  const data = new Float32Array(3 * plane)
  const scaleX = srcW / textWidth
  const scaleY = srcH / height

  for (let y = 0; y < height; y++) {
    const ry = (y + 0.5) * scaleY - 0.5
    const rowOffset = y * width
    for (let x = 0; x < textWidth; x++) {
      const rx = (x + 0.5) * scaleX - 0.5
      // rotate=90 (90° CW): turns upward-reading 90° CCW CAD text upright.
      // rotate=270 (90° CCW): turns downward-reading 90° CW text upright.
      const sx = rotate === 90 ? cx + ry : rotate === 270 ? cx + (cw - 1 - ry) : cx + rx
      const sy = rotate === 90 ? cy + (ch - 1 - rx) : rotate === 270 ? cy + rx : cy + ry
      const idx = rowOffset + x
      for (let c = 0; c < 3; c++) {
        const v = sampleBilinear(tile.data, tile.width, tile.height, sx, sy, c) / 255
        data[c * plane + idx] = (v - 0.5) / 0.5
      }
    }
  }
  return { data, width, textWidth, height }
}

/**
 * Greedy CTC decoder for PaddleOCR recognition output (`[steps, vocabSize]`):
 * index `0` is blank, consecutive repeats are collapsed, and `charset[idx - 1]` maps class indices
 * to characters. Handles both raw logits (via softmax) and pre-softmax probabilities.
 */
export function decodeCtc(
  logits: Float32Array,
  steps: number,
  vocabSize: number,
  charset: readonly string[],
): DecodedCtc {
  if (steps <= 0 || vocabSize <= 0) return { text: '', confidence: 0, positions: [] }
  let text = ''
  const positions: number[] = []
  let prevIdx = -1
  let probSum = 0
  let count = 0

  for (let t = 0; t < steps; t++) {
    const base = t * vocabSize
    let bestIdx = 0
    let bestVal = logits[base] ?? -Infinity
    let minVal = bestVal
    let sumVal = 0
    for (let v = 0; v < vocabSize; v++) {
      const val = logits[base + v] ?? -Infinity
      if (val > bestVal) {
        bestVal = val
        bestIdx = v
      }
      if (val < minVal) minVal = val
      sumVal += val
    }

    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      // Detect whether the model output is already post-softmax probabilities or raw logits.
      let prob: number
      if (minVal >= -1e-4 && bestVal <= 1 + 1e-4 && Math.abs(sumVal - 1) < 1e-2) {
        prob = Math.max(0, Math.min(1, bestVal))
      } else {
        let expSum = 0
        for (let v = 0; v < vocabSize; v++) {
          expSum += Math.exp((logits[base + v] ?? -Infinity) - bestVal)
        }
        prob = expSum > 0 ? 1 / expSum : 0
      }
      const ch = bestIdx - 1 < charset.length ? charset[bestIdx - 1]! : ' '
      text += ch
      for (let k = 0; k < ch.length; k++) positions.push((t + 0.5) / steps)
      probSum += prob
      count++
    }
    prevIdx = bestIdx
  }

  return { text, confidence: count > 0 ? probSum / count : 0, positions }
}

/** Fetches model bytes with Cache Storage persistence when `caches` is available. */
async function fetchModelBytes(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  checkAborted(signal)
  const cacheStorage = typeof caches !== 'undefined' ? caches : null
  if (cacheStorage) {
    try {
      const cache = await cacheStorage.open(MODEL_CACHE_NAME)
      const cached = await cache.match(url)
      if (cached) {
        checkAborted(signal)
        return new Uint8Array(await cached.arrayBuffer())
      }
      const response = await fetch(url, signal ? { signal } : undefined)
      if (!response.ok) throw new Error(`Failed to load OCR model ${url} (${response.status}).`)
      const clone = response.clone()
      const bytes = new Uint8Array(await response.arrayBuffer())
      await cache.put(url, clone).catch(() => {})
      return bytes
    } catch (error) {
      if (signal?.aborted) throw abortError()
      if (error instanceof Error && error.message.startsWith('Failed to load OCR model')) {
        throw error
      }
      // Fall through to plain fetch if Cache Storage is blocked (private browsing / opaque origin).
    }
  }
  const response = await fetch(url, signal ? { signal } : undefined)
  if (!response.ok) throw new Error(`Failed to load OCR model ${url} (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

/**
 * Whether a neighboring tile holds the whole of the text in `crop`, so this tile leaves it out:
 * text cut at the right or bottom border that starts inside the shared band, and text that ends
 * inside the band shared with the tile before. The two margins differ so a box found a few pixels
 * apart in the two tiles is read twice (and merged) rather than by neither.
 */
export function heldByNeighbor(tile: OcrTileImage, crop: CropRectPx): boolean {
  const margin = borderMargin(crop)
  const deferred = (from: number, to: number, size: number, before = 0, after = 0): boolean =>
    (before > 0 && to <= before - 2 * margin) ||
    (after > 0 && to >= size - margin && from >= size - after + margin)
  const { left, right, top, bottom } = tile.overlapPx ?? {}
  return (
    deferred(crop.x, crop.x + crop.w, tile.width, left, right) ||
    deferred(crop.y, crop.y + crop.h, tile.height, top, bottom)
  )
}

/** The detector stops short of a cut letter, so text this close to a border counts as cut, px. */
const borderMargin = (crop: CropRectPx): number => 4 + 0.5 * Math.min(crop.w, crop.h)

/** Converts a recognized box + text into a run in page mm that knows where its tile cuts it. */
function runFromDetection(
  tile: OcrTileImage,
  box: DetectedTextBox,
  decoded: DecodedCtc,
  rotate: OcrReadingAngle,
): OcrTileRun {
  const { minX, minY, maxX, maxY } = box.boxMm
  const lead = decoded.text.length - decoded.text.trimStart().length
  const text = decoded.text.trim()
  const { cropPx: crop } = box
  const { left = 0, right = 0, top = 0, bottom = 0 } = tile.overlapPx ?? {}
  const margin = borderMargin(crop)
  const cut = {
    left: left > 0 && crop.x <= margin,
    right: right > 0 && crop.x + crop.w >= tile.width - margin,
    top: top > 0 && crop.y <= margin,
    bottom: bottom > 0 && crop.y + crop.h >= tile.height - margin,
  }
  const [from, to, cutStart, cutEnd] =
    rotate === 90
      ? [minY, maxY, cut.bottom, cut.top]
      : rotate === 270
        ? [-maxY, -minY, cut.top, cut.bottom]
        : [minX, maxX, cut.left, cut.right]
  return {
    ...ocrRunInBox(box.boxMm, rotate, text, decoded.confidence),
    piece: {
      charsMm: decoded.positions
        .slice(lead, lead + text.length)
        .map((share) => from + share * (to - from)),
      cutStart,
      cutEnd,
    },
  }
}

interface LoadedRuntime {
  ort: OrtModuleLike
  det: OrtSessionLike
  rec: OrtSessionLike
  charset: string[]
  provider: 'webgpu' | 'wasm'
}

/**
 * Local PaddleOCR ONNX engine (`OcrEngine`): lazily imports `onnxruntime-web`, caches models in
 * Cache Storage, and runs DB detection + CTC recognition with WebGPU and automatic WASM fallback.
 */
export class PaddleOnnxEngine implements OcrEngine {
  readonly modelVersion: string
  private readonly manifest: PaddleModelManifest
  private readonly loadModelBytes: (url: string, signal?: AbortSignal) => Promise<Uint8Array>
  private readonly loadCharsetFn?: (url: string, signal?: AbortSignal) => Promise<string[]>
  private readonly preferWebGpu: boolean
  private readonly detThreshold: number
  private readonly minConfidence: number
  private readonly injectedOrt?: OrtModuleLike
  private initPromise: Promise<LoadedRuntime> | null = null
  private runtime: LoadedRuntime | null = null
  private disposed = false

  constructor(options: PaddleOnnxEngineOptions = {}) {
    this.manifest = { ...DEFAULT_PADDLE_MANIFEST, ...options.manifest }
    this.modelVersion = this.manifest.modelVersion
    this.loadModelBytes = options.loadModelBytes ?? fetchModelBytes
    this.loadCharsetFn = options.loadCharset
    this.preferWebGpu = options.preferWebGpu ?? true
    this.detThreshold = options.detThreshold ?? DEFAULT_DET_THRESHOLD
    this.minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE
    this.injectedOrt = options.ort
  }

  /** Active execution provider once initialized (`'webgpu'` or `'wasm'`), or null before first run. */
  get activeProvider(): 'webgpu' | 'wasm' | null {
    return this.runtime?.provider ?? null
  }

  private async ensureReady(signal?: AbortSignal): Promise<LoadedRuntime> {
    if (this.disposed) throw new Error('PaddleOnnxEngine has been disposed.')
    if (this.runtime) return this.runtime
    if (!this.initPromise) {
      this.initPromise = this.initialize(signal).catch((error) => {
        this.initPromise = null
        throw error
      })
    }
    return this.initPromise
  }

  private async initialize(signal?: AbortSignal): Promise<LoadedRuntime> {
    checkAborted(signal)
    const ort: OrtModuleLike =
      this.injectedOrt ?? ((await import('onnxruntime-web')) as unknown as OrtModuleLike)
    // Serve ORT WASM binaries from our own origin (`/vendor/ort/`) rather than an external CDN (O1).
    if (ort.env?.wasm && !ort.env.wasm.wasmPaths) ort.env.wasm.wasmPaths = '/vendor/ort/'
    checkAborted(signal)

    const [detBytes, recBytes, charset] = await Promise.all([
      this.loadModelBytes(this.manifest.detUrl, signal),
      this.loadModelBytes(this.manifest.recUrl, signal),
      this.loadCharset(signal),
    ])
    checkAborted(signal)

    const hasWebGpu =
      this.preferWebGpu &&
      typeof navigator !== 'undefined' &&
      'gpu' in navigator &&
      Boolean((navigator as { gpu?: unknown }).gpu)

    const { det, rec, provider } = await this.createSessions(ort, detBytes, recBytes, hasWebGpu)
    this.runtime = { ort, det, rec, charset, provider }
    return this.runtime
  }

  private async loadCharset(signal?: AbortSignal): Promise<string[]> {
    if (this.loadCharsetFn) return this.loadCharsetFn(this.manifest.dictUrl, signal)
    const bytes = await this.loadModelBytes(this.manifest.dictUrl, signal)
    const text = new TextDecoder().decode(bytes)
    return text.split(/\r?\n/).filter((line) => line.length > 0)
  }

  private async createSessions(
    ort: OrtModuleLike,
    detBytes: Uint8Array,
    recBytes: Uint8Array,
    tryWebGpu: boolean,
  ): Promise<{ det: OrtSessionLike; rec: OrtSessionLike; provider: 'webgpu' | 'wasm' }> {
    if (tryWebGpu) {
      try {
        const [det, rec] = await Promise.all([
          ort.InferenceSession.create(detBytes, { executionProviders: ['webgpu'] }),
          ort.InferenceSession.create(recBytes, { executionProviders: ['webgpu'] }),
        ])
        return { det, rec, provider: 'webgpu' }
      } catch {
        // Automatic fallback to WASM SIMD when WebGPU adapter/session creation fails.
      }
    }
    const [det, rec] = await Promise.all([
      ort.InferenceSession.create(detBytes, { executionProviders: ['wasm'] }),
      ort.InferenceSession.create(recBytes, { executionProviders: ['wasm'] }),
    ])
    return { det, rec, provider: 'wasm' }
  }

  async recognizeTile(tile: OcrTileImage, signal?: AbortSignal): Promise<OcrTileRun[]> {
    checkAborted(signal)
    const rt = await this.ensureReady(signal)
    checkAborted(signal)

    const detInput = preprocessDet(tile)
    const detTensor = new rt.ort.Tensor('float32', detInput.data, [
      1,
      3,
      detInput.height,
      detInput.width,
    ])
    const detInputName = rt.det.inputNames[0] ?? 'x'
    const detOutputs = await rt.det.run({ [detInputName]: detTensor })
    checkAborted(signal)

    const detOutName = rt.det.outputNames[0] ?? Object.keys(detOutputs)[0]!
    const detOut = detOutputs[detOutName]
    if (!detOut) return []
    const probMap =
      detOut.data instanceof Float32Array ? detOut.data : Float32Array.from(detOut.data)
    const mapH = detOut.dims[detOut.dims.length - 2] ?? detInput.height
    const mapW = detOut.dims[detOut.dims.length - 1] ?? detInput.width
    const boxes = extractDetBoxes(probMap, mapW, mapH, tile, this.detThreshold).filter(
      (box) => !heldByNeighbor(tile, box.cropPx),
    )
    if (boxes.length === 0) return []

    const recInputName = rt.rec.inputNames[0] ?? 'x'
    const runRec = async (crop: CropRectPx, rotate: OcrReadingAngle): Promise<DecodedCtc> => {
      const recInput = preprocessRec(tile, crop, { rotate })
      const recTensor = new rt.ort.Tensor('float32', recInput.data, [
        1,
        3,
        recInput.height,
        recInput.width,
      ])
      const recOutputs = await rt.rec.run({ [recInputName]: recTensor })
      const recOutName = rt.rec.outputNames[0] ?? Object.keys(recOutputs)[0]!
      const recOut = recOutputs[recOutName]
      if (!recOut) return { text: '', confidence: 0, positions: [] }
      const logits =
        recOut.data instanceof Float32Array ? recOut.data : Float32Array.from(recOut.data)
      const steps = recOut.dims[recOut.dims.length - 2] ?? 0
      const vocabSize = recOut.dims[recOut.dims.length - 1] ?? 0
      const read = decodeCtc(logits, steps, vocabSize, rt.charset)
      // From a share of the filled width to one of the text itself.
      const fill = recInput.width / recInput.textWidth
      return { ...read, positions: read.positions.map((at) => Math.min(1, at * fill)) }
    }

    const runs: OcrTileRun[] = []
    for (const box of boxes) {
      checkAborted(signal)
      // CAD text reads upward when turned; a short tall box can also be one upright letter, and
      // text that reads poorly may run downward. The strongest reading wins.
      const tall = isTall(box.cropPx)
      let rotate: OcrReadingAngle = tall ? 90 : 0
      let decoded = await runRec(box.cropPx, rotate)
      const others: readonly OcrReadingAngle[] = !tall
        ? []
        : box.cropPx.h < box.cropPx.w * UPRIGHT_MAX_RATIO
          ? [0, 270]
          : [270]
      for (const angle of others) {
        if (decoded.confidence >= (angle === 0 ? 0.95 : 0.75)) continue
        const other = await runRec(box.cropPx, angle)
        if (other.confidence <= decoded.confidence) continue
        decoded = other
        rotate = angle
      }
      if (!decoded.text.trim() || decoded.confidence < this.minConfidence) continue
      runs.push(runFromDetection(tile, box, decoded, rotate))
    }
    return runs
  }

  dispose(): void {
    this.disposed = true
    const rt = this.runtime
    this.runtime = null
    this.initPromise = null
    void rt?.det.release?.()
    void rt?.rec.release?.()
  }
}
