/**
 * View › Crosshairs: lines across the page tile under the mouse. Off by default; a thin read of the
 * registry's `pdfMarkup.crosshairs`, never in the PDF, the project or a view.
 */
import { preference, setPreference } from '../../shell/preferences'
import { usePreference } from '../../shell/preferences/hooks'

/** Whether the crosshairs are on. */
export function crosshairsOn(): boolean {
  return preference('pdfMarkup.crosshairs', 'pdf')
}

/** Turns the crosshairs on or off (signed in, on every device). */
export function setCrosshairsOn(on: boolean): void {
  setPreference('pdfMarkup.crosshairs', on, 'pdf')
}

/** The setting, re-rendering when it changes. */
export function useCrosshairsOn(): boolean {
  return usePreference('pdfMarkup.crosshairs', 'pdf')
}
