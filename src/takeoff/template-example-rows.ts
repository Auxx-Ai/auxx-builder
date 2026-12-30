/**
 * The example rows of a cost book's Takeoff template tab (mockup "Work items on the takeoff sheet",
 * screen 1): a template has no job in it, so its tab shows a few made-up rows, one per family as
 * the family draws, and the tab's work items worked out on them.
 *
 * This module builds them as the project sheet's rows are built, so the workbook's own grid
 * (`workbookGrid` in `element-grid.ts`) draws them with its columns, bands, headers, WE34's rule and
 * Total row: `TakeoffRow`s and a `TakeoffElementSetup`, every field by its book (template) id, as a
 * template has no project copy. What the rows' formulas come to is not worked out here: the PDF
 * side's one evaluator answers it (`TemplateExamples`, lent through `src/shell/template-examples.ts`),
 * and `exampleRows` only puts the answers on the rows.
 *
 * Example values typed on a row live in the view (`TemplateExampleTyped`) and are never saved.
 */
import { formulaDependencies, parseFormula } from '../formula/formula'
import type { TemplateExampleAnswer, TemplateExampleAsk } from '../shell/template-examples'
import { FIELD_FORMULA_SYNTAX } from './book-field-formula'
import type { TakeoffDrawnAs, TakeoffFieldValue, TakeoffTemplateField } from './contract/fields'
import type { TakeoffRow, TakeoffRowField, TakeoffScope } from './contract/row'
import type {
  TakeoffPricedByNames,
  TakeoffTemplate,
  TakeoffTemplateFamily,
  TakeoffTemplateGroup,
} from './contract/template'
import { familyChain, fieldsOf, inheritedField } from './contract/template-edits'
import type { TakeoffElementSetup } from './row-model'
import type { TakeoffSetupField } from './field-columns'
import { groupHiddenFields } from './field-columns'
import { FORMULA_MEASURES } from './formula-measures'
import { tableAxes, templatePricedBy, withPricedByNames } from './work-item-columns'
import { tabWorkItems, workItemFormulaPlace } from './work-item-panel-model'

/** The scope the example rows say they come from: none of a project's. */
export const EXAMPLE_SCOPE: TakeoffScope = Object.freeze({
  id: 'template-example',
  kind: 'project',
})

/** The band over the tab's fields and measures, as the mockup names it. */
export const EXAMPLE_BAND = 'Taken off: fields and measures'
/** The row names' header. */
export const EXAMPLE_SOURCE = 'Condition'
/** The line under the grid (mockup screen 1). */
export const EXAMPLE_NOTE =
  'Example rows are in italics and are not saved: a template has no job in it.'

/** mm² in a square foot, mm in a foot. */
const SQ_FT = 92903.04
const FT = 304.8

/** The measure a row of each drawing gives, and its example value (10,000 sf, 100 ft, 10). */
const MAIN: Readonly<Record<TakeoffDrawnAs, { name: string; value: number }>> = {
  area: { name: 'Area', value: 10000 * SQ_FT },
  linear: { name: 'Length', value: 100 * FT },
  perimeter: { name: 'Length', value: 100 * FT },
  count: { name: 'Count', value: 10 },
}

/** One example row: the family it reads in and how it is drawn. */
export interface TemplateExampleSpec {
  /** The row's id (`TakeoffRow.id`). */
  id: `hand:${string}`
  familyId: string
  familyName: string
  drawnAs: TakeoffDrawnAs
  /** "<family> example 1". */
  label: string
}

/**
 * What a person typed over a row's example values, by row id: measures by name (stored: mm², mm, a
 * count), field values by template id (null: typed empty, "(No value)").
 */
export type TemplateExampleTyped = ReadonlyMap<
  string,
  {
    measures?: Readonly<Record<string, number | null>>
    values?: Readonly<Record<string, TakeoffFieldValue | null>>
  }
>

/** The tab's families in the tree's order, nested ones after their parent. */
function familiesOf(group: TakeoffTemplateGroup): TakeoffTemplateFamily[] {
  const out: TakeoffTemplateFamily[] = []
  const walk = (list: readonly TakeoffTemplateFamily[]) => {
    for (const family of list) {
      out.push(family)
      walk(family.families)
    }
  }
  walk(group.families)
  return out
}

/** The example rows of `group`: one per family, drawn as the family draws (not set: an area). */
export function templateExampleSpecs(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
): TemplateExampleSpec[] {
  return familiesOf(group).map((family) => ({
    id: `hand:example-${family.id}`,
    familyId: family.id,
    familyName: family.name,
    drawnAs: inheritedField(template, family.id, 'drawnAs').value ?? 'area',
    label: `${family.name} example 1`,
  }))
}

/** The measure name a row of `drawnAs` gives (Area, Length, Count). */
export const exampleMeasureName = (drawnAs: TakeoffDrawnAs) => MAIN[drawnAs].name

/** What the evaluator is asked for each row: its measure and the values typed over its defaults. */
export function templateExampleAsks(
  specs: readonly TemplateExampleSpec[],
  typed: TemplateExampleTyped,
): TemplateExampleAsk[] {
  return specs.map((spec) => {
    const own = typed.get(spec.id)
    const main = MAIN[spec.drawnAs]
    return {
      familyId: spec.familyId,
      drawnAs: spec.drawnAs,
      measures: { [main.name]: main.value, ...own?.measures },
      values: { ...own?.values },
    }
  })
}

/** U1: whether a field with `usedBy` reaches one of the tab's families or the tab itself. */
const reachesTab = (usedBy: readonly string[] | undefined, ids: ReadonlySet<string>): boolean =>
  !usedBy?.length || usedBy.some((id) => ids.has(id))

/** The work item of a template field in the port's shape, Priced by in the book's words (WE7). */
function setupWorkItem(
  field: TakeoffTemplateField,
  template: TakeoffTemplate,
  bookId: string,
  names: TakeoffPricedByNames | undefined,
  fieldNames: ReadonlyMap<string, string>,
): NonNullable<TakeoffSetupField['workItem']> {
  const item = field.workItem ?? {}
  const priced = item.pricedBy
    ? withPricedByNames(templatePricedBy(item.pricedBy), names, fieldNames)
    : undefined
  const under = item.costUnder
  const choices = under
    ? ((template.fields ?? []).find((entry) => entry.id === under.field)?.choices ?? [])
    : []
  return {
    ...(priced ? { pricedBy: { ...priced, bookId } } : {}),
    ...(item.splitLinesBy?.length ? { splitLinesBy: item.splitLinesBy } : {}),
    ...(under
      ? {
          costUnder: {
            field: under.field,
            hosts: under.hosts,
            choiceIds: Object.fromEntries(choices.map((choice) => [choice.name, choice.id])),
          },
        }
      : {}),
  }
}

/** A table's axes by name, by its record id, for a work item's header ("▦ by Mix"). */
export function exampleWorkItemTables(
  names: TakeoffPricedByNames,
  fieldNames: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const [id, table] of Object.entries(names.tables)) {
    const by = tableAxes(table.fields, fieldNames)
    if (by) out.set(id, by)
  }
  return out
}

/** The tab's setup as the grid reads it: its families' conditions and the fields reaching them. */
export function templateExampleSetup(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  specs: readonly TemplateExampleSpec[],
  book: { bookId: string; names?: TakeoffPricedByNames },
): TakeoffElementSetup {
  const families = familiesOf(group)
  const ids = new Set([group.id, ...families.map((family) => family.id)])
  const hidden = groupHiddenFields(group)
  const fieldNames = new Map((template.fields ?? []).map((field) => [field.id, field.name]))
  const fields: TakeoffSetupField[] = (template.fields ?? [])
    // A Rows field's rows are an object's (OP14): an example row holds none.
    .filter((field) => field.kind !== 'rows' && reachesTab(field.usedBy, ids))
    .map((field) => ({
      key: field.id,
      name: field.name,
      kind: field.kind,
      ids: [field.id],
      templateId: field.id,
      ...(field.unit ? { unit: field.unit } : {}),
      ...(field.quantity ? { quantity: field.quantity } : {}),
      ...(field.kind === 'choice'
        ? {
            choices: (field.choices ?? [])
              .filter((choice) => reachesTab(choice.usedBy, ids))
              .map((choice) => choice.name),
          }
        : {}),
      ...(field.several ? { several: field.several } : {}),
      ...(field.splitRows ? { splitRows: true as const } : {}),
      ...(field.required ? { required: true as const } : {}),
      ...(field.drawingReads ? { drawingReads: true as const } : {}),
      ...(field.readOnly ? { readOnly: true as const } : {}),
      ...(hidden.has(field.id) ? { hidden: true as const } : {}),
      ...(field.kind === 'number' && field.workItem
        ? { workItem: setupWorkItem(field, template, book.bookId, book.names, fieldNames) }
        : {}),
    }))
  return {
    families: families.map((family) => ({ id: family.id, name: family.name, depth: 0 })),
    sets: [],
    inputs: [],
    fields,
    conditions: specs.map((spec) => ({
      scope: EXAMPLE_SCOPE,
      id: conditionIdOf(spec),
      name: spec.familyName,
      kind: spec.drawnAs,
      priced: false,
      family: { id: spec.familyId, name: spec.familyName },
    })),
  }
}

const conditionIdOf = (spec: TemplateExampleSpec) => `example:${spec.familyId}`

/**
 * The example rows as the grid reads them: each row's measure, its fields (typed over its family's
 * defaults, the override dot on a typed one), and its formula fields and work items as the
 * evaluator answered (`answers`, one per spec; null: not worked out, so they read blank).
 */
export function templateExampleRows(
  specs: readonly TemplateExampleSpec[],
  setup: TakeoffElementSetup,
  typed: TemplateExampleTyped,
  answers: readonly TemplateExampleAnswer[] | null,
  template: TakeoffTemplate,
  /** The tab: given, a field that does not reach a row's family reads empty there (U5). */
  group?: TakeoffTemplateGroup,
): TakeoffRow[] {
  const usedByOf = new Map(fieldsOf(template).map((field) => [field.id, field.usedBy]))
  const formulaOf = new Map(
    (template.fields ?? []).flatMap((field) =>
      field.default?.kind === 'formula' ? [[field.id, field.default.text] as const] : [],
    ),
  )
  return specs.map((spec, at) => {
    const own = typed.get(spec.id)
    const answer = answers?.[at]
    const main = MAIN[spec.drawnAs]
    const measures: Record<string, TakeoffRow['measures'][string]> = {}
    const typedMain = own?.measures?.[main.name]
    measures[main.name] = {
      value: typedMain === undefined ? main.value : typedMain,
      origin: 'row',
    }
    for (const [name, value] of Object.entries(own?.measures ?? {}))
      if (name !== main.name) measures[name] = { value, origin: 'row' }
    for (const [name, value] of Object.entries(answer?.formulasByName ?? {}))
      measures[name] ??= { value, origin: 'condition' }
    const fields: Record<string, TakeoffRowField> = {}
    for (const field of setup.fields ?? []) {
      const id = field.templateId
      if (!id) continue
      const formula = answer?.formulas[id]
      // A formula field's value, a work item's among them, is a measure of its name (as the port
      // gives it), which a work item's column reads.
      if (formula !== undefined) {
        measures[field.name] = { value: formula, origin: 'condition' }
        if (field.workItem) continue
      }
      const typedValue = own?.values?.[id]
      if (
        group &&
        typedValue === undefined &&
        formula === undefined &&
        !exampleFieldReaches(template, group, spec.familyId, usedByOf.get(id))
      ) {
        fields[id] = {
          fieldId: id,
          templateId: id,
          name: field.name,
          kind: field.kind,
          value: null,
          origin: null,
          notUsed: true,
        }
        continue
      }
      const hand = typedValue !== undefined
      const value =
        typedValue !== undefined
          ? typedValue
          : formula !== undefined
            ? formula
            : (answer?.defaults[id] ?? null)
      const text = formulaOf.get(id)
      fields[id] = {
        fieldId: id,
        templateId: id,
        name: field.name,
        kind: field.kind,
        value,
        origin: hand ? 'hand' : value === null ? null : 'family',
        ...(hand && (answer?.defaults[id] !== undefined || formula !== undefined)
          ? {
              below: {
                value: formula !== undefined ? formula : (answer?.defaults[id] ?? null),
                origin: 'family' as const,
              },
            }
          : {}),
        ...(text && !hand ? { formula: text } : {}),
      }
    }
    return {
      id: spec.id,
      projectId: '',
      source: { kind: 'hand', handRowId: spec.id.slice('hand:'.length), scope: EXAMPLE_SCOPE },
      label: spec.label,
      condition: { id: conditionIdOf(spec), name: spec.familyName, kind: spec.drawnAs },
      family: { id: spec.familyId, name: spec.familyName },
      status: 'hand',
      priced: false,
      categories: {},
      measures,
      inputs: {},
      fields,
    }
  })
}

const foldName = (name: string) => name.trim().toLowerCase()

/** A field's name as a column header may read it: whole, and without a trailing "(…)". */
const headerNames = (name: string) => {
  const bare = name.replace(/ \([^)]*\)$/, '')
  return bare === name ? [name] : [name, bare]
}

/**
 * What the tab's work items read (WE41's first view): the template fields read by a work item's
 * formula (its own and each family's), directly or through a calculated field's, or a lookup table
 * of a work item sits on (its axes); and the drawing measures those formulas read, by name. A tag
 * read (`Field: Choice`) reads its field.
 */
export function templateWorkItemReads(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  names: TakeoffPricedByNames | undefined,
  /** Only these work items (by field id); absent: every work item of the tab. */
  only?: ReadonlySet<string>,
): { fieldIds: Set<string>; measures: string[] } {
  const fields = fieldsOf(template)
  const byName = new Map(fields.map((field) => [foldName(field.name), field]))
  const measureNames = new Map(FORMULA_MEASURES.map((name) => [foldName(name), name]))
  const fieldIds = new Set<string>()
  const measures: string[] = []
  const formulasOf = (field: TakeoffTemplateField) => {
    const place = workItemFormulaPlace(template, group, field)
    const own = field.default?.kind === 'formula' ? [field.default.text] : []
    return [...own, ...place.families.map((entry) => entry.text)]
  }
  const visited = new Set<string>()
  const queue: string[] = []
  const items = tabWorkItems(template, group, true).filter((item) => !only || only.has(item.id))
  for (const item of items) {
    visited.add(item.id)
    queue.push(...formulasOf(item))
    const priced = item.workItem?.pricedBy
    if (priced?.kind === 'table')
      for (const id of names?.tables[priced.table.id]?.fields ?? []) fieldIds.add(id)
  }
  while (queue.length) {
    const parsed = parseFormula(queue.shift()!, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) continue
    for (const name of formulaDependencies(parsed.ast)) {
      const field =
        byName.get(foldName(name)) ??
        (name.includes(':') ? byName.get(foldName(name.slice(0, name.indexOf(':')))) : undefined)
      if (!field) {
        const measure = measureNames.get(foldName(name))
        if (measure && !measures.includes(measure)) measures.push(measure)
        continue
      }
      if (field.workItem) continue
      fieldIds.add(field.id)
      // A calculated field's own reads count as the work item's.
      if (field.default?.kind === 'formula' && !visited.has(field.id)) {
        visited.add(field.id)
        queue.push(...formulasOf(field))
      }
    }
  }
  return { fieldIds, measures }
}

/**
 * The template grid's first view (WE41), as the workbook's saved column layout (`order`, `hidden`)
 * expresses it, under the book group's own: in the Taken off band the drawing measures first, then the
 * sizes and numbers the tab's work items read, then calculated fields and choices they read; a field
 * no work item reads (directly, through a calculated field, or as a table's axis), or one no example
 * row gives a value, waits in Columns.
 * A tab with no work item hides nothing. The project sheet is not fed this.
 */
export function templateExampleLayout(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  specs: readonly TemplateExampleSpec[],
  setup: TakeoffElementSetup,
  names: TakeoffPricedByNames | undefined,
  own: { order?: readonly string[]; hidden?: readonly string[] },
  /**
   * The example rows: given, a read field no row gives a value (nothing, 0 or an empty list) waits in
   * Columns too, as it says nothing on the rows until one is typed there.
   */
  rows?: readonly TakeoffRow[],
  /**
   * The work items whose column the first view shows (WE34's rule), by field id: only their reads
   * show; what a work item waiting in Columns reads waits with it. Absent: every work item's.
   */
  shownWorkItems?: ReadonlySet<string>,
): { order: string[]; hidden: string[] } {
  const reads = templateWorkItemReads(template, group, names, shownWorkItems)
  const says = (id: string) =>
    !rows ||
    rows.some((row) => {
      const value = row.fields?.[id]?.value
      return (
        value !== null &&
        value !== undefined &&
        value !== 0 &&
        value !== '' &&
        !(Array.isArray(value) && !value.length)
      )
    })
  const main = [...new Set(specs.map((spec) => MAIN[spec.drawnAs].name))]
  const measures = [...main, ...reads.measures.filter((name) => !main.includes(name))]
  const takenOff = (setup.fields ?? []).filter((field) => !field.workItem && field.templateId)
  const formulaIds = new Set(
    fieldsOf(template).flatMap((field) => (field.default?.kind === 'formula' ? [field.id] : [])),
  )
  const rank = (field: TakeoffSetupField) =>
    formulaIds.has(field.templateId!)
      ? 1
      : field.kind === 'length' || field.kind === 'number'
        ? 0
        : 2
  const read = takenOff
    .filter((field) => reads.fieldIds.has(field.templateId!))
    .map((field, at) => ({ field, at }))
    .sort((a, b) => rank(a.field) - rank(b.field) || a.at - b.at)
    .map(({ field }) => field)
  const items = tabWorkItems(template, group, true)
  const unread = items.length
    ? takenOff.filter((field) => !reads.fieldIds.has(field.templateId!) || !says(field.templateId!))
    : []
  return {
    order: [
      ...measures,
      ...read
        .filter((field) => says(field.templateId!))
        .flatMap((field) => headerNames(field.name)),
      ...(own.order ?? []),
    ],
    hidden: [...(own.hidden ?? []), ...unread.flatMap((field) => headerNames(field.name))],
  }
}

/**
 * U5 on an example row: whether field `fieldId` reaches the row's family (its Used by names the tab,
 * the family or one over it, or nothing). One that does not reads empty, as on a project's sheet.
 */
export function exampleFieldReaches(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  familyId: string,
  usedBy: readonly string[] | undefined,
): boolean {
  if (!usedBy?.length) return true
  const ids = new Set([group.id, ...familyChain(template, familyId).map((family) => family.id)])
  return usedBy.some((id) => ids.has(id))
}
