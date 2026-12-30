/**
 * The floating Agent's measures and its place (in-app agent plan), without the DOM. Its size stays
 * in px, kept inside the window when drawn; its place is a corner or fractions of the window.
 */
import {
  type FloatingOverhang,
  type FloatingPlacement,
  type FloatingSize,
  floatingPlacementAt,
  floatingResizedPlacement,
} from '../../ui/floating-panel-placement'
import type { AgentFloatPixels, AgentFloatSaved } from './store'

/** The docked panel's and the floating card's width until resized, and their bounds, in px. */
export const AGENT_PANEL_WIDTH = 400
export const AGENT_PANEL_MIN_WIDTH = 320
export const AGENT_PANEL_MAX_WIDTH = 800
/** The floating card's tallest height until resized, and its distance from the window's edges. */
const FLOAT_MAX_HEIGHT = 640
export const AGENT_FLOAT_EDGE = 16
/** The shortest the card is resized to: the header, a few messages and the composer. */
export const AGENT_FLOAT_MIN_HEIGHT = 280
/** The shortest it first opens. */
const FLOAT_MIN_OPEN_HEIGHT = 320
/** A drop this near a window corner's place snaps to it (FLT6). */
export const AGENT_SNAP_PX = 24
/** All but 120 px may leave the window sideways; the header stays reachable (FLT22). */
export const AGENT_OVERHANG: FloatingOverhang = {
  left: AGENT_FLOAT_EDGE + 120,
  right: 120,
  top: 0,
  bottom: 44,
}

/** The card: where it rests and its size as asked for, before the window keeps it inside. */
export interface AgentFloat extends FloatingSize {
  placement: FloatingPlacement
}

/** A width between the bounds, and no wider than `room` (the viewport less its edges). */
export function agentPanelWidth(width: number, room: number): number {
  return Math.round(
    Math.min(
      Math.max(width, AGENT_PANEL_MIN_WIDTH),
      Math.max(AGENT_PANEL_MIN_WIDTH, Math.min(AGENT_PANEL_MAX_WIDTH, room)),
    ),
  )
}

/** The card's height between the minimum and the window, its width between the bounds and it. */
export function clampAgentSize(size: FloatingSize, room: FloatingSize): FloatingSize {
  return {
    width: agentPanelWidth(size.width, room.width - AGENT_FLOAT_EDGE * 2),
    height: Math.min(
      Math.max(size.height, AGENT_FLOAT_MIN_HEIGHT),
      Math.max(AGENT_FLOAT_MIN_HEIGHT, room.height - AGENT_FLOAT_EDGE * 2),
    ),
  }
}

/**
 * The place of a card resized to `next` with its top left at `topLeft`, measured with the size it is
 * drawn at, so a narrow window's clamp does not move it.
 */
export function agentResizedPlacement(
  room: FloatingSize,
  placement: FloatingPlacement,
  topLeft: { left: number; top: number },
  next: FloatingSize,
): FloatingPlacement {
  return floatingResizedPlacement(
    room,
    placement,
    topLeft,
    clampAgentSize(next, room),
    AGENT_FLOAT_EDGE,
    AGENT_OVERHANG,
  )
}

/** The height it opens at until resized: as tall as fits under the dock's top, up to the most. */
const openHeight = (room: FloatingSize, dockTop: number) =>
  Math.max(
    FLOAT_MIN_OPEN_HEIGHT,
    Math.min(FLOAT_MAX_HEIGHT, room.height - AGENT_FLOAT_EDGE * 2 - dockTop),
  )

/** The place of a card at window px, kept where the card may go; no corner (FLT27). */
export function agentPlacementFromPixels(
  pixels: AgentFloatPixels,
  room: FloatingSize,
  dockTop: number,
): FloatingPlacement {
  const extent = clampAgentSize(
    {
      width: pixels.width ?? AGENT_PANEL_WIDTH,
      height: pixels.height ?? openHeight(room, dockTop),
    },
    room,
  )
  return floatingPlacementAt(
    room,
    { left: pixels.x, top: pixels.y },
    extent,
    AGENT_FLOAT_EDGE,
    AGENT_OVERHANG,
  )
}

/**
 * What a pop out opens: the person's place and size, or until they have one the top right, a double
 * edge in from the window's right and one edge under the dock's top.
 */
export function agentFloatAtPop(
  saved: AgentFloatSaved | null,
  room: FloatingSize,
  dockTop: number,
): AgentFloat {
  const width = saved?.width ?? AGENT_PANEL_WIDTH
  const height = saved?.height ?? openHeight(room, dockTop)
  const placement =
    saved?.placement ??
    agentPlacementFromPixels(
      { x: room.width - width - AGENT_FLOAT_EDGE * 2, y: dockTop + AGENT_FLOAT_EDGE, width },
      room,
      dockTop,
    )
  return { placement, width, height }
}

export function sameFloatingPlacement(a: FloatingPlacement, b: FloatingPlacement): boolean {
  return a.corner === b.corner && a.position?.x === b.position?.x && a.position?.y === b.position?.y
}
