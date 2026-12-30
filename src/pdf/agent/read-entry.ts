/**
 * The PDF read tools for the whole program (improvement plan IM-5): the router loads this module
 * lazily wherever agents are offered and the target has the PDF app (`AgentAppTools` in
 * `src/app/app-routes.tsx`, the one other `src/pdf` module it may import), and registers the tools
 * of `./document-read-tools.ts`, `./sheet-tools.ts` and `./drawing-tools.ts` over a background
 * reader of the library and the asset store. They stay registered on every route, so the tool list
 * does not change when a PDF is read. The same reader lends the design tools their sheets
 * (`registerAgentSheetSource`). The set tools are here too, so a design open from a set reaches its
 * set and findings, and the element and check tools of DI-3 (`query_elements`, `get_index_issues`).
 *
 * The drawing index is registered on its own, `registerDrawingIndex`, wherever the PDF app is,
 * agents or not: its derived store, the release scan of its entries, the service that runs its
 * `pdf.index` jobs and the sheet source. The read tools share its reader and service; the first of
 * the two registrations sets them up and the last tears them down. With the drawing index goes the
 * intake watch of a split by discipline (`../volume-split/intake.ts`): PDFs added to a project are
 * indexed and a volume offered a split.
 *
 * The detail board tools (`./board-tools.ts`) are registered here too: boards are opened in the PDF
 * app, and their clips read PDFs through the same reader.
 */
import { withAgentNeeds } from '../../agent/core/needs'
import { registerAgentQuantitySource } from '../../agent/core/quantities'
import { registerAgentTools } from '../../agent/core/registry'
import { registerAgentSheetSource } from '../../agent/core/sheets'
import type { AssetStore } from '../../persistence/asset-store'
import {
  browserDrawingIndexStore,
  type DrawingIndexStore,
  releaseUnusedDrawingIndex,
} from '../../persistence/drawing-index-store'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { DocumentFileHost, FileHost, LibraryStore } from '../../platform/platform'
import { createSheetFileSource } from '../project/sheet-file-source'
import { createPdfDocumentReader } from './document-reader'
import { type PdfDocumentReader } from './document-reader-core'
import { createPdfReadTools, PDF_READ_TOOL_GROUP } from './document-read-tools'
import { createPdfExportTools } from './export-tools'
import { configureDrawingIndex, drawingIndexStore } from '../drawing-index/cache'
import { setCalloutKeys, setRegionEdges } from '../drawing-index/callout-reading'
import { DrawingIndexService, lendDrawingIndexService } from '../drawing-index/service'
import { createPdfDrawingTools } from './drawing-tools'
import { createInspectTools } from './inspect-tools'
import { createLegendTools } from './legend-tools'
import { createMeasureTools } from './measure-tools'
import { createBeamTakeoffTools } from './beam-takeoff-tools'
import { createBoardTools } from './board-tools'
import { createOutlineFramingTools } from './outline-framing-tools'
import { createConcreteReadTools } from './concrete-read-tools'
import { createCopyTakeoffTools } from './copy-takeoff-tools'
import { createPdfElementTools } from './element-tools'
import { createPdfIndexTools } from './index-tools'
import { sharedSetEditor } from '../project/set-editor'
import { createPdfSetTools } from './set-tools'
import { createRegisterTools } from './register-tools'
import { createIssueTools } from './issue-tools'
import { createTakeoffImportTools } from './takeoff-import-tools'
import { createVolumeSplitTools } from './volume-split-tools'
import { createVisualSearchReadTools } from './visual-search-tools'
import { readDocumentIndex } from '../drawing-index/index-view'
import { volumeSplitOfferedMemory, watchVolumeIntake } from '../volume-split/intake'
import { showVolumeIntakeToast } from '../volume-split/intake-toast'
import { importPdfIntoLibrary } from '../session/library-import'
import { createModelCompareTools, modelSheetComparison } from './model-compare-tools'
import { createModelTakeoffTools } from './model-takeoff-tools'
import { createChecklistTools } from './checklist-tools'
import { createTakeoffRowTools } from './takeoff-row-tools'
import { createTakeoffTotalTools } from './takeoff-total-tools'
import { createTakeoffSignOffTools } from './takeoff-sign-off-tools'
import { createTakeoffTemplateTools } from './takeoff-template-tools'
import { createTemplateWhatIf } from '../project/template-what-if'
import { createCheckTools } from './check-tools'
import { createRegionTools } from './region-tools'
import { createSheetLinkTools } from './sheet-link-tools'
import { createViewFitTools } from './view-fit-tools'
import { createLevelTools } from './level-tools'
import { createLevelMergeTools } from './level-merge-tools'
import { createOverlayViewTools } from './overlay-view-tools'
import { createLevelStackTools } from './level-stack-tools'
import { createAreaChangeTools } from './area-change-tools'
import { createPdfSheetTools } from './sheet-tools'
import { createSheetSource } from './sheet-source'
import { createProjectTakeoffSource } from './project-takeoff-source'
import { createPdfQuantitySource } from './quantity-source'
import { registerGuideSource } from '../../guides/source'
import { createPdfGuideSource } from './guide-source'
import { createGuideTools } from './guide-tools'
import { createProjectRecordTools } from './project-record-tools'
import { createDirectoryTools } from './directory-tools'
import { PDF_TOOL_NEEDS } from './needs'

interface ReadEntryDeps {
  library: LibraryStore
  assets: AssetStore
  /** The drawing index's derived store (default the page's, `browserDrawingIndexStore`). */
  drawingIndex?: DrawingIndexStore
  /** Where `export_board` saves: a download, or beside the board's file on desktop. */
  files?: FileHost
  documentFiles?: DocumentFileHost
  /**
   * The platform's project sheet storage: sheet files (`sf-<sha256>`) are read from it, and
   * callouts and `resolve_reference` read the register. Absent: sheet files read as missing.
   */
  projectSheets?: ProjectSheetStorage
}

/**
 * What the drawing index and the read tools share over one library: the background reader, the
 * derived store and the index service, and the sheet source (the Inspector's Drawing section and
 * the design tools' sheets). Set up by the first registration and torn down by the last.
 */
interface PdfReading {
  library: LibraryStore
  reader: PdfDocumentReader
  service: DrawingIndexService
  bytes: (assetId: string) => Promise<Uint8Array | null>
  /** Project sheet files: read by the reader, the callouts and the board tools. */
  sheetFiles: ReturnType<typeof createSheetFileSource>
  setDeps: {
    library: LibraryStore
    reader: PdfDocumentReader
    editor: ReturnType<typeof sharedSetEditor>
  }
  users: number
  dispose(): void
}

let reading: PdfReading | null = null

function acquireReading(deps: ReadEntryDeps): { reading: PdfReading; release(): void } {
  const { library, assets } = deps
  if (!reading || reading.library !== library) {
    reading?.dispose()
    const drawingIndex = deps.drawingIndex ?? browserDrawingIndexStore()
    const bytes = async (assetId: string) => {
      const blob = await assets.get(assetId).catch(() => null)
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    }
    // A register revision's sheet file is read as a library PDF is.
    const sheetFiles = createSheetFileSource({ library, storage: deps.projectSheets ?? null })
    const reader: PdfDocumentReader = createPdfDocumentReader({
      library: {
        entries: () => library.listLibrary(),
        readPdf: (id) => library.readPdf(id),
        revisions: () => library.documentRevisions(),
        homeProject: async (id) => {
          const home = (await library.projectsContaining(id)).find((project) => !project.reference)
          return home ? await library.readProject(home.id) : null
        },
        bytes,
      },
      sheetFiles,
    })
    const unconfigure = configureDrawingIndex(drawingIndex)
    const service = new DrawingIndexService({
      resolve: (id) => reader.target(null, id),
      // Callouts matched across the document's set.
      calloutKeys: (id) =>
        setCalloutKeys(id, {
          library,
          document: async (memberId) => {
            const target = await reader.target(null, memberId)
            return 'refusal' in target ? null : target.document
          },
          // In a project with a register, callouts name its sheets.
          register: (memberId) => sheetFiles.registerOfDocument(memberId),
        }),
      // The set's edge rules for the regions pass; SG-6: a sheet file's by its register.
      regionEdges: (id) =>
        setRegionEdges(id, { library, register: (each) => sheetFiles.registerOfDocument(each) }),
    })
    const unlend = lendDrawingIndexService(service)
    // Entries of files no stored document names go after the asset store's grace period.
    void library.ready.then(() => releaseUnusedDrawingIndex(library, drawingIndex)).catch(() => {})
    const setDeps = { library, reader, editor: sharedSetEditor(library) }
    // PDFs added to a project are indexed for their sheet numbers and a volume of several
    // disciplines is offered a split, once per document.
    const unwatchIntake = watchVolumeIntake({
      library,
      readProject: (id) => setDeps.editor.read(id),
      service,
      readIndex: (document) => readDocumentIndex(document, drawingIndex),
      memory: volumeSplitOfferedMemory(),
      offer: showVolumeIntakeToast,
    })
    // The pages `place_underlay` and `render_view { overlay }` draw, and the Inspector's Drawing
    // section, through the same reader.
    const unregisterSheets = registerAgentSheetSource(
      createSheetSource(
        reader,
        bytes,
        (id) => library.readProject(id).catch(() => null),
        async (host, request) => {
          const compared = await modelSheetComparison(setDeps, host, request)
          return 'refusal' in compared ? compared : { comparison: compared.comparison }
        },
      ),
    )
    const created: PdfReading = {
      library,
      reader,
      service,
      bytes,
      sheetFiles,
      setDeps,
      users: 0,
      dispose() {
        if (reading === created) reading = null
        unwatchIntake()
        unregisterSheets()
        unlend()
        service.dispose()
        unconfigure()
        reader.dispose()
      },
    }
    reading = created
  }
  const held = reading
  held.users++
  let released = false
  return {
    reading: held,
    release() {
      if (released) return
      released = true
      if (--held.users === 0) held.dispose()
    },
  }
}

/**
 * The drawing index wherever the PDF app is, with or without agents: its derived store, which the
 * readers read through, the release scan of its entries, the service that runs its `pdf.index` jobs
 * (the PDF app on open, the panel's Analyze), and the sheet source the Inspector's Drawing section
 * reads. Returns the unregistration.
 */
export function registerDrawingIndex(deps: ReadEntryDeps): () => void {
  return acquireReading(deps).release
}

/** Registers the PDF read tools over `library` and `assets`; returns the unregistration. */
export function registerPdfReadTools(deps: ReadEntryDeps): () => void {
  const { library } = deps
  const { reading: shared, release } = acquireReading(deps)
  const { reader, service, setDeps } = shared
  // The company guides and the takeoff of a document, for the guide tools, the guide block of the
  // takeoff tools and the Estimator's binding tools.
  const guides = createPdfGuideSource({
    library,
    readProject: (id) => setDeps.editor.read(id),
  })
  // H2: what each tool needs beyond the open document (`./needs.ts`).
  const unregister = registerAgentTools(
    PDF_READ_TOOL_GROUP,
    withAgentNeeds(
      [
        ...createPdfReadTools(reader),
        // Export_rows, the rows the in-app agent's shell turns into files.
        ...createPdfExportTools(reader),
        // IM-6 part A: list_sheets, list_views, to_real, resolve_reference, read_table.
        ...createPdfSheetTools(reader),
        // IM-6 part B: grids, levels, dimensions, geometry and grid comparison read from the drawing.
        ...createPdfDrawingTools(reader),
        ...createInspectTools(setDeps),
        // A legend's rows, for Visual Search.
        ...createLegendTools(reader),
        // W4 (D5): measure_shape and check_scale, over the one scale resolver.
        ...createMeasureTools(reader),
        // Analyze_document, get_index_status (the sheet index is list_sheets { withViews }).
        ...createPdfIndexTools(reader, service),
        // The set as the project, its members and findings.
        ...createPdfSetTools({ library, reader, editor: sharedSetEditor(library) }),
        // The project's drawing register, without the Sheets tab.
        ...createRegisterTools(setDeps),
        // The project's Home records (status, scope, notes, contacts, files, job).
        ...createProjectRecordTools({ ...setDeps, directory: library }),
        // The Company directory and the project's picks of it.
        ...createDirectoryTools({ ...setDeps, directory: library }),
        // Issues, the drawing register and What changed in an issue.
        ...createIssueTools({ ...setDeps, library }),
        // Sheet links between the set's PDFs and designs, and between sheets.
        ...createSheetLinkTools(setDeps),
        // Each plan view's fit to the project grid.
        ...createViewFitTools(setDeps),
        ...createLevelTools(setDeps),
        // Merged levels: merge_levels, unmerge_level.
        ...createLevelMergeTools(setDeps),
        // Another view overlaid live through the grid fits.
        ...createOverlayViewTools(setDeps),
        // An area of the project through the levels.
        ...createLevelStackTools(setDeps),
        // What changes inside an area between levels.
        ...createAreaChangeTools(setDeps),
        // The elements and checks of the set's drawings.
        ...createPdfElementTools(setDeps),
        // The model compared with a linked sheet.
        ...createModelCompareTools(setDeps),
        // The linked design's columns, slabs and walls as takeoff markups of the open PDF.
        ...createModelTakeoffTools(setDeps),
        // Beams from their tags as takeoff markups of the open PDF.
        ...createBeamTakeoffTools(setDeps),
        // The slab edge as one loop, and beams with their columns.
        ...createOutlineFramingTools(setDeps),
        // D6 (W5): walls and footings for concrete, read only.
        ...createConcreteReadTools(setDeps, service),
        // Slab regions and openings from callouts, read and taken off.
        ...createRegionTools(setDeps, service),
        // A page's takeoff copied onto similar pages, with what differs listed for review.
        ...createCopyTakeoffTools(setDeps),
        // The takeoff guides (library tools) and the drawing phase.
        ...createGuideTools(setDeps),
        // The takeoff checklist of the open PDF's Set (or its own), and its open count.
        ...createChecklistTools({
          ...setDeps,
          guides: () => guides.companyGuides().catch(() => []),
        }),
        // Get_project_takeoff_sheet, add_project_takeoff_rows, edit_project_takeoff_rows.
        ...createTakeoffRowTools(setDeps),
        // Get_takeoff_totals, set_takeoff_total.
        ...createTakeoffTotalTools(setDeps),
        // Get_takeoff_sign_off, sign_takeoff, issue_takeoff, export_takeoff.
        ...createTakeoffSignOffTools(
          setDeps,
          deps.files,
          () => import('../../takeoff/export-file'),
        ),
        // List_takeoff_templates, apply_takeoff_template; WB-T6: the template changes.
        ...createTakeoffTemplateTools(
          setDeps,
          undefined,
          createTemplateWhatIf(setDeps, deps.projectSheets, () => library.documentRevisions()),
        ),
        // Check_takeoff, the takeoff audited with the app's rules (read only).
        ...createCheckTools(setDeps),
        // An On-Screen Takeoff project imported as a project of PDFs.
        ...createTakeoffImportTools({ library, assets: deps.assets }),
        // A drawing volume split by discipline (get_volume_split, apply_volume_split).
        ...createVolumeSplitTools({
          library,
          editor: setDeps.editor,
          readIndex: (document) => readDocumentIndex(document, drawingIndexStore()),
          assetBytes: shared.bytes,
          importPdf: (fileName, bytes) =>
            importPdfIntoLibrary({ library, assets: deps.assets }, fileName, bytes),
          // `documentFiles` is present exactly on desktop, which has no size limit (VS13).
          desktop: !!deps.documentFiles,
          indexing: (id) => service.status(id)?.state === 'running',
        }),
        // Detail boards, listed, read and built as the board tab does.
        ...createBoardTools({
          library,
          reader,
          editor: setDeps.editor,
          assetBytes: shared.bytes,
          sheetFiles: shared.sheetFiles,
          ...(deps.files && { files: deps.files }),
          ...(deps.documentFiles && { documentFiles: deps.documentFiles }),
        }),
        // Find_symbols, Visual Search across the project.
        ...createVisualSearchReadTools(setDeps),
      ],
      PDF_TOOL_NEEDS,
    ),
  )
  const unregisterGuides = registerGuideSource(guides)
  // The estimate's quantities from conditions, markups and zones (ES-Q) and the set's drawing
  // elements (ES-8), through the same reader.
  // WB-2b: a project id answers as the project's takeoff here too, or this later source would
  // refuse the project scope the app's own source answers.
  const projects = deps.projectSheets
    ? createProjectTakeoffSource({ library, storage: deps.projectSheets })
    : null
  const unregisterQuantities = registerAgentQuantitySource(
    createPdfQuantitySource(
      reader,
      setDeps,
      projects ? { projectTakeoff: (id) => projects.projectTakeoff(id) } : {},
    ),
  )
  return () => {
    projects?.dispose()
    unregisterGuides()
    guides.dispose()
    unregisterQuantities()
    unregister()
    release()
  }
}
