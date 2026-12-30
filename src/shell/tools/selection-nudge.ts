import { NUDGE } from '../../config/editor-policy'

/**
 * The arrow-key nudge of the selection (OF-SEL, as Revit): in plans, sections and sheets an arrow
 * key moves the selected items by a small screen-based step, Shift by a larger one, through the
 * Move funnel (`moveToolSelection`); a run of presses is one undo step. With nothing selected, in
 * the Isometric view or with a tool running the arrows keep their other uses (the Orbit tool's
 * quarter turns). The PDF app nudges selected markups and sketch points by the same rule; moved
 * here from `src/app` so both apps share it.
 */

/** A direction in the view plane (screen right +x, screen up +y). */
export interface NudgeDirection {
  x: number
  y: number
}

/** The view-plane direction of an arrow key (screen right is +x, screen up +y); null otherwise. */
export function arrowDirection(key: string): NudgeDirection | null {
  switch (key) {
    case 'ArrowLeft':
      return { x: -1, y: 0 }
    case 'ArrowRight':
      return { x: 1, y: 0 }
    case 'ArrowUp':
      return { x: 0, y: 1 }
    case 'ArrowDown':
      return { x: 0, y: -1 }
    default:
      return null
  }
}

/** `value` rounded to the nearest 1, 2 or 5 × 10ⁿ (0 for a value that is not positive). */
export function roundStep(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 0
  const power = 10 ** Math.floor(Math.log10(value))
  const scaled = value / power
  const nice = scaled < 1.5 ? 1 : scaled < 3.5 ? 2 : scaled < 7.5 ? 5 : 10
  return nice * power
}

/**
 * The nudge distance at `mmPerPixel` (the view's model or sheet mm per CSS pixel): `NUDGE.stepPx`
 * pixels rounded (`roundStep`), `NUDGE.largeFactor` times that with Shift; 0 without a scale.
 */
export function nudgeStep(mmPerPixel: number, large: boolean): number {
  const step = roundStep(mmPerPixel * NUDGE.stepPx)
  return large ? step * NUDGE.largeFactor : step
}

/** The run the last press belonged to. */
export interface NudgeRun {
  /** The undo merge tag of the run (`CommitOptions.mergeTag`). */
  tag: string
  /** When the last press of the run landed (ms, the caller's clock). */
  at: number
  /** The selection the run moves, as a key. */
  key: string
}

/**
 * The run a press at `now` on `ids` belongs to: `previous` continued when it moved the same
 * selection less than `NUDGE.runGapMs` before, otherwise a new run with a tag from `newTag`. The
 * history still starts a new step when another edit, an Undo or a Redo came between
 * (`DesignHistory.commit`).
 */
export function nextNudgeRun(
  previous: NudgeRun | null,
  ids: readonly string[],
  now: number,
  newTag: () => string,
): NudgeRun {
  const key = ids.join('\n')
  const continued = previous && previous.key === key && now - previous.at <= NUDGE.runGapMs
  return { tag: continued ? previous.tag : newTag(), at: now, key }
}
