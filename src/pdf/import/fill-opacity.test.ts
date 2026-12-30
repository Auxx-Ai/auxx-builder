/**
 * `/CA` and `/FillOpacity` on import, on the keys real Bluebeam files write: `/CA` the line's,
 * `/FillOpacity` the fill's, absent the fill equal to `/CA`. Synthetic.
 */
import { describe, expect, it } from 'vitest'
import { splitExtraKeys } from './extra'
import { mapAnnotation } from './markups'
import { styleOf } from './style'
import { imperialMeasure, rawAnnotation } from './test-fixtures'

describe('a markup’s opacities from the file', () => {
  const style = (opacity: number, fillOpacity: number | null) =>
    styleOf(rawAnnotation({ opacity, fillOpacity, interiorColor: '#00ff00' }), 'rectangle')

  it('reads the line from /CA and the fill from /FillOpacity', () => {
    expect(style(0.8, 0.4)).toMatchObject({ opacity: 0.8, fillOpacity: 0.4 })
    expect(style(0.7, 1)).toMatchObject({ opacity: 0.7, fillOpacity: 1 })
  })

  it('reads the fill from /CA without /FillOpacity', () => {
    expect(style(0.6, null)).toMatchObject({ opacity: 0.6, fillOpacity: 0.6 })
    expect(style(1, null)).toMatchObject({ opacity: 1, fillOpacity: 1 })
  })

  it('clamps a value out of range', () => {
    expect(style(1, 3).fillOpacity).toBe(1)
    expect(style(1, -1).fillOpacity).toBe(0)
  })

  it('reads an area measurement the same way', () => {
    const measure = imperialMeasure(96, '1/8 in = 1 ft')
    const result = mapAnnotation(
      rawAnnotation({
        subtype: 'Polygon',
        intent: 'PolygonDimension',
        interiorColor: '#00ff00',
        opacity: 0.8,
        fillOpacity: 0.4,
        vertices: [
          { x: 10, y: 10 },
          { x: 30, y: 10 },
          { x: 30, y: 30 },
        ],
        measure,
      }),
    )
    expect(result).toMatchObject({
      mapped: { kind: 'measure-area', style: { opacity: 0.8, fillOpacity: 0.4 } },
    })
  })
})

describe('/FillOpacity is never kept', () => {
  for (const kind of ['rectangle', 'polygon', 'line', 'measure-area', 'link'] as const)
    it(`models it on a ${kind}`, () => {
      const raw = rawAnnotation({ keys: ['FillOpacity'] } as never)
      raw.serialized.FillOpacity = '0.4'
      expect(splitExtraKeys(raw, kind, { customColumns: false }).extra).not.toContain('FillOpacity')
    })
})
