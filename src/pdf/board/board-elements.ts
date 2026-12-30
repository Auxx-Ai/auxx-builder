/**
 * The drawing-index elements an Element board starts from and collects: the elements of the set a
 * PDF is in (its findings with it), or of the PDF alone when it is in no set (schedule rows only
 * then), as `drawingElements` reads them from the stored index
 * (`src/pdf/drawing-index/elements.ts`). Nothing is indexed here: PDFs whose index is not current
 * are named in `notIndexed`.
 */
import type { LibraryEntry } from '../../persistence/library-entry'
import { pdfMembers, type ProjectDocument } from '../../persistence/project-document'
import { projectOf } from '../../shell/document-set-rule'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { drawingElements, type DrawingElement } from '../drawing-index/elements'
import { type DocumentIndex, readDocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import type { ElementRecipeReading } from './board-recipes'

/** At most this many PDFs of a set are read. */
const MAX_MEMBERS = 40

export interface BoardElements {
  elements: DrawingElement[]
  /** The set read, or null (the PDF alone). */
  setName: string | null
  /** The PDFs whose index is not current, by name. */
  notIndexed: string[]
  /** What the Element recipe reads. */
  reading: ElementRecipeReading
}

export interface BoardElementsDeps {
  library: {
    projectsContaining(documentId: string): Promise<LibraryEntry[]>
    readProject(id: string): Promise<ProjectDocument>
  }
  readDocument(documentId: string): Promise<PdfDocument | null>
  store: DrawingIndexStore | null
  /**
   * The sheet store of the PDF asked about: a project's Sheets tab, whose pages are indexed in
   * their own sheet files (`indexOf`) rather than under the view's stand-in source. Absent or null:
   * each PDF's own stored index.
   */
  sheets?: Pick<SheetStore, 'indexOf' | 'refOf'> | null
}

/** The elements of the set of `documentId` (or of the PDF alone); a refusal as text. */
export async function readBoardElements(
  deps: BoardElementsDeps,
  documentId: string,
): Promise<BoardElements | string> {
  let set: ProjectDocument | null = null
  const sets = await deps.library.projectsContaining(documentId).catch(() => [])
  const chosen = projectOf(
    documentId,
    sets.map((entry) => ({ id: entry.id, name: entry.name })),
  )
  if (chosen) set = await deps.library.readProject(chosen.id).catch(() => null)
  const ids = set
    ? [documentId, ...pdfMembers(set).map((member) => member.documentId)]
    : [documentId]
  const documents = new Map<string, PdfDocument>()
  const indexes = new Map<string, DocumentIndex>()
  const notIndexed: string[] = []
  for (const id of [...new Set(ids)].slice(0, MAX_MEMBERS)) {
    const document = await deps.readDocument(id).catch(() => null)
    if (!document) continue
    if (id === documentId && deps.sheets) {
      // A view's sheets, each indexed in its own file; the view holds their pages.
      const sheets = deps.sheets
      const refs = document.pages.flatMap((page) => sheets.refOf(page.id) ?? [])
      const parts = await sheets.indexOf(refs, { store: deps.store }).catch(() => [])
      for (const part of parts) {
        documents.set(part.documentId, document)
        indexes.set(part.documentId, part)
        if (part.state !== 'current') notIndexed.push(part.name)
      }
      if (parts.length) continue
    }
    const index = await readDocumentIndex(document, deps.store).catch(() => null)
    if (!index) continue
    documents.set(id, document)
    indexes.set(id, index)
    if (index.state !== 'current') notIndexed.push(document.name)
  }
  if (!documents.size) return 'This PDF cannot be read.'
  const elements = drawingElements([...indexes.values()], set?.findings ?? [])
  return {
    elements,
    setName: set?.name ?? null,
    notIndexed,
    reading: {
      document: (id) => documents.get(id) ?? null,
      index: (id) => indexes.get(id) ?? null,
    },
  }
}

/** An element's line in a list: "Column C-12 · 4 tags". */
export function elementLabel(element: DrawingElement): string {
  const kind = element.otherKind ?? element.elementKind
  const tags = element.occurrences.length
  return `${kind[0]?.toUpperCase() ?? ''}${kind.slice(1)} ${element.mark} · ${tags} ${tags === 1 ? 'place' : 'places'}${element.schedule?.row ? ' · schedule row' : ''}`
}
