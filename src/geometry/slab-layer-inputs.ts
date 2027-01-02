/**
 * The layers of a slab as slabs of their own (`slabLayerInputs`): pure geometry, shared by the roof
 * and floor layer solids (`placement/element-geometry/kinds/roof-join.ts`, which re-exports it) and
 * the layer joints' host faces (`building/wall-layer-ends.ts`).
 */
import { hasSlopeAbove, isSlope } from './slab-edge-planes'
import {
  hasSquareEdges,
  slabInsideCornerProblem,
  slabLayerShape,
  slabLayerSoffit,
  type InsideCornerProblem,
  type SlabEdgeInput,
  type SlabSurfaceInput,
} from './slab-surface'

const layerInputCache = new WeakMap<SlabSurfaceInput, Map<string, SlabSurfaceInput[]>>()

/**
 * `edge` of the layer whose reference lies `shift` (signed) from the slab's, measured along each
 * slope's normal. A plane moves by `shift` ÷ cos(slope) vertically, of which the reference already
 * carries `shift`. Two slopes move by different heights, so they meet at another height: where the
 * moved planes cross.
 */
function layerEdge(edge: SlabEdgeInput | undefined, shift: number): SlabEdgeInput | undefined {
  if (!edge) return edge
  const { slopeRadians: slope, above } = edge
  const sloped = isSlope(slope)
  if (!sloped && !above) return edge
  const rise = (radians: number) => shift * (1 / Math.cos(radians) - 1)
  const offset = edge.offsetMm ?? 0
  const result: SlabEdgeInput = { ...edge }
  if (sloped) result.offsetMm = offset + rise(slope)
  if (above && isSlope(above.slopeRadians)) {
    const high = Math.tan(above.slopeRadians),
      low = sloped ? Math.tan(slope) : 0
    result.above = {
      ...above,
      atMm:
        above.atMm +
        (sloped
          ? (low * rise(above.slopeRadians) - high * rise(slope)) / (low - high)
          : rise(above.slopeRadians)),
    }
  }
  return result
}

/**
 * One slab per layer of `input`, in the order of `thicknessesMm` (the type's layers, top to
 * bottom): the part of the solid between two layer boundaries, which are the slab's own planes
 * moved along their normals. Each is a slab of its own: its reference surface is the boundary on
 * the reference side (a roof's layers stack up from its underside, a floor's down from its top),
 * so every edge's line moves by the depth measured vertically on its own slope. The same objects
 * per slab and thicknesses, so their solids are cached like any other slab's.
 */
export function slabLayerInputs(
  input: SlabSurfaceInput,
  thicknessesMm: readonly number[],
): SlabSurfaceInput[] {
  let byLayers = layerInputCache.get(input)
  if (!byLayers) layerInputCache.set(input, (byLayers = new Map()))
  const key = thicknessesMm.join(',')
  let layers = byLayers.get(key)
  if (!layers) {
    const upward = input.layers === 'above'
    // From the reference surface into the thickness: a roof's layers bottom to top.
    const order = thicknessesMm.map((_, index) => index)
    if (upward) order.reverse()
    layers = new Array<SlabSurfaceInput>(thicknessesMm.length)
    let depth = 0
    const totalMm = thicknessesMm.reduce((sum, value) => sum + value, 0)
    const { shape: _shape, soffit: _soffit, ...base } = input
    for (const index of order) {
      const shift = upward ? depth : -depth
      layers[index] = {
        ...base,
        referenceMm: input.referenceMm + shift,
        thicknessMm: thicknessesMm[index],
        ...(input.edges
          ? {
              edges: input.edges.map((edge) => layerEdge(edge, shift)),
            }
          : {}),
        ...(input.holeEdges
          ? {
              holeEdges: input.holeEdges.map((hole) => hole?.map((edge) => layerEdge(edge, shift))),
            }
          : {}),
        // A slope arrow's plane moves along its normal too.
        ...(input.plane
          ? {
              plane: {
                ...input.plane,
                c: input.plane.c + shift * Math.hypot(input.plane.a, input.plane.b, 1),
              },
            }
          : {}),
        // A shaped floor: the layers above the variable one follow the top, it takes up the
        // heights over a flat underside, the layers below it are flat (`slabLayerShape`).
        // A slab whose layers stack up counts its variable layer from the reference, the bottom
        // layer of a shaped underside (schema 103).
        ...slabLayerShape(input, upward ? thicknessesMm.length - 1 - index : index),
        // Soffit regions: the soffit layer thickens, the layers below it follow the soffit
        // (`slabLayerSoffit`).
        ...slabLayerSoffit(input, index),
        // A rafter cut and edges square to the slope: each layer is cut by the whole slab's cut, so
        // it knows the thickness of the layers on either side of it.
        ...((input.rafterCut && input.rafterCut !== 'plumb') || hasSquareEdges(input)
          ? upward
            ? {
                rafterCutBelowMm: depth,
                rafterCutAboveMm: totalMm - depth - thicknessesMm[index],
              }
            : {
                rafterCutAboveMm: depth,
                rafterCutBelowMm: totalMm - depth - thicknessesMm[index],
              }
          : {}),
      }
      if (input.cuts) layers[index].cuts = input.cuts.forLayer(index, layers[index])
      depth += thicknessesMm[index]
    }
    byLayers.set(key, layers)
  }
  return layers
}

/**
 * Why the roof `input` or one of its layers has no surface around its inside corners, or null. A
 * layer whose short edge a neighbor covers is drawn without that edge's face, so `covered` counts
 * on the roof only.
 */
export function slabLayersProblem(
  input: SlabSurfaceInput,
  thicknessesMm: readonly number[],
): InsideCornerProblem | null {
  const own = slabInsideCornerProblem(input)
  if (own) return own
  const planes = (input.edges ?? []).filter((edge) => edge?.slopeRadians !== undefined)
  // One pitch: every layer is the roof moved up, unless a level strip or a second slope moves up less.
  if (
    input.flatAboveMm === undefined &&
    !hasSlopeAbove(input) &&
    planes.every((edge) => edge?.slopeRadians === planes[0]?.slopeRadians)
  )
    return null
  for (const layer of slabLayerInputs(input, thicknessesMm)) {
    const problem = slabInsideCornerProblem(layer)
    if (problem && problem.reason !== 'covered') return problem
  }
  return null
}
