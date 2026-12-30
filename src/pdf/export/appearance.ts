/**
 * Appearance streams of markups (PDF-2 brief, P2-l): one form XObject per markup in the page's user
 * space, built from the markup's drawing (`markups/geometry/drawing.ts`) so every viewer draws it
 * as the builder does. Clouds and ellipses are written as true curves (cubic Béziers); everything
 * else as the drawing's paths (a signature's vector art as stroked and filled paths, never a
 * signature field). The same stream is the annotation's `/AP /N` and, flattened, what is drawn into
 * the page content (decision 12: both outputs look the same).
 *
 * The form's `/BBox` is the annotation's `/Rect` and its matrix the identity, so the stream's
 * coordinates are the page's user space. Opacity (and multiply for highlighters and text
 * highlights) is set inside the stream as well as on the annotation's `/CA` and `/FillOpacity`, as
 * Acrobat, pdf.js and Bluebeam write their own appearances (`opacityStates`).
 */
import {
  PDFHexString,
  PDFName,
  PDFOperator,
  type PDFContext,
  type PDFDocument,
  type PDFFont,
  type PDFObject,
  type PDFRef,
} from 'pdf-lib'
import { loadFontMetricsFor, parseTextFaceKey } from '../../geometry/text-fonts'
import { drawableText, type TextFace } from '../../geometry/text-layout'
import type { FaceKeyFamily } from '../../integrations/pdf/embedded-fonts'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import {
  pdfOp,
  pdfRgbOf,
  pdfRound,
  type RichTextPdfOps,
  richTextPdfOps,
} from '../../integrations/pdf/rich-text-ops'
import type { Point2 } from '../../geometry/vec2'
import {
  type PdfMarkup,
  type PdfMarkupStyle,
  markupBlendsMultiply,
  takesFillPattern,
} from '../model/markup'
import {
  type CloudArc,
  boxCorners,
  boxToPage,
  cloudArcBeziers,
  cloudArcs,
  ellipseRing,
  markupBounds,
  markupDashMm,
  markupDrawing,
  markupRoleColor,
  type MarkupRichTextPlacement,
  type MarkupTextPlacement,
} from '../markups/geometry'
import { uncroppedImageBox } from '../markups/geometry/image'
import type { PdfMeasureVertex } from '../model/measurement'
import type { PdfImageGeometry } from '../model/stamp'
import { bulgeArc } from '../model/polygon'
import { fillPatternOps } from './fill-pattern'
import type { MeasureDrawing, MeasureFill, MeasureStroke } from './measurement-drawing'
import type { PageSpace } from './page-space'

/**
 * The embedded face of a bundled family (Inter when absent), embedded once per document as a
 * subset by the caller.
 */
export type ExportFontOf = (face: TextFace, family?: FaceKeyFamily) => Promise<PDFFont>

/**
 * The file a stamp or image draws (`pictures.ts`): an XObject that paints `(0, 0)–(width, height)`
 * of its own space (an image: the unit square; an embedded PDF page: its size in points), stretched
 * over the markup's box.
 */
export interface ExportPicture {
  ref: PDFRef
  width: number
  height: number
  /** An image XObject (written as Bluebeam's `/Image` of an image markup), not a form. */
  image: boolean
  /**
   * The picture is an image markup's whole stored file although the markup shows a part of it or
   * mirrors it (no image editor at export): the appearance clips to the box and mirrors. Absent:
   * the picture is what the box shows.
   */
  shown?: Pick<PdfImageGeometry, 'crop' | 'flipX' | 'flipY'>
}

/** The `cm` matrix that maps a picture's `width × height` onto a box in user space. */
export function pictureMatrix(
  box: Parameters<typeof boxToPage>[0],
  picture: Pick<ExportPicture, 'width' | 'height'>,
  space: PageSpace,
): [number, number, number, number, number, number] {
  const at = (u: number, v: number) =>
    space.toUser(boxToPage(box, { x: (u - 0.5) * box.widthMm, y: (v - 0.5) * box.heightMm }))
  const o = at(0, 0)
  const x = at(1, 0)
  const y = at(0, 1)
  return [
    (x.x - o.x) / picture.width,
    (x.y - o.y) / picture.width,
    (y.x - o.x) / picture.height,
    (y.y - o.y) / picture.height,
    o.x,
    o.y,
  ]
}

/** Margin around the drawn bounds in the `/Rect` and `/BBox`, points (curves vs. their flattening). */
const RECT_MARGIN_PT = 1

/** A path segment after a start point: a line or a cubic Bézier. */
type Segment = { to: Point2 } | { c1: Point2; c2: Point2; to: Point2 }
interface Path {
  start: Point2
  segments: Segment[]
  closed: boolean
}

export interface MarkupAppearance {
  /** The form XObject, registered in the document. */
  ref: PDFRef
  /** `/Rect` and `/BBox`, user space `[x0, y0, x1, y1]`. */
  rect: [number, number, number, number]
}

const polylinePath = (points: readonly Point2[], closed: boolean): Path => ({
  start: points[0],
  segments: points.slice(1).map((to) => ({ to })),
  closed,
})

function arcsPath(arcs: readonly CloudArc[]): Path | null {
  if (!arcs.length) return null
  const segments: Segment[] = []
  for (const arc of arcs)
    for (const [, c1, c2, to] of cloudArcBeziers(arc)) segments.push({ c1, c2, to })
  return { start: arcs[0].start, segments, closed: true }
}

/**
 * A polyline or polygon with arcs (PSM-4 Fillet) as lines and cubic Béziers (at most 90° each);
 * null when it has none (its drawing's path is exact).
 */
function bulgedPath(points: readonly PdfMeasureVertex[], closed: boolean): Path | null {
  if (!points.some((point) => point.bulge)) return null
  const segments: Segment[] = []
  const count = closed ? points.length : points.length - 1
  for (let i = 0; i < count; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const to = { x: b.x, y: b.y }
    if (!a.bulge || Math.hypot(b.x - a.x, b.y - a.y) <= 1e-9) {
      segments.push({ to })
      continue
    }
    const arc = bulgeArc(a, b, a.bulge)
    const pieces = cloudArcBeziers({
      start: { x: a.x, y: a.y },
      end: to,
      center: arc.center,
      radius: arc.radiusMm,
      startAngle: arc.startAngle,
      sweep: arc.sweep,
    })
    for (const [, c1, c2, end] of pieces) segments.push({ c1, c2, to: end })
  }
  return { start: { x: points[0].x, y: points[0].y }, segments, closed }
}

/** The ellipse inscribed in a box as four cubic quarter arcs (exact under the box's turn). */
function ellipsePath(box: Parameters<typeof boxToPage>[0]): Path {
  const rx = box.widthMm / 2
  const ry = box.heightMm / 2
  const k = (4 / 3) * Math.tan(Math.PI / 8)
  const at = (x: number, y: number) => boxToPage(box, { x, y })
  return {
    start: at(rx, 0),
    segments: [
      { c1: at(rx, k * ry), c2: at(k * rx, ry), to: at(0, ry) },
      { c1: at(-k * rx, ry), c2: at(-rx, k * ry), to: at(-rx, 0) },
      { c1: at(-rx, -k * ry), c2: at(-k * rx, -ry), to: at(0, -ry) },
      { c1: at(k * rx, -ry), c2: at(rx, -k * ry), to: at(rx, 0) },
    ],
    closed: true,
  }
}

/**
 * The outline that replaces the drawing's first fill and stroke with true curves: clouds, cloudy
 * shapes, ellipses and polylines and polygons with arcs (whose drawing holds the flattened ring
 * there). Null for other kinds.
 */
function curvedOutline(markup: PdfMarkup): Path | null {
  switch (markup.kind) {
    case 'polyline':
      return bulgedPath(markup.geometry.points, false)
    case 'polygon':
      return bulgedPath(markup.geometry.points, true)
    case 'cloud':
      return arcsPath(cloudArcs(markup.geometry.points, markup.geometry.arcLengthMm, true))
    case 'rectangle':
      return markup.geometry.cloudy
        ? arcsPath(cloudArcs(boxCorners(markup.geometry.box), markup.geometry.arcLengthMm, true))
        : null
    case 'ellipse':
      return markup.geometry.cloudy
        ? arcsPath(cloudArcs(ellipseRing(markup.geometry.box), markup.geometry.arcLengthMm, false))
        : ellipsePath(markup.geometry.box)
    default:
      return null
  }
}

/** `#rrggbb` → 0–1 channels (the shared writer's). */
export const rgbOf = pdfRgbOf

const round = pdfRound
const op = pdfOp

/** The `/Rect` of a markup in user space: its drawn bounds plus a small margin. */
export function markupRect(markup: PdfMarkup, space: PageSpace): [number, number, number, number] {
  const [x0, y0, x1, y1] = space.rectOf(markupBounds(markup))
  const m = RECT_MARGIN_PT / space.frame.userUnit
  return [round(x0 - m), round(y0 - m), round(x1 + m), round(y1 + m)]
}

/** What a stream paints at each opacity: `fill` by `ca`, `line` by `CA`, a `pattern` both ways. */
type PaintKind = 'fill' | 'line' | 'pattern'

/**
 * The opacity states of one stream. `GS0` holds the markup's values, `CA` the line's and `ca` the
 * fill's, as Bluebeam writes them. `f` paints by `ca` and `S` by `CA`, so where the two differ what
 * breaks that rule has a state of its own: `GS1` for fills in the line color and pictures (`ca` the
 * line's), `GS2` for a fill pattern's lines (`CA` the fill's). Pushes `GS0` and returns the switch
 * to call before painting; without an opacity or blend, no state.
 */
function opacityStates(
  context: PDFContext,
  resources: Record<string, Record<string, PDFObject>>,
  ops: PDFOperator[],
  { opacity, fillOpacity }: Pick<PdfMarkupStyle, 'opacity' | 'fillOpacity'>,
  multiply = false,
): (paint: PaintKind) => void {
  if (!(opacity < 1 || fillOpacity < 1 || multiply)) return () => {}
  const states = {
    GS0: [opacity, fillOpacity],
    GS1: [opacity, opacity],
    GS2: [fillOpacity, fillOpacity],
  }
  const state = ([CA, ca]: number[]) =>
    context.register(
      context.obj({ Type: 'ExtGState', CA, ca, ...(multiply ? { BM: 'Multiply' } : {}) }),
    )
  resources.ExtGState = { GS0: state(states.GS0) }
  ops.push(op('gs', PDFName.of('GS0')))
  const split = opacity !== fillOpacity
  const names = {
    fill: 'GS0',
    line: split ? 'GS1' : 'GS0',
    pattern: split ? 'GS2' : 'GS0',
  } as const
  let current: keyof typeof states = 'GS0'
  return (paint) => {
    const name = names[paint]
    if (name === current) return
    current = name
    resources.ExtGState[name] ??= state(states[name])
    ops.push(op('gs', PDFName.of(name)))
  }
}

/**
 * Builds and registers the markup's appearance stream. Text boxes and callouts draw their rich
 * layout (`drawing.richText`, `richTextOps`); faces come from `fontOf` (embedded subsets).
 */
export async function markupAppearance(
  doc: PDFDocument,
  markup: PdfMarkup,
  space: PageSpace,
  fontOf: ExportFontOf,
  picture?: ExportPicture | null,
  /** A plain markup's label and leader (`plainLabelDrawing`), drawn last. */
  label?: MeasureDrawing | null,
): Promise<MarkupAppearance> {
  const { context } = doc
  let drawing = markupDrawing(markup)
  // Text laid out in Inter while a family's metrics load is laid out again once they have.
  const pending = drawing.richText?.layout.pendingFamilies
  if (pending?.length) {
    await loadFontMetricsFor(pending)
    drawing = markupDrawing(markup)
  }
  const style = markup.style
  const u = space.unitsPerMm
  const user = (p: Point2) => space.toUser(p)
  const ops: PDFOperator[] = []
  const resources: Record<string, Record<string, PDFObject>> = {}

  const multiply = markupBlendsMultiply(markup)
  const paintAt = opacityStates(context, resources, ops, style, multiply)

  // A stamp's or image's file, over a snapshot's fill and under its border: written after the
  // fills.
  const pictureOps: PDFOperator[] = []
  if (picture && (markup.kind === 'stamp' || markup.kind === 'image')) {
    resources.XObject = { Pic0: picture.ref }
    const { box } = markup.geometry
    if (picture.shown && markup.kind === 'image') {
      // The whole stored picture where it would lie, mirrored in place, seen through the box.
      const [a, b, c, d] = boxCorners(box).map(user)
      const { flipX, flipY } = picture.shown
      pictureOps.push(
        op('q'),
        op('m', a.x, a.y),
        op('l', b.x, b.y),
        op('l', c.x, c.y),
        op('l', d.x, d.y),
        op('h'),
        op('W'),
        op('n'),
        op('cm', ...pictureMatrix(uncroppedImageBox(markup.geometry), picture, space)),
        op('cm', flipX ? -1 : 1, 0, 0, flipY ? -1 : 1, flipX ? 1 : 0, flipY ? 1 : 0),
        op('Do', PDFName.of('Pic0')),
        op('Q'),
      )
    } else
      pictureOps.push(
        op('q'),
        op('cm', ...pictureMatrix(box, picture, space)),
        op('Do', PDFName.of('Pic0')),
        op('Q'),
      )
  }

  /** Leaves the markup's state for the one text and labels are drawn in (LB27). */
  const labelStateOps = () => {
    const states = resources.ExtGState as Record<string, PDFObject>
    states.GSL ??= labelState(context)
    return [op('gs', PDFName.of('GSL'))]
  }

  const curved = curvedOutline(markup)
  const pathOps = (path: Path, into: PDFOperator[] = ops) => {
    const s = user(path.start)
    into.push(op('m', s.x, s.y))
    for (const segment of path.segments) {
      const to = user(segment.to)
      if ('c1' in segment) {
        const c1 = user(segment.c1)
        const c2 = user(segment.c2)
        into.push(op('c', c1.x, c1.y, c2.x, c2.y, to.x, to.y))
      } else into.push(op('l', to.x, to.y))
    }
    if (path.closed) into.push(op('h'))
  }

  drawing.fills.forEach((fill, index) => {
    const color = markupRoleColor(style, fill.color)
    if (!color || fill.ring.length < 3) return
    paintAt(fill.color === 'fill' ? 'fill' : 'line')
    ops.push(op('rg', ...rgbOf(color)))
    pathOps(curved && index === 0 ? curved : polylinePath(fill.ring, true))
    // A shape of several rings (a typed signature's glyph) is one path filled by the nonzero rule.
    for (const ring of fill.otherRings ?? [])
      if (ring.length >= 3) pathOps(polylinePath(ring, true))
    ops.push(op('f'))
  })

  // A closed shape's fill pattern over its fill, under its border, clipped to the fill's own
  // outline (true curves where the fill has them).
  if (style.fillPattern && takesFillPattern(markup.kind)) {
    const rings: Point2[][] = []
    const clipPath: PDFOperator[] = []
    drawing.fills.forEach((fill, index) => {
      if (fill.color !== 'fill' || fill.ring.length < 3) return
      rings.push(fill.ring)
      pathOps(curved && index === 0 ? curved : polylinePath(fill.ring, true), clipPath)
    })
    const pattern = fillPatternOps(
      context,
      { rings, pattern: style.fillPattern, opacity: style.fillOpacity, clipPath, multiply },
      space,
    )
    if (pattern.ops.length) paintAt('pattern')
    ops.push(...pattern.ops)
    if (pattern.extGState)
      resources.ExtGState = { ...(resources.ExtGState ?? {}), ...pattern.extGState }
  }

  paintAt('line')
  ops.push(...pictureOps)

  ops.push(op('J', 1), op('j', 1))
  drawing.strokes.forEach((stroke, index) => {
    const color = markupRoleColor(style, stroke.color)
    if (!color || !(stroke.widthMm > 0) || stroke.points.length < 2) return
    const dash = stroke.patterned ? markupDashMm(style.linePattern, stroke.widthMm) : null
    ops.push(
      op('w', stroke.widthMm * u),
      op('RG', ...rgbOf(color)),
      op('d', context.obj((dash ?? []).map((v) => round(v * u))), 0),
    )
    pathOps(curved && index === 0 ? curved : polylinePath(stroke.points, stroke.closed))
    ops.push(op('S'))
  })

  if (drawing.richText) {
    const text = await richTextOps(context, drawing.richText, space, fontOf)
    if (text) {
      // A text box's text stays at 100 %, in a state of its own as Bluebeam's `/FreeText`; a
      // stamp's word goes with the stamp.
      const framed = markup.kind === 'text-box' || markup.kind === 'callout'
      if (framed && resources.ExtGState?.GS0) ops.push(op('q'), ...labelStateOps())
      ops.push(...text.ops)
      if (framed && resources.ExtGState?.GS0) ops.push(op('Q'))
      resources.Font = text.fonts
    }
  }

  let rect = markupRect(markup, space)
  // The label as a form of its own over the drawing, its rect joined to the markup's. The form
  // inherits the state it is drawn in, so a faded markup's state is left first (LB27).
  if (label) {
    const drawn = await measureDrawingAppearance(
      doc,
      label,
      { opacity: 1, fillOpacity: 1, linePattern: style.linePattern },
      space,
      fontOf,
    )
    resources.XObject = { ...(resources.XObject ?? {}), Lbl0: drawn.ref }
    ops.push(op('q'))
    if (resources.ExtGState?.GS0) ops.push(...labelStateOps())
    ops.push(op('Do', PDFName.of('Lbl0')), op('Q'))
    rect = [
      Math.min(rect[0], drawn.rect[0]),
      Math.min(rect[1], drawn.rect[1]),
      Math.max(rect[2], drawn.rect[2]),
      Math.max(rect[3], drawn.rect[3]),
    ]
  }
  const form = context.formXObject(ops, {
    BBox: context.obj(rect),
    Resources: context.obj(resources),
  })
  return { ref: context.register(form), rect }
}

/**
 * The operators that draw a markup's rich text layout (the shared writer `richTextPdfOps`), and its
 * font resources (`F0…Fn`, one per face used), placed by the markup's box on the page. Null when
 * nothing is drawn.
 */
export async function richTextOps(
  context: PDFContext,
  placement: MarkupRichTextPlacement,
  space: PageSpace,
  fontOf: ExportFontOf,
): Promise<RichTextPdfOps | null> {
  return richTextPdfOps(
    context,
    placement.layout,
    {
      origin: space.toUser(placement.at),
      rotationRad: placement.rotationRad,
      unitsPerMm: space.unitsPerMm,
    },
    (faceKey) => {
      const { family, face } = parseTextFaceKey(faceKey)
      return fontOf(face, family)
    },
  )
}

/** An appearance that draws nothing (comment and status replies: their parent shows them). */
export function emptyAppearance(doc: PDFDocument): PDFRef {
  return doc.context.register(doc.context.formXObject([], { BBox: doc.context.obj([0, 0, 0, 0]) }))
}

/** Corners of a placed text's laid-out box on the page, mm. */
function textCorners(text: MarkupTextPlacement): Point2[] {
  const { box } = text.layout
  if (!Number.isFinite(box.minX)) return []
  const c = Math.cos(text.rotationRad)
  const s = Math.sin(text.rotationRad)
  return [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ].map((p) => ({ x: text.at.x + p.x * c - p.y * s, y: text.at.y + p.x * s + p.y * c }))
}

/** The page-mm bounds of a measurement drawing (strokes grown by half their width, text boxes). */
export function measureDrawingBounds(drawing: MeasureDrawing): PdfBox {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const grow = (p: Point2, r = 0) => {
    box.minX = Math.min(box.minX, p.x - r)
    box.minY = Math.min(box.minY, p.y - r)
    box.maxX = Math.max(box.maxX, p.x + r)
    box.maxY = Math.max(box.maxY, p.y + r)
  }
  for (const fill of drawing.fills) for (const ring of fill.rings) for (const p of ring) grow(p)
  for (const stroke of drawing.strokes) for (const p of stroke.points) grow(p, stroke.widthMm / 2)
  for (const text of drawing.texts) for (const p of textCorners(text)) grow(p)
  if (!Number.isFinite(box.minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  return box
}

/** The graphics state a label is drawn in over a faded or blended markup. */
const labelState = (context: PDFContext) =>
  context.register(context.obj({ Type: 'ExtGState', CA: 1, ca: 1, BM: 'Normal' }))

/**
 * Builds and registers the appearance stream of a measurement drawing (`measurement-drawing.ts`):
 * fills even-odd (an area's holes stay open, islands in them filled, A5), strokes with the style's pattern where patterned,
 * then the label over them at full opacity (LB27): its box, leader and values in embedded Inter.
 */
export async function measureDrawingAppearance(
  doc: PDFDocument,
  drawing: MeasureDrawing,
  look: Pick<PdfMarkupStyle, 'opacity' | 'fillOpacity' | 'linePattern'>,
  space: PageSpace,
  fontOf: ExportFontOf,
): Promise<MarkupAppearance> {
  const { context } = doc
  const u = space.unitsPerMm
  const user = (p: Point2) => space.toUser(p)
  const ops: PDFOperator[] = []
  const resources: Record<string, Record<string, PDFObject>> = {}
  const paintAt = opacityStates(context, resources, ops, look)
  const ring = (points: readonly Point2[], closed: boolean) => {
    const s = user(points[0])
    ops.push(op('m', s.x, s.y))
    for (const point of points.slice(1)) {
      const to = user(point)
      ops.push(op('l', to.x, to.y))
    }
    if (closed) ops.push(op('h'))
  }
  const paintFill = (fill: MeasureFill) => {
    const rings = fill.rings.filter((r) => r.length >= 3)
    if (!rings.length) return
    ops.push(op('rg', ...rgbOf(fill.color)))
    for (const r of rings) ring(r, true)
    ops.push(op('f*'))
  }
  const paintStroke = (stroke: MeasureStroke) => {
    if (!(stroke.widthMm > 0) || stroke.points.length < 2) return
    const dash = stroke.patterned ? markupDashMm(look.linePattern, stroke.widthMm) : null
    ops.push(
      op('w', stroke.widthMm * u),
      op('RG', ...rgbOf(stroke.color)),
      op('d', context.obj((dash ?? []).map((v) => round(v * u))), 0),
    )
    ring(stroke.points, stroke.closed)
    ops.push(op('S'))
  }
  for (const fill of drawing.fills)
    if (!fill.label) {
      paintAt(fill.line ? 'line' : 'fill')
      paintFill(fill)
    }
  // Fill patterns over the fills, under the lines.
  for (const [index, { rings, pattern }] of (drawing.patterns ?? []).entries()) {
    const written = fillPatternOps(
      context,
      { rings, pattern, opacity: look.fillOpacity, stateName: `GSP${index}` },
      space,
    )
    if (written.ops.length) paintAt('pattern')
    ops.push(...written.ops)
    if (written.extGState)
      resources.ExtGState = { ...(resources.ExtGState ?? {}), ...written.extGState }
  }
  paintAt('line')
  ops.push(op('J', 1), op('j', 1))
  for (const stroke of drawing.strokes) if (!stroke.label) paintStroke(stroke)
  if (resources.ExtGState?.GS0) {
    resources.ExtGState.GSL = labelState(context)
    ops.push(op('gs', PDFName.of('GSL')))
  }
  for (const fill of drawing.fills) if (fill.label) paintFill(fill)
  for (const stroke of drawing.strokes) if (stroke.label) paintStroke(stroke)
  // By family and face: a plain markup's label may be in its label font's family.
  const faces = new Map<string, string>()
  for (const text of drawing.texts) {
    const lines = text.layout.lines.filter((line) => line.text.length)
    if (!lines.length) continue
    const family = text.layout.family ?? 'inter'
    const font = await fontOf(text.layout.face, family)
    const key = `${family}:${text.layout.face}`
    let fontName = faces.get(key)
    if (!fontName) {
      fontName = `F${faces.size}`
      faces.set(key, fontName)
      resources.Font = { ...(resources.Font ?? {}), [fontName]: font.ref }
    }
    const cos = Math.cos(text.rotationRad)
    const sin = Math.sin(text.rotationRad)
    ops.push(op('BT'), op('rg', ...rgbOf(text.color)))
    for (const line of lines) {
      const p = user({
        x: text.at.x + line.x * cos - line.y * sin,
        y: text.at.y + line.x * sin + line.y * cos,
      })
      ops.push(
        op('Tf', PDFName.of(fontName), (line.heightMm ?? text.layout.heightMm) * u),
        op('Tm', cos, sin, -sin, cos, p.x, p.y),
        op('Tj', font.encodeText(drawableText(line.text)) as PDFHexString),
      )
    }
    ops.push(op('ET'))
    // A stacked fraction's bar (`layoutStackedFraction`), filled in the text's color.
    for (const rule of text.layout.rules ?? []) {
      const half = rule.thicknessMm / 2
      const corner = (x: number, y: number) => ({
        x: text.at.x + x * cos - y * sin,
        y: text.at.y + x * sin + y * cos,
      })
      ring(
        [
          corner(rule.x1, rule.y - half),
          corner(rule.x2, rule.y - half),
          corner(rule.x2, rule.y + half),
          corner(rule.x1, rule.y + half),
        ],
        true,
      )
      ops.push(op('f'))
    }
  }
  const [x0, y0, x1, y1] = space.rectOf(measureDrawingBounds(drawing))
  const m = RECT_MARGIN_PT / space.frame.userUnit
  const rect: [number, number, number, number] = [
    round(x0 - m),
    round(y0 - m),
    round(x1 + m),
    round(y1 + m),
  ]
  const form = context.formXObject(ops, {
    BBox: context.obj(rect),
    Resources: context.obj(resources),
  })
  return { ref: context.register(form), rect }
}
