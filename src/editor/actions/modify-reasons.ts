/**
 * Refusals of the modify tools shared by the model and the sketch sessions, in a leaf module (no
 * imports) so the record-free sketch core reads them. Re-exported from `messages.ts` under the same
 * names.
 */

/** Move, Copy, Array: the destination is the base point (each side applies its own threshold). */
export const ZERO_DISTANCE_REASON = 'Pick a destination away from the base point.'

/** Offset: the distance is zero or negative (`offsetDistanceAllowed`). */
export const OFFSET_ZERO_REASON = 'Offset by a distance greater than zero.'
