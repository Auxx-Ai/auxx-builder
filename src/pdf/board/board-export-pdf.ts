/**
 * The board's vector PDF export (`DB-R`): one page of the content's size at the scale plus the
 * margin, written with pdf-lib, with nothing drawn as a picture that can be drawn as content:
 *
 * - **Clips:** each source page embedded once as a form XObject (`embedPages`, one per file so the
 *   pages share their resources), taken from the file the page's content resolution names
 *   (`ClipSource.contentOf`: a sheet file in project mode), else the PDF's own file, drawn under
 *   the clip's page → board → paper matrix (`pageToBoard`: clip rotation, zoom, the page's
 *   `/Rotate`) and cut to the clip's region with the shared region cut
 *   (`src/pdf/tools/snapshot/region-cut.ts`, as Snapshot): loops, holes and masks
 *   (`clipRegionCut`). A clip that shows its page's markups gets them as their export appearances
 *   (`flattenedMarkupOperators`, as Export PDF flattened) under the same matrix, inside the cut.
 * - **Connectors and perimeter strips:** the board's own painters (`paintConnector` through the
 *   connector hook, `paintStrip`) drawing into a PDF canvas recorder (`pdf-canvas.ts`), so the
 *   look is the canvas's: widths, dashes, line ends, labels.
 * - **Markups:** their PDF export appearances (`markupAppearance`) in the board's
 *   own space.
 *
 * A clip whose PDF file cannot be read by pdf-lib (missing bytes, an encrypted file) is drawn as
 * a picture (`raster`), cut the same way; the file's own annotations (form widgets) are not part of
 * an embedded page.
 */
import fontkitModule from '@pdf-lib/fontkit'
import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  PDFName,
  type PDFOperator,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib'
import type { BoardDocument } from '../../board/document'
import { pageToBoard } from '../../board/geometry'
import { regionLoops } from '../../board/loops'
import { APP_NAME } from '../../config/app-edition'
import { type Affine2, applyAffine, invertAffine, multiplyAffine } from '../../geometry/affine2'
import type {
  BoardBox,
  BoardClip,
  BoardItem,
  BoardLineStyle,
  BoardLoop,
  BoardMask,
  BoardRegion,
} from '../../board/model'
import {
  familyFaceFonts,
  fontByFace,
  registerPdfFontkit,
} from '../../integrations/pdf/embedded-fonts'
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import { mmPerUserUnit } from '../../integrations/pdf/page-geometry'
import { MM_PER_POINT } from '../../units/paper'
import { markupAppearance } from '../export/appearance'
import { flattenedMarkupOperators } from '../export/flatten'
import type { PdfExportImageEditor } from '../export/image-editor'
import { pageSpace, pdfLibPageFrame } from '../export/page-space'
import { exportPictures } from '../export/pictures'
import { markupsInDrawOrder } from '../markups/geometry/hits'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { findPdfPage } from '../model/page-versions'
import {
  type RegionCut,
  type RegionCutTarget,
  type RegionLoop,
  type RegionOutlineStyle,
  regionCutDrawable,
  regionCutOperators,
} from '../tools/snapshot/region-cut'
import { itemMarkup, markupItemsOf } from './markups'
import { BOARD_DASHES } from './connector-drawing'
import type { BoardExportConnectorHook } from './board-export'
import type { ClipSource } from './clip-pictures'
import { PDF_CANVAS_PX_PER_CSS_PX, PdfCanvasRecorder } from './pdf-canvas'
import { stripEdgeLabels, stripTotalLabel } from './perimeter-strip'
import type { PdfDisplayUnits } from '../app/format'
import { paintStrip } from './strip-drawing'

/** Loops as the cut takes them: straight ones as polylines, ones with arcs as arc chains. */
const cutLoops = (loops: readonly BoardLoop[]): RegionLoop[] =>
  loops.map((loop) =>
    loop.some((v) => v.bulge !== undefined)
      ? { kind: 'arcs', vertices: loop.map((v) => ({ ...v })) }
      : { kind: 'polyline', points: loop.map((v) => ({ x: v.x, y: v.y })) },
  )

/**
 * A clip's region and masks as the cut takes them (DB22, DB23): every loop of the region
 * (even-odd, so a loop inside another is a hole; arcs kept as arcs), and each mask's loops filled
 * paper white with its outline. A mask's outline width and dashes are board mm, the cut's page mm:
 * divided by the clip's `zoom`.
 */
export function clipRegionCut(
  region: BoardRegion,
  masks: readonly BoardMask[] = [],
  zoom = 1,
): RegionCut {
  return {
    loops: cutLoops(regionLoops(region)),
    fillRule: 'evenodd',
    ...(masks.length && {
      masks: masks.map((mask) => ({
        loops: cutLoops(mask.loops),
        outline: mask.outline ? maskOutlineStyle(mask.outline, zoom) : null,
      })),
    }),
  }
}

/** A mask's board line style as the cut's outline, page mm at `zoom`. */
export function maskOutlineStyle(style: BoardLineStyle, zoom: number): RegionOutlineStyle {
  const widthMm = style.widthMm / zoom
  return {
    color: style.color,
    widthMm,
    ...(style.dash !== 'solid' && {
      dashMm: BOARD_DASHES.style[style.dash].map((dash) => dash * Math.max(widthMm, 1e-3)),
    }),
    ...(style.opacity !== undefined && { opacity: style.opacity }),
  }
}

/** A clip drawn as a picture: a PNG and the map from page mm to its pixels (Y down). */
export interface BoardPdfRasterClip {
  png: Uint8Array
  width: number
  height: number
  /** Page mm → picture px. */
  toPx: Affine2
}

export interface BoardPdfInput {
  board: BoardDocument
  /** What is exported, in board order (`boardExportItems`). */
  items: readonly BoardItem[]
  /** What `items` cover, board mm. */
  bounds: BoardBox
  /** The page, paper mm. */
  pageWidthMm: number
  pageHeightMm: number
  marginMm: number
  /** Paper mm per board mm. */
  scale: number
  pageRotation(clip: BoardClip): number
  source(documentId: string): Promise<ClipSource | string>
  /** A stored file's bytes (a source PDF, a stamp's picture); absent: every clip is a picture. */
  assetBytes?(assetId: string): Promise<Uint8Array | null>
  /**
   * The bytes of the file a clip's page is embedded from, by its key (a library asset id, or a
   * sheet file's SHA-256 in project mode, `PageContent.fileKey`); absent: `assetBytes`.
   */
  fileBytes?(fileKey: string): Promise<Uint8Array | null>
  fonts: PdfFontSource
  imageEditor?: PdfExportImageEditor
  connectors: BoardExportConnectorHook
  /** A clip as a picture, when its PDF cannot be embedded; a string: why it cannot be drawn. */
  raster?(clip: BoardClip, source: ClipSource, page: PdfPage): Promise<BoardPdfRasterClip | string>
  /** The board's display units (BA10): strips' paper lengths; absent: mm. */
  units?: PdfDisplayUnits
}

export interface BoardPdfResult {
  bytes: Uint8Array
  /** Clips that could not be drawn, with the reason. */
  missing: string[]
  /** How many clips were drawn as pictures. */
  rasterClips: number
}

/** A source PDF read by pdf-lib once per export, or why it cannot be. */
type LoadedSource = { pdf: PDFDocument } | { refusal: string }

/** The file a clip's page is embedded from and the page's index there. */
interface EmbedFile {
  fileKey: string
  index: number
}

/**
 * The file `page` of `source` is embedded from: its content resolution's when that names another
 * file than the document's own (a sheet file of a project), else the document's source file at the
 * page's `sourceIndex`, as before (its drawing copy or form drawn in is not what is embedded).
 */
/** The key of a document's own drawn file (`fileKeyOf`, written out: the store loads commands). */
const ownFileKey = (document: PdfDocument): string =>
  `${document.source.drawingAssetId ?? document.source.assetId}${document.records.form ? '#owned-form' : ''}`

async function embedFileOf(source: ClipSource, page: PdfPage): Promise<EmbedFile> {
  const own = { fileKey: source.document.source.assetId, index: page.sourceIndex }
  const content = source.contentOf ? await source.contentOf(page.id).catch(() => null) : null
  if (!content || content.fileKey === ownFileKey(source.document)) return own
  return { fileKey: content.fileKey, index: content.sourceIndex }
}

const clipName = (clip: BoardClip) => clip.name ?? clip.source.viewRef?.title ?? 'A clip'

/** The markups a clip shows of its page (DB5): visible layers, draw order, as the canvas. */
function shownMarkups(document: PdfDocument, page: PdfPage): PdfMarkup[] {
  const hidden = new Set(document.layers.filter((layer) => !layer.visible).map((l) => l.id))
  return markupsInDrawOrder({
    id: page.id,
    markups: document.records.markups,
    hiddenLayerIds: hidden,
  }).filter((markup) => markup.kind !== 'link' && markup.kind !== 'zone')
}

const cm = (m: Affine2) => concatTransformationMatrix(m[0], m[1], m[2], m[3], m[4], m[5])

/** Writes the board's vector PDF. */
export async function writeBoardPdf(input: BoardPdfInput): Promise<BoardPdfResult> {
  const { board, items, bounds, scale } = input
  const out = await PDFDocument.create()
  out.setTitle(board.name)
  out.setCreator(APP_NAME)
  registerPdfFontkit(out, fontkitModule)
  const widthPt = input.pageWidthMm / MM_PER_POINT
  const heightPt = input.pageHeightMm / MM_PER_POINT
  const page = out.addPage([widthPt, heightPt])
  const fontOf = fontByFace(familyFaceFonts(out, input.fonts))

  // Board mm → paper points, Y up (the page) and Y down (the canvas painters' device).
  const k = scale / MM_PER_POINT
  const ox = (input.marginMm - bounds.x * scale) / MM_PER_POINT
  const oy = (input.marginMm - bounds.y * scale) / MM_PER_POINT
  const toPt: Affine2 = [k, 0, 0, k, ox, oy]
  const toDevice: Affine2 = [k, 0, 0, -k, ox, heightPt - oy]

  // Faces the painters write (connector labels bold, strip labels regular), embedded only if used.
  const labels = items.some((item) => item.kind === 'connector' && !!item.label)
  const strips = items.some((item) => item.kind === 'strip')
  const recorder = new PdfCanvasRecorder(out, page, heightPt, {
    ...(labels ? { bold: await fontOf('bold') } : {}),
    ...(strips ? { regular: await fontOf('regular') } : {}),
  })
  const ctx = recorder.context()
  const ops: PDFOperator[] = []
  const missing: string[] = []
  let rasterClips = 0

  const sources = new Map<string, Promise<ClipSource | string>>()
  const sourceOf = (id: string) => {
    let found = sources.get(id)
    if (!found) sources.set(id, (found = input.source(id)))
    return found
  }

  // Perimeter strips (DB16) under the clips, labelled at their clip's page scale.
  for (const item of items) {
    if (item.kind !== 'strip') continue
    const clip = board.items.find(
      (other): other is BoardClip => other.kind === 'clip' && other.id === item.clipId,
    )
    const source = clip ? await sourceOf(clip.source.documentId) : null
    const document = source && typeof source !== 'string' ? source.document : null
    const pageId = clip?.source.pageId ?? ''
    paintStrip(ctx, item, {
      toDevice,
      pxPerMm: k,
      dpr: PDF_CANVAS_PX_PER_CSS_PX,
      labels: stripEdgeLabels(item, document, pageId, input.units),
      total: stripTotalLabel(item, document, pageId),
    })
  }
  ops.push(...recorder.take())

  // Clips: resolve their pages, then embed each source PDF's pages at once.
  const clips: { clip: BoardClip; source: ClipSource; page: PdfPage; file: EmbedFile }[] = []
  for (const item of items) {
    if (item.kind !== 'clip') continue
    const source = await sourceOf(item.source.documentId)
    if (typeof source === 'string') {
      missing.push(`${clipName(item)}: ${source}`)
      continue
    }
    const sourcePage = findPdfPage(source.document, item.source.pageId)
    if (!sourcePage) {
      missing.push(`${clipName(item)}: its page is no longer in its PDF.`)
      continue
    }
    clips.push({
      clip: item,
      source,
      page: sourcePage,
      file: await embedFileOf(source, sourcePage),
    })
  }
  const loaded = new Map<string, Promise<LoadedSource>>()
  const fileBytes = input.fileBytes ?? input.assetBytes
  const load = (fileKey: string) => {
    let found = loaded.get(fileKey)
    if (!found) {
      found = (async (): Promise<LoadedSource> => {
        const bytes = fileBytes ? await fileBytes(fileKey).catch(() => null) : null
        if (!bytes) return { refusal: 'its PDF file is not available.' }
        try {
          return { pdf: await PDFDocument.load(bytes, { updateMetadata: false }) }
        } catch {
          return { refusal: 'its PDF file could not be read.' }
        }
      })()
      loaded.set(fileKey, found)
    }
    return found
  }
  /** Embedded source pages by file key and page index: the form and its source page. */
  const forms = new Map<string, { name: PDFName | null; page: PDFPage }>()
  const formKey = (fileKey: string, index: number) => `${fileKey}#${index}`
  const byFile = new Map<string, Set<number>>()
  for (const { file } of clips) {
    const indexes = byFile.get(file.fileKey) ?? new Set<number>()
    indexes.add(file.index)
    byFile.set(file.fileKey, indexes)
  }
  for (const [assetId, indexes] of byFile) {
    const source = await load(assetId)
    if (!('pdf' in source)) continue
    const pages = [...indexes]
      .filter((index) => index >= 0 && index < source.pdf.getPageCount())
      .map((index) => ({ index, page: source.pdf.getPage(index) }))
    // Pages with content are embedded (pdf-lib refuses a page without `/Contents`); a page's
    // annotations are not drawn by its form and are not copied along.
    const withContent = pages.filter(({ page: p }) => !!p.node.Contents())
    for (const { page: p } of withContent) p.node.delete(PDFName.of('Annots'))
    try {
      const embeddedPages = await out.embedPages(
        withContent.map(({ page: p }) => p),
        withContent.map(({ page: p }) => {
          const [x0, y0, x1, y1] = pdfLibPageFrame(p).view
          return { left: x0, bottom: y0, right: x1, top: y1 }
        }),
        withContent.map(() => [1, 0, 0, 1, 0, 0]),
      )
      withContent.forEach(({ index }, i) => {
        forms.set(formKey(assetId, index), {
          name: page.node.newXObject('Page', embeddedPages[i].ref),
          page: withContent[i].page,
        })
      })
      for (const form of embeddedPages) await form.embed()
    } catch {
      continue
    }
    for (const { index, page: p } of pages)
      if (!forms.has(formKey(assetId, index)))
        forms.set(formKey(assetId, index), { name: null, page: p })
  }

  // Mask outlines with an opacity (DB23): one graphics state per opacity on the page.
  const opacityStates = new Map<number, string>()
  const opacityState = (opacity: number) => {
    let name = opacityStates.get(opacity)
    if (!name) {
      const state = out.context.obj({ Type: 'ExtGState', CA: opacity, ca: opacity })
      name = page.node.newExtGState('Mask', out.context.register(state)).decodeText()
      opacityStates.set(opacity, name)
    }
    return name
  }
  const pictureOf = exportPictures(out, input.assetBytes, {
    ...(input.imageEditor ? { editor: input.imageEditor } : {}),
  })
  for (const { clip, source, page: sourcePage, file } of clips) {
    const region = clip.source.region
    const mmToPt = multiplyAffine(
      toPt,
      pageToBoard(region, clip.placement, input.pageRotation(clip)),
    )
    const cut = clipRegionCut(region, clip.masks, clip.placement.zoom)
    if (!regionCutDrawable(cut)) continue
    const target: RegionCutTarget = {
      toTarget: (p) => applyAffine(mmToPt, p),
      unitsPerMm: Math.sqrt(Math.abs(mmToPt[0] * mmToPt[3] - mmToPt[1] * mmToPt[2])),
      opacityState,
    }
    const form = forms.get(formKey(file.fileKey, file.index))
    const content: PDFOperator[] = []
    if (form) {
      // Source user space → page mm → board → paper.
      const frame = pdfLibPageFrame(form.page)
      const mm = mmPerUserUnit(frame)
      const x0 = Math.min(frame.view[0], frame.view[2])
      const y0 = Math.min(frame.view[1], frame.view[3])
      const userToPt = multiplyAffine(mmToPt, [mm, 0, 0, mm, -x0 * mm, -y0 * mm])
      content.push(pushGraphicsState(), cm(userToPt))
      if (form.name) content.push(drawObject(form.name))
      if (clip.showMarkups) {
        const markups = shownMarkups(source.document, sourcePage)
        if (markups.length)
          content.push(
            ...(await flattenedMarkupOperators(
              out,
              page,
              markups,
              pageSpace(frame),
              fontOf,
              source.document,
              { pictureOf },
            )),
          )
      }
      content.push(popGraphicsState())
    } else {
      const reason = (await load(file.fileKey)) as { refusal?: string }
      const picture = input.raster
        ? await input
            .raster(clip, source, sourcePage)
            .catch((error: unknown) => (error instanceof Error ? error.message : 'not drawn.'))
        : (reason.refusal ?? 'its PDF file is not available.')
      if (typeof picture === 'string') {
        missing.push(`${clipName(clip)}: ${picture}`)
        continue
      }
      rasterClips++
      const image = await out.embedPng(picture.png)
      const name = page.node.newXObject('Picture', image.ref)
      // The unit square → picture px (Y down) → page mm → paper.
      const unitToPx: Affine2 = [picture.width, 0, 0, -picture.height, 0, picture.height]
      const matrix = multiplyAffine(mmToPt, multiplyAffine(invertAffine(picture.toPx), unitToPx))
      content.push(pushGraphicsState(), cm(matrix), drawObject(name), popGraphicsState())
    }
    ops.push(...regionCutOperators(cut, target, content))
  }

  // Connectors (DB9) over the clips, under the annotations.
  input.connectors.paint(ctx, items, toDevice, {
    board,
    pageRotation: input.pageRotation,
    dpr: PDF_CANVAS_PX_PER_CSS_PX,
  })
  ops.push(...recorder.take())

  // Markups (DB13, BA1) as their appearances, in a space where board mm are paper points.
  const annotations = markupItemsOf(items)
  if (annotations.length) {
    const boardSpace = pageSpace({
      view: [ox, oy, ox + widthPt, oy + heightPt],
      userUnit: 1 / scale,
    })
    for (const annotation of annotations) {
      const { ref } = await markupAppearance(out, itemMarkup(annotation), boardSpace, fontOf)
      const name = page.node.newXObject('Markup', ref)
      ops.push(pushGraphicsState(), drawObject(name), popGraphicsState())
    }
  }

  page.node.addContentStream(out.context.register(out.context.contentStream(ops)))
  return { bytes: await out.save(), missing, rasterClips }
}
