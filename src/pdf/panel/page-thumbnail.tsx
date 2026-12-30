/**
 * A page's thumbnail in the Pages section: the file's page as pdf.js draws it (`useThumbnail`,
 * cached per reader) with the page's markups painted over it (`paintMarkups`), so edits show in
 * the list. The page image is drawn once per page, turn and layer visibility; the markups are
 * painted again only when that page's visible markups (or the measurement drawer) change. An owned
 * form's fields (form authoring, FA18) are painted under the markups (`usePageFormDraws`): the
 * reader of such a document draws no widgets. In Dim or Dark the page image is its toned copy
 * (`useTonedPreview`, PA10) and the markups take their display colors, as the page view's do.
 */
import { clamp01 } from '../../units/numbers'
import { FileWarning } from 'lucide-react'
import {
  type CSSProperties,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  previewPaperStyle,
  usePreviewAppearance,
  useTonedPreview,
} from '../appearance/use-preview-tone'
import { pagePaperColor } from '../appearance/tone'
import { type PdfRotation, previewPxPerMm } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import { cn } from '../../ui/lib/utils'
import { useShownOnce } from '../../ui/sheet-thumbnail'
import { type PlacedFormDraw, paintFormDraws } from '../forms/appearance-paint'
import { ownedFormPageDraws, ownedFormPageWidgets } from '../forms/owned-drawing'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { onCanvasFontLoaded } from '../markups/render/canvas-fonts'
import { pageToCanvasAffine, paintMarkups } from '../markups/render/canvas-markups'
import { type Affine2, applyAffine } from '../../geometry/affine2'
import {
  drawHeaderFooterBatch,
  type MarkupBatchDrawer,
} from '../markups/render/markup-batch-drawing'
import type { PdfReader } from '../../integrations/pdf'
import { useFontMetricsVersion } from '../view/use-font-metrics-version'
import { decodedImageOf, decodeImage, THUMBNAIL_EDGE_PX, useThumbnail } from './reader-data'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'

const NO_MARKUPS: readonly PdfMarkup[] = Object.freeze([])
const NO_FORM_DRAWS: ReadonlyMap<string, readonly PlacedFormDraw[]> = new Map()
let renders = 0
let paints = 0
registerPerfProbe('pdfThumbnails', () => ({ renders, paints }))

/** A veil in the paper's color over the page image, clear inside `loops` (page mm, even-odd; none: all veiled). */
export interface PageThumbnailVeil {
  loops: readonly (readonly Point2[])[]
  /** The veil's opacity, 0 to 1. */
  strength: number
}

/** `veil` painted over the page drawn at `toPx` (page mm → canvas px) on a `width` × `height` canvas. */
function paintVeil(
  ctx: CanvasRenderingContext2D,
  veil: PageThumbnailVeil,
  toPx: Affine2,
  width: number,
  height: number,
  paper: string,
) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  for (const loop of veil.loops) {
    loop.forEach((point, i) => {
      const { x, y } = applyAffine(toPx, point)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.closePath()
  }
  ctx.globalAlpha = clamp01(veil.strength)
  ctx.fillStyle = paper
  ctx.fill('evenodd')
  ctx.restore()
}

/**
 * Each page's owned form fields as placed draws (FA18), with the document's values; empty while
 * the form is the file's (pdf.js draws it into the page image).
 */
export function usePageFormDraws(
  document: PdfDocument,
): ReadonlyMap<string, readonly PlacedFormDraw[]> {
  const { form, formValues } = document.records
  return useMemo(() => {
    if (!form) return NO_FORM_DRAWS
    const out = new Map<string, readonly PlacedFormDraw[]>()
    for (const pageId of ownedFormPageWidgets(form).keys())
      out.set(pageId, ownedFormPageDraws(form, pageId, formValues))
    return out
  }, [form, formValues])
}

/**
 * Each page's markups on shown layers, in draw order (the saved order, as
 * `markupsInDrawOrder`). A page's array is kept while its markups are the same objects in the same
 * order, so only the thumbnails of changed pages paint again.
 */
export function usePageMarkups(document: PdfDocument): ReadonlyMap<string, readonly PdfMarkup[]> {
  const kept = useRef<ReadonlyMap<string, readonly PdfMarkup[]>>(new Map())
  const { markups } = document.records
  const { layers } = document
  return useMemo(() => {
    const hidden = new Set(layers.filter((layer) => !layer.visible).map((layer) => layer.id))
    const byPage = new Map<string, { markup: PdfMarkup; index: number }[]>()
    markups.forEach((markup, index) => {
      if (hidden.has(markup.layerId)) return
      let list = byPage.get(markup.pageId)
      if (!list) {
        list = []
        byPage.set(markup.pageId, list)
      }
      list.push({ markup, index })
    })
    const previous = kept.current
    const next = new Map<string, readonly PdfMarkup[]>()
    for (const [pageId, list] of byPage) {
      list.sort(
        (a, b) =>
          (a.markup.createdAt < b.markup.createdAt
            ? -1
            : a.markup.createdAt > b.markup.createdAt
              ? 1
              : 0) || a.index - b.index,
      )
      const ordered = list.map((entry) => entry.markup)
      const before = previous.get(pageId)
      next.set(
        pageId,
        before && before.length === ordered.length && before.every((m, i) => m === ordered[i])
          ? before
          : ordered,
      )
    }
    kept.current = next
    return next
  }, [markups, layers])
}

/** The page image decoded, once its URL is known; at once when it was decoded before. */
function useDecodedImage(url: string | null): HTMLImageElement | null {
  const [state, setState] = useState<{ url: string; image: HTMLImageElement } | null>(null)
  useEffect(() => {
    if (!url) return
    if (decodedImageOf(url)) return
    let live = true
    decodeImage(url)
      .then((image) => {
        if (live) setState({ url, image })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [url])
  if (!url) return null
  return state?.url === url ? state.image : decodedImageOf(url)
}

export const PageThumbnail = memo(function PageThumbnail({
  reader,
  page,
  layerVisibility,
  markups,
  drawMarkup,
  headerFooters,
  formDraws,
  current,
  className,
  style,
  variant = 'box',
  edgePx = THUMBNAIL_EDGE_PX,
  rotation = page.rotation,
  veil = null,
  sourceIndex = page.sourceIndex,
  fileKey = null,
  staticImage = false,
}: {
  reader: PdfReader | null
  page: PdfPage
  /**
   * The project sheet file the page is of (its SHA-256), whose stored picture draws the thumbnail
   * while `reader` is null (`useThumbnail`); null for a page of a library PDF.
   */
  fileKey?: string | null
  /** Use the decoded picture directly where no overlay needs a canvas. */
  staticImage?: boolean
  /**
   * The page in `reader`'s file (its content's `sourceIndex`, Seam 2); default the page's own
   * (`page.sourceIndex`, a single PDF).
   */
  sourceIndex?: number
  layerVisibility: Readonly<Record<string, boolean>>
  /** The page's markups on shown layers, in draw order (`usePageMarkups`). */
  markups: readonly PdfMarkup[] | undefined
  drawMarkup: MarkupBatchDrawer
  /** The page's headers and footers, painted under the markups; not counted. */
  headerFooters?: readonly PdfMarkup[]
  /** The page's owned form fields (`usePageFormDraws`), painted under the markups. */
  formDraws?: readonly PlacedFormDraw[]
  /** The page being read: a highlighted border. */
  current: boolean
  /** The box's size. */
  className: string
  /** The box's size in px, where it is not a class (a row in a sheet bar, SHB13). */
  style?: CSSProperties
  /**
   * `box` (rows): a white box of the given size with the page in it. `fit` (tiles): the page
   * alone, fitted in the box around it, with its own edge. `fill` (the Navigator): the page
   * stretched over a box of its shape, no edge.
   */
  variant?: 'box' | 'fit' | 'fill'
  /** The picture's drawn size (`thumbnailEdgeFor`); default `THUMBNAIL_EDGE_PX`. */
  edgePx?: number
  /**
   * The turn the page is drawn with; default its own (`page.rotation`). The Navigator draws it
   * with the view's turn added, as the page view shows it.
   */
  rotation?: PdfRotation
  /** A veil over the page image under the markups (the Navigator's Fade drawing, N15); null: none. */
  veil?: PageThumbnailVeil | null
}) {
  renders++
  const [ref, shown] = useShownOnce<HTMLSpanElement>()
  const preview = useThumbnail(
    reader,
    sourceIndex,
    rotation,
    layerVisibility,
    shown,
    edgePx,
    fileKey,
  )
  const look = usePreviewAppearance()
  const shownUrl = useTonedPreview(preview.url, {
    reader,
    sourceIndex,
    rotation,
    layerVisibility,
  })
  const image = useDecodedImage(shownUrl)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const metricsVersion = useFontMetricsVersion()
  // A face the canvas registered on first paint has loaded: paint again in it.
  const [canvasFontVersion, setCanvasFontVersion] = useState(0)
  useEffect(() => onCanvasFontLoaded(() => setCanvasFontVersion((v) => v + 1)), [])
  const drawn = markups ?? NO_MARKUPS
  const useImage =
    staticImage && !drawn.length && !headerFooters?.length && !formDraws?.length && !veil
  // `metricsVersion`: text that waited for its family's metrics paints again. Before the browser
  // paints, so a new canvas never shows blank.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !image || useImage) return
    paints++
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    ctx.drawImage(image, 0, 0)
    // The scale `renderPreview` drew the page at.
    const pxPerMm = previewPxPerMm(page, edgePx)
    const toPx = pageToCanvasAffine(page, rotation, pxPerMm)
    if (veil) paintVeil(ctx, veil, toPx, canvas.width, canvas.height, pagePaperColor(look))
    if (headerFooters?.length) paintMarkups(ctx, headerFooters, toPx, drawHeaderFooterBatch, look)
    if (formDraws?.length) paintFormDraws(ctx, formDraws, toPx)
    paintMarkups(ctx, drawn, toPx, drawMarkup, look)
    canvas.dataset.markups = String(drawn.length)
    canvas.dataset.headerFooters = String(headerFooters?.length ?? 0)
    canvas.dataset.formFields = String(formDraws?.length ?? 0)
  }, [
    image,
    drawn,
    drawMarkup,
    headerFooters,
    formDraws,
    page,
    metricsVersion,
    canvasFontVersion,
    edgePx,
    rotation,
    veil,
    useImage,
    look,
  ])
  const fit = variant === 'fit'
  const fill = variant === 'fill'
  // The Navigator's picture (`fill`) keeps the page it showed while the next one is drawn: as the
  // page in view changes during a scroll it never blinks to the placeholder and back.
  const hadImage = useRef(false)
  if (image) hadImage.current = true
  const keepCanvas = !!image || (fill && hadImage.current && !preview.failed)
  const paper = previewPaperStyle(look)
  return (
    <span
      ref={ref}
      data-current={current || undefined}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden',
        !fit && !fill && 'rounded-sm border border-border bg-white',
        className,
        // Inside the box: the label's truncating span would clip a ring drawn outside it.
        current && !fit && !fill && 'border-2 border-info',
      )}
      style={!fit && !fill && paper ? { ...paper, ...style } : style}
    >
      {image && useImage && shownUrl ? (
        <img
          src={shownUrl}
          alt=""
          draggable={false}
          data-pdf-thumbnail
          data-preview-look={look}
          style={paper}
          className={cn(
            fill ? 'size-full bg-white' : 'max-h-full max-w-full',
            fit && 'rounded-xs border border-border bg-white shadow-xs',
          )}
        />
      ) : keepCanvas ? (
        <canvas
          ref={canvasRef}
          data-pdf-thumbnail
          data-preview-look={look}
          style={paper}
          className={cn(
            fill ? 'size-full bg-white' : 'max-h-full max-w-full',
            fit && 'rounded-xs border border-border bg-white shadow-xs',
          )}
        />
      ) : preview.failed ? (
        <FileWarning
          aria-label="No preview"
          className="size-4 text-muted-foreground"
          data-pdf-thumbnail-failed
        />
      ) : (
        <span data-pdf-thumbnail-pending className="size-full bg-muted/30" />
      )}
    </span>
  )
})
