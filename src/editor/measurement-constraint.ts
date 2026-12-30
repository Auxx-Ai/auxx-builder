/**
 * The constraint glyph of a dimension badge: what a badge shows beside its value and what a click
 * on the glyph or the EQ toggle asks for. Written for the 2D family session (`EH-LOCK-c`); the 3D
 * edit mode and a child's profile session (`EH-LOCK-d`, wave E) add their target kinds here.
 * Transient, never saved.
 *
 * Words: Constrain, Release, EQ, a clamp glyph; never "lock" (the item lock and wall locks).
 */

/** A flat face of a family's solid (`FAMILY_FACES`). */
type FamilyFace = 'left' | 'right' | 'front' | 'back' | 'base' | 'top'

/**
 * What a glyph acts on, so the editor can turn a click into a command:
 * - `detail-dimension`: a dimension record of the 2D family session (Constrain, Release);
 * - `detail-string`: a selected string of 2D session dimension records (the EQ toggle);
 * - `detail-align`: the aligned line after an Align in the 2D session (Align and lock, review R2),
 *   or, with `planeId`, a plane an alignment holds (its trace's glyph; a click releases it).
 *
 * 3D edit mode of a placed 3D object (`src/editor/family-face-dimensions.ts`; the commands are
 * `src/commands/family-face-constraints.ts`):
 * - `face-to-plane`: the distance from flat face `face` of child `childId` to plane `planeId` (the
 *   anchor), saved as a face dimension between planes when it is first constrained;
 * - `plane-pair`: two neighbouring planes of one axis ("between planes"), saved the same way;
 * - `plane-string`: the planes of one axis in order (the EQ toggle above their string).
 *
 * Profile session of a 3D object's child (`src/editor/sketch/family-profile.ts`): the intent is
 * held on the session's sketch dimensions until Accept writes the planes;
 * - `profile-dimension`: one sketch dimension of the session (Constrain, Release);
 * - `profile-string`: a string of the session's sketch dimensions (the EQ toggle).
 */
export type ConstraintTarget =
  | { kind: 'detail-dimension'; dimensionId: string }
  | { kind: 'detail-string'; dimensionIds: readonly string[] }
  | { kind: 'detail-align'; planeId?: string }
  | { kind: 'face-to-plane'; childId: string; face: FamilyFace; planeId: string }
  | { kind: 'plane-pair'; anchorPlaneId: string; movedPlaneId: string }
  | { kind: 'plane-string'; axis: 'x' | 'y' | 'z'; planeIds: readonly string[] }
  | { kind: 'profile-dimension'; dimensionId: string }
  | { kind: 'profile-string'; dimensionIds: readonly string[] }

/** Whether `target` is a string's EQ toggle (drawn as `EQ`, not as the clamp). */
export const isEqualToggleTarget = (target: ConstraintTarget): boolean =>
  target.kind === 'detail-string' ||
  target.kind === 'plane-string' ||
  target.kind === 'profile-string'

/**
 * The glyph of one badge:
 * - `open`: constrainable, not constrained (shown on hover and selection; a click constrains);
 * - `closed`: constrained (shown all the time in the session; a click releases);
 * - `equal`: set by EQ (the text reads `EQ`; Release is the EQ toggle's);
 * - `unavailable`: a dimension that is never constrained here, with the reason (a label, a size,
 *   a kind not in phase 1); no glyph is drawn, the Inspector shows the reason.
 */
export interface MeasurementConstraint {
  state: 'open' | 'closed' | 'equal' | 'unavailable'
  target: ConstraintTarget
  reason?: string
  /** The EQ group of an `equal` badge. */
  group?: string
}
