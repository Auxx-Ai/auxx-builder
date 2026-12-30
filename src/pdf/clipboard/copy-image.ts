/**
 * Copy as image: a selected image, or a stamp that shows a file (a custom stamp, a snapshot, a
 * signature that is a picture), written to the system clipboard as a PNG, as it is shown (an
 * image's crop and flips applied). A paste then places it as an image markup, here or in another
 * program.
 */
import { stampPicture } from '../model/stamp'
import type { PdfMarkup } from '../model/markup'

export const COPY_IMAGE_REASONS = Object.freeze({
  one: 'Select one image or picture stamp',
  blocked: 'The browser did not allow writing an image to the clipboard.',
  missing: 'The image’s file is missing.',
})

/** The asset a markup shows as a picture, or null (not a picture). */
export function copyableImageAsset(
  markup: PdfMarkup,
): { assetId: string; mediaType: 'application/pdf' | 'image/png' | 'image/jpeg' } | null {
  if (markup.kind === 'image')
    return { assetId: markup.geometry.assetId, mediaType: markup.geometry.mediaType }
  return markup.kind === 'stamp' ? stampPicture(markup.geometry.source) : null
}

/** Why Copy as image is not offered for the selected markups, or null. */
export function copyImageReason(markups: readonly PdfMarkup[]): string | null {
  return markups.length === 1 && copyableImageAsset(markups[0]) ? null : COPY_IMAGE_REASONS.one
}

/** The parts of `navigator.clipboard` Copy as image uses (tests pass a fake). */
export interface ImageClipboard {
  write?(items: ClipboardItem[]): Promise<void>
}

/** Writes a PNG to the system clipboard; false when the browser has no such writing or refuses. */
export async function writeImageToClipboard(
  png: Blob,
  clipboard: ImageClipboard | null = typeof navigator === 'undefined'
    ? null
    : (navigator.clipboard as ImageClipboard),
  item: (parts: Record<string, Blob>) => ClipboardItem = (parts) => new ClipboardItem(parts),
): Promise<boolean> {
  if (!clipboard?.write) return false
  try {
    await clipboard.write([item({ 'image/png': png })])
    return true
  } catch {
    return false
  }
}
