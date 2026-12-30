/**
 * Native and weighted line segments (`Lines`) and the routed weight of a line site
 * (`lineWeight`), apart from `scene-primitives.tsx` (floors, labels, materials) so 2D overlays
 * shared with the PDF app load no design code (PDF-2 brief, P2-e). Re-exported from
 * `scene-primitives.tsx`.
 */
import type { ResolvedLine } from '../resolved-line'
import { SCENE_FIXED_COLORS } from '../scene-theme'
import { OverlayLine, type OverlayDash } from './overlay-line'

/** Transparent-pass order of editing aids: above sketch regions/lines, below dimensions (40+). */
export const EDITING_AID_RENDER_ORDER = 26

/**
 * `Lines` props of a routed hairline site: nothing while no layer of the chain sets a field of the
 * line, so the site keeps its native one-pixel line; the styled width and dashes once one does. The
 * caller passes the colour itself (`selectedColor ?? style.projection.color`).
 */
export function lineWeight(
  line: Pick<ResolvedLine, 'widthPx' | 'dash' | 'overridden'> | null | undefined,
): { width?: number; dash?: OverlayDash | null } {
  return line?.overridden ? { width: line.widthPx, dash: line.dash } : {}
}

/**
 * Segments as native one-pixel lines. `width` (CSS pixels) draws them as a weighted `OverlayLine`
 * instead, with `dash` as its pattern (null = solid; absent = the `dashed` props); without a
 * `width` the line is today's hairline, whatever `dash` says.
 */
export function Lines({
  points,
  color = SCENE_FIXED_COLORS.defaultLine,
  opacity = 1,
  dashed = false,
  dashSize = 80,
  dashSpace = 'world',
  overlay = false,
  width,
  dash,
  renderOrder,
}: {
  points: [number, number, number][]
  color?: string
  opacity?: number
  dashed?: boolean
  /** Millimetres along the line, or CSS pixels at any zoom with `dashSpace` `screen`. */
  dashSize?: number
  dashSpace?: 'world' | 'screen'
  overlay?: boolean
  /** A weight in CSS pixels (`lineWeight(style.projection)`); absent = the hairline. */
  width?: number
  dash?: OverlayDash | null
  /** The transparent-pass order; absent = the editing aids' order, or 0 for an occluding line. */
  renderOrder?: number
}) {
  const ownDash: OverlayDash | null = dashed
    ? { space: dashSpace, pattern: [dashSize, dashSize * 0.65] }
    : null
  const weighted = width !== undefined
  return (
    <OverlayLine
      positions={points.flat()}
      topology="segments"
      width={width ?? 'hairline'}
      color={color}
      opacity={opacity}
      dash={weighted && dash !== undefined ? dash : ownDash}
      depth={dashed || overlay ? 'overlay' : 'occlude'}
      transparent={dashed || overlay ? true : undefined}
      // Editing aids (guides, snap edges, move ghosts) draw in the transparent pass above opaque
      // filled regions (21–23.4) and detail lines (23.5–23.8); see SKETCH_RENDER_ORDER.
      renderOrder={renderOrder ?? (dashed || overlay ? EDITING_AID_RENDER_ORDER : 0)}
      pickable
    />
  )
}
