/**
 * The icons of a Linear band's Justification tabs on the action bars: the wall Location line's
 * (`LOCATION_LINE_ICONS`, the face on the drawn line).
 */
import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
} from 'lucide-react'
import type { PdfBandJustification } from '../model/measurement-type'

export const BAND_JUSTIFICATION_ICONS: Readonly<
  Record<PdfBandJustification, typeof AlignVerticalJustifyCenter>
> = {
  left: AlignVerticalJustifyStart,
  center: AlignVerticalJustifyCenter,
  right: AlignVerticalJustifyEnd,
}
