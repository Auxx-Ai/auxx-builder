/**
 * The PDFs Project › Bring in issue offers as **Existing file** (decision of October 22: Bring in
 * issue can use an existing file), and the ones it preselects.
 *
 * - **In this project** (`issueFileChoices`): the project's PDFs, newest first (members are added
 *   at the end): the listed ones, which may be an issue dropped on the project whose toast was
 *   dismissed, then the hidden `issue` members (an issue kept from before). Split sources and
 *   references are not offered (a source is no issue; a reference's home is another project).
 * - **Library**: the library's other PDFs (not trashed, not in the project); null while read.
 * - **Preselected** (`preselectedIssueFiles`): the newest listed project PDF that `recognizeIssue`
 *   takes as an issue of the others, and the PDFs added just before it that are of the same issue
 *   (an issue of several files); else none.
 *
 * `issueSheetNumbersOf` reads a PDF's sheet numbers as recognition does (the stored index's
 * reading with confidence, else the page's own label); shared with the issue toast's host.
 */
import type { LibraryEntry } from '../../persistence/library-entry'
import {
  isSourceMember,
  type ProjectDocument,
  projectMemberKind,
} from '../../persistence/project-document'
import { readDocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { ownLabel } from '../project/slip-sheet-plan'
import { recognizeIssue } from './reissue'

/** A PDF offered as the issue's file. */
export interface IssueFileChoice {
  documentId: string
  name: string
  /** `project`: a listed member; `issues`: a hidden issue member; `library`: not in the project. */
  place: 'project' | 'issues' | 'library'
  folderId?: string
}

export interface IssueFileChoices {
  /** The project's PDFs, newest first: listed ones, then issue members. */
  project: IssueFileChoice[]
  /** The library's other PDFs; null while the library is read (or without library access). */
  library: IssueFileChoice[] | null
}

/** The choices of `project` and, when read, `library` (see the file comment). */
export function issueFileChoices(
  project: Pick<ProjectDocument, 'members'>,
  library: readonly Pick<LibraryEntry, 'id' | 'kind' | 'name' | 'trashed' | 'folderId'>[] | null,
): IssueFileChoices {
  const pdfs = project.members
    .filter(
      (member) =>
        projectMemberKind(member) === 'pdf' &&
        member.role !== 'reference' &&
        !isSourceMember(member),
    )
    .reverse()
  const choice = (member: (typeof pdfs)[number]): IssueFileChoice => ({
    documentId: member.documentId,
    name: member.fileName,
    place: member.role === 'issue' ? 'issues' : 'project',
  })
  const inProject = new Set(project.members.map((member) => member.documentId))
  return {
    project: [
      ...pdfs.filter((member) => member.role !== 'issue').map(choice),
      ...pdfs.filter((member) => member.role === 'issue').map(choice),
    ],
    library:
      library
        ?.filter((entry) => entry.kind === 'pdf' && !entry.trashed && !inProject.has(entry.id))
        .map((entry) => ({
          documentId: entry.id,
          name: entry.name,
          place: 'library' as const,
          ...(entry.folderId !== undefined && { folderId: entry.folderId }),
        })) ?? null,
  }
}

/**
 * The listed project PDFs that are the issue, newest first: the newest one `recognizeIssue` takes
 * as an issue of the others, then each next older one that is an issue too (the files already
 * taken no drawings of it) and no drawing the issue goes to, until one is not (the run of PDFs
 * added with the issue). Empty: none. `sheetsOf(documentId)` gives a PDF's sheet numbers
 * (undefined: not read).
 */
export function preselectedIssueFiles(
  project: Pick<ProjectDocument, 'members'>,
  choices: readonly IssueFileChoice[],
  sheetsOf: (documentId: string) => readonly (string | null)[] | undefined,
): string[] {
  const taken: string[] = []
  const targets = new Set<string>()
  for (const choice of choices) {
    if (choice.place !== 'project') continue
    if (targets.has(choice.documentId)) break
    const others = {
      members: project.members.filter((member) => !taken.includes(member.documentId)),
    }
    const match = recognizeIssue(
      others,
      {
        documentId: choice.documentId,
        fileName: choice.name,
        sheetNumbers: sheetsOf(choice.documentId) ?? [],
      },
      sheetsOf,
    )
    if (!match) {
      if (taken.length) break
      continue
    }
    taken.push(choice.documentId)
    for (const id of match.memberIds) targets.add(id)
  }
  return taken
}

/** Each page's sheet number: the index's reading with confidence, else the page's own label. */
export async function issueSheetNumbersOf(
  document: PdfDocument,
  store: Parameters<typeof readDocumentIndex>[1],
): Promise<{ numbers: (string | null)[]; indexed: boolean }> {
  const index = await readDocumentIndex(document, store).catch(() => null)
  const byPage = new Map((index?.sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
  const numbers = document.pages.map((page, i) => {
    const sheet = byPage.get(page.id)
    const read =
      sheet && (sheet.confidence === 'high' || sheet.confidence === 'medium')
        ? sheet.sheetNumber?.trim() || null
        : null
    return read ?? ownLabel(page.label, i)
  })
  return { numbers, indexed: index?.state === 'current' }
}
