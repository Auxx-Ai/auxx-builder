/**
 * One finger's scroll of the page view (phone and tablet layout): the page follows the finger,
 * glides on when it is let go moving, and in a paged mode turns when it is pulled past its edge.
 */
import { ownerWindow } from '../../app-windows/owner'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import type { PdfPoint } from '../../integrations/pdf'
import type { TouchPan } from '../interaction/page-interactions'
import {
  clampPdfZoom,
  cssPxPerMm,
  fitPageCamera,
  type StackFrame,
  type ViewportSize,
} from './page-layout'
import type { PdfCamera } from '../workspace/contracts'

/** How long a glide keeps its speed, as the time it takes to fall to 1/e. */
const GLIDE_MS = 280
/** The slowest release that glides, and the speed a glide ends at (px per ms). */
const GLIDE_FROM = 0.25
const GLIDE_TO = 0.03
/** A pull this far past a paged page's edge turns the page. */
export const PAGE_PULL_PX = 56
/** How far a double tap zooms in, over the page's fit. */
const DOUBLE_TAP_ZOOM = 3

/** The way of time since the last frame `ms` at speed `v`, and the speed after it. */
export function glideStep(v: PdfPoint, ms: number): { by: PdfPoint; v: PdfPoint } {
  const kept = Math.exp(-ms / GLIDE_MS)
  const way = GLIDE_MS * (1 - kept)
  return { by: { x: v.x * way, y: v.y * way }, v: { x: v.x * kept, y: v.y * kept } }
}

/**
 * Which way a pull past the edge turns: up or left is the next page; null: not far enough. Only the
 * axis the drag mostly went along counts: a scroll down a page as wide as the pane drifts sideways.
 */
export function pageTurnOf({ way, past }: PagePull): 1 | -1 | null {
  const main = way.x > way.y ? past.x : past.y
  return Math.abs(main) < PAGE_PULL_PX ? null : main < 0 ? 1 : -1
}

/** A drag so far: how far it went along each axis, and how far past the page's edge it pulls. */
export interface PagePull {
  way: PdfPoint
  past: PdfPoint
}
export const NO_PULL: PagePull = { way: { x: 0, y: 0 }, past: { x: 0, y: 0 } }

/** The pull after one step of the finger, `left` of which the page did not follow. */
export function pulled(pull: PagePull, step: PdfPoint, left: PdfPoint): PagePull {
  const axis = (past: number, by: number, rest: number) => {
    if (past * by >= 0) return past + rest
    // Coming back takes the pull away first; only what goes on past the other edge counts then.
    const after = past + by
    if (after * past >= 0) return after
    return Math.sign(after) * Math.min(Math.abs(after), Math.abs(rest))
  }
  return {
    way: { x: pull.way.x + Math.abs(step.x), y: pull.way.y + Math.abs(step.y) },
    past: {
      x: axis(pull.past.x, step.x, left.x),
      y: axis(pull.past.y, step.y, left.y),
    },
  }
}

/** Moves the view with a finger's step in CSS px; returns what of it the view did not follow. */
export function panByPx(
  live: () => PdfCamera,
  show: (camera: PdfCamera) => void,
  dx: number,
  dy: number,
): PdfPoint {
  const from = live()
  const scale = cssPxPerMm(from.zoom)
  show({ zoom: from.zoom, pan: { x: from.pan.x - dx / scale, y: from.pan.y + dy / scale } })
  const to = live()
  return {
    x: dx + (to.pan.x - from.pan.x) * scale,
    y: dy - (to.pan.y - from.pan.y) * scale,
  }
}

/** A double tap's zoom: in, or back to the page's fit once zoomed in. */
export function doubleTapZoom(zoom: number, row: StackFrame, size: ViewportSize): number {
  const fit = fitPageCamera(row, size, PDF_PAGE_VIEW.fitMarginPx).zoom
  return clampPdfZoom(zoom > fit * 1.5 ? fit : fit * DOUBLE_TAP_ZOOM)
}

export function createTouchPan(host: {
  canvas: HTMLCanvasElement
  /** Moves the page by px and returns what of it the page did not follow (its edge). */
  pan(dx: number, dy: number): PdfPoint
  /** Turns to the next or the previous page; null while pages scroll in one column. */
  turn(): ((direction: 1 | -1) => void) | null
  doubleTap(at: PdfPoint): void
}): TouchPan & { stop(): void } {
  let frame: number | null = null
  let pull = NO_PULL
  const win = () => ownerWindow(host.canvas)
  const stop = () => {
    if (frame !== null) win().cancelAnimationFrame(frame)
    frame = null
  }
  return {
    stop,
    doubleTap: host.doubleTap,
    start() {
      stop()
      pull = NO_PULL
    },
    by(dx, dy) {
      pull = pulled(pull, { x: dx, y: dy }, host.pan(dx, dy))
    },
    release(velocity) {
      const turn = host.turn()
      const direction = turn && pageTurnOf(pull)
      if (turn && direction) return turn(direction)
      if (Math.hypot(velocity.x, velocity.y) < GLIDE_FROM) return
      if (win().matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      let v = velocity
      let last = win().performance.now()
      const step = (now: number) => {
        const { by, v: next } = glideStep(v, Math.min(50, Math.max(0, now - last)))
        last = now
        v = next
        const left = host.pan(by.x, by.y)
        const held = Math.hypot(left.x, left.y) > 0.9 * Math.hypot(by.x, by.y)
        frame = held || Math.hypot(v.x, v.y) < GLIDE_TO ? null : win().requestAnimationFrame(step)
      }
      frame = win().requestAnimationFrame(step)
    },
  }
}
