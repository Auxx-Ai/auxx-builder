/**
 * The Set's drawing phase and project notes ("Layers" 3, UI table "Phase" and "Project notes"):
 * pure edits of a `ProjectDocument`, each one new revision (`reviseProjectDocument`), returning the
 * same set when nothing changes (as `model.ts`). The project layer is edited only through
 * `src/guides/layer-edit.ts`.
 */
import {
  addEntry,
  type GuideEntry,
  type GuideProjectLayer,
  nextEntryId,
  projectLayerFor,
  removeEntry,
  setEntryOff,
  withProjectLayer,
} from '../../guides'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'

// The phase edits are shared with the Sets dialog.
export { setMembersPhase, setSetPhase } from '../../persistence/set-edits'

/**
 * The project layer of `discipline` on the set (an empty one when it has none, naming the listed
 * guide of that discipline, PG10).
 */
export function projectLayerOf(set: ProjectDocument, discipline: string): GuideProjectLayer {
  return projectLayerFor(set.guides, discipline)
}

/** The set with `layer` in place of its project layer of the same discipline. */
function withLayer(set: ProjectDocument, layer: GuideProjectLayer): ProjectDocument {
  return reviseProjectDocument(set, (draft) => {
    const guides = withProjectLayer(draft.guides, layer)
    if (guides) draft.guides = guides
    else delete draft.guides
  })
}

/**
 * A new project note's id: `PRJ-n`, one above every `PRJ-` id of `ids` (the merged guide's entries,
 * the project's included).
 */
export const nextProjectNoteId = (ids: Iterable<string>): string => nextEntryId('PRJ', ids)

/** The set with `entry` added to the project layer of `discipline`. */
export function addProjectNote(
  set: ProjectDocument,
  discipline: string,
  entry: GuideEntry,
): ProjectDocument {
  return withLayer(set, addEntry(projectLayerOf(set, discipline), entry))
}

/** The set without the project note `id` of `discipline`. */
export function removeProjectNote(
  set: ProjectDocument,
  discipline: string,
  id: string,
): ProjectDocument {
  const layer = projectLayerOf(set, discipline)
  if (!layer.added.some((entry) => entry.id === id)) return set
  return withLayer(set, removeEntry(layer, id))
}

/** The set with entry `id` of the company guide switched off (or back on) for this project. */
export function setProjectEntryOff(
  set: ProjectDocument,
  discipline: string,
  id: string,
  off: boolean,
): ProjectDocument {
  const layer = projectLayerOf(set, discipline)
  const current = layer.overrides.some((override) => override.id === id && override.off)
  if (current === off) return set
  return withLayer(set, setEntryOff(layer, id, off))
}

/** A row of the Guide adjustments section (formerly Project notes, H17). */
export type ProjectNoteRow =
  | { kind: 'note'; discipline: string; entry: GuideEntry }
  | { kind: 'off'; discipline: string; entryId: string }

/** The project's notes, then the entries it switched off, discipline by discipline. */
export function projectNoteRows(set: ProjectDocument): ProjectNoteRow[] {
  const rows: ProjectNoteRow[] = []
  for (const layer of set.guides?.projectLayers ?? []) {
    for (const entry of layer.added)
      rows.push({ kind: 'note', discipline: layer.discipline, entry })
    for (const override of layer.overrides)
      if (override.off)
        rows.push({ kind: 'off', discipline: layer.discipline, entryId: override.id })
  }
  return rows
}
