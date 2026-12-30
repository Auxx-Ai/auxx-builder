import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../../config/editor-policy'
import {
  classifySegments,
  lineIntersection,
  locatePointInPolygon,
  orientation,
  pointInPolygon,
  projectPointOnSegment,
  signedArea,
} from './segments'

const p = (x: number, y: number) => ({ x, y })

describe('segment primitives', () => {
  it('orientation with tolerance', () => {
    expect(orientation(p(0, 0), p(100, 0), p(50, 1))).toBe(1)
    expect(orientation(p(0, 0), p(100, 0), p(50, -1))).toBe(-1)
    expect(orientation(p(0, 0), p(100, 0), p(50, TOL / 2))).toBe(0)
    expect(orientation(p(0, 0), p(0, 0), p(50, 5))).toBe(0)
  })

  it('projection and distance', () => {
    expect(projectPointOnSegment(p(50, 10), p(0, 0), p(100, 0))).toEqual({
      point: p(50, 0),
      t: 0.5,
      lineT: 0.5,
      distance: 10,
    })
    expect(projectPointOnSegment(p(150, 0), p(0, 0), p(100, 0))).toMatchObject({
      t: 1,
      lineT: 1.5,
      distance: 50,
    })
  })

  it('infinite line intersection', () => {
    expect(lineIntersection(p(0, 0), p(10, 0), p(20, -5), p(20, 5))).toEqual({
      point: p(20, 0),
      t: 2,
      u: 0.5,
    })
    expect(lineIntersection(p(0, 0), p(10, 0), p(0, 1), p(10, 1))).toBeNull()
  })

  it('classifies segment relations', () => {
    expect(classifySegments(p(0, 0), p(10, 10), p(0, 10), p(10, 0))).toEqual({
      kind: 'crossing',
      point: p(5, 5),
    })
    expect(classifySegments(p(0, 0), p(10, 0), p(5, 0), p(5, 10)).kind).toBe('touching')
    expect(classifySegments(p(0, 0), p(10, 0), p(10, 0), p(20, 5)).kind).toBe('touching')
    expect(classifySegments(p(0, 0), p(10, 0), p(10, 0), p(20, 0))).toEqual({
      kind: 'touching',
      points: [p(10, 0)],
    })
    expect(classifySegments(p(0, 0), p(10, 0), p(5, 0), p(20, 0))).toEqual({
      kind: 'overlap',
      points: [p(5, 0), p(10, 0)],
    })
    expect(classifySegments(p(0, 0), p(10, 0), p(11, 0), p(20, 0)).kind).toBe('disjoint')
    expect(classifySegments(p(0, 0), p(10, 0), p(0, 1), p(10, 1)).kind).toBe('disjoint')
    expect(classifySegments(p(0, 0), p(10, 0), p(5, TOL / 2), p(5, 10)).kind).toBe('touching')
    expect(classifySegments(p(0, 0), p(10, 0), p(5, 2 * TOL), p(5, 10)).kind).toBe('disjoint')
  })

  it('area and point in polygon', () => {
    const square = [p(0, 0), p(10, 0), p(10, 10), p(0, 10)]
    expect(signedArea(square)).toBe(100)
    expect(signedArea([...square].reverse())).toBe(-100)
    expect(pointInPolygon(p(5, 5), square)).toBe(true)
    expect(pointInPolygon(p(15, 5), square)).toBe(false)
    expect(locatePointInPolygon(p(10, 5), square)).toBe('boundary')
    expect(locatePointInPolygon(p(5, 5), square)).toBe('inside')
  })
})
