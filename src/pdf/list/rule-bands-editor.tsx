/**
 * A rule column's bands in the Custom columns dialog: ordered bands, each a condition, a label and
 * an optional value, and an optional otherwise. A condition is a **Between** (a name, From and To
 * with their ends included or not; written as the formula, `rule-bands.ts`) or any **Formula**
 * giving yes or no. Add bands, move them (by their grip, or from their ⋯ menu with Delete) and
 * delete them. Every change writes the column's bands (or otherwise) as one undoable edit; a
 * refusal (a formula that does not parse or names nothing known) shows under its field or the list.
 */
import { ListOrdered, Plus, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { DragCard } from '../../ui/components/drag-ghost'
import { ReorderList } from '../../ui/components/reorder-list'
import { TreeRowGrip } from '../../ui/components/tree-row'
import { FieldPanel } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { reorderIds } from '../../ui/hooks/reorder'
import { moveMenuEntries, RowMenu, RowMenuItem, RowMenuSeparator } from '../../ui/row-menu'
import { PdfSelectField, PdfTextField } from '../inspector/fields'
import { PdfFormulaField } from '../inspector/formula-field-row'
import type { PdfCustomColumn, PdfRuleBand, PdfRuleOtherwise } from '../model/markups-list'
import type { PdfField } from '../model/field'
import { CUSTOM_FORMULA_SYNTAX } from './custom-columns'
import { customFormulaCheck, customFormulaTokens } from './custom-formula-tokens'
import {
  betweenFormula,
  parseBetween,
  RULE_BETWEEN_END_NAMES,
  RULE_BETWEEN_ENDS,
  type RuleBetween,
  type RuleBetweenEnds,
  ruleBetweenNames,
} from './rule-bands'

const known = <V,>(value: V) => ({ value, mixed: false })

type ConditionMode = 'between' | 'formula'
const MODE_OPTIONS: readonly { value: ConditionMode; label: string }[] = [
  { value: 'between', label: 'Between' },
  { value: 'formula', label: 'Formula' },
]
const END_OPTIONS = RULE_BETWEEN_ENDS.map((ends) => ({
  value: ends,
  label: RULE_BETWEEN_END_NAMES[ends],
}))
const NO_OTHERWISE = 'none'
const OTHERWISE_OPTIONS = [
  { value: NO_OTHERWISE, label: 'None (—, without a band)' },
  { value: 'label', label: 'A label' },
]

/** An optional number as typed: '' for none, a number, or `false` when it is not one. */
function typedNumber(text: string): number | undefined | false {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  const number = Number(trimmed.replace(',', '.'))
  return Number.isFinite(number) ? number : false
}

export interface RuleBandsEditorProps {
  column: PdfCustomColumn
  columns: readonly PdfCustomColumn[]
  /** The fields formulas may name (`formulaFieldsOf`). */
  fields: readonly PdfField[]
  /** Writes the bands or the otherwise (one undoable edit); answers the refusal or null. */
  write: (patch: {
    bands?: PdfRuleBand[]
    otherwise?: PdfRuleOtherwise | undefined
  }) => string | null
}

export function RuleBandsEditor({ column, columns, fields, write }: RuleBandsEditorProps) {
  const [error, setError] = useState<string | null>(null)
  // Bands shown as a formula although they read as a between (the user's choice, not saved).
  const [asFormula, setAsFormula] = useState<ReadonlySet<number>>(new Set())
  const bands = column.bands ?? []
  // Bands are ordered and have no id: a key per place, kept with its band when it moves here, so
  // the drag and the keyboard moves follow the band (a count change starts them anew).
  const keyCounter = useRef(0)
  const keys = useRef<string[]>([])
  if (keys.current.length !== bands.length)
    keys.current = bands.map(() => `band-${++keyCounter.current}`)
  const bandKeys = keys.current
  const names = ruleBetweenNames(column, columns, fields)
  const tokens = useMemo(
    () => customFormulaTokens(column, columns, fields),
    [column, columns, fields],
  )
  const check = useMemo(
    () => customFormulaCheck(column, columns, fields),
    [column, columns, fields],
  )
  const writeBands = (next: PdfRuleBand[]) => {
    const refusal = write({ bands: next })
    setError(refusal)
    return refusal
  }
  const edit = (index: number, band: PdfRuleBand) =>
    writeBands(bands.map((current, at) => (at === index ? band : current)))
  const move = (index: number, to: number) => {
    setAsFormula(new Set())
    const order = reorderIds(bandKeys, [bandKeys[index]], to)
    const byKey = new Map(bandKeys.map((key, at) => [key, bands[at]]))
    const refusal = writeBands(order.map((key) => byKey.get(key)!))
    if (!refusal) keys.current = order
    return refusal
  }
  const withValue = (band: PdfRuleBand, text: string): PdfRuleBand | string => {
    const value = typedNumber(text)
    if (value === false) return 'Type a number for the value, or leave it empty.'
    const { value: _old, ...rest } = band
    return value === undefined ? rest : { ...rest, value }
  }
  const otherwise = column.otherwise
  return (
    <div className="flex flex-col gap-3" data-testid="pdf-rule-bands">
      <p className="muted text-sm">
        The first band whose condition holds gives the column its label (and value), for each part
        of a markup in its zone. Formulas read a band's value as [{column.name}.value].
      </p>
      <ReorderList
        ids={bandKeys}
        onMove={([key], toIndex) => move(bandKeys.indexOf(key), toIndex)}
        renderGhost={(key) => (
          <DragCard
            key={key}
            icon={<ListOrdered />}
            name={bands[bandKeys.indexOf(key)]?.label ?? ''}
          />
        )}
        className="flex flex-col gap-3"
      >
        {bands.map((band, index) => {
          const parsed = parseBetween(band.when)
          const between = asFormula.has(index) ? null : parsed
          const mode: ConditionMode = between ? 'between' : 'formula'
          const writeBetween = (patch: Partial<RuleBetween>) => {
            const base: RuleBetween = parsed ?? {
              name: names[0] ?? 'Length',
              from: '',
              to: '',
              ends: '(]',
            }
            const when = betweenFormula({ ...base, ...patch })
            if (!when) return 'Give a From or a To.'
            return edit(index, { ...band, when })
          }
          return (
            <div
              key={bandKeys[index]}
              className="rounded-md border"
              data-testid="pdf-rule-band"
              data-list-drag-row={bandKeys[index]}
            >
              <div className="group/tree-row flex items-center gap-1 border-b py-0.5 pr-1 pl-1">
                <TreeRowGrip label={`Reorder ${band.label}`} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {index + 1}. {band.label}
                </span>
                <RowMenu
                  label={`Band actions ${band.label}`}
                  entries={moveMenuEntries({
                    index,
                    count: bands.length,
                    onMove: (toIndex) => move(index, toIndex),
                  })}
                >
                  <RowMenuSeparator />
                  <RowMenuItem
                    variant="destructive"
                    disabled={bands.length === 1}
                    title={bands.length === 1 ? 'A rule keeps at least one band.' : undefined}
                    onSelect={() => {
                      setAsFormula(new Set())
                      writeBands(bands.filter((_, at) => at !== index))
                    }}
                  >
                    <Trash2 />
                    Delete band
                  </RowMenuItem>
                </RowMenu>
              </div>
              <FieldPanel {...typeDialogFieldPanel}>
                <PdfTextField
                  label="Label"
                  state={known(band.label)}
                  onCommit={(label) => edit(index, { ...band, label })}
                />
                <PdfTextField
                  label="Value"
                  description="Optional: a number formulas read, such as a rate."
                  state={known(band.value === undefined ? '' : String(band.value))}
                  onCommit={(text) => {
                    const next = withValue(band, text)
                    return typeof next === 'string' ? next : edit(index, next)
                  }}
                />
                <PdfSelectField
                  label="Condition"
                  state={known(mode)}
                  options={MODE_OPTIONS}
                  onCommit={(next) => {
                    setAsFormula((current) => {
                      const out = new Set(current)
                      if (next === 'formula') out.add(index)
                      else out.delete(index)
                      return out
                    })
                    if (next === 'formula' || parsed) return null
                    return writeBetween({
                      name: names[0] ?? 'Length',
                      from: '0',
                      to: '',
                      ends: '(]',
                    })
                  }}
                />
                {between ? (
                  <>
                    <PdfSelectField
                      label="Of"
                      state={known(between.name)}
                      options={[
                        ...names.map((name) => ({ value: name, label: name })),
                        ...(names.includes(between.name)
                          ? []
                          : [{ value: between.name, label: between.name }]),
                      ]}
                      onCommit={(name) => writeBetween({ name })}
                    />
                    <PdfTextField
                      label="From"
                      description="A number or a length such as 10' or 3m; empty for no lower limit."
                      state={known(between.from)}
                      onCommit={(from) => writeBetween({ from })}
                    />
                    <PdfTextField
                      label="To"
                      description="Empty for no upper limit."
                      state={known(between.to)}
                      onCommit={(to) => writeBetween({ to })}
                    />
                    <PdfSelectField<RuleBetweenEnds>
                      label="Ends"
                      state={known(between.ends)}
                      options={END_OPTIONS}
                      onCommit={(ends) => writeBetween({ ends })}
                    />
                  </>
                ) : (
                  <PdfFormulaField
                    label="Formula"
                    description="A formula giving yes or no, as [Clear height] <= 10'; type [ for the names and functions."
                    state={known(band.when)}
                    syntax={CUSTOM_FORMULA_SYNTAX}
                    tokens={tokens}
                    functions="core"
                    check={check}
                    onCommit={(when) => edit(index, { ...band, when })}
                  />
                )}
              </FieldPanel>
            </div>
          )
        })}
      </ReorderList>
      <div className="rounded-md border" data-testid="pdf-rule-otherwise">
        <div className="border-b px-3 py-1.5 text-sm font-medium">Otherwise</div>
        <FieldPanel {...typeDialogFieldPanel}>
          <PdfSelectField
            label="When no band holds"
            description="None: the part shows — and counts in the column's “without a band”."
            state={known(otherwise ? 'label' : NO_OTHERWISE)}
            options={OTHERWISE_OPTIONS}
            onCommit={(next) =>
              write({ otherwise: next === NO_OTHERWISE ? undefined : { label: 'Other' } })
            }
          />
          {otherwise && (
            <>
              <PdfTextField
                label="Otherwise label"
                state={known(otherwise.label)}
                onCommit={(label) => write({ otherwise: { ...otherwise, label } })}
              />
              <PdfTextField
                label="Otherwise value"
                state={known(otherwise.value === undefined ? '' : String(otherwise.value))}
                onCommit={(text) => {
                  const value = typedNumber(text)
                  if (value === false) return 'Type a number for the value, or leave it empty.'
                  return write({
                    otherwise:
                      value === undefined ? { label: otherwise.label } : { ...otherwise, value },
                  })
                }}
              />
            </>
          )}
        </FieldPanel>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div>
        <Button
          variant="outline"
          size="sm"
          data-testid="pdf-rule-bands-add"
          onClick={() => {
            const last = bands.at(-1)
            const lastBetween = last ? parseBetween(last.when) : null
            // A new band starts where the last between ends.
            const when =
              (lastBetween?.to &&
                betweenFormula({
                  name: lastBetween.name,
                  from: lastBetween.to,
                  to: '',
                  ends: lastBetween.ends.endsWith(']') ? '(]' : '[]',
                })) ||
              `[${names[0] ?? 'Length'}] > 0`
            writeBands([...bands, { when, label: `Band ${bands.length + 1}` }])
          }}
        >
          <Plus aria-hidden="true" />
          Add band
        </Button>
      </div>
    </div>
  )
}
