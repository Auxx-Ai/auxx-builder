/**
 * A book's Rows field edited with what reads it following (test case 19). `src/takeoff/contract/`
 * imports nothing of src/ but itself, and following needs the formula scanner, so this sits beside
 * it: `editFieldFollowingRows` is `editField` plus this.
 */
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import { renameFormulaReference } from '../formula/formula'
import { rowsHeldFollowing, withRowsReadsRenamed } from '../project-records/rows-variable-edits'
import { isTakeoffRowsValue } from './contract/fields'
import type { TakeoffTemplateField } from './contract/fields'
import type { TakeoffTemplate, TakeoffTemplateId } from './contract/template'
import {
  editField,
  fieldsOf,
  mapAllFamilies,
  type TemplateEdit,
  type TemplateFieldPatch,
  withFields,
  withVariableFormulas,
} from './contract/template-edits'

/**
 * What reads Rows field `before` following its edit to `after` (test case 19): `[Field · Variable]`
 * and its filters in every formula of the book, a variable's own name in its field's formulas, and
 * rows held as a default, which keep their ids and lose what no longer fits.
 */
function withRowsFollowing(
  template: TakeoffTemplate,
  before: TakeoffTemplateField,
  after: TakeoffTemplateField,
): TakeoffTemplate {
  if (before.name === after.name && before.variables === after.variables) return template
  const was = before.variables ?? []
  const now = after.variables ?? []
  const renamed = was.flatMap((variable) => {
    const next = now.find((entry) => entry.id === variable.id)
    return next && next.name !== variable.name ? [{ from: variable.name, to: next.name }] : []
  })
  const reads = (text: string) => withRowsReadsRenamed(text, before, after)
  const ofDefault = <T>(held: T): T => {
    const given = held as { kind?: unknown; text?: unknown; value?: unknown }
    return given?.kind === 'formula' && typeof given.text === 'string'
      ? { ...held, text: reads(given.text) }
      : held
  }
  const heldRows = <T>(held: T): T => {
    const given = held as { kind?: unknown; value?: unknown }
    return given?.kind === 'constant' && isTakeoffRowsValue(given.value)
      ? { ...held, value: rowsHeldFollowing(was, now, given.value) }
      : held
  }
  const families = mapAllFamilies(template, (family) =>
    family.fieldDefaults
      ? {
          ...family,
          fieldDefaults: Object.fromEntries(
            Object.entries(family.fieldDefaults).map(([id, held]) => [
              id,
              id === after.id ? heldRows(held) : ofDefault(held),
            ]),
          ),
        }
      : family,
  )
  const fields = fieldsOf(families).map((field) => ({
    ...field,
    ...(field.default
      ? { default: field.id === after.id ? heldRows(field.default) : ofDefault(field.default) }
      : {}),
    ...(field.choices
      ? {
          choices: field.choices.map((choice) =>
            choice.brings
              ? {
                  ...choice,
                  brings: Object.fromEntries(
                    Object.entries(choice.brings).map(([id, held]) => [id, ofDefault(held)]),
                  ),
                }
              : choice,
          ),
        }
      : {}),
  }))
  return withVariableFormulas(withFields(families, fields), (text, rows) => {
    let out = reads(text)
    if (rows.id === after.id)
      for (const { from, to } of renamed)
        out = renameFormulaReference(out, FIELD_FORMULA_SYNTAX, from, to)
    return out
  })
}

/** `editField`, with what reads a Rows field following a change to its name or variables. */
export const editFieldFollowingRows =
  (id: TakeoffTemplateId, patch: TemplateFieldPatch): TemplateEdit =>
  (template) => {
    const before = fieldsOf(template).find((field) => field.id === id)
    const next = editField(id, patch)(template)
    const after = fieldsOf(next).find((field) => field.id === id)
    return before?.kind === 'rows' && after?.kind === 'rows'
      ? withRowsFollowing(next, before, after)
      : next
  }
