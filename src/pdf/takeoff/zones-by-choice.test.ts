import { describe, expect, it } from 'vitest'
import { isFieldNames } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { fieldNameKey } from './field-list'
import { zonesByChoice } from './zones-by-choice'

/** The pass per choice the index replaced, as the uncached answer. */
const zonesOfChoice = (markups: readonly PdfMarkup[], fieldId: string, name: string) => {
  const key = fieldNameKey(name)
  return markups.filter((markup) => {
    if (markup.kind !== 'zone') return false
    const value = (markup as PdfZoneMarkup).zoneFields?.[fieldId]
    const names = isFieldNames(value) ? value : typeof value === 'string' ? [value] : []
    return names.some((entry) => fieldNameKey(entry) === key)
  })
}

const zone = (id: string, zoneFields: unknown) =>
  ({ id, kind: 'zone', zoneFields }) as unknown as PdfMarkup

/** Small and seeded: the same run each time. */
const randomOf = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

describe('zonesByChoice', () => {
  it('reads a single name, tags, any case, and gives no markup that is not a zone', () => {
    const area = { id: 'area', kind: 'measure-area', zoneFields: { phase: 'One' } }
    const markups = [
      zone('a', { phase: 'One' }),
      area as unknown as PdfMarkup,
      zone('b', { phase: ['one', 'Two'] }),
      zone('c', { other: 'One' }),
      zone('d', {}),
    ]
    const zones = zonesByChoice(markups, 'phase')
    expect(zones('ONE').map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(zones('Two').map((entry) => entry.id)).toEqual(['b'])
    expect(zones('Three')).toEqual([])
  })

  it('counts a zone once when it gives a name twice', () => {
    const zones = zonesByChoice([zone('a', { phase: ['One', 'one'] })], 'phase')
    expect(zones('One').map((entry) => entry.id)).toEqual(['a'])
  })

  it('equals a pass per choice over a run of random edits', () => {
    const random = randomOf(4)
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]
    const names = ['One', 'one', 'Two', ' Two ', 'Three', 'Pour 3', '', 'Ünit']
    const value = () => {
      const roll = random()
      if (roll < 0.2) return undefined
      if (roll < 0.3) return 7
      if (roll < 0.6) return pick(names)
      return Array.from({ length: Math.floor(random() * 4) }, () => pick(names))
    }
    let markups: readonly PdfMarkup[] = []
    let next = 0
    for (let step = 0; step < 300; step++) {
      const list = [...markups]
      const at = Math.floor(random() * list.length)
      const roll = random()
      if (roll < 0.5 || !list.length)
        list.splice(at, 0, zone(`z${next++}`, { phase: value(), other: value() }))
      else if (roll < 0.75) list.splice(at, 1)
      else if (roll < 0.9) list[at] = zone(list[at].id, { phase: value() })
      else list.splice(at, 0, { id: `m${next++}`, kind: 'rectangle' } as unknown as PdfMarkup)
      markups = Object.freeze(list)
      for (const fieldId of ['phase', 'other', 'none']) {
        const zones = zonesByChoice(markups, fieldId)
        for (const name of names) expect(zones(name)).toEqual(zonesOfChoice(markups, fieldId, name))
      }
    }
  })
})
