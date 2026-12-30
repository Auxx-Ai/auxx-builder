/**
 * The register kept on the project document: the project store holds the register (`sheets`,
 * `issues`, `sheetCollections`) in its history, so a register step and the records it changes are
 * one undo step, and saves it here.
 *
 * `write` puts the register on the project as read now and saves it (compare-and-swap on the
 * project's `revisionId`), only when the project's register is still the one the store last knew
 * stored (`base`): another writer's register (intake, Bring in issue, another tab's step) is never
 * written over. Other changes of the project since (its name, the setup) are kept.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { reviseProjectDocument } from '../../persistence/project-document'
import { sameJson } from '../../shell/history/document-history'
import type { ProjectRegisterState } from './project-history'
import type { ProjectDocumentAccess } from './project-setup'
import type { ProjectRegisterSource } from './project-types'

/** The register of a project document, as it holds it (its own objects). */
export const registerOfProject = (project: ProjectDocument): ProjectRegisterState => ({
  sheets: project.sheets ?? [],
  issues: project.issues ?? [],
  ...(project.sheetCollections ? { sheetCollections: project.sheetCollections } : {}),
})

/** Whether two registers write the same JSON. */
export function sameRegister(a: ProjectRegisterState, b: ProjectRegisterState): boolean {
  if (a === b) return true
  const left = [a.sheets, a.issues, a.sheetCollections ?? []]
  const right = [b.sheets, b.issues, b.sheetCollections ?? []]
  return sameJson(left, right) ?? JSON.stringify(left) === JSON.stringify(right)
}

/**
 * `project` with `register` (a new revision of it). An empty list is left out (a project document
 * holds none), so a register step may leave the project without sheets or issues.
 */
export function projectWithRegister(
  project: ProjectDocument,
  register: ProjectRegisterState,
): ProjectDocument {
  return reviseProjectDocument(project, (draft) => {
    if (register.sheets.length) draft.sheets = structuredClone([...register.sheets])
    else delete draft.sheets
    if (register.issues.length) draft.issues = structuredClone([...register.issues])
    else delete draft.issues
    if (register.sheetCollections?.length)
      draft.sheetCollections = structuredClone([...register.sheetCollections])
    else delete draft.sheetCollections
  })
}

/** The register source over the project document (see the file comment). */
export function projectDocumentRegisterSource(
  access: ProjectDocumentAccess,
): ProjectRegisterSource {
  return {
    async write(register, base) {
      const project = access.project()
      if (!sameRegister(registerOfProject(project), base)) return 'conflict'
      return access.save(projectWithRegister(project, register))
    },
  }
}
