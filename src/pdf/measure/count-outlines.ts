/**
 * Sized counts on the page: each point of a Round or Rectangular count is its footprint's outline
 * at the scale under that point (`scaleAt` per point, so a point in a detail region draws at that
 * region's scale; a count with its own imported scale uses it for every point). A point with no
 * scale under it has no outline and draws as the count's symbol (the measurement's "No scale"
 * warning).
 *
 * Drawing notes what it found per markup object (`paperCountOutlines`), as Linear bands do
 * (`band.ts`), so picking and the grips, which have no document, read the outlines last drawn
 * (`registeredCountOutlines`).
 */
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import { CSS_PX_PER_PAPER_MM } from '../../units/paper'
import { normalizeCountRotation } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { isSizedCountType } from '../model/measurement-type'
import { measurementTypeOf } from './chain'
import {
  type CountFootprintOutline,
  countFootprintOf,
  countPointRotation,
  footprintOutline,
  type PdfCountFootprint,
} from './count-footprint'
import { measurementScale, scaleAt } from './scale'

/** Chords of a Round footprint's ring (picking and halos; drawing samples its own arcs). */
const CIRCLE_SEGMENTS = 48

/** What a sized count draws, per point. */
export interface PaperCountOutlines {
  shape: PdfCountFootprint['shape']
  /** One per point, index-aligned; null where no scale lies under the point. */
  outlines: (CountFootprintOutline | null)[]
  /** The symbol's size on the paper (the fallback, and the least a point picks), mm. */
  symbolSizeMm: number
}

/** The rotation a point's footprint takes: its own for Rectangular, none for Round. */
const footprintRotation = (footprint: PdfCountFootprint, rotation: number): number =>
  footprint.shape === 'rectangular' ? normalizeCountRotation(rotation) : 0

/**
 * Each point's outline of a sized count (page mm), or null for a Symbol count or another kind.
 * `symbolSizeMm` is the chain's symbol size (the caller has resolved it).
 */
export function countPointOutlines(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  symbolSizeMm: number,
): PaperCountOutlines | null {
  if (markup.kind !== 'measure-count') return null
  const footprint = countFootprintOf(measurementTypeOf(document, markup))
  if (!footprint) return null
  const own = markup.ownScale ? measurementScale(document, markup) : null
  const outlines = markup.geometry.points.map((point, index) => {
    const scale = own ?? scaleAt(document, markup.pageId, point)
    if (!scale || !(scale.ratio > 0)) return null
    const rotation = footprintRotation(footprint, countPointRotation(markup.geometry, index))
    return footprintOutline(footprint, point, rotation, scale.ratio)
  })
  return { shape: footprint.shape, outlines, symbolSizeMm }
}

/** An outline as a closed ring (no repeated first point), page mm. */
export function outlineRing(outline: CountFootprintOutline): Point2[] {
  if (outline.kind === 'polygon') return outline.points.map((p) => ({ x: p.x, y: p.y }))
  const { center, radiusMm } = outline
  return Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => {
    const t = (2 * Math.PI * i) / CIRCLE_SEGMENTS
    return { x: center.x + radiusMm * Math.cos(t), y: center.y + radiusMm * Math.sin(t) }
  })
}

/** The outline's smaller extent on the paper (a diameter, or a rectangle's shorter side), mm. */
export function outlineMinExtent(outline: CountFootprintOutline): number {
  if (outline.kind === 'circle') return 2 * outline.radiusMm
  const [a, b, c] = outline.points
  return Math.min(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y))
}

/** Half the outline's extent square to its rotation (the length, SC13), page mm. */
export function outlineHalfLength(outline: CountFootprintOutline): number {
  if (outline.kind === 'circle') return outline.radiusMm
  const [, b, c] = outline.points
  return Math.hypot(c.x - b.x, c.y - b.y) / 2
}

// ── Noted for picking and grips ──────────────────────────────────────────────────────────────

const noted = new WeakMap<PdfMarkup, PaperCountOutlines | null>()
let revision = 0

/** Counts the noted outlines that changed for a markup object (the pick index rebuilds on one). */
export const countOutlinesRevision = (): number => revision

const sameOutline = (a: CountFootprintOutline | null, b: CountFootprintOutline | null) => {
  if (!a || !b) return a === b
  if (a.kind === 'circle' || b.kind === 'circle')
    return (
      a.kind === 'circle' &&
      b.kind === 'circle' &&
      Math.abs(a.radiusMm - b.radiusMm) < 1e-9 &&
      Math.abs(a.center.x - b.center.x) < 1e-9 &&
      Math.abs(a.center.y - b.center.y) < 1e-9
    )
  return a.points.every(
    (p, i) => Math.abs(p.x - b.points[i].x) < 1e-9 && Math.abs(p.y - b.points[i].y) < 1e-9,
  )
}

const sameNote = (a: PaperCountOutlines | null, b: PaperCountOutlines | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.shape === b.shape &&
    Math.abs(a.symbolSizeMm - b.symbolSizeMm) < 1e-9 &&
    a.outlines.length === b.outlines.length &&
    a.outlines.every((outline, i) => sameOutline(outline, b.outlines[i])))

/**
 * `countPointOutlines`, noted for picking and grips: the same outlines as noted before for this
 * markup object keep the noted object.
 */
export function paperCountOutlines(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  symbolSizeMm: number,
): PaperCountOutlines | null {
  const found = countPointOutlines(document, markup, symbolSizeMm)
  const before = noted.get(markup)
  if (before !== undefined && sameNote(before, found)) return before
  if (before !== undefined || found) revision += 1
  noted.set(markup, found)
  return found
}

/** The outlines last found for this markup object by `paperCountOutlines`, else null. */
export const registeredCountOutlines = (markup: PdfMarkup): PaperCountOutlines | null =>
  noted.get(markup) ?? null

// ── The smallest footprint drawn as an outline ───────────────────────────────────────────────

/**
 * The smallest outline extent (paper mm) drawn as an outline at `zoom` (the camera's: 1 is 100 %):
 * `PDF_SIZED_COUNT.minDrawPx` on screen, the zoom taken down to a power of 2 so the value changes
 * only when a step is crossed. 0 (every outline drawn) for a zoom that is not a positive number.
 */
export function footprintMinPaperMm(zoom: number): number {
  if (!(zoom > 0) || !Number.isFinite(zoom)) return 0
  const step = 2 ** Math.floor(Math.log2(zoom))
  return PDF_SIZED_COUNT.minDrawPx / (step * CSS_PX_PER_PAPER_MM)
}

/** Whether `document` has a Round or Rectangular count condition (its drawing depends on zoom). */
export const hasSizedCountTypes = (document: Pick<PdfDocument, 'records'>): boolean =>
  document.records.measurementTypes.some(isSizedCountType)
