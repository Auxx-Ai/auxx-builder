/** The Totals tab's formula, filter picker and unit control. */
import { describe, expect, it } from 'vitest'
import {
  totalFormulaCheck,
  type TotalFormulaContext,
  totalWithCurrentNames,
  TOTAL_NO_VALUE,
} from '../project-records/total-formula'
import { EMPTY_TAKEOFF_TEMPLATE, type TakeoffTemplate } from './contract/template'
import { addTotal, moveTotal } from './contract/template-edits'
import {
  bookTotalEdit,
  bookTotalRemoval,
  newTotalName,
  totalContextOfTemplate,
  heldTotalFilterValues,
  pickedTotalFilterValues,
  toggledTotalFilterValue,
  totalFilterChecklist,
  totalFilterOptions,
  totalFilterSentence,
  totalFilterValues,
  totalFilterWrites,
  totalFormulaEdit,
  totalFormulaReads,
  totalFormulaTokens,
  totalUnitChoice,
  withTotalFilter,
  withTotalFilters,
} from './total-formula-ui'

const context: TotalFormulaContext = {
  totals: [{ id: 't1', name: 'SFED', formula: '[Area]' }],
  fields: [
    {
      id: 'prod',
      name: 'Production',
      kind: 'choice',
      choices: [
        { id: 'tb', name: 'Tower basement' },
        { id: 'tt', name: 'Tower typical' },
        { id: 'odd', name: 'Level 1, east' },
      ],
    },
    { id: 'type', name: 'Type', kind: 'text' },
  ],
  families: [
    { id: 'decks', name: 'Decks' },
    { id: 'pt', name: 'PT decks' },
  ],
  tabs: [{ id: 'decks', name: 'Decks' }],
}

const STAKE = '[Volume | Production = Tower basement, Tower typical]'

describe('the formula field’s badges', () => {
  it('knows a filtered read while the text holds it, so it reads as a badge', () => {
    const names = (text?: string) =>
      totalFormulaTokens(context, undefined, text).map((token) => token.name)
    expect(names()).not.toContain(STAKE.slice(1, -1))
    expect(names(`${STAKE} / 2`)).toContain(STAKE.slice(1, -1))
  })

  it('leaves one the rule refuses unknown, so the badge and the check agree', () => {
    const text = '[Volume | Production = Nowhere]'
    expect(totalFormulaTokens(context, undefined, text).map((token) => token.name)).not.toContain(
      text.slice(1, -1),
    )
    expect(totalFormulaCheck(text, context).ok).toBe(false)
  })

  it('names each read once, and not one the lists name', () => {
    const tokens = totalFormulaTokens(context, undefined, `[Area] + ${STAKE} + ${STAKE}`)
    expect(tokens.filter((token) => token.group === 'In this formula')).toHaveLength(1)
  })

  it('does not offer a total to itself', () => {
    expect(totalFormulaTokens(context, 't1').some((token) => token.id === 't1')).toBe(false)
    expect(totalFormulaTokens(context).some((token) => token.id === 't1')).toBe(true)
  })
})

describe('the filter picker', () => {
  it('offers Family, Tab and each choice field with its values (+7 cases)', () => {
    // offers Family, Tab and each choice field with its values
    {
      expect(totalFilterOptions(context).map((option) => option.name)).toEqual([
        'Family',
        'Tab',
        'Production',
      ])
    }
    // writes either-of as the text a person would type (PO18)
    {
      const written = withTotalFilter(
        '',
        { measure: 'Volume' },
        { kind: 'field', name: 'Production', values: ['Tower basement', 'Tower typical'] },
      )
      expect(written).toBe(STAKE)
      expect(totalFormulaCheck(written, context).ok).toBe(true)
    }
    // writes Family = and Tab =
    {
      const family = { kind: 'family' as const, name: 'Family', values: ['PT decks'] }
      const tab = { kind: 'tab' as const, name: 'Tab', values: ['Decks'] }
      const text = withTotalFilter('[Area]', { at: 0 }, family)
      expect(text).toBe('[Area | Family = PT decks]')
      expect(withTotalFilter(text, { at: 0 }, tab)).toBe('[Area | Family = PT decks | Tab = Decks]')
    }
    // quotes a value with a comma, and writes (No value) for none
    {
      const text = withTotalFilter(
        '',
        { measure: 'Area' },
        { kind: 'field', name: 'Production', values: ['Level 1, east', null] },
      )
      expect(text).toBe('[Area | Production = "Level 1, east", (No value)]')
      expect(totalFormulaCheck(text, context).ok).toBe(true)
    }
    // changes the read named, leaving the rest of the formula
    {
      const text = '[Area] / [Volume | Family = Decks]'
      const filter = { kind: 'family' as const, name: 'Family', values: ['PT decks'] }
      expect(withTotalFilter(text, { at: 1 }, filter)).toBe('[Area] / [Volume | Family = PT decks]')
      expect(withTotalFilter(text, { at: 0 }, filter)).toBe(
        '[Area | Family = PT decks] / [Volume | Family = Decks]',
      )
    }
    // takes a filter off when its values are all unticked
    {
      expect(
        withTotalFilter(
          '[Area | Family = Decks | Tab = Decks]',
          { at: 0 },
          { kind: 'family', name: 'Family', values: [] },
        ),
      ).toBe('[Area | Tab = Decks]')
    }
    // adds a new read to what the formula holds
    {
      expect(
        withTotalFilter(
          '[Area]',
          { measure: 'Volume' },
          { kind: 'tab', name: 'Tab', values: ['Decks'] },
        ),
      ).toBe('[Area] + [Volume | Tab = Decks]')
    }
    // writes several filters as one text, and one with no values is taken off
    {
      const family = { kind: 'family' as const, name: 'Family', values: ['PT decks'] }
      const tab = { kind: 'tab' as const, name: 'Tab', values: ['Decks'] }
      expect(withTotalFilters('[Area]', { at: 0 }, [family, tab])).toBe(
        '[Area | Family = PT decks | Tab = Decks]',
      )
      expect(withTotalFilters('', { measure: 'Area' }, [family, { ...tab, values: [] }])).toBe(
        '[Area | Family = PT decks]',
      )
      expect(withTotalFilters('[Area]', { measure: 'Volume' }, [tab, family])).toBe(
        '[Area] + [Volume | Tab = Decks | Family = PT decks]',
      )
      expect(
        withTotalFilters('[Area | Family = Decks | Tab = Decks]', { at: 0 }, [
          { ...family, values: [] },
        ]),
      ).toBe('[Area | Tab = Decks]')
    }
  })

  const option = (kind: 'family' | 'field', name: string, values: string[]) => ({
    kind,
    name,
    values: values.map((value) => ({ name: value })),
  })
  const FAMILY = option('family', 'Family', ['Decks', 'PT decks', 'Walls', 'Curbs'])
  const PHASE = option('field', 'Phase', ['First', 'Second'])
  const readOf = (text: string) => totalFormulaReads(text)[0]?.read

  it('offers (No value) on a field only', () => {
    expect(totalFilterValues(FAMILY)).not.toContain(TOTAL_NO_VALUE)
    expect(totalFilterValues(PHASE)).toEqual(['First', 'Second', TOTAL_NO_VALUE])
  })

  it('shows what a read holds until it is ticked otherwise, its name in any case', () => {
    const read = readOf('[Area | family = Decks | Phase = (No value), First]')
    expect(heldTotalFilterValues(read, 'Family')).toEqual(['Decks'])
    expect(heldTotalFilterValues(read, 'Phase')).toEqual([TOTAL_NO_VALUE, 'First'])
    expect(heldTotalFilterValues(undefined, 'Family')).toEqual([])
    expect(pickedTotalFilterValues(read, {}, 'Family')).toEqual(['Decks'])
    expect(pickedTotalFilterValues(read, { family: ['Walls'] }, 'Family')).toEqual(['Walls'])
    expect(pickedTotalFilterValues(read, { family: [] }, 'Family')).toEqual([])
  })

  it('ticks a held value in any case, and keeps a row for one the list no longer names', () => {
    const rows = totalFilterChecklist(FAMILY, ['decks', 'Old family'])
    expect(rows.filter((row) => row.checked).map((row) => row.title)).toEqual([
      'Decks',
      'Old family',
    ])
    expect(rows.at(-1)).toMatchObject({ id: 'Old family', secondary: 'Not in this list' })
    expect(rows[0].secondary).toBeUndefined()
  })

  it('ticks and unticks a value, in any case', () => {
    expect(toggledTotalFilterValue(['Decks'], 'Walls', true)).toEqual(['Decks', 'Walls'])
    expect(toggledTotalFilterValue(['decks', 'Walls'], 'Decks', false)).toEqual(['Walls'])
  })

  it('writes only the filters whose ticks differ, in any order or case', () => {
    const read = readOf('[Area | Family = Decks, Walls]')
    const options = [FAMILY, PHASE]
    expect(totalFilterWrites(read, options, {})).toEqual([])
    expect(totalFilterWrites(read, options, { family: ['walls', 'DECKS'] })).toEqual([])
    expect(totalFilterWrites(read, options, { phase: [] })).toEqual([])
    expect(totalFilterWrites(read, options, { family: [] })).toEqual([
      { kind: 'family', name: 'Family', values: [] },
    ])
    expect(totalFilterWrites(read, options, { phase: ['First', TOTAL_NO_VALUE] })).toEqual([
      { kind: 'field', name: 'Phase', values: ['First', null] },
    ])
    expect(totalFilterWrites(undefined, options, { family: ['Decks'] })).toEqual([
      { kind: 'family', name: 'Family', values: ['Decks'] },
    ])
  })

  it('says in plain words what the read will add up', () => {
    const options = [FAMILY, PHASE]
    const none = readOf('[Area]')
    const held = readOf('[Area | Family = Decks, Walls]')
    expect(totalFilterSentence(undefined, options, {}, 'Area')).toBe(
      'Tick values to add Area to the formula.',
    )
    expect(totalFilterSentence(none, options, {}, 'Area')).toBe('Adds up all Area, with no filter.')
    expect(totalFilterSentence(held, options, {}, 'Area')).toBe('Only Family = Decks or Walls.')
    expect(totalFilterSentence(held, options, { phase: ['First'] }, 'Area')).toBe(
      'Only Family = Decks or Walls, and Phase = First.',
    )
    expect(totalFilterSentence(held, options, { family: [] }, 'Area')).toBe(
      'Adds up all Area, with no filter.',
    )
    expect(totalFilterSentence(none, options, { family: ['A', 'B', 'C'] }, 'Area')).toBe(
      'Only Family = A, B or C.',
    )
    expect(totalFilterSentence(none, options, { family: ['A', 'B', 'C', 'D', 'E'] }, 'Area')).toBe(
      'Only Family = A, B or 3 more.',
    )
  })

  it('finds only bracketed reads, in half-typed text too', () => {
    expect(totalFormulaReads('max(0, [Area]) + ').map((read) => read.name)).toEqual(['Area'])
  })
})

describe('the unit control', () => {
  const codes = (text: string, system: 'imperial' | 'metric' = 'imperial') =>
    totalUnitChoice(text, context, system).options.map((option) => option.code)

  it('offers only units that fit the result, in its system (PO33)', () => {
    expect(codes('[Volume]')).toEqual(['cy', 'cf'])
    expect(codes('[Area]')).toEqual(['sf', 'sy'])
    expect(codes('[Area]', 'metric')).toEqual(['m2'])
    expect(totalUnitChoice('[Area]', context, 'imperial').defaultCode).toBe('sf')
  })

  it('reads a length got by dividing in inches by default', () => {
    expect(totalUnitChoice('[Volume] / [Area]', context, 'imperial').defaultCode).toBe('in')
  })

  it('shows a compound as text, with nothing to pick (PO34)', () => {
    const choice = totalUnitChoice('[Area] / [Volume]', context, 'imperial')
    expect(choice).toMatchObject({ kind: 'compound', options: [], compound: 'SF/CY' })
  })

  it('offers nothing for no formula or one with an error', () => {
    expect(totalUnitChoice('', context, 'imperial').kind).toBe('unknown')
    expect(totalUnitChoice('[Area] + [Volume]', context, 'imperial').kind).toBe('unknown')
  })

  it('drops a picked unit the new formula no longer fits, in the same edit', () => {
    expect(totalFormulaEdit('[Area]', 'cy', context, 'imperial')).toEqual({
      formula: '[Area]',
      unit: undefined,
    })
    expect('unit' in totalFormulaEdit('[Area]', 'sy', context, 'imperial')).toBe(false)
    expect('unit' in totalFormulaEdit('[Area]', undefined, context, 'imperial')).toBe(false)
  })
})

describe('a book’s totals', () => {
  const book = (over: Partial<TakeoffTemplate> = {}): TakeoffTemplate => ({
    ...EMPTY_TAKEOFF_TEMPLATE,
    groups: [
      {
        id: 'decks',
        name: 'Decks',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [{ id: 'pt', name: 'PT decks', families: [] }],
      },
    ],
    fields: [
      {
        id: 'prod',
        name: 'Production',
        kind: 'choice',
        choices: [{ id: 'tb', name: 'Tower basement' }],
      },
    ],
    summary: {
      ...EMPTY_TAKEOFF_TEMPLATE.summary,
      totals: [
        { id: 'a', name: 'Slab', formula: '[Area | Production = Tower basement]', shown: true },
        { id: 'b', name: 'Half', formula: '[Slab] / 2', shown: false },
      ],
    },
    ...over,
  })
  const apply = (template: TakeoffTemplate, edit: ReturnType<typeof bookTotalEdit>) => {
    if (typeof edit === 'string') throw new Error(edit)
    const next = edit(template)
    if (typeof next === 'string') throw new Error(next)
    return next
  }

  it('binds a saved formula’s badges, so a rename carries through', () => {
    const template = book()
    const saved = apply(
      template,
      bookTotalEdit(template, 'a', { formula: '[Area | Production = Tower basement]' }),
    )
    const held = saved.summary.totals![0]!
    expect(held.refs?.map((ref) => ref.id)).toEqual(['prod', 'tb'])
    const renamed: TakeoffTemplate = {
      ...saved,
      fields: [
        {
          ...saved.fields![0]!,
          name: 'Phase',
          choices: [{ id: 'tb', name: 'Basement' }],
        },
      ],
    }
    expect(totalWithCurrentNames(held, totalContextOfTemplate(renamed)).formula).toBe(
      '[Area | Phase = Basement]',
    )
  })

  it('refuses what a project refuses: a blank or taken name, a broken formula', () => {
    const template = book()
    expect(bookTotalEdit(template, 'a', { name: ' ' })).toBe('A total needs a name.')
    expect(bookTotalEdit(template, 'a', { name: 'half' })).toBe(
      'There is already a total called half.',
    )
    expect(typeof bookTotalEdit(template, 'a', { formula: '[Nothing]' })).toBe('string')
    expect(typeof bookTotalEdit(template, 'a', { formula: '[Area] + [Volume]' })).toBe('string')
  })

  it('takes a unit off, and a shown choice alone, leaving the formula', () => {
    const template = book()
    const withUnit = apply(template, bookTotalEdit(template, 'a', { unit: 'sy' }))
    expect(withUnit.summary.totals![0]!.unit).toBe('sy')
    const without = apply(withUnit, bookTotalEdit(withUnit, 'a', { unit: undefined }))
    expect('unit' in without.summary.totals![0]!).toBe(false)
    const hidden = apply(without, bookTotalEdit(without, 'a', { shown: false }))
    expect(hidden.summary.totals![0]).toMatchObject({
      shown: false,
      formula: '[Area | Production = Tower basement]',
    })
  })

  it('refuses to delete a total another reads, and deletes it once none does', () => {
    const template = book()
    expect(bookTotalRemoval(template, 'a')).toBe('Half reads Slab: change it first.')
    const edit = bookTotalRemoval(template, 'b')
    expect(typeof edit).toBe('function')
    const next = apply(template, edit)
    expect(next.summary.totals!.map((total) => total.id)).toEqual(['a'])
  })

  it('moves a total, and a new one lands last under the next free name', () => {
    const template = book()
    const moved = moveTotal('b', 0)(template) as TakeoffTemplate
    expect(moved.summary.totals!.map((total) => total.id)).toEqual(['b', 'a'])
    const name = newTotalName([{ name: 'Total 1' }, { name: 'total 2' }])
    expect(name).toBe('Total 3')
    const added = addTotal({ id: 'c', name, formula: '', shown: true })(template) as TakeoffTemplate
    expect(added.summary.totals!.at(-1)!.id).toBe('c')
  })
})
