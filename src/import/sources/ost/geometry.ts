/**
 * OST `Position` text to paper geometry.
 *
 * OST saves positions as ASCII numbers separated by `;` in **real-world inches** on the page as
 * OST shows it (origin top-left, y down). With `s = ScaleFactor1 / ScaleFactor2` (paper inches per
 * real inch) the paper point is `(X·s, Y·s)` inches in the same frame, which is the package's.
 *
 * - Linear: `x1;y1;x2;y2;0`, one segment per row; the odd trailing field (0 in every row seen,
 *   likely a curve flag) is dropped. More pairs are read as one polyline.
 * - Area: `x;y;…`, one implicitly closed loop.
 * - Count: `x;y`, one point.
 * - Text box: `x;y;w;h;0`; dimension: `x1;y1;x2;y2;0`.
 *
 * A row whose position is missing or does not parse (the sample's 42 damaged tail rows) gives null.
 */
import type { PkgConditionKind, PkgGeometry, PkgPoint } from '../../takeoff-package'

/** The numbers of a position, or null when there is none or a field is not a number. */
export function parsePosition(text: string | null): number[] | null {
  if (text === null) return null
  const fields = text
    .trim()
    .split(';')
    .map((field) => field.trim())
  if (fields.length === 1 && fields[0] === '') return null
  const numbers = fields.map(Number)
  return fields.every((field) => field !== '') && numbers.every(Number.isFinite) ? numbers : null
}

const pairs = (numbers: readonly number[], s: number): PkgPoint[] => {
  const points: PkgPoint[] = []
  for (let i = 0; i + 1 < numbers.length; i += 2)
    points.push([(numbers[i] as number) * s, (numbers[i + 1] as number) * s])
  return points
}

export interface OstGeometryReading {
  geometry: PkgGeometry | null
  /** The trailing flag of a linear when it is not 0 (a curve OST drew, read as straight). */
  curveFlag?: number
}

/** A takeoff row's geometry in paper inches, or null when its position is damaged. */
export function ostGeometry(
  kind: PkgConditionKind,
  numbers: readonly number[] | null,
  s: number,
  rotation: number,
  count: number,
): OstGeometryReading {
  if (!numbers) return { geometry: null }
  switch (kind) {
    case 'linear': {
      const odd = numbers.length % 2 === 1
      const flag = odd ? (numbers.at(-1) as number) : 0
      const points = pairs(odd ? numbers.slice(0, -1) : numbers, s)
      if (points.length < 2) return { geometry: null }
      return { geometry: { kind: 'polyline', points }, ...(flag ? { curveFlag: flag } : {}) }
    }
    case 'area': {
      const loop = pairs(numbers, s)
      if (numbers.length % 2 || loop.length < 3) return { geometry: null }
      return { geometry: { kind: 'polygon', loops: [loop] } }
    }
    case 'count': {
      const [at] = pairs(numbers, s)
      if (!at) return { geometry: null }
      return { geometry: { kind: 'point', at, rotation, count: count > 1 ? count : 1 } }
    }
  }
}

/** A text box `x;y;w;h;…` in paper inches. */
export function ostBox(
  numbers: readonly number[] | null,
  s: number,
): { x: number; y: number; width: number; height: number } | null {
  if (!numbers || numbers.length < 4) return null
  const [x, y, width, height] = numbers.map((n) => n * s) as [number, number, number, number]
  return { x, y, width, height }
}

/** A dimension `x1;y1;x2;y2;…` in paper inches. */
export function ostSegment(
  numbers: readonly number[] | null,
  s: number,
): { from: PkgPoint; to: PkgPoint } | null {
  if (!numbers || numbers.length < 4) return null
  const [from, to] = pairs(numbers.slice(0, 4), s) as [PkgPoint, PkgPoint]
  return { from, to }
}

const FRACTION_DENOMINATORS = [2, 4, 8, 16, 32, 64] as const

/** Paper inches as a fraction where one fits (0.0625 → 1/16", 1.5 → 1 1/2"). */
function inchText(value: number): string | null {
  const whole = Math.floor(value + 1e-9)
  const rest = value - whole
  if (Math.abs(rest) < 1e-9) return `${whole}"`
  for (const d of FRACTION_DENOMINATORS) {
    const n = Math.round(rest * d)
    if (Math.abs(rest * d - n) < 1e-6) return whole ? `${whole} ${n}/${d}"` : `${n}/${d}"`
  }
  return null
}

/** Real inches as feet and inches where whole (192 → 16'-0"). */
const realText = (value: number): string | null => {
  if (Math.abs(value - Math.round(value)) > 1e-6) return null
  const inches = Math.round(value)
  return `${Math.floor(inches / 12)}'-${inches % 12}"`
}

/**
 * The calibration of `ScaleFactor1` paper inches = `ScaleFactor2` real inches, or null when either
 * is missing or not positive: real inches per paper inch and the scale as written
 * (`1/16" = 1'-0"`, `1" = 20'-0"`; `1:192` when the pair does not read as inches and feet).
 */
export function ostCalibration(
  paper: number | null,
  real: number | null,
): { realPerPaper: number; scaleText: string } | null {
  if (!(paper && real && paper > 0 && real > 0)) return null
  const realPerPaper = real / paper
  const left = inchText(paper)
  const right = realText(real)
  const scaleText = left && right ? `${left} = ${right}` : `1:${Number(realPerPaper.toFixed(4))}`
  return { realPerPaper, scaleText }
}
