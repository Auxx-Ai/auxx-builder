/**
 * Named computational tolerances. Geometry tolerances are never display rounding or screen snap
 * distances (see `INTERACTION_DEFAULTS` for pixel tuning). Each value reproduces what the code uses
 * today, so adopting a constant at a call site does not change behaviour.
 */
import { NUMERIC_TOLERANCE_MM } from './editor-policy'

/** Length equality and on-line/on-segment distance in millimeters (owned by `editor-policy`). */
export { NUMERIC_TOLERANCE_MM }

/**
 * Dimensionless parallel tolerance: the largest |sin Δθ| (equivalently |u × v| / (|u| |v|)) at
 * which two directions count as parallel. Source: the joist alignment rule
 * `|sin(joist − rotation)| ≤ 1e-7` in `placement/findings.ts`, `placement/geometry.ts`,
 * `products/auxxlift-joist-kit.ts` and `editor/placement-snap.ts`, and the normalised parallel test
 * in `editor/edge-resize-snap.ts`.
 */
export const PARALLEL_TOLERANCE = 1e-7

/**
 * Face-contact distance in millimeters, 100× looser than `NUMERIC_TOLERANCE_MM`. Source: the
 * contact-witness and determinant tests in `editor/placement-snap.ts` and the contact checks in
 * `scene/kinds/joist-system/joist-members.tsx` and `scene/section-scene.tsx`, all `1e-5`.
 */
export const CONTACT_TOLERANCE_MM = 1e-5

/**
 * Quantisation grid in millimeters for de-duplicating computed coordinates. Source:
 * `placement/geometry.ts` rounds hit parameters with `Math.round(v * 1e6) / 1e6`. The region
 * builder (`geometry/regions.ts`) snaps vertices to `NUMERIC_TOLERANCE_MM` instead and joins seams
 * with `SEAM_TOLERANCE_MM`; the grids stay separate (the region grid is pinned by overlay outputs).
 * Room ordering keys (`building/rooms.ts`) round with this grid.
 */
export const DEDUPE_GRID_MM = 1e-6

/**
 * Distance in millimeters within which footprints that meet edge to edge are joined before a
 * union (`geometry/regions.ts`). It must exceed the drift the 1e-7 overlay grid itself introduces
 * (up to √2 · 1e-7 between a vertex and an edge it lay on), so it is ten numeric tolerances.
 */
export const SEAM_TOLERANCE_MM = 10 * NUMERIC_TOLERANCE_MM

/**
 * Seam tolerance for structural member cuts (`building/member-cuts.ts`): the geometry kernel
 * slices single-precision meshes, so a column top and the beam bottom it meets come out ~1e-4 mm
 * apart; touching member faces within this distance join and merge.
 */
export const MEMBER_SEAM_TOLERANCE_MM = 1e-2

/**
 * The one zero-distance threshold of every tool (`RF-GATE-5`): a move, copy, array, mirror axis,
 * rotate or scale reference, or a sketch drawing click this short or shorter (millimetres) is zero.
 * Replaces the sketch sessions' 1e-7 (`NUMERIC_TOLERANCE_MM`) and the model's 1e-9 reference
 * lengths; geometric coincidence keeps `NUMERIC_TOLERANCE_MM`.
 */
export const ZERO_DISTANCE_MM = 1e-6

/**
 * The one zero-angle threshold of every tool (`RF-GATE-5`): a turn whose size, wrapped into
 * (−π, π], is below this (radians) is zero. Replaces the sketch sessions' `|sin(r / 2)| <= 1e-12`.
 */
export const ZERO_ANGLE_RAD = 1e-9

/**
 * Overlap depth in millimeters at or below which two volumes are not a collision finding: 13 mm is
 * about ½ in, the thickness of drywall, so a block set a few mm into a wall face is not reported.
 * Unlike the values above, this is a product decision, not a numeric one: it changed behaviour when
 * adopted and may be tuned here. Depth is the smallest overlap along the footprints' separating
 * axes and in Z (`placement/findings/collisions.ts`).
 */
export const SHALLOW_OVERLAP_TOLERANCE_MM = 13

/**
 * The geometry tolerance of anything derived from a spline that is not a spline: offsets as arcs,
 * arcs for family geometry. Separate from display rounding and snap distances.
 */
export const SPLINE_DERIVED_TOLERANCE_MM = 0.1
