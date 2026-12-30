import { describe, expect, it } from 'vitest'
import { parseDegrees } from '../units/angle'
import { MM_PER_FOOT, MM_PER_INCH, parseLength } from '../units/length'
import {
  backspaceAtSelection,
  insertAtSelection,
  keypadEdit,
  keypadText,
  LENGTH_KEYPAD_KEYS,
  type LengthKeypadKeyId,
} from './length-keypad'

const mm = (ids: LengthKeypadKeyId[], unit: 'ft' | 'in' | 'mm') => {
  const result = parseLength(keypadText(ids), unit)
  if (!result.ok) throw new Error(`${keypadText(ids)}: ${result.error}`)
  return result.millimeters
}

describe('text editing at a selection', () => {
  it('inserts at the caret and moves it behind the insert', () => {
    expect(insertAtSelection({ text: '12', start: 1, end: 1 }, '.')).toEqual({
      text: '1.2',
      caret: 2,
    })
    expect(insertAtSelection({ text: '', start: 0, end: 0 }, ' mm')).toEqual({
      text: ' mm',
      caret: 3,
    })
  })

  it('replaces the selected text, whichever way it was selected', () => {
    expect(insertAtSelection({ text: '3′-0″', start: 0, end: 5 }, '7')).toEqual({
      text: '7',
      caret: 1,
    })
    expect(insertAtSelection({ text: '1234', start: 3, end: 1 }, '9')).toEqual({
      text: '194',
      caret: 2,
    })
  })

  it('keeps a selection outside the text inside it', () => {
    expect(insertAtSelection({ text: '12', start: 9, end: 9 }, '3')).toEqual({
      text: '123',
      caret: 3,
    })
    expect(insertAtSelection({ text: '12', start: -4, end: -4 }, '3')).toEqual({
      text: '312',
      caret: 1,
    })
  })

  it('backspace removes the character before the caret, or the selection', () => {
    expect(backspaceAtSelection({ text: '125', start: 2, end: 2 })).toEqual({
      text: '15',
      caret: 1,
    })
    expect(backspaceAtSelection({ text: '125', start: 0, end: 0 })).toEqual({
      text: '125',
      caret: 0,
    })
    expect(backspaceAtSelection({ text: '125 mm', start: 3, end: 6 })).toEqual({
      text: '125',
      caret: 3,
    })
  })
})

describe('the keypad keys', () => {
  it('has one id per key, twenty keys in rows of four', () => {
    const ids = LENGTH_KEYPAD_KEYS.map((key) => key.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBe(20)
  })

  it('Next and Done edit nothing', () => {
    const selection = { text: '12', start: 2, end: 2 }
    expect(keypadEdit(selection, 'next')).toBeNull()
    expect(keypadEdit(selection, 'done')).toBeNull()
    expect(keypadText(['1', 'next', '2', 'done'])).toBe('12')
  })

  it('types over the text selected as the field opens', () => {
    expect(keypadText(['4', '5'], { text: '3′-0″', start: 0, end: 5 })).toBe('45')
  })

  it('backspace takes back a key', () => {
    expect(keypadText(['1', '2', 'foot', 'backspace', 'backspace', '6'])).toBe('16')
  })
})

describe('keypad output against parseLength', () => {
  it('feet, inches and a fraction with marks and a hyphen', () => {
    const ids: LengthKeypadKeyId[] = ['5', 'foot', 'minus', '3', 'space', '1', 'slash', '4', 'inch']
    expect(keypadText(ids)).toBe('5′-3 1/4″')
    expect(mm(ids, 'ft')).toBeCloseTo(5 * MM_PER_FOOT + 3.25 * MM_PER_INCH, 9)
    expect(mm(ids, 'mm')).toBeCloseTo(5 * MM_PER_FOOT + 3.25 * MM_PER_INCH, 9)
  })

  it('feet and inches with marks, without the hyphen', () => {
    expect(mm(['7', 'foot', '1', '0', 'inch'], 'ft')).toBeCloseTo(
      7 * MM_PER_FOOT + 10 * MM_PER_INCH,
      9,
    )
  })

  it('the bare shorthand: feet, inches and a fraction separated by spaces', () => {
    const ids: LengthKeypadKeyId[] = ['5', 'space', '3', 'space', '1', 'slash', '4']
    expect(keypadText(ids)).toBe('5 3 1/4')
    expect(mm(ids, 'ft')).toBeCloseTo(5 * MM_PER_FOOT + 3.25 * MM_PER_INCH, 9)
  })

  it('a bare number in the default unit, feet alone and inches alone', () => {
    expect(mm(['8'], 'ft')).toBeCloseTo(8 * MM_PER_FOOT, 9)
    expect(mm(['8', 'foot'], 'mm')).toBeCloseTo(8 * MM_PER_FOOT, 9)
    expect(mm(['6', '3', 'inch'], 'ft')).toBeCloseTo(63 * MM_PER_INCH, 9)
    expect(mm(['3', 'slash', '4', 'inch'], 'ft')).toBeCloseTo(0.75 * MM_PER_INCH, 9)
    expect(mm(['2', 'point', '5', 'foot'], 'ft')).toBeCloseTo(2.5 * MM_PER_FOOT, 9)
  })

  it('metric: a bare number, a decimal, and millimetres typed in an imperial design', () => {
    expect(mm(['1', '6', '0', '0'], 'mm')).toBe(1600)
    expect(mm(['1', '2', 'point', '5'], 'mm')).toBe(12.5)
    expect(keypadText(['1', '6', '0', '0', 'mm'])).toBe('1600 mm')
    expect(mm(['1', '6', '0', '0', 'mm'], 'ft')).toBe(1600)
  })

  it('a leading minus is a sign', () => {
    expect(mm(['minus', '2', '5', '0'], 'mm')).toBe(-250)
  })
})

describe('keypad output against parseDegrees', () => {
  it('the angle keys type a signed decimal', () => {
    const angleKeys = LENGTH_KEYPAD_KEYS.filter((key) => key.angle && key.insert).map(
      (key) => key.insert,
    )
    expect(angleKeys.sort()).toEqual([...'0123456789', '.', '-'].sort())
    expect(parseDegrees(keypadText(['minus', '1', '2', 'point', '5']))).toEqual({
      ok: true,
      degrees: -12.5,
    })
  })
})
