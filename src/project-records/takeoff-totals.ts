/**
 * Takeoff totals as saved: a total adds up a measure or field across the takeoff and shows on the
 * workbook's Summary. A total is not a field (PO17), so it stays out of `records.fields`: a book
 * holds them on its template's summary, a project in `takeoff.totals`.
 *
 * - `formula` is the text as a person reads it, by names (`total-formula.ts`).
 * - `refs` are the badges (PO's "value ids behind names"): for a name the formula holds, the id of what
 *   it names at saving, so a rename carries through. A name with no ref reads by name.
 * - A project's copy of a book's total is linked (F15, delegated): `templateLink`, and `fromBook`, what
 *   the book said when last taken. Comparing against that, rather than the book's revision as fields
 *   do, is what lets a total hold no revision: it moves no price, and a project's own edit never reads
 *   as a change from the book.
 *
 * Pure, as all of `src/project-records`; the contract's copy of the shape
 * (`TakeoffTemplateTotal`, `src/takeoff/contract/template.ts`) is held equal by a test.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'

/** What a badge names. A `value` is of field `fieldId`; `total` is another total, `tab` a top family. */
export type TakeoffTotalRefKind = 'family' | 'tab' | 'field' | 'value' | 'total'

/** One badge: `name` as the formula's text holds it, and the id behind it. */
export interface TakeoffTotalRef {
  kind: TakeoffTotalRefKind
  name: string
  id: string
  /** `value` only. */
  fieldId?: string
}

/** A total. */
export interface TakeoffTotal {
  id: string
  name: string
  formula: string
  /** The code of the unit picked (`unitsForResult`); absent: the default of its kind and system. */
  unit?: string
  /** Whether the Summary lists it (PO19). */
  shown: boolean
  /** Present only with at least one. */
  refs?: readonly TakeoffTotalRef[]
}

/** What a linked copy last took from its book, in the project's ids. */
export type TakeoffTotalFromBook = Pick<
  TakeoffTotal,
  'name' | 'formula' | 'unit' | 'shown' | 'refs'
>

/** A project's total: its own, or a book's linked copy. */
export interface ProjectTakeoffTotal extends TakeoffTotal {
  templateLink?: { bookId: string; templateId: string }
  /** With `templateLink`: what the book said when last taken. */
  fromBook?: TakeoffTotalFromBook
}

const TOTAL_KEYS = keysOf<ProjectTakeoffTotal>()([
  'id',
  'name',
  'formula',
  'unit',
  'shown',
  'refs',
  'templateLink',
  'fromBook',
])
const FROM_BOOK_KEYS = keysOf<TakeoffTotalFromBook>()(['name', 'formula', 'unit', 'shown', 'refs'])
const REF_KEYS = keysOf<TakeoffTotalRef>()(['kind', 'name', 'id', 'fieldId'])
const LINK_KEYS = keysOf<NonNullable<ProjectTakeoffTotal['templateLink']>>()([
  'bookId',
  'templateId',
])
const REF_KINDS: readonly unknown[] = ['family', 'tab', 'field', 'value', 'total']

function refsErrors(refs: unknown, where: string): string[] {
  if (refs === undefined) return []
  if (!Array.isArray(refs) || !refs.length) return [`${where} needs a list of references, or none.`]
  const fine = refs.every(
    (ref) =>
      isPlainObject(ref) &&
      !unsupportedKeys(ref, REF_KEYS).length &&
      REF_KINDS.includes(ref.kind) &&
      isNonBlankText(ref.name) &&
      isSafeId(ref.id) &&
      (ref.fieldId === undefined || isSafeId(ref.fieldId)),
  )
  return fine ? [] : [`${where} has a reference that is not valid.`]
}

function textsErrors(value: Record<string, unknown>, where: string): string[] {
  const errors: string[] = []
  if (!isNonBlankText(value.name)) errors.push(`${where} needs a name.`)
  if (typeof value.formula !== 'string') errors.push(`${where} needs its formula.`)
  if (value.unit !== undefined && !isNonBlankText(value.unit))
    errors.push(`${where} has a unit that is not text.`)
  if (typeof value.shown !== 'boolean') errors.push(`${where} needs to say whether it shows.`)
  return [...errors, ...refsErrors(value.refs, where)]
}

/** The errors of a list of totals: exact keys, ids and names once each (a formula reads by name). */
export function takeoffTotalsErrors(value: unknown, where = 'A project’s totals'): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length) return [`${where} must be a list, or absent.`]
  const errors: string[] = []
  const ids = new Set<unknown>()
  const names = new Set<string>()
  value.forEach((entry: unknown, at) => {
    const here = `Total ${at + 1}`
    if (!isPlainObject(entry)) {
      errors.push(`${here} must be an object.`)
      return
    }
    if (unsupportedKeys(entry, TOTAL_KEYS).length) errors.push(`${here} has unsupported fields.`)
    if (!isSafeId(entry.id)) errors.push(`${here} needs a valid id.`)
    if (ids.has(entry.id)) errors.push(`${here} repeats an id.`)
    ids.add(entry.id)
    errors.push(...textsErrors(entry, here))
    const name = typeof entry.name === 'string' ? foldTotalName(entry.name) : ''
    if (name && names.has(name)) errors.push(`${here} repeats the name ${String(entry.name)}.`)
    names.add(name)
    const link = entry.templateLink
    if (
      link !== undefined &&
      (!isPlainObject(link) ||
        unsupportedKeys(link, LINK_KEYS).length ||
        !isSafeId(link.bookId) ||
        !isSafeId(link.templateId))
    )
      errors.push(`${here} has a link that is not valid.`)
    const from = entry.fromBook
    if (from !== undefined) {
      if (!isPlainObject(from) || unsupportedKeys(from, FROM_BOOK_KEYS).length)
        errors.push(`${here} holds what its book said in an unknown shape.`)
      else errors.push(...textsErrors(from, `${here}’s book copy`))
    }
  })
  return errors
}

/** How names of totals, families and fields are compared. */
export const foldTotalName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** What a person may edit of a total. */
export type TakeoffTotalEdit = Partial<
  Pick<TakeoffTotal, 'name' | 'formula' | 'unit' | 'shown'>
> & {
  /** With `formula`: the badges of the new text (`bindTotalRefs`); absent: none. */
  refs?: readonly TakeoffTotalRef[]
}

/** `total` with `edit`: a cleared unit (`unit: undefined` given) is gone, and refs go with the text. */
export function withTotalEdit<T extends TakeoffTotal>(total: T, edit: TakeoffTotalEdit): T {
  const next: T = { ...total }
  if (edit.name !== undefined) next.name = edit.name.trim()
  if (edit.shown !== undefined) next.shown = edit.shown
  if ('unit' in edit) {
    if (edit.unit) next.unit = edit.unit
    else delete next.unit
  }
  if (edit.formula !== undefined) {
    next.formula = edit.formula
    if (edit.refs?.length) next.refs = edit.refs
    else delete next.refs
  }
  return next
}
