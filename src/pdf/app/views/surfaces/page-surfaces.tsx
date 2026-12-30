/**
 * The page group of `<PdfSurfaces>`: Pick fit, the links' dialogs and previews, the Paste Special
 * menu and, with an active PDF, its pickers (sheets, levels), Calibrate and the dialogs on the
 * current page (`PdfPageDialogs`). Pick fit and the links are not page dialogs; they stand here for
 * the DOM order.
 */
import type { ComponentProps, ReactNode } from 'react'
import { ViewFitPickDialog } from '../../../drawing-index/view-fit-pick'
import { PdfCalibrateDialog } from '../../../measure/ui'
import type { PdfDocument } from '../../../model/document'
import type { PdfSession } from '../../../session/pdf-session'
import { pageDocumentOf } from '../../../store/store-index'
import { PDF_CALIBRATE_TOOL_ID } from '../../../tools/calibrate'
import type { PdfPageStore } from '../../../workspace/page-store'
import { toast } from '../../../../ui/components/sonner'
import { closeOnDismiss, refuseOr } from '../../app-helpers'
import { type DialogRequestStore, useDialogRequest } from '../../dialog-requests'
import { PageScaleSuggestions } from '../../page-scale-suggestions'
import {
  PdfPasteLevelsDialog,
  PdfPasteSheetsPicker,
  PdfPasteSpecialMenu,
} from '../../pdf-paste-special'
import { toolCommandsOf } from '../../runtime/features/tools-sessions/tools-sessions'
import { PdfPageDialogs, type PdfPageDialogsProps } from '../pdf-page-dialogs'
import { calibrateRequestPageIdOf, useSurfaceBoard } from './surface-board'

type FitPickProps = ComponentProps<typeof ViewFitPickDialog>

export interface PdfPageSurfacesProps {
  dialogRequests: DialogRequestStore
  session: PdfSession | null
  pageStore: PdfPageStore
  indexData: FitPickProps['data']
  indexControls: FitPickProps['controls']
  openViews: () => PdfDocument[]
  viewPageContent: FitPickProps['contentOf']
  openPageOf: FitPickProps['openPage']
  hiddenDrawing: { applyTo: PdfPageDialogsProps['applyHiddenRule'] }
  detectRoomsOpen: boolean
  setDetectRoomsOpen: (open: boolean) => void
  runRoomDetection: PdfPageDialogsProps['runRoomDetection']
  selectedMarkups: PdfPageDialogsProps['selectedMarkups']
  runCopyTakeoff: PdfPageDialogsProps['runCopyTakeoff']
  levels: { nav: PdfPageDialogsProps['levelsNav'] }
  countFromLegend: { dialog: ReactNode }
  headerFooterAuthor: string
}

export function PdfPageSurfaces(props: PdfPageSurfacesProps) {
  const { dialogRequests, session, pageStore } = props
  const {
    runtime,
    board,
    activeId,
    activePresentationId,
    activeDocument,
    activeStore,
    sheetStores,
    readers,
    units,
    runCommand,
  } = useSurfaceBoard()
  const { links, linkPreviews } = board.read('appLinks')
  const { pasteSpecialMenu, setPasteSpecialMenu } = board.read('selectionEditingPasteState')
  const { pasteSpecialRows, choosePasteSpecial, runPasteSpecial, pasteViewsContext } =
    board.read('selectionEditingPaste')
  const { warnIfReduced, selectedPagesNow, readPageViewports } = board.read('scaleCommands')
  const { calibrateSeed } = board.read('calibrationTools')
  const { startTool } = toolCommandsOf(runtime)
  const activeProjectTab = sheetStores.projectTab(activeId)
  const [fitPick, setFitPick] = useDialogRequest(dialogRequests, 'fitPick')
  const [pasteSheets, setPasteSheets] = useDialogRequest(dialogRequests, 'pasteSheets')
  const [pasteLevelsTargets, setPasteLevelsTargets] = useDialogRequest(
    dialogRequests,
    'pasteLevelsTargets',
  )
  const [calibrateRequest, setCalibrateRequest] = useDialogRequest(
    dialogRequests,
    'calibrateRequest',
  )
  const calibrateRequestPageId = calibrateRequestPageIdOf(calibrateRequest, activeDocument)
  const [hiddenRuleRequest, setHiddenRuleRequest] = useDialogRequest(
    dialogRequests,
    'hiddenRuleRequest',
  )
  const [copyScaleRequest, setCopyScaleRequest] = useDialogRequest(
    dialogRequests,
    'copyScaleRequest',
  )
  const [copyTakeoffRequest, setCopyTakeoffRequest] = useDialogRequest(
    dialogRequests,
    'copyTakeoffRequest',
  )
  const [headerFootersOpen, setHeaderFootersOpen] = useDialogRequest(
    dialogRequests,
    'headerFootersOpen',
  )
  const [detectRequest, setDetectRequest] = useDialogRequest(dialogRequests, 'detectRequest')
  return (
    <>
      {session && fitPick && (
        <ViewFitPickDialog
          data={props.indexData}
          controls={props.indexControls}
          view={fitPick}
          documents={props.openViews()}
          contentOf={props.viewPageContent}
          openPage={props.openPageOf}
          documentOfPage={(id, pageId) => pageDocumentOf(sheetStores.storeFor(id), pageId) ?? id}
          onClose={() => setFitPick(null)}
          onNotice={(message) => toast.success(message)}
          onMessage={(message) => toast.error(message)}
        />
      )}
      {links.dialogs}
      {linkPreviews.layer}
      <PdfPasteSpecialMenu
        at={pasteSpecialMenu?.anchor ?? null}
        rows={pasteSpecialMenu ? pasteSpecialRows(pasteSpecialMenu.images.length) : []}
        onChoose={(choice) => {
          const menu = pasteSpecialMenu
          setPasteSpecialMenu(null)
          // After the menu has closed, so a dialog it opens keeps the focus.
          window.setTimeout(() => choosePasteSpecial(choice, menu?.at ?? null, menu?.images), 0)
        }}
        onClose={() => setPasteSpecialMenu(null)}
      />
      {activeDocument && (
        <>
          {pasteSheets && (
            <PdfPasteSheetsPicker
              request={pasteSheets}
              document={activeDocument}
              projectTab={activeProjectTab}
              onClose={() => setPasteSheets(null)}
              onPaste={(pageIds) => {
                refuseOr(runPasteSpecial({ mode: 'pages', pageIds }))
              }}
            />
          )}
          <PdfPasteLevelsDialog
            open={!!pasteLevelsTargets}
            onOpenChange={closeOnDismiss(setPasteLevelsTargets)}
            targets={pasteLevelsTargets}
            onPaste={(viewKeys) =>
              runPasteSpecial({ mode: 'views', viewKeys, context: pasteViewsContext() })
            }
          />
          <PageScaleSuggestions>
            {(suggestionsFor) => (
              <PdfCalibrateDialog
                open={!!calibrateRequest}
                onOpenChange={closeOnDismiss(setCalibrateRequest)}
                document={activeDocument}
                request={calibrateRequest}
                run={runCommand}
                defaultFamily={units === 'in' ? 'imperial' : 'metric'}
                suggestions={calibrateRequestPageId ? suggestionsFor(calibrateRequestPageId) : []}
                onScaleChosen={warnIfReduced}
                onCalibrateByPoints={(applyTo, selectedPageIds) => {
                  calibrateSeed.current = { applyTo, selectedPageIds }
                  startTool(PDF_CALIBRATE_TOOL_ID)
                }}
                selectedPageIds={selectedPagesNow()}
              />
            )}
          </PageScaleSuggestions>
          <PdfPageDialogs
            pageStore={pageStore}
            presentationId={activePresentationId}
            document={activeDocument}
            selectedPagesNow={selectedPagesNow}
            run={runCommand}
            units={units}
            hiddenRuleRequest={hiddenRuleRequest}
            setHiddenRuleRequest={setHiddenRuleRequest}
            applyHiddenRule={props.hiddenDrawing.applyTo}
            copyScaleRequest={copyScaleRequest}
            setCopyScaleRequest={setCopyScaleRequest}
            detectRoomsOpen={props.detectRoomsOpen}
            setDetectRoomsOpen={props.setDetectRoomsOpen}
            runRoomDetection={props.runRoomDetection}
            copyTakeoffRequest={copyTakeoffRequest}
            setCopyTakeoffRequest={setCopyTakeoffRequest}
            selectedMarkups={props.selectedMarkups}
            runCopyTakeoff={props.runCopyTakeoff}
            levelsNav={props.levels.nav}
            store={activeStore}
            countFromLegendDialog={props.countFromLegend.dialog}
            headerFootersOpen={headerFootersOpen}
            setHeaderFootersOpen={setHeaderFootersOpen}
            headerFooterAuthor={props.headerFooterAuthor}
            reader={activeId ? (readers[activeId] ?? null) : null}
            detectRequest={detectRequest}
            setDetectRequest={setDetectRequest}
            readViewports={readPageViewports}
          />
        </>
      )}
    </>
  )
}
