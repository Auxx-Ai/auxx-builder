/**
 * The PDF app's `canvas` slot of `AppFrame`: `FrameCanvas` with the toolbars (following the active
 * page), the workspace body (the root's), the action bar outside a workspace, and the status bar
 * under the linework and hidden drawing notices.
 *
 * The values other features publish are read from the runtime's results board; the root renders
 * this after every hook, so every slot is published.
 */
import type { ComponentProps, Dispatch, ReactNode, SetStateAction } from 'react'
import type { PdfReader } from '../../../../integrations/pdf'
import { requestProjectDialog } from '../../../../shell/project-dialog-request'
import { FrameCanvas, WorkspaceRegion } from '../../../../shell/ui/app-frame'
import { FileDropDiv } from '../../../../shell/ui/file-drop/targets'
import { GettingStartedStatusChip } from '../../../../shell/ui/getting-started'
import { toast } from '../../../../ui/components/sonner'
import type { AutoSetupSelection, AutoSetupStep } from '../../../auto-setup/model'
import type { AutoSetupLive } from '../../../auto-setup/use-auto-setup'
import type { IndexJobStatus } from '../../../drawing-index/service'
import type { DrawingIndexData } from '../../../drawing-index/use-drawing-index'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../interaction/selection'
import type { PdfDocument, PdfPage } from '../../../model/document'
import type { PdfOcrStatusControlProps } from '../../../ocr/ocr-status-control'
import { useStandalonePdfOcr } from '../../../ocr/use-standalone-pdf-ocr'
import type { PdfLineworkSnapOptions } from '../../../snap/settings'
import type { PageContentOf } from '../../../store/types'
import { HIDDEN_DRAWN_WHOLE_TEXT } from '../../../view/hidden-drawing'
import { showConditions } from '../../../view/hide-isolate'
import { newObjectNotices } from '../../../view/hide-isolate-reveal'
import type { VisualSearchChanges } from '../../../visual-search/revisions'
import type { VisualSearchRevisionsLive } from '../../../visual-search/use-visual-search-revisions'
import { openVolumeSplit } from '../../../volume-split/host'
import type { PdfPresentation } from '../../../workspace/contracts'
import type { PdfPageStore } from '../../../workspace/page-store'
import type { PdfWorkspace } from '../../../workspace/state'
import type { PdfWorkspaceOperations } from '../../../workspace/use-pdf-workspace'
import { PDF_STRIP_TILE_ACTION_IDS, type PdfActionDefinition } from '../../actions'
import type { createPdfCursorScale } from '../../cursor-scale'
import { HiddenDrawnNotice } from '../../hidden-drawn-notice'
import type { PdfLevels } from '../../level-wiring'
import type { PdfLevelsGroupProps } from '../../levels-toolbar'
import { statusScaleText } from '../../measure-wiring'
import { PageCurrent } from '../../page-current'
import { PageLineworkNotice } from '../../page-linework-notice'
import { PdfFindStatusChip } from '../../pdf-find-status-chip'
import { PdfStatusBar } from '../../pdf-status-bar'
import { PdfToolbars } from '../../pdf-toolbars'
import type { hideIsolateMenuOf } from '../../runtime/features/views-navigation/views-navigation'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import type { usePdfViewSyncControls } from '../../view-sync-controls'

type ToolbarsProps = ComponentProps<typeof PdfToolbars>
type StatusBarSelection = NonNullable<ComponentProps<typeof PdfStatusBar>['selection']>

/** The root's values no board slot holds (its own names). */
export interface PdfCanvasInput {
  gettingStarted: boolean
  workspace: PdfWorkspace
  operations: PdfWorkspaceOperations
  pageStore: PdfPageStore
  pageFieldOpen: boolean
  setPageFieldOpen: Dispatch<SetStateAction<boolean>>
  sceneSelectionOptions: NonNullable<ToolbarsProps['selectionOptions']>
  cursorScale: ReturnType<typeof createPdfCursorScale>
  lineworkSnapOptions: PdfLineworkSnapOptions
  activeBoardId: string | null
  activePresentation: PdfPresentation | null
  boardShown: boolean
  selection: PdfSelectionStore | null
  selected: PdfSelectionContent
  chromeView: PdfDocument | null
  activeContentOf: PageContentOf
  drawingToolRuns: boolean
  pages: readonly PdfPage[]
  viewSync: ReturnType<typeof usePdfViewSyncControls>
  visualSearchRevisions: VisualSearchRevisionsLive
  indexData: DrawingIndexData
  levels: PdfLevels
  levelsGroup: PdfLevelsGroupProps
  indexJob: IndexJobStatus | null
  autoSetup: AutoSetupLive
  applyAutoSetup: (selection: AutoSetupSelection) => string | null
  applyVisualSearchChanges: (changes: readonly VisualSearchChanges[]) => string | null
  openAutoSetupDialog: (
    review: 'detect-scales' | 'batch-link' | 'page-labels',
    step: AutoSetupStep,
  ) => void
  toolbarSnap: ToolbarsProps['snap']
  deleteDefinition: PdfActionDefinition | undefined
  deleteCapability: StatusBarSelection['deletion']
  hideIsolateMenu: ReturnType<typeof hideIsolateMenuOf>
  /** The action bar (shown outside a workspace only). */
  actionBar: ReactNode
  /** The workspace or the single pane. */
  body: ReactNode
}

export function PdfCanvas({ input }: { input: PdfCanvasInput }) {
  const {
    gettingStarted,
    workspace,
    operations,
    pageStore,
    pageFieldOpen,
    setPageFieldOpen,
    sceneSelectionOptions,
    cursorScale,
    lineworkSnapOptions,
    activeBoardId,
    activePresentation,
    boardShown,
    selection,
    selected,
    chromeView,
    activeContentOf,
    drawingToolRuns,
    pages,
    viewSync,
    visualSearchRevisions,
    indexData,
    levels,
    levelsGroup,
    indexJob,
    autoSetup,
    applyAutoSetup,
    applyVisualSearchChanges,
    openAutoSetupDialog,
    toolbarSnap,
    deleteDefinition,
    deleteCapability,
    hideIsolateMenu,
    actionBar,
    body,
  } = input
  const results = pdfResultsOf(usePdfAppRuntime())
  const { activeId, activePresentationId } = results.read('activeTab')
  const { activeStore, activeDocument } = results.read('activeTabStatus')
  const { readers } = results.read('sheetStoresCore')
  const activeReader = activeId ? (readers[activeId] ?? null) : null
  const { frame } = results.read('framePreferences')
  const { pdfSearchActive } = results.read('searchWiring')
  const { updateHideIsolate, revealOf, newIdsOf } = results.read('tabViewMaps')
  const { activeHideIsolateView, toggleRevealHidden, conditionName } = results.read('hideIsolate')
  const { chooseScale } = results.read('scaleCommands')
  const { links } = results.read('appLinks')
  const { setFrameUnits, boards, hasTab } = results.read('projectSet')
  const { projectStatusStore, projectSheetsStatusNotes } = results.read('projectRevisions')
  const { stitchToggleForPage } = results.read('stitch')
  const { zoomTo, goToPage, setPageMode } = results.read('navigation')
  const { actionRuntime, actions, toolbarItems } = results.read('pdfActions')
  const { selectionBar, setBarCategory, selectionTreeRows, hoverSelectionRow, onlySelection } =
    results.read('selectionEditingSelectionBar')
  const { pageFileDrop } = results.read('selectionEditingGroupsImages')
  const { commandLine } = results.read('pdfKeyboard')
  return (
    <FrameCanvas
      toolbar={
        <PageCurrent store={pageStore} presentationId={activePresentationId} cameraRest>
          {(pageId) => (
            <PdfToolbars
              items={toolbarItems}
              snap={toolbarSnap}
              // The Levels group is the PDF's: none on a board (BW4).
              levels={
                hasTab && !boardShown
                  ? {
                      ...levelsGroup,
                      ...levels.groupFor(pageId),
                      stitch: stitchToggleForPage(pageId),
                    }
                  : undefined
              }
              // In the workspace the scene toolbar is on the active PDF tile (`renderActiveToolbar`).
              sceneOnTile={!!workspace}
              onCommandLine={hasTab && !boardShown ? commandLine.openAt : undefined}
              selectionOptions={hasTab && !boardShown ? sceneSelectionOptions : undefined}
            />
          )}
        </PageCurrent>
      }
      body={
        <WorkspaceRegion>
          <FileDropDiv className="contents" fileDrop={pageFileDrop}>
            {body}
          </FileDropDiv>
        </WorkspaceRegion>
      }
      actionBar={!workspace && actionBar}
      statusBar={
        <PageLineworkNotice
          pageStore={pageStore}
          presentationId={activePresentationId}
          contentOf={activeContentOf}
          store={activeStore}
          enabled={drawingToolRuns}
          visibility={activePresentation?.layerVisibility}
          snapHatching={lineworkSnapOptions.snapHatching}
        >
          {(snapNotice, livePageId) => (
            <HiddenDrawnNotice pageId={livePageId} contentOf={activeContentOf}>
              {(drawnWhole) => (
                <StandalonePdfOcr
                  document={activeDocument}
                  reader={activeReader}
                  activePageId={livePageId}
                  enabled={!boardShown && Boolean(activeDocument && activeReader)}
                >
                  {(ocr) => (
                    <PdfStatusBar
                      find={pdfSearchActive ? <PdfFindStatusChip /> : null}
                      gettingStarted={gettingStarted ? <GettingStartedStatusChip /> : null}
                      viewSync={viewSync.statusChip}
                      selectionCount={selected.ids.length}
                      selection={
                        selection && {
                          rows: selectionTreeRows,
                          entries: selectionBar?.filter?.entries,
                          value: selectionBar?.filter?.value,
                          onChoose: selectionBar?.filter ? setBarCategory : undefined,
                          deletion: deleteCapability,
                          onToggle: (ids, on) => selection.select(ids, on ? 'add' : 'remove'),
                          onOnly: onlySelection,
                          onDelete: deleteDefinition && (() => deleteDefinition.run(actionRuntime)),
                          onClear: () => selection.clear(),
                          onHover: hoverSelectionRow,
                        }
                      }
                      pages={pages}
                      // A board tab has no page position (BW1); it shows the board's status (BW5).
                      pagePosition={!boardShown}
                      board={boardShown ? boards.status : null}
                      pageId={livePageId}
                      pageMode={
                        chromeView && activePresentation ? activePresentation.pageMode : null
                      }
                      coverPage={activePresentation?.coverPage ?? false}
                      onPageMode={actionRuntime.view.pageMode}
                      onCoverPage={(on) =>
                        activePresentation && setPageMode(activePresentation.pageMode, on)
                      }
                      zoom={
                        activeBoardId && workspace
                          ? (workspace.presentations[workspace.activePresentationId]?.camera.zoom ??
                            null)
                          : activeDocument && activePresentation
                            ? activePresentation.camera.zoom
                            : null
                      }
                      zoomPresentationId={
                        activeBoardId && workspace
                          ? workspace.activePresentationId
                          : (activePresentation?.id ?? null)
                      }
                      units={frame.units}
                      workspace={workspace ? { state: workspace, operations } : null}
                      tiles={PDF_STRIP_TILE_ACTION_IDS.flatMap((id) => {
                        const action = actions.find((candidate) => candidate.id === id)
                        return action ? [action] : []
                      })}
                      pageFieldOpen={pageFieldOpen}
                      onPageFieldOpenChange={setPageFieldOpen}
                      onStep={(step) => actionRuntime.document.page(step)}
                      onGoToPage={(pageId) => goToPage(pageId)}
                      onZoom={zoomTo}
                      onFitPage={actionRuntime.view.fitPage}
                      onFitWidth={actionRuntime.view.fitWidth}
                      onUnits={setFrameUnits}
                      scale={
                        chromeView && activeDocument && livePageId
                          ? {
                              subscribe: cursorScale.subscribe,
                              readText: () => {
                                const cursor = cursorScale.get()
                                return (
                                  statusScaleText(
                                    activeDocument,
                                    cursor &&
                                      activeDocument.pages.some((page) => page.id === cursor.pageId)
                                      ? cursor
                                      : { pageId: livePageId },
                                  ) ?? ''
                                )
                              },
                              onClick: () => {
                                const cursor = cursorScale.get()
                                if (cursor) chooseScale(cursor.pageId, cursor.point)
                                else chooseScale(livePageId)
                              },
                            }
                          : null
                      }
                      snapNotice={snapNotice}
                      {...projectSheetsStatusNotes(livePageId)}
                      projectSheets={
                        // The project store's status.
                        projectStatusStore
                          ? {
                              store: projectStatusStore,
                              onMessage: (message) => toast.error(message),
                            }
                          : null
                      }
                      indexing={
                        // Once the run found pages to compute: a PDF indexed already shows nothing.
                        indexJob?.state === 'running' && indexJob.computing
                          ? {
                              text: `Indexing ${indexJob.done} / ${indexJob.total}`,
                              onClick: () => operations.openDrawingIndex(),
                            }
                          : null
                      }
                      back={{ disabled: !links.canGoBack, onClick: links.back }}
                      revealHidden={
                        chromeView && activePresentation && activeDocument
                          ? {
                              on: revealOf(activePresentation.id),
                              onToggle: toggleRevealHidden,
                              notices: newObjectNotices(
                                activeHideIsolateView,
                                activeDocument.records.markups,
                                newIdsOf(activePresentation.id),
                              ).map((notice) => ({
                                ...notice,
                                name: conditionName(notice.conditionId),
                              })),
                              onShowCondition: (id) =>
                                updateHideIsolate(activePresentation.id, (state) =>
                                  showConditions(state, [id]),
                                ),
                              drawnWhole: drawnWhole ? HIDDEN_DRAWN_WHOLE_TEXT : null,
                            }
                          : null
                      }
                      autoSetup={
                        chromeView && activeDocument
                          ? {
                              setup: autoSetup.setup,
                              glow: autoSetup.glow,
                              animate: autoSetup.animate,
                              inSet: !!indexData.set,
                              document: activeDocument,
                              onOpened: () => autoSetup.markSeen(),
                              onApply: applyAutoSetup,
                              onOpenDialog: openAutoSetupDialog,
                              onReviewSplit: () => {
                                const split = autoSetup.setup?.split
                                if (activeId && split)
                                  openVolumeSplit(activeId, split.projectId ?? undefined)
                              },
                              // Levels that look like one: Levels and grids.
                              onReviewLevelMerge: () => {
                                const offer = autoSetup.setup?.levelMerge
                                if (
                                  offer &&
                                  !requestProjectDialog({
                                    projectId: offer.projectId,
                                    dialog: 'levels',
                                  })
                                )
                                  toast.message('Levels and grids is in the project’s settings.')
                              },
                            }
                          : null
                      }
                      visualSearch={
                        activeStore && activeDocument
                          ? {
                              live: visualSearchRevisions,
                              document: activeDocument,
                              onApply: applyVisualSearchChanges,
                              onGoToPage: (pageId) => goToPage(pageId),
                            }
                          : null
                      }
                      ocr={ocr}
                      hideIsolate={chromeView ? hideIsolateMenu : null}
                    />
                  )}
                </StandalonePdfOcr>
              )}
            </HiddenDrawnNotice>
          )}
        </PageLineworkNotice>
      }
    />
  )
}

/** Keeps `useStandalonePdfOcr` scoped to the status-bar subtree so page scrolls do not re-render `PdfCanvas`. */
function StandalonePdfOcr({
  document,
  reader,
  activePageId,
  enabled,
  children,
}: {
  document: PdfDocument | null
  reader: PdfReader | null
  activePageId: string | null
  enabled: boolean
  children: (ocr: PdfOcrStatusControlProps | null) => ReactNode
}) {
  const pdfOcr = useStandalonePdfOcr({ document, reader, activePageId, enabled })
  return children(pdfOcr.controlProps)
}
