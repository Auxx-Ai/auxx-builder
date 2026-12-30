import { describe, expect, it } from 'vitest'
import { BufferGeometry, Float32BufferAttribute } from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { setSegmentLineDistances } from './segment-line-distances'

function values(geometry: BufferGeometry, name: string): number[] {
  const attribute = geometry.getAttribute(name)
  return Array.from({ length: attribute.count }, (_, i) => attribute.getX(i))
}

describe('explicit segment dash distances', () => {
  it('matches a closed strip including its closing edge, then restarts another polyline', () => {
    const strip = new Line2(new LineGeometry().setPositions([0, 0, 0, 3, 0, 0, 3, 4, 0, 0, 0, 0]))
    strip.computeLineDistances()
    const segments = new LineSegmentsGeometry().setPositions([
      0, 0, 0, 3, 0, 0, 3, 0, 0, 3, 4, 0, 3, 4, 0, 0, 0, 0, 20, 0, 0, 22, 0, 0,
    ])
    setSegmentLineDistances(segments, [0, 3, 3, 7, 7, 12, 0, 2])
    expect(values(segments, 'instanceDistanceStart').slice(0, 3)).toEqual(
      values(strip.geometry, 'instanceDistanceStart'),
    )
    expect(values(segments, 'instanceDistanceEnd').slice(0, 3)).toEqual(
      values(strip.geometry, 'instanceDistanceEnd'),
    )
    expect(values(segments, 'instanceDistanceStart')[3]).toBe(0)
    expect(values(segments, 'instanceDistanceEnd')[3]).toBe(2)
    expect(segments.getAttribute('instanceDistanceStart').count).toBe(4)
    strip.geometry.dispose()
    strip.material.dispose()
    segments.dispose()
  })

  it('uses the same source distances for native dashed hairlines', () => {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([0, 0, 0, 3, 0, 0, 3, 0, 0, 3, 4, 0, 20, 0, 0, 22, 0, 0], 3),
    )
    setSegmentLineDistances(geometry, [0, 3, 3, 7, 0, 2])
    expect(values(geometry, 'lineDistance')).toEqual([0, 3, 3, 7, 0, 2])
    geometry.dispose()
  })

  it('accepts empty geometry and zero-length segments', () => {
    const geometry = new LineSegmentsGeometry().setPositions([])
    setSegmentLineDistances(geometry, [])
    expect(values(geometry, 'instanceDistanceStart')).toEqual([])
    geometry.setPositions([0, 0, 0, 0, 0, 0])
    setSegmentLineDistances(geometry, [0, 0])
    expect(values(geometry, 'instanceDistanceEnd')).toEqual([0])
    geometry.dispose()
  })

  it('rejects missing endpoint distances and invalid within-segment ranges', () => {
    const geometry = new LineSegmentsGeometry().setPositions([0, 0, 0, 3, 0, 0])
    for (const distances of [[0], [0, 3, 3, 7], [-1, 3], [3, 2], [0, NaN], [0, Infinity]]) {
      expect(() => setSegmentLineDistances(geometry, distances)).toThrow(RangeError)
    }
    geometry.dispose()
  })
})
