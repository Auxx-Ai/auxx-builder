/**
 * Two tabs on one PDF: the active PDF's status in the ribbon's crumb, each a menu. No banner for
 * any of them.
 *
 * - **Open elsewhere:** another tab had the PDF open when this one opened it. No banner: the app
 *   bar's status reads Open in another tab, a menu like a paused cloud document's
 *   (`PdfOpenElsewhereStatus`) with Open read-only (this tab takes no edit and never saves) and
 *   Keep editing here.
 * - **Read-only:** no banner either: the app bar's status reads Read-only, its menu Edit in this
 *   tab (`PdfReadOnlyStatus`).
 * - **Paused by another tab's save:** the status reads Saving paused (`PdfSaveProblemStatus`); the
 *   work stays in memory; its menu: Reload latest, Keep mine (after a confirmation naming when the
 *   other tab saved; the other tab pauses in turn), Save mine as a copy (a new document in the
 *   library) and Download my version. Nothing happens without the person's choice.
 * - Any other failed or paused save: the same status with Reload latest (a pause) and Download.
 */
import { AppWindow, Copy, Download, Eye, Pencil, RotateCcw, Save } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '../../ui/components/dropdown-menu'
import { toast } from '../../ui/components/sonner'
import { fileTime } from '../../ui/document-file'
import { SaveProblemStatusMenu, StatusMenu } from '../../ui/document-location-status'
import type { ConfirmResult } from '../../ui/hooks/use-confirm'
import type { OtherTabRevision } from '../../persistence/tab-presence'
import {
  PDF_OPEN_ELSEWHERE_MESSAGE,
  PDF_READ_ONLY_REASON,
  type PdfSaveStatus,
  type PdfSession,
} from '../session/pdf-session'

/** When the other tab saved, said in the status menu and the confirmation; empty when unknown. */
export function otherTabSavedText(other: OtherTabRevision | null, locale?: string): string {
  if (!other || other.removed || !other.savedAt) return ''
  return `The other tab saved it at ${fileTime(other.savedAt, locale)}.`
}

/** The confirmation of Keep mine, naming the other tab's save when it is known. */
export function keepMineDescription(other: OtherTabRevision | null, locale?: string): string {
  const when = other?.savedAt
    ? `Another tab saved this PDF at ${fileTime(other.savedAt, locale)}.`
    : 'Another tab saved this PDF.'
  return `${when} Keep mine saves this tab's version as the newest, on top of it. The other tab's changes stay only in that tab, which pauses saving in turn.`
}

interface Props {
  session: PdfSession
  documentId: string
  /** A failed or paused save (`failedOrPausedStatus`). */
  status: PdfSaveStatus & { message: string }
  confirm(options: {
    title?: string
    description?: string
    confirmText?: string
    destructive?: boolean
  }): Promise<ConfirmResult>
  reload(): void
  download(): void
  /** Shows the copy Save mine as a copy made (a tab of it). */
  showCopy(documentId: string): void
  /** Closes the original when it left the library and its work is in the copy. */
  closeOriginal(documentId: string): void
}

/** Whether the status is a failed or paused save (`PdfSaveProblemStatus`), before the others. */
export const failedOrPausedStatus = (
  status: PdfSaveStatus | undefined,
  viewOnly: string | null,
  cloudPaused: boolean,
): status is PdfSaveStatus & { message: string } =>
  !!status?.message &&
  // A view-only PDF's paused saving is no notice: the app bar's View only says it (the read-only
  // notice below for this tab's own choice), as the cloud status menu does for a cloud PDF.
  status.message !== viewOnly &&
  !cloudPaused &&
  (status.state === 'failed' || status.state === 'conflict')

/**
 * Whether the app bar shows Open in another tab: the `open-elsewhere` notice is up, the tab is not
 * read-only and no failed or paused save takes the status first.
 */
export function pdfOpenElsewhere(
  session: PdfSession,
  documentId: string,
  status: PdfSaveStatus | undefined,
  viewOnly: string | null,
  cloudPaused: boolean,
): boolean {
  const elsewhere = session
    .get(documentId)
    ?.notices.some((notice) => notice.kind === 'open-elsewhere')
  return (
    !!elsewhere &&
    viewOnly !== PDF_READ_ONLY_REASON &&
    !failedOrPausedStatus(status, viewOnly, cloudPaused)
  )
}

/** The app bar's status while the PDF is also open in another tab, with its two ways on. */
export function PdfOpenElsewhereStatus({
  session,
  documentId,
}: {
  session: PdfSession
  documentId: string
}) {
  return (
    <StatusMenu
      label="Open in another tab"
      status={
        <span
          role="status"
          className="save-status tab-status pending"
          title={PDF_OPEN_ELSEWHERE_MESSAGE}
          data-testid="pdf-open-elsewhere"
        >
          <AppWindow aria-hidden className="cloud-status-icon" />
          <span className="save-status-text">Open in another tab</span>
        </span>
      }
    >
      <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
        <AppWindow className="size-4" /> Also open in another tab
      </DropdownMenuLabel>
      <p className="px-2 pb-1.5 text-xs text-muted-foreground">
        If both tabs change it, the one that saves first pauses the other.
      </p>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() =>
          void session.openReadOnly(documentId).then((done) => {
            if (!done) toast.error(session.status(documentId).message ?? 'Not read-only.')
          })
        }
      >
        <Eye /> Open read-only
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => session.dismissNotice(documentId, 'open-elsewhere')}>
        <Pencil /> Keep editing here
      </DropdownMenuItem>
    </StatusMenu>
  )
}

/** Whether the app bar shows Read-only: this tab chose Open read-only and no failed save shows. */
export function pdfReadOnlyHere(
  status: PdfSaveStatus | undefined,
  viewOnly: string | null,
  cloudPaused: boolean,
): boolean {
  return viewOnly === PDF_READ_ONLY_REASON && !failedOrPausedStatus(status, viewOnly, cloudPaused)
}

/** The app bar's status while this tab has the PDF read-only, with Edit in this tab. */
export function PdfReadOnlyStatus({
  session,
  documentId,
}: {
  session: PdfSession
  documentId: string
}) {
  return (
    <StatusMenu
      label="Read-only in this tab"
      status={
        <span
          role="status"
          className="save-status tab-status pending"
          title={PDF_READ_ONLY_REASON}
          data-testid="pdf-read-only"
        >
          <Eye aria-hidden className="cloud-status-icon" />
          <span className="save-status-text">Read-only</span>
        </span>
      }
    >
      <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
        <Eye className="size-4" /> Read-only in this tab
      </DropdownMenuLabel>
      <p className="px-2 pb-1.5 text-xs text-muted-foreground">
        Another tab has this PDF open. This tab saves nothing.
      </p>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => session.editHere(documentId)}>
        <Pencil /> Edit in this tab
      </DropdownMenuItem>
    </StatusMenu>
  )
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function PdfSaveProblemStatus({
  session,
  documentId,
  status,
  confirm,
  reload,
  download,
  showCopy,
  closeOriginal,
}: Props) {
  const pausedByOtherTab = session.pausedByOtherTab(documentId)
  const other = session.otherTab(documentId)

  const keepMine = async () => {
    const latest = await session.refreshOtherTab(documentId)
    if (!latest || latest.removed || !latest.revisionId) {
      toast.error('This PDF was removed in another tab. Save yours as a copy or download it.')
      return
    }
    const chosen = await confirm({
      title: 'Keep mine',
      description: keepMineDescription(latest),
      confirmText: 'Keep mine',
    })
    if (chosen !== true) return
    const result = await session.keepMine(documentId, latest.revisionId)
    if (result.status === 'saved') toast.success('Your version is saved. The other tab pauses.')
    else toast.error(result.message)
  }
  const saveCopy = async () => {
    try {
      const result = await session.saveMineAsCopy(documentId)
      if (result.status === 'refused') return void toast.error(result.message)
      if (!result.originalReloaded) closeOriginal(documentId)
      showCopy(result.documentId)
      toast.success('Your version is saved as a copy in the library.')
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  const message = [
    status.message,
    pausedByOtherTab ? otherTabSavedText(other) : '',
    pausedByOtherTab ? 'Your changes are kept in this tab until you choose.' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <SaveProblemStatusMenu saveState={status.state} message={message}>
      {status.state === 'conflict' && (
        <DropdownMenuItem onSelect={reload}>
          <RotateCcw /> Reload latest
        </DropdownMenuItem>
      )}
      {pausedByOtherTab && !other?.removed && (
        // After the menu closes: the confirmation is a dialog of its own.
        <DropdownMenuItem onSelect={() => window.setTimeout(() => void keepMine(), 0)}>
          <Save /> Keep mine
        </DropdownMenuItem>
      )}
      {pausedByOtherTab && (
        <DropdownMenuItem onSelect={() => void saveCopy()}>
          <Copy /> Save mine as a copy
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={download}>
        <Download /> Download my version
      </DropdownMenuItem>
    </SaveProblemStatusMenu>
  )
}
