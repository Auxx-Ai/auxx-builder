/**
 * The file groups of `<PdfSurfaces>`. The surfaces keep the root's DOM order, so the file dialogs
 * are two runs: `PdfDocumentDialogs` near the start (Move to organization, the form data report,
 * the fields upgrade note) and `PdfFileDialogs` last (New PDF, Export).
 */
import type { Dispatch, SetStateAction } from 'react'
import { dropNewInProject } from '../../../../ui/project-home/new-in-project'
import { MoveToOrganizationDialog } from '../../../../ui/move-to-organization-dialog'
import { PdfExportDialog } from '../../../export'
import { FormDataReportDialog } from '../../../forms/form-data-report-dialog'
import type { PdfSession } from '../../../session/pdf-session'
import type { PdfPageStore } from '../../../workspace/page-store'
import type { createFileHandlers } from '../../app-commands/file-handlers'
import { type DialogRequestStore, useDialogRequest } from '../../dialog-requests'
import { FieldsUpgradeNote } from '../../fields-upgrade-note'
import { NewPdfDialog } from '../../new-pdf-dialog'
import { PageCurrent } from '../../page-current'
import { useSurfaceBoard } from './surface-board'

export interface PdfDocumentDialogsProps {
  dialogRequests: DialogRequestStore
  session: PdfSession | null
  moveToOrganizationOpen: boolean
  setMoveToOrganizationOpen: Dispatch<SetStateAction<boolean>>
}

export function PdfDocumentDialogs({
  dialogRequests,
  session,
  moveToOrganizationOpen,
  setMoveToOrganizationOpen,
}: PdfDocumentDialogsProps) {
  const { activeId, activeDocument } = useSurfaceBoard()
  const active = activeId && session ? session.get(activeId) : undefined
  const [formDataReportShown, setFormDataReportShown] = useDialogRequest(
    dialogRequests,
    'formDataReportShown',
  )
  return (
    <>
      <MoveToOrganizationDialog
        open={moveToOrganizationOpen}
        onOpenChange={setMoveToOrganizationOpen}
        document={
          active && activeId ? { id: activeId, kind: 'pdf', name: active.document.name } : null
        }
      />
      <FormDataReportDialog
        report={formDataReportShown}
        onClose={() => setFormDataReportShown(null)}
      />
      <FieldsUpgradeNote session={session} documentId={activeId} document={activeDocument} />
    </>
  )
}

export interface PdfFileDialogsProps {
  dialogRequests: DialogRequestStore
  pageStore: PdfPageStore
  fileHandlers: ReturnType<typeof createFileHandlers>
  /** The default template's name for new PDFs, or null. */
  newPdfTemplateName: string | null
}

export function PdfFileDialogs({
  dialogRequests,
  pageStore,
  fileHandlers,
  newPdfTemplateName,
}: PdfFileDialogsProps) {
  const { board, activeId, activePresentationId, activeDocument, sheetStores } = useSurfaceBoard()
  const { selectedPagesNow } = board.read('scaleCommands')
  const [newOpen, setNewOpen] = useDialogRequest(dialogRequests, 'newOpen')
  const [exportOpen, setExportOpen] = useDialogRequest(dialogRequests, 'exportOpen')
  return (
    <>
      <NewPdfDialog
        open={newOpen}
        onOpenChange={(open) => {
          setNewOpen(open)
          // Asked from a project's Items and closed without a PDF: it joins nothing later.
          if (!open) dropNewInProject('pdf')
        }}
        templateName={newPdfTemplateName}
        onCreate={fileHandlers.createNewPdf}
      />
      <PageCurrent store={pageStore} presentationId={activePresentationId} enabled={exportOpen}>
        {(livePageId) => (
          <PdfExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            document={activeDocument}
            currentPageId={livePageId}
            selectedPageIds={selectedPagesNow()}
            // The tab's store writes it, a project's Sheets tab its sheets.
            split={!!activeId && !!sheetStores.storeFor(activeId)?.capabilities.sheets}
            onExport={fileHandlers.exportPdf}
          />
        )}
      </PageCurrent>
    </>
  )
}
