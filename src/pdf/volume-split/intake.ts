/**
 * The split by discipline offered at intake: PDFs added to a project (`announcePdfIntake`,
 * `src/shell/pdf-intake.ts`) get a background `sheet` pass of the drawing index (as Auto-setup's
 * links ask for one, AS8: `auto`, so only a drawing set is read and the run waits while a PDF view
 * moves); once a PDF's run ends and it is a candidate (`volumeSplitOffer`: two or more groups, its
 * home project of its own, not split, no work), `offer` is called: the toast "Vol 2 has 5
 * disciplines" with Split…. **Once per document per browser** (`volumeSplitOfferedMemory`): a PDF
 * offered before is not indexed for this again. A PDF that is an issue of drawings its project
 * already has (`recognizeIssue`) gets the issue's toast instead, not this one.
 *
 * Watched wherever the drawing index is registered (`registerDrawingIndex`,
 * `../agent/read-entry.ts`: every route of an app with the PDF app), so a drop on Project Home in
 * the design app or the Estimator is offered too.
 */
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import { onPdfIntake, type PdfIntake } from '../../shell/pdf-intake'
import type { ProjectDocument } from '../../persistence/project-document'
import type { LibraryStore } from '../../platform/platform'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { DrawingIndexService } from '../drawing-index/service'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import { volumeHomeProject, volumeSplitOffer } from './offer'
import { issueDrawingMembers, recognizeIssue } from './reissue'
import { volumeSplitPages } from './review-model'
import { volumeNameOf } from './run'

// ── Offered once per document ────────────────────────────────────────────────────────────────

const PDF_VOLUME_SPLIT_OFFERED_KEY = 'auxx-pdf-volume-split-offered'
/** Documents remembered at most; the oldest offered drop off first. */
export const PDF_VOLUME_SPLIT_OFFERED_LIMIT = 200

const validOffered = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []

/** The documents a split was offered for at intake, in this browser (tests pass their storage). */
export function volumeSplitOfferedMemory(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
) {
  const read = () => readJson(storage, PDF_VOLUME_SPLIT_OFFERED_KEY, validOffered, () => [])
  return {
    offered: (documentId: string): boolean => read().includes(documentId),
    markOffered(documentId: string): void {
      const current = read().filter((id) => id !== documentId)
      writeJson(
        storage,
        PDF_VOLUME_SPLIT_OFFERED_KEY,
        [...current, documentId].slice(-PDF_VOLUME_SPLIT_OFFERED_LIMIT),
      )
    },
  }
}

type VolumeSplitOfferedMemory = ReturnType<typeof volumeSplitOfferedMemory>

// ── The watcher ──────────────────────────────────────────────────────────────────────────────

/** What the toast offers. */
export interface VolumeIntakeOffer {
  documentId: string
  projectId: string
  /** The volume's name: "Vol 2". */
  name: string
  /** The files it would split into. */
  files: number
}

/** "Vol 2 has 5 disciplines". */
export const volumeIntakeText = (offer: Pick<VolumeIntakeOffer, 'name' | 'files'>) =>
  `${offer.name} has ${offer.files} disciplines`

export interface VolumeIntakeDeps {
  library: Pick<LibraryStore, 'readPdf' | 'projectsContaining' | 'readProject'>
  /** Reads a project (default `library.readProject`; the app's: the shared set editor's). */
  readProject?(id: string): Promise<ProjectDocument>
  service: Pick<DrawingIndexService, 'request' | 'status' | 'subscribe'>
  /** The stored drawing index of a PDF (`readDocumentIndex` over the derived store). */
  readIndex(document: PdfDocument): Promise<DocumentIndex>
  memory: VolumeSplitOfferedMemory
  /** Shows the offer (the toast). */
  offer(offer: VolumeIntakeOffer): void
  /** Where intakes are heard (default `onPdfIntake`). */
  listen?(listener: (intake: PdfIntake) => void): () => void
}

/** Watches PDFs added to projects (see the file comment); returns the stop. */
export function watchVolumeIntake(deps: VolumeIntakeDeps): () => void {
  /** By document: its project, and whether its run was asked for (its status is ours to read). */
  const pending = new Map<string, { projectId: string; started: boolean }>()
  let stopped = false

  const check = async (documentId: string) => {
    if (deps.memory.offered(documentId)) return
    try {
      const read = readPdfDocument(await deps.library.readPdf(documentId))
      if (read.status !== 'ok' || stopped) return
      const document = read.document
      const index = await deps.readIndex(document)
      const offer = await volumeSplitOffer(document, index, {
        library: deps.library,
        ...(deps.readProject && { readProject: deps.readProject }),
      })
      if (stopped || !offer || offer.blocked || !offer.projectId) return
      if (deps.memory.offered(documentId)) return
      if (await isReissue(document, index)) {
        deps.memory.markOffered(documentId)
        return
      }
      if (stopped || deps.memory.offered(documentId)) return
      deps.memory.markOffered(documentId)
      deps.offer({
        documentId,
        projectId: offer.projectId,
        name: volumeNameOf(document),
        files: offer.groups.length,
      })
    } catch {
      // Not readable: no offer (the member menu and Auto-setup still offer it).
    }
  }

  /** The sheet numbers of a PDF as its index read them (null: none read). */
  const sheetsOf = (document: PdfDocument, index: DocumentIndex) => {
    const pages = volumeSplitPages(document, index)
    return document.pages.map((page) => pages.get(page.id)?.sheet ?? null)
  }

  /** Whether `document` is an issue of its home project's drawings (VS7, VS14: its own toast). */
  const isReissue = async (document: PdfDocument, index: DocumentIndex): Promise<boolean> => {
    const project = await volumeHomeProject(deps.library, document.documentId, deps.readProject)
    const members = project ? issueDrawingMembers(project, document.documentId) : []
    if (!project || !members.length) return false
    const sheets = new Map<string, (string | null)[]>()
    for (const id of members.map((member) => member.documentId)) {
      const read = await deps.library
        .readPdf(id)
        .then(readPdfDocument)
        .catch(() => null)
      if (read?.status === 'ok')
        sheets.set(id, sheetsOf(read.document, await deps.readIndex(read.document)))
    }
    const fileName =
      project.members.find((member) => member.documentId === document.documentId)?.fileName ||
      document.name
    return !!recognizeIssue(
      project,
      { documentId: document.documentId, fileName, sheetNumbers: sheetsOf(document, index) },
      (id) => sheets.get(id),
    )
  }

  /** The runs that ended: checked once, then forgotten. */
  const settle = () => {
    for (const [documentId, entry] of pending) {
      if (!entry.started) continue
      const state = deps.service.status(documentId)?.state
      if (!state || state === 'running') continue
      pending.delete(documentId)
      if (state === 'done') void check(documentId)
    }
  }

  const heard = (intake: PdfIntake) => {
    for (const documentId of intake.documentIds) {
      if (pending.has(documentId) || deps.memory.offered(documentId)) continue
      pending.set(documentId, { projectId: intake.projectId, started: false })
      void deps.service.request(documentId, { passes: ['sheet'], auto: true }).then(
        (status) => {
          const entry = pending.get(documentId)
          if (!entry) return
          if ('refusal' in status) pending.delete(documentId)
          else {
            entry.started = true
            settle()
          }
        },
        () => pending.delete(documentId),
      )
    }
  }

  const unsubscribe = deps.service.subscribe(settle)
  const unlisten = (deps.listen ?? onPdfIntake)(heard)
  return () => {
    stopped = true
    unlisten()
    unsubscribe()
    pending.clear()
  }
}
