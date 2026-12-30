/**
 * Image files and a codec for unit tests: real files written by sharp, and `sharpImageCodec`, which
 * does in Node what the browser's `PdfImageCodec` does (decode upright, scale down, encode). Test
 * code only.
 */
import sharp from 'sharp'
import { RASTER_DECODE_ERROR, rasterPixelSize } from '../../../platform/raster'
import type { PdfImageCodec } from './import-image'

const decodeError = () => {
  const error = new Error('The image could not be read.')
  error.name = RASTER_DECODE_ERROR
  return error
}

export const sharpImageCodec: PdfImageCodec = {
  async encodeImage(image, encoding) {
    let upright: { data: Buffer; info: sharp.OutputInfo }
    try {
      // `rotate()` without an angle turns by the EXIF orientation, as a browser's decoder does.
      upright = await sharp(Buffer.from(await image.arrayBuffer()))
        .rotate()
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
    } catch {
      throw decodeError()
    }
    const { width, height } = upright.info
    const size = rasterPixelSize({ widthPx: width, heightPx: height }, encoding.maxSidePx)
    const scaled = sharp(upright.data, { raw: { width, height, channels: 4 } }).resize(
      size.widthPx,
      size.heightPx,
      { fit: 'fill' },
    )
    const bytes =
      encoding.mime === 'image/png'
        ? await scaled.png().toBuffer()
        : await scaled
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: Math.round(encoding.jpegQuality * 100) })
            .toBuffer()
    return {
      bytes: new Uint8Array(bytes),
      mime: encoding.mime,
      ...size,
      sourceWidthPx: width,
      sourceHeightPx: height,
    }
  },
  async rasterizeSvg(svg, size) {
    const png = await sharp(Buffer.from(svg))
      .resize(size.widthPx, size.heightPx, { fit: 'fill' })
      .png()
      .toBuffer()
    return new Uint8Array(png)
  },
}

const flat = (
  width: number,
  height: number,
  background: string | sharp.RGBA,
  channels: 3 | 4 = 3,
) => sharp({ create: { width, height, channels, background } })

/** A picture whose left half is red and right half blue, `width` × `height` stored pixels. */
async function halves(width: number, height: number) {
  const left = await flat(Math.floor(width / 2), height, '#ff0000')
    .png()
    .toBuffer()
  return flat(width, height, '#0000ff').composite([{ input: left, left: 0, top: 0 }])
}

/**
 * Plan gap 5: a phone photo held upright. 120 × 80 stored pixels, left half red and right half
 * blue, with EXIF orientation 6 (shown turned a quarter turn clockwise: 80 × 120, red on top).
 */
export async function orientedJpeg(orientation = 6): Promise<Uint8Array> {
  const image = await halves(120, 80)
  return new Uint8Array(
    await image.withMetadata({ orientation, density: 96 }).jpeg({ quality: 95 }).toBuffer(),
  )
}

/** An upright JPEG (no EXIF orientation), red left and blue right; `density`: stated dpi. */
export async function uprightJpeg(width = 120, height = 80, density?: number): Promise<Uint8Array> {
  const image = await halves(width, height)
  const out = density ? image.withMetadata({ density }) : image
  return new Uint8Array(await out.jpeg({ quality: 95 }).toBuffer())
}

/** A PNG, red left and blue right; `density`: the dpi its `pHYs` states. */
export async function pngFile(width = 120, height = 80, density?: number): Promise<Uint8Array> {
  const image = await halves(width, height)
  const out = density ? image.withMetadata({ density }) : image
  return new Uint8Array(await out.png().toBuffer())
}

/** `png` without its chunks of `type` (libvips always writes a `pHYs`, 1 pixel per mm). */
export function withoutPngChunk(png: Uint8Array, type: string): Uint8Array {
  const kept: Uint8Array[] = [png.subarray(0, 8)]
  const data = new DataView(png.buffer, png.byteOffset, png.byteLength)
  for (let at = 8; at + 12 <= png.length; ) {
    const end = at + 12 + data.getUint32(at)
    if (String.fromCharCode(...png.subarray(at + 4, at + 8)) !== type)
      kept.push(png.subarray(at, end))
    at = end
  }
  const out = new Uint8Array(kept.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of kept) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** A flat PNG of any size that states no density (cheap to write however large). */
export async function flatPng(width: number, height: number): Promise<Uint8Array> {
  const png = await flat(width, height, '#336699').png().toBuffer()
  return withoutPngChunk(new Uint8Array(png), 'pHYs')
}

export async function webpFile(alpha: boolean): Promise<Uint8Array> {
  const image = alpha
    ? flat(40, 20, { r: 255, g: 0, b: 0, alpha: 0.5 }, 4)
    : flat(40, 20, '#ff0000')
  return new Uint8Array(await image.webp({ lossless: alpha }).toBuffer())
}

/**
 * A 1 × 1 GIF written by hand, so its graphic control extension says what the test asks
 * (`transparent`: its one color is the transparent one).
 */
export function gifFile(transparent: boolean): Uint8Array {
  return new Uint8Array([
    ...[0x47, 0x49, 0x46, 0x38, 0x39, 0x61], // GIF89a
    ...[0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00], // 1 × 1, a global table of two colors
    ...[0x00, 0xff, 0x00, 0x00, 0x00, 0x00], // green, black
    ...[0x21, 0xf9, 0x04, transparent ? 0x01 : 0x00, 0x00, 0x00, 0x00, 0x00], // graphic control
    ...[0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00], // image descriptor
    ...[0x02, 0x02, 0x44, 0x01, 0x00], // the pixel, color 0
    0x3b,
  ])
}

export async function avifFile(): Promise<Uint8Array> {
  return new Uint8Array(await flat(32, 16, '#ff0000').avif({ quality: 50 }).toBuffer())
}

/** The first bytes of a BMP: enough to tell its type (sharp does not write BMP). */
export function bmpHeader(): Uint8Array {
  const bytes = new Uint8Array(54)
  bytes.set([0x42, 0x4d])
  bytes[14] = 40
  return bytes
}

/** The `ftyp` box of an ISO media file with these brands (the first is the major brand). */
export function ftypBox(...brands: string[]): Uint8Array {
  const text = `ftyp${brands[0]}\0\0\0\0${brands.join('')}`
  const bytes = new Uint8Array(4 + text.length)
  bytes[3] = bytes.length
  bytes.set(
    [...text].map((char) => char.charCodeAt(0)),
    4,
  )
  return bytes
}

export const svgFile = (attributes: string): Uint8Array =>
  new TextEncoder().encode(
    `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="100%" height="100%" fill="#ff0000"/></svg>`,
  )

/** The color of one pixel of an image file, `[r, g, b, a]`, read upright. */
export async function pixelAt(
  bytes: Uint8Array,
  x: number,
  y: number,
): Promise<[number, number, number, number]> {
  const { data, info } = await sharp(Buffer.from(bytes))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const at = (y * info.width + x) * 4
  return [data[at], data[at + 1], data[at + 2], data[at + 3]]
}

/** A memory asset port (`PdfMarkupAssetPort`): the stored bytes by id. */
export function memoryAssetPort() {
  const stored = new Map<string, { bytes: Uint8Array; mime: string }>()
  return {
    stored,
    async putAsset(bytes: Uint8Array, mime: string) {
      const id = `asset-${stored.size + 1}`
      stored.set(id, { bytes, mime })
      return { id }
    },
  }
}
