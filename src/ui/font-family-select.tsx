/**
 * A font family select: the field select's look (`FieldInputAdapter`'s dropdown) with the choices
 * of `FONT_FAMILY_OPTION_GROUPS` under their headings, each with its widths line. Mixed shows as a
 * disabled "Mixed" entry. Options carry `data-option-value`. `FontFamilyField` is the select in a
 * field row, its commit's refusal shown under it.
 */
import { useState } from 'react'
import { MIXED_PLACEHOLDER } from './measurement-field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './components/select'
import { FONT_FAMILY_OPTION_GROUPS } from '../geometry/font-family-options'
import { FieldPanelRow } from './field-panel'
import { cn } from './lib/utils'
import { isTextFamily, type TextFamily } from '../geometry/text-fonts'
import './field-panel.css'

const MIXED_KEY = '__mixed'

export interface FontFamilySelectProps {
  value: string | undefined
  mixed?: boolean
  disabled?: boolean
  className?: string
  'aria-label': string
  onValueChange(family: TextFamily): void
}

export function FontFamilySelect({
  value,
  mixed = false,
  disabled,
  className,
  'aria-label': ariaLabel,
  onValueChange,
}: FontFamilySelectProps) {
  return (
    <Select
      value={mixed ? MIXED_KEY : (value ?? '')}
      disabled={disabled}
      onValueChange={(next) => {
        if (isTextFamily(next) && (mixed || next !== value)) onValueChange(next)
      }}
    >
      <SelectTrigger
        variant="transparent"
        size="sm"
        aria-label={ariaLabel}
        className={cn('builder-field-input', className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="builder-field-options">
        {mixed && (
          <SelectItem value={MIXED_KEY} disabled>
            {MIXED_PLACEHOLDER}
          </SelectItem>
        )}
        {FONT_FAMILY_OPTION_GROUPS.map((group, index) => (
          <SelectGroup key={group.id} data-font-family-group={group.id}>
            {index > 0 && <SelectSeparator />}
            <SelectLabel className="text-xs font-medium text-muted-foreground">
              {group.label}
            </SelectLabel>
            {group.options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                data-option-value={option.value}
                {...(option.description ? { description: option.description } : {})}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A Font row (the PDF Inspector, markup types, headers and footers): `onCommit` returns a refusal. */
export function FontFamilyField({
  label,
  state,
  disabled,
  onCommit,
}: {
  label: string
  state: { value?: string | undefined; mixed: boolean }
  disabled?: boolean
  onCommit(family: TextFamily): string | null
}) {
  const [error, setError] = useState<string | null>(null)
  return (
    <FieldPanelRow title={label} error={error}>
      <FontFamilySelect
        aria-label={label}
        value={state.value}
        mixed={state.mixed}
        {...(disabled !== undefined ? { disabled } : {})}
        onValueChange={(family) => setError(onCommit(family))}
      />
    </FieldPanelRow>
  )
}
