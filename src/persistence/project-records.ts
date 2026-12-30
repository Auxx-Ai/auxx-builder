/**
 * Edits of the project's Home records (the shapes in `src/project-records/records.ts`): status,
 * scope items, notes, contact picks, files and the job. Pure edits of a `ProjectDocument`, each one
 * new revision (`reviseProjectDocument`), returning the same project when nothing changes (as
 * `src/pdf/project/guide-edits.ts`). A record added without an id gets a new one; the edits do not
 * validate (the library refuses an invalid project on save).
 */
import {
  type JobRecord,
  orderAfter,
  type ProjectContactPick,
  type ProjectFile,
  type ProjectNote,
  type ProjectScopeItem,
  type ProjectStatus,
} from '../project-records/records'
import { type ProjectDocument, reviseProjectDocument } from './project-document'

type ListKey = 'scope' | 'notes' | 'contacts' | 'files'
type RecordOf<K extends ListKey> = NonNullable<ProjectDocument[K]>[number]
/** A record to add: its id optional (a new one when absent). */
type NewRecord<T extends { id: string }> = Omit<T, 'id'> & { id?: string }
/** A change of a record: the fields given replace its own; a field given as `undefined` goes. */
type RecordPatch<T> = { [K in Exclude<keyof T, 'id'>]?: T[K] | undefined }

function addTo<K extends ListKey>(
  project: ProjectDocument,
  key: K,
  record: RecordOf<K>,
): ProjectDocument {
  return reviseProjectDocument(project, (draft) => {
    draft[key] = [...(draft[key] ?? []), record] as ProjectDocument[K]
  })
}

function updateIn<K extends ListKey>(
  project: ProjectDocument,
  key: K,
  id: string,
  patch: RecordPatch<RecordOf<K>>,
): ProjectDocument {
  const list = (project[key] ?? []) as RecordOf<K>[]
  const index = list.findIndex((record) => record.id === id)
  if (index < 0) return project
  const next = { ...list[index] } as Record<string, unknown>
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'id') continue
    if (value === undefined) delete next[field]
    else next[field] = value
  }
  if (JSON.stringify(next) === JSON.stringify(list[index])) return project
  return reviseProjectDocument(project, (draft) => {
    ;(draft[key] as unknown as Record<string, unknown>[])[index] = next
  })
}

function removeFrom(project: ProjectDocument, key: ListKey, id: string): ProjectDocument {
  if (!project[key]?.some((record) => record.id === id)) return project
  return reviseProjectDocument(project, (draft) => {
    draft[key] = draft[key]?.filter((record) => record.id !== id) as never
  })
}

/** `ids` first in their order, then the records `ids` does not name, in theirs. */
function inOrder<T extends { id: string }>(list: readonly T[], ids: readonly string[]): T[] {
  const named = ids.flatMap((id) => list.filter((record) => record.id === id))
  return [...named, ...list.filter((record) => !named.includes(record))]
}

// --- Status (H8) ---------------------------------------------------------------------------------

/** The project with its status set by hand, or (`undefined`) derived again. */
export function setProjectStatus(
  project: ProjectDocument,
  status: ProjectStatus | undefined,
): ProjectDocument {
  if (project.status === status) return project
  return reviseProjectDocument(project, (draft) => {
    if (status) draft.status = status
    else delete draft.status
  })
}

// --- Scope items (H15) ---------------------------------------------------------------------------

/** The project with scope `item` added; without an `order`, after the others. */
export function addScopeItem(
  project: ProjectDocument,
  item: Omit<NewRecord<ProjectScopeItem>, 'order'> & { order?: number },
): ProjectDocument {
  return addTo(project, 'scope', {
    ...item,
    id: item.id ?? crypto.randomUUID(),
    order: item.order ?? orderAfter(project.scope ?? []),
  })
}

/** The project with scope item `id` changed by `patch`. */
export const updateScopeItem = (
  project: ProjectDocument,
  id: string,
  patch: RecordPatch<ProjectScopeItem>,
): ProjectDocument => updateIn(project, 'scope', id, patch)

/** The project without scope item `id`. */
export const removeScopeItem = (project: ProjectDocument, id: string): ProjectDocument =>
  removeFrom(project, 'scope', id)

/**
 * The project with its scope items ordered as `ids` (orders 1, 2, …), the items `ids` does not name
 * after them in their current order.
 */
export function reorderScopeItems(
  project: ProjectDocument,
  ids: readonly string[],
): ProjectDocument {
  const current = [...(project.scope ?? [])].sort((a, b) => a.order - b.order)
  const next = inOrder(current, ids).map((item, index) => ({ ...item, order: index + 1 }))
  if (JSON.stringify(next) === JSON.stringify(project.scope ?? [])) return project
  return reviseProjectDocument(project, (draft) => {
    draft.scope = next
  })
}

// --- Notes (H7) ----------------------------------------------------------------------------------

/** The project with `note` added; without `at`, written now. */
export function addNote(
  project: ProjectDocument,
  note: Omit<NewRecord<ProjectNote>, 'at'> & { at?: string },
  now = new Date(),
): ProjectDocument {
  return addTo(project, 'notes', {
    ...note,
    id: note.id ?? crypto.randomUUID(),
    at: note.at ?? now.toISOString(),
  })
}

/** The project with note `id` changed by `patch`. */
export const updateNote = (
  project: ProjectDocument,
  id: string,
  patch: RecordPatch<ProjectNote>,
): ProjectDocument => updateIn(project, 'notes', id, patch)

/** The project without note `id`. */
export const removeNote = (project: ProjectDocument, id: string): ProjectDocument =>
  removeFrom(project, 'notes', id)

// --- Contact picks (H25) -------------------------------------------------------------------------

/**
 * The project with `pick` (a directory company, optionally people of it, and its role here) added
 * after the others. An empty `personIds` is dropped on save.
 */
export const addPick = (
  project: ProjectDocument,
  pick: NewRecord<ProjectContactPick>,
): ProjectDocument => addTo(project, 'contacts', { ...pick, id: pick.id ?? crypto.randomUUID() })

/** The project with pick `id` changed by `patch` (its company, people or role). */
export const updatePick = (
  project: ProjectDocument,
  id: string,
  patch: RecordPatch<ProjectContactPick>,
): ProjectDocument => updateIn(project, 'contacts', id, patch)

/** The project without pick `id`. */
export const removePick = (project: ProjectDocument, id: string): ProjectDocument =>
  removeFrom(project, 'contacts', id)

/** The project with its picks ordered as `ids`, the others after them. */
export function reorderPicks(project: ProjectDocument, ids: readonly string[]): ProjectDocument {
  const next = inOrder(project.contacts ?? [], ids)
  if (next.every((pick, index) => pick === project.contacts?.[index])) return project
  return reviseProjectDocument(project, (draft) => {
    draft.contacts = structuredClone(next)
  })
}

/** The project's GC picks, in order: what an estimate's Bid to picks among (H25). */
export const gcPicks = (project: Pick<ProjectDocument, 'contacts'>): ProjectContactPick[] =>
  (project.contacts ?? []).filter((pick) => pick.role === 'gc')

/** The project's client: its first Client pick (H25), what Project › General picks. */
export const clientPick = (
  project: Pick<ProjectDocument, 'contacts'>,
): ProjectContactPick | undefined => (project.contacts ?? []).find((pick) => pick.role === 'client')

/**
 * The project with its client (`clientPick`) the company `pick.companyId` and its people, added as
 * a Client pick with `pick.id` when it has none, and `info.client` the company's `name` (what an
 * estimate of the project mirrors). An empty `personIds` is dropped.
 */
export function setClientPick(
  project: ProjectDocument,
  pick: { id: string; companyId: string; personIds?: string[] },
  name: string,
): ProjectDocument {
  const personIds = pick.personIds?.length ? pick.personIds : undefined
  const current = clientPick(project)
  let next = current
    ? updatePick(project, current.id, { companyId: pick.companyId, personIds })
    : addPick(project, { id: pick.id, companyId: pick.companyId, personIds, role: 'client' })
  if (name && next.info?.client !== name)
    next = reviseProjectDocument(next, (draft) => {
      draft.info = { ...draft.info, client: name }
    })
  return next
}

// --- Files (H20) ---------------------------------------------------------------------------------

/** The project with `file` added after the others; without `addedAt`, added now. */
export function addFile(
  project: ProjectDocument,
  file: Omit<NewRecord<ProjectFile>, 'addedAt'> & { addedAt?: string },
  now = new Date(),
): ProjectDocument {
  return addTo(project, 'files', {
    ...file,
    id: file.id ?? crypto.randomUUID(),
    addedAt: file.addedAt ?? now.toISOString(),
  })
}

/** The project with file `id` changed by `patch`. */
export const updateFile = (
  project: ProjectDocument,
  id: string,
  patch: RecordPatch<ProjectFile>,
): ProjectDocument => updateIn(project, 'files', id, patch)

/** The project without file `id`. */
export const removeFile = (project: ProjectDocument, id: string): ProjectDocument =>
  removeFrom(project, 'files', id)

/** The project with its files ordered as `ids`, the others after them. */
export function reorderFiles(project: ProjectDocument, ids: readonly string[]): ProjectDocument {
  const next = inOrder(project.files ?? [], ids)
  if (next.every((file, index) => file === project.files?.[index])) return project
  return reviseProjectDocument(project, (draft) => {
    draft.files = structuredClone(next)
  })
}

// --- The job (H8, H18) ---------------------------------------------------------------------------

/** The project with `job` as its job, or (`undefined`) without one. */
export function setProjectJob(
  project: ProjectDocument,
  job: JobRecord | undefined,
): ProjectDocument {
  if (JSON.stringify(project.job) === JSON.stringify(job)) return project
  return reviseProjectDocument(project, (draft) => {
    if (job) draft.job = structuredClone(job)
    else delete draft.job
  })
}

/**
 * The project with a homed estimate's `job` moved onto it (H18): the job's number becomes the
 * project's `info.number` when that is empty (one job number), else it stays the job's own
 * (`jobNumberDiffers` flags it on Home). The caller removes the job from the estimate.
 */
export function moveJobToProject(project: ProjectDocument, job: JobRecord): ProjectDocument {
  const next = structuredClone(job)
  const number = next.number?.trim()
  const takeNumber = !!number && !project.info?.number?.trim()
  if (takeNumber) delete next.number
  return reviseProjectDocument(project, (draft) => {
    draft.job = next
    if (takeNumber) draft.info = { ...draft.info, number }
  })
}

/** Whether the project's job keeps a number of its own that is not the project's (H18). */
export function jobNumberDiffers(project: Pick<ProjectDocument, 'info' | 'job'>): boolean {
  const own = project.job?.number?.trim()
  return !!own && own !== project.info?.number?.trim()
}
