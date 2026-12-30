import { describe, expect, it } from 'vitest'
import { destinationTarget, flattenOutline } from './outline'

const ref = { num: 4, gen: 0 }

describe('outline', () => {
  it('flattens nodes in reading order with depth', () => {
    const rows = flattenOutline([
      {
        title: ' A\u0007 ',
        dest: 'a',
        items: [
          { title: 'A.1', dest: null, items: [{ title: 'A.1.a', dest: [ref], items: [] }] },
          { title: 'A.2', dest: 'b', items: [] },
        ],
      },
      { title: 'B', dest: null, items: [] },
    ])
    expect(rows.map((r) => [r.title, r.depth])).toEqual([
      ['A', 0],
      ['A.1', 1],
      ['A.1.a', 2],
      ['A.2', 1],
      ['B', 0],
    ])
    expect(flattenOutline(null)).toEqual([])
  })

  it('cuts very deep outlines', () => {
    type Node = { title: string; dest: null; items: Node[] }
    let node: Node = { title: 'leaf', dest: null, items: [] }
    for (let i = 0; i < 100; i++) node = { title: `n${i}`, dest: null, items: [node] }
    expect(flattenOutline([node]).length).toBe(32)
  })

  it('reads the point of each destination kind', () => {
    expect(destinationTarget([ref, { name: 'XYZ' }, 72, 700, null])).toEqual({
      page: ref,
      x: 72,
      y: 700,
    })
    expect(destinationTarget([ref, { name: 'XYZ' }, null, 700, 0])).toEqual({
      page: ref,
      x: null,
      y: 700,
    })
    expect(destinationTarget([2, { name: 'FitH' }, 500])).toEqual({ page: 2, x: null, y: 500 })
    expect(destinationTarget([ref, { name: 'FitV' }, 30])).toEqual({ page: ref, x: 30, y: null })
    expect(destinationTarget([ref, { name: 'FitR' }, 10, 20, 110, 220])).toEqual({
      page: ref,
      x: 10,
      y: 220,
    })
    expect(destinationTarget([ref, { name: 'Fit' }])).toEqual({ page: ref, x: null, y: null })
    expect(destinationTarget([ref])).toBeNull()
    expect(destinationTarget(null)).toBeNull()
  })
})
