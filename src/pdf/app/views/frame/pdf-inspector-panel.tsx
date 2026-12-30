/**
 * The PDF app's `right` slot of `AppFrame`: the Inspector, following the active page, with the
 * pipette's origin set to the Inspector.
 *
 * The values other features publish are read from the runtime's results board; the root renders
 * this after every hook, so every slot is published.
 */
import type { Dispatch, SetStateAction } from 'react'
import type { PdfBox } from '../../../../integrations/pdf/page-geometry'
import type { PdfFormField, PdfFormWidget } from '../../../../integrations/pdf/form-fields'
import { ChecklistItemInspector } from '../../../checklist/checklist-inspector'
import type { PdfChecklistModel } from '../../../checklist/use-checklist'
import { NOTE_POPUP_OPEN_COMMIT } from '../../../commands/note-popups'
import type { EditFormState } from '../../../forms/authoring/edit-form-tool'
import type { PdfDocumentForm } from '../../../forms/document-form'
import type { PdfFormFieldIndex } from '../../../forms/field-cache'
import { PDF_FORM_ENCRYPTED_NOTICE } from '../../../forms/form-notices'
import { pdfCommandRefusal } from '../../../inspector'
import { PdfPipetteOriginContext } from '../../../inspector/fields'
import type { PdfFormWidgetInspectorPort } from '../../../inspector/form-widget-inspector'
import type { PdfRunCommand } from '../../../inspector/run-command'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../interaction/selection'
import type { EditSketchDraft } from '../../../measure/sketch/edit-sketch-draft'
import type { PdfSketchEdgeStates } from '../../../measure/sketch/sketch-edges'
import type { PdfDocument } from '../../../model/document'
import type { PdfEdgeRef } from '../../../model/edge-tags'
import type { OpenPdfState, PdfSession } from '../../../session/pdf-session'
import type { PdfToolHost } from '../../../tools/host/use-pdf-tool-host'
import type { PdfTextEditRequest } from '../../../tools/text/shared'
import { VOLUME_SPLIT_SOURCE_READ_ONLY } from '../../../volume-split/host'
import type { PdfPageStore } from '../../../workspace/page-store'
import type { PdfWorkspaceOperations } from '../../../workspace/use-pdf-workspace'
import type { FormSessionWiring } from '../../form-session-wiring'
import { PageCurrent } from '../../page-current'
import { PdfInspector } from '../../pdf-inspector'
import { tabSheetSource } from '../../project-sheet-source'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import { tabSheetHistory } from '../../sheet-history'
import { PdfSketchEdgeSection } from '../../sketch-edge-section'
import { PdfFieldChipActionsContext } from '../../status-fields'

/** The root's values no board slot holds (its own names). */
export interface PdfInspectorPanelInput {
  session: PdfSession | null
  operations: PdfWorkspaceOperations
  pageStore: PdfPageStore
  narrow: boolean
  setVersionView: Dispatch<
    SetStateAction<{ documentId: string; pageId: string; frameBox?: PdfBox } | null>
  >
  textEditing: {
    presentationId: string
    markupId: string
    request: PdfTextEditRequest
    fresh?: readonly string[]
  } | null
  openCategoriesAt: (
    setId: string,
    onValueChanged?: (setId: string, from: string, to: string | null) => void,
  ) => void
  active: OpenPdfState | undefined
  selection: PdfSelectionStore | null
  selected: PdfSelectionContent
  hiddenLayerIds: ReadonlySet<string>
  activeFormFields: PdfFormFieldIndex | null
  focusedFormField: { field: PdfFormField; widget: PdfFormWidget } | null
  runCommand: PdfRunCommand
  checklist: PdfChecklistModel | null
  comparePreviousVersion: (documentId: string, pageId: string) => void
  toolHost: PdfToolHost
  sketchDraft: EditSketchDraft<PdfDocument> | null
  sketchInspected: readonly string[] | null
  sketchEdges: PdfSketchEdgeStates | null
  formRuns: boolean
  formState: EditFormState | null
  formSessionForm: () => PdfDocumentForm | null
  formWiring: FormSessionWiring
  formInspectorSlots: (
    form: PdfDocumentForm,
  ) => Pick<
    PdfFormWidgetInspectorPort,
    'pages' | 'valueFrom' | 'formatSample' | 'chooseButtonImage'
  >
  selectedHoles: readonly number[] | null
  selectedEdges: readonly PdfEdgeRef[] | null
}

export function PdfInspectorPanel({ input }: { input: PdfInspectorPanelInput }) {
  const {
    session,
    operations,
    pageStore,
    narrow,
    setVersionView,
    textEditing,
    openCategoriesAt,
    active,
    selection,
    selected,
    hiddenLayerIds,
    activeFormFields,
    focusedFormField,
    runCommand,
    checklist,
    comparePreviousVersion,
    toolHost,
    sketchDraft,
    sketchInspected,
    sketchEdges,
    formRuns,
    formState,
    formSessionForm,
    formWiring,
    formInspectorSlots,
    selectedHoles,
    selectedEdges,
  } = input
  const results = pdfResultsOf(usePdfAppRuntime())
  const { activeId, activePresentationId } = results.read('activeTab')
  const { viewOnly, activeStore, activeDocument } = results.read('activeTabStatus')
  const { frame, updateFrame } = results.read('framePreferences')
  const { sheetStores } = results.read('sheetStoresCore')
  const { commentsOpenIn, setCommentsOpen } = results.read('tabViewMaps')
  const { startAddLeader } = results.read('countItemCommands')
  const { fieldChipActions, openTypeById } = results.read('selectionEditingSimilarAndTypes')
  const { openSnapshotColors, imageByteLength, runImageCommand } = results.read(
    'selectionEditingGroupsImages',
  )
  const { activeHideIsolateView } = results.read('hideIsolate')
  const { chooseScale } = results.read('scaleCommands')
  const { selectedCountPoints } = results.read('countItemPicks')
  const { links } = results.read('appLinks')
  const { appSet, boards, workbookShown, rightOpen, setRightOpen, workbookInspector } =
    results.read('projectSet')
  const { goToComment } = results.read('navigation')
  return (
    <PdfPipetteOriginContext.Provider value="inspector">
      <PageCurrent store={pageStore} presentationId={activePresentationId}>
        {(pageId) => (
          <PdfInspector
            open={rightOpen}
            onOpenChange={setRightOpen}
            width={frame.rightWidth}
            onWidthChange={(width) => updateFrame({ rightWidth: width })}
            narrow={narrow}
            document={sketchDraft?.document ?? activeDocument}
            availability={active?.file ?? null}
            facts={activeStore?.about?.() ?? null}
            // The store's tab: a project's sheets show their Page and View sections too, and their
            // name renames the project.
            presentation={
              activeStore && activePresentationId
                ? (pageStore.getPresentation(activePresentationId) ?? null)
                : null
            }
            units={frame.units}
            onRename={activeStore?.tab.rename ?? null}
            markupIds={sketchInspected ?? selected.ids}
            sketchSession={
              sketchDraft
                ? {
                    invalid: sketchDraft.invalid,
                    edges: sketchEdges && (
                      <PdfFieldChipActionsContext.Provider value={fieldChipActions}>
                        <PdfSketchEdgeSection edges={sketchEdges} send={toolHost.send} />
                      </PdfFieldChipActionsContext.Provider>
                    ),
                  }
                : null
            }
            editingTextMarkupId={textEditing?.markupId ?? null}
            run={runCommand}
            // The Note section's Open switch: saved, no undo step.
            runWithoutUndo={(mutate) =>
              activeId
                ? pdfCommandRefusal(sheetStores.run(activeId, mutate, NOTE_POPUP_OPEN_COMMIT))
                : null
            }
            onCalibrate={(pageId) => chooseScale(pageId)}
            onEditType={openTypeById}
            onEditLink={(markupId) => activeId && links.editLink(activeId, markupId)}
            onAddLeader={startAddLeader}
            onEditCategories={(setId) => openCategoriesAt(setId)}
            image={{
              onCommand: (command) => void runImageCommand(command),
              byteLength: imageByteLength,
            }}
            onSnapshotColors={openSnapshotColors}
            onOpenVersion={(pageId) => activeId && setVersionView({ documentId: activeId, pageId })}
            onComparePreviousVersion={(pageId) =>
              activeId && comparePreviousVersion(activeId, pageId)
            }
            sheetHistory={tabSheetHistory(sheetStores, activeId, pageId)}
            sheetSource={tabSheetSource(sheetStores, activeId, pageId)}
            selectedCountPoints={selectedCountPoints}
            setPhase={appSet.phaseOf(activeId)}
            splitFrom={appSet.splitFromOf(activeId)}
            onOpenSource={(sourceId) => {
              // The source is read only: its files are where work goes (VS6).
              session?.setViewOnly(sourceId, VOLUME_SPLIT_SOURCE_READ_ONLY)
              operations.openDocument(sourceId)
            }}
            board={workbookShown ? workbookInspector : (boards.inspector?.(frame.units) ?? null)}
            comments={
              activeId && !sketchDraft
                ? {
                    open: commentsOpenIn.has(activeId),
                    onOpenChange: (open) => setCommentsOpen(activeId, open),
                    onGoTo: goToComment,
                    isHidden: (markup) =>
                      hiddenLayerIds.has(markup.layerId) ||
                      activeHideIsolateView.hiddenIds.has(markup.id),
                  }
                : null
            }
            selectedHoles={selectedHoles}
            selectedEdges={selectedEdges}
            readOnly={!!viewOnly || !!sketchDraft}
            formWidgets={
              formRuns && formState?.selection.length && !formState.preview
                ? (() => {
                    const form = formSessionForm()
                    return form
                      ? {
                          form,
                          widgetIds: formState.selection,
                          run: formWiring.run,
                          rename: formWiring.rename,
                          readOnly: !!viewOnly,
                          ...formInspectorSlots(form),
                        }
                      : null
                  })()
                : null
            }
            checklistItem={(() => {
              const row = checklist?.view.rows.find(
                (candidate) => candidate.item.id === checklist.selectedId,
              )
              return checklist && row
                ? {
                    title: row.title,
                    content: (
                      <ChecklistItemInspector
                        checklist={checklist}
                        row={row}
                        onSelectMarkups={(ids) => selection?.select(ids)}
                      />
                    ),
                  }
                : null
            })()}
            formField={
              focusedFormField
                ? {
                    field: focusedFormField.field,
                    readOnly: !!activeFormFields?.form.encrypted,
                    ...(activeFormFields?.form.encrypted
                      ? { readOnlyReason: PDF_FORM_ENCRYPTED_NOTICE }
                      : {}),
                  }
                : null
            }
          />
        )}
      </PageCurrent>
    </PdfPipetteOriginContext.Provider>
  )
}
