/**
 * The sheet picker's thumbnails, drawn only once in view (both pictures watch their box). A picture
 * comes through `renderPicture(entry, box)`:
 *
 * - `renderStoredSheetPicture`, the default: a sheet file's stored picture (`Thumbnail` of the
 *   Revision links dialog), which needs no reader or open file, so every sheet of a project draws.
 * - `pagesSheetPictures(source)`: what the pages browser reads (`PdfPagesSource`), for a plain PDF's
 *   pages or a pages tab: a page in the tab's view through `PageThumbnail` (its reader, or the sheet
 *   file's stored picture), any other through the stored picture. No markups are painted: the picker
 *   tells sheets apart, and an image needs no canvas.
 */
import type { ReactNode } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { usePreviewPaper } from '../appearance/use-preview-tone'
import type { PdfPagesSource } from '../app/ports'
import type { PdfPage } from '../model/document'
import { PageThumbnail } from '../panel/page-thumbnail'
import { thumbnailSource } from '../panel/pages-browser/page-items'
import { thumbnailEdgeFor } from '../panel/reader-data'
import { Thumbnail } from '../revisions/links/revision-link-pictures'
import type { SheetPickerEntry } from './model'

/** The picture's box, CSS px. */
export interface SheetPickerPictureBox {
  widthPx: number
  heightPx: number
}

export type RenderSheetPicture = (entry: SheetPickerEntry, box: SheetPickerPictureBox) => ReactNode

/** Never called: the picker's thumbnails paint no markups. */
const NO_MARKUP_DRAWING = () => {}

const boxStyle = (box: SheetPickerPictureBox) => ({ width: box.widthPx, height: box.heightPx })

export const renderStoredSheetPicture: RenderSheetPicture = (entry, box) => (
  <span className="block shrink-0" style={boxStyle(box)}>
    <Thumbnail side={entry} className="size-full" />
  </span>
)

function PagePicture({
  source,
  page,
  box,
}: {
  source: PagesPictureSource
  page: PdfPage
  box: SheetPickerPictureBox
}) {
  const pixelRatio = useTileWindow().window.devicePixelRatio || 1
  const paper = usePreviewPaper()
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-xs border border-border bg-white"
      style={{ ...paper, ...boxStyle(box) }}
    >
      <PageThumbnail
        {...thumbnailSource(source, page)}
        layerVisibility={source.presentation.layerVisibility}
        page={page}
        markups={undefined}
        drawMarkup={NO_MARKUP_DRAWING}
        current={false}
        variant="fit"
        staticImage
        edgePx={thumbnailEdgeFor(box.widthPx, pixelRatio)}
        className="size-full"
      />
    </span>
  )
}

export type PagesPictureSource = Pick<PdfPagesSource, 'document' | 'reader' | 'contentOf'> & {
  presentation: Pick<PdfPagesSource['presentation'], 'layerVisibility'>
}

/** The pictures of a pages tab or a plain PDF (see the file comment); memoize per source. */
export function pagesSheetPictures(source: PagesPictureSource): RenderSheetPicture {
  const pages = new Map(source.document.pages.map((page) => [page.id, page]))
  return (entry, box) => {
    const page = pages.get(entry.pageId)
    return page ? (
      <PagePicture source={source} page={page} box={box} />
    ) : (
      renderStoredSheetPicture(entry, box)
    )
  }
}
