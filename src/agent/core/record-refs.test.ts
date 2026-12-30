import { describe, expect, it } from 'vitest'
import { ambiguousRefRefusal, matchRecordRef } from './record-refs'

/* The matching rule of the agent's record references. */

const LIST = [
  { id: '1a2b3c4d-0000-4000-8000-000000000001', name: 'Slab', path: 'Decks › Slab' },
  { id: '1a2b3c4d-0000-4000-8000-000000000002', name: 'Slab', path: 'Footings › Slab' },
  { id: '9f8e7d6c-0000-4000-8000-000000000003', name: '6"  Wall', path: '6"  Wall' },
]
const path = (item: (typeof LIST)[number]) => item.path

describe('matchRecordRef', () => {
  it('takes an id, a name (case and spaces aside), a path and a unique id prefix', () => {
    expect(matchRecordRef(LIST, LIST[2].id)).toEqual({ item: LIST[2] })
    expect(matchRecordRef(LIST, '  6" wall ')).toEqual({ item: LIST[2] })
    expect(matchRecordRef(LIST, 'footings > slab', { path })).toEqual({ item: LIST[1] })
    expect(matchRecordRef(LIST, 'Decks/Slab', { path })).toEqual({ item: LIST[0] })
    expect(matchRecordRef(LIST, '9F8E7D6C')).toEqual({ item: LIST[2] })
  })

  it('answers the candidates of an ambiguous name or prefix, never one of them', () => {
    expect(matchRecordRef(LIST, 'slab')).toEqual({
      ambiguous: [LIST[0], LIST[1]],
      how: 'are named',
    })
    expect(matchRecordRef(LIST, '1a2b3c4d')).toEqual({
      ambiguous: [LIST[0], LIST[1]],
      how: 'have ids starting with',
    })
    // `narrow` picks among them.
    expect(matchRecordRef(LIST, 'slab', { narrow: (items) => items.slice(1) })).toEqual({
      item: LIST[1],
    })
  })

  it('matches nothing for a short prefix, a blank, a $name or an unknown name', () => {
    expect(matchRecordRef(LIST, '1a2b3c')).toBeNull()
    expect(matchRecordRef(LIST, '  ')).toBeNull()
    expect(matchRecordRef(LIST, '$slab')).toBeNull()
    expect(matchRecordRef(LIST, 'Roof')).toBeNull()
  })

  it('reads a path first when asked (folders), the name after', () => {
    const folders = [
      { id: 'f1', name: 'PT', path: 'PT' },
      { id: 'f2', name: 'PT', path: 'Decks › PT' },
    ]
    const at = (item: (typeof folders)[number]) => item.path
    expect(matchRecordRef(folders, 'PT', { path: at, pathFirst: true })).toEqual({
      item: folders[0],
    })
    expect(matchRecordRef(folders, 'Decks › PT', { path: at, pathFirst: true })).toEqual({
      item: folders[1],
    })
  })
})

describe('ambiguousRefRefusal', () => {
  it('lists at most five candidates and says how many more', () => {
    const many = Array.from({ length: 7 }, (_, index) => ({ id: `id-${index}`, name: 'Slab' }))
    const match = matchRecordRef(many, 'Slab')
    if (!match || !('ambiguous' in match)) throw new Error('ambiguous expected')
    const text = ambiguousRefRefusal('conditions', 'Slab', match, (item) => item.id, 'Give its id.')
    expect(text).toBe(
      '7 conditions are named "Slab": id-0, id-1, id-2, id-3, id-4 and 2 more. Give its id.',
    )
  })
})
