/**
 * One list of Inputs: what became of a condition's fixed Thickness (once Depth), Height, Deduct and
 * Waste, shared by the PDF app, the estimator and the takeoff fixture builder
 * (`src/pdf/test-support/takeoff-fields-fixture.ts`). Kept outside `src/persistence` and `src/pdf`
 * because both need it and the library may not import the PDF app. Pure; imports nothing of `src`.
 *
 * **The ids are fixed.** A project sheet's records are upgraded with no setup in hand, and a member
 * PDF's copy of a project condition is replaced by the project's: an object's own value must land
 * under the same id whatever its condition looks like. So `input-height` in an object's values is
 * what `overrides.quantities.heightMm` was, on any condition.
 *
 * **What cannot convert stays as it was** (the money rule, README "WB-T12's upgrade"):
 * - a condition holding an input named as a fixed field: the two values are different numbers, and
 *   each was read by something, so the whole condition keeps its `quantities`;
 * - Waste on a condition an assembly prices: the plan drops it, and that removes the with-waste
 *   figures people read, so it stays saved until the owner says;
 * - Slope: a radian cannot pass through a degree input and come back the same number, so it stays
 *   until a family names the input;
 * - a Perimeter from on one object, and every fixed field of a dimension's type (no condition).
 */

const lower = (text: unknown) => (typeof text === 'string' ? text.trim().toLowerCase() : '')

/** The fixed fields that became inputs. */
export const FIXED_INPUT_KEYS = ['depthMm', 'heightMm', 'deductMm', 'wastePercent'] as const
export type FixedInputKey = (typeof FIXED_INPUT_KEYS)[number]

/**
 * The system settings: fixed fields as Waste is, but no size, so they are in `FIXED_INPUT_IDS` and
 * not in `FIXED_INPUT_KEYS` (what the old `quantities` held).
 */
export type FixedSettingKey = 'countsAs' | 'sideSlope' | 'placement' | 'offset' | 'levels'
/** Any fixed field. */
export type FixedFieldKey = FixedInputKey | FixedSettingKey

/** The input each became, the same id everywhere. */
export const FIXED_INPUT_IDS: Readonly<Record<FixedFieldKey, string>> = {
  depthMm: 'input-depth',
  heightMm: 'input-height',
  deductMm: 'input-deduct',
  wastePercent: 'input-waste',
  countsAs: 'input-counts-as',
  sideSlope: 'input-side-slope',
  placement: 'input-placement',
  offset: 'input-offset',
  levels: 'input-levels',
}

export const FIXED_INPUT_NAMES: Readonly<Record<FixedFieldKey, string>> = {
  depthMm: 'Thickness',
  heightMm: 'Height',
  deductMm: 'Deduct',
  wastePercent: 'Waste',
  countsAs: 'Counts as',
  sideSlope: 'Side slope',
  placement: 'Placement',
  offset: 'Offset',
  levels: 'Levels',
}

/**
 * What `input-depth` was called until PO13. A saved list may still hold it, a saved formula or map
 * may still read it, and the upgrades of older files keep writing it, so they give what they always
 * gave. Offered in no picker.
 */
export const OLD_DEPTH_NAME = 'Depth'

/**
 * The other name of the one size a measure of `name` may go by (PO13): Thickness for Depth, Depth for
 * Thickness; undefined for any other name. A drawing's own Depth stays that (a schedule's, a hand
 * row's as saved), so a read of either name that finds none of it takes the other.
 */
export function thicknessAlias(name: string): string | undefined {
  const key = lower(name)
  if (key === lower(OLD_DEPTH_NAME)) return FIXED_INPUT_NAMES.depthMm
  if (key === lower(FIXED_INPUT_NAMES.depthMm)) return OLD_DEPTH_NAME
  return undefined
}

/** Counts as's id (VF3): a choice field that runs no formula (VF17) and no zone sets (VF18). */
export const COUNTS_AS_FIELD_ID = FIXED_INPUT_IDS.countsAs

/** Counts as's values, by the names a value of the choice field holds (VF3). */
export const COUNTS_AS_NAMES = {
  areaAndVolume: 'Area and volume',
  volumeOnly: 'Volume only',
  void: 'Void',
} as const
export type CountsAsKey = keyof typeof COUNTS_AS_NAMES

/**
 * Side slope's id: a number on an edge (F10, `PdfMeasureVertex.fields`), or a default for all of
 * them: the run per unit of rise, so 2 is 2:1 and 0 or none is vertical. `sideSlopeRadians` turns
 * it into `SlabSoffitRegionInput.edgeRadians`.
 */
export const SIDE_SLOPE_FIELD_ID = FIXED_INPUT_IDS.sideSlope

/**
 * Placement's id: where an object's solid sits in the 3D tile against the area it overlaps. A
 * choice that runs no formula and no zone sets, as Counts as.
 */
export const PLACEMENT_FIELD_ID = FIXED_INPUT_IDS.placement

/** Placement's values, by the names a value of the choice field holds (TP1). */
export const PLACEMENT_NAMES = {
  atPlane: 'At plane',
  under: 'Under',
  on: 'On',
} as const
export type PlacementKey = keyof typeof PLACEMENT_NAMES

/**
 * Offset's id (TP1): how far a solid moves from where its Placement puts it, up as positive, blank
 * as 0. A length that may be negative (TP5), set like any field: a zone may set it, a formula may
 * give it.
 */
export const OFFSET_FIELD_ID = FIXED_INPUT_IDS.offset

/**
 * The one Levels field's id: always a choice field in copies mode that splits rows, found by this
 * id and never by its shape or name. The project owns its list.
 */
export const LEVELS_FIELD_ID = FIXED_INPUT_IDS.levels

/** The names a formula reads a copy's level values by (PLV17): read-only lengths, no fields. */
export const LEVEL_HEIGHT_NAME = 'Level height'
export const LEVEL_DEDUCT_NAME = 'Level deduct'
/** Whether the copy's level has a deduct, a typed 0 included, so a template can keep its own (PLV24). */
export const LEVEL_HAS_DEDUCT_NAME = 'Level has deduct'

/** Whether a formula default reads a level's values (`[Level height]` and the like, PLV17). */
export const readsLevelValue = (text: string): boolean => /\[\s*level /i.test(text)

/** Whether `name` is a level's read-only value (`LEVEL_HEIGHT_NAME`, `LEVEL_DEDUCT_NAME`). */
export const isLevelValueName = (name: string): boolean => {
  const key = lower(name).replace(/\s+/g, ' ')
  return (
    key === lower(LEVEL_HEIGHT_NAME) ||
    key === lower(LEVEL_DEDUCT_NAME) ||
    key === lower(LEVEL_HAS_DEDUCT_NAME)
  )
}

/** Whether `field` is `id`'s, whatever it is named: the fixed field, or any book's copy of it. */
const isFixedField = (field: Pick<FixedFieldLike, 'id' | 'templateLink'>, id: string): boolean =>
  field.id === id || field.templateLink?.templateId === id

/** Whether `field` is Placement: the fixed field or a book's copy (`isDepthField`). */
export const isPlacementField = (field: Pick<FixedFieldLike, 'id' | 'templateLink'>): boolean =>
  isFixedField(field, PLACEMENT_FIELD_ID)

/** Whether `field` is Offset: the fixed field or a book's copy (`isDepthField`). */
export const isOffsetField = (field: Pick<FixedFieldLike, 'id' | 'templateLink'>): boolean =>
  isFixedField(field, OFFSET_FIELD_ID)

/** Whether `field` is the system Levels field (PLV1): by its fixed id, whatever it is named. */
export const isLevelsField = (field: Pick<FixedFieldLike, 'id' | 'templateLink'>): boolean =>
  isFixedField(field, LEVELS_FIELD_ID)

/**
 * TP7: whether `field` stands in the Viewing group. Decided by fixed id in code, so a company cannot
 * put its own field there for now. Checked before any other group, Calculated included.
 */
export const isViewingField = (field: Pick<FixedFieldLike, 'id' | 'templateLink'>): boolean =>
  isPlacementField(field) || isOffsetField(field)

/**
 * TP5: whether a length of `field` may be below zero. True only for Offset, and read by the
 * validators and the rows alike so the input and the validation cannot disagree. A typo of `-5'` on
 * any other length could flow through `[Area] * [Thickness]` and quietly deduct concrete.
 */
export const fieldAllowsNegative = (field: Pick<FixedFieldLike, 'id' | 'templateLink'>): boolean =>
  isOffsetField(field)

/**
 * The fields of `fields` that hold fixed field `id`: its own first, then each book's copy (a second
 * book's lands under an id of its own). A reader looks through all of them for a value.
 */
export function fixedFieldCopies<T extends FixedFieldLike>(
  fields: readonly T[] | undefined,
  id: string,
): T[] {
  const copies = (fields ?? []).filter((field) => isFixedField(field, id))
  return copies.sort((a, b) => Number(b.id === id) - Number(a.id === id))
}

/**
 * The field a formula's `[Thickness]`, `[Height]`, `[Deduct]` or `[Waste]` stands for where a
 * person may have named it otherwise: a book's copy of the fixed field, else the field of the fixed
 * id; undefined for any other name. `[Depth]` is Thickness's old name and reads the same field
 * (PO13). Formulas stay text that reads names, and landing a field under another name reads no PDF,
 * so this is what keeps a saved `[Area] * [Depth]` right after a template lands. Placement and
 * Offset read the same way (TP6).
 */
export function fixedFieldOfName<T extends FixedFieldLike>(
  fields: readonly T[] | undefined,
  name: string,
): T | undefined {
  const key =
    lower(name) === lower(OLD_DEPTH_NAME)
      ? 'depthMm'
      : [...FIXED_INPUT_KEYS, ...VIEWING_KEYS].find(
          (entry) => lower(FIXED_INPUT_NAMES[entry]) === lower(name),
        )
  if (!key) return undefined
  const id = FIXED_INPUT_IDS[key]
  return (
    fields?.find((field) => field.templateLink?.templateId === id) ??
    fields?.find((field) => field.id === id)
  )
}

interface FixedFieldLike {
  id: string
  templateLink?: { templateId: string }
}

/** The fixed fields of the Viewing group (TP7). */
const VIEWING_KEYS = ['placement', 'offset'] as const

/** The candidates of each list, a list being new after an edit: every measurement asks. */
const depthCandidates = new WeakMap<object, { length: number; found: readonly unknown[] }>()

/**
 * The fields that can be Depth, first choice first (F61): a book's copy of the fixed field, the field
 * of the fixed id, then a length field named Depth or Thickness on an id of its own (a template's field
 * that is not the fixed one, and a formula's `[Depth]` reads it). `depthFieldIdOf` picks for one object.
 */
export function depthFieldCandidates<T extends FixedFieldLike & { name: string; kind: string }>(
  fields: readonly T[] | undefined,
): T[] {
  const kept = fields && depthCandidates.get(fields)
  if (kept?.length === fields?.length && kept) return kept.found as T[]
  const id = FIXED_INPUT_IDS.depthMm
  // PO13: a length field of either word, the saved Depth first so an older project reads as it did.
  const named = (name: string) =>
    fields?.find((field) => field.kind === 'length' && lower(field.name) === lower(name))
  const found = [
    fields?.find((field) => field.templateLink?.templateId === id),
    fields?.find((field) => field.id === id),
    named(OLD_DEPTH_NAME),
    named(FIXED_INPUT_NAMES.depthMm),
  ].filter((field): field is T => !!field)
  const candidates = [...new Set(found)]
  if (fields) depthCandidates.set(fields, { length: fields.length, found: candidates })
  return candidates
}

/**
 * Whether `field` is the system Thickness, whatever it is named: one of `depthFieldCandidates`, or any
 * book's copy of the fixed field (a second book's lands under an id of its own).
 */
export function isDepthField<T extends FixedFieldLike & { name: string; kind: string }>(
  fields: readonly T[] | undefined,
  field: T,
): boolean {
  return (
    field.templateLink?.templateId === FIXED_INPUT_IDS.depthMm ||
    depthFieldCandidates(fields).some((candidate) => candidate.id === field.id)
  )
}

/**
 * VF1, as the owner amended it November 4: whether `field` is set up to vary across an object, a
 * length field that is the system Thickness or has the setting on. Decides what is offered and refused,
 * never what a saved value reads.
 */
export function fieldCanVary<
  T extends FixedFieldLike & { name: string; kind: string; canVary?: true },
>(fields: readonly T[] | undefined, field: T): boolean {
  // VF1, TP1: an object has one Offset.
  if (isViewingField(field)) return false
  return field.kind === 'length' && (!!field.canVary || isDepthField(fields, field))
}

/** A preset formula (WB63): what the fixed fields computed, written in the list. */
export interface FixedFormula {
  id: string
  name: string
  /** `src/formula` text over measures and inputs; names in brackets, in mm, mm², mm³ or a count. */
  formula: string
  quantity: 'length' | 'area' | 'volume' | 'count' | 'number'
  preset: 'volume' | 'wall-area' | 'contact-area' | 'with-waste'
}

const NET = 'max(0, [Height] - [Deduct])'

const VOLUME_OF_AREA: FixedFormula = {
  id: 'formula-volume',
  name: 'Volume',
  formula: '[Solid area] * [Thickness]',
  quantity: 'volume',
  preset: 'volume',
}
const WALL_AREA: FixedFormula = {
  id: 'formula-wall-area',
  name: 'Wall area',
  formula: `[Length] * ${NET}`,
  quantity: 'area',
  preset: 'wall-area',
}
const VOLUME_OF_BAND: FixedFormula = {
  ...VOLUME_OF_AREA,
  formula: `[Solid area] * ${NET}`,
}
const CONTACT_AREA: FixedFormula = {
  id: 'formula-contact-area',
  name: 'Contact area',
  formula: `[Count] * max(0, [Section perimeter] - [Attached length]) * ${NET}`,
  quantity: 'area',
  preset: 'contact-area',
}
const VOLUME_OF_COUNT: FixedFormula = {
  ...VOLUME_OF_AREA,
  formula: `[Solid area] * ${NET}`,
}
/** The area's Volume as it read until PO13, which the upgrades of older files keep writing. */
const SAVED_VOLUME_OF_AREA = '[Solid area] * [Depth]'

const TAKEOFF_KINDS: readonly string[] = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
]

/** The preset formulas of a condition of `kind` (`sized`: a Round or Rectangular count). */
export function presetFormulas(kind: string, sized = false): FixedFormula[] {
  switch (kind) {
    case 'measure-area':
      return [{ ...VOLUME_OF_AREA }]
    case 'measure-polylength':
      return [{ ...WALL_AREA }, { ...VOLUME_OF_BAND }]
    case 'measure-perimeter':
      return [{ ...WALL_AREA }]
    case 'measure-count':
      return sized ? [{ ...CONTACT_AREA }, { ...VOLUME_OF_COUNT }] : []
    default:
      return []
  }
}

/** What Waste multiplied, by measure: with no assembly it is a formula per measure (WB60). */
const WASTE_MEASURES: Readonly<Record<string, readonly [string, FixedFormula['quantity']][]>> = {
  'measure-area': [
    ['Area', 'area'],
    ['Perimeter', 'length'],
    ['Volume', 'volume'],
  ],
  'measure-polylength': [
    ['Length', 'length'],
    ['Wall area', 'area'],
    ['Volume', 'volume'],
  ],
  'measure-perimeter': [
    ['Length', 'length'],
    ['Wall area', 'area'],
  ],
  'measure-count': [['Count', 'count']],
}

/** The with-waste formulas of a condition of `kind`. A count stays whole, rounded up. */
export function wasteFormulas(kind: string): FixedFormula[] {
  return (WASTE_MEASURES[kind] ?? []).map(([measure, quantity]) => ({
    id: `formula-waste-${measure.toLowerCase().replace(/ /g, '-')}`,
    name: `${measure} with waste`,
    formula:
      quantity === 'count'
        ? `ceil([${measure}] * (1 + [Waste] / 100) - 0.000000001)`
        : `[${measure}] * (1 + [Waste] / 100)`,
    quantity,
    preset: 'with-waste',
  }))
}

const EVERY_PRESET: readonly FixedFormula[] = TAKEOFF_KINDS.flatMap((kind) => [
  ...presetFormulas(kind, true),
  ...wasteFormulas(kind),
])

/** The ids of the fixed fields and the preset formula fields: one field in a project and its PDFs. */
export const BUILT_IN_FIELD_IDS: ReadonlySet<string> = new Set([
  ...Object.values(FIXED_INPUT_IDS),
  ...EVERY_PRESET.map((formula) => formula.id),
])

/**
 * The Volume presets before `[Solid area]`, to what each became. Each still counts as a preset's,
 * as someone may type one. The text before PO13 is here too: saved everywhere, it stays as it is
 * and reads the fixed field.
 */
export const OLD_VOLUME_PRESET_TEXTS: Readonly<Record<string, string>> = {
  '[Area] * [Depth]': SAVED_VOLUME_OF_AREA,
  [SAVED_VOLUME_OF_AREA]: SAVED_VOLUME_OF_AREA,
  [`[Length] * [Width] * ${NET}`]: VOLUME_OF_BAND.formula,
  [`[Count] * [Section area] * ${NET}`]: VOLUME_OF_COUNT.formula,
}

const PRESET_TEXTS: ReadonlySet<string> = new Set([
  ...EVERY_PRESET.map((formula) => formula.formula),
  ...Object.keys(OLD_VOLUME_PRESET_TEXTS),
])

/** Whether `text` is a preset's, as written: its names mean the fixed fields (F61). */
export const isPresetFormulaText = (text: string): boolean => PRESET_TEXTS.has(text)

type Raw = Record<string, unknown>
const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The takeoff kinds' own fixed fields on one object, moved to its fixed inputs. */
export function convertObject(markup: Raw): Raw {
  if (!TAKEOFF_KINDS.includes(markup.kind as string)) return markup
  const overrides = markup.overrides
  if (!isRaw(overrides) || !isRaw(overrides.quantities)) return markup
  const quantities = { ...overrides.quantities }
  const inputs: Raw = {}
  for (const key of FIXED_INPUT_KEYS)
    if (typeof quantities[key] === 'number') {
      inputs[FIXED_INPUT_IDS[key]] = quantities[key]
      delete quantities[key]
    }
  if (!Object.keys(inputs).length) return markup
  const { quantities: _old, ...others } = overrides
  return {
    ...markup,
    overrides: Object.keys(quantities).length ? { ...others, quantities } : others,
    inputValues: { ...(isRaw(markup.inputValues) ? markup.inputValues : {}), ...inputs },
  }
}
