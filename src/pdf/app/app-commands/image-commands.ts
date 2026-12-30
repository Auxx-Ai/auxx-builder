/**
 * Copy as image and the image page size dialog's answer, out of `pdf-app.tsx`. The root builds them
 * once per render with that render's values.
 */
import { toast } from '../../../ui/components/sonner'
import type { PdfImageCodec } from '../../../images/import-image'
import type { NewFileLocation, Platform } from '../../../platform/platform'
import {
  COPY_IMAGE_REASONS,
  copyableImageAsset,
  writeImageToClipboard,
} from '../../clipboard/copy-image'
import { renderImageEdit } from '../../export'
import { pdfCommandRefusal } from '../../inspector'
import { imageKeptPixels } from '../../markups/geometry/image'
import { pdfCanvas } from '../../markups/render/markup-pictures'
import type { PdfMarkup } from '../../model/markup'
import type { PdfFileCommandHost } from '../../session/file-commands'
import { createImagesPdf } from '../../session/image-pdf'
import { type ImagePagesOptions, imagesPdfTitle } from '../../session/image-pages'
import type { PdfSession } from '../../session/pdf-session'
import { type ImportedImage, imageReducedMessage, importImageFile } from '../../tools/image'
import { imageBitmapSize } from '../pdf-app-support/files'

/** The image files the page size dialog asks about, and where their pages go. */
export interface ImagePagesRequest {
  files: readonly File[]
  target:
    | { kind: 'open' }
    | {
        kind: 'insert'
        documentId: string
        index: number
        done(ids: string[] | null): void
      }
}

export interface ImageCommandsDeps {
  session: PdfSession | null
  selectedMarkupList: () => PdfMarkup[]
  imagePages: ImagePagesRequest | null
  setImagePages: (request: ImagePagesRequest | null) => void
  imageCodec: PdfImageCodec
  noTemplateOnce: boolean
  host: () => PdfFileCommandHost | null
  documentFiles: Platform['documentFiles']
}

export function createImageCommands(deps: ImageCommandsDeps) {
  const {
    session,
    selectedMarkupList,
    imagePages,
    setImagePages,
    imageCodec,
    noTemplateOnce,
    host,
    documentFiles,
  } = deps
  /** Copy as image: the selected image or picture stamp, as it is shown, as a PNG. */
  const copySelectionAsImage = async () => {
    const [markup] = selectedMarkupList()
    const asset = markup && copyableImageAsset(markup)
    if (!session || !asset || selectedMarkupList().length !== 1)
      return void toast.error(COPY_IMAGE_REASONS.one)
    const bytes = await session.assetBytes(asset.assetId)
    if (!bytes) return void toast.error(COPY_IMAGE_REASONS.missing)
    try {
      let png: Blob
      if (asset.mediaType === 'application/pdf') {
        const canvas = await pdfCanvas(bytes, '#ffffff')
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/png'),
        )
        if (!blob) throw new Error('The stamp could not be drawn.')
        png = blob
      } else {
        const geometry =
          markup.kind === 'image' ? markup.geometry : await imageBitmapSize(bytes, asset.mediaType)
        const edit = {
          rect: imageKeptPixels(geometry),
          flipX: markup.kind === 'image' && !!markup.geometry.flipX,
          flipY: markup.kind === 'image' && !!markup.geometry.flipY,
        }
        const data = await renderImageEdit(bytes, asset.mediaType, edit, 'image/png')
        png = new Blob([data.slice()], { type: 'image/png' })
      }
      if (await writeImageToClipboard(png)) toast.success('Copied as an image.')
      else toast.error(COPY_IMAGE_REASONS.blocked)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }
  /** The page size dialog's answer: the images are read, written as a PDF and opened or inserted. */
  const confirmImagePages = async (
    options: ImagePagesOptions,
    location: NewFileLocation | null,
  ): Promise<string | null> => {
    const request = imagePages
    if (!session || !request) return 'The PDF app is not ready yet.'
    try {
      const pages: ImportedImage[] = []
      for (const file of request.files) {
        const read = await importImageFile(
          new Uint8Array(await file.arrayBuffer()),
          file.name,
          imageCodec,
        )
        if (read.status === 'refused') toast.error(read.message)
        else {
          if (read.image.reducedFrom)
            toast.info(imageReducedMessage(file.name, read.image.reducedFrom, read.image))
          pages.push(read.image)
        }
      }
      if (!pages.length) return 'None of the files could be read as an image.'
      const title = imagesPdfTitle(request.files[0]?.name)
      const bytes = await createImagesPdf(pages, options, title)
      if (request.target.kind === 'open') {
        const result = await session.openFile(`${title}.pdf`, bytes, {
          newPdfTemplate: !noTemplateOnce,
        })
        if (result.status !== 'opened') return result.message
        host()?.showDocument(result.documentId)
        // Desktop: its `.pdf` is written in the Save in folder now.
        if (location) await documentFiles?.createFile(result.documentId, location)
      } else {
        const result = await session.addPages(request.target.documentId, {
          additions: pages.map((_, sourceIndex) => ({
            kind: 'copy' as const,
            from: bytes,
            sourceIndex,
          })),
          labels: pages.map(() => null),
          index: request.target.index,
        })
        if (result.status !== 'committed' || !result.pageIds)
          return pdfCommandRefusal(result) ?? 'The pages could not be inserted.'
        request.target.done(result.pageIds)
      }
      setImagePages(null)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  return { copySelectionAsImage, confirmImagePages }
}
