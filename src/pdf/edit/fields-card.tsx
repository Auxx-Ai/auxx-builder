/**
 * The **Fields card** on the canvas (mockup `docs/plans/estimator/mockups/takeoff-fields.html`):
 * the anchored card (LB30's surface, 300 px wide) the Fields button beside the label's T button
 * opens (`dimension-text-overlay.tsx`). It holds the same rows as the Inspector's Fields section
 * (`PdfFieldRowsView` over `field-rows.ts`), and is the main surface while a count's item or an
 * object's edge or a Linear's segment is drilled in: then it edits that item, edge or segment.
 *
 * - The header reads "Fields", with Close.
 * - The place line reads the target: "Item 3 of 12 · Columns 600×600", "Edge 2 of 6 · Slab 200",
 *   "Segment 2 of 6 · Footing", "Slab 200 · Deck".
 * - The footer has "Reset all to <parent>" (the count, the object, the Linear; "Reset all" on
 *   objects), one undo step through `setFieldValuesMutation`; Copy and Paste of the fields, not
 *   while an edge or a segment is drilled in; and "Edit fields…" (the Fields dialog, stream H).
 */
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import {
  AnchoredCardFooter,
  AnchoredCardHeader,
  anchoredPopoverClassName,
} from '../../ui/components/anchored-card'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import { ScrollArea } from '../../ui/components/scroll-area'
import { FieldNote, FieldPanel } from '../../ui/field-panel'
import { cn } from '../../ui/lib/utils'
import { PdfFieldsCardCopyPaste } from '../inspector/field-copy-paste'
import {
  fieldRowsLength,
  fieldRowsOwned,
  fieldRowsResetAllMutation,
  type PdfFieldRows,
} from '../inspector/field-rows'
import { PdfFieldRowsView } from '../inspector/field-rows-view'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'

/** The `PopoverContent` class of the Fields card: the anchored card's surface, 300 px wide. */
export const PDF_FIELDS_CARD_CLASS = cn(anchoredPopoverClassName, 'w-[300px]')

/**
 * The rows' height, on the viewport (`ScrollArea`): 60vh, or what the room the popover has leaves
 * under the header, the place line and the footer, so those stay on screen and the last row scrolls
 * into view wherever the card opens.
 */
const FIELDS_CARD_ROWS_CLASS =
  'max-h-[min(60vh,calc(var(--radix-popover-content-available-height,100vh)-6rem))]'

/** The footer's Reset all: "Reset all to count", "Reset all to Linear", "Reset all". */
export const fieldsCardResetLabel = (rows: Pick<PdfFieldRows, 'parent'> | null): string =>
  rows?.parent ? `Reset all to ${rows.parent}` : 'Reset all'

export interface PdfFieldsCardProps {
  document: Pick<PdfDocument, 'documentId' | 'records' | 'pages'>
  /** The rows of the target; null: no field applies here. */
  rows: PdfFieldRows | null
  /** The place line while there are no rows (the markup's name). */
  fallbackPlace?: string
  run: PdfRunCommand
  /** Edit fields…: the Fields dialog on a field, or on the list (null). Absent: not offered. */
  onEditFields?: (fieldId: string | null) => void
  onClose(): void
}

export function PdfFieldsCard({
  document,
  rows,
  fallbackPlace = '',
  run,
  onEditFields,
  onClose,
}: PdfFieldsCardProps) {
  const owned = rows ? fieldRowsOwned(rows).length : 0
  const place = rows?.place ?? fallbackPlace
  return (
    <div data-pdf-fields-card="" className="flex min-h-0 flex-col">
      <AnchoredCardHeader className="h-7.5 gap-0.5 pr-1 pl-2.5">
        <SlidersHorizontal aria-hidden="true" className="size-3.5 shrink-0" />
        <strong className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold">Fields</strong>
        <IconButton size="icon-2xs" label="Close fields" data-pdf-fields-close="" onClick={onClose}>
          <X />
        </IconButton>
      </AnchoredCardHeader>
      {place && (
        <p
          data-pdf-fields-place=""
          className="truncate px-2.5 pb-1.5 text-[11px] text-muted-foreground"
          title={place}
        >
          {place}
        </p>
      )}
      <ScrollArea
        className="min-h-0 shrink border-t"
        viewportClassName={FIELDS_CARD_ROWS_CLASS}
        scrollbarClassName="mr-0.5 w-1 before:w-2"
        noFade
      >
        {rows ? (
          <FieldPanel
            orientation="horizontal"
            appearance="plain"
            defaultLabelWidth={132}
            resizeId="fields-card"
          >
            <PdfFieldRowsView
              rows={rows}
              run={run}
              length={fieldRowsLength(document, rows)}
              {...(onEditFields ? { onEditFields } : {})}
            />
          </FieldPanel>
        ) : (
          <FieldNote className="px-2.5 py-2">No field applies here.</FieldNote>
        )}
      </ScrollArea>
      <AnchoredCardFooter className="flex-wrap">
        <Button
          variant="ghost"
          size="xs"
          data-pdf-fields-reset-all=""
          disabled={!rows || !owned || rows.locked}
          onClick={() => {
            const mutation = rows && fieldRowsResetAllMutation(rows)
            if (mutation) run(mutation)
          }}
        >
          <RotateCcw aria-hidden="true" />
          {fieldsCardResetLabel(rows)}
        </Button>
        <PdfFieldsCardCopyPaste document={document} rows={rows} run={run} />
        <span className="flex-1" />
        {onEditFields && (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            data-pdf-fields-edit=""
            onClick={() => onEditFields(null)}
          >
            Edit fields…
          </Button>
        )}
      </AnchoredCardFooter>
    </div>
  )
}
