/**
 * Roof sketch lines: the line kinds of a roof's Edit sketch tab (Outline, Opening, Courtyard, Wall
 * line, Break), how Outline/Opening/Courtyard modify the sketch's loops, switching a closed inner
 * loop between Opening and Courtyard, and Break height picking/validation. What reads the design's
 * records (the Inspector's Lines list, snapping a Break's height) is in `roof-line-records.ts`.
 *
 * Pure: no React, no Three.js, no `src/scene/` imports.
 */
import { flattenChain, type SketchChain } from '../../geometry/sketch'
import { subtractRegions } from '../../geometry/regions'
import {
  slabReferenceAt,
  slabSurfaceProblem,
  type SlabSurfaceInput,
} from '../../geometry/slab-surface'
import type { Region } from '../../geometry/topology'
import { distance, signedArea, type Point2 } from '../../geometry/vec2'
import { NUMERIC_TOLERANCE_MM } from '../../config/tolerances'
import { type DisplayPreferences, formatDisplayLength } from '../../units/display'
import { sketchRegionStep, type SketchRegionMode } from './core/shape-mode'
import { CLOSED_LOOP_POLICY, validateSketch, type SketchPolicy } from './policy'
import { NO_SLOPE_EDGES, type SlopeEdgeIntents } from './slope-edges'
import type { SketchToolOutput } from './tool-types'
import { assignCourtyardSlopes, assignWingSlopes, type SketchEdgeRef } from './wing-slopes'

/** What kind of line the user is placing in a roof sketch session (RSL1). */
export type RoofLineKind = 'outline' | 'opening' | 'courtyard' | 'wall-line' | 'break'

export const ROOF_LINE_KINDS = [
  'outline',
  'opening',
  'courtyard',
  'wall-line',
  'break',
] as const satisfies readonly RoofLineKind[]

export const DEFAULT_ROOF_LINE_KIND: RoofLineKind = 'outline'

export const ROOF_LINE_LABELS: Readonly<Record<RoofLineKind, string>> = Object.freeze({
  outline: 'Outline',
  opening: 'Opening',
  courtyard: 'Courtyard',
  'wall-line': 'Wall line',
  break: 'Break',
})

export const ROOF_LINE_ICONS: Readonly<Record<RoofLineKind, string>> = Object.freeze({
  outline: 'roof',
  opening: 'opening',
  courtyard: 'roof-courtyard',
  'wall-line': 'roof-wall-line',
  break: 'roof-break',
})

/** Short captions of the bar's gallery tiles. */
export const ROOF_LINE_CAPTIONS: Readonly<Record<RoofLineKind, string>> = Object.freeze({
  outline: 'Roof boundary',
  opening: 'Plain hole',
  courtyard: 'Hole with eaves',
  'wall-line': 'Ends at walls',
  break: 'New slope or flat',
})

export const ROOF_LINE_TOOLTIPS: Readonly<Record<RoofLineKind, string>> = Object.freeze({
  outline: 'Outline: draw or join the roof boundary (⌘/Ctrl while closing: Opening)',
  opening: 'Opening: cut a hole or notch out of the roof (⌘/Ctrl while closing: Outline)',
  courtyard: 'Courtyard: cut a sloped inner hole whose edges are eaves',
  'wall-line': 'Wall line: pick walls where the roof ends',
  break: 'Break: pick a height on a slope where the roof turns flat or changes slope',
})

export const ROOF_OUTLINE_INSIDE_MESSAGE =
  'This shape is inside the roof. Use Opening to cut a hole.'

/** Mean width below which a part of a drawn outline outside the roof is rounding. */
const OUTSIDE_SLIVER_MM = 0.1

export const ROOF_BREAK_NO_SLOPE_MESSAGE = 'A flat roof has no ridge to place a break below.'

/** Wall line and Break are picked, not drawn with shapes (RSL1). */
export const isRoofPickedLineKind = (kind: RoofLineKind): boolean =>
  kind === 'wall-line' || kind === 'break'

/** Disabled reason for Draw shapes when a picked roof line kind is active. */
export function roofDrawDisabledReason(kind: RoofLineKind): string | undefined {
  if (kind === 'wall-line')
    return 'Wall line is picked from walls; choose Outline, Opening or Courtyard to draw.'
  if (kind === 'break')
    return 'Break is picked by height on a slope; choose Outline, Opening or Courtyard to draw.'
  return undefined
}

/** ⌘/Ctrl held while closing a shape flips Outline and Opening (RSL1). */
export const flippedRoofLineKind = (kind: RoofLineKind): RoofLineKind =>
  kind === 'outline' ? 'opening' : kind === 'opening' ? 'outline' : kind

/** Maps a drawable roof line kind to the underlying region boolean mode. */
export const roofLineRegionMode = (kind: RoofLineKind): SketchRegionMode =>
  kind === 'outline' ? 'add' : 'subtract'

/** Result of `roofLineRegionStep`, extending `SketchRegionStep` with wing/courtyard slopes and wing-end selection. */
export type RoofLineRegionStep =
  | { readonly kind: 'append' }
  | {
      readonly kind: 'apply'
      readonly chains: SketchChain[]
      readonly carried: Readonly<Record<string, string>>
      /** Updated edge slopes when a wing join (RSL4) or courtyard draw (RSL10) assigns them. */
      readonly edges?: SlopeEdgeIntents
      /** The edges to select after the step: a wing's ends (RSL4), a courtyard's edges. */
      readonly selectEdges?: readonly SketchEdgeRef[]
    }
  | { readonly kind: 'refused'; readonly message: string }

/**
 * Whether a closed shape adds nothing to the outline of `chains`: no part of it lies outside. By
 * area, not by corners: a shape that bridges the arms of a U has every corner on the roof.
 */
function insideOutline(chains: readonly SketchChain[], shape: SketchToolOutput): boolean {
  const outer = validateSketch(CLOSED_LOOP_POLICY, chains).analysis?.loops.find(
    (entry) => entry.depth === 0,
  )?.loop
  if (!outer) return false
  const region = ({ vertices }: Pick<SketchChain, 'vertices'>): Region => {
    const shell = flattenChain({ vertices, closed: true })
    return { shell, holes: [], areaMm2: Math.abs(signedArea(shell)) }
  }
  const drawn = region(shape)
  // Slivers along a shared edge or arc are no part outside.
  const perimeterMm = drawn.shell.reduce(
    (sum, point, i) => sum + distance(point, drawn.shell[(i + 1) % drawn.shell.length]!),
    0,
  )
  return subtractRegions([drawn], [region(outer)]).every(
    ({ areaMm2 }) => areaMm2 <= perimeterMm * OUTSIDE_SLIVER_MM,
  )
}

/**
 * Applies a closed shape in a roof sketch session under `kind` (RSL1, RSL4, RSL10):
 * - `outline`: joins overlapping/touching outlines (`add`), assigns wing slopes to newly created
 *   edges (RSL4), keeps wing ends selected, refuses a shape wholly inside the existing roof with a
 *   hint to use Opening, and refuses a second disconnected outline.
 * - `opening`: cuts a hole or notch out of the roof (`subtract` / `notchIntoOutline`).
 * - `courtyard`: cuts a hole and automatically gives all of its edges the roof's slope and
 *   overhang (RSL10).
 */
export function roofLineRegionStep(
  policy: SketchPolicy,
  chains: readonly SketchChain[],
  output: SketchToolOutput,
  kind: RoofLineKind,
  newId: () => string,
  oldEdges?: SlopeEdgeIntents,
): RoofLineRegionStep {
  if (isRoofPickedLineKind(kind)) {
    return {
      kind: 'refused',
      message: roofDrawDisabledReason(kind) ?? 'Choose a drawable roof line first.',
    }
  }
  const mode = roofLineRegionMode(kind)
  if (kind === 'outline' && output.closed && !output.axis && insideOutline(chains, output))
    return { kind: 'refused', message: ROOF_OUTLINE_INSIDE_MESSAGE }
  const step = sketchRegionStep(policy, chains, output, mode, newId)
  if (step.kind !== 'apply') return step
  if (kind === 'outline') {
    const wing = assignWingSlopes(chains, step.chains, step.carried, oldEdges ?? NO_SLOPE_EDGES)
    return {
      ...step,
      ...(oldEdges !== undefined || Object.keys(wing.edges).length > 0
        ? { edges: wing.edges }
        : {}),
      ...(wing.endEdges.length > 0 ? { selectEdges: wing.endEdges } : {}),
    }
  }
  if (kind === 'courtyard') {
    const { edges, loopEdges } = assignCourtyardSlopes(
      chains,
      step.chains,
      step.carried,
      oldEdges ?? NO_SLOPE_EDGES,
    )
    return { ...step, edges, ...(loopEdges.length ? { selectEdges: loopEdges } : {}) }
  }
  return step
}

/** Whether a closed inner loop is a Courtyard (at least one sloped edge) or an Opening. */
export function innerLoopKind(
  loop: Pick<SketchChain, 'vertices'>,
  edges: SlopeEdgeIntents,
): 'opening' | 'courtyard' {
  return loop.vertices.some((v) => edges[v.id]?.slopeRadians !== undefined)
    ? 'courtyard'
    : 'opening'
}

/**
 * The height above the roof's reference elevation at plan point `point`, or null outside the roof
 * and on a flat or invalid surface. `uncut` is the surface without a break; it is solved once per
 * object, so hold it between pointer moves (`slab-surface.ts` caches by input).
 */
export function roofBreakHeightAtPoint(uncut: SlabSurfaceInput, point: Point2): number | null {
  if (slabSurfaceProblem(uncut)) return null
  const z = slabReferenceAt(uncut, point)
  if (z === null) return null
  const heightMm = z - uncut.referenceMm
  return heightMm > NUMERIC_TOLERANCE_MM ? heightMm : null
}

/** Validates a candidate break height against the roof's maximum ridge height above reference. */
export function roofBreakValidationError(
  document: { readonly preferences: DisplayPreferences },
  heightMm: number,
  ridgeAboveRefMm: number | null,
): string | null {
  if (!Number.isFinite(heightMm) || heightMm <= 0) return 'Enter a height above 0 for Break height.'
  if (ridgeAboveRefMm === null) return ROOF_BREAK_NO_SLOPE_MESSAGE
  if (heightMm >= ridgeAboveRefMm - NUMERIC_TOLERANCE_MM) {
    return `The roof is only ${formatDisplayLength(ridgeAboveRefMm, document.preferences)} high.`
  }
  return null
}
