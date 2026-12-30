/**
 * One page large in the sheet picker's preview pane, for a caller's `renderPreview`: a title, an
 * optional note above, the page keeping its shape, the caller's `ghosts` over it and an optional
 * warning under it.
 *
 * The picture is a project sheet's stored picture (`usePicture`, as the Revision links dialog), far
 * larger than a thumbnail and cheap to read, or with `pictures` a plain PDF's page drawn at
 * `PREVIEW_EDGE_PX` by its reader. That draw is costly, so it starts only once the row has been
 * looked at for `PREVIEW_DRAW_DELAY_MS`, and arrowing on cancels it (`useThumbnail`). A page drawn
 * before shows at once.
 */
import { TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Point2 } from '../../geometry/vec2'
import { shownSizeMm } from '../../integrations/pdf/page-geometry'
import type { PdfDocument, PdfPage } from '../model/document'
import { thumbnailSource } from '../panel/pages-browser/page-items'
import { pagePaperColor } from '../appearance/tone'
import { usePreviewAppearance, useTonedPreview } from '../appearance/use-preview-tone'
import { useThumbnail } from '../panel/reader-data'
import { usePicture } from '../revisions/links/revision-link-pictures'
import type { SheetPickerEntry } from './model'
import {
  pagePointOnPicture,
  type PreviewPageFrame,
  sheetPickerPreviewTitle,
} from './preview-geometry'
import type { PagesPictureSource } from './sheet-picture'

/** The longer side of a plain PDF's page in the pane, px: its 404 px across on a sharp screen. */
const PREVIEW_EDGE_PX = 1024
/** How long a row is looked at before its page is drawn, ms. */
const PREVIEW_DRAW_DELAY_MS = 120

const NO_GHOSTS: readonly (readonly Point2[])[] = []

export interface SheetPickerPagePreviewProps {
  entry: Pick<SheetPickerEntry, 'documentId' | 'pageId' | 'number' | 'title'>
  noun: 'sheet' | 'page'
  /** The page's size and turn, while the picture does not say. */
  document: Pick<PdfDocument, 'pages'>
  /** A plain PDF's pages; absent: a sheet's stored picture. */
  pictures?: PagesPictureSource | null | undefined
  /** A line above the picture. */
  note?: string | undefined
  /** A warning under the picture. */
  warning?: string | undefined
  /** Rings of page mm drawn as dashed ghosts over the picture. */
  ghosts?: readonly (readonly Point2[])[]
}

/** The page's picture and ghosts in one drawing, so they share its shape in any pane. */
function PagePicture({
  frame,
  url,
  alt,
  message,
  ghosts,
}: {
  frame: PreviewPageFrame | null
  url: string | null | undefined
  alt: string
  message: string | null
  ghosts: readonly (readonly Point2[])[]
}) {
  const size = frame ? shownSizeMm(frame, frame.rotation) : null
  const look = usePreviewAppearance()
  const shownUrl = useTonedPreview(url ?? null)
  return (
    <div className="relative flex min-h-16 min-w-0 flex-col">
      {size && frame && (
        <svg
          viewBox={`0 0 ${size.widthMm} ${size.heightMm}`}
          preserveAspectRatio="xMidYMin meet"
          role="img"
          aria-label={alt}
          className="block min-h-0 w-full"
          // As tall as its shape up to what the pane leaves: the warning stays right under it.
          style={{ aspectRatio: `${size.widthMm} / ${size.heightMm}` }}
        >
          <rect
            width={size.widthMm}
            height={size.heightMm}
            fill={pagePaperColor(look)}
            stroke="var(--border)"
            vectorEffect="non-scaling-stroke"
          />
          {shownUrl && <image href={shownUrl} width={size.widthMm} height={size.heightMm} />}
          {ghosts.map((ring, index) => (
            <polygon
              // biome-ignore lint/suspicious/noArrayIndexKey: the copied markups, in their order.
              key={index}
              points={ring
                .map((point) => {
                  const at = pagePointOnPicture(frame, point)
                  return `${at.x * size.widthMm},${at.y * size.heightMm}`
                })
                .join(' ')}
              fill="rgb(249 115 22 / 0.35)"
              stroke="rgb(234 88 12)"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              data-paste-ghost
            />
          ))}
        </svg>
      )}
      {message && (
        <span className="absolute inset-0 flex items-center justify-center text-xs text-neutral-500">
          {message}
        </span>
      )}
    </div>
  )
}

const NO_PICTURE = 'No picture of this sheet yet'

function StoredPagePicture({
  entry,
  page,
  alt,
  ghosts,
}: {
  entry: SheetPickerPagePreviewProps['entry']
  page: PdfPage | null
  alt: string
  ghosts: readonly (readonly Point2[])[]
}) {
  const shown = usePicture(entry)
  return (
    <PagePicture
      // What the picture was drawn at, so the ghosts stay on it.
      frame={shown?.picture?.page ?? page}
      url={shown?.picture?.url}
      alt={alt}
      message={shown?.read && !shown.picture ? NO_PICTURE : null}
      ghosts={ghosts}
    />
  )
}

function DrawnPagePicture({
  source,
  page,
  alt,
  ghosts,
}: {
  source: PagesPictureSource
  page: PdfPage
  alt: string
  ghosts: readonly (readonly Point2[])[]
}) {
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(page.id), PREVIEW_DRAW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [page.id])
  const { reader, sourceIndex, fileKey } = thumbnailSource(source, page)
  const drawn = useThumbnail(
    reader,
    sourceIndex,
    page.rotation,
    source.presentation.layerVisibility,
    settled === page.id,
    PREVIEW_EDGE_PX,
    fileKey,
  )
  return (
    <PagePicture
      frame={page}
      url={drawn.url}
      alt={alt}
      message={drawn.failed ? NO_PICTURE : null}
      ghosts={ghosts}
    />
  )
}

export function SheetPickerPagePreview({
  entry,
  noun,
  document,
  pictures,
  note,
  warning,
  ghosts = NO_GHOSTS,
}: SheetPickerPagePreviewProps) {
  const page = document.pages.find((each) => each.id === entry.pageId) ?? null
  const title = sheetPickerPreviewTitle(entry, noun)
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1" data-sheet-picker-preview>
      <div className="min-w-0 shrink-0 text-xs">
        <div className="truncate font-medium">{title}</div>
        {note && <div className="truncate text-muted-foreground">{note}</div>}
      </div>
      {pictures && page ? (
        <DrawnPagePicture source={pictures} page={page} alt={title} ghosts={ghosts} />
      ) : (
        <StoredPagePicture entry={entry} page={page} alt={title} ghosts={ghosts} />
      )}
      {warning && (
        <p className="flex shrink-0 items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
          <TriangleAlert className="size-3 shrink-0" />
          {warning}
        </p>
      )}
    </div>
  )
}
