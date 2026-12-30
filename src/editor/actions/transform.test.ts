import { describe, expect, it } from 'vitest'
import {
  applyPoint,
  compose,
  IDENTITY_TRANSFORM,
  isFiniteTransform,
  isIdentity,
  isMirror,
  isRigid,
  mappedAngle,
  mirrorAcross,
  rotationAbout,
  rotationOf,
  rotationPivot,
  scaleAbout,
  scaleOf,
  translation,
  translationOf,
} from './transform'

const close = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 9)
  expect(p.y).toBeCloseTo(y, 9)
}

describe('Transform2D', () => {
  it('translates by exact addition, keeping fractional millimeters bit-identical', () => {
    const t = translation({ x: -201.125, y: 0.1 })
    expect(applyPoint(t, { x: 0.2, y: 1798.875 })).toEqual({ x: 0.2 + -201.125, y: 1798.875 + 0.1 })
    expect(translationOf(t)).toEqual({ x: -201.125, y: 0.1 })
    expect(translationOf(rotationAbout({ x: 0, y: 0 }, 0.5))).toBeNull()
  })

  it('rotates counterclockwise about a pivot, with exact quarter turns', () => {
    const pivot = { x: 1000, y: 500 }
    expect(applyPoint(rotationAbout(pivot, Math.PI / 2), { x: 2000, y: 500 })).toEqual({
      x: 1000,
      y: 1500,
    })
    expect(applyPoint(rotationAbout(pivot, Math.PI), { x: 2000, y: 700 })).toEqual({
      x: 0,
      y: 300,
    })
    expect(applyPoint(rotationAbout(pivot, -Math.PI / 2), { x: 2000, y: 500 })).toEqual({
      x: 1000,
      y: -500,
    })
    expect(applyPoint(rotationAbout(pivot, 5 * Math.PI), pivot)).toEqual(pivot)
    close(
      applyPoint(rotationAbout(pivot, Math.PI / 6), { x: 2000, y: 500 }),
      1000 + 866.0254037844386,
      1000,
    )
    expect(rotationOf(rotationAbout(pivot, 0.75))).toBeCloseTo(0.75, 12)
    expect(isMirror(rotationAbout(pivot, 0.75))).toBe(false)
  })

  it('mirrors across a line through a point and is its own inverse', () => {
    const axis = mirrorAcross({ x: 0, y: 100 }, 0)
    expect(applyPoint(axis, { x: 30, y: 150 })).toEqual({ x: 30, y: 50 })
    expect(isMirror(axis)).toBe(true)
    const diagonal = mirrorAcross({ x: 0, y: 0 }, Math.PI / 4)
    close(applyPoint(diagonal, { x: 3, y: 1 }), 1, 3)
    expect(isIdentity(compose(diagonal, diagonal), 1e-9)).toBe(true)
  })

  it('composes first-then-second and tests identity exactly or within a tolerance', () => {
    const pivot = { x: 250, y: -75 }
    const t = compose(translation({ x: 10, y: 0 }), rotationAbout(pivot, Math.PI / 2))
    const p = { x: 40, y: 60 }
    expect(applyPoint(t, p)).toEqual(
      applyPoint(rotationAbout(pivot, Math.PI / 2), applyPoint(translation({ x: 10, y: 0 }), p)),
    )
    const there = rotationAbout(pivot, 0.3),
      back = rotationAbout(pivot, -0.3)
    expect(isIdentity(compose(there, back))).toBe(false)
    expect(isIdentity(compose(there, back), 1e-9)).toBe(true)
    expect(isIdentity(IDENTITY_TRANSFORM)).toBe(true)
    expect(isIdentity(translation({ x: 0, y: 0 }))).toBe(true)
    expect(isIdentity(translation({ x: 1e-6, y: 0 }))).toBe(false)
    expect(isFiniteTransform(translation({ x: Number.NaN, y: 0 }))).toBe(false)
  })

  it('recovers the pivot of rotations and compositions; none for translations and mirrors', () => {
    expect(rotationPivot(rotationAbout({ x: 1000, y: -250.5 }, Math.PI / 2))).toEqual({
      x: 1000,
      y: -250.5,
    })
    expect(rotationPivot(rotationAbout({ x: 30, y: 40 }, Math.PI))).toEqual({ x: 30, y: 40 })
    const composed = compose(
      rotationAbout({ x: 0, y: 0 }, Math.PI / 2),
      translation({ x: 10, y: 0 }),
    )
    const pivot = rotationPivot(composed)!
    expect(applyPoint(composed, pivot)).toEqual(pivot)
    expect(rotationPivot(translation({ x: 5, y: 5 }))).toBeNull()
    expect(rotationPivot(mirrorAcross({ x: 0, y: 0 }, 0))).toBeNull()
  })
})

describe('uniform scale', () => {
  it('scales about a pivot and reports its factor; rigid motions report none', () => {
    const t = scaleAbout({ x: 1000, y: 500 }, 2)
    expect(applyPoint(t, { x: 1500, y: 400 })).toEqual({ x: 2000, y: 300 })
    expect(applyPoint(scaleAbout({ x: 1000, y: 500 }, 0.5), { x: 0, y: 0 })).toEqual({
      x: 500,
      y: 250,
    })
    expect(scaleOf(t)).toBe(2)
    expect(scaleOf(scaleAbout({ x: -3, y: 7 }, 0.25))).toBe(0.25)
    for (const rigid of [
      IDENTITY_TRANSFORM,
      scaleAbout({ x: 5, y: 5 }, 1),
      translation({ x: 5, y: 5 }),
      rotationAbout({ x: 0, y: 0 }, 0.3),
      rotationAbout({ x: 0, y: 0 }, Math.PI),
      mirrorAcross({ x: 0, y: 0 }, 0),
    ]) {
      expect(scaleOf(rigid)).toBeNull()
      expect(isRigid(rigid)).toBe(true)
    }
    expect(isRigid(t)).toBe(false)
    expect(isRigid(scaleAbout({ x: 0, y: 0 }, 0.999))).toBe(false)
    expect(
      isRigid(compose(rotationAbout({ x: 9, y: 1 }, 0.3), rotationAbout({ x: 2, y: 5 }, 1.1))),
    ).toBe(true)
  })

  it('keeps the pivot, and a coordinate level with it, exactly', () => {
    // Plain `k·x + tx` misses these by a rounding step: 10 · 0.1 + (0.1 − 10 · 0.1) is not 0.1.
    for (const [pivot, factor] of [
      [{ x: 0.1, y: 0.7 }, 10],
      [{ x: 1234.5678, y: -0.3 }, 3.3],
      [{ x: 1e7 + 0.1, y: 2 / 3 }, 0.37],
    ] as const) {
      const t = scaleAbout(pivot, factor)
      expect(applyPoint(t, pivot)).toEqual(pivot)
      expect(applyPoint(t, { x: pivot.x + 812.3, y: pivot.y }).y).toBe(pivot.y)
      expect(applyPoint(t, { x: pivot.x, y: pivot.y - 55.5 }).x).toBe(pivot.x)
    }
  })

  it('applies a transform derived from a scale by its terms, never by the stale pivot', () => {
    const t = scaleAbout({ x: 100, y: 200 }, 2)
    // The linear part alone (annotations carried by their item).
    expect(applyPoint({ ...t, tx: 0, ty: 0 }, { x: 10, y: 20 })).toEqual({ x: 20, y: 40 })
    const moved = compose(t, translation({ x: 5, y: 0 }))
    expect(moved.about).toBeUndefined()
    expect(applyPoint(moved, { x: 100, y: 200 })).toEqual({ x: 105, y: 200 })
    // A hand-built scale without the hint goes through the terms as before.
    expect(applyPoint({ a: 2, b: 0, c: 0, d: 2, tx: -100, ty: -200 }, { x: 150, y: 200 })).toEqual({
      x: 200,
      y: 200,
    })
  })

  it('is no rotation, no mirror and no identity, and keeps every direction', () => {
    const t = scaleAbout({ x: 1000, y: 500 }, 2.5)
    expect(rotationPivot(t)).toBeNull()
    expect(rotationPivot(scaleAbout({ x: 1000, y: 500 }, 0.2))).toBeNull()
    expect(rotationOf(t)).toBe(0)
    expect(isMirror(t)).toBe(false)
    expect(translationOf(t)).toBeNull()
    expect(isIdentity(t)).toBe(false)
    expect(isIdentity(t, 1e-9)).toBe(false)
    expect(isFiniteTransform(t)).toBe(true)
    expect(mappedAngle(t, Math.PI / 2)).toBe(Math.PI / 2)
    expect(mappedAngle(t, 0.4)).toBeCloseTo(0.4, 12)
    expect(mappedAngle(t, -2.2)).toBeCloseTo(-2.2, 12)
  })
})
