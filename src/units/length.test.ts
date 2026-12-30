import { describe, expect, it } from 'vitest'
import {
  BUILDER_LENGTH_UNITS,
  DECIMAL_PLACES_MAX,
  DESIGN_UNITS,
  formatLength,
  isDecimalUnits,
  LENGTH_UNITS,
  LENGTH_UNITS_LABELS,
  MM_PER_FOOT,
  MM_PER_INCH,
  MM_PER_US_SURVEY_FOOT,
  nearestDesignUnits,
  parseLength,
  unitFamily,
  type LengthUnit,
} from './length'
import { MeasurementDraft } from './measurement-draft'

describe('length boundaries', () => {
  it.each([
    ['20\' 6"', 6248.4],
    ['20 ft 6 in', 6248.4],
    ['246 in', 6248.4],
    ['6.25 m', 6250],
    ['6250 mm', 6250],
    ['8\' 6 1/2"', 2603.5],
    ['1/16 in', 1.5875],
    ['6.5 in', 165.1],
    ['8.6 ft', 2621.28],
    ['7 ft 14 in', 2489.2],
  ])('parses %s without display quantization', (input, expected) => {
    const result = parseLength(input, 'mm')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.millimeters).toBeCloseTo(expected, 9)
  })
  it.each(['1/0 in', '1,200 mm', '2 m + 3 in', '8 ft -', '12 mmjunk', '', 'Infinity'])(
    'rejects entire invalid input %s',
    (input) => expect(parseLength(input, 'mm').ok).toBe(false),
  )
  it('explicit units override context; bare numbers retain their labeled context', () => {
    expect(parseLength('20', 'ft')).toEqual({ ok: true, millimeters: 6096 })
    expect(parseLength('20', 'mm')).toEqual({ ok: true, millimeters: 20 })
    expect(parseLength('20 mm', 'ft')).toEqual({ ok: true, millimeters: 20 })
  })
  // Length input.
  it.each([
    ['5', 1524],
    ['5.5', 1676.4],
    ['5 3', 1600.2],
    ['5 3 1/4', 1606.55],
    ['5 3/4', 1543.05],
    ['0 3 1/4', 82.55],
    ['5 14', 1879.6],
    ['-5 3', -1600.2],
    ['5\'-3 1/4"', 1606.55],
    ['5 ft - 3 in', 1600.2],
    ['5′-3 1/4″', 1606.55],
    ["5'3", 1600.2],
    ["5' 3 1/4", 1606.55],
    ['3"', 76.2],
    ['3 1/4"', 82.55],
    ['5 3/4 in', 146.05],
    ['5 3/4 ft', 1752.6],
    ['8.6', 2621.28],
  ])('feet as the bare unit reads %s', (input, expected) => {
    const result = parseLength(input, 'ft')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.millimeters).toBeCloseTo(expected, 9)
  })
  it('inches as the bare unit keep a mixed number of inches and still take the shorthand', () => {
    expect(parseLength('5', 'in')).toEqual({ ok: true, millimeters: 127 })
    const mixed = parseLength('5 3/4', 'in')
    expect(mixed.ok && mixed.millimeters).toBeCloseTo(146.05, 9)
    const shorthand = parseLength('5 3 1/4', 'in')
    expect(shorthand.ok && shorthand.millimeters).toBeCloseTo(1606.55, 9)
  })
  it.each(['5-3', '5 3 4', '5 3.5', '5.5 3', '5 3 1/0', "5'-", '5 3 1/4 2'])(
    'refuses %s with feet as the bare unit',
    (input) => expect(parseLength(input, 'ft').ok).toBe(false),
  )
  it('metric fields have no shorthand', () => {
    for (const unit of ['mm', 'm'] as const) {
      expect(parseLength('5 3', unit).ok).toBe(false)
      expect(parseLength('5 3 1/4', unit).ok).toBe(false)
    }
    expect(parseLength('1600', 'mm')).toEqual({ ok: true, millimeters: 1600 })
    // An explicit foot mark still reads feet and inches in a metric field.
    const marked = parseLength('5\'-3"', 'mm')
    expect(marked.ok && marked.millimeters).toBeCloseTo(1600.2, 9)
  })
  it('formats carry, negative zero, and configurable precision without mutating the value', () => {
    expect(formatLength(2400, 'imperial')).toBe('7 ft 10 1/2 in')
    expect(formatLength(11.99 * 25.4, 'imperial')).toBe('1 ft 0 in')
    expect(formatLength(-0.001, 'imperial')).toBe('0 ft 0 in')
    expect(formatLength(2400, 'imperial', { notation: 'marks' })).toBe('7′-10 1/2″')
    expect(formatLength(-152.4, 'imperial', { notation: 'marks' })).toBe('-0′-6″')
    expect(formatLength(2400, 'imperial', { notation: 'words' })).toBe('7 ft 10 1/2 in')
    expect(formatLength(3708.4, 'metric', { notation: 'marks' })).toBe('3708 mm')
    // What a marks label shows can be typed back.
    const typed = parseLength(formatLength(2400, 'imperial', { notation: 'marks' }), 'ft')
    expect(typed.ok && typed.millimeters).toBeCloseTo(2400.3, 9)
    expect(formatLength(3708.4, 'metric')).toBe('3708 mm')
    expect(formatLength(3708.4, 'metric', { metricIncrementMm: 0.1 })).toBe('3708.4 mm')
  })
})

const mm = (input: string, unit: LengthUnit) => {
  const result = parseLength(input, unit)
  if (!result.ok) throw new Error(`${input}: ${result.error}`)
  return result.millimeters
}

// The inch units of a PDF.
describe('inch units', () => {
  const inches = 62.5 * MM_PER_INCH
  it('writes Inches with the Rounding and the notation', () => {
    expect(formatLength(inches, 'inches', { notation: 'marks' })).toBe('62 1/2″')
    expect(formatLength(inches, 'inches', { notation: 'words' })).toBe('62 1/2 in')
    expect(formatLength(62 * MM_PER_INCH, 'inches', { notation: 'marks' })).toBe('62″')
    expect(formatLength(0.5 * MM_PER_INCH, 'inches', { notation: 'marks' })).toBe('1/2″')
    expect(formatLength(0, 'inches', { notation: 'marks' })).toBe('0″')
    expect(formatLength(-inches, 'inches', { notation: 'marks' })).toBe('-62 1/2″')
    expect(formatLength(62.3 * MM_PER_INCH, 'inches', { imperialDenominator: 1 })).toBe('62 in')
  })
  it('writes Decimal inches with their places always shown', () => {
    expect(formatLength(inches, 'decimal-inches', { decimalPlaces: 2, notation: 'marks' })).toBe(
      '62.50″',
    )
    expect(formatLength(inches, 'decimal-inches', { decimalPlaces: 2, notation: 'words' })).toBe(
      '62.50 in',
    )
  })
  it('reads what it writes, a bare number in inches', () => {
    for (const text of ['62 1/2', '62 1/2 in', '62 1/2″', '62.50″', '62.5 in'])
      expect(mm(text, 'in')).toBeCloseTo(inches, 9)
    expect(mm('62', 'in')).toBeCloseTo(62 * MM_PER_INCH, 9)
    expect(mm('5\'-2"', 'in')).toBeCloseTo(62 * MM_PER_INCH, 9)
  })
  it('falls back on the nearest design units', () => {
    expect(nearestDesignUnits('inches')).toBe('imperial')
    expect(nearestDesignUnits('decimal-inches')).toBe('feet')
    expect(nearestDesignUnits('survey-feet')).toBe('feet')
    expect(nearestDesignUnits('metric')).toBe('metric')
  })
})

// Decimal length units.
describe('length units', () => {
  it('offers the builder units out of all units, and the design units out of those, each labelled', () => {
    // Saved designs and views name these unit ids.
    for (const unit of [
      'imperial',
      'inches',
      'metric',
      'feet',
      'decimal-inches',
      'meters',
      'survey-feet',
    ])
      expect(LENGTH_UNITS).toContain(unit)
    for (const unit of BUILDER_LENGTH_UNITS) expect(LENGTH_UNITS).toContain(unit)
    for (const unit of DESIGN_UNITS) expect(BUILDER_LENGTH_UNITS).toContain(unit)
    for (const unit of LENGTH_UNITS) expect(LENGTH_UNITS_LABELS[unit], unit).toBeTruthy()
    expect(DECIMAL_PLACES_MAX).toBeGreaterThan(0)
  })
  it('gives each unit a family and tells the decimal units apart', () => {
    expect(LENGTH_UNITS.map(unitFamily)).toEqual([
      'imperial',
      'imperial',
      'metric',
      'imperial',
      'imperial',
      'metric',
      'imperial',
    ])
    expect(LENGTH_UNITS.filter(isDecimalUnits)).toEqual([
      'feet',
      'decimal-inches',
      'meters',
      'survey-feet',
    ])
  })
  it('the US survey foot is 1200/3937 m, 2 parts per million longer than the foot', () => {
    expect(MM_PER_US_SURVEY_FOOT).toBe(1_200_000 / 3937)
    expect(MM_PER_US_SURVEY_FOOT).toBeCloseTo(304.800609601, 9)
    expect(MM_PER_US_SURVEY_FOOT / MM_PER_FOOT - 1).toBeCloseTo(2e-6, 9)
  })
})

describe('decimal units as text', () => {
  it.each([
    // Fixed places, always shown.
    [3810, 'feet', 2, '12.50 ft'],
    [3810, 'feet', 0, '13 ft'],
    [3810, 'feet', 4, '12.5000 ft'],
    [3810, 'meters', 3, '3.810 m'],
    [3810, 'meters', 0, '4 m'],
    [0, 'meters', 2, '0.00 m'],
    [12.54 * MM_PER_US_SURVEY_FOOT, 'survey-feet', 2, '12.54 ft'],
    [1586255.4, 'meters', 3, '1586.255 m'],
    // Below one unit the zero before the point stays.
    [152.4, 'feet', 2, '0.50 ft'],
    [5, 'meters', 3, '0.005 m'],
    // Ties round away from zero, on the decimal number.
    [12.345 * MM_PER_FOOT, 'feet', 2, '12.35 ft'],
    [-12.345 * MM_PER_FOOT, 'feet', 2, '-12.35 ft'],
    [2.5 * MM_PER_FOOT, 'feet', 0, '3 ft'],
    [-2.5 * MM_PER_FOOT, 'feet', 0, '-3 ft'],
    [1.0005 * 1000, 'meters', 3, '1.001 m'],
    [0.125 * 1000, 'meters', 2, '0.13 m'],
    [12.344 * MM_PER_FOOT, 'feet', 2, '12.34 ft'],
    // A carry reaches the whole number.
    [9.999 * MM_PER_FOOT, 'feet', 2, '10.00 ft'],
    // Negative values, and negative zero suppressed.
    [-304.8, 'feet', 2, '-1.00 ft'],
    [-0.0001, 'meters', 2, '0.00 m'],
    [-1, 'feet', 2, '0.00 ft'],
    [-0, 'feet', 0, '0 ft'],
    [-1.6, 'feet', 2, '-0.01 ft'],
  ] as const)('writes %s mm in %s with %s places as %s', (value, units, decimalPlaces, text) => {
    expect(formatLength(value, units, { decimalPlaces })).toBe(text)
  })
  it('shows three places unless told otherwise', () => {
    expect(formatLength(3810, 'feet')).toBe('12.500 ft')
    expect(formatLength(3810, 'meters')).toBe('3.810 m')
  })
  it('writes the two foot units with a mark in marks notation; metres have none', () => {
    const marks = { decimalPlaces: 2, notation: 'marks' } as const
    expect(formatLength(87.42 * MM_PER_FOOT, 'feet', marks)).toBe('87.42′')
    expect(formatLength(87.42 * MM_PER_US_SURVEY_FOOT, 'survey-feet', marks)).toBe('87.42′')
    expect(formatLength(-152.4, 'feet', marks)).toBe('-0.50′')
    expect(formatLength(3810, 'meters', marks)).toBe('3.81 m')
    expect(formatLength(3810, 'feet', { decimalPlaces: 2, notation: 'words' })).toBe('12.50 ft')
  })
  it('leaves the unit off a decimal unit only, as a coordinate label does', () => {
    const bare = { decimalPlaces: 3, omitUnit: true } as const
    expect(formatLength(5204.25 * MM_PER_US_SURVEY_FOOT, 'survey-feet', bare)).toBe('5204.250')
    expect(formatLength(1586255.4, 'meters', bare)).toBe('1586.255')
    expect(formatLength(-304.8, 'feet', { ...bare, notation: 'marks' })).toBe('-1.000')
    expect(formatLength(3810, 'imperial', { omitUnit: true })).toBe('12 ft 6 in')
    expect(formatLength(3810, 'imperial', { omitUnit: true, notation: 'marks' })).toBe('12′-6″')
    expect(formatLength(3810, 'metric', { omitUnit: true })).toBe('3810 mm')
  })
  it('ignores the precision of the other units', () => {
    const all = { imperialDenominator: 2, metricIncrementMm: 10, decimalPlaces: 3 }
    expect(formatLength(3811, 'feet', all)).toBe('12.503 ft')
    expect(formatLength(3811, 'metric', all)).toBe('3810 mm')
    expect(formatLength(3811, 'imperial', all)).toBe('12 ft 6 in')
  })
  it('refuses places outside 0 to 4 and a value that is not finite', () => {
    for (const decimalPlaces of [-1, 5, 1.5, Number.NaN])
      expect(() => formatLength(1, 'feet', { decimalPlaces })).toThrow('Invalid decimal places')
    expect(() => formatLength(Number.NaN, 'meters')).toThrow('Length must be finite')
  })
  it('LF13: 2 000 000 US survey feet read 2000004.00 ft in decimal feet', () => {
    const saved = 2_000_000 * MM_PER_US_SURVEY_FOOT
    expect(saved).toBeCloseTo(609_601_219.202, 3)
    expect(formatLength(saved, 'survey-feet', { decimalPlaces: 2 })).toBe('2000000.00 ft')
    expect(formatLength(saved, 'feet', { decimalPlaces: 2 })).toBe('2000004.00 ft')
    expect(formatLength(saved, 'feet', { decimalPlaces: 3 })).toBe('2000004.000 ft')
    expect(formatLength(saved, 'meters', { decimalPlaces: 3 })).toBe('609601.219 m')
    expect(formatLength(saved, 'metric')).toBe('609601219 mm')
  })
})

// Typing a length.
describe('the unit in force of a typed length', () => {
  it.each([
    ['ft', 12.5 * MM_PER_FOOT],
    ['mm', 12.5],
    ['m', 12500],
    ['usft', 12.5 * MM_PER_US_SURVEY_FOOT],
    ['in', 12.5 * 25.4],
  ] as const)('a bare 12.5 in a %s field', (unit, expected) => {
    expect(mm('12.5', unit)).toBeCloseTo(expected, 9)
    expect(mm('-12.5', unit)).toBeCloseTo(-expected, 9)
  })
  it('LF05: 3.81 in a meters field is 3810 mm, shown 3.810 m at three places', () => {
    expect(mm('3.81', 'm')).toBe(3810)
    expect(formatLength(mm('3.81', 'm'), 'meters', { decimalPlaces: 3 })).toBe('3.810 m')
  })
  it('LF04: a decimal feet field takes a bare number, feet and inches and millimetres', () => {
    for (const [input, expected] of [
      ['12.5', 3810],
      ['5\' 3 1/4"', 1606.55],
      ['1200 mm', 1200],
    ] as const)
      expect(mm(input, 'ft')).toBeCloseTo(expected, 9)
    expect(formatLength(mm('5\' 3 1/4"', 'ft'), 'feet', { decimalPlaces: 2 })).toBe('5.27 ft')
    expect(formatLength(mm('1200 mm', 'ft'), 'feet', { decimalPlaces: 2 })).toBe('3.94 ft')
  })
  it.each([
    ['5\' 3 1/4"', 5 + 3.25 / 12],
    ['5 3 1/4', 5 + 3.25 / 12],
    ['63.25"', 63.25 / 12],
    ['5′-3 1/4″', 5 + 3.25 / 12],
    ['5 ft 3 in', 5.25],
    ['5 3', 5.25],
    ['5 3/4', 5 + 0.75 / 12],
    ['63 in', 5.25],
    ['-5 3', -5.25],
    ['432.10 ft', 432.1],
    ["432.10'", 432.1],
    ['432.10', 432.1],
  ])('a US survey feet field reads %s in survey feet and their twelfths', (input, feet) => {
    expect(mm(input, 'usft')).toBeCloseTo(feet * MM_PER_US_SURVEY_FOOT, 9)
    // The same text in a decimal feet field is the international foot.
    expect(mm(input, 'ft')).toBeCloseTo(feet * MM_PER_FOOT, 9)
  })
  it('LF16: 5\' 3 1/4" is 1606.55 mm in decimal feet and 1606.553 mm in US survey feet', () => {
    const feet = mm('5\' 3 1/4"', 'ft')
    const survey = mm('5\' 3 1/4"', 'usft')
    expect(feet).toBeCloseTo(1606.55, 9)
    expect(survey).toBeCloseTo((5 + 3.25 / 12) * MM_PER_US_SURVEY_FOOT, 9)
    expect(survey).toBeCloseTo(1606.553, 3)
    expect(survey - feet).toBeGreaterThan(0.003)
    expect(formatLength(feet, 'feet', { decimalPlaces: 2 })).toBe('5.27 ft')
    expect(formatLength(survey, 'survey-feet', { decimalPlaces: 2 })).toBe('5.27 ft')
  })
  it('metric input is exact in every field', () => {
    for (const unit of ['ft', 'usft', 'mm', 'm', 'in'] as const) {
      expect(mm('1200 mm', unit)).toBe(1200)
      expect(mm('2.5 m', unit)).toBe(2500)
    }
  })
  it('usft and ft (US) mean the survey foot in any field; ift the international foot', () => {
    for (const unit of ['ft', 'usft', 'mm', 'm', 'in'] as const) {
      expect(mm('100 usft', unit)).toBe(100 * MM_PER_US_SURVEY_FOOT)
      expect(mm('100usft', unit)).toBe(100 * MM_PER_US_SURVEY_FOOT)
      expect(mm('100 ft (US)', unit)).toBe(100 * MM_PER_US_SURVEY_FOOT)
      expect(mm('100 ft(us)', unit)).toBe(100 * MM_PER_US_SURVEY_FOOT)
      expect(mm('-1/2 usft', unit)).toBe(-0.5 * MM_PER_US_SURVEY_FOOT)
      expect(mm('100 ift', unit)).toBeCloseTo(30480, 9)
    }
    expect(mm('100 ft', 'usft')).toBe(100 * MM_PER_US_SURVEY_FOOT)
    expect(mm('100 ft', 'mm')).toBeCloseTo(30480, 9)
  })
  it('keeps the grammar: no compound with usft, no shorthand in a metric field', () => {
    for (const input of ['5 usft 3 in', '5 3 usft 1', 'usft', '5 ft (uk)', '5 ft us'])
      expect(parseLength(input, 'usft').ok).toBe(false)
    for (const input of ['5-3', '5 3 4', '5 3.5', '5.5 3', '5 3 1/0', "5'-", '2,000,000', '1e6'])
      expect(parseLength(input, 'usft').ok).toBe(false)
    expect(parseLength('5 3 1/4', 'm').ok).toBe(false)
  })
  it.each([
    ['survey-feet', 'usft', 0],
    ['survey-feet', 'usft', 2],
    ['survey-feet', 'usft', 4],
    ['feet', 'ft', 2],
    ['feet', 'ft', 4],
    ['meters', 'm', 3],
  ] as const)(
    'LF17: what a %s field shows parses back to the same length (%s, %s places)',
    (units, unit, decimalPlaces) => {
      for (const feet of [432.1, -0.37, 5204.25, 1_876_500.123, 2_000_000]) {
        const shownMm = mm(
          formatLength(feet * MM_PER_US_SURVEY_FOOT, units, { decimalPlaces }),
          unit,
        )
        const text = formatLength(shownMm, units, { decimalPlaces })
        // Typed back, the text is the same length within float tolerance and reads the same.
        expect(mm(text, unit)).toBeCloseTo(shownMm, 6)
        expect(formatLength(mm(text, unit), units, { decimalPlaces })).toBe(text)
        // With marks too.
        const marks = formatLength(shownMm, units, { decimalPlaces, notation: 'marks' })
        expect(mm(marks, unit)).toBeCloseTo(shownMm, 6)
      }
    },
  )
  it('LF17: 432.10 ft read from a US survey feet field and typed back does not move', () => {
    const saved = 432.1 * MM_PER_US_SURVEY_FOOT
    const text = formatLength(saved, 'survey-feet', { decimalPlaces: 2 })
    expect(text).toBe('432.10 ft')
    expect(Math.abs(mm(text, 'usft') - saved)).toBeLessThan(1e-9)
    // Read as the international foot it would shift by 2 parts per million.
    expect(Math.abs(mm(text, 'ft') - saved)).toBeGreaterThan(2e-4)
    const draft = new MeasurementDraft('base', saved, text, 'usft')
    draft.setText('432.1')
    expect(draft.evaluate('base')).toEqual({ status: 'no-change' })
    draft.setText('433')
    const moved = draft.evaluate('base')
    expect(moved.status === 'ready' && moved.millimeters).toBe(433 * MM_PER_US_SURVEY_FOOT)
  })
})

describe('U01–U05 measurement drafts', () => {
  it('untouched/restored rounded text preserves precise physical value', () => {
    const draft = new MeasurementDraft('base', 2400, formatLength(2400, 'imperial'), 'ft')
    draft.setText('bad')
    draft.setText(draft.initialText)
    let calls = 0
    expect(
      draft.commit('base', () => {
        calls++
        return null
      }),
    ).toEqual({ status: 'no-change' })
    expect(calls).toBe(0)
  })
  it('freezes default units and commits only once across Enter and blur', () => {
    const draft = new MeasurementDraft('base', 2400, '8', 'ft')
    draft.setText('20')
    let committed = 0
    const apply = (mm: number) => {
      committed++
      expect(mm).toBe(6096)
      return null
    }
    expect(draft.commit('base', apply).status).toBe('ready')
    expect(draft.commit('new-revision', apply).status).toBe('closed')
    expect(committed).toBe(1)
  })
  it('retains malformed and geometry-rejected drafts for correction', () => {
    const draft = new MeasurementDraft('base', 2400, '2400 mm', 'mm')
    draft.setText('1/0 in')
    expect(
      draft.commit('base', () => {
        throw Error('must not apply')
      }).status,
    ).toBe('invalid')
    draft.setText('2500 mm')
    expect(draft.commit('base', () => 'Outside host').status).toBe('invalid')
    expect(draft.text).toBe('2500 mm')
    expect(draft.commit('base', () => null).status).toBe('ready')
  })
  it('cancellation and stale references never overwrite current geometry', () => {
    const draft = new MeasurementDraft('base', 2400, '2400 mm', 'mm')
    draft.setText('2500')
    expect(draft.evaluate('newer').status).toBe('stale')
    draft.cancel()
    expect(
      draft.commit('base', () => {
        throw Error('must not apply')
      }).status,
    ).toBe('closed')
  })
})
