/**
 * The "What changed on upgrade" note: what the takeoff-fields upgrade (PDF schema 75,
 * `upgrade-v74.ts`) dropped or merged, one line each, shown once when the document opens. Closing
 * it removes the note from the document with no undo step (`PdfSession.dismissFieldsUpgradeNote`),
 * so it never shows again. A view-only document shows it and keeps it until it is opened to edit.
 *
 * This one reads the open PDF's. A project's own note (`ProjectDocument.fieldsUpgradeNote`, project
 * schema 43) is shown on the project's Home (`src/ui/project-home/fields-upgrade-note-card.tsx`).
 */
import { useState } from 'react'
import { FIELDS_UPGRADE_NOTE_SUMMARY } from '../../ui/project-home/fields-upgrade-note-card'
import { Button } from '../../ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/components/dialog'
import type { PdfDocument } from '../model/document'
import type { PdfSession } from '../session/pdf-session'

export function FieldsUpgradeNote({
  session,
  documentId,
  document,
}: {
  session: PdfSession | null | undefined
  /** The active tab's document id; a project's sheets tab has no session record and shows none. */
  documentId: string | null
  document: Pick<PdfDocument, 'fieldsUpgradeNote'> | null | undefined
}) {
  // Closed by hand for a document whose note could not be removed (view only): not shown again
  // in this session.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const lines = document?.fieldsUpgradeNote
  const open =
    !!session &&
    !!documentId &&
    !!session.get(documentId) &&
    !!lines?.length &&
    !closed.has(documentId)
  const close = () => {
    if (!session || !documentId) return
    session.dismissFieldsUpgradeNote(documentId)
    setClosed((previous) => new Set(previous).add(documentId))
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent size="md" position="tc" data-testid="fields-upgrade-note">
        <DialogHeader>
          <DialogTitle>What changed on upgrade</DialogTitle>
          <DialogDescription>{FIELDS_UPGRADE_NOTE_SUMMARY}</DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-[50vh] list-disc flex-col gap-1 overflow-y-auto pl-5 text-sm">
          {(lines ?? []).map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={close} data-dialog-submit>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
