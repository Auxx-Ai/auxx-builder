/**
 * The PDF app's `left` slot of `AppFrame`: `PdfLeftPanelHost` with the active tab's sections, in
 * order: the board's (a board tab), the pages browser (`renderLeftPanel`), Form fields, Takeoff,
 * Categories, Zones, the checklist and the Tool Chest; Recent and the Navigator below.
 *
 * The section handlers come as one feature API, the `sidebarSections` slot (`sectionHandlers`, the
 * eyes and the locks), and Categories and Zones share one object of their identical props. The
 * values other features publish are read from the runtime's results board; the root renders this
 * after every hook, so every slot is published.
 */
import type { Dispatch, SetStateAction } from 'react'
import { setWorkbookInspection } from '../../../../takeoff/workbook-selection'
import { toast } from '../../../../ui/components/sonner'
import { panelCovers } from '../../../../ui/lib/device-panels'
import { type RecentDocument, WELCOME_RECENT_LIMIT } from '../../../../ui/recent-documents'
import { useLatestHandlers } from '../../pdf-app-support/hooks'
import { BoardNavigatorSection } from '../../../board/sidebar/navigator-section'
import { ChecklistSection } from '../../../checklist/checklist-section'
import type { PdfChecklistModel } from '../../../checklist/use-checklist'
import { type EditFormState, FORM_SELECT_FIELD } from '../../../forms/authoring/edit-form-tool'
import type { PdfDocumentForm } from '../../../forms/document-form'
import type { PdfFormFieldIndex } from '../../../forms/field-cache'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../interaction/selection'
import type { PdfRunCommand } from '../../../inspector/run-command'
import type { PdfDocument } from '../../../model/document'
import { PdfFormFieldsSection } from '../../../panel/form-fields-section'
import { PdfNavigatorSection } from '../../../panel/navigator-section'
import type { PagesBrowserPlace } from '../../../panel/pages-browser/pages-browser-store'
import { PdfRecentSection } from '../../../panel/recent-section'
import { type ConditionDialogRequest, ConditionsPanel } from '../../../takeoff'
import {
  PdfCategoriesSection,
  type PdfCategoriesSectionProps,
} from '../../../takeoff/categories-section'
import type { CategoryFilters } from '../../../takeoff/category-filters'
import type { TakeoffFilters, TakeoffPageScope } from '../../../takeoff/conditions-filters'
import type { ConditionReuseRequest } from '../../../takeoff/reuse-dialogs'
import { PdfZonesSection, type PdfZonesSectionProps } from '../../../takeoff/zones-section'
import type { PdfTemplateStore } from '../../../template/store'
import { PdfToolChestPanel } from '../../../tool-chest'
import type { PdfArmedTool, ToolChestActions } from '../../../tool-chest/actions'
import type { ToolChestStore } from '../../../tool-chest/store'
import type { PdfToolHost } from '../../../tools/host/use-pdf-tool-host'
import { hasTakeoffObjects } from '../../../view/hide-isolate-set'
import type { SheetFold } from '../../../view/page-folds'
import type { PdfPageViewController } from '../../../view/page-view'
import { hasPickLock, setPickLocks } from '../../../view/pick-locks'
import type { VisualSearchWiring } from '../../../visual-search/use-visual-search'
import type { PdfPresentation } from '../../../workspace/contracts'
import type { PdfPageStore } from '../../../workspace/page-store'
import type { PdfWorkspace } from '../../../workspace/state'
import type { PdfWorkspaceOperations } from '../../../workspace/use-pdf-workspace'
import { toolReason } from '../../actions'
import { typed } from '../../app-helpers'
import type { DialogRequestSetter } from '../../dialog-requests'
import { PageCurrent } from '../../page-current'
import { PdfLeftPanelHost } from '../../pdf-left-panel'
import type { PdfPagesSource, RenderLeftPanel } from '../../ports'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import { endPdfSearchMode, stepPdfFind } from '../../search-mode'
import { SheetStoreSurface } from '../../sheet-store-surface'

/** The search field's Find: Enter and ⇧Enter step, Esc ends search mode. */
const PDF_FIND_FIELD = {
  step: (step: 1 | -1) => {
    stepPdfFind(step)
  },
  end: () => {
    endPdfSearchMode()
  },
}

/** The board Navigator's camera while its tab's presentation is not read (never in practice). */
const BOARD_NAVIGATOR_NO_CAMERA = Object.freeze({
  zoom: 1,
  pan: Object.freeze({ x: 0, y: 0 }),
})

/** The props Categories and Zones take alike: the view, the page, Color and Pattern by, locate. */
type SharedSectionKey =
  | 'document'
  | 'sheets'
  | 'cascades'
  | 'pageStore'
  | 'presentationId'
  | 'colorBy'
  | 'onColorBy'
  | 'patternBy'
  | 'onPatternBy'
  | 'sticky'
  | 'onSticky'
  | 'onManage'
  | 'onLocatePage'
  | 'onFlashObjects'
  | 'onLocateEnd'
  | 'locateStepRef'
type SharedSectionProps = Pick<PdfCategoriesSectionProps, SharedSectionKey> &
  Pick<PdfZonesSectionProps, SharedSectionKey>

/** The root's values no board slot holds (its own names). */
export interface PdfLeftPanelInput {
  renderLeftPanel: RenderLeftPanel | undefined
  onOpenDesign: ((designId: string) => void) | undefined
  workspace: PdfWorkspace
  operations: PdfWorkspaceOperations
  pageStore: PdfPageStore
  narrow: boolean
  dark: boolean
  setLibraryOpen: Dispatch<SetStateAction<boolean>>
  query: string
  setQuery: Dispatch<SetStateAction<string>>
  headerFootersHidden: ReadonlySet<string>
  headerFooterAuthor: string
  setConditionReuse: DialogRequestSetter<ConditionReuseRequest | null>
  recentWithActive: readonly RecentDocument[]
  activePresentation: PdfPresentation | null
  boardShown: boolean
  selection: PdfSelectionStore | null
  selected: PdfSelectionContent
  chromeView: PdfDocument | null
  activeController: () => PdfPageViewController | undefined
  openConditionDialog: (request: ConditionDialogRequest) => void
  activeFolds: readonly SheetFold[]
  activeFormFields: PdfFormFieldIndex | null
  activeDocumentForm: PdfDocumentForm | null
  runCommand: PdfRunCommand
  checklist: PdfChecklistModel | null
  noteProjectId: string | null
  toolHost: PdfToolHost
  formRuns: boolean
  formState: EditFormState | null
  editFormReason: string | null
  toolChestStore: ToolChestStore
  templateStore: PdfTemplateStore
  chestAssetBytes: (assetId: string) => Promise<Uint8Array | null>
  chestFormSelection: readonly string[]
  chestPanelActions: ToolChestActions
  armedChestTool: PdfArmedTool | null
  activeConditionId: string | null
  focusRunConditionId: string | null
  takeoffTab: TakeoffFilters
  categoryTab: CategoryFilters
  zoneScope: TakeoffPageScope
  visualSearch: VisualSearchWiring
  pagesBrowserSourceOf: (presentationId: string, place?: PagesBrowserPlace) => PdfPagesSource | null
  activePagesSource: PdfPagesSource | null
}

/** Page mm shown around a text hit on a small screen, where the whole page's text is unreadable. */
const HIT_AROUND_MM = 35
const HIT_MAX_PX_PER_MM = 6

export function PdfLeftPanel({ input }: { input: PdfLeftPanelInput }) {
  const {
    renderLeftPanel,
    onOpenDesign,
    workspace,
    operations,
    pageStore,
    narrow,
    dark,
    setLibraryOpen,
    query,
    setQuery,
    headerFootersHidden,
    headerFooterAuthor,
    setConditionReuse,
    recentWithActive,
    activePresentation,
    boardShown,
    selection,
    selected,
    chromeView,
    activeController,
    openConditionDialog,
    activeFolds,
    activeFormFields,
    activeDocumentForm,
    runCommand,
    checklist,
    noteProjectId,
    toolHost,
    formRuns,
    formState,
    editFormReason,
    toolChestStore,
    templateStore,
    chestAssetBytes,
    chestFormSelection,
    chestPanelActions,
    armedChestTool,
    activeConditionId,
    focusRunConditionId,
    takeoffTab,
    categoryTab,
    zoneScope,
    visualSearch,
    pagesBrowserSourceOf,
    activePagesSource,
  } = input
  const results = pdfResultsOf(usePdfAppRuntime())
  const { activeId, activePresentationId } = results.read('activeTab')
  const { activeStore } = results.read('activeTabStatus')
  const { frame, updateFrame } = results.read('framePreferences')
  const { sidebarSections, takeoffSectionOpen, boardQuery, setBoardQuery, sidebarSearchFocus } =
    results.read('sidebarFlags')
  const { readers, sheetStores, sheetQueryOf } = results.read('sheetStoresCore')
  const { compareResults, removeCompareResults } = results.read('projectCompare')
  const { colorByOf, patternByOf, pickLocksOf, updatePickLocks } = results.read('tabViewMaps')
  const { setHighlights } = results.read('selectionEditingHighlights')
  const { stickyValues } = results.read('selectionEditingSimilarAndTypes')
  const { startFormSession } = results.read('formSession')
  const { activeHideIsolateView, placeIsolatePaneProps } = results.read('hideIsolate')
  const { appSet, boards, leftOpen, workbookTile } = results.read('projectSet')
  const actionState = results.read('pdfActionState')
  const { conditionLocateStep, focusFirstConditionRow, goToListMarkup, goToFormField, locateText } =
    results.read('navigation')
  const {
    sectionHandlers,
    conditionsHidden,
    categoryVisibility,
    zoneVisibility,
    conditionLocks,
    zoneLocks,
    categoryLocks,
  } = results.read('sidebarSections')
  const shared: SharedSectionProps | null =
    chromeView && activePresentation
      ? {
          document: chromeView,
          sheets: sheetQueryOf(chromeView),
          cascades: activeStore!.cascades,
          pageStore,
          presentationId: activePresentation.id,
          colorBy: colorByOf(activePresentation.id, chromeView),
          onColorBy: sectionHandlers.onColorBy,
          patternBy: patternByOf(activePresentation.id, chromeView),
          onPatternBy: sectionHandlers.onPatternBy,
          sticky: stickyValues,
          onSticky: sectionHandlers.onSticky,
          onManage: sectionHandlers.onManageCategories,
          onLocatePage: sectionHandlers.onLocatePage,
          onFlashObjects: sectionHandlers.onFlashObjects,
          onLocateEnd: sectionHandlers.onLocateEnd,
          locateStepRef: conditionLocateStep,
        }
      : null
  // Kept, as the sections' other handlers are (the panel is under `memo`).
  const covering = useLatestHandlers({
    /** A condition to measure with: a panel over the page gives way to it. */
    onActivate: (typeId: string | null) => {
      sectionHandlers.onActivate(typeId)
      if (typeId && panelCovers()) updateFrame({ leftOpen: false })
    },
  })
  const pagesSource =
    (activePresentation && pagesBrowserSourceOf(activePresentation.id, 'section')) ??
    activePagesSource
  return (
    <PdfLeftPanelHost
      open={leftOpen}
      onOpenChange={(open) => updateFrame({ leftOpen: open })}
      width={frame.leftWidth}
      onWidthChange={(width) => updateFrame({ leftWidth: width })}
      narrow={narrow}
      query={boardShown ? boardQuery : query}
      onQueryChange={boardShown ? setBoardQuery : setQuery}
      hasDocument={!!chromeView}
      // A board tab: no PDF section, its own instead (BW1, BW6).
      emptyText={boardShown ? null : undefined}
      board={boardShown}
      searchFocusRequest={sidebarSearchFocus}
      // Find in the field: a PDF tab's search, not a board's.
      {...(boardShown ? {} : { find: PDF_FIND_FIELD })}
      earlierRevisions={!boardShown && !!activeStore?.capabilities.sheets}
      // The edit mode's greyed rows (sidebar customize plan, C8), as the sections below show.
      customizeFacts={{
        document: !!chromeView,
        formFields: !!activeDocumentForm?.hasFields,
        compare: compareResults.length > 0,
        // Takeoff objects on any sheet (the store's query), not the loaded ones'.
        categories:
          !!chromeView &&
          ((chromeView.records.fields ?? []).length > 0 ||
            hasTakeoffObjects(sheetQueryOf(chromeView))),
        checklist: !!checklist,
        toolChest: frame.toolChestOpen,
        reader: (chromeView && activeId && readers[activeId]) || null,
        outline: (chromeView?.records.outline?.length ?? 0) > 0,
        capabilities: activeStore?.capabilities ?? null,
      }}
      top={appSet.panel}
      bottom={
        <>
          <PdfRecentSection
            documents={recentWithActive.slice(0, WELCOME_RECENT_LIMIT)}
            onShowAll={onOpenDesign ? () => setLibraryOpen(true) : undefined}
          />
          {/*
           * The Navigator, last: it follows the active pages tab. A board tab has the board's in
           *             its place.
           */}
          {boardShown && workspace && (
            <BoardNavigatorSection
              presentationId={workspace.activePresentationId}
              camera={
                workspace.presentations[workspace.activePresentationId]?.camera ??
                BOARD_NAVIGATOR_NO_CAMERA
              }
              dark={dark}
              onCamera={operations.updateCamera}
            />
          )}
          {!boardShown && (
            <PdfNavigatorSection
              presentation={chromeView && activePresentation ? activePresentation : null}
              document={chromeView && activePresentation ? chromeView : null}
              contentOf={sheetStores.pageContentOf(
                chromeView && activePresentation ? activeId : null,
              )}
              hideIsolate={activeHideIsolateView}
              folds={activeFolds}
              fadeDrawing={
                chromeView && activePresentation
                  ? placeIsolatePaneProps(activePresentation.id, chromeView).fadeDrawing
                  : null
              }
              showHeaderFooters={
                !(activePresentation && headerFootersHidden.has(activePresentation.id))
              }
              author={headerFooterAuthor}
              onCamera={(presentationId, camera, pageId) =>
                operations.updateView(presentationId, { camera, pageId })
              }
            />
          )}
        </>
      }
      sections={sidebarSections}
    >
      {/* A board tab: the board's sections; the PDF's below need a document. */}
      {boardShown &&
        workspace &&
        boards.renderSidebar(workspace.presentations[workspace.activePresentationId], boardQuery)}
      {chromeView && activePresentation && pagesSource && (
        <SheetStoreSurface stores={sheetStores} documentId={activeId}>
          {() =>
            renderLeftPanel?.({
              ...pagesSource,
              // A panel that covers the page (a phone, a small tablet): choosing one shows it.
              goToPage: (...target) => {
                pagesSource.goToPage(...target)
                if (panelCovers()) updateFrame({ leftOpen: false })
              },
              query,
              sheets: sheetStores.queryOf(activeId) ?? sheetQueryOf(chromeView),
              fitRegion: (pageId, box) => activeController()?.fitBox(pageId, box),
              locateText,
              setLayerVisibility: (groupId, visible) =>
                operations.updatePresentation(activePresentation.id, {
                  layerVisibility: {
                    ...activePresentation.layerVisibility,
                    [groupId]: visible,
                  },
                }),
              setHighlights,
              markupLayerLocks: {
                isLocked: (layerId) =>
                  hasPickLock(pickLocksOf(activePresentation.id), {
                    kind: 'layer',
                    layerId,
                  }),
                setLocked: (layerIds, locked) =>
                  updatePickLocks(activePresentation.id, (locks) =>
                    setPickLocks(
                      locks,
                      layerIds.map((layerId) => ({ kind: 'layer', layerId })),
                      locked,
                    ),
                  ),
              },
              compare: {
                pairs: compareResults,
                remove: removeCompareResults,
              },
              visualSearch: visualSearch.section,
              // The search section reads the store.
              ...(activeStore ? { store: activeStore } : {}),
              onHitChosen: (pageId, { minX, minY, maxX, maxY }) => {
                if (!panelCovers()) return false
                updateFrame({ leftOpen: false })
                const around = {
                  minX: minX - HIT_AROUND_MM,
                  minY: minY - HIT_AROUND_MM,
                  maxX: maxX + HIT_AROUND_MM,
                  maxY: maxY + HIT_AROUND_MM,
                }
                activeController()?.fitBox(pageId, around, { maxPxPerMm: HIT_MAX_PX_PER_MM })
                return true
              },
              // The search's markups: as a Markups List row click.
              goToMarkup: (markupId) => {
                selection?.select([markupId])
                if (activeId) goToListMarkup(activeId, markupId)
                if (panelCovers()) updateFrame({ leftOpen: false })
              },
            })
          }
        </SheetStoreSurface>
      )}
      {chromeView && activeDocumentForm?.hasFields && (
        <PdfFormFieldsSection
          document={chromeView}
          form={activeDocumentForm}
          run={runCommand}
          context={{ fileFields: activeFormFields?.form ?? null }}
          inSession={formRuns}
          selectedWidgetIds={formState?.selection ?? []}
          onSelectWidgets={(widgetIds) =>
            toolHost.send(typed(FORM_SELECT_FIELD, widgetIds.join('\n')))
          }
          {...(editFormReason
            ? {}
            : {
                onRequestEdit: (widgetIds) => startFormSession(null, { selection: widgetIds }),
              })}
          onGoToField={goToFormField}
          onMessage={(message) => message && toast.error(message)}
        />
      )}
      {chromeView && activePresentation && (
        <PageCurrent store={pageStore} presentationId={activePresentationId}>
          {(livePageId) => (
            <ConditionsPanel
              document={chromeView}
              sheets={sheetQueryOf(chromeView)}
              run={sectionHandlers.run}
              cascades={activeStore!.cascades}
              currentPageId={livePageId}
              filters={takeoffTab}
              onFiltersChange={sectionHandlers.onFiltersChange}
              activeConditionId={activeConditionId}
              runConditionId={focusRunConditionId}
              onActivate={covering.onActivate}
              {...(workbookTile
                ? {
                    onInspect: (target: {
                      kind: 'condition' | 'family'
                      id: string
                      name: string
                    }) =>
                      setWorkbookInspection(
                        target.kind === 'family'
                          ? {
                              kind: 'family',
                              projectId: workbookTile.projectId,
                              familyId: target.id,
                              name: target.name,
                            }
                          : {
                              kind: 'condition',
                              projectId: workbookTile.projectId,
                              scopeId: activeId ?? workbookTile.projectId,
                              conditionId: target.id,
                              name: target.name,
                            },
                        true,
                      ),
                  }
                : {})}
              selectedIds={selected.ids}
              onSelectObjects={sectionHandlers.onSelectMarkups}
              hidden={conditionsHidden}
              locks={conditionLocks}
              onLocatePage={sectionHandlers.onLocatePage}
              onFlashObjects={sectionHandlers.onFlashObjects}
              onLocateEnd={sectionHandlers.onLocateEnd}
              locateStepRef={conditionLocateStep}
              focusFirstRowRef={focusFirstConditionRow}
              onOpenDialog={openConditionDialog}
              onReuse={setConditionReuse}
              onApplyTemplate={sectionHandlers.onApplyTemplate}
              templateStore={templateStore}
              onMessage={sectionHandlers.onConditionsMessage}
              {...(noteProjectId ? { onAddNote: sectionHandlers.onAddNote } : {})}
              open={takeoffSectionOpen}
              onToggle={sectionHandlers.onToggleTakeoff}
            />
          )}
        </PageCurrent>
      )}
      {shared &&
        chromeView &&
        ((chromeView.records.fields ?? []).length > 0 ||
          hasTakeoffObjects(sheetQueryOf(chromeView))) && (
          <PdfCategoriesSection
            {...shared}
            filters={categoryTab}
            onFiltersChange={sectionHandlers.onCategoryFiltersChange}
            onSelectMarkups={sectionHandlers.onSelectMarkups}
            onNewSet={sectionHandlers.onNewCategorySet}
            onMessage={sectionHandlers.onCategoriesMessage}
            onHideIsolateCategory={sectionHandlers.onHideIsolateCategory}
            visibility={categoryVisibility}
            locks={categoryLocks}
          />
        )}
      {shared && (
        <PdfZonesSection
          {...shared}
          selectedIds={selected.ids}
          scope={zoneScope}
          onScopeChange={sectionHandlers.onZoneScopeChange}
          onGoToZone={sectionHandlers.onGoToZone}
          onSelectZones={sectionHandlers.onSelectZones}
          onShowOnlySheets={sectionHandlers.onShowOnlySheets}
          onIsolateZone={sectionHandlers.onIsolateZone}
          onDrawZone={sectionHandlers.onDrawZone}
          drawReason={toolReason(actionState)}
          visibility={zoneVisibility}
          locks={zoneLocks}
        />
      )}
      {chromeView && checklist && (
        <ChecklistSection
          checklist={checklist}
          selectedMarkupIds={selected.ids}
          onSelectMarkups={(ids) => selection?.select(ids)}
          onOpenGuide={() => operations.openGuide()}
        />
      )}
      {chromeView && frame.toolChestOpen && (
        <PdfToolChestPanel
          actions={chestPanelActions}
          store={toolChestStore}
          canAddSelection={selected.ids.length > 0 || chestFormSelection.length > 0}
          armed={armedChestTool}
          assetBytes={chestAssetBytes}
        />
      )}
    </PdfLeftPanelHost>
  )
}
