/**
 * The PDF side of an estimate's quantities with no window: the takeoff of a PDF of the library read
 * from its stored revision through the headless reads (`HeadlessDocumentReads`, the runner's
 * `src/agent/headless/cross-documents.ts`: the call's scope, the Sets, the Worker's size limit),
 * summed by the Summary's own functions as the app's `createPdfQuantitySource` does, with the Set's
 * checklist allowances. Markups, conditions, zones, categories and inputs are all in the PDF
 * document: no page content is read.
 *
 * The drawing elements of a Set (`elements`, `ES-8`) come from the drawing index: with
 * `deps.drawingIndex` (in the Worker, the index the app stored beside each PDF's file) they are
 * read from it as the app's element tools read theirs, and a PDF not indexed is named; without it
 * they throw their need (`pdf-content`).
 */
import type { HeadlessDocumentReads } from '../../agent/core/headless'
import { AgentNeedReached } from '../../agent/core/needs'
import type { AgentQuantitySource } from '../../agent/core/quantities'
import type { ProjectDocument } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import type { SetEditor } from '../project/set-editor'
import { withProjectSetup } from '../project/takeoff-setup'
import { PDF_NAME_THE_DOCUMENT, type PdfDocumentReader } from './document-reader-core'
import type { SetToolDeps } from './set-tools'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { drawingElementsAnswer } from './element-source'
import { createPdfTakeoffQuantitySource } from './takeoff-quantity-source'

export interface HeadlessPdfQuantityDeps {
  /** The drawing elements of a Set; absent: from `drawingIndex`, else `pdf-content`. */
  elements?: AgentQuantitySource['elements']
  /** The derived store the elements are read from (the stored drawing index). */
  drawingIndex?: DrawingIndexStore
}

/** Bodies read once per stored body object (the reads keep a body while its revision is current). */
const parsed = new WeakMap<object, PdfDocument | { refusal: string }>()

function parse(body: unknown): PdfDocument | { refusal: string } {
  const key = body && typeof body === 'object' ? body : null
  const hit = key ? parsed.get(key) : undefined
  if (hit) return hit
  const read = readPdfDocument(body)
  const out =
    read.status === 'refused' ? { refusal: read.errors[0] ?? 'Not a PDF.' } : read.document
  if (key) parsed.set(key, out)
  return out
}

/** The PDF quantity source over `reads`. */
export function createHeadlessPdfQuantitySource(
  reads: HeadlessDocumentReads,
  deps: HeadlessPdfQuantityDeps = {},
): AgentQuantitySource {
  const needsContent = (): never => {
    throw new AgentNeedReached('pdf-content')
  }
  const withHomeProject = async (stored: PdfDocument): Promise<PdfDocument> => {
    const home = (await reads.projectsContaining(stored.documentId)).find(
      (project: { reference?: true }) => !project.reference,
    )
    if (!home) return stored
    return withProjectSetup(stored, (await reads.readProject(home.id)) as ProjectDocument | null)
  }
  const reader: PdfDocumentReader = {
    async target(_host, documentId) {
      if (documentId === undefined) return { refusal: PDF_NAME_THE_DOCUMENT }
      const read = await reads.read('pdf', documentId)
      if ('refusal' in read) return read
      const stored = parse(read.body)
      if ('refusal' in stored) return stored
      // PLV23: a closed PDF never reads old level values: its project's setup goes in first.
      const document = await withHomeProject(stored)
      return {
        documentId: document.documentId,
        source: 'library',
        document,
        activePageId: null,
        pageText: async () => needsContent(),
        renderPage: async () => {
          throw new AgentNeedReached('canvas')
        },
        contentOf: async () => needsContent(),
        reader: async () => needsContent(),
      }
    },
    openReaders: () => 0,
    dispose() {},
  }
  const readProject = async (id: string): Promise<ProjectDocument> => {
    const set = (await reads.readProject(id)) as ProjectDocument | null
    if (!set) throw new Error(`There is no project "${id}".`)
    return set
  }
  // The set tools' dependencies the allowances read (the Set's checklist and its PDFs); the
  // organization's own guides are not lent headless, so the Auxx starter guides apply.
  const sets = {
    library: {
      projectsContaining: (id: string) => reads.projectsContaining(id),
      readProject,
      saveProject: async () => {
        throw new Error('Sets are not changed here.')
      },
      listLibrary: async () => [],
    },
    reader,
    editor: { read: readProject } as unknown as SetEditor,
    store: () => null,
  } as unknown as SetToolDeps
  return {
    ...createPdfTakeoffQuantitySource(reader, sets),
    elements:
      deps.elements ??
      (deps.drawingIndex
        ? (host, request) =>
            drawingElementsAnswer({ ...sets, store: () => deps.drawingIndex! }, host, request)
        : async () => needsContent()),
  }
}
