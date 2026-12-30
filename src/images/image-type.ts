/**
 * What an image file is, told from its bytes: the formats `importImageFile` takes, whether a format
 * that is converted carries transparency (its header's flag, no decoding) and the size an SVG
 * states. Pure.
 */
import { PDF_IMAGE_ACCEPT } from '../config/pdf-policy'
import { MM_PER_INCH } from '../units/length'

/** The image formats the import knows; `tiff` is converted to PNG (`./tiff`), not decoded by the browser. */
export const IMAGE_FILE_TYPES = [
  'png',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'avif',
  'heic',
  'svg',
  'tiff',
] as const
export type ImageFileType = (typeof IMAGE_FILE_TYPES)[number]

/** The media type of each format, as the browser's decoder is told. */
export const IMAGE_FILE_MIME: Readonly<Record<ImageFileType, string>> = Object.freeze({
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  tiff: 'image/tiff',
})

/** The `accept` list of a picker of images (`PDF_IMAGE_ACCEPT`). */
export const IMAGE_FILE_ACCEPT = PDF_IMAGE_ACCEPT

const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg|tiff?)$/i

/** Whether a dropped or pasted file is an image by its type or name (its bytes decide later). */
export const looksLikeImageFile = (file: { name: string; type: string }): boolean =>
  file.type.startsWith('image/') || IMAGE_NAME.test(file.name)

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  if (at + text.length > bytes.length) return false
  for (let index = 0; index < text.length; index += 1)
    if (bytes[at + index] !== text.charCodeAt(index)) return false
  return true
}

/** The text of the first `limit` bytes (an SVG's start), as Latin-1. */
const head = (bytes: Uint8Array, limit: number): string => {
  let text = ''
  const end = Math.min(bytes.length, limit)
  for (let index = 0; index < end; index += 0x2000)
    text += String.fromCharCode(...bytes.subarray(index, Math.min(end, index + 0x2000)))
  return text
}

/** How much of a file is read to find an SVG's root element. */
const SVG_HEAD_BYTES = 8192
/** DIB header sizes of a BMP (OS/2 and Windows versions). */
const BMP_HEADERS = new Set([12, 40, 52, 56, 64, 108, 124])
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']

/** The format of an image file from its first bytes, or null when it is none the import knows. */
export function imageFileType(bytes: Uint8Array): ImageFileType | null {
  const starts = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png'
  if (starts(0xff, 0xd8, 0xff)) return 'jpeg'
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'webp'
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) return 'gif'
  if (ascii(bytes, 0, 'BM') && bytes.length >= 18 && BMP_HEADERS.has(bytes[14])) return 'bmp'
  if (starts(0x49, 0x49, 0x2a, 0x00) || starts(0x4d, 0x4d, 0x00, 0x2a)) return 'tiff'
  if (ascii(bytes, 4, 'ftyp')) {
    // Major brand, minor version, then compatible brands to the end of the box.
    const size = ((bytes[0] << 24) >>> 0) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3]
    const brands: string[] = []
    for (let at = 8; at + 4 <= Math.min(bytes.length, size); at += at === 8 ? 8 : 4)
      brands.push(String.fromCharCode(...bytes.subarray(at, at + 4)))
    if (brands.some((brand) => brand === 'avif' || brand === 'avis')) return 'avif'
    if (brands.some((brand) => HEIC_BRANDS.includes(brand))) return 'heic'
    return null
  }
  // An SVG is text: an optional byte order mark, declaration, doctype and comments, then <svg.
  const text = head(bytes, SVG_HEAD_BYTES).replace(/^ï»¿/, '')
  if (/^\s*</.test(text) && /<svg[\s>]/i.test(text)) return 'svg'
  return null
}

/**
 * Whether a file of a converted format says it carries transparency: WebP's alpha flag, a GIF's
 * transparent color before its first frame, the alpha plane of an AVIF or HEIC; an SVG always.
 * BMP and JPEG never (a BMP's rare alpha channel is dropped).
 */
export function imageStatesAlpha(bytes: Uint8Array, type: ImageFileType): boolean {
  if (type === 'svg' || type === 'png') return true
  if (type === 'webp') {
    if (ascii(bytes, 12, 'VP8X')) return (bytes[20] & 0x10) !== 0
    // Lossless: signature byte, 14 bits of width, 14 of height, then the alpha bit.
    if (ascii(bytes, 12, 'VP8L')) return ((bytes[24] >> 4) & 1) === 1
    return false
  }
  if (type === 'gif') {
    // Header (6), screen descriptor (7), the global color table, then blocks.
    let at = 13 + (bytes[10] & 0x80 ? 3 * 2 ** ((bytes[10] & 7) + 1) : 0)
    while (at + 2 < bytes.length && bytes[at] === 0x21) {
      if (bytes[at + 1] === 0xf9) return (bytes[at + 3] & 1) === 1
      at += 2
      while (at < bytes.length && bytes[at] !== 0) at += bytes[at] + 1
      at += 1
    }
    return false
  }
  if (type === 'avif' || type === 'heic') {
    // The alpha plane is an auxiliary image named by this URN in the file's `meta` box.
    return head(bytes, 1 << 16).includes('auxiliary:alpha')
  }
  return false
}

/** CSS pixels per inch: the unit of an SVG length without one. */
const CSS_PX_PER_INCH = 96
const SVG_UNIT_PER_INCH: Readonly<Record<string, number>> = {
  '': CSS_PX_PER_INCH,
  px: CSS_PX_PER_INCH,
  pt: 72,
  pc: 6,
  in: 1,
  mm: MM_PER_INCH,
  cm: MM_PER_INCH / 10,
}
/** The size of an SVG that states none (the CSS default of a replaced element), CSS px. */
const SVG_DEFAULT_PX = { width: 300, height: 150 }

/**
 * The size an SVG states, mm: its root's `width` and `height` (px, pt, pc, in, mm, cm; a
 * percentage is no size), else its `viewBox` in CSS pixels, else 300 × 150 px.
 */
export function svgSizeMm(bytes: Uint8Array): { widthMm: number; heightMm: number } {
  const root = /<svg\b[^>]*>/i.exec(head(bytes, SVG_HEAD_BYTES))?.[0] ?? ''
  const attribute = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(root)?.[1]?.trim()
  const length = (text: string | undefined): number | null => {
    const match = text ? /^([0-9]*\.?[0-9]+(?:e[-+]?[0-9]+)?)\s*([a-z]*)$/i.exec(text) : null
    const perInch = match ? SVG_UNIT_PER_INCH[match[2].toLowerCase()] : undefined
    const value = match && perInch ? (Number(match[1]) / perInch) * MM_PER_INCH : 0
    return value > 0 && Number.isFinite(value) ? value : null
  }
  const box = attribute('viewBox')
    ?.split(/[\s,]+/)
    .map(Number)
  const boxPx =
    box?.length === 4 && box[2] > 0 && box[3] > 0
      ? { width: box[2], height: box[3] }
      : SVG_DEFAULT_PX
  const px = (value: number) => (value / CSS_PX_PER_INCH) * MM_PER_INCH
  const widthMm = length(attribute('width'))
  const heightMm = length(attribute('height'))
  // One side stated: the other follows the view box's shape.
  if (widthMm && heightMm) return { widthMm, heightMm }
  if (widthMm) return { widthMm, heightMm: (widthMm * boxPx.height) / boxPx.width }
  if (heightMm) return { widthMm: (heightMm * boxPx.width) / boxPx.height, heightMm }
  return { widthMm: px(boxPx.width), heightMm: px(boxPx.height) }
}
