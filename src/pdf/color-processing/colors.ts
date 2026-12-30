/**
 * Color modes of a picture: the saved `PdfPictureColors` and the pure mapping of one color through
 * it, shared by the content-stream rewrite (`./content-stream`) and the pixel mapping (`./pixels`).
 * Channels are numbers from 0 to 255, not rounded, so a vector color keeps its precision.
 */
import { PDF_SNAPSHOT } from '../../config/pdf-policy'

export const PDF_PICTURE_COLOR_MODES = [
  'none',
  'grayscale',
  'black-and-white',
  'colorize',
  'modify',
] as const
export type PdfPictureColorMode = (typeof PDF_PICTURE_COLOR_MODES)[number]

/** One Modify Colors row: `from` (#rrggbb) within `tolerance` becomes `to`; `null` is No Color. */
export interface PdfPictureColorRow {
  from: string
  to: string | null
  /** The largest difference of one channel that still matches `from`, 0 to 255. */
  tolerance: number
}

/** A picture's color mode, kept on the markup; the asset itself is never changed. */
export interface PdfPictureColors {
  mode: PdfPictureColorMode
  /** Black & White: 0 to 1; a color at least this light becomes white, else black. */
  threshold?: number
  /** Colorize: #rrggbb; black becomes this color, white stays white. */
  color?: string
  /** Modify Colors: the first matching row applies. */
  rows?: PdfPictureColorRow[]
  /** White (background white on a vector page, every near-white pixel) becomes transparent. */
  whiteTransparent: boolean
}

/** The colors of a new snapshot (owner answer Q8). */
export const DEFAULT_PICTURE_COLORS: PdfPictureColors = Object.freeze({
  mode: 'none',
  whiteTransparent: PDF_SNAPSHOT.whiteTransparentByDefault,
}) as PdfPictureColors

export const DEFAULT_BLACK_AND_WHITE_THRESHOLD = 0.5
export const DEFAULT_COLORIZE_COLOR = '#ff0000'

/** An RGB color, each channel 0 to 255. */
export type Rgb = [number, number, number]

/** `#rrggbb` (or `#rgb`) as channels; null when it is not one. */
export function parseHexColor(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const digits =
    match[1].length === 3
      ? match[1]
          .split('')
          .map((d) => d + d)
          .join('')
      : match[1]
  return [0, 2, 4].map((i) => Number.parseInt(digits.slice(i, i + 2), 16)) as Rgb
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Luma (Rec. 601), 0 to 255. */
export const luminance = (r: number, g: number, b: number): number =>
  0.299 * r + 0.587 * g + 0.114 * b

/** Whether every channel is within `tolerance` of 255. */
export const isWhite = (
  r: number,
  g: number,
  b: number,
  tolerance: number = PDF_SNAPSHOT.whiteTolerance,
): boolean => Math.min(r, g, b) >= 255 - tolerance

/**
 * The colors with absent or out-of-range values filled in and only the current mode's fields
 * kept: equal results map alike, which makes it the cache key's input.
 */
export function normalizePictureColors(colors: PdfPictureColors): PdfPictureColors {
  const whiteTransparent = colors.whiteTransparent === true
  switch (colors.mode) {
    case 'grayscale':
      return { mode: 'grayscale', whiteTransparent }
    case 'black-and-white': {
      const t = colors.threshold
      return {
        mode: 'black-and-white',
        threshold:
          typeof t === 'number' && Number.isFinite(t)
            ? clamp01(t)
            : DEFAULT_BLACK_AND_WHITE_THRESHOLD,
        whiteTransparent,
      }
    }
    case 'colorize': {
      const rgb = parseHexColor(colors.color ?? '') ?? parseHexColor(DEFAULT_COLORIZE_COLOR)!
      return { mode: 'colorize', color: toHexColor(rgb), whiteTransparent }
    }
    case 'modify': {
      const rows: PdfPictureColorRow[] = []
      for (const row of colors.rows ?? []) {
        const from = parseHexColor(row.from)
        if (!from) continue
        const to = row.to === null ? null : parseHexColor(row.to)
        if (row.to !== null && !to) continue
        const tolerance = Number.isFinite(row.tolerance) ? clamp255(row.tolerance) : 0
        rows.push({ from: toHexColor(from), to: to && toHexColor(to), tolerance })
      }
      return { mode: 'modify', rows, whiteTransparent }
    }
    default:
      return { mode: 'none', whiteTransparent }
  }
}

/** `#rrggbb` of rounded channels. */
export function toHexColor([r, g, b]: Rgb): string {
  const hex = (v: number) => Math.round(clamp255(v)).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** Whether `colors` changes nothing: no color mapped and white kept. */
export function isIdentityColors(colors: PdfPictureColors): boolean {
  const normalized = normalizePictureColors(colors)
  return !mapsColors(normalized) && !normalized.whiteTransparent
}

/** Whether `colors` maps any color (`whiteTransparent` aside). */
export const mapsColors = (colors: PdfPictureColors): boolean =>
  colors.mode !== 'none' && !(colors.mode === 'modify' && !colors.rows?.length)

/**
 * One color through a mode, prepared once (`colorMapper`) and applied to many colors. Writes the
 * result into `out` and returns true, or returns false when the color becomes No Color (Modify
 * Colors with an empty target). `whiteTransparent` is not applied here: the vector and raster
 * paths treat white differently.
 */
export type ColorMap = (r: number, g: number, b: number, out: Rgb) => boolean

export function colorMapper(input: PdfPictureColors): ColorMap {
  const colors = normalizePictureColors(input)
  switch (colors.mode) {
    case 'grayscale':
      return (r, g, b, out) => {
        const l = luminance(r, g, b)
        out[0] = l
        out[1] = l
        out[2] = l
        return true
      }
    case 'black-and-white': {
      const threshold = (colors.threshold ?? DEFAULT_BLACK_AND_WHITE_THRESHOLD) * 255
      return (r, g, b, out) => {
        const v = luminance(r, g, b) >= threshold ? 255 : 0
        out[0] = v
        out[1] = v
        out[2] = v
        return true
      }
    }
    case 'colorize': {
      const [cr, cg, cb] = parseHexColor(colors.color ?? DEFAULT_COLORIZE_COLOR)!
      return (r, g, b, out) => {
        const t = luminance(r, g, b) / 255
        out[0] = cr + (255 - cr) * t
        out[1] = cg + (255 - cg) * t
        out[2] = cb + (255 - cb) * t
        return true
      }
    }
    case 'modify': {
      const rows = (colors.rows ?? []).map((row) => ({
        from: parseHexColor(row.from)!,
        to: row.to === null ? null : parseHexColor(row.to)!,
        tolerance: row.tolerance,
      }))
      return (r, g, b, out) => {
        for (const row of rows) {
          const [fr, fg, fb] = row.from
          const distance = Math.max(Math.abs(r - fr), Math.abs(g - fg), Math.abs(b - fb))
          if (distance > row.tolerance + 1e-9) continue
          if (!row.to) return false
          out[0] = row.to[0]
          out[1] = row.to[1]
          out[2] = row.to[2]
          return true
        }
        out[0] = r
        out[1] = g
        out[2] = b
        return true
      }
    }
    default:
      return (r, g, b, out) => {
        out[0] = r
        out[1] = g
        out[2] = b
        return true
      }
  }
}

/** Gray (0 black to 1 white) as channels 0 to 255. */
export const grayToRgb = (gray: number): Rgb => {
  const v = clamp01(gray) * 255
  return [v, v, v]
}

/** RGB components 0 to 1 as channels 0 to 255. */
export const rgb01ToRgb = (r: number, g: number, b: number): Rgb => [
  clamp01(r) * 255,
  clamp01(g) * 255,
  clamp01(b) * 255,
]

/** CMYK components 0 to 1 as channels 0 to 255 (the naive conversion, no profile). */
export const cmykToRgb = (c: number, m: number, y: number, k: number): Rgb => {
  const black = 1 - clamp01(k)
  return [
    (1 - clamp01(c)) * black * 255,
    (1 - clamp01(m)) * black * 255,
    (1 - clamp01(y)) * black * 255,
  ]
}

/** A stable JSON of the normalized colors (keys in a fixed order). */
export function pictureColorsSignature(colors: PdfPictureColors): string {
  const c = normalizePictureColors(colors)
  return JSON.stringify([
    c.mode,
    c.whiteTransparent,
    c.threshold ?? null,
    c.color ?? null,
    (c.rows ?? []).map((row) => [row.from, row.to, row.tolerance]),
    PDF_SNAPSHOT.whiteTolerance,
    PDF_SNAPSHOT.backgroundFillShare,
  ])
}

/** Raised whenever the processing changes what it writes, so older cached results are not used. */
export const PROCESSING_VERSION = 1

/**
 * The asset-store key of `assetId` processed with `colors`: SHA-256 hex of both, so equal inputs
 * find the same processed asset.
 */
export async function processedAssetKey(
  assetId: string,
  colors: PdfPictureColors,
): Promise<string> {
  const text = `pdf-picture-colors/${PROCESSING_VERSION}\n${assetId}\n${pictureColorsSignature(colors)}`
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
