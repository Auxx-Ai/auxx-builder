/**
 * The takeoff group of `<PdfSurfaces>`, with an active PDF: the Categories (zone sets), Scales and
 * Types (TD4) dialogs. Scales stands between the two takeoff dialogs, as in the root's DOM order.
 */
import type { ComponentProps, MutableRefObject } from 'react'
import { usePlatform } from '../../../../platform/platform-context'
import { pdfSelectionStore } from '../../../interaction/selection'
import { PdfScalesDialog } from '../../../measure/ui'
import { sharedSetEditor } from '../../../project/set-editor'
import { PdfZoneSetsDialog } from '../../../takeoff/zone-sets-dialog'
import { PdfTypesDialog } from '../../../types-dialog/types-dialog'
import { realLengthOf } from '../../app-helpers'
import { type DialogRequestStore, useDialogRequest } from '../../dialog-requests'
import { useSurfaceBoard } from './surface-board'

type CategoryValueListener = (setId: string, from: string, to: string | null) => void

export interface PdfTakeoffDialogsProps {
  dialogRequests: DialogRequestStore
  /** The condition dialog beneath the Categories dialog, told of values renamed or deleted. */
  categoryValueListener: MutableRefObject<CategoryValueListener | null>
  openCategoriesAt: NonNullable<
    ComponentProps<typeof PdfTypesDialog>['conditionPage']
  >['onEditCategories']
}

export function PdfTakeoffDialogs({
  dialogRequests,
  categoryValueListener,
  openCategoriesAt,
}: PdfTakeoffDialogsProps) {
  const { library } = usePlatform()
  const {
    board,
    activePresentationId,
    activeDocument,
    activeStore,
    sheetQueryOf,
    units,
    runCommand,
  } = useSurfaceBoard()
  const { unitsProject } = board.read('projectSet')
  const selection = activePresentationId ? pdfSelectionStore(activePresentationId) : null
  const [zoneSetsOpen, setZoneSetsOpen] = useDialogRequest(dialogRequests, 'zoneSetsOpen')
  const [zoneSetsAt, setZoneSetsAt] = useDialogRequest(dialogRequests, 'zoneSetsAt')
  const [scalesOpen, setScalesOpen] = useDialogRequest(dialogRequests, 'scalesOpen')
  const [typesDialog, setTypesDialog] = useDialogRequest(dialogRequests, 'typesDialog')
  const setCalibrateRequest = dialogRequests.setter('calibrateRequest')
  const setCopyScaleRequest = dialogRequests.setter('copyScaleRequest')
  if (!activeDocument) return null
  return (
    <>
      <PdfZoneSetsDialog
        open={zoneSetsOpen}
        onOpenChange={(open) => {
          setZoneSetsOpen(open)
          if (open) return
          setZoneSetsAt(null)
          categoryValueListener.current = null
        }}
        setId={zoneSetsAt}
        onValueChanged={(setId, from, to) => categoryValueListener.current?.(setId, from, to)}
        document={activeDocument}
        sheets={sheetQueryOf(activeDocument)}
        run={runCommand}
        cascades={activeStore!.cascades}
        onSelect={(ids) => selection?.select(ids)}
        realLength={realLengthOf(units)}
        project={
          unitsProject ? { id: unitsProject.documentId, editor: sharedSetEditor(library) } : null
        }
      />
      <PdfScalesDialog
        open={scalesOpen}
        onOpenChange={setScalesOpen}
        document={activeDocument}
        run={runCommand}
        onRecalibrate={(calibrationId) =>
          setCalibrateRequest({ kind: 'recalibrate', calibrationId })
        }
        onCopy={(row) =>
          setCopyScaleRequest({
            sourcePageId: row.pageId,
            pageScale: !row.isRegion,
            regions: row.isRegion,
            ...(row.isRegion ? { regionIds: [row.id] } : {}),
            target: { kind: 'all' },
          })
        }
      />
      <PdfTypesDialog
        request={typesDialog}
        onClose={() => setTypesDialog(null)}
        document={activeDocument}
        sheetQuery={sheetQueryOf(activeDocument)}
        onCommand={runCommand}
        // A condition's page in the pane takes what the Condition dialog does (TD17).
        conditionPage={{
          onEditCategories: openCategoriesAt,
          realLength: realLengthOf(units),
        }}
      />
    </>
  )
}
