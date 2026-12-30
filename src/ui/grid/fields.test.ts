import { describe, expect, it } from 'vitest'
import { parseLength } from '../../units/length'
import { cellKeyboard, openingSelection, withSign } from './cell-keyboard'
import {
  booleanField,
  choiceField,
  codeField,
  coerceForPaste,
  copyPayload,
  type GridField,
  linkField,
  moneyField,
  numberField,
  parseNumberText,
  percentField,
  amountField,
  textField,
} from './fields'

describe('grid fields', () => {
  it('reads numbers as people type and paste them', () => {
    expect(parseNumberText('1,234.5')).toBe(1234.5)
    expect(parseNumberText(' $12 ')).toBe(12)
    expect(parseNumberText('-$3.50')).toBe(-3.5)
    expect(parseNumberText('($1,000.00)')).toBe(-1000)
    expect(parseNumberText('1e3')).toBe(1000)
    expect(parseNumberText('.5')).toBe(0.5)
    expect(parseNumberText('12 apples')).toBeNull()
    expect(parseNumberText('')).toBeNull()
  })

  it('formats money and percent, and seeds the editor at full precision', () => {
    const money = moneyField()
    expect(money.format(1234.5)).toBe('$1,234.50')
    expect(money.seed(1234.56789)).toBe('1234.56789')
    expect(money.format(null)).toBe('')
    const percent = percentField()
    expect(percent.format(0.075)).toBe('7.5%')
    expect(percent.seed(0.075)).toBe('7.5%')
    expect(percent.parse('7.5%')).toEqual({ ok: true, value: 0.075 })
    expect(percent.parse('5')).toEqual({ ok: true, value: 0.05 })
  })

  it('keeps a quantity with its unit, takes the default unit for a bare number, refuses others', () => {
    const quantity = amountField(['SF', 'CY'])
    expect(quantity.parse('120 sf')).toEqual({ ok: true, value: { amount: 120, unit: 'SF' } })
    expect(quantity.parse('1,200')).toEqual({ ok: true, value: { amount: 1200, unit: 'SF' } })
    expect(quantity.parse('3 TON')).toEqual({ ok: false, reason: 'wrong-unit' })
    expect(quantity.parse('many')).toEqual({ ok: false, reason: 'not-a-number' })
    expect(quantity.format({ amount: 1200, unit: 'SF' })).toBe('1,200 SF')
    expect(
      quantity.format([
        { amount: 10, unit: 'SF' },
        { amount: 2, unit: 'CY' },
      ]),
    ).toBe('10 SF · 2 CY')
  })

  it('formats in the host’s locale and currency', () => {
    const context = { locale: 'en-GB', currency: 'GBP' }
    expect(moneyField(context).format(1234.5)).toBe('£1,234.50')
    expect(
      moneyField({ locale: 'de-DE', currency: 'EUR' }).format(1234.5).replace(/\s/g, ' '),
    ).toBe('1.234,50 €')
    expect(numberField(1, { locale: 'de-DE', currency: 'EUR' }).format(1234.56)).toBe('1.234,6')
    expect(moneyField(context).parse('£12')).toEqual({ ok: true, value: 12 })
  })

  it('copies numbers as numbers, amounts as number and unit, percents as Excel writes them', () => {
    expect(moneyField().clip(1234.5)).toEqual([{ text: '1234.5', number: 1234.5, format: 'money' }])
    expect(amountField(['SF']).clip({ amount: 12, unit: 'SF' })).toEqual([
      { text: '12', number: 12, format: 'number' },
      { text: 'SF' },
    ])
    expect(amountField(['SF']).clip(null)).toEqual([{ text: '' }, { text: '' }])
    expect(percentField().clip(0.05)).toEqual([{ text: '5%', number: 0.05, format: 'percent' }])
    expect(amountField(['SF']).isUnit?.(' sf ')).toBe(true)
  })

  it('formats a count total of a text column as its number', () => {
    const field = textField({ aggregate: 'count' })
    expect(field.aggregate).toBe('count')
    expect(field.format(3)).toBe('3')
  })

  it('normalises codes and refuses what is not one', () => {
    const code = codeField((c) => /^\d{2}( \d{2}){2}$/.test(c))
    expect(code.parse(' 03  30 00 ')).toEqual({ ok: true, value: '03 30 00' })
    expect(code.parse('concrete')).toEqual({ ok: false, reason: 'not-a-code' })
  })

  it('clears a cell on empty text', () => {
    for (const field of [textField(), numberField(), moneyField(), percentField(), codeField()])
      expect(field.parse('  ')).toEqual({ ok: true, value: null })
  })

  it('pastes a copied value as is into the same type, and parses the text into another', () => {
    const quantity = amountField(['SF'])
    const copied = copyPayload(quantity, { amount: 1.23456, unit: 'SF' })
    expect(coerceForPaste(copied, quantity)).toEqual({
      ok: true,
      value: { amount: 1.23456, unit: 'SF' },
    })
    expect(coerceForPaste(copyPayload(moneyField(), 1234.5), numberField())).toEqual({
      ok: true,
      value: 1234.5,
    })
    expect(coerceForPaste({ display: 'abc' }, moneyField())).toEqual({
      ok: false,
      reason: 'not-a-number',
    })
    expect(coerceForPaste({ display: '12' }, textField())).toEqual({ ok: true, value: '12' })
  })

  it('reads a choice by its label or value, shows its label and offers the list', () => {
    const role = choiceField(
      [
        { value: 'base', label: 'Base' },
        { value: 'exercise', label: 'Exercise' },
      ],
      { blank: '(No value)' },
    )
    expect(role.parse(' exercise ')).toEqual({ ok: true, value: 'exercise' })
    expect(role.parse('BASE')).toEqual({ ok: true, value: 'base' })
    expect(role.parse('(no value)')).toEqual({ ok: true, value: null })
    expect(role.parse('')).toEqual({ ok: true, value: null })
    expect(role.parse('Deduct')).toEqual({ ok: false, reason: 'not-a-choice' })
    expect(role.format('exercise')).toBe('Exercise')
    expect(role.format(null)).toBe('(No value)')
    // A group or total row holds nothing there: it has no value to name.
    expect(role.format(undefined)).toBe('')
    expect(role.seed('base')).toBe('Base')
    expect(role.clip('exercise')).toEqual([{ text: 'Exercise' }])
    expect(role.choices?.map((choice) => choice.label)).toEqual(['(No value)', 'Base', 'Exercise'])
  })

  it('pastes a choice copied from another choice column only when it is in this list', () => {
    const scope = choiceField([{ value: 'nic', label: 'NIC' }])
    const role = choiceField([
      { value: 'base', label: 'Base' },
      { value: 'excluded', label: 'Excluded' },
    ])
    expect(coerceForPaste(copyPayload(role, 'base'), role)).toEqual({ ok: true, value: 'base' })
    expect(coerceForPaste(copyPayload(scope, 'nic'), role)).toEqual({
      ok: false,
      reason: 'not-a-choice',
    })
    expect(coerceForPaste({ display: 'excluded' }, role)).toEqual({ ok: true, value: 'excluded' })
  })

  it('reads yes and no as a spreadsheet writes them and copies TRUE / FALSE', () => {
    const include = booleanField()
    for (const text of ['TRUE', 'yes', 'x', '1', '✓'])
      expect(include.parse(text)).toEqual({ ok: true, value: true })
    for (const text of ['FALSE', 'No', '0'])
      expect(include.parse(text)).toEqual({ ok: true, value: false })
    expect(include.parse('maybe')).toEqual({ ok: false, reason: 'not-yes-or-no' })
    expect(include.parse(' ')).toEqual({ ok: true, value: null })
    expect(include.format(true)).toBe('Yes')
    expect(include.format(false)).toBe('No')
    expect(include.clip(true)).toEqual([{ text: 'TRUE' }])
    expect(coerceForPaste(copyPayload(include, false), include)).toEqual({ ok: true, value: false })
    expect(coerceForPaste(copyPayload(textField(), 'TRUE'), include)).toEqual({
      ok: true,
      value: true,
    })
  })
})

describe('linkField (TE-1)', () => {
  it('shows, copies and parses its text as a text field, as type link', () => {
    const field = linkField()
    expect(field.type).toBe('link')
    expect(field.align).toBe('start')
    expect(field.format('Open spec')).toBe('Open spec')
    expect(field.format(null)).toBe('')
    expect(field.clip('Open spec')).toEqual([{ text: 'Open spec' }])
    expect(field.parse('x')).toEqual({ ok: true, value: 'x' })
    expect(field.aggregate).toBe('none')
    expect(linkField({ aggregate: 'count' }).format(3)).toBe('3')
  })

  it('asks for the keyboard that can type what the field takes', () => {
    const length: GridField = {
      ...numberField(),
      calc: undefined,
      parse(text) {
        const parsed = parseLength(text, 'in')
        return parsed.ok
          ? { ok: true, value: parsed.millimeters }
          : { ok: false, reason: 'not-a-number' }
      },
    }
    const signs = (field: GridField) => cellKeyboard(field, '').signs.map(({ text }) => text)
    expect(cellKeyboard(length, '12').inputMode).toBeUndefined()
    expect(signs(length)).toEqual(expect.arrayContaining(['-', "'", '"', '/']))
    // The unit is part of an amount, a minus and a percent sign of a rate.
    expect(cellKeyboard(amountField(['SF']), '').inputMode).toBeUndefined()
    expect(signs(amountField(['SF']))).toContain('-')
    expect(cellKeyboard(percentField(), '5%').inputMode).toBe('decimal')
    expect(signs(percentField())).toEqual(['-', '%'])
    expect(cellKeyboard(numberField(), '-4').inputMode).toBe('decimal')
    expect(cellKeyboard(numberField(), '2*4').inputMode).toBeUndefined()
    expect(signs(numberField())).toContain('*')
    expect(signs(textField())).toEqual([])
  })

  it('opens on touch with the old value selected, so typing replaces it and a sign joins it', () => {
    // A selected "250" and the typed "230" must not read "250230".
    expect(openingSelection(3, { touch: true, typed: false })).toEqual([0, 3])
    // Opened by a typed key the draft is that key; with a mouse the cursor goes to the end.
    expect(openingSelection(1, { touch: true, typed: true })).toEqual([1, 1])
    expect(openingSelection(3, { touch: false, typed: false })).toEqual([3, 3])
    const signed = (sign: string, sums: boolean, at: [number, number] = [0, 3]) =>
      withSign('250', at, sign, sums).draft
    expect(signed('*', true)).toBe('250*')
    expect(signed('-', true)).toBe('250-')
    expect(signed('-', false)).toBe('-250')
    expect(withSign('250', [1, 2], '+', true)).toEqual({ draft: '2+0', at: 2 })
  })
})
