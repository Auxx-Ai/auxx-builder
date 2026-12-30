/**
 * Hover and selection of a sketch session's lines and nodes, one rule for the builder
 * (`src/scene/sketch-overlay.tsx`) and the PDF (`pdfSketchPreview`):
 *
 * - **What is hovered is what a press takes.** The grip hit under the pointer (vertices first, then
 *   midpoints, then lines, `hitSketchGrip` / `pdfSketchHitAt`) is the hover. In Modify a press on
 *   a midpoint inserts a vertex, so the midpoint diamond is hovered, not its line; in a modify
 *   tool's selection step a press on a midpoint selects the line (`machineGripEvent`), so the line
 *   is hovered there.
 * - **Colours:** normal the sketch pink (`sketchEdit`), hovered the light hover blue (`hover`) and
 *   wider, selected the selection blue (`selection`), selected and hovered a darker blue
 *   (`selectionHover`). Nodes take the same four colours.
 */
import type { SketchGripHit } from './grip-edit'

/** What the pointer hovers in a session: exactly what a press there takes. */
export type SketchHover =
  | { readonly kind: 'vertex'; readonly chainId: string; readonly vertexId: string }
  | { readonly kind: 'segment'; readonly chainId: string; readonly startVertexId: string }
  | { readonly kind: 'midpoint'; readonly chainId: string; readonly startVertexId: string }
  /** The move grip of a line (SMG2): a press drags the line, a click starts its move. */
  | { readonly kind: 'move'; readonly chainId: string; readonly startVertexId: string }
  /** A selected spline's fit-point grip (SPL10): a press drags it. */
  | {
      readonly kind: 'fit-point'
      readonly chainId: string
      readonly startVertexId: string
      readonly index: number
    }

/**
 * The hover of a grip `hit`. `selecting`: a modify tool's selection step, where a midpoint press
 * selects its line (the line is hovered); otherwise (Modify) the midpoint itself.
 */
export function sketchHoverOf(
  hit: SketchGripHit | null | undefined,
  selecting = false,
): SketchHover | null {
  if (!hit) return null
  if (hit.kind === 'vertex') return { kind: 'vertex', chainId: hit.chainId, vertexId: hit.vertexId }
  if (hit.kind === 'midpoint' && !selecting)
    return { kind: 'midpoint', chainId: hit.chainId, startVertexId: hit.startVertexId }
  if (hit.kind === 'move' && !selecting)
    return { kind: 'move', chainId: hit.chainId, startVertexId: hit.startVertexId }
  if (hit.kind === 'fit-point' && !selecting)
    return {
      kind: 'fit-point',
      chainId: hit.chainId,
      startVertexId: hit.startVertexId,
      index: hit.index,
    }
  return { kind: 'segment', chainId: hit.chainId, startVertexId: hit.startVertexId }
}

/** Two hovers name the same thing (an unchanged hover need not render again). */
export const sameSketchHover = (a: SketchHover | null, b: SketchHover | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.kind === b.kind &&
    a.chainId === b.chainId &&
    (a.kind === 'vertex'
      ? a.vertexId === (b as typeof a).vertexId
      : a.startVertexId === (b as typeof a).startVertexId &&
        (a.kind !== 'fit-point' || a.index === (b as typeof a).index)))

/** Whether `hover` is the segment of `chainId` starting at `startVertexId`. */
export const sketchHoversSegment = (
  hover: SketchHover | null | undefined,
  chainId: string,
  startVertexId: string,
): boolean =>
  hover?.kind === 'segment' && hover.chainId === chainId && hover.startVertexId === startVertexId

/** Whether `hover` is the vertex `vertexId` of `chainId`. */
export const sketchHoversVertex = (
  hover: SketchHover | null | undefined,
  chainId: string,
  vertexId: string,
): boolean => hover?.kind === 'vertex' && hover.chainId === chainId && hover.vertexId === vertexId

/** Whether `hover` is the midpoint grip of the segment of `chainId` at `startVertexId`. */
export const sketchHoversMidpoint = (
  hover: SketchHover | null | undefined,
  chainId: string,
  startVertexId: string,
): boolean =>
  hover?.kind === 'midpoint' && hover.chainId === chainId && hover.startVertexId === startVertexId

/** Whether `hover` is fit-point grip `index` of the spline of `chainId` at `startVertexId`. */
export const sketchHoversFitPoint = (
  hover: SketchHover | null | undefined,
  chainId: string,
  startVertexId: string,
  index: number,
): boolean =>
  hover?.kind === 'fit-point' &&
  hover.chainId === chainId &&
  hover.startVertexId === startVertexId &&
  hover.index === index

/** A line's or node's state for its colour. */
export type SketchMarkState = 'normal' | 'hover' | 'selected' | 'selected-hover'

export const sketchMarkState = (selected: boolean, hovered: boolean): SketchMarkState =>
  selected ? (hovered ? 'selected-hover' : 'selected') : hovered ? 'hover' : 'normal'

/** The four colours of the states (a scene palette or the PDF's paper look). */
export interface SketchMarkColors {
  readonly sketchEdit: string
  readonly hover: string
  readonly selection: string
  readonly selectionHover: string
}

export function sketchMarkColor(state: SketchMarkState, colors: SketchMarkColors): string {
  switch (state) {
    case 'normal':
      return colors.sketchEdit
    case 'hover':
      return colors.hover
    case 'selected':
      return colors.selection
    case 'selected-hover':
      return colors.selectionHover
  }
}

/** Whether a state draws the line at the active (wider) width: all but normal. */
export const sketchMarkWide = (state: SketchMarkState): boolean => state !== 'normal'
