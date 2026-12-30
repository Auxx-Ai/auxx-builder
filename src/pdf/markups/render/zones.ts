/**
 * Zones on a page (zone markups since schema 16): a tint of the zone's color over its filled region
 * (holes left out), a dashed outline on every loop and the zone's name at the centroid of its
 * largest loop, written into the markup batches like every markup (`drawMarkupBatch`). Hover,
 * selection, grips and the Zones layer's visibility are the markups'. Never printed: Export writes
 * zones only with Include zones (`src/pdf/export/zones.ts`).
 */
import { loadFontMetrics } from '../../../geometry/text-fonts'
import { layoutText } from '../../../geometry/text-layout'
import { MM_PER_POINT } from '../../../units/paper'
import type { Point2 } from '../../../geometry/vec2'
import { ZONE_LABEL_FONT } from '../../model/label-font'
import { PDF_ZONE_OPACITY, type PdfZoneMarkup } from '../../model/markup'
import { flattenVertices } from '../../model/polygon'
import { regionFilledParts } from '../../model/region'
import { zoneLabelOf, zoneOwnColor, ZONE_COLORS } from '../../model/zone'
import {
  LABEL_PLACE,
  type LabelBox,
  type LabelPlace,
  labelLeader,
  leaderSegments,
  labelPlaceOf,
  labelPoint,
  zoneLabelPoint,
  labelTextRotation,
  pageLevelRad,
} from '../label-place'
import type { BatchItemWriter } from './batch-model'
import { type PlainLabelLook, plainLabelBackgroundRing, plainLabelBox } from './plain-labels'
import { writeFillPattern } from './fill-pattern-batch'
import { ringTriangles } from './ring-triangles'

/**
 * How zones are drawn (presentation only): a tint of the zone's color, a dashed outline and the
 * name at the centroid of its largest loop.
 */
export const ZONE_LOOK = Object.freeze({
  /** A new zone's tint opacity (`style.fillOpacity` draws it). */
  fillOpacity: PDF_ZONE_OPACITY.fill,
  /** Outline opacity, its fill pattern's too; `style.opacity` holds it unread for now. */
  lineOpacity: PDF_ZONE_OPACITY.line,
  /** Outline width on the page, mm; drawn at least `minPx` wide. */
  lineWidthMm: 0.35,
  minPx: 1,
  /** Dash `[on, off]`, page mm. */
  dashMm: Object.freeze([4, 2] as const),
  /** Name text height, paper mm: `ZONE_LABEL_FONT`'s (3.5 mm before PDF schema 89). */
  labelHeightMm: ZONE_LABEL_FONT.sizePt * MM_PER_POINT,
})

export { zoneLabelPoint }

/**
 * The color a zone is drawn in without its document: its own, else the first zone color. The
 * document's drawer passes its first choice's swatch (`zoneDrawColor`, D3).
 */
const fallbackZoneColor = (zone: PdfZoneMarkup): string => zoneOwnColor(zone) ?? ZONE_COLORS[0]

/**
 * How a zone's label looks: its label font (schema 56), its color else the zone's (`color`, as
 * drawn); without one bold, `ZONE_LOOK.labelHeightMm` high in the zone's color, as before.
 */
export function zoneLabelLook(
  zone: PdfZoneMarkup,
  color: string = fallbackZoneColor(zone),
): PlainLabelLook {
  const font = zone.labelFont
  if (!font)
    return {
      textHeightMm: ZONE_LOOK.labelHeightMm,
      color,
      bold: true,
      italic: false,
    }
  return {
    textHeightMm: font.sizePt * MM_PER_POINT,
    color: font.color ?? color,
    bold: font.bold,
    italic: font.italic,
    ...(font.family !== 'inter' ? { family: font.family } : {}),
    ...(font.background ? { background: font.background } : {}),
  }
}

/** The layout of a zone's label text (`label`) as it is drawn with `look`. */
function zoneLabelLayout(label: string, look: PlainLabelLook) {
  const layout = layoutText({
    text: label,
    heightMm: look.textHeightMm,
    weight: look.bold ? 'bold' : 'regular',
    italic: look.italic,
    align: 'center',
    anchor: 'middle',
    ...(look.family ? { family: look.family } : {}),
  })
  // Laid out in Inter while the family loads; drawn again once it has (`plainLabelLook`'s).
  if (layout.pendingFamily) loadFontMetrics(layout.pendingFamily).catch(() => {})
  return layout
}

/**
 * The box a zone's label is drawn in (its text grip), where it stands: its default point or where
 * it was moved to; null for an empty label.
 */
export function zoneLabelBox(
  zone: PdfZoneMarkup,
  label: string,
  pageRotationDeg = 0,
): LabelBox | null {
  if (!label) return null
  const at = zoneLabelAt(zone)
  if (!at) return null
  return plainLabelBox({
    layout: zoneLabelLayout(label, zoneLabelLook(zone)),
    at,
    rotationRad: zoneLabelRotation(zone, pageRotationDeg),
  })
}

/** The turn of a zone's label: its own (LB28), else level on the page as shown. */
const zoneLabelRotation = (zone: PdfZoneMarkup, pageRotationDeg: number): number =>
  labelTextRotation(pageLevelRad(pageRotationDeg), pageRotationDeg, zone.labelRotationDeg)

/** The place of a zone's label. */
export const zoneLabelPlace = (zone: PdfZoneMarkup): LabelPlace | null =>
  labelPlaceOf(zone, { textHeightMm: zoneLabelLook(zone).textHeightMm })

/** Where a zone's label stands: its name point, or where it was moved to. */
export function zoneLabelAt(zone: PdfZoneMarkup): Point2 | null {
  const place = zoneLabelPlace(zone)
  return place ? labelPoint(place, zone.labelOffset) : null
}

/**
 * Writes one zone: tint, dashed outlines, label. `label` is the document's (`zoneFieldsLabel`: its
 * choices in field order, else its typed name; with a label text, `zoneLabelTextOf`); absent, its
 * label read without the document (`zoneLabelOf`).
 */
export function drawZoneBatch(
  zone: PdfZoneMarkup,
  out: BatchItemWriter,
  label: string = zoneLabelOf(zone),
  pageRotationDeg = 0,
  color: string = fallbackZoneColor(zone),
): void {
  const look = ZONE_LOOK
  const loops = zone.geometry.loops
  const rings = loops.map((loop) => flattenVertices(loop, true))
  const triangles = regionFilledParts(loops).flatMap((part) =>
    ringTriangles(
      rings[part.outer],
      part.holes.map((hole) => rings[hole]),
    ),
  )
  out.fill(triangles, { color, opacity: zone.style.fillOpacity })
  // A fill pattern over the tint, at the outline's opacity so it reads.
  writeFillPattern(out, rings, zone.style.fillPattern, look.lineOpacity, { tintRings: triangles })
  for (const ring of rings) {
    out.line(ring, true, {
      widthMm: look.lineWidthMm,
      color,
      opacity: look.lineOpacity,
      minPx: look.minPx,
      dash: look.dashMm,
    })
    out.outline(ring, true, look.lineWidthMm)
  }
  if (!label) return
  const place = zoneLabelPlace(zone)
  if (!place) return
  const labelLook = zoneLabelLook(zone, color)
  const placed = {
    layout: zoneLabelLayout(label, labelLook),
    at: labelPoint(place, zone.labelOffset),
    rotationRad: zoneLabelRotation(zone, pageRotationDeg),
  }
  // A label background (schema 56) under the text.
  if (labelLook.background)
    out.fill([plainLabelBackgroundRing(placed, labelLook)], {
      color: labelLook.background,
      opacity: 1,
    })
  out.text({ ...placed, color: labelLook.color })
  // A moved label's leader (LB5, LB7): to the nearest loop edge, with a dot.
  const box = zone.labelOffset ? zoneLabelBox(zone, label, pageRotationDeg) : null
  const leader =
    box &&
    labelLeader(place, zone.labelOffset, {
      heightMm: 2 * box.halfHeightMm,
      ...(zone.labelLeader ? { leader: zone.labelLeader } : {}),
      box,
      textHeightMm: labelLook.textHeightMm,
    })
  if (leader) {
    out.segments(leaderSegments(leader), {
      widthMm: LABEL_PLACE.leaderWidthMm,
      color: labelLook.color,
      opacity: 1,
      minPx: 1,
    })
    out.fill([circleRing(leader.to, leader.dotRadiusMm)], {
      color: labelLook.color,
      opacity: 1,
    })
  }
}

/** A circle as a ring of chords. */
function circleRing(center: Point2, radius: number, segments = 16): Point2[] {
  return Array.from({ length: segments }, (_, i) => {
    const t = (i / segments) * 2 * Math.PI
    return { x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) }
  })
}
