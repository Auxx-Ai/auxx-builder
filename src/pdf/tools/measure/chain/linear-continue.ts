/**
 * Tab after a run taken with one click: a Linear band goes on from the run's end to the next pair
 * of drawn lines at the condition's width. Pure, page mm.
 *
 * - **Around a corner** (a wall meeting the end) the saved Linear itself goes on: its last point
 *   moves to where the two paths cross, so the band turns the corner whole. Back at the first run
 *   it closes there, halfway along that run. One Tab, one geometry edit, one undo step.
 * - **Through a joint** where a cross wall breaks the inner line the same wall runs on: it is taken
 *   to its end at once, or, past the first click, with the next Tab.
 * - **Straight on past a column** the next run is a Linear of its own, as a click there saves it.
 *   Straight on goes first; of several corners the one toward the cursor.
 * - A run already taken off with the condition is not offered, nor one of another width.
 * - The Linear is found by its points, so an Undo between two Tabs is seen: the walk steps back to
 *   the state it finds (`before`), and ends when there is none.
 */
import { PDF_SKETCH_LOOK } from '../../../../config/editor-policy'
import { PDF_LINEAR_DETECT } from '../../../../config/pdf-policy'
import type { Point2 } from '../../../../geometry/vec2'
import { reassignConditionMutation } from '../../../commands/takeoff'
import type { BeamStrip } from '../../../drawing/beam-edges'
import type { PdfBandJustification } from '../../../model/measurement-type'
import {
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStep,
} from '../../common'
import {
  acrossStrip,
  alongStrip,
  pathPoint,
  type PdfLinearDetect,
  type PdfLinearMismatch,
  type PdfLinearSavedRun,
  stripRun,
} from './linear-detect'

/** One run of the walk along its beam, in the direction it goes. */
interface Leg {
  strip: BeamStrip
  start: number
  end: number
}

/**
 * Where a Tab goes: around a corner, on through a joint or back onto the first run (`close`), all on
 * the same Linear; or on to a run of its own.
 */
interface Way {
  kind: 'corner' | 'through' | 'close' | 'run'
  leg: Leg
}

/** The run a click took and how far Tab has gone on from it. */
export interface LinearContinue {
  pageId: string
  typeId: string
  ratio: number
  widthMm: number
  justification: PdfBandJustification
  legs: readonly Leg[]
  closed: boolean
  /** What the next Tab takes; null: nothing goes on here. */
  next: Way | null
  /** The walk before the last Tab on this Linear. */
  before?: LinearContinue
}

/** Directions looked in for a wall meeting the end. */
const LOOKS = 16
/** Joints one wall is followed through at most. */
const MAX_JOINTS = 100

const signOf = (leg: Leg): number => (leg.end < leg.start ? -1 : 1)
const axisOf = (strip: BeamStrip): number => (strip.t0 + strip.t1) / 2

const onStrip = (strip: BeamStrip, s: number, t: number): Point2 => ({
  x: strip.o.x + strip.u.x * s + strip.n.x * t,
  y: strip.o.y + strip.u.y * s + strip.n.y * t,
})

/** Where the line through `p` along `u` crosses the one through `q` along `v`; null: parallel. */
function crossing(p: Point2, u: Point2, q: Point2, v: Point2): Point2 | null {
  const cross = u.x * v.y - u.y * v.x
  if (Math.abs(cross) < 0.05) return null
  const s = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / cross
  return { x: p.x + u.x * s, y: p.y + u.y * s }
}

type Walk = Omit<LinearContinue, 'next'>

/** A position along one strip of an axis as another strip of that axis counts it. */
const counted = (s: number, from: BeamStrip, to: BeamStrip): number =>
  alongStrip(to, onStrip(from, s, axisOf(from)))

const legPoint = (walk: Walk, leg: Leg, s: number): Point2 =>
  pathPoint(leg.strip, s, walk.widthMm, walk.justification, signOf(leg))

/** The Linear's points over the walk's legs. */
function walkPoints(walk: Walk): Point2[] {
  const { legs } = walk
  const joint = (a: Leg, b: Leg) =>
    crossing(legPoint(walk, a, a.end), a.strip.u, legPoint(walk, b, b.start), b.strip.u) ??
    legPoint(walk, a, a.end)
  const first = legs[0]
  const last = legs[legs.length - 1]
  const inner = legs.slice(1).map((leg, i) => joint(legs[i], leg))
  if (walk.closed) {
    // The ends meet square halfway along the first wall, not at a corner: a band's ends are cut
    // square, which would notch the corner.
    const corner = joint(last, first)
    const seam = { x: (corner.x + inner[0].x) / 2, y: (corner.y + inner[0].y) / 2 }
    return [seam, ...inner, corner, { ...seam }]
  }
  return [legPoint(walk, first, first.start), ...inner, legPoint(walk, last, last.end)]
}

/** One point: the document rounds the saved ones to 0.001 mm. */
const same = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) < 2e-3

/** The newest Linear of a condition on exactly these points, either way round. */
function savedLinear(
  context: PdfToolContext,
  pageId: string,
  typeId: string,
  points: readonly Point2[],
) {
  const turned = [...points].reverse()
  return [...context.document.records.markups].reverse().find((markup) => {
    if (markup.kind !== 'measure-polylength' || markup.pageId !== pageId) return false
    const held = markup.geometry.points
    return (
      markup.typeId === typeId &&
      held.length === points.length &&
      (held.every((p, i) => same(p, points[i])) || held.every((p, i) => same(p, turned[i])))
    )
  })
}

/** Whether the condition already covers the middle of `leg`. */
function takenOff(walk: Walk, leg: Leg, context: PdfToolContext): boolean {
  const at = onStrip(leg.strip, (leg.start + leg.end) / 2, axisOf(leg.strip))
  return context.document.records.markups.some((markup) => {
    if (markup.kind !== 'measure-polylength' || markup.pageId !== walk.pageId) return false
    if (markup.typeId !== walk.typeId) return false
    const { points } = markup.geometry
    return points.some((b, i) => {
      const a = points[i - 1]
      if (!a) return false
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      if (length < 1e-6) return false
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
      const s = (at.x - a.x) * u.x + (at.y - a.y) * u.y
      const t = (at.y - a.y) * u.x - (at.x - a.x) * u.y
      // A path on a face stands half a band off the middle. Crossing runs do not count.
      return (
        s >= -0.01 &&
        s <= length + 0.01 &&
        Math.abs(t) <= walk.widthMm * 0.6 &&
        Math.abs(u.x * leg.strip.u.y - u.y * leg.strip.u.x) < 0.05
      )
    })
  })
}

/** Two finds on one axis: lines drawn piece by piece meet only to the file's rounding. */
const onAxis = (a: BeamStrip, b: BeamStrip): boolean =>
  Math.abs(a.u.x * b.u.y - a.u.y * b.u.x) < 0.01 &&
  Math.abs(acrossStrip(a, onStrip(b, (b.s0 + b.s1) / 2, axisOf(b))) - axisOf(a)) <
    (a.t1 - a.t0) * 0.1

/** The next stretch straight on from `from`'s end, and how it is parted from it; null: none. */
function straightOn(
  walk: Walk,
  from: Leg,
  context: PdfToolContext,
  detect: PdfLinearDetect,
): { leg: Leg; kind: 'through' | 'run' } | null {
  const { strip, end } = from
  const sign = signOf(from)
  const width = strip.t1 - strip.t0
  const most = width * PDF_LINEAR_DETECT.columnWidths
  for (let k = 0.5; k <= PDF_LINEAR_DETECT.columnWidths + 0.5; k += 0.5) {
    const hit = detect({
      content: context.snapContent,
      pageId: walk.pageId,
      point: onStrip(strip, end + sign * width * k, axisOf(strip)),
      mmPerPixel: 0,
      widthMm: walk.widthMm,
      ratio: walk.ratio,
    })
    if (!hit?.matches || !onAxis(strip, hit.strip)) continue
    const other = hit.strip
    // A strip points right or up, so one nearly upright can point the other way.
    const way = other.u.x * strip.u.x + other.u.y * strip.u.y < 0 ? -sign : sign
    const at = counted(end, strip, other)
    const [next] = other.runs
      .map((run) =>
        way > 0
          ? { gap: run.s0 - at, start: run.s0, end: run.s1 }
          : { gap: at - run.s1, start: run.s1, end: run.s0 },
      )
      .filter((run) => run.gap > 1e-6 && run.gap <= most)
      .sort((a, b) => a.gap - b.gap)
    if (!next) continue
    const middle = onStrip(strip, end + (sign * next.gap) / 2, axisOf(strip))
    const joint = next.gap <= width * PDF_LINEAR_DETECT.cornerWidths && !hit.columnAt?.(middle)
    return {
      leg: { strip: other, start: next.start, end: next.end },
      kind: joint ? 'through' : 'run',
    }
  }
  return null
}

/** `from` with `on`, the same wall further along, as one leg. */
const joined = (from: Leg, on: Leg): Leg => ({
  strip: on.strip,
  start: counted(from.start, from.strip, on.strip),
  end: on.end,
})

/** The leg taken through every joint to the wall's end. */
function wholeLeg(walk: Walk, leg: Leg, context: PdfToolContext, detect: PdfLinearDetect): Leg {
  let whole = leg
  for (let k = 0; k < MAX_JOINTS; k++) {
    const on = straightOn(walk, whole, context, detect)
    if (on?.kind !== 'through') break
    whole = joined(whole, on.leg)
  }
  return whole
}

/** The walls meeting the end of `from`, each with the way it goes on. */
function cornerLegs(
  walk: Walk,
  from: Leg,
  context: PdfToolContext,
  detect: PdfLinearDetect,
): Leg[] {
  const { strip, end } = from
  const sign = signOf(from)
  const width = strip.t1 - strip.t0
  const reach = width * PDF_LINEAR_DETECT.cornerWidths
  const legs: Leg[] = []
  // The pair ends at the corner's inside or outside: the wall across lies half a width either way.
  for (const off of [0.5, -0.5])
    for (let k = 0; k < LOOKS; k++) {
      const angle = (k * 2 * Math.PI) / LOOKS
      const center = onStrip(strip, end + sign * off * width, axisOf(strip))
      const point = {
        x: center.x + Math.cos(angle) * width * 1.5,
        y: center.y + Math.sin(angle) * width * 1.5,
      }
      const across = acrossStrip(strip, point)
      if (across > strip.t0 && across < strip.t1) continue
      const hit = detect({
        content: context.snapContent,
        pageId: walk.pageId,
        point,
        mmPerPixel: 0,
        widthMm: walk.widthMm,
        ratio: walk.ratio,
      })
      if (!hit?.matches || onAxis(hit.strip, strip)) continue
      const other = hit.strip
      const meet = crossing(center, strip.u, onStrip(other, 0, axisOf(other)), other.u)
      if (!meet || Math.abs(alongStrip(strip, meet) - end) > reach) continue
      const at = alongStrip(other, meet)
      const looked = alongStrip(other, point)
      const run = stripRun(other, looked)
      if (at < run.from - reach || at > run.to + reach) continue
      const stop = looked > at ? run.to : run.from
      if (Math.abs(stop - at) < width) continue
      if (legs.some((leg) => onAxis(leg.strip, other) && leg.end === stop)) continue
      legs.push({ strip: other, start: at, end: stop })
    }
  return legs
}

/** The walk with what the next Tab takes, or closed on its first run. */
function lookedOn(
  walk: Walk,
  cursor: Point2 | null,
  context: PdfToolContext,
  detect: PdfLinearDetect,
): LinearContinue {
  if (walk.closed) return { ...walk, next: null }
  const last = walk.legs[walk.legs.length - 1]
  const straight = straightOn(walk, last, context, detect)
  if (straight && !takenOff(walk, straight.leg, context)) {
    const { kind, leg } = straight
    const whole = kind === 'through' ? wholeLeg(walk, leg, context, detect) : leg
    return { ...walk, next: { kind, leg: whole } }
  }
  const corners = cornerLegs(walk, last, context, detect).map((leg) =>
    wholeLeg(walk, leg, context, detect),
  )
  const [first] = walk.legs
  const reach = walk.widthMm * PDF_LINEAR_DETECT.cornerWidths
  const back = corners.find(
    (leg) => onAxis(leg.strip, first.strip) && signOf(leg) === signOf(first),
  )
  if (back && walk.legs.length > 2) {
    const ahead = signOf(first) * (counted(first.start, first.strip, back.strip) - back.start)
    if (Math.abs(ahead) <= reach) return { ...walk, closed: true, next: null }
    // The first run began past a joint: the stretch up to it is one more Tab.
    if (ahead > 0 && signOf(back) * (back.end - counted(first.start, first.strip, back.strip)) >= 0)
      return {
        ...walk,
        next: {
          kind: 'close',
          leg: { ...back, end: counted(first.start, first.strip, back.strip) },
        },
      }
  }
  const end = onStrip(last.strip, last.end, axisOf(last.strip))
  const toward = (leg: Leg) =>
    cursor
      ? signOf(leg) * ((cursor.x - end.x) * leg.strip.u.x + (cursor.y - end.y) * leg.strip.u.y)
      : 0
  const corner = corners
    .filter(
      (leg) =>
        !walk.legs.some((own) => onAxis(own.strip, leg.strip)) && !takenOff(walk, leg, context),
    )
    .sort((a, b) => toward(b) - toward(a))[0]
  return { ...walk, next: corner ? { kind: 'corner', leg: corner } : null }
}

/** The walk of a run just saved by a click at `along`: on from the end nearer the click. */
export function beginLinearContinue(
  run: PdfLinearSavedRun,
  typeId: string,
  widthMm: number,
  along: number,
  context: PdfToolContext,
  detect: PdfLinearDetect,
): LinearContinue {
  const { strip, from, to, pageId, justification, ratio } = run
  const cursor = onStrip(strip, along, axisOf(strip))
  const going = (start: number, end: number) =>
    lookedOn(
      {
        pageId,
        typeId,
        ratio,
        widthMm,
        justification,
        legs: [{ strip, start, end }],
        closed: false,
      },
      cursor,
      context,
      detect,
    )
  const near = to - along <= along - from ? going(from, to) : going(to, from)
  if (near.next) return near
  const [{ start, end }] = near.legs
  const far = going(end, start)
  return far.next ? far : near
}

/** The points a new run is saved on: along the beam's own direction, as a click saves it. */
const runPoints = (walk: Walk, leg: Leg): Point2[] =>
  [Math.min(leg.start, leg.end), Math.max(leg.start, leg.end)].map((s) =>
    pathPoint(leg.strip, s, walk.widthMm, walk.justification, 1),
  )

/** The points the saved Linear has now: a run of its own as the click drew it. */
const heldPoints = (walk: Walk): Point2[] =>
  walk.legs.length === 1 ? runPoints(walk, walk.legs[0]) : walkPoints(walk)

/** What a Tab does: a new Linear on `points`, or the edit of the one it goes on with. */
export type LinearContinued = { walk: LinearContinue; reveal: Point2 } & (
  | { points: Point2[] }
  | { edit: NonNullable<PdfToolStep<never>['edits']>[number] }
)

/** Tab: the walk one run further; null: the Linear is gone, or nothing goes on. */
export function continuedLinear(
  walk: LinearContinue,
  cursor: Point2 | null,
  context: PdfToolContext,
  detect: PdfLinearDetect,
): LinearContinued | null {
  let held = walk
  let markup = savedLinear(context, held.pageId, held.typeId, heldPoints(held))
  while (!markup && held.before) {
    held = held.before
    markup = savedLinear(context, held.pageId, held.typeId, heldPoints(held))
  }
  const { next } = held
  if (!markup || !next) return null
  const { before: _before, ...on } = held
  const reveal = legPoint(held, next.leg, next.leg.end)
  if (next.kind === 'run') {
    const further = lookedOn({ ...on, legs: [next.leg] }, cursor, context, detect)
    return { walk: further, reveal, points: heldPoints(further) }
  }
  const last = held.legs[held.legs.length - 1]
  const further: LinearContinue =
    next.kind === 'close'
      ? { ...on, closed: true, next: null }
      : lookedOn(
          {
            ...on,
            legs:
              next.kind === 'corner'
                ? [...held.legs, next.leg]
                : [...held.legs.slice(0, -1), joined(last, next.leg)],
          },
          cursor,
          context,
          detect,
        )
  return {
    walk: { ...further, before: held },
    reveal,
    edit: { id: markup.id, geometry: { points: heldPoints(further) } },
  }
}

/** Whether an event leaves what Tab goes on with: moving about, holding ⌘ and Tab itself. */
export const keepsGoing = (event: PdfToolEvent): boolean =>
  event.type === 'move' ||
  event.type === 'double-click' ||
  (event.type === 'click' && (event.presses ?? 1) > 1) ||
  (event.type === 'typed' &&
    (event.input.field === PDF_MOD_KEY_FIELD || event.input.field === PDF_TAB_FIELD))

/** The band of what the next Tab takes, for the preview; null: nothing. */
function continueRing(walk: LinearContinue): Point2[] | null {
  if (!walk.next) return null
  const { strip, start, end } = walk.next.leg
  const low = axisOf(strip) - walk.widthMm / 2
  const high = axisOf(strip) + walk.widthMm / 2
  return [
    onStrip(strip, start, low),
    onStrip(strip, end, low),
    onStrip(strip, end, high),
    onStrip(strip, start, high),
  ]
}

/** A preview with the next Tab's band, also while the pointer has not moved since the click. */
export function withContinueRing(
  walk: LinearContinue | null | undefined,
  preview: PdfToolPreview | null,
): PdfToolPreview | null {
  const ring = walk && continueRing(walk)
  if (!ring) return preview
  const fill = { rings: [ring], color: PDF_SKETCH_LOOK.fill, opacity: PDF_SKETCH_LOOK.fillOpacity }
  const shown = preview ?? {
    pageId: walk.pageId,
    drafts: [],
    markers: [],
    guides: [],
    measurements: [],
  }
  return { ...shown, fills: [...(shown.fills ?? []), fill] }
}

/** The answer to a prompt on a saved run (LD2): that Linear takes condition `typeId`. */
export function answeredRun(
  mismatch: PdfLinearMismatch,
  typeId: string,
  context: PdfToolContext,
): Pick<PdfToolStep<never>, 'edits' | 'mutation'> {
  const run = mismatch.saved
  const type = context.document.records.measurementTypes.find((t) => t.id === typeId)
  if (!run || !type) return {}
  const markup = savedLinear(context, run.pageId, mismatch.activeTypeId, run.points)
  if (!markup) return {}
  // Left and Right stand on a face of the band, so another thickness moves the path.
  const widthMm = (type.thicknessMm ?? 0) / run.ratio
  const points = [run.from, run.to].map((s) =>
    pathPoint(run.strip, s, widthMm, run.justification, 1),
  )
  return {
    ...(points.every((point, i) => same(point, run.points[i]))
      ? {}
      : { edits: [{ id: markup.id, geometry: { points } }] }),
    mutation: reassignConditionMutation([markup.id], typeId),
  }
}
