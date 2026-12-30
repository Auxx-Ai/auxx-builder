/**
 * The tile router's entries: one per presentation kind, in order; the first whose `applies` holds
 * renders (`renderPdfTile`). Entries without `view` render from the presentation alone; the others
 * get the document's view, which the router resolves first (its loading and error messages are the
 * router's). The page pane is last and always applies. Moved from the root's `renderPresentation`
 * as it was; a test pins the order.
 */
import type { ReactNode } from 'react'
import type { WorkspaceSurfaceIdentity } from '../../../../shell/workspace/contracts'
import { WorkspaceSurfaceMessage } from '../../../../shell/ui/workspace/workspace-layout'
import { AgentActivityPanel } from '../../../agent-activity/activity-panel'
import { DrawingIndexPanel } from '../../../drawing-index/drawing-index-panel'
import { onPageIndexData } from '../../../drawing-index/on-page-index-data'
import { GuidePanel } from '../../../guides/guide-panel'
import { CostPanel, SummaryPanel } from '../../../takeoff'
import { Takeoff3dTile } from '../../../takeoff-3d/takeoff-3d-tile'
import { conditionsHiddenText, hiddenConditions } from '../../../view/hide-isolate'
import {
  boardDocumentId,
  isAgentActivityPresentation,
  isDrawingIndexPresentation,
  isEstimateCostPresentation,
  isFollowerPresentation,
  isGuidePresentation,
  isIssueImpactPresentation,
  isMarkupsListPresentation,
  isProjectChangesPresentation,
  isSummaryPresentation,
  isTakeoff3dPresentation,
  pagesDocumentId,
  type PdfPresentation,
  takeoffTileTarget,
} from '../../../workspace/contracts'
import { toast } from '../../../../ui/components/sonner'
import { PageCurrent } from '../../page-current'
import { PdfMarkupsListTile } from '../../pdf-app-support/markups-list-tile'
import { PdfPane } from '../../pdf-pane'
import { ProjectChangesPanel } from '../../project-changes-panel'
import { PdfTileShell } from '../pdf-tile-shell'
import { pdfPaneProps } from './pdf-pane-props'
import type { PdfTileInput, PdfTileView } from './tile-input'

interface PdfTileEntryBase {
  id: string
  applies(presentation: PdfPresentation): boolean
}

/** An entry shown from the presentation alone (a board, the workbook). */
export interface PdfPresentationTileEntry extends PdfTileEntryBase {
  view: false
  render(presentation: PdfPresentation, input: PdfTileInput): ReactNode
}

/** An entry shown from a document's view (the followed pages tab's, or the tab's own). */
export interface PdfDocumentTileEntry extends PdfTileEntryBase {
  view: true
  render(tile: PdfTileView, input: PdfTileInput): ReactNode
}

export type PdfTileEntry = PdfPresentationTileEntry | PdfDocumentTileEntry

export const pdfTileEntries: readonly PdfTileEntry[] = [
  // A detail board: its own canvas, its clips drawn from the library's PDFs.
  {
    id: 'board',
    view: false,
    applies: (presentation) => !!boardDocumentId(presentation),
    render: (presentation, input) => input.boards.renderBoard(presentation),
  },
  // The takeoff workbook (WB18): holds its project, follows no pages tab.
  {
    id: 'takeoff-workbook',
    view: false,
    applies: (presentation) => !!takeoffTileTarget(presentation),
    render: (presentation, input) => input.takeoffTile.render(takeoffTileTarget(presentation)!),
  },
  // The Markups List and the Summary show the followed pages tab's document (L3).
  {
    id: 'markups-list',
    view: true,
    applies: isMarkupsListPresentation,
    render: ({ view }, input) => (
      <PdfMarkupsListTile menu={input.contextMenu(true)}>
        {input.markupsList(view)}
      </PdfMarkupsListTile>
    ),
  },
  {
    id: 'drawing-index',
    view: true,
    applies: isDrawingIndexPresentation,
    render: (_tile, input) => {
      const { indexControls, indexPanelHandlers, activeStore } = input
      return (
        <PdfTileShell marker="data-pdf-drawing-index">
          <PageCurrent store={input.pageStore} presentationId={input.activePresentationId}>
            {(livePageId) => (
              <DrawingIndexPanel
                data={onPageIndexData(input.indexData, livePageId)}
                controls={input.indexPanelControls}
                undoLabel={indexControls.nextStep()}
                redoLabel={indexControls.nextStep(true)}
                documentId={input.activeId}
                pageId={indexPanelHandlers.pageId}
                notePage={!!(livePageId && activeStore?.refOf(livePageId)?.documentId)}
                refOf={indexPanelHandlers.refOf}
                viewDocumentIds={input.activeViewDocuments}
                tab={input.indexTab}
                onTab={input.setIndexTab}
                selection={input.indexSelection}
                onSelect={input.setIndexSelection}
                onShow={indexPanelHandlers.onShow}
                overlay={input.showDrawingIndex}
                onToggleOverlay={indexPanelHandlers.onToggleOverlay}
                confirm={input.confirm}
                onMessage={indexPanelHandlers.onMessage}
                onNotice={indexPanelHandlers.onNotice}
                onOpenScheduleTakeoff={indexPanelHandlers.onOpenScheduleTakeoff}
                onReviewSchedules={indexPanelHandlers.onReviewSchedules}
                reopenScheduleTakeoff={input.reopenScheduleTakeoff}
                onScheduleTakeoffReopened={indexPanelHandlers.onScheduleTakeoffReopened}
                onTakeoffCategories={indexPanelHandlers.onTakeoffCategories}
                onPlanTakeoffCategories={indexPanelHandlers.onPlanTakeoffCategories}
                onPickFit={input.setFitPick}
                onOpenLevelStack={indexPanelHandlers.onOpenLevelStack}
              />
            )}
          </PageCurrent>
        </PdfTileShell>
      )
    },
  },
  {
    id: 'guide',
    view: true,
    applies: isGuidePresentation,
    render: (_tile, input) => (
      <PdfTileShell>
        <GuidePanel
          guides={input.takeoffGuides}
          phase={input.guideTakeoff.phase}
          link={input.guideLink}
          focus={input.guideFocus}
          onFocus={input.setGuideFocus}
          categories={input.guideCategories()}
        />
      </PdfTileShell>
    ),
  },
  {
    id: 'takeoff-3d',
    view: true,
    applies: isTakeoff3dPresentation,
    render: ({ presentation, view }, input) => {
      const { activePresentationId, operations } = input
      return (
        // No room kept for an action bar: it floats over the tile, so the canvas never resizes.
        <div className="relative h-full w-full">
          <Takeoff3dTile
            document={view}
            presentationId={activePresentationId}
            pageStore={input.pageStore}
            hiddenMarkupIds={
              activePresentationId
                ? input.hideIsolateViewOf(activePresentationId, view).hiddenIds
                : null
            }
            colorBy={input.colorByOf(activePresentationId, view)}
            onColorBy={input.colorActiveTabBy}
            selectMultiple={input.selectMultiple}
            onSelectMultiple={input.setSelectMultiple}
            picksOff={input.sketchRuns}
            {...(presentation.takeoff3dCamera && { camera: presentation.takeoff3dCamera })}
            onCamera={(takeoff3dCamera) =>
              operations.updateView(presentation.id, { takeoff3dCamera })
            }
            {...(presentation.takeoff3dSolidOpacity !== undefined && {
              solidOpacity: presentation.takeoff3dSolidOpacity,
            })}
            onSolidOpacity={(takeoff3dSolidOpacity) =>
              operations.updateView(presentation.id, { takeoff3dSolidOpacity })
            }
            {...(presentation.takeoff3dHiddenConditions && {
              hiddenConditions: presentation.takeoff3dHiddenConditions,
            })}
            onHiddenConditions={(takeoff3dHiddenConditions) =>
              operations.updateView(presentation.id, { takeoff3dHiddenConditions })
            }
            {...(presentation.takeoff3dHiddenColorValues && {
              hiddenColorValues: presentation.takeoff3dHiddenColorValues,
            })}
            onHiddenColorValues={(takeoff3dHiddenColorValues) =>
              operations.updateView(presentation.id, { takeoff3dHiddenColorValues })
            }
          />
        </div>
      )
    },
  },
  {
    id: 'cost',
    view: true,
    applies: isEstimateCostPresentation,
    render: ({ view }, input) => {
      const document = view
      return (
        <PdfTileShell>
          <PageCurrent store={input.pageStore} presentationId={input.activePresentationId}>
            {(livePageId) => (
              <CostPanel
                document={document}
                pageId={livePageId}
                onShowObjects={(ids) => input.showTakeoffObjects(document, ids)}
              />
            )}
          </PageCurrent>
        </PdfTileShell>
      )
    },
  },
  // The Changes tile: the followed project tab's changes.
  {
    id: 'project-changes',
    view: true,
    applies: isProjectChangesPresentation,
    render: ({ documentId }, input) => {
      const tab = input.sheetStores.projectTab(documentId)
      return (
        <PdfTileShell marker="data-pdf-project-changes-tile">
          <PageCurrent store={input.pageStore} presentationId={input.activePresentationId}>
            {(livePageId) => (
              <ProjectChangesPanel
                project={tab?.project() ?? null}
                view={tab?.store()?.viewOf() ?? null}
                pageId={livePageId}
                store={tab?.store() ?? null}
                onGo={input.goToProjectChange}
                onAlign={(target) =>
                  tab && input.setRevisionAlign({ projectId: tab.projectId, ...target })
                }
                onSelectMarkups={(ids) => {
                  // The row's target, as the Markups List's: its markups selected and gone to.
                  input.selection?.select(ids)
                  if (ids[0]) input.goToListMarkup(documentId, ids[0])
                }}
              />
            )}
          </PageCurrent>
        </PdfTileShell>
      )
    },
  },
  {
    id: 'issue-impact',
    view: true,
    applies: isIssueImpactPresentation,
    render: (_tile, input) => (
      <PdfTileShell marker="data-pdf-issue-impact">{input.projectIssues.impactPanel}</PdfTileShell>
    ),
  },
  {
    id: 'agent-activity',
    view: true,
    applies: isAgentActivityPresentation,
    render: () => (
      <PdfTileShell>
        <AgentActivityPanel />
      </PdfTileShell>
    ),
  },
  {
    id: 'summary',
    view: true,
    applies: isSummaryPresentation,
    render: ({ view }, input) => {
      const document = view
      const { activeId, activePresentationId } = input
      return (
        <PdfTileShell marker="data-pdf-takeoff-summary">
          {/* The estimate's takeoff sheet beside the Summary is gone, and with it the split. */}
          <div className="relative flex h-full min-h-0 min-w-0 flex-col">
            <SummaryPanel
              document={document}
              sheets={input.sheetQueryOf(document)}
              run={input.runFor(document.documentId)}
              selectedIds={activeId === document.documentId ? input.selected.ids : []}
              onShowObjects={(ids) => input.showTakeoffObjects(document, ids)}
              onOpenCondition={(typeId) => input.openConditionDialog({ mode: 'edit', typeId })}
              onMessage={(message) => toast.error(message)}
              {...(activeId === document.documentId && {
                allowances: input.summaryAllowances,
              })}
              {...(activeId === document.documentId && activePresentationId
                ? {
                    hiddenNote: conditionsHiddenText(
                      hiddenConditions(input.hideIsolateOf(activePresentationId)).length,
                    ),
                  }
                : {})}
            />
          </div>
        </PdfTileShell>
      )
    },
  },
  // A document's pages: every other tab.
  {
    id: 'pages',
    view: true,
    applies: () => true,
    render: (tile, input) =>
      input.withProjectSheets(
        tile.documentId,
        input.withPictures(<PdfPane {...pdfPaneProps(tile, input)} />),
      ),
  },
]

/** The first entry whose `applies` holds for `presentation`. */
export function selectPdfTileEntry(
  entries: readonly PdfTileEntry[],
  presentation: PdfPresentation,
): PdfTileEntry | undefined {
  return entries.find((entry) => entry.applies(presentation))
}

/**
 * A tile's content (the root's `renderPresentation`): nothing without its presentation or the
 * session; the first entry that applies; for a document entry, the followed or the tab's own
 * document's view, or its loading or error message while there is none.
 */
export function renderPdfTile(
  identity: WorkspaceSurfaceIdentity,
  input: PdfTileInput,
  entries: readonly PdfTileEntry[] = pdfTileEntries,
): ReactNode {
  const presentation = input.pageStore.getPresentation(identity.presentationId)
  const { session } = input
  if (!presentation || !session) return null
  const entry = selectPdfTileEntry(entries, presentation)
  if (!entry) return null
  if (!entry.view) return entry.render(presentation, input)
  const documentId = isFollowerPresentation(presentation)
    ? input.followedDocumentId
    : pagesDocumentId(presentation)
  if (!documentId) return null
  // The document's store (SH7): its view is what the presentation shows (the document itself
  // for a single PDF).
  const view = input.sheetStores.viewOf(documentId)
  if (!view)
    return input.failed[documentId] ? (
      <WorkspaceSurfaceMessage kind="error">{input.failed[documentId]}</WorkspaceSurfaceMessage>
    ) : (
      <WorkspaceSurfaceMessage kind="loading">Opening PDF…</WorkspaceSurfaceMessage>
    )
  const isActive = identity.presentationId === input.activePresentationId
  return entry.render({ presentation, view, documentId, isActive, session }, input)
}
