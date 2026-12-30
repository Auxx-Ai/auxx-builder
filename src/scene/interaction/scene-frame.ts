/**
 * Pointer moves delivered in the frame that draws them.
 *
 * A coalesced move used to arrive in an animation frame of its own; what it wrote (the pointer
 * overlay store, a drag preview) asked R3F for a frame from inside that callback, and R3F's demand
 * loop requested it for the next one: the glyphs drew a frame late. Here the move is delivered at
 * the start of R3F's loop pass (a global `addEffect`, which runs before every root's `useFrame`
 * and render), so a store written by the move is read and drawn in that same pass.
 *
 * For the pass to happen, `beforeSceneFrame` starts R3F's loop when it is idle without asking any
 * root for a render: it invalidates one demand root (which requests the loop's frame) and gives
 * the root its frame count back. A pass that the move leaves with nothing to draw renders nothing
 * and stops the loop again. The loop's frame is requested before the caller's own animation frame,
 * so it runs first; the caller keeps that frame as the fallback (no root, a hidden canvas, a tile
 * window's frames running ahead of the main window's) and cancels it once delivered.
 */
import { _roots, addEffect, invalidate, type RootState } from '@react-three/fiber'
import { installSceneFrameDeadline } from './scene-frame-deadline'

// The scheduler's frame deadline reads this loop (`UR-2` item 7); the viewports load this module.
installSceneFrameDeadline()

/** The flushes waiting for R3F's next loop pass. */
const due = new Set<() => void>()
let listening = false

const runDue = () => {
  if (!due.size) return
  const now = [...due]
  due.clear()
  for (const flush of now) flush()
}

/**
 * Runs `flush` at the start of R3F's next loop pass, before any root draws, and makes sure that
 * pass happens. `flush` must call `dropSceneFrame(flush)` (or be harmless to call) once it ran.
 */
export function beforeSceneFrame(flush: () => void) {
  if (!listening) {
    listening = true
    addEffect(runDue)
  }
  due.add(flush)
  startSceneLoop()
}

/** Forgets a flush registered with `beforeSceneFrame` (it ran, or was cancelled). */
export function dropSceneFrame(flush: () => void) {
  due.delete(flush)
}

/**
 * Has R3F's loop run on the next frame without drawing anything for it. A root that already
 * waits for a frame (or draws every frame) means the loop is scheduled.
 */
function startSceneLoop() {
  let idle: RootState | null = null
  for (const root of _roots.values()) {
    const state = root.store.getState()
    if (!state.internal.active || state.gl.xr?.isPresenting) continue
    if (state.frameloop === 'always') return
    if (state.frameloop !== 'demand') continue
    if (state.internal.frames > 0) return
    idle ??= state
  }
  if (!idle) return
  invalidate(idle)
  // The loop is requested; the root itself draws only if the move (or anything else) asks.
  idle.internal.frames = 0
}
