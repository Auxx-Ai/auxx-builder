/**
 * Match properties' **Fields** chip: the group's switch, reading `Fields 5 of 7` over the source's
 * answers, with a chevron opening their list to tick, in the card Paste fields uses. A tick applies
 * at once and is remembered (`copy-field-ticks.ts`), and the next paint reads it, so the card has
 * no footer. The list has no skips: what does not fit a target is reported after the click.
 */
import { ChevronDown, Paintbrush } from 'lucide-react'
import { usePreference } from '../../shell/preferences/hooks'
import { browserStorage } from '../../shell/preference-values'
import { ActionBarButton } from '../../shell/ui/editor-action-status'
import type { StatusFieldEmit } from '../../shell/ui/tool-status-bar'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { fieldPickPopoverClassName, PdfFieldPickCard } from '../inspector/field-pick-rows'
import { matchFieldsChipText } from '../selection-bar/match-properties'
import {
  tickedCopiedFields,
  withCopiedFieldTicks,
  writeCopyFieldTicks,
} from '../settings/copy-field-ticks'
import type { PdfAppStatusField, PdfMatchFieldsStatusField } from '../tools/common'

export function PdfMatchFieldsChip({
  field,
  emit,
}: {
  field: PdfMatchFieldsStatusField
  emit: StatusFieldEmit<PdfAppStatusField>
}) {
  const remembered = usePreference('pdfMarkup.copyFieldTicks', 'pdf') ?? {}
  const entries = field.entries ?? []
  const ticked = tickedCopiedFields({ entries: [...entries] }, remembered)
  const noList = !field.on
    ? 'Turn Fields on to choose them'
    : !entries.length
      ? 'Pick a source that shows field answers'
      : undefined
  return (
    <span className="inline-flex items-center" data-pdf-match-fields="">
      <ActionBarButton
        label={matchFieldsChipText(field.on, ticked.size, entries.length)}
        tooltip={field.tooltip}
        pressed={field.on}
        onClick={() => emit(field, !field.on)}
      />
      <Popover>
        <PopoverTrigger asChild>
          <ActionBarButton
            iconOnly
            label="Choose the fields to paint"
            icon={<ChevronDown />}
            {...(noList ? { disabledReason: noList } : {})}
          />
        </PopoverTrigger>
        {/* The focus goes in, so Escape closes the list rather than drops the source (`pdfKeyIgnored`). */}
        <PopoverContent
          align="start"
          collisionPadding={8}
          className={fieldPickPopoverClassName}
          data-pdf-match-fields-popover=""
        >
          <PdfFieldPickCard
            icon={<Paintbrush aria-hidden="true" className="size-3.5 shrink-0" />}
            title="Fields"
            place={field.place}
            fields={entries}
            ticked={ticked}
            onTickedChange={(next) =>
              writeCopyFieldTicks(browserStorage(), withCopiedFieldTicks(remembered, entries, next))
            }
          />
        </PopoverContent>
      </Popover>
    </span>
  )
}
