/**
 * The Offset tool's last distance, remembered until the app closes: across tool restarts and across
 * Edit sketch on other objects and sheets, never saved in the PDF. Only the distance: Graphical or
 * Numerical and Copy stay per session, and Draw offset has its own.
 *
 * The session's reducers stay pure: they read and leave `PdfSketchState.rememberedOffset`, and each
 * host's outer step (`withSketchOffsetMemory`) hands it over to and from this store. Shared across
 * the tiles of one app on purpose.
 */

/** A distance as the last placement or bar edit used it. */
export interface PdfSketchOffsetDistance {
  /** Real mm on a calibrated page, paper mm on an uncalibrated one. */
  mm: number
  /** Which of the two: a page of the other sort starts blank, since neither converts sensibly. */
  calibrated: boolean
}

export interface PdfSketchOffsetMemory {
  get(): PdfSketchOffsetDistance | null
  /** Null forgets it (tests). */
  set(distance: PdfSketchOffsetDistance | null): void
}

/** A memory of its own, empty to start. */
export function memorySketchOffset(): PdfSketchOffsetMemory {
  let held: PdfSketchOffsetDistance | null = null
  return {
    get: () => held,
    set: (distance) => {
      held = distance
    },
  }
}

/** The app's: gone when the app closes. */
export const appSketchOffsetMemory: PdfSketchOffsetMemory = memorySketchOffset()

/** The part of a session this reads and writes (`PdfSketchState`). */
interface HoldsOffset {
  rememberedOffset?: PdfSketchOffsetDistance | null
}

/**
 * One step of a host's session around the store: the session gets what the store holds now (a
 * placement in another tile counts), and what the step leaves that is new goes back. `sketchOf` and
 * `withSketch` find the session in the host's state; a state without one passes through. Null
 * memory: the session keeps its own distance only.
 */
export function withSketchOffsetMemory<S, K extends HoldsOffset, Step extends { state: S }>(
  memory: PdfSketchOffsetMemory | null,
  sketchOf: (state: S) => K | null | undefined,
  withSketch: (state: S, sketch: K) => S,
  state: S,
  run: (state: S) => Step,
): Step {
  if (!memory) return run(state)
  const held = memory.get()
  const sketch = sketchOf(state)
  const given =
    sketch && (sketch.rememberedOffset ?? null) !== held
      ? withSketch(state, { ...sketch, rememberedOffset: held })
      : state
  const step = run(given)
  const left = sketchOf(step.state)?.rememberedOffset
  if (left && left !== held) memory.set(left)
  return step
}
