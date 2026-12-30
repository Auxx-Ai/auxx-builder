import { describe, expect, it } from 'vitest'
import {
  equalGroupErrors,
  FAMILY_DIMENSION_ONLY_MESSAGE,
  type SketchDimension,
  type SketchDimensionChains,
  type SketchDimensionRef,
  sameSketchDimensionRef,
  sketchDimensionErrors,
  sketchDimensionListErrors,
  withValidEqualGroups,
} from './sketch'

// An open chain of three vertices (o2 starts no segment) and a closed triangle.
const chains: SketchDimensionChains = [
  {
    id: 'open',
    closed: false,
    vertices: [
      { id: 'o0', x: 0, y: 0 },
      { id: 'o1', x: 1000, y: 0 },
      { id: 'o2', x: 1000, y: 500 },
    ],
  },
  {
    id: 'loop',
    closed: true,
    vertices: [
      { id: 'l0', x: 0, y: 2000 },
      { id: 'l1', x: 1000, y: 2000 },
      { id: 'l2', x: 0, y: 3000 },
    ],
  },
]
const seg = (chainId: string, startVertexId: string): SketchDimensionRef => ({
  kind: 'segment',
  chainId,
  startVertexId,
})
const vtx = (chainId: string, vertexId: string): SketchDimensionRef => ({
  kind: 'vertex',
  chainId,
  vertexId,
})
const outside: SketchDimensionRef = { kind: 'external', ref: 'family-plane:right' }

const linear: SketchDimension = {
  id: 'linear',
  kind: 'linear',
  a: seg('open', 'o0'),
  b: seg('loop', 'l0'),
  placementMm: -250,
}
const length: SketchDimension = {
  id: 'length',
  kind: 'length',
  a: seg('open', 'o1'),
  anchorEnd: 'end',
  placementMm: 0,
}
const angular: SketchDimension = {
  id: 'angular',
  kind: 'angular',
  a: seg('open', 'o0'),
  b: seg('open', 'o1'),
  placementMm: 300,
}
const errors = (value: unknown) => sketchDimensionErrors(value, chains)

describe('sketchDimensionErrors', () => {
  it('takes a label, its reference, a text leader and a look (DLB9), without the sentinels (+14 cases)', () => {
    // takes a label, its reference, a text leader and a look (DLB9), without the sentinels
    {
      const labelled = {
        ...linear,
        labelText: 'W [value]',
        labelReference: { measuredMm: 1000 },
        textLeader: 'never',
        text: {
          family: 'mono',
          weight: 'bold',
          italic: true,
          color: 'red',
          backgroundColor: '#ffffff',
        },
      }
      expect(errors(labelled)).toEqual([])
      for (const bad of [
        { labelText: 3 },
        { labelReference: { measuredMm: Number.NaN } },
        { labelReference: { measuredMm: 1, unit: 'mm' } },
        { textLeader: 'away' },
        { text: { family: 'comic' } },
        { text: { color: 'line' } },
        { text: { backgroundColor: 'none' } },
        { text: { backgroundColor: 'red' } },
        { text: { size: 3 } },
      ])
        expect(errors({ ...linear, ...bad }), JSON.stringify(bad)).toHaveLength(1)
    }
    // takes a moved text (DTP3) and refuses an all-zero or malformed offset
    {
      expect(errors({ ...angular, textOffset: { alongMm: 40, acrossMm: -10 } })).toEqual([])
      expect(errors({ ...linear, textOffset: { alongMm: 0, acrossMm: 0 } })).toHaveLength(1)
      expect(errors({ ...linear, textOffset: { alongMm: 1 } })).toHaveLength(1)
    }
    // accepts every kind and reference pairing
    {
      expect(errors(linear)).toEqual([])
      expect(errors(length)).toEqual([])
      expect(errors(angular)).toEqual([])
      expect(errors({ ...linear, a: vtx('open', 'o2'), b: seg('loop', 'l1') })).toEqual([])
      expect(errors({ ...linear, a: seg('open', 'o0'), b: vtx('loop', 'l2') })).toEqual([])
      expect(errors({ ...linear, a: vtx('open', 'o0'), b: vtx('loop', 'l2'), axis: 'y' })).toEqual(
        [],
      )
      expect(errors({ ...linear, a: outside })).toEqual([])
      expect(errors({ ...linear, a: outside, b: vtx('open', 'o2') })).toEqual([])
      // The closing segment of a closed chain starts at its last vertex.
      expect(errors({ ...length, a: seg('loop', 'l2') })).toEqual([])
    }
    // keeps an outside reference it cannot resolve
    {
      expect(errors({ ...linear, a: { kind: 'external', ref: 'wall:deleted' } })).toEqual([])
    }
    // rejects a value that is not a dimension, an unknown kind and unsupported fields
    {
      expect(errors(null)).toEqual(['Invalid sketch dimension'])
      expect(errors([linear])).toEqual(['Invalid sketch dimension'])
      expect(errors({ ...linear, kind: 'chord' })).toEqual(['Invalid sketch dimension kind'])
      expect(errors({ ...linear, valueMm: 2000 })).toEqual([
        'Unsupported sketch dimension field valueMm',
      ])
      expect(errors({ ...linear, id: '' })).toEqual(['Invalid sketch dimension identity'])
      expect(errors({ ...linear, id: '__proto__' })).toEqual(['Invalid sketch dimension identity'])
    }
    // rejects a reference to a missing chain or vertex
    {
      expect(errors({ ...linear, a: seg('gone', 'o0') })).toEqual([
        'Sketch dimension references a missing chain',
      ])
      expect(errors({ ...linear, b: seg('loop', 'o0') })).toEqual([
        'Sketch dimension references a missing vertex',
      ])
      expect(errors({ ...linear, b: vtx('loop', 'l9') })).toEqual([
        'Sketch dimension references a missing vertex',
      ])
      expect(errors({ ...length, a: seg('gone', 'o0') })).toEqual([
        'Sketch dimension references a missing chain',
      ])
    }
    // rejects a segment reference at the last vertex of an open chain
    {
      expect(errors({ ...length, a: seg('open', 'o2') })).toEqual([
        'Sketch dimension reference does not start a segment',
      ])
      expect(errors({ ...linear, b: seg('open', 'o2') })).toEqual([
        'Sketch dimension reference does not start a segment',
      ])
    }
    // rejects a malformed reference
    {
      const invalid = ['Invalid sketch dimension reference']
      expect(errors({ ...linear, a: undefined })).toEqual(invalid)
      expect(errors({ ...linear, a: 'o0' })).toEqual(invalid)
      expect(
        errors({ ...linear, a: { kind: 'edge', chainId: 'open', startVertexId: 'o0' } }),
      ).toEqual(invalid)
      expect(errors({ ...linear, a: { kind: 'segment', chainId: 'open' } })).toEqual(invalid)
      expect(errors({ ...linear, b: { kind: 'vertex', chainId: 7, vertexId: 'l0' } })).toEqual(
        invalid,
      )
      expect(errors({ ...linear, a: { ...seg('open', 'o0'), vertexId: 'o0' } })).toEqual([
        'Unsupported sketch dimension reference field vertexId',
      ])
      expect(errors({ ...linear, b: { ...vtx('loop', 'l0'), fraction: 0.5 } })).toEqual([
        'Unsupported sketch dimension reference field fraction',
      ])
    }
    // rejects a malformed outside reference
    {
      const invalid = ['Invalid sketch dimension outside reference']
      expect(errors({ ...linear, a: { kind: 'external' } })).toEqual(invalid)
      expect(errors({ ...linear, a: { kind: 'external', ref: '' } })).toEqual(invalid)
      expect(errors({ ...linear, a: { kind: 'external', ref: 12 } })).toEqual(invalid)
      expect(errors({ ...linear, a: { kind: 'external', ref: 'constructor' } })).toEqual(invalid)
      expect(errors({ ...linear, a: { kind: 'external', ref: { wallId: 'w1' } } })).toEqual(invalid)
      expect(errors({ ...linear, a: { ...outside, chainId: 'open' } })).toEqual([
        'Unsupported sketch dimension reference field chainId',
      ])
    }
    // takes an outside reference only as the anchor of a linear dimension
    {
      expect(errors({ ...linear, b: outside })).toEqual(['An outside reference must be the anchor'])
      expect(errors({ ...linear, a: outside, b: { kind: 'external', ref: 'wall:w2' } })).toEqual([
        'An outside reference must be the anchor',
      ])
      expect(errors({ ...angular, a: outside })).toEqual([
        'An angular dimension measures two segments',
      ])
      expect(errors({ ...length, a: outside })).toEqual(['A length dimension measures one segment'])
    }
    // rejects b on a length dimension and a missing b on the others
    {
      expect(errors({ ...length, b: seg('open', 'o0') })).toEqual([
        'A length dimension has no second reference',
      ])
      const { b: _linearB, ...linearWithoutB } = linear
      expect(errors(linearWithoutB)).toEqual(['Sketch dimension needs a second reference'])
      const { b: _angularB, ...angularWithoutB } = angular
      expect(errors(angularWithoutB)).toEqual(['Sketch dimension needs a second reference'])
    }
    // rejects references that do not fit the kind
    {
      expect(errors({ ...length, a: vtx('open', 'o0') })).toEqual([
        'A length dimension measures one segment',
      ])
      expect(errors({ ...angular, b: vtx('open', 'o2') })).toEqual([
        'An angular dimension measures two segments',
      ])
      expect(errors({ ...linear, b: seg('open', 'o0') })).toEqual([
        'Sketch dimension references must differ',
      ])
      expect(errors({ ...angular, b: seg('open', 'o0') })).toEqual([
        'Sketch dimension references must differ',
      ])
    }
    // rejects a missing or invalid anchor end on length, and one anywhere else
    {
      const { anchorEnd: _anchorEnd, ...withoutAnchor } = length
      expect(errors(withoutAnchor)).toEqual(['Invalid sketch dimension anchor end'])
      expect(errors({ ...length, anchorEnd: 'middle' })).toEqual([
        'Invalid sketch dimension anchor end',
      ])
      expect(errors({ ...linear, anchorEnd: 'start' })).toEqual([
        'Sketch dimension anchor end does not apply',
      ])
      expect(errors({ ...angular, anchorEnd: 'end' })).toEqual([
        'Sketch dimension anchor end does not apply',
      ])
    }
    // requires an axis between two vertices and rejects it elsewhere
    {
      const vertices = { ...linear, a: vtx('open', 'o0'), b: vtx('loop', 'l2') }
      expect(errors(vertices)).toEqual(['Invalid sketch dimension axis'])
      expect(errors({ ...vertices, axis: 'z' })).toEqual(['Invalid sketch dimension axis'])
      const unused = ['Sketch dimension axis does not apply']
      expect(errors({ ...linear, axis: 'x' })).toEqual(unused)
      expect(errors({ ...linear, b: vtx('loop', 'l2'), axis: 'x' })).toEqual(unused)
      expect(errors({ ...linear, a: outside, b: vtx('loop', 'l2'), axis: 'y' })).toEqual(unused)
      expect(errors({ ...length, axis: 'x' })).toEqual(unused)
      expect(errors({ ...angular, axis: 'y' })).toEqual(unused)
    }
    // rejects a placement that is not finite, and an angular radius that is not above zero
    {
      const invalid = ['Invalid sketch dimension placement']
      const { placementMm: _placementMm, ...withoutPlacement } = linear
      expect(errors(withoutPlacement)).toEqual(invalid)
      expect(errors({ ...linear, placementMm: Number.NaN })).toEqual(invalid)
      expect(errors({ ...length, placementMm: Number.POSITIVE_INFINITY })).toEqual(invalid)
      expect(errors({ ...linear, placementMm: '100' })).toEqual(invalid)
      expect(errors({ ...angular, placementMm: 0 })).toEqual(invalid)
      expect(errors({ ...angular, placementMm: -300 })).toEqual(invalid)
    }
  })
})

describe('sketchDimensionListErrors', () => {
  it('accepts an absent list and a list of valid dimensions', () => {
    expect(sketchDimensionListErrors(undefined, chains)).toEqual([])
    expect(sketchDimensionListErrors([], chains)).toEqual([])
    expect(sketchDimensionListErrors([linear, length, angular], chains)).toEqual([])
  })

  it('rejects a value that is not a list, duplicate ids and every bad entry', () => {
    expect(sketchDimensionListErrors({ linear }, chains)).toEqual(['Invalid sketch dimensions'])
    expect(sketchDimensionListErrors(null, chains)).toEqual(['Invalid sketch dimensions'])
    expect(sketchDimensionListErrors([linear, { ...length, id: 'linear' }], chains)).toEqual([
      'Duplicate sketch dimension identity',
    ])
    expect(
      sketchDimensionListErrors([{ ...linear, kind: 'chord' }, 'length', angular], chains),
    ).toEqual(['Invalid sketch dimension kind', 'Invalid sketch dimension'])
  })
})

describe('sameSketchDimensionRef', () => {
  it('compares kind and identity', () => {
    expect(sameSketchDimensionRef(seg('open', 'o0'), seg('open', 'o0'))).toBe(true)
    expect(sameSketchDimensionRef(seg('open', 'o0'), seg('open', 'o1'))).toBe(false)
    expect(sameSketchDimensionRef(seg('open', 'o0'), vtx('open', 'o0'))).toBe(false)
    expect(sameSketchDimensionRef(vtx('open', 'o0'), vtx('open', 'o0'))).toBe(true)
    expect(sameSketchDimensionRef(vtx('open', 'o0'), vtx('loop', 'o0'))).toBe(false)
    expect(sameSketchDimensionRef(outside, { kind: 'external', ref: 'family-plane:right' })).toBe(
      true,
    )
    expect(sameSketchDimensionRef(outside, seg('open', 'o0'))).toBe(false)
  })
})

describe('radius and diameter (sketch curves)', () => {
  // An open chain: an arc (c0 → c1), a half-ellipse (c1 → c2), a straight segment (c2 → c3).
  const curved = [
    {
      id: 'curved',
      closed: false,
      vertices: [
        { id: 'c0', x: 0, y: 0, curve: { kind: 'arc', bulge: 0.5 } },
        { id: 'c1', x: 1000, y: 0, curve: { kind: 'half-ellipse' } },
        { id: 'c2', x: 2000, y: 0 },
        { id: 'c3', x: 3000, y: 0 },
      ],
    },
  ] as SketchDimensionChains
  const check = (value: unknown) => sketchDimensionErrors(value, curved)
  const radius: SketchDimension = {
    id: 'r',
    kind: 'radius',
    a: seg('curved', 'c0'),
    placementMm: 0.5,
  }

  it('accepts a radius and a diameter of an arc', () => {
    expect(check(radius)).toEqual([])
    expect(check({ ...radius, kind: 'diameter', placementMm: -Math.PI })).toEqual([])
  })

  it('rejects a radius of a straight segment, a half-ellipse, a vertex and with extra fields', () => {
    expect(check({ ...radius, a: seg('curved', 'c2') })).toEqual([
      'A radius or diameter dimension measures an arc',
    ])
    expect(check({ ...radius, a: seg('curved', 'c1') })).toEqual(['A half-ellipse has no radius'])
    expect(check({ ...radius, a: vtx('curved', 'c0') })).toEqual([
      'A radius or diameter dimension measures an arc',
    ])
    expect(check({ ...radius, b: seg('curved', 'c2') })).toEqual([
      'A radius or diameter dimension has no second reference',
    ])
    expect(check({ ...radius, anchorEnd: 'start' })).toEqual([
      'Sketch dimension anchor end does not apply',
    ])
    expect(check({ ...radius, axis: 'x' })).toEqual(['Sketch dimension axis does not apply'])
    expect(check({ ...radius, placementMm: 4 })).toEqual(['Invalid sketch dimension placement'])
  })

  it('takes a curved segment as a reference of radius and diameter only', () => {
    const message = 'A curved segment is a sketch dimension reference by its end points only'
    expect(
      check({
        id: 'l',
        kind: 'length',
        a: seg('curved', 'c0'),
        anchorEnd: 'start',
        placementMm: 0,
      }),
    ).toEqual([message])
    expect(
      check({
        id: 'g',
        kind: 'angular',
        a: seg('curved', 'c2'),
        b: seg('curved', 'c1'),
        placementMm: 100,
      }),
    ).toEqual([message])
    expect(
      check({
        id: 'n',
        kind: 'linear',
        a: seg('curved', 'c0'),
        b: vtx('curved', 'c3'),
        placementMm: 0,
      }),
    ).toEqual([message])
    // Its end points are references as any vertex.
    expect(
      check({
        id: 'v',
        kind: 'linear',
        a: vtx('curved', 'c0'),
        b: vtx('curved', 'c1'),
        axis: 'x',
        placementMm: 0,
      }),
    ).toEqual([])
  })
})

describe('family dimension fields (schema 51, DC-DIM)', () => {
  const owner = {
    parameters: [
      { id: 'len', kind: 'length' },
      { id: 'ang', kind: 'angle' },
      { id: 'on', kind: 'boolean' },
    ],
  }
  const labelled = { ...linear, label: 'len' }

  it('refuses a label, a lock or an equal group on a dimension no family owns', () => {
    for (const extra of [{ label: 'len' }, { constrained: true }, { equalGroup: 'g' }])
      expect(sketchDimensionErrors({ ...linear, ...extra }, chains)).toEqual([
        FAMILY_DIMENSION_ONLY_MESSAGE,
      ])
    expect(sketchDimensionListErrors([labelled], chains)).toEqual([FAMILY_DIMENSION_ONLY_MESSAGE])
  })

  it('takes a length label on every kind but angular, an angle label there', () => {
    expect(
      sketchDimensionListErrors([labelled, { ...length, label: 'len' }], chains, owner),
    ).toEqual([])
    expect(sketchDimensionErrors({ ...angular, label: 'ang' }, chains, new Set(), owner)).toEqual(
      [],
    )
    expect(sketchDimensionErrors({ ...angular, label: 'len' }, chains, new Set(), owner)).toEqual([
      'An angular dimension is labeled with an angle parameter',
    ])
    expect(sketchDimensionErrors({ ...linear, label: 'on' }, chains, new Set(), owner)).toEqual([
      'This dimension is labeled with a length parameter',
    ])
    expect(sketchDimensionErrors({ ...linear, label: 'gone' }, chains, new Set(), owner)).toEqual([
      'Dimension label names no parameter of the family',
    ])
  })

  it('rejects a constraint other than true and a blank equal group', () => {
    expect(
      sketchDimensionErrors(
        { ...linear, constrained: false, equalGroup: ' ' },
        chains,
        new Set(),
        owner,
      ),
    ).toEqual(['Invalid dimension constraint', 'Invalid dimension equal group'])
  })

  it('needs two dimensions of one kind in an equal group', () => {
    const pair = [
      { ...linear, equalGroup: 'g' },
      { ...linear, id: 'linear-2', b: seg('loop', 'l1'), equalGroup: 'g' },
    ]
    expect(sketchDimensionListErrors(pair, chains, owner)).toEqual([])
    expect(sketchDimensionListErrors(pair.slice(0, 1), chains, owner)).toEqual([
      'Equal group g needs at least two dimensions',
    ])
    expect(equalGroupErrors([pair[0], { ...angular, equalGroup: 'g' }])).toEqual([
      'Equal group g mixes dimension kinds',
    ])
  })

  it('drops equal groups that lost their other members', () => {
    const kept = withValidEqualGroups([
      { ...linear, equalGroup: 'alone' },
      { ...linear, id: 'a', equalGroup: 'pair' },
      { ...linear, id: 'b', equalGroup: 'pair' },
      { ...angular, equalGroup: 'mixed' },
      { ...linear, id: 'c', equalGroup: 'mixed' },
    ])
    expect(kept.map((dimension) => dimension.equalGroup)).toEqual([
      undefined,
      'pair',
      'pair',
      undefined,
      undefined,
    ])
    expect(kept[0]).not.toHaveProperty('equalGroup')
  })
})
