import { describe, expect, it } from 'vitest'
import { type GridField, type GridFormulaEditor, isGridFormulaValue, numberField } from './fields'
import {
  editCommit,
  editOpening,
  formulaBody,
  formulaDraft,
  formulaKeyDraft,
  heldFormula,
  switchesToFormula,
} from './formula-edit'
import type { GridRow } from './types'

const line = (values: Record<string, unknown>, id = 'a'): GridRow => ({
  id,
  kind: 'line',
  depth: 0,
  values,
})
const placeholder: GridRow = { id: 'new', kind: 'placeholder', depth: 0, values: {} }

/** Formulas by row id; rows with `refuse` refuse one. */
function formulaField(formulas: Record<string, string>, refuse: string[] = []): GridField {
  const formula: GridFormulaEditor = {
    render: () => null,
    formulaOf: (row) => formulas[row.id] ?? null,
    refusal: (row) => (refuse.includes(row.id) ? 'Headings hold no formula' : null),
  }
  return { ...numberField(), formula }
}

describe('formula text', () => {
  it('shows a formula with its = and reads it back without', () => {
    expect(formulaDraft('[A]*2')).toBe('=[A]*2')
    expect(formulaDraft('=[A]*2')).toBe('=[A]*2')
    expect(formulaBody('= [A]*2 ')).toBe('[A]*2')
    expect(formulaBody('=')).toBe('')
  })

  it('tells a formula value from a value', () => {
    expect(isGridFormulaValue({ formula: 'A' })).toBe(true)
    expect(isGridFormulaValue(12)).toBe(false)
    expect(isGridFormulaValue(null)).toBe(false)
    expect(isGridFormulaValue({ amount: 1, unit: 'SF' })).toBe(false)
  })
})

describe('editOpening', () => {
  const field = formulaField({ a: '[Wall height]*2' }, ['h'])

  it('opens the formula editor on a held formula, with its =', () => {
    expect(editOpening(field, line({ q: 20 }), 'q', null)).toEqual({
      kind: 'formula',
      initial: '=[Wall height]*2',
    })
  })

  it('opens the plain editor on a value', () => {
    expect(editOpening(field, line({ q: 20 }, 'b'), 'q', null)).toEqual({
      kind: 'plain',
      initial: '20',
    })
  })

  it('opens the formula editor when = is typed, and the plain one for other text', () => {
    expect(editOpening(field, line({ q: 20 }, 'b'), 'q', '=')).toEqual({
      kind: 'formula',
      initial: '=',
    })
    expect(editOpening(field, placeholder, 'q', '=')).toEqual({ kind: 'formula', initial: '=' })
    expect(editOpening(field, line({ q: 20 }), 'q', '5')).toEqual({ kind: 'plain', initial: '5' })
    expect(editOpening(field, line({ q: 20 }), 'q', '*2')).toEqual({ kind: 'plain', initial: '*2' })
  })

  it('refuses = with the host reason where the cell holds no formula', () => {
    expect(editOpening(field, line({}, 'h'), 'q', '=')).toEqual({
      kind: 'refused',
      reason: 'Headings hold no formula',
    })
  })

  it('leaves a field without the hook as it was', () => {
    const plain = numberField()
    expect(editOpening(plain, line({ q: 20 }), 'q', '=')).toEqual({ kind: 'plain', initial: '=' })
    expect(editOpening(plain, line({ q: 20 }), 'q', null)).toEqual({
      kind: 'plain',
      initial: '20',
    })
    expect(heldFormula(plain, line({ q: 20 }), 'q')).toBeNull()
  })

  it('reads no formula on the placeholder row', () => {
    expect(heldFormula(formulaField({ new: 'A' }), placeholder, 'q')).toBeNull()
  })
})

describe('switchesToFormula', () => {
  const field = formulaField({}, ['h'])
  it('hands a draft of =… over to the formula editor where the cell takes one', () => {
    expect(switchesToFormula(field, line({}), 'q', '=')).toBe(true)
    expect(switchesToFormula(field, line({}), 'q', '=[A]')).toBe(true)
    expect(switchesToFormula(field, line({}), 'q', '12')).toBe(false)
    expect(switchesToFormula(field, line({}, 'h'), 'q', '=')).toBe(false)
    expect(switchesToFormula(numberField(), line({}), 'q', '=')).toBe(false)
  })
})

describe('editCommit', () => {
  const field = formulaField({})
  const valueCell = { value: 20, formula: null }
  const formulaCell = { value: 40, formula: '[Wall height]*2' }

  it('writes the formula editor text as a formula value', () => {
    expect(editCommit(field, '=[A]*2', valueCell, true)).toEqual({
      ok: true,
      value: { formula: '[A]*2' },
      unchanged: false,
    })
    expect(editCommit(field, '=[A]', null, true)).toEqual({
      ok: true,
      value: { formula: '[A]' },
      unchanged: false,
    })
  })

  it('writes nothing for the formula the cell holds already', () => {
    expect(editCommit(field, '= [Wall height]*2', formulaCell, true)).toMatchObject({
      ok: true,
      unchanged: true,
    })
  })

  it('clears the cell when nothing follows the =', () => {
    expect(editCommit(field, '=', formulaCell, true)).toEqual({
      ok: true,
      value: null,
      unchanged: false,
    })
    expect(editCommit(field, '=', { value: null, formula: null }, true)).toMatchObject({
      unchanged: true,
    })
    expect(editCommit(field, '=', null, true)).toMatchObject({ value: null, unchanged: true })
  })

  it('wraps a held formula in quick math on the value (CF6)', () => {
    expect(editCommit(field, '*2', formulaCell, false)).toEqual({
      ok: true,
      value: { formula: '([Wall height]*2)*2' },
      unchanged: false,
    })
    expect(editCommit(field, '+10%', formulaCell, false)).toMatchObject({
      value: { formula: '([Wall height]*2)*1.1' },
    })
  })

  it('replaces a held formula with a plain value, even one equal to its result', () => {
    expect(editCommit(field, '40', formulaCell, false)).toEqual({
      ok: true,
      value: 40,
      unchanged: false,
    })
    expect(editCommit(field, '1000+10%', formulaCell, false)).toMatchObject({ value: 1100 })
    expect(editCommit(field, '', formulaCell, false)).toMatchObject({ value: null })
  })

  it('keeps quick math and parse for a cell with a value', () => {
    expect(editCommit(field, '*2', valueCell, false)).toEqual({
      ok: true,
      value: 40,
      unchanged: false,
    })
    expect(editCommit(field, '20', valueCell, false)).toMatchObject({ unchanged: true })
    expect(editCommit(field, 'abc', valueCell, false)).toEqual({
      ok: false,
      reason: 'not-a-number',
    })
    expect(editCommit(field, '5', null, false)).toMatchObject({ value: 5, unchanged: false })
    expect(editCommit(field, '', null, false)).toMatchObject({ value: null, unchanged: true })
  })
})

it('starts a formula bare over a value nobody changed, and keeps what was typed', () => {
  expect(formulaKeyDraft('0', '0')).toBe('=')
  expect(formulaKeyDraft('12', '0')).toBe('=12')
  expect(formulaKeyDraft('12', null)).toBe('=12')
})
