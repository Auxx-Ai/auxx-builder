/**
 * The running Line on a beam pair: a filter in front of a host's step, usable wherever a band is
 * drawn. Saving a run in one click and asking about a beam of another width are Linear's own
 * (`chain-measure.ts`); Edit sketch takes only this.
 */
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import { scaleAt } from '../../measure/scale'
import { pageToStack, stackToPageMm } from '../../view/page-layout'
import { pageUnderPoint, type PdfToolContext, type PdfToolEvent, toolPageOf } from '../common'
import {
  alongStrip,
  heldStrip,
  pathPoint,
  seatedPoint,
  stoppedAlong,
} from '../measure/chain/linear-detect'
import type { DetectBeam, DetectHost } from './detect-host'
import { detectRunOf } from './detect-host'

/** A pointer event the filter may turn: the line's next or last point follows it. */
type LocatingEvent = Extract<
  PdfToolEvent,
  { type: 'move' | 'click' | 'drag-start' | 'drag' | 'drag-end' }
>
const isLocating = (event: PdfToolEvent): event is LocatingEvent =>
  event.type === 'move' ||
  event.type === 'click' ||
  event.type === 'drag-start' ||
  event.type === 'drag' ||
  event.type === 'drag-end'

/** What goes on to the host after `followedBeam`. */
export interface BeamFiltered<S> {
  state: S
  event: PdfToolEvent
  beam: DetectBeam | null
}

/**
 * Detect in front of the host's step: with the running Line near a beam, the event's point on the
 * path's line and the last placed point seated on it; off the beam, the point as it was placed.
 * Returns what the host is to reduce and the run's beam.
 */
export function followedBeam<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): BeamFiltered<S> {
  const detection = host.detection(state)
  const unchanged = { state, event, beam: detection.beam ?? null }
  const detect = host.beam?.detect
  const band = detect && detection.on ? host.beam?.band(state, context) : null
  const run = detectRunOf(host, state)
  if (!detect || !band || !run || !isLocating(event)) return unchanged
  const { pointer } = event
  const placed = run.pageId ? context.stack.byId.get(run.pageId) : undefined
  const page = placed ? toolPageOf(placed) : pageUnderPoint(context.stack, pointer.stack)
  if (!page || pointer.left) return unchanged
  const point = stackToPageMm(page.slot, pointer.stack)
  const ratio = scaleAt(context.document, page.pageId, point)?.ratio ?? null
  if (!ratio) return { ...unchanged, beam: null }
  const widthMm = band.thicknessMm / ratio
  const { vertices } = run
  const last = vertices.at(-1) ?? null
  const kept = detection.beam?.anchor
  const anchor = last
    ? kept?.id === last.id
      ? kept
      : { id: last.id, point: { x: last.x, y: last.y } }
    : null
  const hit = detect({
    content: context.snapContent,
    pageId: page.pageId,
    point,
    mmPerPixel: pointer.mmPerPixel,
    widthMm,
    ratio,
  })
  const held = heldStrip(
    anchor ? (detection.beam?.strip ?? null) : null,
    hit,
    point,
    pointer.mmPerPixel,
  )
  const seated = (at: { x: number; y: number }) =>
    host.moveLast ? host.moveLast(state, at) : state
  if (!held)
    return {
      state: anchor ? seated(anchor.point) : state,
      event,
      beam: { strip: null, hit: null, along: 0, widthMm, ratio, pageId: page.pageId, anchor },
    }
  const { strip } = held
  const along = stoppedAlong(strip, alongStrip(strip, point), pointer.mmPerPixel)
  const sign = anchor && along < alongStrip(strip, anchor.point) ? -1 : 1
  const { justification } = band
  const seat = anchor
    ? seatedPoint({
        strip,
        anchor: anchor.point,
        before: vertices.at(-2) ?? null,
        widthMm,
        justification,
        sign,
        mmPerPixel: pointer.mmPerPixel,
      })
    : null
  return {
    state: anchor ? seated(seat ?? anchor.point) : state,
    event: {
      ...event,
      pointer: {
        ...pointer,
        stack: pageToStack(page.slot, pathPoint(strip, along, widthMm, justification, sign)),
        snap: { ...(pointer.snap ?? DEFAULT_SNAP_SETTINGS), master: false },
        acquired: [],
      },
    },
    beam: {
      strip,
      hit: held.hit,
      along: alongStrip(strip, point),
      widthMm,
      ratio,
      pageId: page.pageId,
      anchor,
    },
  }
}
