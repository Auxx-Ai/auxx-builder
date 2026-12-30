/**
 * Layer joints: how each layer of a wall ends where the wall's top or base meets a floor or roof. A
 * layer end is a named face of the host plus a signed offset (LJ7); a joint type (category
 * `wall-joint`, kindless like framing types) holds rules that set the ends of the layers they
 * match; a wall type's layers carry default ends and the wall type names default joint types; each
 * wall may pick another joint type per end and override single layers (LJ6).
 *
 * Precedence for one layer at one end (`wallLayerEnds`), first found wins:
 *   1. the wall's override for that layer id (`Wall.joints[end].layers[layerId]`);
 *   2. the first matching rule of the joint type in effect (`Wall.joints[end].typeId`, else the
 *      wall type's `joints[end]`; `typeId: null` on the wall means "no joint type");
 *   3. the layer's own default (`Layer.ends[end]`, wall types only);
 *   4. `WALL_END` (the layer ends with the wall, as before schema 118).
 *
 * One geometry at every detail level (LJ1): the ends are model geometry; Coarse only stops drawing
 * the layer lines. Pure data: reads `model` only, never geometry. Where a layer's end names a host
 * face and the wall end meets no host, the layer ends with the wall (`building/wall-layer-ends.ts`
 * resolves faces to elevations).
 */
import type { LayerFunction } from './layer-functions'
import type { PlateRole } from './framing'

/** The two ends of a wall a joint can sit at. */
export const WALL_JOINT_ENDS = ['top', 'base'] as const
export type WallJointEnd = (typeof WALL_JOINT_ENDS)[number]

/**
 * The face of the host (the floor or roof the wall end meets) a layer ends on, or `wall`: the
 * wall's own resolved top or base (Attach Top, level, profile: whatever it is today).
 *
 * - `host-top` / `host-bottom`: the host's whole stack (a floor's finish top, its underside).
 * - `host-structure-top` / `host-structure-bottom`: the host's structural layers (`framing`,
 *   `slab`, `masonry`): from the top of the highest to the bottom of the lowest. A host without
 *   one reads its whole stack.
 */
export const LAYER_END_FACES = [
  'wall',
  'host-top',
  'host-structure-top',
  'host-structure-bottom',
  'host-bottom',
] as const
export type LayerEndFace = (typeof LAYER_END_FACES)[number]

/**
 * Where one layer ends. `offsetMm` is signed: positive runs past the face away from the wall's
 * body (up at the top, down at the base), negative stops short of it (LJ7).
 */
export interface LayerEnd {
  face: LayerEndFace
  offsetMm: number
}
export const WALL_END: Readonly<LayerEnd> = Object.freeze({ face: 'wall', offsetMm: 0 })

/** Default ends of one wall-type layer (`Layer.ends`); an absent end is `WALL_END`. */
export interface LayerEnds {
  top?: LayerEnd
  base?: LayerEnd
}

/**
 * Which layers of a wall a joint rule matches. `exterior` are the layers before the core (index 0
 * is the exterior face), `interior` those after it, `core` the one `framing` or `masonry` layer; a
 * coreless stack counts every layer as core. `function` narrows the side to one layer function.
 */
export const JOINT_RULE_SIDES = ['all', 'exterior', 'core', 'interior'] as const
export type JointRuleSide = (typeof JOINT_RULE_SIDES)[number]
export interface JointRule extends LayerEnd {
  side: JointRuleSide
  function?: LayerFunction
}

/**
 * What the wall framing generator reads from a joint: the joint type beats the framing type for the
 * plates at its end.
 */
export interface JointFraming {
  /** Plates at this end of the wall's framing (a double top plate: 2). */
  plates?: number
  /** Schema 119 (WF7): the role of those plates; absent: `plate`. */
  plateRole?: PlateRole
  /**
   * Schema 124: their beam type; null or absent: the framing type's plate member. Schema 119 to 123
   * saved a profile (`plateProfile`).
   */
  plateTypeId?: string | null
  /** Where the host's rim or band member sits across the wall. */
  rim?: 'core-exterior' | 'core-interior' | 'none'
  /** The wall's framing bears on (base) or carries (top) the host's structure. */
  bearing?: boolean
}

/** Which wall ends a joint type is offered for. */
export const JOINT_TYPE_ENDS = ['top', 'base', 'both'] as const
export type JointTypeEnd = (typeof JOINT_TYPE_ENDS)[number]

/** Parameters of a joint type (`WallJointType.parameters`). */
export interface WallJointTypeParameters {
  end: JointTypeEnd
  /** First match wins; a layer no rule matches keeps its own default end. */
  rules: JointRule[]
  framing?: JointFraming
}

/** One end's joint on a wall (`Wall.joints.top` / `.base`). */
export interface WallJoint {
  /** A `wall-joint` type id; `null`: no joint type at this end; absent: the wall type's. */
  typeId?: string | null
  /** Per-layer overrides by the wall type's layer id (`l1`, `l2`, …). */
  layers?: Record<string, LayerEnd>
}
export interface WallJoints {
  top?: WallJoint
  base?: WallJoint
}

/** Default joint types of a wall type (`WallType.joints`): `wall-joint` type ids per end. */
export interface WallTypeJoints {
  top?: string
  base?: string
}

/** Where a resolved end came from, for the UI (an override shows Reset). */
export type LayerEndSource = 'override' | 'joint' | 'layer' | 'default'

export interface ResolvedLayerEnd extends LayerEnd {
  source: LayerEndSource
}

/** One layer's resolved ends, in the wall type's stack order (index 0 = exterior). */
export interface WallLayerEnds {
  layerId: string
  index: number
  function: LayerFunction
  top: ResolvedLayerEnd
  base: ResolvedLayerEnd
}

/** Whether a joint type serving `typeEnd` is offered at wall end `end`. */
export const jointTypeFitsEnd = (typeEnd: JointTypeEnd, end: WallJointEnd): boolean =>
  typeEnd === 'both' || typeEnd === end

/** The largest offset of a layer end from its face, either way (3 m). */
export const MAX_LAYER_END_OFFSET_MM = 3000

/** Saved keys of the joint records (strict keys in validation). */
export const LAYER_END_KEYS = ['face', 'offsetMm'] as const
export const LAYER_ENDS_KEYS = WALL_JOINT_ENDS
export const JOINT_RULE_KEYS = ['side', 'function', 'face', 'offsetMm'] as const
export const JOINT_FRAMING_KEYS = ['plates', 'plateRole', 'plateTypeId', 'rim', 'bearing'] as const
export const JOINT_FRAMING_RIMS = ['core-exterior', 'core-interior', 'none'] as const
export const WALL_JOINT_TYPE_PARAMETER_KEYS = ['end', 'rules', 'framing'] as const
export const WALL_JOINT_KEYS = ['typeId', 'layers'] as const
/** Most rules in one joint type; most plates a joint's framing names. */
export const MAX_JOINT_RULES = 20
export const MAX_JOINT_PLATES = 4

/** The refusals of the layer joint rules, readable as they are. */
export const WALL_JOINT_MESSAGES = Object.freeze({
  face: 'Choose where the layer ends: the wall, the host top or bottom, or its structure.',
  offset: `Enter an offset within ${MAX_LAYER_END_OFFSET_MM} mm of the face.`,
  endKeys: 'A layer end holds a face and an offset only.',
  layerEnds: 'Layer ends are set for the top and base only.',
  wallLayersOnly: 'Only a wall layer has layer ends.',
  jointEnd: 'Choose the wall ends the joint type serves: top, base or both.',
  rules: `A joint type holds 0 to ${MAX_JOINT_RULES} rules.`,
  ruleSide: 'Choose the layers a rule matches: all, exterior, core or interior.',
  ruleFunction: 'Choose a wall layer function for the rule, or none.',
  framing: `Framing names 1 to ${MAX_JOINT_PLATES} plates, a rim position and bearing yes or no.`,
  plateRole: 'Choose a plate role: plate, sill plate or track.',
  missingType: 'Choose an existing joint type.',
  wrongEnd: (end: WallJointEnd) => `That joint type is not offered for a wall's ${end}.`,
  layerId: 'A layer override names a layer id (l1, l2, …).',
})

const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key))

/** Why `value` is not a valid `LayerEnd`, or null: a face, a finite offset within the bound. */
export function layerEndError(value: unknown): string | null {
  if (!plain(value) || !onlyKeys(value, LAYER_END_KEYS)) return WALL_JOINT_MESSAGES.endKeys
  if (!(LAYER_END_FACES as readonly unknown[]).includes(value.face)) return WALL_JOINT_MESSAGES.face
  const offset = value.offsetMm
  if (
    typeof offset !== 'number' ||
    !Number.isFinite(offset) ||
    Math.abs(offset) > MAX_LAYER_END_OFFSET_MM
  )
    return WALL_JOINT_MESSAGES.offset
  return null
}

/** Why `value` is not a valid `LayerEnds` (`Layer.ends`), or null. */
export function layerEndsError(value: unknown): string | null {
  if (!plain(value) || !onlyKeys(value, LAYER_ENDS_KEYS)) return WALL_JOINT_MESSAGES.layerEnds
  for (const end of WALL_JOINT_ENDS)
    if (value[end] !== undefined) {
      const error = layerEndError(value[end])
      if (error) return error
    }
  return null
}

/** Whether two layer ends are the same face and offset. */
export const sameLayerEnd = (a: LayerEnd, b: LayerEnd): boolean =>
  a.face === b.face && a.offsetMm === b.offsetMm
