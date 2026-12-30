/**
 * The hover preview of links: a link hovered for `PDF_LINKS.previewDelayMs` in the Select tool (or
 * long-pressed on touch) opens a popover beside it with the target drawn with its markups (the
 * whole page for a page link, the region for a region link) and a caption; a URL link shows its
 * address, a target that cannot be found says why. Clicking the picture follows the link through
 * the app's follow path (`usePdfLinks().follow`); the wheel zooms inside the picture. The pin turns
 * the popover into a floating window that stays (several at once; moved by the header, resized by
 * the corner, closed by ×; this session only). Pictures are drawn at preview size by the reader's
 * `renderPage` and cached per link and target revision (`LinkPreviewCache`).
 *
 * The app supplies the documents, the target reader and the follow path (`PdfLinkPreviewHost`);
 * the hook returns `hover` for the panes' `onLinkHover` and the `layer` to mount once.
 */
import { Ellipsis, Pin, X } from 'lucide-react'
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { listenAppWindows } from '../../../app-windows/listen'
import { ownerWindow } from '../../../app-windows/owner'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import { PDF_LINKS } from '../../../config/pdf-policy'
import { IconButton } from '../../../ui/components/icon-button'
import { usePortalContainer } from '../../../ui/components/portal-container'
import { Spinner } from '../../../ui/components/spinner'
import { cn } from '../../../ui/lib/utils'
import type { PdfAgentPagePicture, PdfAgentPageRequest } from '../../agent/host'
import {
  forgetTonedPreview,
  TonedPreviewImage,
  usePreviewPaper,
} from '../../appearance/use-preview-tone'
import type { ClientRect, PdfLinkHoverReport } from '../../interaction/link-hover'
import type { PdfDocument } from '../../model/document'
import { linkMarkup } from '../commands'
import { linkDocumentMissingMessage } from '../targets'
import {
  clampPreviewPan,
  documentRevision,
  LINK_PREVIEW_PAGE_MISSING,
  LinkPreviewCache,
  type LinkPreviewCaption,
  type LinkPreviewSheet,
  linkPreviewCaption,
  linkPreviewKey,
  linkPreviewPageId,
  linkPreviewPlacement,
  linkPreviewSource,
  PREVIEW_ZOOM_FIT,
  type PreviewZoom,
  zoomPreviewAbout,
} from './preview-model'

/** A target PDF as the preview reads it: live when open, else as stored. */
export interface PdfLinkPreviewTarget {
  document: PdfDocument
  renderPage(pageId: string, request: PdfAgentPageRequest): Promise<PdfAgentPagePicture>
}

/** What the previews need of the app. */
export interface PdfLinkPreviewHost {
  /** An open document by id (the linking document). */
  document(documentId: string): PdfDocument | null
  /** The target PDF (open or in the library, its reader loaded on first use), or why not. */
  target(documentId: string): Promise<PdfLinkPreviewTarget | { refusal: string }>
  /** The drawing index's reading of a page of `document`, or null (not indexed). */
  sheet?(document: PdfDocument, pageId: string): Promise<LinkPreviewSheet | null>
  /** Follows the link as a click on it does. */
  follow(documentId: string, markupId: string): void
}

/** The pictures of every preview, shared by the panes and pinned windows. */
const pictures = new LinkPreviewCache<string>(PDF_LINKS.previewCacheSize, (url) => {
  forgetTonedPreview(url)
  URL.revokeObjectURL(url)
})

/** What a preview shows. */
interface PreviewContent {
  caption: LinkPreviewCaption | null
  /** A URL link's address. */
  url: string | null
  /** The picture's object URL, or null while it is drawn or when there is none. */
  picture: string | null
  /** The picture's size in px (its aspect for the frame). */
  size: { width: number; height: number } | null
  loading: boolean
  /** Why there is no picture. */
  message: string | null
}

const EMPTY: PreviewContent = {
  caption: null,
  url: null,
  picture: null,
  size: null,
  loading: true,
  message: null,
}

/**
 * The picture width asked of the reader for a frame `cssWidth` wide on a screen of `pixelRatio`:
 * steps of 160 device px.
 */
const pictureWidth = (cssWidth: number, pixelRatio: number) => {
  const ratio = Math.min(2, pixelRatio || 1)
  return Math.ceil((cssWidth * ratio) / 160) * 160
}

/** Reads what the preview of link `markupId` on `documentId` shows, at `cssWidth`. */
function usePreviewContent(
  host: PdfLinkPreviewHost,
  documentId: string,
  markupId: string,
  cssWidth: number,
): PreviewContent {
  const [content, setContent] = useState<PreviewContent>(EMPTY)
  const tile = useTileWindow()
  const hostRef = useRef(host)
  hostRef.current = host
  const document = host.document(documentId)
  const link = document ? linkMarkup(document, markupId) : null
  const action = link?.geometry.action
  const actionKey = action ? JSON.stringify(action) : ''
  const widthPx = pictureWidth(cssWidth, tile.window.devicePixelRatio)
  useEffect(() => {
    let live = true
    const set = (next: Partial<PreviewContent>) => {
      if (live) setContent((current) => ({ ...current, ...next }))
    }
    const app = hostRef.current
    const from = app.document(documentId)
    const markup = from ? linkMarkup(from, markupId) : null
    if (!from || !markup) {
      setContent({ ...EMPTY, loading: false, message: 'This link no longer exists.' })
      return
    }
    const source = linkPreviewSource(from, markup.geometry.action)
    if (source.kind === 'url') {
      setContent({ ...EMPTY, loading: false, url: source.url })
      return
    }
    if (source.kind === 'missing') {
      setContent({ ...EMPTY, loading: false, message: source.message })
      return
    }
    setContent(EMPTY)
    void (async () => {
      const target = await app.target(source.documentId).catch((error: unknown) => ({
        refusal: error instanceof Error ? error.message : String(error),
      }))
      if (!live) return
      if ('refusal' in target) {
        set({
          loading: false,
          message:
            source.fileName !== null || source.documentId !== from.documentId
              ? linkDocumentMissingMessage(source.fileName ?? '')
              : target.refusal,
        })
        return
      }
      const pageId = linkPreviewPageId(target.document, source.page)
      const index = pageId ? target.document.pages.findIndex((page) => page.id === pageId) : -1
      if (!pageId || index < 0) {
        set({ loading: false, message: LINK_PREVIEW_PAGE_MISSING })
        return
      }
      const page = target.document.pages[index]
      const fileName = source.fileName ?? null
      const from_ = source.region?.from ?? null
      const captionOf = (sheet: LinkPreviewSheet | null) =>
        linkPreviewCaption({ page, pageNumber: index + 1, sheet, from: from_, fileName })
      set({ caption: captionOf(null) })
      app.sheet?.(target.document, pageId).then(
        (sheet) => sheet && set({ caption: captionOf(sheet) }),
        () => {},
      )
      const region = source.region?.boxMm ?? null
      const key = linkPreviewKey({
        markupId,
        documentId: source.documentId,
        pageId,
        region,
        revision: documentRevision(target.document),
        widthPx,
      })
      try {
        const url = await pictures.get(key, async () => {
          const picture = await target.renderPage(pageId, {
            width: widthPx,
            ...(region ? { regionMm: region } : {}),
          })
          const blob = new Blob([picture.png as BlobPart], { type: 'image/png' })
          const url = URL.createObjectURL(blob)
          sizes.set(url, { width: picture.width, height: picture.height })
          return url
        })
        set({ loading: false, picture: url, size: sizes.get(url) ?? null })
      } catch (error) {
        set({
          loading: false,
          message: error instanceof Error ? error.message : 'The target could not be drawn.',
        })
      }
    })()
    return () => {
      live = false
    }
  }, [documentId, markupId, actionKey, widthPx])
  return content
}

/** The pictures' sizes by object URL. */
const sizes = new Map<string, { width: number; height: number }>()

/** The picture with zoom (wheel) and pan (drag when zoomed); a click follows the link. */
function PreviewPicture(props: {
  content: PreviewContent
  onFollow(): void
  /** Fill the parent's height (a pinned window) instead of the picture's aspect. */
  fill?: boolean
}) {
  const { content } = props
  const frame = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<PreviewZoom>(PREVIEW_ZOOM_FIT)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  useEffect(() => setZoom(PREVIEW_ZOOM_FIT), [content.picture])
  useEffect(() => {
    const element = frame.current
    if (!element) return
    // Not passive: the wheel zooms the picture, never the page behind.
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const bounds = element.getBoundingClientRect()
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.002))
      setZoom(
        zoomPreviewAbout(
          zoomRef.current,
          factor,
          { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
          { width: bounds.width, height: bounds.height },
        ),
      )
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])
  const drag = useRef<{ x: number; y: number; zoom: PreviewZoom; moved: boolean } | null>(null)
  const aspect = content.size ? content.size.height / content.size.width : 0.7
  const paper = usePreviewPaper()
  const style: CSSProperties = props.fill
    ? { ...paper, flex: '1 1 auto', minHeight: 0 }
    : {
        ...paper,
        height: Math.round(Math.min(1.2, Math.max(0.3, aspect)) * PDF_LINKS.previewWidthPx),
      }
  return (
    <div
      ref={frame}
      data-testid="pdf-link-preview-picture"
      className={cn(
        'relative overflow-hidden rounded-md border border-border bg-white',
        content.picture ? 'cursor-pointer' : '',
      )}
      style={style}
      title={content.picture ? 'Open the link' : undefined}
      onPointerDown={(event) => {
        if (!content.picture || event.button !== 0) return
        event.currentTarget.setPointerCapture?.(event.pointerId)
        drag.current = { x: event.clientX, y: event.clientY, zoom: zoomRef.current, moved: false }
      }}
      onPointerMove={(event) => {
        const start = drag.current
        if (!start) return
        const dx = event.clientX - start.x
        const dy = event.clientY - start.y
        if (!start.moved && Math.hypot(dx, dy) < 4) return
        start.moved = true
        if (start.zoom.scale <= 1) return
        const bounds = event.currentTarget.getBoundingClientRect()
        setZoom(
          clampPreviewPan(
            { scale: start.zoom.scale, x: start.zoom.x + dx, y: start.zoom.y + dy },
            { width: bounds.width, height: bounds.height },
          ),
        )
      }}
      onPointerUp={() => {
        const start = drag.current
        drag.current = null
        if (start && !start.moved) props.onFollow()
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
    >
      {content.picture ? (
        <TonedPreviewImage
          src={content.picture}
          alt="Link target"
          draggable={false}
          className="absolute top-0 left-0 h-full w-full select-none object-contain"
          style={{
            transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
            transformOrigin: '0 0',
          }}
        />
      ) : content.loading ? (
        <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
          <Spinner />
        </div>
      ) : null}
    </div>
  )
}

/** The caption, address or message of a preview. */
function PreviewText({ content }: { content: PreviewContent }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs">
      {content.caption ? (
        <div className="truncate font-medium" title={content.caption.title}>
          {content.caption.title}
        </div>
      ) : null}
      {content.caption?.file ? (
        <div className="truncate text-muted-foreground" title={content.caption.file}>
          {content.caption.file}
        </div>
      ) : null}
      {content.url ? (
        <div className="break-all text-muted-foreground" data-testid="pdf-link-preview-url">
          {content.url}
        </div>
      ) : null}
      {content.caption?.note ? (
        <div className="text-destructive">{content.caption.note}</div>
      ) : null}
      {content.message ? (
        <div className="text-destructive" data-testid="pdf-link-preview-message">
          {content.message}
        </div>
      ) : null}
    </div>
  )
}

const hasPicture = (content: PreviewContent) => !content.url && !content.message

interface OpenPreview extends PdfLinkHoverReport {
  documentId: string
}

interface PinnedPreview {
  id: number
  documentId: string
  markupId: string
  left: number
  top: number
  width: number
  height: number
}

/** The hover popover. */
function HoverPopover(props: {
  host: PdfLinkPreviewHost
  open: OpenPreview
  onEnter(): void
  onLeave(): void
  onFollow(): void
  onPin(rect: ClientRect): void
}) {
  const { open } = props
  const content = usePreviewContent(
    props.host,
    open.documentId,
    open.markupId,
    PDF_LINKS.previewWidthPx,
  )
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const win = ownerWindow(element)
    const place = linkPreviewPlacement(
      open.rect,
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: win.innerWidth, height: win.innerHeight },
    )
    setAt((current) =>
      current && current.left === place.left && current.top === place.top
        ? current
        : { left: place.left, top: place.top },
    )
  }, [open.rect, content.size, content.loading, content.caption, content.message, content.url])
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Link preview"
      data-testid="pdf-link-preview"
      className="fixed z-50 flex flex-col gap-1.5 rounded-2xl border border-border bg-popover p-2 text-popover-foreground shadow-md"
      style={{
        width: PDF_LINKS.previewWidthPx,
        left: at?.left ?? -10_000,
        top: at?.top ?? -10_000,
        visibility: at ? 'visible' : 'hidden',
      }}
      onPointerEnter={props.onEnter}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') props.onLeave()
      }}
    >
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1 pt-1 pl-1">
          <PreviewText content={content} />
        </div>
        {open.menu ? (
          <IconButton
            label="Link menu"
            size="icon-xs"
            data-testid="pdf-link-preview-menu"
            onClick={() => {
              const menu = open.menu
              props.onLeave()
              menu?.()
            }}
          >
            <Ellipsis />
          </IconButton>
        ) : null}
        {hasPicture(content) ? (
          <IconButton
            label="Pin preview"
            size="icon-xs"
            data-testid="pdf-link-preview-pin"
            onClick={() => {
              const element = ref.current
              if (!element) return
              const bounds = element.getBoundingClientRect()
              props.onPin({
                left: bounds.left,
                top: bounds.top,
                width: bounds.width,
                height: bounds.height,
              })
            }}
          >
            <Pin />
          </IconButton>
        ) : null}
      </div>
      {hasPicture(content) ? <PreviewPicture content={content} onFollow={props.onFollow} /> : null}
    </div>
  )
}

/** A pinned preview window: moved by its header, resized by its corner, closed by ×. */
function PinnedWindow(props: {
  host: PdfLinkPreviewHost
  pinned: PinnedPreview
  onChange(next: PinnedPreview): void
  onClose(): void
  onFront(): void
}) {
  const { pinned } = props
  const content = usePreviewContent(props.host, pinned.documentId, pinned.markupId, pinned.width)
  const grab = useRef<{ x: number; y: number; start: PinnedPreview; mode: 'move' | 'size' } | null>(
    null,
  )
  const pointer = (mode: 'move' | 'size') => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      if (mode === 'move' && (event.target as Element).closest('button')) return
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      grab.current = { x: event.clientX, y: event.clientY, start: pinned, mode }
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const g = grab.current
      if (!g || g.mode !== mode) return
      const dx = event.clientX - g.x
      const dy = event.clientY - g.y
      const min = PDF_LINKS.previewPinnedMinPx
      const win = ownerWindow(event.currentTarget)
      props.onChange(
        mode === 'move'
          ? {
              ...g.start,
              left: Math.max(0, Math.min(win.innerWidth - 40, g.start.left + dx)),
              top: Math.max(0, Math.min(win.innerHeight - 32, g.start.top + dy)),
            }
          : {
              ...g.start,
              width: Math.max(min, g.start.width + dx),
              height: Math.max(min, g.start.height + dy),
            },
      )
    },
    onPointerUp: () => {
      grab.current = null
    },
    onPointerCancel: () => {
      grab.current = null
    },
  })
  return (
    <div
      role="dialog"
      aria-label="Pinned link preview"
      data-testid="pdf-link-preview-pinned"
      className="fixed z-50 flex flex-col gap-1.5 rounded-2xl border border-border bg-popover p-2 text-popover-foreground shadow-xl"
      style={{ left: pinned.left, top: pinned.top, width: pinned.width, height: pinned.height }}
      onPointerDownCapture={props.onFront}
    >
      <div className="flex cursor-move touch-none items-start gap-1" {...pointer('move')}>
        <div className="min-w-0 flex-1 pt-1 pl-1">
          <PreviewText content={content} />
        </div>
        <IconButton
          label="Close preview"
          size="icon-xs"
          data-testid="pdf-link-preview-close"
          onClick={props.onClose}
        >
          <X />
        </IconButton>
      </div>
      {hasPicture(content) ? (
        <PreviewPicture
          content={content}
          fill
          onFollow={() => props.host.follow(pinned.documentId, pinned.markupId)}
        />
      ) : null}
      <div
        aria-hidden
        className="absolute right-0 bottom-0 size-4 cursor-nwse-resize touch-none"
        {...pointer('size')}
      />
    </div>
  )
}

/**
 * The link previews of the PDF app: `hover(documentId, report)` from the panes' `onLinkHover`,
 * `layer` mounted once, `closeAll()` when the documents go away. `enabled`: View › Link previews
 * and no session that owns the page (a hover while off closes the popover; pinned ones stay).
 */
export function usePdfLinkPreviews(host: PdfLinkPreviewHost, enabled: boolean) {
  const hostRef = useRef(host)
  hostRef.current = host
  const [open, setOpen] = useState<OpenPreview | null>(null)
  const openRef = useRef(open)
  openRef.current = open
  const [pinned, setPinned] = useState<PinnedPreview[]>([])
  const nextId = useRef(1)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const overPopover = useRef(false)

  const clear = (timer: typeof openTimer) => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  const close = useCallback(() => {
    clear(openTimer)
    clear(closeTimer)
    overPopover.current = false
    setOpen(null)
  }, [])
  const scheduleClose = () => {
    clear(closeTimer)
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      if (!overPopover.current) setOpen(null)
    }, PDF_LINKS.previewCloseDelayMs)
  }

  useEffect(() => {
    if (!enabled) close()
  }, [enabled, close])
  useEffect(() => () => close(), [close])

  // A touch preview, and any preview on Escape, closes on a press elsewhere.
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const press = (event: PointerEvent) => {
      if (!open.touch) return
      const target = event.target as Element | null
      if (target?.closest?.('[data-testid="pdf-link-preview"]')) return
      close()
    }
    const stops = [
      listenAppWindows('window', 'keydown', key),
      listenAppWindows('window', 'pointerdown', press, true),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [open, close])

  const hover = (documentId: string, report: PdfLinkHoverReport | null) => {
    if (!report) {
      clear(openTimer)
      if (openRef.current && !openRef.current.touch) scheduleClose()
      return
    }
    if (!enabled) return
    const current = openRef.current
    if (current && current.documentId === documentId && current.markupId === report.markupId) {
      clear(closeTimer)
      return
    }
    clear(openTimer)
    const next = { ...report, documentId }
    if (report.touch) {
      clear(closeTimer)
      setOpen(next)
      return
    }
    // Moving from one link to another: the next opens after the delay, the open one stays meanwhile.
    openTimer.current = setTimeout(() => {
      openTimer.current = null
      clear(closeTimer)
      overPopover.current = false
      setOpen(next)
    }, PDF_LINKS.previewDelayMs)
  }

  const container = usePortalContainer()
  const tile = useTileWindow()
  let layer: ReactNode = null
  if (open || pinned.length) {
    const body = (
      <>
        {pinned.map((item) => (
          <PinnedWindow
            key={item.id}
            host={host}
            pinned={item}
            onChange={(next) =>
              setPinned((list) => list.map((entry) => (entry.id === next.id ? next : entry)))
            }
            onClose={() => setPinned((list) => list.filter((entry) => entry.id !== item.id))}
            onFront={() =>
              setPinned((list) =>
                list[list.length - 1]?.id === item.id
                  ? list
                  : [...list.filter((entry) => entry.id !== item.id), item],
              )
            }
          />
        ))}
        {open ? (
          <HoverPopover
            key={`${open.documentId}|${open.markupId}`}
            host={host}
            open={open}
            onEnter={() => {
              overPopover.current = true
              clear(closeTimer)
            }}
            onLeave={() => {
              overPopover.current = false
              if (openRef.current?.touch) close()
              else scheduleClose()
            }}
            onFollow={() => {
              const { documentId, markupId } = open
              close()
              hostRef.current.follow(documentId, markupId)
            }}
            onPin={(rect) => {
              const id = nextId.current++
              setPinned((list) => [
                ...list,
                {
                  id,
                  documentId: open.documentId,
                  markupId: open.markupId,
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: Math.max(PDF_LINKS.previewPinnedMinPx, rect.height),
                },
              ])
              close()
            }}
          />
        ) : null}
      </>
    )
    layer = createPortal(body, container ?? tile.document.body)
  }

  return { hover, layer, close, closeAll: () => (close(), setPinned([])) }
}
