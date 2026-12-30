/**
 * The PDF side of the estimate's quantities for the whole program (`ES-3`): the router loads this
 * module lazily on the first quantity question an estimate asks (its live sync, the Cost tile) and
 * lends the answer through `registerAgentQuantitySource` whether or not agents are on. A background
 * reader of the library and the asset store (as `agent/read-entry.ts` builds for the read tools),
 * with `createPdfQuantitySource` over it (and the Set's drawing elements, `ES-8`); no agent tool is
 * registered here.
 *
 * Project scope: a project id is answered by the project's takeoff
 * (`./agent/project-takeoff-source.ts`: the open project tab's store, else a read-only project
 * store over the stored summaries).
 */
import type { AgentQuantitySource } from '../agent/core/quantities'
import type { AssetStore } from '../persistence/asset-store'
import type { ProjectSheetStorage } from '../persistence/project-sheet-storage'
import type { LibraryStore } from '../platform/platform'
import { browserDrawingIndexStore } from '../persistence/drawing-index-store'
import { createPdfDocumentReader } from './agent/document-reader'
import { createSheetFileSource } from './project/sheet-file-source'
import { createProjectTakeoffSource } from './agent/project-takeoff-source'
import { createPdfQuantitySource } from './agent/quantity-source'
import { drawingIndexStore } from './drawing-index/cache'
import { sharedSetEditor } from './project/set-editor'
import { createTemplateWhatIf, type TemplateWhatIf } from './project/template-what-if'

/** The PDF quantity source over `library` and `assets`; `dispose` closes its readers. */
export function createLibraryPdfQuantitySource(deps: {
  library: LibraryStore
  assets: AssetStore
  /** The platform's project sheet storage: register revisions' sheet files (`sf-`). */
  projectSheets?: ProjectSheetStorage
}): AgentQuantitySource & { dispose(): void; templateWhatIf: TemplateWhatIf } {
  const { library, assets } = deps
  const reader = createPdfDocumentReader({
    library: {
      entries: () => library.listLibrary(),
      readPdf: (id) => library.readPdf(id),
      revisions: () => library.documentRevisions(),
      homeProject: async (id) => {
        const home = (await library.projectsContaining(id)).find((project) => !project.reference)
        return home ? await library.readProject(home.id) : null
      },
      bytes: async (assetId) => {
        const blob = await assets.get(assetId).catch(() => null)
        return blob ? new Uint8Array(await blob.arrayBuffer()) : null
      },
    },
    sheetFiles: createSheetFileSource({ library, storage: deps.projectSheets ?? null }),
  })
  const projects = deps.projectSheets
    ? createProjectTakeoffSource({ library, storage: deps.projectSheets })
    : null
  // The drawing index the read tools configure, else the page's own store (ES-8 elements).
  const sets = {
    library,
    reader,
    editor: sharedSetEditor(library),
    store: () => drawingIndexStore() ?? browserDrawingIndexStore(),
  }
  const source = createPdfQuantitySource(
    reader,
    sets,
    projects ? { projectTakeoff: (id) => projects.projectTakeoff(id) } : {},
  )
  return {
    ...source,
    templateWhatIf: createTemplateWhatIf(sets, deps.projectSheets, () =>
      library.documentRevisions(),
    ),
    dispose: () => {
      projects?.dispose()
      reader.dispose()
    },
  }
}

/**
 * WE41: a cost book template's example rows worked out as a project would (`./takeoff/template-
 * examples.ts`), which the router lends the cost book through `src/shell/template-examples.ts`.
 */
export { templateExampleFormulas } from './takeoff/template-examples'
