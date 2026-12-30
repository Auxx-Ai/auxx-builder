/**
 * A project's takeoff as it would read with a template change accepted, so a change's $ effect is
 * the path the change will take and not a second calculation of it. The port is the app's own
 * quantity source, over a library that answers the proposed project:
 *
 * - A project's sheets: the read-only project store built on that document, never the open tab's.
 * - A member PDF: its document with the project's items put in, as opening it would
 *   (`resolveTakeoffSetup`, `settleTakeoffSetup`): folders, conditions, zone sets and fields. A
 *   closed PDF keeps its saved copy until then.
 *
 * It reads only, and writes nothing.
 */
import { agentQuantitySource } from '../../agent/core/quantities'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { EstimateQuantityPort } from '../../shell/estimate-link'
import type { PdfDocumentReader, PdfReadTarget } from '../agent/document-reader-core'
import { createProjectTakeoffSource } from '../agent/project-takeoff-source'
import { createPdfQuantitySource } from '../agent/quantity-source'
import type { SetToolDeps } from '../agent/set-tools'
import { resolveTakeoffSetup, settleTakeoffSetup } from './takeoff-setup'

export interface TemplateWhatIfPort {
  port: EstimateQuantityPort
  dispose(): void
}

/** The port for one proposed project. */
export type TemplateWhatIf = (project: ProjectDocument) => TemplateWhatIfPort

/** `target` as it reads once `project`'s items are in, for a home member of `project`. */
export function targetUnder(project: ProjectDocument, target: PdfReadTarget): PdfReadTarget {
  const member = project.members.find((entry) => entry.documentId === target.documentId)
  if (!member || member.role === 'reference' || (member.kind ?? 'pdf') !== 'pdf') return target
  const resolved = resolveTakeoffSetup(target.document, project)
  if (resolved.records === target.document.records) return target
  const document = structuredClone(target.document)
  document.records = {
    ...document.records,
    takeoffFolders: structuredClone(resolved.records.takeoffFolders),
    measurementTypes: structuredClone(resolved.records.measurementTypes),
    // takeoff-fields.md F14: the project's fields, a template change to one included.
    fields: structuredClone(resolved.records.fields),
  }
  settleTakeoffSetup(target.document, document)
  return Object.assign(Object.create(target) as PdfReadTarget, { document })
}

/** What the port reads over `sets`; `storage`: the project's sheets, when it has any. */
export function createTemplateWhatIf(
  sets: SetToolDeps,
  storage: ProjectSheetStorage | null | undefined,
  documentRevisions: () => Promise<Record<string, string>> = async () => ({}),
): TemplateWhatIf {
  return (project) => {
    const library = {
      ...sets.library,
      readProject: async (id: string) =>
        id === project.documentId ? project : sets.library.readProject(id),
    }
    const projects = storage
      ? createProjectTakeoffSource({
          library: {
            readProject: library.readProject,
            documentRevisions: async () => ({
              ...(await documentRevisions()),
              [project.documentId]: project.revisionId,
            }),
          },
          storage,
          openStore: () => null,
        })
      : null
    const reader: PdfDocumentReader = Object.assign(Object.create(sets.reader), {
      async target(...args: Parameters<PdfDocumentReader['target']>) {
        const target = await sets.reader.target(...args)
        return 'refusal' in target ? target : targetUnder(project, target)
      },
    })
    const source = createPdfQuantitySource(
      reader,
      { ...sets, library, reader },
      projects ? { projectTakeoff: (id) => projects.projectTakeoff(id) } : {},
    )
    return {
      port: { ...agentQuantitySource(), ...source } as EstimateQuantityPort,
      dispose: () => projects?.dispose(),
    }
  }
}
