/**
 * A family child's sketch domain: a sweep's `path` and section `profile` (absent: `profile`), a
 * blend's `top` section (the base is `profile`) and a swept blend's `end` section (BL11). Schema
 * `BLEND_SCHEMA` adds `top` and `end`.
 */
export const FAMILY_SKETCH_DOMAINS = ['path', 'profile', 'top', 'end'] as const
export type FamilySketchDomain = (typeof FAMILY_SKETCH_DOMAINS)[number]
/** Shared relationship intent. Domain adapters own geometry; these contracts own no solver. */
export type RelationshipUnit = 'mm' | 'deg' | 'scalar'

/** Scope never duplicates the existing parameter's type/instance declaration. */
export type RelationshipScope =
  | { kind: 'family-definition'; familyId: string }
  | { kind: 'family-profile'; familyId: string; childId: string; domain?: FamilySketchDomain }
  | { kind: 'family-assembly'; familyId: string }
  | { kind: 'model' }

export type ReferenceOwner =
  | { kind: 'family'; familyId: string }
  | { kind: 'child'; familyId: string; childId: string }
  | { kind: 'part'; familyId: string; partId: string }
  | { kind: 'group'; familyId: string; groupId: string }
  | { kind: 'model'; recordId: string }

export type ReferenceFrame =
  | { kind: 'family'; familyId: string }
  | { kind: 'sketch'; familyId: string; childId: string; domain?: FamilySketchDomain }
  | { kind: 'group'; familyId: string; groupId: string }
  | { kind: 'model' }

/** Stable ids address authored features, never a triangle or position in a list. */
export interface SemanticReference {
  owner: ReferenceOwner
  feature: {
    kind: 'point' | 'edge' | 'curve' | 'plane' | 'axis' | 'connection' | 'face'
    id: string
  }
  frame: ReferenceFrame
  /** Stable nested-instance/array-copy ids from outermost to innermost. */
  occurrence?: readonly string[]
}

/** Values are in product units. Numerical adapters convert once at their boundary. */
export type RelationshipSource =
  | { kind: 'literal'; value: number; unit: RelationshipUnit }
  | { kind: 'parameter'; parameterId: string }
  | { kind: 'formula'; expression: string; references?: Record<string, string> }

interface RelationshipBase {
  id: string
  scope: RelationshipScope
}

/** Independent output channel. Scope comes from its owner, not duplicated parameter metadata. */
export interface RelationshipChannel {
  owner: ReferenceOwner
  frame: ReferenceFrame
  quantity: 'translation' | 'rotation' | 'coordinate' | 'construction'
  component: string
  occurrence?: readonly string[]
}

export interface AttachmentOffset {
  channel: RelationshipChannel
  source: RelationshipSource
}

/** Whole-part following and boundary following declare different output channels. */
export interface AttachmentRelationship extends RelationshipBase {
  mode: 'directed'
  kind: 'attachment'
  subject: SemanticReference
  target: SemanticReference
  drives: readonly [RelationshipChannel, ...RelationshipChannel[]]
  offsets: readonly AttachmentOffset[]
  /** Annotation identity only; scalar authority remains on offsets. */
  dimensionId?: string
  /** Authored solid-feature following; remaining sliding/orientation freedom stays explicit. */
  geometry?: {
    freedom: 'face-slide' | 'edge-slide' | 'point'
    offset: RelationshipSource
  }
}

/** The construction or pose input a driving 3D dimension changes. */
export type SpatialDimensionDrive =
  | { kind: 'extrusion-end'; childId: string }
  | { kind: 'frame-translation'; frameId: string }
  | { kind: 'frame-rotation'; frameId: string }

/**
 * A 3D measurement between two authored features. With `drive` it explicitly names the construction
 * or pose input it changes and `drives` holds that one channel; without it (measure-only, saved
 * from schema 94) it only measures, `drives` is empty and `source` is the value last measured
 * (never enforced).
 */
export interface SpatialDimensionRelationship extends RelationshipBase {
  mode: 'directed'
  kind: 'spatial-dimension'
  anchor: SemanticReference
  moving: SemanticReference
  measurement:
    | { kind: 'linear'; direction: readonly [number, number, number] }
    | {
        kind: 'angular'
        axis: readonly [number, number, number]
        pivot: readonly [number, number, number]
        pivotReference?: SemanticReference
      }
  /** Absent on a measure-only dimension. */
  drive?: SpatialDimensionDrive
  source: RelationshipSource
  dimensionId: string
  annotationOffsetMm: number
  /** The drive's one channel; empty when there is no drive. */
  drives: readonly [] | readonly [RelationshipChannel]
}

/** A spatial dimension that changes an input (has a drive). */
export type DrivingSpatialDimensionRelationship = SpatialDimensionRelationship & {
  drive: SpatialDimensionDrive
  drives: readonly [RelationshipChannel]
}

export const isDrivingSpatialDimension = (
  relationship: SpatialDimensionRelationship,
): relationship is DrivingSpatialDimensionRelationship => relationship.drive !== undefined

export interface DrivingRelationship extends RelationshipBase {
  mode: 'directed'
  kind: 'aligned' | 'distance'
  anchor: SemanticReference
  moving: SemanticReference
  axis: SemanticReference
  source: RelationshipSource
  drives: readonly [RelationshipChannel]
  dimensionId?: string
}

/** Equal spacing between end anchors is distinct from equal sketch edge lengths. */
export interface EqualSpacingRelationship extends RelationshipBase {
  mode: 'directed'
  kind: 'equal-spacing'
  anchors: readonly [SemanticReference, SemanticReference]
  moving: readonly [SemanticReference, ...SemanticReference[]]
  drives: readonly [RelationshipChannel, ...RelationshipChannel[]]
  dimensionIds: readonly string[]
}

export type DirectedRelationship =
  | AttachmentRelationship
  | SpatialDimensionRelationship
  | DrivingRelationship
  | EqualSpacingRelationship

export interface CoincidentRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'coincident'
  points: readonly [SemanticReference, SemanticReference]
}

export interface EdgeOrientationRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'horizontal' | 'vertical'
  edge: SemanticReference
}

export interface EdgePairRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'parallel' | 'perpendicular' | 'equal-length'
  edges: readonly [SemanticReference, SemanticReference]
}

export interface SketchDrivingRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'length' | 'distance' | 'angle'
  anchor: SemanticReference
  moving: SemanticReference
  source: RelationshipSource
  /**
   * The annotation that shows it. Absent only on a family-definition loop relation
   * (`LOOP_RELATIONS_SCHEMA`): a held sketch dimension no annotation shows (Revit's hidden `0x10`
   * sketch dimensions).
   */
  dimensionId?: string
}

/** Signed projection in the owning sketch frame; roles never imply grounding. */
export interface ProjectedDistanceRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'projected-distance'
  anchor: SemanticReference
  moving: SemanticReference
  direction: { kind: 'sketch-axis'; axis: 'x' | 'y' }
  source: RelationshipSource
  dimensionId: string
}

export interface CurveDrivingRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'radius' | 'diameter'
  curve: SemanticReference
  source: RelationshipSource
  /** As `SketchDrivingRelationship.dimensionId`: absent only on a family-definition loop relation. */
  dimensionId?: string
}

export interface RigidRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'rigid'
  connections: readonly [SemanticReference, SemanticReference]
}

export interface HingeRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'hinge'
  connections: readonly [SemanticReference, SemanticReference]
  /** Absent leaves the declared hinge angle free. */
  source?: RelationshipSource
}

/**
 * A slide joint: the second connection's body travels along `direction` relative to the first's,
 * driven by `source` when present (else it stays at its drawn travel, or, on a closed loop of
 * joints, takes the travel the loop decides, FM4), solved with the other joints of its assembly.
 * Saved from schema 93; compiled in `src/families/relationships/assembly-slide.ts`.
 */
export interface SlideRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'slide'
  connections: readonly [SemanticReference, SemanticReference]
  /** The picked edge, axis, reference line or plane crossing the travel follows (FM5, FM29). */
  direction: SemanticReference
  /** Travel in mm; absent holds the slide at its drawn travel ("Fixed here", FM5) unless a loop decides it. */
  source?: RelationshipSource
  /** The travel's range in mm (FM5); a travel outside it is refused. */
  limits?: { minimum: RelationshipSource; maximum: RelationshipSource }
}

/**
 * Loop relations (schema `LOOP_RELATIONS_SCHEMA`): kinds saved only as family-definition loop
 * relations (`model/family/loop-relations.ts`), on a family's part points, part segments and
 * reference lines. A point on a straight segment, a reference line or an arc.
 */
export interface PointOnRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'point-on'
  point: SemanticReference
  /** A straight part segment (`edge`), a reference line (`axis`) or an arc segment (`curve`). */
  on: SemanticReference
}

/**
 * A straight part segment or reference line tangent to an arc anywhere (`tangent`); the side of
 * the arc's center is the one the saved type's geometry has (the solve starts there, FS6).
 */
export interface TangentRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'tangent'
  edge: SemanticReference
  curve: SemanticReference
}

/**
 * A straight part segment tangent to an arc where the arc ends (`point`, one of the arc's two end
 * points): the radius to that end is perpendicular to the segment, the end coincident with the
 * segment's line.
 */
export interface TangentAtEndRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'tangent-at-end'
  edge: SemanticReference
  curve: SemanticReference
  point: SemanticReference
}

/** Two arcs of equal radius. */
export interface EqualRadiusRelationship extends RelationshipBase {
  mode: 'simultaneous'
  kind: 'equal-radius'
  curves: readonly [SemanticReference, SemanticReference]
}

/** The kinds `LOOP_RELATIONS_SCHEMA` adds (never in an older file). */
export const LOOP_ONLY_RELATIONSHIP_KINDS = [
  'point-on',
  'tangent',
  'tangent-at-end',
  'equal-radius',
] as const

/** Geometric loops are permitted inside one declared simultaneous solve group. */
export type SimultaneousRelationship =
  | CoincidentRelationship
  | EdgeOrientationRelationship
  | EdgePairRelationship
  | SketchDrivingRelationship
  | ProjectedDistanceRelationship
  | CurveDrivingRelationship
  | RigidRelationship
  | HingeRelationship
  | SlideRelationship
  | PointOnRelationship
  | TangentRelationship
  | TangentAtEndRelationship
  | EqualRadiusRelationship

export type SketchRelationshipKind = Exclude<
  SimultaneousRelationship['kind'],
  'rigid' | 'hinge' | 'slide' | (typeof LOOP_ONLY_RELATIONSHIP_KINDS)[number]
>
export type Relationship = DirectedRelationship | SimultaneousRelationship

/** Transient resolved freedom, never silently turned into an additional saved relationship. */
export interface RelationshipFreedom {
  subject: SemanticReference
  kind: 'translation' | 'rotation' | 'sketch'
  axis?: SemanticReference
  label: string
}

export interface RelationshipDiagnostic {
  kind:
    | 'conflict'
    | 'missing-reference'
    | 'unsupported'
    | 'cycle'
    | 'invalid-result'
    | 'branch'
    | 'source'
  message: string
  relationshipIds: readonly string[]
  references: readonly SemanticReference[]
}

/** Independently measured result. The owning domain supplies required checks and tolerances. */
export interface RelationshipResidual {
  relationshipId: string
  checkId: string
  kind: 'length' | 'angle' | 'coincidence' | 'source' | 'orientation'
  value: number
  unit: RelationshipUnit
}

/** Structural identity is independent of object property insertion order and delimiters in ids. */
function ownerKey(owner: ReferenceOwner): readonly unknown[] {
  if (owner.kind === 'model') return [owner.kind, owner.recordId]
  const member =
    owner.kind === 'child'
      ? owner.childId
      : owner.kind === 'part'
        ? owner.partId
        : owner.kind === 'group'
          ? owner.groupId
          : null
  return [owner.kind, owner.familyId, member]
}

function frameKey(frame: ReferenceFrame): readonly unknown[] {
  if (frame.kind === 'model') return [frame.kind]
  // `profile` (or absent) keeps the key it had before sketch domains.
  if (frame.kind === 'sketch' && frame.domain !== undefined && frame.domain !== 'profile')
    return [frame.kind, frame.familyId, frame.childId, frame.domain]
  return [
    frame.kind,
    frame.familyId,
    frame.kind === 'sketch' ? frame.childId : frame.kind === 'group' ? frame.groupId : null,
  ]
}

export function semanticReferenceKey(reference: SemanticReference): string {
  return JSON.stringify([
    ownerKey(reference.owner),
    reference.feature.kind,
    reference.feature.id,
    frameKey(reference.frame),
    reference.occurrence ?? [],
  ])
}

export function relationshipChannelKey(channel: RelationshipChannel): string {
  return JSON.stringify([
    ownerKey(channel.owner),
    frameKey(channel.frame),
    channel.quantity,
    channel.component,
    channel.occurrence ?? [],
  ])
}
