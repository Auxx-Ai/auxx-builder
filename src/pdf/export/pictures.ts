/**
 * The files stamps and images draw on export: a stamp's or image's asset (SHA-256 hex in the asset
 * store) embedded once per exported file, a one-page PDF as a form of its first page and a PNG or
 * JPEG as an image XObject. A standard stamp and a signature of vector art have no file (drawn by
 * us); a missing or unreadable file leaves the markup drawn as its box, as on screen.
 *
 * An image markup that is cropped or flipped, or drawn smaller than the export's "Reduce images
 * above … ppi" allows, is written as an edited picture: the kept part only, mirrored, at the
 * reduced size (`image-editor.ts`; owner answer Q7: the cropped-away pixels are not in the exported
 * file). Without an editor, or when it fails, the whole stored picture is embedded and the
 * appearance clips and mirrors it (`ExportPicture.shown`).
 *
 * A snapshot with a color mode embeds its processed picture, the bytes the screen draws
 * (`processedPicture`), as Revu's Change Colors writes its result; our `colors` travels in
 * `/AuxxData`, so our import restores the original and the mode.
 */
import type { PDFDocument } from 'pdf-lib'
import { processedPicture } from '../color-processing/cache'
import { pictureColorsSignature } from '../color-processing/colors'
import { imageKeptPixels } from '../markups/geometry/image'
import { markupPictureColors } from '../markups/render/picture'
import type { PdfMarkup } from '../model/markup'
import { type PdfImageGeometry, stampPicture } from '../model/stamp'
import type { ExportPicture } from './appearance'
import type { ExportImageEdit, PdfExportImageEditor } from './image-editor'

/** Reads an asset's bytes (the session's `assetBytes`); null when it is missing. */
export type ExportAssetBytes = (assetId: string) => Promise<Uint8Array | null>

/** How the pictures of image markups are written (`PdfMarkupExportOptions`). */
export interface ExportPictureOptions {
  editor?: PdfExportImageEditor
  /** Images drawn at more pixels per inch than this are written smaller; absent: as stored. */
  reduceAbovePpi?: number
}

const MM_PER_INCH = 25.4

/**
 * The asset and media type a stamp or image draws, or null (a standard stamp, a signature of vector
 * art, other kinds).
 */
export function markupPictureAsset(
  markup: PdfMarkup,
): { assetId: string; mediaType: 'application/pdf' | 'image/png' | 'image/jpeg' } | null {
  if (markup.kind === 'image')
    return { assetId: markup.geometry.assetId, mediaType: markup.geometry.mediaType }
  return markup.kind === 'stamp' ? stampPicture(markup.geometry.source) : null
}

/**
 * What Export makes of an image markup's stored picture, or null when it is written as stored: the
 * kept part, the flips, and the size when `reduceAbovePpi` asks for fewer pixels than the part has.
 */
export function exportImageEdit(
  geometry: PdfImageGeometry,
  reduceAbovePpi?: number,
): ExportImageEdit | null {
  const rect = imageKeptPixels(geometry)
  let size: ExportImageEdit['size']
  if (reduceAbovePpi !== undefined && reduceAbovePpi > 0) {
    const side = (mm: number, pixels: number) =>
      Math.min(pixels, Math.max(1, Math.ceil((mm / MM_PER_INCH) * reduceAbovePpi)))
    const width = side(geometry.box.widthMm, rect.width)
    const height = side(geometry.box.heightMm, rect.height)
    if (width < rect.width || height < rect.height) size = { width, height }
  }
  const flipX = !!geometry.flipX
  const flipY = !!geometry.flipY
  if (!geometry.crop && !flipX && !flipY && !size) return null
  return { rect, flipX, flipY, ...(size ? { size } : {}) }
}

/** Embeds the bytes as a picture; null when they cannot be read as their media type. */
async function embedPicture(
  doc: PDFDocument,
  bytes: Uint8Array,
  mediaType: 'application/pdf' | 'image/png' | 'image/jpeg',
): Promise<ExportPicture | null> {
  try {
    if (mediaType === 'application/pdf') {
      const [page] = await doc.embedPdf(bytes, [0])
      return { ref: page.ref, width: page.width, height: page.height, image: false }
    }
    const image = mediaType === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes)
    return { ref: image.ref, width: 1, height: 1, image: true }
  } catch {
    return null
  }
}

/**
 * The picture of a markup for `doc`, each asset (and each edit of it) embedded once. Without
 * `assetBytes` every markup is drawn as its box.
 */
export function exportPictures(
  doc: PDFDocument,
  assetBytes: ExportAssetBytes | undefined,
  options: ExportPictureOptions = {},
): (markup: PdfMarkup) => Promise<ExportPicture | null> {
  const embedded = new Map<string, Promise<ExportPicture | null>>()
  const stored = (asset: NonNullable<ReturnType<typeof markupPictureAsset>>) => {
    const key = `${asset.mediaType}|${asset.assetId}`
    let picture = embedded.get(key)
    if (!picture) {
      picture = (assetBytes as ExportAssetBytes)(asset.assetId)
        .catch(() => null)
        .then((bytes) => (bytes ? embedPicture(doc, bytes, asset.mediaType) : null))
      embedded.set(key, picture)
    }
    return picture
  }
  return async (markup) => {
    const asset = markupPictureAsset(markup)
    if (!asset || !assetBytes) return null
    const colors = markupPictureColors(markup)
    if (colors) {
      const key = `${asset.mediaType}|${asset.assetId}|${pictureColorsSignature(colors)}`
      let picture = embedded.get(key)
      if (!picture) {
        picture = processedPicture({ ...asset, colors, bytesOf: assetBytes })
          .then((processed) =>
            processed
              ? embedPicture(doc, processed.bytes, processed.mediaType as typeof asset.mediaType)
              : null,
          )
          .catch(() => null)
        embedded.set(key, picture)
      }
      return picture
    }
    const edit =
      markup.kind === 'image' ? exportImageEdit(markup.geometry, options.reduceAbovePpi) : null
    if (!edit || markup.kind !== 'image') return stored(asset)
    const { editor } = options
    const mediaType = markup.geometry.mediaType
    if (editor) {
      const key = `${asset.mediaType}|${asset.assetId}|${JSON.stringify(edit)}`
      let picture = embedded.get(key)
      if (!picture) {
        picture = assetBytes(asset.assetId)
          .then((bytes) => (bytes ? editor.edit(bytes, mediaType, edit) : null))
          .then((bytes) => (bytes ? embedPicture(doc, bytes, mediaType) : null))
          .catch(() => null)
        embedded.set(key, picture)
      }
      const edited = await picture
      if (edited) return edited
    }
    // No editor, or it failed: the whole picture, clipped and mirrored by the appearance.
    const whole = await stored(asset)
    const { crop, flipX, flipY } = markup.geometry
    return whole && (crop || flipX || flipY)
      ? {
          ...whole,
          shown: {
            ...(crop ? { crop } : {}),
            ...(flipX ? { flipX } : {}),
            ...(flipY ? { flipY } : {}),
          },
        }
      : whole
  }
}
