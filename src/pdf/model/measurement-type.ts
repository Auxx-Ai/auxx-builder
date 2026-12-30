/**
 * Measurement types (schema 3): named types per measurement kind in `records.measurementTypes`,
 * each document seeded with one "Default" type per kind that cannot be deleted. The chain is system
 * defaults (here) → the type → the measurement's `overrides`, as the builder's annotation types.
 */
import type { PdfQuantityFormat } from './calibration'
import type { PdfField, PdfFieldDefault, PdfFieldDefaults } from './field'
import { PDF_MEASURE } from '../../config/pdf-policy'
import type { FormulaListEntry } from '../../formula/formula-list'
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_KEYS,
  type FixedFieldKey,
  type FixedInputKey,
} from '../../project-records/fixed-fields'
import type { LengthFormatOverrides } from '../../units/display'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfLabelLeader } from './label-text'
import type { PdfFillPattern, PdfFontFamily, PdfMarkupStyle } from './markup'
import { isTakeoffKind, type PdfFamilyField } from './takeoff'
import {
  PDF_DIMENSION_MEASUREMENT_KINDS,
  PDF_MEASUREMENT_KINDS,
  type PdfCountSymbol,
  type PdfMeasureEndMark,
  type PdfMeasurementKind,
} from './measurement'

/**
 * The extra quantities of M10; each applies only to the kinds in `MEASUREMENT_QUANTITY_KINDS`.
 *
 * Since schema 66 this is what is **in force**, not what a condition saves: Depth, Height, Deduct
 * and Waste are inputs (`typeSizes`, `FIXED_INPUT_IDS`) and Volume, Wall area and Contact area
 * preset formulas. `PdfMeasurementType.quantities` saves only what could not convert with its
 * number unchanged (`src/project-records/fixed-fields.ts`) and every field of a dimension's type; a
 * condition with no `formulas` reads the fields here as it always did.
 */
export interface PdfMeasurementQuantities {
  /** Area: a real depth, mm (> 0), gives Volume. */
  depthMm?: number
  /**
   * Length, polylength and perimeter (schema 57): a real height, mm (> 0), gives Wall area (the
   * length × the Height net of Deduct; a perimeter's Wall area is its Quantity 3). A sized count:
   * gives Contact area and Volume; a Symbol count type saves none. An area (schema 23): its height
   * (a deck's clear height), no quantity of its own; formulas read it outside zones.
   */
  heightMm?: number
  /**
   * Where a Height applies: a real depth, mm (> 0), taken off the Height for wall area, contact
   * area and volume (the slab above a beam, so its concrete is not counted twice). A default on the
   * condition each object may override.
   */
  deductMm?: number
  /** Length and area kinds: the slope the value is corrected along, radians in [0, π/2). */
  slopeRad?: number
  /**
   * Any kind but angle: percent (≥ 0). Since `ST-3` every quantity is neat; the waste shows only in
   * the "with waste" columns of the Summary and the Markups List (`withWaste`).
   */
  wastePercent?: number
  /**
   * Perimeter, and an area's Perimeter quantity (schema 16, replacing `includeCutouts`): which loop
   * lengths fill the perimeter quantity, `outer` (loops bounding filled parts from outside),
   * `inner` (hole boundaries) or `total`. Absent: the kind's default (`defaultPerimeterFrom`: Total
   * for a perimeter, Outer for an area).
   */
  perimeterFrom?: PdfPerimeterFrom
}

/** What a perimeter quantity measures (A6). */
export const PDF_PERIMETER_FROM = ['outer', 'inner', 'total'] as const
export type PdfPerimeterFrom = (typeof PDF_PERIMETER_FROM)[number]

/** The Perimeter from of a kind when nothing in its chain sets it (A6). */
export const defaultPerimeterFrom = (kind: PdfMeasurementKind): PdfPerimeterFrom =>
  kind === 'measure-perimeter' ? 'total' : 'outer'

/** The names of `PdfPerimeterFrom` in the dialogs and the Inspector. */
export const PERIMETER_FROM_LABELS: Readonly<Record<PdfPerimeterFrom, string>> = Object.freeze({
  outer: 'Outer',
  inner: 'Inner',
  total: 'Total',
})
export type PdfMeasurementQuantity = keyof PdfMeasurementQuantities

/** The kinds each quantity applies to. */
export const MEASUREMENT_QUANTITY_KINDS: Readonly<
  Record<PdfMeasurementQuantity, readonly PdfMeasurementKind[]>
> = Object.freeze({
  depthMm: ['measure-area'],
  // A count's only with a sized shape (SC4; `typeQuantityFields`, the validation).
  // A perimeter's since schema 57 (its Wall area, as a Linear's).
  heightMm: [
    'measure-length',
    'measure-polylength',
    'measure-count',
    'measure-area',
    'measure-perimeter',
  ],
  deductMm: ['measure-length', 'measure-polylength', 'measure-count', 'measure-perimeter'],
  slopeRad: [
    'measure-length',
    'measure-polylength',
    'measure-arc-length',
    'measure-area',
    'measure-perimeter',
  ],
  wastePercent: PDF_MEASUREMENT_KINDS.filter((kind) => kind !== 'measure-angle'),
  perimeterFrom: ['measure-perimeter', 'measure-area'],
})

/** How a Linear condition draws: its path as a line, or a band of a real thickness. */
export const PDF_LINEAR_DRAW_AS = ['line', 'band'] as const
export type PdfLinearDrawAs = (typeof PDF_LINEAR_DRAW_AS)[number]

/**
 * Which face of a band lies on the drawn path, as the builder's beam justification: Center, Left
 * (the band's left face on the path, the band to the right of it) or Right.
 */
export const PDF_BAND_JUSTIFICATIONS = ['center', 'left', 'right'] as const
export type PdfBandJustification = (typeof PDF_BAND_JUSTIFICATIONS)[number]

/** The kinds that take Draw as, Thickness and Justification (type only, A20). */
export const BAND_KINDS: readonly PdfMeasurementKind[] = ['measure-polylength']

/** The kinds a type or measurement may give its own length format (schema 37): all but Angle. */
export const LENGTH_FORMAT_KINDS: readonly PdfMeasurementKind[] = PDF_MEASUREMENT_KINDS.filter(
  (kind) => kind !== 'measure-angle',
)

/** The kinds that give an area or a volume, so a type may set their format (schema 72). */
export const QUANTITY_FORMAT_KINDS: readonly PdfMeasurementKind[] =
  MEASUREMENT_QUANTITY_KINDS.heightMm

/**
 * Where Fill area's outlines lie (schema 33): the walls' inside face (net), their centerline
 * (gross) or their outside face.
 */
export const PDF_MEASURE_TO = ['inside', 'centerline', 'outside'] as const
export type PdfMeasureTo = (typeof PDF_MEASURE_TO)[number]

/** The names of `PdfMeasureTo` in the dialogs and the bar. */
export const MEASURE_TO_LABELS: Readonly<Record<PdfMeasureTo, string>> = Object.freeze({
  inside: 'Inside face',
  centerline: 'Centerline',
  outside: 'Outside face',
})

/** The kinds that take Measure to (type only): those Fill area creates. */
export const MEASURE_TO_KINDS: readonly PdfMeasurementKind[] = ['measure-area', 'measure-perimeter']

/** What a count's points stand for: a symbol, or a real footprint. */
export const PDF_COUNT_SHAPES = ['symbol', 'round', 'rectangular'] as const
export type PdfCountShape = (typeof PDF_COUNT_SHAPES)[number]

/** The quantities a sized count condition may show in Quantity 2 and 3 (SC5, SC6). */
export const PDF_COUNT_QUANTITIES = [
  'footprint-area',
  'perimeter',
  'contact-area',
  'volume',
] as const
export type PdfCountQuantity = (typeof PDF_COUNT_QUANTITIES)[number]

/**
 * How many faces of a rectangular count's footprint stand against a wall (schema 58): 1 to 4,
 * absent 0 (free-standing). Taken width, length, width, length: one face is the width side against
 * the wall, two a corner (one of each).
 */
export const PDF_ATTACHED_FACES = [1, 2, 3, 4] as const
export type PdfAttachedFaces = (typeof PDF_ATTACHED_FACES)[number]

/** Whether a type is a count of a sized shape (Round or Rectangular, SC2). */
export const isSizedCountType = (
  type: Pick<PdfMeasurementType, 'kind'> & Partial<Pick<PdfMeasurementType, 'countShape'>>,
): boolean =>
  type.kind === 'measure-count' &&
  (type.countShape === 'round' || type.countShape === 'rectangular')

/** A named measurement type of one kind. */
export interface PdfMeasurementType {
  id: string
  kind: PdfMeasurementKind
  /** Unique within its kind (case-insensitive). */
  name: string
  /** Bluebeam's subject; drives the Markups List grouping. */
  subject: string
  /** Without a font (measurement labels use `textSizePt`, `textColor`, `textBold`, `textItalic`). */
  style: PdfMarkupStyle
  /** Dimension kinds only (`PDF_DIMENSION_MEASUREMENT_KINDS`). */
  lineEnds?: PdfMeasureEndMark
  /**
   * Dimension kinds only: the end marks' size, paper mm, the arrow's length (ES6; PDF schema 93;
   * `PDF_END_SIZE_LIMITS_MM`). Absent: Auto, sized by the text height.
   */
  endMarkSizeMm?: number
  /**
   * Length (`measure-length`) types only: the Snap distance, paper mm, at which a dimension line
   * snaps one row beside a parallel dimension (PDF schema 95). Positive. Absent:
   * `DIMENSION_SNAP_DISTANCE_MM`. Type only, never on a measurement.
   */
  snapDistanceMm?: number
  textSizePt: number
  /** `#rrggbb` lowercase. */
  textColor: string
  /** The label in the bold face (schema 19); absent: regular. */
  textBold?: boolean
  /** The label in the italic face (schema 19); absent: upright. */
  textItalic?: boolean
  /**
   * The label's typeface (schema 56); absent: Inter, as labels drew before it.
   */
  textFamily?: PdfFontFamily
  /** A box of this color (`#rrggbb`) behind the label's text (schema 56); absent: none. */
  textBackground?: string
  /**
   * The label in the measurement's line color (schema 56: Follow line, as a plain markup's label
   * without a color); `textColor` is kept for when it stops following. Absent: `textColor`.
   */
  textFollowsLine?: true
  /**
   * The label of its measurements (schema 48): text with references (`label-text.ts`). Absent: the
   * kind's default (`defaultLabelText`: `[value]` on dimensions, `[q:1]` on the takeoff kinds);
   * empty: no label.
   */
  labelText?: string
  /** When a moved label draws its leader (LB19, schema 48); absent: `away`. */
  labelLeader?: PdfLabelLeader
  quantities: PdfMeasurementQuantities
  /**
   * A condition drawn on its own that belongs to another (schema 68): an Extra of that condition,
   * read on its line as a pass with no length (`host-pass.ts`), with no line of its own. An area or
   * count on a line or perimeter condition (`canHoldHost`, `canHost`): an area reads its holes
   * instead. Absent: none.
   */
  hostConditionId?: string
  /** Count only. */
  countSymbol?: PdfCountSymbol
  /** Count only; paper mm (> 0). */
  countSizeMm?: number
  /** Count only: absent is `symbol` (a count as before). */
  countShape?: PdfCountShape
  /** Round only: the real diameter, mm (> 0). */
  countDiameterMm?: number
  /** Rectangular only: the real width (along the point's 0°, SC13) and length, mm (> 0). */
  countWidthMm?: number
  countLengthMm?: number
  /**
   * Round and Rectangular only (SC6): the quantities in Quantity 2 and 3, distinct; absent:
   * Contact area and Volume with a Height, else Footprint area and Perimeter.
   */
  countQuantities?: [PdfCountQuantity, PdfCountQuantity]
  /**
   * Rectangular only (schema 58): the faces of each point against a wall (`PDF_ATTACHED_FACES`),
   * off its Contact area (perimeter less the attached faces' widths) and shown as the Wall
   * deduction to type on the wall (TF3). Absent: 0; never saved as 0.
   */
  attachedFaces?: PdfAttachedFaces
  /**
   * Rectangular with attached faces only (TF2; schema 58): the size is what stands out of the wall
   * (the projection), so the wall's band keeps the concrete behind it and the count's Volume is
   * the projection's only. Absent: the size is the whole section (as before).
   */
  sizeIsProjection?: true
  /**
   * Takeoff kinds only (schema 11): the condition's folder (`records.takeoffFolders`); absent: top
   * level.
   */
  folderId?: string
  /**
   * Takeoff kinds only: the place among its siblings (folders and conditions). Every command gives
   * a new condition one (`reconcile.ts`); absent: after its siblings, by name.
   */
  order?: number
  /** Takeoff kinds only: the quantity columns this condition hides in the panel. */
  hiddenQuantities?: (1 | 2 | 3)[]
  /** Linear only: absent is `line`. */
  drawAs?: PdfLinearDrawAs
  /** Linear only: the band's real thickness, mm (> 0); a band without one draws as its line. */
  thicknessMm?: number
  /** Linear only: absent is `center`. */
  justification?: PdfBandJustification
  /**
   * `LENGTH_FORMAT_KINDS` only (schema 37): how the type's real lengths are written, over its
   * scale's length format (each field absent: the scale's). Never empty.
   */
  length?: LengthFormatOverrides
  /**
   * `QUANTITY_FORMAT_KINDS` only (schema 72): how the type's areas and volumes are written, over
   * its scale's format (each field absent: the scale's). Type only. Never empty.
   */
  quantityFormat?: PdfQuantityFormat
  /**
   * Takeoff kinds only (F5 level 5; schema 75): the condition's default of each project field it
   * uses, a constant or a formula, by field id (a field of `records.fields`, or Repeat). Over its
   * family's (`PdfConditionFamily.fieldDefaults`). Resolved by stream A; edited by stream H; the
   * upgrade (`upgrade-v74.ts`) writes it from what the old model saved. Absent: none.
   */
  fieldDefaults?: PdfFieldDefaults
  /**
   * Takeoff kinds only (F9; schema 75): the field ids whose zones and views this condition ignores
   * each once. Stream A reads it. Absent: none; never empty.
   */
  fieldZoneOptOut?: string[]
  /**
   * VF28 (schema 80): the length fields a new object of this condition starts on Varies
   * (`PdfMeasureAreaGeometry.varyingFieldIds`); the values stay on the object. Areas only. Absent:
   * none; never empty.
   */
  fieldVaryingDefaults?: string[]
  /**
   * Takeoff kinds only (schema 75): the number and length fields, by id, the action bar and the
   * measure tools' bar show as rows for this condition, in order. Absent: the nearest family's list
   * (`PdfConditionFamily.barFields`), else every such field given a constant default
   * (`conditionBarFieldIds`). Empty: none.
   */
  barFields?: string[]
  /**
   * Takeoff kinds only (schema 29; `TG-1` saves it, `TG-3` uses it): the takeoff guide entries this
   * condition links, carried by condition templates; tools that touch the condition return them in
   * a `guide` block. Absent: none; never empty.
   */
  guideEntryIds?: string[]
  /**
   * `MEASURE_TO_KINDS` only (schema 33): where Fill area puts the outlines of this condition's
   * objects, carried by condition templates. Absent: `inside`; never saved as `inside`.
   */
  measureTo?: PdfMeasureTo
  /**
   * Takeoff kinds only (schema 35): the family fields this condition sets itself while a folder
   * above it gives one (the override dot; Reset to family removes it). Every other family field
   * holds the nearest family's value, written by the command funnel (`applyConditionFamilies`).
   * Absent: none; never empty.
   */
  familyOverrides?: PdfFamilyField[]
  /**
   * Takeoff kinds only (WB57; schema 66): the inputs the drawing uses, by field id. Since schema 75
   * the ids are fields of `records.fields`, each marked `drawingReads`.
   */
  drawFrom?: PdfDrawFrom
  /**
   * Area and perimeter only (WB48; schema 66): the rule a saved Perimeter from became: what
   * `Perimeter` reads until a variable picks `Outer`, `Hole` or `Total perimeter`. Absent: the
   * kind's default (`defaultPerimeterFrom`).
   */
  perimeterReads?: PdfPerimeterFrom
}

/** What a condition formula's value is, to write it (a number otherwise). */
export const PDF_FORMULA_QUANTITIES = ['length', 'area', 'volume', 'count', 'number'] as const
export type PdfFormulaQuantity = (typeof PDF_FORMULA_QUANTITIES)[number]

/** The formulas the upgrade and New condition's preset write (`presetFormulas`). */
export const PDF_FORMULA_PRESETS = ['volume', 'wall-area', 'contact-area', 'with-waste'] as const
export type PdfFormulaPreset = (typeof PDF_FORMULA_PRESETS)[number]

/**
 * A formula of a condition or family (WB48, WB50): with an assembly it only adds a column, and a
 * variable reads it only through its Source; with none it is a visible, unpriced quantity. In mm,
 * mm², mm³ or a count, over the object's measures, inputs and earlier formulas, so a length times a
 * length is an area and `12"` is 304.8.
 */
export interface PdfConditionFormula extends FormulaListEntry {
  quantity?: PdfFormulaQuantity
  /** It came from a preset; gone once its text is changed. */
  preset?: PdfFormulaPreset
}

/**
 * What the drawing reads from an input, by field id (WB57): "Draw the band from: Thickness". Written
 * through to `thicknessMm`, `countWidthMm`, `countLengthMm` or `countDiameterMm` and the slope by the
 * funnel (`applyDrawFrom`), so a value is typed once and every reader stays as it is.
 */
export interface PdfDrawFrom {
  band?: string
  /** A rectangular count's width, a round count's diameter. */
  countWidth?: string
  countLength?: string
  slope?: string
}

export const PDF_DRAW_FROM_KEYS = ['band', 'countWidth', 'countLength', 'slope'] as const

/** What a condition's sizes read beside the condition: the project's fields and its folders. */
export interface PdfSizeSetup {
  fields?: readonly Pick<PdfField, 'id' | 'name' | 'kind' | 'default'>[]
  takeoffFolders?: readonly {
    id: string
    parentId?: string | null
    family?: { fieldDefaults?: PdfFieldDefaults }
  }[]
}

/** Each list's fields by id, the first of an id, as `find` reads them; a list is not changed after a command. */
const fieldIndexes = new WeakMap<
  NonNullable<PdfSizeSetup['fields']>,
  { length: number; byId: Map<string, NonNullable<PdfSizeSetup['fields']>[number]> }
>()

/**
 * The field of `id` in `fields`. Every measurement asks for a few of them, so a scan per question
 * is the measurements times the fields: the list is indexed once.
 */
function fieldOfId(fields: PdfSizeSetup['fields'], id: string) {
  if (!fields) return undefined
  let index = fieldIndexes.get(fields)
  if (index?.length !== fields.length) {
    const byId = new Map<string, NonNullable<PdfSizeSetup['fields']>[number]>()
    for (const field of fields) if (!byId.has(field.id)) byId.set(field.id, field)
    fieldIndexes.set(fields, (index = { length: fields.length, byId }))
  }
  return index.byId.get(id)
}

/**
 * The project field a fixed size is: the one on the fixed id (`FIXED_INPUT_IDS`), whatever its name
 * (a merged field keeps a fixed id first, M2; a family's Depth may be the Height id, WB77).
 * Undefined: none yet (`fixedFieldOf` makes it).
 */
export function fixedFieldId(
  fields: PdfSizeSetup['fields'],
  key: FixedFieldKey,
): string | undefined {
  const id = FIXED_INPUT_IDS[key]
  return fieldOfId(fields, id) ? id : undefined
}

/**
 * The default a condition gives field `fieldId` before objects (F5 levels 5 to 7): its own, else
 * the nearest family above it that gives one (read up the folder chain, never copied), else the
 * field's own. Undefined: none.
 */
export function conditionDefaultOf(
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
  fieldId: string,
  setup?: PdfSizeSetup,
): { default: PdfFieldDefault; from: 'condition' | 'family' | 'default' } | undefined {
  const above = conditionOrFamilyDefault(type, fieldId, setup)
  if (above) return above
  const field = fieldOfId(setup?.fields, fieldId)?.default
  return field ? { default: field, from: 'default' } : undefined
}

/**
 * `conditionDefaultOf` without the field's own default, for a walk over the list that holds the
 * field already: finding it again for each makes the walk quadratic in the fields.
 */
export function conditionOrFamilyDefault(
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
  fieldId: string,
  setup?: PdfSizeSetup,
): { default: PdfFieldDefault; from: 'condition' | 'family' } | undefined {
  const own = type.fieldDefaults?.[fieldId]
  if (own) return { default: own, from: 'condition' }
  const folders = setup?.takeoffFolders ?? []
  const seen = new Set<string>()
  let at = type.folderId
  while (at && !seen.has(at)) {
    seen.add(at)
    const folder = folders.find((entry) => entry.id === at)
    if (!folder) break
    const given = folder.family?.fieldDefaults?.[fieldId]
    if (given) return { default: given, from: 'family' }
    at = folder.parentId ?? undefined
  }
  return undefined
}

/** A condition's number for field `fieldId` before objects: a constant default, else none. */
export function conditionNumberOf(
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
  fieldId: string,
  setup?: PdfSizeSetup,
): number | undefined {
  const found = conditionDefaultOf(type, fieldId, setup)?.default
  return found?.kind === 'constant' && typeof found.value === 'number' ? found.value : undefined
}

/**
 * The fixed sizes (Depth, Height, Deduct, Waste) a condition gives as constant field defaults, its
 * own over its family's over the field's (F5 levels 5 to 7). With no setup, its own only.
 */
export function conditionFixedSizes(
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
  setup?: PdfSizeSetup,
): Partial<Record<FixedInputKey, number>> {
  const out: Partial<Record<FixedInputKey, number>> = {}
  for (const key of FIXED_INPUT_KEYS) {
    const id = fixedFieldId(setup?.fields, key) ?? FIXED_INPUT_IDS[key]
    const value = conditionNumberOf(type, id, setup)
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * A condition's Depth, Height, Deduct, Waste and Slope before objects, the one reader of them: what
 * it still saves in `quantities` (a dimension's type, what could not convert), its fixed fields'
 * constant defaults over that, its own over its family's (`setup`: the document's records, for the
 * folders and the field list; without it, its own only).
 */
export const conditionSizes = (
  type: Pick<PdfMeasurementType, 'quantities'> &
    Partial<Pick<PdfMeasurementType, 'perimeterReads' | 'fieldDefaults' | 'folderId'>>,
  setup?: PdfSizeSetup,
): PdfMeasurementQuantities => ({
  ...type.quantities,
  ...conditionFixedSizes(type, setup),
  ...(type.perimeterReads ? { perimeterFrom: type.perimeterReads } : {}),
})

/** What a condition's input field holds: a number, a real length (mm), a choice, yes/no. */
export const PDF_CONDITION_INPUT_KINDS = ['number', 'length', 'choice', 'boolean'] as const
export type PdfConditionInputKind = (typeof PDF_CONDITION_INPUT_KINDS)[number]

/** A value of an input field: a number (a length in mm), a choice, or yes/no. */
export type PdfConditionInputValue = number | string | boolean

/** An input field of a condition: "Mix slot" (a choice), "Rebar density" (a number). */
export interface PdfConditionInputField {
  id: string
  /** Not blank; unique within the condition (trimmed, case-insensitive). */
  name: string
  kind: PdfConditionInputKind
  /** `choice` only: the choices, at least one, each once. */
  choices?: string[]
  /** The value of an object without its own, of the field's kind (a length > 0); absent: none. */
  default?: PdfConditionInputValue
  /** Blank on an object is amber in the workbook and counted in the Pricing table. */
  required?: boolean
  /**
   * The assembly variable or spec this input answers, inside the pricing's book. `name` is that
   * record's name when last read: the field follows a rename while it still carries that name, and
   * keeps one the user gave it. Absent: an input of the condition's own.
   */
  answers?: PdfConditionInputAnswer
  /**
   * Made by the upgrade from a fixed field, so no variable has read it. It feeds the drawing's
   * formulas and the workbook and stays out of the port's inputs and measures, or a variable named
   * Deduct or Waste would start reading it and a bid would move. A person turns it off in the
   * editor ("Variables may read this"). Absent: an ordinary input.
   */
  unlinked?: true
}

/** What an input field answers. */
export interface PdfConditionInputAnswer {
  kind: 'variable' | 'spec'
  id: string
  name: string
}

/** Why `value` cannot be a value of the input field; null when it can. */
export function conditionInputRefusal(
  field: Pick<PdfConditionInputField, 'name' | 'kind' | 'choices'>,
  value: unknown,
): string | null {
  switch (field.kind) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${field.name} needs a number.`
    case 'length':
      return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? null
        : `${field.name} needs a length above zero.`
    case 'choice':
      return typeof value === 'string' && (field.choices ?? []).includes(value)
        ? null
        : `${field.name} needs one of its choices.`
    case 'boolean':
      return typeof value === 'boolean' ? null : `${field.name} needs yes or no.`
  }
}

/** A measurement's own style fields (no font); a `null` fill pattern clears the type's. */
export type PdfMeasurementOwnStyle = Partial<Omit<PdfMarkupStyle, 'font' | 'fillPattern'>> & {
  fillPattern?: PdfFillPattern | null
}

/**
 * The style in force of a measurement: its type's style under its own fields, a `null` fill
 * pattern removing the type's (schema 45). Fresh objects; the inputs are not changed.
 */
export function measurementStyleInForce(
  typeStyle: PdfMarkupStyle,
  own: PdfMeasurementOwnStyle | undefined,
): PdfMarkupStyle {
  const style = { ...typeStyle, ...(own ?? {}) } as PdfMarkupStyle & { fillPattern?: unknown }
  if (style.fillPattern === null || style.fillPattern === undefined) delete style.fillPattern
  return style as PdfMarkupStyle
}

/**
 * What one measurement changes from its type (only the fields it sets). `style` lists own style
 * fields (no font); `quantities` own quantities.
 */
export interface PdfMeasurementOverrides {
  subject?: string
  /**
   * Own style fields. `fillPattern: null` (schema 45) is "no pattern" over the type's pattern;
   * absent follows the type.
   */
  style?: PdfMeasurementOwnStyle
  lineEnds?: PdfMeasureEndMark
  /** Schema 93: the end marks' own size, paper mm, over its type's (dimension kinds only). */
  endMarkSizeMm?: number
  textSizePt?: number
  textColor?: string
  /** Schema 19: `false` is an own value too (a regular label on a bold type). */
  textBold?: boolean
  textItalic?: boolean
  /** Schema 56: the label's own typeface over its type's. */
  textFamily?: PdfFontFamily
  /** Schema 56: an own background, `null` none over the type's. */
  textBackground?: string | null
  /** Schema 56: following the line color (`true`) or its `textColor` (`false`) over its type's. */
  textFollowsLine?: boolean
  quantities?: PdfMeasurementQuantities
  countSymbol?: PdfCountSymbol
  countSizeMm?: number
  /** Schema 37: the measurement's own length format fields, over its type's. Never empty. */
  length?: LengthFormatOverrides
  /**
   * Linear bands only: the face on the path, overriding the type's. Absent: the type's. Draw as and
   * Thickness stay the type's (A20).
   */
  justification?: PdfBandJustification
}

/** Bluebeam's subject of each measurement kind (the Default type's subject). */
export const MEASUREMENT_SUBJECTS: Readonly<Record<PdfMeasurementKind, string>> = Object.freeze({
  'measure-length': 'Length',
  'measure-polylength': 'Polylength',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'measure-count': 'Count',
  'measure-angle': 'Angle',
  'measure-radius': 'Radius',
  'measure-diameter': 'Diameter',
  'measure-arc-length': 'Arc Length',
})

/** The id of a kind's seeded Default type (stable, so upgraded documents agree). */
export const defaultMeasurementTypeId = (kind: PdfMeasurementKind): string => `default-${kind}`
export const DEFAULT_MEASUREMENT_TYPE_NAME = 'Default'

const MEASURE_RED = '#ff0000'
const ONE_POINT_MM = MM_PER_POINT

/** The system default style of a measurement kind: red 1 pt; area filled red at half opacity. */
export function defaultMeasurementStyle(kind: PdfMeasurementKind): PdfMarkupStyle {
  return {
    strokeColor: MEASURE_RED,
    fillColor: kind === 'measure-area' ? MEASURE_RED : null,
    opacity: kind === 'measure-area' ? 0.5 : 1,
    fillOpacity: kind === 'measure-area' ? 0.5 : 1,
    lineWidthMm: ONE_POINT_MM,
    linePattern: 'solid',
  }
}

/**
 * The system defaults every chain starts from (what a type or override leaves unset). The text size
 * is the label size of every labelled kind (`DEFAULT_LABEL_FONT`, `ZONE_LABEL_FONT`): 18 pt from
 * PDF schema 89, 10 pt before, which `upgrade-v88.ts` keeps on what was saved.
 */
export const MEASUREMENT_SYSTEM_DEFAULTS = Object.freeze({
  lineEnds: 'arrow' as PdfMeasureEndMark,
  textSizePt: 18,
  textColor: MEASURE_RED,
  countSymbol: 'circle' as PdfCountSymbol,
  countSizeMm: PDF_MEASURE.defaultCountSymbolMm,
  quantities: Object.freeze({ wastePercent: 0 }),
})

/** The seeded "Default" type of a kind. */
export function defaultMeasurementType(kind: PdfMeasurementKind): PdfMeasurementType {
  const dimension = (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(kind)
  return {
    id: defaultMeasurementTypeId(kind),
    kind,
    name: DEFAULT_MEASUREMENT_TYPE_NAME,
    subject: MEASUREMENT_SUBJECTS[kind],
    style: defaultMeasurementStyle(kind),
    ...(dimension ? { lineEnds: MEASUREMENT_SYSTEM_DEFAULTS.lineEnds } : {}),
    textSizePt: MEASUREMENT_SYSTEM_DEFAULTS.textSizePt,
    textColor: MEASUREMENT_SYSTEM_DEFAULTS.textColor,
    quantities: {},
    ...(kind === 'measure-count'
      ? {
          countSymbol: MEASUREMENT_SYSTEM_DEFAULTS.countSymbol,
          countSizeMm: MEASUREMENT_SYSTEM_DEFAULTS.countSizeMm,
        }
      : {}),
  }
}

/**
 * One seeded Default type per measurement kind, in kind order; the takeoff kinds' Defaults take
 * the first places of the Conditions panel in that order (schema 11).
 */
export function defaultMeasurementTypes(): PdfMeasurementType[] {
  let order = 0
  return PDF_MEASUREMENT_KINDS.map((kind) => {
    const type = defaultMeasurementType(kind)
    return isTakeoffKind(kind) ? { ...type, order: order++ } : type
  })
}

/** A seeded Default type (deletable like any other while another type of its kind remains). */
export const isDefaultMeasurementType = (type: Pick<PdfMeasurementType, 'id' | 'kind'>): boolean =>
  type.id === defaultMeasurementTypeId(type.kind)

/**
 * The type a measurement of `kind` falls back to when it names none or one no longer in the
 * document: the kind's Default if the document keeps it, else its first type by name. Every
 * document keeps at least one type per kind, so this is undefined only for a list being built.
 */
export function fallbackMeasurementType(
  types: readonly PdfMeasurementType[],
  kind: PdfMeasurementKind,
): PdfMeasurementType | undefined {
  const ofKind = types.filter((type) => type.kind === kind)
  return (
    ofKind.find(isDefaultMeasurementType) ??
    ofKind.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))[0]
  )
}

/** Each frozen list's types by id, in the list's order (an id may be used by several kinds). */
const typesById = new WeakMap<
  readonly PdfMeasurementType[],
  ReadonlyMap<string, readonly PdfMeasurementType[]>
>()

/**
 * The first type of `id` in `types` (of `kind`, when given), as `find` reads it. Asked per object and
 * per part, so a committed (frozen) list is indexed once; an edit makes a new list.
 */
export function listedTypeOf(
  types: readonly PdfMeasurementType[],
  id: string | undefined,
  kind?: PdfMeasurementKind,
): PdfMeasurementType | undefined {
  const fits = (type: PdfMeasurementType) =>
    type.id === id && (kind === undefined || type.kind === kind)
  if (!Object.isFrozen(types)) return types.find(fits)
  if (id === undefined) return undefined
  let byId = typesById.get(types)
  if (!byId) {
    const index = new Map<string, PdfMeasurementType[]>()
    for (const type of types) {
      const list = index.get(type.id)
      if (list) list.push(type)
      else index.set(type.id, [type])
    }
    typesById.set(types, (byId = index))
  }
  return byId.get(id)?.find(fits)
}

/** The type a measurement follows: its `typeId` of its kind, else the kind's fallback type. */
export function measurementTypeOf(
  document: { records: { measurementTypes: readonly PdfMeasurementType[] } },
  markup: { kind: PdfMeasurementKind; typeId?: string },
): PdfMeasurementType {
  const types = document.records.measurementTypes
  return (
    listedTypeOf(types, markup.typeId, markup.kind) ??
    fallbackMeasurementType(types, markup.kind) ??
    defaultMeasurementType(markup.kind)
  )
}

/** The id of `fallbackMeasurementType`, or the Default's id when the kind has no type. */
export const fallbackMeasurementTypeId = (
  types: readonly PdfMeasurementType[],
  kind: PdfMeasurementKind,
): string => fallbackMeasurementType(types, kind)?.id ?? defaultMeasurementTypeId(kind)
