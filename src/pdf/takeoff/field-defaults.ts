/**
 * A condition's and a family's field defaults as the condition dialog shows and reads them (F5
 * levels 5 and 6; stream H). A default is a constant or a formula. A formula is written in
 * `FormulaField` behind the row's ƒ button (F24); a number or length row's text box still reads a
 * leading `=` as a formula, anything else as a value of the field's kind. A condition's family
 * default is read up its folders, nearest first, as the resolver does (`CHAIN_READ_FAMILY_FIELDS`),
 * so the dialog can show "From Walls: 3 m" and the override dot.
 */
import { isFieldNames, isFieldRowsValue } from '../model/field'
import { folderChain } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import {
  type PdfField,
  type PdfFieldDefault,
  type PdfFieldKind,
  REPEAT_FIELD,
} from '../model/field'
import type { PdfMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import { fittedFieldValue } from '../commands/field-list'
import { fieldNameKey, projectFieldsOf } from './field-list'

/** A length as text and back, in the dialog's units. */
export interface FieldLengthText {
  format: (mm: number) => string
  /** Millimetres, or null when `text` is no length. */
  parse: (text: string) => number | null
}

/** The kinds of the New field menus, in their order (Fields dialog, condition dialog, F31). */
export const FIELD_KIND_LABELS: Readonly<Record<PdfFieldKind, string>> = {
  choice: 'Choice',
  number: 'Number',
  length: 'Length',
  boolean: 'Yes/no',
  rows: 'Rows',
}

/** "Field 1", "Number 2", …: the first name no field, measure or Repeat has. */
export function newFieldName(document: Pick<PdfDocument, 'records'>, kind: PdfFieldKind): string {
  const base = kind === 'choice' ? 'Field' : FIELD_KIND_LABELS[kind]
  const taken = new Set([
    fieldNameKey(REPEAT_FIELD.name),
    ...projectFieldsOf(document).map((field) => fieldNameKey(field.name)),
  ])
  for (let n = 1; ; n++) if (!taken.has(fieldNameKey(`${base} ${n}`))) return `${base} ${n}`
}

/** What a typed formula starts with in a number or length row's text box. */
export const FORMULA_MARK = '='

const YES = ['yes', 'y', 'true', 'on', '1']
const NO = ['no', 'n', 'false', 'off', '0']

/** A default as the text box shows it: `=` and the formula, or the value ("3 m", "Yes", "L1, L2"). */
export function fieldDefaultText(
  field: Pick<PdfField, 'kind'>,
  value: PdfFieldDefault | undefined,
  length: FieldLengthText,
): string {
  if (!value) return ''
  if (value.kind === 'formula') return `${FORMULA_MARK}${value.text}`
  const held = value.value
  // OP33: rows are edited in their table, and shown there.
  if (isFieldRowsValue(held) && !isFieldNames(held))
    return `${held.length} ${held.length === 1 ? 'row' : 'rows'}`
  if (isFieldNames(held)) return held.join(', ')
  if (typeof held === 'boolean') return held ? 'Yes' : 'No'
  if (typeof held === 'number') return field.kind === 'length' ? length.format(held) : String(held)
  return held
}

/**
 * The default `text` gives `field`: null for blank (none), a formula for `=…`, else a constant of
 * its kind, or the reason it is none.
 */
export function parseFieldDefaultText(
  field: Pick<PdfField, 'name' | 'kind' | 'choices' | 'several'>,
  text: string,
  length: FieldLengthText,
): { ok: true; value: PdfFieldDefault | null } | { ok: false; error: string } {
  const tidy = text.trim()
  if (!tidy) return { ok: true, value: null }
  if (tidy.startsWith(FORMULA_MARK)) {
    const formula = tidy.slice(FORMULA_MARK.length).trim()
    return formula
      ? { ok: true, value: { kind: 'formula', text: formula } }
      : { ok: false, error: 'Type a formula after =.' }
  }
  const constant = (value: PdfFieldDefault & { kind: 'constant' }) => ({ ok: true as const, value })
  switch (field.kind) {
    case 'rows':
      return { ok: false, error: `${field.name} holds rows, set in its table.` }
    case 'number': {
      const number = Number(tidy.replace(/,/g, ''))
      return Number.isFinite(number)
        ? constant({ kind: 'constant', value: number })
        : { ok: false, error: `${field.name} needs a number.` }
    }
    case 'length': {
      const mm = length.parse(tidy)
      return mm === null
        ? { ok: false, error: `${field.name} needs a length.` }
        : constant({ kind: 'constant', value: mm })
    }
    case 'boolean': {
      const key = tidy.toLowerCase()
      if (YES.includes(key)) return constant({ kind: 'constant', value: true })
      if (NO.includes(key)) return constant({ kind: 'constant', value: false })
      return { ok: false, error: `${field.name} is Yes or No.` }
    }
    case 'choice': {
      const names = field.several ? tidy.split(',').map((name) => name.trim()) : [tidy]
      const fitted = fittedFieldValue(field, field.several ? names : tidy)
      // Every name typed must be a choice: one unknown refuses the whole list.
      const known = new Set(names.filter(Boolean).map((name) => name.toLowerCase())).size
      return fitted !== undefined && (!Array.isArray(fitted) || fitted.length === known)
        ? constant({ kind: 'constant', value: fitted })
        : { ok: false, error: `${field.name} has no such choice.` }
    }
  }
}

/** The nearest family at or above `folderId` with a default of `fieldId`, and that default. */
export function familyFieldDefault(
  folders: readonly PdfTakeoffFolder[],
  folderId: string | null | undefined,
  fieldId: string,
): { folder: PdfTakeoffFolder; value: PdfFieldDefault } | undefined {
  for (const folder of folderChain(folders, folderId)) {
    const value = folder.family?.fieldDefaults?.[fieldId]
    if (value) return { folder, value }
  }
  return undefined
}

/** The nearest family at or above `folderId` that ignores zones for `fieldId` (F9). */
export function familyFieldOptOut(
  folders: readonly PdfTakeoffFolder[],
  folderId: string | null | undefined,
  fieldId: string,
): PdfTakeoffFolder | undefined {
  return folderChain(folders, folderId).find((folder) =>
    folder.family?.fieldZoneOptOut?.includes(fieldId),
  )
}

/** The nearest family at or above `folderId` with a bar list of its own (F19), and that list. */
export function familyBarFields(
  folders: readonly PdfTakeoffFolder[],
  folderId: string | null | undefined,
): { folder: PdfTakeoffFolder; ids: string[] } | undefined {
  for (const folder of folderChain(folders, folderId)) {
    const ids = folder.family?.barFields
    if (ids) return { folder, ids }
  }
  return undefined
}

/**
 * The number and length fields a condition or family shows in the bar (F19): its own list
 * (`barFields`), else the nearest family's above `folderId`, else the rule from before the switch:
 * every field it or a family above gives a constant default, its own first. A formula default is
 * worked out, not typed, so by the rule it stays in the Inspector.
 */
export function barFieldIdsOf(
  folders: readonly PdfTakeoffFolder[],
  holder: Pick<PdfMeasurementType, 'barFields' | 'fieldDefaults'> | undefined,
  folderId: string | null | undefined,
): string[] {
  if (holder?.barFields) return [...holder.barFields]
  const inherited = familyBarFields(folders, folderId)
  if (inherited) return [...inherited.ids]
  const ids: string[] = []
  const defaults = [
    holder?.fieldDefaults,
    ...folderChain(folders, folderId).map((folder) => folder.family?.fieldDefaults),
  ]
  for (const each of defaults)
    for (const [fieldId, value] of Object.entries(each ?? {}))
      if (value.kind === 'constant' && !ids.includes(fieldId)) ids.push(fieldId)
  return ids
}

/**
 * Where field `fieldId` holds a formula default (Default, a family, a condition), or null. A field the
 * drawing reads takes none (F25), so the Fields dialog refuses "Drawing reads it" while one is held:
 * it would never run.
 */
export function heldFormulaDefault(
  document: Pick<PdfDocument, 'records'>,
  field: Pick<PdfField, 'id' | 'default'>,
): string | null {
  if (field.default?.kind === 'formula') return 'its Default'
  const { takeoffFolders, measurementTypes } = document.records
  const family = takeoffFolders.find(
    (folder) => folder.family?.fieldDefaults?.[field.id]?.kind === 'formula',
  )
  if (family) return family.name
  return (
    measurementTypes.find((type) => type.fieldDefaults?.[field.id]?.kind === 'formula')?.name ??
    null
  )
}
