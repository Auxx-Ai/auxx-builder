/**
 * The checklist feeds the project's scope: a checklist item of the project's checklist set to
 * Assumed is a qualification of the project, one set to Excluded an exclusion, with no copy step.
 * Each write of the project's checklist keeps the scope items whose `source.checklistItemId` names
 * an item in step: added when the item becomes Assumed or Excluded, its kind and text following the
 * item; removed when the item goes back, unless the scope item was reworded (its text is no longer
 * the text the checklist generated). The text is the one the checklist offers used
 * (`checklistScopeNotes`): the entry's qualification for an assumption, its title and note for an
 * exclusion.
 *
 * A PDF outside a project has no project scope: its checklist feeds nothing.
 */
import {
  type ChecklistScopeNote,
  checklistScopeNotes,
  type GuideDocument,
  type TakeoffGuideState,
  takeoffGuides,
} from '../../guides'
import type { ProjectDocument } from '../../persistence/project-document'
import { orderAfter, type ProjectScopeItem } from '../../project-records/records'

const same = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && a.trim() === b.trim()

/**
 * The project's scope items after its checklist went from `before` to `after` (the generated notes
 * of each, `checklistScopeNotes`). Items without a checklist source are kept as they are; the list
 * returned is `scope` itself when nothing changes.
 */
export function checklistScopeItems(
  scope: readonly ProjectScopeItem[],
  before: readonly ChecklistScopeNote[],
  after: readonly ChecklistScopeNote[],
  newId: () => string = () => crypto.randomUUID(),
): readonly ProjectScopeItem[] {
  const was = new Map(before.map((note) => [note.itemId, note]))
  const now = new Map(after.map((note) => [note.itemId, note]))
  let changed = false
  const next: ProjectScopeItem[] = []
  const linked = new Set<string>()
  for (const item of scope) {
    const itemId = item.source?.checklistItemId
    if (!itemId) {
      next.push(item)
      continue
    }
    linked.add(itemId)
    const generated = now.get(itemId)
    // Reworded: the text is neither what the checklist generated before nor what it generates now.
    const reworded = !same(item.text, was.get(itemId)?.text) && !same(item.text, generated?.text)
    if (!generated) {
      // The item went back to Open, Found or RFI (or its entry is gone): the scope item goes.
      if (reworded) next.push(item)
      else changed = true
      continue
    }
    const text = reworded ? item.text : generated.text
    if (item.kind === generated.kind && item.text === text) next.push(item)
    else {
      changed = true
      next.push({ ...item, kind: generated.kind, text })
    }
  }
  for (const note of after) {
    if (linked.has(note.itemId) || !note.text.trim()) continue
    changed = true
    next.push({
      id: newId(),
      kind: note.kind,
      text: note.text,
      order: orderAfter(next),
      source: { checklistItemId: note.itemId },
    })
  }
  return changed ? next : scope
}

/** The disciplines of the project's members (the qualification variants). */
const memberDisciplines = (project: Pick<ProjectDocument, 'members'>): string[] => [
  ...new Set(project.members.flatMap((member) => (member.discipline ? [member.discipline] : []))),
]

/** The notes the project's checklist in `state` generates, with the company guides. */
export function projectChecklistNotes(
  project: Pick<ProjectDocument, 'members'>,
  state: TakeoffGuideState | undefined,
  company: readonly GuideDocument[],
): ChecklistScopeNote[] {
  if (!state?.checklist) return []
  return checklistScopeNotes(
    state,
    takeoffGuides({ company: [...company], state }),
    memberDisciplines(project),
  )
}

/**
 * Writes `next` as the project's checklist into `draft` (inside `reviseProjectDocument`) and keeps
 * its scope items in step (H15). `before` is the state the change was made on (the project's, with
 * a PDF's leftover merged in); absent, the draft's own.
 */
export function writeProjectChecklist(
  draft: ProjectDocument,
  next: TakeoffGuideState | undefined,
  company: readonly GuideDocument[],
  before: TakeoffGuideState | undefined = draft.guides,
): void {
  const scope = draft.scope ?? []
  const synced = checklistScopeItems(
    scope,
    projectChecklistNotes(draft, before, company),
    projectChecklistNotes(draft, next, company),
  )
  if (next) draft.guides = next
  else delete draft.guides
  if (synced !== scope) draft.scope = [...synced]
}
