/**
 * A number field's one Unit choice (the Fields dialog), over the saved `quantity` and `unit`.
 * Length, Area, Volume and Count are measured: the number is held in mm, mm² or mm³ and shows in
 * the project's units, so formulas and the workbook read it as that quantity. Every other unit (lb,
 * hr, %, kg/m³, one the person types) is a label shown after a plain number.
 */
import type { FormulaUnit } from '../../formula/formula'
import { formulaResultKind, readFormulaResult } from '../../formula/result-units'
import {
  AREA_UNIT_LABELS,
  areaFromUnit,
  areaInUnit,
  formatDecimalNumber,
  parseArea,
} from '../../units/area'
import { ESTIMATING_UNITS, STANDARD_UNITS, type UnitDimension } from '../../units/estimating'
import { parseVolume, VOLUME_UNIT_LABELS, volumeFromUnit, volumeInUnit } from '../../units/volume'
import { formatMeasureArea, formatMeasureLength, formatMeasureVolume } from '../measure/format'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfField } from '../model/field'
import type { PdfFormulaQuantity } from '../model/measurement-type'

const NO_UNIT = 'none'
const MEASURED_PREFIX = 'measured:'
const LABEL_PREFIX = 'label:'

/** A unit that is a label, as the list offers it. */
interface LabelUnit {
  code: string
  name: string
}

const catalogUnits = (dimension: UnitDimension): LabelUnit[] =>
  [...ESTIMATING_UNITS, ...STANDARD_UNITS]
    .filter((unit) => unit.dimension === dimension)
    .map(({ code, name }) => ({ code, name }))

/** The label units by heading, beside the catalog's a few a takeoff field often has. */
const LABEL_GROUPS: readonly { id: string; heading: string; units: readonly LabelUnit[] }[] = [
  { id: 'mass', heading: 'Weight', units: catalogUnits('mass') },
  { id: 'time', heading: 'Time', units: catalogUnits('time') },
  {
    id: 'rate',
    heading: 'Density and pressure',
    units: [
      { code: 'kg/m³', name: 'Kilograms per cubic meter' },
      { code: 'lb/ft³', name: 'Pounds per cubic foot' },
      { code: 'lb/ft²', name: 'Pounds per square foot' },
      { code: 'psi', name: 'Pounds per square inch' },
      { code: 'MPa', name: 'Megapascals' },
    ],
  },
  {
    id: 'other',
    heading: 'Other',
    units: [...catalogUnits('percent'), ...catalogUnits('lumpSum')],
  },
]

export interface FieldUnitOption {
  value: string
  label: string
  group: { id: string; heading: string }
}

type FieldUnits = Pick<PdfField, 'quantity' | 'unit'>

/** The label a measured quantity shows after its value in `format`; `undefined` for a length. */
export function measuredUnitLabel(
  quantity: PdfFormulaQuantity | undefined,
  format: PdfMeasureFormat,
): string | undefined {
  switch (quantity) {
    case 'area':
      return AREA_UNIT_LABELS[format.areaUnit]
    case 'volume':
      return VOLUME_UNIT_LABELS[format.volumeUnit]
    case 'count':
      return 'ea'
    default:
      return undefined
  }
}

/** The list's entry `field` holds. */
export function fieldUnitValue({ quantity, unit }: FieldUnits): string {
  if (quantity && quantity !== 'number') return `${MEASURED_PREFIX}${quantity}`
  return unit ? `${LABEL_PREFIX}${unit}` : NO_UNIT
}

/** What choosing entry `value` writes to the field. */
export function fieldUnitPatch(value: string): FieldUnits {
  if (value.startsWith(MEASURED_PREFIX))
    return { quantity: value.slice(MEASURED_PREFIX.length) as PdfFormulaQuantity, unit: undefined }
  if (value.startsWith(LABEL_PREFIX))
    return { quantity: undefined, unit: value.slice(LABEL_PREFIX.length) }
  return { quantity: undefined, unit: undefined }
}

/** The Unit list, by heading; a label unit the list lacks (typed earlier) keeps an entry of its own. */
export function fieldUnitOptions(field: FieldUnits, format: PdfMeasureFormat): FieldUnitOption[] {
  const plain = { id: 'plain', heading: 'Plain number' }
  const measured = { id: 'measured', heading: 'Measured, in the project’s units' }
  const measure = (quantity: PdfFormulaQuantity, name: string): FieldUnitOption => {
    const unit = measuredUnitLabel(quantity, format)
    return {
      value: `${MEASURED_PREFIX}${quantity}`,
      label: unit ? `${name} (${unit})` : name,
      group: measured,
    }
  }
  const labels = LABEL_GROUPS.flatMap(({ id, heading, units }) =>
    units.map((unit) => ({
      value: `${LABEL_PREFIX}${unit.code}`,
      label: `${unit.code} · ${unit.name}`,
      group: { id, heading },
    })),
  )
  const own = fieldUnitValue(field)
  const typed =
    field.unit && own.startsWith(LABEL_PREFIX) && !labels.some((option) => option.value === own)
      ? [{ value: own, label: field.unit, group: { id: 'typed', heading: 'This field' } }]
      : []
  return [
    { value: NO_UNIT, label: 'No unit', group: plain },
    measure('length', 'Length'),
    measure('area', 'Area'),
    measure('volume', 'Volume'),
    measure('count', 'Count'),
    ...labels,
    ...typed,
  ]
}

/** A held number as typed in `format`'s unit: an area or a volume converted, else as held. */
export function measuredNumberShown(
  value: number,
  quantity: PdfFormulaQuantity | undefined,
  format: PdfMeasureFormat,
): number {
  const shown =
    quantity === 'area'
      ? areaInUnit(value, format.areaUnit)
      : quantity === 'volume'
        ? volumeInUnit(value, format.volumeUnit)
        : value
  // No float noise from the conversion in the field (24.999999999999996).
  return Number(shown.toFixed(6))
}

/** What `measuredNumberShown` shows back as held. */
export function measuredNumberHeld(
  value: number,
  quantity: PdfFormulaQuantity | undefined,
  format: PdfMeasureFormat,
): number {
  if (quantity === 'area') return areaFromUnit(value, format.areaUnit)
  if (quantity === 'volume') return volumeFromUnit(value, format.volumeUnit)
  return value
}

/**
 * What a held number reads as on a row: the field's own measured quantity (`fieldOwnShownUnit`), or
 * what the formula it follows works out to (`formulaShownUnit`, PO32 to PO34). A compound has no named
 * unit: `factor` is what one held unit reads as, `label` its text (SF/CY).
 */
export interface PdfFieldBarMeasured {
  text(value: number): string
  parse(text: string): { ok: true; value: number } | { ok: false; error: string }
}

export type FieldShownUnit =
  | { kind: 'length' }
  | { kind: 'area' }
  | { kind: 'volume' }
  | { kind: 'count' }
  | { kind: 'compound'; factor: number; label: string }

/** A field's own measured quantity; null for a plain number and for what holds no number. */
export function fieldOwnShownUnit(
  field: Pick<PdfField, 'kind' | 'quantity'>,
): FieldShownUnit | null {
  if (field.kind === 'length') return { kind: 'length' }
  if (field.kind !== 'number' || !field.quantity || field.quantity === 'number') return null
  return { kind: field.quantity }
}

/** What a formula's unit reads as in `format`'s system; null for a plain result. */
export function formulaShownUnit(
  unit: FormulaUnit,
  format: PdfMeasureFormat,
): FieldShownUnit | null {
  const kind = formulaResultKind(unit)
  if (kind === 'plain') return null
  if (kind !== 'compound') return { kind }
  const metric = format.length.units === 'metric' || format.length.units === 'meters'
  const read = readFormulaResult(1, unit, metric ? 'metric' : 'imperial')
  return { kind: 'compound', factor: read.value, label: read.unit }
}

/** A held number as a row reads it, in `format`, the project's units. */
export function fieldShownText(
  value: number,
  shown: FieldShownUnit,
  format: PdfMeasureFormat,
): string {
  switch (shown.kind) {
    case 'length':
      return formatMeasureLength(value, format)
    case 'area':
      return formatMeasureArea(value, format)
    case 'volume':
      return formatMeasureVolume(value, format)
    case 'count':
      return `${Number(value.toFixed(6))} ea`
    case 'compound':
      return `${formatDecimalNumber(value * shown.factor, format.areaDecimals)} ${shown.label}`
  }
}

/**
 * What the bar reads and takes for a number shown in a unit of its own; undefined for a length, which
 * the bar has its own parser for, and a plain number or a count.
 */
export function fieldBarMeasured(
  shown: FieldShownUnit | null | undefined,
  format: PdfMeasureFormat,
): PdfFieldBarMeasured | undefined {
  if (!shown || shown.kind === 'length' || shown.kind === 'count') return undefined
  return {
    text: (value) => fieldShownText(value, shown, format),
    parse: (text) => parseFieldShown(text, shown, format),
  }
}

/** Typed text as the held number: a bare number is in `format`'s unit, and a written unit is read. */
export function parseFieldShown(
  text: string,
  shown: Exclude<FieldShownUnit, { kind: 'length' | 'count' }>,
  format: PdfMeasureFormat,
): { ok: true; value: number } | { ok: false; error: string } {
  if (shown.kind === 'area') {
    const parsed = parseArea(text, format.areaUnit)
    return parsed.ok ? { ok: true, value: parsed.mm2 } : parsed
  }
  if (shown.kind === 'volume') {
    const parsed = parseVolume(text, format.volumeUnit)
    return parsed.ok ? { ok: true, value: parsed.mm3 } : parsed
  }
  const typed = text.trim()
  const number = typed.toLowerCase().endsWith(shown.label.toLowerCase())
    ? typed.slice(0, -shown.label.length).trim()
    : typed
  return /^-?(\d+\.?\d*|\.\d+)$/.test(number)
    ? { ok: true, value: Number(number) / shown.factor }
    : { ok: false, error: `Enter a number such as 2.5 ${shown.label}.` }
}
