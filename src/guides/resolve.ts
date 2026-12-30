/**
 * The merged guide of one discipline for a takeoff: the company guide (if the library has one),
 * the starter it follows (or the discipline's starter), and the takeoff's project layer of that
 * discipline. The glue `TG-2` and `TG-4` call; pure.
 *
 * Which company guide: a project whose list is resolved (`TakeoffGuideState.used`) reads only the
 * guides it lists, with no starter fallback, and finds its layers by guide id; anything else (a PDF
 * outside a project, a project not yet resolved) reads the guide that applies
 * (`appliedCompanyGuide`), and the starter where the library has none.
 */
import type { GuideDocument } from './document'
import type { GuideProjectLayer } from './model'
import { type MergedGuide, mergeGuide } from './merge'
import type { TakeoffGuideState } from './project-state'
import { type StarterGuide, starterGuide, startersFor } from './starters'

/**
 * The company guide of `discipline` that applies outside a project's list: the workspace's default
 * of that discipline (PG8), else the newest (`modifiedAt`; the first in library order among equals).
 */
export function appliedCompanyGuide(
  company: readonly GuideDocument[],
  discipline: string,
): GuideDocument | undefined {
  const own = company.filter((guide) => guide.discipline === discipline)
  return (
    own.find((guide) => guide.default) ??
    own.reduce<GuideDocument | undefined>(
      (newest, guide) =>
        !newest || (guide.modifiedAt ?? '') > (newest.modifiedAt ?? '') ? guide : newest,
      undefined,
    )
  )
}

/**
 * The company guide of `discipline` a takeoff reads: with a project list, the guide it lists for
 * that discipline (undefined when it lists none or the library no longer has it); else the guide
 * that applies (`appliedCompanyGuide`).
 */
export function takeoffCompanyGuide(
  company: readonly GuideDocument[],
  discipline: string,
  state?: TakeoffGuideState,
): GuideDocument | undefined {
  if (!state?.used) return appliedCompanyGuide(company, discipline)
  const use = state.used.find((item) => item.discipline === discipline)
  return use
    ? company.find((guide) => guide.documentId === use.guideId && guide.discipline === discipline)
    : undefined
}

/**
 * The project layer of `state` over the guide of `discipline`: with a project list, the layer of
 * guide `guideId` (PG10); else the layer of the discipline.
 */
export function takeoffProjectLayer(
  state: TakeoffGuideState | undefined,
  discipline: string,
  guideId?: string,
): GuideProjectLayer | undefined {
  const layers = state?.projectLayers ?? []
  return state?.used
    ? guideId === undefined
      ? undefined
      : layers.find((layer) => layer.guideId === guideId)
    : layers.find((layer) => layer.discipline === discipline)
}

/**
 * The merged guide of `discipline` from the company guide of that discipline (or none), its
 * starter (the one it names; without a company guide, the discipline's first starter) and the
 * project layer of `state`; undefined when the discipline has neither a company guide nor a
 * starter, or when `state` holds a project list and no company guide is given (PG12: no starter
 * fallback in a project). A company guide naming a starter this build no longer ships merges
 * without it.
 */
export function guideForTakeoff(options: {
  discipline: string
  company?: GuideDocument
  state?: TakeoffGuideState
  /** The starters to look in (default: the shipped ones). */
  starters?: (id: string) => StarterGuide | undefined
}): MergedGuide | undefined {
  const { discipline, company, state } = options
  if (company && company.discipline !== discipline) return undefined
  if (!company && state?.used) return undefined
  const lookup = options.starters ?? starterGuide
  const starter = company
    ? company.starter
      ? lookup(company.starter.id)
      : undefined
    : options.starters
      ? undefined
      : startersFor(discipline)[0]
  if (!company && !starter) return undefined
  const project = takeoffProjectLayer(state, discipline, company?.documentId)
  return mergeGuide({
    ...(starter && { starter }),
    ...(company && { company }),
    ...(project && { project: { added: project.added, overrides: project.overrides } }),
  })
}
