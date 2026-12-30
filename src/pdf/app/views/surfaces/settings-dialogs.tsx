/**
 * The settings group of `<PdfSurfaces>`: the tutorials, the author dialog and the PDF's section of
 * the one settings dialog (General, Markup statuses).
 */
import { usePlatform } from '../../../../platform/platform-context'
import { TutorialHost } from '../../../../shell/getting-started/tutorials'
import type { DocumentLocation } from '../../../../ui/move-to-organization-dialog'
import type { PdfSession } from '../../../session/pdf-session'
import { PdfAuthorDialogHost, PdfSettingsPages } from '../../../settings'
import { type DialogRequestStore, useDialogRequest } from '../../dialog-requests'
import { useSurfaceBoard } from './surface-board'

export interface PdfSettingsDialogsProps {
  dialogRequests: DialogRequestStore
  session: PdfSession | null
  /** The active tab's board, or null. */
  activeBoardId: string | null
  documentLocation: DocumentLocation | undefined
}

export function PdfSettingsDialogs({
  dialogRequests,
  session,
  activeBoardId,
  documentLocation,
}: PdfSettingsDialogsProps) {
  const { activeId, activeDocument, sheetQueryOf, runCommand } = useSurfaceBoard()
  // Getting started, its tutorials and the sample: not in the Shopify embed.
  const gettingStarted = usePlatform().target !== 'shopify'
  const active = activeId && session ? session.get(activeId) : undefined
  const [statusesOpen, setStatusesOpen] = useDialogRequest(dialogRequests, 'statusesOpen')
  const setSignaturesDialog = dialogRequests.setter('signaturesDialog')
  return (
    <>
      {gettingStarted && <TutorialHost app="pdf" />}
      <PdfAuthorDialogHost />
      <PdfSettingsPages
        name={active?.document.name ?? ''}
        document={activeDocument}
        sheets={activeDocument && sheetQueryOf(activeDocument)}
        run={runCommand}
        board={!!activeBoardId}
        location={documentLocation}
        statusesOpen={statusesOpen}
        onStatusesClose={() => setStatusesOpen(false)}
        onManageSignatures={() =>
          setSignaturesDialog({ request: { kind: 'list' }, armOnDone: false })
        }
      />
    </>
  )
}
