/**
 * The live PDF appearance for a pane: follows the preference and the app theme, in this tab,
 * another tab or, signed in, another device.
 */
import { usePreference } from '../../shell/preferences/hooks'
import { useDarkMode } from '../../ui/lib/theme'
import { type PdfEffectiveAppearance, resolvePdfAppearance } from './appearance'

/** A pane's look, for all its pages. `showOriginalColors` is `PdfPresentation.showOriginalColors`. */
export function usePdfEffectiveAppearance(
  showOriginalColors: boolean | undefined,
): PdfEffectiveAppearance {
  const preference = usePreference('general.pdfAppearance', 'pdf')
  const appTheme = useDarkMode() ? 'dark' : 'light'
  return resolvePdfAppearance({
    preference,
    appTheme,
    showOriginalColors: !!showOriginalColors,
  })
}
