/**
 * The PDF action state of a render: `pdf-app.tsx`'s `actionState` literal as it was, from that
 * render's values (`PdfActionStateDeps`). The menus, the toolbar, the ribbon, the keys and the
 * selection bar read it.
 */
import { hasTakeoff3dViewer } from '../../../../../shell/takeoff-3d'
import { copyImageReason } from '../../../../clipboard/copy-image'
import { systemClipboardReadable } from '../../../../clipboard/system-clipboard'
import {
  countJoinRefusal,
  countMoveRefusal,
  countSplitByMarkRefusal,
  countSplitRefusal,
} from '../../../../commands/count-split'
import { valueOnlyLabelReason } from '../../../../commands/label'
import { canPasteMarkups } from '../../../../edit'
import { formClipboardHasFields } from '../../../../forms/authoring/form-clipboard'
import { countResetValuesReason } from '../../../../interaction/count-items'
import { markupTypeFieldStates } from '../../../../markup-types/fields'
import { pdfSketchPointsReasons } from '../../../../measure/sketch/sketch-points'
import { hasPdfFormValues } from '../../../../model/form'
import { ZONES_LAYER_ID } from '../../../../model/zone'
import { projectArchivesAvailable } from '../../../../project/mode-ui'
import { snapshotColorsReason } from '../../../../snapshot-colors/commands'
import { zoneChoiceFields } from '../../../../takeoff/zones'
import { SHOW_HIDDEN_NO_SELECTION } from '../../../../view/hide-isolate-reveal'
import { followerPresentationId, markupsListPresentationId } from '../../../../workspace/contracts'
import type { PdfActionState } from '../../../actions'
import type { PdfActionStateDeps } from './action-deps'

export function pdfActionStateOf(deps: PdfActionStateDeps): PdfActionState {
  const {
    onOpenDesign,
    onSwitchToDesign,
    session,
    documentFiles,
    gettingStarted,
    workspace,
    frame,
    checklistSectionOpen,
    toolChestShown,
    navigatorOnPage,
    pageRailOn,
    sheetBarOn,
    rulersOn,
    guideLinePrefs,
    selectionOptions,
    selectMultiple,
    showChanges,
    headerFootersHidden,
    valuesHiddenIn,
    linksShownIn,
    notePopupsHiddenIn,
    commentsOpenIn,
    linkPreviewsOn,
    crosshairsOn,
    colorByOf,
    patternByOf,
    edgeTagsShownIn,
    revealOf,
    activeId,
    activeBoardId,
    documentFile,
    recentDocuments,
    activePresentationId,
    activePresentation,
    boardShown,
    pdfSearchActive,
    navigatorSectionOpen,
    selected,
    modifyState,
    modifyStatus,
    activeStore,
    activeDocument,
    canMoveToOrganization,
    takeoffTile,
    templateBooks,
    currentPageId,
    hiddenDrawing,
    activeFormFields,
    sketchRuns,
    sketchTool,
    sketchFolds,
    sketchArrows,
    menuSketch,
    toolSteps,
    sessionHistory,
    sketchSteps,
    runningVariant,
    textSelectionChars,
    shownTool,
    selectedMarkups,
    dimensionReasons,
    guideLinesOffered,
    selectedGuides,
    editSketchReason,
    createSimilarReason,
    continueCountReason,
    turnAllReason,
    simplifyReason,
    lineCommandReasons,
    combineReasons,
    editTextReason,
    fitBoxToTextReason,
    addNoteReason,
    removeNoteReason,
    addLeaderReason,
    deleteLeaderReason,
    nodeReasons,
    resetToTypeReason,
    selectionLocked,
    resetLabelPositionReason,
    arrangeReasons,
    alignReasons,
    convertTargetList,
    duplicateTargetList,
    convertReason,
    painter,
    formRuns,
    formState,
    formTabOrderShown,
    editFormReason,
    contextFormWidget,
    editGroupState,
    groupReason,
    ungroupReason,
    editGroupReason,
    recentImages,
    imageReasons,
    hideIsolateState,
    revealedSelection,
    takenOffWithObjects,
    hideTakenOffOn,
    selectedCountPoints,
    pages,
    pageIndex,
    fileReasons,
    fileHidden,
    viewSync,
    activeProjectStore,
    links,
    appSet,
    goToSheet,
    boards,
    canShowLeft,
    leftOpen,
    canShowRight,
    rightOpen,
    visualSearch,
    drawingIndexOpen,
    showDrawingIndex,
    showModelOnSheet,
    guideOpen,
    liveOverlayState,
    pdfAppearance,
    overlayLegendOn,
    levels,
    liveOverlayPane,
    revisionOverlay,
    changeStepReason,
    selectedLinkReason,
    shownBarSwitches,
    shownBarModes,
    notePopupState,
    hasPreviousVersion,
    CAMERA_OFFERED,
  } = deps
  return {
    // The active tab's store view (a project's sheets tab has no session document).
    hasDocument: !!activeDocument,
    ...(activeStore ? { capabilities: activeStore.capabilities } : {}),
    boardActive: !!activeBoardId,
    // A run holding a point takes Undo, and Redo while it holds a removed one (B2, B3).
    // A sketch session takes both for itself: the document is not undone under it.
    canUndo: sessionHistory
      ? sketchSteps.back || toolSteps.back
      : toolSteps.back || (activeBoardId ? boards.history.canUndo : !!activeStore?.canUndo),
    canRedo: sessionHistory
      ? sketchSteps.forward
      : toolSteps.forward || (activeBoardId ? boards.history.canRedo : !!activeStore?.canRedo),
    pageIndex,
    pageCount: pages.length,
    leftOpen,
    rightOpen,
    canShowLeft,
    canShowRight,
    preset: workspace?.preset ?? null,
    pageMode: activePresentation?.pageMode ?? null,
    coverPage: activePresentation?.coverPage ?? false,
    pdfAppearance,
    showOriginalColors:
      activePresentation && !boardShown && activeDocument
        ? !!activePresentation.showOriginalColors
        : null,
    canOpenLibrary: !!onOpenDesign,
    canMoveToOrganization,
    canSwitchToDesign: !!onSwitchToDesign,
    gettingStarted,
    userFiles: !!documentFile,
    recentDocuments: recentDocuments.map((recent) => recent.name),
    ...(templateBooks ? { takeoffTemplateBooks: templateBooks.map((book) => book.bookName) } : {}),
    fileReasons,
    fileHidden,
    // Project sheets: export, Add to project, archives.
    projectSheets: {
      tab: !!activeProjectStore,
      // A PDF of its own is added (never a tab with no file, a project's sheets).
      addable: !activeBoardId && !!activeStore?.tab.ownFile,
      archives: projectArchivesAvailable(documentFiles),
    },
    // A board tab: the board's own tool (its markup tools run on the board, `boardKeyRoute`).
    tool: boards.activeTool ?? shownTool,
    textSelection: textSelectionChars > 0,
    searchMode: pdfSearchActive,
    textVariant: runningVariant,
    modifying: modifyStatus?.title ?? null,
    splitModes: modifyState.session?.tool === 'split' || modifyState.session?.tool === 'knife',
    barSwitches: shownBarSwitches,
    barModes: shownBarModes,
    sketchSession: sketchRuns,
    sketchTool,
    sketchFolds,
    sketchArrows,
    ...(menuSketch ? { sketchPoints: pdfSketchPointsReasons(menuSketch) } : {}),
    selectionCount: selected.ids.length,
    canPaste: canPasteMarkups() || systemClipboardReadable(),
    editSketchReason,
    simplifyReason,
    editTextReason,
    fitBoxToTextReason,
    addNoteReason,
    removeNoteReason,
    addLeaderReason,
    deleteLeaderReason,
    nodeReasons,
    resetToTypeReason,
    valueOnlyLabelReason: valueOnlyLabelReason(selectedMarkups),
    resetLabelPositionReason,
    makeMarkupTypeReason: !activeDocument
      ? 'Open a PDF first.'
      : !markupTypeFieldStates(activeDocument, selectedMarkups)
        ? 'Select markups of one kind.'
        : selectionLocked
          ? 'A locked markup cannot be changed. Unlock it first.'
          : null,
    createSimilarReason,
    continueCountReason,
    ...(dimensionReasons ? { dimensionStringReasons: dimensionReasons } : {}),
    turnAllReason,
    resetItemValuesReason: countResetValuesReason(selectedMarkups, selectedCountPoints),
    splitCountItemsReason: countSplitRefusal(selectedMarkups, selectedCountPoints),
    moveCountItemsReason: activeDocument
      ? countMoveRefusal(activeDocument, selectedMarkups, selectedCountPoints)
      : 'Pick items of one count.',
    splitCountByMarkReason: countSplitByMarkRefusal(selectedMarkups),
    joinCountsReason: activeDocument
      ? countJoinRefusal(activeDocument, selected.ids)
      : 'Select two or more counts.',
    findSimilarReason: visualSearch.findSimilarReason(selectedMarkups),
    lineCommandReasons,
    combineReasons,
    formatPainter: painter.active,
    markupsListOpen: !!workspace && markupsListPresentationId(workspace) !== null,
    checklistOpen: leftOpen && checklistSectionOpen,
    navigatorOnPage,
    navigatorInSidebar: leftOpen && navigatorSectionOpen,
    pageRail: pageRailOn,
    sheetBar: sheetBarOn,
    rulers: rulersOn,
    ...(guideLinesOffered
      ? {
          guideLines: {
            show: guideLinePrefs.show,
            selected: selectedGuides.length,
            unlocked: selectedGuides.filter((line) => !line.locked).length,
          },
        }
      : {}),
    ...(selectMultiple ? { selectMultiple: true } : {}),
    ...(selectionOptions.excludedGroups.length
      ? { excludedPickGroups: selectionOptions.excludedGroups }
      : {}),
    showScaleRegions: frame.showScaleRegions,
    showHeaderFooters: !(activePresentation && headerFootersHidden.has(activePresentation.id)),
    showZones: !!activeDocument?.layers.some(
      (layer) => layer.id === ZONES_LAYER_ID && layer.visible,
    ),
    hideMeasurementValues: !!activePresentationId && valuesHiddenIn.has(activePresentationId),
    showLinks: !!activePresentationId && linksShownIn.has(activePresentationId),
    showNotePopups: !(activeId && notePopupsHiddenIn.has(activeId)),
    commentsOpen: !!activeId && commentsOpenIn.has(activeId),
    ...(notePopupState ? { notePopups: notePopupState } : {}),
    linkPreviews: linkPreviewsOn,
    crosshairs: crosshairsOn,
    viewSync: viewSync.actionState,
    // A project's sheets tab only.
    ...(activeStore?.capabilities.sheets && { showChanges }),
    changeStepReason,
    showEdgeTags: !!activePresentationId && edgeTagsShownIn.has(activePresentationId),
    colorBy: colorByOf(activePresentationId, activeDocument),
    patternBy: patternByOf(activePresentationId, activeDocument),
    categorySets: activeDocument
      ? zoneChoiceFields(activeDocument).map((set) => ({
          id: set.id,
          name: set.name,
        }))
      : [],
    hasFormFields: !!activeFormFields?.hasFields,
    highlightFormFields: frame.highlightFormFields,
    hasFormValues: hasPdfFormValues(activeDocument?.records.formValues),
    importing: !!activeId && !!session?.isImporting(activeId),
    form: {
      session: formRuns,
      tool: formState?.tool ?? null,
      tabOrder: formRuns && formTabOrderShown,
      preview: !!formState?.preview,
      reason: editFormReason,
      detect: formRuns,
      selectionCount: formRuns ? (formState?.selection.length ?? 0) : 0,
      canPaste: formClipboardHasFields(),
      contextField: !!contextFormWidget && contextFormWidget.documentId === activeId,
    },
    groupReason,
    ungroupReason,
    editGroupReason,
    editingGroup: !!editGroupState,
    lockedCount:
      selectedMarkups.filter((markup) => markup.locked).length +
      selectedGuides.filter((line) => line.locked).length,
    arrangeReasons,
    ...(alignReasons ? { alignReasons } : {}),
    imageReasons,
    copyImageReason: copyImageReason(selectedMarkups),
    snapshotColorsReason: snapshotColorsReason(selectedMarkups),
    hasImages: recentImages.length > 0,
    camera: CAMERA_OFFERED,
    convertTargets: convertTargetList,
    duplicateTargets: duplicateTargetList,
    convertReason,
    toolChestOpen: frame.toolChestOpen && toolChestShown,
    summaryOpen: !!workspace && followerPresentationId(workspace, 'takeoff-summary') !== null,
    drawingIndexOpen,
    costOpen: !!workspace && followerPresentationId(workspace, 'estimate-cost') !== null,
    agentActivityOpen: !!workspace && followerPresentationId(workspace, 'agent-activity') !== null,
    guideOpen,
    ...((hasTakeoff3dViewer() ||
      (!!workspace && followerPresentationId(workspace, 'takeoff-3d') !== null)) && {
      takeoff3dOpen: !!workspace && followerPresentationId(workspace, 'takeoff-3d') !== null,
    }),
    ...(takeoffTile.action && { takeoffTileOpen: takeoffTile.action.isOpen }),
    // View › Changes: offered on a project's sheets tab, or to close the open tile.
    ...((activeStore?.capabilities.sheets ||
      (!!workspace && followerPresentationId(workspace, 'project-changes') !== null)) && {
      projectChangesOpen:
        !!workspace && followerPresentationId(workspace, 'project-changes') !== null,
    }),
    showDrawingIndex,
    showModelOnSheet,
    liveOverlay: liveOverlayState.state,
    // pdf-overlay-colors.md `OC-1`, `OC-4`: the colors in force and Show legend.
    revisionOverlayOn: !!revisionOverlay.pane,
    overlayColors: (revisionOverlay.pane ?? liveOverlayPane)?.colors,
    overlayLegend: overlayLegendOn,
    linkBack: links.canGoBack,
    levelDownReason: levels.stepReason('down'),
    levelUpReason: levels.stepReason('up'),
    goToSheetReason: goToSheet.reason,
    editLinkReason: selectedLinkReason,
    followLinkReason:
      selectedMarkups.length === 1 && selectedMarkups[0].kind === 'link'
        ? null
        : 'Select one link first',
    hasCompareResults: !!activeDocument?.records.markups.some((markup) => markup.compare),
    previousVersion: hasPreviousVersion(currentPageId),
    set: appSet.actionState,
    documentSet: appSet.documentActionState,
    hideIsolate: hideIsolateState,
    revealHidden: activeDocument
      ? {
          on: !!activePresentationId && revealOf(activePresentationId),
          showReason:
            revealedSelection().length || hiddenDrawing.revealed ? null : SHOW_HIDDEN_NO_SELECTION,
        }
      : undefined,
    hideTakenOff: activeDocument
      ? {
          on: hideTakenOffOn,
          reason: takenOffWithObjects.length ? null : 'No takeoff yet',
        }
      : undefined,
  }
}
