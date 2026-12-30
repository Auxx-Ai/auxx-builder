/**
 * The model's quantities for the PDF takeoff: what a design level holds that `model_takeoff`
 * (`src/pdf/agent/ model-takeoff-tools.ts`) places on a linked sheet as takeoff markups: columns (a
 * point, a size, a turn and a real height), slabs (an outline with holes, a thickness and the clear
 * height under them) and walls (a centre line, a thickness and a height). Lent by the design side
 * (`src/agent/design/model-takeoff-source.ts`, registered by the router), since neither `src/pdf`
 * nor this module may import the building model. Structural types only: points are millimetres in
 * the design's own frame, the frame a sheet link's transform maps sheet points to.
 *
 * A port of its own beside `AgentDesignSource` (`./designs.ts`, which DI-5 extends with the plan
 * cut), so the two packages do not edit one interface; the coordinator may fold it in.
 */
import { agentContextPort } from './context'
import type { AgentHostBase } from './types'

/** A plan point, design mm. */
export interface AgentModelPoint {
  x: number
  y: number
}

/** What every element of the takeoff names: its record, type and mark. */
export interface AgentModelElementBase {
  /** The record's id in the design. */
  id: string
  /** Its display name ("Column 3"). */
  name: string
  /** Its Mark, when set. */
  mark?: string
  typeId: string
  typeName: string
  /**
   * Phases: where the design has more than one phase, the phases the element is built and
   * demolished in (names) and its status at the last phase; an element demolished in an earlier
   * phase reads `demolished`. Absent in a design with one phase.
   */
  phase?: AgentModelPhase
}

/** An element's phases in the takeoff (PHS31). */
export interface AgentModelPhase {
  created: string
  demolished?: string
  status: 'existing' | 'demolished' | 'new' | 'temporary'
}

/** A column standing on the level. */
export interface AgentModelColumn extends AgentModelElementBase {
  at: AgentModelPoint
  /** The turn of its width axis, degrees counterclockwise in the design's frame. */
  rotationDeg: number
  shape: 'round' | 'rectangular'
  /** Along its width axis; a round column's diameter. */
  widthMm: number
  /** Across it; a round column's diameter. */
  depthMm: number
  /** Its real height (bottom to its resolved top), mm; null when it does not resolve. */
  heightMm: number | null
}

/** A drawn floor (slab) of the level. */
export interface AgentModelSlab extends AgentModelElementBase {
  /** Its outline, then its holes; each a ring of points. */
  loops: AgentModelPoint[][]
  areaMm2: number
  thicknessMm: number
  /** The clear height under it (underside over the top of what is below), mm; null with none. */
  clearHeightMm: number | null
}

/** A wall of the level. */
export interface AgentModelWall extends AgentModelElementBase {
  /** The body's centre line. */
  start: AgentModelPoint
  end: AgentModelPoint
  lengthMm: number
  heightMm: number
  thicknessMm: number
}

/** A design level's elements, as the takeoff reads them. */
export interface AgentModelTakeoff {
  documentId: string
  name: string
  levelId: string
  levelName: string
  /** The design's unit family (a page scale set from a link is written in it). */
  units: 'imperial' | 'metric'
  columns: AgentModelColumn[]
  slabs: AgentModelSlab[]
  walls: AgentModelWall[]
}

/** What the design side lends `model_takeoff`. */
export interface AgentModelTakeoffSource {
  /**
   * The elements on level `level` (id or name) of design `documentId` (the open design when absent
   * and one is open), or the refusal.
   */
  takeoff(
    host: AgentHostBase | null,
    request: { documentId?: string; level: string },
  ): Promise<AgentModelTakeoff | { refusal: string }>
}

/** Refusal when no model takeoff source is registered. */
export const NO_MODEL_TAKEOFF_SOURCE = 'Reading design quantities is not available here.'

let current: AgentModelTakeoffSource | null = null

/** Lends the source; returns the unregistration (clears it only while it is still `source`). */
export function registerAgentModelTakeoffSource(source: AgentModelTakeoffSource): () => void {
  current = source
  return () => {
    if (current === source) current = null
  }
}

/** A source loaded on its first use, so a route that never asks it does not load the model. */
export function lazyAgentModelTakeoffSource(
  load: () => Promise<AgentModelTakeoffSource>,
): AgentModelTakeoffSource {
  let loaded: Promise<AgentModelTakeoffSource> | null = null
  return {
    takeoff: async (host, request) => (await (loaded ??= load())).takeoff(host, request),
  }
}

/** The source: the running call's registry's when it lends one (H3), else the registered one, or null. */
export function agentModelTakeoffSource(host?: object | null): AgentModelTakeoffSource | null {
  const lent = agentContextPort<AgentModelTakeoffSource>('model-takeoff', host)
  return lent === undefined ? current : lent
}
