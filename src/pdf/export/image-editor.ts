/**
 * Pictures changed for the exported file only: the kept part of a cropped image (owner answer Q7:
 * the cropped-away pixels are not written, since a crop often hides something), a flip, and an
 * image written smaller than it is stored. The document keeps its stored file. Without pdf-lib: the
 * app passes `browserExportImageEditor()` in the export options.
 */
import type { PdfImageMediaType } from '../model/stamp'

/** What to make of a stored picture. */
export interface ExportImageEdit {
  /** The part to keep, whole pixels from the picture's top left. */
  rect: { x: number; y: number; width: number; height: number }
  flipX: boolean
  flipY: boolean
  /** The pixel size to write; absent: the part's own. */
  size?: { width: number; height: number }
}

/** Decodes, cuts, mirrors, scales and encodes a picture in its own media type. */
export interface PdfExportImageEditor {
  edit(bytes: Uint8Array, mediaType: PdfImageMediaType, edit: ExportImageEdit): Promise<Uint8Array>
}

/** Quality of a JPEG encoded again for an export, 0 to 1. */
export const EXPORT_JPEG_QUALITY = 0.92

/** The pixel size an edit writes. */
export const editedSize = (edit: ExportImageEdit): { width: number; height: number } =>
  edit.size ?? { width: edit.rect.width, height: edit.rect.height }

/**
 * A stored picture cut, mirrored and scaled as `edit` says and encoded as `output` (its own media
 * type; Copy as image asks for a PNG), in the browser: an `ImageBitmap` drawn on a canvas (an
 * `OffscreenCanvas` where there is one).
 */
export async function renderImageEdit(
  bytes: Uint8Array,
  mediaType: PdfImageMediaType,
  edit: ExportImageEdit,
  output: PdfImageMediaType = mediaType,
): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mediaType }))
  try {
    const { width, height } = editedSize(edit)
    const offscreen = typeof OffscreenCanvas === 'function'
    const canvas = offscreen
      ? new OffscreenCanvas(width, height)
      : Object.assign(globalThis.document.createElement('canvas'), { width, height })
    const context = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null
    if (!context) throw new Error('The image could not be drawn.')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.translate(edit.flipX ? width : 0, edit.flipY ? height : 0)
    context.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1)
    const { rect } = edit
    context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height)
    const quality = output === 'image/jpeg' ? EXPORT_JPEG_QUALITY : undefined
    const blob = offscreen
      ? await (canvas as OffscreenCanvas).convertToBlob({ type: output, quality })
      : await new Promise<Blob | null>((resolve) =>
          (canvas as HTMLCanvasElement).toBlob(resolve, output, quality),
        )
    if (!blob || blob.type !== output) throw new Error('The image could not be encoded.')
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    bitmap.close()
  }
}

/** The browser's editor: `renderImageEdit` in the picture's own media type. */
export function browserExportImageEditor(): PdfExportImageEditor {
  return { edit: (bytes, mediaType, edit) => renderImageEdit(bytes, mediaType, edit) }
}
