/**
 * The saved option values whose gallery pictures (`src/ui/gallery-pictures`) the open code draws,
 * in a module without imports: the modules that own the options re-export them, and themselves
 * reach the closed design model.
 */

/**
 * The shapes an arrowhead draws: today's leader arrow, dot and target (a circle with a cross) and
 * the dimension tick. "No arrowhead" is no record and no shape: a reference saves `NO_ARROWHEAD`.
 */
export const ARROWHEAD_SHAPES = ['arrow', 'dot', 'target', 'tick'] as const
export type ArrowheadShape = (typeof ARROWHEAD_SHAPES)[number]

export const JOIN_BEHAVIORS = ['automatic', 'manual', 'never'] as const
export type JoinBehavior = (typeof JOIN_BEHAVIORS)[number]

/**
 * `wall` is a wall dormer (mockup 6.1): a gable dormer whose front stands on the house wall, at the
 * roof's outline, and interrupts the eave. Its `setbackMm` is always 0.
 */
export const DORMER_SHAPES = ['gable', 'hip', 'shed', 'wall'] as const
export type DormerShape = (typeof DORMER_SHAPES)[number]

/**
 * The centre segment of a gridline (DH3, DH13): the whole line in one pen (`continuous`), only
 * `endSegmentPaperMm` at each end (`ends-only`), or the ends in the type's pen and the centre in
 * `centreLine` (`custom`).
 */
export const GRIDLINE_CENTRES = ['continuous', 'ends-only', 'custom'] as const
export type GridlineCentre = (typeof GRIDLINE_CENTRES)[number]

export const REBAR_LAYOUT_RULES = [
  'single',
  'fixed-number',
  'maximum-spacing',
  'number-with-spacing',
  'minimum-clear-spacing',
] as const
export type RebarLayoutRule = (typeof REBAR_LAYOUT_RULES)[number]

export const REBAR_CAGE_KINDS = [
  'beam',
  'column',
  'footing',
  'wall',
  'wall-corner',
  'slab',
] as const
export type RebarCageKind = (typeof REBAR_CAGE_KINDS)[number]

export const CAGE_HOST_FACES = ['top', 'bottom', 'left', 'right', 'start', 'end'] as const
export type CageHostFace = (typeof CAGE_HOST_FACES)[number]

export const REBAR_PLACEMENT_ORIENTATIONS = [
  'work-plane',
  'parallel-cover',
  'perpendicular-cover',
] as const
export type RebarPlacementOrientation = (typeof REBAR_PLACEMENT_ORIENTATIONS)[number]

/** Where the tools put bars through a host's depth from the entered or picked face (Revit's Placement Plane). */
export const REBAR_PLACEMENT_PLANES = ['near-cover', 'far-cover', 'center'] as const
export type RebarPlacementPlane = (typeof REBAR_PLACEMENT_PLANES)[number]

export type TemplateKind = 'custom' | 'rectangle' | 'l-shape'

/** The shapes of a template's ceiling (`TemplateCeiling`). */
export type TemplateCeilingKind = 'flat' | 'gable' | 'shed'

/** Bar-wrapping mode for `wrap-bars` placement (TOWER1 SW-08). */
export const CAGE_WRAP_BAR_MODES = [
  'closed-hoop',
  'continuous-l01',
  'hairpin-crosstie',
  'u-crosstie',
] as const
export type CageWrapBarMode = (typeof CAGE_WRAP_BAR_MODES)[number]

/** End-closure topology for continuous serpentine ties (W501 vs W507 vs W510). */
export const CAGE_WRAP_END_STYLES = ['closed-perimeter', 'open-interlocking', 'loops-only'] as const
export type CageWrapEndStyle = (typeof CAGE_WRAP_END_STYLES)[number]

/** The placements of a cage recipe line (`CageLinePlacement`). */
export type CageLinePlacementKind =
  | 'face'
  | 'perimeter'
  | 'perimeter-grid'
  | 'section-points'
  | 'circular-perimeter'
  | 'opening-edge'
  | 'dowel-grid'
  | 'beam-support-top'
  | 'wrap-bars'
  | 'diagonal-bundle'
  | 'support-band'
