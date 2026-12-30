/**
 * The markup group of `<PdfSurfaces>`: Signatures, Batch Link, Page labels from region (L6), Visual
 * Search's dialog, and the images' dialogs: the page size of images that become pages, Snapshot
 * colors and Recent images. Image pages is a file dialog, kept between these for the DOM order.
 */
import type { ComponentProps, ReactNode } from 'react'
import { PdfBatchLinkDialog } from '../../../batch-link'
import { PdfPageLabelsDialog } from '../../../labels'
import type { PdfDocument } from '../../../model/document'
import { imagesPdfTitle } from '../../../session/image-pages'
import type { PdfSession } from '../../../session/pdf-session'
import { PdfSignaturesDialog } from '../../../signatures/dialog/signatures-dialog'
import { SnapshotColorsDialog } from '../../../snapshot-colors/colors-dialog'
import {
  resetSnapshotColors,
  setSnapshotColorsMutation,
  snapshotColorsMixed,
  snapshotColorsOf,
} from '../../../snapshot-colors/commands'
import { markupAuthor } from '../../app-helpers'
import { type DialogRequestStore, useDialogRequest } from '../../dialog-requests'
import { ImagePagesDialog } from '../../image-pages-dialog'
import { RecentImagesDialog } from '../../recent-images-dialog'
import { useSurfaceBoard } from './surface-board'

export interface PdfMarkupDialogsProps {
  dialogRequests: DialogRequestStore
  session: PdfSession | null
  openViews: () => PdfDocument[]
  openStoreOf: ComponentProps<typeof PdfBatchLinkDialog>['storeOf']
  visualSearch: { dialog: ReactNode }
}

export function PdfMarkupDialogs({
  dialogRequests,
  session,
  openViews,
  openStoreOf,
  visualSearch,
}: PdfMarkupDialogsProps) {
  const { board, activeId, activeDocument, sheetStores, runCommand } = useSurfaceBoard()
  const runFor = sheetStores.runFor
  const { appSet } = board.read('projectSet')
  const { armSignature } = board.read('selectionEditingSnapshotSignatures')
  const {
    colorsDialog,
    setColorsDialog,
    colorsDialogSnapshots,
    recentImagesOpen,
    setRecentImagesOpen,
    recentImages,
    recentImageBytes,
    placeDocumentImage,
    confirmImagePages,
    cancelImagePages,
  } = board.read('selectionEditingGroupsImages')
  const [signaturesDialog, setSignaturesDialog] = useDialogRequest(
    dialogRequests,
    'signaturesDialog',
  )
  const [batchLinkOpen, setBatchLinkOpen] = useDialogRequest(dialogRequests, 'batchLinkOpen')
  const [labelsRequest, setLabelsRequest] = useDialogRequest(dialogRequests, 'labelsRequest')
  const [imagePages] = useDialogRequest(dialogRequests, 'imagePages')
  return (
    <>
      <PdfSignaturesDialog
        open={!!signaturesDialog}
        request={signaturesDialog?.request ?? { kind: 'list' }}
        armOnDone={signaturesDialog?.armOnDone ?? false}
        onClose={(result) => {
          setSignaturesDialog(null)
          // Done on a signature opened from the tool or by SI: the tool with it (G2).
          if (result) void armSignature(result.signatureId, result.mark)
        }}
      />
      <PdfBatchLinkDialog
        open={batchLinkOpen && !!session}
        documents={session ? openViews() : []}
        storeOf={openStoreOf}
        activeId={activeId}
        set={
          appSet.scope && appSet.state.set
            ? {
                name: appSet.state.set.name,
                scope: appSet.scope,
                openMembers: appSet.openMembers,
              }
            : null
        }
        run={(documentId, mutate) => runFor(documentId)(mutate)}
        author={markupAuthor}
        onClose={() => setBatchLinkOpen(false)}
      />
      <PdfPageLabelsDialog
        request={
          labelsRequest && activeDocument && labelsRequest.documentId === activeId
            ? { ...labelsRequest, document: activeDocument }
            : null
        }
        run={runCommand}
        onClose={() => setLabelsRequest(null)}
      />
      {visualSearch.dialog}
      <ImagePagesDialog
        request={
          imagePages
            ? {
                count: imagePages.files.length,
                mode: imagePages.target.kind,
                name: imagesPdfTitle(imagePages.files[0]?.name),
              }
            : null
        }
        onCancel={cancelImagePages}
        onConfirm={confirmImagePages}
      />
      <SnapshotColorsDialog
        markupIds={colorsDialog ? colorsDialogSnapshots.map((markup) => markup.id) : null}
        initial={snapshotColorsOf(colorsDialogSnapshots)}
        mixed={snapshotColorsMixed(colorsDialogSnapshots)}
        reset={resetSnapshotColors}
        onApply={(colors) => {
          if (!colorsDialog) return null
          const refusal = runFor(colorsDialog.documentId)(
            setSnapshotColorsMutation(colorsDialog.markups, colors),
          )
          if (!refusal) setColorsDialog(null)
          return refusal
        }}
        onCancel={() => setColorsDialog(null)}
      />
      <RecentImagesDialog
        open={recentImagesOpen}
        onOpenChange={setRecentImagesOpen}
        images={recentImages}
        bytes={recentImageBytes}
        onPick={(image) => void placeDocumentImage(image)}
      />
    </>
  )
}
