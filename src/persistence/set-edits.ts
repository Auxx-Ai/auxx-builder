/**
 * Pure edits of a Set's name, phase, member order, folders, disciplines and phases (PDF-5 plan; set
 * schema 5 disciplines), each one new revision (`reviseProjectDocument`), returning the same set
 * when nothing changes. Moved here from `src/pdf/project/model.ts`, `order.ts` and `guide-edits.ts`
 * for the Sets dialog, which edits any set from every app; those modules re-export them, as they do
 * the member edits of `set-members.ts`.
 *
 * The order (S2): the Set panel lists the members at the top of the set first, then each folder in
 * the order of `folders`, the members of each in the order of `members`; that listed order is the
 * set's **reading order**.
 */
import type { DrawingPhase } from '../guides/phase'
import type { SetDiscipline } from './set-disciplines'
import {
  reviseProjectDocument,
  type ProjectDocument,
  type ProjectFolder,
  type ProjectMember,
  visibleMembers,
} from './project-document'

/** The set with the discipline of the members of `documentIds` set, or cleared (null). */
export function setMembersDiscipline(
  set: ProjectDocument,
  documentIds: Iterable<string>,
  discipline: SetDiscipline | null,
): ProjectDocument {
  const ids = new Set(documentIds)
  if (
    !set.members.some(
      (member) => ids.has(member.documentId) && (member.discipline ?? null) !== discipline,
    )
  )
    return set
  return reviseProjectDocument(set, (draft) => {
    for (const member of draft.members) {
      if (!ids.has(member.documentId)) continue
      if (discipline) member.discipline = discipline
      else delete member.discipline
    }
  })
}

/** The set with `name`. */
export function renameSet(set: ProjectDocument, name: string): ProjectDocument {
  const trimmed = name.trim()
  if (trimmed === set.name) return set
  return reviseProjectDocument(set, (draft) => {
    draft.name = trimmed
  })
}

/**
 * The set with the members of `documentIds` moved, in their current order, to stand before the
 * member at `index` of the current list (the end for `members.length`).
 */
export function moveSetMembers(
  set: ProjectDocument,
  documentIds: Iterable<string>,
  index: number,
): ProjectDocument {
  const moved = new Set(documentIds)
  const moving = set.members.filter((member) => moved.has(member.documentId))
  if (!moving.length) return set
  const at = Math.max(0, Math.min(index, set.members.length))
  const before = set.members.slice(0, at).filter((member) => !moved.has(member.documentId))
  const after = set.members.slice(at).filter((member) => !moved.has(member.documentId))
  const order = [...before, ...moving, ...after]
  if (order.every((member, i) => member === set.members[i])) return set
  return reviseProjectDocument(set, (draft) => {
    draft.members = structuredClone(order)
  })
}

/** The set with a new folder named `name` (at the end); `id` defaults to a new one. */
export function addSetFolder(
  set: ProjectDocument,
  name: string,
  id: string = globalThis.crypto.randomUUID(),
): ProjectDocument {
  return reviseProjectDocument(set, (draft) => {
    draft.folders = [...(draft.folders ?? []), { id, name: name.trim() }]
  })
}

/** The set with folder `folderId` renamed. */
export function renameSetFolder(
  set: ProjectDocument,
  folderId: string,
  name: string,
): ProjectDocument {
  const folder = set.folders?.find((item) => item.id === folderId)
  if (!folder || folder.name === name.trim()) return set
  return reviseProjectDocument(set, (draft) => {
    for (const item of draft.folders ?? []) if (item.id === folderId) item.name = name.trim()
  })
}

/** The set without folder `folderId`; its members stay in the set, at the top. */
export function removeSetFolder(set: ProjectDocument, folderId: string): ProjectDocument {
  if (!set.folders?.some((folder) => folder.id === folderId)) return set
  return reviseProjectDocument(set, (draft) => {
    draft.folders = draft.folders?.filter((folder) => folder.id !== folderId)
    for (const member of draft.members) if (member.folderId === folderId) delete member.folderId
  })
}

/** The set with the members of `documentIds` in folder `folderId` (null: at the top). */
export function setMembersFolder(
  set: ProjectDocument,
  documentIds: Iterable<string>,
  folderId: string | null,
): ProjectDocument {
  if (folderId !== null && !set.folders?.some((folder) => folder.id === folderId)) return set
  const ids = new Set(documentIds)
  const changes = set.members.some(
    (member) => ids.has(member.documentId) && (member.folderId ?? null) !== folderId,
  )
  if (!changes) return set
  return reviseProjectDocument(set, (draft) => {
    for (const member of draft.members)
      if (ids.has(member.documentId)) {
        if (folderId === null) delete member.folderId
        else member.folderId = folderId
      }
  })
}

/** The members of one folder (or of the top of the set: `folder` null), in set order. */
export interface SetMemberGroup {
  folder: ProjectFolder | null
  members: ProjectMember[]
}

/**
 * The panel's groups: the top of the set (always, maybe empty), then every folder. Split sources
 * are left out (`visibleMembers`, VS6), so the set order and everything following it (Next sheet,
 * set-wide search, the Markups List across the set, Export set) never reaches them.
 */
export function setMemberGroups(set: ProjectDocument): SetMemberGroup[] {
  const folders = set.folders ?? []
  const known = new Set(folders.map((folder) => folder.id))
  const members = visibleMembers(set)
  const top = members.filter(
    (member) => member.folderId === undefined || !known.has(member.folderId),
  )
  return [
    { folder: null, members: top },
    ...folders.map((folder) => ({
      folder,
      members: members.filter((member) => member.folderId === folder.id),
    })),
  ]
}

/** The members in reading order (the panel's order). */
export function setReadingOrder(set: ProjectDocument): ProjectMember[] {
  return setMemberGroups(set).flatMap((group) => group.members)
}

/**
 * Where Move up (`-1`) or Move down (`1`) puts a member within its group: the `index` for
 * `moveSetMembers`, or null at the group's end.
 */
export function setMemberStepIndex(
  set: ProjectDocument,
  documentId: string,
  direction: -1 | 1,
): number | null {
  const group = setMemberGroups(set).find((item) =>
    item.members.some((member) => member.documentId === documentId),
  )
  if (!group) return null
  const at = group.members.findIndex((member) => member.documentId === documentId)
  const neighbor = group.members[at + direction]
  if (!neighbor) return null
  const index = set.members.indexOf(neighbor)
  return direction < 0 ? index : index + 1
}

/**
 * Where member `documentId` stands within its group (`setMemberGroups`): its `index` there and the
 * group's `count`, for `moveMenuEntries`; null when it is not in a group (a split source).
 */
export function setMemberPlace(
  set: ProjectDocument,
  documentId: string,
): { index: number; count: number } | null {
  for (const group of setMemberGroups(set)) {
    const index = group.members.findIndex((member) => member.documentId === documentId)
    if (index >= 0) return { index, count: group.members.length }
  }
  return null
}

/**
 * The `index` for `moveSetMembers` that puts member `documentId` at `toIndex` of its group's new
 * order (RO3), passing over the members the group leaves out; null when nothing changes.
 */
export function setMemberMoveIndex(
  set: ProjectDocument,
  documentId: string,
  toIndex: number,
): number | null {
  const group = setMemberGroups(set).find((item) =>
    item.members.some((member) => member.documentId === documentId),
  )
  if (!group) return null
  const from = group.members.findIndex((member) => member.documentId === documentId)
  const rest = group.members.filter((member) => member.documentId !== documentId)
  const at = Math.max(0, Math.min(Math.round(toIndex), rest.length))
  if (at === from || !rest.length) return null
  return at < rest.length ? set.members.indexOf(rest[at]) : set.members.indexOf(rest[at - 1]) + 1
}

/** The set with its drawing phase set, or cleared (null). */
export function setSetPhase(set: ProjectDocument, phase: DrawingPhase | null): ProjectDocument {
  if ((set.phase ?? null) === phase) return set
  return reviseProjectDocument(set, (draft) => {
    if (phase) draft.phase = phase
    else delete draft.phase
  })
}

/** The set with the members of `documentIds` given their own phase, or back to the set's (null). */
export function setMembersPhase(
  set: ProjectDocument,
  documentIds: Iterable<string>,
  phase: DrawingPhase | null,
): ProjectDocument {
  const ids = new Set(documentIds)
  if (!set.members.some((member) => ids.has(member.documentId) && (member.phase ?? null) !== phase))
    return set
  return reviseProjectDocument(set, (draft) => {
    for (const member of draft.members) {
      if (!ids.has(member.documentId)) continue
      if (phase) member.phase = phase
      else delete member.phase
    }
  })
}
