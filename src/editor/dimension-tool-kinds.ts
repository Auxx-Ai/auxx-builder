/**
 * The Kind choice of the Dimension tool: Linear (the default, today's dimension), Angular, Radius,
 * Diameter and Arc length. The same choice drives the DI annotation in views and the sketch DI in
 * sketch sessions. `DI` always starts in Linear; the value stays while the tool stays on (Repeat),
 * and a change mid-pick clears the picks.
 */
export const DIMENSION_TOOL_KINDS = [
  'linear',
  'angular',
  'radius',
  'diameter',
  'arc-length',
] as const
export type DimensionToolKind = (typeof DIMENSION_TOOL_KINDS)[number]

/** What `DI` starts in, and every start that names no kind. */
export const DEFAULT_DIMENSION_TOOL_KIND: DimensionToolKind = 'linear'

/** The Kind field's labels. */
export const DIMENSION_TOOL_KIND_LABELS: Readonly<Record<DimensionToolKind, string>> = {
  linear: 'Linear',
  angular: 'Angular',
  radius: 'Radius',
  diameter: 'Diameter',
  'arc-length': 'Arc length',
}

/** The view component each kind creates in a view. */
export const DIMENSION_TOOL_COMPONENT_TYPES: {
  readonly [K in DimensionToolKind]: `${K}-dimension`
} = {
  linear: 'linear-dimension',
  angular: 'angular-dimension',
  radius: 'radius-dimension',
  diameter: 'diameter-dimension',
  'arc-length': 'arc-length-dimension',
}

export const isDimensionToolKind = (value: unknown): value is DimensionToolKind =>
  (DIMENSION_TOOL_KINDS as readonly unknown[]).includes(value)

/** The kinds whose one pick is an arc or a circle. */
export const isCurveDimensionToolKind = (
  type: DimensionToolKind,
): type is 'radius' | 'diameter' | 'arc-length' =>
  type === 'radius' || type === 'diameter' || type === 'arc-length'

/** The bar field's key (`TypedInput.field`, the insertion bar's `dimension` kind). */
export const DIMENSION_KIND_FIELD = 'dimensionKind'

/** Refusals and prompts the two tools share. */
export const DIMENSION_KIND_MESSAGES = Object.freeze({
  parallel: 'Pick a line that is not parallel.',
  halfEllipse: 'A half-ellipse has no radius.',
  halfEllipseLength: 'A half-ellipse has no arc length.',
  noArcs: 'No arcs to dimension in this view.',
  noRebarShapeArcs:
    "No arcs to dimension: the shape's bends are rounded by the bar type's bend diameter. Draw an Arc to dimension a radius.",
  noLines: 'No lines to dimension in this view.',
  sameLine: 'Pick a second line of the angle.',
  notParallel: 'Pick a line parallel to the first, or a point.',
  arcFace:
    'A curved wall face takes a Radius, Diameter or Arc length dimension, not a straight one.',
})

/** The refusal of a half-ellipse picked for `kind` (radius and diameter, or arc length). */
export const halfEllipseMessage = (kind: 'radius' | 'diameter' | 'arc-length') =>
  kind === 'arc-length'
    ? DIMENSION_KIND_MESSAGES.halfEllipseLength
    : DIMENSION_KIND_MESSAGES.halfEllipse
