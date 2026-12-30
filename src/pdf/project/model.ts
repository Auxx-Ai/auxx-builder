/**
 * Editing a Set (PDF-5 plan): pure edits of a `ProjectDocument`, each one new revision
 * (`reviseProjectDocument`). The saved shape, its validation and the library's storage are in
 * `src/persistence/set-document.ts` and `library-store.ts` (`saveProject`, `readProject`); this
 * module is the PDF app's side, for the Set panel (P5-l) and slip sheets (P5-n).
 *
 * Members are ordinary PDF documents named by id: adding one never copies it and removing one
 * never deletes it. An edit that would change nothing returns the set unchanged (the same object),
 * so callers can skip the save.
 */
import {
  createProjectDocument,
  reviseProjectDocument,
  type ProjectDocument,
  type ProjectFolder,
  type ProjectMember,
} from '../../persistence/project-document'
import { entrySourceIndexOf, findingRefs, retargetFindings } from '../../persistence/set-findings'

export type { ProjectDocument, ProjectFolder, ProjectMember }
export { createProjectDocument }
// The member edits are shared with the builder (builder sidebar plan).
export { addSetMembers, removeSetMembers, setMemberFor } from '../../persistence/set-members'
// The name, order, folder and discipline edits are shared with the Sets dialog.
export {
  addSetFolder,
  moveSetMembers,
  removeSetFolder,
  renameSet,
  renameSetFolder,
  setMembersDiscipline,
  setMembersFolder,
} from '../../persistence/set-edits'

/** The set with `relativePath` of each member of `paths` (by document id) set, or cleared (null). */
export function setMemberPaths(
  set: ProjectDocument,
  paths: ReadonlyMap<string, string | null>,
): ProjectDocument {
  const changes = set.members.some(
    (member) =>
      paths.has(member.documentId) &&
      (member.relativePath ?? null) !== (paths.get(member.documentId) ?? null),
  )
  if (!changes) return set
  return reviseProjectDocument(set, (draft) => {
    for (const member of draft.members) {
      if (!paths.has(member.documentId)) continue
      const path = paths.get(member.documentId)
      if (path) member.relativePath = path
      else delete member.relativePath
    }
  })
}

/**
 * The set with the member of `documentId` replaced by `member`, in its place and folder (Locate
 * file…, P5-l: the PDF found for a member the set could not find). When `member` is already in the
 * set under its own id, the old member is removed instead. Either way the findings and sheet links
 * on the old document name the new one, their pages through `pages` (old page id → new,
 * `relocatedPages`).
 */
export function replaceSetMember(
  set: ProjectDocument,
  documentId: string,
  member: ProjectMember,
  pages: ReadonlyMap<string, string> = new Map(),
): ProjectDocument {
  const at = set.members.findIndex((item) => item.documentId === documentId)
  if (at < 0 || member.documentId === set.documentId) return set
  const findings = set.findings ?? []
  const sheetLinks = set.sheetLinks ?? []
  const moved = retargetFindings(findings, sheetLinks, documentId, member.documentId, pages)
  const withMoved = (draft: ProjectDocument) => {
    if (moved.findings !== findings) draft.findings = structuredClone([...moved.findings])
    if (moved.sheetLinks !== sheetLinks) draft.sheetLinks = structuredClone([...moved.sheetLinks])
  }
  if (
    member.documentId !== documentId &&
    set.members.some((item) => item.documentId === member.documentId)
  )
    return reviseProjectDocument(set, (draft) => {
      draft.members = draft.members.filter((item) => item.documentId !== documentId)
      withMoved(draft)
    })
  const old = set.members[at]
  const next: ProjectMember = structuredClone(member)
  if (old.folderId !== undefined) next.folderId = old.folderId
  else delete next.folderId
  if (JSON.stringify(old) === JSON.stringify(next)) return set
  return reviseProjectDocument(set, (draft) => {
    draft.members[at] = next
    withMoved(draft)
  })
}

/** A PDF document's file and pages, as `relocatedPages` reads them. */
export interface RelocatedDocument {
  assetId?: string
  pages: readonly { id: string; sourceIndex: number }[]
}

/**
 * The page ids of `documentId`'s findings and sheet links on the document `found` (Locate file…):
 * each old page to the page of `found` showing the same page of the file (`sourceIndex`). The old
 * page's place in the file comes from the old document (`before`) when it can still be read, else
 * from the entry ids that name the page (`table:3:…`). Pages are matched only when the file is the
 * same, or cannot be told (the old document is gone and no sheet link names its file); a different
 * file maps nothing.
 */
export function relocatedPages(
  set: ProjectDocument,
  documentId: string,
  before: RelocatedDocument | null,
  found: RelocatedDocument,
): Map<string, string> {
  const pages = new Map<string, string>()
  const oldAsset =
    before?.assetId ?? set.sheetLinks?.find((link) => link.pdf.documentId === documentId)?.assetId
  if (oldAsset && found.assetId && oldAsset !== found.assetId) return pages
  const newPageOf = new Map<number, string>()
  for (const page of found.pages)
    if (!newPageOf.has(page.sourceIndex)) newPageOf.set(page.sourceIndex, page.id)
  const sourceIndexOf = new Map<string, number>()
  if (before) for (const page of before.pages) sourceIndexOf.set(page.id, page.sourceIndex)
  else
    for (const finding of set.findings ?? [])
      for (const { ref } of findingRefs(finding)) {
        const index = entrySourceIndexOf(ref.entryId)
        if (ref.documentId === documentId && index !== null && !sourceIndexOf.has(ref.pageId))
          sourceIndexOf.set(ref.pageId, index)
      }
  for (const [pageId, index] of sourceIndexOf) {
    const next = newPageOf.get(index)
    if (next) pages.set(pageId, next)
  }
  return pages
}
