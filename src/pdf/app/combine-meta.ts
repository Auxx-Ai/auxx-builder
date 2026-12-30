/**
 * How the PDF app names and shows Combine shapes: one row per operation for the actions (Edit menu,
 * the right-click menu's Transform group) and the selection bar's Merge button and its ▾.
 */
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import type { PdfCombineResult } from '../commands/combine'
import { PDF_COMBINE_OPERATIONS, type PdfCombineOperation } from '../edit/combine'

export interface PdfCombineRow {
  operation: PdfCombineOperation
  label: string
  /** Its colour icon id. */
  icon: ColourIconId
  /** What the command does, for the shortcuts table and tooltips. */
  text: string
}

/** The PDF action id of `operation` (`combine-merge`, `combine-subtract`, `combine-intersect`). */
export const pdfCombineActionId = (operation: PdfCombineOperation) => `combine-${operation}`

/** The three operations in menu order: Merge, Subtract, Intersect (CB1). */
export const PDF_COMBINE_ROWS: readonly PdfCombineRow[] = [
  {
    operation: 'merge',
    label: 'Merge',
    icon: 'combine',
    text: 'Merge the selected closed shapes, Areas, Perimeters or zones into one',
  },
  {
    operation: 'subtract',
    label: 'Subtract',
    icon: 'combine',
    text: 'Take the other selected shapes out of the first selected one',
  },
  {
    operation: 'intersect',
    label: 'Intersect',
    icon: 'combine',
    text: 'Keep only the part the selected shapes have in common',
  },
]

export const PDF_COMBINE_ACTION_IDS: readonly string[] =
  PDF_COMBINE_OPERATIONS.map(pdfCombineActionId)

/** The kept markup as the message names it: "Area", "Perimeter", "zone", "polygon". */
export function pdfCombineKeptLabel(kind: string): string {
  if (kind === 'measure-area') return 'Area'
  if (kind === 'measure-perimeter') return 'Perimeter'
  if (kind === 'zone') return 'zone'
  return kind
}

const VERBS: Readonly<Record<PdfCombineOperation, string>> = {
  merge: 'Merged into',
  subtract: 'Subtracted from',
  intersect: 'Intersected into',
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * The status message after a combine (CB5): what was kept and removed, and the copies of a plain
 * shape's other parts (CB7).
 */
export function pdfCombineResultMessage(
  operation: PdfCombineOperation,
  result: PdfCombineResult,
  keptLabel: string,
): string {
  const removed = result.removed.length
  const sentences = [
    `${VERBS[operation]} the ${keptLabel}; ${count(removed, 'markup', 'markups')} removed.`,
  ]
  if (result.created.length)
    sentences.push(
      `${count(result.created.length, 'part apart was', 'parts apart were')} kept as ${
        result.created.length === 1 ? 'a copy' : 'copies'
      }.`,
    )
  return sentences.join(' ')
}
