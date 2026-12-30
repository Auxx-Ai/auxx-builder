/**
 * A condition's sizes on fields: what a size typed through the older words (a `quantities` patch
 * from a tool, a schedule, a quick condition) does to a condition, and what the drawing reads from
 * a field.
 *
 * Depth, Height, Deduct and Waste are the project fields of the fixed ids (`FIXED_INPUT_IDS`), made
 * in the list when first needed; a condition's size is its constant default of that field
 * (`fieldDefaults`), its family's read up the folder chain and never copied onto it. Volume, Wall
 * area and Contact area are fields with formula defaults (`presetFormulas`). A dimension's type has
 * no condition and keeps writing its `quantities`.
 */
import {
  FIXED_INPUT_NAMES,
  type FixedFormula,
  type FixedFieldKey,
  type FixedInputKey,
  presetFormulas,
  wasteFormulas,
} from '../../project-records/fixed-fields'
import { setUsedInFolder } from './category'
import { folderChain } from './condition-family'
import type { PdfField, PdfFieldDefault, PdfFieldDefaults } from './field'
import { PROTECTED_MEASURE_FIELD_NAMES, REPEAT_FIELD } from './field'
import {
  conditionDefaultOf,
  conditionNumberOf,
  fixedFieldId,
  isSizedCountType,
  type PdfDrawFrom,
  type PdfMeasurementType,
  type PdfSizeSetup,
} from './measurement-type'
import { freeName } from './names'
import { isTakeoffKind, type PdfTakeoffFolder } from './takeoff'
import {
  COUNTS_AS_NAMES,
  FIXED_INPUT_IDS,
  PLACEMENT_NAMES,
} from '../../project-records/fixed-fields'

/** The records a condition's sizes are written in: the project's fields and its folders. */
export interface PdfSizeRecords {
  fields: PdfField[]
  takeoffFolders: readonly PdfTakeoffFolder[]
}

/** Counts as's list entry (VF3): a choice, on objects. */
const COUNTS_AS_FIELD_SHAPE: Pick<PdfField, 'kind' | 'choices' | 'appliesTo' | 'default'> = {
  default: { kind: 'constant', value: COUNTS_AS_NAMES.areaAndVolume },
  kind: 'choice',
  choices: (Object.entries(COUNTS_AS_NAMES) as [string, string][]).map(([id, name]) => ({
    id: `counts-as-${id}`,
    name,
  })),
  appliesTo: 'objects',
}

/** Placement's list entry (TP1): a choice, on objects, At plane unless something says otherwise. */
const PLACEMENT_FIELD_SHAPE: Pick<PdfField, 'kind' | 'choices' | 'appliesTo' | 'default'> = {
  default: { kind: 'constant', value: PLACEMENT_NAMES.atPlane },
  kind: 'choice',
  choices: (Object.entries(PLACEMENT_NAMES) as [string, string][]).map(([id, name]) => ({
    id: `placement-${id}`,
    name,
  })),
  appliesTo: 'objects',
}

/** The system Levels field's list entry (PLV1): always copies, always splits rows; the project lists it. */
const LEVELS_FIELD_SHAPE: Pick<PdfField, 'kind' | 'choices' | 'several' | 'splitRows'> = {
  kind: 'choice',
  choices: [],
  several: 'copies',
  splitRows: true,
}

const constant = (value: number): PdfFieldDefault => ({ kind: 'constant', value })

/** `name`, or `name (2)`… where the list (or a built-in field) already has it. */
const freeFieldName = (fields: readonly PdfField[], name: string): string =>
  freeName(
    name,
    new Set([
      ...fields.map((field) => field.name.trim().toLowerCase()),
      ...PROTECTED_MEASURE_FIELD_NAMES.map((entry) => entry.toLowerCase()),
      REPEAT_FIELD.name.toLowerCase(),
    ]),
    { keepFree: true, trim: 'none' },
  )

const nextOrder = (fields: readonly PdfField[]) =>
  fields.reduce((top, field) => Math.max(top, field.order + 1), 0)

/**
 * The project field of fixed size `key` (M5): the one `fixedFieldId` finds, else a new one on the
 * fixed id, added to the list.
 */
export function fixedFieldOf(records: PdfSizeRecords, key: FixedFieldKey): PdfField {
  records.fields ??= []
  const id = fixedFieldId(records.fields, key)
  const found = id ? records.fields.find((field) => field.id === id) : undefined
  if (found) return found
  const field: PdfField = {
    id: FIXED_INPUT_IDS[key],
    name: freeFieldName(records.fields, FIXED_INPUT_NAMES[key]),
    kind: key === 'wastePercent' || key === 'sideSlope' ? 'number' : 'length',
    order: nextOrder(records.fields),
    ...(key === 'countsAs' ? COUNTS_AS_FIELD_SHAPE : {}),
    ...(key === 'placement' ? PLACEMENT_FIELD_SHAPE : {}),
    ...(key === 'levels' ? LEVELS_FIELD_SHAPE : {}),
    ...(key === 'sideSlope' ? { appliesTo: 'both' as const, unit: 'run per rise' } : {}),
  }
  records.fields.push(field)
  return field
}

/**
 * Counts as's definition for a document that has not used it yet (VF16: a system setting always
 * exists): the list's, else what `fixedFieldOf` would add, leaving `fields` alone. Written once
 * something sets it.
 */
export const countsAsFieldOf = (fields: readonly PdfField[] | undefined): PdfField =>
  fixedFieldOf({ fields: [...(fields ?? [])], takeoffFolders: [] }, 'countsAs')

/** Side slope's definition, as `countsAsFieldOf` (VF16); `VF-4`. */
export const sideSlopeFieldOf = (fields: readonly PdfField[] | undefined): PdfField =>
  fixedFieldOf({ fields: [...(fields ?? [])], takeoffFolders: [] }, 'sideSlope')

/** Placement's definition, as `countsAsFieldOf` (TP1). */
export const placementFieldOf = (fields: readonly PdfField[] | undefined): PdfField =>
  fixedFieldOf({ fields: [...(fields ?? [])], takeoffFolders: [] }, 'placement')

/** Offset's definition, as `countsAsFieldOf` (TP1): a length, so a negative is `fieldAllowsNegative`'s. */
export const offsetFieldOf = (fields: readonly PdfField[] | undefined): PdfField =>
  fixedFieldOf({ fields: [...(fields ?? [])], takeoffFolders: [] }, 'offset')

/**
 * The system Levels field's definition (PLV1): the list's, else what `fixedFieldOf` would add, leaving
 * `fields` alone. It always exists, as Placement does, and is written once something sets it.
 */
export const levelsFieldOf = (fields: readonly PdfField[] | undefined): PdfField =>
  fixedFieldOf({ fields: [...(fields ?? [])], takeoffFolders: [] }, 'levels')

/**
 * TP1: Placement and Offset made in the list where `ids` name them, for whatever names a field by id
 * besides a value (a family's defaults, an opt-out, the bar's list, a hidden column), since they are
 * offered before anything set them.
 */
export function ensureViewingFields(records: PdfSizeRecords, ids: Iterable<string>): void {
  for (const id of ids) {
    if (id === FIXED_INPUT_IDS.placement) fixedFieldOf(records, 'placement')
    if (id === FIXED_INPUT_IDS.offset) fixedFieldOf(records, 'offset')
  }
}

/** The field of the list a preset formula is: on its id, else of its name and quantity. */
function foundFormulaField(
  fields: PdfSizeSetup['fields'],
  formula: FixedFormula,
): PdfField | undefined {
  const kind = formula.quantity === 'length' ? 'length' : 'number'
  const quantity = kind === 'number' && formula.quantity !== 'number' ? formula.quantity : undefined
  const name = formula.name.toLowerCase()
  const list = (fields ?? []) as readonly PdfField[]
  return (
    list.find((field) => field.id === formula.id) ??
    list.find(
      (field) =>
        field.kind === kind &&
        field.quantity === quantity &&
        field.name.trim().toLowerCase() === name,
    )
  )
}

/** Every preset and with-waste formula by its id (`presetFormulas`, `wasteFormulas`). */
const PRESET_FORMULAS: ReadonlyMap<string, FixedFormula> = new Map(
  ['measure-area', 'measure-polylength', 'measure-perimeter', 'measure-count'].flatMap((kind) =>
    [...presetFormulas(kind, true), ...wasteFormulas(kind)].map(
      (formula) => [formula.id, formula] as const,
    ),
  ),
)

/**
 * The list with every field `type`'s defaults name on a fixed id (`FIXED_INPUT_IDS`) or a preset
 * formula's id: each made when missing (`fixedFieldOf`, `formulaFieldOf`), so a draft that took a
 * preset (`applySimplePreset`) saves with its fields. Run by the command that saves a condition.
 */
export function ensureSizeFields(records: PdfSizeRecords, type: PdfMeasurementType): void {
  records.fields ??= []
  ensureViewingFields(records, [...(type.fieldZoneOptOut ?? []), ...(type.barFields ?? [])])
  for (const id of Object.keys(type.fieldDefaults ?? {})) {
    if (records.fields.some((field) => field.id === id)) continue
    const key = (Object.keys(FIXED_INPUT_IDS) as FixedFieldKey[]).find(
      (entry) => FIXED_INPUT_IDS[entry] === id,
    )
    if (key) fixedFieldOf(records, key)
    else {
      const formula = PRESET_FORMULAS.get(id)
      if (formula) formulaFieldOf(records, formula)
    }
  }
}

/**
 * The project field of a preset formula (Volume, Wall area, …; F4): the one on its id, else a field
 * of its name that holds the same quantity, else a new one on its id, added to the list.
 */
export function formulaFieldOf(records: PdfSizeRecords, formula: FixedFormula): PdfField {
  records.fields ??= []
  const found = foundFormulaField(records.fields, formula)
  if (found) return found
  const kind = formula.quantity === 'length' ? 'length' : 'number'
  const quantity = kind === 'number' && formula.quantity !== 'number' ? formula.quantity : undefined
  const field: PdfField = {
    id: formula.id,
    name: freeFieldName(records.fields, formula.name),
    kind,
    order: nextOrder(records.fields),
    ...(quantity ? { quantity } : {}),
  }
  records.fields.push(field)
  return field
}

/** `type`'s own defaults with `fieldId` set (`value`) or taken off (`undefined`). */
function setOwnDefault(
  type: PdfMeasurementType,
  fieldId: string,
  value: PdfFieldDefault | undefined,
): void {
  const { [fieldId]: _replaced, ...others } = type.fieldDefaults ?? {}
  const next: PdfFieldDefaults = value ? { ...others, [fieldId]: value } : others
  if (Object.keys(next).length) type.fieldDefaults = next
  else delete type.fieldDefaults
}

/** What the families above `folderId` give field `fieldId` (F5 level 6), nearest first. */
function familyDefaultOf(
  folders: readonly PdfTakeoffFolder[],
  folderId: string | undefined,
  fieldId: string,
): PdfFieldDefault | undefined {
  for (const folder of folderChain(folders, folderId)) {
    const given = folder.family?.fieldDefaults?.[fieldId]
    if (given) return given
  }
  return undefined
}

/**
 * The preset formula fields (F4, `presetFormulas`) of `formulas` on `type`: the formula is its
 * default unless the condition or a family already gives one, and none where the field does not reach
 * the family (a Volume on Sawcuts, F64). A field missing from the list is named by the formula's id
 * (`ensureSizeFields` makes it when the condition is saved). The text stays the preset's: its names
 * mean the fixed fields whatever they are called (`fixedFieldOfName`, F61).
 */
function addFormulaDefaults(
  setup: PdfSizeSetup,
  type: PdfMeasurementType,
  formulas: readonly FixedFormula[],
  folderId = type.folderId,
): void {
  for (const formula of formulas) {
    const field = foundFormulaField(setup.fields, formula)
    const folders = (setup.takeoffFolders ?? []) as readonly PdfTakeoffFolder[]
    if (field && !setUsedInFolder(field, folders, folderId)) continue
    const id = field?.id ?? formula.id
    const given = conditionDefaultOf({ fieldDefaults: type.fieldDefaults, folderId }, id, setup)
    if (given && given.from !== 'default') continue
    setOwnDefault(type, id, { kind: 'formula', text: formula.formula })
  }
}

/** Puts a condition saved with fixed `quantities` on its fields (Depth, Height, Deduct, Waste). */
export function adoptOneList(type: PdfMeasurementType, records?: PdfSizeRecords): void {
  if (!records || !isTakeoffKind(type.kind)) return
  const { perimeterFrom, ...rest } = type.quantities
  if (perimeterFrom !== undefined && !type.perimeterReads) {
    type.perimeterReads = perimeterFrom
    type.quantities = rest
  }
  for (const key of ['depthMm', 'heightMm', 'deductMm', 'wastePercent'] as const) {
    const value = type.quantities[key]
    if (value !== undefined) writeConditionSize(records, type, key, value)
  }
}

/**
 * Sets (null: clears) a size of a condition (F5 level 5): its constant default of the fixed field,
 * the field made when missing; Waste brings its with-waste formula fields (WB60). The size it saved
 * in `quantities` goes. A dimension's type writes `quantities`, as it has no condition.
 */
export function writeConditionSize(
  records: PdfSizeRecords,
  type: PdfMeasurementType,
  key: FixedInputKey,
  value: number | null,
): void {
  const held = type.quantities as Record<string, unknown>
  if (!isTakeoffKind(type.kind)) {
    if (value === null) delete held[key]
    else held[key] = value
    return
  }
  delete held[key]
  if (value === null) {
    const id = fixedFieldId(records.fields, key)
    if (id) setOwnDefault(type, id, undefined)
    return
  }
  setOwnDefault(type, fixedFieldOf(records, key).id, constant(value))
  if (key === 'wastePercent' && value > 0) {
    addFormulaDefaults(records, type, wasteFormulas(type.kind))
    ensureSizeFields(records, type)
  }
}

/**
 * New condition's simple preset (WB49): a condition with no family starts with the formula fields
 * that read its kind's sizes (Volume, Wall area, Contact area) as its formula defaults; a family
 * that gives one already keeps it. Only `type` is changed: the fields are made when it is saved
 * (`ensureSizeFields`), and a new document holds them from the start (`createPdfDocument`).
 */
export function applySimplePreset(
  type: PdfMeasurementType,
  setup: PdfSizeSetup = {},
  folderId = type.folderId,
): void {
  if (!isTakeoffKind(type.kind)) return
  addFormulaDefaults(setup, type, presetFormulas(type.kind, isSizedCountType(type)), folderId)
}

/** A size the drawing can read from a field. */
export type DrawnSizeKey = 'thicknessMm' | 'countDiameterMm' | 'countWidthMm' | 'countLengthMm'

export const DRAWN_SIZE_KEYS: readonly DrawnSizeKey[] = [
  'thicknessMm',
  'countDiameterMm',
  'countWidthMm',
  'countLengthMm',
]

/** Which of `PdfDrawFrom` feeds `key` on `type`, as `applyDrawFrom` reads it; null when none can. */
function drawnSlot(type: PdfMeasurementType, key: DrawnSizeKey): keyof PdfDrawFrom | null {
  if (key === 'thicknessMm') return type.kind === 'measure-polylength' ? 'band' : null
  if (type.kind !== 'measure-count') return null
  if (key === 'countDiameterMm') return type.countShape === 'round' ? 'countWidth' : null
  if (type.countShape !== 'rectangular') return null
  return key === 'countWidthMm' ? 'countWidth' : 'countLength'
}

/** Whether field `fieldId` of the list can hold a size (a length or a number; unknown: yes). */
const holdsSize = (setup: PdfSizeSetup, fieldId: string) => {
  const kind = setup.fields?.find((field) => field.id === fieldId)?.kind
  return kind === undefined || kind === 'length' || kind === 'number'
}

/**
 * Sets a size where the drawing reads it (WB57, F8), so `applyDrawFrom` keeps it and it is typed
 * once: on the field the condition draws from, as the condition's default of it (the family's own
 * value left to the family). With no such field, on the size alone. `folderId` is where it goes,
 * for a draft not placed yet.
 */
export function writeDrawnSize(
  records: PdfSizeSetup,
  type: PdfMeasurementType,
  key: DrawnSizeKey,
  value: number,
  folderId = type.folderId,
  given?: Readonly<Record<string, unknown>>,
): void {
  type[key] = value
  const folders = (records.takeoffFolders ?? []) as readonly PdfTakeoffFolder[]
  const family = folderChain(folders, folderId).find((folder) => folder.family?.drawFrom)
  const drawFrom = type.drawFrom ?? family?.family?.drawFrom
  const slot = drawnSlot(type, key)
  const id = slot ? drawFrom?.[slot] : undefined
  // `given`: defaults the same edit names, which say the field's value already (a dialog's draft).
  if (!id || !holdsSize(records, id) || (given && Object.hasOwn(given, id))) return
  const fromFamily = familyDefaultOf(folders, folderId, id)
  const same = fromFamily?.kind === 'constant' && fromFamily.value === value
  setOwnDefault(type, id, same ? undefined : constant(value))
}

/**
 * A condition joining a family keeps the sizes it was drawn at (WB69): where the family's drawing
 * reads one from a field, the condition's size is its own default of that field unless the family
 * gives the same.
 */
export function keepDrawnSizes(
  setup: PdfSizeSetup,
  type: PdfMeasurementType,
  drawFrom: PdfDrawFrom | undefined,
  folderId = type.folderId,
): void {
  const folders = (setup.takeoffFolders ?? []) as readonly PdfTakeoffFolder[]
  for (const key of DRAWN_SIZE_KEYS) {
    const value = type[key]
    const slot = drawnSlot(type, key)
    const id = slot ? drawFrom?.[slot] : undefined
    if (!id || typeof value !== 'number' || !holdsSize(setup, id)) continue
    if (type.fieldDefaults?.[id]) continue
    const given = familyDefaultOf(folders, folderId, id)
    if (given?.kind === 'constant' && given.value === value) continue
    setOwnDefault(type, id, constant(value))
  }
}

/** Whether a sized count has its footprint. */
const hasFootprint = (type: PdfMeasurementType) =>
  type.countShape === 'round'
    ? (type.countDiameterMm ?? 0) > 0
    : type.countShape === 'rectangular' &&
      (type.countWidthMm ?? 0) > 0 &&
      (type.countLengthMm ?? 0) > 0

/** A size a condition leaves blank (WB77); no `fieldId`: its footprint. */
export interface BlankConditionSize {
  name: string
  fieldId?: string
}

/** Whether a required size given `given` is still blank (WB77): nothing, or a number not above 0. */
export const requiredSizeBlank = (given: PdfFieldDefault | undefined): boolean =>
  !given || (given.kind === 'constant' && typeof given.value === 'number' && !(given.value > 0))

/**
 * The required fields (`PdfField.required`) condition `type` uses: those whose Used by names its
 * family (U1), and the field its drawing reads.
 */
export function conditionRequiredFields(
  records: PdfSizeSetup,
  type: Partial<Pick<PdfMeasurementType, 'folderId' | 'drawFrom'>>,
): PdfField[] {
  const folders = (records.takeoffFolders ?? []) as readonly PdfTakeoffFolder[]
  const chain = folderChain(folders, type.folderId).map((folder) => folder.id)
  const drawn = new Set(Object.values(type.drawFrom ?? {}))
  return ((records.fields ?? []) as readonly PdfField[]).filter(
    (field) =>
      field.required &&
      (drawn.has(field.id) || !!field.usedBy?.some((folderId) => chain.includes(folderId))),
  )
}

/**
 * The sizes `type` leaves blank (WB77): each required field it uses with no value before objects,
 * and a count's footprint where it requires sizes at all, since a footprint is drawn on the
 * condition and no field holds it. A condition with no required field asks for nothing, so a saved
 * book's conditions do not change; a stair or an embed, counted with no size, stays as it is too.
 */
export function blankConditionSizes(
  records: PdfSizeSetup,
  type: PdfMeasurementType,
): BlankConditionSize[] {
  const required = conditionRequiredFields(records, type)
  if (!required.length) return []
  const blank: BlankConditionSize[] = required
    .filter((field) => requiredSizeBlank(conditionDefaultOf(type, field.id, records)?.default))
    .map(({ id, name }) => ({ name, fieldId: id }))
  if (type.kind === 'measure-count' && !hasFootprint(type)) blank.push({ name: 'Width × Length' })
  return blank
}

/** What a condition's name would fill (WB80); `fieldId`: the field; none: its footprint. */
export interface NameSizeFill {
  text: string
  sizes: { name: string; mm: number; fieldId?: string }[]
}

/**
 * What `name` reads for the sizes `type` leaves blank (WB80), or null. A Linear's first side is its
 * band's Width and its second the Height field (Depth, on beams); a Count's two sides its footprint;
 * an Area's one side its Depth field. A size already set stays: only what is blank is filled.
 */
export function nameSizeFill(
  records: PdfSizeSetup,
  type: PdfMeasurementType,
  size: { text: string; sides: readonly number[] } | null,
): NameSizeFill | null {
  const blank = blankConditionSizes(records, type)
  if (!size || !blank.length) return null
  const [first, second] = size.sides
  const fieldOf = (id: string | undefined) => blank.find((entry) => id && entry.fieldId === id)
  const out = (entries: readonly [BlankConditionSize | undefined, number | undefined][]) => {
    const sizes = entries.flatMap(([entry, mm]) =>
      entry && mm !== undefined ? [{ name: entry.name, mm, fieldId: entry.fieldId }] : [],
    )
    return sizes.length ? { text: size.text, sizes } : null
  }
  const fixed = (key: FixedInputKey) => fixedFieldId(records.fields, key) ?? FIXED_INPUT_IDS[key]
  if (type.kind === 'measure-polylength')
    return out([
      [fieldOf(type.drawFrom?.band), first],
      [fieldOf(fixed('heightMm')), second],
    ])
  if (type.kind === 'measure-count') {
    if (second === undefined || hasFootprint(type)) return null
    return {
      text: size.text,
      sizes: [
        { name: 'Width', mm: first },
        { name: 'Length', mm: second },
      ],
    }
  }
  if (type.kind === 'measure-area' && second === undefined)
    return out([[fieldOf(fixed('depthMm')), first]])
  return null
}

/** Sets field `fieldId` of `type` as the condition's value (`writeDrawnSize`'s, with no drawing). */
export function writeInputValue(type: PdfMeasurementType, fieldId: string, value: number): void {
  setOwnDefault(type, fieldId, constant(value))
}

/**
 * Takes the family's value of field `fieldId` again (WB69, F5: Reset steps one level down), the
 * drawing with it. False where the condition held no value of its own.
 */
export function resetInputToFamily(
  records: PdfSizeSetup,
  type: PdfMeasurementType,
  fieldId: string,
): boolean {
  if (type.fieldDefaults?.[fieldId] === undefined) return false
  setOwnDefault(type, fieldId, undefined)
  applyDrawFrom(records, type)
  return true
}

/** The value a field gives the drawing: the condition's number before objects, above zero. */
function drawnValue(
  records: PdfSizeSetup,
  type: PdfMeasurementType,
  id: string | undefined,
  folderId: string | undefined,
): number | undefined {
  if (!id) return undefined
  const value = conditionNumberOf({ fieldDefaults: type.fieldDefaults, folderId }, id, records)
  return value !== undefined && value > 0 ? value : undefined
}

/**
 * The drawing's values from the fields a condition names (WB57, F8): band thickness, W × L or
 * diameter and slope, written through so a value is typed once and every reader stays as it is.
 * A row's own value does not redraw: the thickness of a band stays the condition's (A20). The slope
 * field is in degrees. `folderId` is where it goes, for a draft not placed yet. Returns whether
 * anything changed.
 */
export function applyDrawFrom(
  records: PdfSizeSetup,
  type: PdfMeasurementType,
  folderId = type.folderId,
): boolean {
  const drawFrom = type.drawFrom
  if (!drawFrom) return false
  let changed = false
  const write = (key: keyof PdfMeasurementType, value: number | undefined) => {
    const record = type as unknown as Record<string, unknown>
    if (value === undefined || record[key] === value) return
    record[key] = value
    changed = true
  }
  const drawn = (id: string | undefined) => drawnValue(records, type, id, folderId)
  if (type.kind === 'measure-polylength') write('thicknessMm', drawn(drawFrom.band))
  if (type.kind === 'measure-count') {
    const width = drawn(drawFrom.countWidth)
    if (type.countShape === 'round') write('countDiameterMm', width)
    if (type.countShape === 'rectangular') {
      write('countWidthMm', width)
      write('countLengthMm', drawn(drawFrom.countLength))
    }
  }
  const degrees = drawn(drawFrom.slope)
  if (degrees !== undefined && degrees < 90) {
    const radians = (degrees * Math.PI) / 180
    if (type.quantities.slopeRad !== radians) {
      type.quantities.slopeRad = radians
      changed = true
    }
  }
  return changed
}
