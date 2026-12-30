/**
 * A sheet's thumbnail drawn through the shell's sheet port (`sheetPageRenderer`, `src/shell/sheet-
 * beside.ts`), for lists outside the PDF app that may not load PDF code (the project rail's Files
 * section, project routes plan). It looks like the PDF app's `PageThumbnail` in its rows: a white
 * box with the page in it (on Dim or Dark, `useSheetPortPreview`, the paper's color and its toned
 * copy), a blue border on the sheet being read. Lazy: a page is drawn once its box scrolls into
 * view, one page at a time, and kept for the next time it is shown.
 */
import { ownerWindow } from '../app-windows/owner'
import { FileWarning } from 'lucide-react'
import { useEffect, useState } from 'react'
import { sheetPageRenderer } from '../shell/sheet-beside'
import { Spinner } from './components/spinner'
import { cn } from './lib/utils'
import { forgetSheetPortPreview, useSheetPortPreview } from './sheet-port-preview'

/** The picture's width in CSS pixels, drawn at twice that for sharp screens. */
const THUMBNAIL_WIDTH_PX = 40
/** How many drawn pages are kept (object URLs); the oldest is let go past it. */
const KEPT_THUMBNAILS = 160

const kept = new Map<string, string>()
let queue: Promise<unknown> = Promise.resolve()

/** One draw after the other: the renderer reads one PDF at a time. */
function drawn(documentId: string, pageId: string, version: string): Promise<string> {
  const key = `${documentId}\u0000${pageId}\u0000${version}`
  const known = kept.get(key)
  if (known) return Promise.resolve(known)
  const next = queue.then(async () => {
    const again = kept.get(key)
    if (again) return again
    const renderer = sheetPageRenderer()
    if (!renderer) throw new Error('No sheet renderer')
    const blob = await (await renderer).render(documentId, pageId, THUMBNAIL_WIDTH_PX * 2)
    const url = URL.createObjectURL(blob)
    kept.set(key, url)
    while (kept.size > KEPT_THUMBNAILS) {
      const [oldest, old] = kept.entries().next().value as [string, string]
      kept.delete(oldest)
      forgetSheetPortPreview(old)
      URL.revokeObjectURL(old)
    }
    return url
  })
  queue = next.catch(() => undefined)
  return next
}

/**
 * Whether an element has come into view once (200 px ahead). A callback ref: the element can mount
 * after its row (a rename field swaps it), and is observed when it does.
 */
export function useShownOnce<T extends Element = HTMLElement>(): [
  (element: T | null) => void,
  boolean,
] {
  const [element, setElement] = useState<T | null>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (shown || !element) return
    if (typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return
    }
    const observer = new (ownerWindow(element).IntersectionObserver)(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setShown(true)
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, shown])
  return [setElement, shown]
}

export function SheetThumbnail({
  documentId,
  pageId,
  version,
  current = false,
  className,
}: {
  documentId: string
  pageId: string
  /** Changes when the PDF does (its library entry's modified time), so a stale picture is redrawn. */
  version: string
  /** The sheet being read: a highlighted border. */
  current?: boolean
  /** The box's size. */
  className: string
}) {
  const [ref, shown] = useShownOnce()
  const [picture, setPicture] = useState<{ key: string; url: string | null } | null>(null)
  const key = `${documentId}\u0000${pageId}\u0000${version}`
  useEffect(() => {
    if (!shown) return
    let live = true
    drawn(documentId, pageId, version).then(
      (url) => live && setPicture({ key, url }),
      () => live && setPicture({ key, url: null }),
    )
    return () => {
      live = false
    }
  }, [shown, key, documentId, pageId, version])
  const now = picture?.key === key ? picture : null
  const shownPreview = useSheetPortPreview(now?.url ?? null)
  return (
    <span
      ref={ref}
      data-current={current || undefined}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border bg-white',
        className,
        current && 'border-2 border-info',
      )}
      style={shownPreview.paper}
    >
      {now?.url ? (
        shownPreview.url && (
          <img
            src={shownPreview.url}
            alt=""
            data-sheet-thumbnail
            data-preview-look={shownPreview.look}
            className="max-h-full max-w-full"
          />
        )
      ) : now ? (
        <FileWarning
          aria-label="No preview"
          className="size-4 text-muted-foreground"
          data-sheet-thumbnail-failed
        />
      ) : (
        shown && <Spinner className="size-3 text-muted-foreground" />
      )}
    </span>
  )
}
