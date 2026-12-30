import { describe, expect, it } from 'vitest'
import { ownedFormErrors } from '../model/owned-form'
import type { PdfFieldFormat } from '../model/owned-form'
import { testField, testWidget } from './form-test-fixtures'
import {
  commitFieldInput,
  datePatternTokens,
  fieldEditText,
  fieldFormat,
  fieldFormatScripts,
  fieldInputMode,
  formatDateParts,
  formatDisplay,
  formatFieldText,
  formatSample,
  formatSpecial,
  formatValue,
  keystrokeAccepted,
  numberText,
  PDF_FIELD_DATE_PATTERNS,
  PDF_FIELD_TIME_PATTERNS,
  parseDateText,
  parseFieldFormatScripts,
  parseTypedNumber,
  scriptCallArgs,
} from './formats'

type NumberFormat = Extract<PdfFieldFormat, { kind: 'number' }>
const num = (extra: Partial<NumberFormat> = {}): NumberFormat => ({
  kind: 'number',
  decimals: 2,
  separator: 'comma-dot',
  negative: 'minus',
  ...extra,
})
const TODAY = new Date(2026, 9, 15)

describe('number display (AFNumber_Format)', () => {
  it('writes the five separator styles', () => {
    const shown = (separator: NumberFormat['separator']) =>
      formatFieldText(num({ separator }), '1234567.891')
    expect(shown('comma-dot')).toBe('1,234,567.89')
    expect(shown('none-dot')).toBe('1234567.89')
    expect(shown('dot-comma')).toBe('1.234.567,89')
    expect(shown('none-comma')).toBe('1234567,89')
    expect(shown('apostrophe-dot')).toBe("1'234'567.89")
  })

  it('rounds half away from zero without float noise', () => {
    expect(formatFieldText(num(), '1.005')).toBe('1.01')
    expect(formatFieldText(num(), '-1.005')).toBe('-1.01')
    expect(formatFieldText(num({ decimals: 0 }), '2.5')).toBe('3')
    expect(formatFieldText(num({ decimals: 0 }), '999.5')).toBe('1,000')
    expect(formatFieldText(num({ decimals: 3 }), '0')).toBe('0.000')
  })

  it('writes the four negative styles, red as a flag', () => {
    expect(formatDisplay(num(), '-1234.5')).toEqual({ text: '-1,234.50' })
    expect(formatDisplay(num({ negative: 'red' }), '-1234.5')).toEqual({
      text: '1,234.50',
      red: true,
    })
    expect(formatDisplay(num({ negative: 'parentheses' }), '-1234.5')).toEqual({
      text: '(1,234.50)',
    })
    expect(formatDisplay(num({ negative: 'red-parentheses' }), '-1234.5')).toEqual({
      text: '(1,234.50)',
      red: true,
    })
    // A negative that rounds to zero is not negative.
    expect(formatDisplay(num({ negative: 'parentheses' }), '-0.001')).toEqual({ text: '0.00' })
  })

  it('writes the currency string as is, before or after', () => {
    expect(formatFieldText(num({ currency: { symbol: '$', position: 'before' } }), '-5')).toBe(
      '-$5.00',
    )
    expect(
      formatFieldText(
        num({ separator: 'dot-comma', currency: { symbol: ' €', position: 'after' } }),
        '1234.5',
      ),
    ).toBe('1.234,50 €')
    expect(
      formatFieldText(
        num({ negative: 'parentheses', currency: { symbol: '$', position: 'before' } }),
        '-3',
      ),
    ).toBe('($3.00)')
  })

  it('shows nothing for a saved value that is not a number, and empty as empty', () => {
    expect(formatFieldText(num(), 'abc')).toBe('')
    expect(formatFieldText(num(), '')).toBe('')
    // AFMakeNumber takes a comma decimal.
    expect(formatFieldText(num(), '12,5')).toBe('12.50')
  })
})

describe('percent display (AFPercent_Format)', () => {
  it('shows the fraction times 100', () => {
    const format: PdfFieldFormat = { kind: 'percent', decimals: 2, separator: 'comma-dot' }
    expect(formatFieldText(format, '0.5')).toBe('50.00%')
    expect(formatFieldText(format, '12.345')).toBe('1,234.50%')
    expect(formatFieldText(format, '-0.25')).toBe('-25.00%')
    expect(formatFieldText({ ...format, separator: 'dot-comma', decimals: 1 }, '0.1234')).toBe(
      '12,3%',
    )
  })
})

describe('dates and times (util.printd)', () => {
  const parts = { year: 2026, month: 1, day: 5, hour: 14, minute: 7, second: 9 }

  it('tokenizes patterns with escapes', () => {
    expect(
      datePatternTokens('mm/dd/yyyy').map((t) => (t.kind === 'part' ? t.part : t.text)),
    ).toEqual(['mm', '/', 'dd', '/', 'yyyy'])
    expect(formatDateParts(parts, '\\d\\a\\y d')).toBe('day 5')
  })

  it('formats every listed pattern', () => {
    const shown = Object.fromEntries(
      [...PDF_FIELD_DATE_PATTERNS, ...PDF_FIELD_TIME_PATTERNS].map((p) => [
        p,
        formatDateParts(parts, p),
      ]),
    )
    expect(shown).toMatchObject({
      'm/d': '1/5',
      'mm/dd/yyyy': '01/05/2026',
      'mm/dd/yy': '01/05/26',
      'd-mmm-yyyy': '5-Jan-2026',
      'yyyy-mm-dd': '2026-01-05',
      'mmmm d, yyyy': 'January 5, 2026',
      'dd.mm.yyyy': '05.01.2026',
      'm/d/yy h:MM tt': '1/5/26 2:07 pm',
      'HH:MM': '14:07',
      'h:MM tt': '2:07 pm',
      'HH:MM:ss': '14:07:09',
      'h:MM:ss tt': '2:07:09 pm',
    })
    expect(formatDateParts(parts, 'dddd, ddd')).toBe('Monday, Mon')
    expect(formatDateParts({ ...parts, hour: 0 }, 'hh t')).toBe('12 a')
  })

  it('parses leniently in the pattern', () => {
    const p = (text: string, pattern: string) => parseDateText(text, pattern, TODAY)
    expect(p('1/5/2026', 'mm/dd/yyyy')).toMatchObject({ year: 2026, month: 1, day: 5 })
    expect(p('01-05-26', 'mm/dd/yyyy')).toMatchObject({ year: 2026, month: 1, day: 5 })
    expect(p('01052026', 'mm/dd/yyyy')).toMatchObject({ year: 2026, month: 1, day: 5 })
    expect(p('5 jan 2026', 'd-mmm-yyyy')).toMatchObject({ year: 2026, month: 1, day: 5 })
    expect(p('5-1-2026', 'd-mmm-yyyy')).toMatchObject({ year: 2026, month: 1, day: 5 })
    expect(p('3/4/75', 'm/d/yy')).toMatchObject({ year: 1975, month: 3, day: 4 })
    // No year in the pattern: the current one.
    expect(p('2/3', 'm/d')).toMatchObject({ year: 2026, month: 2, day: 3 })
    // No day: the first.
    expect(p('7/2026', 'mm/yyyy')).toMatchObject({ year: 2026, month: 7, day: 1 })
    expect(p('2:30 pm', 'h:MM tt')).toMatchObject({ hour: 14, minute: 30 })
    expect(p('12:05 am', 'h:MM tt')).toMatchObject({ hour: 0, minute: 5 })
    expect(p('23:59:59', 'HH:MM:ss')).toMatchObject({ hour: 23, minute: 59, second: 59 })
    expect(p('1/5/26', 'm/d/yy h:MM tt')).toMatchObject({ day: 5, hour: 0 })
  })

  it('refuses dates and times that do not exist', () => {
    const p = (text: string, pattern: string) => parseDateText(text, pattern, TODAY)
    expect(p('2/30/2026', 'mm/dd/yyyy')).toBeNull()
    expect(p('2/29/2025', 'mm/dd/yyyy')).toBeNull()
    expect(p('2/29/2024', 'mm/dd/yyyy')).not.toBeNull()
    expect(p('13/1/2026', 'mm/dd/yyyy')).toBeNull()
    expect(p('25:00', 'HH:MM')).toBeNull()
    expect(p('13:00 pm', 'h:MM tt')).toBeNull()
    expect(p('tomorrow', 'mm/dd/yyyy')).toBeNull()
    expect(p('1/2/3/4', 'mm/dd/yyyy')).toBeNull()
  })
})

describe('special formats (AFSpecial_Format)', () => {
  it('masks the digits', () => {
    expect(formatSpecial('12345', 'zip')).toBe('12345')
    expect(formatSpecial('123456789', 'zip4')).toBe('12345-6789')
    expect(formatSpecial('5551234567', 'phone')).toBe('(555) 123-4567')
    expect(formatSpecial('1234567', 'phone')).toBe('123-4567')
    expect(formatSpecial('123456789', 'ssn')).toBe('123-45-6789')
    // Digits that do not fit show as saved.
    expect(formatSpecial('1234', 'zip')).toBe('1234')
  })
})

describe('commit and keystrokes', () => {
  it('saves numbers unformatted and refuses what is not one', () => {
    expect(commitFieldInput(num(), '1,234.5')).toEqual({ ok: true, value: '1234.5' })
    expect(commitFieldInput(num(), '(12)')).toEqual({ ok: true, value: '-12' })
    expect(commitFieldInput(num({ separator: 'dot-comma' }), '1.234,5')).toEqual({
      ok: true,
      value: '1234.5',
    })
    expect(
      commitFieldInput(num({ currency: { symbol: '$', position: 'before' } }), '$ 99'),
    ).toEqual({ ok: true, value: '99' })
    expect(commitFieldInput(num(), '12a')).toEqual({ ok: false, reason: 'Enter a number.' })
    expect(commitFieldInput(num(), '1,23')).toMatchObject({ ok: false })
    expect(commitFieldInput(num(), '  ')).toEqual({ ok: true, value: '' })
  })

  it('checks the range with its ends included, in the field format', () => {
    const ranged = num({ range: { min: 0, max: 100 } })
    expect(commitFieldInput(ranged, '100')).toEqual({ ok: true, value: '100' })
    expect(commitFieldInput(ranged, '0')).toEqual({ ok: true, value: '0' })
    expect(commitFieldInput(ranged, '100.01')).toEqual({
      ok: false,
      reason: 'Enter a value from 0.00 to 100.00.',
    })
    expect(commitFieldInput(num({ range: { min: 5 } }), '4')).toEqual({
      ok: false,
      reason: 'Enter a value of at least 5.00.',
    })
    expect(commitFieldInput(num({ range: { max: 5 } }), '6')).toEqual({
      ok: false,
      reason: 'Enter a value of at most 5.00.',
    })
  })

  it('saves a percent as its fraction', () => {
    const format: PdfFieldFormat = {
      kind: 'percent',
      decimals: 1,
      separator: 'comma-dot',
      range: { min: 0, max: 1 },
    }
    expect(commitFieldInput(format, '50')).toEqual({ ok: true, value: '0.5' })
    expect(commitFieldInput(format, '33.3%')).toEqual({ ok: true, value: '0.333' })
    expect(commitFieldInput(format, '120')).toEqual({
      ok: false,
      reason: 'Enter a value from 0.0% to 100.0%.',
    })
    expect(fieldEditText(format, '0.333')).toBe('33.3')
  })

  it('saves dates and times in their pattern', () => {
    const date: PdfFieldFormat = { kind: 'date', pattern: 'mm/dd/yyyy' }
    expect(commitFieldInput(date, '1/5/26', TODAY)).toEqual({ ok: true, value: '01/05/2026' })
    expect(commitFieldInput(date, '2/31/2026', TODAY)).toEqual({
      ok: false,
      reason: 'Enter a date as mm/dd/yyyy.',
    })
    const time: PdfFieldFormat = { kind: 'time', pattern: 'h:MM tt' }
    expect(commitFieldInput(time, '14:30', TODAY)).toEqual({ ok: true, value: '2:30 pm' })
    expect(commitFieldInput(time, 'noon', TODAY)).toEqual({
      ok: false,
      reason: 'Enter a time as h:mm am.',
    })
  })

  it('saves special formats as digits', () => {
    const phone: PdfFieldFormat = { kind: 'special', special: 'phone' }
    expect(commitFieldInput(phone, '(555) 123-4567')).toEqual({ ok: true, value: '5551234567' })
    expect(commitFieldInput(phone, '555-12')).toMatchObject({ ok: false })
    const zip: PdfFieldFormat = { kind: 'special', special: 'zip' }
    expect(commitFieldInput(zip, '1234a')).toEqual({
      ok: false,
      reason: 'Enter a 5-digit ZIP code.',
    })
    expect(fieldEditText(phone, '5551234567')).toBe('(555) 123-4567')
  })

  it('filters keystrokes as AF*_Keystroke does', () => {
    expect(keystrokeAccepted(num(), '-1,234.5')).toBe(true)
    expect(keystrokeAccepted(num(), '12x')).toBe(false)
    expect(
      keystrokeAccepted(num({ currency: { symbol: 'USD', position: 'after' } }), '5 USD'),
    ).toBe(true)
    const ssn: PdfFieldFormat = { kind: 'special', special: 'ssn' }
    expect(keystrokeAccepted(ssn, '123-45-6789')).toBe(true)
    expect(keystrokeAccepted(ssn, '123-45-67890')).toBe(false)
    expect(keystrokeAccepted({ kind: 'date', pattern: 'mm/dd/yyyy' }, 'Jan')).toBe(true)
    expect(keystrokeAccepted(undefined, 'anything')).toBe(true)
  })

  it('edits numbers with the style decimal and asks for the numeric keyboard', () => {
    expect(fieldEditText(num({ separator: 'dot-comma' }), '1234.5')).toBe('1234,5')
    expect(fieldEditText(num(), 'garbage')).toBe('garbage')
    expect(fieldInputMode(num())).toBe('decimal')
    expect(fieldInputMode({ kind: 'percent', decimals: 0, separator: 'none-dot' })).toBe('decimal')
    expect(fieldInputMode({ kind: 'special', special: 'phone' })).toBe('tel')
    expect(fieldInputMode({ kind: 'date', pattern: 'm/d' })).toBeUndefined()
  })

  it('parses typed numbers and writes saved ones', () => {
    expect(parseTypedNumber("1'234.5", 'apostrophe-dot')).toBe(1234.5)
    expect(parseTypedNumber('1234,5', 'none-comma')).toBe(1234.5)
    expect(parseTypedNumber('1.5', 'none-comma')).toBeNull()
    expect(numberText(0.1 + 0.2)).toBe('0.3')
    expect(numberText(-0)).toBe('0')
  })

  it('gives samples for the Inspector', () => {
    expect(formatSample(num({ currency: { symbol: ' USD', position: 'after' } }))).toBe(
      '1,234.50 USD',
    )
    expect(formatSample({ kind: 'date', pattern: 'yyyy-mm-dd' }, TODAY)).toBe('2026-10-15')
  })
})

describe('scripts (AForm calls)', () => {
  it('writes the calls exactly as Acrobat does', () => {
    expect(
      fieldFormatScripts(
        num({
          negative: 'red-parentheses',
          currency: { symbol: '$', position: 'before' },
          range: { min: 0, max: 100 },
        }),
      ),
    ).toEqual({
      format: 'AFNumber_Format(2, 0, 3, 0, "$", true);',
      keystroke: 'AFNumber_Keystroke(2, 0, 3, 0, "$", true);',
      validate: 'AFRange_Validate(true, 0, true, 100);',
    })
    expect(fieldFormatScripts(num({ separator: 'apostrophe-dot', range: { min: -5 } }))).toEqual({
      format: 'AFNumber_Format(2, 4, 0, 0, "", true);',
      keystroke: 'AFNumber_Keystroke(2, 4, 0, 0, "", true);',
      validate: 'AFRange_Validate(true, -5, false, 0);',
    })
    expect(fieldFormatScripts({ kind: 'percent', decimals: 1, separator: 'dot-comma' })).toEqual({
      format: 'AFPercent_Format(1, 2);',
      keystroke: 'AFPercent_Keystroke(1, 2);',
    })
    expect(fieldFormatScripts({ kind: 'date', pattern: 'mm/dd/yyyy' })).toEqual({
      format: 'AFDate_FormatEx("mm/dd/yyyy");',
      keystroke: 'AFDate_KeystrokeEx("mm/dd/yyyy");',
    })
    expect(fieldFormatScripts({ kind: 'time', pattern: 'h:MM tt' })).toEqual({
      format: 'AFTime_FormatEx("h:MM tt");',
      keystroke: 'AFTime_KeystrokeEx("h:MM tt");',
    })
    expect(fieldFormatScripts({ kind: 'special', special: 'zip4' })).toEqual({
      format: 'AFSpecial_Format(1);',
      keystroke: 'AFSpecial_Keystroke(1);',
    })
    expect(fieldFormatScripts(undefined)).toEqual({})
  })

  const every: PdfFieldFormat[] = [
    num(),
    num({ decimals: 0, separator: 'dot-comma', negative: 'red' }),
    num({ currency: { symbol: ' €', position: 'after' }, range: { max: 9.5 } }),
    num({ currency: { symbol: 'say "hi" \\', position: 'before' } }),
    { kind: 'percent', decimals: 3, separator: 'none-comma', range: { min: 0, max: 1 } },
    ...PDF_FIELD_DATE_PATTERNS.map((pattern): PdfFieldFormat => ({ kind: 'date', pattern })),
    ...PDF_FIELD_TIME_PATTERNS.map((pattern): PdfFieldFormat => ({ kind: 'time', pattern })),
    { kind: 'special', special: 'zip' },
    { kind: 'special', special: 'zip4' },
    { kind: 'special', special: 'phone' },
    { kind: 'special', special: 'ssn' },
  ]

  it('reads back every format it writes', () => {
    for (const format of every) {
      expect(parseFieldFormatScripts(fieldFormatScripts(format))).toEqual(format)
      // Valid for the model too.
      const form = {
        fields: [
          {
            id: 'f',
            name: 'f',
            kind: 'text',
            text: { align: 'left' },
            format,
            widgets: [
              {
                id: 'w',
                pageId: 'p',
                box: { minX: 0, minY: 0, maxX: 10, maxY: 5 },
                rotation: 0,
                style: {
                  font: 'helvetica',
                  fontSize: 'auto',
                  textColor: '#000000',
                  borderWidth: 1,
                  borderStyle: 'solid',
                },
              },
            ],
          },
        ],
        tabOrder: { p: ['w'] },
      }
      expect(ownedFormErrors(form, new Set(['p']))).toEqual([])
    }
  })

  it('reads scripts as Acrobat and other tools write them', () => {
    // Acrobat DC samples (format and keystroke as written in /AA /F and /K).
    expect(
      parseFieldFormatScripts({
        format: 'AFNumber_Format(2, 1, 0, 0, "", true);',
        keystroke: 'AFNumber_Keystroke(2, 1, 0, 0, "", true);',
        validate: 'AFRange_Validate(true, 1, true, 10);',
      }),
    ).toEqual(num({ separator: 'none-dot', range: { min: 1, max: 10 } }))
    expect(parseFieldFormatScripts({ format: 'AFNumber_Format(0,0,2,0,"€",false)' })).toEqual(
      num({ decimals: 0, negative: 'parentheses', currency: { symbol: '€', position: 'after' } }),
    )
    expect(parseFieldFormatScripts({ format: "AFDate_FormatEx('dd.mm.yyyy')" })).toEqual({
      kind: 'date',
      pattern: 'dd.mm.yyyy',
    })
    // Older calls by index.
    expect(parseFieldFormatScripts({ format: 'AFDate_Format(1);' })).toEqual({
      kind: 'date',
      pattern: 'm/d/yy',
    })
    expect(parseFieldFormatScripts({ format: 'AFTime_Format(1);' })).toEqual({
      kind: 'time',
      pattern: 'h:MM tt',
    })
    // The keystroke alone, and with other code around it.
    expect(
      parseFieldFormatScripts({
        keystroke: 'if (event.willCommit) {}\nAFSpecial_Keystroke(2);',
      }),
    ).toEqual({ kind: 'special', special: 'phone' })
    // A range on a date is not kept; scripts Auxx does not know give no format.
    expect(
      parseFieldFormatScripts({
        format: 'AFDate_FormatEx("m/d");',
        validate: 'AFRange_Validate(true, 0, true, 1);',
      }),
    ).toEqual({ kind: 'date', pattern: 'm/d' })
    expect(parseFieldFormatScripts({ format: 'event.value = event.value.toUpperCase();' })).toBe(
      undefined,
    )
    expect(parseFieldFormatScripts({ format: 'AFSpecial_KeystrokeEx("999");' })).toBe(undefined)
    expect(parseFieldFormatScripts({ format: 'AFNumber_Format(2, 0, 0, 0, "$", true' })).toBe(
      undefined,
    )
    // An inverted range is dropped.
    expect(
      parseFieldFormatScripts({
        format: 'AFNumber_Format(2, 0, 0, 0, "", true);',
        validate: 'AFRange_Validate(true, 10, true, 1);',
      }),
    ).toEqual(num())
  })

  it('reads call arguments', () => {
    expect(scriptCallArgs('x; AFFoo( 1, -2.5e1 , "a\\"b", false );', 'AFFoo')).toEqual([
      1,
      -25,
      'a"b',
      false,
    ])
    expect(scriptCallArgs('AFFoo()', 'AFFoo')).toEqual([])
    expect(scriptCallArgs('AFFoo(x)', 'AFFoo')).toBeNull()
    expect(scriptCallArgs(undefined, 'AFFoo')).toBeNull()
  })
})

describe('fields', () => {
  it('takes an owned format, else the file field scripts', () => {
    const own: PdfFieldFormat = { kind: 'special', special: 'zip' }
    expect(fieldFormat({ format: own })).toBe(own)
    const file = testField('amount', 'text', [testWidget(0, 0)], {
      actions: { format: 'AFNumber_Format(2, 0, 0, 0, "$", true);' },
    })
    expect(fieldFormat(file)).toEqual(num({ currency: { symbol: '$', position: 'before' } }))
    // Parsed once per actions object.
    expect(fieldFormat(file)).toBe(fieldFormat(file))
    expect(fieldFormat(testField('plain', 'text', [testWidget(0, 0)]))).toBeUndefined()
  })

  it('is the appearance builder hook', () => {
    const field = { format: num({ currency: { symbol: '$', position: 'before' } }) }
    expect(formatValue(field, '1234.5')).toBe('$1,234.50')
    expect(formatValue(field, null)).toBe('')
    expect(formatValue({}, 'plain')).toBe('plain')
  })
})
