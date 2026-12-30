/**
 * Feeds the main-thread scheduler's frame deadline from R3F's render loop (main-thread-
 * responsiveness.md, `UR-2` item 7): each loop pass records its frame timestamp, and a frame
 * counts as asked for while a live root draws every frame (`frameloop="always"`) or a demand root
 * waits for one (`internal.frames > 0`, set by `invalidate`). Only reads R3F's state; it never
 * requests a frame. Installed once, by `scene-frame.ts`.
 */
import { _roots, addEffect } from '@react-three/fiber'
import { noteAnimationFrame, setFramePendingProbe } from '../../platform/frame-deadline'

let installed = false

/** Whether any live R3F root has asked for a frame that has not run yet. */
export function sceneFramePending(): boolean {
  for (const root of _roots.values()) {
    const state = root.store.getState()
    if (!state.internal.active) continue
    if (state.frameloop === 'always') return true
    if (state.frameloop === 'demand' && state.internal.frames > 0) return true
  }
  return false
}

export function installSceneFrameDeadline(): void {
  if (installed) return
  installed = true
  addEffect(noteAnimationFrame)
  setFramePendingProbe(sceneFramePending)
}
