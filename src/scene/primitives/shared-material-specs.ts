/**
 * Specs of the scene's shared materials (`material-registry.ts`) that many layers borrow: invisible
 * pick targets, and the compile hook of materials that ignore the view's clipping planes.
 *
 * Invisible pick targets draw nothing (`drawsNothing`: transparent at opacity 0), so a write that
 * slips through (the annotation layer's `UnclippedGroup`, which patches every material under it)
 * changes nothing anyone sees.
 */
import { DoubleSide } from 'three'
import type {
  ParamMaterialSpec,
  SharedMaterialCompile,
  SharedMaterialSpec,
} from '../material-registry'
import { unclipShader, unclippedProgramKey } from './unclipped-material'

/** A shader hook dropping the clipping discard (`unclipShader`), keyed as its program. */
export const UNCLIPPED_COMPILE: {
  key: string
  hook: SharedMaterialCompile
  keepsColor: boolean
} = Object.freeze({
  key: unclippedProgramKey(),
  hook: unclipShader,
  keepsColor: true,
})

const invisible = (extra: ParamMaterialSpec['params'] = {}): SharedMaterialSpec =>
  Object.freeze({
    kind: 'basic',
    params: Object.freeze({ transparent: true, opacity: 0, depthWrite: false, ...extra }),
  }) as SharedMaterialSpec

/** An invisible pick target: transparent at opacity 0, no depth write. */
export const PICK_TARGET_SPEC = invisible()
/** `PICK_TARGET_SPEC` picked from both sides. */
export const PICK_TARGET_DOUBLE_SIDED_SPEC = invisible({ side: DoubleSide })
/** `PICK_TARGET_SPEC` without depth test (a target over the model). */
export const PICK_TARGET_OVERLAY_SPEC = invisible({ depthTest: false })
/** `PICK_TARGET_SPEC` that writes no colour either (stand-ins for voids and sketch parts). */
export const PICK_TARGET_NO_COLOR_SPEC = invisible({ colorWrite: false })
/**
 * `PICK_TARGET_NO_COLOR_SPEC` picked from both sides: a plan symbol fill, which faces down in a
 * family frame turned over (a ceiling diffuser's) and is seen from below in a ceiling plan.
 */
export const PICK_TARGET_NO_COLOR_DOUBLE_SIDED_SPEC = invisible({
  colorWrite: false,
  side: DoubleSide,
})
