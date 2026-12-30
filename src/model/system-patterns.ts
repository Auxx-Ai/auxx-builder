/**
 * The system patterns: today's built-in fill and line patterns as pattern records with fixed ids,
 * generated in code, never copied into a design, not editable or deletable (Duplicate makes a
 * design copy).
 *
 * Fill patterns are drafting records (paper mm) at the spacing a new filled region gets today
 * (3 mm), turned as each built-in draws at its usual angle: Diagonal up is the `diagonal` built-in
 * at 45°, Diagonal crosshatch the `cross-hatch` one at 45° (the region default), Crosshatch the
 * `grid`, the motifs unturned. Names are Revit's where an equal exists (PTQ2), ours otherwise.
 *
 * The catalogs this app ships (the material library, view templates, the filled region starters,
 * the layer strip detail family) also use a few built-in spacings and angles other than these;
 * each such combination is a system variant here ("Diagonal up 1 mm"), so every shipped look stays exact without copying records into a
 * design (an owner decision is open on whether to keep them or fold them into library patterns).
 *
 * Line patterns are paper lengths at every pen (PT8): what each built-in drew at the 0.25 mm pen
 * (`linePatternDashes` at `penScreenPx(0.25)`, one CSS px at 96 dpi = 25.4 / 96 mm, as
 * `printDashMm`). Solid is a record with no segments.
 *
 * Motifs convert to line families through a tile (`tileFamilies`, PT11) whose snap grid is as
 * fine as `TILE_LIMITS.maxDivisions` allows (30 per spacing unit on the 4-unit tiles, 60 on Brick,
 * 40 on Block). Brick, Block, Tiles and Earth lie on that grid and convert exactly; Concrete's
 * pebbles and Wood's grain lines are given to 1/100 of a unit, so their points move by at most
 * 1/60 of a unit (0.05 mm at the 3 mm spacing): a change too small to see. A coarser grid (1/20,
 * 1/10) is the fallback should a period exceed `PATTERN_LIMITS`; none does today.
 */
import {
  fillPatternParams,
  type DraftingFillPattern,
  type RegionFillPattern,
} from './fill-patterns'
import { patternMotif, type MotifPattern } from './pattern-motifs'
import {
  SOLID_FILL_PATTERN_ID,
  SOLID_LINE_PATTERN_ID,
  SYSTEM_FILL_PATTERN_PREFIX,
  SYSTEM_LINE_PATTERN_PREFIX,
} from './pattern-ids'
import type { FillPatternRef, LinePatternRef } from './pattern-refs'
import { TILE_LIMITS, tileFamilies, type TileStroke } from './pattern-tile'
import type {
  FillPatternDefinition,
  FillPatternFamily,
  FillPatternRecordId,
  LinePatternDefinition,
  LinePatternRecordId,
  LinePatternSegment,
} from './patterns'
import type { LinePattern } from './sketch'

/** Changes whenever a system record's geometry or name changes. */
export const SYSTEM_PATTERNS_REVISION = 'system-patterns-1'

/** The spacing (paper mm) of the system fill patterns: what a new filled region gets today. */
export const SYSTEM_FILL_SPACING_MM = 3

/** One CSS pixel at 96 dpi, in paper mm (the unit of today's screen dashes). */
const CSS_PX_MM = 25.4 / 96

const MOTIFS: ReadonlySet<string> = new Set([
  'concrete',
  'brick',
  'block',
  'wood',
  'tiles',
  'earth',
])
const isMotif = (pattern: string): pattern is MotifPattern => MOTIFS.has(pattern)

/** The line directions (radians) a line built-in draws at `angleDeg` (`fillPatternParams`). */
function lineAngles(pattern: DraftingFillPattern, angleDeg: number): number[] | undefined {
  const params = fillPatternParams(pattern, 1, angleDeg)
  return params.kind === 'lines' ? params.anglesRad : undefined
}

/** `families` turned by `angleRad` about the coordinate origin. */
function turned(families: FillPatternFamily[], angleRad: number): FillPatternFamily[] {
  if (angleRad === 0) return families
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  return families.map((family) => ({
    ...family,
    angleRad: family.angleRad + angleRad,
    originMm: {
      x: c * family.originMm.x - s * family.originMm.y,
      y: s * family.originMm.x + c * family.originMm.y,
    },
  }))
}

/**
 * Whether every length and origin of `families` is within the saved limits of `target`
 * (`PATTERN_LIMITS`, written out so this module loads before `patterns.ts`; the tests check every
 * system record against `fillPatternErrors`).
 */
function withinLimits(families: FillPatternFamily[], target: 'drafting' | 'model'): boolean {
  const max = target === 'model' ? 100_000 : 1000
  const ok = (v: number) => Number.isFinite(v) && Math.abs(v) <= max
  return families.every(
    (f) =>
      ok(f.originMm.x) &&
      ok(f.originMm.y) &&
      ok(f.offsetMm) &&
      f.offsetMm !== 0 &&
      ok(f.shiftMm) &&
      f.dashesMm.length <= 32 &&
      f.dashesMm.every(ok),
  )
}

/** The motif's strokes on a grid of `perUnit` divisions per spacing unit (rounded to it). */
function motifFamilies(pattern: MotifPattern, spacingMm: number, perUnit: number) {
  const motif = patternMotif(pattern)
  const [w, h] = motif.tile
  const snap = (v: number) => Math.round(v * perUnit)
  const strokes: TileStroke[] = motif.lines.map(([x1, y1, x2, y2]) => ({
    kind: 'line',
    a: [snap(x1), snap(y1)],
    b: [snap(x2), snap(y2)],
  }))
  return tileFamilies({
    widthMm: w * spacingMm,
    heightMm: h * spacingMm,
    divisions: [w * perUnit, h * perUnit],
    strokes,
  })
}

/**
 * The line families a drafting built-in draws at `spacingMm` turned by `angleDeg` (the
 * `fillPatternParams` description, as `.pat` families anchored at the origin); empty for `none`
 * and `solid`. Lines and dots are exact; motifs within 1/60 of a unit (see the header).
 */
export function builtInFillFamilies(
  pattern: RegionFillPattern,
  spacingMm: number,
  angleDeg: number,
  target: 'drafting' | 'model' = 'drafting',
): FillPatternFamily[] {
  if (pattern === 'none' || pattern === 'solid') return []
  if (pattern === 'dots')
    return [
      {
        angleRad: 0,
        originMm: { x: 0, y: 0 },
        offsetMm: spacingMm,
        shiftMm: 0,
        dashesMm: [0, spacingMm],
      },
    ]
  if (isMotif(pattern)) {
    const angle = (angleDeg * Math.PI) / 180
    const [w, h] = patternMotif(pattern).tile
    const finest = Math.floor(TILE_LIMITS.maxDivisions / Math.max(w, h))
    for (const perUnit of [finest, 20, 10]) {
      const families = turned(motifFamilies(pattern, spacingMm, perUnit), angle)
      if (withinLimits(families, target)) return families
    }
    return turned(motifFamilies(pattern, spacingMm, 10), angle)
  }
  return (lineAngles(pattern, angleDeg) ?? []).map((angleRad) => ({
    angleRad,
    originMm: { x: 0, y: 0 },
    offsetMm: spacingMm,
    shiftMm: 0,
    dashesMm: [],
  }))
}

/** One system fill pattern: its id slug, name and the built-in it draws as. */
interface SystemFillSpec {
  slug: string
  name: string
  pattern: RegionFillPattern
  spacingMm: number
  angleDeg: number
}

const S = SYSTEM_FILL_SPACING_MM
const SYSTEM_FILL_SPECS: readonly SystemFillSpec[] = [
  { slug: 'diagonal-up', name: 'Diagonal up', pattern: 'diagonal', spacingMm: S, angleDeg: 45 },
  {
    slug: 'diagonal-down',
    name: 'Diagonal down',
    pattern: 'diagonal',
    spacingMm: S,
    angleDeg: 135,
  },
  { slug: 'crosshatch', name: 'Crosshatch', pattern: 'grid', spacingMm: S, angleDeg: 0 },
  {
    slug: 'diagonal-crosshatch',
    name: 'Diagonal crosshatch',
    pattern: 'cross-hatch',
    spacingMm: S,
    angleDeg: 45,
  },
  { slug: 'horizontal', name: 'Horizontal', pattern: 'horizontal', spacingMm: S, angleDeg: 0 },
  { slug: 'vertical', name: 'Vertical', pattern: 'vertical', spacingMm: S, angleDeg: 0 },
  { slug: 'dots', name: 'Dots', pattern: 'dots', spacingMm: S, angleDeg: 0 },
  { slug: 'concrete', name: 'Concrete', pattern: 'concrete', spacingMm: S, angleDeg: 0 },
  { slug: 'brick', name: 'Brick', pattern: 'brick', spacingMm: S, angleDeg: 0 },
  { slug: 'block', name: 'Block', pattern: 'block', spacingMm: S, angleDeg: 0 },
  { slug: 'wood', name: 'Wood', pattern: 'wood', spacingMm: S, angleDeg: 0 },
  { slug: 'tiles', name: 'Tiles', pattern: 'tiles', spacingMm: S, angleDeg: 0 },
  { slug: 'earth', name: 'Earth', pattern: 'earth', spacingMm: S, angleDeg: 0 },
  // The shipped catalogs' other spacings (material library, view templates, region starters).
  {
    slug: 'diagonal-up-1mm',
    name: 'Diagonal up 1 mm',
    pattern: 'diagonal',
    spacingMm: 1,
    angleDeg: 45,
  },
  {
    slug: 'diagonal-up-1-5mm',
    name: 'Diagonal up 1.5 mm',
    pattern: 'diagonal',
    spacingMm: 1.5,
    angleDeg: 45,
  },
  {
    slug: 'diagonal-up-2mm',
    name: 'Diagonal up 2 mm',
    pattern: 'diagonal',
    spacingMm: 2,
    angleDeg: 45,
  },
  {
    slug: 'diagonal-crosshatch-2mm',
    name: 'Diagonal crosshatch 2 mm',
    pattern: 'cross-hatch',
    spacingMm: 2,
    angleDeg: 45,
  },
  {
    slug: 'horizontal-1mm',
    name: 'Horizontal 1 mm',
    pattern: 'horizontal',
    spacingMm: 1,
    angleDeg: 0,
  },
  { slug: 'dots-1mm', name: 'Dots 1 mm', pattern: 'dots', spacingMm: 1, angleDeg: 0 },
  { slug: 'dots-1-5mm', name: 'Dots 1.5 mm', pattern: 'dots', spacingMm: 1.5, angleDeg: 0 },
  {
    slug: 'concrete-1-5mm',
    name: 'Concrete 1.5 mm',
    pattern: 'concrete',
    spacingMm: 1.5,
    angleDeg: 0,
  },
  {
    slug: 'concrete-2mm',
    name: 'Concrete 2 mm',
    pattern: 'concrete',
    spacingMm: 2,
    angleDeg: 0,
  },
  {
    slug: 'concrete-45deg',
    name: 'Concrete 45°',
    pattern: 'concrete',
    spacingMm: S,
    angleDeg: 45,
  },
  { slug: 'earth-4mm', name: 'Earth 4 mm', pattern: 'earth', spacingMm: 4, angleDeg: 0 },
  // The layer strip detail family's fills (region parts at the part defaults, 3 mm and 45°).
  { slug: 'wood-45deg', name: 'Wood 45°', pattern: 'wood', spacingMm: S, angleDeg: 45 },
  { slug: 'earth-45deg', name: 'Earth 45°', pattern: 'earth', spacingMm: S, angleDeg: 45 },
]

const fillId = (slug: string) => `${SYSTEM_FILL_PATTERN_PREFIX}${slug}` as FillPatternRecordId
const lineId = (slug: string) => `${SYSTEM_LINE_PATTERN_PREFIX}${slug}` as LinePatternRecordId

const freezeDeep = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child)
    Object.freeze(value)
  }
  return value
}

/** Every system fill pattern, Solid fill first, in picker order. */
export const SYSTEM_FILL_PATTERNS: readonly FillPatternDefinition[] = freezeDeep([
  { id: SOLID_FILL_PATTERN_ID, name: 'Solid fill', target: 'drafting', families: [], solid: true },
  ...SYSTEM_FILL_SPECS.map(
    (spec): FillPatternDefinition => ({
      id: fillId(spec.slug),
      name: spec.name,
      target: 'drafting',
      families: builtInFillFamilies(spec.pattern, spec.spacingMm, spec.angleDeg),
    }),
  ),
])

/** The system fill id of a built-in key's usual look (`'none'` stays the absence of a pattern). */
const FILL_KEY_SLUGS: Readonly<Record<Exclude<RegionFillPattern, 'none' | 'solid'>, string>> = {
  diagonal: 'diagonal-up',
  'cross-hatch': 'diagonal-crosshatch',
  horizontal: 'horizontal',
  vertical: 'vertical',
  grid: 'crosshatch',
  dots: 'dots',
  concrete: 'concrete',
  brick: 'brick',
  block: 'block',
  wood: 'wood',
  tiles: 'tiles',
  earth: 'earth',
}

/**
 * The system fill pattern of built-in `key` at its usual look (the PDF app and the upgrade map
 * keys with it): `none` → `'none'`, `solid` → Solid fill, `diagonal` → Diagonal up, `cross-hatch`
 * → Diagonal crosshatch, `grid` → Crosshatch, the others their own.
 */
export function systemFillPatternId(key: RegionFillPattern): FillPatternRef {
  if (key === 'none') return 'none'
  if (key === 'solid') return SOLID_FILL_PATTERN_ID
  return fillId(FILL_KEY_SLUGS[key])
}

/**
 * The system fill pattern a built-in use at `spacingMm` and `angleDeg` draws exactly as, or
 * undefined: the one that draws the same lines (Diagonal at 0° is Horizontal, Cross-hatch at 0° is
 * Crosshatch), the same dots or the same motif.
 */
export function systemFillPatternFor(
  key: RegionFillPattern,
  spacingMm: number,
  angleDeg: number,
): FillPatternRef | undefined {
  if (key === 'none') return 'none'
  if (key === 'solid') return SOLID_FILL_PATTERN_ID
  const want = useKey(key, spacingMm, angleDeg)
  return SYSTEM_FILL_KEYS.get(want)
}

const round = (v: number) => Math.round(v * 1e6) / 1e6
const mod = (v: number, m: number) => round(((v % m) + m) % m) % m

/** A comparison key of the look a built-in use draws (line directions mod 180°, motif turn). */
function useKey(key: DraftingFillPattern, spacingMm: number, angleDeg: number): string {
  if (key === 'dots') return `dots:${round(spacingMm)}`
  if (isMotif(key)) return `${key}:${round(spacingMm)}:${mod(angleDeg, 360)}`
  const angles = (lineAngles(key, angleDeg) ?? [])
    .map((a) => mod((a * 180) / Math.PI, 180))
    .sort((a, b) => a - b)
  return `lines:${[...new Set(angles)].join(',')}:${round(spacingMm)}`
}

const SYSTEM_FILL_KEYS: ReadonlyMap<string, FillPatternRecordId> = new Map(
  SYSTEM_FILL_SPECS.filter((spec) => spec.pattern !== 'none' && spec.pattern !== 'solid').map(
    (spec) => [
      useKey(spec.pattern as DraftingFillPattern, spec.spacingMm, spec.angleDeg),
      fillId(spec.slug),
    ],
  ),
)

/** Today's screen dash lengths at the 0.25 mm pen, CSS px (`linePatternDashes` at scale 1). */
const LINE_DASH_PX: Readonly<Record<Exclude<LinePattern, 'solid'>, readonly number[]>> = {
  dashed: [9, 5],
  hidden: [4, 3],
  dotted: [1.5, 3],
  'dash-dot': [12, 3.5, 1.5, 3.5],
  phantom: [18, 3.5, 3, 3.5, 3, 3.5],
}

/**
 * The paper dash lengths (mm, alternating on and off) built-in line pattern `key` drew at pen
 * `penMm` before PT8 (`linePatternDashes(key, penScreenPx(penMm))` in mm); empty for solid.
 */
export function builtInLineDashMm(key: LinePattern, penMm: number): number[] {
  if (key === 'solid') return []
  const px = Math.max(1, penMm / CSS_PX_MM)
  const scale = Math.max(1, px / 1.5)
  return LINE_DASH_PX[key].map((v) => v * scale * CSS_PX_MM)
}

/** Line pattern segments of alternating dash and gap lengths. */
export function dashSegments(dashesMm: readonly number[]): LinePatternSegment[] {
  return dashesMm.map((lengthMm, i) =>
    i % 2 === 0 ? { kind: 'dash', lengthMm } : { kind: 'gap', lengthMm },
  )
}

const LINE_SPECS: readonly { key: Exclude<LinePattern, 'solid'>; slug: string; name: string }[] = [
  { key: 'dashed', slug: 'dash', name: 'Dash' },
  { key: 'dotted', slug: 'dot', name: 'Dot' },
  { key: 'dash-dot', slug: 'dash-dot', name: 'Dash dot' },
  { key: 'hidden', slug: 'hidden', name: 'Hidden' },
  { key: 'phantom', slug: 'phantom', name: 'Phantom' },
]

/** The pen whose dashes the system line patterns keep (PT8). */
export const SYSTEM_LINE_PEN_MM = 0.25

/** Every system line pattern, Solid first, in picker order. Solid alone has no segments. */
export const SYSTEM_LINE_PATTERNS: readonly LinePatternDefinition[] = freezeDeep([
  { id: SOLID_LINE_PATTERN_ID, name: 'Solid', segments: [] },
  ...LINE_SPECS.map(
    (spec): LinePatternDefinition => ({
      id: lineId(spec.slug),
      name: spec.name,
      segments: dashSegments(builtInLineDashMm(spec.key, SYSTEM_LINE_PEN_MM)),
    }),
  ),
])

/** The system line pattern of built-in `key` (the PDF app and the upgrade map keys with it). */
export function systemLinePatternId(key: LinePattern): LinePatternRef {
  if (key === 'solid') return SOLID_LINE_PATTERN_ID
  return lineId(LINE_SPECS.find((spec) => spec.key === key)?.slug ?? 'dash')
}

/** The system line pattern `id`, if it is one. */
export const systemLinePattern = (id: string | undefined): LinePatternDefinition | undefined =>
  id === undefined ? undefined : SYSTEM_LINE_BY_ID.get(id)
/** The system fill pattern `id`, if it is one. */
export const systemFillPattern = (id: string | undefined): FillPatternDefinition | undefined =>
  id === undefined ? undefined : SYSTEM_FILL_BY_ID.get(id)

const SYSTEM_LINE_BY_ID: ReadonlyMap<string, LinePatternDefinition> = new Map(
  SYSTEM_LINE_PATTERNS.map((record) => [record.id, record]),
)
const SYSTEM_FILL_BY_ID: ReadonlyMap<string, FillPatternDefinition> = new Map(
  SYSTEM_FILL_PATTERNS.map((record) => [record.id, record]),
)

/** The built-in use a system fill pattern draws as (for writing older formats), if `id` is one. */
export function systemFillPatternBuiltIn(
  id: string,
): { pattern: RegionFillPattern; spacingMm: number; angleDeg: number } | undefined {
  if (id === SOLID_FILL_PATTERN_ID) return { pattern: 'solid', spacingMm: S, angleDeg: 0 }
  const spec = SYSTEM_FILL_SPECS.find((s) => fillId(s.slug) === id)
  return spec && { pattern: spec.pattern, spacingMm: spec.spacingMm, angleDeg: spec.angleDeg }
}

/** The built-in line pattern a system line pattern draws as, if `id` is one. */
export function systemLinePatternBuiltIn(id: string): LinePattern | undefined {
  if (id === SOLID_LINE_PATTERN_ID) return 'solid'
  return LINE_SPECS.find((spec) => lineId(spec.slug) === id)?.key
}
