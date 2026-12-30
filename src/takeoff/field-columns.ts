/**
 * The workbook's takeoff fields (stream J): pure. What the quantity port says of a project's field
 * list and of each part's values, turned into a tab's field columns, its rows' field cells and the
 * fields its rows split by.
 *
 * - **Columns** (F20). A tab shows a column for every field its families use (Used by, U1: empty is
 *   every family), in the field list's order, merged across scopes by the book field they copy, else
 *   by name. A tab hides what its book's group hides (`TakeoffTemplateGroup.hiddenFields`, by
 *   template field id) and what its project family hides (`PdfTakeoffFolder.hiddenFields`, by field
 *   id). A new field needs no setup.
 * - **Rows split** (F21) by every choice field whose `splitRows` switch is on and that reaches the
 *   condition's family. Number fields never split: a wall at 3 m and 6 m is one row with parts, and
 *   its cell reads Mixed (`TakeoffRowField.parts`).
 * - **Cells** show the value with its origin (F5); a value by hand or on the items wears the
 *   override dot, and clearing the cell is Reset, one level down. Repeat (F18) reads ×N.
 *
 * - **Sources** (F26 to F29, F32). A cell's source mark (`fieldCellSource`), its chain as the shared
 *   card reads it (`fieldChainView`), and read-only fields (F23): `TakeoffWorkbookRowField.readOnly`
 *   holds the reason, the field's `readOnly` on the port's list says which.
 *
 * An older port gives no field list and no part fields: it reads as a project with no fields.
 */
import { takeoffListText } from './contract/fields'
import { ROWS_QTY_NAME, rowsTotalName } from '../project-records/rows-names'
import type {
  AgentMarkupPart,
  AgentPartField,
  AgentTakeoffConditionInfo,
  AgentTakeoffConditions,
  AgentTakeoffField,
  AgentTakeoffFolderInfo,
  AgentTakeoffWorkItem,
} from '../agent/core/quantities'
import type { FieldSourceMarkKind } from '../ui/field-source-mark'
import type { FieldChainRow, FieldChainViewProps } from '../ui/field-value-chain'
import type { TakeoffFieldKind, TakeoffFieldOrigin, TakeoffFieldValue } from './contract/fields'
import type { TakeoffRowField } from './contract/row'
import type { TakeoffWorkItemField } from './contract/work-items'
import type { TakeoffBookTemplate, TakeoffTemplateGroup } from './contract/template'
import { templateFieldNames, withPricedByNames } from './work-item-columns'

const fold = (text: string) => text.trim().toLowerCase()

/** Repeat's fixed id (`REPEAT_FIELD_ID`, `src/pdf/model/field.ts`; `src/takeoff` reads no PDF model). */
export const TAKEOFF_REPEAT_FIELD_ID = 'field:repeat'

/** The prefix of every measure's id (`MEASURE_FIELD_PREFIX`): measures are columns of `measures`. */
const MEASURE_PREFIX = 'measure:'

export const isTakeoffMeasureFieldId = (fieldId: string): boolean =>
  fieldId.startsWith(MEASURE_PREFIX)

/** A field of a scope's list as the port gives it: `PdfField`, as much as the workbook reads. */
export type TakeoffPortField = AgentTakeoffField

/** A row's field cell in the workbook: with `readOnly`, why it takes no edit (F23). */
export type TakeoffWorkbookRowField = TakeoffRowField & { readOnly?: string }

/** F23: why a read-only field takes no value (`fieldReadOnlyMessage`; a test holds them equal). */
export const fieldReadOnlyWords = (name: string): string =>
  `${name} is read-only: its value comes from its defaults.`

/** The ids of `fields` that are read-only (F23). */
export const readOnlyFieldIds = (fields: readonly TakeoffPortField[]): ReadonlySet<string> =>
  new Set(fields.flatMap((field) => (field.readOnly ? [field.id] : [])))

/** A part's field value as the port gives it: what Reset shows, its zone and parts (F5, F6). */
export type TakeoffPortPartField = AgentPartField

/** The field list of a scope's answer; empty from a port that does not give one. */
export const scopeFields = (
  answer: AgentTakeoffConditions | undefined,
): readonly TakeoffPortField[] => answer?.fields ?? []

/**
 * WE7: `fields` with each work item's Priced by named from its book among `books` (the table's name
 * and axes, the item's code and name), so the reading carries names and no consumer shows an id. A
 * book not read, or a record it does not have, keeps what was last read. The same list when nothing
 * is named.
 */
export function fieldsWithPricedByNames(
  fields: readonly TakeoffPortField[],
  books: readonly TakeoffBookTemplate[],
): readonly TakeoffPortField[] {
  if (!fields.some((field) => field.workItem?.pricedBy)) return fields
  const fieldNames = new Map<string, Map<string, string>>()
  const namesOf = (book: TakeoffBookTemplate) => {
    let held = fieldNames.get(book.bookId)
    if (!held) fieldNames.set(book.bookId, (held = templateFieldNames(book.template)))
    return held
  }
  return fields.map((field) => {
    const priced = field.workItem?.pricedBy
    if (!field.workItem || !priced) return field
    const book = books.find((entry) => entry.bookId === priced.bookId)
    if (!book?.pricedByNames) return field
    const named = withPricedByNames(priced, book.pricedByNames, namesOf(book))
    return named === priced ? field : { ...field, workItem: { ...field.workItem, pricedBy: named } }
  })
}

/** The field columns a family hides (F20), by field id. */
const folderHiddenFields = (folder: AgentTakeoffFolderInfo): readonly string[] =>
  folder.hiddenFields ?? []

/** A part's field values as the port gives them; none from an older source. */
export const partFields = (
  part: Pick<AgentMarkupPart, 'fields'>,
): readonly TakeoffPortPartField[] => part.fields ?? []

/** The families a condition reads in, nearest first: what Used by is matched against (U1). */
export function conditionFamilyIds(
  condition: Pick<AgentTakeoffConditionInfo, 'folderId' | 'family' | 'topFamily'>,
  folders: readonly AgentTakeoffFolderInfo[],
): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  let id = condition.folderId ?? null
  while (id && !seen.has(id)) {
    seen.add(id)
    ids.push(id)
    id = folders.find((entry) => entry.id === id)?.parentId ?? null
  }
  for (const extra of [condition.family?.id, condition.topFamily?.id])
    if (extra && !ids.includes(extra)) ids.push(extra)
  return ids
}

/** U1: whether a field (or a choice, U2) with `usedBy` reaches one of `familyIds`. */
export const reaches = (usedBy: readonly string[] | undefined, familyIds: readonly string[]) =>
  !usedBy?.length || usedBy.some((id) => familyIds.includes(id))

/**
 * F21: the fields a condition's rows split by: its scope's choice fields with the switch on that
 * reach its family, in the list's order. A field the drawing reads splits nothing (F8: no zone or
 * view sets it, so it has no zone to split at).
 */
export function splitFieldIds(
  fields: readonly TakeoffPortField[],
  familyIds: readonly string[],
): string[] {
  return [...fields]
    .filter(
      (field) =>
        field.kind === 'choice' &&
        field.splitRows &&
        !field.drawingReads &&
        reaches(field.usedBy, familyIds),
    )
    .sort((a, b) => a.order - b.order)
    .map((field) => field.id)
}

/** A field of a tab across its scopes: one column (F20). */
export interface TakeoffSetupField {
  key: string
  name: string
  kind: TakeoffFieldKind
  /** The field's id in each scope. */
  ids: readonly string[]
  /** The book field it copies; absent: a project's own, or Repeat. */
  templateId?: string
  unit?: string
  quantity?: TakeoffPortField['quantity']
  /** `choice` only: the choices the tab's families are offered (U2). */
  choices?: readonly string[]
  several?: TakeoffPortField['several']
  splitRows?: true
  required?: true
  drawingReads?: true
  /** F23: only its defaults count. */
  readOnly?: true
  /** F20: the tab hides it; it waits under Show hidden columns. */
  hidden?: true
  /** F18: the Repeat field, which shows only where a row repeats. */
  repeat?: true
  /** A Rows field's totals (OP12), each a measure of the row by `name`: Qty first. */
  totals?: readonly TakeoffSetupRowsTotal[]
  /**
   * WE21: a work item (a number field with Priced by), as the first scope holding it gives it: its
   * Split lines by and Cost under name that scope's field ids (`workItemFieldsOf` maps the rest).
   */
  workItem?: AgentTakeoffWorkItem
}

/** A total of a Rows field as a column reads it. */
export interface TakeoffSetupRowsTotal {
  /** `Field · Variable`, as the row's measures name it. */
  name: string
  quantity: NonNullable<TakeoffPortField['quantity']>
}

/** The totals of a Rows field of the port's list (OP12, OP41): Qty, then each with Total on. */
export function rowsFieldTotals(field: TakeoffPortField): TakeoffSetupRowsTotal[] {
  return [
    { name: rowsTotalName(field, ROWS_QTY_NAME), quantity: 'count' as const },
    ...(field.variables ?? []).flatMap((variable) =>
      variable.total && (variable.kind === 'number' || variable.kind === 'length')
        ? [
            {
              name: rowsTotalName(field, variable.name),
              quantity:
                variable.kind === 'length'
                  ? ('length' as const)
                  : (variable.quantity ?? ('number' as const)),
            },
          ]
        : [],
    ),
  ]
}

/** The Repeat column (F18): a number by the one order, shown as ×N. */
const REPEAT_SETUP: TakeoffSetupField = {
  key: TAKEOFF_REPEAT_FIELD_ID,
  name: 'Repeat',
  kind: 'number',
  ids: [TAKEOFF_REPEAT_FIELD_ID],
  repeat: true,
}

/** What a tab hides (F20): book field ids from its group, field ids from its families. */
export interface TakeoffTabHidden {
  templateIds?: ReadonlySet<string>
  fieldIds?: ReadonlySet<string>
}

/** One scope's part of a tab: its field list, its folders, and the tab's conditions in it. */
export interface TakeoffTabScopeFields {
  fields: readonly TakeoffPortField[]
  folders: readonly AgentTakeoffFolderInfo[]
  conditions: readonly Pick<AgentTakeoffConditionInfo, 'folderId' | 'family' | 'topFamily'>[]
}

/**
 * The field columns of a tab (F20): each field one of its conditions' families uses, in the list's
 * order, then Repeat. A tab with no condition yet shows every field its scopes have that reaches
 * every family. `hidden` marks the columns the tab hides.
 */
export function elementFields(
  scopes: readonly TakeoffTabScopeFields[],
  hidden: TakeoffTabHidden = {},
): TakeoffSetupField[] {
  const merged = new Map<
    string,
    TakeoffSetupField & { ids: string[]; choices?: string[]; order: number }
  >()
  for (const { fields, folders, conditions } of scopes) {
    const families = conditions.map((condition) => conditionFamilyIds(condition, folders))
    const hiddenHere = new Set([...(hidden.fieldIds ?? [])])
    for (const folder of folders)
      if (families.some((ids) => ids.includes(folder.id)))
        for (const id of folderHiddenFields(folder)) hiddenHere.add(id)
    for (const field of fields) {
      const reached: string[][] = families.length
        ? families.filter((ids) => reaches(field.usedBy, ids))
        : !field.usedBy?.length
          ? [[]]
          : []
      if (!reached.length) continue
      const key = field.templateId ?? fold(field.name)
      const choices = (field.choices ?? [])
        .filter((choice) => reached.some((ids) => reaches(choice.usedBy, ids)))
        .map((choice) => choice.name)
      const isHidden =
        hiddenHere.has(field.id) ||
        (!!field.templateId && !!hidden.templateIds?.has(field.templateId))
      const held = merged.get(key)
      if (!held) {
        merged.set(key, {
          key,
          name: field.name,
          kind: field.kind,
          order: field.order,
          ids: [field.id],
          ...(field.templateId ? { templateId: field.templateId } : {}),
          ...(field.unit ? { unit: field.unit } : {}),
          ...(field.quantity ? { quantity: field.quantity } : {}),
          ...(field.kind === 'choice' ? { choices } : {}),
          ...(field.several ? { several: field.several } : {}),
          ...(field.splitRows ? { splitRows: true as const } : {}),
          ...(field.required ? { required: true as const } : {}),
          ...(field.drawingReads ? { drawingReads: true as const } : {}),
          ...(field.readOnly ? { readOnly: true as const } : {}),
          ...(isHidden ? { hidden: true as const } : {}),
          ...(field.kind === 'rows' ? { totals: rowsFieldTotals(field) } : {}),
          ...(field.kind === 'number' && field.workItem
            ? { workItem: withChoiceIds(field.workItem, fields) }
            : {}),
        })
        continue
      }
      // WE21: a scope whose copy is the work item makes the merged column one (the first scope's wins).
      if (!held.workItem && field.kind === 'number' && field.workItem)
        held.workItem = withChoiceIds(field.workItem, fields)
      if (!held.ids.includes(field.id)) held.ids.push(field.id)
      held.order = Math.min(held.order, field.order)
      for (const choice of choices)
        if (!held.choices?.includes(choice)) (held.choices ??= []).push(choice)
      if (field.splitRows) held.splitRows = true
      if (field.required) held.required = true
      if (field.readOnly) held.readOnly = true
      if (isHidden) held.hidden = true
    }
  }
  const ordered = [...merged.values()]
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map(({ order: _order, ...field }) => field)
  return [...ordered, REPEAT_SETUP]
}

/**
 * WE30: a work item whose Cost under names a choice field, with that field's choice ids by name in
 * this scope, so the reader can resolve a row's host from the choice name it holds.
 */
function withChoiceIds(
  workItem: NonNullable<TakeoffSetupField['workItem']>,
  fields: readonly { id: string; choices?: readonly { id?: string; name: string }[] }[],
): NonNullable<TakeoffSetupField['workItem']> {
  const under = workItem.costUnder
  if (!under) return workItem
  const choices = fields.find((field) => field.id === under.field)?.choices ?? []
  const choiceIds = Object.fromEntries(
    choices.flatMap((choice) => (choice.id ? [[choice.name, choice.id] as const] : [])),
  )
  return { ...workItem, costUnder: { ...under, choiceIds } }
}

/**
 * WE21: the tab's work items as `takeoffWorkItemRows` reads them: each field column with a work item,
 * in the columns' order, with its id in every scope. What its Split lines by and Cost under name (one
 * scope's ids) goes by the same field's ids in the others (`fieldAliases`), so a tab spanning PDFs
 * whose copies differ in id still reads each row's value.
 */
export function workItemFieldsOf(setup: {
  fields?: readonly TakeoffSetupField[]
}): TakeoffWorkItemField[] {
  const fields = setup.fields ?? []
  const aliasesOf = (ids: readonly string[]) => {
    const out: Record<string, readonly string[]> = {}
    for (const id of ids) {
      const found = fields.find((field) => field.ids.includes(id))
      if (found && found.ids.length > 1) out[id] = found.ids
    }
    return out
  }
  return fields.flatMap((field): TakeoffWorkItemField[] => {
    if (field.kind !== 'number' || !field.workItem) return []
    const { workItem } = field
    const named = [
      ...(workItem.splitLinesBy ?? []),
      ...(workItem.costUnder ? [workItem.costUnder.field] : []),
    ]
    const aliases = aliasesOf(named)
    return [
      {
        fieldIds: field.ids,
        ...(field.templateId ? { templateId: field.templateId } : {}),
        name: field.name,
        quantity: field.quantity ?? 'number',
        ...(field.unit ? { unit: field.unit } : {}),
        workItem,
        ...(Object.keys(aliases).length ? { fieldAliases: aliases } : {}),
      },
    ]
  })
}

/** The tab's hidden fields from its book's group (F20): `hiddenFields` and its hidden field columns. */
export function groupHiddenFields(group: TakeoffTemplateGroup): ReadonlySet<string> {
  const ids = new Set(group.hiddenFields ?? [])
  for (const column of group.columns.hidden) if (column.kind === 'field') ids.add(column.field.id)
  return ids
}

// ── Cells ────────────────────────────────────────────────────────────────────────────────────

/** What a cell holds where a row's parts differ (F6): the grid reads it as Mixed. */
export const FIELD_MIXED = '\u0000mixed'
export const MIXED_TEXT = 'Mixed'

const sameValue = (a: TakeoffFieldValue | null, b: TakeoffFieldValue | null) =>
  JSON.stringify(a) === JSON.stringify(b)

/**
 * The row's field cells of a part, by field id: every field the port gives but the measures, which
 * are the row's `measures`. `parts` stays only where they differ. A field the family does not reach
 * keeps its saved value, marked `notUsed` (U5). `readOnly`: the ids of the read-only fields (F23).
 */
export function rowFieldsOf(
  part: Pick<AgentMarkupPart, 'fields'>,
  readOnly?: ReadonlySet<string>,
): Record<string, TakeoffWorkbookRowField> {
  const out: Record<string, TakeoffWorkbookRowField> = {}
  for (const field of partFields(part)) {
    if (isTakeoffMeasureFieldId(field.fieldId)) continue
    const first = field.parts?.[0]
    const parts =
      first && field.parts!.some((one) => !sameValue(one.value, first.value))
        ? field.parts
        : undefined
    out[field.fieldId] = {
      fieldId: field.fieldId,
      ...(field.templateId ? { templateId: field.templateId } : {}),
      name: field.name,
      kind: field.kind,
      value: field.value,
      origin: field.origin,
      ...(field.below ? { below: field.below } : {}),
      ...(field.broughtBy ? { broughtBy: field.broughtBy } : {}),
      ...(field.zone ? { zone: field.zone } : {}),
      ...(field.formula ? { formula: field.formula } : {}),
      ...(parts ? { parts } : {}),
      ...(field.notUsed ? { notUsed: true as const } : {}),
      ...(field.error ? { error: field.error } : {}),
      ...(readOnly?.has(field.fieldId) ? { readOnly: fieldReadOnlyWords(field.name) } : {}),
    }
  }
  return out
}

/** F18: a part's Repeat factor, the port's, else its Repeat field's; 1 with neither. */
export function partRepeat(part: Pick<AgentMarkupPart, 'repeat' | 'fields'>): number {
  if (typeof part.repeat === 'number' && Number.isFinite(part.repeat)) return part.repeat
  const field = partFields(part).find((entry) => entry.fieldId === TAKEOFF_REPEAT_FIELD_ID)
  return typeof field?.value === 'number' && Number.isFinite(field.value) ? field.value : 1
}

/**
 * The cells of a hand row (WB5), which has no geometry, so no zone, view or measure: its own values
 * by hand, else its condition's constant default, else its family's (F5 levels 5 and 6,
 * `AgentTakeoffConditionInfo.fieldDefaults`), else none. `own` is what the row holds by field id; a
 * read-only field's is skipped, as the resolver skips one (F23).
 */
export function handRowFields(
  fields: readonly TakeoffSetupField[],
  own: Readonly<Record<string, TakeoffFieldValue | null | undefined>> | undefined,
  defaults?: Readonly<Record<string, { value: TakeoffFieldValue; origin: 'condition' | 'family' }>>,
): Record<string, TakeoffWorkbookRowField> {
  const out: Record<string, TakeoffWorkbookRowField> = {}
  for (const field of fields) {
    // OP14: rows are an object's, and a hand row has none.
    if (field.repeat || field.kind === 'rows') continue
    const id = field.ids[0]
    const value = field.readOnly ? null : (own?.[id] ?? null)
    const below = field.ids.map((each) => defaults?.[each]).find((entry) => entry !== undefined)
    const shown = value ?? below?.value ?? null
    out[id] = {
      fieldId: id,
      ...(field.templateId ? { templateId: field.templateId } : {}),
      name: field.name,
      kind: field.kind,
      value: shown,
      origin: value !== null ? 'hand' : below ? below.origin : null,
      ...(value !== null && below ? { below: { value: below.value, origin: below.origin } } : {}),
      ...(field.readOnly ? { readOnly: fieldReadOnlyWords(field.name) } : {}),
    }
  }
  return out
}

/** The cell of `field` on a row, by any of its ids. */
export const rowFieldCell = (
  fields: Readonly<Record<string, TakeoffRowField>> | undefined,
  field: Pick<TakeoffSetupField, 'ids'>,
): TakeoffWorkbookRowField | undefined => {
  for (const id of field.ids) if (fields?.[id]) return fields[id]
  return undefined
}

/**
 * Why `field` takes no edit on a row (F23), or undefined: the cell's word, for a tab can merge a
 * read-only field of one scope with an editable one of the same name; with no cell, the column's.
 */
export function fieldReadOnlyReason(
  fields: Readonly<Record<string, TakeoffRowField>> | undefined,
  field: Pick<TakeoffSetupField, 'ids' | 'name' | 'readOnly'>,
): string | undefined {
  const cell = rowFieldCell(fields, field)
  if (cell) return cell.readOnly
  return field.readOnly ? fieldReadOnlyWords(field.name) : undefined
}

/** The id a write of `field` on a row names: the one the row holds, else the first. */
export const rowFieldId = (
  fields: Readonly<Record<string, TakeoffRowField>> | undefined,
  field: Pick<TakeoffSetupField, 'ids'>,
): string | undefined => field.ids.find((id) => fields?.[id]) ?? field.ids[0]

/** Whether a cell's value is a person's (F5 levels 1 and 2): the override dot, and Reset. */
export const isOwnFieldValue = (cell: Pick<TakeoffRowField, 'origin'> | undefined) =>
  cell?.origin === 'hand' || cell?.origin === 'item'

const LEVEL_WORDS: Record<TakeoffFieldOrigin, string> = {
  item: 'items',
  hand: 'row',
  zone: 'zone',
  view: 'view',
  condition: 'condition',
  family: 'family',
  default: 'default',
  drawing: 'drawing',
}

/** An origin in words, as the formula bar and the tooltips read it (F5, F7). */
export function fieldOriginWords(
  cell: Pick<TakeoffRowField, 'origin' | 'broughtBy' | 'zone' | 'formula' | 'error'>,
): string {
  if (cell.error) return cell.error
  if (cell.broughtBy && cell.origin)
    return `From ${cell.broughtBy.choice} (${LEVEL_WORDS[cell.origin]})`
  switch (cell.origin) {
    case 'item':
      return 'Set on its items or segments'
    case 'hand':
      return 'Set on this row'
    case 'zone':
      return cell.zone ? `From zone ${cell.zone}` : 'From its zone'
    case 'view':
      return 'From its view'
    case 'condition':
      return cell.formula ? `Condition default: ${cell.formula}` : 'Condition default'
    case 'family':
      return cell.formula ? `Family default: ${cell.formula}` : 'Family default'
    case 'default':
      return cell.formula ? `The field’s default: ${cell.formula}` : 'The field’s default'
    case 'drawing':
      return '(drawing)'
    default:
      return 'No value'
  }
}

/** A value as plain text, a length in mm: what the tooltips name below a value. */
export function fieldValueWords(
  value: TakeoffFieldValue | null,
  text: (value: number) => string = String,
): string {
  if (value === null) return '(No value)'
  if (Array.isArray(value)) return value.length ? takeoffListText(value) : '(No value)'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return typeof value === 'number' ? text(value) : String(value)
}

/** Repeat as labels read it (F18): ×9. */
export const repeatText = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? `×${Number(value.toFixed(3))}` : ''

/** The sentence of a Mixed cell: "Mixed: 6 m / 3 m (by zone)". */
export function mixedWords(
  cell: Pick<TakeoffRowField, 'parts'>,
  text: (value: number) => string = String,
): string {
  const values = [...new Set((cell.parts ?? []).map((part) => fieldValueWords(part.value, text)))]
  const byZone = (cell.parts ?? []).some((part) => part.origin === 'zone')
  return `${MIXED_TEXT}: ${values.join(' / ')}${byZone ? ' (by zone)' : ''}`
}

// ── Sources ──────────────────────────────────────────────────────────────────────────────────

/** A row holds a person's value of a field: by hand or on its items, in any of its parts (F29). */
export const rowHoldsOwnFieldValue = (
  fields: Readonly<Record<string, TakeoffRowField>> | undefined,
): boolean =>
  Object.values(fields ?? {}).some(
    (cell) =>
      !cell.notUsed &&
      (cell.parts?.length ? cell.parts.some(isOwnFieldValue) : isOwnFieldValue(cell)),
  )

/** The mark of one value (F26, as `fieldSourceMark`): a plain default has none. */
function markOfOrigin(
  origin: TakeoffFieldOrigin | null,
  formula: string | undefined,
): FieldSourceMarkKind | null {
  switch (origin) {
    case 'item':
    case 'hand':
      return 'hand'
    case 'zone':
    case 'view':
      return 'place'
    case 'condition':
    case 'family':
    case 'default':
      return formula !== undefined ? 'formula' : null
    case 'drawing':
      return 'drawing'
    default:
      return null
  }
}

/** What a cell shows in the mark's place: one mark, or a count of sources where parts differ. */
export interface TakeoffFieldCellSource {
  mark: FieldSourceMarkKind | null
  /** F29: its parts come from this many sources (two zones are one). */
  count?: number
}

/** A cell's source (F26, F29, F32): lock, dot, zone or view icon, ƒ; parts sharing one show it. */
export function fieldCellSource(cell: TakeoffWorkbookRowField): TakeoffFieldCellSource {
  if (cell.notUsed) return { mark: null }
  if (cell.readOnly) return { mark: 'lock' }
  if (!cell.parts?.length) return { mark: markOfOrigin(cell.origin, cell.formula) }
  const marks = new Set(cell.parts.map((part) => markOfOrigin(part.origin, undefined)))
  if (marks.size > 1) return { mark: null, count: marks.size }
  return { mark: marks.values().next().value ?? null }
}

/**
 * Every level of a value (F27), strongest first, as the port hands it over (`fieldValueChain`, with
 * a field's name in `broughtBy` and a zone's label in `zone`).
 */
export interface TakeoffFieldChain {
  levels: readonly TakeoffFieldChainLevel[]
  /** Two or more: the value differs by part. */
  parts?: readonly TakeoffFieldChainPart[]
}

export interface TakeoffFieldChainLevel {
  origin: Exclude<TakeoffFieldOrigin, 'drawing'>
  /** Whether this level gives anything. */
  given: boolean
  value: TakeoffFieldValue | null
  /** The value the part takes. */
  used: boolean
  broughtBy?: { field: string; choice: string }
  zone?: string
  formula?: string
  /** `formula` with the numbers it read filled in. */
  filled?: string
  error?: string
}

export interface TakeoffFieldChainPart {
  value: TakeoffFieldValue | null
  share?: number
  zone?: string
}

/** The port's answer for one value's chain; optional, as an older port gives none. */
export interface TakeoffFieldChainPort {
  fieldChain?(
    host: null,
    request: {
      documentId: string
      markupId: string
      fieldId: string
      /** The row's zones; none: the whole markup. */
      zones: readonly { setId: string; zoneId: string }[]
    },
  ): Promise<TakeoffFieldChain | { refusal: string }>
}

const LEVEL_NAMES: Record<TakeoffFieldChainLevel['origin'], string> = {
  item: 'On its items',
  hand: 'On this row',
  zone: 'Zone',
  view: 'View',
  condition: 'Condition',
  family: 'Family',
  default: 'Field default',
}

function levelName(level: TakeoffFieldChainLevel): string {
  if (level.broughtBy) return `From ${level.broughtBy.choice} (${LEVEL_WORDS[level.origin]})`
  return level.origin === 'zone' && level.zone ? `Zone ${level.zone}` : LEVEL_NAMES[level.origin]
}

/** What a cell alone says of its levels, for a port or a hand row with no chain: used, and below. */
function levelsOfCell(cell: TakeoffRowField): TakeoffFieldChainLevel[] {
  const levels: TakeoffFieldChainLevel[] = []
  if (cell.origin && cell.origin !== 'drawing')
    levels.push({
      origin: cell.origin,
      given: true,
      value: cell.value,
      used: true,
      ...(cell.broughtBy ? { broughtBy: cell.broughtBy } : {}),
      ...(cell.zone ? { zone: cell.zone } : {}),
      ...(cell.formula !== undefined ? { formula: cell.formula } : {}),
      ...(cell.error ? { error: cell.error } : {}),
    })
  const below = cell.below
  if (below?.origin && below.origin !== 'drawing')
    levels.push({ origin: below.origin, given: true, value: below.value, used: false })
  return levels
}

/** Where each level is set (F27), by origin. */
export type TakeoffFieldChainLinks = Partial<
  Record<TakeoffFieldChainLevel['origin'], NonNullable<FieldChainRow['link']>>
>

/**
 * A cell's chain for the shared card (F27): every level with its value, the one used marked, each
 * formula with its numbers, "Formula gives" under an override, and each part of a split value. No
 * `read`: what the cell itself knows. The caller adds Reset.
 */
export function fieldChainView(
  cell: TakeoffRowField,
  read: TakeoffFieldChain | null | undefined,
  text: (value: number) => string = String,
  links: TakeoffFieldChainLinks = {},
): FieldChainViewProps {
  const levels = read?.levels ?? levelsOfCell(cell)
  const rows = levels.map((level, at): FieldChainRow => {
    const formula = level.filled ?? level.formula
    const link = links[level.origin]
    return {
      key: `${level.origin}:${at}`,
      level: levelName(level),
      value: !level.given ? 'None' : (level.error ?? fieldValueWords(level.value, text)),
      used: level.used,
      ...(formula !== undefined ? { formula } : {}),
      ...(link ? { link } : {}),
    }
  })
  const used = levels.find((level) => level.used)
  const gives =
    used && (used.origin === 'hand' || used.origin === 'item')
      ? levels.find(
          (level) =>
            !level.used && level.given && level.formula !== undefined && level.value !== null,
        )
      : undefined
  const parts: readonly TakeoffFieldChainPart[] | undefined = read?.parts ?? cell.parts
  return {
    title: cell.name,
    value: cell.parts?.length ? MIXED_TEXT : fieldValueWords(cell.value, text),
    rows,
    ...(parts?.length
      ? {
          parts: parts.map((part, at) => ({
            label: `${part.zone ?? `Part ${at + 1}`}${
              part.share === undefined ? '' : ` · ${Math.round(part.share * 100)}%`
            }`,
            value: fieldValueWords(part.value, text),
          })),
        }
      : {}),
    ...(gives ? { formulaGives: fieldValueWords(gives.value, text) } : {}),
  }
}
