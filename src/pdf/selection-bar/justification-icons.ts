/**
 * The selection bar's Justification tabs with their icons. `resolve.ts` leaves them out, since
 * Match properties reads those fields in the headless runner, which may not load lucide.
 */
import type { PdfBandJustification } from '../model/measurement-type'
import { BAND_JUSTIFICATION_ICONS } from '../measure/band-justification-icons'
import { MEASUREMENT_JUSTIFICATION_FIELD, type PdfSelectionBar } from './resolve'

export const withJustificationIcons = (
  fields: PdfSelectionBar['fields'],
): PdfSelectionBar['fields'] =>
  fields.map((field) =>
    'options' in field && field.field === MEASUREMENT_JUSTIFICATION_FIELD
      ? {
          ...field,
          options: field.options.map((option) => ({
            ...option,
            icon: BAND_JUSTIFICATION_ICONS[option.value as PdfBandJustification],
          })),
        }
      : field,
  )
