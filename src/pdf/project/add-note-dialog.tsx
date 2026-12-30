/**
 * Add note from the PDF app: a project note pinned to a sheet (the page menu's Page ▸ Add note…) or
 * a takeoff condition (its row menu in the Conditions panel), written to the project of the open
 * PDF as one step of the project's history (`SetEditor`, `addNote`). Offered only when the PDF is
 * in a project: a PDF outside one has no notes.
 */
import { useState } from 'react'
import type { LibraryStore } from '../../platform/platform'
import { addNote } from '../../persistence/project-records'
import type { ProjectNotePin } from '../../project-records/records'
import { Textarea } from '../../ui/components/textarea'
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../../ui/document-dialog-parts'
import { sharedSetEditor } from './set-editor'

/** What a note is about: the pin and how the dialog names it. */
export interface PinnedNoteRequest {
  setId: string
  pin: ProjectNotePin
  what: string
}

/** Writes a note pinned to `request.pin` on its project; answers the refusal or null. */
export async function addPinnedNote(
  library: LibraryStore,
  request: PinnedNoteRequest,
  text: string,
): Promise<string | null> {
  const trimmed = text.trim()
  if (!trimmed) return 'A note needs some text.'
  const outcome = await sharedSetEditor(library).edit(request.setId, 'Add note', (project) =>
    addNote(project, { text: trimmed, pin: request.pin }),
  )
  return outcome.ok ? null : outcome.reason
}

/** The Add note dialog: the note's text; Add writes it pinned (`addPinnedNote`). */
export function AddPinnedNoteDialog({
  library,
  request,
  onClose,
  onMessage,
}: {
  library: LibraryStore
  request: PinnedNoteRequest
  onClose(): void
  /** A refusal for the status message. */
  onMessage(message: string): void
}) {
  const [text, setText] = useState('')
  const submit = () =>
    void addPinnedNote(library, request, text).then((refusal) => {
      if (refusal) onMessage(refusal)
      else onClose()
    })
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Add note"
      description={`A note on the project, pinned to ${request.what}. It shows on the project's Home.`}
      size="md"
    >
      <DocumentDialogBody>
        <Textarea
          aria-label="Note"
          autoFocus
          placeholder="What the team should know about it"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </DocumentDialogBody>
      <DocumentDialogActions
        onCancel={onClose}
        submitLabel="Add note"
        onSubmit={submit}
        submitDisabled={!text.trim()}
      />
    </DocumentDialog>
  )
}
