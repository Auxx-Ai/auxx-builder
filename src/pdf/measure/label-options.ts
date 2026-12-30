/**
 * Labels of the LN-1 choices (A17) for the condition dialog, the Measurement types dialog and the
 * Inspector. Label content and Label quantity (A19) became the Label field.
 */
import type { PdfLabelLeader } from '../model/label-text'
import type { PdfBandJustification, PdfLinearDrawAs } from '../model/measurement-type'

export const LINEAR_DRAW_AS_LABELS: Readonly<Record<PdfLinearDrawAs, string>> = {
  line: 'Line',
  band: 'Band',
}

export const BAND_JUSTIFICATION_LABELS: Readonly<Record<PdfBandJustification, string>> = {
  center: 'Center',
  left: 'Left',
  right: 'Right',
}

/**
 * When a moved label draws its leader and how: the Leader select of every labelled kind's type page
 * (Markup types, Measurement types, the condition dialog).
 */
export const LABEL_LEADER_OPTIONS: readonly { value: PdfLabelLeader; label: string }[] = [
  { value: 'away', label: 'Line when moved away' },
  { value: 'arc', label: 'Arc when moved away' },
  { value: 'elbow', label: 'Elbow when moved away' },
  { value: 'never', label: 'Never' },
]

/** The Label popover's Leader: one label's own, or its type's (LB32). */
export const LABEL_TYPE_LEADER = 'type'
export type PdfOwnLabelLeader = PdfLabelLeader | typeof LABEL_TYPE_LEADER
export const OWN_LABEL_LEADER_OPTIONS: readonly { value: PdfOwnLabelLeader; label: string }[] = [
  { value: LABEL_TYPE_LEADER, label: 'As type' },
  ...LABEL_LEADER_OPTIONS,
]
