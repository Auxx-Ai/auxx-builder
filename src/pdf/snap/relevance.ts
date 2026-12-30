/**
 * Snap relevance: what each piece of a page's drawing offers to snapping, from its snap class
 * (`SNAP_CLASS`), the tool's role (R2, R9), the zoom and its length on screen (R10). Pure; the
 * linework sink (`lineworkTargetSink`) applies it near the cursor.
 *
 * - **Prominence** (`snapProminence`): `structure` High; `line` and `unknown` Normal; `dimension`,
 *   `annotation`, `symbol`, `shx` Low; `hatch` Off unless Snap to hatching; `ignored` Off. Takeoff
 *   tools leave dimensions Off (R2); Count keeps symbols and annotation Normal at every zoom (R9).
 *   Under the Snap to annotation switch (R6, `PdfSnapRelevanceMode`): *Always* makes every Low
 *   class Normal for every tool and lifts the zoom floors (short strokes and the tie-break stay),
 *   *Never* makes Low classes Off at every zoom for every tool but Count, which stays exempt and
 *   snaps as under *By zoom* (R12; the short-stroke floors still apply).
 * - **Zoom** (`pdfSnapZoom`): above `lowZoomMmPerPx` High targets, Normal only when no High one
 *   lies within the radius, Low never (`out`); between the floors High and Normal, Low only when
 *   nothing better lies within the radius (`mid`); below `highZoomMmPerPx` everything (`in`).
 *   (Normal as the zoomed-out fallback, not gone, confirmed by the owner: a page whose classes hold
 *   no structure, such as an MEP sheet drawn in one weight, would otherwise snap to nothing at
 *   fit-to-sheet; `SR-0`.) A page without classes (every segment `unknown`) keeps its Normal
 *   targets at every zoom: until its classes arrive it snaps as before but for the short strokes.
 * - **Short strokes** (`strokeOffer`): shorter than `shortStrokePx` on screen, the nearest point
 *   only; shorter than `tinyStrokePx`, nothing. Every class, unknown included.
 * - **Weights** (`PROMINENCE_WEIGHT`): High +1, Normal 0 (markups and measurements, which carry no
 *   weight), Low −1, for the engine's tie-break (`SnapTargets.weightBandMm`).
 *
 * Markups and measurements the user drew are none of this: they stay Normal at every zoom and
 * length.
 */
import { PDF_SNAP_RELEVANCE } from '../../config/pdf-policy'
import { isTakeoffKind } from '../model/takeoff'
import { SNAP_CLASS, type SnapClass, type SnapProminence, type SnapToolRole } from './snap-class'

/**
 * The Snap to annotation switch (`SR-5` adds it to the snap menu): `by-zoom` (default) applies the
 * zoom floors and the tool's role, `always` offers Low classes as Normal, `never` offers them not
 * at all except to Count (R12).
 */
export type PdfSnapRelevanceMode = 'by-zoom' | 'always' | 'never'

export const DEFAULT_PDF_SNAP_RELEVANCE_MODE: PdfSnapRelevanceMode = 'by-zoom'

/** Zoomed out (only High), mid (High and Normal, Low as a fallback) or zoomed in (everything). */
export type PdfSnapZoom = 'out' | 'mid' | 'in'

/** The zoom band of `mmPerPixel` (page mm per CSS pixel). */
export function pdfSnapZoom(mmPerPixel: number): PdfSnapZoom {
  if (!(mmPerPixel > 0)) return 'in'
  if (mmPerPixel > PDF_SNAP_RELEVANCE.lowZoomMmPerPx) return 'out'
  if (mmPerPixel < PDF_SNAP_RELEVANCE.highZoomMmPerPx) return 'in'
  return 'mid'
}

/** A target's prominence and whether it is kept at every zoom (Count's symbols, R9). */
export interface PdfSnapProminence {
  prominence: SnapProminence
  /** Offered at every zoom (the zoom floors do not apply; the stroke floors still do). */
  everyZoom: boolean
}

export interface PdfSnapProminenceOptions {
  role?: SnapToolRole
  mode?: PdfSnapRelevanceMode
  /** The snap menu's Snap to hatching. */
  snapHatching?: boolean
}

const LOW_CLASSES: ReadonlySet<number> = new Set([
  SNAP_CLASS.dimension,
  SNAP_CLASS.annotation,
  SNAP_CLASS.symbol,
  SNAP_CLASS.shx,
])

/** What `snapClass` counts for (see the file comment). */
export function snapProminence(
  snapClass: number,
  options: PdfSnapProminenceOptions = {},
): PdfSnapProminence {
  const role = options.role ?? 'markup'
  const mode = options.mode ?? DEFAULT_PDF_SNAP_RELEVANCE_MODE
  const of = (prominence: SnapProminence, everyZoom = false): PdfSnapProminence => ({
    prominence,
    everyZoom,
  })
  // Always: no zoom floors at all, annotation as Normal; the tie-break still prefers structure.
  const always = mode === 'always'
  switch (snapClass as SnapClass) {
    case SNAP_CLASS.structure:
      return of('high', always)
    case SNAP_CLASS.hatch:
      return of(options.snapHatching ? 'normal' : 'off', always)
    case SNAP_CLASS.ignored:
    case SNAP_CLASS.furniture:
      return of('off')
    default:
      break
  }
  if (!LOW_CLASSES.has(snapClass)) return of('normal', always)
  // Never: Low is gone for every tool but Count, which stays exempt (R9, R12) and reads as By zoom.
  if (mode === 'never' && role !== 'count') return of('off')
  if (always) return of('normal', true)
  if (snapClass === SNAP_CLASS.dimension && role !== 'markup') return of('off')
  if (role === 'count' && (snapClass === SNAP_CLASS.symbol || snapClass === SNAP_CLASS.annotation))
    return of('normal', true)
  return of('low')
}

/** The engine's tie-break weight of a prominence (`SnapPointTarget.weight`). */
export const PROMINENCE_WEIGHT: Readonly<Record<SnapProminence, number>> = Object.freeze({
  high: 1,
  normal: 0,
  low: -1,
  off: -2,
})

/** What a stroke of a length on screen offers: everything, its nearest point, or nothing. */
export type PdfStrokeOffer = 'all' | 'nearest' | 'none'

/** The offer of a stroke `lengthMm` long at `mmPerPixel` (R10: screen pixels). */
export function strokeOffer(lengthMm: number, mmPerPixel: number): PdfStrokeOffer {
  if (!(mmPerPixel > 0)) return 'all'
  const px = lengthMm / mmPerPixel
  if (px < PDF_SNAP_RELEVANCE.tinyStrokePx) return 'none'
  if (px < PDF_SNAP_RELEVANCE.shortStrokePx) return 'nearest'
  return 'all'
}

/**
 * Whether a target of `prominence` is offered at `zoom`: `true`, `false`, or `fallback`, offered
 * only when no target that is offered outright lies within the radius (a Normal target zoomed out,
 * a Low one at mid zoom). `classified`: the page has classes (without them Normal stays at every
 * zoom).
 */
export function zoomOffers(
  { prominence, everyZoom }: PdfSnapProminence,
  zoom: PdfSnapZoom,
  classified: boolean,
): boolean | 'fallback' {
  if (prominence === 'off') return false
  if (everyZoom || zoom === 'in' || prominence === 'high') return true
  if (prominence === 'normal') return zoom === 'mid' || !classified || 'fallback'
  return zoom === 'mid' ? 'fallback' : false
}

/** The role of a tool drawing markups of `kind` (R2, R9): Count, other takeoff kinds, or markup. */
export function snapRoleOfKind(kind: string | null | undefined): SnapToolRole {
  if (kind === 'measure-count') return 'count'
  return kind && isTakeoffKind(kind) ? 'takeoff' : 'markup'
}
