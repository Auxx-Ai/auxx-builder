/**
 * Document, Help and Edit form. Contributed to the PDF action runtime (`./contributions.ts`), moved
 * from `pdf-app.tsx`'s `actionRuntime` literal as it was.
 */
import { toast } from '../../../../../ui/components/sonner'
import { resetFormMutation } from '../../../../commands/form'
import { insertionIndex } from '../../../../commands/pages'
import { compareRunsToRemove } from '../../../../compare/compare-model'
import {
  defaultAlignPagesRoute,
  defaultCompareRequestOf,
} from '../../../../compare/document-source'
import {
  FORM_PREVIEW_FIELD,
  FORM_TAB_ORDER_FIELD,
} from '../../../../forms/authoring/edit-form-tool'
import {
  FORM_DATA_MESSAGES,
  formDataExportFile,
  formDataSetExportFile,
} from '../../../../forms/form-data-transfer'
import { pdfFormTabOrderStore } from '../../../../forms/tab-order-badges'
import { hasPdfFormValues } from '../../../../model/form'
import { defaultOverlayRows } from '../../../../overlay'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfDocumentActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    session,
    files,
    updateFrame,
    confirm,
    setPageFieldOpen,
    setOverlayRows,
    setSlipSheetOpen,
    setCompareRequest,
    compareOptions,
    setHeaderFootersOpen,
    activeId,
    activeDocument,
    activeController,
    openPdfSample,
    currentPageNow,
    runFor,
    comparePreviousVersion,
    documentSource,
    routeAlignPages,
    removeCompareResults,
    pageOperations,
    tileWindow,
    refused,
    formDataMember,
    formDataSetMembers,
    importFormData,
    startHostedTool,
    selectedMarkups,
    formState,
    runFormDetect,
    startFormSession,
    contextFormWidget,
    sendFormSwitch,
    labelRegionTool,
    appSet,
    goToSheet,
    projectIssues,
    stepProjectChange,
    checkRevisionLinksOfView,
    goToPage,
  } = deps
  return [
    contributeActions('document', {
      page: (step) => {
        const controller = activeController()
        if (!controller) return
        if (step === 'first') controller.firstPage()
        else if (step === 'last') controller.lastPage()
        else controller.stepPage(step === 'next' ? 1 : -1)
      },
      goToPage: () => setPageFieldOpen(true),
      goToSheet: goToSheet.open,
      stepChange: stepProjectChange,
      properties: () => updateFrame({ rightOpen: true }),
      headersFooters: () => setHeaderFootersOpen(true),
      labelsFromRegion: () => startHostedTool(labelRegionTool),
      insertPagesFromImages: () => {
        if (!pageOperations || !activeDocument) return
        void pageOperations
          .insertFromImages(insertionIndex(activeDocument.pages, [], currentPageNow()))
          .then((ids) => {
            if (ids?.length) tileWindow.window.requestAnimationFrame(() => goToPage(ids[0]))
          })
      },
      compare: () => {
        if (!session || !activeId) return
        setCompareRequest(
          defaultCompareRequestOf(documentSource(), activeId, currentPageNow(), compareOptions),
        )
      },
      comparePreviousVersion: () => {
        const pageId = currentPageNow()
        if (activeId && pageId) comparePreviousVersion(activeId, pageId)
      },
      removeCompareResults: () => {
        for (const runId of compareRunsToRemove(activeDocument, selectedMarkups))
          removeCompareResults(runId)
      },
      alignPages: () => {
        if (!session || !activeId) return
        routeAlignPages(defaultAlignPagesRoute(documentSource(), activeId, currentPageNow()))
      },
      overlayPages: () => {
        if (!session || !activeId) return
        const documents = documentSource().pickableDocuments('pages')
        setOverlayRows(defaultOverlayRows(documents, activeId, currentPageNow()))
      },
      slipSheet: () => {
        if (!session) return
        // With an active set, its members (opened in the background first, S5); else this PDF. The
        // session's state, not this render's `scope`: the Sets dialog may have just shown it. On a
        // project, Bring in issue absorbs Slip sheet: the new PDFs join the project and its
        // register; on a PDF alone, the slip sheet review as before.
        if (appSet.setSession.getState().set) projectIssues.bringIn()
        else if (activeId) setSlipSheetOpen(true)
      },
      bringInIssue: () => projectIssues.bringIn(),
      drawingRegister: () => projectIssues.openRegister(),
      checkRevisionLinks: () => checkRevisionLinksOfView(),
      resetForm: () => {
        // The document active when asked: the answer may come after a tab change.
        const documentId = activeId
        if (!documentId || !hasPdfFormValues(activeDocument?.records.formValues)) return
        void confirm({
          title: 'Reset form',
          description:
            'Every value filled in this PDF goes back to the value the file holds. You can undo this.',
          confirmText: 'Reset form',
          destructive: true,
        }).then((answer) => {
          if (answer === true) refused(runFor(documentId)(resetFormMutation()))
        })
      },
      exportFormData: (format) => {
        const documentId = activeId
        if (!documentId) return
        void formDataMember(documentId).then((member) => {
          if (!member?.form.hasFields) return void toast.error(FORM_DATA_MESSAGES.noFields)
          const file = formDataExportFile(format, member)
          void files.saveFile(file.bytes, file.fileName, file.mime)
        })
      },
      exportSetFormData: () => {
        const name = appSet.state.set?.name ?? 'Set'
        void formDataSetMembers().then((members) => {
          const file = formDataSetExportFile(name, members)
          if ('refusal' in file) return void toast.error(file.refusal)
          void files.saveFile(file.bytes, file.fileName, file.mime)
        })
      },
      importFormData: () => void importFormData(),
    }),
    contributeActions('help', {
      openSample: () => openPdfSample(),
    }),
    contributeActions('form', {
      editForm: () => startFormSession(null),
      tool: (tool) => startFormSession(tool),
      editField: () => {
        if (contextFormWidget && contextFormWidget.documentId === activeId)
          startFormSession(null, { selection: [contextFormWidget.widgetId] })
      },
      toggleTabOrder: () => {
        const next = !pdfFormTabOrderStore.get()
        pdfFormTabOrderStore.set(next)
        sendFormSwitch(FORM_TAB_ORDER_FIELD, next)
      },
      detect: () => runFormDetect(),
      togglePreview: () => sendFormSwitch(FORM_PREVIEW_FIELD, !formState?.preview),
    }),
  ]
}
