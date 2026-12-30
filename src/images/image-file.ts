/**
 * Picture files for image markups and custom stamps: what a stored file is (PDF, PNG or JPEG, from
 * its first bytes), its pixel size (read from the PNG `IHDR` or the JPEG frame header, no decoding)
 * and the paper size it is placed at. A file from outside comes in through `importImageFile`
 * (`./import-image`), which also turns, converts and reduces it; storing the bytes is the caller's
 * (`PdfMarkupAssetPort`, the session's `putAsset`).
 */
import { PDF_IMAGE } from '../config/pdf-policy'
import type { PdfImageMediaType, PdfStampMediaType } from './file-name'

/** Pixels per inch an image is placed at when the file names none: CSS pixels. */
export const IMAGE_PLACEMENT_DPI = PDF_IMAGE.fallbackDpi
const MM_PER_INCH = 25.4

/** Stores a markup's file and returns its asset id (the session: `putAsset`). */
export interface PdfMarkupAssetPort {
  putAsset(bytes: Uint8Array, mime: string): Promise<{ id: string }>
}

/** The media type of a picture file from its first bytes, or null when not PDF, PNG or JPEG. */
export function pictureMediaType(bytes: Uint8Array): PdfStampMediaType | null {
  const starts = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte)
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf'
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  return null
}

const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1]
const u32 = (b: Uint8Array, at: number) =>
  ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]

/** JPEG start-of-frame markers that carry the image size (not DHT, JPG or DAC). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

/** The pixel size of a PNG or JPEG, or null when the header cannot be read. */
export function imagePixelSize(
  bytes: Uint8Array,
): { mediaType: PdfImageMediaType; pixelWidth: number; pixelHeight: number } | null {
  const type = pictureMediaType(bytes)
  if (type === 'image/png') {
    // Signature (8), chunk length (4), "IHDR" (4), width (4), height (4).
    if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null
    const pixelWidth = u32(bytes, 16)
    const pixelHeight = u32(bytes, 20)
    return pixelWidth > 0 && pixelHeight > 0
      ? { mediaType: 'image/png', pixelWidth, pixelHeight }
      : null
  }
  if (type === 'image/jpeg') {
    let at = 2
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return null
      const marker = bytes[at + 1]
      if (marker === 0xff) {
        at++
        continue
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        at += 2
        continue
      }
      if (marker === 0xd9 || marker === 0xda) return null
      const length = u16(bytes, at + 2)
      if (SOF.has(marker)) {
        if (at + 9 > bytes.length) return null
        const pixelHeight = u16(bytes, at + 5)
        const pixelWidth = u16(bytes, at + 7)
        return pixelWidth > 0 && pixelHeight > 0
          ? { mediaType: 'image/jpeg', pixelWidth, pixelHeight }
          : null
      }
      at += 2 + length
    }
  }
  return null
}

/** The paper size of an image of these pixels at `dpi`, mm. */
export function imageSizeMm(
  pixels: { pixelWidth: number; pixelHeight: number },
  dpi = IMAGE_PLACEMENT_DPI,
): { widthMm: number; heightMm: number } {
  return {
    widthMm: (pixels.pixelWidth / dpi) * MM_PER_INCH,
    heightMm: (pixels.pixelHeight / dpi) * MM_PER_INCH,
  }
}

/** What an Image tool run places: the stored file, its type and pixel size. */
export interface PdfImageInput {
  assetId: string
  mediaType: PdfImageMediaType
  pixelWidth: number
  pixelHeight: number
  /**
   * The paper size a click places it at, mm (`importImageFile`: the density the file states);
   * absent: its pixels at `IMAGE_PLACEMENT_DPI`.
   */
  sizeMm?: { widthMm: number; heightMm: number }
  /**
   * The base name of the file it came from (`imageFileBaseName`), saved on the markup; absent: not
   * known (a paste).
   */
  fileName?: string
}

/** The paper size a click places `image` at, mm (before fitting to the page). */
export const imageInputSizeMm = (image: PdfImageInput): { widthMm: number; heightMm: number } =>
  image.sizeMm ? { ...image.sizeMm } : imageSizeMm(image)
