/**
 * The Inspector's **Fields** section (mockup `docs/plans/estimator/mockups/takeoff-fields.html`):
 * one section in place of the Categories and Inputs sections for takeoff objects. Its rows are
 * `field-rows.ts`'s over the selection's target: the objects, or with a count's items, an object's
 * edges or a Linear's segments picked (drilled in), those, the header then saying "this item", "3
 * edges" or "this segment". Drawn by `PdfFieldRowsView`, which the Fields card on the canvas draws
 * too, flat; here a long list stands in groups (F39, F40).
 */
import { InspectorSection } from '../../ui/inspector-section'
import type { DisplayPreferences } from '../../units/display'
import { type PdfFieldCopyDocument, PdfFieldsSectionMenu } from './field-copy-paste'
import type { PdfFieldRows, PdfFieldRowsScope } from './field-rows'
import { PdfFieldRowsView } from './field-rows-view'
import type { PdfRunCommand } from './run-command'

/** The section header's aside (mockup: "Fields this item"): what the rows edit while drilled in. */
export function fieldRowsScopeText(rows: Pick<PdfFieldRows, 'scope' | 'target'>): string {
  const scope: PdfFieldRowsScope = rows.scope
  if (scope === 'item') return 'this item'
  if (scope === 'edge') return 'this edge'
  if (scope === 'segment') return 'this segment'
  if (scope === 'items' && rows.target.kind === 'items')
    return `${rows.target.pointIndexes.length} items`
  if (scope === 'edges' && rows.target.kind === 'edges') return `${rows.target.edges.length} edges`
  if (scope === 'segments' && rows.target.kind === 'segments')
    return `${rows.target.segmentIndexes.length} segments`
  return ''
}

export function PdfFieldsSection({
  document,
  rows,
  run,
  onEditFields,
  length,
}: {
  /** What Copy fields and Paste fields read. */
  document: PdfFieldCopyDocument
  rows: PdfFieldRows
  run: PdfRunCommand
  /** Edit fields…: the Fields dialog on a field (stream H). Absent: not offered. */
  onEditFields?: (fieldId: string) => void
  /** Units of the lengths: the first object's scale (`fieldRowsLength`). */
  length: DisplayPreferences
}) {
  const aside = fieldRowsScopeText(rows)
  return (
    <InspectorSection
      title="Fields"
      {...(aside ? { secondary: aside } : {})}
      actions={<PdfFieldsSectionMenu document={document} rows={rows} run={run} />}
    >
      <PdfFieldRowsView
        rows={rows}
        run={run}
        length={length}
        grouped
        {...(onEditFields ? { onEditFields } : {})}
      />
    </InspectorSection>
  )
}
