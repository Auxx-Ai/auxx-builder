/**
 * The PDF app's `notices` slot of `AppFrame`: the agent changes banner, the confirmation dialog,
 * then the takeoff, template, library, set, Go to sheet, Inspect and board dialogs, in that order.
 * The values other features publish are read from the runtime's results board; the root renders
 * this after every hook, so every slot is published.
 */
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import type { FileHost, LibraryStore } from '../../../../platform/platform'
import { isTouchPointer } from '../../../../ui/lib/pointer-kind'
import { noteOpenedFromSet } from '../../../../shell/document-set'
import type { AgentChangesSource } from '../../../../shell/agent-changes'
import { AgentChangesBanner } from '../../../../shell/ui/agent-changes-banner'
import { toast } from '../../../../ui/components/sonner'
import type { useConfirm } from '../../../../ui/hooks/use-confirm'
import { countConditionsBeside } from '../../../commands/count-split'
import type { PdfCountPointTarget } from '../../../commands/count-points'
import type { DrawingIndexControls } from '../../../drawing-index/use-drawing-index'
import { pdfCommandRefusal } from '../../../inspector'
import type { PdfRunCommand } from '../../../inspector/run-command'
import { AddPinnedNoteDialog, type PinnedNoteRequest } from '../../../project/add-note-dialog'
import { TAKEOFF_IMPORT_ACCEPT } from '../../../session/file-commands'
import type { PdfSession } from '../../../session/pdf-session'
import {
  type ConditionDialogRequest,
  type ConditionImportSources,
  ConditionDialog,
  ConditionReuseDialogs,
} from '../../../takeoff'
import { PdfCountConditionDialog } from '../../../takeoff/count-condition-dialog'
import type { ConditionReuseRequest } from '../../../takeoff/reuse-dialogs'
import { ApplyTemplateDialog, type ApplyTemplateRequest } from '../../../template/apply-dialog'
import {
  SaveTemplateDialog,
  type TemplateSaveRequest,
} from '../../../template/save-template-dialog'
import type { PdfTemplateStore } from '../../../template/store'
import type { ToolChestStore } from '../../../tool-chest/store'
import { InspectActionDialog } from '../../../tools/inspect/inspect-action-dialog'
import { inspectionFindingChange } from '../../../tools/inspect/inspect-actions'
import type { PdfTypesDialogRequest } from '../../../types-dialog/types-dialog-model'
import type { PdfWorkspaceOperations } from '../../../workspace/use-pdf-workspace'
import { realLengthOf } from '../../app-helpers'
import type { DialogRequestSetter } from '../../dialog-requests'
import { PdfLibraryDialog } from '../../pdf-library-dialog'
import { startConditionTool } from '../../runtime/features/index-takeoff/takeoff-tabs'
import type { useInspect } from '../../runtime/features/index-takeoff/use-inspect'
import { toolCommandsOf } from '../../runtime/features/tools-sessions/tools-sessions'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import { TakeoffImportDialog, type TakeoffImportRequest } from '../../takeoff-import-dialog'
import { WorkbookRequests } from '../../workbook-requests'

type Inspect = ReturnType<typeof useInspect>

/** The root's values no board slot holds (its own names). */
export interface PdfNoticesInput {
  session: PdfSession | null
  version: number
  library: LibraryStore
  files: FileHost
  onOpenDesign: ((designId: string) => void) | undefined
  onNewDesign: (() => void) | undefined
  onOpenEstimatorDocument:
    | ((kind: 'estimate' | 'cost-book' | 'guide', id?: string | undefined) => void)
    | undefined
  operations: PdfWorkspaceOperations
  ConfirmDialog: ReturnType<typeof useConfirm>[1]
  libraryOpen: boolean
  setLibraryOpen: Dispatch<SetStateAction<boolean>>
  setTypesDialog: DialogRequestSetter<PdfTypesDialogRequest | null>
  openCategoriesAt: (
    setId: string,
    onValueChanged?: (setId: string, from: string, to: string | null) => void,
  ) => void
  conditionDialog: ConditionDialogRequest | null
  setConditionDialog: DialogRequestSetter<ConditionDialogRequest | null>
  countMoveRequest: PdfCountPointTarget | null
  setCountMoveRequest: DialogRequestSetter<PdfCountPointTarget | null>
  pinnedNote: PinnedNoteRequest | null
  setPinnedNote: DialogRequestSetter<PinnedNoteRequest | null>
  conditionReuse: ConditionReuseRequest | null
  setConditionReuse: DialogRequestSetter<ConditionReuseRequest | null>
  templateSave: TemplateSaveRequest | null
  setTemplateSave: DialogRequestSetter<TemplateSaveRequest | null>
  applyTemplate: ApplyTemplateRequest | null
  setApplyTemplate: DialogRequestSetter<ApplyTemplateRequest | null>
  takeoffImport: TakeoffImportRequest | null
  setTakeoffImport: DialogRequestSetter<TakeoffImportRequest | null>
  lastTakeoffImport: RefObject<TakeoffImportRequest | null>
  pendingTakeoffReveal: RefObject<{ documentId: string; ids: readonly string[] } | null>
  setTakeoffRevealTick: Dispatch<SetStateAction<number>>
  conditionSources: ConditionImportSources | null
  agentChangesSource: AgentChangesSource | null
  shownProjectId: string | null
  openConditionDialog: (request: ConditionDialogRequest) => void
  runningCommandSwitchDialog: ReactNode
  runCommand: PdfRunCommand
  toolChestStore: ToolChestStore
  templateStore: PdfTemplateStore
  indexControls: DrawingIndexControls
  inspections: Inspect['inspections']
  inspectAction: Inspect['inspectAction']
  setInspectAction: Inspect['setInspectAction']
}

export function PdfNotices({ input }: { input: PdfNoticesInput }) {
  const {
    session,
    version,
    library,
    files,
    onOpenDesign,
    onNewDesign,
    onOpenEstimatorDocument,
    operations,
    ConfirmDialog,
    libraryOpen,
    setLibraryOpen,
    setTypesDialog,
    openCategoriesAt,
    conditionDialog,
    setConditionDialog,
    countMoveRequest,
    setCountMoveRequest,
    pinnedNote,
    setPinnedNote,
    conditionReuse,
    setConditionReuse,
    templateSave,
    setTemplateSave,
    applyTemplate,
    setApplyTemplate,
    takeoffImport,
    setTakeoffImport,
    lastTakeoffImport,
    pendingTakeoffReveal,
    setTakeoffRevealTick,
    conditionSources,
    agentChangesSource,
    shownProjectId,
    openConditionDialog,
    runningCommandSwitchDialog,
    runCommand,
    toolChestStore,
    templateStore,
    indexControls,
    inspections,
    inspectAction,
    setInspectAction,
  } = input
  const runtime = usePdfAppRuntime()
  const results = pdfResultsOf(runtime)
  const { activeId } = results.read('activeTab')
  const { activeStore, activeDocument, showLibraryDocument } = results.read('activeTabStatus')
  const { sheetStores } = results.read('sheetStoresCore')
  const { frame } = results.read('framePreferences')
  const { host, runFileCommand } = results.read('tabLifecycle')
  const { moveCountItemsTo } = results.read('countItemCommands')
  const { appSet, goToSheet, boards, newBoardFlow } = results.read('projectSet')
  return (
    <>
      <AgentChangesBanner
        source={agentChangesSource}
        onRestored={() => {
          if (activeId) void session?.reload(activeId)
        }}
      />
      {ConfirmDialog()}
      {countMoveRequest && activeDocument && (
        <PdfCountConditionDialog
          items={countMoveRequest.indexes.length}
          options={countConditionsBeside(
            activeDocument,
            activeDocument.records.markups.find(
              (markup) => markup.id === countMoveRequest.markupId,
            ) as { typeId: string },
          ).map((type) => ({ value: type.id, label: type.name }))}
          onPick={moveCountItemsTo}
          onCancel={() => setCountMoveRequest(null)}
        />
      )}
      {runningCommandSwitchDialog}
      {pinnedNote && library && (
        <AddPinnedNoteDialog
          library={library}
          request={pinnedNote}
          onClose={() => setPinnedNote(null)}
          onMessage={(message) => toast.error(message)}
        />
      )}
      {shownProjectId && (
        <WorkbookRequests
          document={activeDocument}
          documentId={activeId}
          run={runCommand}
          runLabelled={(mutate, label) =>
            activeId
              ? pdfCommandRefusal(sheetStores.run(activeId, mutate, { label }))
              : 'Open a PDF first.'
          }
          openDialog={openConditionDialog}
        />
      )}
      {activeDocument && (
        <ConditionDialog
          request={conditionDialog}
          onClose={() => setConditionDialog(null)}
          // With a finger the sidebar is not beside the page to pick the new condition from: it is
          // measured with at once.
          onAdded={(typeId) => {
            if (isTouchPointer() && activeStore)
              startConditionTool(activeStore.viewOf(), typeId, toolCommandsOf(runtime).startTool)
          }}
          onShowAll={(kind) => {
            setConditionDialog(null)
            setTypesDialog({ kind })
          }}
          document={activeDocument}
          run={runCommand}
          onEditCategories={openCategoriesAt}
          realLength={realLengthOf(frame.units)}
        />
      )}
      {session && (
        <TakeoffImportDialog
          request={takeoffImport}
          onClose={() => setTakeoffImport(null)}
          session={session}
          library={library}
          templates={templateStore}
          pickFiles={(accept, multiple) => files.pickFiles(accept, multiple)}
          projectAccept={TAKEOFF_IMPORT_ACCEPT}
          onImported={({ setId, documentIds }) => {
            const first = documentIds[0]
            if (!first) return
            if (setId) {
              noteOpenedFromSet(first, setId)
              appSet.showSet(setId)
            }
            host()?.showDocument(first)
          }}
          onShowMarkups={(documentId, ids) => {
            pendingTakeoffReveal.current = { documentId, ids }
            setTakeoffRevealTick((tick) => tick + 1)
            setTakeoffImport(null)
            host()?.showDocument(documentId)
            toast('Takeoff import', {
              id: 'pdf-takeoff-import-report',
              duration: 20_000,
              action: {
                label: 'Report',
                onClick: () =>
                  lastTakeoffImport.current &&
                  setTakeoffImport({
                    ...lastTakeoffImport.current,
                    resume: true,
                  }),
              },
            })
          }}
        />
      )}
      <ApplyTemplateDialog
        request={applyTemplate}
        onClose={() => setApplyTemplate(null)}
        document={activeDocument}
        capabilities={activeStore?.capabilities ?? null}
        query={activeStore?.query ?? null}
        run={runCommand}
        templates={templateStore}
        toolChest={toolChestStore}
        onDone={(message) => toast.success(message)}
      />
      {conditionSources && (
        <ConditionReuseDialogs
          request={conditionReuse}
          onClose={() => setConditionReuse(null)}
          document={activeDocument}
          run={runCommand}
          templates={templateStore}
          sources={conditionSources}
          onDone={(message) => toast.success(message)}
        />
      )}
      {templateSave && activeDocument && (
        <SaveTemplateDialog
          request={templateSave}
          document={activeDocument}
          templates={templateStore}
          onClose={() => setTemplateSave(null)}
          onDone={(message) => toast.success(message)}
        />
      )}
      {onOpenDesign && (
        <PdfLibraryDialog
          open={libraryOpen}
          onOpenChange={setLibraryOpen}
          session={session}
          version={version}
          activeDocumentId={activeId}
          showDocument={showLibraryDocument}
          closeTabs={(id) => operations.closeDocument(id)}
          showSet={appSet.showSet}
          showBoard={(id) => operations.openBoard(id)}
          onNewBoard={() => {
            setLibraryOpen(false)
            newBoardFlow.open()
          }}
          setChanged={appSet.setChanged}
          addToSet={appSet.addToSet}
          onOpenDesign={onOpenDesign}
          onNewDesign={() => onNewDesign?.()}
          onNewPdf={() => runFileCommand('pdf.file.new')}
          onImport={() => runFileCommand('pdf.file.import')}
          templates={templateStore}
          onSaveTemplate={activeDocument ? setTemplateSave : null}
          onOpenEstimator={onOpenEstimatorDocument}
        />
      )}
      {appSet.dialogs}
      {goToSheet.dialog}
      {inspectAction && (
        <InspectActionDialog
          title={inspectAction.action === 'correct' ? 'Correct reading' : 'Add inspection issue'}
          description={[
            [
              inspectAction.item.label,
              inspections.entries.find((entry) =>
                entry.result?.items.some((item) => item.id === inspectAction.item.id),
              )?.result?.place.sheet,
            ]
              .filter(Boolean)
              .join(' · '),
            inspectAction.action === 'correct'
              ? 'Saved with the project: Inspect shows this value instead of what it read. The drawing is not changed.'
              : 'Saved with the project as a note on this spot of the sheet.',
          ].join('. ')}
          {...(inspectAction.action === 'correct' && inspectAction.item.correction
            ? {
                fieldLabel: inspectAction.item.correction.label,
                defaultValue: String(inspectAction.item.correction.value ?? ''),
              }
            : {})}
          submitLabel={inspectAction.action === 'correct' ? 'Save correction' : 'Add issue'}
          onClose={() => setInspectAction(null)}
          onSubmit={async (text) => {
            const result = await indexControls.edit(
              inspectAction.action === 'correct'
                ? 'Correct inspected reading'
                : 'Add inspection issue',
              (findings) =>
                inspectionFindingChange(findings, inspectAction.item, inspectAction.action, text),
            )
            if (!result.ok)
              throw new Error(
                'reason' in result ? result.reason : 'Open a project to save this finding.',
              )
          }}
        />
      )}
      {boards.dialogs}
    </>
  )
}
