/**
 * What a running tool's preview (`PdfToolPreview` in `./common.ts`) puts on the page besides its
 * drafts: point markers, value badges, and a sketch grip's axis chip and discs. Page mm; types and
 * one pure reader.
 */
import type { SnapGlyph } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'

/** A point marker of the preview, page mm. */
export interface PdfToolMarker {
  at: Point2
  /**
   * `vertex`: a placed point (round handle); `cursor`: the live point; `invalid`: refused. A sketch
   * session's: `edit` a vertex (the builder's pink round handle), `selected` a selected vertex (in
   * the selection colour), `loose` a loose end (in the warning colour). Hovered (what a press
   * takes): `hovered` a vertex (the hover blue), `selected-hovered` a selected one (the darker
   * blue). A line's move grip is no marker (`PdfToolPreview.moveGrips`).
   */
  role:
    | 'vertex'
    | 'cursor'
    | 'invalid'
    | 'edit'
    | 'selected'
    | 'loose'
    | 'hovered'
    | 'selected-hovered'
  /** What the cursor snapped to, drawn around it. */
  glyph?: SnapGlyph | null
  /** The engine's key of what the cursor snapped to; absent: not known. */
  targetKey?: string | null
}

/** A live length or angle badge of the preview (`P2-d` through a `MeasurementContext`). */
export interface PdfToolMeasurement {
  /**
   * Typed-input field of the value (`TypedInput.field`): `length`, `angle`, `width`, `height`; in
   * an Edit sketch session the builder's sketch measurement ids (`sketch:length`, …) and the
   * selected sketch dimension's. A digit typed on the canvas opens a field ending in `:length`.
   */
  field: string
  label: string
  /** `factor`: a unitless ratio (Scale's factor in a sketch session). */
  kind: 'length' | 'angle' | 'factor'
  /**
   * Paper mm (a length: the host shows and reads it in the calibration under `scalePoint`, A1),
   * degrees or a factor.
   */
  value: number
  /** Where the badge stands, page mm. */
  at: Point2
  /** Where a length is measured (the scale under it); absent: `at`. */
  scalePoint?: Point2
  /** A length that always shows as paper (Calibrate and Scale region draw what sets a scale). */
  paper?: boolean
  /**
   * The badge's dimension line, extension lines and angle arc, page mm: polylines. Edit sketch's
   * modify tools only; a drawing tool's badge stays bare.
   */
  lines?: Point2[][]
  /** The value is held: the badge shows the lock glyph, which frees it. Modify tools only (TG7). */
  locked?: boolean
  /** Shown only: no click, Tab or digit opens it (a moving node's line lengths). */
  readOnly?: boolean
  /** Stands this far from `at` on screen, CSS px right and up, at any zoom and page rotation. */
  offsetPx?: Point2
}

/**
 * The axis chip under a move's distance badge, page mm; a choice goes to the tool as typed input
 * under `field`.
 */
export interface PdfToolMoveAxis {
  field: string
  value: string
  options: readonly {
    value: string
    label: string
    /** The accessible name and tooltip. */
    name: string
    /** Why it cannot be chosen now; absent: it can. */
    disabledReason?: string
  }[]
  at: Point2
  /** The badge's offset; the chip stands under the badge (`.move-axis-chip`). */
  offsetPx: Point2
}

/**
 * A sketch line's move grip, page mm: at rest, hovered, carried by the pointer (`active`, with a
 * halo) or that of a line only hovered (`faint`). `node`: the halo alone, around a moving node.
 */
export interface PdfToolMoveGrip {
  at: Point2
  state: 'rest' | 'hover' | 'active' | 'faint' | 'node'
}

/** The badges' dimension lines as segments, page mm: each pair of points is one. */
export const pdfToolMeasurementSegments = (measurements: readonly PdfToolMeasurement[]): Point2[] =>
  measurements.flatMap((m) =>
    (m.lines ?? []).flatMap((path) => path.slice(1).flatMap((point, i) => [path[i], point])),
  )
