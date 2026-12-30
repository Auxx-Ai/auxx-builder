import { describe, expect, it } from 'vitest'
import { formatFormula } from '../../formula/formula'
import type { PdfFormField, PdfFormFields } from '../../integrations/pdf'
import {
  formCalculationError,
  formCalculationTranslationError,
  type PdfFormFieldRecord,
  parseFormCalculation,
} from '../model/owned-form'
import {
  CALCULATION_SCRIPT_MARKER,
  calculationOrder,
  calculationScript,
  computedFormValues,
  fileFieldCalculated,
  fileFormCalculations,
  formNumber,
  formulaOfCalculationScript,
  unrecognizedScriptFields,
} from './calculations'
import { formFieldEditable } from './field-values'
import { pdfFormNotices, PDF_FORM_SCRIPTS_NOTICE } from './form-notices'
import { testField, testFormIndex, testWidget } from './form-test-fixtures'

const translation = (formula: string) => {
  const parsed = parseFormCalculation(formula)
  if (!parsed.ok) throw new Error(parsed.error)
  return formCalculationTranslationError(parsed.ast)
}

describe('the translatable subset (FA26)', () => {
  it('takes numbers, names, arithmetic and the subset functions', () => {
    for (const formula of [
      'qty * price',
      '(a + b) / 2 - -c',
      'sum(line_total_1, line_total_2)',
      'product(a, b, c)',
      'average(a, b)',
      'min(a, 3)',
      'max(a, b)',
      'abs(a - b)',
      'round(subtotal * 0.0825, 2)',
      'round(a)',
      'if(a > 10, a * 2, 0)',
      'if(a = b, 1, 2)',
      'order.qty * [Unit price]',
    ])
      expect([formula, translation(formula)]).toEqual([formula, null])
  })

  it('refuses everything else with the reason', () => {
    expect(translation('3m + a')).toMatch(/unit/)
    expect(translation('pi * r')).toMatch(/pi/)
    expect(translation('if(yes, 1, 2)')).toMatch(/Yes\/no/)
    expect(translation('if(a > 1 and b > 1, 1, 2)')).toMatch(/and/)
    expect(translation('if(not a > 1, 1, 2)')).toMatch(/not/)
    expect(translation('floor(a)')).toMatch(/round/)
    expect(translation('a > b')).toMatch(/condition of if/)
    expect(translation('if(a, 1, 2)')).toMatch(/must be a comparison/)
    expect(translation('round(a, b)')).toMatch(/whole number/)
    expect(translation('round(a, 11)')).toMatch(/0 to 10/)
    expect(translation('roundup(a, 2)')).toMatch(/roundup/)
    expect(translation('band(a, 10, 1, 2)')).toMatch(/band/)
  })

  it('is checked at entry with names and itself', () => {
    const names = new Set(['qty', 'price', 'total'])
    expect(formCalculationError('total', 'qty * price', names)).toBeNull()
    expect(formCalculationError('total', 'qty * 2m', names)).toMatch(/unit/)
    expect(formCalculationError('total', 'total + 1', names)).toMatch(/itself/)
  })

  it('reads dotted names and form functions only in form calculations', () => {
    expect(parseFormCalculation('sum(a.b, c)').ok).toBe(true)
    const parsed = parseFormCalculation('round(a.b, 2)')
    expect(parsed.ok && formatFormula(parsed.ast)).toBe('round([a.b], 2)')
  })
})

describe('calculation scripts (export)', () => {
  it('writes AFSimple_Calculate for a pure aggregate of fields', () => {
    expect(calculationScript({ calculate: 'sum(a, b.c)' })).toBe(
      'AFSimple_Calculate("SUM", new Array ("a", "b.c"));',
    )
    expect(calculationScript({ calculate: 'product(a, b)' })).toMatch(/"PRD"/)
    expect(calculationScript({ calculate: 'average(a, b)' })).toMatch(/"AVG"/)
    expect(calculationScript({ calculate: 'min(a)' })).toMatch(/"MIN"/)
    expect(calculationScript({ calculate: 'max(a, b)' })).toMatch(/"MAX"/)
  })

  it('writes a power as Math.pow, never as the XOR of a bare `^` (RFD13)', () => {
    const script = calculationScript({ calculate: 'side ^ 2' })!
    expect(script).toContain('Math.pow(')
    expect(script.split('\n').at(-2)).not.toContain('^')
    const event = { value: undefined as unknown }
    new Function('event', script).call({ getField: () => ({ value: 3 }) }, event)
    expect(event.value).toBe(9)
  })

  it('writes a marked plain script otherwise, which runs as the formula does', () => {
    const script = calculationScript({ calculate: 'round(qty * price, 2) + if(qty > 10, -5, 0)' })!
    expect(script.startsWith(CALCULATION_SCRIPT_MARKER)).toBe(true)
    expect(script).toContain('this')
    expect(script).toContain('d.getField(n)')
    // Run it the way Acrobat does: `this` the document, `event.value` the result.
    const fields: Record<string, { value: unknown }> = {
      qty: { value: '12' },
      price: { value: '1,005' },
    }
    const run = (source: string) => {
      const event = { value: undefined as unknown }
      new Function('event', source).call({ getField: (n: string) => fields[n] ?? null }, event)
      return event.value
    }
    expect(run(script)).toBe(7.06)
    const values = computedFormValues(
      {
        fields: [
          { name: 'qty', kind: 'text' },
          { name: 'price', kind: 'text' },
          { name: 'total', kind: 'text', calculate: 'round(qty * price, 2) + if(qty > 10, -5, 0)' },
        ],
      },
      { qty: '12', price: '1,005' },
    )
    expect(values?.total).toBe('7.06')
    expect(run(calculationScript({ calculate: 'a / b' })!)).toBe('')
  })

  it('writes no script for a formula outside the subset', () => {
    expect(calculationScript({ calculate: 'floor(a)' })).toBeNull()
    expect(calculationScript({})).toBeNull()
  })

  it('orders /CO after the fields each calculation reads; none with a cycle', () => {
    const field = (name: string, calculate?: string) => ({ name, calculate })
    expect(
      calculationOrder({
        fields: [field('total', 'sub + tax'), field('tax', 'sub * 0.1'), field('sub', 'a + b')],
      }),
    ).toEqual(['sub', 'tax', 'total'])
    expect(calculationOrder({ fields: [field('a', 'b'), field('b', 'a')] })).toEqual([])
  })
})

describe('reading scripts back (open)', () => {
  it('turns AFSimple_Calculate into a formula', () => {
    expect(formulaOfCalculationScript('AFSimple_Calculate("SUM", new Array ("a", "b"));')).toBe(
      'sum(a, b)',
    )
    expect(formulaOfCalculationScript("AFSimple_Calculate('PRD', ['x.y', 'z'])")).toBe(
      'product([x.y], z)',
    )
    expect(formulaOfCalculationScript('AFSimple_Calculate("AVG", "a, b")')).toBe('average(a, b)')
    expect(formulaOfCalculationScript('AFSimple_Calculate("MAX", new Array ("Line total"))')).toBe(
      'max([Line total])',
    )
  })

  it('reads its own scripts back', () => {
    for (const formula of ['qty * price', 'round([Sub total] * 0.0825, 2)', 'if(a >= 1, a, 0)']) {
      const script = calculationScript({ calculate: formula })!
      const parsed = parseFormCalculation(formula)
      expect(formulaOfCalculationScript(script)).toBe(parsed.ok ? formatFormula(parsed.ast) : '')
    }
  })

  it('leaves other scripts alone', () => {
    expect(formulaOfCalculationScript('event.value = 1;')).toBeNull()
    expect(formulaOfCalculationScript('AFSimple_Calculate("SUM", x); app.alert(1)')).toBeNull()
    expect(formulaOfCalculationScript(`${CALCULATION_SCRIPT_MARKER}"floor(a)"\n`)).toBeNull()
    expect(formulaOfCalculationScript(`${CALCULATION_SCRIPT_MARKER}not json`)).toBeNull()
  })

  const fileForm = (fields: PdfFormField[], extra: Partial<PdfFormFields> = {}): PdfFormFields => ({
    pageCount: 1,
    fields,
    hasScripts: true,
    isXfa: false,
    encrypted: false,
    strayScripts: false,
    ...extra,
  })
  const text = (name: string, scripts?: Record<string, string>) =>
    testField(name, 'text', [testWidget(0, 0)], scripts ? { scripts } : {})

  it('runs a file’s recognized calculations, read-only in fill; drops unknown names and cycles', () => {
    const form = fileForm([
      text('a'),
      text('b'),
      text('total', { C: 'AFSimple_Calculate("SUM", new Array ("a", "b"));' }),
      text('ghost', { C: 'AFSimple_Calculate("SUM", new Array ("nobody"));' }),
      text('x', { C: 'AFSimple_Calculate("SUM", new Array ("y"));' }),
      text('y', { C: 'AFSimple_Calculate("SUM", new Array ("x"));' }),
      text('fmt', { C: 'event.value = 3;', K: 'AFNumber_Keystroke(2)' }),
    ])
    const index = testFormIndex(form.fields, 1)
    expect(Object.fromEntries(index.calculations ?? [])).toEqual({ total: 'sum(a, b)' })
    expect(fileFormCalculations(form)).toBe(fileFormCalculations(form))
    const total = form.fields[2]
    expect(fileFieldCalculated(total)).toBe(true)
    expect(formFieldEditable(total)).toBe(false)
    expect(formFieldEditable(form.fields[0])).toBe(true)
    expect(unrecognizedScriptFields(form)).toEqual(['ghost', 'x', 'y', 'fmt'])
    expect(pdfFormNotices(form)).toEqual([
      'The scripts of the fields "ghost", "x", "y" and 1 more don\'t run in Auxx.',
    ])
  })

  it('says nothing when every script is a recognized calculation, and the old notice for stray ones', () => {
    const form = fileForm([text('a'), text('t', { C: 'AFSimple_Calculate("SUM", ["a"])' })])
    expect(pdfFormNotices(form)).toEqual([])
    expect(pdfFormNotices({ ...form, strayScripts: true })).toEqual([PDF_FORM_SCRIPTS_NOTICE])
    expect(
      pdfFormNotices(fileForm([text('a', { K: '' }), text('b')], { strayScripts: false })),
    ).toEqual(['The scripts of the field "a" don\'t run in Auxx.'])
  })
})

describe('live evaluation (fill)', () => {
  const field = (name: string, calculate?: string, extra: object = {}) => ({
    name,
    kind: 'text',
    ...(calculate ? { calculate } : {}),
    ...extra,
  })

  it('computes in calculation order, empty and non-numbers as 0', () => {
    const form = {
      fields: [
        field('total', 'sub + tax'),
        field('tax', 'round(sub * 0.0825, 2)'),
        field('sub', 'sum(a, b, c)'),
        field('a'),
        field('b', undefined, { baseValue: '2.5' }),
        field('c'),
      ],
    }
    expect(computedFormValues(form, { a: '10', c: 'abc' })).toEqual({
      a: '10',
      c: 'abc',
      sub: '12.5',
      tax: '1.03',
      total: '13.53',
    })
    expect(computedFormValues(form, undefined)).toEqual({ sub: '2.5', tax: '0.21', total: '2.71' })
  })

  it('reads checkboxes and radios as Acrobat does, and shows no value for a division by zero', () => {
    const form = {
      fields: [
        field('check', undefined, { kind: 'checkbox', widgets: [{ onValue: '5' }] }),
        field('ok', undefined, { kind: 'checkbox', widgets: [{ onValue: 'Yes' }] }),
        field('pick', undefined, { kind: 'radio' }),
        field('sum', 'check + ok + pick'),
        field('ratio', 'sum / 0'),
      ],
    }
    expect(computedFormValues(form, { check: true, ok: true, pick: { radio: '3' } })).toMatchObject(
      {
        sum: '8',
        ratio: '',
      },
    )
  })

  it('keeps the same values object when nothing differs, and leaves a cycle alone', () => {
    const values = { a: '1', t: '2' }
    const form = { fields: [field('a'), field('t', 'a * 2')] }
    expect(computedFormValues(form, values)).toBe(values)
    const cycle = { fields: [field('x', 'y + 1'), field('y', 'x + 1')] }
    expect(computedFormValues(cycle, values)).toBe(values)
  })

  it('reads owned records with their default values', () => {
    const record = (name: string, extra: Partial<PdfFormFieldRecord>): PdfFormFieldRecord => ({
      id: name,
      name,
      kind: 'text',
      widgets: [],
      ...extra,
    })
    expect(
      computedFormValues(
        { fields: [record('a', { defaultValue: '4' }), record('b', { calculate: 'a * a' })] },
        undefined,
      ),
    ).toEqual({ b: '16' })
  })

  it('reads numbers as AFMakeNumber does', () => {
    expect(formNumber(' 1 234,5 ')).toBe(1234.5)
    expect(formNumber('-.5')).toBe(-0.5)
    expect(formNumber('$5')).toBe(0)
    expect(formNumber(['7'])).toBe(7)
    expect(formNumber(true)).toBe(0)
  })
})
