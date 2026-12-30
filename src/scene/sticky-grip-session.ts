/**
 * Lightweight coordination between `useSceneDrag`'s sticky click-to-stretch listener and editable
 * `GripPointerFeed` badge actions: when a user commits or cancels an active sticky grip from the
 * keyboard (`Enter` or badge `cancel`), calling `endStickyGrip()` immediately tears down the active
 * canvas sticky listener so subsequent pointer moves do not re-fire `move`. React-free.
 */
let teardown: (() => void) | null = null

/** Registers the active sticky grip's teardown callback (replacing any prior one). */
export function registerStickyGrip(onEnd: () => void): () => void {
  teardown = onEnd
  return () => {
    if (teardown === onEnd) teardown = null
  }
}

/** Whether a sticky click-to-stretch grip is currently active on the canvas. */
export function isStickyGripActive(): boolean {
  return teardown !== null
}

/** Ends the active sticky grip listener (called after a keyboard `Enter` commit or badge cancel). */
export function endStickyGrip(): void {
  const fn = teardown
  teardown = null
  fn?.()
}
