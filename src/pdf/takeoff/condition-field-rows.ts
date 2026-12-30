/**
 * Which fields the condition dialog lists, and under which group: one row per field, in Choices,
 * Sizes, Numbers, Extras and Viewing. Viewing's are always listed, a formula or a brought value
 * too. A holes field is always listed too. A calculated field, one whose default it follows is a
 * formula (the field's or a family's), is listed **read-only** in its group with that formula
 * (workbook-to-estimate WE21, WE23): `calculated` holds its formula. No cost book or assembly
 * calculates a field or fills a blank one: a blank field takes only its own defaults (field,
 * family, condition). Values a choice sets are left out and counted for the note under the list.
 * Either way a draft holding a value or an opt-out of its own gets a plain row, which could not be
 * seen or reset otherwise, and a field just made by New field always shows.
 */
import { isViewingField } from '../../project-records/fixed-fields'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldContext, PdfFieldDefault, PdfFieldDefaults } from '../model/field'
import { DRAWN_AS_FIELD_NAME, isHoleField, REPEAT_FIELD_ID } from '../model/field'
import { choicesInContext, fieldsInContext } from './field-list'

export type ConditionFieldGroupId = 'choices' | 'sizes' | 'numbers' | 'extras' | 'viewing'

export const CONDITION_FIELD_GROUP_TITLES: Readonly<Record<ConditionFieldGroupId, string>> = {
  choices: 'Choices',
  sizes: 'Sizes',
  numbers: 'Numbers',
  extras: 'Extras',
  viewing: 'Viewing',
}

const GROUP_ORDER: readonly ConditionFieldGroupId[] = [
  'choices',
  'sizes',
  'numbers',
  'extras',
  'viewing',
]

export type ConditionFieldShow = 'all' | 'with-value'

export interface ConditionFieldListInput {
  /** The fields that reach the condition or family, in the dialog's order. */
  fields: readonly PdfField[]
  /** The draft's own defaults and opt-outs. */
  own: PdfFieldDefaults | undefined
  optOut: readonly string[] | undefined
  /** The default the draft follows from the families above, nearest first. */
  inheritedOf: (fieldId: string) => PdfFieldDefault | undefined
  /** The targets of what the choices reaching this draft bring (`fieldsBroughtInContext`). */
  brought: ReadonlySet<string>
  /** The field just made by New field (F31). */
  fresh?: string | null
  query?: string
  show?: ConditionFieldShow
}

export interface ConditionFieldGroup {
  id: ConditionFieldGroupId
  title: string
  fields: PdfField[]
  /** Opens the group though it starts closed: Extras or Viewing holding a value here, or a new field. */
  reveal: boolean
}

export interface ConditionFieldList {
  /** With rows after the search and the switch, in their order. */
  groups: ConditionFieldGroup[]
  /** Rows before the search and the switch ("All N"). */
  all: number
  /** Those with a value ("With a value N"). */
  withValue: number
  /**
   * The rows listed read-only as calculated (WE23), by field id: the formula each follows. A field both
   * calculated and brought by a choice is calculated.
   */
  calculated: ReadonlyMap<string, string>
  /** Left out: values a choice sets. `first` is what the note opens. */
  hidden: { brought: number; first: string | null }
}

/** The fields some choice brings a value or a formula to (F7, F42), by id. */
export function fieldsBroughtByChoices(
  fields: readonly Pick<PdfField, 'choices'>[],
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const field of fields)
    for (const choice of field.choices ?? [])
      for (const id of Object.keys(choice.brings ?? {})) ids.add(id)
  return ids
}

/**
 * The fields `fieldsBroughtByChoices` says, of the choices that reach `context`: a choice whose Used by
 * or whose field's misses a family of it can't be set there, so it says nothing of that family's rows.
 */
export function fieldsBroughtInContext(
  document: Pick<PdfDocument, 'records'>,
  context: PdfFieldContext,
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const chooser of fieldsInContext(document, context))
    for (const choice of choicesInContext(document, chooser, context))
      for (const id of Object.keys(choice.brings ?? {})) ids.add(id)
  return ids
}

/**
 * Whether a value a choice brings may leave `field`'s row out, unless the row holds a value that no
 * choice gave it: the condition dialog's rule and the Inspector's (F42, CTF16). `brought`: what a choice
 * reaching here brings (`fieldsBroughtInContext`), so someone can set it. A required field is never
 * left out, as a blank one is the takeoff's to fill (WB77); nor Viewing's and a holes field's (TP7, HF8)
 * or Repeat, which is built in and how a condition counts ×N.
 */
export const leftOutAsBrought = (field: PdfField, brought: ReadonlySet<string>): boolean =>
  brought.has(field.id) &&
  !field.required &&
  field.id !== REPEAT_FIELD_ID &&
  !isViewingField(field) &&
  !isHoleField(field)

/** A settable field's group by its kind and the default it follows (F44); the Inspector's too (F39). */
export const conditionFieldGroupOf = (
  field: PdfField,
  followed: PdfFieldDefault | undefined,
): ConditionFieldGroupId => {
  if (isViewingField(field)) return 'viewing'
  if (field.kind === 'choice' || field.kind === 'boolean') return 'choices'
  if (field.kind === 'length' || field.quantity === 'length') return 'sizes'
  const zero =
    followed?.kind === 'constant'
      ? followed.value === 0
      : followed?.kind === 'formula' && /^\s*0(\s*[a-z]+)?\s*$/i.test(followed.text)
  return zero ? 'extras' : 'numbers'
}

const fold = (text: string) => text.trim().toLowerCase()

/**
 * Whether a formula default `text` of `field` works something out, so its row is read-only: a field
 * that is itself read-only (a work item, a calculated field), or a formula reading a measure, a
 * number or another value. A plain starting value is no calculation, though written as a formula
 * (`0`, `150`, `12 in`, `"Gang forms"`; the concrete starter's `WE-4` D5): nor is one that only
 * picks a starting value by a choice or a yes/no (`select([Rebar basis], "lb/SF", 0, 250)`), as a
 * choice may bring a value. A person types over either. `fields`: the fields reaching the row, by
 * which a read is known to be a choice.
 */
export function formulaDefaultCalculates(
  field: Pick<PdfField, 'readOnly' | 'workItem'>,
  text: string,
  fields: readonly Pick<PdfField, 'name' | 'kind'>[],
): boolean {
  if (field.readOnly || field.workItem) return true
  const reads = [...text.replace(/"[^"]*"/g, '""').matchAll(/\[([^\]]+)\]/g)].map((match) =>
    fold(match[1]!),
  )
  if (!reads.length) return false
  const choosers = new Set(
    fields
      .filter((entry) => entry.kind === 'choice' || entry.kind === 'boolean')
      .map((entry) => fold(entry.name)),
  )
  choosers.add(fold(DRAWN_AS_FIELD_NAME))
  // A tag's read (`[Concrete options: White]`, WE28) is a yes/no of its choice field.
  return reads.some((name) => !choosers.has(name) && !choosers.has(fold(name.split(':')[0]!)))
}

export function conditionFieldList(input: ConditionFieldListInput): ConditionFieldList {
  const { fields, own, optOut, inheritedOf, brought, fresh, query, show = 'all' } = input
  const needle = query?.trim().toLowerCase() ?? ''
  const rows = new Map<ConditionFieldGroupId, PdfField[]>()
  const reveal = new Set<ConditionFieldGroupId>()
  const hidden: ConditionFieldList['hidden'] = { brought: 0, first: null }
  const calculated = new Map<string, string>()
  let all = 0
  let withValue = 0
  for (const field of fields) {
    const isFresh = field.id === fresh
    const ownValue = own?.[field.id]
    // What it follows, without the draft's value: typing one keeps the row in its group.
    const followed = inheritedOf(field.id) ?? field.default
    const held = !!ownValue || !!optOut?.includes(field.id)
    const viewing = isViewingField(field)
    // TP7: Viewing is checked first: a formula or a brought value stays in its group. A holes field
    // is listed with a formula too: here is the only place a family or condition changes it (HF8).
    if (!held && !isFresh && !viewing && !isHoleField(field)) {
      // WE23: listed read-only with its formula, where it was left out; first, as it can be brought too.
      if (followed?.kind === 'formula' && formulaDefaultCalculates(field, followed.text, fields))
        calculated.set(field.id, followed.text)
      // `followed`: a value a family or the field gives, which no choice brought (as the Inspector's).
      else if (leftOutAsBrought(field, brought) && !followed) {
        hidden.brought++
        hidden.first ??= field.id
        continue
      }
    }
    // A Viewing field's own default is what every object reads with none, so no value here.
    const valued = !!ownValue || (viewing ? !!inheritedOf(field.id) : !!followed)
    all++
    if (valued) withValue++
    const group = conditionFieldGroupOf(field, followed)
    if (isFresh || ((group === 'extras' || group === 'viewing') && ownValue)) reveal.add(group)
    if (!isFresh) {
      if (show === 'with-value' && !valued) continue
      if (needle && !field.name.toLowerCase().includes(needle)) continue
    }
    const list = rows.get(group)
    if (list) list.push(field)
    else rows.set(group, [field])
  }
  return {
    groups: GROUP_ORDER.flatMap((id) => {
      const list = rows.get(id)
      return list
        ? [{ id, title: CONDITION_FIELD_GROUP_TITLES[id], fields: list, reveal: reveal.has(id) }]
        : []
    }),
    all,
    withValue,
    calculated,
    hidden,
  }
}

/**
 * The `?` of a row listed read-only as calculated (WE23): "Calculated", the formula, and where it is
 * changed. `from`: the family whose formula it follows; absent, the field's own.
 */
export const calculatedFieldText = (name: string, formula: string, from?: string): string =>
  `Calculated: ${name} is worked out by ${from ? `${from}'s` : 'its'} formula, =${formula}. Read-only here; change the formula ${from ? `on ${from}` : 'in the Fields dialog'}.`

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** "3 values set by a choice not listed."; null with none left out. */
export function hiddenConditionFieldsNote(hidden: ConditionFieldList['hidden']): string | null {
  return hidden.brought
    ? `${counted(hidden.brought, 'value set by a choice', 'values set by a choice')} not listed.`
    : null
}
