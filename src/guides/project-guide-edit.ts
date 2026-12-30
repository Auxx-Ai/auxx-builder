/**
 * The project's changes to one of its guides, edited as the project sees the guide: the workspace
 * guide (over its starter) is the layer below, the project layer of that guide's discipline the
 * layer written. Every function takes the takeoff's guide state and the workspace guide, goes
 * through `layer-edit.ts` (never by hand) and returns the new state (undefined when nothing is
 * left), never changing its input; the caller saves it as one step of the project.
 */
import { companyStarter } from './company-edit'
import type { GuideDocument } from './document'
import {
  addEntry,
  keepEntryFields,
  nextEntryId,
  removeEntry,
  resetEntryFields,
  setEntryFields,
  setEntryOff,
} from './layer-edit'
import { type MergedGuide, mergedEntry, mergeGuide } from './merge'
import {
  GUIDE_ENTRY_KIND_LABELS,
  type GuideEntry,
  type GuideEntryField,
  type GuideEntryKind,
  type GuideEntryPatch,
  type GuideProjectLayer,
} from './model'
import { projectLayerFor, withProjectLayer } from './project-guides'
import type { TakeoffGuideState } from './project-state'

/** The id prefix of entries a project adds, as the Guide adjustments' notes. */
export const PROJECT_ENTRY_PREFIX = 'PRJ'

/** The merged guide below the project's layer over `guide`: its starter and the workspace guide. */
export function projectLowerGuide(guide: GuideDocument): MergedGuide {
  const starter = companyStarter(guide)
  return mergeGuide({ ...(starter && { starter }), company: guide })
}

/** The project's layer over `guide` (an empty one naming it when the project has none). */
const layerOf = (state: TakeoffGuideState | undefined, guide: GuideDocument): GuideProjectLayer => {
  const layer = projectLayerFor(state, guide.discipline)
  if (layer.guideId && layer.guideId !== guide.documentId)
    throw new Error('The project’s changes are for another guide of this discipline.')
  return layer
}

/**
 * `guide` as the project sees it (PG14): its starter, the workspace guide and the project's
 * changes to it on top.
 */
export function projectGuideView(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
): MergedGuide {
  const starter = companyStarter(guide)
  const layer = state?.projectLayers?.find((item) =>
    item.guideId ? item.guideId === guide.documentId : item.discipline === guide.discipline,
  )
  return mergeGuide({
    ...(starter && { starter }),
    company: guide,
    ...(layer && { project: { added: layer.added, overrides: layer.overrides } }),
  })
}

/** Whether the project added entry `id` (edited in place, removed rather than switched off). */
export const isProjectEntry = (
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
): boolean => projectLayerFor(state, guide.discipline).added.some((entry) => entry.id === id)

/** Sets fields of entry `id` for the project (a field set back to the guide's value is no change). */
export function editProjectGuideEntry(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
  patch: GuideEntryPatch,
): TakeoffGuideState | undefined {
  if (!mergedEntry(projectGuideView(state, guide), id)) throw new Error(`No entry ${id}.`)
  return withProjectLayer(
    state,
    setEntryFields(layerOf(state, guide), projectLowerGuide(guide), id, patch),
  )
}

/** Reset to workspace guide: the guide's text back for `fields` of entry `id` (every one when absent). */
export function resetProjectGuideEntry(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
  fields?: readonly GuideEntryField[],
): TakeoffGuideState | undefined {
  return withProjectLayer(state, resetEntryFields(layerOf(state, guide), id, fields))
}

/** Keeps the project's text of entry `id` while the workspace guide changed (seen at its version). */
export function keepProjectGuideEntry(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
  fields?: readonly GuideEntryField[],
): TakeoffGuideState | undefined {
  return withProjectLayer(
    state,
    keepEntryFields(layerOf(state, guide), projectLowerGuide(guide), id, fields),
  )
}

/** Switches entry `id` of the workspace guide off for the project, or back on. */
export function switchProjectGuideEntry(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
  off: boolean,
): TakeoffGuideState | undefined {
  if (!mergedEntry(projectLowerGuide(guide), id)) throw new Error(`No entry ${id} in the guide.`)
  return withProjectLayer(state, setEntryOff(layerOf(state, guide), id, off))
}

/**
 * A new project entry of `kind` (title "New <kind>" unless given), last in the guide; returns the
 * state and its id (`PRJ-n`, above every `PRJ-` id the guide and the project use).
 */
export function addProjectGuideEntry(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  kind: GuideEntryKind,
  fields: Partial<Pick<GuideEntry, 'title' | 'summary' | 'body'>> = {},
): { state: TakeoffGuideState | undefined; id: string } {
  const layer = layerOf(state, guide)
  const id = nextEntryId(PROJECT_ENTRY_PREFIX, [
    ...projectGuideView(state, guide).entries.map((merged) => merged.entry.id),
    ...layer.overrides.map((override) => override.id),
  ])
  const entry: GuideEntry = {
    id,
    kind,
    title: fields.title?.trim() || `New ${GUIDE_ENTRY_KIND_LABELS[kind].one.toLowerCase()}`,
    summary: fields.summary ?? '',
    body: fields.body ?? '',
  }
  return { state: withProjectLayer(state, addEntry(layer, entry)), id }
}

/** Removes an entry the project added (an entry of the guide is switched off instead). */
export function removeProjectGuideEntry(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
): TakeoffGuideState | undefined {
  if (!isProjectEntry(state, guide, id)) return switchProjectGuideEntry(state, guide, id, true)
  return withProjectLayer(state, removeEntry(layerOf(state, guide), id))
}

/** The kind of an entry the project added (an entry of the guide keeps its kind). */
export function setProjectGuideEntryKind(
  state: TakeoffGuideState | undefined,
  guide: GuideDocument,
  id: string,
  kind: GuideEntryKind,
): TakeoffGuideState | undefined {
  const layer = layerOf(state, guide)
  if (!layer.added.some((entry) => entry.id === id))
    throw new Error('An entry of the workspace guide keeps its kind.')
  layer.added = layer.added.map((entry) => (entry.id === id ? { ...entry, kind } : entry))
  return withProjectLayer(state, layer)
}
