import {
  NUMERIC_TOLERANCE_MM,
  SKETCH_CURVE_LIMITS,
  SKETCH_STYLE_DEFAULTS,
  SKETCH_STYLE_LIMITS,
} from '../config/editor-policy'
import { analyzeLoops, type LoopAnalysis } from '../geometry/sketch/loops'
import { distance } from '../geometry/vec2'
import {
  isFiniteNumber,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from './validation'
import { mergeLineStyles } from './style/line'
import { isLinePatternRef } from './pattern-ids'
import { isPenNumber } from './pen-table'
import { expandLineStyle, isLineStyleRecordId, type LineStyleLibrary } from './line-styles'
import { SPLINE_DATA_KEYS, splineDataErrors, type SplineData } from './spline'
import { type DimensionTextOffset, isDimensionTextOffset } from './dimension-text'
import {
  isLabelLeaderOverride,
  isTextFontName,
  isTextWidthFactor,
  LABEL_BACKGROUND_NONE,
  LABEL_COLOR_FOLLOW_LINE,
  LABEL_FONT_FAMILIES,
  type LabelFontFamily,
  type LabelLeaderOverride,
  type LabelReference,
} from './annotation-label'
/** For the sketch core, which imports only this file of `src/model` (sketch-core-design-free). */
export { savedDimensionTextOffset, type DimensionTextOffset } from './dimension-text'
export type { LabelFontFamily, LabelLeaderOverride, LabelReference } from './annotation-label'

/** Shared sketch contracts for chain/loop-based records (detail lines, filled regions, later floors). */

/**
 * The line patterns a PDF document saves and its pickers and tools offer (`pdfSchemaVersion` 16
 * onward): every design pattern but `phantom`, which is design-only so that PDF documents need no
 * schema step for it (schema 140).
 */
export const PDF_LINE_PATTERNS = ['solid', 'dashed', 'dotted', 'dash-dot', 'hidden'] as const
export type PdfLinePattern = (typeof PDF_LINE_PATTERNS)[number]
/**
 * The line patterns a design saves. `phantom` (schema 140, `PHANTOM_PATTERN_SCHEMA`): a long dash
 * and two short dashes, the drafting convention for match lines (Revit's Phantom).
 */
export const LINE_PATTERNS = [...PDF_LINE_PATTERNS, 'phantom'] as const
export type LinePattern = (typeof LINE_PATTERNS)[number]

/**
 * The curve of the segment that starts at a vertex (schema 27; conventions in
 * docs/tasks/sketch-curves/CRV-1-note.md). Absent: the segment is straight.
 * - `arc`: circular arc; `bulge = tan(sweep / 4)`, the sweep signed counterclockwise from this
 *   vertex to the next, so a positive bulge bulges to the right of start → end (DXF convention).
 *   `0 < |bulge| <= SKETCH_CURVE_LIMITS.maxAbsBulge` (at most a half circle).
 * - `half-ellipse`: half of the ellipse whose first axis is the chord to the next vertex;
 *   `ratio` = second semi-axis / first, within `SKETCH_CURVE_LIMITS`; `side: 1` runs
 *   counterclockwise (bulges right, like a positive bulge), `-1` bulges left.
 * Reversal moves the curve to the segment's other end vertex and negates it; a reflection negates it.
 */
export type SketchCurve =
  | { kind: 'arc'; bulge: number }
  | { kind: 'half-ellipse'; ratio: number; side: 1 | -1 }
  | SketchSplineCurve
/**
 * A spline segment (`SPLINES_SCHEMA`): a clamped cubic B-spline from this vertex to the next, its
 * points in the chord frame (`model/spline.ts`), so moves, rotations and uniform scales of the two
 * vertices carry it unchanged, as a bulge.
 */
export type SketchSplineCurve = { kind: 'spline' } & SplineData
export const SKETCH_CURVE_KINDS = ['arc', 'half-ellipse', 'spline'] as const
const SKETCH_CURVE_KEYS = {
  arc: keysOf<Extract<SketchCurve, { kind: 'arc' }>>()(['kind', 'bulge']),
  'half-ellipse': keysOf<Extract<SketchCurve, { kind: 'half-ellipse' }>>()([
    'kind',
    'ratio',
    'side',
  ]),
  spline: keysOf<SketchSplineCurve>()(['kind', ...SPLINE_DATA_KEYS]),
} as const

/** A sketch point in a consumer-supplied 2D sketch plane, in millimeters. IDs are unique within the owning record. */
export interface SketchVertex {
  id: string
  x: number
  y: number
  /** The segment that starts here is curved (schema 27); absent: straight. */
  curve?: SketchCurve
}
const SKETCH_VERTEX_KEYS = keysOf<SketchVertex>()(['id', 'x', 'y', 'curve'])

/** Whether a numeric bulge is a valid saved arc bulge: finite, not 0, |bulge| ≤ the limit. */
export const isSketchBulge = (value: unknown): value is number =>
  isFiniteNumber(value) && value !== 0 && Math.abs(value) <= SKETCH_CURVE_LIMITS.maxAbsBulge

/** Whether a numeric ratio is a valid saved half-ellipse ratio (within `SKETCH_CURVE_LIMITS`). */
export const isSketchEllipseRatio = (value: unknown): value is number =>
  isFiniteNumber(value) &&
  value >= SKETCH_CURVE_LIMITS.minRatio &&
  value <= SKETCH_CURVE_LIMITS.maxRatio

/**
 * Errors of one saved curve, with `label` in the messages (`Detail line curve: …`): a plain object
 * of a known kind with exactly its fields, a bulge within its limits (never 0: a straight segment
 * saves no curve), a ratio within its limits and a side of 1 or -1.
 */
export function sketchCurveErrors(value: unknown, label: string): string[] {
  if (!isPlainObject(value) || !isOneOf(SKETCH_CURVE_KINDS, value.kind))
    return [`Invalid ${label} curve kind`]
  const errors: string[] = []
  for (const key of unsupportedKeys(value, SKETCH_CURVE_KEYS[value.kind]))
    errors.push(`Unsupported ${label} curve field ${key}`)
  if (value.kind === 'arc') {
    if (!isSketchBulge(value.bulge)) errors.push(`Invalid ${label} curve bulge`)
  } else if (value.kind === 'spline') {
    errors.push(...splineDataErrors(value, label))
  } else {
    if (!isSketchEllipseRatio(value.ratio)) errors.push(`Invalid ${label} curve ratio`)
    if (value.side !== 1 && value.side !== -1) errors.push(`Invalid ${label} curve side`)
  }
  return errors
}

/** Whether any vertex of `vertices` carries a curve (only vertices that start a segment may). */
const hasSketchCurve = (vertices: readonly unknown[]): boolean =>
  vertices.some((vertex) => isPlainObject(vertex) && vertex.curve !== undefined)

/** Drafting line style; absent fields inherit (design default → record → segment override). */
export interface LineStyle {
  /**
   * A custom width in paper mm, drawn as saved at every scale (schema 14; was `weightPx`). With
   * `pen` one unit: a layer sets one or the other.
   */
  weightMm?: number
  /**
   * Line weights LW2: a pen number (1 to 16) of the design's pen table (`model/pen-table.ts`),
   * drawn at the width of the line's role and the view's scale (`lineWeightMm`).
   */
  pen?: import('./pen-table').PenNumber
  /** Preset token (for example 'ink') or #rrggbb. */
  color?: string
  /**
   * The line pattern (`PATTERN_REFS_SCHEMA`): a system or design line pattern record
   * (`model/pattern-refs.ts`); Solid is `SOLID_LINE_PATTERN_ID`.
   */
  patternId?: import('./pattern-refs').LinePatternRef
  /**
   * A named line style (`model/line-styles.ts`): resolution takes its values for this layer, then
   * this layer's own explicit fields over them (`expandLineStyle`).
   */
  lineStyleId?: import('./line-styles').LineStyleRecordId
}
export const LINE_STYLE_KEYS = keysOf<LineStyle>()([
  'weightMm',
  'pen',
  'color',
  'patternId',
  'lineStyleId',
])

/**
 * A closed loop of at least three vertices, or two when a segment is curved; the closing segment
 * runs from the last vertex to the first.
 */
export interface SketchLoop {
  id: string
  vertices: SketchVertex[]
}

/** A segment is identified by its owning chain/loop and its starting vertex ID. */
export interface SketchSegmentRef {
  chainId: string
  startVertexId: string
}

/**
 * Saved preset color tokens. Rendering maps each token to the active theme ('ink', 'paper',
 * 'item-line' and 'symbol-line' adapt to dark mode; PNG export uses the light palette). Any other
 * color must be #rrggbb. The three `*-line` tokens are the palette roles a 3D family's drafting
 * styles draw with (`EH-PARTS3D` P3-R1): the item line, the symbol line and the cabinet line, so a
 * starter symbol subcategory saved with one keeps today's colour in both themes.
 */
export const SKETCH_COLOR_TOKENS = [
  'ink',
  'paper',
  'gray',
  'red',
  'orange',
  'green',
  'blue',
  'purple',
  'item-line',
  'symbol-line',
  'cabinet-line',
] as const
export type SketchColorToken = (typeof SKETCH_COLOR_TOKENS)[number]

export function isSketchColor(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ((SKETCH_COLOR_TOKENS as readonly string[]).includes(value) || /^#[0-9a-fA-F]{6}$/.test(value))
  )
}

// ── Dimension labels (schema 140) ──── Here rather than in `dimension-text.ts` because the look's
// colour is a sketch colour (`isSketchColor`) and the sketch core reads these fields through this
// file only.

/**
 * The look of a dimension's label as saved: a dimension type's `text` (beside its height), a view
 * dimension's own `overrides.text`, a sketch or family face dimension's `text`. Every field absent
 * follows the layer below: on a type or a sketch dimension the system's (Inter, regular, upright,
 * the line's colour, no background).
 */
export interface DimensionLabelLook {
  family?: LabelFontFamily
  /** A font face by name, drawn when available, else `family` (as `TextStyle.fontName`). */
  fontName?: string
  /** Horizontal glyph scale, 0.1 to 10; absent 1 (as `TextStyle.widthFactor`). */
  widthFactor?: number
  /** Underline the label; absent none. */
  underline?: boolean
  weight?: 'regular' | 'bold'
  italic?: boolean
  /**
   * Sketch colour token or #rrggbb; absent follows the line's colour. A view dimension's own may
   * be `LABEL_COLOR_FOLLOW_LINE`, which turns off its type's text colour.
   */
  color?: string
  /**
   * #rrggbb behind the text; absent none. A view dimension's own may be `LABEL_BACKGROUND_NONE`,
   * which turns off its type's background.
   */
  backgroundColor?: string
}
export const DIMENSION_LABEL_LOOK_KEYS = keysOf<DimensionLabelLook>()([
  'family',
  'fontName',
  'widthFactor',
  'underline',
  'weight',
  'italic',
  'color',
  'backgroundColor',
])
export const DIMENSION_LABEL_WEIGHTS = ['regular', 'bold'] as const

/** Whether `value` is a #rrggbb colour (a label's background takes no token). */
export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)

/**
 * Errors of a saved label look. `own`: a view dimension's own `overrides.text`, which may save the
 * sentinels `LABEL_COLOR_FOLLOW_LINE` and `LABEL_BACKGROUND_NONE` (never a type or a sketch
 * dimension, where absent already means them).
 */
export function dimensionLabelLookErrors(value: unknown, own = false): string[] {
  if (!isPlainObject(value)) return ['Invalid dimension label look']
  const errors = unsupportedKeys(value, DIMENSION_LABEL_LOOK_KEYS).map(
    (key) => `Unsupported dimension label look field ${key}`,
  )
  if (value.family !== undefined && !isOneOf(LABEL_FONT_FAMILIES, value.family))
    errors.push('Invalid dimension label font')
  if (value.fontName !== undefined && !isTextFontName(value.fontName))
    errors.push('Invalid dimension label font name')
  if (value.widthFactor !== undefined && !isTextWidthFactor(value.widthFactor))
    errors.push('Invalid dimension label width factor')
  if (value.underline !== undefined && typeof value.underline !== 'boolean')
    errors.push('Invalid dimension label underline')
  if (value.weight !== undefined && !isOneOf(DIMENSION_LABEL_WEIGHTS, value.weight))
    errors.push('Invalid dimension label weight')
  if (value.italic !== undefined && typeof value.italic !== 'boolean')
    errors.push('Invalid dimension label italic')
  if (
    value.color !== undefined &&
    !isSketchColor(value.color) &&
    !(own && value.color === LABEL_COLOR_FOLLOW_LINE)
  )
    errors.push('Invalid dimension label color')
  if (
    value.backgroundColor !== undefined &&
    !isHexColor(value.backgroundColor) &&
    !(own && value.backgroundColor === LABEL_BACKGROUND_NONE)
  )
    errors.push('Invalid dimension label background')
  return errors
}

/** Whether `value` is a saved `labelReference`: at most a finite `measuredMm` (LB4, DLB7). */
export const isLabelReference = (value: unknown): value is LabelReference =>
  isPlainObject(value) &&
  !unsupportedKeys(value, ['measuredMm']).length &&
  (value.measuredMm === undefined || isFiniteNumber(value.measuredMm))

/**
 * Errors of a dimension record's label fields (view, sketch and family face dimensions):
 * `labelText` a string, `labelReference` a reference, `textLeader` a leader override. Whether the
 * reference goes with a label without `[value]` is the commands' (DLB7), as in the PDF app: a
 * reference beside `[value]` is unused, not invalid.
 */
export function dimensionLabelFieldErrors(value: Record<string, unknown>): string[] {
  const errors: string[] = []
  if (value.labelText !== undefined && typeof value.labelText !== 'string')
    errors.push('Invalid dimension label text')
  if (value.labelReference !== undefined && !isLabelReference(value.labelReference))
    errors.push('Invalid dimension label reference')
  if (value.textLeader !== undefined && !isLabelLeaderOverride(value.textLeader))
    errors.push('Invalid dimension text leader')
  return errors
}

/**
 * A fully resolved line style: every value is present (Solid is `SOLID_LINE_PATTERN_ID`) but the
 * pen (LW2). With `pen`, `weightMm` is that pen's seed width (a stand-in for code that reads no
 * table): draw sites take `lineWeightMm(style, lookup, role, style.weightMm)`. Without it,
 * `weightMm` is a custom width.
 */
export type ResolvedLineStyle = Required<Omit<LineStyle, 'lineStyleId' | 'pen'>> &
  Pick<LineStyle, 'pen'>

/** The system layer of every sketch line style: the design-default pen and color, Solid. */
export const SYSTEM_LINE_STYLE: ResolvedLineStyle = Object.freeze({
  weightMm: SKETCH_STYLE_DEFAULTS.line.weightMm,
  color: SKETCH_STYLE_DEFAULTS.line.color,
  patternId: SKETCH_STYLE_DEFAULTS.line.patternId,
})

/**
 * Resolution order: design default → record style → segment override. Absent fields inherit. A
 * layer naming a line style (`lineStyleId`) found in `library` takes all of its values, then its
 * own explicit fields over them (`expandLineStyle`); without `library` the name is ignored.
 */
export function resolveLineStyle(
  defaults: ResolvedLineStyle = SYSTEM_LINE_STYLE,
  style?: LineStyle,
  segment?: LineStyle,
  library?: LineStyleLibrary,
): ResolvedLineStyle {
  return mergeLineStyles(
    defaults,
    expandLineStyle(style, library),
    expandLineStyle(segment, library),
  )
}

/** Starting vertex IDs of every segment: i → i+1, plus last → first when closed. */
export function segmentStartIds(vertices: readonly { id: string }[], closed: boolean): string[] {
  if (vertices.length < 2) return []
  const ids = vertices.map((v) => v.id)
  return closed ? ids : ids.slice(0, -1)
}

export const safeSketchId = isSafeId

/** Strict LineStyle validation; `extraKeys` lets a consumer add its own fields (for example region edge visibility). */
export function lineStyleErrors(
  value: unknown,
  label: string,
  extraKeys: readonly string[] = [],
): string[] {
  if (!isPlainObject(value)) return [`Invalid ${label} style`]
  const errors: string[] = []
  for (const key of unsupportedKeys(value, [...LINE_STYLE_KEYS, ...extraKeys]))
    errors.push(`Unsupported ${label} style field ${key}`)
  if (
    value.weightMm !== undefined &&
    (!isFiniteNumber(value.weightMm) ||
      value.weightMm <= 0 ||
      value.weightMm > SKETCH_STYLE_LIMITS.maxLineWeightMm)
  )
    errors.push(`Invalid ${label} line weight`)
  // Line weights LW2: a pen number of the design's table; with `weightMm` one unit, so a layer
  // saves one or the other.
  if (value.pen !== undefined && !isPenNumber(value.pen)) errors.push(`Invalid ${label} line pen`)
  if (value.pen !== undefined && value.weightMm !== undefined)
    errors.push(`Invalid ${label} line pen with a custom width`)
  if (value.color !== undefined && !isSketchColor(value.color))
    errors.push(`Invalid ${label} line color`)
  // `PATTERN_REFS_SCHEMA`: a line pattern ref; which record it names is the design validator's
  // (`patternReferenceErrors`).
  if (value.patternId !== undefined && !isLinePatternRef(value.patternId))
    errors.push(`Invalid ${label} line pattern`)
  // `LINE_STYLES_SCHEMA`: which record it names is the design validator's (`lineStyleReferenceErrors`).
  if (value.lineStyleId !== undefined && !isLineStyleRecordId(value.lineStyleId))
    errors.push(`Invalid ${label} line style reference`)
  return errors
}

/**
 * Strict vertex-list validation shared by sketch records: finite coordinates, safe IDs unique within
 * `seen` (shared across a record), minimum count, valid curves (`sketchCurveErrors`) and none on an
 * open chain's last vertex, and no consecutive coincident vertices (including the closing pair)
 * within NUMERIC_TOLERANCE_MM: a segment whose chord is that short is zero-length whatever its
 * curve. `minimum` is the straight minimum; a closed chain with a curve needs only two vertices
 * (`minimumVertexCount` in `geometry/sketch/chains`). Geometric loop validity is checked elsewhere.
 */
export function sketchVertexErrors(
  value: unknown,
  options: { minimum: number; closed: boolean; label: string; seen?: Set<string> },
): string[] {
  const { minimum, closed, label } = options
  const seen = options.seen ?? new Set<string>()
  if (!Array.isArray(value)) return [`Invalid ${label} vertices`]
  const errors: string[] = []
  const least = closed && hasSketchCurve(value) ? Math.min(minimum, 2) : minimum
  if (value.length < least) errors.push(`${label} needs at least ${least} vertices`)
  const valid: SketchVertex[] = []
  for (const [index, vertex] of value.entries()) {
    if (!isPlainObject(vertex)) {
      errors.push(`Invalid ${label} vertex`)
      continue
    }
    if (vertex.curve !== undefined) {
      errors.push(...sketchCurveErrors(vertex.curve, label))
      if (!closed && index === value.length - 1)
        errors.push(`${label} curve is on a vertex that starts no segment`)
    }
    for (const key of unsupportedKeys(vertex, SKETCH_VERTEX_KEYS))
      errors.push(`Unsupported ${label} vertex field ${key}`)
    if (!safeSketchId(vertex.id)) errors.push(`Invalid ${label} vertex identity`)
    else if (seen.has(vertex.id)) errors.push(`Duplicate ${label} vertex identity`)
    else seen.add(vertex.id)
    if (!isFiniteNumber(vertex.x) || !isFiniteNumber(vertex.y))
      errors.push(`Invalid ${label} vertex coordinates`)
    else valid.push(vertex as unknown as SketchVertex)
  }
  if (valid.length === value.length && valid.length >= 2) {
    const pairs = closed ? valid.length : valid.length - 1
    for (let i = 0; i < pairs; i++) {
      const a = valid[i]
      const b = valid[(i + 1) % valid.length]
      if (distance(b, a) <= NUMERIC_TOLERANCE_MM) {
        errors.push(`${label} has coincident consecutive vertices`)
        break
      }
    }
  }
  return errors
}

/**
 * Vertex errors of one loop of a looped record (drawn floors, joist systems): at least three
 * vertices (two with a curve), closed, ids unique across the record through `seen`.
 */
export function loopVertexErrors(vertices: unknown, seen: Set<string>): string[] {
  return sketchVertexErrors(vertices, { minimum: 3, closed: true, label: 'Loop', seen })
}

/** Nesting of an analysed loop set: exactly one outer loop (depth 0), and holes one deep. */
export function loopNesting(analysis: LoopAnalysis): { oneOuter: boolean; holesOneDeep: boolean } {
  return {
    oneOuter: analysis.loops.filter((loop) => loop.depth === 0).length === 1,
    holesOneDeep: !analysis.loops.some((loop) => loop.depth > 1),
  }
}

/**
 * Readable reason why `loops` are not a valid outline of a looped record (rule P1), or null, with
 * `noun` (`floor`, `joist system`) in the messages: at least one loop, loop ids unique, vertex ids
 * unique across the record, at least three finite vertices per loop (two with a curve), a valid loop set, exactly one
 * outer loop (no islands) and holes one deep. Returns the first problem only.
 */
export function loopSetError(loops: readonly SketchLoop[], noun: string): string | null {
  if (!loops.length) return `Draw a closed outline for the ${noun}.`
  const loopIds = new Set<string>()
  const vertexIds = new Set<string>()
  for (const loop of loops) {
    if (loopIds.has(loop.id)) return `Each loop of the ${noun} needs its own identity.`
    loopIds.add(loop.id)
    const errors = loopVertexErrors(loop.vertices, vertexIds)
    if (errors.length) return errors[0]
  }
  const analysis = analyzeLoops([...loops])
  if (!analysis.valid) return analysis.errors[0]?.message ?? `The ${noun} outline is not valid.`
  const { oneOuter, holesOneDeep } = loopNesting(analysis)
  if (!oneOuter) return `A ${noun} has one outer outline; draw separate areas as separate ${noun}s.`
  if (!holesOneDeep) return `Holes in a ${noun} cannot contain further outlines.`
  return null
}

/** Segment overrides must be keyed by a vertex that starts a segment. */
export function segmentStyleErrors(
  value: unknown,
  startIds: readonly string[],
  label: string,
): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return [`Invalid ${label} segment styles`]
  const errors: string[] = []
  for (const [key, style] of Object.entries(value)) {
    if (!startIds.includes(key)) errors.push(`${label} segment style does not start a segment`)
    errors.push(...lineStyleErrors(style, `${label} segment`))
  }
  return errors
}

export const SKETCH_DIMENSION_KINDS = [
  'linear',
  'length',
  'angular',
  'radius',
  'diameter',
  'arc-length',
] as const
export type SketchDimensionKind = (typeof SKETCH_DIMENSION_KINDS)[number]

/**
 * What a sketch dimension measures from or to:
 * - `segment`: a segment of the record's own sketch, by its chain and start vertex;
 * - `vertex`: a vertex of the record's own sketch;
 * - `external`: a straight line outside the sketch (a wall edge, a family plane trace, a face of
 *   another part, a segment of another sketch record). `ref` is the consumer's own key for it, the
 *   one its session snap segments carry (`family-plane:<id>`); only the consumer reads it and
 *   resolves it to a line in the sketch plane.
 */
export type SketchDimensionRef =
  | ({ kind: 'segment' } & SketchSegmentRef)
  | { kind: 'vertex'; chainId: string; vertexId: string }
  | { kind: 'external'; ref: string }
export const SKETCH_DIMENSION_REF_KINDS = ['segment', 'vertex', 'external'] as const
const SKETCH_DIMENSION_REF_KEYS = {
  segment: keysOf<Extract<SketchDimensionRef, { kind: 'segment' }>>()([
    'kind',
    'chainId',
    'startVertexId',
  ]),
  vertex: keysOf<Extract<SketchDimensionRef, { kind: 'vertex' }>>()([
    'kind',
    'chainId',
    'vertexId',
  ]),
  external: keysOf<Extract<SketchDimensionRef, { kind: 'external' }>>()(['kind', 'ref']),
} as const

/**
 * A dimension drawn on a sketch and saved with its record, in sketch-plane millimeters. No value is
 * saved: it is measured from the geometry (`measureSketchDimension`). IDs are unique within the
 * owning record.
 * - `linear`: `a` and `b` are two parallel segments, a vertex and a segment, or two vertices with
 *   `axis`. Only `a` may be `external`, and then `b` is a segment or a vertex; a family's
 *   dimension may also run between two outside references (two of its planes, or two of its
 *   parallel angled lines, schema 56), and between two vertices on one angled line without `axis`
 *   (along that line).
 * - `length`: `a` is the segment, `anchorEnd` its fixed end; no `b`.
 * - `angular`: `a` and `b` are two segments of the sketch that are not parallel; in a family also
 *   two outside references, an angled line and a plane or another line (schema 56).
 * - `radius`, `diameter` (schema 27, with sketch curves): `a` is an arc segment (a vertex whose
 *   `curve` is an arc); no `b`. On a circle (two arcs of bulge ±1) it measures the circle.
 * - `arc-length` (schema 33, dimension types): `a` is an arc segment; no `b`. On a circle it
 *   measures the circumference.
 *
 * A curved segment is a reference of `radius`, `diameter` and `arc-length` only: `linear`,
 * `length` and `angular` take its end vertices (`vertex` references), never the segment.
 */
export interface SketchDimension {
  id: string
  kind: SketchDimensionKind
  /** The anchor: stays when a value is typed. */
  a: SketchDimensionRef
  /** The side that moves. Absent for `length`. */
  b?: SketchDimensionRef
  /** `length` only: the end of segment `a` that stays (`start` is its start vertex). */
  anchorEnd?: 'start' | 'end'
  /** `linear` between two vertices only: the sketch axis measured along. */
  axis?: 'x' | 'y'
  /**
   * Where the dimension line sits. `linear` and `length`: its signed offset from the anchor's
   * witness point, across the measured direction (`offsetDirection` of the measure). `angular`:
   * the arc radius, above zero. `radius` and `diameter`: the leader's angle about the arc's centre
   * in radians (despite the name), from the direction of the arc's midpoint, positive towards the
   * segment's end vertex; within ±π (a circle's leader may go round the whole circle; an arc's is
   * drawn within the arc). `arc-length`: the signed offset of the dimension arc from the curve,
   * positive away from the centre.
   */
  placementMm: number
  /**
   * Schema 51, a family's dimensions only (a 2D family's `dimensions`, a 3D child's
   * `sketchDimensions`): the id of a parameter of the owning family the dimension is labelled with,
   * of kind `angle` for `angular` and `length` for every other kind.
   */
  label?: string
  /**
   * Constraint locks (schema 52; schema 51's `locked`, renamed by `upgradeConstraintFields51`), a
   * family's dimensions only: the distance is held. A `linear` (or `length`) dimension along a
   * family axis without a `label`, whose moved side is bound to a plane measured `from` the
   * anchor's plane with a literal offset (`familyConstraintErrors` in
   * `src/model/family/constraints.ts`). Schema 56: also a dimension of one of the four angled-line
   * forms, an angular one included; it then holds the literal driver of its line or point
   * (`lineDimensions` in `src/model/family/reference-lines.ts`).
   */
  constrained?: true
  /**
   * Schema 51, a family's dimensions only: EQ. Every dimension of the same owner (the list it is
   * saved in) and kind with the same group is meant equal; at least two. With constraint locks
   * (wave C), one string of linear dimensions whose inner references are bound to planes that sit
   * `between` its two ends.
   */
  equalGroup?: string
  /**
   * Moved text (schema 139): the text's offset from its default place in sketch-plane millimetres,
   * in the dimension's own frame; absent = default.
   */
  textOffset?: DimensionTextOffset
  /**
   * The label (schema 140, DLB6, DLB18): literal text with references (`[value]`), the syntax of
   * `annotation-label.ts`; absent `[value]`, empty draws only the line. `label` is the family
   * parameter, not this.
   */
  labelText?: string
  /** DLB7: the value a `labelText` without `[value]` was written at (the stale guard). */
  labelReference?: LabelReference
  /** DLB5, DLB17: the text's leader shape, or never; absent Line (no type to follow). */
  textLeader?: LabelLeaderOverride
  /** DLB20: the label's look; absent fields the system's (no sentinels here). */
  text?: DimensionLabelLook
}
export const SKETCH_DIMENSION_KEYS = keysOf<SketchDimension>()([
  'id',
  'kind',
  'a',
  'b',
  'anchorEnd',
  'axis',
  'placementMm',
  'label',
  'constrained',
  'equalGroup',
  'textOffset',
  'labelText',
  'labelReference',
  'textLeader',
  'text',
])

/**
 * The chains a dimension's own references are checked against (a loop is a closed chain). Only the
 * ids are read, so a profile vertex of a 3D object (coordinates as `Value`s) is a vertex here too.
 */
export type SketchDimensionChains = readonly {
  id: string
  vertices: readonly { id: string; x?: unknown; y?: unknown; curve?: { kind?: unknown } }[]
  closed: boolean
}[]

/** Dimension kinds that measure a curve (an arc) rather than straight references. */
export const isCurveSketchDimensionKind = (
  kind: unknown,
): kind is 'radius' | 'diameter' | 'arc-length' =>
  kind === 'radius' || kind === 'diameter' || kind === 'arc-length'

/** Curve kinds placed by a leader angle about the centre (`placementMm` within ±π). */
export const isRadialSketchDimensionKind = (kind: unknown): kind is 'radius' | 'diameter' =>
  kind === 'radius' || kind === 'diameter'

/**
 * The curve kind of the segment a reference names (`arc`, `half-ellipse`), `null` when it is
 * straight, `undefined` when it is not an own segment that exists. Only `curve.kind` is read, so a
 * profile curve (values as `Value`s) is read the same way.
 */
export function sketchDimensionRefCurve(
  ref: unknown,
  chains: SketchDimensionChains,
): string | null | undefined {
  if (!isPlainObject(ref) || ref.kind !== 'segment') return undefined
  const chain = chains.find((entry) => entry.id === ref.chainId)
  const vertex = chain?.vertices.find((entry) => entry.id === ref.startVertexId)
  if (!vertex) return undefined
  const kind = vertex.curve?.kind
  return typeof kind === 'string' ? kind : null
}

/** Same reference (same segment, vertex or outside key). */
export function sameSketchDimensionRef(a: SketchDimensionRef, b: SketchDimensionRef): boolean {
  if (a.kind === 'segment')
    return b.kind === 'segment' && a.chainId === b.chainId && a.startVertexId === b.startVertexId
  if (a.kind === 'vertex')
    return b.kind === 'vertex' && a.chainId === b.chainId && a.vertexId === b.vertexId
  return b.kind === 'external' && a.ref === b.ref
}

/** Errors of one reference; its kind when the shape is valid, so the caller can check the pairing. */
function sketchDimensionRefErrors(
  value: unknown,
  chains: SketchDimensionChains,
  errors: string[],
): SketchDimensionRef['kind'] | null {
  if (!isPlainObject(value) || !isOneOf(SKETCH_DIMENSION_REF_KINDS, value.kind)) {
    errors.push('Invalid sketch dimension reference')
    return null
  }
  for (const key of unsupportedKeys(value, SKETCH_DIMENSION_REF_KEYS[value.kind]))
    errors.push(`Unsupported sketch dimension reference field ${key}`)
  if (value.kind === 'external') {
    if (!safeSketchId(value.ref)) {
      errors.push('Invalid sketch dimension outside reference')
      return null
    }
    return 'external'
  }
  const vertexId = value.kind === 'segment' ? value.startVertexId : value.vertexId
  if (!safeSketchId(value.chainId) || !safeSketchId(vertexId)) {
    errors.push('Invalid sketch dimension reference')
    return null
  }
  const chain = chains.find((entry) => entry.id === value.chainId)
  if (!chain) errors.push('Sketch dimension references a missing chain')
  else if (!chain.vertices.some((vertex) => vertex.id === vertexId))
    errors.push('Sketch dimension references a missing vertex')
  else if (
    value.kind === 'segment' &&
    !segmentStartIds(chain.vertices, chain.closed).includes(vertexId)
  )
    errors.push('Sketch dimension reference does not start a segment')
  return value.kind
}

/**
 * The family that owns a list of dimensions (schema 51: a 2D family's `dimensions`, a 3D child's
 * `sketchDimensions`, a 3D family's `faceDimensions`): its parameters, which a `label` names. Every
 * other owner (detail lines, filled regions, floors, joist systems, roofs) passes none.
 */
export interface FamilyDimensionOwner {
  parameters: readonly { id: string; kind: string }[]
}

/** The refusal of `label`, `constrained` or `equalGroup` on a dimension no family owns. */
export const FAMILY_DIMENSION_ONLY_MESSAGE = "Only a family's dimensions take a label or a lock"

/** The parameter kind a dimension of `kind` is labelled with: `angle` for `angular`, else `length`. */
export const dimensionLabelKind = (kind: string): 'angle' | 'length' =>
  kind === 'angular' ? 'angle' : 'length'

/**
 * Errors of the family fields of one dimension (`label`, `constrained`, `equalGroup`),
 * of kind `kind` (null when the kind itself is invalid): refused without an `owner`; with one,
 * `label` names a parameter of the owner of the kind `dimensionLabelKind` gives, `constrained`
 * is `true` and `equalGroup` a non-empty string. What a constraint needs of the
 * family's planes is `familyConstraintErrors`' (`src/model/family/constraints.ts`). The group's members are `equalGroupErrors`'.
 */
export function familyDimensionFieldErrors(
  value: Record<string, unknown>,
  kind: string | null,
  owner: FamilyDimensionOwner | undefined,
): string[] {
  const present = ['label', 'constrained', 'equalGroup'].some((key) => value[key] !== undefined)
  if (!present) return []
  if (!owner) return [FAMILY_DIMENSION_ONLY_MESSAGE]
  const errors: string[] = []
  if (value.label !== undefined) {
    const parameter =
      typeof value.label === 'string'
        ? owner.parameters.find((entry) => entry.id === value.label)
        : undefined
    if (!parameter) errors.push('Dimension label names no parameter of the family')
    else if (kind && parameter.kind !== dimensionLabelKind(kind))
      errors.push(
        kind === 'angular'
          ? 'An angular dimension is labeled with an angle parameter'
          : 'This dimension is labeled with a length parameter',
      )
  }
  if (value.constrained !== undefined && value.constrained !== true)
    errors.push('Invalid dimension constraint')
  if (
    value.equalGroup !== undefined &&
    (typeof value.equalGroup !== 'string' || !value.equalGroup.trim())
  )
    errors.push('Invalid dimension equal group')
  return errors
}

/**
 * Errors of the EQ groups of one owner's dimensions: every group is shared by at least two
 * dimensions, all of one kind. Entries that are not objects or have no group are skipped.
 */
export function equalGroupErrors(list: readonly unknown[]): string[] {
  const groups = new Map<string, unknown[]>()
  for (const entry of list) {
    if (!isPlainObject(entry) || typeof entry.equalGroup !== 'string' || !entry.equalGroup.trim())
      continue
    groups.set(entry.equalGroup, [...(groups.get(entry.equalGroup) ?? []), entry.kind])
  }
  const errors: string[] = []
  for (const [group, kinds] of groups) {
    if (kinds.length < 2) errors.push(`Equal group ${group} needs at least two dimensions`)
    else if (new Set(kinds).size > 1) errors.push(`Equal group ${group} mixes dimension kinds`)
  }
  return errors
}

/**
 * `dimensions` without the EQ groups `equalGroupErrors` would refuse (fewer than two members, mixed
 * kinds): their members lose `equalGroup`. For writes that may have dropped a group's other member.
 * Returns new objects only where it changed one.
 */
export function withValidEqualGroups<T extends { kind: string; equalGroup?: string }>(
  dimensions: readonly T[],
): T[] {
  const members = new Map<string, Set<string>>()
  const counts = new Map<string, number>()
  for (const entry of dimensions) {
    if (entry.equalGroup === undefined) continue
    counts.set(entry.equalGroup, (counts.get(entry.equalGroup) ?? 0) + 1)
    members.set(entry.equalGroup, (members.get(entry.equalGroup) ?? new Set()).add(entry.kind))
  }
  return dimensions.map((entry) => {
    const group = entry.equalGroup
    if (group === undefined || (counts.get(group)! >= 2 && members.get(group)!.size === 1))
      return entry
    const { equalGroup: _dropped, ...rest } = entry
    return rest as T
  })
}

/**
 * Strict validation of one sketch dimension against the chains of its record: kind, fields, the
 * references each kind takes, and own references that name an existing chain, vertex and segment.
 * An outside reference is checked for its shape only: one that no longer resolves is kept and
 * shown as "Reference missing". IDs are unique within `seen` (shared across a record). `label`,
 * `constrained` and `equalGroup` only with a family `owner` (`familyDimensionFieldErrors`).
 */
export function sketchDimensionErrors(
  value: unknown,
  chains: SketchDimensionChains,
  seen: Set<string> = new Set(),
  owner?: FamilyDimensionOwner,
): string[] {
  if (!isPlainObject(value)) return ['Invalid sketch dimension']
  const errors: string[] = []
  for (const key of unsupportedKeys(value, SKETCH_DIMENSION_KEYS))
    errors.push(`Unsupported sketch dimension field ${key}`)
  if (!safeSketchId(value.id)) errors.push('Invalid sketch dimension identity')
  else if (seen.has(value.id)) errors.push('Duplicate sketch dimension identity')
  else seen.add(value.id)
  const kind = isOneOf(SKETCH_DIMENSION_KINDS, value.kind) ? value.kind : null
  if (!kind) errors.push('Invalid sketch dimension kind')
  if (
    !isFiniteNumber(value.placementMm) ||
    (kind === 'angular' && value.placementMm <= 0) ||
    (isRadialSketchDimensionKind(kind) && Math.abs(value.placementMm) > Math.PI)
  )
    errors.push('Invalid sketch dimension placement')
  if (value.textOffset !== undefined && !isDimensionTextOffset(value.textOffset))
    errors.push('Invalid sketch dimension text offset')
  errors.push(...dimensionLabelFieldErrors(value))
  if (value.text !== undefined) errors.push(...dimensionLabelLookErrors(value.text))
  const a = sketchDimensionRefErrors(value.a, chains, errors)
  const b = value.b === undefined ? null : sketchDimensionRefErrors(value.b, chains, errors)
  errors.push(...familyDimensionFieldErrors(value, kind, owner))
  if (!kind) return errors

  if (isCurveSketchDimensionKind(kind)) {
    const label = kind === 'arc-length' ? 'An arc-length' : 'A radius or diameter'
    if (value.b !== undefined) errors.push(`${label} dimension has no second reference`)
    if (value.anchorEnd !== undefined) errors.push('Sketch dimension anchor end does not apply')
    const curve = a === 'segment' ? sketchDimensionRefCurve(value.a, chains) : undefined
    if (a && (a !== 'segment' || curve === null)) errors.push(`${label} dimension measures an arc`)
    else if (curve === 'half-ellipse')
      errors.push(
        kind === 'arc-length' ? 'A half-ellipse has no arc length' : 'A half-ellipse has no radius',
      )
  } else if (kind === 'length') {
    if (value.b !== undefined) errors.push('A length dimension has no second reference')
    if (a && a !== 'segment') errors.push('A length dimension measures one segment')
    if (!isOneOf(['start', 'end'], value.anchorEnd))
      errors.push('Invalid sketch dimension anchor end')
  } else {
    if (value.b === undefined) errors.push('Sketch dimension needs a second reference')
    if (value.anchorEnd !== undefined) errors.push('Sketch dimension anchor end does not apply')
    // Two outside references: a family's linear dimension between two of its planes (schema 56,
    // reference lines); the owner checks that both name a plane.
    // A family's angular dimension may also run between two outside references (an angled line and
    // a plane or another line, schema 56); the owner checks what they name.
    if (b === 'external' && !(a === 'external' && owner))
      errors.push('An outside reference must be the anchor')
    const outsideAngle = kind === 'angular' && !!owner && a === 'external' && b === 'external'
    if (kind === 'angular' && !outsideAngle && ((a && a !== 'segment') || (b && b !== 'segment')))
      errors.push('An angular dimension measures two segments')
    if (
      a &&
      b &&
      sameSketchDimensionRef(value.a as SketchDimensionRef, value.b as SketchDimensionRef)
    )
      errors.push('Sketch dimension references must differ')
  }
  // A curved segment is a reference of the curve kinds only; the others take its end points.
  if (
    !isCurveSketchDimensionKind(kind) &&
    [a === 'segment' ? value.a : null, b === 'segment' ? value.b : null].some(
      (ref) => ref && typeof sketchDimensionRefCurve(ref, chains) === 'string',
    )
  )
    errors.push('A curved segment is a sketch dimension reference by its end points only')
  // Only two vertices leave the measured direction open; every other pair takes it from a line.
  // A family's dimension between two points on one angled line runs along that line and saves no
  // axis (schema 56); the owner checks that both points lie on one line.
  const needsAxis = kind === 'linear' && a === 'vertex' && b === 'vertex'
  const alongLine = needsAxis && !!owner && value.axis === undefined
  if (needsAxis && !alongLine && !isOneOf(['x', 'y'], value.axis))
    errors.push('Invalid sketch dimension axis')
  if (!needsAxis && value.axis !== undefined) errors.push('Sketch dimension axis does not apply')
  return errors
}

/**
 * Strict validation of a record's optional sketch dimension list; ids unique within the list. With
 * a family `owner` (schema 51) the dimensions may carry `label`, `constrained` and `equalGroup`, and
 * the list's EQ groups are checked (`equalGroupErrors`).
 */
export function sketchDimensionListErrors(
  value: unknown,
  chains: SketchDimensionChains,
  owner?: FamilyDimensionOwner,
): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) return ['Invalid sketch dimensions']
  const seen = new Set<string>()
  const errors = value.flatMap((dimension) => sketchDimensionErrors(dimension, chains, seen, owner))
  if (owner) errors.push(...equalGroupErrors(value))
  return errors
}
