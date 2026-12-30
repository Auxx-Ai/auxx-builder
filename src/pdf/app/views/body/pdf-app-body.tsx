/**
 * The PDF app's body: the workspace's tiles while one is open, else the welcome screen
 * (`PdfWelcome`), or a bare grid while the last tab closes into a project.
 *
 * Values the results board has a slot for are read from it (every slot is published during the
 * root's render, before this renders); the rest come as props under the root's names.
 */
import { ArrowLeft, FileText, LayoutDashboard } from 'lucide-react'
import type { ComponentProps, ReactNode, RefObject } from 'react'
import { useVisualViewport } from '../../../../ui/lib/use-visual-viewport'
import { ActionBarSlotsContext, NO_ACTION_BAR_SLOTS } from '../../../../shell/ui/action-bar-slots'
import { ActionBarButton } from '../../../../shell/ui/editor-action-status'
import { WelcomeGrid } from '../../../../shell/ui/welcome-card'
import { WorkspaceLayout } from '../../../../shell/ui/workspace/workspace-layout'
import type { WorkspaceSurfaceIdentity } from '../../../../shell/workspace/contracts'
import { DocumentIcon } from '../../../../ui/document-icon'
import { SheetBar, type createSheetBarHeights } from '../../../panel/sheet-bar'
import type { usePdfSession } from '../../../session/use-pdf-session'
import { isFollowerPresentation, pagesDocumentId } from '../../../workspace/contracts'
import type { usePdfWorkspace } from '../../../workspace/use-pdf-workspace'
import { tileTabName } from '../../derive/tile-tab-name'
import { PageCurrent } from '../../page-current'
import { PdfSceneToolbar } from '../../pdf-toolbars'
import type { useIndexOverlays } from '../../runtime/features/index-takeoff/use-index-overlays'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import { SheetStoreSurface } from '../../sheet-store-surface'
import type { useTakeoffTile } from '../../takeoff-tile'
import type { usePdfViewSyncControls } from '../../view-sync-controls'
import { PdfWelcome, type PdfWelcomeProps } from './pdf-welcome'

type LayoutProps = ComponentProps<typeof WorkspaceLayout>
type SceneToolbarProps = ComponentProps<typeof PdfSceneToolbar>
type SheetBarProps = ComponentProps<typeof SheetBar>
type PdfWorkspace = NonNullable<ReturnType<typeof usePdfWorkspace>['state']>
type PdfSession = ReturnType<typeof usePdfSession>['session']

export interface PdfAppBodyProps extends Omit<PdfWelcomeProps, 'session'> {
  workspace: PdfWorkspace | null
  operations: ReturnType<typeof usePdfWorkspace>['operations']
  pageStore: ReturnType<typeof usePdfWorkspace>['pageStore']
  session: PdfSession
  takeoffTile: ReturnType<typeof useTakeoffTile>
  /** A tile's content, inside its page and sheet store surfaces (`renderPresentation`). */
  renderPresentation: (identity: WorkspaceSurfaceIdentity) => ReactNode
  pagesBrowserSourceOf: (presentationId: string) => SheetBarProps['source'] | null | undefined
  sheetBarHost: SheetBarProps['host']
  sheetBarHeights: ReturnType<typeof createSheetBarHeights>
  platform: { readonly tileWindows?: NonNullable<LayoutProps['tileWindows']>['host'] }
  active: ReturnType<NonNullable<PdfSession>['get']> | undefined
  documentFiles:
    | { status: (documentId: string) => { file?: { path?: string | null } | null } }
    | null
    | undefined
  viewSync: ReturnType<typeof usePdfViewSyncControls>
  filledTileId: RefObject<string | null>
  toolbarSnap: SceneToolbarProps['snap']
  boardShown: boolean
  levelsGroup: Omit<NonNullable<SceneToolbarProps['levels']>, 'stitch'>
  levels: ReturnType<typeof useIndexOverlays>['levels']
  sceneSelectionOptions: SceneToolbarProps['selectionOptions']
  activeBoardId: string | null
  /** The followed tab's action bar (`PdfActionBarHost`), drawn in its tile. */
  actionBar: ReactNode
  /** The last tab closes into a project: a bare grid rather than the welcome card. */
  closingIntoProject: boolean
}

export function PdfAppBody(props: PdfAppBodyProps) {
  // `--keyboard-inset`: what an on-screen keyboard covers.
  useVisualViewport()
  const { workspace, closingIntoProject } = props
  if (workspace) return <PdfWorkspaceBody {...props} shown={workspace} />
  if (closingIntoProject)
    return (
      <div className="welcome-screen" data-testid="pdf-closing">
        <WelcomeGrid />
      </div>
    )
  return <PdfWelcome {...props} />
}

function PdfWorkspaceBody({
  shown: workspace,
  operations,
  pageStore,
  takeoffTile,
  renderPresentation,
  pagesBrowserSourceOf,
  sheetBarHost,
  sheetBarHeights,
  platform,
  active,
  documentFiles,
  viewSync,
  filledTileId,
  toolbarSnap,
  boardShown,
  levelsGroup,
  levels,
  sceneSelectionOptions,
  activeBoardId,
  actionBar,
}: PdfAppBodyProps & { shown: PdfWorkspace }) {
  const results = pdfResultsOf(usePdfAppRuntime())
  const { sheetStores, failed } = results.read('sheetStoresCore')
  const { activeId, activePresentationId } = results.read('activeTab')
  const { sheetBarEdge } = results.read('sidebarFlags')
  const { followedDocumentId, furtherSheetsTabSheet } = results.read('projectSheetsTabs')
  const { boards, hasTab, workbookShown } = results.read('projectSet')
  const { stitchToggleForPage } = results.read('stitch')
  const { commandLine } = results.read('pdfKeyboard')
  const { toolbarItems, actionRuntime } = results.read('pdfActions')
  const { activeDocument } = results.read('activeTabStatus')
  const { goToPage } = results.read('navigation')
  return (
    <WorkspaceLayout
      keyScope="pdf"
      state={workspace}
      operations={operations}
      // The last tile: every tab closes, the workspace goes null, then `onAllClosed` (TC6).
      onCloseLast={() => operations.closePresentations?.(Object.keys(workspace.presentations))}
      viewName={(id) => id}
      tabName={(presentation) =>
        tileTabName(presentation, {
          takeoffTabName: (target) => takeoffTile.tabName(target),
          boardName: (documentId) => boards.boardName(documentId),
          presentationPageId: (id) => workspace.presentations[id]?.pageId,
          furtherSheetsTabSheet,
          documentName: (id) => sheetStores.viewOf(id)?.name,
          failed,
        })
      }
      tabIcon={(presentation) =>
        presentation.target.kind === 'document' ? (
          <DocumentIcon id={presentation.target.documentId}>
            <FileText />
          </DocumentIcon>
        ) : presentation.target.kind === 'board' ? (
          <LayoutDashboard aria-label="Detail board" />
        ) : null
      }
      renderPresentation={(identity) => {
        const presentation = workspace?.presentations[identity.presentationId]
        const documentId = isFollowerPresentation(presentation)
          ? followedDocumentId
          : pagesDocumentId(presentation)
        return (
          <PageCurrent store={pageStore} presentationId={identity.presentationId}>
            {() => (
              <SheetStoreSurface stores={sheetStores} documentId={documentId}>
                {() => renderPresentation(identity)}
              </SheetStoreSurface>
            )}
          </PageCurrent>
        )
      }}
      // The sheet bar: a pages tile's, on its edge, popped-out tiles' too. No hook of it runs while
      // it is off.
      renderTileBand={(identity) => {
        if (!sheetBarEdge) return null
        return (
          <PageCurrent store={pageStore} presentationId={identity.presentationId}>
            {() => (
              <SheetStoreSurface
                key={identity.presentationId}
                stores={sheetStores}
                documentId={pagesDocumentId(pageStore.getPresentation(identity.presentationId))}
              >
                {() => {
                  const source = pagesBrowserSourceOf(identity.presentationId)
                  return source && <SheetBar source={source} host={sheetBarHost} />
                }}
              </SheetStoreSurface>
            )}
          </PageCurrent>
        )
      }}
      tileBandEdge={sheetBarEdge ?? 'top'}
      tileBandBottomPx={(identity) => sheetBarHeights.bottomPx(identity.presentationId)}
      // Tabs popped out into windows of their own (tile windows plan, desktop).
      tileWindows={{
        host: platform.tileWindows,
        documentName: active?.document.name ?? '',
        representedFile: (activeId && documentFiles?.status(activeId).file?.path) || null,
      }}
      dividerAction={viewSync.dividerAction}
      onFilledTileChange={(tileId) => {
        filledTileId.current = tileId
        viewSync.onFilledTileChange(tileId)
      }}
      // The scene toolbar on the active tile where it shows a PDF's pages or a board, else none.
      renderActiveToolbar={({ target }) =>
        target.kind === 'document' || target.kind === 'sheet' || target.kind === 'board' ? (
          <PageCurrent store={pageStore} presentationId={activePresentationId} cameraRest>
            {(pageId) => (
              <PdfSceneToolbar
                items={toolbarItems}
                snap={toolbarSnap}
                levels={
                  hasTab && !boardShown
                    ? {
                        ...levelsGroup,
                        ...levels.groupFor(pageId),
                        stitch: stitchToggleForPage(pageId),
                      }
                    : undefined
                }
                onCommandLine={target.kind === 'board' ? undefined : commandLine.openAt}
                selectionOptions={target.kind === 'board' ? undefined : sceneSelectionOptions}
                pages={target.kind !== 'board'}
                pageControl={
                  hasTab && !boardShown && activeDocument
                    ? {
                        pages: activeDocument.pages,
                        pageId,
                        onStep: (step) => actionRuntime.document.page(step),
                        onGoToPage: (id) => goToPage(id),
                      }
                    : undefined
                }
              />
            )}
          </PageCurrent>
        ) : null
      }
      // A board tab has its own strip of commands: no PDF action bar over it.
      actionPresentationId={
        activeBoardId && workspace ? workspace.activePresentationId : activePresentationId
      }
      renderActions={(_identity, displaced) =>
        activeBoardId || workbookShown ? null : (
          // The followed tab is hidden (the list maximized, a compact layout): the bar shows here.
          <ActionBarSlotsContext
            value={
              displaced && activePresentationId
                ? {
                    origin: (
                      <ActionBarButton
                        className="workspace-action-origin"
                        iconOnly
                        icon={<ArrowLeft />}
                        label={`Return to ${active?.document.name ?? 'PDF'}`}
                        onClick={() => {
                          operations.maximize(null)
                          operations.activate(activePresentationId)
                        }}
                      />
                    ),
                  }
                : NO_ACTION_BAR_SLOTS
            }
          >
            {actionBar}
          </ActionBarSlotsContext>
        )
      }
    />
  )
}
