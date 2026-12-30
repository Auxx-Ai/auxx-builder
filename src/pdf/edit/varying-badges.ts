/**
 * What the badges of a varying area show and hit: an entry per edge and per point of its loops, the
 * value it holds, and the neighbour a click takes a value from, and where its field switcher
 * stands. Pure; `varying-overlay.tsx` draws it.
 */
import { TOUCH_POINTER } from '../../config/editor-policy'
import { type Point2, pointPolylineDistance, pointSegmentDistance } from '../../geometry/vec2'
import { type LengthUnit, parseLength } from '../../units/length'
import { parseSignedSlope, SLOPE_FORMAT_ERROR } from '../../units/slope'
import { edgeSegmentPoints } from '../markups/geometry/edge-hits'
import { MARKUP_GEOMETRY } from '../markups/geometry/policy'
import type { PdfVaryingPoint } from '../commands/varying-fields'
import { varyingNumber, varyingValueReader } from '../measure/varying-surface-input'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { BADGE_CLEARANCE_PX, type PaneBox } from './edge-badge-layout'

export { type PaneBox, type PaneEdgeBadge, placeEdgeBadges } from './edge-badge-layout'

/** What one badge or point edits: an edge is its two points. */
export interface PdfVaryingTarget {
  key: string
  kind: 'edge' | 'point'
  points: readonly PdfVaryingPoint[]
  /** Page mm: an edge's two ends, a point's own (twice). */
  from: Point2
  to: Point2
  /** The line itself, page mm: an arc flattened (`edgeSegmentPoints`); a point's own, once. */
  path: readonly Point2[]
  /** An edge's length along itself, arcs included, page mm; a point's is 0. */
  pageRun: number
  /** The values saved on its points; undefined: unset. Editors and link status read these. */
  values: readonly (number | undefined)[]
  /** What it shows: a point with no saved value takes the plane of the others (VF29). */
  shown: readonly (number | undefined)[]
  /** Some shown value is worked out, not saved (item 5). */
  calculated: boolean
  /** Some value is a link to a neighbour (it follows it). */
  linked: boolean
  /** The field has a slope arrow: read-only here, and a click opens the arrow's fields. */
  arrow: boolean
}

const pathLength = (points: readonly Point2[]): number =>
  points.reduce(
    (sum, point, at) =>
      at === 0 ? 0 : sum + Math.hypot(point.x - points[at - 1].x, point.y - points[at - 1].y),
    0,
  )

function targetOf(
  kind: PdfVaryingTarget['kind'],
  fieldId: string,
  points: readonly PdfVaryingPoint[],
  vertices: readonly PdfMeasureVertex[],
  valueAt: ((vertex: PdfMeasureVertex) => number) | null,
  arrow: boolean,
): PdfVaryingTarget {
  const held = vertices.map((vertex) => vertex.varying?.[fieldId])
  const values = held.map(varyingNumber)
  const path = kind === 'edge' ? edgeSegmentPoints(vertices[0], vertices[1]) : [vertices[0]]
  return {
    key: `${kind}:${points.map((point) => `${point.loop}.${point.index}`).join(':')}`,
    kind,
    points,
    from: vertices[0],
    to: vertices[vertices.length - 1],
    path,
    pageRun: pathLength(path),
    values,
    shown: vertices.map((vertex, at) => (arrow ? undefined : values[at]) ?? valueAt?.(vertex)),
    calculated: !!valueAt && (arrow || values.includes(undefined)),
    linked: !arrow && held.some((value) => typeof value === 'object'),
    arrow,
  }
}

/**
 * Every edge of an area's loops (a cut along a seam is no edge), then every point. A truly
 * incomplete object (`varyingValueReader` null, VF29) shows nothing for its unset points. A field
 * with a slope arrow shows the plane's values, all calculated.
 */
export function varyingTargets(
  geometry: Pick<PdfMeasureAreaGeometry, 'loops' | 'varyingArrows'>,
  fieldId: string,
): { edges: PdfVaryingTarget[]; points: PdfVaryingTarget[] } {
  const edges: PdfVaryingTarget[] = []
  const points: PdfVaryingTarget[] = []
  const valueAt = varyingValueReader(geometry, fieldId)
  const arrow = !!geometry.varyingArrows?.[fieldId]
  geometry.loops.forEach((loop, at) =>
    loop.forEach((vertex, index) => {
      points.push(targetOf('point', fieldId, [{ loop: at, index }], [vertex], valueAt, arrow))
      if (vertex.seamEdge) return
      const after = (index + 1) % loop.length
      edges.push(
        targetOf(
          'edge',
          fieldId,
          [
            { loop: at, index },
            { loop: at, index: after },
          ],
          [vertex, loop[after]],
          valueAt,
          arrow,
        ),
      )
    }),
  )
  return { edges, points }
}

/**
 * Whether an edge from `from` to `to` runs against the way a sheet reads: right to left where it is
 * more across than down, else bottom to top. An outline's edges run round it, so opposite sides
 * would otherwise read opposite ways.
 */
export const runsBackward = (from: Point2, to: Point2): boolean => {
  const across = to.x - from.x
  const down = to.y - from.y
  return Math.abs(across) >= Math.abs(down) ? across < 0 : down < 0
}

/**
 * A target's badge text: one value, two ("8′ → 16′"), or a dash where a value is unset. An edge's two
 * read left to right or top to bottom as it stands in `view` (the pane, on a rotated page); with no
 * `from` and `to`, as given (an arrow's, tail to head).
 */
export function varyingTargetText(
  target: Pick<PdfVaryingTarget, 'shown'> & Partial<Pick<PdfVaryingTarget, 'from' | 'to'>>,
  write: (mm: number) => string,
  view: (point: Point2) => Point2 = (point) => point,
): string {
  const ends = [target.shown[0], target.shown[target.shown.length - 1]]
  const backward = !!target.from && !!target.to && runsBackward(view(target.from), view(target.to))
  const [first, second] = backward ? [ends[1], ends[0]] : ends
  if (first === undefined || second === undefined) return '—'
  // Compared as shown: an arrow a little off square to an edge gives its ends values a hair apart,
  // which round to one text.
  const [a, b] = [write(first), write(second)]
  return a === b ? a : `${a} → ${b}`
}

/*
 * A click on the sheet takes no neighbour's value, off an open Varies editor (VF10) or with a slope
 * arrow's Tail or Head focused in Edit sketch (VF39), by the owner's decisions of November 5: the click
 * found the smallest area under it, touching the object or not, seen or not, so clicking off silently
 * wrote values. `set_varying_field`'s neighbour ids are deliberate requests and are not this.
 */

/** An open editor's placeholder. */
export const VARYING_EDITOR_PLACEHOLDER = 'Type a value'

export const VARYING_VALUE_NOT_READ = 'Type a length.'

/** An edge badge's tooltip where its value is not simply saved there; on a full badge and a peek alike. */
export const varyingEdgeBadgeTitle = (
  edge: Pick<PdfVaryingTarget, 'arrow' | 'linked' | 'calculated'>,
): string | undefined =>
  edge.arrow
    ? 'From the slope arrow · click for its fields'
    : edge.linked
      ? 'Follows the object it was picked from'
      : edge.calculated
        ? 'Worked out from the other points'
        : undefined

export const VARYING_ENTRY_TEXTS = Object.freeze({
  edgeNotRead: 'Type a length or a slope such as 1:2.',
  slopeNotRead: 'Enter a slope such as 1:2, 6 in 12, 26.6° or 50%.',
  slopeOnPoint: 'A point takes a length. Type a slope on an edge.',
  slopeOnSeveral: 'A slope sets one edge. Type a length for several, or keep one edge.',
  slopeNeedsDepth: 'Give one end of this edge a depth first, then type the slope.',
  slopeNeedsScale: 'This page has no scale, so the edge has no run. Set a scale, or type a length.',
  slopeBelowZero: 'That slope takes the other end below 0.',
})

/** A slope typed in a badge: `%`, `:`, `°`, `deg`, or rise `in` run. Bare `6/12` stays a length. */
const SLOPE_FORM = /[%:°]|\bdeg|\d\s+in\s+[-+.\d]/i

/** Within this of zero (mm), a worked-out far end is zero: exactly 0 is a real depth. */
const FAR_END_ZERO_MM = 0.01

/** What is typed in a badge: blank clears; a slope form reads as a slope; anything else a length. */
export type PdfVaryingEntry =
  | { kind: 'blank' }
  | { kind: 'length'; millimeters: number }
  | { kind: 'slope'; radians: number }
  | { kind: 'refused'; message: string }

export function readVaryingEntry(
  text: string,
  defaultUnit: LengthUnit,
  /** Several targets read a slope too, so `varyingEntryWrite` can say why it does not apply. */
  target: PdfVaryingTarget['kind'] | 'several',
): PdfVaryingEntry {
  const trimmed = text.trim()
  if (!trimmed) return { kind: 'blank' }
  if (SLOPE_FORM.test(trimmed)) {
    if (target === 'point') return { kind: 'refused', message: VARYING_ENTRY_TEXTS.slopeOnPoint }
    // Every form that gets here names its own format, so the default format is never read.
    const slope = parseSignedSlope(trimmed, 'rise-12')
    if (slope.ok) return { kind: 'slope', radians: slope.radians }
    return {
      kind: 'refused',
      message: slope.error === SLOPE_FORMAT_ERROR ? VARYING_ENTRY_TEXTS.slopeNotRead : slope.error,
    }
  }
  const length = parseLength(trimmed, defaultUnit)
  if (length.ok) return { kind: 'length', millimeters: length.millimeters }
  return {
    kind: 'refused',
    message: target === 'edge' ? VARYING_ENTRY_TEXTS.edgeNotRead : VARYING_VALUE_NOT_READ,
  }
}

/**
 * The far end of an edge given a slope. The end with a saved value holds, the edge's first where
 * both have one; a worked-out value is not saved, so it does not count. `tan` of the slope times
 * the real run is added: a positive slope comes out deeper, a negative shallower. A result of
 * exactly 0 is valid; only one below it is refused. `ratio` is real mm per page mm.
 */
export function slopedFarEnd(
  edge: Pick<PdfVaryingTarget, 'points' | 'values' | 'pageRun'>,
  radians: number,
  ratio: number | null,
): { point: PdfVaryingPoint; value: number } | { refusal: string } {
  const first = edge.values[0]
  const second = edge.values[1]
  const held = first !== undefined ? first : second
  if (held === undefined) return { refusal: VARYING_ENTRY_TEXTS.slopeNeedsDepth }
  if (ratio === null || !(ratio > 0)) return { refusal: VARYING_ENTRY_TEXTS.slopeNeedsScale }
  const value = held + Math.tan(radians) * edge.pageRun * ratio
  if (value < -FAR_END_ZERO_MM) return { refusal: VARYING_ENTRY_TEXTS.slopeBelowZero }
  return {
    point: edge.points[first !== undefined ? 1 : 0],
    value: Math.abs(value) <= FAR_END_ZERO_MM ? 0 : value,
  }
}

/** Shift on a target: an added one leaves, any other joins at the end. Pure. */
export function toggledVaryingKeys(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? keys.filter((held) => held !== key) : [...keys, key]
}

/** The points of `targets`, each once: edges that meet share one. Pure. */
export function mergedVaryingPoints(
  targets: readonly Pick<PdfVaryingTarget, 'points'>[],
): PdfVaryingPoint[] {
  const merged: PdfVaryingPoint[] = []
  for (const { points } of targets)
    for (const point of points)
      if (!merged.some((held) => held.loop === point.loop && held.index === point.index))
        merged.push(point)
  return merged
}

/**
 * What the open editor's text writes on `targets`: nothing, a value on some points, or a refusal.
 * Pure; the caller runs it as one `setVaryingValueMutation`, one undo step.
 */
export function varyingEntryWrite(
  targets: readonly PdfVaryingTarget[],
  text: string,
  defaultUnit: LengthUnit,
  ratio: number | null,
):
  | { refusal: string }
  | { nothing: true }
  | { points: readonly PdfVaryingPoint[]; value: number | null } {
  const [first] = targets
  if (first === undefined) return { nothing: true }
  const entry = readVaryingEntry(text, defaultUnit, targets.length > 1 ? 'several' : first.kind)
  if (entry.kind === 'refused') return { refusal: entry.message }
  if (entry.kind === 'blank')
    return targets.every((target) => target.values.every((value) => value === undefined))
      ? { nothing: true }
      : { points: mergedVaryingPoints(targets), value: null }
  if (entry.kind === 'length')
    return { points: mergedVaryingPoints(targets), value: entry.millimeters }
  if (targets.length > 1) return { refusal: VARYING_ENTRY_TEXTS.slopeOnSeveral }
  const far = slopedFarEnd(first, entry.radians, ratio)
  return 'refusal' in far ? far : { points: [far.point], value: far.value }
}

/**
 * How far from an edge a click takes it, px: what a markup pick reaches (`markupHit`, half the pen
 * plus `MARKUP_GEOMETRY.pickTolerancePx`), so a click beyond it, which the canvas reads as the
 * neighbour or as nothing, opens no editor here.
 */
export const varyingEdgeReachPx = (lineWidthMm: number, pxPerMm: number): number =>
  MARKUP_GEOMETRY.pickTolerancePx + (lineWidthMm * pxPerMm) / 2

/**
 * The edge reach of a press: a finger's rises to the touch pick tolerance, a mouse's and a pen's
 * stay at `reachPx`. `stillSelected` still guards a tap meant for a neighbour.
 */
export const varyingPressReachPx = (reachPx: number, pointerType: string): number =>
  pointerType === 'touch' ? Math.max(reachPx, TOUCH_POINTER.cursorFaceTolerancePx) : reachPx

/**
 * What a click with no travel at `at` (pane px) opens: a point within `pointPx`, else the nearest edge
 * within `edgePx`. Nothing where the press changed the selection (`stillSelected`): the canvas has
 * read that click as something else, and a corner reaches further than the pick. An edge is measured
 * along its line, an arc included. Pure.
 */
export function varyingClickTarget(
  targets: { edges: readonly PdfVaryingTarget[]; points: readonly PdfVaryingTarget[] },
  at: Point2,
  toPane: (point: Point2) => Point2,
  reach: { pointPx: number; edgePx: number },
  stillSelected: boolean,
): PdfVaryingTarget | null {
  if (!stillSelected) return null
  const point = varyingGripTarget(targets, at, toPane, reach.pointPx, true)
  if (point) return point
  let nearest: PdfVaryingTarget | null = null
  let best: number = reach.edgePx
  for (const edge of targets.edges) {
    // Along the line, not its chord: a curved edge is picked on the line, and may have only a tick.
    const distance = pointPolylineDistance(at, edge.path.map(toPane))
    if (distance <= best) {
      nearest = edge
      best = distance
    }
  }
  return nearest
}

/**
 * The corner a press on a grip within `pointPx` of `at` (pane px) stands on, the nearest where several
 * do; null for a grip that stands on no corner. Pure.
 */
export function varyingGripTarget(
  targets: { points: readonly PdfVaryingTarget[] },
  at: Point2,
  toPane: (point: Point2) => Point2,
  pointPx: number,
  stillSelected: boolean,
): PdfVaryingTarget | null {
  if (!stillSelected) return null
  let nearest: PdfVaryingTarget | null = null
  let best = pointPx
  for (const target of targets.points) {
    const place = toPane(target.from)
    const distance = Math.hypot(place.x - at.x, place.y - at.y)
    if (distance < best || (nearest === null && distance === best)) {
      nearest = target
      best = distance
    }
  }
  return nearest
}

/**
 * Whether a click at `at` (pane px) lies on the arrow's shaft, `tail` to `head`, within `reachPx`.
 * Nothing where the press changed the selection (`stillSelected`), as `varyingClickTarget`. Pure.
 */
export const onVaryingArrowShaft = (
  at: Point2,
  ends: { tail: Point2; head: Point2 },
  reachPx: number,
  stillSelected: boolean,
): boolean => stillSelected && pointSegmentDistance(at, ends.tail, ends.head) <= reachPx

/** What a press landed on: the canvas, a markup grip, one of the overlay's badges, or else. */
export type PdfVaryingPressOn = { on: 'canvas' } | { on: 'grip' } | { on: 'badge'; key: string }

/**
 * The target a Shift press with no travel takes, or null, when it stays the canvas's: a badge is
 * its own target; a grip only takes a corner point, as it stands on one; anything else over the
 * canvas (`on` null) takes nothing. Pure.
 */
export function varyingShiftTarget(
  targets: { edges: readonly PdfVaryingTarget[]; points: readonly PdfVaryingTarget[] },
  at: Point2,
  toPane: (point: Point2) => Point2,
  reach: { pointPx: number; edgePx: number },
  stillSelected: boolean,
  on: PdfVaryingPressOn | null,
): PdfVaryingTarget | null {
  if (!on || !stillSelected) return null
  if (on.on === 'badge')
    return [...targets.edges, ...targets.points].find((target) => target.key === on.key) ?? null
  return on.on === 'grip'
    ? varyingGripTarget(targets, at, toPane, reach.pointPx, true)
    : varyingClickTarget(targets, at, toPane, reach, true)
}

/** The upright box around `points`. */
export function paneBoxAround(points: readonly Point2[]): PaneBox {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  }
}

/** A canvas badge's height. */
export const EDGE_BADGE_HEIGHT_PX = 18

/** A canvas badge's width for its text: 10 px tabular text, slightly over, with padding and border. */
export const edgeBadgeWidthPx = (text: string): number => Math.ceil(text.length * 5.6) + 10

/** The field switcher's height: 11 px text on a 16 px line, its padding and border. */
export const FIELD_SWITCHER_HEIGHT_PX = 20

/**
 * The field switcher's width for its names, so that placement leaves room for all of them: 11 px text,
 * slightly over, each button's padding, the gaps between them, and the row's own padding and border.
 */
export const fieldSwitcherWidthPx = (names: readonly string[]): number =>
  names.reduce((sum, name) => sum + Math.ceil(name.length * 6.2) + 8, 0) +
  Math.max(0, names.length - 1) +
  4

/**
 * Where the field switcher stands, its centre: at `center` when that is clear, else at the nearest
 * place that is clear of every `keepOut` box and wholly inside the pane. It moves rather than shrinks,
 * so all its names show. The nearest clear place has its x and its y each at `center` or at the limit
 * of some box or of the pane, so those places are all it tries. Where the pane has none, at `center`
 * brought inside the pane. Pure and deterministic; pane px.
 */
export function placeFieldSwitcher(
  center: Point2,
  size: { width: number; height: number },
  keepOut: readonly PaneBox[],
  pane: { width: number; height: number },
): Point2 {
  const [halfX, halfY] = [size.width / 2, size.height / 2]
  const inside = (value: number, half: number, span: number) =>
    half * 2 > span ? span / 2 : Math.max(half, Math.min(value, span - half))
  const home = {
    x: inside(center.x, halfX, pane.width),
    y: inside(center.y, halfY, pane.height),
  }
  const blocked = keepOut.map((box) => ({
    left: box.left - halfX - BADGE_CLEARANCE_PX,
    right: box.right + halfX + BADGE_CLEARANCE_PX,
    top: box.top - halfY - BADGE_CLEARANCE_PX,
    bottom: box.bottom + halfY + BADGE_CLEARANCE_PX,
  }))
  const xs = [home.x, ...blocked.flatMap((box) => [box.left, box.right])].filter(
    (x) => x >= halfX && x <= pane.width - halfX,
  )
  const ys = [home.y, ...blocked.flatMap((box) => [box.top, box.bottom])].filter(
    (y) => y >= halfY && y <= pane.height - halfY,
  )
  let best: Point2 | null = null
  let bestAway = Infinity
  for (const x of xs)
    for (const y of ys) {
      const clear = !blocked.some(
        (box) => x > box.left && x < box.right && y > box.top && y < box.bottom,
      )
      if (!clear) continue
      const away = Math.hypot(x - home.x, y - home.y)
      // Of two as near, the upper, then the left, so the same input gives the same place.
      if (
        away < bestAway - 1e-9 ||
        (Math.abs(away - bestAway) <= 1e-9 && best && (y < best.y || (y === best.y && x < best.x)))
      ) {
        best = { x, y }
        bestAway = away
      }
    }
  return best ?? home
}
