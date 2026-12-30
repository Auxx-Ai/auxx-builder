/**
 * The names of a hole's measures by value (HF-0 items 3, 4 and 5): what they read as for the unit
 * check, what a rename makes of them, and that a correction moves a formula reading one, with no
 * drawing behind it.
 */
import { describe, expect, it } from 'vitest'
import { FIELD_FORMULA_SYNTAX, rowFormulaMoves } from '../formula/condition-formula'
import { parseFormula } from '../formula/formula'
import { checkFormulaUnits, takeoffQuantityUnit } from '../formula/formula-units'
import { builtInReadKind } from './formula-read-kinds'
import {
  holeMeasureFieldName,
  holeMeasureName,
  holeMeasureRef,
  holeValueMeasureKind,
  isHoleValueMeasureName,
  measureNameRenames,
  untaggedHoleMeasureName,
} from './hole-measures'
import { correctionsOver } from './takeoff-rows'
import { measureNameRenames as contractRenames } from '../takeoff/contract/measure-renames'

const TYPE = {
  id: 'type',
  name: 'Hole type',
  appliesTo: 'holes',
  choices: [
    { id: 'a', name: 'Blockout' },
    { id: 'b', name: 'Opening' },
  ],
}

describe('the names', () => {
  it('reads each form', () => {
    expect(holeMeasureName('area', 'Hole type', 'Blockout')).toBe('Hole area · Hole type: Blockout')
    expect(untaggedHoleMeasureName('perimeter')).toBe('Untagged hole perimeter')
    expect(holeValueMeasureKind('hole  COUNT · Hole type: Blockout')).toBe('count')
    expect(holeValueMeasureKind('Untagged hole area')).toBe('area')
    expect(isHoleValueMeasureName('Hole area')).toBe(false)
    expect(isHoleValueMeasureName('Edge length · Edge type: Glazing')).toBe(false)
    expect(holeMeasureFieldName('Hole area · Hole type: Blockout')).toBe('Hole type')
    expect(holeMeasureFieldName('Untagged hole area')).toBeNull()
  })

  it('finds the field and the choice, and nothing that is gone', () => {
    expect(holeMeasureRef([TYPE], 'Hole area · hole type: blockout')).toMatchObject({
      kind: 'area',
      field: { id: 'type' },
      choice: { id: 'a' },
    })
    expect(holeMeasureRef([TYPE], 'Untagged hole count')).toEqual({ kind: 'count', untagged: true })
    expect(holeMeasureRef([TYPE], 'Hole area · Hole type: Gone')).toBeNull()
    expect(holeMeasureRef([TYPE], 'Hole area')).toBeNull()
  })
})

describe('the unit of a by-value read (HF-0 item 5)', () => {
  it('reads as its quantity, an edge length by tag too', () => {
    expect(builtInReadKind('Hole count')).toEqual(takeoffQuantityUnit('count'))
    expect(builtInReadKind('Hole area')).toEqual(takeoffQuantityUnit('area'))
    expect(builtInReadKind('Hole area · Hole type: Blockout')).toEqual(takeoffQuantityUnit('area'))
    expect(builtInReadKind('Hole count · Hole type: Blockout')).toEqual(
      takeoffQuantityUnit('count'),
    )
    expect(builtInReadKind('Untagged hole perimeter')).toEqual(takeoffQuantityUnit('length'))
    expect(builtInReadKind('Edge length · Edge type: Glazing')).toEqual(
      takeoffQuantityUnit('length'),
    )
  })

  it('keeps a Formed area an area, with no drawing behind it', () => {
    const parsed = parseFormula('[Area] + [Hole area · Hole type: Blockout]', FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) throw new Error(parsed.error)
    const check = checkFormulaUnits(parsed.ast, (name) => builtInReadKind(name) ?? 'unknown')
    expect(check).toMatchObject({ ok: true, unit: takeoffQuantityUnit('area') })
  })
})

describe('a rename (HF-0 item 4)', () => {
  it('names what a holes field’s and a tags field’s measures become', () => {
    const renamed = {
      ...TYPE,
      choices: [{ id: 'a', name: 'Pocket' }, TYPE.choices[1]],
    }
    expect(measureNameRenames(TYPE, renamed)).toEqual([
      { from: 'Hole count · Hole type: Blockout', to: 'Hole count · Hole type: Pocket' },
      { from: 'Hole area · Hole type: Blockout', to: 'Hole area · Hole type: Pocket' },
      { from: 'Hole perimeter · Hole type: Blockout', to: 'Hole perimeter · Hole type: Pocket' },
    ])
    const edge = {
      name: 'Edge type',
      appliesTo: 'edges',
      choices: [{ id: 'g', name: 'Glazing' }],
    }
    expect(measureNameRenames(edge, { ...edge, name: 'Edge' })).toEqual([
      { from: 'Edge length · Edge type: Glazing', to: 'Edge length · Edge: Glazing' },
      { from: 'Edge type · Glazing length', to: 'Edge · Glazing length' },
      { from: 'Edge type · Glazing side area', to: 'Edge · Glazing side area' },
    ])
    expect(measureNameRenames(TYPE, TYPE)).toEqual([])
    expect(measureNameRenames({ name: 'P', choices: [] }, { name: 'Q', choices: [] })).toEqual([])
  })
})

describe('a corrected Area (HF-0 item 3)', () => {
  it('moves a formula reading a by-value total, 0 included, with no rule of its own', () => {
    const name = 'Hole area · Hole type: Blockout'
    const measures = [
      { name: 'Area', value: 100 },
      { name, value: 0 },
    ]
    const formulas = [{ name: 'Deck area', formula: `[Area] + [${name}]` }]
    const over = correctionsOver(
      [{ measure: 'Area', value: 150 }],
      rowFormulaMoves(formulas, { measures }),
    )
    expect(over('Deck area', 100)).toMatchObject({ value: 150, follows: true })
  })

  it('stays as the drawing gave it when the row cannot say a name it reads', () => {
    const measures = [{ name: 'Area', value: 100 }]
    const formulas = [{ name: 'Deck area', formula: '[Area] + [Hole area · Hole type: Blockout]' }]
    const over = correctionsOver(
      [{ measure: 'Area', value: 150 }],
      rowFormulaMoves(formulas, { measures }),
    )
    expect(over('Deck area', 100)).toBeNull()
  })
})

describe("the contract folder's copy of the renames", () => {
  it.each([['holes'], ['edges'], ['both'], ['objects']] as const)(
    'equals this one on %s',
    (appliesTo) => {
      const before = { name: 'Hole type', appliesTo, choices: [{ id: 'a', name: 'Blockout' }] }
      const after = { name: 'Hole kind', appliesTo, choices: [{ id: 'a', name: 'Box' }] }
      expect(contractRenames(before, after)).toEqual(measureNameRenames(before, after))
    },
  )

  it('equals this one on the tag reads of a choice field on objects (WE28)', () => {
    for (const kind of [undefined, 'choice', 'number']) {
      const before = { name: 'Column work', kind, choices: [{ id: 'a', name: 'Sack finish' }] }
      const after = { name: 'Columns', kind, choices: [{ id: 'a', name: 'Sacked' }] }
      expect(contractRenames(before, after)).toEqual(measureNameRenames(before, after))
    }
    expect(
      measureNameRenames(
        { name: 'Column work', choices: [{ id: 'a', name: 'Sack finish' }] },
        { name: 'Columns', choices: [{ id: 'a', name: 'Sack finish' }] },
      ),
    ).toEqual([{ from: 'Column work: Sack finish', to: 'Columns: Sack finish' }])
  })
})
