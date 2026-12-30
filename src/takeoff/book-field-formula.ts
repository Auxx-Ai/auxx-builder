/**
 * What a formula in the book's field list may read, for the shared `FormulaField`: the book's
 * fields and the drawing's measures, never the field itself, with its `check`. A family's default
 * offers what reaches the family and warns of a field it does not get; the field's own default and
 * what a choice brings offer every field. The PDF side's check of the same rules is
 * `fieldFormulaCheck` (`src/pdf/takeoff/field-formula-tokens.ts`), which this side may not import.
 */
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import { parseFormula, scanFormula } from '../formula/formula'
import { checkFormulaUnits } from '../formula/formula-units'
import {
  formulaReadKinds,
  measureOutsideDrawnAs,
  readsZeroMessage,
  unknownFormulaNameMessage,
} from '../project-records/formula-read-kinds'
import { checkWorkItemFormulaUnits } from '../formula/work-item-units'
import { TAG_READ_HINT, tagReadEntries, tagReadRef } from '../project-records/tag-reads'
import {
  formulaFiltersByRowsVariable,
  formulaReadsRowsTotal,
  rowsTotalOffNotice,
  rowsVariableHidesMessage,
} from '../project-records/rows-variable-edits'
import {
  rowsBareReadMessage,
  rowsFieldHolding,
  rowsNamesReached,
  rowsTotalName,
  rowsTotalNamed,
  ROWS_QTY_NAME,
  ROWS_QTY_VARIABLE_ID,
  rowsVariableNamed,
  rowsVariableOutsideMessage,
} from '../project-records/rows-names'
import type { FormulaFieldProblem, FormulaToken } from '../ui/formula-field/formula-field-model'
import {
  DRAWN_AS_FIELD_ID,
  DRAWN_AS_FIELD_NAME,
  type TakeoffTemplateField,
  type TakeoffTemplateRowsVariable,
} from './contract/fields'
import type { TakeoffTemplate, TakeoffTemplateFamily, TakeoffTemplateId } from './contract/template'
import { familyChain } from './contract/template-edits'
import { TAKEOFF_REPEAT_ID } from './contract/fields'
import { FORMULA_MEASURES } from './formula-measures'
import {
  HOLE_MEASURE_KINDS,
  holeMeasureName,
  holeMeasureRef,
  isHoleValueMeasureName,
} from '../project-records/hole-measures'

export { FIELD_FORMULA_SYNTAX }

const fold = (text: string) => text.trim().toLowerCase()

/** Why a hole's formula may not read a total by value (HF9), as the PDF's says it. */
const holeTotalMessage = (field: string, read: string) =>
  `${field} is worked out per hole, so it cannot read [${read}], a total by hole values.`

/** Why field `field` takes no formula (F25), or null. */
export function bookFormulaBlock(
  field: Pick<TakeoffTemplateField, 'id' | 'name' | 'drawingReads'>,
) {
  if (field.id === TAKEOFF_REPEAT_ID) return 'Repeat takes values only.'
  if (field.drawingReads)
    return `The drawing reads ${field.name}, so a formula could move the geometry.`
  return null
}

/** The fields that reach family `familyId` (U1): no Used by, or the family, one over it or its tab. */
export function fieldsOfFamily(
  template: TakeoffTemplate,
  familyId: TakeoffTemplateId,
): readonly TakeoffTemplateField[] {
  const holds = (families: readonly TakeoffTemplateFamily[]): boolean =>
    families.some((family) => family.id === familyId || holds(family.families))
  const tab = template.groups.find((group) => holds(group.families))
  const reach = new Set([
    ...familyChain(template, familyId).map((family) => family.id),
    ...(tab ? [tab.id] : []),
  ])
  return (template.fields ?? []).filter(
    (field) => !field.usedBy?.length || field.usedBy.some((id) => reach.has(id)),
  )
}

/** `FormulaField`'s tokens: `offered` then the measures, without `excludeId` (F25). */
export function bookFormulaTokens(
  offered: readonly TakeoffTemplateField[],
  excludeId?: TakeoffTemplateId,
): FormulaToken[] {
  // HF9: a hole's formula reads the object and the other holes fields, and no total by value; an object's
  // reads no holes field, which would be blank.
  const onHole = offered.find((field) => field.id === excludeId)?.appliesTo === 'holes'
  return [
    // WE28: a tag of a tags field on objects, 1 or 0, first (mockup, cases, screen A).
    ...(onHole ? [] : tagReadEntries(offered.filter((field) => field.id !== excludeId))).map(
      (entry): FormulaToken => ({
        kind: 'field',
        id: `tag:${entry.fieldId}:${entry.choiceId}`,
        name: entry.name,
        group: 'Tags',
        unit: TAG_READ_HINT,
      }),
    ),
    { kind: 'field', id: TAKEOFF_REPEAT_ID, name: 'Repeat', group: 'Built in' },
    ...FORMULA_MEASURES.map(
      (name): FormulaToken => ({ kind: 'field', id: `measure:${name}`, name, group: 'Built in' }),
    ),
    // F48: what the part is drawn as, per part.
    { kind: 'field', id: DRAWN_AS_FIELD_ID, name: DRAWN_AS_FIELD_NAME, group: 'Built in' },
    // HF10: the holes by each value of a holes field.
    ...offered
      .filter((field) => !onHole && field.appliesTo === 'holes')
      .flatMap((field) =>
        HOLE_MEASURE_KINDS.flatMap((kind) =>
          (field.choices ?? []).map((choice): FormulaToken => {
            const name = holeMeasureName(kind, field.name, choice.name)
            return { kind: 'field', id: `measure:${name}`, name, group: 'Built in' }
          }),
        ),
      ),
    ...offered
      // A Rows field is read by its totals (OP12), grouped under its name below.
      .filter(
        (field) =>
          field.id !== excludeId &&
          field.kind !== 'rows' &&
          (onHole || field.appliesTo !== 'holes'),
      )
      .map(
        (field): FormulaToken => ({
          kind: 'field',
          id: field.id,
          name: field.name,
          group: 'Fields',
          ...(field.unit ? { unit: field.unit } : {}),
        }),
      ),
    ...offered.flatMap((field) => (field.kind === 'rows' ? bookTotalTokens(field) : [])),
  ]
}

/** OP12, OP41: `[Field · Qty]` and each variable with Total on, under the field's name. */
function bookTotalTokens(field: TakeoffTemplateField): FormulaToken[] {
  const tokenOf = (variableId: string, name: string, unit?: string): FormulaToken => ({
    kind: 'field',
    id: `${field.id}:${variableId}`,
    name: rowsTotalName(field, name),
    group: field.name,
    ...(unit ? { unit } : {}),
  })
  return [
    tokenOf(ROWS_QTY_VARIABLE_ID, ROWS_QTY_NAME),
    ...(field.variables ?? []).flatMap((variable) =>
      variable.total ? [tokenOf(variable.id, variable.name, variable.unit)] : [],
    ),
  ]
}

/**
 * The tokens of a formula of variable `variableId` of Rows field `field`: its other variables first,
 * under the field's name (OP22), then `offered`'s, without what a variable hides (OP44).
 */
export function bookVariableFormulaTokens(
  offered: readonly TakeoffTemplateField[],
  field: TakeoffTemplateField,
  variableId?: TakeoffTemplateId,
): FormulaToken[] {
  const variables = field.variables ?? []
  const local = new Set(variables.map((variable) => fold(variable.name)))
  return [
    ...variables
      .filter((variable) => variable.id !== variableId)
      .map(
        (variable): FormulaToken => ({
          kind: 'field',
          id: variable.id,
          name: variable.name,
          group: field.name,
          ...(variable.unit ? { unit: variable.unit } : {}),
        }),
      ),
    ...bookFormulaTokens(offered).filter((token) => !local.has(fold(token.name))),
  ]
}

/** The names a row's formulas read for `variable`: its default's and what its field's choices bring. */
function variableReads(
  field: TakeoffTemplateField,
  variable: TakeoffTemplateRowsVariable,
): string[] {
  const held = [
    variable.default,
    ...(field.variables ?? []).flatMap((other) =>
      (other.choices ?? []).map((choice) => choice.brings?.[variable.id]),
    ),
  ]
  return held.flatMap((given) => {
    const formula = given as { kind?: unknown; text?: unknown } | undefined
    return formula?.kind === 'formula' && typeof formula.text === 'string'
      ? namesIn(formula.text)
      : []
  })
}

/** The names field `id`'s formulas read, at every level the book holds (F25: cycles across levels). */
function readsOf(template: TakeoffTemplate, id: TakeoffTemplateId): string[] {
  const own = (template.fields ?? []).find((field) => field.id === id)
  // OP22: a Rows field reads what its rows read of the object, through its totals.
  if (own?.kind === 'rows')
    return rowsNamesReached<TakeoffTemplateRowsVariable>(
      own,
      (own.variables ?? []).map((variable) => variable.name),
      (variable) => variableReads(own, variable),
    ).outer
  const given: unknown[] = [own?.default]
  const visit = (families: readonly TakeoffTemplateFamily[]) => {
    for (const family of families) {
      given.push(family.fieldDefaults?.[id])
      visit(family.families)
    }
  }
  for (const group of template.groups) visit(group.families)
  for (const field of template.fields ?? [])
    for (const choice of field.choices ?? []) given.push(choice.brings?.[id])
  return given.flatMap((held) => {
    const formula = held as { kind?: unknown; text?: unknown } | undefined
    return formula?.kind === 'formula' && typeof formula.text === 'string'
      ? namesIn(formula.text)
      : []
  })
}

const namesIn = (text: string): string[] =>
  scanFormula(text, FIELD_FORMULA_SYNTAX).flatMap((token) =>
    token.kind === 'name' && token.name ? [token.name] : [],
  )

/**
 * `FormulaField`'s `check` for field `field`: a parse error, the field reading itself, a name that is
 * nothing, a text result for a number or yes/no, a cycle through the book's other formulas, quantities
 * of two kinds or a bare number beside a quantity (PO32, PO35); a warning
 * for a field that exists but `offered` (a family's) leaves out.
 */
export function bookFormulaCheck(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  offered: readonly TakeoffTemplateField[],
): (text: string) => FormulaFieldProblem[] {
  const fields = template.fields ?? []
  const byName = new Map(fields.map((entry) => [fold(entry.name), entry]))
  const measures = new Set(['Repeat', ...FORMULA_MEASURES].map(fold))
  const reaches = new Set(offered.map((entry) => entry.id))
  const holeFields = fields.filter((entry) => entry.appliesTo === 'holes')
  const totalOf = (name: string) =>
    rowsTotalNamed<TakeoffTemplateRowsVariable, TakeoffTemplateField>(fields, name)
  const closesCycle = (names: readonly string[]) => {
    const seen = new Set<string>()
    const back = (reads: readonly string[]): boolean =>
      reads.some((name) => {
        const total = totalOf(name)
        // A hole's measure by value reads what its holes hold.
        if (isHoleValueMeasureName(name)) {
          const hole = holeMeasureRef(holeFields, name)
          if (!hole) return false
          return back('untagged' in hole ? holeFields.map((each) => each.name) : [hole.field.name])
        }
        const next = total && !('problem' in total) ? total.field : byName.get(fold(name))
        if (!next) return false
        if (next.id === field.id) return true
        if (seen.has(next.id)) return false
        seen.add(next.id)
        return back(readsOf(template, next.id))
      })
    return back(names)
  }
  // The names a near miss is matched against: the offered fields, the measures and the tag reads.
  const unknownName = (name: string) =>
    unknownFormulaNameMessage(name, [
      ...offered.filter((entry) => entry.id !== field.id).map((entry) => entry.name),
      'Repeat',
      ...FORMULA_MEASURES,
      ...tagReadEntries(offered).map((entry) => entry.name),
    ])
  // The kinds of the families the field reaches that cannot have a measure: it reads 0 there.
  const drawnAs = familyKinds(template, field)
  const zeroKinds = (name: string) => drawnAs.filter((kind) => measureOutsideDrawnAs(name, kind))
  return (text) => {
    if (!text.trim()) return []
    const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) return [{ message: parsed.error, from: parsed.from, to: parsed.to }]
    const problems: FormulaFieldProblem[] = []
    for (const token of scanFormula(text, FIELD_FORMULA_SYNTAX)) {
      if (token.kind !== 'name' || !token.name) continue
      const at = { from: token.from, to: token.to }
      // OP12, OP22: a total, a Rows field by its bare name, a variable by its own (test case 16).
      const total = totalOf(token.name)
      if (total) {
        if ('problem' in total) problems.push({ message: total.problem, ...at })
        else if (!reaches.has(total.field.id))
          problems.push({
            message: `${total.field.name} is not used by this family, so it gives no value here.`,
            level: 'warning',
            ...at,
          })
        continue
      }
      // HF9, HF10: a measure by value, which a hole's own formula may not read.
      if (isHoleValueMeasureName(token.name)) {
        const hole = holeMeasureRef(holeFields, token.name)
        if (field.appliesTo === 'holes')
          problems.push({ message: holeTotalMessage(field.name, token.name), ...at })
        else if (!hole) problems.push({ message: `Nothing is named ${token.name}.`, ...at })
        else if (!('untagged' in hole) && !reaches.has(hole.field.id))
          problems.push({
            message: `${hole.field.name} is not used by this family, so it gives no value here.`,
            level: 'warning',
            ...at,
          })
        continue
      }
      const read = byName.get(fold(token.name))
      // WE28: a tag read, where no field holds the name; its field may not reach the family.
      const tag = read ? null : tagReadRef(fields, token.name)
      if (tag) {
        if (!reaches.has(tag.field.id))
          problems.push({
            message: `${tag.field.name} is not used by this family, so it reads 0 here.`,
            level: 'warning',
            ...at,
          })
        continue
      }
      if (read?.kind === 'rows') {
        problems.push({ message: rowsBareReadMessage(read), ...at })
        continue
      }
      const holder =
        !read && !measures.has(fold(token.name)) ? rowsFieldHolding(fields, token.name) : undefined
      if (holder) {
        problems.push({ message: rowsVariableOutsideMessage(holder, token.name), ...at })
        continue
      }
      if (read?.id === field.id) problems.push({ message: `${field.name} reads itself.`, ...at })
      else if (!read && !measures.has(fold(token.name)))
        problems.push({ message: unknownName(token.name), ...at })
      else if (!read && zeroKinds(token.name).length)
        problems.push({
          message: readsZeroMessage(token.name.trim(), zeroKinds(token.name)),
          level: 'warning',
          ...at,
        })
      else if (read && !reaches.has(read.id))
        problems.push({
          message: `${read.name} is not used by this family, so it gives no value here.`,
          level: 'warning',
          ...at,
        })
    }
    if (field.kind !== 'choice' && parsed.ast.type === 'text')
      problems.push({
        message: `${field.name} needs ${field.kind === 'boolean' ? 'yes or no' : 'a number'}, not text.`,
      })
    if (!problems.some((problem) => problem.level !== 'warning') && closesCycle(namesIn(text)))
      problems.push({ message: `${field.name} would read itself through another field.` })
    // PO32, PO35: refused as it is typed; a saved one that could not be upgraded shows this too.
    if (!problems.some((problem) => problem.level !== 'warning')) {
      const workItem = field.workItem !== undefined
      const kinds = formulaReadKinds<BookReadField>(
        (name) => totalReadField(totalOf(name)) ?? byName.get(fold(name)),
        (entry) => (entry.default?.kind === 'formula' ? entry.default.text : undefined),
        { workItem, isTagRead: (name) => !byName.has(fold(name)) && !!tagReadRef(fields, name) },
      )
      // WE29: a work item's formula converts as written, and gives its unit's dimension.
      const units = workItem
        ? checkWorkItemFormulaUnits(parsed.ast, kinds, {
            quantity: field.quantity,
            unit: field.unit,
          })
        : checkFormulaUnits(parsed.ast, kinds)
      if (!units.ok) problems.push({ message: units.error })
    }
    return problems
  }
}

/** What a read's kind takes of a field, a variable or a total. */
type BookReadField = Pick<TakeoffTemplateField, 'id' | 'kind' | 'quantity' | 'default'> &
  Partial<Pick<TakeoffTemplateField, 'unit' | 'workItem'>>

/**
 * The drawing kinds of the families `field` reaches (U1: its Used by, or every family), each family's
 * own or the nearest over it, without repeats.
 */
function familyKinds(
  template: TakeoffTemplate,
  field: Pick<TakeoffTemplateField, 'usedBy'>,
): string[] {
  const used = new Set(field.usedBy ?? [])
  const out = new Set<string>()
  const visit = (
    families: readonly TakeoffTemplateFamily[],
    drawnAs: string | undefined,
    reached: boolean,
  ) => {
    for (const family of families) {
      const kind = family.drawnAs ?? drawnAs
      const reaches = reached || !used.size || used.has(family.id)
      if (reaches && kind) out.add(kind)
      visit(family.families, kind, reaches)
    }
  }
  for (const group of template.groups) visit(group.families, undefined, used.has(group.id))
  return [...out]
}

/** A total as the unit rule reads it: its variable's, a Qty a count. */
function totalReadField(
  total: ReturnType<typeof rowsTotalNamed<TakeoffTemplateRowsVariable, TakeoffTemplateField>>,
): BookReadField | undefined {
  if (!total || 'problem' in total) return undefined
  if (total.variableId === ROWS_QTY_VARIABLE_ID)
    return { id: `${total.field.id}:qty`, kind: 'number', quantity: 'count' }
  return total.field.variables?.find((entry) => entry.id === total.variableId)
}

/**
 * `FormulaField`'s `check` for a formula of variable `variable` of Rows field `field`: a name its rows
 * read first (OP22), then the object's as `bookFormulaCheck` has them.
 */
export function bookVariableFormulaCheck(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  variable: Pick<TakeoffTemplateRowsVariable, 'id' | 'name' | 'kind'>,
  offered: readonly TakeoffTemplateField[],
): (text: string) => FormulaFieldProblem[] {
  const outside = bookFormulaCheck(
    template,
    { id: `${field.id}:${variable.id}`, name: variable.name, kind: variable.kind },
    offered,
  )
  return (text) => {
    if (!text.trim()) return []
    const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) return [{ message: parsed.error, from: parsed.from, to: parsed.to }]
    const names = namesIn(text)
    const { variables } = rowsNamesReached<TakeoffTemplateRowsVariable>(field, names, (entry) =>
      variableReads(field, entry),
    )
    if (variables.some((entry) => entry.id === variable.id))
      return [{ message: `${variable.name} reads itself.` }]
    // The object's names as a field's formula has them; a local one is the row's and fine.
    const localToken = (from: number, to: number) => {
      const token = scanFormula(text, FIELD_FORMULA_SYNTAX).find(
        (each) => each.kind === 'name' && each.from === from && each.to === to,
      )
      return !!token?.name && !!rowsVariableNamed(field, token.name)
    }
    return outside(text).filter(
      (problem) =>
        problem.from === undefined ||
        problem.to === undefined ||
        !localToken(problem.from, problem.to),
    )
  }
}

/** What a variable's name hides of the object inside its rows, in words (OP22, OP44); else null. */
export function bookVariableHides(
  offered: readonly TakeoffTemplateField[],
  name: string,
): string | null {
  const key = fold(name)
  const hides =
    offered.some((field) => field.kind !== 'rows' && fold(field.name) === key) ||
    FORMULA_MEASURES.some((measure) => fold(measure) === key)
  return hides ? rowsVariableHidesMessage(name) : null
}

/** Every formula of the book with who holds it, in words, for what reads a total (OP12). */
function bookFormulaHolders(template: TakeoffTemplate): { owner: string; text: string }[] {
  const out: { owner: string; text: string }[] = []
  const fields = template.fields ?? []
  const nameOf = (id: string) => fields.find((field) => field.id === id)?.name ?? id
  const add = (owner: string, held: unknown) => {
    const formula = held as { kind?: unknown; text?: unknown } | undefined
    if (formula?.kind === 'formula' && typeof formula.text === 'string')
      out.push({ owner, text: formula.text })
  }
  const visit = (families: readonly TakeoffTemplateFamily[]) => {
    for (const family of families) {
      for (const [id, held] of Object.entries(family.fieldDefaults ?? {}))
        add(`${nameOf(id)} (${family.name})`, held)
      visit(family.families)
    }
  }
  for (const group of template.groups) visit(group.families)
  for (const field of fields) {
    add(field.name, field.default)
    for (const choice of field.choices ?? [])
      for (const [id, held] of Object.entries(choice.brings ?? {}))
        add(`${nameOf(id)} (${choice.name})`, held)
    for (const variable of field.variables ?? []) {
      const owner = rowsTotalName(field, variable.name)
      add(owner, variable.default)
      for (const choice of variable.choices ?? [])
        for (const held of Object.values(choice.brings ?? {})) add(owner, held)
    }
  }
  return out
}

/** The book's words for what Total off leaves of `variable` (test case 18); else null. */
export function bookTotalOffNotice(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  variable: TakeoffTemplateRowsVariable,
): string | null {
  if (variable.total) return null
  const readers = bookFormulaHolders(template)
    .filter((entry) => formulaReadsRowsTotal(entry.text, field, variable))
    .map((entry) => entry.owner)
  return rowsTotalOffNotice(field, variable, [...new Set(readers)])
}

/**
 * Why `variable` cannot be removed, or null (F4, as the PDF side refuses): a formula of its field reads
 * it by name, or any of the book's reads its total.
 */
export function bookVariableRemovalRefusal(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  variable: TakeoffTemplateRowsVariable,
): string | null {
  const own = (field.variables ?? [])
    .filter((entry) => entry.id !== variable.id)
    .filter((entry) =>
      variableReads(field, entry).some((name) => fold(name) === fold(variable.name)),
    )
    .map((entry) => rowsTotalName(field, entry.name))
  const totals = bookFormulaHolders(template)
    .filter(
      (entry) =>
        formulaReadsRowsTotal(entry.text, field, variable) ||
        formulaFiltersByRowsVariable(entry.text, field, variable),
    )
    .map((entry) => entry.owner)
  const readers = [...new Set([...own, ...totals])]
  return readers.length
    ? `${rowsTotalName(field, variable.name)} is read by ${readers.join(', ')}. Change those formulas first.`
    : null
}
