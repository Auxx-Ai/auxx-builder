/**
 * The cards of the ghost that follows the pointer while pages are dragged in the Pages section: a
 * page's thumbnail as its row shows it, or its icon and label with thumbnails off.
 */
import { FileText } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { ownerDocument } from '../../app-windows/owner'
import { usePreviewPaper } from '../appearance/use-preview-tone'
import { cn } from '../../ui/lib/utils'

/**
 * One page's card. The thumbnail is copied from a row's drawn canvas, in the window of the drag (a
 * popped-out tile's bar too), so the page is not rendered again; a page whose thumbnail is not
 * drawn yet is a card of the paper's color. Two lists may hold the page: the first with it drawn gives it.
 */
export function PageGhostCard({
  pageId,
  label,
  thumbnails,
  boxClassName,
  boxPx,
  boxHeightPx = boxPx,
}: {
  pageId: string
  label: string
  thumbnails: boolean
  /** The thumbnail box's size, as the list's. */
  boxClassName: string
  /** A tile's box edge, CSS px (Icons); replaces `boxClassName`. */
  boxPx?: number
  /** The box's height where it is not square (a bar's, SHB13); default `boxPx`. */
  boxHeightPx?: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const paper = usePreviewPaper()
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const drawn = [
      ...ownerDocument(canvas).querySelectorAll<HTMLElement>(
        '[data-pdf-page-list] [data-pdf-page-row]',
      ),
    ]
      .filter((row) => row.dataset.pdfPageRow === pageId)
      .map((row) => row.querySelector<HTMLCanvasElement>('canvas[data-pdf-thumbnail]'))
      .find((picture) => picture?.width && picture.height)
    if (!drawn) return
    canvas.width = drawn.width
    canvas.height = drawn.height
    canvas.getContext('2d')?.drawImage(drawn, 0, 0)
  }, [pageId])
  if (!thumbnails)
    return (
      <span className="flex max-w-48 items-center gap-2 rounded-md border bg-popover px-2 py-1 text-sm shadow-md">
        <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
      </span>
    )
  return (
    <span
      className={cn(
        'flex items-center justify-center overflow-hidden rounded-sm border border-border bg-white shadow-md',
        boxPx === undefined && boxClassName,
      )}
      style={boxPx === undefined ? paper : { ...paper, width: boxPx, height: boxHeightPx }}
    >
      <canvas ref={canvasRef} className="max-h-full max-w-full" />
    </span>
  )
}
