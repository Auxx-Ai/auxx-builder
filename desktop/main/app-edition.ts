/**
 * Which desktop app this build is. `scripts/desktop-build.mjs` defines `__AUXX_APP__` as `pdf` for
 * Auxx PDF as its own app; every other build, and the tests, are the full app. What only the full
 * app has (the cloud account, the structural solver, updates) is handed over by its entry
 * (`main-builder.ts`) before `main.ts` runs, so the open app's entry (`main-pdf.ts`) loads none of
 * it; that one hands over its new version notice (`pdf-parts.ts`).
 */
import type { BrowserWindow } from 'electron'

declare const __AUXX_APP__: string
export const PDF_ONLY = typeof __AUXX_APP__ === 'string' && __AUXX_APP__ === 'pdf'

/** The app's name in its windows, menus and messages; also its data folder's. */
export const APP_NAME = PDF_ONLY ? 'Auxx PDF' : 'Auxx Builder'
/** The name AI apps know the local MCP server by. */
export const AGENT_SERVER_NAME = PDF_ONLY ? 'auxx-pdf' : 'auxx-desktop'

export interface DesktopParts {
  /** The cloud API the account talks to; null: no account. */
  apiBase: string | null
  /** The updater runs in this build. */
  updates: boolean
  /** The app looks for new versions and says so, without installing them (`new-version.ts`). */
  newVersion?: boolean
  /** Installs the parts' own IPC, once the single-instance lock is held. */
  install(host: {
    origins: readonly string[]
    getWindow: () => BrowserWindow | undefined
    windows: () => BrowserWindow[]
  }): void
  startUpdates(beforeInstall: () => Promise<void>): unknown
}

let parts: DesktopParts | null = null

export function setDesktopParts(next: DesktopParts): void {
  parts = next
}

export const desktopParts = (): DesktopParts | null => parts
