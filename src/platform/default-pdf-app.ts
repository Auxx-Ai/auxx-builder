/**
 * The desktop app as the computer's default PDF app, as the renderer sees it. Types only: shared by
 * the `Platform` interface and the desktop bridge types (`src/platform/desktop/bridge-types.ts`),
 * which the Electron preload compiles against, so nothing here may import or hold run-time values.
 */

/** Where Make default sends the person on Windows (DP5); `none` on macOS, which asks itself. */
export type DefaultPdfAppSettingsPage = 'none' | 'app' | 'general'

export interface DefaultPdfAppStatus {
  /** The app opens PDFs double-clicked in Finder or Explorer. */
  readonly isDefault: boolean
  /** The app that opens PDFs now ("Preview", "Auxx Builder"), when the system says. */
  readonly currentName: string | null
  /**
   * Make default can be offered: a packaged app, on macOS run from an Applications folder with its
   * helper, or on Windows (DP3).
   */
  readonly canChange: boolean
  /** Ask to become the default PDF app (DP6); off after Don't ask again. */
  readonly askEnabled: boolean
  /** The card may show now (DP3): not the default, asking on, not asked this app session or lately. */
  readonly shouldAsk: boolean
  readonly settingsPage: DefaultPdfAppSettingsPage
}

/** What Make default did (DP5). */
export type MakeDefaultPdfAppResult =
  | { readonly outcome: 'default' }
  /** macOS: the person kept the other app in the system's confirmation. */
  | { readonly outcome: 'kept' }
  /** Windows: Settings opened; the person picks the app there. */
  | { readonly outcome: 'settings-opened'; readonly page: 'app' | 'general' }
  | { readonly outcome: 'failed'; readonly message: string }

/**
 * The card's answers (DP3, DP4, DP6): `shown` when it appears (once per app session), `not-now`
 * (Not now, ×, a kept or unfinished Make default), `never` (Don't ask again, the switch off) and
 * `ask` (the switch on again).
 */
export type DefaultPdfAppAnswer = 'shown' | 'not-now' | 'never' | 'ask'

/** Present on `Platform.defaultPdfApp` in the desktop app on macOS and Windows. */
export interface DefaultPdfAppHost {
  status(): Promise<DefaultPdfAppStatus>
  makeDefault(): Promise<MakeDefaultPdfAppResult>
  answer(answer: DefaultPdfAppAnswer): Promise<DefaultPdfAppStatus>
}
