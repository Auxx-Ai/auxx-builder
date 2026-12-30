/** The saved shape of varying fields, folds and Counts as. */
import { describe, expect, it } from 'vitest'
import { COUNTS_AS_FIELD_ID, BUILT_IN_FIELD_IDS } from '../../project-records/fixed-fields'
import { solidAreaOf } from '../measure/quantities'
import { fixedFieldOf } from './condition-inputs'
import { fieldFormulaBlock } from './field'
import { measurementGeometryErrors } from './measure-validation'
import { zoneFieldRefusal } from './zone'

const square = (more: Record<string, unknown> = {}) => [
  { x: 0, y: 0, ...more },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
]
const errors = (kind: string, geometry: Record<string, unknown>) =>
  measurementGeometryErrors(geometry, kind as never, 'The area')

describe('varying fields and folds as saved', () => {
  it('accepts values, links, unset points and folds on an area', () => {
    expect(
      errors('measure-area', {
        loops: [square({ varying: { d: 100 } })],
        varyingFieldIds: ['d'],
        folds: [{ a: { x: 0, y: 0 }, b: { x: 10, y: 10 } }],
      }),
    ).toEqual([])
    expect(
      errors('measure-area', {
        loops: [square({ varying: { d: { markupId: 'mat', valueMm: 4 } } })],
        varyingFieldIds: ['d'],
      }),
    ).toEqual([])
  })

  it('refuses a value of a field that does not vary, a bad value and a bad fold', () => {
    const bad = (geometry: Record<string, unknown>) =>
      expect(errors('measure-area', { loops: [square()], ...geometry })).not.toEqual([])
    expect(errors('measure-area', { loops: [square({ varying: { d: 1 } })] })).not.toEqual([])
    bad({ varyingFieldIds: [] })
    bad({ varyingFieldIds: ['d', 'd'] })
    bad({ folds: [{ a: { x: 0, y: 0 }, b: { x: 0, y: 0 } }] })
    expect(
      errors('measure-area', { loops: [square({ varying: { d: -1 } })], varyingFieldIds: ['d'] }),
    ).not.toEqual([])
  })

  it('belongs to areas only', () => {
    expect(errors('measure-perimeter', { loops: [square()], varyingFieldIds: ['d'] })).not.toEqual(
      [],
    )
  })
})

describe('Counts as', () => {
  const field = fixedFieldOf({} as never, 'countsAs')

  it('is a fixed choice field that runs no formula and no zone sets', () => {
    expect(BUILT_IN_FIELD_IDS.has(COUNTS_AS_FIELD_ID)).toBe(true)
    expect(field.choices?.map((choice) => choice.name)).toEqual([
      'Area and volume',
      'Volume only',
      'Void',
    ])
    expect(fieldFormulaBlock(field)).toMatch(/values only/)
    expect(zoneFieldRefusal(field, 'Void')).toMatch(/zone cannot/)
  })
})

describe('[Solid area]', () => {
  it('reads a field’s Width and Section area as the old presets did, else the drawing’s', () => {
    expect(solidAreaOf('measure-polylength', { lengthMm: 10, solidAreaMm2: 30 }, 5)).toBe(50)
    expect(solidAreaOf('measure-polylength', { lengthMm: 10, solidAreaMm2: 30 }, undefined)).toBe(
      30,
    )
    expect(solidAreaOf('measure-count', { count: 2, solidAreaMm2: 8 }, 3)).toBe(6)
    expect(solidAreaOf('measure-area', { areaMm2: 9, solidAreaMm2: 9 }, undefined)).toBe(9)
  })
})
