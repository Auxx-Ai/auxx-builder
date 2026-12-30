/**
 * Edges and count items hold fields (stream F): an edge's values (tags and fields) carried, united
 * and placed by the helpers every geometry edit uses, and item groups grouping by field values.
 */
import { describe, expect, it } from 'vitest'
import { countGeometry, countGeometryWithItemValues, sameFieldValue } from './count-geometry'
import {
  edgeTagsOfVertex,
  edgeValuesByPlace,
  loopsWithEdgeTagsByPlace,
  sameEdgeFields,
  tidyEdgeFields,
  unionEdgeFields,
  unionEdgeValues,
  withEdgeValues,
} from './edge-tags'
import type { PdfMeasureVertex } from './measurement'

describe('edge field values (F10)', () => {
  it('tidies lists and drops empty values', () => {
    expect(tidyEdgeFields({ edge: [' Glazing ', 'glazing', ''], depth: 300, gone: [] })).toEqual({
      edge: ['Glazing'],
      depth: 300,
    })
    expect(tidyEdgeFields({ edge: [] })).toBeUndefined()
  })

  it('unites lists and keeps the first number when edges merge', () => {
    expect(unionEdgeFields({ edge: ['A'], depth: 300 }, { edge: ['a', 'B'], depth: 400 })).toEqual({
      edge: ['A', 'B'],
      depth: 300,
    })
    expect(unionEdgeValues({ edgeTags: { s: ['X'] } }, { fields: { depth: 1 } })).toEqual({
      edgeTags: { s: ['X'] },
      fields: { depth: 1 },
    })
    expect(sameEdgeFields({ edge: ['A', 'B'] }, { edge: ['b', 'a'] })).toBe(true)
    expect(sameEdgeFields({ depth: 1 }, { depth: 2 })).toBe(false)
  })

  it('puts values on a vertex and takes them off', () => {
    const vertex: PdfMeasureVertex = { x: 0, y: 0, bulge: 0.2, edgeTags: { s: ['X'] } }
    expect(withEdgeValues(vertex, { fields: { depth: 5 } })).toEqual({
      x: 0,
      y: 0,
      bulge: 0.2,
      fields: { depth: 5 },
    })
    expect(withEdgeValues({ ...vertex, fields: { depth: 5 } }, undefined)).toEqual({
      x: 0,
      y: 0,
      bulge: 0.2,
    })
  })

  it('finds the values of the source edge a redrawn edge lies on', () => {
    const source: PdfMeasureVertex[] = [
      { x: 0, y: 0, fields: { depth: 300 } },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    const chains = [{ vertices: source, closed: true }]
    expect(edgeValuesByPlace({ x: 2, y: 0 }, { x: 8, y: 0 }, undefined, chains)).toEqual({
      fields: { depth: 300 },
    })
    expect(edgeValuesByPlace({ x: 10, y: 0 }, { x: 10, y: 10 }, undefined, chains)).toBeUndefined()
    const [loop] = loopsWithEdgeTagsByPlace(
      [
        [
          { x: 0, y: 0 },
          { x: 5, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
      [source],
    )
    expect(loop.map((v) => v.fields)).toEqual([
      { depth: 300 },
      { depth: 300 },
      undefined,
      undefined,
    ])
  })

  it('reads tags fields as the edge’s tags, over its old ones', () => {
    expect(
      edgeTagsOfVertex({ x: 0, y: 0, edgeTags: { old: ['A'] }, fields: { edge: ['B'], depth: 3 } }),
    ).toEqual({ old: ['A'], edge: ['B'] })
    expect(edgeTagsOfVertex({ x: 0, y: 0, fields: { depth: 3 } })).toBeUndefined()
  })
})

describe('count item groups hold fields (F17)', () => {
  const points = Array.from({ length: 3 }, (_, i) => ({ x: i, y: 0 }))
  let n = 0
  const newId = () => `g${++n}`

  it('groups items of equal field values and drops empty groups', () => {
    const base = countGeometry(points)
    const withLevels = (names: string[]) => () => ({ fields: { levels: names } })
    const one = countGeometryWithItemValues(base, [0], withLevels(['L1', 'L2']), newId)
    const both = countGeometryWithItemValues(one, [2], withLevels(['l2', 'L1']), newId)
    expect(both.itemGroups).toHaveLength(1)
    expect(both.itemGroupIds![0]).toBe(both.itemGroupIds![2])
    const cleared = countGeometryWithItemValues(both, [0, 2], () => ({ fields: {} }), newId)
    expect(cleared.itemGroups).toBeUndefined()
  })

  it('compares values by identity', () => {
    expect(sameFieldValue('Podium', ' podium')).toBe(true)
    expect(sameFieldValue(['A', 'B'], ['b', 'a'])).toBe(true)
    expect(sameFieldValue(3, 3)).toBe(true)
    expect(sameFieldValue(3, undefined)).toBe(false)
  })
})
