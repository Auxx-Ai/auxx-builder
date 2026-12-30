/**
 * Field checks for parsed lengths in millimeters: each returns the message to show, or null. One
 * wording per rule (Q16): "Enter a positive …", "Enter zero or a positive …", "Enter a finite …",
 * naming the field's quantity when it has one (spacing, thickness, load height) and "length"
 * otherwise.
 */
export type LengthValidator = (mm: number) => string | null

/** Greater than zero. */
export const positive =
  (message: string): LengthValidator =>
  (mm) =>
    mm > 0 ? null : message
/** Zero or greater. */
export const nonnegative =
  (message: string): LengthValidator =>
  (mm) =>
    mm >= 0 ? null : message
/** At least `minimumMm`. */
export const atLeast =
  (minimumMm: number, message: string): LengthValidator =>
  (mm) =>
    mm >= minimumMm ? null : message
/** A finite number (any sign). */
export const finite =
  (message: string): LengthValidator =>
  (mm) =>
    Number.isFinite(mm) ? null : message
/** A finite number, zero or greater. */
export const finiteNonnegative =
  (message: string): LengthValidator =>
  (mm) =>
    Number.isFinite(mm) && mm >= 0 ? null : message

/** Default for inspector length rows. */
export const positiveLength = positive('Enter a positive length.')
export const nonnegativeLength = nonnegative('Enter zero or a positive length.')
/** Coordinates, signed offsets and elevations. */
export const finiteLength = finite('Enter a finite length.')
