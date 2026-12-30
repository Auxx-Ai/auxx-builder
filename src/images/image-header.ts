/**
 * What an image type records of a raster file, read from its header without decoding: its format,
 * pixel size and the density it states (PNG `pHYs`, JPEG JFIF density or EXIF resolution). Pure.
 * The format comes from the shared ingest's detection (`imageFileType`), the PNG and JPEG sizes
 * from `imagePixelSize` and the densities from `platform/image-metadata`; GIF, WebP and BMP sizes
 * are read here.
 */
import type { ImageFormat } from '../model/image-format'
import { jpegResolutions, pngResolution } from '../platform/image-metadata'
import { imagePixelSize } from './image-file'
import { imageFileType } from './image-type'

/** What `readImageHeader` reads of a file. */
export interface ImageHeader {
  format: ImageFormat
  pixelWidth: number
  pixelHeight: number
  /** Pixels per inch along x the file states; absent: none. */
  dpi?: number
}

const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8)
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)
const i32le = (b: Uint8Array, at: number) =>
  b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)

/** A GIF's logical screen size. */
function gifSize(bytes: Uint8Array): [number, number] | null {
  return bytes.length >= 10 ? [u16le(bytes, 6), u16le(bytes, 8)] : null
}

/** A BMP's size from its DIB header (OS/2 headers save 16-bit sizes; a negative height is top-down). */
function bmpSize(bytes: Uint8Array): [number, number] | null {
  if (bytes.length < 26) return null
  if (bytes[14] === 12) return [u16le(bytes, 18), u16le(bytes, 20)]
  return [i32le(bytes, 18), Math.abs(i32le(bytes, 22))]
}

/** A WebP's canvas size: extended (`VP8X`), lossless (`VP8L`) or lossy (`VP8 `). */
function webpSize(bytes: Uint8Array): [number, number] | null {
  const chunk = String.fromCharCode(...bytes.subarray(12, 16))
  if (chunk === 'VP8X' && bytes.length >= 30) return [u24le(bytes, 24) + 1, u24le(bytes, 27) + 1]
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
  }
  if (chunk === 'VP8 ' && bytes.length >= 30)
    return [u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff]
  return null
}

const RASTER_FORMATS: readonly string[] = ['png', 'jpeg', 'gif', 'webp', 'bmp']

/**
 * The format, pixel size and stated density of a PNG, JPEG, GIF, WebP or BMP file, or null for any
 * other file (TIFF, SVG, AVIF, HEIC, not an image) or a header that cannot be read.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const type = imageFileType(bytes)
  if (!type || !RASTER_FORMATS.includes(type)) return null
  const format = type as ImageFormat
  let size: [number, number] | null
  if (format === 'png' || format === 'jpeg') {
    const pixels = imagePixelSize(bytes)
    size = pixels ? [pixels.pixelWidth, pixels.pixelHeight] : null
  } else
    size = format === 'gif' ? gifSize(bytes) : format === 'bmp' ? bmpSize(bytes) : webpSize(bytes)
  if (!size || !(size[0] > 0) || !(size[1] > 0)) return null
  const stated =
    format === 'png'
      ? pngResolution(bytes)
      : format === 'jpeg'
        ? jpegResolutions(bytes)[0]
        : undefined
  return {
    format,
    pixelWidth: size[0],
    pixelHeight: size[1],
    ...(stated ? { dpi: stated.xDpi } : {}),
  }
}
