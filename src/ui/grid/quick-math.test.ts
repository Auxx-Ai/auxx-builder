import { describe, expect, it } from 'vitest'
import { moneyField, numberField } from './fields'
import { quickMath, quickMathFormulaTail } from './quick-math'

const value = (text: string, current?: unknown) => {
  const result = quickMath(text, current)
  return result === null ? null : result.ok ? result.value : 'error'
}

describe('quickMath', () => {
  it('leaves plain numbers and text to parse', () => {
    expect(value('12')).toBeNull()
    expect(value('1,000.50')).toBeNull()
    expect(value('-5', 100)).toBeNull()
    expect(value('')).toBeNull()
    expect(value('abc')).toBeNull()
    expect(value('10+abc')).toBeNull()
  })

  it('works out a calculation, with precedence and parentheses', () => {
    expect(value('12*3.5')).toBe(42)
    expect(value('2+3*4')).toBe(14)
    expect(value('(40+25)*2')).toBe(130)
    expect(value('1,000+250')).toBe(1250)
    expect(value('$1,000*2')).toBe(2000)
    expect(value('10 × 3 ÷ 2')).toBe(15)
    expect(value('0.1+0.2')).toBe(0.3)
    expect(value('-5+3')).toBe(-2)
  })

  it('reads percent as a calculator does', () => {
    expect(value('1000+10%')).toBe(1100)
    expect(value('1000-10%')).toBe(900)
    expect(value('200*15%')).toBe(30)
    expect(value('10%')).toBe(0.1)
    expect(value('100+(5+5)%')).toBe(110)
  })

  it('works on the cell value when the text starts with an operator', () => {
    expect(value('*2', 150)).toBe(300)
    expect(value('/4', 100)).toBe(25)
    expect(value('+10%', 1000)).toBe(1100)
    expect(value('-10%', 1000)).toBe(900)
    expect(value('+5', 10)).toBe(15)
    expect(value('*2+10%', 100)).toBe(220)
    // No value yet: the calculation starts from 0.
    expect(value('+5', null)).toBe(5)
  })

  it('refuses a broken calculation', () => {
    expect(value('2+')).toBe('error')
    expect(value('(2+3')).toBe('error')
    expect(value('5/0')).toBe('error')
    expect(value('*', 4)).toBe('error')
  })
})

describe('number and money fields', () => {
  it('calc for the editor; parse (paste, fill) stays plain', () => {
    const money = moneyField()
    expect(money.calc?.('1000+10%', null)).toEqual({ ok: true, value: 1100 })
    expect(money.calc?.('12', null)).toBeNull()
    expect(money.calc?.('2+', null)).toEqual({ ok: false, reason: 'not-a-number' })
    expect(money.parse('1000+10%').ok).toBe(false)
    expect(numberField(3).calc?.('*2', 4)).toEqual({ ok: true, value: 8 })
  })
})

describe('quickMathFormulaTail', () => {
  it('writes a calculation on the value as formula text', () => {
    expect(quickMathFormulaTail('*2')).toBe('*2')
    expect(quickMathFormulaTail(' / 4 ')).toBe('/4')
    expect(quickMathFormulaTail('× 2')).toBe('*2')
    expect(quickMathFormulaTail('÷2')).toBe('/2')
    expect(quickMathFormulaTail('+5*2')).toBe('+5*2')
    expect(quickMathFormulaTail('*(1+2)')).toBe('*(1+2)')
    expect(quickMathFormulaTail('+1,000')).toBe('+1000')
  })

  it('turns a percent on the value into its factor', () => {
    expect(quickMathFormulaTail('+10%')).toBe('*1.1')
    expect(quickMathFormulaTail('-10%')).toBe('*0.9')
    expect(quickMathFormulaTail('*15%')).toBe('*0.15')
    expect(quickMathFormulaTail('/50%')).toBe('/0.5')
  })

  it('is null for what is no calculation on the value', () => {
    expect(quickMathFormulaTail('5')).toBeNull()
    expect(quickMathFormulaTail('-5')).toBeNull()
    expect(quickMathFormulaTail('2*3')).toBeNull()
    expect(quickMathFormulaTail('1000+10%')).toBeNull()
    expect(quickMathFormulaTail('*')).toBeNull()
    expect(quickMathFormulaTail('/0')).toBeNull()
    expect(quickMathFormulaTail('*2+10%')).toBeNull()
    expect(quickMathFormulaTail('=A*2')).toBeNull()
    expect(quickMathFormulaTail('*abc')).toBeNull()
  })
})
