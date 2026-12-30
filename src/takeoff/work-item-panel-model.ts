/**
 * The work item panel's logic (mockups "Work items on the takeoff sheet", screen 1, and "the harder
 * cases", screens A and C). Pure: what the panel offers and says, and the `TemplateEdit` each
 * change makes; `work-item-panel.tsx` only renders it. The same panel sits in the project
 * workbook's Inspector and on the cost book's Takeoff template tab, so it reads the book's template
 * and nothing of a project but the example rows the workbook lends.
 */
import { formulaUnitDimension, parseFormula } from '../formula/formula'
import { checkWorkItemFormulaUnits, workItemUnit } from '../formula/work-item-units'
import {
  formulaReadKinds,
  measureOutsideDrawnAs,
  readsZeroMessage,
} from '../project-records/formula-read-kinds'
import { TAG_READ_HINT, tagReadNames, tagReadRef } from '../project-records/tag-reads'
import type { FormulaFieldProblem, FormulaToken } from '../ui/formula-field/formula-field-model'
import type { SearchMenuOption } from '../ui/components/search-menu'
import type { GridColumnChoice } from '../ui/grid/layout'
import {
  type BandLimitUnit,
  bandLimitsText,
  bandLimitUnit,
  bandOverText,
  bandUpToText,
} from './band-limits'
import { bookFormulaCheck, FIELD_FORMULA_SYNTAX } from './book-field-formula'
import type {
  TakeoffFieldDefault,
  TakeoffTemplateField,
  TakeoffTemplateFieldChoice,
  TakeoffWorkItem,
  TakeoffWorkItemHost,
} from './contract/fields'
import type {
  TakeoffTemplate,
  TakeoffTemplateFamily,
  TakeoffTemplateGroup,
  TakeoffTemplateId,
} from './contract/template'
import {
  editField,
  familyChain,
  fieldsOf,
  setFamilyFieldDefault,
  type TemplateBookRecord,
  type TemplateEdit,
} from './contract/template-edits'
import { FORMULA_MEASURES } from './formula-measures'
import {
  addWorkItem,
  groupWorkItemFields,
  setWorkItem,
  type TemplateBookTable,
} from './contract/work-item-edits'
import { workItemMenuOrder } from './work-item-columns'
import {
  costUnderEdit,
  itemRecords,
  itemTables,
  onObjects,
  WORK_ITEM_UNITS,
  workItemUnitPatch,
} from './work-item-setup'

// The pure setup rules live in `work-item-setup.ts`, free of any UI type, so the Estimator's agent
// tool shares them; the panel's importers keep reading them from here.
export {
  costUnderEdit,
  costUnderTabEdit,
  hostFields,
  itemRecords,
  itemTables,
  prefilledHosts,
  splitChoices,
  tabFields,
  WORK_ITEM_UNITS,
  type WorkItemUnit,
  workItemQuantityOf,
  workItemUnitPatch,
} from './work-item-setup'

const fold = (text: string) => text.trim().toLowerCase()

/** WE-1 bullet 9: every part of the panel, the button and the menu shows only with the preference on. */
export const workItemsShown = (preference: boolean): boolean => preference

// --- Units ----------------------------------------------------------------------------------------

/** The unit list with `current` kept when it is a code of the book's own. */
export function workItemUnitChoices(current: string | undefined): string[] {
  const codes = WORK_ITEM_UNITS.map((entry) => entry.code)
  const held = current?.trim()
  return held && !codes.some((code) => fold(code) === fold(held)) ? [held, ...codes] : codes
}

/**
 * The unit select's value for a held unit: the list's code when it is one, case aside (the starter
 * writes an item's unit, `cy`, where the list says `CY`), else the unit as held; '' for none.
 */
export function workItemUnitValue(current: string | undefined): string {
  const held = current?.trim() ?? ''
  return WORK_ITEM_UNITS.find((entry) => fold(entry.code) === fold(held))?.code ?? held
}

// --- What reaches the tab -------------------------------------------------------------------------

/** The tab's work items (WE21), none with the preference off. */
export const tabWorkItems = (
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  preference: boolean,
): TakeoffTemplateField[] => (preference ? groupWorkItemFields(template, group) : [])

// --- The formula box ------------------------------------------------------------------------------

/** WE28: the tag reads of the tab's choice fields on objects, `Field: Choice`, each 1 or 0. */
export const workItemTagNames = (fields: readonly TakeoffTemplateField[]): string[] =>
  tagReadNames(fields)

const TAGS = 'Tags'
const FIELDS = 'Fields'
const MEASURES = 'Measures'

/** Every family under `families` with its drawing kind, its own or the nearest over it. */
function familiesWithKind(
  families: readonly TakeoffTemplateFamily[],
  above?: string,
): { family: TakeoffTemplateFamily; kind: string | undefined }[] {
  return families.flatMap((family) => {
    const kind = family.drawnAs ?? above
    return [{ family, kind }, ...familiesWithKind(family.families, kind)]
  })
}

/**
 * The drawing measures tab `group`'s rows can read (mockup A's Measures): the book's built-in names
 * (`FORMULA_MEASURES`) but those no family of the tab can have, the ones of the tab's commonest
 * drawing kind first (an area tab: Area, Perimeter…), each by the name a formula must use.
 */
export function tabMeasures(group: TakeoffTemplateGroup): string[] {
  const kinds = familiesWithKind(group.families)
    .map((entry) => entry.kind)
    .filter((kind): kind is string => !!kind)
  if (!kinds.length) return [...FORMULA_MEASURES]
  const counts = new Map<string, number>()
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  const main = [...counts].sort((a, b) => b[1] - a[1])[0]![0]
  const distinct = [...counts.keys()]
  const readable = FORMULA_MEASURES.filter((name) =>
    distinct.some((kind) => !measureOutsideDrawnAs(name, kind)),
  )
  const ofMain = (name: string) => (measureOutsideDrawnAs(name, main) ? 1 : 0)
  return readable
    .map((name, index) => ({ name, index }))
    .sort((a, b) => ofMain(a.name) - ofMain(b.name) || a.index - b.index)
    .map(({ name }) => name)
}

/**
 * The formula box's names (mockup A, "Typing [ opens the names of this tab"): Tags (1 or 0), then
 * Measures (`measures`, the drawing measures the tab's rows can read: `tabMeasures`, with Repeat),
 * then the tab's Fields (no work item: a work item is what the estimate prices, not a size), then a
 * Rows field's totals under its name. `bookTokens` is `bookFormulaTokens(tabFields, fieldId)`; a
 * Tags group it may already hold is taken once. Measures come before Fields, where the mockup shows
 * them after: a starter tab has dozens of fields, which would bury the few measures.
 */
export function workItemFormulaTokens(
  fields: readonly TakeoffTemplateField[],
  bookTokens: readonly FormulaToken[],
  measures?: readonly string[],
): FormulaToken[] {
  const tags = workItemTagNames(fields)
  const taken = new Set(tags.map(fold))
  const tagTokens: FormulaToken[] = tags.map((name) => ({
    kind: 'field',
    id: `tag:${name}`,
    name,
    group: TAGS,
    sample: TAG_READ_HINT,
  }))
  const workItems = new Set(fields.filter((field) => field.workItem).map((field) => field.id))
  const known = new Set(FORMULA_MEASURES.map(fold))
  const offered = measures ? new Set(measures.map(fold)) : null
  const place = measures ? new Map(measures.map((name, index) => [fold(name), index])) : null
  const rest = bookTokens.filter(
    (token) =>
      token.group !== TAGS &&
      !taken.has(fold(token.name)) &&
      !(token.group === FIELDS && workItems.has(token.id)) &&
      // A drawing measure no row of the tab can have is left out of the list (it still reads 0).
      !(
        token.group === 'Built in' &&
        offered &&
        known.has(fold(token.name)) &&
        !offered.has(fold(token.name))
      ),
  )
  const regrouped = rest.map((token) =>
    token.group === 'Built in' ? { ...token, group: MEASURES } : token,
  )
  const order = (group: string) => (group === MEASURES ? 0 : group === FIELDS ? 1 : 2)
  const within = (token: FormulaToken) => place?.get(fold(token.name)) ?? Number.MAX_SAFE_INTEGER
  return [
    ...tagTokens,
    ...regrouped
      .map((token, index) => ({ token, index }))
      .sort(
        (a, b) =>
          order(a.token.group) - order(b.token.group) ||
          (a.token.group === MEASURES ? within(a.token) - within(b.token) : 0) ||
          a.index - b.index,
      )
      .map(({ token }) => token),
  ]
}

/**
 * The New state's hint, as mockup 1 words it ("Area, Perimeter, Thickness, Mix, Rebar density"): the
 * first two measures the tab's rows can read (`tabMeasures`), then its first sizes, numbers and
 * choices on objects (no work item, no calculated field).
 */
export function formulaHint(
  fields: readonly TakeoffTemplateField[],
  measures: readonly string[] = [],
): string {
  const sizes = fields
    .filter(
      (field) =>
        !field.workItem &&
        field.kind !== 'rows' &&
        field.kind !== 'boolean' &&
        field.default?.kind !== 'formula' &&
        onObjects(field),
    )
    .sort((a, b) => sizeOrder(a) - sizeOrder(b))
    .slice(0, 3)
    .map((field) => field.name)
  const names = [...measures.slice(0, 2), ...sizes]
  return names.length
    ? `Type [ to pick a field or measure of this tab: ${names.join(', ')}.`
    : 'Type [ to pick a field or measure of this tab.'
}

/** Sizes first, then other numbers, then choices: what a quantity per row most often reads. */
const sizeOrder = (field: TakeoffTemplateField) =>
  field.kind === 'length' ? 0 : field.kind === 'number' ? 1 : 2

/** A row the workbook lends the panel: its name, its value of the work item, its fields by book id. */
export interface WorkItemExampleRow {
  name: string
  /** The work item's cell as the grid shows it; null: none yet (a new work item). */
  quantity: string | null
  /** The row's values by book field id (a choice's name), null: no value. */
  values: Readonly<Record<string, string | null>>
  /** The row's top family, by name (`TakeoffRow.family`); absent: none known. */
  family?: string
}

/**
 * The row the panel's example reads (mockup A, "Level 2 deck: 246.9 CY"): the first with a value of
 * the work item, of the family whose formula shows when one does; null with none (a template).
 */
export function exampleRow(
  rows: readonly WorkItemExampleRow[],
  family: { name: string } | null,
): WorkItemExampleRow | null {
  const valued = rows.filter((row) => row.quantity !== null)
  if (!family) return valued[0] ?? null
  return valued.find((row) => row.family && fold(row.family) === fold(family.name)) ?? null
}

/** "Level 2 deck: 246.9 CY", the example row's value of the work item; null with none. */
export function exampleValue(row: WorkItemExampleRow | null, unit: string | undefined) {
  return row && row.quantity !== null ? `${row.name}: ${withUnit(row.quantity, unit)}` : null
}

/** `text` with `unit` after it, unless the grid's text says a unit already. */
function withUnit(text: string, unit: string | undefined) {
  if (!unit || /[a-z]/i.test(text)) return text
  return `${text} ${workItemUnitValue(unit) || unit}`
}

/**
 * The field `bookFormulaCheck` checks for a work item's formula: the one held, or for the New state
 * one made of the draft (a number field with a formula, carrying `workItem`, so `WE-1a`'s unit rule
 * reads it as a work item). `reach`: what it is checked for, the tab (the New state's work item is
 * used by its tab, as Add saves it) or the family whose formula shows, so a measure reads 0 only on
 * the drawing kinds that family has.
 */
export function checkedField(
  held: TakeoffTemplateField | undefined,
  draft: { name: string; unit: string },
  reach?: TakeoffTemplateId,
): TakeoffTemplateField {
  if (held) return reach ? { ...held, usedBy: [reach] } : held
  const { unit, quantity } = workItemUnitPatch(draft.unit)
  return {
    id: NEW_WORK_ITEM_ID,
    name: draft.name.trim() || 'New work item',
    kind: 'number',
    quantity,
    ...(unit ? { unit } : {}),
    readOnly: true,
    ...(reach ? { usedBy: [reach] } : {}),
    default: { kind: 'formula', text: '' },
    workItem: {},
  }
}

// --- Where the formula lives ---------------------------------------------------------------

/** A family of the tab that gives the work item a formula of its own (or one over it does). */
export interface WorkItemFormulaFamily {
  id: string
  name: string
  text: string
  /** The family holding it: this one, or the nearest over it. */
  holderId: string
  holderName: string
}

/**
 * Where the formula that prices a work item's rows lives, as the panel shows and edits it. The
 * starter (`withConcreteWorkItems`) writes each family's formula as the family's default of the
 * work item (`fieldDefaults`), the work item's own default `0`, so each family's rows read their
 * own; a work item made in the panel holds one formula of its own, which every family reads.
 */
export interface WorkItemFormulaPlace {
  text: string
  /** The family whose formula shows; null: the work item's own, read by every family. */
  family: { id: string; name: string } | null
  /** The family holding it (the shown one, or one over it); null: the work item's own default. */
  holderId: string | null
  /** The tab's families giving one, in the tree's order; empty: the work item's own formula. */
  families: readonly WorkItemFormulaFamily[]
  /** Which family it is, in words; null for the work item's own. */
  note: string | null
}

const formulaText = (held: TakeoffFieldDefault | undefined) =>
  held?.kind === 'formula' ? held.text : held?.kind === 'constant' ? String(held.value) : undefined

/**
 * The formula of work item `field` on tab `group`: the family `pick` names (by id, else by name: a
 * project row's family) when it gives one, else the first family of the tab that does, else the work
 * item's own.
 */
export function workItemFormulaPlace(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  field: TakeoffTemplateField,
  pick?: { id?: string | null; name?: string | null } | null,
): WorkItemFormulaPlace {
  const own = formulaText(field.default) ?? ''
  const families: WorkItemFormulaFamily[] = []
  for (const { family } of familiesWithKind(group.families)) {
    const chain = familyChain(template, family.id)
    const holder = [...chain].reverse().find((entry) => entry.fieldDefaults?.[field.id])
    const text = formulaText(holder?.fieldDefaults?.[field.id])
    if (holder && text !== undefined)
      families.push({
        id: family.id,
        name: family.name,
        text,
        holderId: holder.id,
        holderName: holder.name,
      })
  }
  if (!families.length) return { text: own, family: null, holderId: null, families, note: null }
  const shown =
    families.find((entry) => !!pick?.id && entry.id === pick.id) ??
    families.find((entry) => !!pick?.name && fold(entry.name) === fold(pick.name)) ??
    families[0]!
  const same = families.filter((entry) => entry.text.trim() === shown.text.trim())
  const others = same.filter((entry) => entry.id !== shown.id).map((entry) => entry.name)
  const held =
    shown.holderId === shown.id ? '' : ` It is held by ${shown.holderName}, the family over it.`
  const gives =
    families.length === 1
      ? `The formula of ${shown.name}, the one family of ${group.name} that gives this work item one.`
      : `The formula of ${shown.name}: each family of ${group.name} gives its own.${
          others.length
            ? ` ${listWords(others)} ${others.length === 1 ? 'gives' : 'give'} the same; an edit here changes the formula of ${shown.name} only.`
            : ''
        }`
  return {
    text: shown.text,
    family: { id: shown.id, name: shown.name },
    holderId: shown.holderId,
    families,
    note: `${gives}${held}`,
  }
}

const listWords = (names: readonly string[]) =>
  names.length <= 3
    ? names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`

/** An edit of the formula shown, written where it lives (`WorkItemFormulaPlace`). */
export function workItemFormulaEdit(
  fieldId: TakeoffTemplateId,
  place: Pick<WorkItemFormulaPlace, 'holderId'>,
  text: string,
): TemplateEdit {
  const value: TakeoffFieldDefault = { kind: 'formula', text }
  return place.holderId
    ? setFamilyFieldDefault(place.holderId, fieldId, value)
    : editField(fieldId, { default: value })
}

// --- The formula box's messages (mockup A) --------------------------------------------------------

/** A message under the formula box, in mockup A's tones. */
export interface WorkItemFormulaNote {
  /** `good`: green (units convert, a measure reads 0 where it does not apply); `error`: red. */
  tone: 'good' | 'warning' | 'error'
  text: string
}

/** The words `readsZeroMessage` starts with: a note, not a warning (mockup A, green). */
const READS_ZERO = readsZeroMessage('', []).split(':')[0]!

const isReadsZero = (problem: FormulaFieldProblem) => problem.message.startsWith(READS_ZERO)

/**
 * The formula box's check and messages for work item `field` (mockup A): `check` is
 * `bookFormulaCheck`'s but a measure reading 0 where it does not apply, which is no warning (no
 * triangle on `[Area]` on a tab with a few line rows) and shows as a note; `notes` gives every
 * message of the text at once, in the mockup's tones: the errors (a name the tab does not have, a
 * unit that does not give the work item's), the warnings, the notes, and for a formula that works
 * out, what units it gives and, where a row exists, its value (`example`, for the formula as saved).
 */
export function workItemFormulaChecks(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  offered: readonly TakeoffTemplateField[],
) {
  const base = bookFormulaCheck(template, field, offered)
  const check = (text: string) => base(text).filter((problem) => !isReadsZero(problem))
  const notes = (text: string, example: string | null): WorkItemFormulaNote[] => {
    if (!text.trim()) return []
    const problems = base(text)
    const out: WorkItemFormulaNote[] = []
    const seen = new Set<string>()
    const add = (tone: WorkItemFormulaNote['tone'], words: string) => {
      if (seen.has(words)) return
      seen.add(words)
      out.push({ tone, text: words })
    }
    for (const problem of problems) if (problem.level !== 'warning') add('error', problem.message)
    for (const problem of problems)
      if (problem.level === 'warning' && !isReadsZero(problem)) add('warning', problem.message)
    // A formula that works out: what it gives, a row's value, and where a measure reads 0.
    if (problems.some((problem) => problem.level !== 'warning')) return out
    const gives = workItemFormulaGives(template, field, text)
    const good = [gives, example].filter(Boolean).join(' ')
    if (good) add('good', good)
    for (const problem of problems) if (isReadsZero(problem)) add('good', problem.message)
    return out
  }
  return { check, notes }
}

/**
 * What units a work item's formula gives, as written (WE29; mockup A, "sf × in is a volume"): "Gives
 * a volume, in CY as written." Null where it cannot be told (a name with no unit, a parse error).
 */
export function workItemFormulaGives(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  text: string,
): string | null {
  const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
  if (!parsed.ok) return null
  const fields = fieldsOf(template)
  const byName = new Map(fields.map((entry) => [fold(entry.name), entry]))
  const kinds = formulaReadKinds<TakeoffTemplateField>(
    (name) => byName.get(fold(name)),
    (entry) => (entry.default?.kind === 'formula' ? entry.default.text : undefined),
    { workItem: true, isTagRead: (name) => !byName.has(fold(name)) && !!tagReadRef(fields, name) },
  )
  const target = { quantity: field.quantity, unit: field.unit }
  const units = checkWorkItemFormulaUnits(parsed.ast, kinds, target)
  if (!units.ok || units.unit === 'unknown') return null
  const { dimension } = formulaUnitDimension(units.unit, workItemUnit)
  if (Object.keys(dimension).some((name) => name.startsWith('unit:'))) return null
  const unit = workItemUnitValue(field.unit) || targetUnitOf(field.quantity)
  const what = dimensionWords(dimension)
  if (!Object.keys(dimension).length)
    return unit ? `Gives a plain number, read as ${unit}.` : 'Gives a plain number.'
  return unit ? `Gives ${what}, in ${unit} as written.` : `Gives ${what}.`
}

const targetUnitOf = (quantity: TakeoffTemplateField['quantity']) =>
  quantity === 'length'
    ? 'LF'
    : quantity === 'area'
      ? 'SF'
      : quantity === 'volume'
        ? 'CY'
        : quantity === 'count'
          ? 'EA'
          : ''

/** A dimension in words: a length, an area, a volume, a weight, a time, else a rate. */
function dimensionWords(dimension: Readonly<Record<string, number>>): string {
  const names = Object.keys(dimension)
  if (names.length === 1 && names[0] === 'length')
    return (
      ({ 1: 'a length', 2: 'an area', 3: 'a volume' } as Record<number, string>)[
        dimension.length!
      ] ?? 'a rate'
    )
  if (names.length === 1 && dimension[names[0]!] === 1) {
    if (names[0] === 'mass') return 'a weight'
    if (names[0] === 'time') return 'a time'
    if (names[0] === 'count') return 'a count'
  }
  return 'a rate'
}

/** The id the New state's checks use; the work item gets a fresh id on Add. */
export const NEW_WORK_ITEM_ID = '__new-work-item'

// --- The New state --------------------------------------------------------------------------------

/** The New state's draft (mockup 1, "New work item"). */
export interface WorkItemDraft {
  name: string
  unit: string
  formula: string
  pricedBy: PricedByMode
  /** One item, by record id; empty: not priced yet. */
  itemId: string
  /** A table, by id; empty: none picked. */
  tableId: string
}

export const newWorkItemDraft = (): WorkItemDraft => ({
  name: '',
  unit: 'SF',
  formula: '',
  pricedBy: 'item',
  itemId: '',
  tableId: '',
})

/** Why Add cannot run yet, or null. */
export function addRefusal(draft: WorkItemDraft): string | null {
  if (!draft.name.trim()) return 'Name the work item.'
  if (!draft.formula.trim()) return 'Give it a quantity per row.'
  return null
}

/**
 * Add: `addWorkItem` on tab `groupId` with the draft, priced by its item (or table) when one is
 * picked, else not priced yet.
 */
export function addEdit(
  groupId: TakeoffTemplateId,
  id: TakeoffTemplateId,
  draft: WorkItemDraft,
  records: readonly TemplateBookRecord[],
  tables: readonly TemplateBookTable[] = [],
): TemplateEdit {
  const { unit, quantity } = workItemUnitPatch(draft.unit)
  const item = itemRecords(records).find((record) => record.id === draft.itemId)
  const table = itemTables(tables).find((entry) => entry.id === draft.tableId)
  const workItem: TakeoffWorkItem =
    draft.pricedBy === 'table'
      ? table
        ? { pricedBy: { kind: 'table', table: { id: table.id, name: table.name } } }
        : {}
      : item
        ? { pricedBy: { kind: 'item', item: { id: item.id, name: item.code } } }
        : {}
  return addWorkItem(groupId, id, {
    name: draft.name,
    ...(unit ? { unit } : {}),
    quantity,
    formula: draft.formula,
    workItem,
  })
}

// --- Priced by ------------------------------------------------------------------------------------

export type PricedByMode = 'item' | 'table'

/** The book's items as the cost book picker lists them (`CostBookPickerRecord`'s shape). */
export function itemPickerRecords(records: readonly TemplateBookRecord[], source: string) {
  return itemRecords(records).map((record) => ({
    value: record.id,
    source,
    kind: 'item' as const,
    code: record.code,
    name: record.label.startsWith(record.code)
      ? record.label.slice(record.code.length).trim() || record.code
      : record.label,
  }))
}

export const ITEM_HINT =
  'Can be left empty: the estimate then shows the line unpriced, and the estimator picks an item there.'
export const ONE_ITEM_HINT =
  'Every row of this work item is priced by this item, so the estimate gets one line.'
export const TABLE_HINT =
  'Rows that land on different items become separate estimate lines. Used for the few cases where the item depends on the row.'

/** The Priced by switch's position: the item's kind, else what the person picked. */
export const pricedByMode = (item: TakeoffWorkItem, picked: PricedByMode | null): PricedByMode =>
  picked ?? item.pricedBy?.kind ?? 'item'

/** What the One item picker shows: the item chosen, or the broken link's last name (WE9). */
export function pricedItem(
  item: TakeoffWorkItem,
  records: readonly TemplateBookRecord[],
): { value: string; missing?: { label: string } } {
  if (item.pricedBy?.kind !== 'item') return { value: '' }
  const ref = item.pricedBy.item
  const found = itemRecords(records).some((record) => record.id === ref.id)
  return found ? { value: ref.id } : { value: ref.id, missing: { label: `Gone: ${ref.name}` } }
}

/** The edit of an item picked (or none, '': not priced). */
export function pricedByItemEdit(
  id: TakeoffTemplateId,
  itemId: string,
  records: readonly TemplateBookRecord[],
): TemplateEdit {
  const record = itemRecords(records).find((entry) => entry.id === itemId)
  return setWorkItem(id, {
    pricedBy: record ? { kind: 'item', item: { id: record.id, name: record.code } } : null,
  })
}

export function pricedByTableEdit(
  id: TakeoffTemplateId,
  tableId: string,
  tables: readonly TemplateBookTable[],
): TemplateEdit {
  const table = itemTables(tables).find((entry) => entry.id === tableId)
  return setWorkItem(id, {
    pricedBy: table ? { kind: 'table', table: { id: table.id, name: table.name } } : null,
  })
}

/** A table's axis as the panel shows it (mockup A, Down and Across). */
export interface TableAxisView {
  /** The book field's name; a field the template lacks reads so. */
  name: string
  /** `choice`: one line per choice; `bands`: a number cut into bands; `tags`: one line per tag. */
  kind: 'choice' | 'bands' | 'tags'
  /** `bands`: "Limits: 14 ft". */
  limits?: string
  /** The line keys (a choice's code, a band's code) with their labels. */
  keys: readonly { key: string; label: string }[]
  /** The template has no such field. */
  missing?: true
}

/** A cell of the mini table: an item's code, "No item" (a cell of nothing), or no cell at all. */
export interface TableCellView {
  text: string
  state: 'item' | 'nothing' | 'none' | 'gone'
  /** The keys the cell is saved under (a choice's code, a band's), `col` with an Across. */
  row: string
  col?: string
  /** The cell saved under exactly these keys: an item id, null for nothing; absent: none. */
  ref?: string | null
  /** No cell of its own, answered by an every-band cell (MC16). */
  covered?: true
}

export interface TableView {
  down: TableAxisView
  across: TableAxisView | null
  /** One line per down key, one cell per across key (one when there is no Across). */
  rows: readonly { key: string; label: string; cells: readonly TableCellView[] }[]
  /** WE35's warnings: a choice the field has and the table lacks. */
  warnings: readonly string[]
  /** WE28: a tags axis, priced once for each tag a row holds. */
  tagsHint: string | null
}

const BAND_OVER = 'over'
const EVERY = '*'

/**
 * A band axis's keys, as a cell names them: each limit as written, then `over` (MC14); their labels
 * in the axis's unit (`band-limits.ts`: "Up to 14 ft", "Over 14 ft").
 */
function bandKeys(limits: readonly number[], unit: BandLimitUnit) {
  return [
    ...limits.map((limit) => ({ key: String(limit), label: bandUpToText(limit, unit) })),
    ...(limits.length ? [{ key: BAND_OVER, label: bandOverText(limits.at(-1)!, unit) }] : []),
  ]
}

/** The cells table's label column and each item column, in CSS pixels (WE43). */
export const TABLE_LABEL_COLUMN_PX = 112
export const TABLE_ITEM_COLUMN_PX = 144

/**
 * The CSS width of a table's cells in the side panel (WE43): the panel's width, or wider when its
 * `columns` item columns do not fit at a readable width, so the table scrolls sideways instead of
 * squeezing each cell to a glyph.
 */
export function tableCellsWidth(columns: number): string {
  return `max(100%, ${TABLE_LABEL_COLUMN_PX + Math.max(1, columns) * TABLE_ITEM_COLUMN_PX}px)`
}

/** A choice as a table's cell names it: its code, else its name (F49). */
const choiceKey = (choice: TakeoffTemplateFieldChoice) => choice.code ?? choice.name

/**
 * The unit a band axis of `table` reads its limits in (MC14): the assemblies' unit of its field as
 * the book lends it (`rowUnit`, `colUnit`), else the field's, else the stored number in the
 * template's unit system.
 */
export function tableBandUnit(
  template: TakeoffTemplate,
  table: Pick<TemplateBookTable, 'rowField' | 'colField' | 'rowUnit' | 'colUnit'>,
  axis: 'row' | 'col',
): BandLimitUnit {
  const fieldId = axis === 'row' ? table.rowField : table.colField
  const field = fieldsOf(template).find((entry) => entry.id === fieldId)
  return bandLimitUnit(
    field,
    axis === 'row' ? table.rowUnit : table.colUnit,
    template.summary?.unitSystem ?? 'imperial',
  )
}

function axisOf(
  template: TakeoffTemplate,
  fieldId: string,
  bands: readonly number[] | undefined,
  unit: BandLimitUnit,
): TableAxisView {
  const field = fieldsOf(template).find((entry) => entry.id === fieldId)
  if (!field)
    return { name: 'A field this template does not have', kind: 'choice', keys: [], missing: true }
  if (bands) {
    return {
      name: field.name,
      kind: 'bands',
      limits: bandLimitsText(bands, unit),
      keys: bandKeys(bands, unit),
    }
  }
  return {
    name: field.name,
    kind: field.several === 'tags' ? 'tags' : 'choice',
    keys: (field.choices ?? []).map((choice) => ({ key: choiceKey(choice), label: choice.name })),
  }
}

/**
 * WE7: each lookup table's axes by name ("Mix", "Shape × Height"), by table id, for a table-priced
 * work item's header ("▦ by Mix", `workItemPricedBy`): `WorkbookGridInput`'s `workItemTables`. A
 * table naming a field the template does not have is left out (its header then names the table).
 */
export function workItemTableAxes(
  template: TakeoffTemplate,
  tables: readonly TemplateBookTable[],
): Map<string, string> {
  const names = new Map(fieldsOf(template).map((field) => [field.id, field.name]))
  const out = new Map<string, string>()
  for (const table of tables) {
    const axes = [table.rowField, ...(table.colField ? [table.colField] : [])].map((id) =>
      names.get(id),
    )
    if (axes.every((name): name is string => !!name)) out.set(table.id, axes.join(' × '))
  }
  return out
}

/** A cell matches a key exactly, or covers every band (`*`, MC16). */
const matches = (held: string | undefined, key: string | undefined) =>
  held === key || held === EVERY

/**
 * Table `table` as the panel shows it: its axes from the template's fields, the cells as item codes
 * (`records`), "No item" for a cell of nothing, and a warning for each line the table has no cell
 * for: such a row is priced by nothing and raises WE35's Issue in the estimate.
 */
export function tableView(
  template: TakeoffTemplate,
  table: TemplateBookTable,
  records: readonly TemplateBookRecord[],
): TableView {
  const down = axisOf(
    template,
    table.rowField,
    table.rowBands,
    tableBandUnit(template, table, 'row'),
  )
  const across = table.colField
    ? axisOf(template, table.colField, table.colBands, tableBandUnit(template, table, 'col'))
    : null
  const codes = new Map(itemRecords(records).map((record) => [record.id, record.code]))
  const columns: readonly ({ key: string; label: string } | null)[] = across ? across.keys : [null]
  const warnings: string[] = []
  const rows = down.keys.map(({ key, label }) => ({
    key,
    label,
    cells: columns.map((column): TableCellView => {
      const at = { row: key, ...(column ? { col: column.key } : {}) }
      const own = table.cells.find(
        (entry) =>
          entry.row === key && (column ? entry.col === column.key : entry.col === undefined),
      )
      const cell =
        own ??
        table.cells.find(
          (entry) =>
            matches(entry.row, key) && (column ? matches(entry.col, column.key) : !entry.col),
        )
      const held = {
        ...at,
        ...(own ? { ref: own.ref } : {}),
        ...(cell && !own ? { covered: true as const } : {}),
      }
      if (!cell) {
        const where = column ? `${label} ${cellWords(column.label, across!)}` : label
        warnings.push(
          `${where} has no item: such a row is priced by nothing and raises an Issue in the estimate.`,
        )
        return { text: 'No item', state: 'none', ...held }
      }
      if (cell.ref === null) return { text: 'No item', state: 'nothing', ...held }
      const code = codes.get(cell.ref)
      return code
        ? { text: code, state: 'item', ...held }
        : { text: 'Missing item', state: 'gone', ...held }
    }),
  }))
  const tags = down.kind === 'tags' || across?.kind === 'tags'
  return {
    down,
    across,
    rows,
    warnings,
    tagsHint: tags
      ? 'On a tags field a row is priced once for each tag it holds: a row tagged with two of them gives its quantity on each of the two items. A row with no tag gives nothing.'
      : null,
  }
}

/** How an Across label reads after a Down one: "Wallumn over 14 ft", "Round × 4000 psi". */
const cellWords = (label: string, axis: TableAxisView) =>
  axis.kind === 'bands' ? label.charAt(0).toLowerCase() + label.slice(1) : `× ${label}`

// --- Split lines by -------------------------------------------------------------------------------

/** The Split lines by picker's line: the names chosen, or Nothing. */
export function splitSummary(
  item: TakeoffWorkItem,
  choices: readonly { id: string; name: string }[],
): string {
  const names = (item.splitLinesBy ?? []).map(
    (id) => choices.find((choice) => choice.id === id)?.name ?? 'A field that is gone',
  )
  return names.length ? names.join(', ') : 'Nothing'
}

/** One field toggled in Split lines by (the list's order kept, an empty list clearing it). */
export function splitToggleEdit(
  id: TakeoffTemplateId,
  item: TakeoffWorkItem,
  fieldId: string,
): TemplateEdit {
  const held = item.splitLinesBy ?? []
  const next = held.includes(fieldId)
    ? held.filter((entry) => entry !== fieldId)
    : [...held, fieldId]
  return setWorkItem(id, { splitLinesBy: next.length ? next : null })
}

export const SPLIT_HINT = 'Optional: a field such as Level gives one estimate line per level.'

// --- Cost under -----------------------------------------------------------------------------------

/**
 * The Cost under radio as the panel shows it (WE30, mockup A). `under`: the work item's saved Cost
 * under; `picked`: What the row is built on chosen in the panel with nothing saved yet (`fieldId`
 * the field chosen in Read from, null: none chosen). The host field is the one saved or chosen, never
 * a guess: a work item with no Cost under names no field until the person chooses one.
 */
export interface CostUnderView {
  /** The radio on What the row is built on. */
  builtOn: boolean
  /** The host field read: saved or chosen; null: none yet (the Read from select starts empty). */
  field: TakeoffTemplateField | null
  /** The two options' descriptions. */
  words: { tab: string; builtOn: string }
}

export function costUnderView(
  tabName: string,
  hosts: readonly TakeoffTemplateField[],
  under: TakeoffWorkItemHost | undefined,
  picked: { fieldId: string | null } | null,
): CostUnderView {
  const tab = `${tabName}. What nearly every work item uses.`
  const rule = `a row on a host puts this cost under the host's tab. A row with no host stays under ${tabName}.`
  const fieldId = under?.field ?? picked?.fieldId ?? null
  const field = (fieldId && hosts.find((entry) => entry.id === fieldId)) || null
  const builtOn = !!under || !!picked
  const said = !hosts.length
    ? 'This tab has no choice field to read a host from.'
    : field
      ? `The row's ${field.name}: ${rule}`
      : under
        ? `The field it read the host from is no longer on this tab: choose another. Then ${rule}`
        : builtOn
          ? `Choose the field of the row that names its host: ${rule}`
          : `A field of the row names its host, which you choose: ${rule}`
  return { builtOn, field, words: { tab, builtOn: said } }
}

/** One choice's host changed ('': it stays under the row's own tab). */
export function hostChoiceEdit(
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  under: TakeoffWorkItemHost,
  choiceId: TakeoffTemplateId,
  groupId: string,
): TemplateEdit | { refusal: string } {
  const { [choiceId]: _old, ...rest } = under.hosts
  const hosts = groupId ? { ...rest, [choiceId]: groupId } : rest
  if (!Object.keys(hosts).length) return setWorkItem(id, { costUnder: null })
  return costUnderEdit(template, id, under.field, hosts)
}

/** Each choice of the host field with the tab it puts the cost under ('': this tab). */
export function hostLines(
  template: TakeoffTemplate,
  under: TakeoffWorkItemHost,
): { choiceId: string; name: string; groupId: string }[] {
  const field = fieldsOf(template).find((entry) => entry.id === under.field)
  return (field?.choices ?? []).map((choice) => ({
    choiceId: choice.id,
    name: choice.name,
    groupId: under.hosts[choice.id] ?? '',
  }))
}

/** The example table of mockup A from the first rows: the row, its Built on, the tab it costs under. */
export function costUnderExample(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  under: TakeoffWorkItemHost,
  rows: readonly WorkItemExampleRow[],
  unit: string | undefined,
): { row: string; builtOn: string | null; costUnder: string }[] {
  const field = fieldsOf(template).find((entry) => entry.id === under.field)
  const names = new Map(template.groups.map((entry) => [entry.id, entry.name]))
  return rows.slice(0, 3).map((row) => {
    const value = row.values[under.field] ?? null
    const choice = value
      ? field?.choices?.find((entry) => fold(entry.name) === fold(value))
      : undefined
    const host = choice ? under.hosts[choice.id] : undefined
    return {
      row: row.quantity === null ? row.name : `${row.name}, ${withUnit(row.quantity, unit)}`,
      builtOn: value,
      costUnder: (host && names.get(host)) || group.name,
    }
  })
}

// --- The Columns menu (WE34) ----------------------------------------------------------------------

/** A work item column as the menu reads it: its grid column, name and total on this tab. */
export interface WorkItemMenuColumn {
  columnId: string
  name: string
  total: number
  /** The total as the grid shows it, with its unit ("740.7 CY"). */
  totalText?: string
}

export interface WorkItemsMenu {
  options: SearchMenuOption[]
  /** Work item columns not shown: "+N more". */
  hidden: number
  shown: number
  total: number
}

/**
 * The Columns menu with WE34's sections (mockup C): the tab's other columns, then "Work items · S
 * of T shown" (those with a quantity, in the list's order, by `workItemMenuOrder`), then "No
 * quantity on any row · N". With no work item column it is the plain list.
 */
export function workItemsColumnsMenu(
  choices: readonly GridColumnChoice[],
  workItems: readonly WorkItemMenuColumn[],
): WorkItemsMenu {
  const byColumn = new Map(workItems.map((item) => [item.columnId, item]))
  const visible = new Map(choices.map((choice) => [choice.id, choice.visible]))
  const items = workItems.filter((item) => visible.has(item.columnId))
  const shown = items.filter((item) => visible.get(item.columnId)).length
  const plain = choices
    .filter((choice) => !byColumn.has(choice.id))
    .map(
      (choice): SearchMenuOption => ({
        id: choice.id,
        name: choice.header,
        checked: choice.visible,
      }),
    )
  if (!items.length) return { options: plain, hidden: 0, shown: 0, total: 0 }
  const { withQuantity, none } = workItemMenuOrder(items)
  const heading = `Work items · ${shown} of ${items.length} shown`
  const option = (item: WorkItemMenuColumn, group: string): SearchMenuOption => ({
    id: item.columnId,
    name: item.totalText ? `${item.name} · ${item.totalText}` : item.name,
    checked: !!visible.get(item.columnId),
    group,
  })
  return {
    options: [
      ...plain,
      ...withQuantity.map((item) => option(item, heading)),
      ...none.map((item) => option(item, `No quantity on any row · ${none.length}`)),
    ],
    hidden: items.length - shown,
    shown,
    total: items.length,
  }
}

// --- The workbook's side ------------------------------------------------------------------------

/**
 * The grid column of each work item, by its book field id: a column whose field copies it (a field
 * column today, `WE-1b`'s `workItem` column once it lands; both carry the field's `templateId`).
 */
export function workItemColumnIds(
  specs: ReadonlyMap<string, unknown>,
  workItemIds: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const [columnId, spec] of specs) {
    const templateId = (spec as { field?: { templateId?: unknown } }).field?.templateId
    if (typeof templateId === 'string' && workItemIds.has(templateId) && !out.has(templateId))
      out.set(templateId, columnId)
  }
  return out
}

/** A cell's value as the examples read it: a choice's name, several joined, else null. */
function valueText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() ? value : null
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    const names = value.filter((entry): entry is string => typeof entry === 'string' && !!entry)
    return names.length ? names.join(', ') : null
  }
  return null
}

/** The tab's first rows for the panel (`WorkItemExampleRow`), their fields by book field id. */
export function workItemExampleRows(
  rows: readonly {
    label: string
    family?: { name: string }
    fields?: Readonly<Record<string, { templateId?: string; value: unknown }>>
  }[],
  quantityOf: (index: number) => string | null,
  max = 3,
): WorkItemExampleRow[] {
  return rows.slice(0, max).map((row, index) => ({
    name: row.label,
    quantity: quantityOf(index),
    ...(row.family?.name ? { family: row.family.name } : {}),
    values: Object.fromEntries(
      Object.values(row.fields ?? {}).flatMap((cell) =>
        cell.templateId ? [[cell.templateId, valueText(cell.value)]] : [],
      ),
    ),
  }))
}
