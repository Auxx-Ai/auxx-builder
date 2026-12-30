import { describe, expect, it } from 'vitest'
import type { PdfMeasureVertex } from './measurement'
import { regionFilledArea, regionIssues } from './region'
import {
  MERGED_HOLES_REPAIR,
  NOTCH_REPAIR,
  regionOverlapArea,
  repairRegionLoops,
  subtractRegionLoops,
} from './region-repair'

const rect = (x: number, y: number, w: number, h: number): PdfMeasureVertex[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

describe('repairRegionLoops (IL-89)', () => {
  it('returns a valid region unchanged', () => {
    const loops = [rect(0, 0, 100, 100), rect(10, 10, 20, 20)]
    const repaired = repairRegionLoops(loops)
    expect(repaired).toEqual({ status: 'valid', loops, repairs: [] })
  })

  it('merges two holes sharing an edge (adjacent elevator boxes)', () => {
    const loops = [rect(0, 0, 100, 100), rect(20, 20, 10, 10), rect(30, 20, 10, 10)]
    expect(regionIssues(loops).length).toBeGreaterThan(0)
    const repaired = repairRegionLoops(loops)
    expect(repaired.status).toBe('repaired')
    if (repaired.status !== 'repaired') return
    expect(repaired.loops).toHaveLength(2)
    expect(regionIssues(repaired.loops)).toEqual([])
    expect(regionFilledArea(repaired.loops)).toBeCloseTo(10000 - 200, 6)
    expect(repaired.repairs).toEqual([MERGED_HOLES_REPAIR(2)])
    // The merged hole is a plain rectangle: the node where the two met is dropped.
    expect(repaired.loops.map((loop) => loop.length).sort()).toEqual([4, 4])
  })

  it('merges holes sharing part of an edge and keeps other holes exactly (with arcs)', () => {
    const circle = [
      { x: 70, y: 70, bulge: 1 },
      { x: 80, y: 70, bulge: 1 },
    ]
    const loops = [rect(0, 0, 100, 100), rect(20, 20, 10, 10), rect(30, 25, 10, 10), circle]
    const repaired = repairRegionLoops(loops)
    expect(repaired.status).toBe('repaired')
    if (repaired.status !== 'repaired') return
    expect(repaired.loops).toContainEqual(circle)
    expect(repaired.loops).toContainEqual(rect(0, 0, 100, 100))
    expect(regionFilledArea(repaired.loops)).toBeCloseTo(10000 - 200 - Math.PI * 25, 6)
  })

  it('turns a hole running along the outer edge into a notch', () => {
    const loops = [rect(0, 0, 100, 100), rect(0, 40, 20, 20)]
    expect(regionIssues(loops).length).toBeGreaterThan(0)
    const repaired = repairRegionLoops(loops)
    expect(repaired.status).toBe('repaired')
    if (repaired.status !== 'repaired') return
    expect(repaired.loops).toHaveLength(1)
    expect(repaired.loops[0]).toHaveLength(8)
    expect(regionFilledArea(repaired.loops)).toBeCloseTo(10000 - 400, 6)
    expect(repaired.repairs).toEqual([NOTCH_REPAIR(1)])
  })

  it('turns a hole in a corner into a notch, independent of winding and order', () => {
    const outer = rect(0, 0, 100, 100)
    const corner = rect(80, 80, 20, 20)
    for (const loops of [
      [outer, corner],
      [[...corner].reverse(), outer],
    ]) {
      const repaired = repairRegionLoops(loops)
      expect(repaired.status).toBe('repaired')
      if (repaired.status !== 'repaired') continue
      expect(repaired.loops).toHaveLength(1)
      expect(regionFilledArea(repaired.loops)).toBeCloseTo(9600, 6)
    }
  })

  it('merges two shafts sharing an edge and touching the outline at once', () => {
    const loops = [rect(0, 0, 100, 100), rect(0, 10, 10, 10), rect(10, 10, 10, 10)]
    const repaired = repairRegionLoops(loops)
    expect(repaired.status).toBe('repaired')
    if (repaired.status !== 'repaired') return
    expect(repaired.loops).toHaveLength(1)
    expect(regionFilledArea(repaired.loops)).toBeCloseTo(10000 - 200, 6)
    expect(repaired.repairs).toEqual([MERGED_HOLES_REPAIR(2), NOTCH_REPAIR(1)])
  })

  it('still refuses a real crossing: a hole partly outside its outline', () => {
    const loops = [rect(0, 0, 100, 100), rect(90, 40, 20, 20)]
    const repaired = repairRegionLoops(loops)
    expect(repaired.status).toBe('invalid')
    if (repaired.status === 'invalid') expect(repaired.issues).toEqual(regionIssues(loops))
  })

  it('turns a hole sitting on the bottom edge into a notch', () => {
    const repaired = repairRegionLoops([rect(0, 0, 100, 100), rect(50, 0, 10, 10)])
    expect(repaired.status).toBe('repaired')
    if (repaired.status === 'repaired')
      expect(regionFilledArea(repaired.loops)).toBeCloseTo(9900, 6)
  })

  it('leaves holes meeting at one corner refused (no well-formed repair)', () => {
    const loops = [rect(0, 0, 100, 100), rect(20, 20, 10, 10), rect(30, 30, 10, 10)]
    expect(repairRegionLoops(loops).status).toBe('invalid')
  })

  it('still refuses holes that overlap each other', () => {
    const loops = [rect(0, 0, 100, 100), rect(10, 10, 20, 20), rect(20, 20, 20, 20)]
    expect(repairRegionLoops(loops).status).toBe('invalid')
  })

  it('still refuses an outline crossing itself', () => {
    const bowtie = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ]
    expect(repairRegionLoops([bowtie]).status).toBe('invalid')
  })

  it('refuses a hole that fills its outline exactly (no area left)', () => {
    expect(repairRegionLoops([rect(0, 0, 10, 10), rect(0, 0, 10, 10)]).status).toBe('invalid')
  })
})

describe('subtractRegionLoops (IL-90)', () => {
  it('cuts a region crossing the edge out as a notch', () => {
    const slab = [rect(0, 0, 100, 100)]
    const thick = [rect(80, 20, 40, 20)]
    expect(regionOverlapArea(slab, thick)).toBeCloseTo(400, 6)
    const result = subtractRegionLoops(slab, thick)
    expect(result.status).toBe('subtracted')
    if (result.status !== 'subtracted') return
    expect(regionIssues(result.loops)).toEqual([])
    expect(regionFilledArea(result.loops)).toBeCloseTo(9600, 6)
  })

  it('cuts a region inside as a hole and keeps loops clear of it exactly', () => {
    const apart = [
      { x: 300, y: 0, bulge: 1 },
      { x: 320, y: 0, bulge: 1 },
    ]
    const slab = [rect(0, 0, 100, 100), apart]
    const result = subtractRegionLoops(slab, [rect(40, 40, 10, 10)])
    expect(result.status).toBe('subtracted')
    if (result.status !== 'subtracted') return
    expect(result.loops).toContainEqual(apart)
    expect(regionFilledArea(result.loops)).toBeCloseTo(10000 - 100 + Math.PI * 100, 4)
  })

  it('leaves a region the cut only touches or misses unchanged', () => {
    const slab = [rect(0, 0, 100, 100)]
    expect(subtractRegionLoops(slab, [rect(100, 0, 50, 50)])).toEqual({ status: 'unchanged' })
    expect(subtractRegionLoops(slab, [rect(200, 0, 50, 50)])).toEqual({ status: 'unchanged' })
    expect(regionOverlapArea(slab, [rect(100, 0, 50, 50)])).toBe(0)
  })

  it('reports a region the cut covers whole as empty', () => {
    expect(subtractRegionLoops([rect(10, 10, 10, 10)], [rect(0, 0, 100, 100)])).toEqual({
      status: 'empty',
    })
  })

  it('cuts a region with a hole: the cut over the hole only removes what was filled', () => {
    const slab = [rect(0, 0, 100, 100), rect(40, 40, 20, 20)]
    const result = subtractRegionLoops(slab, [rect(30, 30, 40, 40)])
    expect(result.status).toBe('subtracted')
    if (result.status !== 'subtracted') return
    expect(regionFilledArea(result.loops)).toBeCloseTo(10000 - 1600, 6)
  })
})

describe('subtractRegionLoops cleans its result (SG-5)', () => {
  it('drops a node the cut leaves a hair off a straight edge', () => {
    // The cut's corner sits 0.05 mm below the region's top edge: the result's top edge gets a node
    // within the safe tolerance of the straight line, which goes.
    const region = [rect(0, 0, 100, 100)]
    const cut = [
      [
        { x: 50, y: 99.95 },
        { x: 120, y: 99.95 },
        { x: 120, y: 120 },
        { x: 50, y: 120 },
      ],
    ]
    const result = subtractRegionLoops(region, cut)
    expect(result.status).toBe('subtracted')
    if (result.status !== 'subtracted') return
    expect(result.loops[0]).toHaveLength(4)
  })
})
