/**
 * A takeoff total's formula: the estimate's syntax (`ref` in
 * `src/estimator/compute/project-quantities.ts`) with either-of values and its own names:
 *
 *   `[Volume | Production = Tower basement, Tower typical]`, `[Formed area | Family = PT decks] / 2`,
 *   `[SFED] - [SF of PT deck]`.
 *
 * - The head is a measure, a field, or (with no filters) another total. A total reading its own name
 *   reads the measure of that name, so a total called Volume may be `[Volume]`.
 * - `Family =` and `Tab =` are filter names here, ahead of any field so named: the conditions under
 *   a takeoff folder, or under a top-level one. Any other name is a field. `(No value)` is the value
 *   of none; there is no "not" (known, left). A value holding a comma, `|` or `=` is quoted.
 * - Filters narrow; they never change what a read is, so the unit is the head's.
 *
 * A name is checked as typed: `totalFormulaCheck` refuses a parse error, an unknown read or filter, a
 * cycle, and what `checkFormulaUnits` refuses (PO32, PO35). Reading never refuses: `evaluateTotals`
 * works out saved text and reports what is wrong beside the number.
 *
 * Pure: names only. The numbers come from `readOf`, which the PDF side answers (`total-reads.ts`).
 */
import { HOLE_MEASURE_QUANTITIES, holeValueMeasureKind } from './hole-measures'
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import {
  evaluateFormula,
  formulaDependencies,
  type FormulaNode,
  parseFormula,
  scanFormula,
} from '../formula/formula'
import {
  checkFormulaUnits,
  type FormulaReadKind,
  takeoffQuantityUnit,
} from '../formula/formula-units'
import { builtInReadKind, formulaReadKinds } from './formula-read-kinds'
import { thicknessAlias } from './fixed-fields'
import { rowsTotalNamed, rowsVariableNamed, type RowsTotalRef } from './rows-names'
import { foldTotalName, type TakeoffTotal, type TakeoffTotalRef } from './takeoff-totals'
import {
  parseTotalRead,
  type TotalFilter,
  type TotalFilterKind,
  type TotalRead,
  totalReadText,
} from './total-read'

export {
  parseTotalRead,
  TOTAL_NO_VALUE,
  type TotalFilter,
  type TotalFilterKind,
  type TotalRead,
  totalReadText,
} from './total-read'

/** A field as a formula reads it. */
export interface TotalContextField {
  id: string
  name: string
  kind: string
  quantity?: string
  /** A choice's `id` is what a badge holds; `templateId`: the book's, on a linked copy. */
  choices?: readonly { id?: string; name: string; templateId?: string }[]
  /** Its default's formula, whose kind a plain number field takes (`formulaReadKinds`). */
  formula?: string
  /** A Rows field's variables: its totals read as `[Field · Variable]` (OP12). */
  variables?: readonly TotalContextVariable[]
}

/** A Rows field's variable as a formula reads its total. */
export interface TotalContextVariable {
  id: string
  name: string
  kind: string
  total?: true
  quantity?: string
  formula?: string
  choices?: readonly { name: string }[]
}

/** What a formula may name: the book's (`totalContextOfTemplate`) or the project's. */
export interface TotalFormulaContext {
  totals: readonly Pick<TakeoffTotal, 'id' | 'name' | 'formula' | 'refs'>[]
  fields: readonly TotalContextField[]
  /** Every folder of the tree, tabs too: `Family =` matches at any depth. */
  families: readonly { id: string; name: string }[]
  /** The top-level folders. */
  tabs: readonly { id: string; name: string }[]
  /** Names a condition's own Formulas give; they read in no one kind. */
  formulaNames?: readonly string[]
}

const refOf = (
  refs: readonly TakeoffTotalRef[] | undefined,
  kind: TakeoffTotalRef['kind'],
  name: string,
  fieldId?: string,
) =>
  refs?.find(
    (ref) =>
      ref.kind === kind &&
      foldTotalName(ref.name) === foldTotalName(name) &&
      (fieldId === undefined || ref.fieldId === fieldId),
  )

/** The field called `name`, Depth and Thickness as one (`thicknessAlias`). */
function fieldNamed(
  fields: readonly TotalContextField[],
  name: string,
): TotalContextField | undefined {
  const folded = foldTotalName(name)
  const other = thicknessAlias(name)
  const alias = other ? foldTotalName(other) : null
  return (
    fields.find((field) => foldTotalName(field.name) === folded) ??
    (alias ? fields.find((field) => foldTotalName(field.name) === alias) : undefined)
  )
}

const fieldOf = (
  context: TotalFormulaContext,
  refs: readonly TakeoffTotalRef[] | undefined,
  name: string,
): TotalContextField | undefined => {
  const ref = refOf(refs, 'field', name)
  return (
    (ref && context.fields.find((field) => field.id === ref.id)) ?? fieldNamed(context.fields, name)
  )
}

/** The other total a read reads: only a read with no filters, and never itself. */
function totalOf(
  context: TotalFormulaContext,
  refs: readonly TakeoffTotalRef[] | undefined,
  read: TotalRead,
  selfId: string | undefined,
) {
  if (read.filters.length) return undefined
  const ref = refOf(refs, 'total', read.measure)
  const held = ref && context.totals.find((total) => total.id === ref.id)
  if (held && held.id !== selfId) return held
  const folded = foldTotalName(read.measure)
  return context.totals.find((total) => total.id !== selfId && foldTotalName(total.name) === folded)
}

/** The kind of a drawn measure no built-in list names: an edge length or the first level's count. */
function drawnKind(name: string): FormulaReadKind | undefined {
  const built = builtInReadKind(name)
  if (built) return built
  if (/edge length/i.test(name)) return takeoffQuantityUnit('length')
  const hole = holeValueMeasureKind(name)
  if (hole) return takeoffQuantityUnit(HOLE_MEASURE_QUANTITIES[hole])
  if (foldTotalName(name) === 'first level count') return takeoffQuantityUnit('count')
  return undefined
}

const formulaKindsOf = (context: TotalFormulaContext) =>
  formulaReadKinds<TotalContextField>(
    (name) => fieldNamed(context.fields, name),
    (field) => field.formula,
  )

type RowsRead = RowsTotalRef<TotalContextVariable, TotalContextField> | { problem: string }

/**
 * What `read` reads of a Rows field (OP12, OP42), or null when its head names none. `Family =` and
 * `Tab =` narrow the objects as on any read, so only the other filters are the rows': those read
 * the field's variables alone, whatever else the object holds of the name.
 */
export function totalRowsRead(
  fields: readonly TotalContextField[],
  read: TotalRead,
): RowsRead | null {
  const own = read.filters.filter((filter) => filter.kind === 'field')
  return rowsTotalNamed<TotalContextVariable, TotalContextField>(
    fields,
    totalReadText({ measure: read.measure, filters: own }).slice(1, -1),
  )
}

/** What a total of a Rows field reads as: `Qty` a count, a variable as a field of its kind reads. */
function rowsTotalKind(
  context: TotalFormulaContext,
  total: RowsTotalRef<TotalContextVariable, TotalContextField>,
): FormulaReadKind {
  const variable = total.field.variables?.find((entry) => entry.id === total.variableId)
  if (!variable) return takeoffQuantityUnit('count')
  return formulaReadKinds<TotalContextVariable | TotalContextField>(
    (name) => rowsVariableNamed(total.field, name) ?? fieldNamed(context.fields, name),
    (entry) => entry.formula,
  )(variable.name)
}

/** Why a read of a Rows field cannot be read as typed, or null: its filters are its choices'. */
function rowsReadRefusal(rows: RowsRead): string | null {
  if ('problem' in rows) return rows.problem
  for (const filter of rows.filters)
    for (const value of filter.values)
      if (
        value !== null &&
        !(filter.variable.choices ?? []).some((choice) => foldTotalName(choice.name) === value)
      )
        return `${filter.variable.name} has no value called ${value}.`
  return null
}

/**
 * What the head of a read reads as, and whether it may be read at all: a measure before a field, as
 * the takeoff gives a name it has already (`fieldMeasures`). Null: nothing here holds the name.
 */
function headKind(
  context: TotalFormulaContext,
  refs: readonly TakeoffTotalRef[] | undefined,
  name: string,
): { kind: FormulaReadKind; refusal?: string } | null {
  const rows = rowsTotalNamed<TotalContextVariable, TotalContextField>(context.fields, name)
  if (rows)
    return 'problem' in rows
      ? { kind: 'unknown', refusal: rows.problem }
      : { kind: rowsTotalKind(context, rows) }
  const drawn = drawnKind(name)
  const field = fieldOf(context, refs, name)
  if (field && field.kind !== 'number' && field.kind !== 'length' && !drawn)
    return { kind: 'unknown', refusal: `A total adds up numbers, and ${field.name} holds none.` }
  if (drawn && !field) return { kind: drawn }
  if (field) return { kind: drawn ?? formulaKindsOf(context)(field.name) }
  if (context.formulaNames?.some((other) => foldTotalName(other) === foldTotalName(name)))
    return { kind: 'unknown' }
  return null
}

/** Why a filter cannot be read, or null. A family a project lacks is no refusal once saved (PO31). */
function filterRefusal(
  context: TotalFormulaContext,
  refs: readonly TakeoffTotalRef[] | undefined,
  filter: TotalFilter,
): string | null {
  if (filter.kind !== 'field') {
    const names = new Set(
      (filter.kind === 'tab' ? context.tabs : context.families).map(({ name }) =>
        foldTotalName(name),
      ),
    )
    const ids = filter.kind === 'tab' ? context.tabs : context.families
    const missing = filter.values.find(
      (value) =>
        value === null ||
        (!names.has(foldTotalName(value)) &&
          !ids.some((entry) => entry.id === refOf(refs, filter.kind, value)?.id)),
    )
    if (missing === undefined) return null
    return missing === null
      ? `${filter.name} = takes names: every object has one.`
      : `There is no ${filter.kind === 'tab' ? 'tab' : 'family'} called ${missing}.`
  }
  const field = fieldOf(context, refs, filter.name)
  if (!field) return `There is no field called ${filter.name}.`
  if (field.kind !== 'choice') return null
  for (const value of filter.values) {
    if (value === null) continue
    const ref = refOf(refs, 'value', value, field.id)
    const held = field.choices?.some(
      (choice) =>
        (ref && choice.id === ref.id) || foldTotalName(choice.name) === foldTotalName(value),
    )
    if (!held) return `${field.name} has no value called ${value}.`
  }
  return null
}

type Parsed =
  | { ok: true; ast: FormulaNode }
  | { ok: false; error: string; from?: number; to?: number }
const parsedText = new Map<string, Parsed>()
function parsedOf(text: string): Parsed {
  let held = parsedText.get(text)
  if (!held) {
    const made = parseFormula(text, FIELD_FORMULA_SYNTAX)
    held = made.ok
      ? { ok: true, ast: made.ast }
      : { ok: false, error: made.error, from: made.from, to: made.to }
    parsedText.set(text, held)
  }
  return held
}

/** What a formula's kinds read as, by bracket: `selfId`'s, other totals followed, cycles unknown. */
function kindsOf(
  context: TotalFormulaContext,
  refs: readonly TakeoffTotalRef[] | undefined,
  selfId: string | undefined,
  busy: ReadonlySet<string>,
): (name: string) => FormulaReadKind {
  return (text) => {
    const read = parseTotalRead(text)
    if ('error' in read) return 'unknown'
    const total = totalOf(context, refs, read, selfId)
    if (total) {
      if (busy.has(total.id)) return 'unknown'
      const parsed = parsedOf(total.formula)
      if (!parsed.ok) return 'unknown'
      const next = new Set(busy).add(total.id)
      return checkFormulaUnits(parsed.ast, kindsOf(context, total.refs, total.id, next)).unit
    }
    return headKind(context, refs, read.measure)?.kind ?? 'unknown'
  }
}

/** The trail of a cycle from `start`, the first repeated last; null for none. */
function cycleOf(
  context: TotalFormulaContext,
  start: Pick<TakeoffTotal, 'id' | 'name' | 'formula' | 'refs'>,
): string[] | null {
  const visit = (
    total: Pick<TakeoffTotal, 'id' | 'name' | 'formula' | 'refs'>,
    trail: readonly string[],
  ): string[] | null => {
    const parsed = parsedOf(total.formula)
    if (!parsed.ok) return null
    for (const name of formulaDependencies(parsed.ast)) {
      const read = parseTotalRead(name)
      if ('error' in read) continue
      const next = totalOf(context, total.refs, read, total.id)
      if (!next) continue
      if (next.id === start.id) return [...trail, total.name, next.name]
      if (trail.includes(total.name)) continue
      const found = visit(next, [...trail, total.name])
      if (found) return found
    }
    return null
  }
  return visit(start, [])
}

export type TotalFormulaCheck =
  | { ok: true; unit: FormulaReadKind }
  | { ok: false; error: string; from?: number; to?: number; unit: FormulaReadKind }

/**
 * `text` as typed for total `selfId`: what it works out to, or the first thing refused (the formula
 * field's `check` shows it). `refs`: the badges it holds; a blank text is no formula yet.
 */
export function totalFormulaCheck(
  text: string,
  context: TotalFormulaContext,
  selfId?: string,
  refs?: readonly TakeoffTotalRef[],
): TotalFormulaCheck {
  if (!text.trim()) return { ok: true, unit: 'unknown' }
  const parsed = parsedOf(text)
  if (!parsed.ok) return { ...parsed, unit: 'unknown' }
  for (const token of scanFormula(text, FIELD_FORMULA_SYNTAX)) {
    if (token.kind !== 'name' || token.name === undefined) continue
    const at = { from: token.from, to: token.to, unit: 'unknown' as const }
    const read = parseTotalRead(token.name)
    if ('error' in read) return { ok: false, error: read.error, ...at }
    if (totalOf(context, refs, read, selfId)) continue
    const head = headKind(context, refs, read.measure)
    if (!head)
      return { ok: false, error: `[${read.measure}] is no measure, field or total.`, ...at }
    if (head.refusal) return { ok: false, error: head.refusal, ...at }
    const rows = totalRowsRead(context.fields, read)
    const rowsRefusal = rows && rowsReadRefusal(rows)
    if (rowsRefusal) return { ok: false, error: rowsRefusal, ...at }
    for (const filter of read.filters) {
      if (rows && filter.kind === 'field') continue
      const refusal = filterRefusal(context, refs, filter)
      if (refusal) return { ok: false, error: refusal, ...at }
    }
  }
  const name = context.totals.find((total) => total.id === selfId)?.name ?? 'This total'
  const self = { id: selfId ?? '', name, formula: text, ...(refs ? { refs } : {}) }
  const cycle = cycleOf(
    {
      ...context,
      totals: [...context.totals.filter((total) => total.id !== selfId), self],
    },
    self,
  )
  if (cycle) return { ok: false, error: `${cycle.join(' reads ')}.`, unit: 'unknown' }
  const busy = new Set(selfId ? [selfId] : [])
  const check = checkFormulaUnits(parsed.ast, kindsOf(context, refs, selfId, busy))
  return check.ok ? { ok: true, unit: check.unit } : { ...check }
}

/** A filter's value with what stands behind it: the id where a badge holds one. */
export interface TotalFilterValueTarget {
  /** The name as written, or `null` for `(No value)`. */
  name: string | null
  id?: string
}

/** A filter with what its names stand for: what the PDF side finds in each scope. */
export interface TotalFilterTarget {
  kind: TotalFilterKind
  name: string
  /** The field's id, where a badge holds one. */
  fieldId?: string
  values: readonly TotalFilterValueTarget[]
}

/** A read with what its names stand for, and `key`, one per distinct read. */
export interface TotalReadTarget {
  key: string
  measure: string
  /** The field a badge holds for the head. */
  fieldId?: string
  filters: readonly TotalFilterTarget[]
}

/** `read` with the ids `refs` hold behind its names. */
export function totalReadTarget(
  read: TotalRead,
  refs: readonly TakeoffTotalRef[] | undefined,
): TotalReadTarget {
  const fieldId = refOf(refs, 'field', read.measure)?.id
  const filters = read.filters.map((filter): TotalFilterTarget => {
    const held = filter.kind === 'field' ? refOf(refs, 'field', filter.name)?.id : undefined
    return {
      kind: filter.kind,
      name: filter.name,
      ...(held ? { fieldId: held } : {}),
      values: filter.values.map((value) => {
        const id =
          value === null
            ? undefined
            : (filter.kind === 'field'
                ? refOf(refs, 'value', value, held)
                : refOf(refs, filter.kind, value)
              )?.id
        return { name: value, ...(id ? { id } : {}) }
      }),
    }
  })
  const key = JSON.stringify([read.measure, fieldId ?? null, filters])
  return { key, measure: read.measure, ...(fieldId ? { fieldId } : {}), filters }
}

/** Every read `total` and what it reads hold, each distinct read once. */
export function totalReadTargets(
  totals: readonly Pick<TakeoffTotal, 'id' | 'name' | 'formula' | 'refs'>[],
  context: TotalFormulaContext,
): TotalReadTarget[] {
  const out = new Map<string, TotalReadTarget>()
  for (const total of totals) {
    const parsed = parsedOf(total.formula)
    if (!parsed.ok) continue
    for (const name of formulaDependencies(parsed.ast)) {
      const read = parseTotalRead(name)
      if ('error' in read || totalOf(context, total.refs, read, total.id)) continue
      const target = totalReadTarget(read, total.refs)
      out.set(target.key, target)
    }
  }
  return [...out.values()]
}

/** A total worked out: `value` null reads as "–" (PO20), in base numbers (mm, mm², mm³, a count). */
export interface EvaluatedTotal {
  value: number | null
  unit: FormulaReadKind
  error?: string
  /** The reads it stands on, others' through it, by `TotalReadTarget.key`. */
  reads: ReadonlySet<string>
}

/**
 * Every total of `context`, by id. `readOf` answers a read; null is no value. A read of no value counts
 * as 0 beside one that has one, so `[SFED] - [PT deck]` stands with no PT deck, and a formula of only
 * such reads has no value, with no warning (PO20). So does a division by nothing. A saved formula the
 * rule would now refuse keeps reading, and says so.
 */
export function evaluateTotals(
  context: TotalFormulaContext,
  readOf: (key: string) => number | null,
): Map<string, EvaluatedTotal> {
  const done = new Map<string, EvaluatedTotal>()
  const refused = (error: string, unit: FormulaReadKind = 'unknown'): EvaluatedTotal => ({
    value: null,
    unit,
    error,
    reads: new Set(),
  })
  /** As typed but for names a project may lack (PO31): those read nothing, and nothing says so. */
  const savedCheck = (total: (typeof context.totals)[number], ast: FormulaNode) => {
    for (const name of formulaDependencies(ast)) {
      const read = parseTotalRead(name)
      if ('error' in read)
        return { ok: false as const, error: read.error, unit: 'unknown' as const }
      if (totalOf(context, total.refs, read, total.id)) continue
      const head = headKind(context, total.refs, read.measure)
      if (!head || head.refusal)
        return {
          ok: false as const,
          error: head?.refusal ?? `[${read.measure}] is no measure, field or total.`,
          unit: 'unknown' as const,
        }
      const rows = totalRowsRead(context.fields, read)
      if (rows && 'problem' in rows)
        return { ok: false as const, error: rows.problem, unit: head.kind }
      if (rows) continue
      for (const filter of read.filters)
        if (filter.kind === 'field' && !fieldOf(context, total.refs, filter.name))
          return {
            ok: false as const,
            error: `There is no field called ${filter.name}.`,
            unit: head.kind,
          }
    }
    const cycle = cycleOf(context, total)
    if (cycle)
      return { ok: false as const, error: `${cycle.join(' reads ')}.`, unit: 'unknown' as const }
    const busy = new Set([total.id])
    return checkFormulaUnits(ast, kindsOf(context, total.refs, total.id, busy))
  }
  const work = (
    total: (typeof context.totals)[number],
    trail: readonly string[],
  ): EvaluatedTotal => {
    const held = done.get(total.id)
    if (held) return held
    if (trail.includes(total.id)) return refused('This total reads itself through another.')
    const parsed = parsedOf(total.formula)
    if (!total.formula.trim()) return { value: null, unit: 'unknown', reads: new Set() }
    if (!parsed.ok) {
      const made = refused(parsed.error)
      done.set(total.id, made)
      return made
    }
    const check = savedCheck(total, parsed.ast)
    const reads = new Set<string>()
    let any = false
    let error = check.ok ? undefined : check.error
    const names = formulaDependencies(parsed.ast)
    const result = evaluateFormula(parsed.ast, (text) => {
      const read = parseTotalRead(text)
      if ('error' in read) return 0
      const other = totalOf(context, total.refs, read, total.id)
      if (other) {
        const worked = work(other, [...trail, total.id])
        for (const key of worked.reads) reads.add(key)
        if (worked.error) error ??= `${other.name}: ${worked.error}`
        if (worked.value === null) return 0
        any = true
        return worked.value
      }
      const key = totalReadTarget(read, total.refs).key
      reads.add(key)
      const value = readOf(key)
      if (value === null) return 0
      any = true
      return value
    })
    const noValue = names.length > 0 && !any
    const made: EvaluatedTotal = {
      value:
        !noValue && result.ok && typeof result.value === 'number' && Number.isFinite(result.value)
          ? result.value
          : null,
      unit: check.unit,
      ...(error ? { error } : {}),
      reads,
    }
    done.set(total.id, made)
    return made
  }
  for (const total of context.totals) work(total, [])
  return done
}

/** Why `name` cannot name total `selfId`, or null: blank, or another total holds it. */
export function totalNameRefusal(
  context: Pick<TotalFormulaContext, 'totals'>,
  name: string | undefined,
  selfId: string,
): string | null {
  if (name === undefined) return null
  if (!name.trim()) return 'A total needs a name.'
  const held = context.totals.some(
    (total) => total.id !== selfId && foldTotalName(total.name) === foldTotalName(name),
  )
  return held ? `There is already a total called ${name.trim()}.` : null
}

/** The totals that read total `id`, by its badge or its name: taking it away would lose their value. */
export function totalsReading<T extends Pick<TakeoffTotal, 'id' | 'name' | 'formula' | 'refs'>>(
  totals: readonly T[],
  id: string,
): T[] {
  const held = totals.find((total) => total.id === id)
  if (!held) return []
  return totals.filter((total) => {
    if (total.id === id) return false
    if (total.refs?.some((ref) => ref.kind === 'total' && ref.id === id)) return true
    return [...total.formula.matchAll(/\[([^\]]*)\]/g)].some(([, text]) => {
      const read = parseTotalRead(text)
      return (
        !('error' in read) &&
        !read.filters.length &&
        foldTotalName(read.measure) === foldTotalName(held.name)
      )
    })
  })
}

/**
 * The badges of `text`: for each name it holds, the id of what it names now in `context`. What names
 * nothing gets none, and reads by name. The picker's and the save's helper.
 */
export function bindTotalRefs(
  text: string,
  context: TotalFormulaContext,
  selfId?: string,
): TakeoffTotalRef[] {
  const parsed = parsedOf(text)
  if (!parsed.ok) return []
  const refs = new Map<string, TakeoffTotalRef>()
  const add = (ref: TakeoffTotalRef) =>
    refs.set(`${ref.kind}\u0000${ref.fieldId ?? ''}\u0000${foldTotalName(ref.name)}`, ref)
  for (const name of formulaDependencies(parsed.ast)) {
    const read = parseTotalRead(name)
    if ('error' in read) continue
    const other = totalOf(context, undefined, read, selfId)
    if (other) {
      add({ kind: 'total', name: read.measure, id: other.id })
      continue
    }
    const head = fieldNamed(context.fields, read.measure)
    if (head && !drawnKind(read.measure)) add({ kind: 'field', name: read.measure, id: head.id })
    // A Rows field's total reads by name: its filters are its own variables', never a field (OP42).
    const rows = totalRowsRead(context.fields, read)
    for (const filter of read.filters) {
      if (rows && filter.kind === 'field') continue
      if (filter.kind !== 'field') {
        const list = filter.kind === 'tab' ? context.tabs : context.families
        for (const value of filter.values) {
          if (value === null) continue
          const named = list.filter((entry) => foldTotalName(entry.name) === foldTotalName(value))
          // A tab is listed as a family too: `Family = Columns` means the family of the tab's name.
          const found =
            filter.kind === 'family'
              ? (named.find((entry) => !context.tabs.some((tab) => tab.id === entry.id)) ??
                named[0])
              : named[0]
          if (found) add({ kind: filter.kind, name: value, id: found.id })
        }
        continue
      }
      const field = fieldNamed(context.fields, filter.name)
      if (!field) continue
      add({ kind: 'field', name: filter.name, id: field.id })
      for (const value of filter.values) {
        if (value === null) continue
        const choice = field.choices?.find(
          (entry) => foldTotalName(entry.name) === foldTotalName(value),
        )
        if (choice?.id) add({ kind: 'value', name: value, id: choice.id, fieldId: field.id })
      }
    }
  }
  return [...refs.values()]
}

/**
 * `total`'s text and refs with today's names: what a rename carries through, the formula field's
 * text. A name whose id is gone stays as written, and so does a total with no refs.
 */
export function totalWithCurrentNames<T extends Pick<TakeoffTotal, 'formula' | 'refs'>>(
  total: T,
  context: TotalFormulaContext,
): T {
  if (!total.refs?.length) return total
  const refs = total.refs
  const current = (ref: TakeoffTotalRef | undefined, fallback: string): string => {
    if (!ref) return fallback
    if (ref.kind === 'total')
      return context.totals.find((entry) => entry.id === ref.id)?.name ?? fallback
    if (ref.kind === 'field')
      return context.fields.find((entry) => entry.id === ref.id)?.name ?? fallback
    if (ref.kind === 'value')
      return (
        context.fields
          .find((entry) => entry.id === ref.fieldId)
          ?.choices?.find((choice) => choice.id === ref.id)?.name ?? fallback
      )
    const list = ref.kind === 'tab' ? context.tabs : context.families
    return list.find((entry) => entry.id === ref.id)?.name ?? fallback
  }
  const nextRefs = refs.map((ref) => ({ ...ref, name: current(ref, ref.name) }))
  const tokens = scanFormula(total.formula, FIELD_FORMULA_SYNTAX).filter(
    (token) => token.kind === 'name' && token.name !== undefined,
  )
  let formula = total.formula
  for (const token of [...tokens].reverse()) {
    const read = parseTotalRead(token.name!)
    if ('error' in read) continue
    const measure = current(
      refOf(refs, read.filters.length ? 'field' : 'total', read.measure) ??
        refOf(refs, 'field', read.measure),
      read.measure,
    )
    const filters = read.filters.map((filter): TotalFilter => {
      const field = filter.kind === 'field' ? refOf(refs, 'field', filter.name) : undefined
      return {
        ...filter,
        name: current(field, filter.name),
        values: filter.values.map((value) =>
          value === null
            ? null
            : current(
                filter.kind === 'field'
                  ? refOf(refs, 'value', value, field?.id)
                  : refOf(refs, filter.kind, value),
                value,
              ),
        ),
      }
    })
    formula =
      formula.slice(0, token.from) + totalReadText({ measure, filters }) + formula.slice(token.to)
  }
  return { ...total, formula, refs: nextRefs }
}
