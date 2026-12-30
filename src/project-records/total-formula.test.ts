/** A total's formula as typed and as read. */
import { describe, expect, it } from 'vitest'
import { takeoffQuantityUnit } from '../formula/formula-units'
import {
  bindTotalRefs,
  evaluateTotals,
  parseTotalRead,
  totalFormulaCheck,
  type TotalFormulaContext,
  totalReadTarget,
  totalReadTargets,
  totalReadText,
  totalWithCurrentNames,
} from './total-formula'
import { takeoffTotalsErrors, withTotalEdit } from './takeoff-totals'

const total = (id: string, name: string, formula: string) => ({ id, name, formula })
const context = (totals: TotalFormulaContext['totals'] = []): TotalFormulaContext => ({
  totals,
  fields: [
    {
      id: 'prod',
      name: 'Production',
      kind: 'choice',
      choices: [
        { id: 'tb', name: 'Tower basement' },
        { id: 'tt', name: 'Tower typical' },
      ],
    },
    { id: 'bars', name: 'Bars', kind: 'number' },
    { id: 'made', name: 'Made area', kind: 'number', formula: '[Area] * 2' },
    { id: 'note', name: 'Note', kind: 'text' },
    { id: 'depth', name: 'Depth', kind: 'length' },
  ],
  families: [
    { id: 'decks', name: 'Decks' },
    { id: 'pt', name: 'PT decks' },
  ],
  tabs: [{ id: 'decks', name: 'Decks' }],
})
const refused = (text: string, ctx = context(), self?: string) => {
  const check = totalFormulaCheck(text, ctx, self)
  return check.ok ? null : check.error
}

describe('the read', () => {
  it('parses the estimate’s syntax with either-of, Family and Tab', () => {
    expect(parseTotalRead('Volume | Production = Tower basement, Tower typical')).toEqual({
      measure: 'Volume',
      filters: [{ kind: 'field', name: 'Production', values: ['Tower basement', 'Tower typical'] }],
    })
    expect(
      parseTotalRead('Area | Family = PT decks | Tab = Decks | Structure = (no value)'),
    ).toEqual({
      measure: 'Area',
      filters: [
        { kind: 'family', name: 'Family', values: ['PT decks'] },
        { kind: 'tab', name: 'Tab', values: ['Decks'] },
        { kind: 'field', name: 'Structure', values: [null] },
      ],
    })
    expect(parseTotalRead('Area | Size = "12, 24", 36')).toMatchObject({
      filters: [{ values: ['12, 24', '36'] }],
    })
    expect(parseTotalRead('Area | Production')).toHaveProperty('error')
    expect(parseTotalRead(' | a = b')).toHaveProperty('error')
  })

  it('writes what it reads', () => {
    const read = {
      measure: 'Volume',
      filters: [
        { kind: 'field' as const, name: 'Size', values: ['12, 24', null] },
        { kind: 'family' as const, name: 'Family', values: ['PT decks'] },
      ],
    }
    expect(totalReadText(read)).toBe('[Volume | Size = "12, 24", (No value) | Family = PT decks]')
    expect(parseTotalRead(totalReadText(read).slice(1, -1))).toEqual(read)
  })
})

describe('as typed', () => {
  it('works out its unit by the shared rule, a filter changing nothing', () => {
    expect(
      totalFormulaCheck('[Volume | Family = PT decks] / [Area | Family = PT decks]', context()),
    ).toEqual({ ok: true, unit: { mm3: 1, mm2: -1 } })
    expect(totalFormulaCheck('[Made area | Tab = Decks]', context())).toEqual({
      ok: true,
      unit: takeoffQuantityUnit('area'),
    })
    // A hole by value and an edge length are drawn measures, whatever a list calls them. `Formed
    // area` is no longer one: only a list's field of that name reads it.
    expect(totalFormulaCheck('[Hole area · Hole type: Blockout]', context())).toEqual({
      ok: true,
      unit: takeoffQuantityUnit('area'),
    })
    expect(totalFormulaCheck('[Formed area]', context())).toMatchObject({ ok: false })
    expect(totalFormulaCheck('[Edge length | Family = PT decks]', context())).toEqual({
      ok: true,
      unit: takeoffQuantityUnit('length'),
    })
  })

  it('refuses two kinds and a bare number beside a quantity (PO32, PO35)', () => {
    expect(refused('[Volume] + [Area]')).toMatch(/Can.t add a volume and an area/)
    expect(refused('[Area] + 100')).toMatch(/needs a unit/)
    expect(refused('[Area] + 100 sf')).toBeNull()
    expect(refused('[Area] / 2')).toBeNull()
  })

  it('refuses names that are nothing', () => {
    expect(refused('[Nothing]')).toMatch(/no measure, field or total/)
    expect(refused('[Area | Gone = a]')).toMatch(/no field called Gone/)
    expect(refused('[Area | Production = Nope]')).toMatch(/no value called Nope/)
    expect(refused('[Area | Family = Nope]')).toMatch(/no family called Nope/)
    expect(refused('[Area | Tab = PT decks]')).toMatch(/no tab called PT decks/)
    expect(refused('[Note]')).toMatch(/holds none/)
    expect(refused('[Area | Production]')).toMatch(/needs a value/)
  })

  it('Thickness reads a saved Depth, and either word its size (PO13)', () => {
    expect(totalFormulaCheck('[Thickness]', context())).toEqual({
      ok: true,
      unit: takeoffQuantityUnit('length'),
    })
  })

  it('reads another total by name, and refuses a cycle', () => {
    const ctx = context([
      total('a', 'SFED', '[Area]'),
      total('b', 'Half', '[SFED] / 2'),
      total('c', 'Loop one', '[Loop two]'),
      total('d', 'Loop two', '[Loop one]'),
    ])
    expect(totalFormulaCheck('[Half] + [SFED]', ctx)).toEqual({
      ok: true,
      unit: takeoffQuantityUnit('area'),
    })
    expect(refused('[Volume] + [SFED]', ctx)).toMatch(/Can.t add/)
    expect(refused('[Loop one]', ctx, 'd')).toMatch(/reads/)
    // A total named as a measure reads the measure, not itself.
    expect(refused('[Volume]', context([total('v', 'Volume', '[Volume]')]), 'v')).toBeNull()
  })
})

describe('worked out', () => {
  const keyed = (ctx: TotalFormulaContext) =>
    Object.fromEntries(totalReadTargets(ctx.totals, ctx).map((read) => [read.measure, read.key]))

  it('an empty total has no value and no warning (PO20)', () => {
    const ctx = context([total('a', 'Empty', '[Area | Family = PT decks]')])
    expect(evaluateTotals(ctx, () => null).get('a')).toMatchObject({ value: null })
    expect(evaluateTotals(ctx, () => null).get('a')?.error).toBeUndefined()
    expect(evaluateTotals(ctx, () => 0).get('a')?.value).toBe(0)
  })

  it('a read of no value counts as 0 beside one that has one; a division by nothing is no value', () => {
    const ctx = context([
      total('a', 'Rest', '[Area] - [Volume] / 10mm'),
      total('b', 'Rate', '[Area] / [Volume]'),
    ])
    const keys = keyed(ctx)
    const read = (key: string) => (key === keys.Area ? 100 : null)
    const worked = evaluateTotals(ctx, read)
    expect(worked.get('a')?.value).toBe(100)
    expect(worked.get('b')?.value).toBeNull()
    expect(worked.get('b')?.error).toBeUndefined()
  })

  it('other totals read through, and what is wrong is said beside the value', () => {
    const ctx = context([
      total('a', 'SFED', '[Area]'),
      total('b', 'Half', '[SFED] / 2'),
      total('c', 'Odd', '[Volume] + [Area]'),
      total('d', 'Bad', '[Area'),
    ])
    const worked = evaluateTotals(ctx, () => 10)
    expect(worked.get('b')?.value).toBe(5)
    expect(worked.get('c')).toMatchObject({ value: 20 })
    expect(worked.get('c')?.error).toMatch(/Can.t add/)
    expect(worked.get('d')).toMatchObject({ value: null })
    expect(worked.get('d')?.error).toBeTruthy()
  })

  it('a cycle saved reads nothing and says so', () => {
    const ctx = context([total('a', 'One', '[Two]'), total('b', 'Two', '[One]')])
    expect(evaluateTotals(ctx, () => 1).get('a')?.error).toMatch(/reads/)
  })
})

describe('badges', () => {
  const FORMULA = '[Bars | Family = PT decks | Production = Tower typical, Tower basement] * [SFED]'
  const ctx = context([total('a', 'SFED', '[Area]')])

  it('bind what each name stands for', () => {
    const refs = bindTotalRefs(FORMULA, ctx)
    expect(refs).toEqual(
      expect.arrayContaining([
        { kind: 'field', name: 'Bars', id: 'bars' },
        { kind: 'family', name: 'PT decks', id: 'pt' },
        { kind: 'field', name: 'Production', id: 'prod' },
        { kind: 'value', name: 'Tower typical', id: 'tt', fieldId: 'prod' },
        { kind: 'value', name: 'Tower basement', id: 'tb', fieldId: 'prod' },
        { kind: 'total', name: 'SFED', id: 'a' },
      ]),
    )
    const [read] = totalReadTargets([{ ...total('s', 'S', FORMULA), refs }], ctx)
    expect(read).toMatchObject({
      fieldId: 'bars',
      filters: [
        { kind: 'family', values: [{ name: 'PT decks', id: 'pt' }] },
        { kind: 'field', fieldId: 'prod', values: [{ id: 'tt' }, { id: 'tb' }] },
      ],
    })
  })

  it('carry a rename into the text, and read by id meanwhile', () => {
    const refs = bindTotalRefs(FORMULA, ctx)
    const renamed: TotalFormulaContext = {
      ...ctx,
      totals: [total('a', 'Deck area', '[Area]')],
      families: [{ id: 'pt', name: 'Post-tensioned' }],
      fields: ctx.fields.map((field) =>
        field.id === 'prod'
          ? {
              ...field,
              name: 'Prod',
              choices: [
                { id: 'tb', name: 'Basement' },
                { id: 'tt', name: 'Typical' },
              ],
            }
          : field,
      ),
    }
    // Saved text reads and checks under its old names by the badges.
    expect(totalFormulaCheck(FORMULA, renamed, undefined, refs).ok).toBe(true)
    const shown = totalWithCurrentNames({ formula: FORMULA, refs }, renamed)
    expect(shown.formula).toBe(
      '[Bars | Family = Post-tensioned | Prod = Typical, Basement] * [Deck area]',
    )
    expect(shown.refs).toContainEqual({ kind: 'family', name: 'Post-tensioned', id: 'pt' })
    // And a name whose id is gone stays as written.
    const gone = { ...renamed, families: [] }
    expect(totalWithCurrentNames({ formula: FORMULA, refs }, gone).formula).toContain('PT decks')
  })

  it('a read by name with no badge has no id', () => {
    const read = parseTotalRead('Area | Family = PT decks')
    if ('error' in read) throw new Error(read.error)
    expect(totalReadTarget(read, undefined).filters[0].values[0]).toEqual({ name: 'PT decks' })
  })
})

describe('the saved shape', () => {
  const good = { id: 'a', name: 'SFED', formula: '[Area]', shown: true }
  it('holds exact keys, ids and names once', () => {
    expect(takeoffTotalsErrors(undefined)).toEqual([])
    expect(takeoffTotalsErrors([good])).toEqual([])
    expect(takeoffTotalsErrors([])).toHaveLength(1)
    expect(takeoffTotalsErrors([{ ...good, extra: 1 }])[0]).toMatch(/unsupported/)
    expect(takeoffTotalsErrors([good, { ...good, id: 'b' }])[0]).toMatch(/repeats the name/)
    expect(takeoffTotalsErrors([good, { ...good, name: 'Other' }])[0]).toMatch(/repeats an id/)
    expect(takeoffTotalsErrors([{ ...good, shown: undefined }])[0]).toMatch(/whether it shows/)
    expect(
      takeoffTotalsErrors([
        { ...good, refs: [{ kind: 'family', name: 'x', id: 'y' }], unit: 'cy' },
      ]),
    ).toEqual([])
    expect(
      takeoffTotalsErrors([{ ...good, refs: [{ kind: 'nope', name: 'x', id: 'y' }] }])[0],
    ).toMatch(/not valid/)
  })

  it('an edit clears a unit, and a formula’s refs go with its text', () => {
    const held = { ...good, unit: 'cy', refs: [{ kind: 'family' as const, name: 'x', id: 'y' }] }
    expect(withTotalEdit(held, { unit: undefined })).not.toHaveProperty('unit')
    expect(withTotalEdit(held, { formula: '[Volume]' })).not.toHaveProperty('refs')
    expect(withTotalEdit(held, { shown: false })).toMatchObject({ shown: false, unit: 'cy' })
  })
})
