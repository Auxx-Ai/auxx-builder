/**
 * The automatic revision alignment on generated geometry: identity, grid and title-block fits under
 * offsets, scale and rotation (with outliers), the Compare verifier, and the order in which
 * candidates are tried and verified.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'
import {
  type AlignmentDiff,
  alignmentCandidates,
  alignRevision,
  gridCandidate,
  identityCandidate,
  type RevisionPageGeometry,
  robustSimilarity,
  sheetFrameOf,
  titleBlockCandidate,
  verifyAlignment,
} from './align'

const W = 914.4
const H = 609.6
const page = (extra: Partial<RevisionPageGeometry> = {}): RevisionPageGeometry => ({
  widthMm: W,
  heightMm: H,
  rotation: 0,
  ...extra,
})

const letters = ['A', 'B', 'C', 'D', 'E']
/** A plan view's grid: lettered lines at x = 100 + 80 i, numbered at y = 100 + 60 j. */
const crossings = (map: (p: Point2) => Point2 = (p) => p) =>
  letters.flatMap((letter, i) =>
    [1, 2, 3, 4].map((n, j) => ({
      grids: [letter, String(n)] as [string, string],
      point: map({ x: 100 + 80 * i, y: 100 + 60 * j }),
    })),
  )

const TITLE = [
  'SHEET NUMBER',
  'SHEET TITLE',
  'PROJECT NUMBER',
  'Acme BUILDERS',
  '100 N. 1ST STREET',
  'DRAWN BY',
  'CHECKED BY',
]
const titleTexts = (map: (p: Point2) => Point2 = (p) => p, date = '09/01/2026') => [
  ...TITLE.map((text, i) => ({ text, at: map({ x: 800 + (i % 2) * 40, y: 40 + i * 20 }) })),
  { text: date, at: map({ x: 820, y: 30 }) },
]

const expectTransform = (actual: PdfSimilarityTransform, expected: PdfSimilarityTransform) => {
  expect(actual.scale).toBeCloseTo(expected.scale, 6)
  const turn = ((actual.rotationDeg - expected.rotationDeg + 540) % 360) - 180
  expect(Math.abs(turn)).toBeLessThan(1e-6)
  expect(actual.translateMm.x).toBeCloseTo(expected.translateMm.x, 4)
  expect(actual.translateMm.y).toBeCloseTo(expected.translateMm.y, 4)
}

const OFFSET: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 12, y: -7 } }
const SCALED: PdfSimilarityTransform = { scale: 0.5, rotationDeg: 0, translateMm: { x: 30, y: 20 } }
const TURNED: PdfSimilarityTransform = { scale: 1, rotationDeg: 90, translateMm: { x: 600, y: 5 } }
const COMBINED: PdfSimilarityTransform = {
  scale: 1.25,
  rotationDeg: 3,
  translateMm: { x: -40, y: 18 },
}

describe('identity', () => {
  it('takes the same box and rotation, within 0.5 mm', () => {
    expect(identityCandidate(page(), page({ widthMm: W + 0.4 }))?.method).toBe('identity')
    expect(identityCandidate(page(), page({ widthMm: W + 0.6 }))).toBeNull()
    expect(identityCandidate(page(), page({ rotation: 90 }))).toBeNull()
  })

  it('is left out when the matched points say the drawing moved', () => {
    const older = page({ gridViews: [{ crossings: crossings() }] })
    const newer = page({
      gridViews: [{ crossings: crossings((p) => applySimilarity(OFFSET, p)) }],
    })
    expect(alignmentCandidates(older, newer).map((c) => c.method)).toEqual(['grid'])
    const same = alignmentCandidates(older, page({ gridViews: [{ crossings: crossings() }] }))
    expect(same.map((c) => c.method)).toEqual(['identity', 'grid'])
  })
})

describe('grid fit', () => {
  for (const [name, transform] of [
    ['an offset', OFFSET],
    ['a scale', SCALED],
    ['a quarter turn', TURNED],
    ['scale, turn and offset together', COMBINED],
  ] as const)
    it(`finds ${name}`, () => {
      const older = page({ gridViews: [{ crossings: crossings() }] })
      const newer = page({
        gridViews: [{ crossings: crossings((p) => applySimilarity(transform, p)) }],
      })
      const candidate = gridCandidate(older, newer)!
      expectTransform(candidate.transform, transform)
      expect(candidate.residualMm).toBeLessThan(1e-6)
      expect(candidate.points).toHaveLength(20)
      expect(candidate.detail).toBe('20 crossings')
    })

  it('ignores a crossing misread on one revision, and matches names folded', () => {
    const newerCrossings = crossings((p) => applySimilarity(OFFSET, p)).map((c, i) =>
      i === 3
        ? { ...c, point: { x: c.point.x + 50, y: c.point.y } }
        : { ...c, grids: [c.grids[1], ` ${c.grids[0].toLowerCase()} `] as [string, string] },
    )
    const candidate = gridCandidate(
      page({ gridViews: [{ crossings: crossings() }] }),
      page({ gridViews: [{ crossings: newerCrossings }] }),
    )!
    expectTransform(candidate.transform, OFFSET)
    expect(candidate.points).toHaveLength(19)
  })

  it('needs two crossings named on both', () => {
    const one = [crossings()[0]]
    expect(
      gridCandidate(
        page({ gridViews: [{ crossings: one }] }),
        page({ gridViews: [{ crossings: one }] }),
      ),
    ).toBeNull()
  })
})

describe('title-block fit', () => {
  it('matches unique title-block texts under offset, scale and turn; a changed date is ignored', () => {
    for (const transform of [OFFSET, SCALED, COMBINED]) {
      const older = page({ texts: titleTexts() })
      const newer = page({
        texts: titleTexts((p) => applySimilarity(transform, p), '11/04/2026'),
      })
      const candidate = titleBlockCandidate(older, newer)!
      expect(candidate.method).toBe('title-block')
      expectTransform(candidate.transform, transform)
      expect(candidate.points).toHaveLength(TITLE.length)
    }
  })

  it('ignores repeated texts and an outlier with the same text', () => {
    const older = page({
      texts: [
        ...titleTexts(),
        { text: 'NOTE', at: { x: 1, y: 1 } },
        { text: 'NOTE', at: { x: 2, y: 2 } },
      ],
    })
    const moved = titleTexts((p) => applySimilarity(OFFSET, p))
    moved[0] = { ...moved[0], at: { x: 10, y: 500 } }
    const candidate = titleBlockCandidate(older, page({ texts: moved }))!
    expectTransform(candidate.transform, OFFSET)
    // Six labels and the unchanged date agree; the moved label does not.
    expect(candidate.points).toHaveLength(TITLE.length)
  })

  it('keeps to the title block when known, and falls back to the frame', () => {
    const older = page({ frameMm: { minX: 10, minY: 10, maxX: W - 10, maxY: H - 10 } })
    const newer = page({
      frameMm: { minX: 22, minY: 3, maxX: W + 2, maxY: H - 17 },
    })
    const candidate = titleBlockCandidate(older, newer)!
    expectTransform(candidate.transform, OFFSET)
    expect(candidate.detail).toBe('the frame')
    // Texts outside the given title block are not read.
    const outside = page({
      texts: titleTexts(),
      titleBlockMm: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    })
    expect(titleBlockCandidate(outside, outside)).toBeNull()
  })

  it('reads the frame from border lines on all four sides only', () => {
    const lines = [
      { a: { x: 10, y: 10 }, b: { x: W - 10, y: 10 } },
      { a: { x: 10, y: H - 10 }, b: { x: W - 10, y: H - 10 } },
      { a: { x: 10, y: 10 }, b: { x: 10, y: H - 10 } },
      { a: { x: W - 10, y: 10 }, b: { x: W - 10, y: H - 10 } },
    ]
    expect(sheetFrameOf(W, H, lines)).toEqual({ minX: 10, minY: 10, maxX: W - 10, maxY: H - 10 })
    expect(sheetFrameOf(W, H, lines.slice(0, 3))).toBeNull()
  })
})

describe('robustSimilarity', () => {
  it('refuses too few agreeing pairs and a scale out of range', () => {
    const pairs = [0, 1, 2].map((i) => ({ older: { x: i * 50, y: 0 }, newer: { x: i * 50, y: 0 } }))
    expect(robustSimilarity(pairs, 4)).toBeNull()
    const doubled = pairs.map((pair) => ({ ...pair, newer: { x: pair.older.x * 3, y: 0 } }))
    expect(robustSimilarity(doubled, 2)).toBeNull()
  })
})

const diff = (overrides: Partial<AlignmentDiff> = {}): AlignmentDiff => ({
  regions: [],
  pxPerMm: 2,
  newerSizeMm: { widthMm: W, heightMm: H },
  olderInkPx: 100_000,
  newerInkPx: 100_000,
  ...overrides,
})
const region = (share: number, px: number) => ({
  newerMm: { minX: 0, minY: 0, maxX: W * Math.sqrt(share), maxY: H * Math.sqrt(share) },
  addedPx: px / 2,
  removedPx: px / 2,
})

describe('verifyAlignment', () => {
  it('passes a few local changes as good', () => {
    const check = verifyAlignment(diff({ regions: [region(0.02, 5_000), region(0.01, 3_000)] }))
    expect(check).toMatchObject({ pass: true, good: true, reason: null })
    expect(check.changedShare).toBeCloseTo(0.04)
  })

  it('passes more change as not good', () => {
    const check = verifyAlignment(diff({ regions: [region(0.45, 50_000)] }))
    expect(check).toMatchObject({ pass: true, good: false })
  })

  it('fails far too much changed ink', () => {
    const check = verifyAlignment(diff({ regions: [region(0.3, 150_000)] }))
    expect(check.pass).toBe(false)
    expect(check.reason).toBe('75% of the ink changed')
  })

  it('fails one region covering most of the page', () => {
    const check = verifyAlignment(diff({ regions: [region(0.8, 10_000)] }))
    expect(check.pass).toBe(false)
    expect(check.reason).toBe('one change covers 80% of the page')
  })

  it('assumes the ink without counts', () => {
    const pagePx = W * H * 4
    expect(
      verifyAlignment(
        diff({
          olderInkPx: undefined,
          newerInkPx: undefined,
          regions: [region(0.1, pagePx * 0.07)],
        }),
      ).pass,
    ).toBe(false)
  })
})

describe('alignRevision', () => {
  const older = page({ gridViews: [{ crossings: crossings() }], texts: titleTexts() })
  const misaligned = diff({ regions: [region(0.95, 190_000)] })
  const aligned = diff({ regions: [region(0.02, 4_000)] })

  it('takes the first candidate Compare passes: the grid after a failed identity', async () => {
    // Same box; the grid moved 0.4 mm (within the inlier tolerance) so identity is tried first.
    const small: PdfSimilarityTransform = {
      scale: 1,
      rotationDeg: 0,
      translateMm: { x: 0.4, y: 0 },
    }
    const newer = page({
      gridViews: [{ crossings: crossings((p) => applySimilarity(small, p)) }],
      texts: titleTexts((p) => applySimilarity(small, p)),
    })
    const seen: PdfSimilarityTransform[] = []
    const outcome = await alignRevision(older, newer, async (transform) => {
      seen.push(transform)
      return transform.translateMm.x === 0 ? misaligned : aligned
    })
    expect(seen).toHaveLength(2)
    expect(outcome.alignment).toMatchObject({ method: 'grid', confidence: 'auto-good' })
    expectTransform(outcome.alignment.transform, small)
    expect(outcome.alignment.points).toHaveLength(16)
    expect(outcome.tried.map((attempt) => attempt.check.pass)).toEqual([false, true])
  })

  it('is auto-poor when Compare passes with much change', async () => {
    const newer = page({ gridViews: [{ crossings: crossings((p) => applySimilarity(OFFSET, p)) }] })
    const outcome = await alignRevision(older, newer, async () =>
      diff({ regions: [region(0.45, 50_000)] }),
    )
    expect(outcome.alignment.confidence).toBe('auto-poor')
  })

  it('fails when no candidate checks out, keeping the first candidate for the record', async () => {
    const newer = page({
      gridViews: [{ crossings: crossings((p) => applySimilarity(OFFSET, p)) }],
      texts: titleTexts((p) => applySimilarity(OFFSET, p)),
    })
    const outcome = await alignRevision(older, newer, async () => misaligned)
    expect(outcome.alignment).toMatchObject({ method: 'grid', confidence: 'failed' })
    expect(outcome.chosen).toBeNull()
    expect(outcome.tried.map((attempt) => attempt.candidate.method)).toEqual([
      'grid',
      'title-block',
    ])
    expect(outcome.failure).toContain('No alignment checked out')
  })

  it('fails with nothing to align by', async () => {
    const outcome = await alignRevision(page(), page({ widthMm: 600 }), async () => aligned)
    expect(outcome.alignment).toMatchObject({ method: 'identity', confidence: 'failed' })
    expect(outcome.tried).toEqual([])
  })
})
