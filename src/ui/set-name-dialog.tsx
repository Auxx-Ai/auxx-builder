/**
 * A name for a set folder (New folder…, Move to new folder…, Rename folder… of the Set tree in
 * every app, `set-members-tree.tsx`; a set is renamed in the Sets dialog). Moved from
 * `src/pdf/project/set-dialogs.tsx`.
 */
import { useState } from 'react'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from './document-dialog-parts'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanel, FieldPanelRow } from './field-panel'

/** A name for New folder and Rename folder (the panel's row menus; a set is renamed in the Sets dialog). */
export function SetNameDialog({
  title,
  description,
  label,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  title: string
  description: string
  /** The field's accessible name. */
  label: string
  initial: string
  submitLabel: string
  onSubmit: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial)
  const submit = () => {
    if (name.trim()) onSubmit(name.trim())
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={title}
      description={description}
    >
      <DocumentDialogBody>
        <FieldPanel orientation="horizontal" defaultLabelWidth={90} className="px-1.5 py-0.5">
          <FieldPanelRow title="Name">
            <FieldInputAdapter
              aria-label={label}
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.target.select()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submit()
                }
              }}
            />
          </FieldPanelRow>
        </FieldPanel>
      </DocumentDialogBody>
      <DocumentDialogActions
        onCancel={onCancel}
        submitLabel={submitLabel}
        submitDisabled={!name.trim()}
        onSubmit={submit}
      />
    </DocumentDialog>
  )
}
