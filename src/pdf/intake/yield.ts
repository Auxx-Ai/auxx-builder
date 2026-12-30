/**
 * The main thread given back between pieces of intake's work: the split's loop between files and
 * the after-work's batches of sheets, scales (`intake-scales.ts`) and links
 * (`project/auto-links.ts`). One helper, so every part of intake yields the same way.
 */

/**
 * Gives the main thread back for a moment: `scheduler.yield()` where the browser has it (the
 * caller's work goes first in the queue again), else a `setTimeout(0)` task.
 */
export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (typeof scheduler?.yield === 'function') return scheduler.yield()
  return new Promise((resolve) => setTimeout(resolve, 0))
}
