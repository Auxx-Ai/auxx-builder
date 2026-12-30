/**
 * The Format rows of measurement types and measurements (schema 37; `../measure/length-format-rows`):
 * Units, Rounding or Decimals of those units, for feet and inches Fractions and Notation, and for
 * inches Notation. The
 * Inspector's Measurement section gives the states, override marks and writes; the types and
 * condition dialogs use `PdfTypeLengthFormatFields`.
 */
import { effectiveLengthFormat, type LengthFormatOverrides } from '../../units/display'
import { FRACTION_FORMAT_OPTIONS, IMPERIAL_NOTATION_OPTIONS } from '../../units/format-options'
import {
  type FractionFormat,
  type ImperialNotation,
  isFractionUnits,
  type LengthUnits,
} from '../../units/length'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import { MEASUREMENT_LENGTH_FIELDS } from '../measure/chain'
import { MEASURE_LENGTH_SYSTEM_DEFAULTS } from '../measure/format'
import {
  precisionChoices,
  precisionPatch,
  precisionTitle,
  precisionValue,
} from '../measure/length-format-rows'
import {
  areaUnitOptions,
  decimalsOptions,
  unitsOptions,
  volumeUnitOptions,
} from '../measure/ui/calibrate-model'
import type { PdfQuantityFormat } from '../model/calibration'
import { type PdfFieldOption, type PdfRowOverride, PdfSelectField } from './fields'
import type { PdfFieldState } from './markup-fields'

type LengthPatch = NonNullable<PdfMeasurementValuesPatch['length']>

const known = <V,>(value: V): PdfFieldState<V> => ({ value, mixed: false })

const FRACTION_OPTIONS: PdfFieldOption<FractionFormat>[] = FRACTION_FORMAT_OPTIONS.map(
  ({ value, label }) => ({ value, label }),
)
const NOTATION_OPTIONS: PdfFieldOption<ImperialNotation>[] = IMPERIAL_NOTATION_OPTIONS.map(
  ({ value, label }) => ({ value, label }),
)

export type PdfLengthFormatRow = 'units' | 'precision' | 'fractionFormat' | 'imperialNotation'

export interface PdfLengthFormatFieldsProps<U extends string> {
  units: PdfFieldState<U>
  unitsOptions: readonly PdfFieldOption<U>[]
  /** The units the Precision row is of; null hides it. */
  precisionUnits: LengthUnits | null
  precision: PdfFieldState<string> | null
  /** Null hides the row (not feet and inches, or inches for Notation). */
  fractionFormat: PdfFieldState<FractionFormat> | null
  imperialNotation: PdfFieldState<ImperialNotation> | null
  override?: (row: PdfLengthFormatRow) => PdfRowOverride
  disabled?: boolean
  onCommitUnits: (units: U) => string | null
  onCommit: (patch: LengthPatch) => string | null
}

export function PdfLengthFormatFields<U extends string>({
  units,
  unitsOptions,
  precisionUnits,
  precision,
  fractionFormat,
  imperialNotation,
  override,
  disabled,
  onCommitUnits,
  onCommit,
}: PdfLengthFormatFieldsProps<U>) {
  return (
    <>
      <PdfSelectField
        label="Units"
        description="The units the real lengths are written in."
        state={units}
        override={override?.('units')}
        options={unitsOptions}
        disabled={disabled}
        onCommit={onCommitUnits}
      />
      {precisionUnits && precision && (
        <PdfSelectField
          label={precisionTitle(precisionUnits)}
          state={precision}
          override={override?.('precision')}
          options={precisionChoices(precisionUnits)}
          disabled={disabled}
          onCommit={(value) => onCommit(precisionPatch(precisionUnits, value))}
        />
      )}
      {fractionFormat && (
        <PdfSelectField
          label="Fractions"
          state={fractionFormat}
          override={override?.('fractionFormat')}
          options={FRACTION_OPTIONS}
          disabled={disabled}
          onCommit={(value) => onCommit({ fractionFormat: value })}
        />
      )}
      {imperialNotation && (
        <PdfSelectField
          label="Notation"
          state={imperialNotation}
          override={override?.('imperialNotation')}
          options={NOTATION_OPTIONS}
          disabled={disabled}
          onCommit={(value) => onCommit({ imperialNotation: value })}
        />
      )}
    </>
  )
}

/** The Units choice of a type that writes lengths in its scale's units. */
const FROM_SCALE = 'scale'
type TypeUnits = LengthUnits | typeof FROM_SCALE
type QuantityPatch = NonNullable<PdfMeasurementValuesPatch['quantityFormat']>
const TYPE_UNITS_OPTIONS: { value: TypeUnits; label: string }[] = [
  { value: FROM_SCALE, label: 'From scale' },
  ...unitsOptions(),
]
/** Every length format field cleared (From scale). */
const CLEAR_LENGTH: LengthPatch = Object.fromEntries(
  MEASUREMENT_LENGTH_FIELDS.map((key) => [key, null]),
)

/**
 * A type's Format rows (schema 37): Units (From scale, or the type's own), and with own units their
 * precision and, in feet and inches, Fractions and Notation. From scale clears every field.
 */
export function PdfTypeLengthFormatFields({
  length,
  onCommit,
}: {
  length: LengthFormatOverrides | undefined
  onCommit: (patch: LengthPatch) => string | null
}) {
  const units = length?.units ?? null
  const format = effectiveLengthFormat(MEASURE_LENGTH_SYSTEM_DEFAULTS, length)
  const imperial = units === 'imperial'
  const notated = units !== null && isFractionUnits(units)
  return (
    <PdfLengthFormatFields<TypeUnits>
      units={known<TypeUnits>(units ?? FROM_SCALE)}
      unitsOptions={TYPE_UNITS_OPTIONS}
      precisionUnits={units}
      precision={units ? known(precisionValue(format, units)) : null}
      fractionFormat={imperial ? known(format.fractionFormat ?? 'inline') : null}
      imperialNotation={notated ? known(format.imperialNotation ?? 'marks') : null}
      onCommitUnits={(next) => onCommit(next === FROM_SCALE ? CLEAR_LENGTH : { units: next })}
      onCommit={onCommit}
    />
  )
}

/** Decimals of an area or volume unit a type picks while it names none (a scale's default). */
const QUANTITY_DECIMALS_DEFAULT = 2

function PdfQuantityUnitFields<U extends string>({
  title,
  unit,
  decimals,
  unitOptions,
  onCommitUnit,
  onCommitDecimals,
}: {
  title: string
  unit: U | undefined
  decimals: number
  unitOptions: readonly PdfFieldOption<U>[]
  onCommitUnit: (unit: U | null) => string | null
  onCommitDecimals: (decimals: number) => string | null
}) {
  const options: PdfFieldOption<U | typeof FROM_SCALE>[] = [
    { value: FROM_SCALE, label: 'From scale' },
    ...unitOptions,
  ]
  return (
    <>
      <PdfSelectField
        label={`${title} units`}
        state={known<U | typeof FROM_SCALE>(unit ?? FROM_SCALE)}
        options={options}
        onCommit={(next) => onCommitUnit(next === FROM_SCALE ? null : (next as U))}
      />
      {unit && (
        <PdfSelectField
          label={`${title} decimals`}
          state={known(String(decimals))}
          options={decimalsOptions()}
          onCommit={(next) => onCommitDecimals(Number(next))}
        />
      )}
    </>
  )
}

/**
 * A type's Area and Volume rows (schema 72): each From scale, or the type's own unit with its
 * decimals. Picking a unit saves the decimals it shows; From scale clears both.
 */
export function PdfTypeQuantityFormatFields({
  format,
  onCommit,
}: {
  format: PdfQuantityFormat | undefined
  onCommit: (patch: QuantityPatch) => string | null
}) {
  const areaDecimals = format?.areaDecimals ?? QUANTITY_DECIMALS_DEFAULT
  const volumeDecimals = format?.volumeDecimals ?? QUANTITY_DECIMALS_DEFAULT
  return (
    <>
      <PdfQuantityUnitFields
        title="Area"
        unit={format?.areaUnit}
        decimals={areaDecimals}
        unitOptions={areaUnitOptions()}
        onCommitUnit={(areaUnit) =>
          onCommit({ areaUnit, areaDecimals: areaUnit ? areaDecimals : null })
        }
        onCommitDecimals={(decimals) => onCommit({ areaDecimals: decimals })}
      />
      <PdfQuantityUnitFields
        title="Volume"
        unit={format?.volumeUnit}
        decimals={volumeDecimals}
        unitOptions={volumeUnitOptions()}
        onCommitUnit={(volumeUnit) =>
          onCommit({ volumeUnit, volumeDecimals: volumeUnit ? volumeDecimals : null })
        }
        onCommitDecimals={(decimals) => onCommit({ volumeDecimals: decimals })}
      />
    </>
  )
}
