/**
 * Custom stamps from files: a PDF (its first page, vector) or an image becomes a custom stamp. The
 * file is stored through the asset port and a Stamp tool run places it at its paper size: a PDF's
 * first page size, an image's as `importImageFile` reads it (the same formats, orientation, pixel
 * limit and density as an image markup). A custom stamp from a page region is a snapshot renamed
 * (`../snapshot`), so it needs nothing here.
 */
import { PDFDocument } from 'pdf-lib'
import { MM_PER_POINT } from '../../../units/paper'
import { type PdfMarkupAssetPort, pictureMediaType } from '../image/image-file'
import { imageReducedMessage, importImageFile, type PdfImageCodec } from '../image/import-image'
import type { StampToolSource } from './stamp-tool'

export const NOT_A_STAMP_MESSAGE = 'Choose a PDF or an image file for the stamp.'

/** The first page's size of a PDF, mm (its crop box, unrotated), or null when unreadable. */
export async function pdfFirstPageSizeMm(
  bytes: Uint8Array,
): Promise<{ widthMm: number; heightMm: number } | null> {
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    if (!pdf.getPageCount()) return null
    const { width, height } = pdf.getPage(0).getCropBox()
    return width > 0 && height > 0
      ? { widthMm: width * MM_PER_POINT, heightMm: height * MM_PER_POINT }
      : null
  } catch {
    return null
  }
}

/** The name a stamp file gives its stamp: the file name without its extension. */
export const stampNameOf = (fileName: string): string =>
  fileName.replace(/\.[^.]+$/, '').trim() || 'Custom stamp'

/**
 * A picked stamp file stored through `port`, ready for `pdfStampTool`; refused (a message) when
 * it is not a readable PDF or image. `notice`: the toast of an image made smaller at import.
 */
export async function storeStampFile(
  port: PdfMarkupAssetPort,
  bytes: Uint8Array,
  fileName: string,
  codec: PdfImageCodec,
): Promise<
  | { status: 'ok'; run: StampToolSource; notice: string | null }
  | { status: 'refused'; message: string }
> {
  const source = (assetId: string, mediaType: 'application/pdf' | 'image/png' | 'image/jpeg') =>
    ({ kind: 'custom', name: stampNameOf(fileName), assetId, mediaType }) as const
  if (pictureMediaType(bytes) === 'application/pdf') {
    const size = await pdfFirstPageSizeMm(bytes)
    if (!size) return { status: 'refused', message: NOT_A_STAMP_MESSAGE }
    const { id } = await port.putAsset(bytes, 'application/pdf')
    return {
      status: 'ok',
      run: { source: source(id, 'application/pdf'), naturalSizeMm: size },
      notice: null,
    }
  }
  const imported = await importImageFile(bytes, fileName, codec)
  if (imported.status === 'refused') return imported
  const { image } = imported
  const { id } = await port.putAsset(image.bytes, image.mediaType)
  return {
    status: 'ok',
    run: { source: source(id, image.mediaType), naturalSizeMm: image.sizeMm },
    notice: image.reducedFrom ? imageReducedMessage(fileName, image.reducedFrom, image) : null,
  }
}
