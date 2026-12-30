/**
 * Conditions › Bring into project… (Bring into project): this PDF's own conditions, folders and
 * category sets copied into its project's takeoff setup, matching by name; each clash with Keep
 * existing (the PDF's stays This PDF only), Replace (the PDF's settings on the project's condition;
 * Merge for a category set) or Rename, as a template's clash list; and the Summary setup, Markups
 * List columns and statuses shared or not. One undo step in the PDF (its ids moved onto the
 * project's) and one save of the project.
 */
import { useState } from 'react'
import { toast } from '../../ui/components/sonner'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { TemplateClashChoice } from '../template/apply'
import { BringClashTable } from '../project/bring-clash-table'
import { activeProjectTakeoffSync, type ProjectTakeoffInfo } from '../project/takeoff-sync'
import { bringIntoProjectClashes } from '../project/takeoff-setup'

export interface BringIntoProjectDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  info: ProjectTakeoffInfo
}

export function BringIntoProjectDialog(props: BringIntoProjectDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      size="md"
      title="Bring into project"
      description={`Copy this PDF’s own conditions, families and category sets into ${props.info.projectName}, so every PDF of the project shows them.`}
    >
      {props.open && <Contents {...props} />}
    </PdfDialog>
  )
}

function Contents({ document, info, onOpenChange }: BringIntoProjectDialogProps) {
  const clashes = bringIntoProjectClashes(document, info.project)
  const [choices, setChoices] = useState<ReadonlyMap<string, TemplateClashChoice>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const bring = async () => {
    const sync = activeProjectTakeoffSync()
    if (!sync) return setError('The project is not open.')
    setBusy(true)
    const refusal = await sync.bringIntoProject(document.documentId, choices)
    setBusy(false)
    if (refusal) return setError(refusal)
    toast.success(`Brought into ${info.projectName}.`)
    onOpenChange(false)
  }
  return (
    <>
      <PdfDialogBody>
        {clashes.length === 0 ? (
          <p className="muted text-sm">
            Nothing of this PDF has the name of something in the project: everything is copied as it
            is. Families of the same name and place become the project’s.
          </p>
        ) : (
          <>
            <p className="muted text-sm">
              These have the name of something in the project, or are setup the project may share.
              Families of the same name and place become the project’s; a merged category set keeps
              the project’s properties and values and adds this PDF’s.
            </p>
            <BringClashTable
              clashes={clashes}
              choices={choices}
              setChoices={setChoices}
              storageKey="auxx:pdf-bring-into-project:column-widths"
              scrollClassName="max-h-[50dvh]"
            />
          </>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel="Bring into project"
        submitDisabled={busy}
        onSubmit={() => void bring()}
      />
    </>
  )
}
