/**
 * The plan cut of a design level for the PDF side: what `AgentDesignSource.planCut`
 * (`./designs.ts`) lends, so a sheet link's page can draw the model over the drawing and compare
 * the two (`compare_model_to_sheet`, the View › Show model on sheet overlay) without importing the
 * building model. Structural types only: points are millimetres in the design's own frame (the
 * frame a sheet link's transform maps sheet points to), angles degrees counterclockwise from +x.
 */

/** A plan point, design mm. */
export interface AgentPlanPoint {
  x: number
  y: number
}

/** What every item of the cut names: its record, name, Mark and type. */
export interface AgentPlanItem {
  id: string
  name: string
  /** The item's Mark, when it has one. */
  mark?: string
  typeId?: string
  typeName?: string
  /** The type's Type Mark, when it has one. */
  typeMark?: string
}

/** A structural column cut by the plan. */
export interface AgentPlanColumn extends AgentPlanItem {
  center: AgentPlanPoint
  rotationDeg: number
  /** The profile's sides (width along the column's turn, depth across), when known. */
  widthMm?: number
  depthMm?: number
  /** The plan outline, counterclockwise. */
  outline: AgentPlanPoint[]
}

/** A wall cut by the plan. */
export interface AgentPlanWall extends AgentPlanItem {
  /** The drawn line. */
  start: AgentPlanPoint
  end: AgentPlanPoint
  thicknessMm: number
  /** The rectangle between its faces, butt-capped at the drawn ends. */
  outline: AgentPlanPoint[]
  /**
   * A wall whose top or base crosses the cut plane (a crash wall on a ramp, a stepped profile): the
   * parts of `outline` that reach the plane, as a plan draws them cut. Absent when the whole
   * outline does.
   */
  cutOutlines?: AgentPlanPoint[][]
}

/** A floor (slab) of the level: its edges. */
export interface AgentPlanSlab extends AgentPlanItem {
  /** The outer loop first, then the holes. */
  loops: AgentPlanPoint[][]
}

/** A door or window in a wall of the cut. */
export interface AgentPlanOpening extends AgentPlanItem {
  kind: 'door' | 'window'
  wallId: string
  center: AgentPlanPoint
  widthMm: number
  /** The two jambs on the wall's drawn line. */
  jambs: [AgentPlanPoint, AgentPlanPoint]
}

/** The kinds a plan cut lists. */
export const AGENT_PLAN_CUT_KINDS = ['column', 'wall', 'slab', 'opening'] as const
export type AgentPlanCutKind = (typeof AGENT_PLAN_CUT_KINDS)[number]

/** A design level cut in plan. */
export interface AgentDesignPlanCut {
  documentId: string
  name: string
  levelId: string
  levelName: string
  /** The cut plane's elevation, design mm (the level plus the plan range's default cut offset). */
  cutElevationMm: number
  columns: AgentPlanColumn[]
  walls: AgentPlanWall[]
  slabs: AgentPlanSlab[]
  openings: AgentPlanOpening[]
  /** Records whose geometry could not be read (a missing type), left out. */
  skipped?: { id: string; reason: string }[]
}
