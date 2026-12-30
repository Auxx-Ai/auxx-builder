/**
 * The project a document's writes belong to: one rule for every agent write and for the PDF app's
 * Checklist section, so the two never answer differently. It reads saved data only, never what an
 * app shows (no tab's current project, no Set panel, no "opened from" memory):
 *
 * 1. the project named (`setId`);
 * 2. else the project whose own view the document is (a project's Sheets tab, `own`);
 * 3. else the document's home project, the one project holding it as more than a reference (P1);
 * 4. else the one project holding it at all (a reference);
 * 5. else none: the document is in no project.
 *
 * Several homes, or no home and several references, is no answer: the caller refuses, naming the
 * projects and asking for `setId` (an app shows the choice instead). A library that cannot say
 * which projects hold the document is no answer either (never "in no project").
 *
 * No React and no browser storage here: the headless agent tools read the rule too.
 */
import type { DocumentSetEntry } from './document-set-rule'

/** Why the rule chose the project it did (`named` … `only`), echoed for the person to see. */
export type OwnerReason = 'named' | 'own' | 'home' | 'only'

export type OwnerChoice<T extends DocumentSetEntry> =
  | { kind: 'project'; id: string; project: T | null; reason: OwnerReason }
  | { kind: 'none' }
  | { kind: 'several'; projects: T[] }

/**
 * The owner of a document among `projects` (its `projectsContaining`), with `setId` named and
 * `own` the project whose own view it is (see the file comment). Pure.
 */
export function chooseOwner<T extends DocumentSetEntry>(
  projects: readonly T[],
  context: { setId?: string | null; own?: string | null } = {},
): OwnerChoice<T> {
  const find = (id: string) => projects.find((project) => project.id === id) ?? null
  if (context.setId)
    return { kind: 'project', id: context.setId, project: find(context.setId), reason: 'named' }
  if (context.own)
    return { kind: 'project', id: context.own, project: find(context.own), reason: 'own' }
  const homes = projects.filter((project) => !project.reference)
  if (homes.length === 1)
    return { kind: 'project', id: homes[0].id, project: homes[0], reason: 'home' }
  if (homes.length > 1) return { kind: 'several', projects: [...homes] }
  if (projects.length === 1)
    return { kind: 'project', id: projects[0].id, project: projects[0], reason: 'only' }
  if (projects.length > 1) return { kind: 'several', projects: [...projects] }
  return { kind: 'none' }
}

/** The projects as a refusal lists them: “Name” (id), … */
export const ownerProjectNames = (projects: readonly DocumentSetEntry[]): string =>
  projects.map((project) => `“${project.name}” (${project.id})`).join(', ')

/** What the rule answers through the library (`documentOwner`). */
export type DocumentOwner =
  | { setId: string; reason: OwnerReason }
  | { setId: null }
  | { refusal: string; projects?: DocumentSetEntry[] }

/**
 * The owner of document `documentId` (see the file comment) through `library`, or the refusal in
 * tool terms: several projects (named, with the next step), or a library that cannot be read.
 * `what` names the document in the refusal ("The open PDF", default "The document").
 */
export async function documentOwner(
  library: { projectsContaining(documentId: string): Promise<DocumentSetEntry[]> },
  documentId: string,
  context: { setId?: string | null; own?: string | null; what?: string } = {},
): Promise<DocumentOwner> {
  const what = context.what ?? 'The document'
  if (context.setId) return { setId: context.setId, reason: 'named' }
  if (context.own) return { setId: context.own, reason: 'own' }
  let projects: DocumentSetEntry[]
  try {
    projects = await library.projectsContaining(documentId)
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    return {
      refusal: `The projects holding ${lower(what)} cannot be read (${why}). Name the project with setId.`,
    }
  }
  const choice = chooseOwner(projects)
  if (choice.kind === 'project') return { setId: choice.id, reason: choice.reason }
  if (choice.kind === 'none') return { setId: null }
  return {
    refusal: `${what} is in ${choice.projects.length} projects: ${ownerProjectNames(choice.projects)}. Name the project with setId.`,
    projects: choice.projects,
  }
}

const lower = (text: string) => (text.startsWith('The ') ? `the ${text.slice(4)}` : text)

/**
 * Where a write landed, as every agent write echoes it (C6): `set` with the project's id, or the
 * document itself (`pdf`: a PDF's own records, `document`: a design's or an estimate's) with
 * `setId` null.
 */
export interface WriteOwner {
  where: 'set' | 'pdf' | 'document'
  setId: string | null
}

/** The echo of a write to project `setId`. */
export const projectWrite = (setId: string): WriteOwner => ({ where: 'set', setId })
