/**
 * The move of a project's schema 14 contacts into the Company directory (project-home-and-shared-
 * records.md). Project schema 15 reads them into `legacyContacts`, since a project's upgrade cannot
 * write another document; this moves each into the directory (its company found by name or added,
 * its person likewise within it) and gives the project one pick per contact, with the contact's id
 * (an estimate's `info.bidTo` keeps naming it) and role. Idempotent: a project without
 * `legacyContacts` is returned as it is, and merging the same contacts into the directory again
 * changes nothing.
 *
 * Where it runs: `migrateProjectContacts` inside a `SetEditor` edit (`set-editor.ts`), so the
 * project's step saves and undoes as any other, e.g.
 * `sharedSetEditor(library).edit(id, 'Move contacts to the directory', (current) =>
 * migrateProjectContacts(library, current))` when Project › Contacts or Home opens a project with
 * `legacyContacts` (`hasLegacyContacts`).
 */
import {
  carryCompanies,
  type CompanyDirectoryDocument,
  companyById,
  type DirectoryCompany,
  type DirectoryLibrary,
  editCompanyDirectory,
  mergeLegacyContacts,
} from '../directory'
import type { ProjectContactPick } from '../project-records/records'
import { type ProjectDocument, reviseProjectDocument } from './project-document'

/** Whether `project` still holds schema 14 contacts to move into the directory. */
export const hasLegacyContacts = (project: Pick<ProjectDocument, 'legacyContacts'>): boolean =>
  !!project.legacyContacts?.length

/**
 * `directory` with `project`'s legacy contacts merged in and `project` with them as picks after its
 * own (one revision each; the same objects when there is nothing to move). Pure.
 */
export function migrateProjectContactsInto(
  directory: CompanyDirectoryDocument,
  project: ProjectDocument,
  now = new Date(),
): { directory: CompanyDirectoryDocument; project: ProjectDocument } {
  const legacy = project.legacyContacts ?? []
  if (!legacy.length) return { directory, project }
  const merged = mergeLegacyContacts(directory, legacy, now)
  const taken = new Set((project.contacts ?? []).map((pick) => pick.id))
  const picks: ProjectContactPick[] = []
  for (const [index, contact] of legacy.entries()) {
    const link = merged.links[index]
    if (!link) continue
    picks.push({
      id: taken.has(contact.id) ? crypto.randomUUID() : contact.id,
      companyId: link.companyId,
      ...(link.personId && { personIds: [link.personId] }),
      role: contact.role,
    })
  }
  return {
    directory: merged.directory,
    project: reviseProjectDocument(
      project,
      (draft) => {
        draft.contacts = [...(draft.contacts ?? []), ...picks]
        delete draft.legacyContacts
      },
      now,
    ),
  }
}

/**
 * `project` with its legacy contacts moved into the library's Company directory (created on first
 * use and saved here when it changes), as picks; the same project when it has none. The caller
 * saves the project (a `SetEditor` edit). A directory save conflict throws; nothing of the project
 * changed then, and a later run finds the contacts already merged.
 */
export async function migrateProjectContacts(
  library: DirectoryLibrary,
  project: ProjectDocument,
): Promise<ProjectDocument> {
  if (!hasLegacyContacts(project)) return project
  let next = project
  await editCompanyDirectory(library, (directory) => {
    const moved = migrateProjectContactsInto(directory, project)
    next = moved.project
    return { directory: moved.directory }
  })
  return next
}

/**
 * What a project's picks need when it moves to a workspace: `into` (the target workspace's
 * directory) with the picked companies added, found by name as `mergeDirectories` does, and
 * `project` with its picks on the ids they landed on. A company is looked for in `from` in order, a
 * pick found in none of them left as it is. The same objects when nothing changes. Pure.
 */
export function carryProjectPicks(
  project: ProjectDocument,
  into: CompanyDirectoryDocument,
  from: readonly CompanyDirectoryDocument[],
): { project: ProjectDocument; directory: CompanyDirectoryDocument } {
  const companies = new Map<string, DirectoryCompany>()
  for (const { companyId } of project.contacts ?? []) {
    if (companies.has(companyId)) continue
    for (const directory of from) {
      const company = companyById(directory, companyId)
      if (!company) continue
      companies.set(companyId, company)
      break
    }
  }
  if (!companies.size) return { project, directory: into }
  const { directory, landed } = carryCompanies(into, [...companies.values()])
  let changed = false
  const moved = (project.contacts ?? []).map((pick): ProjectContactPick => {
    const went = landed.get(pick.companyId)
    if (!went) return pick
    const people = pick.personIds?.map((id) => went.people.get(id) ?? id)
    const same =
      went.companyId === pick.companyId &&
      (people ?? []).every((id, index) => id === pick.personIds?.[index])
    if (same) return pick
    changed = true
    return { ...pick, companyId: went.companyId, ...(people && { personIds: people }) }
  })
  if (!changed) return { project, directory }
  return {
    project: reviseProjectDocument(project, (draft) => {
      draft.contacts = moved
    }),
    directory,
  }
}
