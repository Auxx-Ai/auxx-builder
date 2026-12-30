/**
 * The Inspector's rows of an area's holes fields, in the Quantities section: `holeFieldRowsOf`
 * drawn by `PdfFieldRowsView`, flat, as the Fields card draws its rows. With no hole picked they
 * cover every hole, reading Mixed where they differ; with holes picked (a click on a hole's corner,
 * ⇧ adds), only those. Reset goes back to what they inherit.
 */
import { useMemo } from 'react'
import { regionHoles } from '../measure/quantities'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { holeFieldsOf } from '../takeoff/field-list'
import { fieldRowsLength, holeFieldRowsOf } from './field-rows'
import { PdfFieldRowsView } from './field-rows-view'
import type { PdfRunCommand } from './run-command'

/** Whether `markup` is an area with holes and a holes field reaching its family. */
export const markupHoldsHoleFields = (
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): boolean =>
  markup.kind === 'measure-area' &&
  holeFieldsOf(document, markup).length > 0 &&
  regionHoles(markup.geometry).length > 0

export function PdfHoleFieldRows({
  document,
  markup,
  selectedHoles,
  run,
  onEditFields,
}: {
  document: PdfDocument
  markup: PdfMarkup
  selectedHoles: readonly number[]
  run: PdfRunCommand
  onEditFields?: (fieldId: string) => void
}) {
  const rows = useMemo(
    () => holeFieldRowsOf(document, markup, selectedHoles),
    [document, markup, selectedHoles],
  )
  const length = useMemo(() => rows && fieldRowsLength(document, rows), [document, rows])
  if (!rows || !length) return null
  return (
    <div data-pdf-hole-field-rows="" data-pdf-hole-field-loops={rows.holes?.loops.join(' ')}>
      <PdfFieldRowsView
        rows={rows}
        run={run}
        length={length}
        {...(onEditFields ? { onEditFields } : {})}
      />
    </div>
  )
}
