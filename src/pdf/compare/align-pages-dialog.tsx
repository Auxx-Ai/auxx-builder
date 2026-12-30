/**
 * The Align pages dialog (PDF-5 plan; brief P5-g): the older page and the newer page side by side,
 * each with a document and page choice; the user clicks `PDF_COMPARE.alignPoints` matching points
 * on each (numbered markers, snapped to the page's drawing and markups as the tools snap; Alt for a
 * free point), scrolls to zoom and drags to pan. Once both pages have their points the fitted
 * transform and its residual show; Save alignment remembers it on the newer document for the pair
 * (`savePageAlignmentMutation`, one undo step), used by later Compare and Overlay runs. A pair with
 * a saved alignment opens with its points.
 *
 * Opened by `Document › Align pages…` and, in `P5-i`, from the Compare dialog: the caller supplies
 * the documents to choose from, each page's content and the command runner
 * (`PdfAlignPagesDialogProps`). A page is drawn from its content (the file it is drawn from and its
 * place there, a project tab's sheet file), never from one reader per document.
 *
 * With `pick` it is the two-point pick of an unaligned view: its page on the left and a page with a
 * view fitted to the project grid on the right; `pick.save` takes the pairs (and saves the view's
 * fit) instead of a page alignment, and nothing saved before is shown.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import type { Point2 } from '../../geometry/vec2'
import {
  clipRegion,
  normalizeRotation,
  pageMmToShownMm,
  pagePixelSize,
  type PdfReader,
  PDF_MAX_CANVAS_PIXELS,
  shownMmToPageMm,
  shownSizeMm,
} from '../../integrations/pdf'
import type { HistoryMutation } from '../../shell/history/document-history'
import { Button } from '../../ui/components/button'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { cn } from '../../ui/lib/utils'
import { removePageAlignmentMutation, savePageAlignmentMutation } from '../commands/page-alignments'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PageContent } from '../store/types'
import {
  findPageAlignment,
  type PdfAlignedPageRef,
  type PdfAlignmentPointPair,
} from '../model/page-alignment'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { createReaderLineworkCache, type LineworkCache } from '../view/linework-cache'
import {
  lineworkSnapContent,
  pdfPageSourceIndex,
  pdfSnapPoint,
  readPdfLineworkSnapPreference,
} from '../snap'
import { browserStorage } from '../../shell/preference-values'
import {
  alignPicksFit,
  type PdfAlignPagesRequest,
  pickedPairs,
  residualIsLarge,
  residualText,
  samePage,
  transformText,
} from './align-pages-model'

export interface PdfAlignPagesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The pair to open on; null closes the contents. */
  request: PdfAlignPagesRequest | null
  /** The PDFs whose pages can be chosen on either side (the open ones). */
  documents: readonly PdfDocument[]
  /**
   * A page's content (the reader of the file it is drawn from and its place there), or null while
   * it opens (the page shows white).
   */
  contentOf: (documentId: string, pageId: string) => PageContent | null
  /** Runs a command on a document (the newer side's): its refusal, or null once done. */
  run: (documentId: string, mutate: HistoryMutation<PdfDocument>) => string | null
  /** Called after Save alignment with the pair saved. */
  onSaved?: (pair: PdfAlignPagesRequest) => void
  /** The dialog as a view's two-point pick (see the file comment). */
  pick?: PdfAlignPick
}

/**
 * `PdfAlignPagesDialogProps.contentOf` over one reader per document (documents whose pages are each
 * a page of their own file, as a revision's PDF): the page at its `sourceIndex` in that reader.
 */
export const readerContentOf =
  (documents: readonly PdfDocument[], readerOf: (documentId: string) => PdfReader | null) =>
  (documentId: string, pageId: string): PageContent | null => {
    const document = documents.find((each) => each.documentId === documentId)
    const page = document?.pages.find((each) => each.id === pageId)
    const reader = page ? readerOf(documentId) : null
    return document && page && reader
      ? { reader, sourceIndex: page.sourceIndex, fileKey: document.source.assetId }
      : null
  }

/** The two-point pick of a view's fit: its texts, its count and what saving does. */
export interface PdfAlignPick {
  title: string
  description: string
  olderTitle: string
  newerTitle: string
  submitLabel: string
  /** Points on each page. */
  count: number
  /** The result of the picks in words, `error` when they cannot be saved. */
  result(
    pairs: readonly PdfAlignmentPointPair[],
    pair: PdfAlignPagesRequest,
  ): {
    text: string
    error?: boolean
  }
  /** Saves the picks; the refusal, or null once done. */
  save(
    pairs: readonly PdfAlignmentPointPair[],
    pair: PdfAlignPagesRequest,
  ): string | null | Promise<string | null>
}

export function PdfAlignPagesDialog(props: PdfAlignPagesDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.pick?.title ?? 'Align pages'}
      description={
        props.pick?.description ?? 'Pick three matching points on the older and the newer page.'
      }
      size="3xl"
    >
      {props.open && props.request && (
        <AlignPagesContents
          key={`${props.request.older.documentId}|${props.request.older.pageId}|${props.request.newer.documentId}|${props.request.newer.pageId}`}
          {...props}
          request={props.request}
        />
      )}
    </PdfDialog>
  )
}

const savedPoints = (documents: readonly PdfDocument[], pair: PdfAlignPagesRequest) => {
  const newer = documents.find((document) => document.documentId === pair.newer.documentId)
  const saved = newer
    ? findPageAlignment(newer.records.pageAlignments, pair.older, pair.newer.pageId)
    : undefined
  return saved && saved.points.length === PDF_COMPARE.alignPoints
    ? {
        older: saved.points.map((p) => p.older),
        newer: saved.points.map((p) => p.newer),
      }
    : { older: [], newer: [] }
}

function AlignPagesContents({
  request,
  documents,
  contentOf,
  run,
  onOpenChange,
  onSaved,
  pick,
}: PdfAlignPagesDialogProps & { request: PdfAlignPagesRequest }) {
  const count = pick?.count ?? PDF_COMPARE.alignPoints
  const pointsOf = (next: PdfAlignPagesRequest) =>
    pick ? { older: [], newer: [] } : savedPoints(documents, next)
  const [pair, setPair] = useState(request)
  const [points, setPoints] = useState<{ older: Point2[]; newer: Point2[] }>(() =>
    pointsOf(request),
  )
  const [error, setError] = useState<string | null>(null)
  const choose = (side: 'older' | 'newer', ref: PdfAlignedPageRef) => {
    const next = { ...pair, [side]: ref }
    setPair(next)
    setPoints(pointsOf(next))
    setError(null)
  }
  const newerDocument = documents.find((d) => d.documentId === pair.newer.documentId)
  const saved =
    newerDocument && !pick
      ? findPageAlignment(newerDocument.records.pageAlignments, pair.older, pair.newer.pageId)
      : undefined
  const fit = pick ? null : alignPicksFit(points.older, points.newer)
  const picked = pick ? pickedPairs(points.older, points.newer, count) : null
  const pickResult = pick && picked ? pick.result(picked, pair) : null
  const same = samePage(pair)

  const save = () => {
    const pairs = pickedPairs(points.older, points.newer, count)
    if (!pairs || same) return
    if (pick) {
      void Promise.resolve(pick.save(pairs, pair)).then((refusal) => {
        setError(refusal)
        if (!refusal) onOpenChange(false)
      })
      return
    }
    const refusal = run(
      pair.newer.documentId,
      savePageAlignmentMutation({
        older: pair.older,
        newerPageId: pair.newer.pageId,
        points: pairs,
      }),
    )
    setError(refusal)
    if (refusal) return
    onOpenChange(false)
    onSaved?.(pair)
  }
  const forget = () => {
    const refusal = run(
      pair.newer.documentId,
      removePageAlignmentMutation(pair.older, pair.newer.pageId),
    )
    setError(refusal)
    if (!refusal) setPoints({ older: [], newer: [] })
  }

  const side = (key: 'older' | 'newer', title: string) => (
    <AlignPageSide
      title={title}
      documents={documents}
      value={pair[key]}
      onChange={(ref) => choose(key, ref)}
      contentOf={contentOf}
      count={count}
      points={points[key]}
      onPoints={(next) => {
        setPoints((current) => ({ ...current, [key]: next }))
        setError(null)
      }}
    />
  )

  return (
    <>
      <PdfDialogBody>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {side('older', pick?.olderTitle ?? 'Older page')}
          {side('newer', pick?.newerTitle ?? 'Newer page')}
        </div>
        <div
          className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-sm"
          data-align-result
        >
          {same ? (
            <span className="text-muted-foreground">Choose two different pages.</span>
          ) : pickResult ? (
            <span className={cn(pickResult.error && 'text-destructive')}>{pickResult.text}</span>
          ) : fit === null ? (
            <span className="text-muted-foreground">
              Click {count} matching points on each page, in the same order. Scroll to zoom, drag to
              pan, hold Alt for a point without snapping.
            </span>
          ) : fit.ok ? (
            <>
              <span>{transformText(fit.transform)}</span>
              <span
                data-align-residual
                className={cn(residualIsLarge(fit.residualMm) && 'text-destructive')}
              >
                {residualText(fit.residualMm)}
                {residualIsLarge(fit.residualMm) && ': the points may not match'}
              </span>
            </>
          ) : (
            <span className="text-destructive">{fit.error}</span>
          )}
          {saved && (
            <Button variant="ghost" size="sm" className="ml-auto" onClick={forget}>
              Forget saved alignment
            </Button>
          )}
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel={pick?.submitLabel ?? 'Save alignment'}
        onSubmit={save}
        submitDisabled={same || (pick ? !pickResult || !!pickResult.error : !fit?.ok)}
      />
    </>
  )
}

function AlignPageSide({
  title,
  documents,
  value,
  onChange,
  contentOf,
  count,
  points,
  onPoints,
}: {
  title: string
  documents: readonly PdfDocument[]
  value: PdfAlignedPageRef
  onChange: (ref: PdfAlignedPageRef) => void
  contentOf: (documentId: string, pageId: string) => PageContent | null
  count: number
  points: readonly Point2[]
  onPoints: (points: Point2[]) => void
}) {
  const document = documents.find((d) => d.documentId === value.documentId)
  const page = document?.pages.find((p) => p.id === value.pageId)
  const full = points.length >= count
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      <div className="flex items-center gap-2">
        <h3 className="w-24 shrink-0 text-xs font-medium text-muted-foreground">{title}</h3>
        <FieldInputAdapter
          kind="select"
          aria-label={`${title} document`}
          className="min-w-0 flex-1"
          value={value.documentId}
          onValueChange={(documentId) => {
            const next = documents.find((d) => d.documentId === documentId)
            if (next?.pages.length) onChange({ documentId, pageId: next.pages[0].id })
          }}
        >
          {documents.map((d) => (
            <option key={d.documentId} value={d.documentId}>
              {d.name}
            </option>
          ))}
        </FieldInputAdapter>
        <FieldInputAdapter
          kind="select"
          aria-label={`${title} page`}
          className="w-28 shrink-0"
          value={value.pageId}
          onValueChange={(pageId) => onChange({ documentId: value.documentId, pageId })}
        >
          {(document?.pages ?? []).map((p, i) => (
            <option key={p.id} value={p.id}>
              {p.label || String(i + 1)}
            </option>
          ))}
        </FieldInputAdapter>
      </div>
      {document && page ? (
        <AlignPageView
          key={`${document.documentId}|${page.id}`}
          document={document}
          page={page}
          content={contentOf(document.documentId, page.id)}
          points={points}
          onPick={full ? null : (point) => onPoints([...points, point])}
        />
      ) : (
        <div className="flex h-80 items-center justify-center rounded-md border text-sm text-muted-foreground">
          This page is not available.
        </div>
      )}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span data-align-count>
          {points.length} of {count} points
        </span>
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto"
          disabled={!points.length}
          onClick={() => onPoints(points.slice(0, -1))}
        >
          Remove last
        </Button>
        <Button variant="ghost" size="xs" disabled={!points.length} onClick={() => onPoints([])}>
          Clear
        </Button>
      </div>
    </section>
  )
}

/** The view of one page: CSS px of the page's shown top-left in the box, and the zoom. */
interface PageViewState {
  x: number
  y: number
  zoom: number
}

const MAX_ZOOM = 64
const DRAG_PX = 4
const DETAIL_SETTLE_MS = 150
const MARKER_RADIUS_PX = 9

/** The page drawn once over the box, as a canvas and the shown mm it covers. */
interface DrawnImage {
  canvas: HTMLCanvasElement
  /** The drawn part of the shown page, mm (top-left origin, Y down). */
  rect: { x: number; y: number; width: number; height: number }
}

function useBoxSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new (ownerWindow(element).ResizeObserver)(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

function AlignPageView({
  document,
  page,
  content,
  points,
  onPick,
}: {
  document: PdfDocument
  page: PdfPage
  content: PageContent | null
  points: readonly Point2[]
  /** Adds a picked point (page mm); null when the page has all its points. */
  onPick: ((point: Point2) => void) | null
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useBoxSize(boxRef)
  // The page's own file and its place there, not the view's `sourceIndex`.
  const reader = content?.reader ?? null
  const sourceIndex = content?.sourceIndex ?? 0
  const rotation = normalizeRotation(page.rotation)
  const shown = shownSizeMm(page, rotation)
  const fit =
    size.width > 0 && shown.widthMm > 0
      ? Math.min(size.width / shown.widthMm, size.height / shown.heightMm) * 0.94
      : 0
  const [view, setView] = useState<PageViewState | null>(null)
  // Fitted when the box is first measured.
  const current: PageViewState =
    view ??
    ({
      x: (size.width - shown.widthMm * fit) / 2,
      y: (size.height - shown.heightMm * fit) / 2,
      zoom: 1,
    } satisfies PageViewState)
  const scale = fit * current.zoom
  const [base, setBase] = useState<DrawnImage | null>(null)
  const [detail, setDetail] = useState<DrawnImage | null>(null)
  const [hover, setHover] = useState<{ box: Point2; label: string | null } | null>(null)

  // The rendering turn: the page's total turn less the file's own `/Rotate` (the reader adds it).
  const viewRotation = async (r: PdfReader) =>
    normalizeRotation(rotation - ((await r.pages())[sourceIndex]?.rotation ?? 0))

  // The whole page once, at the fitted size (sharper for a first zoom).
  useEffect(() => {
    if (!reader || fit <= 0) return
    const controller = new AbortController()
    const dpr = ownerWindow(boxRef.current).devicePixelRatio || 1
    const pxPerMm = Math.min(
      fit * dpr * 2,
      Math.sqrt(PDF_MAX_CANVAS_PIXELS / 4 / (shown.widthMm * shown.heightMm)),
    )
    viewRotation(reader)
      .then((turn) =>
        reader.renderTile({
          pageIndex: sourceIndex,
          pxPerMm,
          viewRotation: turn,
          signal: controller.signal,
        }),
      )
      .then(
        (canvas) =>
          setBase({ canvas, rect: { x: 0, y: 0, width: shown.widthMm, height: shown.heightMm } }),
        () => {},
      )
    return () => controller.abort()
    // Drawn again only for another reader or a box of another size.
  }, [reader, fit > 0 ? Math.round(fit * 100) : 0])

  // The visible part at the zoom's resolution, once the zoom rests.
  useEffect(() => {
    if (!reader || current.zoom <= 1.5 || size.width <= 0) {
      setDetail(null)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const dpr = ownerWindow(boxRef.current).devicePixelRatio || 1
      const pxPerMm = scale * dpr
      const regionPx = {
        x: -current.x * dpr,
        y: -current.y * dpr,
        width: size.width * dpr,
        height: size.height * dpr,
      }
      const clip = clipRegion(regionPx, pagePixelSize(page, rotation, pxPerMm))
      if (!clip) return
      viewRotation(reader)
        .then((turn) =>
          reader.renderTile({
            pageIndex: sourceIndex,
            pxPerMm,
            viewRotation: turn,
            regionPx: clip,
            signal: controller.signal,
          }),
        )
        .then(
          (canvas) =>
            setDetail({
              canvas,
              rect: {
                x: clip.x / pxPerMm,
                y: clip.y / pxPerMm,
                width: clip.width / pxPerMm,
                height: clip.height / pxPerMm,
              },
            }),
          () => {},
        )
    }, DETAIL_SETTLE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [reader, current.x, current.y, current.zoom, size.width, size.height])

  // Snapping to the page's drawing: a linework cache of its own, read for this page.
  const cache = useMemo<LineworkCache | null>(
    () => (reader ? createReaderLineworkCache(reader, { maxPages: 1 }) : null),
    [reader],
  )
  useEffect(() => {
    if (!cache) return
    cache.state(sourceIndex)
    return () => cache.clear()
  }, [cache, sourceIndex])
  const snapContent = useMemo(() => {
    if (!cache) return undefined
    // The snap menu's linework choices as saved (the dialog has no snap menu of its own).
    const lineworkOptions = readPdfLineworkSnapPreference(browserStorage())
    return lineworkSnapContent(cache, {
      pageIndex: (id) => (id === page.id ? sourceIndex : pdfPageSourceIndex(document, id)),
      lineworkOptions: () => lineworkOptions,
    })
  }, [cache, document, page.id, sourceIndex])

  const toBox = (p: Point2): Point2 => {
    const s = pageMmToShownMm(page, rotation, p)
    return { x: current.x + s.x * scale, y: current.y + s.y * scale }
  }
  const toPage = (b: Point2): Point2 =>
    shownMmToPageMm(page, rotation, {
      x: (b.x - current.x) / scale,
      y: (b.y - current.y) / scale,
    })
  const snapped = (b: Point2, free: boolean, pointerType: string) => {
    const point = toPage(b)
    if (free || scale <= 0) return { point, label: null }
    const result = pdfSnapPoint({
      document,
      pageId: page.id,
      point,
      mmPerPixel: 1 / scale,
      pointerType,
      ...(snapContent ? { content: snapContent } : {}),
    })
    return { point: result.point, label: result.label }
  }

  // Wheel zoom about the cursor (a native listener: React's wheel handler is passive).
  const viewRef = useRef(current)
  viewRef.current = current
  useEffect(() => {
    const element = boxRef.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const v = viewRef.current
      const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
      const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom * Math.exp(-event.deltaY * lines * 0.002)))
      const rect = element.getBoundingClientRect()
      const cx = event.clientX - rect.left
      const cy = event.clientY - rect.top
      const k = zoom / v.zoom
      setView({ zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k })
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const drag = useRef<{ id: number; start: Point2; view: PageViewState; panning: boolean } | null>(
    null,
  )
  const local = (event: React.PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const image = (drawn: DrawnImage | null, name: string) =>
    drawn && (
      <CanvasImage
        key={name}
        canvas={drawn.canvas}
        style={{
          left: current.x + drawn.rect.x * scale,
          top: current.y + drawn.rect.y * scale,
          width: drawn.rect.width * scale,
          height: drawn.rect.height * scale,
        }}
      />
    )

  return (
    <div
      ref={boxRef}
      data-align-page={page.id}
      className={cn(
        'relative h-80 touch-none overflow-hidden rounded-md border bg-muted select-none',
        onPick ? 'cursor-crosshair' : 'cursor-grab',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0 && event.button !== 1) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = {
          id: event.pointerId,
          start: local(event),
          view: current,
          panning: event.button === 1 || !onPick,
        }
      }}
      onPointerMove={(event) => {
        const at = local(event)
        const d = drag.current
        if (d && d.id === event.pointerId) {
          const dx = at.x - d.start.x
          const dy = at.y - d.start.y
          if (!d.panning && Math.hypot(dx, dy) > DRAG_PX) d.panning = true
          if (d.panning) {
            setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy })
            setHover(null)
            return
          }
        }
        if (!onPick) return
        const s = snapped(at, event.altKey, event.pointerType)
        setHover({ box: toBox(s.point), label: s.label })
      }}
      onPointerUp={(event) => {
        const d = drag.current
        drag.current = null
        if (!d || d.id !== event.pointerId || d.panning || !onPick) return
        onPick(snapped(local(event), event.altKey, event.pointerType).point)
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={() => setView(null)}
    >
      {fit > 0 && (
        <div
          className="absolute bg-white shadow-sm"
          style={{
            left: current.x,
            top: current.y,
            width: shown.widthMm * scale,
            height: shown.heightMm * scale,
          }}
        />
      )}
      {image(base, 'base')}
      {image(detail, 'detail')}
      <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        {points.map((point, i) => {
          const b = toBox(point)
          return (
            <g key={`${i}:${point.x},${point.y}`} data-align-marker={i + 1}>
              <line x1={b.x - 14} y1={b.y} x2={b.x + 14} y2={b.y} className="stroke-info" />
              <line x1={b.x} y1={b.y - 14} x2={b.x} y2={b.y + 14} className="stroke-info" />
              <circle
                cx={b.x + MARKER_RADIUS_PX + 3}
                cy={b.y - MARKER_RADIUS_PX - 3}
                r={MARKER_RADIUS_PX}
                className="fill-info"
              />
              <text
                x={b.x + MARKER_RADIUS_PX + 3}
                y={b.y - MARKER_RADIUS_PX - 3}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-info-foreground text-[11px] font-semibold"
              >
                {i + 1}
              </text>
            </g>
          )
        })}
        {hover && (
          <rect
            x={hover.box.x - 5}
            y={hover.box.y - 5}
            width={10}
            height={10}
            className={cn('fill-none', hover.label ? 'stroke-info' : 'stroke-muted-foreground')}
            strokeWidth={1.5}
          />
        )}
      </svg>
      {hover?.label && (
        <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-sm bg-background/90 px-1.5 py-0.5 text-xs">
          {hover.label}
        </span>
      )}
      {!reader && (
        <span className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
          Loading the page…
        </span>
      )}
    </div>
  )
}

/** A rendered canvas shown in the box, stretched to `style`. */
function CanvasImage({ canvas, style }: { canvas: HTMLCanvasElement; style: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = ref.current
    const ctx = target?.getContext('2d')
    if (!target || !ctx) return
    target.width = canvas.width
    target.height = canvas.height
    ctx.drawImage(canvas, 0, 0)
  }, [canvas])
  return <canvas ref={ref} className="pointer-events-none absolute" style={style} />
}
