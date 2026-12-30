/**
 * The Inspector's Button section (`FA-k`): a push button's Label, Image and Action, with the
 * action's Link (Open link) or Page (Go to page, a page label or number as PDF-5's link targets).
 * The widget Inspector (`FA-e`) hosts it for a selected button and runs `onChange` as its field
 * update (one undo step); the image is chosen by the host (`onChooseImage`: an image put in the
 * asset store, then `onChange` with its id).
 */
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import {
  FORM_BUTTON_ACTION_KINDS,
  FORM_BUTTON_ACTION_LABELS,
  formButtonActionFromInput,
  formButtonActionTarget,
  isFormButtonActionKind,
} from '../forms/buttons'
import type { PdfPage } from '../model/document'
import type { PdfFormButton, PdfFormButtonAction } from '../model/owned-form'
import { type PdfFieldOption, PdfSelectField, PdfTextField } from './fields'

const one = <V,>(value: V) => ({ value, mixed: false })

const ACTION_OPTIONS: readonly PdfFieldOption<PdfFormButtonAction['kind']>[] =
  FORM_BUTTON_ACTION_KINDS.map((kind) => ({ value: kind, label: FORM_BUTTON_ACTION_LABELS[kind] }))

export interface FormButtonSectionProps {
  button: PdfFormButton
  /** The document's pages (Go to page). */
  pages: readonly Pick<PdfPage, 'id' | 'label'>[]
  /** A locked widget or a view-only document. */
  disabled?: boolean
  /** Writes the button (the field update); the refusal, or null. */
  onChange(next: PdfFormButton): string | null
  /** Choose image…: the host picks an image and calls `onChange`; absent: no image control. */
  onChooseImage?(): void
}

/**
 * The button after choosing action `kind`: Reset form and Print at once; Open link and Go to page
 * keep the target when the kind is unchanged, else start on the first page or wait for the address.
 */
export function formButtonWithActionKind(
  button: PdfFormButton,
  kind: PdfFormButtonAction['kind'],
  pages: readonly Pick<PdfPage, 'id' | 'label'>[],
): PdfFormButton | null {
  if (kind === button.action.kind) return button
  if (kind === 'reset' || kind === 'print') return { ...button, action: { kind } }
  if (kind === 'goto') {
    const first = pages[0]
    return first ? { ...button, action: { kind, pageId: first.id } } : null
  }
  return null
}

export function FormButtonSection(props: FormButtonSectionProps) {
  const { button, pages, disabled, onChange } = props
  const { action } = button
  // Open link chosen while the button does something else: the Link row waits for the address.
  const [pendingUri, setPendingUri] = useState(false)
  const kind = pendingUri && action.kind !== 'uri' ? 'uri' : action.kind
  const target = kind === action.kind ? formButtonActionTarget(action, pages) : ''
  return (
    <InspectorSection title="Button">
      <PdfTextField
        label="Label"
        state={one(button.label)}
        disabled={disabled}
        onCommit={(label) => onChange({ ...button, label })}
      />
      {props.onChooseImage && (
        <FieldPanelRow title="Image">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="xs"
              data-testid="pdf-form-button-image"
              disabled={disabled}
              onClick={() => props.onChooseImage?.()}
            >
              {button.imageAssetId ? 'Replace…' : 'Choose…'}
            </Button>
            {button.imageAssetId && (
              <Button
                variant="ghost"
                size="xs"
                disabled={disabled}
                onClick={() => {
                  const { imageAssetId: _, ...rest } = button
                  onChange(rest)
                }}
              >
                Remove
              </Button>
            )}
          </div>
        </FieldPanelRow>
      )}
      <PdfSelectField
        label="Action"
        state={one(kind)}
        options={ACTION_OPTIONS}
        disabled={disabled}
        onCommit={(chosen) => {
          if (!isFormButtonActionKind(chosen)) return null
          setPendingUri(chosen === 'uri' && action.kind !== 'uri')
          const next = formButtonWithActionKind(button, chosen, pages)
          // Open link waits for its address in the Link row.
          return next ? onChange(next) : chosen === 'uri' ? null : 'This PDF has no pages.'
        }}
      />
      {(kind === 'uri' || kind === 'goto') && (
        <PdfTextField
          label={kind === 'uri' ? 'Link' : 'Page'}
          description={
            kind === 'uri'
              ? 'An http, https or mailto address.'
              : 'A page label, or the page number from 1.'
          }
          state={one(target)}
          disabled={disabled}
          onCommit={(text) => {
            const next = formButtonActionFromInput(kind, text, pages)
            if ('error' in next) return next.error
            const refused = onChange({ ...button, action: next })
            if (!refused) setPendingUri(false)
            return refused
          }}
        />
      )}
    </InspectorSection>
  )
}
