/**
 * Compare and versions (pdf-app-split.md wave 2), out of `pdf-app.tsx`:
 * - Document › Compare…: the request the dialog opens on, the last options, and the last run per
 *   page pair for the Compare results section (kept while open, not saved);
 * - Compare's clouds on project tabs: a run's regions after the run; the latest issue's stored ones
 *   while View › Show changes is on, with the Changes tile header's choice and an issued set's
 *   every step;
 * - a board clip's Compare of versions (DB12), Remove compare results, Compare with Previous
 *   Version's check, and Download a local version.
 *
 * React-free: View › Show changes and the Changes tile header are module stores the thin hook
 * reads (`useShowChangesOn`, `useProjectChangesState`) and passes in through `deps()`.
 */
import { settableCell } from '../../../../../runtime/core/cell-setter'
import type { Platform } from '../../../../../platform/platform'
import { toast } from '../../../../../ui/components/sonner'
import {
  type CompareOptions,
  type CompareRequest,
  type CompareResultPair,
  versionsCompareRequest,
  withoutCompareRun,
} from '../../../../compare/compare-model'
import {
  type CompareLayerInclude,
  type CompareLayerRegions,
  createCompareLayerCache,
} from '../../../../compare/project-compare'
import { removeCompareRun } from '../../../../compare/run-compare'
import { setShowChangesOn } from '../../../../compare/show-changes-preference'
import { markupExportFileName, writePdfFileBytes } from '../../../../export'
import type { PdfDocument } from '../../../../model/document'
import {
  type RevisionOverlayState,
  revisionOverlayCompare,
} from '../../../../overlay/revision-overlay'
import { PDF_MIME, type PdfSession } from '../../../../session/pdf-session'
import { refuseOr, toastError } from '../../../app-helpers'
import type { DocumentSource } from '../../../../compare/document-source'
import { hasEarlierRevision } from '../../../document-source'
import { issuedSetOf } from '../../../issued-set'
import type { ProjectChangesState } from '../../../project-changes-state'
import { tabRevisionPage } from '../../../project-sheet-source'
import type { SheetStores } from '../../../use-sheet-stores'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { definePdfAppFeature, type PdfAppFeatureContext } from '../feature'

type FormLinkContext = NonNullable<Parameters<typeof writePdfFileBytes>[1]['formLinkContext']>

export interface ProjectCompareDeps {
  sheetStores: SheetStores
  session: PdfSession | null
  activeId: string | null
  activeDocument: PdfDocument | null
  files: Pick<Platform['files'], 'saveFile'>
  /** View › Show changes (`useShowChangesOn`). */
  showChanges: boolean
  /** The Changes tile header (`useProjectChangesState`). */
  projectChanges: ProjectChangesState
  /** Declared later in the root (the revision overlay): read at call time. */
  revisionOverlayState: RevisionOverlayState | null
  /** Declared later in the root: read at call time. */
  documentSource: () => Pick<DocumentSource, 'viewOnly'>
  /** Declared later in the root (`latestFormLinkContext.current`): read at call time. */
  formLinkContext: () => FormLinkContext
}

/** The include Show changes leaves: a run's clouds as chosen, the issue's only while it is on. */
export function shownCompareLayerOf(
  include: CompareLayerInclude,
  showChanges: boolean,
): CompareLayerInclude {
  return { run: include.run, issue: include.issue && showChanges }
}

/** Compare with Previous Version has a version to compare page `pageId` with. */
export function hasPreviousVersionOf(
  sheetStores: Pick<SheetStores, 'projectTab' | 'projectTabs'>,
  activeDocument: Pick<PdfDocument, 'pages'> | null,
  activeId: string | null,
  pageId: string | null,
): boolean {
  return (
    !!activeDocument?.pages.find((page) => page.id === pageId)?.previousVersionId ||
    hasEarlierRevision(sheetStores, activeId, pageId)
  )
}

function createProjectCompare({ runtime, deps }: PdfAppFeatureContext<ProjectCompareDeps>) {
  const { store } = runtime
  const [compareRequest, setCompareRequest] = settableCell<CompareRequest | null>(
    store,
    null,
    'project-compare.compareRequest',
  )
  const [compareOptions, setCompareOptions] = settableCell<CompareOptions | undefined>(
    store,
    undefined,
    'project-compare.compareOptions',
  )
  const [compareResults, setCompareResults] = settableCell<CompareResultPair[]>(
    store,
    [],
    'project-compare.compareResults',
  )
  const [compareLayerInclude, setCompareLayerInclude] = settableCell<CompareLayerInclude>(
    store,
    { run: true, issue: true },
    'project-compare.compareLayerInclude',
  )
  const compareLayerOf = createCompareLayerCache()

  const setShowChanges = (on: boolean) => {
    setShowChangesOn(on)
    setCompareLayerInclude({ run: on, issue: true })
  }

  const projectCompareLayerOf = (
    documentId: string,
    include: CompareLayerInclude = shownCompareLayerOf(
      compareLayerInclude.get(),
      deps().showChanges,
    ),
  ): CompareLayerRegions | null => {
    const { sheetStores, projectChanges, revisionOverlayState } = deps()
    const project = sheetStores.projectTab(documentId)?.project()
    // A set as issued shows each revision's clouds of the issue that brought it.
    const issuedSet = !!issuedSetOf(sheetStores.projectTab(documentId))
    return project
      ? compareLayerOf({
          documentId,
          project,
          pairs: compareResults.get(),
          include,
          choice: issuedSet ? { kind: 'all' } : projectChanges.choice,
          overlay: revisionOverlayCompare(revisionOverlayState, documentId, project, (pageId) =>
            tabRevisionPage(sheetStores, documentId, pageId),
          ),
        })
      : null
  }

  // A board clip's Compare (DB12), once its PDF is open (`useBoardWiring` waits for it).
  const compareVersions = (document: PdfDocument, olderPageId: string, newerPageId: string) => {
    const request = versionsCompareRequest(document, olderPageId, newerPageId, compareOptions.get())
    if (request) setCompareRequest(request)
    else toast.error('These page versions are no longer in the PDF.')
  }

  /** Remove compare results: the run's clouds from every open PDF, a step in each. */
  const removeCompareResults = (runId: string) => {
    const { session, documentSource } = deps()
    if (!session) return
    // A run on a project's sheets wrote no clouds: its results are only listed.
    const listedOnly = compareResults
      .get()
      .some((pair) => pair.runId === runId && documentSource().viewOnly(pair.newer.documentId))
    const refusal = listedOnly ? null : removeCompareRun(session, runId)
    if (refuseOr(refusal)) return
    setCompareResults((pairs) => withoutCompareRun(pairs, runId))
  }

  /**
   * The open document as one PDF with its Auxx data, when it cannot be saved here: what Export
   * backup (.auxx) downloaded before.
   */
  const downloadLocalVersion = async () => {
    const { session, activeId, files, formLinkContext } = deps()
    const open = activeId ? session?.get(activeId) : undefined
    if (!session || !open) return
    try {
      const bytes = await writePdfFileBytes(open.document, {
        assetBytes: (assetId) => session.assetBytes(assetId),
        formLinkContext: formLinkContext(),
      })
      const name = markupExportFileName(open.document, 'annotations')
      if (await files.saveFile(bytes, name, PDF_MIME)) toast.success('PDF downloaded')
    } catch (error) {
      toastError(error)
    }
  }

  const hasPreviousVersion = (pageId: string | null) => {
    const { sheetStores, activeDocument, activeId } = deps()
    return hasPreviousVersionOf(sheetStores, activeDocument, activeId, pageId)
  }

  return {
    compareRequest,
    setCompareRequest,
    compareOptions,
    setCompareOptions,
    compareResults,
    setCompareResults,
    compareLayerInclude,
    setCompareLayerInclude,
    setShowChanges,
    projectCompareLayerOf,
    compareVersions,
    removeCompareResults,
    downloadLocalVersion,
    hasPreviousVersion,
  }
}

export interface ProjectCompareApi
  extends FeatureInstance,
    ReturnType<typeof createProjectCompare> {}

export const projectCompareFeature = definePdfAppFeature<ProjectCompareDeps, ProjectCompareApi>(
  'project-compare',
  createProjectCompare,
)
