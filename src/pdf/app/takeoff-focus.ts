/**
 * Focus while active: while a condition is active (clicked in the Takeoff panel, its tool running
 * until Escape; or the Condition of a takeoff tool started from the toolbar or a chord), the other
 * conditions' takeoff objects dim on their own, through `HideIsolateInputs.focusConditionId` of the
 * active tab only. Not an entry of the hidden set: not counted in "n hidden", not ended by Reset.
 *
 * The **Focus** switch sits in the amber action bar after Condition, Categories and Edge tags while
 * a condition is active; on by default, the last choice saved per browser under
 * `auxx-pdf-takeoff-focus` (a JSON boolean).
 */
import { readJson, writeJson } from '../../shell/preference-values'
import type { AppStatusField, StatusField, ToolStatusRow } from '../../shell/ui/tool-status-bar'
import { SKETCH_EDGE_TAGS_FIELD } from '../measure/sketch/sketch-session'
import {
  MEASURE_CATEGORIES_FIELD,
  MEASURE_EDGE_TAGS_FIELD,
  MEASURE_TYPE_FIELD,
} from '../tools/measure/chain/measure-tool-common'

export const PDF_TAKEOFF_FOCUS_KEY = 'auxx-pdf-takeoff-focus'

/** The saved Focus choice; on when none is saved or it cannot be read. */
export function readTakeoffFocusPreference(storage: Pick<Storage, 'getItem'>): boolean {
  return readJson(
    storage,
    PDF_TAKEOFF_FOCUS_KEY,
    (value) => (typeof value === 'boolean' ? value : true),
    () => true,
  )
}

export function writeTakeoffFocusPreference(storage: Pick<Storage, 'setItem'>, on: boolean): void {
  writeJson(storage, PDF_TAKEOFF_FOCUS_KEY, on)
}

/** The bar field of the Focus switch (the app handles it; the tool never sees it). */
export const TAKEOFF_FOCUS_FIELD = 'takeoff.focus'

export const TAKEOFF_FOCUS_LABEL = 'Focus'

/** The Focus switch of the action bar. */
export const takeoffFocusField = (on: boolean): StatusField => ({
  kind: 'switch',
  field: TAKEOFF_FOCUS_FIELD,
  label: TAKEOFF_FOCUS_LABEL,
  tooltip: on
    ? 'Focus: the other conditions are dimmed while this one is active'
    : 'Focus: dim the other conditions while this one is active',
  on,
  focus: true,
})

type AnyField = StatusField<AppStatusField>

/** The fields that lead a bar, in order: Type, Categories and Edge tags. */
const LEADING_FIELDS: ReadonlySet<string> = new Set([
  MEASURE_TYPE_FIELD,
  MEASURE_CATEGORIES_FIELD,
  MEASURE_EDGE_TAGS_FIELD,
  SKETCH_EDGE_TAGS_FIELD,
])

/** The field list with Focus after the leading fields (searched in groups too), else at the end. */
function insertAfterLeading(
  fields: readonly AnyField[],
  focus: AnyField,
): { fields: AnyField[]; placed: boolean } {
  const last = fields
    .map((field) => 'field' in field && LEADING_FIELDS.has(field.field))
    .lastIndexOf(true)
  if (last >= 0)
    return {
      fields: [...fields.slice(0, last + 1), focus, ...fields.slice(last + 1)],
      placed: true,
    }
  const out: AnyField[] = []
  let placed = false
  for (const field of fields) {
    if (!placed && field.kind === 'group' && 'fields' in field) {
      const inner = insertAfterLeading(field.fields as readonly AnyField[], focus)
      out.push(inner.placed ? { ...field, fields: inner.fields } : field)
      placed = inner.placed
      continue
    }
    out.push(field)
  }
  return { fields: out, placed }
}

/** The running condition tool's bar with the Focus switch after its leading fields. */
export function withTakeoffFocusField<R extends ToolStatusRow<AppStatusField>>(
  row: R,
  on: boolean,
): R {
  const focus = takeoffFocusField(on) as AnyField
  const fields = (row.row?.fields ?? []) as readonly AnyField[]
  const inserted = insertAfterLeading(fields, focus)
  return {
    ...row,
    row: {
      ...row.row,
      fields: inserted.placed ? inserted.fields : [...fields, focus],
    },
  }
}

/** The Type field's value in a bar (the condition the run draws with now), or null. */
export function statusRowTypeId(row: ToolStatusRow<AppStatusField> | null): string | null {
  const find = (fields: readonly AnyField[]): string | null => {
    for (const field of fields) {
      if (field.kind === 'group' && 'fields' in field) {
        const inner = find(field.fields as readonly AnyField[])
        if (inner) return inner
      } else if (
        field.kind === 'choice' &&
        'field' in field &&
        field.field === MEASURE_TYPE_FIELD &&
        'value' in field &&
        typeof field.value === 'string'
      )
        return field.value
    }
    return null
  }
  return row?.row ? find(row.row.fields as readonly AnyField[]) : null
}

/**
 * The condition the running tool draws with, for Focus, or null for none: the condition activated
 * from the Takeoff panel (`activeConditionId`) as the run's Type field names it now (a change in
 * the bar draws another condition); else, for a takeoff tool started from the toolbar or a chord,
 * the Type field's value when it names a condition (`isCondition`: a type of a takeoff kind). Pass
 * `row` null for a bar whose Type field is not a run's (the Edit form's).
 */
export function takeoffRunConditionId(
  activeConditionId: string | null,
  row: ToolStatusRow<AppStatusField> | null,
  isCondition: (typeId: string) => boolean,
): string | null {
  const typeId = statusRowTypeId(row)
  if (activeConditionId) return typeId ?? activeConditionId
  return typeId && isCondition(typeId) ? typeId : null
}

/**
 * The condition Focus keeps at full strength, or null for none: the run's condition
 * (`takeoffRunConditionId`) while Focus is on.
 */
export function takeoffFocusConditionId(runConditionId: string | null, on: boolean): string | null {
  return on ? runConditionId : null
}
