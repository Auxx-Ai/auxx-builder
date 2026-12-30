/**
 * The Inspector's Dimension text group (keeping pdf-dimension-edit.md DE12): shown while a selected
 * dimension's label without its value was written at another value than it measures now, with the
 * stale guard's note, Keep text and Add value. Each is one undoable command over every selected
 * dimension. The label itself is the Text section's Label field.
 */
import { AlertTriangle } from 'lucide-react'
import { Button } from '../../ui/components/button'
import { FieldNote, FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { addDimensionValueMutation, keepDimensionTextMutation } from '../commands/dimension-text'
import type { PdfDimensionTextFieldStates } from './measurement-fields'
import type { PdfRunCommand } from './run-command'

export interface PdfDimensionTextSectionProps {
  fields: PdfDimensionTextFieldStates
  readOnly: boolean
  run: PdfRunCommand
}

export function PdfDimensionTextSection({ fields, readOnly, run }: PdfDimensionTextSectionProps) {
  const { ids, stale } = fields
  if (!stale) return null
  return (
    <InspectorSection title="Dimension text">
      <FieldNote
        role="status"
        data-dimension-text-stale=""
        className="flex items-center gap-1.5 text-[var(--severity-warning-fg)]"
      >
        <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
        {stale}
      </FieldNote>
      <FieldPanelRow title="">
        <div className="flex w-full gap-1">
          <Button
            variant="ghost"
            size="xs"
            disabled={readOnly}
            onClick={() => run(keepDimensionTextMutation(ids))}
          >
            Keep text
          </Button>
          <Button
            variant="ghost"
            size="xs"
            disabled={readOnly}
            onClick={() => run(addDimensionValueMutation(ids))}
          >
            Add value
          </Button>
        </div>
      </FieldPanelRow>
    </InspectorSection>
  )
}
