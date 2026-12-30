/**
 * One picture asset through its color mode: a one-page PDF keeps its vectors (`./pdf`), a PNG or
 * JPEG becomes a PNG with an alpha channel (`./pixels`). Knows nothing of stamps or snapshots; the
 * caller caches the result under `processedAssetKey`.
 */
import { PDF_SNAPSHOT } from '../../config/pdf-policy'
import { isIdentityColors, normalizePictureColors, type PdfPictureColors } from './colors'
import { type PdfImageRasterizer, processPdf } from './pdf'
import { encodePng, mapPixels, type RgbaPixels } from './pixels'

/** An asset's bytes and media type. */
export interface PictureAsset {
  bytes: Uint8Array
  mediaType: string
}

export interface ProcessPictureOptions {
  /** Decodes a PNG or JPEG to pixels; the browser's canvas in the app (`decodeBrowserPixels`). */
  decodePixels: (bytes: Uint8Array, mediaType: 'image/png' | 'image/jpeg') => Promise<RgbaPixels>
  /**
   * Draws a PDF's image that `decodePixels` and the samples reader cannot (JPEG 2000, JBIG2, CCITT,
   * a `/Mask`); PDFium in a worker in the app (`rasterizeBrowserImage`). Without it such an image
   * is kept as it is.
   */
  rasterizeImage?: PdfImageRasterizer
  whiteTolerance?: number
  backgroundShare?: number
}

/** The media types `processPictureAsset` takes. */
export const PROCESSABLE_MEDIA_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const

export const isProcessableMediaType = (mediaType: string): boolean =>
  (PROCESSABLE_MEDIA_TYPES as readonly string[]).includes(mediaType)

/**
 * `asset` through `colors`: a PDF as a PDF, a PNG or JPEG as a PNG. An asset `colors` leaves as it
 * is comes back unchanged (the same object). Rejects for another media type or bytes that cannot
 * be read.
 */
export async function processPictureAsset(
  asset: PictureAsset,
  input: PdfPictureColors,
  options: ProcessPictureOptions,
): Promise<PictureAsset> {
  const colors = normalizePictureColors(input)
  if (isIdentityColors(colors)) return asset
  const whiteTolerance = options.whiteTolerance ?? PDF_SNAPSHOT.whiteTolerance
  const mediaType = asset.mediaType.toLowerCase()
  if (mediaType === 'application/pdf') {
    const bytes = await processPdf(asset.bytes, colors, {
      whiteTolerance,
      backgroundShare: options.backgroundShare ?? PDF_SNAPSHOT.backgroundFillShare,
      decodeJpeg: (jpeg) => options.decodePixels(jpeg, 'image/jpeg'),
      ...(options.rasterizeImage ? { rasterizeImage: options.rasterizeImage } : {}),
    })
    return { bytes, mediaType: 'application/pdf' }
  }
  if (mediaType === 'image/png' || mediaType === 'image/jpeg') {
    const pixels = await options.decodePixels(asset.bytes, mediaType)
    return { bytes: encodePng(mapPixels(pixels, colors, whiteTolerance)), mediaType: 'image/png' }
  }
  throw new Error(`A ${asset.mediaType} picture cannot be processed.`)
}
