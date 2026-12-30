import { describe, expect, it } from 'vitest'
import { dimensionLineSnap, type DimensionLineSnapQuery } from './dimension-line-snap'

const query = (over: Partial<DimensionLineSnapQuery>): DimensionLineSnapQuery => ({
  offset: 0,
  span: [0, 1000],
  tolerance: 50,
  rowSpacing: 700,
  candidates: [],
  ...over,
})

describe('dimensionLineSnap', () => {
  it('snaps onto a parallel line within the tolerance, along its infinite line', () => {
    const snap = dimensionLineSnap(
      query({ offset: 520, candidates: [{ offset: 500, span: [5000, 6000] }] }),
    )
    expect(snap?.kind).toBe('line')
    expect(snap?.offset).toBe(500)
    expect(snap?.guideSpan).toEqual([0, 6000])
  })

  it('offers a row on either side only when the spans overlap', () => {
    const near = { offset: 500, span: [500, 1500] as const }
    expect(dimensionLineSnap(query({ offset: 1190, candidates: [near] }))).toMatchObject({
      kind: 'row',
      offset: 1200,
    })
    expect(dimensionLineSnap(query({ offset: -190, candidates: [near] }))?.offset).toBe(-200)
    const far = { offset: 500, span: [5000, 6000] as const }
    expect(dimensionLineSnap(query({ offset: 1190, candidates: [far] }))).toBeNull()
    const noSpan = { offset: 500, span: null }
    expect(dimensionLineSnap(query({ offset: 1190, candidates: [noSpan] }))).toBeNull()
  })

  it('takes the nearest candidate, and the same line over a row on a tie', () => {
    const snap = dimensionLineSnap(
      query({
        offset: 1000,
        candidates: [
          { offset: 300, span: [0, 1000], id: 'row-source' },
          { offset: 1000, span: [0, 1000], id: 'line' },
        ],
      }),
    )
    expect(snap).toMatchObject({ kind: 'line', candidate: { id: 'line' } })
    const nearer = dimensionLineSnap(
      query({
        offset: 1000,
        candidates: [
          { offset: 1030, span: null },
          { offset: 1010, span: null },
        ],
      }),
    )
    expect(nearer?.offset).toBe(1010)
  })

  it('gives nothing outside the tolerance and no rows without a spacing', () => {
    expect(
      dimensionLineSnap(query({ offset: 0, candidates: [{ offset: 51, span: null }] })),
    ).toBeNull()
    expect(
      dimensionLineSnap(
        query({ offset: 700, rowSpacing: 0, candidates: [{ offset: 0, span: [0, 1000] }] }),
      ),
    ).toBeNull()
  })
})
