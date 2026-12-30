/** Folds of a varying area (Test case 4), the prompt's model. */
import { describe, expect, it } from 'vitest'
import type { PdfFoldLine, PdfMeasureVertex } from '../model/measurement'
import {
  foldNeededField,
  foldProblem,
  foldPromptOf,
  foldsAfterOutlineEdit,
  varyingAtPlace,
} from './varying-folds'

const FT = 304.8
const point = (x: number, y: number, depth?: number): PdfMeasureVertex => ({
  x: x * FT,
  y: y * FT,
  ...(depth === undefined ? {} : { varying: { depth: depth * FT } }),
})
const corner = [point(0, 0, 16), point(10, 0, 8), point(10, 10, 3.5), point(0, 10, 3.5)]
const varying = { loops: [corner], varyingFieldIds: ['depth'] }
const line = (a: PdfMeasureVertex, b: PdfMeasureVertex): PdfFoldLine => ({
  a: { x: a.x, y: a.y },
  b: { x: b.x, y: b.y },
})

describe('the fold prompt', () => {
  it('case 4: offers each diagonal with its volume, 8.4167′ and 7.0833′, and picks neither', () => {
    const prompt = foldPromptOf(varying, 1)!
    expect(prompt.fieldId).toBe('depth')
    expect(prompt.choices.map((choice) => choice.label)).toEqual(['Fold A', 'Fold B'])
    const [a, b] = prompt.choices
    expect(a.fold).toEqual(line(corner[0], corner[2]))
    expect(b.fold).toEqual(line(corner[1], corner[3]))
    expect(a.volumeMm3! / (100 * FT ** 3)).toBeCloseTo(8.4167, 3)
    expect(b.volumeMm3! / (100 * FT ** 3)).toBeCloseTo(7.0833, 3)
    expect(a.fromMm / FT).toBeCloseTo(16)
    expect(a.toMm / FT).toBeCloseTo(3.5)
    // Volumes are real: the page's ratio scales the plan area, not the depths.
    expect(foldPromptOf(varying, 2)!.choices[0].volumeMm3! / a.volumeMm3!).toBeCloseTo(4)
  })

  it('stays open until a fold is set, and asks nothing of points on one plane', () => {
    expect(foldNeededField(varying)).toBe('depth')
    expect(foldNeededField({ ...varying, folds: [line(corner[0], corner[2])] })).toBeNull()
    expect(foldPromptOf({ ...varying, folds: [line(corner[0], corner[2])] }, 1)).toBeNull()
    const band = [point(0, 0, 16), point(17, 0, 8), point(17, 1, 8), point(0, 1, 16)]
    expect(foldPromptOf({ loops: [band], varyingFieldIds: ['depth'] }, 1)).toBeNull()
    // Too few values to ask: it is incomplete (VF29), not a fold question.
    const three = [point(0, 0, 16), point(10, 0, 8), point(10, 10), point(0, 10)]
    expect(foldPromptOf({ loops: [three], varyingFieldIds: ['depth'] }, 1)).toBeNull()
  })

  it('has no scale: the choices stay, without volumes', () => {
    const prompt = foldPromptOf(varying, null)!
    expect(prompt.choices.map((choice) => choice.volumeMm3)).toEqual([null, null])
  })

  it('past four points offers Draw fold only', () => {
    const five = [...corner, point(-3, 5, 12)]
    const prompt = foldPromptOf({ loops: [five], varyingFieldIds: ['depth'] }, 1)!
    expect(prompt.pointCount).toBe(5)
    expect(prompt.choices).toEqual([])
  })

  it('leaves out a diagonal that lies outside a concave outline', () => {
    const dart = [point(0, 0, 16), point(10, 0, 8), point(2, 2, 3.5), point(0, 10, 3.5)]
    const prompt = foldPromptOf({ loops: [dart], varyingFieldIds: ['depth'] }, 1)!
    expect(prompt.choices.map((choice) => choice.label)).toEqual(['Fold A'])
  })
})

describe('what a fold may be', () => {
  const loops = [corner]
  it('runs between two points of the outline, inside the area', () => {
    expect(foldProblem(loops, line(corner[0], corner[2]))).toBeNull()
    expect(foldProblem(loops, line(corner[0], point(5, 5)))).toMatch(/two points/)
    // An edge of the outline is no fold.
    expect(foldProblem(loops, line(corner[0], corner[1]))).toMatch(/inside/)
  })
  it('does not repeat or cross another', () => {
    const first = line(corner[0], corner[2])
    expect(foldProblem(loops, first, [first])).toMatch(/already/)
    expect(foldProblem(loops, line(corner[1], corner[3]), [first])).toMatch(/cross/)
  })
  it('stays out of a hole', () => {
    const hole = [point(4, 4), point(6, 4), point(6, 6), point(4, 6)]
    expect(foldProblem([corner, hole], line(corner[0], corner[2]))).toMatch(/inside/)
  })
})

describe('folds and outline edits', () => {
  const fold = line(corner[0], corner[2])
  it('follow a moved point', () => {
    const moved = corner.map((vertex, index) =>
      index === 2 ? { ...vertex, x: vertex.x + 100, y: vertex.y + 50 } : vertex,
    )
    expect(foldsAfterOutlineEdit([corner], [moved], [fold])).toEqual([line(moved[0], moved[2])])
  })
  it('stay when a point is added elsewhere', () => {
    const more = [corner[0], point(5, 0), ...corner.slice(1)]
    expect(foldsAfterOutlineEdit([corner], [more], [fold])).toEqual([fold])
  })
  it('are dropped when their point goes', () => {
    const fewer = corner.filter((_, index) => index !== 2)
    expect(foldsAfterOutlineEdit([corner], [fewer], [fold])).toEqual([])
  })
  it('are dropped when the moved outline no longer holds them', () => {
    // The far corner pulled in past the diagonal: the fold would leave the area.
    const dart = corner.map((vertex, index) =>
      index === 1
        ? { ...vertex, x: 2 * FT, y: 2 * FT }
        : index === 3
          ? { ...vertex, x: 3 * FT, y: 3 * FT }
          : vertex,
    )
    expect(foldsAfterOutlineEdit([corner], [dart], [fold])).toEqual([])
  })
})

describe('a point on an edge', () => {
  it('reads the surface there, so the surface does not change', () => {
    expect(varyingAtPlace([corner], point(5, 0))).toEqual({ depth: 12 * FT })
    expect(varyingAtPlace([corner], corner[1])).toEqual({ depth: 8 * FT })
    expect(varyingAtPlace([corner], point(5, 5))).toBeUndefined()
  })
})
