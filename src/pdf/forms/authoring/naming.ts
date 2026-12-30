/**
 * Names of placed fields from the label text near them (`FA-d`). The label is the page's text on
 * the same line beside the box (to the left; for a checkbox or radio button first to the right,
 * where their labels usually stand), else directly above within `FORM_AUTHORING.labelAboveHeights`
 * box heights. Trailing colons and underscores and leading numbering are removed; the name is its
 * words in lower case joined by underscores (`Applicant name:` → `applicant_name`), made unique in
 * the document (`_2`, `_3`); the tooltip keeps the label as written. Without a label: `Text1`,
 * `Check2` … Pure; page mm.
 *
 * One label finder and one name maker for placing, Detect and Table fill: `label-names.ts`
 * (`FA-i`); this module keeps placing's sides and gap and the label cleaning for the tooltip.
 */
import type { PdfTextRun } from '../../../integrations/pdf'
import type { PdfFormBox } from '../../model/owned-form'
import { formTextPieces } from '../detect'
import {
  type FormLabelSide,
  fieldNameFromLabel,
  findFieldLabel,
  labelFieldName,
} from '../label-names'

/** The farthest a label beside a box may stand from it, mm. */
export const LABEL_BESIDE_MAX_GAP_MM = 60

/** Label text with trailing colons, underscores and dots and leading numbering removed. */
export function cleanLabel(text: string): string {
  return text
    .replace(/[\s_.:…-]+$/u, '')
    .replace(/^\s*(?:\(?\d+[.)]|\(?[a-z][.)]|\d+\s)\s*/iu, '')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The label of a box placed with `tool` among the page's runs, cleaned (`cleanLabel`), or null.
 * `mark`: a checkbox or radio button, whose label is looked for on its right first. Found by
 * Detect's label finder (`label-names.ts`, `findFieldLabel`), so placing and Detect agree.
 */
export function formFieldLabel(
  box: PdfFormBox,
  runs: readonly PdfTextRun[] | null,
  options: { mark?: boolean; above?: boolean } = {},
): string | null {
  if (!runs?.length) return null
  const sides: FormLabelSide[] = options.mark ? ['right', 'left'] : ['left']
  if (options.above !== false) sides.push('above')
  const label = findFieldLabel(box, formTextPieces(runs), {
    sides,
    sideMaxGapMm: LABEL_BESIDE_MAX_GAP_MM,
  })
  return (label && cleanLabel(label.text)) || null
}

/** A field name of a label: its words in lower case joined by underscores; null for none. */
export const nameFromLabel = (label: string): string | null => labelFieldName(cleanLabel(label))

/** The name of a new field: from its label, unique among `taken`; else `stem1`, `stem2` … */
export const newFormFieldName = (
  label: string | null,
  stem: string,
  taken: Iterable<string>,
): string => fieldNameFromLabel(label ? cleanLabel(label) : null, taken, stem)
