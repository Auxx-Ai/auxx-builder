/**
 * View › Link previews: whether hovering a link opens its preview. On by default; since the
 * preferences delivery a thin read of the registry's `pdfMarkup.linkPreviews` (the old key
 * `auxx-pdf-link-previews` is read once by the move and no longer written).
 */
import { setPreference, preference } from '../../shell/preferences'
import { usePreference } from '../../shell/preferences/hooks'

/** Whether link previews are on. */
export function linkPreviewsOn(): boolean {
  return preference('pdfMarkup.linkPreviews', 'pdf')
}

/** Turns link previews on or off (signed in, on every device). */
export function setLinkPreviewsOn(on: boolean): void {
  setPreference('pdfMarkup.linkPreviews', on, 'pdf')
}

/** The setting, re-rendering when it changes. */
export function useLinkPreviewsOn(): boolean {
  return usePreference('pdfMarkup.linkPreviews', 'pdf')
}
