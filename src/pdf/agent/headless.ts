/**
 * The PDF's headless binding: a stored PDF document opened with no window, its `PdfAgentHost` over
 * a bare `PdfHistory` and `runPdfCommand` (as the agent tool tests run it), the selection in
 * memory, the PDF tools and the read tools of `createPdfReadTools` over a background reader of the
 * runner's library and blobs.
 *
 * Page content (`pdf-content`) is read only through the kind ports: `openStored` reads a stored
 * file where it is (the Worker's range reads from R2, `src/integrations/pdf/range-reader.ts`), else
 * `openReader` on the drawn file's bytes from the blobs (pdf.js in Node, `openNodePdf`). Without
 * either the page text and the readers throw their need. Page pictures need a canvas (`canvas`):
 * only through the kind port `renderPage` (the container's Chromium). The drawing index the app
 * stored beside the file (`drawingIndex`, owner decision 5) is the derived store the drawing
 * readers read first: sheets, views, tables, grids and levels come from it without reading the
 * pages. `beginCall` is called before every tool runs (the Worker's per-call page budget: a
 * whole-set read is refused with `pdf-content-set`). Templates throw `library` until the library's
 * template store comes. Imports nothing of `src/app`, `src/ui`, `src/scene`, React or three.js
 * itself (`headless-bindings-neutral` in `pnpm boundaries`).
 */
import type { HeadlessKindBinding, HeadlessPorts, HeadlessSession } from '../../agent/core/headless'
import { AgentNeedReached, withAgentNeeds } from '../../agent/core/needs'
import type { PdfPageText } from '../../integrations/pdf/text'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { drawingCopyBytes } from '../import/drawing-copy'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import type { PdfReaderHandle } from '../session/pdf-session'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { configureDrawingIndex } from '../drawing-index/cache'
import { setRegionEdges } from '../drawing-index/callout-reading'
import type { DrawingIndexService } from '../drawing-index/service'
import { pdfChangeCounts } from './changes'
import { createPdfDocumentReaderCore, storedReader } from './document-reader-core'
import { createPdfReadTools, PDF_READ_TOOL_GROUP } from './document-read-tools'
import { createPdfExportTools } from './export-tools'
import { createPdfAgentHost, type PdfAgentPagePicture, type PdfAgentPageRequest } from './host'
import { createPdfDrawingTools } from './drawing-tools'
import { createLegendTools } from './legend-tools'
import { createMeasureTools } from './measure-tools'
import { createPdfIndexTools } from './index-tools'
import { createPdfSheetTools } from './sheet-tools'
import { PDF_TOOL_NEEDS } from './needs'
import {
  createProjectRecordTools,
  HEADLESS_PROJECT_SAVE,
  headlessProjectRecordDeps,
  type ProjectRecordToolDeps,
} from './project-record-tools'
import { createBeamTakeoffTools } from './beam-takeoff-tools'
import { createOutlineFramingTools } from './outline-framing-tools'
import { createConcreteReadTools } from './concrete-read-tools'
import { createRegionTools } from './region-tools'
import { createRegisterTools } from './register-tools'
import type { SetToolDeps } from './set-tools'
import { createTakeoffRowTools } from './takeoff-row-tools'
import { createTakeoffTotalTools } from './takeoff-total-tools'
import { createTakeoffSignOffTools } from './takeoff-sign-off-tools'
import { createTakeoffTemplateTools } from './takeoff-template-tools'
import type { PdfDocumentReader } from './document-reader-core'
import type { HeadlessLibrary } from '../../agent/core/headless'
import type { LibraryEntry } from '../../persistence/library-entry'
import { createDirectoryTools } from './directory-tools'
import { createCheckTools } from './check-tools'
import { drawnPageContent } from './page-content'
import type { PdfAgentServices } from './services'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'
import type { AnyAgentTool } from '../../agent/core/types'
import { APP_NAME } from '../../config/app-edition'

/** The PDF's own ports. */
export interface PdfHeadlessPorts {
  /** Opens a pdf.js reader on a file's bytes (`pdf-content`); absent: page content is not read. */
  openReader?(bytes: Uint8Array): Promise<PdfReaderHandle>
  /**
   * Draws a page picture (`canvas`) of `document`, as `renderPagePicture` does in a window: the
   * container's headless Chromium. Absent: `render_page` and page pictures refuse.
   */
  renderPage?(input: {
    document: PdfDocument
    pageId: string
    request: PdfAgentPageRequest
    author: string
  }): Promise<PdfAgentPagePicture>
  /**
   * Opens a pdf.js reader on stored file `assetId` where it is stored, without its bytes in memory
   * (`pdf-content`; the Worker's range reads), or null when it is not stored.
   */
  openStored?(assetId: string): Promise<PdfReaderHandle | null>
  /** The drawing index's derived store the readers read through (the stored index); absent: none. */
  drawingIndex?: DrawingIndexStore
  /** Called before each tool call runs. */
  beginCall?(): void
  /**
   * Whether page content reads have no per-call page limit (the container's whole file in memory):
   * provides `pdf-content-set`. The Worker's range reads leave it out (HL-4's budget).
   */
  wholeSets?: boolean
  /**
   * Builds the drawing index into `drawingIndex` (`analyze_document`; `pdf-content-set`): the
   * container's, which runs a set's index whole and stores it beside the file. Absent: the index is
   * read only and `analyze_document` is refused with `pdf-content-set`.
   */
  indexService?: Pick<DrawingIndexService, 'analyze' | 'cancel' | 'status'>
  /**
   * Image paths read on this device, inside the folders the user granted (the in-app runner of
   * local documents on the desktop app: `DocumentFileHost.readAgentImage`, answered by the main
   * process's folder grants). Absent: paths are refused, as in the Worker and the container.
   */
  imagePaths?: Pick<PdfAgentServices, 'readImagePath' | 'listImageFolder'>
  /**
   * The images the Auxx cloud fetched by URL (`blob`), where the runner's blobs are not the
   * workspace's (the in-app runner: its session's download). Absent: read from the runner's blobs,
   * which in the Worker and the container are the workspace's.
   */
  cloudImage?: PdfAgentServices['cloudImage']
}

const needs = (need: 'canvas' | 'pdf-content' | 'library' | 'assets'): never => {
  throw new AgentNeedReached(need)
}

/** Headless, the drawing index is read, never built: a run is a whole-set job (`pdf-content-set`). */
const READ_ONLY_INDEX = {
  analyze: () => {
    throw new AgentNeedReached('pdf-content-set')
  },
  cancel: () => false,
  status: () => null,
} as unknown as DrawingIndexService

/**
 * The readers read one derived store per process (`configureDrawingIndex`): headless PDFs open at
 * once in one process (a Worker isolate's rooms) share theirs, configured while any uses it.
 */
const indexUsers = new Map<DrawingIndexStore, { count: number; release: () => void }>()
function useDrawingIndex(store: DrawingIndexStore): () => void {
  let use = indexUsers.get(store)
  if (!use) {
    use = { count: 0, release: configureDrawingIndex(store) }
    indexUsers.set(store, use)
  }
  use.count++
  const held = use
  let released = false
  return () => {
    if (released) return
    released = true
    if (--held.count > 0) return
    indexUsers.delete(store)
    held.release()
  }
}

/**
 * The read tools as a headless PDF registers them: reading the open document needs no library, so
 * `library` is an optional need (the reader refuses with it when a call names another document by
 * `documentId` and the runner lends none).
 */
const openDocumentReads = (tools: readonly AnyAgentTool[], library: boolean) =>
  library
    ? [...tools]
    : tools.map((tool) =>
        tool.needs?.includes('library') && tool.needs.includes('pdf-content')
          ? Object.freeze({
              ...tool,
              needs: tool.needs.filter((need) => need !== 'library'),
              optionalNeeds: [...(tool.optionalNeeds ?? []), 'library' as const],
            })
          : tool,
      )

/**
 * The set tools' deps over a headless runner's library: the projects holding the PDF and their
 * records (`headlessProjectRecordDeps`), never saved; without a library no project is found, so a
 * set tool reads the open PDF alone (as the app does for a PDF in no project).
 */
function headlessSetDeps(
  library: HeadlessLibrary | undefined,
  reader: PdfDocumentReader,
): SetToolDeps {
  const records = library ? headlessProjectRecordDeps(library) : null
  return {
    library: {
      projectsContaining: (id: string) =>
        records ? records.library.projectsContaining(id) : Promise.resolve([] as LibraryEntry[]),
      readProject: (id: string) => (records ? records.editor.read(id) : needs('library')),
      saveProject: async () => {
        throw new Error(HEADLESS_PROJECT_SAVE)
      },
      listLibrary: async () =>
        library
          ? ((await library.entries()).map((entry) => ({
              id: entry.id,
              kind: entry.kind,
              name: entry.name,
              ...(entry.trashed && { trashed: true }),
            })) as LibraryEntry[])
          : needs('library'),
    },
    reader,
    editor: (records?.editor ?? {
      read: () => needs('library'),
      edit: () => needs('library'),
    }) as SetToolDeps['editor'],
  }
}

/**
 * The regions pass headless (`detect_regions`): the runner's index service when it lends one (the
 * container's), else none: pages the stored index has not read for regions are listed as skipped.
 */
const regionsService = (service: PdfHeadlessPorts['indexService']): DrawingIndexService =>
  (service ?? {
    analyze: (target: { documentId: string }) => ({
      jobId: 'headless',
      documentId: target.documentId,
      state: 'failed',
      done: 0,
      total: 0,
      computing: false,
      auto: false,
      passes: null,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: null,
      error: `The regions pass is not run here: run analyze_document in ${APP_NAME} first.`,
    }),
    cancel: () => false,
    status: () => null,
  }) as unknown as DrawingIndexService

/** `tools` calling `before` first. */
const callingFirst = (tools: readonly AnyAgentTool[], before: (() => void) | undefined) =>
  before
    ? tools.map((tool) =>
        Object.freeze({
          ...tool,
          run: (host: never, input: never) => {
            before()
            return tool.run(host, input)
          },
        }),
      )
    : [...tools]

/**
 * The services of a headless PDF over the runner's library and blobs: library PDFs read, assets
 * put; pages added, templates, export and form fields refused with their needs.
 */
export function headlessPdfServices(
  library: HeadlessLibrary | undefined,
  blobs: HeadlessPorts['blobs'],
  kindPorts?: Pick<PdfHeadlessPorts, 'imagePaths' | 'cloudImage'>,
): PdfAgentServices {
  const paths = kindPorts?.imagePaths
  const cloudImage =
    kindPorts?.cloudImage ??
    (blobs ? (ref: { sha256: string }) => blobs.get(ref.sha256) : undefined)
  const bytesOf = (assetId: string) => (blobs ? blobs.get(assetId) : needs('assets'))
  return {
    addPages: async () => needs('assets'),
    async libraryPdfs() {
      if (!library) return needs('library')
      return (await library.entries())
        .filter((entry) => entry.kind === 'pdf' && !entry.trashed)
        .map((entry) => ({ id: entry.id, name: entry.name }))
    },
    async libraryPdf(id) {
      if (!library) return needs('library')
      const read = readPdfDocument(await library.read(id))
      if (read.status === 'refused') return { refusal: read.errors[0] ?? 'Not a PDF.' }
      const bytes = await bytesOf(read.document.source.assetId)
      return bytes
        ? { document: read.document, bytes }
        : { refusal: 'The PDF file of that document is not available.' }
    },
    putAsset: async (bytes, mime) => (blobs ? blobs.put(bytes, mime) : needs('assets')),
    // An asset already stored, for place_image { assetId } and find_assets.
    assetBytes: async (assetId) => (blobs ? blobs.get(assetId) : needs('assets')),
    ...(cloudImage ? { cloudImage } : {}),
    // Paths only where the device reads them inside the user's grants (the desktop app).
    ...(paths?.readImagePath && paths.listImageFolder
      ? {
          readImagePath: (path: string) => paths.readImagePath!(path),
          listImageFolder: (folder: string) => paths.listImageFolder!(folder),
        }
      : {}),
    templates: async () => needs('library'),
    saveTemplate: async () => needs('library'),
    exportPdf: async () => needs('canvas'),
    formFields: async () => needs('pdf-content'),
  }
}

/**
 * The read tools a headless PDF registers beside `PDF_AGENT_TOOLS` (before their needs and the
 * open document's optional `library`): the background readers over `reader`, the set tools over
 * `setDeps` and, with a library, the project's Home records and directory over `records`. Shared
 * by the PDF's binding and a project's (`./headless-project.ts`, OP4), which lends its own editor.
 */
export function headlessPdfReadTools(input: {
  reader: PdfDocumentReader
  setDeps: SetToolDeps
  records: ProjectRecordToolDeps | null
  indexService: PdfHeadlessPorts['indexService']
}): AnyAgentTool[] {
  const { reader, setDeps, records, indexService } = input
  return [
    ...createPdfReadTools(reader),
    // Export_rows, for the in-app agent's shell.
    ...createPdfExportTools(reader),
    // Sheets, views, tables, grids, levels and geometry, from the stored index when it has the
    // page, else from the page; the index's status and sheet list.
    ...createPdfSheetTools(reader),
    ...createPdfDrawingTools(reader),
    // A legend's rows, for Visual Search.
    ...createLegendTools(reader),
    // W4 (D5): measure_shape and check_scale.
    ...createMeasureTools(reader),
    ...createPdfIndexTools(
      reader,
      (indexService as DrawingIndexService | undefined) ?? READ_ONLY_INDEX,
    ),
    // The project's Home records, over the runner's library.
    ...(records ? createProjectRecordTools(records) : []),
    // The Company directory and the project's picks, read only.
    ...(records ? createDirectoryTools(records) : []),
    // The takeoff sheet tools' project scope, with no estimate open.
    ...createTakeoffRowTools(setDeps),
    ...createTakeoffTotalTools(setDeps),
    ...createTakeoffSignOffTools(setDeps),
    // The templates a project could apply, and applying one.
    ...createTakeoffTemplateTools(setDeps),
    // Check_takeoff; the project's exclusions and RFIs over the runner's library.
    ...createCheckTools(records),
    // The slab, framing, beam and region tools of the app's set tools, with their proposals, over
    // the runner's library.
    ...createBeamTakeoffTools(setDeps),
    ...createOutlineFramingTools(setDeps),
    // D6 (W5): walls and footings for concrete, read only.
    ...createConcreteReadTools(setDeps, indexService),
    ...createRegionTools(setDeps, regionsService(indexService)),
    // The project's drawing register, over the runner's library.
    ...createRegisterTools(setDeps),
  ]
}

/** Opens a stored PDF document (any supported PDF schema) as a headless PDF. */
export const PDF_HEADLESS: HeadlessKindBinding<PdfDocument, PdfHeadlessPorts> = {
  kind: 'pdf',
  open(body, { ports, kindPorts }): HeadlessSession<PdfDocument> {
    const read = readPdfDocument(body)
    if (read.status === 'refused') throw new Error(read.errors.join('; '))
    const history = new PdfHistory(read.document)
    if (ports.viewOnly) history.setViewOnly(ports.viewOnly)
    let selection: readonly string[] = []
    const { library, blobs } = ports
    const bytesOf = (assetId: string) => (blobs ? blobs.get(assetId) : needs('assets'))
    const openReader = kindPorts?.openReader
      ? (bytes: Uint8Array) => kindPorts.openReader!(bytes)
      : () => needs('pdf-content')
    const openStored = kindPorts?.openStored
      ? (assetId: string) => kindPorts.openStored!(assetId)
      : undefined
    const readsPages = !!(kindPorts?.openReader || openStored)
    // The stored index, read by the drawing readers (`../drawing-index/cache.ts`) until close.
    const unconfigureIndex = kindPorts?.drawingIndex
      ? useDrawingIndex(kindPorts.drawingIndex)
      : null

    // The open document's reader, opened on its drawn file once and kept until the document closes.
    let opened: { key: string; reader: Promise<PdfReaderHandle> } | null = null
    const ownReader = (): Promise<PdfReaderHandle> => {
      const document = history.document
      const key = document.source.drawingAssetId ?? document.source.assetId
      if (opened?.key !== key) {
        void opened?.reader.then((handle) => handle.close()).catch(() => {})
        const reader = (async () => {
          if (!readsPages) return needs('pdf-content')
          const stored = await storedReader(openStored, document)
          if (stored) return stored
          if (!kindPorts?.openReader) return needs('pdf-content')
          const bytes = await drawingCopyBytes({ document, bytesOf })
          if (!bytes) throw new Error('The PDF file of this document is not available.')
          return openReader(bytes)
        })()
        reader.catch(() => {
          if (opened?.reader === reader) opened = null
        })
        opened = { key, reader }
      }
      return opened.reader
    }

    const services = headlessPdfServices(library, blobs, kindPorts)

    const host = createPdfAgentHost({
      document: () => history.document,
      cloudDocumentId: () => ports.cloudDocumentId ?? null,
      history: () => history,
      busy: () => null,
      activeTool: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
      undo: () => !!history.undo(),
      redo: () => !!history.redo(),
      selection: () => selection,
      select(ids) {
        selection = [...ids]
      },
      activePageId: () => history.document.pages[0]?.id ?? null,
      author: () => ports.author ?? 'Agent',
      async pageText(pageId): Promise<PdfPageText> {
        const content = await drawnPageContent(history.document, pageId, ownReader)
        return content.reader.pageText(content.sourceIndex)
      },
      renderPage: (pageId, request) =>
        kindPorts?.renderPage
          ? kindPorts.renderPage({
              document: history.document,
              pageId,
              request,
              author: ports.author ?? 'Agent',
            })
          : needs('canvas'),
      reader: () => ownReader(),
      services: () => services,
      // The set's edge rules from the runner's library, as the app reads them.
      ...(library?.projectsContaining && {
        edgeRules: () => {
          const sets = headlessProjectRecordDeps(library)
          return setRegionEdges(history.document.documentId, {
            library: {
              projectsContaining: (id) => sets.library.projectsContaining(id),
              readProject: (id) => sets.editor.read(id),
            },
          })
        },
      }),
    })

    const reader = createPdfDocumentReaderCore({
      library: {
        entries: async () =>
          library
            ? (await library.entries()).map((entry) => ({
                id: entry.id,
                kind: entry.kind,
                trashed: !!entry.trashed,
                ...(entry.cloudDocumentId ? { cloud: { documentId: entry.cloudDocumentId } } : {}),
              }))
            : needs('library'),
        readPdf: (id) => (library ? library.read(id) : needs('library')),
        bytes: (assetId) => bytesOf(assetId),
      },
      openReader: (bytes) => openReader(bytes),
      ...(openStored ? { openStored } : {}),
      render: async ({ document, pageId, request, author }) =>
        kindPorts?.renderPage
          ? kindPorts.renderPage({ document, pageId, request, author })
          : needs('canvas'),
      author: () => ports.author ?? 'Agent',
      openPdfs: () => null,
    })

    const setDeps = headlessSetDeps(library, reader)

    return {
      host,
      groups: [
        {
          group: PDF_AGENT_TOOL_GROUP,
          tools: callingFirst(PDF_AGENT_TOOLS, kindPorts?.beginCall),
        },
        {
          group: PDF_READ_TOOL_GROUP,
          tools: callingFirst(
            openDocumentReads(
              withAgentNeeds(
                headlessPdfReadTools({
                  reader,
                  setDeps,
                  records: library ? headlessProjectRecordDeps(library) : null,
                  indexService: kindPorts?.indexService,
                }),
                PDF_TOOL_NEEDS,
              ),
              !!library,
            ),
            kindPorts?.beginCall,
          ),
        },
      ],
      provides: [
        ...(readsPages ? (['pdf-content'] as const) : []),
        ...(readsPages && kindPorts?.wholeSets ? (['pdf-content-set'] as const) : []),
        ...(kindPorts?.renderPage ? (['canvas'] as const) : []),
      ],
      // The history's own document (`document` copies on every read).
      document: () => history.currentDocument,
      body: (document) => document,
      changeCounts: pdfChangeCounts,
      dispose() {
        unconfigureIndex?.()
        reader.dispose()
        void opened?.reader.then((handle) => handle.close()).catch(() => {})
        opened = null
      },
    }
  },
}
