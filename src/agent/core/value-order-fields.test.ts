/** The one order for a field's value. */
import { describe, expect, it } from 'vitest'
import { fieldOriginOfInput, orderedFieldValue, orderedInputValue } from './value-order'

describe('orderedFieldValue', () => {
  it('takes the strongest level and says the one below (scenario 1)', () => {
    const read = orderedFieldValue<string>({
      zone: { value: 'Podium' },
      condition: { value: 'Tower' },
    })
    expect(read).toMatchObject({
      value: 'Podium',
      origin: 'zone',
      below: { value: 'Tower', origin: 'condition' },
    })
  })

  it('a value by hand beats a zone; a direct value beats what a choice brings (F7)', () => {
    expect(orderedFieldValue<number>({ hand: { value: 4000 }, zone: { value: 6000 } }).origin).toBe(
      'hand',
    )
    const brought = orderedFieldValue<number>({
      zone: { brought: { value: 6000, by: { field: 'Bay', choice: 'High bay' } } },
      condition: { value: 3200 },
    })
    expect(brought).toMatchObject({
      value: 6000,
      origin: 'zone',
      broughtBy: { field: 'Bay', choice: 'High bay' },
    })
    expect(
      orderedFieldValue<number>({
        zone: { value: 5000, brought: { value: 6000, by: { field: 'Bay', choice: 'High bay' } } },
      }).value,
    ).toBe(5000)
  })

  it('an item beats the object (F17); nothing gives no value', () => {
    expect(orderedFieldValue<number>({ item: { value: 1 }, hand: { value: 2 } }).origin).toBe(
      'item',
    )
    expect(orderedFieldValue<number>({})).toEqual({ value: null, origin: null })
  })

  it('skips a value that does not fit', () => {
    const read = orderedFieldValue<number>(
      { hand: { value: -1 }, family: { value: 2 } },
      (value) => value > 0,
    )
    expect(read).toMatchObject({ value: 2, origin: 'family' })
  })
})

describe('orderedInputValue, the older entry', () => {
  const field = { name: 'Height', kind: 'length' as const, default: 3000 }

  it('asks the same order in the input words', () => {
    expect(orderedInputValue({ field, own: 4000 })).toEqual({ value: 4000, origin: 'markup' })
    expect(orderedInputValue({ field, category: { value: 6000, origin: 'zone' } })).toEqual({
      value: 6000,
      origin: 'zone',
    })
    expect(orderedInputValue({ field })).toEqual({ value: 3000, origin: 'default' })
    expect(orderedInputValue({ field, defaultFrom: 'family' })).toEqual({
      value: 3000,
      origin: 'family',
    })
    expect(
      orderedInputValue({ field: { ...field, default: undefined }, assemblyDefault: 2000 }),
    ).toEqual({ value: 2000, origin: 'assembly' })
  })

  it('maps the input origins to the one order', () => {
    expect(fieldOriginOfInput('markup')).toBe('hand')
    expect(fieldOriginOfInput('default')).toBe('condition')
    expect(fieldOriginOfInput('assembly')).toBe('default')
    expect(fieldOriginOfInput('category')).toBe('view')
  })
})
