/**
 * One value of a book field: a field's or a family's default, or what a choice brings. The input of
 * the field's kind, with a ƒ button before it that switches the row to a formula; greyed with the
 * reason on a field that takes no formula. A book has no objects, so a formula at rest reads as
 * itself, and a click opens `FormulaField` (`FormulaValue`). Each commit goes up as one edit of the
 * book, answering a refusal or null.
 *
 * `BookFieldValue` is the boxed control for a line of its own. `BookFieldRow` is the same value as
 * a `FieldPanel` row, drawn as the Inspector's Fields rows are.
 */
import { takeoffListText } from './contract/fields'
import { ChevronDown } from 'lucide-react'
import { type ComponentProps, type ReactNode, useMemo, useState } from 'react'
import { Button } from '../ui/components/button'
import { Checkbox } from '../ui/components/checkbox'
import { Command, CommandDetailItem, CommandGroup, CommandList } from '../ui/components/command'
import { Input } from '../ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/components/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/components/select'
import { FieldInputAdapter } from '../ui/field-input-adapter'
import { FieldPanelRow } from '../ui/field-panel'
import { FormulaToggle, FormulaValue } from '../ui/formula-field/formula-value'
import { useFormulaStartKeyOf } from '../ui/formula-field/use-formula-start-key'
import { cn } from '../ui/lib/utils'
import type { FormulaFieldProblem, FormulaToken } from '../ui/formula-field/formula-field-model'
import { RECORD_PICKER_LOOK_CLASS } from '../ui/record-picker'
import {
  bookFormulaBlock,
  bookFormulaCheck,
  bookFormulaTokens,
  FIELD_FORMULA_SYNTAX,
} from './book-field-formula'
import type {
  TakeoffFieldDefault,
  TakeoffFieldValue,
  TakeoffTemplateField,
} from './contract/fields'
import type { TakeoffTemplate } from './contract/template'

const NONE = '__none'
const YES = '__yes'
const NO = '__no'

/** How a book screen writes measured values. */
export interface BookFieldUnits {
  formatLength: (mm: number) => string
  parseLength: (text: string) => number | null
  /** The area unit's name and mm² per unit; a volume's follows from it. */
  areaUnit: { unit: string; mm2: number }
}

/** A number field's scale: what one shown unit holds, and its name (F-layout: held in mm², mm³). */
function scaleOf(field: TakeoffTemplateField, units: BookFieldUnits) {
  if (field.quantity === 'area') return { per: units.areaUnit.mm2, unit: units.areaUnit.unit }
  if (field.quantity === 'volume')
    return { per: units.areaUnit.mm2 ** 1.5, unit: units.areaUnit.unit.replace('²', '³') }
  return { per: 1, unit: field.unit ?? '' }
}

const measuredLength = (field: TakeoffTemplateField) =>
  field.kind === 'length' || field.quantity === 'length'

/** A value as the box shows it. */
function valueText(
  field: TakeoffTemplateField,
  value: TakeoffFieldValue | undefined,
  units: BookFieldUnits,
): string {
  if (value === undefined) return ''
  if (Array.isArray(value)) return takeoffListText(value)
  if (typeof value !== 'number') return String(value)
  if (measuredLength(field)) return units.formatLength(value)
  return String(Math.round((value / scaleOf(field, units).per) * 1e6) / 1e6)
}

/** What the box's text holds; a string is the refusal, null the value cleared. */
function parsedValue(
  field: TakeoffTemplateField,
  text: string,
  units: BookFieldUnits,
): TakeoffFieldValue | null | { refusal: string } {
  const typed = text.trim()
  if (!typed) return null
  if (field.several) {
    const names = typed
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
    const unknown = names.find(
      (name) => !field.choices?.some((choice) => choice.name.toLowerCase() === name.toLowerCase()),
    )
    return unknown ? { refusal: `${field.name} has no choice named ${unknown}.` } : names
  }
  if (measuredLength(field)) {
    const mm = units.parseLength(typed)
    return mm === null ? { refusal: 'Needs a length.' } : mm
  }
  const number = Number(typed)
  return Number.isFinite(number)
    ? number * scaleOf(field, units).per
    : { refusal: 'Needs a number.' }
}

interface BookFieldValueProps {
  template: TakeoffTemplate
  field: TakeoffTemplateField
  /** The control's accessible name; its formula's is `${label} formula`. */
  label: string
  /** The value set at this level. */
  held: TakeoffFieldDefault | undefined
  /** What it reads with none set here, shown faintly. */
  fallback?: TakeoffFieldDefault
  /** The fields its formula is offered; absent: every field of the book. */
  offered?: readonly TakeoffTemplateField[]
  /** A Rows field's variable: its own names and check (`bookVariableFormulaTokens`, OP22, OP44). */
  variableFormula?: {
    tokens: readonly FormulaToken[]
    check: (text: string) => FormulaFieldProblem[]
  }
  units: BookFieldUnits
  disabled?: boolean
  /** A refusal, or null. Null clears this level's value. */
  onChange: (next: TakeoffFieldDefault | null) => string | null
}

/** What both looks share: the value's state, its checks and its commits. */
function useBookFieldValue({
  template,
  field,
  held,
  fallback,
  offered,
  variableFormula,
  units,
  disabled,
  onChange,
}: BookFieldValueProps) {
  const [formulaOn, setFormulaOn] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const list = offered ?? template.fields ?? []
  const ownTokens = useMemo(() => bookFormulaTokens(list, field.id), [list, field.id])
  const ownCheck = useMemo(() => bookFormulaCheck(template, field, list), [template, field, list])
  const tokens = variableFormula?.tokens ?? ownTokens
  const check = variableFormula?.check ?? ownCheck
  const block = bookFormulaBlock(field)
  const formula = !block && (held?.kind === 'formula' || formulaOn)
  const constant = held?.kind === 'constant' ? held.value : undefined
  const hint =
    fallback?.kind === 'formula'
      ? `= ${fallback.text}`
      : fallback
        ? valueText(field, fallback.value, units)
        : ''
  const write = (next: TakeoffFieldDefault | null) => {
    const refusal = onChange(next)
    setError(refusal)
    return refusal
  }
  const commitText = () => {
    if (text === null) return
    const current = valueText(field, constant, units)
    if (text === current) {
      setText(null)
      setError(null)
      return
    }
    const parsed = parsedValue(field, text, units)
    if (parsed !== null && typeof parsed === 'object' && 'refusal' in parsed) {
      setError(parsed.refusal)
      return
    }
    if (!write(parsed === null ? null : { kind: 'constant', value: parsed })) setText(null)
  }
  const commitFormula = (next: string) => {
    const typed = next.trim()
    if (!typed) return write(null)
    // What the check marks as an error is not saved.
    const problem = check(next).find((entry) => entry.level !== 'warning')
    return problem?.message ?? write({ kind: 'formula', text: next })
  }
  // `=` at the start of the value, or a pasted `=[Area]`, as the Inspector's rows.
  const start = useFormulaStartKeyOf(block, () => setFormulaOn(true), disabled, commitFormula)
  const cancelFormula = () => {
    start.refocusPlain()
    setFormulaOn(false)
  }
  const toggleFormula = () => {
    setError(null)
    if (!formula) return setFormulaOn(true)
    setFormulaOn(false)
    if (held?.kind === 'formula') void write(null)
  }
  return {
    formulaOn,
    setFormulaOn,
    text,
    setText,
    error,
    setError,
    tokens,
    check,
    block,
    formula,
    constant,
    hint,
    write,
    commitText,
    commitFormula,
    start,
    cancelFormula,
    toggleFormula,
  }
}

export function BookFieldValue(props: BookFieldValueProps) {
  const { field, label, held, units, disabled } = props
  const {
    formulaOn,
    setFormulaOn,
    text,
    setText,
    error,
    setError,
    tokens,
    check,
    block,
    formula,
    constant,
    hint,
    write,
    commitText,
    commitFormula,
    start,
    cancelFormula,
    toggleFormula,
  } = useBookFieldValue(props)
  return (
    <div
      {...start.contentProps}
      className="group/field-row flex min-w-0 flex-col gap-0.5"
      data-book-field-value={field.name}
    >
      <div className="flex min-w-0 items-center gap-1">
        {formula ? (
          <FormulaValue
            label={`${label} formula`}
            text={held?.kind === 'formula' ? held.text : ''}
            syntax={FIELD_FORMULA_SYNTAX}
            tokens={tokens}
            functions="core"
            check={check}
            readOnly={disabled}
            autoFocus={formulaOn && !disabled && held?.kind !== 'formula'}
            placeholder={hint}
            onCancel={cancelFormula}
            onLeaveEmpty={() => setFormulaOn(false)}
            onCommit={commitFormula}
          />
        ) : field.kind === 'boolean' ? (
          <Select
            value={constant === true ? YES : constant === false ? NO : NONE}
            disabled={disabled}
            onValueChange={(value) =>
              void write(value === NONE ? null : { kind: 'constant', value: value === YES })
            }
          >
            <SelectTrigger size="sm" aria-label={label} className="h-6 min-w-0 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{hint ? `None (${hint})` : 'None'}</SelectItem>
              <SelectItem value={YES}>Yes</SelectItem>
              <SelectItem value={NO}>No</SelectItem>
            </SelectContent>
          </Select>
        ) : field.kind === 'choice' && !field.several ? (
          <Select
            value={typeof constant === 'string' ? constant : NONE}
            disabled={disabled}
            onValueChange={(value) =>
              void write(value === NONE ? null : { kind: 'constant', value })
            }
          >
            <SelectTrigger size="sm" aria-label={label} className="h-6 min-w-0 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{hint ? `None (${hint})` : 'None'}</SelectItem>
              {(field.choices ?? []).map((choice) => (
                <SelectItem key={choice.id} value={choice.name}>
                  {choice.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <>
            <Input
              aria-label={label}
              aria-invalid={!!error}
              disabled={disabled}
              placeholder={hint}
              className="h-6 min-w-0 flex-1 px-1 text-xs"
              value={text ?? valueText(field, constant, units)}
              onChange={(event) => {
                setText(event.target.value)
                setError(null)
              }}
              onBlur={commitText}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitText()
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  setText(null)
                  setError(null)
                }
              }}
            />
            {field.kind === 'number' && scaleOf(field, units).unit ? (
              <span className="muted shrink-0 text-xs">{scaleOf(field, units).unit}</span>
            ) : null}
          </>
        )}
        <FormulaToggle
          on={!!formula}
          holds={!block && held?.kind === 'formula'}
          label={`${label} is a formula`}
          disabled={disabled}
          disabledReason={block}
          onToggle={toggleFormula}
        />
      </div>
      {error || start.notice ? (
        <span role="alert" className="error block text-xs">
          {error ?? start.notice}
        </span>
      ) : null}
    </div>
  )
}

const NO_COLOR = '#868e96'

/** A choice's color, as the Inspector's rows show it. */
const swatch = (color: string | undefined) => (
  <span
    aria-hidden="true"
    className="inline-block size-3 shrink-0 rounded-sm border"
    style={{ background: color ?? NO_COLOR }}
  />
)

/** Several choices at once (F11): the names ticked in a list, as the Inspector's value list. */
function SeveralChoices({
  field,
  label,
  held,
  hint,
  disabled,
  onChange,
}: {
  field: TakeoffTemplateField
  label: string
  held: readonly string[]
  hint: string
  disabled?: boolean
  onChange: (next: readonly string[]) => void
}) {
  const summary = held.join(', ') || hint
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="transparent"
          size="sm"
          aria-label={`${label}: ${summary || 'Choose…'}`}
          disabled={disabled}
          className={cn('justify-start gap-2 text-xs font-normal', RECORD_PICKER_LOOK_CLASS.field)}
        >
          <span
            className={cn('min-w-0 flex-1 truncate text-left', !summary && 'text-muted-foreground')}
          >
            {summary || 'Choose…'}
          </span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command shouldFilter={false}>
          <CommandList label={label}>
            <CommandGroup>
              {(field.choices ?? []).map((choice) => {
                const on = held.includes(choice.name)
                return (
                  <CommandDetailItem
                    key={choice.id}
                    value={choice.id}
                    title={choice.name}
                    trailing={<Checkbox checked={on} className="pointer-events-none" />}
                    onSelect={() =>
                      onChange(
                        on ? held.filter((name) => name !== choice.name) : [...held, choice.name],
                      )
                    }
                  />
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The value as a `FieldPanel` row: the kind's icon, the dot that says what it follows and resets it,
 * borderless controls, and the ƒ at the value's right end. A value it only follows reads muted in
 * the control, as the Inspector's Fields rows.
 */
export function BookFieldRow({
  icon,
  from,
  cellProps,
  ...props
}: BookFieldValueProps & {
  icon?: ReactNode
  /** What the value follows with none set here ("default", "Walls family"). */
  from: string
  /** On the value cell: what a test or a host finds the row by. */
  cellProps?: ComponentProps<'div'>
}) {
  const { template: _template, field, label, held, fallback, units, disabled } = props
  const state = useBookFieldValue(props)
  const { text, setText, error, setError, block, formula, constant, hint, write } = state
  const fallbackText = fallback?.kind === 'constant' ? fallback.value : undefined
  const options =
    field.kind === 'boolean'
      ? [
          { value: YES, label: 'Yes' },
          { value: NO, label: 'No' },
        ]
      : (field.choices ?? []).map((choice) => ({
          value: choice.name,
          label: choice.name,
          color: choice.color ?? NO_COLOR,
        }))
  const selected =
    constant === true ? YES : constant === false ? NO : typeof constant === 'string' ? constant : ''
  const followedColor = field.choices?.find((choice) => choice.name === fallbackText)?.color
  return (
    <FieldPanelRow
      title={field.name}
      icon={icon}
      error={error}
      {...(block ? { description: block } : {})}
      override={{
        active: !!held,
        label: field.name,
        from,
        ...(disabled ? { disabled } : {}),
        onReset: () => {
          state.setFormulaOn(false)
          setText(null)
          void write(null)
        },
      }}
      valueCell={{
        contentProps: { ...cellProps, ...state.start.contentProps },
        notice: state.start.notice,
        action: (
          <FormulaToggle
            on={!!formula}
            holds={!block && held?.kind === 'formula'}
            label={`${label} is a formula`}
            disabled={disabled}
            disabledReason={block}
            onToggle={state.toggleFormula}
          />
        ),
      }}
    >
      {formula ? (
        <div className="w-full min-w-0 flex-1">
          <FormulaValue
            label={`${label} formula`}
            text={held?.kind === 'formula' ? held.text : ''}
            syntax={FIELD_FORMULA_SYNTAX}
            tokens={state.tokens}
            functions="core"
            check={state.check}
            readOnly={disabled}
            autoFocus={state.formulaOn && !disabled && held?.kind !== 'formula'}
            placeholder={hint}
            look="row"
            onCancel={state.cancelFormula}
            onLeaveEmpty={() => state.setFormulaOn(false)}
            onCommit={state.commitFormula}
          />
        </div>
      ) : field.several ? (
        <SeveralChoices
          field={field}
          label={label}
          held={
            Array.isArray(constant)
              ? (constant as readonly string[])
              : typeof constant === 'string'
                ? [constant]
                : []
          }
          hint={hint}
          {...(disabled ? { disabled } : {})}
          onChange={(next) =>
            void write(next.length ? { kind: 'constant', value: [...next] } : null)
          }
        />
      ) : field.kind === 'boolean' || field.kind === 'choice' ? (
        <Select
          value={selected}
          disabled={disabled}
          onValueChange={(value) =>
            void write(
              value === NONE
                ? null
                : {
                    kind: 'constant',
                    value: field.kind === 'boolean' ? value === YES : value,
                  },
            )
          }
        >
          <SelectTrigger
            variant="transparent"
            size="sm"
            aria-label={label}
            className="builder-field-input"
          >
            <SelectValue
              placeholder={
                hint ? (
                  <span className="flex items-center gap-2">
                    {field.kind === 'choice' ? swatch(followedColor) : null}
                    {fallbackText === true ? 'Yes' : fallbackText === false ? 'No' : hint}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Choose…</span>
                )
              }
            />
          </SelectTrigger>
          <SelectContent position="popper" className="builder-field-options">
            {held ? <SelectItem value={NONE}>None</SelectItem> : null}
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                <span className="flex items-center gap-2">
                  {'color' in option ? swatch(option.color) : null}
                  {option.label}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <div className="flex w-full min-w-0 items-center">
          <FieldInputAdapter
            aria-label={label}
            aria-invalid={!!error}
            disabled={disabled}
            placeholder={hint}
            value={text ?? valueText(field, constant, units)}
            onChange={(event) => {
              setText(event.target.value)
              setError(null)
            }}
            onBlur={state.commitText}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                state.commitText()
              } else if (event.key === 'Escape') {
                event.stopPropagation()
                setText(null)
                setError(null)
              }
            }}
          />
          {field.kind === 'number' && scaleOf(field, units).unit ? (
            <span className="muted shrink-0 pr-1 text-xs">{scaleOf(field, units).unit}</span>
          ) : null}
        </div>
      )}
    </FieldPanelRow>
  )
}
