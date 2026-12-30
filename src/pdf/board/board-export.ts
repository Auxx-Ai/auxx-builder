/**
 * Board export: the whole board or the selection to a PNG or to a one-page PDF at a chosen scale.
 * The PNG is drawn off screen: each clip's page through `drawClipPicture` (the clip renderer of the
 * canvas, with its page's markups when the clip shows them), clipped to its region; then connectors
 * (`paintExportConnectors`, `DB-2`'s painter with labels) and markups (`paintBoardMarkups`, the PDF
 * markup painter). The PDF is vector (DB19, `board-export-pdf.ts`): one page of the content's size
 * at the scale plus a margin, each clip's page embedded and cut to its region, connectors, strips
 * and annotations as paths and text; a clip whose PDF file cannot be embedded is drawn there as
 * this picture.
 *
 * Layout and bounds are pure (`boardExportLayout`, `boardExportBounds`); drawing needs a DOM
 * canvas and the clips' readers.
 */
import { PDFDocument } from 'pdf-lib'
import type { BoardDocument } from '../../board/document'
import { type Affine2, invertAffine, multiplyAffine } from '../../geometry/affine2'
import { boundsOf } from '../../geometry/vec2'
import { clipOutline, pageToBoard, regionBounds } from '../../board/geometry'
import { regionLoops } from '../../board/loops'
import { APP_NAME } from '../../config/app-edition'
import {
  boardItemFrame,
  clipItemFrame,
  type ResolvedConnector,
  resolveConnector,
} from '../../board/connectors'
import type { BoardBox, BoardClip, BoardConnector, BoardItem, BoardPoint } from '../../board/model'
import { loadFontMetricsFor, TEXT_FAMILIES } from '../../geometry/text-fonts'
import { MM_PER_POINT } from '../../units/paper'
import { findPdfPage } from '../model/page-versions'
import type { PdfPage } from '../model/document'
import { markupItemBounds, markupItemsOf, paintBoardMarkups } from './markups'
import { stripEdgeLabels, stripTotalLabel } from './perimeter-strip'
import { paintStrip } from './strip-drawing'
import { type ClipSource, drawClipPicture } from './clip-pictures'
import { paintConnector } from './connector-drawing'
import { paintClipMasks, traceLoops } from './canvas/clip-path'
import type { BoardPdfRasterClip } from './board-export-pdf'
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import type { PdfExportImageEditor } from '../export/image-editor'
import type { PdfDisplayUnits } from '../app/format'

/** Export limits and defaults; none changes saved data. */
export const BOARD_EXPORT = Object.freeze({
  /** Scales offered (paper mm per board mm) with their names. */
  scales: [
    { value: 2, label: '200%' },
    { value: 1, label: '100% (printed size)' },
    { value: 0.5, label: '50%' },
    { value: 0.25, label: '25%' },
  ] as readonly { value: number; label: string }[],
  /** Resolutions offered, dots per inch. */
  dpis: [96, 150, 200, 300] as readonly number[],
  defaultDpi: 150,
  marginMm: 10,
  /** The largest picture drawn: pixels on a side and in all; past them the resolution drops. */
  maxSidePx: 16_384,
  maxPixels: 120_000_000,
  /** A clip's page picture is drawn at most this many pixels on a side. */
  maxClipSidePx: 8_192,
  paper: '#ffffff',
})

export type BoardExportFormat = 'png' | 'pdf'
export interface BoardExportOptions {
  format: BoardExportFormat
  /** Paper mm per board mm (1: printed size). */
  scale: number
  dpi: number
  /** Only the selected items; else the whole board. */
  selectionOnly: boolean
}

/** Where the picture's pixels come from: the export's page and picture size. */
export interface BoardExportLayout {
  /** The PDF page, paper mm. */
  pageWidthMm: number
  pageHeightMm: number
  widthPx: number
  heightPx: number
  /** The resolution drawn, after the limits (dots per inch). */
  dpi: number
  /** Lower than asked because of the limits. */
  reduced: boolean
  /** Board mm → picture px, Y down. */
  toPx: Affine2
}

/** The page and picture of `bounds` (board mm) at `scale` and `dpi`, with `marginMm` around. */
export function boardExportLayout(
  bounds: BoardBox,
  scale: number,
  dpi: number,
  marginMm: number = BOARD_EXPORT.marginMm,
): BoardExportLayout {
  const pageWidthMm = bounds.width * scale + 2 * marginMm
  const pageHeightMm = bounds.height * scale + 2 * marginMm
  const pxPerPaperMmAsked = dpi / 25.4
  const limit = Math.min(
    BOARD_EXPORT.maxSidePx / Math.max(pageWidthMm, pageHeightMm),
    Math.sqrt(BOARD_EXPORT.maxPixels / (pageWidthMm * pageHeightMm)),
  )
  const pxPerPaperMm = Math.min(pxPerPaperMmAsked, limit)
  const pxPerBoardMm = pxPerPaperMm * scale
  const margin = marginMm * pxPerPaperMm
  return {
    pageWidthMm,
    pageHeightMm,
    widthPx: Math.max(1, Math.round(pageWidthMm * pxPerPaperMm)),
    heightPx: Math.max(1, Math.round(pageHeightMm * pxPerPaperMm)),
    dpi: pxPerPaperMm * 25.4,
    reduced: pxPerPaperMm < pxPerPaperMmAsked - 1e-9,
    toPx: [
      pxPerBoardMm,
      0,
      0,
      -pxPerBoardMm,
      margin - bounds.x * pxPerBoardMm,
      margin + (bounds.y + bounds.height) * pxPerBoardMm,
    ],
  }
}

/**
 * The items an export draws: the selected ones (in board order), or every item. A selection takes
 * the connectors between two selected items along (they join what is exported).
 */
export function boardExportItems(
  board: BoardDocument,
  selection: readonly string[] | null,
): BoardItem[] {
  if (!selection) return [...board.items]
  const chosen = new Set(selection)
  return board.items.filter(
    (item) =>
      chosen.has(item.id) ||
      (item.kind === 'connector' && chosen.has(item.from.itemId) && chosen.has(item.to.itemId)),
  )
}

/** What an export's connector painter needs besides the items (`exportBoard` gives it). */
export interface BoardExportConnectorContext {
  /** The board's connector style, for connectors without their own. */
  board: BoardDocument
  pageRotation(clip: BoardClip): number
  /** Picture px per CSS px at the export's resolution (on-screen minimum sizes scale with it). */
  dpr: number
}

/**
 * Connector drawing in an export (DB9, DB14): every exported connector whose two items are
 * exported, routed as on the board and painted by the board's painter (`paintConnector`: style,
 * line ends, the edge an edge anchor names, the label), after the clips and before the
 * annotations. `points` gives what the connectors reach, board mm, so the export's bounds hold
 * them. A connector whose source or target item is not exported is left out (it would dangle).
 */
export interface BoardExportConnectorHook {
  paint(
    ctx: CanvasRenderingContext2D,
    items: readonly BoardItem[],
    toPx: Affine2,
    context: BoardExportConnectorContext,
  ): void
  points(items: readonly BoardItem[], pageRotation: (clip: BoardClip) => number): BoardPoint[]
}

/** The exported connectors routed over the exported items (frames from `items` only). */
export function resolvedExportConnectors(
  items: readonly BoardItem[],
  pageRotation: (clip: BoardClip) => number,
): { connector: BoardConnector; route: ResolvedConnector }[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const frameOf = (id: string) => {
    const item = byId.get(id)
    if (!item || item.kind === 'connector') return null
    return item.kind === 'clip'
      ? clipItemFrame(item, item.placement, pageRotation(item))
      : boardItemFrame(item)
  }
  return items.flatMap((item) => {
    if (item.kind !== 'connector') return []
    const route = resolveConnector(item, frameOf)
    return route ? [{ connector: item, route }] : []
  })
}

export const paintExportConnectors: BoardExportConnectorHook = {
  paint(ctx, items, toPx, { board, pageRotation, dpr }) {
    const pxPerMm = Math.hypot(toPx[0], toPx[1])
    for (const { connector, route } of resolvedExportConnectors(items, pageRotation))
      paintConnector(ctx, route, {
        toDevice: toPx,
        pxPerMm,
        dpr,
        style: connector.style ?? board.settings.connectorStyle,
        selected: false,
        hovered: false,
        haloColor: 'transparent',
        dimmed: false,
      })
  },
  points: (items, pageRotation) =>
    resolvedExportConnectors(items, pageRotation).flatMap(({ route }) => [
      ...route.points,
      ...(route.edge ?? []),
    ]),
}

/** What `items` cover on the board, board mm, or null when nothing. */
export function boardExportBounds(
  items: readonly BoardItem[],
  pageRotation: (clip: BoardClip) => number,
  connectors: BoardExportConnectorHook = paintExportConnectors,
): BoardBox | null {
  const points: BoardPoint[] = []
  for (const item of items) {
    if (item.kind === 'clip')
      points.push(...clipOutline(item.source.region, item.placement, pageRotation(item)))
    else if (item.kind === 'markup') {
      const box = markupItemBounds(item)
      points.push({ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height })
    } else if (item.kind === 'strip') points.push(...(boardItemFrame(item)?.outline ?? []))
  }
  points.push(...connectors.points(items, pageRotation))
  if (!points.length) return null
  const box = boundsOf(points)
  return box.width > 0 && box.height > 0 ? box : null
}

/** The export's input: the board, what to draw, and how to read the clips' PDFs. */
export interface BoardExportInput {
  board: BoardDocument
  selection: readonly string[] | null
  options: BoardExportOptions
  /** A clip's PDF ready to draw, or why it cannot be. */
  source(documentId: string): Promise<ClipSource | string>
  connectors?: BoardExportConnectorHook
  /** A canvas of a size (tests pass a stand-in). */
  canvas?(width: number, height: number): HTMLCanvasElement
  /**
   * A stored file's bytes by asset id (the library's asset store): the clips' PDF files the vector
   * PDF embeds, and the pictures of stamps and images. Absent: the PDF draws clips as pictures.
   */
  assetBytes?(assetId: string): Promise<Uint8Array | null>
  /**
   * The bytes of the file a clip's page is embedded from, by its key (`ClipSource.contentOf`'s
   * `fileKey`: an asset id, or a sheet file's SHA-256 in project mode); absent: `assetBytes`.
   */
  fileBytes?(fileKey: string): Promise<Uint8Array | null>
  /** The text faces the PDF embeds (default the bundled ones, `browserFontSource`). */
  fonts?: PdfFontSource
  /** Edits image markups' pictures for the PDF (default `browserExportImageEditor` in a page). */
  imageEditor?: PdfExportImageEditor
  /** The board's display units (BA10): strips' paper lengths; absent: mm. */
  units?: PdfDisplayUnits
}

/**
 * The bytes of the file a clip's page is embedded from (`BoardExportInput.fileBytes`): the asset
 * store's, else a project's sheet file by its SHA-256 (`PdfSheetFileSource.bytes`).
 */
export const boardExportFileBytes =
  (
    assetBytes: (assetId: string) => Promise<Uint8Array | null>,
    sheetFileBytes?: (sha256: string) => Promise<Uint8Array | null>,
  ) =>
  async (fileKey: string): Promise<Uint8Array | null> =>
    (await assetBytes(fileKey).catch(() => null)) ??
    (sheetFileBytes ? await sheetFileBytes(fileKey).catch(() => null) : null)

/** The drawn export: the file and what was left out. */
export interface BoardExportResult {
  bytes: Blob | Uint8Array
  mime: string
  extension: 'png' | 'pdf'
  layout: BoardExportLayout
  /** Clips that could not be drawn, with the reason. */
  missing: string[]
}

export const BOARD_EXPORT_MESSAGES = Object.freeze({
  empty: 'Nothing to export: the board is empty.',
  emptySelection: 'Nothing to export: select clips or annotations first.',
  canvas: 'The picture could not be drawn.',
})

const newCanvas = (width: number, height: number) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/** Draws the export (DB14); throws with a message when there is nothing to draw. */
export async function exportBoard(input: BoardExportInput): Promise<BoardExportResult> {
  const { board, options } = input
  const connectors = input.connectors ?? paintExportConnectors
  const items = boardExportItems(board, options.selectionOnly ? input.selection : null)
  const sources = new Map<string, Promise<ClipSource | string>>()
  const sourceOf = (id: string) => {
    let found = sources.get(id)
    if (!found) sources.set(id, (found = input.source(id)))
    return found
  }
  // The page rotations the outlines need, read before the bounds.
  const rotations = new Map<string, number>()
  for (const item of items)
    if (item.kind === 'clip') {
      const source = await sourceOf(item.source.documentId)
      const page =
        typeof source === 'string' ? null : findPdfPage(source.document, item.source.pageId)
      rotations.set(item.id, page?.rotation ?? 0)
    }
  const rotation = (clip: BoardClip) => rotations.get(clip.id) ?? 0
  const bounds = boardExportBounds(items, rotation, connectors)
  if (!bounds)
    throw new Error(
      options.selectionOnly ? BOARD_EXPORT_MESSAGES.emptySelection : BOARD_EXPORT_MESSAGES.empty,
    )
  const layout = boardExportLayout(bounds, options.scale, options.dpi)
  if (options.format === 'pdf')
    return exportBoardPdf(input, items, bounds, layout, rotation, sourceOf)
  const canvas = (input.canvas ?? newCanvas)(layout.widthPx, layout.heightPx)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(BOARD_EXPORT_MESSAGES.canvas)
  ctx.fillStyle = BOARD_EXPORT.paper
  ctx.fillRect(0, 0, layout.widthPx, layout.heightPx)
  await loadFontMetricsFor(TEXT_FAMILIES).catch(() => [])
  const missing: string[] = []
  const pxPerBoardMm = Math.abs(layout.toPx[0])
  // Perimeter strips under the clips, labelled at their clip's page scale.
  for (const item of items) {
    if (item.kind !== 'strip') continue
    const clip = board.items.find(
      (other): other is BoardClip => other.kind === 'clip' && other.id === item.clipId,
    )
    const source = clip ? await sourceOf(clip.source.documentId) : null
    const document = source && typeof source !== 'string' ? source.document : null
    const pageId = clip?.source.pageId ?? ''
    paintStrip(ctx, item, {
      toDevice: layout.toPx,
      pxPerMm: pxPerBoardMm,
      dpr: layout.dpi / 96,
      labels: stripEdgeLabels(item, document, pageId, input.units),
      total: stripTotalLabel(item, document, pageId),
    })
  }
  for (const item of items) {
    if (item.kind !== 'clip') continue
    const source = await sourceOf(item.source.documentId)
    const name = item.name ?? item.source.viewRef?.title ?? 'A clip'
    if (typeof source === 'string') {
      missing.push(`${name}: ${source}`)
      continue
    }
    const page = findPdfPage(source.document, item.source.pageId)
    if (!page) {
      missing.push(`${name}: its page is no longer in its PDF.`)
      continue
    }
    const part = regionBounds(item.source.region)
    const level = Math.min(
      pxPerBoardMm * item.placement.zoom,
      BOARD_EXPORT.maxClipSidePx / Math.max(part.width, part.height),
    )
    try {
      const picture = await drawClipPicture({
        document: source.document,
        page,
        content: await source.contentOf(page.id),
        part,
        level,
        markups: item.showMarkups,
      })
      const toDevice = multiplyAffine(
        layout.toPx,
        pageToBoard(item.source.region, item.placement, rotation(item)),
      )
      ctx.save()
      ctx.setTransform(...toDevice)
      ctx.beginPath()
      // Every loop, even-odd: holes stay open (DB22).
      traceLoops(ctx, regionLoops(item.source.region))
      ctx.clip('evenodd')
      ctx.setTransform(...multiplyAffine(toDevice, invertAffine(picture.toPx)))
      ctx.drawImage(picture.canvas, 0, 0)
      // Masks over the page and its markups (DB23).
      paintClipMasks(ctx, item.masks, toDevice, {
        paper: BOARD_EXPORT.paper,
        devicePxPerBoardMm: pxPerBoardMm,
      })
      ctx.restore()
      picture.canvas.width = 0
      picture.canvas.height = 0
    } catch (error) {
      missing.push(`${name}: ${error instanceof Error ? error.message : 'not drawn.'}`)
    }
  }
  ctx.save()
  connectors.paint(ctx, items, layout.toPx, {
    board,
    pageRotation: rotation,
    dpr: layout.dpi / 96,
  })
  ctx.restore()
  paintBoardMarkups(ctx, markupItemsOf(items), layout.toPx)
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  canvas.width = 0
  canvas.height = 0
  if (!png) throw new Error(BOARD_EXPORT_MESSAGES.canvas)
  return { bytes: png, mime: 'image/png', extension: 'png', layout, missing }
}

/**
 * The vector PDF (DB19, `writeBoardPdf`). A clip whose PDF cannot be embedded is drawn as its
 * picture at the export's resolution; `layout.reduced` then tells whether that picture was limited.
 */
async function exportBoardPdf(
  input: BoardExportInput,
  items: readonly BoardItem[],
  bounds: BoardBox,
  layout: BoardExportLayout,
  rotation: (clip: BoardClip) => number,
  sourceOf: (documentId: string) => Promise<ClipSource | string>,
): Promise<BoardExportResult> {
  const { board, options } = input
  const pxPerBoardMm = Math.abs(layout.toPx[0])
  const fonts = input.fonts ?? (await import('../../integrations/pdf/fonts')).browserFontSource()
  const imageEditor =
    input.imageEditor ??
    (typeof document === 'undefined'
      ? undefined
      : (await import('../export/image-editor')).browserExportImageEditor())
  const raster = async (
    clip: BoardClip,
    source: ClipSource,
    page: PdfPage,
  ): Promise<BoardPdfRasterClip | string> => {
    if (typeof document === 'undefined' && !input.canvas) return 'its PDF file is not available.'
    const part = regionBounds(clip.source.region)
    const level = Math.min(
      pxPerBoardMm * clip.placement.zoom,
      BOARD_EXPORT.maxClipSidePx / Math.max(part.width, part.height),
    )
    const picture = await drawClipPicture({
      document: source.document,
      page,
      content: await source.contentOf(page.id),
      part,
      level,
      markups: clip.showMarkups,
    })
    const blob = await new Promise<Blob | null>((resolve) =>
      picture.canvas.toBlob(resolve, 'image/png'),
    )
    const { width, height } = picture.canvas
    picture.canvas.width = 0
    picture.canvas.height = 0
    if (!blob) return BOARD_EXPORT_MESSAGES.canvas
    return { png: new Uint8Array(await blob.arrayBuffer()), width, height, toPx: picture.toPx }
  }
  await loadFontMetricsFor(TEXT_FAMILIES).catch(() => [])
  // pdf-lib's writer and fontkit load on the first PDF export.
  const { writeBoardPdf } = await import('./board-export-pdf')
  const result = await writeBoardPdf({
    board,
    items,
    bounds,
    pageWidthMm: layout.pageWidthMm,
    pageHeightMm: layout.pageHeightMm,
    marginMm: BOARD_EXPORT.marginMm,
    ...(input.units && { units: input.units }),
    scale: options.scale,
    pageRotation: rotation,
    source: sourceOf,
    ...(input.assetBytes ? { assetBytes: input.assetBytes } : {}),
    ...(input.fileBytes ? { fileBytes: input.fileBytes } : {}),
    fonts,
    ...(imageEditor ? { imageEditor } : {}),
    connectors: input.connectors ?? paintExportConnectors,
    raster,
  })
  return {
    bytes: result.bytes,
    mime: 'application/pdf',
    extension: 'pdf',
    // Vector content has no resolution: only pictures of clips can have been limited.
    layout: { ...layout, reduced: layout.reduced && result.rasterClips > 0 },
    missing: result.missing,
  }
}

/** A one-page PDF of the page size with `png` over the whole page. */
export async function onePagePdf(
  png: Uint8Array,
  layout: Pick<BoardExportLayout, 'pageWidthMm' | 'pageHeightMm'>,
  title: string,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  pdf.setCreator(APP_NAME)
  const width = layout.pageWidthMm / MM_PER_POINT
  const height = layout.pageHeightMm / MM_PER_POINT
  const page = pdf.addPage([width, height])
  const image = await pdf.embedPng(png)
  page.drawImage(image, { x: 0, y: 0, width, height })
  return pdf.save()
}

/** The export's file name: the board's name and its extension. */
export const boardExportFileName = (name: string, extension: string) =>
  `${(name.trim() || 'Detail board').replace(/[\\/:*?"<>|]+/g, '-')}.${extension}`
