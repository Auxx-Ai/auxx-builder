/**
 * What the stitched plan's pointer gate does with a press or a hover (`useStitchPointerGate` in
 * `stitch-layer.tsx`), pure so each rule is tested:
 *
 * - **On the active cell** everything passes.
 * - **On a neighbour with nothing placed** (no tool mid-draw, no modify session) a primary or
 *   secondary press hands over: the sheet becomes active and the press is given again, so a click
 *   selects and a tool's first click places its first point there (STS2). The Pan tool's primary
 *   press passes and decides at its release, as its drag is a pan.
 * - **Mid-draw** (`spanning`: every drawing tool with input placed and every modify session, STS5)
 *   presses and hovers pass on any cell of the plan; the points stay in the active page's frame.
 * - **A gap** takes nothing, except what pans (Space, the middle button, the Pan tool).
 */
import type { StitchHit } from './stitch-view'

export type StitchHitKind = StitchHit['kind']

/** The gate's view of the pane when a pointer event arrives. */
export interface StitchGateState {
  /** A primary drag pans (the Pan tool). */
  panMode: boolean
  /** Space is held: the press is the view's pan. */
  spacePan: boolean
  /** A tool is mid-draw or a modify session runs: the active sheet stays. */
  hold: boolean
  /** Mid-draw: presses and hovers pass on any cell of the plan. */
  spanning: boolean
}

/**
 * - `pass`: the press goes on to the canvas.
 * - `hand-over`: taken; the neighbour becomes active and the press is given again there.
 * - `pan-click`: passes (a pan); a release about where it began hands over.
 * - `block`: goes nowhere.
 */
export type StitchPressAction = 'pass' | 'hand-over' | 'pan-click' | 'block'

/** What the gate does with a press of `button` on a point of `kind`. */
export function stitchPressAction(
  kind: StitchHitKind,
  button: number,
  state: StitchGateState,
): StitchPressAction {
  const clicks = button === 0 || button === 2
  if (kind === 'neighbour' && !state.spacePan && !state.hold && clicks)
    return state.panMode && button === 0 ? 'pan-click' : 'hand-over'
  if (state.panMode || state.spacePan || button === 1) return 'pass'
  return stitchHoverPasses(kind, state) ? 'pass' : 'block'
}

/** Whether a hover (no button down) on a point of `kind` reaches the canvas. */
export function stitchHoverPasses(
  kind: StitchHitKind,
  state: Pick<StitchGateState, 'spanning'>,
): boolean {
  return kind === 'active' || (state.spanning && kind === 'neighbour')
}

/**
 * What becomes of a press taken on a neighbour once the view changes (`giveAgain`):
 *
 * - `ask-again`: it is still on a neighbour (another sheet was on its way): hand over again.
 * - `wait`: the sheet is active, but the running tool does not yet read its page; given at a
 *   later frame, so a tool's first click lands on the page and is not refused as off the pages.
 * - `drop`: it lies on a gap now.
 * - `give`: given to the canvas.
 */
export type StitchGiveAgain = 'ask-again' | 'wait' | 'drop' | 'give'

export function stitchGiveAgain(kind: StitchHitKind, toolReady: boolean): StitchGiveAgain {
  if (kind === 'neighbour') return 'ask-again'
  if (kind === 'none') return 'drop'
  return toolReady ? 'give' : 'wait'
}

/** Frames a press waits for the tool to read its sheet before it is given anyway. */
export const STITCH_GIVE_WAIT_FRAMES = 30
