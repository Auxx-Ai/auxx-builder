/**
 * The slope arrow in a floor's Edit boundary session: the arrow is the session's axis line
 * (`SketchPolicy.axis`, the chain `SLOPE_ARROW_CHAIN_ID`: tail, then head), drawn, moved and
 * deleted with the session's tools; its Specify choice and values ride beside the chains in the
 * session's undo steps (`SlopeArrowValues`). Accept joins the two into the floor's `slopeArrow`.
 * Pure.
 */
import { SLOPE_DEFAULTS } from '../../config/editor-policy'
import type { SketchChain } from '../../geometry/sketch'
import { cleanSlopeArrow, slopeArrowError } from '../../model/slope-arrow'
import type { SlopeArrow } from '../../model/slab-shape'
import type { SlopeEdgeIntents } from './slope-edges'

/** What the bar says while the Slope arrow tool runs. */
export const SLOPE_ARROW_PROMPT =
  'Slope arrow: click the tail, then the head; the floor rises from tail to head.'

/** Why the slope presets are off while a slope arrow is drawn (they would replace it). */
export const SLOPE_ARROW_PRESET_REFUSAL =
  'The slope arrow sets this floor’s slope. Select the arrow and delete it to use a preset.'

/** The chain id of a floor session's slope arrow. */
export const SLOPE_ARROW_CHAIN_ID = 'slope-arrow'

/** The arrow's values without its points (what the bar edits). */
export type SlopeArrowValues = Omit<SlopeArrow, 'tail' | 'head'>

/** A new arrow's values: Specify Slope, tail at the floor's reference, the default floor slope. */
export const DEFAULT_SLOPE_ARROW_VALUES: SlopeArrowValues = Object.freeze({
  specify: 'slope',
  tailOffsetMm: 0,
  slopeRadians: SLOPE_DEFAULTS.floorRadians,
})

/** The values of a saved arrow (a session seed), or the defaults without one. */
export const slopeArrowValuesOf = (arrow: SlopeArrow | undefined): SlopeArrowValues => {
  if (!arrow) return DEFAULT_SLOPE_ARROW_VALUES
  const { tail: _tail, head: _head, ...values } = arrow
  return values
}

/** The arrow chain of `chains`, or null. */
export const slopeArrowChain = (chains: readonly SketchChain[]): SketchChain | null =>
  chains.find((chain) => chain.id === SLOPE_ARROW_CHAIN_ID) ?? null

/** The saved arrow chain of a floor's `arrow`: tail, then head. */
export const slopeArrowChainOf = (arrow: SlopeArrow): SketchChain => ({
  id: SLOPE_ARROW_CHAIN_ID,
  vertices: [
    { id: `${SLOPE_ARROW_CHAIN_ID}-tail`, x: arrow.tail.x, y: arrow.tail.y },
    { id: `${SLOPE_ARROW_CHAIN_ID}-head`, x: arrow.head.x, y: arrow.head.y },
  ],
  closed: false,
})

/**
 * The arrow `chains` and `values` give: the arrow chain's first and last points with the values,
 * or null without an arrow chain or when they do not make a valid arrow.
 */
export function sessionSlopeArrow(
  chains: readonly SketchChain[],
  values: SlopeArrowValues,
): SlopeArrow | null {
  const chain = slopeArrowChain(chains)
  const tail = chain?.vertices[0],
    head = chain?.vertices.at(-1)
  if (!chain || !tail || !head || chain.vertices.length !== 2 || tail.curve) return null
  const arrow = cleanSlopeArrow({
    ...values,
    tail: { x: tail.x, y: tail.y },
    head: { x: head.x, y: head.y },
  })
  return slopeArrowError(arrow) ? null : arrow
}

/** `edges` with no edge defining a slope (an arrow was drawn); the same object when none did. */
export function withoutSlopeDefiningEdges(edges: SlopeEdgeIntents): SlopeEdgeIntents {
  const entries = Object.entries(edges)
  if (!entries.some(([, edge]) => edge.slopeRadians !== undefined)) return edges
  return Object.fromEntries(
    entries
      .map(([id, edge]) => {
        const { slopeRadians: _slope, ...rest } = edge
        return [id, rest] as const
      })
      .filter(([, rest]) => Object.keys(rest).length > 0),
  )
}

export const sameSlopeArrowValues = (a: SlopeArrowValues, b: SlopeArrowValues): boolean =>
  a.specify === b.specify &&
  a.tailOffsetMm === b.tailOffsetMm &&
  a.headOffsetMm === b.headOffsetMm &&
  a.slopeRadians === b.slopeRadians
