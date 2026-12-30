/**
 * The Measurement section's Type or Condition row: one searchable list of the kind's types with
 * Edit below it, as the design's type selector (`src/ui/type-select.tsx`). The list stays open to a
 * locked measurement (its entries disabled), so Edit is still reached. With `bar` it is the action
 * bar's Type or Condition field (the measure tools' and a selected measurement's).
 */
import { ArrowUpFromLine, ChevronDown, CopyPlus, Pencil, Plus, RotateCcw } from 'lucide-react'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { Badge } from '../../ui/components/badge'
import { Button } from '../../ui/components/button'
import { Kbd } from '../../ui/components/kbd'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  COMMAND_FOOTER_CLASS,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../../ui/components/command'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { toast } from '../../ui/components/sonner'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { FieldPanelRow, type FieldPanelRowProps } from '../../ui/field-panel'
import { cn } from '../../ui/lib/utils'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import type { PdfFieldOption } from './fields'
import type { PdfFieldState } from './markup-fields'

/** Opens the dialog of a type or condition from the action bar's field; null: no Edit entry. */
export const PdfEditTypeContext = createContext<((typeId: string) => void) | null>(null)

/**
 * The quick condition under the Condition picker: the form for the picker's kind, in the picker's
 * popover so the sheet stays in view. `done` gets the new condition, or null when nothing was made.
 * Null: no New entry.
 */
export const PdfQuickConditionContext = createContext<
  ((done: (typeId: string | null) => void) => ReactNode) | null
>(null)

/**
 * The sample of a type by id (`pdfTypeSampleById` on the open document): the icon of each entry
 * and of the trigger where an option brings none, as the builder's type selector shows its icons.
 */
export const PdfTypeSampleContext = createContext<((typeId: string) => ReactNode) | null>(null)

/**
 * The own values of the selection against its type: a count badge in the trigger and, at the foot
 * of the list below Edit, Update type to match, Save as new type and Reset to type. Each answers a
 * refusal, or null.
 */
export interface PdfTypeOverrides {
  /** How many values the selection sets itself; 0: no badge and no section. */
  count: number
  /** How many other items follow the type (Update type to match reaches them). */
  others: number
  /** Why the three are not offered now (a locked selection), or null. */
  disabledReason?: string | null
  onUpdate: () => string | null
  onSaveNew: () => string | null
  onReset: () => string | null
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

export function PdfTypePickerField({
  label,
  noun,
  bar,
  description,
  state,
  options,
  disabled,
  onCommit,
  onEdit,
  renderNew,
  hideLabel,
  override,
  typeOverrides,
}: {
  /** The row's title and the trigger's name: "Type" or "Condition". */
  label: string
  /** The entries' noun in the search field and the Edit entry: "type" or "condition". */
  noun: string
  /** The action bar's compact form. */
  bar?: boolean
  description?: string
  state: PdfFieldState<string>
  options: readonly PdfFieldOption<string>[]
  /** The entries are disabled; Edit stays. */
  disabled?: boolean
  /** Returns a refusal to show under the row, or null. */
  onCommit: (value: string) => string | null
  /** Opens the dialog on the current entry; absent: no Edit entry. */
  onEdit?: (value: string) => void
  /** The form behind a New entry; absent: no New entry. */
  renderNew?: (done: (typeId: string | null) => void) => ReactNode
  /** The Inspector row without its label column: the picker takes the whole row (as the builder's). */
  hideLabel?: boolean
  /** The row's override mark (`FieldPanelRow`): before the picker while the label is hidden. */
  override?: FieldPanelRowProps['override']
  /** The own values badge and their section in the list; absent or a 0 count: none. */
  typeOverrides?: PdfTypeOverrides
}) {
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sampleOf = useContext(PdfTypeSampleContext)
  const value = state.mixed ? undefined : state.value
  const sample = (option: PdfFieldOption<string>) => option.sample ?? sampleOf?.(option.value)
  const current = options.find((option) => option.value === value)
  const own = typeOverrides && typeOverrides.count > 0 ? typeOverrides : null
  const typeName = current?.label ?? noun
  const ownAction = (act: () => string | null, done?: string) => {
    setOpen(false)
    const refusal = act()
    setError(refusal)
    if (!refusal && done) toast(done)
  }
  const picker = (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setCreating(false)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          variant="transparent"
          size="sm"
          title={bar ? (current?.label ?? undefined) : undefined}
          className={cn('builder-field-input min-w-0 justify-start gap-2 px-2', !bar && 'w-full')}
        >
          {current && sample(current)}
          <span className="min-w-0 flex-1 truncate text-left text-xs">
            {state.mixed ? MIXED_PLACEHOLDER : (current?.label ?? value ?? '')}
          </span>
          {own && (
            <SimpleTooltip
              content={
                state.mixed
                  ? `Some items differ from their ${noun}`
                  : `${plural(own.count, 'value differs', 'values differ')} from ${typeName}`
              }
            >
              <Badge
                tone="info"
                data-slot="type-override-badge"
                aria-label={`${plural(own.count, 'own value')}`}
              >
                {own.count}
              </Badge>
            </SimpleTooltip>
          )}
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          'w-(--radix-popover-trigger-width) min-w-64 p-0',
          creating && 'w-80 overflow-hidden',
        )}
      >
        {creating && renderNew ? (
          renderNew((typeId) => {
            setCreating(false)
            setOpen(false)
            if (typeId) setError(onCommit(typeId))
          })
        ) : (
          <Command defaultValue={value}>
            <CommandInput aria-label={`Search ${noun}s`} placeholder={`Search ${noun}s…`} />
            <CommandList>
              <CommandEmpty>{`No ${noun}s found`}</CommandEmpty>
              <CommandGroup>
                {state.mixed && (
                  <CommandItem value="__mixed" disabled data-option-value="">
                    {MIXED_PLACEHOLDER}
                  </CommandItem>
                )}
                {options.map((option) => (
                  <CommandDetailItem
                    key={option.value}
                    value={option.value}
                    keywords={[option.label]}
                    data-option-value={option.value}
                    icon={sample(option)}
                    title={option.label}
                    selected={option.value === value}
                    selectionMode="check"
                    disabled={disabled}
                    onSelect={() => {
                      setOpen(false)
                      if (option.value !== value) setError(onCommit(option.value))
                    }}
                  />
                ))}
              </CommandGroup>
            </CommandList>
            {((onEdit && value) || renderNew) && (
              <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
                {renderNew && (
                  <CommandItem forceMount value={`new-${noun}`} onSelect={() => setCreating(true)}>
                    <Plus />
                    {`New ${noun}`}
                  </CommandItem>
                )}
                {onEdit && value && (
                  <CommandItem
                    forceMount
                    value={`edit-${noun}`}
                    onSelect={() => {
                      setOpen(false)
                      onEdit(value)
                    }}
                  >
                    <Pencil />
                    {`Edit ${noun}`}
                    {/* TY opens the selection's type. */}
                    <Kbd variant="ghost" className="ml-auto" aria-hidden="true">
                      TY
                    </Kbd>
                  </CommandItem>
                )}
              </CommandGroup>
            )}
            {own && (
              <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
                {/* Of several types only Reset: an update needs one type to write. */}
                {!state.mixed && (
                  <>
                    <CommandItem
                      forceMount
                      value={`update-${noun}`}
                      disabled={!!own.disabledReason}
                      title={
                        own.disabledReason ??
                        (own.others
                          ? `Also changes ${plural(own.others, 'other item')} that follow ${typeName}`
                          : `Nothing else follows ${typeName}`)
                      }
                      onSelect={() => ownAction(own.onUpdate, `Updated ${typeName}`)}
                    >
                      <ArrowUpFromLine />
                      {`Update ${noun} to match`}
                    </CommandItem>
                    <CommandItem
                      forceMount
                      value={`save-new-${noun}`}
                      disabled={!!own.disabledReason}
                      title={own.disabledReason ?? `A new ${noun} with these values`}
                      onSelect={() => ownAction(own.onSaveNew)}
                    >
                      <CopyPlus />
                      {`Save as new ${noun}`}
                    </CommandItem>
                  </>
                )}
                <CommandItem
                  forceMount
                  value={`reset-${noun}`}
                  disabled={!!own.disabledReason}
                  title={own.disabledReason ?? `Every value follows ${typeName} again`}
                  onSelect={() => ownAction(own.onReset)}
                >
                  <RotateCcw />
                  {`Reset to ${noun}`}
                </CommandItem>
              </CommandGroup>
            )}
          </Command>
        )}
      </PopoverContent>
    </Popover>
  )
  return bar ? (
    // No label in the bar: the type is always its first field (the trigger keeps the name).
    <ActionBarField width="select">
      {picker}
      {error && <span className="action-bar-field-error">{error}</span>}
    </ActionBarField>
  ) : (
    <FieldPanelRow
      title={label}
      description={description}
      error={error}
      hideLabel={hideLabel}
      {...(override ? { override } : {})}
    >
      {picker}
    </FieldPanelRow>
  )
}
