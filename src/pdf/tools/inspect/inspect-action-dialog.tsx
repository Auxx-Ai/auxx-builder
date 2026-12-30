import { useState } from 'react'
import { Input } from '../../../ui/components/input'
import { Textarea } from '../../../ui/components/textarea'
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../../../ui/document-dialog-parts'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'

export interface InspectActionDialogProps {
  title: string
  description: string
  /** The reading corrected (`Mark`, `Thickness (mm)`), one line; absent: a description to write. */
  fieldLabel?: string
  defaultValue?: string
  submitLabel: string
  onSubmit(text: string): void | Promise<void>
  onClose(): void
}

/** Confirmation contains the actual value and source description before a document write. */
export function InspectActionDialog(props: InspectActionDialogProps) {
  const [text, setText] = useState(props.defaultValue ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (busy || !text.trim()) return
    setBusy(true)
    setError(null)
    try {
      await props.onSubmit(text.trim())
      props.onClose()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The change could not be saved.')
      setBusy(false)
    }
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose()
      }}
      title={props.title}
      description={props.description}
    >
      <DocumentDialogBody>
        {props.fieldLabel ? (
          <FieldPanel orientation="horizontal">
            <FieldPanelRow title={props.fieldLabel}>
              <Input
                aria-label={props.fieldLabel}
                autoFocus
                value={text}
                disabled={busy}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  void submit()
                }}
              />
            </FieldPanelRow>
          </FieldPanel>
        ) : (
          <Textarea
            aria-label="Description"
            autoFocus
            placeholder="What is wrong here"
            value={text}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </DocumentDialogBody>
      <DocumentDialogActions
        error={error}
        onCancel={props.onClose}
        submitLabel={props.submitLabel}
        onSubmit={() => void submit()}
        submitDisabled={!text.trim()}
        busy={busy}
      />
    </DocumentDialog>
  )
}
