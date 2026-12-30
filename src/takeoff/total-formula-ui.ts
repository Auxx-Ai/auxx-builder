/**
 * What a Totals tab needs of a formula (for `PO-4c`): what a book's formula may name, the tokens of
 * the shared `FormulaField`, its `check`, and what the filter picker offers and writes. A project's
 * context is `projectTotalContext` (`src/pdf/project/project-totals.ts`), which this side may not
 * import.
 */
import { FORMULA_MEASURES } from './formula-measures'
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import { scanFormula } from '../formula/formula'
import {
  compoundUnitText,
  defaultResultUnit,
  type FormulaResultKind,
  formulaResultKind,
  type TakeoffUnitSystem,
  unitsForResult,
} from '../formula/result-units'
import type { ChecklistOption } from '../ui/checklist-add-button'
import type { FormulaFieldProblem, FormulaToken } from '../ui/formula-field/formula-field-model'
import {
  bindTotalRefs,
  parseTotalRead,
  TOTAL_NO_VALUE,
  totalFormulaCheck,
  type TotalFilter,
  type TotalFormulaContext,
  totalNameRefusal,
  type TotalRead,
  totalReadText,
  totalRowsRead,
  totalsReading,
} from '../project-records/total-formula'
import { ROWS_QTY_NAME, rowsTotalName } from '../project-records/rows-names'
import {
  foldTotalName,
  type TakeoffTotalEdit,
  type TakeoffTotalRef,
} from '../project-records/takeoff-totals'
import type { TakeoffTemplate } from './contract/template'
import { totalContextOfTemplate } from './contract/total-context'
import { editTotal, removeTotal, type TemplateEdit } from './contract/template-edits'

/** One bracket of a formula's text, and where. */
export interface TotalFormulaRead {
  from: number
  to: number
  /** What is between the brackets. */
  name: string
  read: TotalRead
}

/** The brackets of `text` that read as a measure or field with its filters. */
export function totalFormulaReads(text: string): TotalFormulaRead[] {
  return scanFormula(text, FIELD_FORMULA_SYNTAX).flatMap((token) => {
    if (token.kind !== 'name' || token.name === undefined || text[token.from] !== '[') return []
    const read = parseTotalRead(token.name)
    return 'error' in read ? [] : [{ from: token.from, to: token.to, name: token.name, read }]
  })
}

/**
 * `FormulaField`'s tokens: the measures, then the fields that hold numbers, then the other totals, then
 * what `text` reads beyond those (`[Volume | Production = Tower basement, Tower typical]`, or a drawn
 * measure no list names). The field knows a badge by its whole bracket, and such a read has no fixed
 * name, so it is a token only while the text holds it and the rule takes it; a read the rule refuses
 * stays an unknown badge, with the check's message.
 */
export function totalFormulaTokens(
  context: TotalFormulaContext,
  selfId?: string,
  text = '',
): FormulaToken[] {
  const named = totalNamedTokens(context, selfId)
  const known = new Set(named.map((token) => foldTotalName(token.name)))
  const reads: FormulaToken[] = []
  for (const { name } of totalFormulaReads(text)) {
    if (known.has(foldTotalName(name))) continue
    known.add(foldTotalName(name))
    if (totalFormulaCheck(`[${name}]`, context, selfId).ok)
      reads.push({ kind: 'field', id: `read:${name}`, name, group: 'In this formula' })
  }
  return [...named, ...reads]
}

function totalNamedTokens(context: TotalFormulaContext, selfId?: string): FormulaToken[] {
  return [
    ...FORMULA_MEASURES.map(
      (name): FormulaToken => ({ kind: 'field', id: `measure:${name}`, name, group: 'Built in' }),
    ),
    ...context.fields
      .filter((field) => field.kind === 'number' || field.kind === 'length')
      .map(
        (field): FormulaToken => ({
          kind: 'field',
          id: field.id,
          name: field.name,
          group: 'Fields',
        }),
      ),
    // OP12: a Rows field's totals, under its name; its Qty always reads (OP41).
    ...context.fields
      .filter((field) => field.kind === 'rows')
      .flatMap((field) =>
        [
          ROWS_QTY_NAME,
          ...(field.variables ?? []).flatMap((variable) =>
            variable.total && (variable.kind === 'number' || variable.kind === 'length')
              ? [variable.name]
              : [],
          ),
        ].map(
          (name): FormulaToken => ({
            kind: 'field',
            id: `rows-total:${field.id}:${name}`,
            name: rowsTotalName(field, name),
            group: field.name,
          }),
        ),
      ),
    ...context.totals
      .filter((total) => total.id !== selfId)
      .map(
        (total): FormulaToken => ({
          kind: 'field',
          id: total.id,
          name: total.name,
          group: 'Totals',
        }),
      ),
  ]
}

/** `FormulaField`'s `check`, by `totalFormulaCheck`. */
export function totalFormulaProblems(
  context: TotalFormulaContext,
  selfId?: string,
  refs?: readonly TakeoffTotalRef[],
): (text: string) => FormulaFieldProblem[] {
  return (text) => {
    const check = totalFormulaCheck(text, context, selfId, refs)
    return check.ok
      ? []
      : [
          {
            message: check.error,
            ...(check.from !== undefined ? { from: check.from, to: check.to } : {}),
          },
        ]
  }
}

/** One thing the filter picker offers: a filter's name and values, with the ids to hold behind them. */
export interface TotalFilterOption {
  kind: 'family' | 'tab' | 'field'
  name: string
  id?: string
  values: readonly { name: string; id?: string }[]
}

/**
 * The filter picker's list (PO18): Family, Tab, and every choice field with its values. For a read
 * of a Rows field's total (`measure`), its own choice variables in place of the fields (OP42).
 */
export function totalFilterOptions(
  context: TotalFormulaContext,
  measure?: string,
): TotalFilterOption[] {
  const rows =
    measure === undefined ? null : totalRowsRead(context.fields, { measure, filters: [] })
  if (rows && !('problem' in rows))
    return [
      { kind: 'family', name: 'Family', values: context.families },
      { kind: 'tab', name: 'Tab', values: context.tabs },
      ...(rows.field.variables ?? [])
        .filter((variable) => variable.kind === 'choice')
        .map(
          (variable): TotalFilterOption => ({
            kind: 'field',
            name: variable.name,
            values: (variable.choices ?? []).map(({ name }) => ({ name })),
          }),
        ),
    ]
  return [
    { kind: 'family', name: 'Family', values: context.families },
    { kind: 'tab', name: 'Tab', values: context.tabs },
    ...context.fields
      .filter((field) => field.kind === 'choice')
      .map(
        (field): TotalFilterOption => ({
          kind: 'field',
          name: field.name,
          id: field.id,
          values: (field.choices ?? []).map(({ id, name }) => ({ name, ...(id ? { id } : {}) })),
        }),
      ),
  ]
}

/** Where a filter goes: the formula's bracket `at`, or a new read of `measure`. */
export type TotalFilterPlace = { at: number } | { measure: string }

/**
 * `text` with `filter` on the read `target` names (PO18): a filter of that name is replaced, in its
 * place, and one with no values taken off. A new read is added to what the text holds. Either-of is a
 * filter's several values, and every name is written by `totalReadText`, so the text is what a person
 * would type.
 */
export function withTotalFilter(
  text: string,
  target: TotalFilterPlace,
  filter: Pick<TotalFilter, 'kind' | 'name' | 'values'>,
): string {
  if ('measure' in target) {
    const written = totalReadText({
      measure: target.measure,
      filters: filter.values.length ? [filter] : [],
    })
    return text.trim() ? `${text.trimEnd()} + ${written}` : written
  }
  const held = totalFormulaReads(text)[target.at]
  if (!held) return text
  const same = (entry: TotalFilter) => foldTotalName(entry.name) === foldTotalName(filter.name)
  const filters = held.read.filters.some(same)
    ? held.read.filters.flatMap((entry) =>
        same(entry) ? (filter.values.length ? [filter] : []) : [entry],
      )
    : [...held.read.filters, ...(filter.values.length ? [filter] : [])]
  return (
    text.slice(0, held.from) +
    totalReadText({ measure: held.read.measure, filters }) +
    text.slice(held.to)
  )
}

/** Several filters on one read, in one write: with no values, one is taken off. */
export function withTotalFilters(
  text: string,
  target: TotalFilterPlace,
  filters: readonly Pick<TotalFilter, 'kind' | 'name' | 'values'>[],
): string {
  if ('measure' in target) {
    const written = totalReadText({
      measure: target.measure,
      filters: filters.filter((filter) => filter.values.length),
    })
    return text.trim() ? `${text.trimEnd()} + ${written}` : written
  }
  return filters.reduce((held, filter) => withTotalFilter(held, target, filter), text)
}

/**
 * What the picker's ticks hold so far, by `foldTotalName` of the filter: the values as the list names
 * them, `TOTAL_NO_VALUE` for none. A filter not in here still reads as the formula holds it.
 */
export type TotalFilterDraft = Readonly<Record<string, readonly string[]>>

/** The rows of `option`: `(No value)` where a field can hold none. */
export function totalFilterValues(option: TotalFilterOption): string[] {
  return [
    ...option.values.map((value) => value.name),
    ...(option.kind === 'field' ? [TOTAL_NO_VALUE] : []),
  ]
}

/** What `read` holds of the filter `name`, as the list names its values. */
export function heldTotalFilterValues(read: TotalRead | undefined, name: string): string[] {
  const held = read?.filters.find((filter) => foldTotalName(filter.name) === foldTotalName(name))
  return held?.values.map((value) => value ?? TOTAL_NO_VALUE) ?? []
}

/** What the filter `name` shows now: its ticks, else what `read` holds. */
export function pickedTotalFilterValues(
  read: TotalRead | undefined,
  draft: TotalFilterDraft,
  name: string,
): readonly string[] {
  return draft[foldTotalName(name)] ?? heldTotalFilterValues(read, name)
}

/**
 * The checklist's rows of `option`, a name ticked in any case. A held value the list no longer names
 * (a family since deleted) keeps a row at the end, so it can be seen and unticked.
 */
export function totalFilterChecklist(
  option: TotalFilterOption,
  picked: readonly string[],
): ChecklistOption[] {
  const values = totalFilterValues(option)
  const named = new Set(values.map(foldTotalName))
  const ticked = new Set(picked.map(foldTotalName))
  return [
    ...values.map((value) => ({
      id: value,
      title: value,
      checked: ticked.has(foldTotalName(value)),
    })),
    ...picked
      .filter((value) => !named.has(foldTotalName(value)))
      .map((value) => ({ id: value, title: value, checked: true, secondary: 'Not in this list' })),
  ]
}

/** `picked` with one value ticked or unticked. */
export function toggledTotalFilterValue(
  picked: readonly string[],
  value: string,
  checked: boolean,
): readonly string[] {
  const rest = picked.filter((entry) => foldTotalName(entry) !== foldTotalName(value))
  return checked ? [...rest, value] : rest
}

/** The filters whose ticks differ from what `read` holds, as `withTotalFilters` takes them. */
export function totalFilterWrites(
  read: TotalRead | undefined,
  options: readonly TotalFilterOption[],
  draft: TotalFilterDraft,
): TotalFilter[] {
  const key = (values: readonly string[]) => values.map(foldTotalName).sort().join('\u0000')
  return options.flatMap((option) => {
    const picked = draft[foldTotalName(option.name)]
    if (!picked || key(picked) === key(heldTotalFilterValues(read, option.name))) return []
    return [
      {
        kind: option.kind,
        name: option.name,
        values: picked.map((value) => (value === TOTAL_NO_VALUE ? null : value)),
      },
    ]
  })
}

/** The first of several values a sentence names; the rest are counted. */
const VALUES_NAMED = 3

const eitherOf = (values: readonly string[]) => {
  if (values.length <= 1) return values.join('')
  const named =
    values.length > VALUES_NAMED ? values.slice(0, VALUES_NAMED - 1) : values.slice(0, -1)
  const last = values.length > VALUES_NAMED ? `${values.length - named.length} more` : values.at(-1)
  return `${named.join(', ')} or ${last}`
}

/** The picker's line, in plain words: what the read will add up, once its ticks are written. */
export function totalFilterSentence(
  read: TotalRead | undefined,
  options: readonly TotalFilterOption[],
  draft: TotalFilterDraft,
  measure: string,
): string {
  const held = read?.filters.map((filter) => filter.name) ?? []
  const names = [
    ...held,
    ...options
      .map((option) => option.name)
      .filter((name) => !held.some((entry) => foldTotalName(entry) === foldTotalName(name))),
  ]
  const parts = names.flatMap((name) => {
    const values = pickedTotalFilterValues(read, draft, name)
    return values.length ? [`${name} = ${eitherOf(values)}`] : []
  })
  if (parts.length) return `Only ${parts.join(', and ')}.`
  return read
    ? `Adds up all ${measure}, with no filter.`
    : `Tick values to add ${measure} to the formula.`
}

/** What the unit control shows for a formula (PO33, PO34). */
export interface TotalUnitChoice {
  /** `unknown`: no formula yet, one with an error, or one reading what has no kind. */
  kind: FormulaResultKind | 'unknown'
  /** The units that fit, in the system's order. */
  options: readonly { code: string; name: string }[]
  /** Which of `options` a total with none picked reads in. */
  defaultCode?: string
  /** A compound's text (SF/CY); blank otherwise. */
  compound: string
}

/** What `text` works out to, as the unit control offers it. */
export function totalUnitChoice(
  text: string,
  context: TotalFormulaContext,
  system: TakeoffUnitSystem,
  selfId?: string,
): TotalUnitChoice {
  const check = totalFormulaCheck(text, context, selfId)
  if (!text.trim() || !check.ok || check.unit === 'unknown')
    return { kind: 'unknown', options: [], compound: '' }
  const kind = formulaResultKind(check.unit)
  const fallback = defaultResultUnit(check.unit, system)
  return {
    kind,
    options: unitsForResult(check.unit, system).map(({ code, name }) => ({ code, name })),
    ...(fallback ? { defaultCode: fallback.code } : {}),
    compound: kind === 'compound' ? compoundUnitText(check.unit, system) : '',
  }
}

/** An edit of a total's formula, with a picked unit the new formula no longer fits taken off. */
export function totalFormulaEdit(
  next: string,
  saved: string | undefined,
  context: TotalFormulaContext,
  system: TakeoffUnitSystem,
  selfId?: string,
): TakeoffTotalEdit {
  const fits = totalUnitChoice(next, context, system, selfId).options.some(
    (option) => option.code === saved,
  )
  return { formula: next, ...(saved && !fits ? { unit: undefined } : {}) }
}

/** "Total 1", "Total 2", …: the first name no total has. */
export function newTotalName(totals: readonly { name: string }[]): string {
  const taken = new Set(totals.map((total) => foldTotalName(total.name)))
  for (let n = 1; ; n++) if (!taken.has(`total ${n}`)) return `Total ${n}`
}

/** The book's edit of total `id`, or why not: the rules `editProjectTotal` holds for a project. */
export function bookTotalEdit(
  template: TakeoffTemplate,
  id: string,
  edit: TakeoffTotalEdit,
): TemplateEdit | string {
  const context = totalContextOfTemplate(template)
  const refusal = totalNameRefusal(context, edit.name, id)
  if (refusal) return refusal
  const { refs: _refs, ...change } = edit
  if (edit.name !== undefined) change.name = edit.name.trim()
  if (edit.formula === undefined) return editTotal(id, change)
  const check = totalFormulaCheck(edit.formula, context, id)
  if (!check.ok) return check.error
  return editTotal(id, { ...change, refs: bindTotalRefs(edit.formula, context, id) })
}

/** The book's removal of total `id`, or why not: another total reading it would lose its value. */
export function bookTotalRemoval(template: TakeoffTemplate, id: string): TemplateEdit | string {
  const totals = template.summary.totals ?? []
  const reader = totalsReading(totals, id)[0]
  if (reader)
    return `${reader.name} reads ${totals.find((total) => total.id === id)?.name}: change it first.`
  return removeTotal(id)
}

export { totalContextOfTemplate }
