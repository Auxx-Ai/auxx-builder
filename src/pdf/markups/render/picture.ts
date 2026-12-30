/**
 * Which markups draw a picture: a custom stamp, a snapshot, a signature that is a picture and an
 * image draw their file as a textured quad over their box (`markup-pictures.tsx`); the batch
 * drawing gives that quad its place in the draw order (`BatchItemWriter.picture`).
 */
import { isIdentityColors, type PdfPictureColors } from '../../color-processing/colors'
import type { PdfMarkup } from '../../model/markup'
import { stampPicture, stampTakesColors } from '../../model/stamp'

/** The asset and media type a markup draws as a picture, or null (not a picture). */
export function markupPicture(markup: PdfMarkup): { assetId: string; mediaType: string } | null {
  if (markup.kind === 'image')
    return { assetId: markup.geometry.assetId, mediaType: markup.geometry.mediaType }
  return markup.kind === 'stamp' ? stampPicture(markup.geometry.source) : null
}

/**
 * The color mode a markup's picture is drawn through, or null when it is drawn as stored: snapshots
 * only, and none that changes nothing.
 */
export function markupPictureColors(markup: PdfMarkup): PdfPictureColors | null {
  if (markup.kind !== 'stamp' || !stampTakesColors(markup.geometry.source)) return null
  const colors = markup.geometry.colors
  return colors && !isIdentityColors(colors) ? colors : null
}
