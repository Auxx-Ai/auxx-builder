/**
 * What a finger changes, free of imports so that the grid engine and the Estimator can read it
 * without the editor's policy (and the design model behind it).
 */

/**
 * The type of the pointer in use, for tuning read where no event is at hand (a tool's state step
 * knows a point and a scale only). The pointer-kind store (`ui/lib/pointer-kind.ts`) sets it with
 * its first read; until then, and in a worker or a test, it is a mouse.
 */
let livePointer: () => 'touch' | 'mouse' = () => 'mouse'
export const setLivePointerType = (read: () => 'touch' | 'mouse') => {
  livePointer = read
}
export const livePointerType = (): 'touch' | 'mouse' => livePointer()

/**
 * Touch values of the pointer-dependent tuning (touch and mobile, F13): a finger covers its target
 * and trembles, so hit areas and tolerances are wider and a drag starts later. A mouse and a pen
 * keep `INTERACTION_DEFAULTS` and each call site's own drag threshold.
 */
export const TOUCH_POINTER = Object.freeze({
  /** Shared wall ends require a deliberate pull beyond the finger's snap radius. */
  wallDetachPx: 42,
  /** Hit radius of an edit handle (wall ends, jambs, dimension grips): a 44 px target. */
  handleHitRadiusPx: 22,
  /** Pick tolerance around faces, projected edges and text frames. */
  cursorFaceTolerancePx: 22,
  snapAttractionPx: 12,
  /** A press becomes a drag beyond this distance; a tap and a long press stay within it. */
  dragThresholdPx: 10,
  /** Diameter of the invisible hit area around a drawn DOM grip. */
  gripHitPx: 44,
  /** Double tap: the second tap lands within this time and distance of the first. */
  doubleTapMs: 350,
  doubleTapPx: 40,
  /** A touch held this long without moving opens the context menu. */
  longPressMs: 500,
  /**
   * A finger that rests this long before it moves aims the first point of a line; one that moves
   * sooner draws the whole segment.
   */
  aimHoldMs: 350,
  /** Smallest text of what helps on screen only: level heads and badges, never a sheet's text. */
  minTextPx: 11,
})
