/**
 * The glyph runs a per-face text batch draws: one SDF block per laid-out line or rich text glyph
 * run, each with its own size, colour, opacity and clip rectangle. Who supplies them decides the
 * units: the PDF app gives page mm (its scene's units); an app whose scene is in other units gives
 * paper mm and a `toScene` matrix to `FaceTextBatch`.
 */

/** One glyph run, positioned. */
export interface TextBatchRun {
  text: string
  /** Left end of the baseline, paper mm (or scene units without `toScene`). */
  x: number
  y: number
  rotationRad: number
  fontSize: number
  color: string
  opacity: number
  /**
   * troika's `clipRect` in the block's own frame (origin on its baseline's left end, turned with
   * it), `[minX, minY, maxX, maxY]`; null: not clipped.
   */
  clipRect: [number, number, number, number] | null
  /**
   * Horizontal scale of the glyphs along the run (a text style's width factor); absent: 1.
   * `clipRect` is in the unscaled frame.
   */
  scaleX?: number
}

/** One SDF block of a text batch, kept across rebuilds by its key. */
export interface TextBatchLine extends TextBatchRun {
  /** The item the run belongs to: `FaceTextBatch`'s `hiddenItemId` hides an item's runs. */
  itemId: string
  /** Stable within the batch (the PDF: `itemId:primitive:run`). */
  key: string
}
