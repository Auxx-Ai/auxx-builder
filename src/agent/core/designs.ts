/**
 * Designs for the PDF-side tools (and `DI-5` extends it with the plan cut): what a design offers
 * the set's sheet links (`register_sheet`, `get_sheet_links` in
 * `src/pdf/agent/sheet-link-tools.ts`), lent by the design side
 * (`src/agent/design/design-source.ts`, registered by the router on every route), since neither
 * `src/pdf` nor this module may import the building model. Structural types only: points are
 * millimetres in the design's own frame (the frame a sheet link's transform maps to), as an
 * underlay's placement is.
 */
import type { AgentDesignPlanCut } from './design-plan'
import type { AgentGridPair } from './sheets'
import { agentContextPort } from './context'
import type { AgentHostBase } from './types'

/** Where two gridlines of a level cross, design mm. */
export interface AgentDesignCrossing {
  at: AgentGridPair
  point: { x: number; y: number }
}

/** A level's grid crossings. */
export interface AgentDesignLevelGrids {
  documentId: string
  name: string
  levelId: string
  levelName: string
  crossings: AgentDesignCrossing[]
}

/** An underlay of a PDF page, as the design saves it (file name and page, no PDF id). */
export interface AgentDesignUnderlay {
  id: string
  name: string
  levelId: string
  fileName: string
  /** The page of the drawn file, from 1. */
  page?: number
}

/** A record that names the drawing it was read from (`drawingSource`, schema 78). */
export interface AgentDesignSourcedRecord {
  id: string
  kind: string
  name: string
  levelId?: string
  source: {
    setId?: string
    documentId: string
    pageId: string
    elementId?: string
    read?: string
  }
}

/** What a design tells the set: its levels, PDF underlays and records read from drawings. */
export interface AgentDesignSummary {
  documentId: string
  name: string
  levels: { id: string; name: string; elevationMm: number }[]
  underlays: AgentDesignUnderlay[]
  sourced: AgentDesignSourcedRecord[]
}

/** What the design side lends the PDF-side tools. */
export interface AgentDesignSource {
  /** Design `documentId` (the open design when absent and one is open), or the refusal. */
  design(
    host: AgentHostBase | null,
    documentId?: string,
  ): Promise<AgentDesignSummary | { refusal: string }>
  /** The grid crossings of level `level` (id or name) of design `documentId`, or the refusal. */
  levelGrids(
    host: AgentHostBase | null,
    request: { documentId?: string; level: string },
  ): Promise<AgentDesignLevelGrids | { refusal: string }>
  /**
   * Level `level` (id or name) of design `documentId` cut in plan: its columns, walls, slabs and
   * openings, design mm, or the refusal. Optional: a source lent before `DI-5` has none.
   */
  planCut?(
    host: AgentHostBase | null,
    request: { documentId?: string; level: string },
  ): Promise<AgentDesignPlanCut | { refusal: string }>
}

/** Refusal when no design source is registered. */
export const NO_DESIGN_SOURCE = 'Reading designs is not available here.'

/** Refusal when the registered design source cuts no plans. */
export const NO_PLAN_CUT = 'Drawing the model on a sheet is not available here.'

let current: AgentDesignSource | null = null

/** Lends the design source; returns the unregistration (clears it only while it is still `source`). */
export function registerAgentDesignSource(source: AgentDesignSource): () => void {
  current = source
  return () => {
    if (current === source) current = null
  }
}

/**
 * A design source loaded on its first use (`load` once), so a route that never asks a design (the
 * PDF app) does not download the building model with it.
 */
export function lazyAgentDesignSource(load: () => Promise<AgentDesignSource>): AgentDesignSource {
  let loaded: Promise<AgentDesignSource> | null = null
  const source = () => (loaded ??= load())
  return {
    design: async (host, documentId) => (await source()).design(host, documentId),
    levelGrids: async (host, request) => (await source()).levelGrids(host, request),
    planCut: async (host, request) => {
      const loaded = await source()
      return loaded.planCut ? loaded.planCut(host, request) : { refusal: NO_PLAN_CUT }
    },
  }
}

/** The design source: the running call's registry's when it lends one (H3), else the registered one, or null. */
export function agentDesignSource(host?: object | null): AgentDesignSource | null {
  const lent = agentContextPort<AgentDesignSource>('designs', host)
  return lent === undefined ? current : lent
}
