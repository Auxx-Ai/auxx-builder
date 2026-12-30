import { describe, expect, it } from 'vitest'
import { shapeHash } from '../drawing/edge-classes'
import { DrawnPage } from '../drawing/test-fixtures'
import { doorTagHit, poseAt, runCentredAt } from './tag-fixtures'
import {
  groupNearMisses,
  groupSheets,
  mergeSimilarGroups,
  nearMissSignature,
  representativeOf,
  templateFromGroup,
  type VisualNearMiss,
} from './variants'

const miss = (
  x: number,
  hash: string | null,
  coverage = 0.8,
  extraInk: { x: number; y: number } | null = null,
  page = 0,
  score = 0.6,
): VisualNearMiss => ({
  hit: doorTagHit(poseAt(x, 100), { pageIndex: page, score, band: 'review' }),
  hash,
  coverage,
  extraInk,
})

describe('near-misses as Similar, not the same groups (P9)', () => {
  it('signs a free shape by its hash, else by coverage and extra-ink place', () => {
    expect(nearMissSignature({ hash: '8:abc', coverage: 0.7, extraInk: null })).toBe('hash:8:abc')
    expect(nearMissSignature({ hash: null, coverage: 0.81, extraInk: { x: 1.2, y: -0.2 } })).toBe(
      'cover:16:1,0',
    )
    // Within a step: one signature; -0 is 0.
    expect(nearMissSignature({ hash: null, coverage: 0.79, extraInk: { x: 0.8, y: 0.1 } })).toBe(
      'cover:16:1,0',
    )
    expect(nearMissSignature({ hash: null, coverage: 0.6, extraInk: null })).toBe('cover:12:-')
  })

  it('groups a page by signature, largest first, and merges pages', () => {
    const page0 = groupNearMisses([
      miss(10, 'a'),
      miss(20, null, 0.8, { x: 1, y: 1 }),
      miss(30, 'a'),
      miss(40, null, 0.81, { x: 1.1, y: 0.9 }),
      miss(50, null, 0.81, { x: 1.1, y: 0.9 }),
      miss(60, 'b'),
    ])
    expect(page0.map((g) => [g.signature, g.hits.length])).toEqual([
      ['cover:16:1,1', 3],
      ['hash:a', 2],
      ['hash:b', 1],
    ])
    expect(page0[1].id).toBe('similar:hash:a')
    const page1 = groupNearMisses([miss(10, 'b', 0.8, null, 1), miss(20, 'b', 0.8, null, 1)])
    const merged = mergeSimilarGroups([page0, page1])
    expect(merged.map((g) => [g.signature, g.hits.length])).toEqual([
      ['cover:16:1,1', 3],
      ['hash:b', 3],
      ['hash:a', 2],
    ])
    // The page's own groups are not changed.
    expect(page0[2].hits).toHaveLength(1)
    expect(groupSheets(merged[1])).toEqual([
      { documentId: 'doc', pageIndex: 0, count: 1 },
      { documentId: 'doc', pageIndex: 1, count: 2 },
    ])
  })

  it('starts Search these too from the best member on the sheet with most of the group', () => {
    const [group] = mergeSimilarGroups([
      groupNearMisses([miss(10, 'b', 0.8, null, 0, 0.7)]),
      groupNearMisses([miss(10, 'b', 0.8, null, 1, 0.5), miss(20, 'b', 0.8, null, 1, 0.65)]),
    ])
    expect(representativeOf(group)).toMatchObject({ pageIndex: 1, score: 0.65 })
    expect(representativeOf({ hits: [] })).toBeNull()
  })

  it('makes a template from the representative, its own shape and tag', () => {
    // A 6 mm square with a GFCI stroke at (200, 100), and its tag "G1".
    const square: [number, number][] = [
      [197, 97],
      [203, 97],
      [203, 103],
      [197, 103],
    ]
    const page = new DrawnPage().line(square, {}, true).segment(199, 99, 201, 101)
    const linework = page.linework()
    const runs = [
      runCentredAt('G1', { x: 201, y: 102 }, 1),
      runCentredAt('FAR', { x: 250, y: 100 }),
    ]
    const group = { hits: [doorTagHit(poseAt(200, 100), { score: 0.7 })] }
    const template = templateFromGroup(group, { documentId: 'doc', pageIndex: 0, linework, runs })
    expect(template).not.toBeNull()
    expect(template?.segments).toHaveLength(5 * 4)
    expect(template?.hash).toBe(shapeHash(linework, [0, 1, 2, 3, 4]))
    expect(template?.tag?.literal).toBe('G1')
    expect(template?.source.pageIndex).toBe(0)
    expect(template?.radiusMm).toBeCloseTo(Math.hypot(3, 3), 1)
    // The representative is on another page: nothing to make here.
    expect(templateFromGroup(group, { documentId: 'doc', pageIndex: 3, linework, runs })).toBeNull()
  })
})
