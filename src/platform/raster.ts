/**
 * Images made from imported files (desktop app and build targets plan, D7): what an import asks
 * for (`RasterEncoding`) and gets back (`EncodedRaster`) from `ImportHost.encodeImage` and
 * `PdfPages.encodePage`, whether the work runs in a Web Worker or on the main thread. Pure types
 * and arithmetic, importable from anywhere.
 */

/** A size in whole pixels. */
export interface RasterSize {
  widthPx: number
  heightPx: number
}

/**
 * How a picture is stored: scaled down to `maxSidePx` on its longest side (never up), then encoded
 * as `mime`; a PNG larger than `jpegAboveBytes` is encoded again as JPEG.
 */
export interface RasterEncoding {
  maxSidePx: number
  mime: 'image/png' | 'image/jpeg'
  /** A PNG above this many bytes is stored as JPEG instead; absent: always the first format. */
  jpegAboveBytes?: number
  /** JPEG quality, 0 to 1. */
  jpegQuality: number
}

/** The stored image: its bytes, format and pixel size, and the decoded source's pixel size. */
export interface EncodedRaster extends RasterSize {
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  sourceWidthPx: number
  sourceHeightPx: number
}

/** The error name of a file the browser cannot decode as an image (`ImportHost.encodeImage`). */
export const RASTER_DECODE_ERROR = 'RasterDecodeError'

/** The message of an image that cannot be encoded (a canvas too large for the browser's memory). */
export const RASTER_ENCODE_REASON = 'The image could not be stored.'

/**
 * `source` scaled down so its longest side is at most `maxSidePx`, each side rounded and kept
 * between 1 and `maxSidePx` pixels. A smaller picture keeps its size.
 */
export function rasterPixelSize(source: RasterSize, maxSidePx: number): RasterSize {
  const longest = Math.max(source.widthPx, source.heightPx)
  const factor = longest > maxSidePx ? maxSidePx / longest : 1
  const side = (px: number) => Math.min(maxSidePx, Math.max(1, Math.round(px * factor)))
  return { widthPx: side(source.widthPx), heightPx: side(source.heightPx) }
}
