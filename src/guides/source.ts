/**
 * Where the agent tools read guides: the library's company guides, and the takeoff a document
 * belongs to (its Set's phase, member override and project layers, or a PDF's own outside a Set).
 * The app lends one source (the PDF app's read entry, over the library and its Sets); the guide
 * tools, the `guide` block of the takeoff tools and the Estimator's binding tools read through it.
 * Without a source, only the shipped starters are read.
 *
 * Nothing here imports the app: the source is lent from outside (`registerGuideSource`).
 */
import type { GuideDocument } from './document'
import type { MergedGuide } from './merge'
import type { DrawingPhase } from './phase'
import type { TakeoffGuideState } from './project-state'
import { appliedCompanyGuide, guideForTakeoff, takeoffCompanyGuide } from './resolve'
import { STARTER_GUIDES } from './starters'

/** Where a takeoff's phase comes from: a Set member's override, the Set, a PDF outside a Set. */
export type GuidePhaseSource = 'member' | 'set' | 'pdf'

/** The takeoff a document belongs to, as the guide tools read it. */
export interface GuideTakeoff {
  /** The Set, or the PDF outside a Set, that holds the takeoff's guide state. */
  owner: { kind: 'project' | 'pdf'; id: string; name: string }
  /** The document asked about (a Set member, the PDF itself), or null when the Set was named. */
  documentId: string | null
  /** The phase that applies; undefined when unset (every entry applies; the index says so). */
  phase?: DrawingPhase
  phaseFrom: GuidePhaseSource | null
  /** The project layers and checklist saved on the owner. */
  state?: TakeoffGuideState
  /** The Set members' disciplines (`architectural`, …) for qualification variants; empty outside a Set. */
  setDisciplines: string[]
}

/** What an open PDF tells `takeoffOf` about itself (used when it is in no Set). */
export interface GuideOpenPdf {
  documentId: string
  name: string
  phase?: DrawingPhase
  state?: TakeoffGuideState
  /**
   * The project whose own view the open document is (a project's Sheets tab; its sheet store's
   * `projectId`): its takeoff is that project's. Absent: a PDF.
   */
  projectId?: string
}

export interface GuideSource {
  /** The company guides of the library (outside Trash). */
  companyGuides(): Promise<GuideDocument[]>
  /**
   * Saves a new revision of a company guide (`propose_guide_change` adds suggestions; never
   * entries); `baseRevisionId` null for a new guide. Rejects with the reason to show.
   */
  saveGuide(document: GuideDocument, baseRevisionId: string | null): Promise<GuideDocument>
  /**
   * The takeoff of library document `documentId` (a Set member: its Set; a PDF in no Set: itself,
   * from `open` when it is the PDF on screen), or of Set `setId`; null when it belongs to none.
   */
  takeoffOf(request: {
    documentId?: string | null
    setId?: string
    open?: GuideOpenPdf
  }): Promise<GuideTakeoff | null>
}

let current: GuideSource | null = null

/** Lends the guide source; returns the unregistration (clears it only while it is still `source`). */
export function registerGuideSource(source: GuideSource): () => void {
  current = source
  return () => {
    if (current === source) current = null
  }
}

/** The lent guide source, or null (only the starters are read then). */
export const guideSource = (): GuideSource | null => current

/**
 * The merged guides of every discipline a takeoff can read. A project with its list resolved
 * (`state.used`, PG9 to PG12): the guides it lists, in its order, each with its project layer; a
 * listed guide the library no longer has is skipped, and no starter is read. Otherwise (a PDF
 * outside a project, a project not yet resolved): the company guide that applies for each
 * discipline (`appliedCompanyGuide`: the default, else the newest), each starter no company guide
 * covers, and the project layer of each, plus a discipline only a project layer names when it has
 * a starter, in discipline order of first appearance: company guides, then starters. With
 * `discipline`, only that one.
 */
export function takeoffGuides(options: {
  company: readonly GuideDocument[]
  state?: TakeoffGuideState
  discipline?: string
}): MergedGuide[] {
  const { company, state, discipline } = options
  const merged: MergedGuide[] = []
  if (state?.used) {
    for (const use of state.used) {
      if (discipline !== undefined && use.discipline !== discipline) continue
      const own = takeoffCompanyGuide(company, use.discipline, state)
      const guide = own && guideForTakeoff({ discipline: use.discipline, company: own, state })
      if (guide) merged.push(guide)
    }
    return merged
  }
  const disciplines: string[] = []
  const add = (value: string) => {
    if (!disciplines.includes(value) && (discipline === undefined || value === discipline))
      disciplines.push(value)
  }
  for (const guide of company) add(guide.discipline)
  for (const starter of STARTER_GUIDES) add(starter.discipline)
  for (const layer of state?.projectLayers ?? []) add(layer.discipline)
  for (const value of disciplines) {
    const own = appliedCompanyGuide(company, value)
    const guide = guideForTakeoff({ discipline: value, company: own, state })
    if (guide) merged.push(guide)
  }
  return merged
}

/** The merged guides `source` reads for `takeoff` (only the starters without a source). */
export async function readTakeoffGuides(
  source: GuideSource | null,
  takeoff: GuideTakeoff | null,
  discipline?: string,
): Promise<MergedGuide[]> {
  const company = source ? await source.companyGuides().catch(() => [] as GuideDocument[]) : []
  return takeoffGuides({ company, state: takeoff?.state, discipline })
}
