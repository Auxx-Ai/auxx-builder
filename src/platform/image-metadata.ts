/**
 * What an image file states about itself before it is decoded, read from its bytes: the resolution
 * (PNG `pHYs`, JPEG JFIF density and EXIF `XResolution` with `ResolutionUnit`; the underlay's
 * drawing scale, and the paper size of a PDF image) and a JPEG's EXIF orientation. Pure and
 * importable from anywhere: every reader takes bytes and returns undefined for a file that is cut
 * short, malformed or states nothing usable.
 */
import { MM_PER_INCH } from '../units/length'

/** The resolution a file states, pixels per inch along each axis. */
export interface ImageResolution {
  xDpi: number
  yDpi: number
}

/** Both axes positive and finite, else undefined. */
function resolution(xDpi: number, yDpi: number): ImageResolution | undefined {
  return Number.isFinite(xDpi) && Number.isFinite(yDpi) && xDpi > 0 && yDpi > 0
    ? { xDpi, yDpi }
    : undefined
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  if (at + text.length > bytes.length) return false
  for (let index = 0; index < text.length; index += 1)
    if (bytes[at + index] !== text.charCodeAt(index)) return false
  return true
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/**
 * The `pHYs` chunk of a PNG: pixels per unit along each axis with the unit metre. Undefined
 * without the chunk and with the unit "unknown" (0), which gives the pixel shape only.
 */
export function pngResolution(bytes: Uint8Array): ImageResolution | undefined {
  if (bytes.length < 8 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte))
    return undefined
  const data = view(bytes)
  // Chunks: length (4, big-endian), type (4), data, CRC (4). `pHYs` comes before the first IDAT.
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = data.getUint32(at)
    if (ascii(bytes, at + 4, 'IDAT') || ascii(bytes, at + 4, 'IEND')) return undefined
    if (ascii(bytes, at + 4, 'pHYs')) {
      if (length !== 9 || at + 8 + 9 > bytes.length) return undefined
      if (data.getUint8(at + 16) !== 1) return undefined
      const perInch = MM_PER_INCH / 1000
      return resolution(data.getUint32(at + 8) * perInch, data.getUint32(at + 12) * perInch)
    }
    at += 12 + length
  }
  return undefined
}

/** JFIF APP0 (`JFIF\0`): density with unit 1 (dots per inch) or 2 (dots per cm); 0 is shape only. */
function jfifResolution(segment: Uint8Array): ImageResolution | undefined {
  if (!ascii(segment, 0, 'JFIF\0') || segment.length < 12) return undefined
  const data = view(segment)
  const unit = data.getUint8(7)
  const perInch = unit === 1 ? 1 : unit === 2 ? 2.54 : 0
  if (!perInch) return undefined
  return resolution(data.getUint16(8) * perInch, data.getUint16(10) * perInch)
}

const TAG_ORIENTATION = 0x0112
const TAG_X_RESOLUTION = 0x011a
const TAG_Y_RESOLUTION = 0x011b
const TAG_RESOLUTION_UNIT = 0x0128
const TYPE_SHORT = 3
const TYPE_RATIONAL = 5

/**
 * The first directory of an EXIF APP1 segment (`Exif\0\0`, then a TIFF header): its entries'
 * offsets with the byte order, or undefined when the segment is no EXIF.
 */
function exifDirectory(
  segment: Uint8Array,
): { tiff: Uint8Array; data: DataView; little: boolean; entries: number[] } | undefined {
  if (!ascii(segment, 0, 'Exif\0\0')) return undefined
  const tiff = segment.subarray(6)
  if (tiff.length < 8) return undefined
  const little = ascii(tiff, 0, 'II')
  if (!little && !ascii(tiff, 0, 'MM')) return undefined
  const data = view(tiff)
  if (data.getUint16(2, little) !== 42) return undefined
  const directory = data.getUint32(4, little)
  if (directory + 2 > tiff.length) return undefined
  const count = data.getUint16(directory, little)
  const entries: number[] = []
  for (let index = 0; index < count; index += 1) {
    const entry = directory + 2 + index * 12
    if (entry + 12 > tiff.length) break
    entries.push(entry)
  }
  return { tiff, data, little, entries }
}

/**
 * EXIF `XResolution` and `YResolution` with `ResolutionUnit` 2 (inch, also when the tag is
 * missing) or 3 (centimetre).
 */
function exifResolution(segment: Uint8Array): ImageResolution | undefined {
  const exif = exifDirectory(segment)
  if (!exif) return undefined
  const { tiff, data, little } = exif
  let x: number | undefined
  let y: number | undefined
  let unit = 2
  const rational = (entry: number): number | undefined => {
    if (data.getUint16(entry + 2, little) !== TYPE_RATIONAL) return undefined
    const at = data.getUint32(entry + 8, little)
    if (at + 8 > tiff.length) return undefined
    return data.getUint32(at, little) / data.getUint32(at + 4, little)
  }
  for (const entry of exif.entries) {
    const tag = data.getUint16(entry, little)
    if (tag === TAG_X_RESOLUTION) x = rational(entry)
    else if (tag === TAG_Y_RESOLUTION) y = rational(entry)
    else if (tag === TAG_RESOLUTION_UNIT && data.getUint16(entry + 2, little) === TYPE_SHORT)
      unit = data.getUint16(entry + 8, little)
  }
  const perInch = unit === 2 ? 1 : unit === 3 ? 2.54 : 0
  if (!perInch || x === undefined) return undefined
  return resolution(x * perInch, (y ?? x) * perInch)
}

/** EXIF `Orientation`, 1 to 8. */
function exifOrientation(segment: Uint8Array): number | undefined {
  const exif = exifDirectory(segment)
  if (!exif) return undefined
  const { data, little } = exif
  for (const entry of exif.entries) {
    if (data.getUint16(entry, little) !== TAG_ORIENTATION) continue
    if (data.getUint16(entry + 2, little) !== TYPE_SHORT) return undefined
    const value = data.getUint16(entry + 8, little)
    return value >= 1 && value <= 8 ? value : undefined
  }
  return undefined
}

/**
 * The metadata segments of a JPEG, in file order, each read by `read` (APP0 and APP1 only);
 * reading stops at the image data.
 */
function jpegSegments<T>(
  bytes: Uint8Array,
  read: (marker: number, segment: Uint8Array) => T | undefined,
): T[] {
  const found: T[] = []
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return found
  const data = view(bytes)
  // Segments: FF, marker, length (2, big-endian, counting itself), data.
  for (let at = 2; at + 4 <= bytes.length; ) {
    if (bytes[at] !== 0xff) break
    const marker = bytes[at + 1]
    // Start of scan and end of image: no metadata follows.
    if (marker === 0xda || marker === 0xd9) break
    const length = data.getUint16(at + 2)
    if (length < 2) break
    if (marker === 0xe0 || marker === 0xe1) {
      const value = read(marker, bytes.subarray(at + 4, Math.min(bytes.length, at + 2 + length)))
      if (value !== undefined) found.push(value)
    }
    at += 2 + length
  }
  return found
}

/**
 * The resolutions a JPEG states, in file order: its JFIF density and its EXIF resolution, each
 * left out when missing or without a unit. Reading stops at the image data.
 */
export function jpegResolutions(bytes: Uint8Array): ImageResolution[] {
  return jpegSegments(bytes, (marker, segment) =>
    marker === 0xe0 ? jfifResolution(segment) : exifResolution(segment),
  )
}

/**
 * The EXIF orientation a JPEG states, 1 to 8 (1: upright as stored; 5 to 8: shown with its sides
 * swapped), or undefined without one. A browser turns the picture by it when it decodes; the frame
 * header's pixel size and pdf-lib's `embedJpg` do not.
 */
export function jpegOrientation(bytes: Uint8Array): number | undefined {
  try {
    return jpegSegments(bytes, (marker, segment) =>
      marker === 0xe1 ? exifOrientation(segment) : undefined,
    )[0]
  } catch {
    // A file cut short inside a field reads past its end: no orientation.
    return undefined
  }
}
