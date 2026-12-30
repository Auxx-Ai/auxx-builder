/**
 * What a linked item across a seam saves on a markup (`seamItemId`, `seamEdge`, `seamHole`): rules
 * every command needs, whoever cuts.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfMarkup } from './markup'
import type { PdfFieldValues } from './field'
import type { PdfMeasureVertex } from './measurement'
import { clamp01 } from '../../units/numbers'

/** How far a new edge may lie from a cut edge, page mm, and still be that cut. */
const ON_CUT_MM = 0.01

const loopsOf = (markup: PdfMarkup): PdfMeasureVertex[][] | null =>
  markup.kind === 'measure-area' || markup.kind === 'measure-perimeter'
    ? markup.geometry.loops
    : null

/**
 * What a copy of a piece keeps of its item: nothing (default: no link, every edge real); `edges`,
 * the cut flags, so a carried piece measures as it did; `item`, those and the link.
 */
export type SeamCopy = 'none' | 'edges' | 'item'

/** `markup` as a copy of a piece is. */
export function withoutSeamItem<T extends PdfMarkup>(markup: T, keep: SeamCopy = 'none'): T {
  if (keep !== 'item') delete markup.seamItemId
  if (keep !== 'none') return markup
  for (const loop of loopsOf(markup) ?? [])
    for (const vertex of loop) {
      delete vertex.seamEdge
      delete vertex.seamHole
    }
  return markup
}

const signedArea = (points: readonly Point2[]) =>
  points.reduce((sum, a, index) => {
    const b = points[(index + 1) % points.length]
    return sum + (a.x * b.y - a.y * b.x) / 2
  }, 0)

/** One run of a loop's `seamHole` edges: part of a hole the cut opened. */
export interface SeamNotch {
  /** The run, with the vertex it ends on (which is not of the run: its own edge is not). */
  vertices: readonly PdfMeasureVertex[]
  share: number
  /** The whole hole's own values of holes fields (HF6). Absent: none. */
  fields?: PdfFieldValues
  /**
   * The area between the run and the chord closing it, in the loop's units. The chord is the same
   * one seen from the other piece, so a hole's runs sum to the hole; below 0 where the run bounds
   * filled ground rather than the hole (a U-shaped hole crossing twice).
   */
  areaMm2: number
}

/** The runs of `seamHole` edges of a loop, in loop order. */
export function seamNotchesOf(loop: readonly PdfMeasureVertex[]): SeamNotch[] {
  const count = loop.length
  const flagged = (index: number) => !!loop[(index + count) % count].seamHole
  const starts = loop.flatMap((_, index) => (flagged(index) && !flagged(index - 1) ? [index] : []))
  const facing = Math.sign(signedArea(loop))
  return starts.map((start) => {
    const vertices = [loop[start]]
    for (let at = start; flagged(at); at++) vertices.push(loop[(at + 1) % count])
    const { share, fields } = loop[start].seamHole!
    return {
      vertices,
      share,
      ...(fields ? { fields } : {}),
      areaMm2: -facing * signedArea(vertices),
    }
  })
}

const distanceTo = (point: Point2, a: Point2, b: Point2) => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const span = dx * dx + dy * dy
  const t = span ? clamp01(((point.x - a.x) * dx + (point.y - a.y) * dy) / span) : 0
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy)
}

/**
 * A piece's new geometry (`next`, not yet committed) with its cut edges told again from `previous`:
 * an edit rebuilds the vertices (Edit sketch), and an edge still lying on a cut is that cut, while
 * one moved off it is now a real edge and counts. An edge still on a hole's run stays a hole's.
 */
export function keepSeamEdges(next: PdfMarkup, previous: PdfMarkup): void {
  const loops = loopsOf(next)
  const old = loopsOf(previous)
  if (!loops || !old) return
  const edgesOf = (flagged: (vertex: PdfMeasureVertex) => boolean) =>
    old.flatMap((loop) =>
      loop.flatMap((vertex, index) =>
        flagged(vertex) ? [{ a: vertex, b: loop[(index + 1) % loop.length] }] : [],
      ),
    )
  const cuts = edgesOf((vertex) => !!vertex.seamEdge)
  const notches = edgesOf((vertex) => !!vertex.seamHole)
  if (!cuts.length && !notches.length) return
  for (const loop of loops)
    loop.forEach((vertex, index) => {
      const after = loop[(index + 1) % loop.length]
      const middle = { x: (vertex.x + after.x) / 2, y: (vertex.y + after.y) / 2 }
      const on = (edge: { a: Point2; b: Point2 }) => distanceTo(middle, edge.a, edge.b) <= ON_CUT_MM
      if (cuts.some(on)) vertex.seamEdge = true
      else delete vertex.seamEdge
      const notch = notches.find(on)
      if (notch) vertex.seamHole = notch.a.seamHole
    })
}
