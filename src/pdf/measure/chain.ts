/**
 * The measurement type chain: system defaults → the measurement's type → its own `overrides`,
 * resolved into the values in force. `measureValue` reads quantities and label through here; the
 * Inspector, the types commands and rendering may use it too. P3-k added the chain fields
 * (`PdfMeasurementField`), which of them a measurement sets itself (`overridden`) and the chain of
 * a type alone (`measurementTypeSettings`, the types dialog).
 */
import type { LengthFormatOverrides } from '../../units/display'
import { defaultLabelText, type PdfLabelLeader } from '../model/label-text'
import type { PdfMeasureFormat, PdfQuantityFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import {
  fadedStyle,
  type PdfFontFamily,
  type PdfMarkup,
  type PdfMarkupStyle,
  type PdfMeasurementMarkup,
} from '../model/markup'
import { countItemOwnHeightMm, countItemPieceOf } from '../model/count-geometry'
import { isMeasurementKind } from '../model/measurement'
import {
  PDF_DIMENSION_MEASUREMENT_KINDS,
  type PdfCountSymbol,
  type PdfMeasureEndMark,
  type PdfMeasurementKind,
  type PdfMeasureVertex,
} from '../model/measurement'
import {
  BAND_KINDS,
  defaultPerimeterFrom,
  isSizedCountType,
  LENGTH_FORMAT_KINDS,
  MEASUREMENT_QUANTITY_KINDS,
  type PdfBandJustification,
  MEASUREMENT_SYSTEM_DEFAULTS,
  measurementStyleInForce,
  type PdfMeasurementOverrides,
  type PdfMeasurementQuantities,
  type PdfMeasurementQuantity,
  type PdfMeasurementType,
  conditionFixedSizes,
  conditionNumberOf,
  fixedFieldId,
  measurementTypeOf,
  type PdfSizeSetup,
} from '../model/measurement-type'
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_KEYS,
  type FixedInputKey,
  LEVEL_DEDUCT_NAME,
  LEVEL_HAS_DEDUCT_NAME,
  LEVEL_HEIGHT_NAME,
  LEVELS_FIELD_ID,
  readsLevelValue,
} from '../../project-records/fixed-fields'
import { listedFieldOf, type PdfFieldValues } from '../model/field'
import { depthFieldIdOf, varyingValuesOf } from './varying-read'
import {
  evaluateFormula,
  type FormulaValue,
  formulaDependencies,
  parseFormula,
} from '../../formula/formula'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import { markupMiddle } from '../model/category'
import { folderChain } from '../model/condition-family'
import { fieldCopyOf } from '../model/field-copy'
import { viewEntryAt } from '../model/zone'
import {
  type ChoiceLevel,
  choiceLevelDeduct,
  choiceLevelHeight,
} from '../../persistence/project-levels-field'
import type { SetDiscipline } from '../../persistence/set-disciplines'

/** The style fields a type sets and a measurement may override (measurements have no font). */
export const MEASUREMENT_STYLE_FIELDS = [
  'strokeColor',
  'fillColor',
  'opacity',
  // Schema 60: the fill's and its pattern's, apart from the line's.
  'fillOpacity',
  'lineWidthMm',
  'linePattern',
  // Schema 45: drawn by Areas and sized count footprints.
  'fillPattern',
] as const satisfies readonly (keyof PdfMarkupStyle)[]
export type PdfMeasurementStyleField = (typeof MEASUREMENT_STYLE_FIELDS)[number]

export const MEASUREMENT_QUANTITY_FIELDS = [
  'depthMm',
  'heightMm',
  'deductMm',
  'slopeRad',
  'wastePercent',
  'perimeterFrom',
] as const satisfies readonly PdfMeasurementQuantity[]

/** The length format fields a type sets over its scale's and a measurement over its type's (schema 37). */
export const MEASUREMENT_LENGTH_FIELDS = [
  'units',
  'imperialDenominator',
  'metricIncrementMm',
  'decimalPlaces',
  'fractionFormat',
  'imperialNotation',
] as const satisfies readonly (keyof LengthFormatOverrides)[]
export type PdfMeasurementLengthField = (typeof MEASUREMENT_LENGTH_FIELDS)[number]

/**
 * The format a measurement's values are written in: the scale's, its length fields overridden by
 * the type's and the measurement's own, its area and volume fields by the type's
 * (`PdfMeasurementSettings`).
 */
export const measurementFormat = (
  format: PdfMeasureFormat,
  { length, quantityFormat }: Pick<PdfMeasurementSettings, 'length' | 'quantityFormat'>,
): PdfMeasureFormat =>
  Object.keys(length).length || Object.keys(quantityFormat).length
    ? { ...format, ...quantityFormat, length: { ...format.length, ...length } }
    : format

/**
 * One value of the chain, as the Inspector's override marks and Reset to type name it. `labelText`
 * is the measurement's own `labelText` (beside `overrides`).
 */
export type PdfMeasurementField =
  | 'subject'
  | 'lineEnds'
  /** Schema 93: the end marks' size; dimension kinds only. */
  | 'endMarkSizeMm'
  | 'textSizePt'
  | 'textColor'
  | 'textBold'
  | 'textItalic'
  /** Schema 56: the label's typeface and background. */
  | 'textFamily'
  | 'textBackground'
  | 'labelText'
  | 'countSymbol'
  | 'countSizeMm'
  /** A Linear band's own justification (changing it moves the path). */
  | 'justification'
  | `style.${PdfMeasurementStyleField}`
  | `quantities.${PdfMeasurementQuantity}`
  | `length.${PdfMeasurementLengthField}`

export const isDimensionMeasurementKind = (kind: PdfMeasurementKind): boolean =>
  (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(kind)

/** The quantities that apply to `kind` (`MEASUREMENT_QUANTITY_KINDS`). */
export const measurementQuantityFields = (kind: PdfMeasurementKind): PdfMeasurementQuantity[] =>
  MEASUREMENT_QUANTITY_FIELDS.filter((key) => MEASUREMENT_QUANTITY_KINDS[key].includes(kind))

/**
 * The quantities that apply to measurements of `type`: its kind's, without Height and Deduct for a
 * Symbol count (a count takes a Height only with a sized shape).
 */
export const typeQuantityFields = (
  type: Pick<PdfMeasurementType, 'kind'> & Partial<Pick<PdfMeasurementType, 'countShape'>>,
): PdfMeasurementQuantity[] =>
  measurementQuantityFields(type.kind).filter(
    (key) =>
      (key !== 'heightMm' && key !== 'deductMm') ||
      type.kind !== 'measure-count' ||
      isSizedCountType(type),
  )

/** Every chain field of `kind`, in the order the dialog and the Inspector list them. */
export function measurementFields(kind: PdfMeasurementKind): PdfMeasurementField[] {
  return [
    'subject',
    ...MEASUREMENT_STYLE_FIELDS.map((key) => `style.${key}` as const),
    ...(isDimensionMeasurementKind(kind) ? (['lineEnds', 'endMarkSizeMm'] as const) : []),
    'textSizePt',
    'textColor',
    'textBold',
    'textItalic',
    'textFamily',
    'textBackground',
    'labelText',
    ...measurementQuantityFields(kind).map((key) => `quantities.${key}` as const),
    ...(kind === 'measure-count' ? (['countSymbol', 'countSizeMm'] as const) : []),
    ...(LENGTH_FORMAT_KINDS.includes(kind)
      ? MEASUREMENT_LENGTH_FIELDS.map((key) => `length.${key}` as const)
      : []),
  ]
}

/**
 * The fixed sizes (Depth, Height, Deduct, Waste) `values` hold as numbers, by the fixed fields' ids
 * (the fixed inputs became fields of the same ids; a merged field takes a fixed input's id first;
 * `setup`: the list, for a fixed field made by hand under another id).
 */
export function fixedSizesOf(
  values: Readonly<PdfFieldValues> | undefined,
  setup?: PdfSizeSetup,
): Partial<Record<FixedInputKey, number>> {
  const out: Partial<Record<FixedInputKey, number>> = {}
  for (const key of FIXED_INPUT_KEYS) {
    const value = values?.[fixedFieldId(setup?.fields, key) ?? FIXED_INPUT_IDS[key]]
    if (typeof value === 'number') out[key] = value
  }
  return out
}

/** The fields `overrides` (an own `labelText`, and fixed sizes held by hand in `fields`) set. */
export function overriddenMeasurementFields(
  overrides: PdfMeasurementOverrides,
  ownLabel?: string,
  own?: Readonly<PdfFieldValues>,
): Set<PdfMeasurementField> {
  const fields = new Set<PdfMeasurementField>()
  for (const key of [
    'subject',
    'lineEnds',
    'endMarkSizeMm',
    'textSizePt',
    'textColor',
    'textBold',
    'textItalic',
    'textFamily',
    'textBackground',
    'countSymbol',
    'countSizeMm',
    'justification',
  ] as const)
    if (overrides[key] !== undefined) fields.add(key)
  // Following the line is the label color's own value (schema 56).
  if (overrides.textFollowsLine !== undefined) fields.add('textColor')
  if (ownLabel !== undefined) fields.add('labelText')
  for (const key of MEASUREMENT_STYLE_FIELDS)
    if (overrides.style?.[key] !== undefined) fields.add(`style.${key}`)
  for (const key of MEASUREMENT_QUANTITY_FIELDS)
    if (overrides.quantities?.[key] !== undefined) fields.add(`quantities.${key}`)
  for (const key of FIXED_INPUT_KEYS)
    if (own?.[FIXED_INPUT_IDS[key]] !== undefined) fields.add(`quantities.${key}`)
  for (const key of MEASUREMENT_LENGTH_FIELDS)
    if (overrides.length?.[key] !== undefined) fields.add(`length.${key}`)
  return fields
}

/** The values in force for one measurement. */
export interface PdfMeasurementSettings {
  /** The measurement's type, else its kind's Default type (a missing id falls back to it). */
  type: PdfMeasurementType
  subject: string
  style: PdfMarkupStyle
  lineEnds: PdfMeasureEndMark
  /**
   * The end marks' size, paper mm (the arrow's length; tick and dot in proportion), own → type;
   * null: Auto, sized by the text height (ES6).
   */
  endMarkSizeMm: number | null
  textSizePt: number
  /** The label's color: the saved one, else (`textFollowsLine`) the line's. */
  textColor: string
  textBold: boolean
  textItalic: boolean
  /** Schema 56: the label's typeface (`inter` by default). */
  textFamily: PdfFontFamily
  /** Schema 56: the box behind the label's text; null: none. */
  textBackground: string | null
  /** Schema 56: the label in the line color (Follow line). */
  textFollowsLine: boolean
  /**
   * The label in force: its own `labelText`, else the type's, else the kind's default
   * (`defaultLabelText`); empty: no label.
   */
  labelText: string
  /** When a moved label draws its leader (LB19): the type's, `away` by default. */
  labelLeader: PdfLabelLeader
  /** Every quantity setting in force: system defaults, what the type saves or its inputs give, the object's own. */
  quantities: PdfMeasurementQuantities
  countSymbol: PdfCountSymbol
  countSizeMm: number
  /** The length format fields over the scale's: the type's, then the measurement's own. */
  length: LengthFormatOverrides
  /** The type's area and volume format fields over the scale's (schema 72). */
  quantityFormat: PdfQuantityFormat
  /** A Linear band's justification (`center` by default); used only where it draws a band. */
  justification: PdfBandJustification
  /** The values the measurement sets itself (empty for a type's own chain). */
  overridden: ReadonlySet<PdfMeasurementField>
}

export { measurementTypeOf }

/**
 * The chain of `type` over `overrides`, an own `labelText` and the object's field values by hand
 * (`fields`, takeoff-fields.md F5 level 2: only the fixed sizes, which the geometry reads; no
 * document needed).
 */
export function measurementTypeSettings(
  type: PdfMeasurementType,
  overrides: PdfMeasurementOverrides = {},
  ownLabel?: string,
  fields?: Readonly<PdfFieldValues>,
  setup?: PdfSizeSetup,
): PdfMeasurementSettings {
  const own = overrides
  const style = measurementStyleInForce(type.style, own.style)
  const textFollowsLine = own.textFollowsLine ?? type.textFollowsLine ?? false
  const textColor = own.textColor ?? type.textColor
  const textBackground =
    own.textBackground !== undefined ? own.textBackground : (type.textBackground ?? null)
  return {
    type,
    subject: own.subject ?? type.subject,
    style,
    lineEnds: own.lineEnds ?? type.lineEnds ?? MEASUREMENT_SYSTEM_DEFAULTS.lineEnds,
    endMarkSizeMm: own.endMarkSizeMm ?? type.endMarkSizeMm ?? null,
    textSizePt: own.textSizePt ?? type.textSizePt,
    textColor: textFollowsLine ? (style.strokeColor ?? style.fillColor ?? textColor) : textColor,
    textBold: own.textBold ?? type.textBold ?? false,
    textItalic: own.textItalic ?? type.textItalic ?? false,
    textFamily: own.textFamily ?? type.textFamily ?? 'inter',
    textBackground,
    textFollowsLine,
    labelText: ownLabel ?? type.labelText ?? defaultLabelText(type.kind),
    labelLeader: type.labelLeader ?? 'away',
    quantities: {
      ...MEASUREMENT_SYSTEM_DEFAULTS.quantities,
      ...(MEASUREMENT_QUANTITY_KINDS.perimeterFrom.includes(type.kind)
        ? { perimeterFrom: defaultPerimeterFrom(type.kind) }
        : {}),
      ...type.quantities,
      ...(type.perimeterReads ? { perimeterFrom: type.perimeterReads } : {}),
      // takeoff-fields.md F5: the condition's fixed fields (its own, its family's, the field's),
      // then the object's own by hand.
      ...conditionFixedSizes(type, setup),
      ...(own.quantities ?? {}),
      ...fixedSizesOf(fields, setup),
    },
    countSymbol: own.countSymbol ?? type.countSymbol ?? MEASUREMENT_SYSTEM_DEFAULTS.countSymbol,
    countSizeMm: own.countSizeMm ?? type.countSizeMm ?? MEASUREMENT_SYSTEM_DEFAULTS.countSizeMm,
    length: { ...type.length, ...own.length },
    quantityFormat: { ...type.quantityFormat },
    justification: own.justification ?? type.justification ?? 'center',
    overridden: overriddenMeasurementFields(own, ownLabel, fields),
  }
}

/**
 * An object's own values by hand (takeoff-fields.md F5 level 2): its `fields`. A count item piece
 * (`countItemPieces`) reads its item's over the count's (F17, level 1): its group's `fields`, and a
 * Height the group saved before F17 in `quantities`, which stands for the field's value.
 */
export function ownValuesOf(markup: PdfMeasurementMarkup): PdfFieldValues | undefined {
  const group = countItemPieceOf(markup)?.group
  if (!group) return markup.fields
  const heightMm = countItemOwnHeightMm(group)
  if (!group.fields && heightMm === undefined) return markup.fields
  return {
    ...markup.fields,
    ...(heightMm !== undefined ? { [FIXED_INPUT_IDS.heightMm]: heightMm } : {}),
    ...group.fields,
  }
}

/** The chain resolved for one measurement (system defaults → type → overrides). */
export function resolveMeasurementSettings(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): PdfMeasurementSettings {
  const type = measurementTypeOf(document, markup)
  const own = ownValuesOf(markup)
  const settings = measurementTypeSettings(
    type,
    markup.overrides,
    markup.labelText,
    own,
    document.records,
  )
  // A constant Depth on a field of another id than the fixed sizes read (`depthFieldIdOf`).
  const depthId = depthFieldIdOf(document, markup)
  const depth = own?.[depthId] ?? conditionNumberOf(type, depthId, document.records)
  if (depthId !== FIXED_INPUT_IDS.depthMm && typeof depth === 'number')
    settings.quantities = { ...settings.quantities, depthMm: depth }
  return withVaryingSizes(
    withLevelSizes(settings, document, markup, own),
    varyingValuesOf(markup, document.records.fields),
    document,
    markup,
  )
}

/**
 * `settings` with the sizes `values` give (a varying field's exact average, by field id; null:
 * blank, VF29), as what the geometry reads for Depth, Height and Deduct.
 */
export function withVaryingSizes(
  settings: PdfMeasurementSettings,
  values: Readonly<Record<string, number | null>> | undefined,
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): PdfMeasurementSettings {
  if (!values) return settings
  const quantities = { ...settings.quantities }
  const { fields } = document.records
  for (const key of ['depthMm', 'heightMm', 'deductMm'] as const) {
    const id =
      key === 'depthMm'
        ? depthFieldIdOf(document, markup)
        : (fixedFieldId(fields, key) ?? FIXED_INPUT_IDS[key])
    if (!Object.hasOwn(values, id)) continue
    const value = values[id]
    if (value === null) delete quantities[key]
    else quantities[key] = value
  }
  return { ...settings, quantities }
}

/** Parsed once: asked per measurement. */
const levelFormulas = new Map<string, ReturnType<typeof parseFormula>>()

/** The formula default of `id` a condition or its family gives, if it reads a level's values. */
function levelSizeFormula(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMeasurementType,
  id: string,
): string | undefined {
  const given =
    type.fieldDefaults?.[id] ??
    folderChain(document.records.takeoffFolders, type.folderId).find(
      (folder) => folder.family?.fieldDefaults?.[id],
    )?.family?.fieldDefaults?.[id]
  return given?.kind === 'formula' && readsLevelValue(given.text) ? given.text : undefined
}

/** `text` over `level`'s values alone; undefined when it reads anything else or has no value. */
function levelFormulaValue(
  text: string,
  level: ChoiceLevel | undefined,
  discipline: SetDiscipline | null | undefined,
): number | undefined {
  let parsed = levelFormulas.get(text)
  if (!parsed) {
    parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    levelFormulas.set(text, parsed)
  }
  if (!parsed.ok) return undefined
  const deduct = choiceLevelDeduct(level)
  const reads = new Map<string, FormulaValue>()
  for (const name of formulaDependencies(parsed.ast)) {
    const key = name.trim().replace(/\s+/g, ' ').toLowerCase()
    if (key === LEVEL_HEIGHT_NAME.toLowerCase()) {
      const height = choiceLevelHeight(level, discipline)
      if (!height) return undefined
      reads.set(name, height.heightMm)
    } else if (key === LEVEL_DEDUCT_NAME.toLowerCase()) reads.set(name, deduct ?? 0)
    else if (key === LEVEL_HAS_DEDUCT_NAME.toLowerCase()) reads.set(name, deduct !== null)
    else return undefined
  }
  const value = evaluateFormula(parsed.ast, (name) => reads.get(name))
  return value.ok && typeof value.value === 'number' ? value.value : undefined
}

const levelColumnTypes = new WeakMap<object, PdfMeasurementType>()

/**
 * `type` as the Summary's and Markups List's columns take it (PLV21): a Height its family gives by a
 * level is a Height, so its Wall area, Volume and Contact area are columns as for a constant one. Only
 * a column's choice reads this; the sizes stay `withLevelSizes`'.
 */
export function withLevelColumns<T extends PdfMeasurementType>(
  document: Pick<PdfDocument, 'records'>,
  type: T,
): T {
  const id = fixedFieldId(document.records.fields, 'heightMm') ?? FIXED_INPUT_IDS.heightMm
  if (type.quantities?.heightMm !== undefined || !levelSizeFormula(document, type, id)) return type
  const kept = levelColumnTypes.get(type)
  if (kept) return kept as T
  const marked = { ...type, quantities: { ...type.quantities, heightMm: 1 } }
  levelColumnTypes.set(type, marked)
  return marked
}

/**
 * The Height and Deduct `settings` read off a level (`withLevelSizes`), by field id, for a condition's
 * formulas to read as the geometry does; a blank Height as null.
 */
export function levelSizeValues(
  document: Pick<PdfDocument, 'records'>,
  settings: PdfMeasurementSettings,
): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const key of ['heightMm', 'deductMm'] as const) {
    const id = fixedFieldId(document.records.fields, key) ?? FIXED_INPUT_IDS[key]
    if (levelSizeFormula(document, settings.type, id)) out[id] = settings.quantities[key] ?? null
  }
  return out
}

/**
 * What the geometry reads of a Height or Deduct given by a level: a copy reads its own level's.
 * Read whole, an object on several levels stands for their copies, each with its own net height,
 * and what is drawn is then multiplied by the copies (`partCountFactor`), so it reads their average
 * and the sum over levels comes out exact: 12, 10 and 10 ft of a 100 ft wall read as 3,200 sf. A
 * size by hand or a constant is left as it is (F5), as is any formula reading more than a level,
 * which only the resolver can work out.
 */
export function withLevelSizes(
  settings: PdfMeasurementSettings,
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
  own: Readonly<PdfFieldValues> | undefined = ownValuesOf(markup),
): PdfMeasurementSettings {
  const field = listedFieldOf(document.records.fields, LEVELS_FIELD_ID)
  const { type } = settings
  const heightId = fixedFieldId(document.records.fields, 'heightMm') ?? FIXED_INPUT_IDS.heightMm
  const deductId = fixedFieldId(document.records.fields, 'deductMm') ?? FIXED_INPUT_IDS.deductMm
  const heightText = own?.[heightId] === undefined && levelSizeFormula(document, type, heightId)
  const deductText = own?.[deductId] === undefined && levelSizeFormula(document, type, deductId)
  if (!heightText && !deductText) return settings
  const at = markupMiddle(markup)
  const view = at && field ? viewEntryAt(field, markup.pageId, at) : null
  const copy = fieldCopyOf(markup)?.[LEVELS_FIELD_ID]
  const heldByHand = own?.[LEVELS_FIELD_ID]
  const names =
    copy !== undefined
      ? [copy]
      : Array.isArray(heldByHand)
        ? (heldByHand as string[])
        : typeof heldByHand === 'string'
          ? [heldByHand]
          : view?.names?.length
            ? view.names
            : view?.name
              ? [view.name]
              : []
  const levels = (names.length ? names : [null]).map(
    (name) =>
      field?.choices?.find(
        (choice) => name !== null && choice.name.trim().toLowerCase() === name.trim().toLowerCase(),
      )?.level,
  )
  const mean = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length
  const heights = levels.map((level) =>
    heightText
      ? levelFormulaValue(heightText, level, view?.discipline)
      : settings.quantities.heightMm,
  )
  const deducts = levels.map((level) =>
    deductText
      ? (levelFormulaValue(deductText, level, view?.discipline) ?? 0)
      : (settings.quantities.deductMm ?? 0),
  )
  const quantities = { ...settings.quantities }
  if (heights.every((height) => height === undefined)) {
    // Nothing known: blank and flagged (WB77), never a size made up. A beam has its own depth.
    delete quantities.heightMm
    quantities.deductMm = mean(deducts)
    return { ...settings, quantities }
  }
  const tall = heights.map((height) => height ?? 0)
  const net = tall.map((height, index) => Math.max(0, height - deducts[index]!))
  quantities.heightMm = mean(tall)
  quantities.deductMm = mean(tall) - mean(net)
  return { ...settings, quantities }
}

/**
 * `markup` drawn at `share` of its opacities (under a veil). A measurement draws the style in force
 * on its chain, not `markup.style`, so its share goes on its overrides. Never saved.
 */
export function fadedMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  share: number,
): PdfMarkup {
  if (!isMeasurementKind(markup.kind))
    return { ...markup, style: fadedStyle(markup.style, share) } as PdfMarkup
  const measured = markup as PdfMeasurementMarkup
  const { opacity, fillOpacity } = resolveMeasurementSettings(document, measured).style
  const style = {
    ...measured.overrides.style,
    ...fadedStyle({ opacity, fillOpacity }, share),
  }
  return { ...measured, overrides: { ...measured.overrides, style } }
}

/** A Linear type's band: its real thickness and justification, else null (a line). */
export interface PdfBandSpec {
  /** Real mm (> 0). */
  thicknessMm: number
  justification: PdfBandJustification
}

/**
 * The band a type draws, or null when it draws as its line: Draw as and Thickness from the type
 * only (A20), the justification from the measurement's `overrides` over the type's.
 */
export function bandSpecOf(
  type: Pick<PdfMeasurementType, 'kind'> &
    Partial<Pick<PdfMeasurementType, 'drawAs' | 'thicknessMm' | 'justification'>>,
  overrides?: Pick<PdfMeasurementOverrides, 'justification'> | null,
): PdfBandSpec | null {
  if (!BAND_KINDS.includes(type.kind) || type.drawAs !== 'band') return null
  const thickness = type.thicknessMm
  if (!(thickness !== undefined && Number.isFinite(thickness) && thickness > 0)) return null
  return {
    thicknessMm: thickness,
    justification: overrides?.justification ?? type.justification ?? 'center',
  }
}

/**
 * The justification of segment `index` of a band's path: the one saved on the vertex the segment
 * starts from, else `item`, the measurement's (`bandSpecOf(...).justification`).
 */
export const bandSegmentJustification = (
  points: readonly Pick<PdfMeasureVertex, 'justification'>[],
  index: number,
  item: PdfBandJustification,
): PdfBandJustification => points[index]?.justification ?? item

/** The justification of every segment of the open path `points` (`bandSegmentJustification`). */
export const bandSegmentJustifications = (
  points: readonly Pick<PdfMeasureVertex, 'justification'>[],
  item: PdfBandJustification,
): PdfBandJustification[] => points.slice(0, -1).map((vertex) => vertex.justification ?? item)

/** Left and Right swapped, Center kept: a segment's justification seen along the reversed path. */
export const swappedBandJustification = (
  justification: PdfBandJustification,
): PdfBandJustification =>
  justification === 'left' ? 'right' : justification === 'right' ? 'left' : justification
