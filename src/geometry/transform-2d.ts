import type { Point2 } from './vec2'

/**
 * A 2D affine transform in plan or sketch-plane millimeters (physical XY in Floor/Ceiling plans,
 * the view plane in Sections): `x' = a·x + c·y + tx`, `y' = b·x + d·y + ty`. Angles are radians,
 * counterclockwise positive from +X. Built here are the rigid motions (translation, rotation about
 * a pivot, mirror across a line) and their compositions, for which `a·d − b·c` is ±1, and one
 * similarity, the uniform scale about a pivot (`scaleAbout`), for which it is `k²`. Readers that
 * assume a rigid motion ask `isRigid` or `scaleOf` first.
 */
export interface Transform2D {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly tx: number
  readonly ty: number
  /**
   * Set by `scaleAbout` only: the pivot the six terms were built from, so `applyPoint` can scale
   * exactly about it. A hint, never a seventh term: `applyPoint` uses it only while the six terms
   * are still the ones `scaleAbout` wrote for it, so a transform derived by spreading (the linear
   * part alone) or by `compose` (which drops it) is applied by its terms.
   */
  readonly about?: Point2
}

export const IDENTITY_TRANSFORM: Transform2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }

export function translation(delta: Point2): Transform2D {
  return { a: 1, b: 0, c: 0, d: 1, tx: delta.x, ty: delta.y }
}

/** Exact cosine/sine for whole quarter turns, so 90° rotations keep integer coordinates exact. */
function rotationTerms(radians: number): { cos: number; sin: number } {
  const quarter = radians / (Math.PI / 2)
  const turns = Math.round(quarter)
  if (Number.isFinite(radians) && Math.abs(quarter - turns) < 1e-12) {
    const index = ((turns % 4) + 4) % 4
    return { cos: [1, 0, -1, 0][index], sin: [0, 1, 0, -1][index] }
  }
  return { cos: Math.cos(radians), sin: Math.sin(radians) }
}

/** Counterclockwise rotation by `radians` about `pivot`. */
export function rotationAbout(pivot: Point2, radians: number): Transform2D {
  const { cos, sin } = rotationTerms(radians)
  return {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    tx: pivot.x - cos * pivot.x + sin * pivot.y,
    ty: pivot.y - sin * pivot.x - cos * pivot.y,
  }
}

/** Reflection across the line through `point` with direction angle `radians`. */
export function mirrorAcross(point: Point2, radians: number): Transform2D {
  const { cos, sin } = rotationTerms(2 * radians)
  return {
    a: cos,
    b: sin,
    c: sin,
    d: -cos,
    tx: point.x - cos * point.x - sin * point.y,
    ty: point.y - sin * point.x + cos * point.y,
  }
}

/**
 * Uniform scale by `factor` about `pivot` (Scale, `RE`): the one transform built here that is not a
 * rigid motion. `factor` must be finite and positive.
 */
export function scaleAbout(pivot: Point2, factor: number): Transform2D {
  return {
    a: factor,
    b: 0,
    c: 0,
    d: factor,
    tx: pivot.x - factor * pivot.x,
    ty: pivot.y - factor * pivot.y,
    about: { x: pivot.x, y: pivot.y },
  }
}

/**
 * The factor when `t` is a uniform scale as `scaleAbout` builds it (linear part `k·I`, `k` positive
 * and not 1), else null. Rigid motions, the identity included, give null.
 */
export function scaleOf(t: Transform2D): number | null {
  return t.b === 0 && t.c === 0 && t.a === t.d && t.a > 0 && t.a !== 1 ? t.a : null
}

/**
 * True for the rigid motions (translations, rotations, reflections and their compositions): the
 * linear part keeps lengths, `|a·d − b·c|` is 1 within the rounding of a composed rotation. False
 * for a scale.
 */
export function isRigid(t: Transform2D): boolean {
  return Math.abs(Math.abs(t.a * t.d - t.b * t.c) - 1) <= 1e-9
}

/** The pivot of a `scaleAbout` transform whose six terms are still the ones built from it. */
function scalePivot(t: Transform2D): Point2 | null {
  const pivot = t.about
  if (!pivot || scaleOf(t) === null) return null
  return t.tx === pivot.x - t.a * pivot.x && t.ty === pivot.y - t.a * pivot.y ? pivot : null
}

/** `first`, then `second`: `compose(f, s)` maps p to `s(f(p))`. */
export function compose(first: Transform2D, second: Transform2D): Transform2D {
  return {
    a: second.a * first.a + second.c * first.b,
    b: second.b * first.a + second.d * first.b,
    c: second.a * first.c + second.c * first.d,
    d: second.b * first.c + second.d * first.d,
    tx: second.a * first.tx + second.c * first.ty + second.tx,
    ty: second.b * first.tx + second.d * first.ty + second.ty,
  }
}

/** The inverse of a rigid motion or any other invertible transform. Exact for pure translations. */
export function inverse(t: Transform2D): Transform2D {
  const det = t.a * t.d - t.b * t.c
  const a = t.d / det,
    b = -t.b / det,
    c = -t.c / det,
    d = t.a / det
  return { a, b, c, d, tx: -(a * t.tx + c * t.ty), ty: -(b * t.tx + d * t.ty) }
}

/** The displacement when `t` is an exact pure translation, else null. */
export function translationOf(t: Transform2D): Point2 | null {
  return t.a === 1 && t.b === 0 && t.c === 0 && t.d === 1 ? { x: t.tx, y: t.ty } : null
}

/**
 * Pure translations add the displacement directly (`x + tx`), so batch translation keeps the exact
 * float results of the per-kind translate functions it replaces. A scale built by `scaleAbout` is
 * applied as `pivot + k·(p − pivot)`, so the pivot maps to itself exactly and a point level with it
 * on one axis keeps that coordinate exactly.
 */
export function applyPoint(t: Transform2D, p: Point2): Point2 {
  if (translationOf(t)) return { x: p.x + t.tx, y: p.y + t.ty }
  const pivot = scalePivot(t)
  if (pivot) return { x: pivot.x + t.a * (p.x - pivot.x), y: pivot.y + t.a * (p.y - pivot.y) }
  return { x: t.a * p.x + t.c * p.y + t.tx, y: t.b * p.x + t.d * p.y + t.ty }
}

/**
 * The fixed point of a proper rotation (the pivot `rotationAbout` was built with, also for compositions
 * of rotations and translations), or null for pure translations, reflections and every transform
 * that is not rigid (a scale has a fixed point too, but it is no rotation pivot). Solves
 * (I − R)·p = t; exact for quarter turns about integer or half-integer pivots.
 */
export function rotationPivot(t: Transform2D): Point2 | null {
  if (translationOf(t) || isMirror(t) || !isRigid(t)) return null
  const determinant = (1 - t.a) * (1 - t.d) - t.b * t.c
  if (determinant === 0) return null
  const pivot = {
    x: ((1 - t.d) * t.tx + t.c * t.ty) / determinant,
    y: ((1 - t.a) * t.ty + t.b * t.tx) / determinant,
  }
  return Number.isFinite(pivot.x) && Number.isFinite(pivot.y) ? pivot : null
}

/** True for reflections (orientation-reversing transforms); false for a scale (a positive factor). */
export const isMirror = (t: Transform2D): boolean => t.a * t.d - t.b * t.c < 0

/**
 * Rotation angle of the linear part in radians, (−π, π]; for mirrors, of the reflected frame. 0 for
 * a uniform scale, which turns nothing.
 */
export const rotationOf = (t: Transform2D): number => Math.atan2(t.b, t.a)

/**
 * The direction angle `radians` (counterclockwise from +X) after the linear part of `t`: the atan2
 * of the mapped unit direction, in (−π, π]. Correct for every rigid motion, reflections included
 * (where "old angle plus `rotationOf`" is wrong), and for a uniform scale, which keeps every
 * direction; quarter-turn directions use exact terms, so a reflection across an axis-parallel or
 * 45° line keeps quarter-turn angles exact.
 */
export function mappedAngle(t: Transform2D, radians: number): number {
  const { cos, sin } = rotationTerms(radians)
  return Math.atan2(t.b * cos + t.d * sin, t.a * cos + t.c * sin)
}

/**
 * Exact identity by default (a scale by a factor other than 1 is never one). With `toleranceMm`,
 * the offset may differ by that much and the linear terms by 1e-12 (rounding left by composing a
 * rotation with its inverse).
 */
export function isIdentity(t: Transform2D, toleranceMm = 0): boolean {
  const unit = toleranceMm > 0 ? 1e-12 : 0
  return (
    Math.abs(t.a - 1) <= unit &&
    Math.abs(t.b) <= unit &&
    Math.abs(t.c) <= unit &&
    Math.abs(t.d - 1) <= unit &&
    Math.abs(t.tx) <= toleranceMm &&
    Math.abs(t.ty) <= toleranceMm
  )
}

export const isFiniteTransform = (t: Transform2D): boolean =>
  [t.a, t.b, t.c, t.d, t.tx, t.ty].every(Number.isFinite)
