/**
 * The notice that a newer version can be downloaded, as the page sees it: for an app that does not
 * update itself. Types only, shared by the `Platform` interface and the desktop bridge types, which
 * the Electron preload compiles against.
 */

/** Present on `Platform.newVersion` in a packaged app that looks for new versions. */
export interface NewVersionHost {
  /** The newer version found, or null. */
  found(): Promise<string | null>
  /** Calls `listener` with each change of `found`; returns the unsubscribe. */
  subscribe(listener: (version: string | null) => void): () => void
  /** Whether the app looks at all; kept on this computer. */
  enabled(): Promise<boolean>
  setEnabled(enabled: boolean): Promise<void>
  /** Opens the download page in the browser. */
  openDownload(): Promise<void>
}
