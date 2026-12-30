/**
 * What the three places of PDF appearance share: the action ids, the choices' icons and the setter.
 * Each place reads and writes the one preference, so they stay in step by themselves. Changing it
 * touches no document, camera, selection or undo history.
 */
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { PDF_APPEARANCE_CHOICES } from '../../shell/preferences/registry'
import { preferenceStore } from '../../shell/preferences/store'
import type { RibbonSettingsChoice } from '../../shell/ui/ribbon/contracts'
import type { PdfAppearancePreference } from './appearance'

export const PDF_APPEARANCE_ACTION_PREFIX = 'pdf-appearance-'
export const SHOW_ORIGINAL_COLORS_ACTION_ID = 'show-original-colors'

/** The View tab's radio item of `choice`. */
export const pdfAppearanceActionId = (choice: PdfAppearancePreference) =>
  `${PDF_APPEARANCE_ACTION_PREFIX}${choice}`

/** The choices' colour icon ids. */
export const PDF_APPEARANCE_ICONS: Readonly<Record<PdfAppearancePreference, ColourIconId>> = {
  'follow-theme': 'appearance-follow',
  original: 'appearance-original',
  dim: 'appearance-dim',
  dark: 'appearance-dark',
}

/** Writes the preference. */
export function setPdfAppearance(choice: PdfAppearancePreference): void {
  preferenceStore().set('general.pdfAppearance', choice, 'pdf')
}

/** Follow app theme on the settings tile's row, where the full label wrapped the row. */
export const PDF_APPEARANCE_FOLLOW_SHORT = 'Auto'

/**
 * The settings tile's row (`LentRibbon.settingsChoice`), showing the current choice; Follow app
 * theme is shortened there and keeps its label in the submenu.
 */
export function pdfAppearanceSettingsChoice(
  current: PdfAppearancePreference,
): RibbonSettingsChoice {
  return {
    id: 'pdf-appearance',
    label: 'PDF appearance',
    icon: PDF_APPEARANCE_ICONS[current],
    value: current,
    options: PDF_APPEARANCE_CHOICES.map((option) =>
      option.value === 'follow-theme' ? { ...option, short: PDF_APPEARANCE_FOLLOW_SHORT } : option,
    ),
    onChange: (value) => setPdfAppearance(value as PdfAppearancePreference),
  }
}
