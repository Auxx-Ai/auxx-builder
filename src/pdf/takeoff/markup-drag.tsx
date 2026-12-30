/**
 * Markups dragged onto a Takeoff condition on the drag session (tree list drag plan): the payload
 * type, the ghost's cards and the condition icon they share with the Takeoff rows. Sources: the
 * Takeoff panel's selection chip, Markups List rows and the selection bar's handle.
 */
import { DragCard } from '../../ui/components/drag-ghost'
import type { DragSource } from '../../ui/drag/drag-session'
import type { PdfDocument } from '../model/document'
import { PdfKindIcon } from '../types-dialog/type-sample'
import { typeSwatchPattern } from './swatches'
import { isCondition, type PdfCondition } from '../model/takeoff-tree'

/** The drag session's payload type of markup ids. */
export const PDF_MARKUPS_PAYLOAD = 'pdf-markups'

/** The color a condition's swatch shows: an area's fill, else its line color. */
const swatchColor = (type: PdfCondition): string =>
  (type.kind === 'measure-area' ? type.style.fillColor : null) ??
  type.style.strokeColor ??
  '#888888'

/**
 * A condition's kind icon with its color swatch: the type pickers' icon (`PdfKindIcon`, the
 * toolbar's tool icons), so a condition looks the same in the Takeoff panel and every picker.
 */
export function ConditionIcon({ type }: { type: PdfCondition }) {
  const pattern = typeSwatchPattern(type)
  return (
    <PdfKindIcon kind={type.kind} color={swatchColor(type)} {...(pattern ? { pattern } : {})} />
  )
}

/** A markup the drag names without its record (a project's index row, `MarkupRow`). */
export interface DraggedMarkupRow {
  id: string
  subject: string
  typeId: string | null
}

/**
 * The drag of markups `ids` of `document`: the payload and a card for each of the first four (its
 * condition's icon when it has one, and its subject). With `rows` (a project's Markups List),
 * markups the document does not hold (sheets not loaded) are dragged too, by their index rows: the
 * drop loads them (`SheetQuery.records`) before the command runs.
 */
export function markupsDragSource(
  document: Pick<PdfDocument, 'records'>,
  ids: readonly string[],
  rows?: readonly DraggedMarkupRow[],
): DragSource {
  const wanted = new Set(ids)
  const types = new Map(document.records.measurementTypes.map((type) => [type.id, type]))
  const held: DraggedMarkupRow[] = document.records.markups
    .filter((markup) => wanted.has(markup.id))
    .map((markup) => ({
      id: markup.id,
      subject: markup.subject,
      typeId: 'typeId' in markup ? markup.typeId : null,
    }))
  const heldIds = new Set(held.map((markup) => markup.id))
  const markups = rows
    ? [...held, ...rows.filter((row) => wanted.has(row.id) && !heldIds.has(row.id))]
    : held
  const cards = markups.slice(0, 4).map((markup) => {
    const type = markup.typeId ? types.get(markup.typeId) : undefined
    return (
      <DragCard
        key={markup.id}
        icon={type && isCondition(type) ? <ConditionIcon type={type} /> : undefined}
        name={markup.subject}
      />
    )
  })
  return { type: PDF_MARKUPS_PAYLOAD, ids: markups.map((markup) => markup.id), cards }
}
