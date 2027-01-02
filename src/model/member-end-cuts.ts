/**
 * Shared member end cuts and profile overrides (design step `member-end-cuts-and-profiles`). Saved
 * shapes and pure validation only; geometry lives in `src/building/`.
 */
import { loopSetError, type SketchLoop } from './sketch'
import {
  isFiniteNumber,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from './validation'

/** How a Member end profile family sizes against its host stock depth (MEC4). */
export const END_PROFILE_SIZINGS = ['fit-depth', 'actual'] as const
export type EndProfileSizing = (typeof END_PROFILE_SIZINGS)[number]

/** Which end of a member an override or cut targets. */
export const MEMBER_END_KEYS = ['start', 'end'] as const
export type MemberEndKey = (typeof MEMBER_END_KEYS)[number]

/**
 * Saved end profile choice on a beam end, framing edit, or drawn member (MEC5).
 * Missing means inherit; `{ kind: 'none' }` suppresses an inherited shape.
 */
export type EndProfileChoice =
  | { kind: 'none' }
  | {
      kind: 'family'
      familyId: string
      typeId: string
      sizing: EndProfileSizing
      mirror?: true
    }

export const END_PROFILE_FAMILY_KEYS = keysOf<Extract<EndProfileChoice, { kind: 'family' }>>()([
  'kind',
  'familyId',
  'typeId',
  'sizing',
  'mirror',
])

/**
 * A semantic reference to a cutting plane, never a mesh triangle index (MEC3, MEC5). `memberId`
 * names a beam, a column or, by its selection id (`kinds/joist-id.ts`, first ply), a framing member
 * of a floor or roof.
 */
export type StablePlaneReference =
  | {
      kind: 'member-face'
      memberId: string
      face: string
      owner?: 'beam'
    }
  | {
      kind: 'reference-plane'
      planeId: string
    }

/** Explicit terminal plane rules for a member end (MEC3, MEC5). */
export const END_PLANE_RULE_KINDS = ['square', 'plumb', 'angled', 'face'] as const
export type EndPlaneRuleKind = (typeof END_PLANE_RULE_KINDS)[number]

export type EndPlaneRule =
  | { kind: 'square' | 'plumb' }
  | {
      kind: 'angled'
      radians: number
      /**
       * Beams only (design step `steel-member-cuts`): the plane, once it leans by `radians`, also
       * turned about the section's up, so an end may be cut at a compound angle; counterclockwise
       * seen from above at either end, as a Shorten's miter. Absent: 0; never saved as 0.
       */
      skewRadians?: number
    }
  | { kind: 'face'; target: StablePlaneReference }

/** Per-end override stored on `BeamEnd`, `JoistEdit`, or `DrawnMember` (MEC5). */
export interface MemberEndOverride {
  plane?: EndPlaneRule
  profile?: EndProfileChoice
}
export const MEMBER_END_OVERRIDE_KEYS = keysOf<MemberEndOverride>()(['plane', 'profile'])

/** Local cut kinds supported on framing members in the first release (MEC2, MEC5). */
export const FRAMING_CUT_KINDS = ['shorten', 'parametric-cope', 'contour-cut'] as const
export type FramingCutKind = (typeof FRAMING_CUT_KINDS)[number]

/** The sides a framing Cope may be cut from. */
export const FRAMING_CUT_FACES = ['top', 'bottom'] as const
export type FramingCutFace = (typeof FRAMING_CUT_FACES)[number]

/** Scalar parameter value stored on a local framing cut entry. */
export type FramingCutParamValue = number | string | boolean

/**
 * Local cut entry stored directly on a framing `JoistEdit` or `DrawnMember` (MEC5), with the
 * parameter names of the standalone `MemberModifier`:
 * - `shorten`: an `end`, `cutbackMm` of 0 or more, `miterDegrees` 0 or absent;
 * - `parametric-cope`: an `end`, a `face`, `copeDepthMm` and `copeLengthMm` above 0, optional
 *   `cornerRadiusMm` and `useCopeRadius`;
 * - `contour-cut`: `loops` only, cut through the broad side.
 */
export interface FramingCutEntry {
  id: string
  kind: FramingCutKind
  end?: MemberEndKey
  face?: FramingCutFace
  params: Record<string, FramingCutParamValue>
  /**
   * Contour cut: one closed outline with its holes. `x` is mm along the axis from the member's
   * start before its saved extensions, `y` mm up from the middle of the section.
   */
  loops?: SketchLoop[]
}
export const FRAMING_CUT_ENTRY_KEYS = keysOf<FramingCutEntry>()([
  'id',
  'kind',
  'end',
  'face',
  'params',
  'loops',
])

/** Ownership provenance for evaluated member end operations (MEC8). */
export const MEMBER_END_CUT_OWNER_KINDS = [
  'join',
  'connection',
  'manual',
  'family',
  'roof',
] as const
export type MemberEndCutOwnerKind = (typeof MEMBER_END_CUT_OWNER_KINDS)[number]

export interface MemberEndProvenance {
  kind: MemberEndCutOwnerKind
  ownerId?: string
  role?: string
  label?: string
}

/** Whether `override` has no active plane or profile rules. */
export function isEmptyMemberEndOverride(override: MemberEndOverride | undefined): boolean {
  return !override || (override.plane === undefined && override.profile === undefined)
}

/** Drops an empty override so callers omit it when serializing. */
export function normalizeMemberEndOverride(
  override: MemberEndOverride | undefined,
): MemberEndOverride | undefined {
  if (!override) return undefined
  const out: MemberEndOverride = {}
  if (override.plane !== undefined) out.plane = override.plane
  if (override.profile !== undefined) out.profile = override.profile
  return isEmptyMemberEndOverride(out) ? undefined : out
}

export function isStablePlaneReference(value: unknown): value is StablePlaneReference {
  if (!isPlainObject(value)) return false
  if (value.kind === 'reference-plane') {
    if (unsupportedKeys(value, ['kind', 'planeId']).length) return false
    return isSafeId(value.planeId)
  }
  if (value.kind === 'member-face') {
    if (unsupportedKeys(value, ['kind', 'memberId', 'face', 'owner']).length) return false
    if (!isSafeId(value.memberId) || typeof value.face !== 'string' || !value.face.length) {
      return false
    }
    return value.owner === undefined || value.owner === 'beam'
  }
  return false
}

const isEndAngle = (value: unknown): value is number =>
  isFiniteNumber(value) && Math.abs(value) < Math.PI / 2 - 1e-4

/** A skew worth saving: an end that is not turned has none. */
const isEndSkew = (value: unknown): boolean => isEndAngle(value) && value !== 0

export function isEndPlaneRule(value: unknown): value is EndPlaneRule {
  if (!isPlainObject(value)) return false
  if (value.kind === 'square' || value.kind === 'plumb') {
    return unsupportedKeys(value, ['kind']).length === 0
  }
  if (value.kind === 'angled') {
    if (unsupportedKeys(value, ['kind', 'radians', 'skewRadians']).length) return false
    return (
      isEndAngle(value.radians) && (value.skewRadians === undefined || isEndSkew(value.skewRadians))
    )
  }
  if (value.kind === 'face') {
    if (unsupportedKeys(value, ['kind', 'target']).length) return false
    return isStablePlaneReference(value.target)
  }
  return false
}

/** Whether `rule` turns its end in plan as well. */
export const isSkewedPlane = (rule: EndPlaneRule | undefined): boolean =>
  rule?.kind === 'angled' && rule.skewRadians !== undefined

/** The angled rule at `radians` turned by `skewRadians`, which is left out at 0. */
export const angledEndPlane = (radians: number, skewRadians = 0): EndPlaneRule => ({
  kind: 'angled',
  radians,
  ...(skewRadians !== 0 ? { skewRadians } : {}),
})

export function isEndProfileChoice(value: unknown): value is EndProfileChoice {
  if (!isPlainObject(value)) return false
  if (value.kind === 'none') {
    return unsupportedKeys(value, ['kind']).length === 0
  }
  if (value.kind === 'family') {
    if (unsupportedKeys(value, END_PROFILE_FAMILY_KEYS).length) return false
    if (!isSafeId(value.familyId) || !isSafeId(value.typeId)) return false
    if (!isOneOf(END_PROFILE_SIZINGS, value.sizing)) return false
    if (value.mirror !== undefined && value.mirror !== true) return false
    return true
  }
  return false
}

export function isMemberEndOverride(value: unknown): value is MemberEndOverride {
  if (!isPlainObject(value)) return false
  if (unsupportedKeys(value, MEMBER_END_OVERRIDE_KEYS).length) return false
  // A framing member's end is cut in elevation only; the skew is a beam's.
  if (value.plane !== undefined && !(isEndPlaneRule(value.plane) && !isSkewedPlane(value.plane)))
    return false
  if (value.profile !== undefined && !isEndProfileChoice(value.profile)) return false
  return true
}

type Check = (value: unknown) => boolean

const SKETCH_LOOP_KEYS = keysOf<SketchLoop>()(['id', 'vertices'])

const atLeastZero = (value: unknown): boolean => isFiniteNumber(value) && value >= 0
const aboveZero = (value: unknown): boolean => isFiniteNumber(value) && value > 0

const FRAMING_CUT_PARAMS: Readonly<
  Record<
    FramingCutKind,
    { required: Readonly<Record<string, Check>>; optional: Readonly<Record<string, Check>> }
  >
> = {
  shorten: {
    required: { cutbackMm: atLeastZero },
    optional: { miterDegrees: (value) => value === 0 },
  },
  'parametric-cope': {
    required: { copeDepthMm: aboveZero, copeLengthMm: aboveZero },
    optional: {
      cornerRadiusMm: atLeastZero,
      useCopeRadius: (value) => typeof value === 'boolean',
    },
  },
  'contour-cut': { required: {}, optional: {} },
}

function areFramingCutParams(kind: FramingCutKind, params: unknown): boolean {
  if (!isPlainObject(params)) return false
  const { required, optional } = FRAMING_CUT_PARAMS[kind]
  return (
    Object.entries(required).every(([key, check]) => check(params[key])) &&
    Object.entries(params).every(
      ([key, value]) => Object.hasOwn(required, key) || optional[key]?.(value) === true,
    )
  )
}

function areContourLoops(value: unknown): value is SketchLoop[] {
  return (
    Array.isArray(value) &&
    value.every(
      (loop) =>
        isPlainObject(loop) &&
        isSafeId(loop.id) &&
        unsupportedKeys(loop, SKETCH_LOOP_KEYS).length === 0,
    ) &&
    loopSetError(value as SketchLoop[], 'contour') === null
  )
}

export function isFramingCutEntry(value: unknown): value is FramingCutEntry {
  if (!isPlainObject(value)) return false
  if (unsupportedKeys(value, FRAMING_CUT_ENTRY_KEYS).length) return false
  if (!isSafeId(value.id) || !isOneOf(FRAMING_CUT_KINDS, value.kind)) return false
  if (!areFramingCutParams(value.kind, value.params)) return false
  if (value.kind === 'contour-cut')
    return value.end === undefined && value.face === undefined && areContourLoops(value.loops)
  if (!isOneOf(MEMBER_END_KEYS, value.end) || value.loops !== undefined) return false
  return value.kind === 'parametric-cope'
    ? isOneOf(FRAMING_CUT_FACES, value.face)
    : value.face === undefined
}

/** Whether a list of local framing cut entries has unique ids and valid payloads. */
export function areFramingCutEntriesValid(value: unknown): value is FramingCutEntry[] {
  if (!Array.isArray(value)) return false
  const seen = new Set<string>()
  for (const item of value) {
    if (!isFramingCutEntry(item)) return false
    if (seen.has(item.id)) return false
    seen.add(item.id)
  }
  return true
}
