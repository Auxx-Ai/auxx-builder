/**
 * PDF appearance: which look a pane's page takes. A personal display choice; it never changes a
 * document, a markup or a measurement.
 */

/** What the person chooses: the preference `general.pdfAppearance`. */
export type PdfAppearancePreference = 'follow-theme' | 'original' | 'dim' | 'dark'

/** What a page is drawn as. */
export type PdfEffectiveAppearance = 'original' | 'dim' | 'dark'

/**
 * The page's look. A pane showing original colors (PA5) is Original whatever the choice; otherwise
 * Follow app theme is Original in light and Dark in dark (PA2), and an explicit choice ignores the
 * theme. A page in a live comparison follows it like any other (PA9).
 */
export function resolvePdfAppearance(input: {
  preference: PdfAppearancePreference
  appTheme: 'light' | 'dark'
  /** The pane's temporary toggle. */
  showOriginalColors: boolean
}): PdfEffectiveAppearance {
  if (input.showOriginalColors) return 'original'
  if (input.preference === 'follow-theme') return input.appTheme === 'dark' ? 'dark' : 'original'
  return input.preference
}
