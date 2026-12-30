/**
 * The PDF app's headless controllers: the page project window, the stitch reset, the agent's page
 * context, the hidden drawing sweep and the page text prefetch, each following the active page
 * through `pageStore`, then the cursor command line. They render nothing of their own but the
 * command line, in this order, before the app frame.
 *
 * The values other features publish are read from the runtime's results board; the root renders
 * this after every hook, so every slot is published.
 */
import type { Dispatch, SetStateAction } from 'react'
import { seedCommandSearch } from '../../../../shell/command-line/recents'
import { menuCommandEntries } from '../../../../shell/command-line/menu-entries'
import { chordsOf, findAction } from '../../../../shell/actions/registry'
import { CursorCommand } from '../../../../shell/ui/cursor-command'
import { typeIntoBadge } from '../../../../ui/badge-hand-off'
import type { ProjectSheetStore } from '../../../store/project-store'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../tools/text'
import type { PdfPageTextPort } from '../../../tools/text/page-text'
import type { PdfPageStore } from '../../../workspace/page-store'
import type { PdfActionDefinition, PdfToolId } from '../../actions'
import type { PdfAgentContextInput } from '../../agent-context'
import { HiddenDrawingSweeper } from '../../hidden-drawing-sweeper'
import { PageAgentContext } from '../../page-agent-context'
import { PageProjectWindow } from '../../page-project-window'
import { PageStitchReset } from '../../page-stitch-reset'
import { PageTextPrefetchController } from '../../page-text-prefetch-controller'
import type { ProjectSheetTab } from '../../project-sheet-tab'
import type { usePdfRibbon } from '../../runtime/features/actions-keys/use-pdf-ribbon'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../../runtime/results'
import type { HiddenDrawing } from '../../use-hidden-drawing'

/** The root's values no board slot holds (its own names). */
export interface PdfHeadlessControllersInput {
  pageStore: PdfPageStore
  activeProjectTab: ProjectSheetTab | null
  activeProjectStore: ProjectSheetStore | null
  pageAgentContext: Omit<PdfAgentContextInput, 'pageId'>
  hiddenDrawingPageIds: readonly string[]
  hiddenDrawing: HiddenDrawing
  pageText: PdfPageTextPort | null
  tool: PdfToolId
  calibrateRuns: boolean
  keyedDefinitions: readonly PdfActionDefinition[]
  ribbon: ReturnType<typeof usePdfRibbon>['ribbon']
  setPaletteOpen: Dispatch<SetStateAction<boolean>>
}

export function PdfHeadlessControllers({ input }: { input: PdfHeadlessControllersInput }) {
  const {
    pageStore,
    activeProjectTab,
    activeProjectStore,
    pageAgentContext,
    hiddenDrawingPageIds,
    hiddenDrawing,
    pageText,
    tool,
    calibrateRuns,
    keyedDefinitions,
    ribbon,
    setPaletteOpen,
  } = input
  const results = pdfResultsOf(usePdfAppRuntime())
  const { activeId, activePresentationId } = results.read('activeTab')
  const { activeDocument } = results.read('activeTabStatus')
  const { stitchErrorReset } = results.read('stitch')
  const { updateHideIsolate } = results.read('tabViewMaps')
  const { actions } = results.read('pdfActions')
  const { commandLine, commandLinePage } = results.read('pdfKeyboard')
  return (
    <>
      <PageProjectWindow
        pageStore={pageStore}
        presentationId={activePresentationId}
        tab={activeProjectTab}
        enabled={!!activeProjectStore}
        fallbackPageId={activeDocument?.pages[0]?.id ?? null}
      />
      <PageStitchReset
        pageStore={pageStore}
        presentationId={activePresentationId}
        documentId={activeId}
        reset={stitchErrorReset.reset}
      />
      <PageAgentContext
        pageStore={pageStore}
        presentationId={activePresentationId}
        input={pageAgentContext}
      />
      <HiddenDrawingSweeper
        pageStore={pageStore}
        presentationId={activePresentationId}
        pageIds={hiddenDrawingPageIds}
        rules={hiddenDrawing.sweepRules}
        sweepSheet={hiddenDrawing.sweepSheet}
        update={updateHideIsolate}
      />
      <PageTextPrefetchController
        document={activeDocument ?? null}
        pageText={pageText}
        presentationId={activePresentationId}
        pageStore={pageStore}
        textTool={tool === 'pdf-text-markup' || tool === PDF_SELECT_TEXT_TOOL_ID}
        calibrating={calibrateRuns}
      />
      <CursorCommand
        at={commandLine.at}
        onClose={commandLine.close}
        app="pdf"
        commands={
          commandLine.at
            ? menuCommandEntries(actions, (id) => {
                const definition = findAction(keyedDefinitions, id)
                return definition ? chordsOf(definition) : []
              })
            : []
        }
        ribbon={ribbon}
        // A typed value goes to the running tool's badge on the page (CL9); offered while the bar
        // shows a length or angle.
        value={{
          send: (text) => typeIntoBadge(commandLinePage.current?.querySelector('canvas'), text),
        }}
        onSearch={(text) => {
          seedCommandSearch(text)
          setPaletteOpen(true)
        }}
      />
    </>
  )
}
