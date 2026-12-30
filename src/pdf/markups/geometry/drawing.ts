/**
 * What a markup draws, in page mm, independent of the renderer: fills, strokes, text and the
 * outline that hover and selection halos follow. The page layer (`render/markup-layer.tsx`),
 * picking (`hits.ts`) and bounds read this one description; export (`P2-l`) builds its appearance
 * streams from the same pieces (with true arcs from `cloud.ts` where it wants curves).
 *
 * Colours are roles resolved against the markup's style by the reader: `stroke` and `fill` are the
 * style's colours, `font` the text colour, `paper` white (the lines inside a note icon), `ink` the
 * stroke colour or black when the style has none (a signature's vector art, which is never
 * invisible). A piece whose colour resolves to none, or a stroke of width 0, is not drawn but still
 * picks.
 */
import { loadFontMetricsFor } from '../../../geometry/text-fonts'
import { lerp, type Point2 } from '../../../geometry/vec2'
import {
  leaderEndOf,
  lineEndSizesOf,
  type PdfLineEnd,
  type PdfMarkup,
  type PdfMarkupStyle,
  type PdfQuad,
} from '../../model/markup'
import { flattenVertices } from '../../model/polygon'
import { isOuterLoop } from '../../model/region'
import { boxCorners, ellipseRing } from './box'
import { cloudArcs, cloudRing } from './cloud'
import { leaderLines } from './leaders'
import { linkHotspotRing, linkUnderline } from './link-look'
import { lineEndSetbackMm, lineEndShape } from './line-ends'
import { MARKUP_GEOMETRY } from './policy'
import { PDF_STANDARD_STAMPS, stampTakesFrame, stampVectorArt } from '../../model/stamp'
import { SIGNATURE_FALLBACK_COLOR, signatureArtDrawing } from './signature'
import { stampFrameRing, standardStampDrawing } from './stamp'
import { boxRichTextPlacement, type MarkupRichTextPlacement, noteIconRing } from './text'
import { noteIconGlyphOnPage } from './note-icons'
import { attachedNoteBadgePoint, DEFAULT_NOTE_ICON, noteIconDrawn } from '../../model/note'

export type MarkupColorRole = 'stroke' | 'fill' | 'head' | 'paper' | 'ink'

export interface MarkupStrokePath {
  points: Point2[]
  /** Closed rings repeat no point; the renderer closes them. */
  closed: boolean
  widthMm: number
  /** Drawn with the style's line pattern; line ends and icon lines are always solid. */
  patterned: boolean
  color: MarkupColorRole
}

export interface MarkupFillArea {
  /** A closed ring, no repeated first point. */
  ring: Point2[]
  /**
   * More closed rings filled together with `ring` by the nonzero winding rule: a ring wound the
   * other way inside another is a hole (a glyph's counter). Absent: the ring alone. Every reader
   * fills the rings as one area (`render/nonzero-fill.ts`, Canvas `fill('nonzero')`, PDF `f`).
   */
  otherRings?: Point2[][]
  color: MarkupColorRole
}

export interface MarkupPath {
  points: Point2[]
  closed: boolean
}

export interface MarkupDrawing {
  /** Drawn first, in order. */
  fills: MarkupFillArea[]
  /** Drawn over the fills, in order. */
  strokes: MarkupStrokePath[]
  /**
   * Text boxes and callouts laid out run by run (`layoutRichText`): the renderer, picking, bounds
   * and export read it.
   */
  richText: MarkupRichTextPlacement | null
  /**
   * Where hover and selection halos run: the strokes' paths and the outlines of boxes. A
   * signature's art is left out: its halo follows its box, as every stamp's.
   */
  outline: MarkupPath[]
  /**
   * Areas that pick anywhere inside whatever their fill: text boxes, callout boxes, note icons and
   * text-markup quads (closed rings).
   */
  boxes: Point2[][]
}

/** The colour a role takes for `style` (`null`: nothing drawn). */
export function markupRoleColor(style: PdfMarkupStyle, role: MarkupColorRole): string | null {
  switch (role) {
    case 'stroke':
      return style.strokeColor
    case 'fill':
    case 'head':
      return style.fillColor
    case 'paper':
      return '#ffffff'
    case 'ink':
      return style.strokeColor ?? SIGNATURE_FALLBACK_COLOR
  }
}

/**
 * The opacity a role draws at: `fillOpacity` for the fill color; a fill in any other role (an
 * arrowhead in the line or fill color, a note's square, a highlight) is the line's.
 */
export const markupRoleOpacity = (
  style: Pick<PdfMarkupStyle, 'opacity' | 'fillOpacity'>,
  role: MarkupColorRole,
): number => (role === 'fill' ? style.fillOpacity : style.opacity)

const quadRing = (quad: PdfQuad): Point2[] => quad.map((p) => ({ x: p.x, y: p.y }))
/** A text markup's note badge (N17): a square of `noteBadgeMm` centred on `at`. */
export function noteBadgeRing(at: Point2): Point2[] {
  const h = MARKUP_GEOMETRY.noteBadgeMm / 2
  return [
    { x: at.x - h, y: at.y - h },
    { x: at.x + h, y: at.y - h },
    { x: at.x + h, y: at.y + h },
    { x: at.x - h, y: at.y + h },
  ]
}
const quadHeight = (q: PdfQuad): number => Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y)

const cache = new WeakMap<PdfMarkup, MarkupDrawing>()

/**
 * The markup's drawing; cached per markup object (markups are replaced, never changed). A drawing
 * whose text waits for a family's metrics (laid out in Inter meanwhile) is not cached, and the
 * metrics start loading; `onFontMetricsLoaded` tells the renderer to draw again.
 */
export function markupDrawing(markup: PdfMarkup): MarkupDrawing {
  let drawing = cache.get(markup)
  if (!drawing) {
    drawing = buildDrawing(markup)
    const pending = drawing.richText?.layout.pendingFamilies
    if (pending?.length) loadFontMetricsFor(pending).catch(() => {})
    else cache.set(markup, drawing)
  }
  return drawing
}

/** Whether the drawing's text is laid out with every family's own metrics. */
export const drawingTextSettled = (drawing: MarkupDrawing): boolean =>
  !drawing.richText?.layout.pendingFamilies.length

function buildDrawing(markup: PdfMarkup): MarkupDrawing {
  const width = markup.style.lineWidthMm
  const fills: MarkupFillArea[] = []
  const strokes: MarkupStrokePath[] = []
  const boxes: Point2[][] = []
  let richText: MarkupRichTextPlacement | null = null
  const extraOutline: MarkupPath[] = []
  /** Strokes drawn over the others that no halo follows (a signature's art). */
  const artStrokes: MarkupStrokePath[] = []

  /** The path a halo follows for a stroke drawn shorter than it (a line under a closed end). */
  const outlineOf = new Map<MarkupStrokePath, MarkupPath>()
  const stroke = (points: Point2[], closed: boolean, patterned = true, w = width) =>
    strokes.push({ points, closed, widthMm: w, patterned, color: 'stroke' })
  /**
   * An open line whose ends stop at a closed end's base (ES12), set back `startMm` and `endMm`
   * from its first and last point; its halo and picking follow the whole line. Ends that overlap
   * (an end longer than the line, ES11) leave only the halo.
   */
  const endedStroke = (points: Point2[], startMm: number, endMm: number) => {
    if (!(startMm > 0) && !(endMm > 0)) {
      stroke(points, false)
      return
    }
    const drawn = trimmedPath(points, startMm, endMm)
    if (!drawn) {
      extraOutline.push({ points, closed: false })
      return
    }
    stroke(drawn, false)
    outlineOf.set(strokes[strokes.length - 1], { points, closed: false })
  }
  const head = (end: PdfLineEnd, tip: Point2, from: Point2, sizeMm?: number | null) => {
    const shape = lineEndShape(end, tip, from, width, sizeMm)
    if (!shape) return
    // A line or arrow has no Fill row, so its head takes the fill color at the line's opacity.
    const filledRole = markup.kind === 'line' || markup.kind === 'arrow' ? 'head' : 'fill'
    if (shape.filled)
      fills.push({ ring: shape.points, color: markup.style.fillColor ? filledRole : 'stroke' })
    stroke(shape.points, shape.closed, false)
  }
  const closedShape = (ring: Point2[]) => {
    fills.push({ ring, color: 'fill' })
    stroke(ring, true)
  }
  const box = (ring: Point2[]) => {
    fills.push({ ring, color: 'fill' })
    stroke(ring, true)
    boxes.push(ring)
  }

  switch (markup.kind) {
    case 'pen':
    case 'highlighter':
      // The pen is drawn with its line pattern, the highlighter always solid (PS15).
      for (const points of markup.geometry.strokes) stroke(points, false, markup.kind === 'pen')
      break
    case 'text-markup': {
      const { variant, quads } = markup.geometry
      for (const quad of quads) {
        const ring = quadRing(quad)
        boxes.push(ring)
        if (variant === 'highlight') {
          fills.push({ ring, color: 'stroke' })
          extraOutline.push({ points: ring, closed: true })
          continue
        }
        const w = Math.max(width, quadHeight(quad) * MARKUP_GEOMETRY.textLineFraction)
        const t = variant === 'strikeout' ? MARKUP_GEOMETRY.strikeoutHeightFraction : 0
        stroke([lerp(quad[0], quad[3], t), lerp(quad[1], quad[2], t)], false, false, w)
      }
      // A note's badge (N17): a small square in `strokeColor` with a white comment line, centred
      // on the last quad's upper end, where the popup's line runs to. It picks as the markup.
      const badge = markup.geometry.note ? attachedNoteBadgePoint(quads) : null
      if (badge) {
        const ring = noteBadgeRing(badge)
        fills.push({ ring, color: 'stroke' })
        boxes.push(ring)
        extraOutline.push({ points: ring, closed: true })
        const h = MARKUP_GEOMETRY.noteBadgeMm / 2
        strokes.push({
          points: [
            { x: badge.x - h * 0.55, y: badge.y + h * 0.2 },
            { x: badge.x + h * 0.55, y: badge.y + h * 0.2 },
          ],
          closed: false,
          widthMm: h / 4,
          patterned: false,
          color: 'paper',
        })
        strokes.push({
          points: [
            { x: badge.x - h * 0.55, y: badge.y - h * 0.25 },
            { x: badge.x + h * 0.25, y: badge.y - h * 0.25 },
          ],
          closed: false,
          widthMm: h / 4,
          patterned: false,
          color: 'paper',
        })
      }
      break
    }
    case 'line':
    case 'arrow': {
      const { start, end, lineEnds } = markup.geometry
      const sizes = lineEndSizesOf(markup.geometry)
      endedStroke(
        [start, end],
        lineEndSetbackMm(lineEnds[0], width, sizes[0]),
        lineEndSetbackMm(lineEnds[1], width, sizes[1]),
      )
      head(lineEnds[0], start, end, sizes[0])
      head(lineEnds[1], end, start, sizes[1])
      break
    }
    // Arcs (PSM-4 Fillet) flattened into chords; export writes them as true curves.
    case 'polyline':
      stroke(flattenVertices(markup.geometry.points, false), false)
      break
    case 'polygon':
      closedShape(flattenVertices(markup.geometry.points, true))
      break
    case 'cloud':
      closedShape(cloudRing(cloudArcs(markup.geometry.points, markup.geometry.arcLengthMm, true)))
      break
    case 'rectangle': {
      const { box: shapeBox, cloudy, arcLengthMm } = markup.geometry
      const corners = boxCorners(shapeBox)
      closedShape(cloudy ? cloudRing(cloudArcs(corners, arcLengthMm, true)) : corners)
      break
    }
    case 'ellipse': {
      const { box: shapeBox, cloudy, arcLengthMm } = markup.geometry
      const ring = ellipseRing(shapeBox)
      closedShape(cloudy ? cloudRing(cloudArcs(ring, arcLengthMm, false)) : ring)
      break
    }
    case 'text-box':
    case 'callout': {
      const geometry = markup.geometry
      box(boxCorners(geometry.box))
      if (markup.style.font) {
        richText = boxRichTextPlacement(geometry, markup.style.font)
      }
      // Every leader: a text box's too; one end style for all (L5).
      const end = leaderEndOf(geometry)
      const size = geometry.leaderEndSizeMm
      for (const leader of leaderLines(geometry)) {
        if (leader.points.length < 2) continue
        endedStroke(leader.points, 0, lineEndSetbackMm(end, width, size))
        head(
          end,
          leader.points[leader.points.length - 1],
          leader.points[leader.points.length - 2],
          size,
        )
      }
      break
    }
    // Stamps and images (`./stamp`): a standard stamp's borders and word; a signature's vector art
    // (`./signature`); a file's picture is drawn by `render/markup-images.tsx`, here only its box
    // (and a border when wide). A snapshot's frame is a rectangle's fill and border on its box, or
    // on a polygon snapshot's outline.
    case 'stamp':
    case 'image': {
      if (markup.kind === 'stamp' && stampTakesFrame(markup.geometry.source)) {
        const ring = stampFrameRing(markup.geometry)
        box(ring)
        break
      }
      const ring = boxCorners(markup.geometry.box)
      boxes.push(ring)
      extraOutline.push({ points: ring, closed: true })
      const source = markup.kind === 'stamp' ? markup.geometry.source : null
      if (source?.kind === 'standard') {
        const color = markup.style.strokeColor ?? PDF_STANDARD_STAMPS[source.standardId].color
        const look = standardStampDrawing(markup.geometry.box, source.standardId, color)
        for (const border of look.borders) stroke(border.ring, true, false, border.widthMm)
        richText = look.richText
        break
      }
      const art = source ? stampVectorArt(source) : null
      if (art) {
        const look = signatureArtDrawing(markup.geometry.box, art)
        for (const [first, ...otherRings] of look.fills)
          fills.push({ ring: first, ...(otherRings.length ? { otherRings } : {}), color: 'ink' })
        for (const path of look.strokes)
          artStrokes.push({
            points: path.points,
            closed: false,
            widthMm: path.widthMm,
            patterned: false,
            color: 'ink',
          })
      } else if (width > 0) stroke(ring, true)
      break
    }
    // Links: the hotspot picks anywhere inside and the hover and selection halos follow its
    // outline. Their look: Hidden draws nothing, Outline the hotspot's ring and Underline the line
    // under it (pen, pattern and color of the style; no halo follows them), Highlight fills the
    // hotspot with the fill color.
    case 'link': {
      const { geometry } = markup
      const ring = linkHotspotRing(geometry)
      boxes.push(ring)
      extraOutline.push({ points: ring, closed: true })
      const look = (points: Point2[], closed: boolean) =>
        artStrokes.push({ points, closed, widthMm: width, patterned: true, color: 'stroke' })
      if (geometry.appearance === 'outline') look(ring, true)
      else if (geometry.appearance === 'underline') look(linkUnderline(geometry), false)
      else if (geometry.appearance === 'highlight') fills.push({ ring, color: 'fill' })
      break
    }
    // Zones: what picking and bounds see; drawn by their own look (`render/zones.ts`). The outer
    // loops fill (the inside picks), every loop strokes.
    case 'zone': {
      const loops = markup.geometry.loops
      loops.forEach((loop, index) => {
        const ring = flattenVertices(loop, true)
        if (isOuterLoop(loops, index)) fills.push({ ring, color: 'fill' })
        stroke(ring, true)
      })
      break
    }
    case 'note': {
      const ring = noteIconRing(markup.geometry.anchor)
      fills.push({ ring, color: 'stroke' })
      stroke(ring, true, false)
      boxes.push(ring)
      // Its glyph in white over the square (N5); a kept unknown name draws Comment.
      const icon = noteIconDrawn(markup.style.noteIcon ?? DEFAULT_NOTE_ICON)
      for (const part of noteIconGlyphOnPage(icon, markup.geometry.anchor))
        if (part.kind === 'fill') fills.push({ ring: part.ring, color: 'paper' })
        else
          strokes.push({
            points: part.points,
            closed: part.closed,
            widthMm: part.widthMm,
            patterned: false,
            color: 'paper',
          })
      break
    }
  }
  const outline: MarkupPath[] = [
    ...strokes
      .filter((s) => s.color !== 'paper')
      .map((s) => outlineOf.get(s) ?? { points: s.points, closed: s.closed }),
    ...extraOutline,
  ]
  strokes.push(...artStrokes)
  return { fills, strokes, richText, outline, boxes }
}

/**
 * `points` (an open path) with `startMm` taken off its start and `endMm` off its end, measured
 * along it; null when nothing is left (the two cuts meet or cross).
 */
export function trimmedPath(points: Point2[], startMm: number, endMm: number): Point2[] | null {
  let lengths = 0
  const segments: number[] = []
  for (let i = 1; i < points.length; i++) {
    const length = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    segments.push(length)
    lengths += length
  }
  const from = Math.max(0, startMm)
  const to = lengths - Math.max(0, endMm)
  if (!(to > from)) return null
  const at = (distance: number): { point: Point2; index: number } => {
    let walked = 0
    for (let i = 0; i < segments.length; i++) {
      const next = walked + segments[i]
      if (distance <= next || i === segments.length - 1) {
        const t = segments[i] > 0 ? (distance - walked) / segments[i] : 0
        return { point: lerp(points[i], points[i + 1], Math.min(1, Math.max(0, t))), index: i }
      }
      walked = next
    }
    return { point: points[points.length - 1], index: segments.length - 1 }
  }
  const first = at(from)
  const last = at(to)
  return [first.point, ...points.slice(first.index + 1, last.index + 1), last.point]
}
