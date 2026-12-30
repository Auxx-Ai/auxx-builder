/**
 * A work item's setup on a tab: its unit, the fields that reach the tab, the items and tables that
 * can price it, what can split its lines and what its cost can sit under, with the `TemplateEdit`s
 * that set them. Pure and free of any user interface, so both the work item panel
 * (`work-item-panel-model.ts`) and the Estimator's agent tool
 * (`src/estimator/agent/template-work-items.ts`) use the same rules, and the tool reaches the
 * Worker without pulling the panel's UI types in.
 */
import { LEVELS_FIELD_ID } from '../project-records/fixed-fields'
import type { TakeoffTemplateField, TakeoffWorkItemHost } from './contract/fields'
import type {
  TakeoffTemplate,
  TakeoffTemplateFamily,
  TakeoffTemplateGroup,
  TakeoffTemplateId,
} from './contract/template'
import { fieldsOf, type TemplateBookRecord, type TemplateEdit } from './contract/template-edits'
import { setWorkItem, type TemplateBookTable } from './contract/work-item-edits'

const fold = (text: string) => text.trim().toLowerCase()

// --- Units ----------------------------------------------------------------------------------------

/** A work item's unit, and what its number measures (`TakeoffTemplateField.quantity`). */
export interface WorkItemUnit {
  code: string
  quantity: NonNullable<TakeoffTemplateField['quantity']>
}

/**
 * The units the panel offers, the estimating codes: a quantity unit's number is held in base parts
 * (mm, mm², mm³, a count) and shown in its unit; the others are numbers as written (WE29).
 */
export const WORK_ITEM_UNITS: readonly WorkItemUnit[] = [
  { code: 'SF', quantity: 'area' },
  { code: 'LF', quantity: 'length' },
  { code: 'CY', quantity: 'volume' },
  { code: 'EA', quantity: 'count' },
  { code: 'LB', quantity: 'number' },
  { code: 'SFCA', quantity: 'area' },
  { code: 'SY', quantity: 'area' },
  { code: 'CF', quantity: 'volume' },
  { code: 'TON', quantity: 'number' },
  { code: 'HR', quantity: 'number' },
  { code: 'LS', quantity: 'number' },
]

/** What `unit` measures: a known code's quantity, else a number as written. */
export function workItemQuantityOf(unit: string): WorkItemUnit['quantity'] {
  const code = fold(unit)
  return WORK_ITEM_UNITS.find((entry) => fold(entry.code) === code)?.quantity ?? 'number'
}

/** The patch of `editField` for a new unit: the code and what it measures. */
export function workItemUnitPatch(unit: string): {
  unit: string | null
  quantity: WorkItemUnit['quantity']
} {
  const code = unit.trim()
  return { unit: code || null, quantity: workItemQuantityOf(code) }
}

// --- What reaches the tab -------------------------------------------------------------------------

function familyIds(families: readonly TakeoffTemplateFamily[]): TakeoffTemplateId[] {
  return families.flatMap((family) => [family.id, ...familyIds(family.families)])
}

/** The fields of the list that reach tab `group` (U1): no Used by, the tab or one of its families. */
export function tabFields(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
): TakeoffTemplateField[] {
  const ids = new Set([group.id, ...familyIds(group.families)])
  return fieldsOf(template).filter(
    (field) => !field.usedBy?.length || field.usedBy.some((nodeId) => ids.has(nodeId)),
  )
}

/** A field on objects (`appliesTo` absent, `objects` or `both`): not holes, not edges alone. */
export const onObjects = (field: TakeoffTemplateField) =>
  !field.appliesTo || field.appliesTo === 'objects' || field.appliesTo === 'both'

// --- Priced by ------------------------------------------------------------------------------------

export const itemRecords = (records: readonly TemplateBookRecord[]) =>
  records.filter((record) => record.kind === 'item')

/** The tables a work item can be priced by: the book's whose cells name items. */
export const itemTables = (tables: readonly TemplateBookTable[]) =>
  tables.filter((table) => table.target === 'item')

// --- Split lines by -------------------------------------------------------------------------------

/** WE22: what can split a work item's lines: the tab's choice fields on objects, and Levels. */
export function splitChoices(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  workItemId: TakeoffTemplateId | null,
): { id: string; name: string }[] {
  const fields = tabFields(template, group).filter(
    (field) => field.id !== workItemId && field.kind === 'choice' && onObjects(field),
  )
  const choices = fields.map((field) => ({ id: field.id, name: field.name }))
  return choices.some((choice) => choice.id === LEVELS_FIELD_ID)
    ? choices
    : [...choices, { id: LEVELS_FIELD_ID, name: 'Levels' }]
}

// --- Cost under -----------------------------------------------------------------------------------

/** WE30: the fields Cost under can read a host from: the tab's single choice fields on objects. */
export function hostFields(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
): TakeoffTemplateField[] {
  return tabFields(template, group).filter(
    (field) =>
      field.kind === 'choice' && !field.several && onObjects(field) && field.id !== LEVELS_FIELD_ID,
  )
}

/** Each choice prefilled with the tab of its name, folded (else none, staying under its own tab). */
export function prefilledHosts(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
): Record<TakeoffTemplateId, TakeoffTemplateId> {
  const byName = new Map(template.groups.map((group) => [fold(group.name), group.id]))
  return Object.fromEntries(
    (field.choices ?? []).flatMap((choice) => {
      const groupId = byName.get(fold(choice.name))
      return groupId ? [[choice.id, groupId]] : []
    }),
  )
}

/**
 * Cost under set to What the row is built on, reading `fieldId` with `hosts` (prefilled when absent).
 * A map with no host saves nothing (`setWorkItem` drops it): `refusal` says so instead.
 */
export function costUnderEdit(
  template: TakeoffTemplate,
  id: TakeoffTemplateId,
  fieldId: TakeoffTemplateId,
  hosts?: Readonly<Record<TakeoffTemplateId, TakeoffTemplateId>>,
): TemplateEdit | { refusal: string } {
  const field = fieldsOf(template).find((entry) => entry.id === fieldId)
  if (!field) return { refusal: 'That field is no longer in the list.' }
  const held = hosts ?? prefilledHosts(template, field)
  if (!Object.keys(held).length)
    return {
      refusal: `No choice of ${field.name} is named as a tab: pick the tab for at least one choice.`,
    }
  const costUnder: TakeoffWorkItemHost = { field: fieldId, hosts: { ...held } }
  return setWorkItem(id, { costUnder })
}

/** Cost under back to This tab. */
export const costUnderTabEdit = (id: TakeoffTemplateId): TemplateEdit =>
  setWorkItem(id, { costUnder: null })
