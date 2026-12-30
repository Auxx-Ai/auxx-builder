/**
 * Reset label position in the Inspector: shown while a selected markup's label was moved; one
 * undoable command over every such markup.
 */
import { Button } from '../../ui/components/button'
import { FieldPanelRow } from '../../ui/field-panel'
import { resetLabelPositionMutation } from '../commands/label-position'
import type { PdfMarkup } from '../model/markup'
import type { PdfRunCommand } from './run-command'

export interface PdfLabelPositionRowProps {
  markups: readonly PdfMarkup[]
  readOnly: boolean
  run: PdfRunCommand
}

export function PdfLabelPositionRow({ markups, readOnly, run }: PdfLabelPositionRowProps) {
  const moved = markups.filter((markup) => markup.labelOffset).map((markup) => markup.id)
  if (!moved.length) return null
  return (
    <FieldPanelRow title="">
      <Button
        variant="ghost"
        size="xs"
        disabled={readOnly}
        data-reset-label-position=""
        onClick={() => run(resetLabelPositionMutation(moved))}
      >
        Reset label position
      </Button>
    </FieldPanelRow>
  )
}
