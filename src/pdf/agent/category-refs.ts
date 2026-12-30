/**
 * The PDF agent's category set references: the shared rule of `src/agent/core/category-refs.ts`
 * over a PDF's choice fields (a category set became the choice field of its id). A port request
 * that names sets (`zoneSetIds`) reads them here: by id, name or unique id prefix, an ambiguous one
 * refused with its candidates.
 */
import {
  type CategoryRefHints,
  type CategoryRefRefusal,
  isCategoryRefRefusal,
  resolveCategorySetRefs,
} from '../../agent/core/category-refs'
import type { PdfDocument } from '../model/document'

export { isCategoryRefRefusal }

/** What a PDF refusal says when the PDF has no choice field: the tool that makes one. */
export const NO_CATEGORY_SET_HINT = 'add a choice field with manage_takeoff_fields'

const DEFAULT_HINTS: CategoryRefHints = { none: NO_CATEGORY_SET_HINT, noun: 'choice field' }

/** The ids of the choice fields of `document` that `refs` name, each once, or the refusal. */
export function pdfCategorySetIds(
  document: Pick<PdfDocument, 'records'>,
  refs: readonly string[],
  hints: CategoryRefHints = {},
): string[] | CategoryRefRefusal {
  const fields = (document.records.fields ?? []).filter((field) => field.kind === 'choice')
  return resolveCategorySetRefs(fields, refs, { ...DEFAULT_HINTS, ...hints })
}
