/**
 * Where the label of a plain markup stands: its default place and the frame its saved `labelOffset`
 * is measured in.
 *
 * - Rectangle and ellipse: the box's centre, the frame turning with the box (`rotationDeg`), so a
 *   rotated box's label rotates with it (turned readable).
 * - Polygon and cloud: the area centroid of the outline, horizontal.
 * - Line and arrow: the middle of the line, along it; the text stands a gap above the line on its
 *   readable side (`anchor: 'bottom'`, as a dimension's value).
 * - Polyline: the same at the middle of its longest segment (an arc segment's middle on the arc).
 *
 * The frame is the markup's own: `alongMm` runs along `directionRad` (a line's start → end, a
 * box's width) and `acrossMm` along its left normal, so a moved label keeps its side when the
 * markup turns or its ends swap. The text rotation is the markup's own (LB28), else Auto on the page
 * as shown (`labelTextRotation`), and never moves the frame. Pure: no document, no drawing (`render/plain-labels.ts` draws).
 */
import type { Point2 } from '../../geometry/vec2'
import { type PdfLabelOffset, PDF_LABELED_PLAIN_KINDS } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { bulgeArc, flattenVertices } from '../model/polygon'
import { boxCorners } from './geometry/box'
import {
  type LabelPlace,
  labelPoint,
  labelTextRotation,
  pageLevelRad,
  plainLabelPlace as genericPlainLabelPlace,
  ringCentroid,
  segmentMiddle,
} from './label-place'

/** A plain kind that takes a label (LB8). */
export type PdfLabeledPlainKind = (typeof PDF_LABELED_PLAIN_KINDS)[number]

/** A markup of a labelled plain kind. */
export type PdfLabeledPlainMarkup = Extract<PdfMarkup, { kind: PdfLabeledPlainKind }>

export const isLabeledPlainMarkup = (markup: PdfMarkup): markup is PdfLabeledPlainMarkup =>
  (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(markup.kind)

/**
 * The frame of a plain markup's label: its default place (`origin`, page mm), the direction its
 * offset's `alongMm` runs (counterclockwise radians; `acrossMm` runs 90° from it) and which edge of
 * the text sits on the place (`bottom`: the text stands a gap above, as on a line).
 */
export interface PlainLabelFrame {
  origin: Point2
  directionRad: number
  anchor: 'middle' | 'bottom'
}

/** Where a plain markup's label is drawn: the point, the text's rotation and its anchor. */
export interface PlainLabelPlace {
  at: Point2
  /** Counterclockwise radians: `labelTextRotation`. */
  rotationRad: number
  anchor: 'middle' | 'bottom'
}

const DEG = Math.PI / 180
/** Segments of an ellipse's outline a leader ends on. */
const ELLIPSE_LEADER_SEGMENTS = 48

/** The length of the chain segment a → b (its arc's length for a bulge). */
function segmentLength(a: PdfMeasureVertex, b: Point2): number {
  const chord = Math.hypot(b.x - a.x, b.y - a.y)
  if (!a.bulge || !(chord > 0)) return chord
  const { radiusMm, sweep } = bulgeArc(a, b, a.bulge)
  return Math.abs(sweep) * radiusMm
}

/** A line's frame: the middle of a → b (on the arc for a bulge), along the chord. */
function lineFrame(a: PdfMeasureVertex, b: Point2): PlainLabelFrame {
  const { at, directionRad } = segmentMiddle(a, b)
  return { origin: at, directionRad, anchor: 'bottom' }
}

/** The frame of `markup`'s label (LB21); null for kinds without one or a degenerate outline. */
export function plainLabelFrame(markup: PdfMarkup): PlainLabelFrame | null {
  if (!isLabeledPlainMarkup(markup)) return null
  switch (markup.kind) {
    case 'rectangle':
    case 'ellipse': {
      const { box } = markup.geometry
      return { origin: box.center, directionRad: box.rotationDeg * DEG, anchor: 'middle' }
    }
    case 'polygon':
    case 'cloud': {
      const ring =
        markup.kind === 'polygon'
          ? flattenVertices(markup.geometry.points, true)
          : markup.geometry.points
      if (!ring.length) return null
      return { origin: ringCentroid(ring), directionRad: 0, anchor: 'middle' }
    }
    case 'line':
    case 'arrow':
      return lineFrame(markup.geometry.start, markup.geometry.end)
    case 'polyline': {
      const points = markup.geometry.points
      if (points.length < 2) return null
      // The longest segment; the first of equal ones.
      let best = 0
      let bestLength = -1
      for (let i = 0; i + 1 < points.length; i++) {
        const segment = segmentLength(points[i], points[i + 1])
        if (segment > bestLength + 1e-9) {
          best = i
          bestLength = segment
        }
      }
      return lineFrame(points[best], points[best + 1])
    }
  }
}

/** The outline a plain markup's leader ends on (LB7), and whether it is closed. */
export function plainLabelOutline(markup: PdfLabeledPlainMarkup): {
  outline: Point2[]
  closed: boolean
} {
  switch (markup.kind) {
    case 'rectangle':
      return { outline: boxCorners(markup.geometry.box), closed: true }
    case 'ellipse': {
      const { center, widthMm, heightMm, rotationDeg } = markup.geometry.box
      const c = Math.cos(rotationDeg * DEG)
      const s = Math.sin(rotationDeg * DEG)
      const outline: Point2[] = []
      for (let i = 0; i < ELLIPSE_LEADER_SEGMENTS; i++) {
        const t = (2 * Math.PI * i) / ELLIPSE_LEADER_SEGMENTS
        const x = (widthMm / 2) * Math.cos(t)
        const y = (heightMm / 2) * Math.sin(t)
        outline.push({ x: center.x + x * c - y * s, y: center.y + x * s + y * c })
      }
      return { outline, closed: true }
    }
    case 'polygon':
      return { outline: flattenVertices(markup.geometry.points, true), closed: true }
    case 'cloud':
      return { outline: [...markup.geometry.points], closed: true }
    case 'line':
    case 'arrow':
      return { outline: [markup.geometry.start, markup.geometry.end], closed: false }
    case 'polyline':
      return { outline: flattenVertices(markup.geometry.points, false), closed: false }
  }
}

/**
 * The place of a plain markup's label (`label-place.ts`'s `LabelPlace`, LB17): the default place
 * and frame of `plainLabelFrame` fed into the generic entry, the leader ending in a dot on the
 * outline (none while the label stands inside a closed shape, LB19). Null for kinds without one.
 */
export function plainMarkupLabelPlace(markup: PdfMarkup): LabelPlace | null {
  if (!isLabeledPlainMarkup(markup)) return null
  const frame = plainLabelFrame(markup)
  if (!frame) return null
  const { outline, closed } = plainLabelOutline(markup)
  return genericPlainLabelPlace(frame.origin, frame.directionRad, outline, closed)
}

/**
 * The direction Auto reads a plain label along (LB21, LB28): a line's own and a turned box's;
 * level on the page as shown for a polygon, a cloud and an unturned box (the shape tools draw a
 * box unturned whatever the page's rotation).
 */
function plainLabelDirection(frame: PlainLabelFrame, kind: PdfMarkup['kind'], level: number) {
  if (kind === 'polygon' || kind === 'cloud') return level
  const box = kind === 'rectangle' || kind === 'ellipse'
  return box && frame.directionRad === 0 ? level : frame.directionRad
}

/**
 * Where `markup`'s label is drawn: its default place moved by `offset` (the saved `labelOffset`),
 * the text turned by `labelRotationDeg`, else by Auto on a page shown at `pageRotationDeg`. Null
 * for kinds without a label.
 */
export function plainLabelSpot(
  markup: PdfMarkup,
  offset?: PdfLabelOffset,
  pageRotationDeg = 0,
): PlainLabelPlace | null {
  const frame = plainLabelFrame(markup)
  const place = plainMarkupLabelPlace(markup)
  if (!frame || !place) return null
  return {
    at: labelPoint(place, offset),
    rotationRad: labelTextRotation(
      plainLabelDirection(frame, markup.kind, pageLevelRad(pageRotationDeg)),
      pageRotationDeg,
      markup.labelRotationDeg,
    ),
    anchor: frame.anchor,
  }
}
