/**
 * A number or length row's list while Mixed: a small chevron at the end of the value cell, opening
 * the selection's values and their counts. The input beside it stays as it is: typing writes over
 * the selection, and untouched it writes nothing.
 */
import { ChevronDown } from 'lucide-react'
import { Button } from '../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { MIXED_VALUES_HEADING, type PdfFieldMixedValue } from './field-rows'

export function PdfFieldMixedValuesMenu({
  name,
  fieldId,
  values,
  onPick,
}: {
  name: string
  fieldId: string
  values: readonly PdfFieldMixedValue[]
  onPick: (value: PdfFieldMixedValue['value']) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="size-5 rounded-[5px] text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
          aria-label={`Values of ${name} on this selection`}
          data-field-mixed-values={fieldId}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{MIXED_VALUES_HEADING}</DropdownMenuLabel>
        {values.map((entry) => (
          <DropdownMenuItem
            key={entry.label}
            data-field-mixed-value={entry.text}
            onSelect={() => onPick(entry.value)}
          >
            {entry.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
