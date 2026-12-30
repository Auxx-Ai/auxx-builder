/**
 * A unit a typed length is in. As the bare-number unit of a field it is also the unit in force:
 * with `usft` the field is in US survey feet, where a typed foot is the survey foot (`parseLength`).
 */
export type LengthUnit = 'mm' | 'm' | 'in' | 'ft' | 'usft'
export type ParseLengthResult = { ok: true; millimeters: number } | { ok: false; error: string }
export const MM_PER_INCH = 25.4
export const MM_PER_FOOT = 304.8
/** The yard, written out: three times `MM_PER_FOOT` in floating point is not 914.4 exactly. */
export const MM_PER_YARD = 914.4
/**
 * The US survey foot, 1200/3937 m = 304.800 609 601… mm: 2 parts per million longer than the
 * international foot (`MM_PER_FOOT`), which is 4 ft at a state-plane value of 2 000 000 ft. Only
 * the `survey-feet` units of an annotation or the Survey point use it; saved numbers stay
 * millimetres.
 */
export const MM_PER_US_SURVEY_FOOT = 1_200_000 / 3937

/**
 * The units a length is written in: feet and inches, millimetres, and the three decimal units.
 */
export const LENGTH_UNITS = [
  'imperial',
  'inches',
  'metric',
  'feet',
  'decimal-inches',
  'meters',
  'survey-feet',
] as const
export type LengthUnits = (typeof LENGTH_UNITS)[number]
/**
 * The units of a builder annotation and the Survey point: every unit but the two inch units, which
 * only a PDF scale, condition or measurement may use.
 */
export const BUILDER_LENGTH_UNITS = [
  'imperial',
  'metric',
  'feet',
  'meters',
  'survey-feet',
] as const satisfies readonly LengthUnits[]
/** A design's display units: every builder unit but US survey feet, which only an override may use. */
export const DESIGN_UNITS = [
  'imperial',
  'metric',
  'feet',
  'meters',
] as const satisfies readonly Exclude<(typeof BUILDER_LENGTH_UNITS)[number], 'survey-feet'>[]
export type DesignUnits = (typeof DESIGN_UNITS)[number]
/** The unit as a Units field names it. */
export const LENGTH_UNITS_LABELS: Readonly<Record<LengthUnits, string>> = {
  imperial: 'Feet and inches',
  inches: 'Inches',
  metric: 'Millimeters',
  feet: 'Decimal feet',
  'decimal-inches': 'Decimal inches',
  meters: 'Meters',
  'survey-feet': 'US survey feet',
}
/** What follows the units besides the text of a length: scale presets, text heights, the area unit. */
export type UnitFamily = 'imperial' | 'metric'
export const unitFamily = (units: LengthUnits): UnitFamily =>
  units === 'metric' || units === 'meters' ? 'metric' : 'imperial'
/** The units written as one decimal number with `decimalPlaces`. */
export type DecimalUnits = Exclude<LengthUnits, 'imperial' | 'inches' | 'metric'>
export const isDecimalUnits = (units: LengthUnits): units is DecimalUnits =>
  units !== 'imperial' && units !== 'inches' && units !== 'metric'
/** The units rounded to a fraction of an inch (`imperialDenominator`). */
export const isFractionUnits = (units: LengthUnits): units is 'imperial' | 'inches' =>
  units === 'imperial' || units === 'inches'
/**
 * The design units nearest `units`, for a field that names design units beside the preferences it
 * shows and reads in.
 */
export const nearestDesignUnits = (units: LengthUnits): DesignUnits =>
  units === 'survey-feet' || units === 'decimal-inches'
    ? 'feet'
    : units === 'inches'
      ? 'imperial'
      : units
/** The most decimal places a decimal unit shows. */
export const DECIMAL_PLACES_MAX = 4
/**
 * Decimal places of a design made from the new-design form (`createTemplate`, `newDesignFormat`),
 * and of a decimal unit that has none saved (3). Every saved design keeps its own
 * `preferences.decimalPlaces` (required since schema 41); `createDesign` keeps the 2 the schema 40
 * → 41 upgrade gave every earlier design.
 */
export const DEFAULT_DECIMAL_PLACES = 3
const MM_PER_DECIMAL_UNIT: Readonly<Record<DecimalUnits, number>> = {
  feet: MM_PER_FOOT,
  'decimal-inches': MM_PER_INCH,
  meters: 1000,
  'survey-feet': MM_PER_US_SURVEY_FOOT,
}

/** The typed units and their millimetres; `ift` is the international foot wherever it is typed. */
const factors = {
  mm: 1,
  m: 1000,
  in: MM_PER_INCH,
  ft: MM_PER_FOOT,
  usft: MM_PER_US_SURVEY_FOOT,
  ift: MM_PER_FOOT,
}
/** The same in a US survey feet field: a typed foot is the survey foot, an inch its twelfth. */
const surveyFactors: typeof factors = {
  ...factors,
  in: MM_PER_US_SURVEY_FOOT / 12,
  ft: MM_PER_US_SURVEY_FOOT,
}
/** What may be written after a number, and the unit it means. */
const UNIT_MARKS: Readonly<Record<string, keyof typeof factors>> = {
  mm: 'mm',
  m: 'm',
  in: 'in',
  '"': 'in',
  ft: 'ft',
  "'": 'ft',
  usft: 'usft',
  'ft(us)': 'usft',
  ift: 'ift',
}
const numericPattern = '(?:\\d+(?:\\.\\d+)?|\\.\\d+|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+)'
function magnitude(text: string): number {
  if (!text.includes('/')) return Number(text)
  const parts = text.trim().split(/\s+/)
  const fraction = parts.pop()!.split('/')
  return (parts.length ? Number(parts[0]) : 0) + Number(fraction[0]) / Number(fraction[1])
}

/** The message of every length the grammar refuses. */
export const LENGTH_FORMAT_ERROR =
  'Enter a length such as 5 3 1/4, 5\'-3 1/4", 63 in or 1600 mm; use a decimal point.'
const WHOLE = '\\d+'
const FRACTION = '\\d+\\/\\d+'
/** Feet with a foot mark, then inches: one hyphen may follow the mark, and the inch mark is optional. */
const MARKED_COMPOUND = new RegExp(
  `^([+-]?)(${numericPattern})\\s*(?:ft|')\\s*(?:-\\s*)?(${numericPattern})\\s*(?:in|")?$`,
)
/** The shorthand without unit marks: feet, whole inches and an optional fraction (`5 3 1/4`). */
const BARE_COMPOUND = new RegExp(`^([+-]?)(${WHOLE})\\s+(${WHOLE})(?:\\s+(${FRACTION}))?$`)
/** Feet and a fraction of an inch without unit marks (`5 3/4`), when a bare number is feet. */
const BARE_FEET_FRACTION = new RegExp(`^([+-]?)(${WHOLE})\\s+(${FRACTION})$`)
const SIMPLE = new RegExp(
  `^([+-]?)(${numericPattern})\\s*(ft\\s*\\(us\\)|usft|ift|mm|m|in|ft|'|")?$`,
)

/**
 * Conservative English grammar: no locale guessing, arithmetic, or mixed metric/imperial
 * expressions. Where a bare number is feet or inches (`defaultUnit`), parts separated by spaces are
 * feet, inches and a fraction as in Revit; a decimal is never split into feet and inches.
 *
 * `defaultUnit` is the unit in force of the field. With `usft` a bare number is US survey feet and
 * every typed foot and inch (`ft`, `′`, `in`, `″`) is the survey foot and its twelfth, so what the
 * field shows can be typed back unchanged; `ift` is the international foot there. `usft` or `ft
 * (US)` is the survey foot in any field, and millimetres and metres are always exact.
 */
export function parseLength(input: string, defaultUnit: LengthUnit): ParseLengthResult {
  const text = input.trim().toLowerCase().replace(/[′’]/g, "'").replace(/[″“”]/g, '"')
  const feetBare = defaultUnit === 'ft' || defaultUnit === 'usft'
  const imperial = feetBare || defaultUnit === 'in'
  const unitMm = defaultUnit === 'usft' ? surveyFactors : factors
  const sign = (mark: string) => (mark === '-' ? -1 : 1)
  const feetInches = (mark: string, feet: number, inches: number) =>
    sign(mark) * (feet * unitMm.ft + inches * unitMm.in)
  let result: number
  const marked = MARKED_COMPOUND.exec(text)
  const bare = imperial ? BARE_COMPOUND.exec(text) : null
  const feetFraction = feetBare ? BARE_FEET_FRACTION.exec(text) : null
  if (marked) result = feetInches(marked[1], magnitude(marked[2]), magnitude(marked[3]))
  else if (bare)
    result = feetInches(
      bare[1],
      Number(bare[2]),
      Number(bare[3]) + (bare[4] ? magnitude(bare[4]) : 0),
    )
  else if (feetFraction)
    result = feetInches(feetFraction[1], Number(feetFraction[2]), magnitude(feetFraction[3]))
  else {
    const simple = SIMPLE.exec(text)
    if (!simple) return { ok: false, error: LENGTH_FORMAT_ERROR }
    const unit = simple[3] ? UNIT_MARKS[simple[3].replace(/\s+/g, '')] : defaultUnit
    result = sign(simple[1]) * magnitude(simple[2]) * unitMm[unit]
  }
  return Number.isFinite(result)
    ? { ok: true, millimeters: result === 0 ? 0 : result }
    : { ok: false, error: 'Length must be finite; fraction denominator cannot be zero.' }
}

/** Greatest common divisor of two non-negative integers. */
export const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
/**
 * How a drawn dimension label shows its fraction: on the text line (`1/2`), or stacked as AutoCAD
 * does, with a slash (`diagonal`) or a bar (`horizontal`).
 */
export const FRACTION_FORMATS = ['inline', 'diagonal', 'horizontal'] as const
export type FractionFormat = (typeof FRACTION_FORMATS)[number]
/** How feet and inches are written: `7 ft 10 1/2 in` (words) or `7′-10 1/2″` (marks). */
export const IMPERIAL_NOTATIONS = ['words', 'marks'] as const
export type ImperialNotation = (typeof IMPERIAL_NOTATIONS)[number]
/**
 * A length in a decimal unit with its places always shown (`12.50 ft`, `3.810 m`). US survey feet
 * read `ft` as a surveyor writes them; with marks the two foot units read `87.42′`, decimal inches
 * `62.50″` (`62.50 in` in words) and metres keep `m`. The tie is taken on the decimal number (15 significant digits), so 12.345 ft reads `12.35`
 * although its millimetres are not exactly that.
 */
function formatDecimalLength(
  mm: number,
  units: DecimalUnits,
  places: number,
  notation: ImperialNotation | undefined,
  omitUnit: boolean | undefined,
): string {
  if (!Number.isInteger(places) || places < 0 || places > DECIMAL_PLACES_MAX)
    throw new Error('Invalid decimal places')
  const scaled = (Math.abs(mm) / MM_PER_DECIMAL_UNIT[units]) * 10 ** places
  const digits = String(Math.round(Number(scaled.toPrecision(15)))).padStart(places + 1, '0')
  const whole = digits.slice(0, digits.length - places)
  const number = places ? `${whole}.${digits.slice(-places)}` : whole
  const sign = mm < 0 && /[1-9]/.test(digits) ? '-' : ''
  const unit = omitUnit
    ? ''
    : units === 'meters'
      ? ' m'
      : units === 'decimal-inches'
        ? notation === 'marks'
          ? '″'
          : ' in'
        : notation === 'marks'
          ? '′'
          : ' ft'
  return `${sign}${number}${unit}`
}

/**
 * Display ties round away from zero, carry normalizes inches, and negative zero is suppressed.
 * `notation` is `'words'` unless a drawn dimension label asks for marks; fields that are typed into
 * keep words. `omitUnit` leaves the unit off a decimal unit (`5204.250`), as a coordinate label
 * writes it; feet and inches and millimetres always keep theirs.
 */
export function formatLength(
  mm: number,
  mode: LengthUnits,
  options: {
    imperialDenominator?: number
    metricIncrementMm?: number
    decimalPlaces?: number
    notation?: ImperialNotation
    omitUnit?: boolean
  } = {},
): string {
  if (!Number.isFinite(mm)) throw new Error('Length must be finite')
  if (isDecimalUnits(mode))
    return formatDecimalLength(
      mm,
      mode,
      options.decimalPlaces ?? DEFAULT_DECIMAL_PLACES,
      options.notation,
      options.omitUnit,
    )
  if (mode === 'metric') {
    const step = options.metricIncrementMm ?? 1
    if (!Number.isFinite(step) || step <= 0) throw new Error('Invalid metric display increment')
    const rounded = Number((Math.round(Math.abs(mm) / step) * step).toPrecision(15))
    return `${mm < 0 && rounded !== 0 ? '-' : ''}${rounded} mm`
  }
  const denominator = options.imperialDenominator ?? 16
  if (!Number.isInteger(denominator) || denominator <= 0 || denominator > 1024)
    throw new Error('Invalid imperial display denominator')
  const ticks = Math.round((Math.abs(mm) / MM_PER_INCH) * denominator)
  const feet = Math.floor(ticks / (12 * denominator))
  const remainder = ticks % (12 * denominator)
  const inches = Math.floor(remainder / denominator)
  const numerator = remainder % denominator
  const divisor = numerator ? gcd(numerator, denominator) : 1
  const fraction = numerator ? ` ${numerator / divisor}/${denominator / divisor}` : ''
  const sign = mm < 0 && ticks !== 0 ? '-' : ''
  if (mode === 'inches') {
    const whole = Math.floor(ticks / denominator)
    const text = whole || !fraction ? `${whole}${fraction}` : fraction.trim()
    return `${sign}${text}${options.notation === 'marks' ? '″' : ' in'}`
  }
  return options.notation === 'marks'
    ? `${sign}${feet}′-${inches}${fraction}″`
    : `${sign}${feet} ft ${inches}${fraction} in`
}
