/**
 * Requests to open the About dialog (`src/ui/about-dialog.tsx`) from any app's Help menu: the
 * design, PDF and Estimator action tables call `requestAbout`, and one host mounted with the
 * router (`src/app/about-host.tsx`) shows the shared dialog over whichever app is open, as the
 * first-run wizard's requests work (`./first-run.ts`). A request made before the host listens is
 * kept until it does.
 */

let pending = false
const listeners = new Set<() => void>()

/** Opens the About dialog (Help › About Auxx Builder in every app). */
export function requestAbout(): void {
  if (listeners.size === 0) pending = true
  for (const listener of [...listeners]) listener()
}

/** Calls `listener` on each request, a waiting one first; returns the unsubscribe. */
export function onAboutRequest(listener: () => void): () => void {
  listeners.add(listener)
  if (pending) {
    pending = false
    listener()
  }
  return () => {
    listeners.delete(listener)
  }
}
