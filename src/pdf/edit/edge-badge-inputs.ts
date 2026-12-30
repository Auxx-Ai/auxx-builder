/**
 * What the pass places for the one selected area: the varying and Side slope badges as inputs with
 * their ranks, the field switcher and arrow badge placed first as fixed boxes, and one tick per
 * edge from the result. Pure; pane px; `selected-area-badges.tsx` holds the state.
 */
import type { Point2 } from '../../geometry/vec2'
import { edgeSegmentPoints, sameEdge } from '../markups/geometry/edge-hits'
import { formatSideSlope, type SideSlopeEdge } from '../measure/side-slope'
import type { PdfEdgeRef } from '../model/edge-tags'
import type { PdfMeasureVertex } from '../model/measurement'
import { type PageFrameOf, pageToStack } from '../view/page-layout'
import {
  type ArrangedEdgeBadge,
  arrangeEdgeBadges,
  edgeBadgeBox,
  type EdgeBadgeInput,
  type EdgeBadgeRank,
  type PaneBox,
} from './edge-badge-layout'
import {
  EDGE_BADGE_HEIGHT_PX,
  edgeBadgeWidthPx,
  FIELD_SWITCHER_HEIGHT_PX,
  fieldSwitcherWidthPx,
  type PdfVaryingTarget,
  placeEdgeBadges,
  placeFieldSwitcher,
} from './varying-badges'

/** How far a varying badge stands inside its edge, toward the area's middle. */
export const VARYING_BADGE_INSET_PX = 16
/** A varying corner point's radius. */
export const VARYING_POINT_PX = 3.5
/** How far a Side slope badge stands off its edge, away from the loop's middle. */
export const SIDE_SLOPE_BADGE_OFFSET_PX = 16
/** The open editor's drawn width, on touch too. */
export const EDGE_BADGE_EDITOR_WIDTH_PX = 92
/** Half a tick's length across its edge. */
export const EDGE_BADGE_TICK_HALF_PX = 5

/** Keys in the pass: varying and Side slope badges may not collide. */
export const varyingBadgeKey = (targetKey: string): string => `varying:${targetKey}`
export const sideSlopeBadgeKey = (markupId: string, edge: PdfEdgeRef): string =>
  `side-slope:${markupId}:${edge.loop}.${edge.index}`

/** One edge, whichever kind of badge stands on it: both share a tick. */
export const badgeEdgeId = (edge: PdfEdgeRef): string => `${edge.loop}.${edge.index}`

/** A tick's colour, as the point marks: solid when saved, muted when worked out, warning when blank. */
export type EdgeBadgeTone = 'saved' | 'worked-out' | 'blank'

/** An input to the pass, with what its tick needs; the pass reads neither. */
export interface SelectedAreaBadgeInput extends EdgeBadgeInput {
  tone: EdgeBadgeTone
  /** The edge's middle on the line, the arc's middle on a curved edge. */
  middle: Point2
}

export interface EdgeBadgeTick {
  edge: string
  tone: EdgeBadgeTone
  /** Its two ends, across the edge. */
  a: Point2
  b: Point2
}

/** The picked edges of the selected object, and which of them was picked last. */
export interface EdgeBadgePicks {
  picked: readonly PdfEdgeRef[]
  last: PdfEdgeRef | null
}

/**
 * Which edge was picked last. The picks are kept sorted, so the order they came in shows only in what
 * changed: a lone edge is the last; one that joined is the last; several joining at once (a ⇧
 * double-clicked loop, a window) name none, so the one before stands while it is still picked.
 */
export function lastPickedEdge(
  before: EdgeBadgePicks,
  picked: readonly PdfEdgeRef[],
): PdfEdgeRef | null {
  if (picked.length === 1) return picked[0]
  const joined = picked.filter((edge) => !before.picked.some((held) => sameEdge(held, edge)))
  if (joined.length === 1) return joined[0]
  const { last } = before
  return last && picked.some((edge) => sameEdge(edge, last)) ? last : null
}

/** Rank 1 for the last picked edge, rank 2 for another picked one, else null. */
function pickedRank(picks: EdgeBadgePicks, edge: PdfEdgeRef): 1 | 2 | null {
  if (picks.last && sameEdge(picks.last, edge)) return 1
  return picks.picked.some((held) => sameEdge(held, edge)) ? 2 : null
}

/** The point halfway along `path`: on a flattened arc, its middle. */
export function pathMiddle(path: readonly Point2[]): Point2 {
  const steps = path
    .slice(1)
    .map((point, at) => Math.hypot(point.x - path[at].x, point.y - path[at].y))
  let left = steps.reduce((sum, step) => sum + step, 0) / 2
  for (let at = 0; at < steps.length; at++) {
    if (left <= steps[at] && steps[at] > 0) {
      const share = left / steps[at]
      return {
        x: path[at].x + (path[at + 1].x - path[at].x) * share,
        y: path[at].y + (path[at + 1].y - path[at].y) * share,
      }
    }
    left -= steps[at]
  }
  return path[0]
}

/** The middle of the area's corners; every varying badge leans toward it. */
export function varyingBadgeCenter(
  points: readonly Pick<PdfVaryingTarget, 'from'>[],
  toPane: (point: Point2) => Point2,
): Point2 {
  const sum = points.reduce(
    (total, target) => {
      const place = toPane(target.from)
      return { x: total.x + place.x, y: total.y + place.y }
    },
    { x: 0, y: 0 },
  )
  const count = points.length || 1
  return { x: sum.x / count, y: sum.y / count }
}

/** Where a target's badge stands: its middle, a little toward the area's middle. */
export function varyingBadgeHome(
  target: Pick<PdfVaryingTarget, 'from' | 'to'>,
  center: Point2,
  toPane: (point: Point2) => Point2,
): Point2 {
  const [a, b] = [toPane(target.from), toPane(target.to)]
  const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const away = Math.hypot(center.x - at.x, center.y - at.y) || 1
  return {
    x: at.x + ((center.x - at.x) / away) * VARYING_BADGE_INSET_PX,
    y: at.y + ((center.y - at.y) / away) * VARYING_BADGE_INSET_PX,
  }
}

/** Where a Side slope badge stands: off its chord's middle, away from the loop's middle. */
export function sideSlopeBadgeHome(
  edge: Pick<SideSlopeEdge, 'middle' | 'center'>,
  toPane: (point: Point2) => Point2,
): Point2 {
  const [middle, center] = [toPane(edge.middle), toPane(edge.center)]
  const away = Math.hypot(middle.x - center.x, middle.y - center.y) || 1
  return {
    x: middle.x + ((middle.x - center.x) / away) * SIDE_SLOPE_BADGE_OFFSET_PX,
    y: middle.y + ((middle.y - center.y) / away) * SIDE_SLOPE_BADGE_OFFSET_PX,
  }
}

/** What `openKeys` opens, in order: the first gets the editor, the others stay full and ringed. */
export const openVaryingTargets = (
  targets: { edges: readonly PdfVaryingTarget[]; points: readonly PdfVaryingTarget[] },
  openKeys: readonly string[],
): PdfVaryingTarget[] =>
  openKeys.flatMap((key) => {
    const target = [...targets.edges, ...targets.points].find((entry) => entry.key === key)
    return target ? [target] : []
  })

/**
 * Page mm to a direction on the pane, whatever the camera: zoom and pan scale and shift the pane, never
 * turn it, so an edge's two values (`varyingTargetText`) read the same through this as on the screen.
 */
export function paneDirection(slot: PageFrameOf): (point: Point2) => Point2 {
  return (point) => {
    const stack = pageToStack(slot, point)
    return { x: stack.x, y: -stack.y }
  }
}

/** Where a prepared badge's home stands once on the pane: leaning in from its edge, or out from its loop. */
export type PreparedBadgeHome =
  | { kind: 'varying'; from: Point2; to: Point2 }
  | { kind: 'side-slope'; middle: Point2; center: Point2 }

/**
 * A badge's input before the camera: its key, rank, width and tone, which no zoom or pan changes, and its
 * places in page mm. `projectEdgeBadges` puts it on the pane. So a camera-only change projects again and
 * runs the pass without working out texts, widths or ranks again.
 */
export interface PreparedEdgeBadge
  extends Omit<SelectedAreaBadgeInput, 'from' | 'to' | 'home' | 'middle'> {
  /** Its edge's ends and middle, page mm; null for a point's editor, which stands at its home. */
  line: { from: Point2; to: Point2; middle: Point2 } | null
  home: PreparedBadgeHome
}

/** Prepared badges on the pane; `center` is the varying badges' lean point (`varyingBadgeCenter`). */
export function projectEdgeBadges(
  badges: readonly PreparedEdgeBadge[],
  view: { toPane(point: Point2): Point2; center: Point2 },
): SelectedAreaBadgeInput[] {
  const { toPane, center } = view
  return badges.map(({ line, home: place, ...rest }): SelectedAreaBadgeInput => {
    const home =
      place.kind === 'varying'
        ? varyingBadgeHome(place, center, toPane)
        : sideSlopeBadgeHome(place, toPane)
    return line
      ? { ...rest, from: toPane(line.from), to: toPane(line.to), home, middle: toPane(line.middle) }
      : { ...rest, from: home, to: home, home, middle: home }
  })
}

/**
 * Every varying edge's badge, and the open editor's where it stands on a point, which has no badge: rank 0
 * with no edge to slide along. Before the camera: `textOf` must not read it (an edge's two values read
 * in the pane's direction, which zoom and pan never turn).
 */
export function prepareVaryingBadges(input: {
  targets: { edges: readonly PdfVaryingTarget[]; points: readonly PdfVaryingTarget[] }
  /** The open editor's targets, resolved; empty where the object can't be edited. */
  open: readonly PdfVaryingTarget[]
  picks: EdgeBadgePicks
  textOf(target: PdfVaryingTarget): string
}): PreparedEdgeBadge[] {
  const { targets, open, picks, textOf } = input
  const [editor] = open
  const badges = targets.edges.map((edge): PreparedEdgeBadge => {
    const ref = edge.points[0]
    const blank = edge.shown.includes(undefined)
    const worked = edge.calculated || edge.arrow
    const rank: EdgeBadgeRank =
      edge === editor ? 0 : open.includes(edge) ? 1 : (pickedRank(picks, ref) ?? (blank ? 4 : 3))
    return {
      key: varyingBadgeKey(edge.key),
      edge: badgeEdgeId(ref),
      rank,
      worked,
      line: { from: edge.from, to: edge.to, middle: pathMiddle(edge.path) },
      home: { kind: 'varying', from: edge.from, to: edge.to },
      width: rank === 0 ? EDGE_BADGE_EDITOR_WIDTH_PX : edgeBadgeWidthPx(textOf(edge)),
      height: EDGE_BADGE_HEIGHT_PX,
      tone: blank ? 'blank' : worked ? 'worked-out' : 'saved',
    }
  })
  if (editor?.kind !== 'point') return badges
  return [
    ...badges,
    {
      key: varyingBadgeKey(editor.key),
      edge: editor.key,
      rank: 0,
      worked: false,
      line: null,
      home: { kind: 'varying', from: editor.from, to: editor.to },
      width: EDGE_BADGE_EDITOR_WIDTH_PX,
      height: EDGE_BADGE_HEIGHT_PX,
      tone: 'saved',
    },
  ]
}

/** `prepareVaryingBadges` on the pane. */
export function varyingBadgeInputs(input: {
  targets: { edges: readonly PdfVaryingTarget[]; points: readonly PdfVaryingTarget[] }
  /** The open editor's targets, resolved; empty where the object can't be edited. */
  open: readonly PdfVaryingTarget[]
  picks: EdgeBadgePicks
  textOf(target: PdfVaryingTarget): string
  center: Point2
  toPane(point: Point2): Point2
}): SelectedAreaBadgeInput[] {
  return projectEdgeBadges(prepareVaryingBadges(input), input)
}

/**
 * Every Side slope badge, before the camera. A Side slope reading Vertical ranks as blank (EB6), though it
 * is a value, not a missing one: its tick is muted, not in the warning colour.
 */
export function prepareSideSlopeBadges(input: {
  markupId: string
  edges: readonly SideSlopeEdge[]
  loops: readonly (readonly PdfMeasureVertex[])[]
  /** The open editor's key; null where none is open or the object can't be edited. */
  openKey: string | null
  picks: EdgeBadgePicks
}): PreparedEdgeBadge[] {
  const { markupId, edges, loops, openKey, picks } = input
  return edges.flatMap((edge): PreparedEdgeBadge[] => {
    const loop = loops[edge.loop]
    if (!loop) return []
    const [a, b] = [loop[edge.index], loop[(edge.index + 1) % loop.length]]
    const key = sideSlopeBadgeKey(markupId, edge)
    const rank: EdgeBadgeRank =
      key === openKey ? 0 : (pickedRank(picks, edge) ?? (edge.run ? 3 : 4))
    return [
      {
        key,
        edge: badgeEdgeId(edge),
        rank,
        worked: false,
        line: { from: a, to: b, middle: pathMiddle(edgeSegmentPoints(a, b)) },
        home: { kind: 'side-slope', middle: edge.middle, center: edge.center },
        width:
          rank === 0 ? EDGE_BADGE_EDITOR_WIDTH_PX : edgeBadgeWidthPx(formatSideSlope(edge.run)),
        height: EDGE_BADGE_HEIGHT_PX,
        tone: edge.run ? 'saved' : 'worked-out',
      },
    ]
  })
}

const NO_CENTER: Point2 = { x: 0, y: 0 }

/** `prepareSideSlopeBadges` on the pane. */
export function sideSlopeBadgeInputs(input: {
  markupId: string
  edges: readonly SideSlopeEdge[]
  loops: readonly (readonly PdfMeasureVertex[])[]
  /** The open editor's key; null where none is open or the object can't be edited. */
  openKey: string | null
  picks: EdgeBadgePicks
  toPane(point: Point2): Point2
}): SelectedAreaBadgeInput[] {
  return projectEdgeBadges(prepareSideSlopeBadges(input), {
    toPane: input.toPane,
    center: NO_CENTER,
  })
}

const TONE_ORDER: readonly EdgeBadgeTone[] = ['blank', 'saved', 'worked-out']

/**
 * One tick per edge with a collapsed badge, across the edge at the line's middle. Of two badges on one
 * edge the tick takes the tone that asks more: a missing value, then a saved one. In the inputs' order.
 */
export function edgeBadgeTicks(
  inputs: readonly SelectedAreaBadgeInput[],
  arranged: ReadonlyMap<string, ArrangedEdgeBadge>,
): EdgeBadgeTick[] {
  const ticks = new Map<string, EdgeBadgeTick>()
  for (const input of inputs) {
    if (arranged.get(input.key)?.state !== 'tick') continue
    const held = ticks.get(input.edge)
    if (held) {
      if (TONE_ORDER.indexOf(input.tone) < TONE_ORDER.indexOf(held.tone)) held.tone = input.tone
      continue
    }
    const [dx, dy] = [input.to.x - input.from.x, input.to.y - input.from.y]
    const run = Math.hypot(dx, dy)
    const across = run > 0 ? { x: -dy / run, y: dx / run } : { x: 0, y: 1 }
    const { middle } = input
    ticks.set(input.edge, {
      edge: input.edge,
      tone: input.tone,
      a: {
        x: middle.x - across.x * EDGE_BADGE_TICK_HALF_PX,
        y: middle.y - across.y * EDGE_BADGE_TICK_HALF_PX,
      },
      b: {
        x: middle.x + across.x * EDGE_BADGE_TICK_HALF_PX,
        y: middle.y + across.y * EDGE_BADGE_TICK_HALF_PX,
      },
    })
  }
  return [...ticks.values()]
}

/** The field switcher's and arrow badge's places, and the boxes they and the corner points keep. */
export interface VaryingFixedPlaces {
  arrowBadgeAt: Point2 | null
  switcherAt: Point2 | null
  boxes: PaneBox[]
}

/**
 * The arrow badge slides along its arrow, clear of the label and the corners. The switcher then stands
 * clear of those, of the arrow badge and of where the varying badges stand when nothing is in the way;
 * those keep clear of it through the pass. Neither is ranked and neither shrinks.
 */
export function varyingFixedPlaces(input: {
  center: Point2
  corners: readonly Point2[]
  arrow: { tail: Point2; head: Point2; text: string } | null
  fieldNames: readonly string[]
  /** Each edge's badge as it stands closed, so that opening an editor does not move the switcher. */
  edgeBadges: readonly { home: Point2; width: number; height: number }[]
  labelBoxes: readonly PaneBox[]
  pane: { width: number; height: number }
}): VaryingFixedPlaces {
  const { center, corners, arrow, fieldNames, edgeBadges, labelBoxes, pane } = input
  // The corner points stay clickable, so badges stand off them too.
  const reach = VARYING_POINT_PX + 2
  const cornerBoxes = corners.map(
    ({ x, y }): PaneBox => ({
      left: x - reach,
      top: y - reach,
      right: x + reach,
      bottom: y + reach,
    }),
  )
  const arrowSize = arrow && { width: edgeBadgeWidthPx(arrow.text), height: EDGE_BADGE_HEIGHT_PX }
  const arrowBadgeAt =
    arrow && arrowSize
      ? (placeEdgeBadges(
          [
            {
              key: 'arrow',
              from: arrow.tail,
              to: arrow.head,
              home: {
                x: (arrow.tail.x + arrow.head.x) / 2,
                y: (arrow.tail.y + arrow.head.y) / 2,
              },
              ...arrowSize,
            },
          ],
          [...labelBoxes, ...cornerBoxes],
        ).get('arrow') ?? null)
      : null
  const arrowBox = arrowBadgeAt && arrowSize ? [edgeBadgeBox(arrowSize, arrowBadgeAt)] : []
  const switcherSize = {
    width: fieldSwitcherWidthPx(fieldNames),
    height: FIELD_SWITCHER_HEIGHT_PX,
  }
  const switcherAt =
    fieldNames.length > 1
      ? placeFieldSwitcher(
          center,
          switcherSize,
          [
            ...labelBoxes,
            ...cornerBoxes,
            ...arrowBox,
            ...edgeBadges.map((badge) => edgeBadgeBox(badge, badge.home)),
          ],
          pane,
        )
      : null
  return {
    arrowBadgeAt,
    switcherAt,
    boxes: [
      ...(switcherAt ? [edgeBadgeBox(switcherSize, switcherAt)] : []),
      ...cornerBoxes,
      ...arrowBox,
    ],
  }
}

/** Everything the overlays draw from the one pass. */
export interface SelectedAreaBadgeLayout {
  arranged: Map<string, ArrangedEdgeBadge>
  /** On edges: the varying and Side slope badges'. */
  ticks: EdgeBadgeTick[]
  /** Inside holes (`hole-badges.ts`): a hole's tick stands on no line, so it draws apart. */
  holeTicks: EdgeBadgeTick[]
  arrowBadgeAt: Point2 | null
  switcherAt: Point2 | null
}

/**
 * The one pass over every kind (EB3): each badge against the label's boxes and the varying places, which
 * stand first. Hand the result back as `previous`; clear it when the object or the shown field changes.
 */
export function selectedAreaBadgeLayout(input: {
  varying: readonly SelectedAreaBadgeInput[]
  sideSlope: readonly SelectedAreaBadgeInput[]
  /** Hole badges (HF15); absent: none. */
  holes?: readonly SelectedAreaBadgeInput[]
  /** What else the badges keep clear of: a hole's corners, which pick it. */
  fixed?: readonly PaneBox[]
  /** Null where the object has no varying field. */
  places: VaryingFixedPlaces | null
  labelBoxes: readonly PaneBox[]
  previous: ReadonlyMap<string, ArrangedEdgeBadge> | null
  moving: boolean
}): SelectedAreaBadgeLayout {
  const { varying, sideSlope, holes = [], places, labelBoxes, previous, moving } = input
  const badges = [...varying, ...sideSlope]
  const arranged = arrangeEdgeBadges({
    badges: [...badges, ...holes],
    fixed: [...labelBoxes, ...(places?.boxes ?? []), ...(input.fixed ?? [])],
    previous,
    moving,
  })
  return {
    arranged,
    ticks: edgeBadgeTicks(badges, arranged),
    holeTicks: edgeBadgeTicks(holes, arranged),
    arrowBadgeAt: places?.arrowBadgeAt ?? null,
    switcherAt: places?.switcherAt ?? null,
  }
}
