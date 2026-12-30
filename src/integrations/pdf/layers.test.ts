import { describe, expect, it } from 'vitest'
import { layerList, layerVisibilityKey } from './layers'

describe('layers', () => {
  const groups: [string, { name: string | null; visible: boolean }][] = [
    ['1R', { name: 'Walls', visible: true }],
    ['2R', { name: 'Doors', visible: false }],
    ['3R', { name: null, visible: true }],
    ['4R', { name: 'Notes', visible: true }],
  ]

  it('lists groups in the display order, nested under labels, the rest at the end', () => {
    const rows = layerList(['2R', { name: 'Arch', order: ['1R', '9R', '2R'] }], groups)
    expect(rows).toEqual([
      { id: '2R', name: 'Doors', visibleByDefault: false, depth: 0 },
      { id: '1R', name: 'Walls', visibleByDefault: true, depth: 1 },
      { id: '3R', name: '3R', visibleByDefault: true, depth: 0 },
      { id: '4R', name: 'Notes', visibleByDefault: true, depth: 0 },
    ])
  })

  it('keeps the file order without an order list, and nests unlabelled lists flat', () => {
    expect(layerList(null, groups).map((r) => r.id)).toEqual(['1R', '2R', '3R', '4R'])
    expect(layerList([{ name: null, order: ['4R'] }], groups)[0]).toMatchObject({
      id: '4R',
      depth: 0,
    })
    expect(layerList([], [])).toEqual([])
  })

  it('keys visibility overrides independently of their order', () => {
    expect(layerVisibilityKey(undefined)).toBe('')
    expect(layerVisibilityKey({ b: false, a: true })).toBe(
      layerVisibilityKey({ a: true, b: false }),
    )
    expect(layerVisibilityKey({ a: true })).not.toBe(layerVisibilityKey({ a: false }))
  })
})
