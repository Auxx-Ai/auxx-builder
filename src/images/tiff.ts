/**
 * TIFF to PNG, in plain TypeScript (TIFF images are converted to PNG at import instead of refused;
 * browsers do not decode TIFF). Used where a TIFF comes in: the Revit import (title block logos are
 * often TIFF), image types (`storeImageAsset`) and the shared image ingest (`importImageFile`). No
 * canvas, so it runs in workers and tests alike.
 *
 * Reads the first image (IFD) of a baseline TIFF, little or big endian:
 * - compression none (1), LZW (5), Deflate (8, 32946) and PackBits (32773); horizontal
 *   differencing (predictor 2) on 8-bit and 16-bit samples;
 * - white-is-zero and black-is-zero gray (1, 2, 4, 8 or 16 bits), RGB (8 or 16 bits) with an
 *   extra alpha sample or not, palette (1, 4 or 8 bits) and CMYK (8 bits, converted naively);
 * - strips or tiles, chunky (planar configuration 1) or separate planes (2).
 * JPEG-compressed, CCITT fax, floating-point and other TIFFs give `undefined`: the caller refuses
 * them as before. The PNG is 8-bit RGBA and states the TIFF's density (`pHYs`) when it has one.
 */
import { unzlibSync, zlibSync } from 'fflate'

/** Pixels as 8-bit RGBA, row by row. */
export interface RgbaImage {
  width: number
  height: number
  rgba: Uint8Array
  /** The density the file states, dots per inch, when it states one. */
  dpi?: { x: number; y: number }
}

/** Refuses images whose decoded size would be unreasonable (width × height). */
const MAX_PIXELS = 200_000_000

const TAG = {
  width: 256,
  height: 257,
  bitsPerSample: 258,
  compression: 259,
  photometric: 262,
  stripOffsets: 273,
  samplesPerPixel: 277,
  rowsPerStrip: 278,
  stripByteCounts: 279,
  planar: 284,
  predictor: 317,
  colorMap: 320,
  tileWidth: 322,
  tileLength: 323,
  tileOffsets: 324,
  tileByteCounts: 325,
  extraSamples: 338,
  xResolution: 282,
  yResolution: 283,
  resolutionUnit: 296,
  sampleFormat: 339,
} as const

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4 }

/** The TIFF in `bytes` as a PNG file, or undefined when it cannot be read. */
export function tiffToPng(bytes: Uint8Array): Uint8Array | undefined {
  const image = decodeTiff(bytes)
  return image ? encodePng(image) : undefined
}

/** The first image of the TIFF in `bytes` as RGBA, or undefined when it cannot be read. */
export function decodeTiff(bytes: Uint8Array): RgbaImage | undefined {
  try {
    return decode(bytes)
  } catch {
    return undefined
  }
}

function decode(bytes: Uint8Array): RgbaImage | undefined {
  if (bytes.length < 8) return undefined
  const little = bytes[0] === 0x49 && bytes[1] === 0x49
  if (!little && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint16(2, little) !== 42) return undefined
  const tags = readIfd(view, view.getUint32(4, little), little)
  const one = (tag: number, fallback?: number) => tags.get(tag)?.[0] ?? fallback
  const width = one(TAG.width)
  const height = one(TAG.height)
  if (!width || !height || width * height > MAX_PIXELS) return undefined
  const samples = one(TAG.samplesPerPixel, 1)!
  const bits = tags.get(TAG.bitsPerSample) ?? [1]
  const depth = bits[0]!
  if (bits.some((b) => b !== depth) || ![1, 2, 4, 8, 16].includes(depth)) return undefined
  if ((tags.get(TAG.sampleFormat) ?? [1]).some((f) => f !== 1)) return undefined
  const compression = one(TAG.compression, 1)!
  const photometric = one(TAG.photometric)
  const planar = one(TAG.planar, 1)!
  const predictor = one(TAG.predictor, 1)!
  if (photometric === undefined || ![1, 2].includes(planar)) return undefined

  // Chunks (strips or tiles) and their pixel rectangles.
  const tiled = tags.has(TAG.tileOffsets)
  const offsets = tags.get(tiled ? TAG.tileOffsets : TAG.stripOffsets)
  const counts = tags.get(tiled ? TAG.tileByteCounts : TAG.stripByteCounts)
  if (!offsets || !counts || offsets.length !== counts.length) return undefined
  const chunkW = tiled ? one(TAG.tileWidth)! : width
  const chunkH = tiled ? one(TAG.tileLength)! : Math.min(one(TAG.rowsPerStrip, height)!, height)
  if (!chunkW || !chunkH) return undefined
  const across = Math.ceil(width / chunkW)
  const down = Math.ceil(height / chunkH)
  const planes = planar === 2 ? samples : 1
  if (offsets.length < across * down * planes) return undefined
  const perPixel = planar === 2 ? 1 : samples
  const rowBytes = Math.ceil((chunkW * perPixel * depth) / 8)

  // Samples unpacked to one number per sample, full image, chunky.
  const out = new Uint16Array(width * height * samples)
  for (let plane = 0; plane < planes; plane++) {
    for (let cy = 0; cy < down; cy++) {
      for (let cx = 0; cx < across; cx++) {
        const index = plane * across * down + cy * across + cx
        const at = offsets[index]!
        const raw = bytes.subarray(at, at + counts[index]!)
        const rows = tiled ? chunkH : Math.min(chunkH, height - cy * chunkH)
        const data = decompress(raw, compression, rowBytes * rows)
        if (!data) return undefined
        if (predictor === 2) undoPredictor(data, rowBytes, rows, perPixel, depth, little)
        else if (predictor !== 1) return undefined
        for (let y = 0; y < rows; y++) {
          const iy = cy * chunkH + y
          if (iy >= height) break
          for (let x = 0; x < chunkW; x++) {
            const ix = cx * chunkW + x
            if (ix >= width) break
            for (let s = 0; s < perPixel; s++) {
              const value = sampleAt(data, y * rowBytes, x * perPixel + s, depth, little)
              out[(iy * width + ix) * samples + (planar === 2 ? plane : s)] = value
            }
          }
        }
      }
    }
  }
  const max = (1 << depth) - 1
  const to8 = (v: number) => (depth === 8 ? v : Math.round((v * 255) / max))
  const extra = tags.get(TAG.extraSamples) ?? []
  const rgba = new Uint8Array(width * height * 4)
  const colorMap = tags.get(TAG.colorMap)
  for (let p = 0; p < width * height; p++) {
    const s = p * samples
    const o = p * 4
    let alpha = 255
    if (photometric === 0 || photometric === 1) {
      let g = to8(out[s]!)
      if (photometric === 0) g = 255 - g
      rgba[o] = rgba[o + 1] = rgba[o + 2] = g
      if (samples > 1 && extra.length) alpha = to8(out[s + 1]!)
    } else if (photometric === 2) {
      if (samples < 3) return undefined
      rgba[o] = to8(out[s]!)
      rgba[o + 1] = to8(out[s + 1]!)
      rgba[o + 2] = to8(out[s + 2]!)
      if (samples > 3 && extra.length) alpha = to8(out[s + 3]!)
    } else if (photometric === 3) {
      const n = 1 << depth
      if (!colorMap || colorMap.length < 3 * n) return undefined
      const i = out[s]!
      rgba[o] = colorMap[i]! >> 8
      rgba[o + 1] = colorMap[n + i]! >> 8
      rgba[o + 2] = colorMap[2 * n + i]! >> 8
    } else if (photometric === 5 && samples >= 4 && depth === 8) {
      const k = 255 - out[s + 3]!
      rgba[o] = ((255 - out[s]!) * k) / 255
      rgba[o + 1] = ((255 - out[s + 1]!) * k) / 255
      rgba[o + 2] = ((255 - out[s + 2]!) * k) / 255
    } else return undefined
    rgba[o + 3] = alpha
  }
  // Associated alpha (extra sample 1) is premultiplied: undo it.
  if (extra[0] === 1)
    for (let o = 0; o < rgba.length; o += 4) {
      const a = rgba[o + 3]!
      if (a > 0 && a < 255)
        for (let c = 0; c < 3; c++)
          rgba[o + c] = Math.min(255, Math.round((rgba[o + c]! * 255) / a))
    }
  // Density: resolution unit 2 is the inch, 3 the centimeter, 1 (none) states no density.
  const unit = one(TAG.resolutionUnit, 2)
  const perInch = unit === 2 ? 1 : unit === 3 ? 2.54 : 0
  const xRes = one(TAG.xResolution)
  const yRes = one(TAG.yResolution, xRes)
  const dpi =
    perInch && xRes && yRes && xRes > 0 && yRes > 0
      ? { x: xRes * perInch, y: yRes * perInch }
      : undefined
  return { width, height, rgba, ...(dpi ? { dpi } : {}) }
}

/** The first IFD's tags, each as its numbers (rationals as numerator / denominator). */
function readIfd(view: DataView, at: number, little: boolean): Map<number, number[]> {
  const tags = new Map<number, number[]>()
  const n = view.getUint16(at, little)
  for (let i = 0; i < n; i++) {
    const e = at + 2 + i * 12
    const tag = view.getUint16(e, little)
    const type = view.getUint16(e + 2, little)
    const count = view.getUint32(e + 4, little)
    const size = TYPE_SIZE[type]
    if (!size) continue
    const start = size * count <= 4 ? e + 8 : view.getUint32(e + 8, little)
    if (start + size * count > view.byteLength) continue
    const values: number[] = []
    for (let k = 0; k < count; k++) {
      const p = start + k * size
      values.push(
        type === 3 || type === 8
          ? view.getUint16(p, little)
          : type === 4 || type === 9
            ? view.getUint32(p, little)
            : type === 5
              ? view.getUint32(p, little) / (view.getUint32(p + 4, little) || 1)
              : view.getUint8(p),
      )
    }
    tags.set(tag, values)
  }
  return tags
}

function decompress(raw: Uint8Array, compression: number, size: number): Uint8Array | undefined {
  let data: Uint8Array
  if (compression === 1) data = raw.slice(0, size)
  else if (compression === 5) data = lzw(raw, size)
  else if (compression === 8 || compression === 32946) data = unzlibSync(raw)
  else if (compression === 32773) data = packBits(raw, size)
  else return undefined
  if (data.length >= size) return data
  // A short last chunk: pad with zeros.
  const padded = new Uint8Array(size)
  padded.set(data)
  return padded
}

/** TIFF LZW (MSB first, early change), up to `size` bytes. */
function lzw(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size)
  let n = 0
  const prefix = new Int32Array(4096)
  const suffix = new Uint8Array(4096)
  const length = new Uint16Array(4096)
  for (let i = 0; i < 256; i++) {
    suffix[i] = i
    length[i] = 1
    prefix[i] = -1
  }
  let next = 258
  let width = 9
  let bit = 0
  let old = -1
  const write = (code: number): number => {
    const len = length[code]!
    let c = code
    for (let k = len - 1; k >= 0; k--) {
      if (n + k < size) out[n + k] = suffix[c]!
      c = prefix[c]!
    }
    n += len
    let first = code
    while (prefix[first]! >= 0) first = prefix[first]!
    return suffix[first]!
  }
  while (n < size && bit + width <= src.length * 8) {
    let code = 0
    for (let k = 0; k < width; k++) {
      const b = bit + k
      code = (code << 1) | ((src[b >> 3]! >> (7 - (b & 7))) & 1)
    }
    bit += width
    if (code === 257) break
    if (code === 256) {
      next = 258
      width = 9
      old = -1
      continue
    }
    if (old < 0) {
      write(code)
    } else if (code < next) {
      const first = write(code)
      if (next < 4096) {
        prefix[next] = old
        suffix[next] = first
        length[next] = length[old]! + 1
        next++
      }
    } else {
      let first = old
      while (prefix[first]! >= 0) first = prefix[first]!
      if (next < 4096) {
        prefix[next] = old
        suffix[next] = suffix[first]!
        length[next] = length[old]! + 1
        next++
      }
      write(next - 1)
    }
    old = code
    if (next + 1 >= 1 << width && width < 12) width++
  }
  return n >= size ? out : out.subarray(0, n)
}

function packBits(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size)
  let n = 0
  let i = 0
  while (i < src.length && n < size) {
    const h = (src[i++]! << 24) >> 24
    if (h >= 0) {
      for (let k = 0; k <= h && n < size; k++) out[n++] = src[i++]!
    } else if (h !== -128) {
      const v = src[i++]!
      for (let k = 0; k < 1 - h && n < size; k++) out[n++] = v
    }
  }
  return n >= size ? out : out.subarray(0, n)
}

function undoPredictor(
  data: Uint8Array,
  rowBytes: number,
  rows: number,
  perPixel: number,
  depth: number,
  little: boolean,
): void {
  if (depth === 8) {
    for (let y = 0; y < rows; y++) {
      const r = y * rowBytes
      for (let i = perPixel; i < rowBytes; i++)
        data[r + i] = (data[r + i]! + data[r + i - perPixel]!) & 255
    }
  } else if (depth === 16) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    for (let y = 0; y < rows; y++) {
      const r = y * rowBytes
      for (let i = perPixel * 2; i + 1 < rowBytes; i += 2)
        view.setUint16(
          r + i,
          (view.getUint16(r + i, little) + view.getUint16(r + i - perPixel * 2, little)) & 0xffff,
          little,
        )
    }
  }
}

function sampleAt(
  data: Uint8Array,
  row: number,
  index: number,
  depth: number,
  little: boolean,
): number {
  if (depth === 8) return data[row + index]!
  if (depth === 16) {
    const p = row + index * 2
    return little ? data[p]! | (data[p + 1]! << 8) : (data[p]! << 8) | data[p + 1]!
  }
  const bitAt = index * depth
  const byte = data[row + (bitAt >> 3)]!
  return (byte >> (8 - depth - (bitAt & 7))) & ((1 << depth) - 1)
}

// -------------------------------------------------------------------------------------------------
// PNG
// -------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

const PNG_ZLIB_LEVEL = 3

/** `image` as an 8-bit RGBA PNG file (Sub filter on every row). */
export function encodePng(image: RgbaImage): Uint8Array {
  const { width, height, rgba } = image
  const stride = width * 4
  const filtered = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1)
    const r = y * stride
    filtered[o] = 1
    for (let i = 0; i < stride; i++)
      filtered[o + 1 + i] = (rgba[r + i]! - (i >= 4 ? rgba[r + i - 4]! : 0)) & 255
  }
  const header = new Uint8Array(13)
  const hv = new DataView(header.buffer)
  hv.setUint32(0, width)
  hv.setUint32(4, height)
  header[8] = 8
  header[9] = 6
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
  ]
  if (image.dpi) {
    // Pixels per meter, unit 1 (the meter).
    const phys = new Uint8Array(9)
    const pv = new DataView(phys.buffer)
    pv.setUint32(0, Math.round(image.dpi.x / 0.0254))
    pv.setUint32(4, Math.round(image.dpi.y / 0.0254))
    phys[8] = 1
    parts.push(chunk('pHYs', phys))
  }
  // A fast level (`PNG_ZLIB_LEVEL`): this runs on the main thread at import.
  parts.push(
    chunk('IDAT', zlibSync(filtered, { level: PNG_ZLIB_LEVEL })),
    chunk('IEND', new Uint8Array(0)),
  )
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
