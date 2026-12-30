/**
 * The ids of the PDF app's Selection options commands: a toggle per pick group, a row per preset,
 * Reset and Select Multiple, in the Edit menu, ⌘K and `/`, bindable in Preferences › Keyboard with
 * no default keys except `SM`. The definitions are in `actions.ts`; the ribbon places in
 * `ribbon-tabs.ts` read these lists. Pure.
 */
import {
  PDF_PICK_GROUP_IDS,
  PDF_PICK_PRESETS,
  type PdfPickGroupId,
  type PdfPickPresetId,
} from '../interaction/pick-groups'

/** The command toggling one pick group ("Pick zones" …; PSO10's Pick guide lines among them). */
export const pdfPickGroupActionId = (group: PdfPickGroupId) => `pdf-pick-group:${group}`

/** The command applying one pick preset ("Pickable: Takeoff only" …). */
export const pdfPickPresetActionId = (preset: PdfPickPresetId) => `pdf-pick-preset:${preset}`

export const PDF_RESET_SELECTION_OPTIONS_ACTION_ID = 'pdf-reset-selection-options'

/** Select Multiple (`SM`, PSO3): session state, the menu's first row. */
export const PDF_SELECT_MULTIPLE_ACTION_ID = 'select-multiple'

/** The Guide lines group's command, a checked row of the ribbon's Guide lines group (PSO10). */
export const PDF_PICK_GUIDE_LINES_ACTION_ID = pdfPickGroupActionId('guide-lines')

/** Every pick group's command but Guide lines', which the Guide lines ribbon group lists. */
export const PDF_PICK_GROUP_ACTION_IDS: readonly string[] = PDF_PICK_GROUP_IDS.filter(
  (id) => id !== 'guide-lines',
).map(pdfPickGroupActionId)

export const PDF_PICK_PRESET_ACTION_IDS: readonly string[] = PDF_PICK_PRESETS.map((preset) =>
  pdfPickPresetActionId(preset.id),
)

/** Every Selection options command; personal preferences or session state, so view-only PDFs keep them. */
export const PDF_SELECTION_OPTION_ACTION_IDS: readonly string[] = [
  PDF_SELECT_MULTIPLE_ACTION_ID,
  ...PDF_PICK_GROUP_IDS.map(pdfPickGroupActionId),
  ...PDF_PICK_PRESET_ACTION_IDS,
  PDF_RESET_SELECTION_OPTIONS_ACTION_ID,
]
