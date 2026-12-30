/**
 * workbook-to-estimate.md WE44: which book fields an edit of the template touched, read from the
 * template before and after it was saved, so a project whose own takeoff sheet made the edit takes
 * those fields' changes in the same step (`followBook`'s `also`) and no other field's.
 *
 * A field is touched when it is new, gone, or differs in anything it saves (name, unit, formula,
 * Priced by, Split lines by, Cost under, Used by…). A lookup table is no field: a table's cells,
 * bands and axes are read by the project through the book (`PdfFieldWorkItem.pricedBy.recordId`),
 * so a table saved alone touches nothing; a table chosen as Priced by touches the work item.
 */
import type { TakeoffTemplate } from './contract/template'
import { fieldsOf } from './contract/template-edits'

/** `value` as text with its keys sorted, so a save that reorders keys reads as no change. */
function stableText(value: unknown): string {
  return JSON.stringify(value, (_key, held: unknown) =>
    held && typeof held === 'object' && !Array.isArray(held)
      ? Object.fromEntries(
          Object.entries(held as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : held,
  )
}

/** The ids of the fields that differ between `before` and `after`, in `after`'s order, then gone. */
export function touchedTemplateFields(before: TakeoffTemplate, after: TakeoffTemplate): string[] {
  const was = new Map(fieldsOf(before).map((field) => [field.id, stableText(field)]))
  const now = fieldsOf(after)
  const touched = now
    .filter((field) => was.get(field.id) !== stableText(field))
    .map((field) => field.id)
  const kept = new Set(now.map((field) => field.id))
  for (const id of was.keys()) if (!kept.has(id)) touched.push(id)
  return touched
}
