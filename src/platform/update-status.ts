/**
 * The desktop app's self-update as the renderer sees it (desktop app and build targets plan). Types
 * only: shared by the `Platform` interface and the desktop bridge types
 * (`src/platform/desktop/bridge-types.ts`), which the Electron preload compiles against, so nothing
 * here may import or hold run-time values.
 */

/** Where the background update is. Checks and downloads are silent; only `ready` is shown. */
export type UpdateStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | { readonly state: 'downloading'; readonly version: string; readonly percent: number }
  | { readonly state: 'ready'; readonly version: string }
  | { readonly state: 'error'; readonly message: string }

/**
 * The answer to Restart to update. The app never restarts on its own; when the user asks, it still
 * refuses while an open file has changes not yet written to it (`unwritten-changes`).
 */
export type RestartToUpdateResult =
  | { readonly restarting: true }
  | { readonly restarting: false; readonly reason: 'not-ready' | 'unwritten-changes' }

/** Present on `Platform.updates` exactly when `capabilities.autoUpdate` (a packaged desktop app). */
export interface UpdateHost {
  status(): Promise<UpdateStatus>
  /** Calls `listener` with every new status; returns the unsubscribe. */
  subscribe(listener: (status: UpdateStatus) => void): () => void
  restartToUpdate(): Promise<RestartToUpdateResult>
}
