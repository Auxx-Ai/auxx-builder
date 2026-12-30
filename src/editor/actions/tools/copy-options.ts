/**
 * Copy's options: where the next copy is measured from and whether Copy repeats. Shared by Copy in
 * the design and in sketch sessions, kept between runs by the editor.
 *
 * The defaults live here and `MODEL_POLICY.copy` reads them, so the shared Move/Copy machine does
 * not load the policy table with its design messages (the PDF app's markup Copy, PDF-2 P2-j).
 */

/**
 * `last`: after a placement the next copy is made from the copy just placed, measured from its
 * destination (Revit's Multiple). `original`: every copy is made from the original selection,
 * measured from the first base point.
 */
export type CopyFrom = 'last' | 'original'

export interface CopyOptions {
  from: CopyFrom
  /** On: Copy places again after each placement until Escape or Finish; off: it ends after one. */
  multiple: boolean
}

/** Owner, October 8: copies chain from the last one placed, as Revit's Multiple. */
export const DEFAULT_COPY_OPTIONS: CopyOptions = Object.freeze({
  from: 'last',
  multiple: true,
})
