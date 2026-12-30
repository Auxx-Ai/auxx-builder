/**
 * Links as `/Link` annotations (brief `P5-e`), written by Export with annotations only (a flattened
 * export writes none, L1):
 *
 * - **Page action:** `/A /GoTo` to an explicit destination of the exported page: `/XYZ left top
 *   zoom` for a view (its `centerMm` as `left top`, the import's convention in
 *   `src/pdf/import/links.ts`), `/Fit` otherwise. A link whose target page is not exported is not
 *   written (an export of some pages, or a deleted page). In a project (`targets.pages`) a link to
 *   an earlier revision of a sheet goes to the sheet's current page, and one to a sheet exported to
 *   another file is `/GoToR` to that file's name.
 * - **Document action:** `/A /GoToR` with a file specification (`/F` and `/UF`) relative to the
 *   exported file: the target's exported file name (`<name>.pdf` of the library document,
 *   `options.linkFileNames`; else the link's `fileName`) in the folder of `relativePath`, and
 *   `/D [pageIndex /Fit]` (page 0 without one; `/D` is required). Export set (S5) writes the
 *   members beside each other: a link to a member names its exported file alone (`beside`).
 * - **URL action:** `/A /URI`.
 *
 * The hotspot is `/Rect` (its bounding box) and, unless it is an unturned rectangle or an ellipse,
 * `/QuadPoints`: a turned rectangle's corners, a polygon of four points as one quad, a convex
 * polygon as a fan of quads, any other polygon as its triangles (a quad with its last corner
 * repeated).
 *
 * **Regions and look**: a region (LK6) is written as `/FitR left bottom right top`: on a `/GoTo` in
 * the target page's user space, on a `/GoToR` in points from the other file's origin (its pages are
 * not known here; the import reads it back alike). The look (LK10): `/H` (`/N` none, `/O` outline,
 * `/I` invert) on every link; Hidden, and a look with nothing to draw (no line color or width, no
 * fill), is `/Border [0 0 0]` with no appearance; Outline and Underline are `/BS` (`/W` width in
 * points, `/S` `/S` solid, `/D` with the `/D` dash of the line pattern, `/U` underline) and `/C`;
 * Highlight is `/Border [0 0 0]` with `/IC` and `/FillOpacity` (read back by our import; no `/Link`
 * key holds a fill). Every visible look also gets an appearance stream (`/AP /N`) drawing it, so
 * viewers show what the app shows: its `/BBox` is the `/Rect`, so a line is drawn inside the
 * hotspot (twice the width, clipped to the hotspot), where the app centers it on the outline.
 */
import {
  clip,
  closePath,
  endPath,
  fill,
  lineTo,
  moveTo,
  type PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  setDashPattern,
  setFillingRgbColor,
  setGraphicsState,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
} from 'pdf-lib'
import { ShapeUtils, Vector2 } from 'three'
import type { Point2 } from '../../geometry/vec2'
import { fileNameOfSpecification } from '../import/links'
import type { PdfDocument, PdfPage } from '../model/document'
import { MM_PER_POINT } from '../../units/paper'
import {
  isLinkRegion,
  linkCenterView,
  type PdfLinkAction,
  type PdfLinkBoxMm,
  type PdfLinkGeometry,
  type PdfLinkHover,
} from '../model/link'
import type { PdfMarkupOfKind } from '../model/markup'
import { boxCorners, markupsInDrawOrder } from '../markups/geometry'
import { markupDashMm } from '../markups/geometry/dash'
import { linkHotspotRing, linkUnderline } from '../markups/geometry/link-look'
import { rgbOf } from './appearance'
import type { AnnotationCarry } from './annotations'
import { ANNOTATION_FLAG_LOCKED } from './annotations'
import type { LinkPageFollow, PdfMarkupExportOptions } from './options'
import { type PageSpace, pageSpace, pdfLibPageFrame } from './page-space'

export type PdfLinkMarkup = PdfMarkupOfKind<'link'>

/** The annotation flag Print (ISO 32000 table 165). */
const FLAG_PRINT = 4

/** Where links point in the export file. */
export interface LinkExportTargets {
  /** The exported page of a document page, or null when the export leaves it out. */
  pageOf(pageId: string): PDFPage | null
  /** The exported file name of a library document by id (`options.linkFileNames`). */
  fileNames?: ReadonlyMap<string, string>
  /** Documents exported beside this file (Export set): their name without a folder. */
  beside?: ReadonlySet<string>
  /** Page links followed to the current revision, in this file or another. */
  pages?: LinkPageFollow
}

/** The links `options` include on `page` (status and layer filters), in drawing order. */
export function exportedLinks(
  document: PdfDocument,
  page: PdfPage,
  options: Pick<PdfMarkupExportOptions, 'statusIds' | 'layerIds'>,
): PdfLinkMarkup[] {
  const statuses = options.statusIds ? new Set(options.statusIds) : null
  const layers = options.layerIds ? new Set(options.layerIds) : null
  return markupsInDrawOrder({ id: page.id, markups: document.records.markups }).filter(
    (markup): markup is PdfLinkMarkup =>
      markup.kind === 'link' &&
      (!statuses || statuses.has(markup.statusId)) &&
      (!layers || layers.has(markup.layerId)),
  )
}

/** The `/GoToR` file specification of a document action. */
export function linkFileSpecification(
  action: Extract<PdfLinkAction, { kind: 'document' }>,
  fileNames?: ReadonlyMap<string, string>,
  beside?: ReadonlySet<string>,
): string {
  const exported = action.documentId ? fileNames?.get(action.documentId) : undefined
  if (!exported) return action.relativePath ?? action.fileName
  if (action.documentId && beside?.has(action.documentId)) return exported
  const path = action.relativePath ?? ''
  const folder = path.slice(0, Math.max(0, path.lastIndexOf(fileNameOfSpecification(path))))
  return `${folder}${exported}`
}

const round = (value: number) => Math.round(value * 1e4) / 1e4

/** A box in page mm as `left bottom right top` in the page's user space. */
function userBox(space: PageSpace, box: PdfLinkBoxMm): [number, number, number, number] {
  const a = space.toUser({ x: box.minX, y: box.minY })
  const b = space.toUser({ x: box.maxX, y: box.maxY })
  return [
    round(Math.min(a.x, b.x)),
    round(Math.min(a.y, b.y)),
    round(Math.max(a.x, b.x)),
    round(Math.max(a.y, b.y)),
  ]
}

/** The action keys of a link (`/A`), or null when its target is not in the export. */
export function linkActionEntries(
  action: PdfLinkAction,
  targets: LinkExportTargets,
): Record<string, unknown> | null {
  switch (action.kind) {
    case 'page': {
      // L8: the sheet's current revision, else the link's own page.
      const followed = targets.pages?.follow(action.pageId) ?? action.pageId
      const page = targets.pageOf(followed) ?? targets.pageOf(action.pageId)
      if (!page) {
        const file = targets.pages?.fileOf?.(followed)
        return file ? otherFileEntries(file, action.view) : null
      }
      if (action.view && isLinkRegion(action.view)) {
        const space = pageSpace(pdfLibPageFrame(page))
        return { A: { S: 'GoTo', D: [page.ref, 'FitR', ...userBox(space, action.view.boxMm)] } }
      }
      const view = linkCenterView(action.view)
      if (!view) return { A: { S: 'GoTo', D: [page.ref, 'Fit'] } }
      const point = pageSpace(pdfLibPageFrame(page)).toUser(view.centerMm)
      return { A: { S: 'GoTo', D: [page.ref, 'XYZ', point.x, point.y, view.zoom] } }
    }
    case 'document': {
      const file = linkFileSpecification(action, targets.fileNames, targets.beside)
      return {
        A: {
          S: 'GoToR',
          F: { Type: 'Filespec', F: PDFString.of(file), UF: PDFHexString.fromText(file) },
          D: action.region
            ? [
                action.pageIndex ?? 0,
                'FitR',
                ...[
                  action.region.boxMm.minX,
                  action.region.boxMm.minY,
                  action.region.boxMm.maxX,
                  action.region.boxMm.maxY,
                ].map((mm) => round(mm / MM_PER_POINT)),
              ]
            : [action.pageIndex ?? 0, 'Fit'],
        },
      }
    }
    case 'url':
      return { A: { S: 'URI', URI: PDFString.of(action.url) } }
  }
}

/**
 * A page link to a page of another exported file: `/GoToR` to the file's name alone (written beside
 * this one), at its page with the link's region (`/FitR` in points, as a document link's) or
 * fitted.
 */
function otherFileEntries(
  file: { fileName: string; pageIndex: number },
  view: Extract<PdfLinkAction, { kind: 'page' }>['view'],
): Record<string, unknown> {
  const region = view && isLinkRegion(view) ? view : null
  return {
    A: {
      S: 'GoToR',
      F: {
        Type: 'Filespec',
        F: PDFString.of(file.fileName),
        UF: PDFHexString.fromText(file.fileName),
      },
      D: region
        ? [
            file.pageIndex,
            'FitR',
            ...[region.boxMm.minX, region.boxMm.minY, region.boxMm.maxX, region.boxMm.maxY].map(
              (mm) => round(mm / MM_PER_POINT),
            ),
          ]
        : [file.pageIndex, 'Fit'],
    },
  }
}

/** Whether a closed polygon turns one way only (counterclockwise or clockwise). */
function isConvex(points: readonly Point2[]): boolean {
  let sign = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const c = points[(i + 2) % points.length]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-12) continue
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return false
  }
  return true
}

/**
 * A polygon as quads, each lower-left, lower-right, upper-right, upper-left in the order the
 * import reads them (`quadOf`): a convex polygon as a fan of quads from its first point (four
 * points as one quad, when its last point is not below its first, so the import reads the same
 * order back), any other as its triangles with the last corner repeated.
 */
export function polygonQuads(points: readonly Point2[]): Point2[][] {
  if (isConvex(points) && (points.length !== 4 || points[3].y >= points[0].y)) {
    const quads: Point2[][] = []
    for (let i = 1; i + 1 < points.length; i += 2) {
      const last = points[Math.min(i + 2, points.length - 1)]
      quads.push([points[0], points[i], points[i + 1], last])
    }
    return quads
  }
  const contour = points.map((p) => new Vector2(p.x, p.y))
  return ShapeUtils.triangulateShape(contour, []).map(([a, b, c]) => [
    points[a],
    points[b],
    points[c],
    points[c],
  ])
}

/** `/H` of a hover (LK10). */
const HOVER_NAMES: Record<PdfLinkHover, string> = { none: 'N', outline: 'O', invert: 'I' }

/**
 * A link's look as annotation keys (`/H`, `/Border` or `/BS` and `/C`, `/IC` and `/FillOpacity`)
 * and, when it draws something, its appearance stream over `rect` (user space).
 */
export function linkLookEntries(
  doc: PDFDocument,
  markup: PdfLinkMarkup,
  space: PageSpace,
  rect: readonly number[],
): Record<string, unknown> {
  const { geometry, style } = markup
  const H = HOVER_NAMES[geometry.hover] ?? 'O'
  const hidden = { Border: [0, 0, 0], H }
  const u = space.unitsPerMm
  const line = geometry.appearance === 'outline' || geometry.appearance === 'underline'
  if (line && !(style.strokeColor && style.lineWidthMm > 0)) return hidden
  if (geometry.appearance === 'highlight' && !style.fillColor) return hidden
  if (!line && geometry.appearance !== 'highlight') return hidden

  const ring = linkHotspotRing(geometry).map((p) => space.toUser(p))
  const ops: PDFOperator[] = []
  const resources: Record<string, unknown> = {}
  if (style.opacity < 1 || style.fillOpacity < 1) {
    const state = doc.context.obj({ Type: 'ExtGState', CA: style.opacity, ca: style.fillOpacity })
    resources.ExtGState = { GS0: doc.context.register(state) }
    ops.push(setGraphicsState(PDFName.of('GS0')))
  }
  const path = (points: readonly { x: number; y: number }[], closed: boolean) => {
    ops.push(moveTo(round(points[0].x), round(points[0].y)))
    for (const p of points.slice(1)) ops.push(lineTo(round(p.x), round(p.y)))
    if (closed) ops.push(closePath())
  }
  let entries: Record<string, unknown>
  if (line && style.strokeColor) {
    const widthPt = round(style.lineWidthMm * u)
    const underline = geometry.appearance === 'underline'
    const dashMm = underline ? null : markupDashMm(style.linePattern, style.lineWidthMm)
    const dash = (dashMm ?? []).map((v) => round(v * u))
    entries = {
      BS: {
        Type: 'Border',
        W: widthPt,
        S: underline ? 'U' : dash.length ? 'D' : 'S',
        ...(dash.length ? { D: dash } : {}),
      },
      C: rgbOf(style.strokeColor),
      H,
    }
    // Twice the width, clipped to the hotspot: the line lies inside the `/Rect` the form fills.
    ops.push(pushGraphicsState())
    path(ring, true)
    ops.push(clip(), endPath())
    ops.push(
      setStrokingRgbColor(...rgbOf(style.strokeColor)),
      setLineWidth(round(2 * style.lineWidthMm * u)),
      setDashPattern(dash, 0),
    )
    if (underline)
      path(
        linkUnderline(geometry).map((p) => space.toUser(p)),
        false,
      )
    else path(ring, true)
    ops.push(stroke(), popGraphicsState())
  } else {
    const fillColor = style.fillColor as string
    entries = { Border: [0, 0, 0], IC: rgbOf(fillColor), FillOpacity: style.fillOpacity, H }
    ops.push(setFillingRgbColor(...rgbOf(fillColor)))
    path(ring, true)
    ops.push(fill())
  }
  const form = doc.context.formXObject(ops, {
    BBox: doc.context.obj([...rect]),
    Resources: doc.context.obj(resources as never),
  })
  return { ...entries, AP: { N: doc.context.register(form) } }
}

/** The hotspot as `/Rect` and, where needed, `/QuadPoints` in user space. */
function hotspotEntries(geometry: PdfLinkGeometry, space: PageSpace): Record<string, unknown> {
  let outline: Point2[]
  let quads: Point2[][] | null = null
  if (geometry.shape === 'polygon') {
    outline = geometry.points
    quads = polygonQuads(geometry.points)
  } else {
    outline = boxCorners(geometry.box)
    if (geometry.shape === 'rectangle' && geometry.box.rotationDeg % 360 !== 0) quads = [outline]
  }
  const user = outline.map((p) => space.toUser(p))
  const xs = user.map((p) => p.x)
  const ys = user.map((p) => p.y)
  const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  if (!quads) return { Rect: rect }
  // Acrobat's corner order (upper-left, upper-right, lower-left, lower-right), as text markups.
  const quadPoints = quads.flatMap(([ll, lr, ur, ul]) =>
    [ul, ur, ll, lr].flatMap((p) => {
      const u = space.toUser(p)
      return [u.x, u.y]
    }),
  )
  return { Rect: rect, QuadPoints: quadPoints }
}

/**
 * Writes a link as a `/Link` annotation on `page` (L4). Returns its reference, or null when its
 * target is not in the export (not written). `carry`: what an imported link keeps of its source
 * annotation (`/NM` and its unmodeled keys); its source annotation is never written back, as its
 * destination points into the source file's pages.
 */
export function addLinkAnnotation(
  doc: PDFDocument,
  page: PDFPage,
  space: PageSpace,
  markup: PdfLinkMarkup,
  targets: LinkExportTargets,
  carry: AnnotationCarry = {},
): PDFRef | null {
  const action = linkActionEntries(markup.geometry.action, targets)
  if (!action) return null
  const modified = new Date(markup.modifiedAt)
  const hotspot = hotspotEntries(markup.geometry, space)
  const dict = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    ...hotspot,
    P: page.ref,
    NM: PDFString.of(carry.nm ?? markup.id),
    ...(Number.isNaN(modified.getTime()) ? {} : { M: PDFString.fromDate(modified) }),
    F: FLAG_PRINT | (markup.locked ? ANNOTATION_FLAG_LOCKED : 0),
    ...linkLookEntries(doc, markup, space, hotspot.Rect as number[]),
    ...action,
  } as never) as unknown as PDFDict
  if (carry.extra)
    for (const [key, value] of carry.extra.entries()) if (!dict.has(key)) dict.set(key, value)
  const ref = doc.context.register(dict)
  page.node.addAnnot(ref)
  return ref
}
