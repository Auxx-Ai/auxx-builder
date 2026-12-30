/**
 * How a condition or a PDF family is measured, in the editor's words
 * (`src/takeoff/setup-model.ts`), and the fields its pickers offer.
 */
import { applySimplePreset } from '../model/condition-inputs'
import { familyValuesFor, sameSaved } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import type { PdfConditionFamily, PdfScheduleTarget, PdfTakeoffKind } from '../model/takeoff'
import {
  type FamilyNames,
  familyTreeRows,
  NO_FAMILY_NAMES,
  shownFamilyName,
} from '../../takeoff/family-label'
import type { FamilyPickerFamily } from '../../ui/family-picker'
import { takeoffTreeRows } from '../model/takeoff-tree'
import type { SetupFieldOption, SetupRules, SetupRulesDraft } from '../../takeoff/setup-model'
import { familyTreeOf } from './family-rows'
import { projectFieldsOf } from './field-list'

/**
 * A family as the dialog's draft condition, of which only its family fields are edited (WE8: a
 * family places a condition and holds field defaults). It carries no pricing, and the family's own
 * marks (`extra`, `classRecord`) stay with the family: `familyOfDraft` is given them back.
 */
export function familyDraftType(
  kind: PdfTakeoffKind,
  family: PdfConditionFamily | undefined,
): PdfMeasurementType {
  const type = {
    ...defaultMeasurementType(kind),
    ...(structuredClone(family ?? {}) as Partial<PdfMeasurementType>),
  }
  delete (type as { shadeBySize?: unknown }).shadeBySize
  // The family's, not a condition's: `familyOfDraft` gives it back.
  delete (type as { drawnAs?: unknown }).drawnAs
  delete (type as { extra?: unknown }).extra
  delete (type as { classRecord?: unknown }).classRecord
  return type
}

/**
 * What OK saves on a family: the family fields of its draft, and what the dialog holds beside it:
 * the Extras mark (WE23) and the class record the family already had, never a pricing.
 */
export function familyOfDraft(
  type: PdfMeasurementType,
  own: {
    ramp: string | null
    scheduleKinds: readonly PdfScheduleTarget[]
    drawnAs?: PdfConditionFamily['drawnAs']
    extra?: boolean
    classRecord?: PdfConditionFamily['classRecord']
  },
): PdfConditionFamily {
  const { ramp, scheduleKinds, drawnAs, extra, classRecord } = own
  return {
    ...(drawnAs ? { drawnAs } : {}),
    ...(extra ? { extra: true as const } : {}),
    ...(classRecord ? { classRecord } : {}),
    // takeoff-fields.md F5 level 6, F9: the family's field defaults and opt-outs.
    ...(type.fieldDefaults ? { fieldDefaults: type.fieldDefaults } : {}),
    ...(type.fieldZoneOptOut?.length ? { fieldZoneOptOut: type.fieldZoneOptOut } : {}),
    ...(type.fieldVaryingDefaults?.length
      ? { fieldVaryingDefaults: type.fieldVaryingDefaults }
      : {}),
    ...(type.barFields ? { barFields: type.barFields } : {}),
    ...(type.hiddenQuantities ? { hiddenQuantities: type.hiddenQuantities } : {}),
    ...(type.guideEntryIds ? { guideEntryIds: type.guideEntryIds } : {}),
    ...(type.drawFrom ? { drawFrom: type.drawFrom } : {}),
    ...(type.measureTo && type.measureTo !== 'inside' ? { measureTo: type.measureTo } : {}),
    ...(type.perimeterReads ? { perimeterReads: type.perimeterReads } : {}),
    ...(ramp ? { shadeBySize: { color: ramp } } : {}),
    ...(scheduleKinds.length ? { scheduleKinds: [...scheduleKinds] } : {}),
  }
}

/** `type` as the editor edits it. */
export function setupOfType(
  type: Pick<PdfMeasurementType, 'measureTo' | 'drawFrom' | 'perimeterReads' | 'hostConditionId'>,
): SetupRulesDraft {
  const { band, countWidth, countLength, slope } = type.drawFrom ?? {}
  const rules: SetupRules = {
    ...(type.measureTo ? { measureTo: type.measureTo } : {}),
    ...(band ? { band } : {}),
    ...(countWidth ? { countWidth } : {}),
    ...(countLength ? { countLength } : {}),
    ...(slope ? { slope } : {}),
    ...(type.perimeterReads ? { perimeterReads: type.perimeterReads } : {}),
    ...(type.hostConditionId ? { hostConditionId: type.hostConditionId } : {}),
  }
  return { rules }
}

/** `setup` written on `type`, a condition's draft or a family as one; each rule a value or none. */
export function applySetup(type: PdfMeasurementType, setup: SetupRulesDraft): void {
  const { measureTo, perimeterReads, band, countWidth, countLength, slope } = setup.rules
  if (measureTo && measureTo !== 'inside') type.measureTo = measureTo
  else delete type.measureTo
  if (perimeterReads) type.perimeterReads = perimeterReads
  else delete type.perimeterReads
  if (setup.rules.hostConditionId) type.hostConditionId = setup.rules.hostConditionId
  else delete type.hostConditionId
  const drawFrom = {
    ...(band ? { band } : {}),
    ...(countWidth ? { countWidth } : {}),
    ...(countLength ? { countLength } : {}),
    ...(slope ? { slope } : {}),
  }
  if (Object.keys(drawFrom).length) type.drawFrom = drawFrom
  else delete type.drawFrom
}

/**
 * The fields the drawing can read (F8) for a rule's picker: the numbers and lengths of `inContext`
 * that hold a typed value, since a formula never moves geometry (F25) and a quantity is no size, and
 * whatever `named` already picks, wherever it stands, so a picked field still reads by its name.
 */
export function ruleFieldOptions(
  document: Pick<PdfDocument, 'records'>,
  inContext: readonly PdfField[],
  named: readonly string[],
): SetupFieldOption[] {
  const offered = inContext.filter(
    (field) =>
      (field.kind === 'number' || field.kind === 'length') &&
      !field.quantity &&
      field.default?.kind !== 'formula',
  )
  const held = projectFieldsOf(document).filter(
    (field) => named.includes(field.id) && !offered.some((entry) => entry.id === field.id),
  )
  // OP20: rows are no size a condition picks.
  return [...offered, ...held].flatMap((field) =>
    field.kind === 'rows' ? [] : [{ value: field.id, label: field.name, kind: field.kind }],
  )
}

/**
 * The Family pickers' families (the condition dialog, the quick condition form): each family by its
 * own name under its parents' names, as the tree shows them (WB75); a top family's trade (two
 * templates, WB44) said after the name. Neither says anything of price (PO1, PO25).
 */
export function familyPickerFamilies(
  records: PdfDocument['records'],
  names: FamilyNames = NO_FAMILY_NAMES,
): FamilyPickerFamily[] {
  const rows = familyTreeRows(takeoffTreeRows(records), familyTreeOf(records, names), (row) =>
    row.kind === 'folder' ? shownFamilyName(row.folder, names) : row.name,
  )
  const pathOf = new Map<string, readonly string[]>()
  const out: FamilyPickerFamily[] = []
  for (const row of rows) {
    if (row.kind !== 'folder') continue
    const path = row.parentId ? [...(pathOf.get(row.parentId) ?? [])] : []
    pathOf.set(row.id, [...path, row.name])
    const link = row.folder.templateLink
    const trade = row.depth === 0 && link ? names.tradeOf(link) : undefined
    out.push({ id: row.id, name: row.name, path, ...(trade ? { note: trade } : {}) })
  }
  return out
}

/**
 * Draft `type` moved from family folder `from` to `to` (WB22): what the old family gave goes, what
 * the new one gives comes, and with none it starts from the simple preset, never with a family's
 * values left behind.
 */
export function takeFamilyOf(
  type: PdfMeasurementType,
  folders: PdfDocument['records']['takeoffFolders'],
  from: string | null,
  to: string | null,
): void {
  const record = type as unknown as Record<string, unknown>
  for (const [field, value] of Object.entries(familyValuesFor(folders, from, type.kind)))
    if (sameSaved(record[field], value)) delete record[field]
  Object.assign(type, familyValuesFor(folders, to, type.kind))
  applySimplePreset(type, { takeoffFolders: folders })
}
