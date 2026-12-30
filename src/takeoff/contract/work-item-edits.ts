/**
 * The edits of work items on the book's takeoff template: pure `TemplateEdit`s, each one undo step
 * through the book's existing commit path. A work item is a number field of the list with a formula
 * default and `workItem`; its name, unit and formula change through `editField` and
 * `setFamilyFieldDefault`, and it goes through `removeField`. `WE-1c` owns this file after
 * `WE-1-contract`.
 */
import type {
  TakeoffTemplateField,
  TakeoffTemplateId,
  TakeoffWorkItem,
  TakeoffWorkItemHost,
  TakeoffWorkItemPricedBy,
} from './fields'
import type {
  TakeoffTemplate,
  TakeoffTemplateColumn,
  TakeoffTemplateFamily,
  TakeoffTemplateGroup,
} from './template'
import { fieldsOf, freeName, requiredName, withFields, type TemplateEdit } from './template-edits'

/** A lookup table of the book as the panel lists it (lent beside `TemplateBookRecord`). */
export interface TemplateBookTable {
  id: string
  name: string
  target: 'item' | 'assembly'
  rowField: string
  colField?: string
  rowBands?: readonly number[]
  colBands?: readonly number[]
  cells: readonly { row: string; col?: string; ref: string | null }[]
  /**
   * The book's assemblies reading the table (WE9, WE17: shared with members), as words, for the
   * panel's "Shared" line. Lent only, never saved; absent: none known.
   */
  readers?: readonly string[]
  /**
   * MC14: the unit a band axis keeps its limits in, as the book's assemblies give its field (a
   * column's Height in ft), down and across. Lent only, never saved; absent: the field's own unit,
   * else the number as the takeoff stores it (`bandLimitUnit` in `src/takeoff/band-limits.ts`).
   */
  rowUnit?: string
  colUnit?: string
}

const isFieldColumn = (column: TakeoffTemplateColumn, id: TakeoffTemplateId) =>
  column.kind === 'field' && column.field.id === id

/**
 * Adds a work item to tab `groupId`: a read-only number field (`readOnly: true`, F23) with formula
 * `formula`, used by the tab (U1) and shown on it as a field column. A taken name goes free; a tab
 * not found, or an id already in the list, changes nothing.
 */
export const addWorkItem =
  (
    groupId: TakeoffTemplateId,
    id: TakeoffTemplateId,
    init: {
      name: string
      unit?: string
      quantity?: TakeoffTemplateField['quantity']
      formula: string
      workItem?: TakeoffWorkItem
    },
  ): TemplateEdit =>
  (template) => {
    const group = template.groups.find((entry) => entry.id === groupId)
    if (!group || fieldsOf(template).some((field) => field.id === id)) return template
    const formula = requiredName(init.formula, 'A work item’s formula')
    const name = freeName(
      requiredName(init.name, 'A work item’s name'),
      fieldsOf(template).map((field) => field.name),
    )
    const unit = init.unit?.trim()
    const field: TakeoffTemplateField = {
      id,
      name,
      kind: 'number',
      ...(init.quantity ? { quantity: init.quantity } : {}),
      ...(unit ? { unit } : {}),
      readOnly: true,
      usedBy: [groupId],
      default: { kind: 'formula', text: formula },
      workItem: cleanWorkItem(init.workItem ?? {}),
    }
    const column: TakeoffTemplateColumn = {
      kind: 'field',
      field: { id, name },
    }
    const shown = (entry: TakeoffTemplateGroup): TakeoffTemplateGroup => {
      const { hiddenFields, ...rest } = entry
      const keptHidden = (hiddenFields ?? []).filter((fieldId) => fieldId !== id)
      return {
        ...rest,
        columns: {
          order: [...entry.columns.order.filter((held) => !isFieldColumn(held, id)), column],
          hidden: entry.columns.hidden.filter((held) => !isFieldColumn(held, id)),
        },
        ...(keptHidden.length ? { hiddenFields: keptHidden } : {}),
      }
    }
    return withFields(
      {
        ...template,
        groups: template.groups.map((entry) => (entry.id === groupId ? shown(entry) : entry)),
      },
      [...fieldsOf(template), field],
    )
  }

/** `item` as it saves: no empty Split lines by, no Cost under with no host. */
function cleanWorkItem(item: TakeoffWorkItem): TakeoffWorkItem {
  const { splitLinesBy, costUnder, ...rest } = item
  return {
    ...rest,
    ...(splitLinesBy?.length ? { splitLinesBy: [...new Set(splitLinesBy)] } : {}),
    ...(costUnder && Object.keys(costUnder.hosts).length ? { costUnder } : {}),
  }
}

/**
 * Patches a work item's `workItem`: each key present changes, `null` clears it (an empty Split lines
 * by, or a Cost under with no host, clears it too). Refuses a field that is not a work item.
 */
export const setWorkItem =
  (
    id: TakeoffTemplateId,
    patch: {
      pricedBy?: TakeoffWorkItemPricedBy | null
      splitLinesBy?: readonly TakeoffTemplateId[] | null
      costUnder?: TakeoffWorkItemHost | null
    },
  ): TemplateEdit =>
  (template) => {
    const field = fieldsOf(template).find((entry) => entry.id === id)
    if (!field) return template
    if (!field.workItem) throw new Error(`${field.name} is not a work item.`)
    const next: Record<string, unknown> = { ...field.workItem }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      if (value === null) delete next[key]
      else next[key] = value
    }
    const workItem = cleanWorkItem(next as TakeoffWorkItem)
    return withFields(
      template,
      fieldsOf(template).map((entry) => (entry.id === id ? { ...entry, workItem } : entry)),
    )
  }

/** Every family id under `families`, nested ones included. */
function familyIds(families: readonly TakeoffTemplateFamily[]): TakeoffTemplateId[] {
  return families.flatMap((family) => [family.id, ...familyIds(family.families)])
}

/** The work items a tab's families use (Used by), in the list's order. */
export function groupWorkItemFields(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
): TakeoffTemplateField[] {
  const ids = new Set([group.id, ...familyIds(group.families)])
  return fieldsOf(template).filter(
    (field) =>
      !!field.workItem && (!field.usedBy?.length || field.usedBy.some((nodeId) => ids.has(nodeId))),
  )
}

/**
 * `template` with what its work items name of field `fieldId` gone (choice `choiceId` only, when
 * given): out of Split lines by, and Cost under cleared when it is that field (or loses its last
 * host). For `removeField`, `removeFieldChoice` and a kind change to call, so the book never names a
 * field or choice it no longer holds.
 */
export function withoutWorkItemReferences(
  template: TakeoffTemplate,
  fieldId: TakeoffTemplateId,
  choiceId?: TakeoffTemplateId,
): TakeoffTemplate {
  let changed = false
  const fields = fieldsOf(template).map((field) => {
    const item = field.workItem
    if (!item) return field
    let next: TakeoffWorkItem = item
    if (choiceId === undefined && item.splitLinesBy?.includes(fieldId))
      next = {
        ...next,
        splitLinesBy: item.splitLinesBy.filter((entry) => entry !== fieldId),
      }
    if (item.costUnder?.field === fieldId) {
      if (choiceId === undefined) {
        const { costUnder: _gone, ...rest } = next
        next = rest
      } else if (choiceId in item.costUnder.hosts) {
        const { [choiceId]: _host, ...hosts } = item.costUnder.hosts
        next = { ...next, costUnder: { ...item.costUnder, hosts } }
      }
    }
    if (next === item) return field
    changed = true
    return { ...field, workItem: cleanWorkItem(next) }
  })
  return changed ? withFields(template, fields) : template
}
