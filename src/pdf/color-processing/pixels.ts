/**
 * The raster path of the color modes: pixels mapped through `PdfPictureColors`, white made
 * transparent with a soft edge, PDF image samples read as pixels and pixels written back as PDF
 * samples or a PNG. Pure: decoding a PNG or JPEG is the caller's (`./browser-pixels`).
 */
import { zlibSync } from 'fflate'
import { PDF_SNAPSHOT } from '../../config/pdf-policy'
import { cmykToRgb, colorMapper, type PdfPictureColors, type Rgb } from './colors'

/** Pixels, four bytes each (red, green, blue, alpha; not premultiplied), rows top to bottom. */
export interface RgbaPixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

/**
 * `pixels` through `colors`, as new pixels: each color mapped, No Color made transparent and, with
 * `whiteTransparent`, every near-white pixel (within `whiteTolerance` of white) transparent, the
 * next band of the same width fading to opaque so antialiased edges are not cut ragged. A pixel in
 * the band loses its white blend (its color is the one that, laid over white, gives the original).
 */
export function mapPixels(
  pixels: RgbaPixels,
  colors: PdfPictureColors,
  whiteTolerance: number = PDF_SNAPSHOT.whiteTolerance,
): RgbaPixels {
  const map = colorMapper(colors)
  const source = pixels.data
  const data = new Uint8ClampedArray(source.length)
  const out: Rgb = [0, 0, 0]
  const band = Math.max(1, whiteTolerance)
  for (let i = 0; i < source.length; i += 4) {
    let alpha = source[i + 3]
    if (!map(source[i], source[i + 1], source[i + 2], out)) {
      data[i + 3] = 0
      continue
    }
    if (colors.whiteTransparent && alpha > 0) {
      const distance = 255 - Math.min(out[0], out[1], out[2])
      if (distance <= whiteTolerance) {
        data[i + 3] = 0
        continue
      }
      if (distance < whiteTolerance + band) {
        const keep = (distance - whiteTolerance) / band
        alpha *= keep
        for (let c = 0; c < 3; c++) out[c] = 255 - (255 - out[c]) / keep
      }
    }
    data[i] = out[0]
    data[i + 1] = out[1]
    data[i + 2] = out[2]
    data[i + 3] = alpha
  }
  return { width: pixels.width, height: pixels.height, data }
}

/** How a PDF image's samples are colored (ISO 32000-1 §8.6). */
export type ImageSampleSpace =
  | { kind: 'gray' }
  | { kind: 'rgb' }
  | { kind: 'cmyk' }
  /** `/Indexed`: `lookup` holds `hival + 1` entries of `base`'s components, one byte each. */
  | { kind: 'indexed'; base: 'gray' | 'rgb' | 'cmyk'; hival: number; lookup: Uint8Array }

const componentsOf = (space: ImageSampleSpace): number =>
  space.kind === 'indexed' ? 1 : space.kind === 'gray' ? 1 : space.kind === 'rgb' ? 3 : 4
const baseComponents = (base: 'gray' | 'rgb' | 'cmyk') =>
  base === 'gray' ? 1 : base === 'rgb' ? 3 : 4

/**
 * Decoded image samples (`bitsPerComponent` 1, 2, 4, 8 or 16, rows padded to whole bytes) as
 * opaque pixels; `decode` is the image's `/Decode` array, if any. Null when the data is short.
 */
export function samplesToPixels(
  samples: Uint8Array,
  width: number,
  height: number,
  space: ImageSampleSpace,
  bitsPerComponent: number,
  decode?: readonly number[],
): RgbaPixels | null {
  const components = componentsOf(space)
  const rowBytes = Math.ceil((width * components * bitsPerComponent) / 8)
  if (samples.length < rowBytes * height) return null
  const max = 2 ** bitsPerComponent - 1
  const data = new Uint8ClampedArray(width * height * 4)
  const values = new Array<number>(components)
  // Sample `index` of the row starting at byte `row`.
  const sample = (row: number, index: number): number => {
    if (bitsPerComponent === 8) return samples[row + index]
    if (bitsPerComponent === 16)
      return (samples[row + index * 2] << 8) | samples[row + index * 2 + 1]
    const bit = index * bitsPerComponent
    const byte = samples[row + (bit >> 3)]
    return (byte >> (8 - bitsPerComponent - (bit & 7))) & max
  }
  const range = (c: number): [number, number] => {
    const low = decode?.[c * 2]
    const high = decode?.[c * 2 + 1]
    if (typeof low === 'number' && typeof high === 'number') return [low, high]
    return space.kind === 'indexed' ? [0, max] : [0, 1]
  }
  const ranges = Array.from({ length: components }, (_, c) => range(c))
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < components; c++) {
        const [low, high] = ranges[c]
        values[c] = low + (sample(row, x * components + c) * (high - low)) / max
      }
      let rgb: Rgb
      if (space.kind === 'indexed') {
        const n = baseComponents(space.base)
        const index = Math.max(0, Math.min(space.hival, Math.round(values[0])))
        const at = (c: number) => (space.lookup[index * n + c] ?? 0) / 255
        rgb = colorOf(space.base, [at(0), at(1), at(2), at(3)])
      } else {
        rgb = colorOf(space.kind, values)
      }
      const i = (y * width + x) * 4
      data[i] = rgb[0]
      data[i + 1] = rgb[1]
      data[i + 2] = rgb[2]
      data[i + 3] = 255
    }
  }
  return { width, height, data }
}

const colorOf = (space: 'gray' | 'rgb' | 'cmyk', v: readonly number[]): Rgb =>
  space === 'gray'
    ? [v[0] * 255, v[0] * 255, v[0] * 255]
    : space === 'rgb'
      ? [v[0] * 255, v[1] * 255, v[2] * 255]
      : cmykToRgb(v[0], v[1], v[2], v[3])

/**
 * An 8-bit soft mask's samples (`/SMask`, one gray byte per pixel) multiplied into the pixels'
 * alpha, in place. Ignored when its size differs from the pixels'.
 */
export function applySoftMask(pixels: RgbaPixels, mask: Uint8Array, width: number, height: number) {
  if (width !== pixels.width || height !== pixels.height || mask.length < width * height) return
  for (let p = 0; p < width * height; p++) {
    pixels.data[p * 4 + 3] = (pixels.data[p * 4 + 3] * mask[p]) / 255
  }
}

/** The pixels as 8-bit PDF samples: RGB, and the alpha (null when every pixel is opaque). */
export function pixelsToSamples(pixels: RgbaPixels): { rgb: Uint8Array; alpha: Uint8Array | null } {
  const count = pixels.width * pixels.height
  const rgb = new Uint8Array(count * 3)
  const alpha = new Uint8Array(count)
  let opaque = true
  for (let p = 0; p < count; p++) {
    rgb[p * 3] = pixels.data[p * 4]
    rgb[p * 3 + 1] = pixels.data[p * 4 + 1]
    rgb[p * 3 + 2] = pixels.data[p * 4 + 2]
    alpha[p] = pixels.data[p * 4 + 3]
    if (alpha[p] !== 255) opaque = false
  }
  return { rgb, alpha: opaque ? null : alpha }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The pixels as a PNG file (8-bit RGBA, no filter), so the same pixels give the same bytes. */
export function encodePng(pixels: RgbaPixels): Uint8Array {
  const { width, height } = pixels
  const rowBytes = width * 4
  const raw = new Uint8Array((rowBytes + 1) * height)
  for (let y = 0; y < height; y++) {
    raw.set(pixels.data.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1)
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 6, 0, 0, 0], 8)
  const chunks = [
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array()),
  ]
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  const out = new Uint8Array(8 + chunks.reduce((n, c) => n + c.length, 0))
  out.set(signature)
  let at = 8
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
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
