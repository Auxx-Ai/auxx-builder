/**
 * Bluebeam Revu hatch fills on import. Revu saves a hatched closed markup with `/PatternName` (the
 * hatch's name in Revu's list), `/PatternColor` (the line color), `/PatternScale` (absent at 1) and
 * `/Pattern`, a colored tiling pattern (`/PatternType 1 /PaintType 1`) whose cell is painted with
 * `/IC` and stroked with the pattern color, its `/Matrix` the scale turned by the page's `/Rotate`
 * or the markup's `/Rotation`, its origin at the page origin. The appearance stream fills the
 * outline with it.
 *
 * A hatch whose name has a known equivalent among the drafting patterns maps to `fillPattern`, so
 * the markup is drawn by us and editable; any other hatch maps to nothing and keeps its imported
 * appearance (`splitExtraKeys`), as before FP-4. The cell geometry of each mapped name was read
 * from the owner's files (the cell's line spacing and direction at scale 1); see the findings for
 * which names were seen and which are equivalents by meaning only.
 */
import type { PdfRawAnnotation, PdfRawValue } from '../../integrations/pdf/annotations'
import type { DraftingFillPattern } from '../../model/fill-patterns'
import { normalizeDegrees } from '../../units/angle'
import { roundDecimals } from '../../units/numbers'
import { MM_PER_POINT } from '../../units/paper'
import { PDF_FILL_PATTERN_LIMITS, type PdfFillPattern } from '../model/markup'

/** Bluebeam's hatch keys: modeled by `fillPattern` when the hatch maps. */
export const BLUEBEAM_HATCH_KEYS: readonly string[] = Object.freeze([
  'Pattern',
  'PatternName',
  'PatternScale',
  'PatternColor',
])

/**
 * One Bluebeam hatch name's drafting equivalent at `/PatternScale` 1 with an unturned pattern
 * matrix: the pattern, its spacing in points (a line family's perpendicular spacing; a motif's
 * spacing unit, the motif tile being several units) and its angle in degrees counterclockwise
 * from +X (a line family's direction; a motif's turn).
 */
interface BluebeamHatchEquivalent {
  pattern: DraftingFillPattern
  spacingPt: number
  angleDeg: number
}

/**
 * The known equivalents, by `/PatternName` in lower case. Line hatches are geometric matches read
 * from their cells: Diagonal Up and Down one diagonal per 18 pt cell (18/√2 pt apart), Hatch
 * Diagonal four per 18 pt cell (4.5/√2 pt apart), Vertical two per 18 pt cell (9 pt apart).
 * Concrete and Conc2 (36 pt cells of aggregate triangles and dots) match the 4-unit concrete motif
 * at 9 pt a unit. EARTH (36 pt cells of three horizontal and three vertical strokes in a
 * checkerboard) is an equivalent by meaning: the earth motif, turned 45° so its strokes run along
 * the axes as Revu's do, at a unit giving the same density of stroke groups.
 *
 * TODO(owner): Revu's other built-in names (Horizontal, Cross, Diagonal Cross and the rest) are not
 * in the samples; add them here once a file shows their cells. GRAVEL and GOST_WOOD have no
 * drafting equivalent and keep their appearance.
 */
const BLUEBEAM_HATCHES: Readonly<Record<string, BluebeamHatchEquivalent>> = Object.freeze({
  'diagonal up': { pattern: 'diagonal', spacingPt: 18 / Math.SQRT2, angleDeg: 45 },
  'diagonal down': { pattern: 'diagonal', spacingPt: 18 / Math.SQRT2, angleDeg: 135 },
  'hatch diagonal': { pattern: 'diagonal', spacingPt: 4.5 / Math.SQRT2, angleDeg: 45 },
  vertical: { pattern: 'vertical', spacingPt: 9, angleDeg: 90 },
  concrete: { pattern: 'concrete', spacingPt: 9, angleDeg: 0 },
  conc2: { pattern: 'concrete', spacingPt: 9, angleDeg: 0 },
  earth: { pattern: 'earth', spacingPt: 18 / Math.sqrt(8), angleDeg: 45 },
})

const LINE_PATTERNS: readonly DraftingFillPattern[] = ['diagonal', 'horizontal', 'vertical']

/** A 2×2 matrix's turn in degrees, scale, or null when mirrored, skewed or degenerate. */
function similarity(m: readonly number[] | null): { turnDeg: number; scale: number } | null {
  if (!m) return { turnDeg: 0, scale: 1 }
  const [a, b, c, d] = m
  if (![a, b, c, d].every(Number.isFinite)) return null
  const det = a * d - b * c
  const sx = Math.hypot(a, b)
  const sy = Math.hypot(c, d)
  if (!(det > 0) || !(sx > 0)) return null
  const tolerance = 1e-3 * Math.max(sx, sy)
  // A similarity is [s cos θ, s sin θ, −s sin θ, s cos θ].
  if (Math.abs(a - d) > tolerance || Math.abs(b + c) > tolerance) return null
  return { turnDeg: (Math.atan2(b, a) * 180) / Math.PI, scale: sx }
}

const numbersOf = (value: PdfRawValue | undefined): number[] | null =>
  Array.isArray(value) && value.every((v) => typeof v === 'number') ? (value as number[]) : null

/** A PDF color array (gray, RGB or CMYK, 0 to 1) as `#rrggbb`, or null. */
function hexOf(components: readonly number[] | null): string | null {
  if (!components) return null
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  let rgb: number[]
  if (components.length === 1) rgb = [components[0], components[0], components[0]]
  else if (components.length === 3) rgb = [...components]
  else if (components.length === 4) {
    const [c, m, y, k] = components.map(clamp)
    rgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
  } else return null
  return `#${rgb
    .map((v) =>
      Math.round(clamp(v) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

const normalized = (deg: number, period: number) => {
  const rounded = roundDecimals(normalizeDegrees(deg, period), 6)
  return rounded >= period ? 0 : rounded
}

/**
 * The drafting fill pattern of a Bluebeam hatch, or null when the annotation has none, its name
 * has no known equivalent, or its pattern matrix is mirrored or skewed (those keep their imported
 * appearance). `userUnit` is the page's `/UserUnit`. Angles are in page millimetres (PDF user space,
 * Y up): the pattern matrix's turn plus the appearance form's (Revu turns both by a markup's
 * `/Rotation`, so the two cancel there, and the pattern matrix alone by the page's `/Rotate`).
 */
export function bluebeamHatchOf(raw: PdfRawAnnotation, userUnit = 1): PdfFillPattern | null {
  const name = raw.bluebeam.patternName?.trim().toLowerCase()
  if (!name) return null
  const equivalent = BLUEBEAM_HATCHES[name]
  if (!equivalent) return null
  const stream = raw.bluebeam.keys.Pattern
  const streamDict =
    stream !== null && typeof stream === 'object' && 'stream' in stream ? stream.stream : null
  const matrixValue = numbersOf(streamDict?.Matrix)
  let pattern = similarity(matrixValue)
  if (!pattern) return null
  if (!matrixValue) {
    // No matrix to read: `/PatternScale` (Revu writes the matrix as that scale, seen in every file).
    const scale = raw.bluebeam.keys.PatternScale
    pattern = { turnDeg: 0, scale: typeof scale === 'number' && scale > 0 ? scale : 1 }
  }
  const form = similarity(raw.appearance?.matrix ?? null)
  if (!form) return null
  const spacingMm = equivalent.spacingPt * pattern.scale * MM_PER_POINT * userUnit
  if (!(spacingMm > 0) || spacingMm > PDF_FILL_PATTERN_LIMITS.maxSpacingMm) return null
  const turn = pattern.turnDeg + form.turnDeg
  let kind = equivalent.pattern
  let angleDeg: number
  if (LINE_PATTERNS.includes(kind)) {
    // One line family: its direction modulo 180°, axis-aligned ones as their named patterns.
    angleDeg = normalized(equivalent.angleDeg + turn, 180)
    const axis = (target: number) => Math.abs(angleDeg - target) < 1e-3
    if (axis(0) || axis(180)) kind = 'horizontal'
    else if (axis(90)) kind = 'vertical'
    else kind = 'diagonal'
    if (kind !== 'diagonal') angleDeg = 0
  } else angleDeg = normalized(equivalent.angleDeg + turn, 360)
  return {
    pattern: kind,
    color: hexOf(numbersOf(raw.bluebeam.keys.PatternColor)) ?? raw.strokeColor ?? '#000000',
    spacingMm: Math.round(spacingMm * 1e4) / 1e4,
    angleDeg,
    units: 'paper',
  }
}
