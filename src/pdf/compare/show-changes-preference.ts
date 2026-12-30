/**
 * View › Show changes ("Bulletin review" 2): whether the changes the latest issue found (its stored
 * Compare regions) are drawn as light outlines on a project's sheets. On by default; since the
 * preferences delivery a thin read of the registry's `pdfMarkup.showChanges`, as Link previews are
 * (`../settings/link-previews.ts`); the old key `auxx-pdf-show-changes` is read once by the move
 * and no longer written.
 */
import { setPreference, preference } from '../../shell/preferences'
import { usePreference } from '../../shell/preferences/hooks'

/** Whether changes are shown on project sheets. */
export function showChangesOn(): boolean {
  return preference('pdfMarkup.showChanges', 'pdf')
}

/** Turns Show changes on or off (signed in, on every device). */
export function setShowChangesOn(on: boolean): void {
  setPreference('pdfMarkup.showChanges', on, 'pdf')
}

/** The setting, re-rendering when it changes. */
export function useShowChangesOn(): boolean {
  return usePreference('pdfMarkup.showChanges', 'pdf')
}
