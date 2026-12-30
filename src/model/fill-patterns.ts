/**
 * The drafting fill patterns shared by the builder and the PDF app: the pattern vocabulary, each
 * pattern's description (line families, dots or a motif) and the renderer-neutral geometry of a
 * pattern over a box, anchored at the coordinate origin so that two shapes hatched in one frame
 * join without a seam (H5). Record-free and three.js-free: the builder's scene, its print model,
 * the PDF app's markup drawing, its tile workers and export all read it. Spacing is paper mm (the
 * builder draws it × the view's scale, the PDF on the page); angles are radians counterclockwise
 * from +X once described.
 */
import { ANNOTATION_SIZING } from '../config/editor-policy'
import type { Point2 } from '../geometry/vec2'
import { degToRad } from '../units/angle'
import { PAPER_MM_PER_CSS_PX } from '../units/paper'
import { patternMotif, type PatternMotif } from './pattern-motifs'

export const REGION_FILL_PATTERNS = [
  'none',
  'solid',
  'diagonal',
  'cross-hatch',
  'horizontal',
  'vertical',
  'grid',
  'dots',
  'concrete',
  'brick',
  'block',
  'wood',
  'tiles',
  // Schema 90: the Earth starter's pattern.
  'earth',
] as const
export type RegionFillPattern = (typeof REGION_FILL_PATTERNS)[number]

/** The patterns that draw lines, dots or a motif: every pattern but `none` and `solid`. */
export const DRAFTING_FILL_PATTERNS = REGION_FILL_PATTERNS.filter(
  (pattern): pattern is Exclude<RegionFillPattern, 'none' | 'solid'> =>
    pattern !== 'none' && pattern !== 'solid',
)
export type DraftingFillPattern = Exclude<RegionFillPattern, 'none' | 'solid'>

export const isDraftingFillPattern = (value: unknown): value is DraftingFillPattern =>
  (DRAFTING_FILL_PATTERNS as readonly unknown[]).includes(value)

/** The names of the patterns in pickers and Inspectors. */
export const REGION_FILL_PATTERN_NAMES: Readonly<Record<RegionFillPattern, string>> = Object.freeze(
  {
    none: 'None',
    solid: 'Solid',
    diagonal: 'Diagonal hatch',
    'cross-hatch': 'Cross-hatch',
    horizontal: 'Horizontal lines',
    vertical: 'Vertical lines',
    grid: 'Grid',
    dots: 'Dots',
    concrete: 'Concrete aggregate',
    brick: 'Brick running bond',
    block: 'Concrete block',
    wood: 'Wood grain',
    tiles: 'Square tiles',
    earth: 'Earth',
  },
)

/**
 * Hatch description with its spacing in paper mm (drawn at spacing × the view's scale, or as a
 * tint when too dense). Line angles are radians, counterclockwise from +X.
 */
export type RegionPatternParams =
  | { kind: 'none' }
  | { kind: 'solid' }
  | { kind: 'lines'; anglesRad: number[]; spacingMm: number }
  | { kind: 'dots'; spacingMm: number }
  | { kind: 'motif'; motif: PatternMotif; spacingMm: number; angleRad: number }
  /**
   * A fill pattern record's line families (`model/patterns.ts` `FillPatternFamily`), already in
   * paper mm and turned by the layer's angle (`fillPatternRecordParams`).
   */
  | { kind: 'families'; families: import('./patterns').FillPatternFamily[] }

/**
 * The description of `pattern` at `spacingMm` turned by `angleDeg`. 'none' draws no pattern;
 * 'solid' paints the pattern color over the whole shape. The angle sets the line direction of
 * 'diagonal' (and the first family of 'cross-hatch') and turns the motifs; axis-named patterns
 * and dots stay axis-aligned.
 */
export function fillPatternParams(
  pattern: RegionFillPattern,
  spacingMm: number,
  angleDeg: number,
): RegionPatternParams {
  const angle = degToRad(angleDeg)
  switch (pattern) {
    case 'concrete':
    case 'brick':
    case 'block':
    case 'wood':
    case 'tiles':
    case 'earth':
      return { kind: 'motif', motif: patternMotif(pattern), spacingMm, angleRad: angle }
    case 'solid':
      return { kind: 'solid' }
    case 'diagonal':
      return { kind: 'lines', anglesRad: [angle], spacingMm }
    case 'cross-hatch':
      return { kind: 'lines', anglesRad: [angle, angle + Math.PI / 2], spacingMm }
    case 'horizontal':
      return { kind: 'lines', anglesRad: [0], spacingMm }
    case 'vertical':
      return { kind: 'lines', anglesRad: [Math.PI / 2], spacingMm }
    case 'grid':
      return { kind: 'lines', anglesRad: [0, Math.PI / 2], spacingMm }
    case 'dots':
      return { kind: 'dots', spacingMm }
    default:
      return { kind: 'none' }
  }
}

/** Adjustable constants of pattern geometry. Presentation only: none changes saved data. */
export const FILL_PATTERN_GEOMETRY = Object.freeze({
  /** More pattern elements than this over one shape draw (and print) as a flat tint. */
  maxElements: 20000,
  /** A dot's radius never exceeds this fraction of the spacing. */
  dotRadiusFraction: 0.2,
  /** …nor this, CSS px at 100 % (about the screen's dot). */
  dotRadiusMaxPx: 1.9,
})

/** A dot's radius at `spacingMm`, in the same units: about the screen's dot, never crowded. */
export const fillPatternDotRadius = (spacingMm: number): number =>
  Math.min(
    FILL_PATTERN_GEOMETRY.dotRadiusFraction * spacingMm,
    FILL_PATTERN_GEOMETRY.dotRadiusMaxPx * PAPER_MM_PER_CSS_PX,
  )

export interface FillPatternBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * What a pattern draws over a box (`fillPatternElements`): nothing, a solid paint, a tint of the
 * pattern color (too many elements) or its lines and dot centers. Lines run across the whole box
 * (a line family) or are the motif's strokes of every tile touching it; the caller clips them.
 */
export type FillPatternElements =
  | { kind: 'none' }
  | { kind: 'solid' }
  | { kind: 'tint'; coverage: number }
  | { kind: 'elements'; lines: [Point2, Point2][]; dots: Point2[] }

/**
 * The elements of `params` over `box`, in the box's frame, anchored at its origin (a `families`
 * pattern's lines and dashes clipped to the box, `familyElements`): line `k` of a
 * family lies `k × spacing` from the origin along its normal, motif tile `(i, j)` at
 * `(i × w, j × h) × spacing` turned by the angle, dot `(i, j)` at `(i, j) × spacing`. So shapes
 * hatched in one frame share their lines (no seam where they meet). More than `maxElements` give a
 * tint at `ANNOTATION_SIZING.patternTintOpacity`, as a pattern too dense on screen.
 */
export function fillPatternElements(
  params: RegionPatternParams,
  box: FillPatternBox,
  maxElements: number = FILL_PATTERN_GEOMETRY.maxElements,
): FillPatternElements {
  if (params.kind === 'none') return { kind: 'none' }
  if (params.kind === 'solid') return { kind: 'solid' }
  const tint: FillPatternElements = { kind: 'tint', coverage: ANNOTATION_SIZING.patternTintOpacity }
  if (params.kind === 'families') return familyElements(params.families, box, maxElements) ?? tint
  const s = params.spacingMm
  if (!(s > 0)) return tint
  const { minX, minY, maxX, maxY } = box
  const lines: [Point2, Point2][] = []
  if (params.kind === 'dots') {
    const i0 = Math.ceil(minX / s),
      i1 = Math.floor(maxX / s),
      j0 = Math.ceil(minY / s),
      j1 = Math.floor(maxY / s)
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > maxElements) return tint
    const dots: Point2[] = []
    for (let i = i0; i <= i1; i += 1)
      for (let j = j0; j <= j1; j += 1) dots.push({ x: i * s, y: j * s })
    return { kind: 'elements', lines, dots }
  }
  if (params.kind === 'motif') {
    const c = Math.cos(params.angleRad),
      sn = Math.sin(params.angleRad)
    const toLocal = (p: Point2) => ({ x: (c * p.x + sn * p.y) / s, y: (-sn * p.x + c * p.y) / s })
    const toFrame = (x: number, y: number) => ({ x: s * (c * x - sn * y), y: s * (sn * x + c * y) })
    const corners = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ].map(toLocal)
    const [w, h] = params.motif.tile
    const i0 = Math.floor(Math.min(...corners.map((p) => p.x)) / w) - 1,
      i1 = Math.ceil(Math.max(...corners.map((p) => p.x)) / w) + 1,
      j0 = Math.floor(Math.min(...corners.map((p) => p.y)) / h) - 1,
      j1 = Math.ceil(Math.max(...corners.map((p) => p.y)) / h) + 1
    if ((i1 - i0 + 1) * (j1 - j0 + 1) * params.motif.lines.length > maxElements) return tint
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++)
        for (const [x1, y1, x2, y2] of params.motif.lines)
          lines.push([toFrame(i * w + x1, j * h + y1), toFrame(i * w + x2, j * h + y2)])
    return { kind: 'elements', lines, dots: [] }
  }
  const corners = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ]
  for (const angle of params.anglesRad) {
    const d = { x: Math.cos(angle), y: Math.sin(angle) },
      n = { x: -Math.sin(angle), y: Math.cos(angle) }
    const us = corners.map((p) => p.x * n.x + p.y * n.y),
      ts = corners.map((p) => p.x * d.x + p.y * d.y)
    const k0 = Math.ceil(Math.min(...us) / s),
      k1 = Math.floor(Math.max(...us) / s)
    const t0 = Math.min(...ts),
      t1 = Math.max(...ts)
    if (lines.length + (k1 - k0 + 1) > maxElements) return tint
    for (let k = k0; k <= k1; k += 1) {
      const u = k * s
      lines.push([
        { x: n.x * u + d.x * t0, y: n.y * u + d.y * t0 },
        { x: n.x * u + d.x * t1, y: n.y * u + d.y * t1 },
      ])
    }
  }
  return { kind: 'elements', lines, dots: [] }
}

/** The parameter interval `[t0, t1]` of the line `p + t·d` inside `box`, or null when it misses. */
function clipLine(p: Point2, d: Point2, box: FillPatternBox): [number, number] | null {
  let t0 = -Infinity,
    t1 = Infinity
  for (const [origin, dir, min, max] of [
    [p.x, d.x, box.minX, box.maxX],
    [p.y, d.y, box.minY, box.maxY],
  ] as const) {
    if (Math.abs(dir) < 1e-12) {
      if (origin < min || origin > max) return null
      continue
    }
    const a = (min - origin) / dir,
      b = (max - origin) / dir
    t0 = Math.max(t0, Math.min(a, b))
    t1 = Math.min(t1, Math.max(a, b))
  }
  return t0 <= t1 ? [t0, t1] : null
}

/**
 * The lines, dashes and dots of fill pattern families (`model/patterns.ts` `FillPatternFamily`, the
 * `.pat` layout) over `box`, clipped to it, anchored at the coordinate origin: line `k` of a family
 * passes through `origin + k × (shift · d + offset · n)` and its dash sequence starts there, so two
 * boxes in one frame share their lines and dashes. Null (a tint) above `maxElements` elements or
 * for a family that cannot be drawn (a zero offset).
 */
function familyElements(
  families: readonly import('./patterns').FillPatternFamily[],
  box: FillPatternBox,
  maxElements: number,
): FillPatternElements | null {
  const lines: [Point2, Point2][] = []
  const dots: Point2[] = []
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ]
  for (const family of families) {
    const { offsetMm: offset, shiftMm: shift, originMm: o } = family
    if (!(Math.abs(offset) > 0) || !Number.isFinite(offset)) return null
    const d = { x: Math.cos(family.angleRad), y: Math.sin(family.angleRad) },
      n = { x: -d.y, y: d.x }
    const us = corners.map((p) => ((p.x - o.x) * n.x + (p.y - o.y) * n.y) / offset)
    const k0 = Math.ceil(Math.min(...us)),
      k1 = Math.floor(Math.max(...us))
    const dashes = family.dashesMm.map(Math.abs)
    const period = dashes.reduce((sum, v) => sum + v, 0)
    const dashed = dashes.length >= 2 && period > 0
    for (let k = k0; k <= k1; k++) {
      const base = {
        x: o.x + k * (shift * d.x + offset * n.x),
        y: o.y + k * (shift * d.y + offset * n.y),
      }
      const at = (t: number): Point2 => ({ x: base.x + d.x * t, y: base.y + d.y * t })
      const span = clipLine(base, d, box)
      if (!span) continue
      const [t0, t1] = span
      if (!dashed) {
        if (lines.length + dots.length >= maxElements) return null
        lines.push([at(t0), at(t1)])
        continue
      }
      const repeats = Math.ceil((t1 - t0) / period) + 1
      if (lines.length + dots.length + (repeats * dashes.length) / 2 > maxElements) return null
      for (let m = Math.floor(t0 / period); m * period <= t1; m++) {
        let start = m * period
        for (let i = 0; i < dashes.length; i += 2) {
          const end = start + dashes[i]
          if (dashes[i] === 0) {
            if (start >= t0 && start <= t1) dots.push(at(start))
          } else if (end > t0 && start < t1) {
            lines.push([at(Math.max(start, t0)), at(Math.min(end, t1))])
          }
          start = end + (dashes[i + 1] ?? 0)
        }
      }
    }
  }
  return { kind: 'elements', lines, dots }
}

/** Whether a pattern `spacingPx` apart on screen is too dense to draw and shows as a tint. */
export const fillPatternTooDense = (spacingPx: number): boolean =>
  spacingPx < ANNOTATION_SIZING.minPatternPx

/**
 * The opacity factor of a pattern's lines drawn `drawnWidthPx` wide and `spacingPx` apart on
 * screen: 1 while the pattern is legible; below `minPatternPx` the lines fade so that, overlapping,
 * they read as the builder's tint (`patternTintOpacity` coverage) instead of a dark mass.
 */
export function fillPatternLineAlpha(spacingPx: number, drawnWidthPx: number): number {
  if (!(spacingPx > 0) || !fillPatternTooDense(spacingPx)) return 1
  const coverage = Math.min(1, drawnWidthPx / spacingPx)
  return Math.min(1, ANNOTATION_SIZING.patternTintOpacity / Math.max(coverage, 1e-6))
}

/**
 * The strokes of a pattern's thumbnail in a 12 × 12 box (y down, as SVG), for pickers and type
 * swatches: lines `[x1, y1, x2, y2]` (to be clipped to the box) and dot centers. Solid and none
 * have neither; the picker paints them itself.
 */
export function fillPatternThumbnail(pattern: RegionFillPattern): {
  lines: [number, number, number, number][]
  dots: [number, number][]
} {
  const lines: [number, number, number, number][] = []
  for (let i = -12; i <= 12; i += 4) {
    if (pattern === 'diagonal' || pattern === 'cross-hatch') lines.push([i, 12, i + 12, 0])
    if (pattern === 'cross-hatch') lines.push([i, 0, i + 12, 12])
    if ((pattern === 'horizontal' || pattern === 'grid') && i >= 0) lines.push([0, i, 12, i])
    if ((pattern === 'vertical' || pattern === 'grid') && i >= 0) lines.push([i, 0, i, 12])
  }
  const params = fillPatternParams(pattern, 1, 0)
  if (params.kind === 'motif') {
    const motif = params.motif
    const scale = pattern === 'concrete' ? 3 : 4
    for (let i = -1; i < 4; i++)
      for (let j = -1; j < 4; j++)
        for (const [x1, y1, x2, y2] of motif.lines)
          lines.push([
            (x1 + i * motif.tile[0]) * scale,
            (y1 + j * motif.tile[1]) * scale,
            (x2 + i * motif.tile[0]) * scale,
            (y2 + j * motif.tile[1]) * scale,
          ])
  }
  const dots: [number, number][] =
    pattern === 'dots'
      ? [2, 6, 10].flatMap((x) => [2, 6, 10].map((y) => [x, y] as [number, number]))
      : []
  return { lines, dots }
}
