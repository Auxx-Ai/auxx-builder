/**
 * The guide source the PDF app lends (`src/guides/source.ts`): the library's company guides (read
 * once and kept until the library changes) and the takeoff a document belongs to. Which Set: the
 * one owner rule of the agent's writes and the Checklist section (`chooseOwner`, C6 and R8; no UI
 * state): its home project, else the one project holding it; a document in no Set, or in several
 * with no home, is its own takeoff (a PDF's own phase and guide state, `pdfSchemaVersion` 29).
 */
import type { GuideDocument } from '../../guides/document'
import { isDrawingPhase } from '../../guides/phase'
import type { TakeoffGuideState } from '../../guides/project-state'
import type { GuideSource, GuideTakeoff } from '../../guides/source'
import type { LibraryEntry } from '../../persistence/library-entry'
import { memberPhase, type ProjectDocument } from '../../persistence/project-document'
import type { LibraryStore } from '../../platform/platform'
import { chooseOwner } from '../../shell/document-owner-rule'
import { openProjectOf } from './open-pdfs'

export interface GuideSourceDeps {
  library: Pick<
    LibraryStore,
    'readGuides' | 'saveGuide' | 'readProject' | 'projectsContaining' | 'readPdf' | 'subscribe'
  > &
    Partial<Pick<LibraryStore, 'subscribeOwnWrites'>>
  /** The set as this tab knows it last (the Set panel's, else the library's). */
  readProject?(id: string): Promise<ProjectDocument>
}

/**
 * The Set holding `documentId` this tab means, or null: a project's own view (its Sheets tab) is
 * that project's, by its store (`own`, else the app's open document's store).
 */
async function setHolding(
  deps: GuideSourceDeps,
  documentId: string,
  own?: string,
): Promise<string | null> {
  const project = own ?? openProjectOf(documentId)
  if (project) return project
  const containing = await deps.library
    .projectsContaining(documentId)
    .catch(() => [] as LibraryEntry[])
  const owner = chooseOwner(containing)
  return owner.kind === 'project' ? owner.id : null
}

const guideStateOf = (value: unknown): TakeoffGuideState | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as TakeoffGuideState)
    : undefined

/** The PDF app's guide source over `deps`; `dispose` stops following the library. */
export function createPdfGuideSource(deps: GuideSourceDeps): GuideSource & { dispose(): void } {
  let company: Promise<GuideDocument[]> | null = null
  const forget = () => {
    company = null
  }
  const unsubscribe = deps.library.subscribe(forget)
  const unsubscribeOwn = deps.library.subscribeOwnWrites?.(forget)
  const readProject = deps.readProject ?? ((id: string) => deps.library.readProject(id))

  const takeoffOfSet = (set: ProjectDocument, documentId: string | null): GuideTakeoff => {
    const member = documentId
      ? set.members.find((candidate) => candidate.documentId === documentId)
      : undefined
    const phase = member ? memberPhase(set, member) : set.phase
    return {
      owner: { kind: 'project', id: set.documentId, name: set.name },
      documentId,
      ...(phase && { phase }),
      phaseFrom: member?.phase ? 'member' : set.phase ? 'set' : null,
      ...(set.guides && { state: set.guides }),
      setDisciplines: [
        ...new Set(set.members.flatMap((entry) => (entry.discipline ? [entry.discipline] : []))),
      ],
    }
  }

  return {
    companyGuides() {
      company ??= deps.library.readGuides().catch((error: unknown) => {
        company = null
        throw error
      })
      return company.then((guides) => structuredClone(guides))
    },
    async saveGuide(document, baseRevisionId) {
      const saved = await deps.library.saveGuide(document, baseRevisionId)
      company = null
      return saved
    },
    async takeoffOf({ documentId, setId, open }) {
      if (setId) return takeoffOfSet(await readProject(setId), null)
      if (!documentId) return null
      const holding = await setHolding(
        deps,
        documentId,
        open?.documentId === documentId ? open.projectId : undefined,
      )
      if (holding) {
        const set = await readProject(holding).catch(() => null)
        if (set) return takeoffOfSet(set, documentId)
      }
      if (open && open.documentId === documentId)
        return {
          owner: { kind: 'pdf', id: open.documentId, name: open.name },
          documentId,
          ...(open.phase && { phase: open.phase }),
          phaseFrom: open.phase ? 'pdf' : null,
          ...(open.state && { state: open.state }),
          setDisciplines: [],
        }
      const stored = await deps.library.readPdf(documentId).catch(() => null)
      if (!stored) return null
      const phase = isDrawingPhase(stored.phase) ? stored.phase : undefined
      const records = stored.records as { guides?: unknown } | undefined
      const state = guideStateOf(records?.guides)
      return {
        owner: { kind: 'pdf', id: documentId, name: String(stored.name ?? documentId) },
        documentId,
        ...(phase && { phase }),
        phaseFrom: phase ? 'pdf' : null,
        ...(state && { state }),
        setDisciplines: [],
      }
    },
    dispose() {
      unsubscribe()
      unsubscribeOwn?.()
      company = null
    },
  }
}
