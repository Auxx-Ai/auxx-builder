/**
 * A family's Add to the book…: what goes across, where, and what stays on the project, then
 * `addFamilyToBook`. The book takes it, or, where it lists editors, it goes to them as a change
 * request. Its conditions stay in the project.
 */
import { useEffect, useMemo, useState } from 'react'
import { sharedSetEditor } from '../../persistence/set-editor'
import { usePlatform } from '../../platform/platform-context'
import { estimateLinkSource } from '../../shell/estimate-link'
import { Notice } from '../../ui/components/notice'
import { toast } from '../../ui/components/sonner'
import { Textarea } from '../../ui/components/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import {
  addFamilyToBook,
  type FamilyToBookPreview,
  type FamilyToBookRun,
  previewFamilyToBook,
} from '../project/add-family-to-book'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'

export function AddFamilyToBookDialog({
  folderId,
  projectId,
  onClose,
}: {
  /** The family; null: closed. */
  folderId: string | null
  projectId: string
  onClose(): void
}) {
  return (
    <PdfDialog
      open={folderId !== null}
      onOpenChange={(open) => !open && onClose()}
      size="md"
      title="Add to the book"
      description="This family joins the cost book’s takeoff template, so other projects can use it. Its conditions stay in this project."
    >
      {folderId !== null && (
        <Contents folderId={folderId} projectId={projectId} onClose={onClose} />
      )}
    </PdfDialog>
  )
}

function Contents({
  folderId,
  projectId,
  onClose,
}: {
  folderId: string
  projectId: string
  onClose(): void
}) {
  const { library } = usePlatform()
  const run = useMemo<FamilyToBookRun>(
    () => ({ editor: sharedSetEditor(library), link: () => estimateLinkSource() }),
    [library],
  )
  const [preview, setPreview] = useState<FamilyToBookPreview | null>(null)
  const [parentId, setParentId] = useState<string | undefined>(undefined)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    void previewFamilyToBook(run, projectId, { folderId, parentId }).then((next) => {
      if (current) setPreview(next)
    })
    return () => {
      current = false
    }
  }, [run, projectId, folderId, parentId])
  const add = async () => {
    setBusy(true)
    const outcome = await addFamilyToBook(run, projectId, { folderId, parentId, note })
    setBusy(false)
    if ('refusal' in outcome) return setError(outcome.refusal)
    toast.success(
      outcome.status === 'added'
        ? `Added ${preview?.familyName} to ${outcome.bookName}.`
        : `Sent a change request to the editors of “${outcome.bookName}”. The family stays this project’s until they accept it.`,
    )
    onClose()
  }
  const places = preview?.places ?? []
  return (
    <>
      <PdfDialogBody>
        {preview?.refusal && <Notice tone="neutral">{preview.refusal}</Notice>}
        <FieldPanel orientation="horizontal" defaultLabelWidth={100}>
          {preview?.bookName && (
            <FieldPanelRow title="Cost book">
              <span className="text-sm">{preview.bookName}</span>
            </FieldPanelRow>
          )}
          {places.length > 0 && (
            <FieldPanelRow title="Goes in">
              <Select value={parentId ?? preview?.parent?.id ?? ''} onValueChange={setParentId}>
                <SelectTrigger size="xs" aria-label="Goes in" className="w-full min-w-0">
                  <SelectValue placeholder="Choose a tab" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {places.map((place) => (
                    <SelectItem key={place.id} value={place.id}>
                      {place.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldPanelRow>
          )}
          <FieldPanelRow title="Note" description="For the book’s editors, if it lists any.">
            <Textarea
              aria-label="Note"
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </FieldPanelRow>
        </FieldPanel>
        {!!preview?.leftOut.length && (
          <div className="mt-2 text-xs" data-testid="family-to-book-left-out">
            <p className="text-muted-foreground">Stays on this project:</p>
            <ul className="list-disc ps-4">
              {preview.leftOut.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          </div>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel="Add to the book"
        submitDisabled={busy || !preview || !!preview.refusal}
        onSubmit={() => void add()}
      />
    </>
  )
}
