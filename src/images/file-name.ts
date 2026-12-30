/**
 * Image media types and the saved file name of an image: shared by the PDF app's image markups and
 * stamps and the builder's photo cameras (moved from `src/pdf/model/stamp.ts`, which re-exports
 * them).
 */

/** Media types of a stamp's asset: one-page PDF (vector) or a raster. */
export const PDF_STAMP_MEDIA_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const
export type PdfStampMediaType = (typeof PDF_STAMP_MEDIA_TYPES)[number]

/** Media types of an image markup. */
export const PDF_IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg'] as const
export type PdfImageMediaType = (typeof PDF_IMAGE_MEDIA_TYPES)[number]

/** The longest saved image file name (`PdfImageGeometry.fileName`), in characters. */
export const PDF_IMAGE_FILE_NAME_MAX = 255

/**
 * The saved file name of `name` (a file's name or a path): its base name, trimmed, without control
 * characters, cut to `PDF_IMAGE_FILE_NAME_MAX` characters; null when nothing is left.
 */
export function imageFileBaseName(name: string | null | undefined): string | null {
  if (!name) return null
  const segments = name.split(/[\\/]/)
  let base = (segments[segments.length - 1] ?? '').trim()
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed.
  base = base.replace(/[\u0000-\u001f\u007f/\\]/g, '')
  if (!base) return null
  return Array.from(base).slice(0, PDF_IMAGE_FILE_NAME_MAX).join('').trim() || null
}
