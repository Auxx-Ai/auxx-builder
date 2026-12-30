import { Copy, Move, RotateCw, Trash2 } from 'lucide-react'
import { IconButton } from '../../../../ui/components/icon-button'
import { useTouchPointer } from '../../../../ui/lib/pointer-kind'
import type { PdfSelectionBarCommandView } from '../../../selection-bar'

/** The commands a finger has no key for, in the strip's order. */
export const PDF_TOUCH_SELECTION = [
  'modify-move',
  'modify-rotate',
  'modify-copy',
  'delete',
] as const
export type PdfTouchSelectionCommand = (typeof PDF_TOUCH_SELECTION)[number]

const ICONS = {
  'modify-move': Move,
  'modify-rotate': RotateCw,
  'modify-copy': Copy,
  delete: Trash2,
} satisfies Record<PdfTouchSelectionCommand, unknown>

/**
 * Move, Rotate, Copy and Delete of the selected markups in every PDF action bar, in touch mode: the
 * builder's strip (`TouchSelectionActions`) for the PDF's own commands. A command that does not
 * apply is left out; with nothing to delete the whole strip is.
 */
export function PdfTouchSelectionActions({
  command,
}: {
  command(id: PdfTouchSelectionCommand): PdfSelectionBarCommandView | null
}) {
  const touch = useTouchPointer()
  if (!touch) return null
  const remove = command('delete')
  if (!remove || remove.disabledReason) return null
  return (
    <div className="touch-selection-actions" role="group" aria-label="Selection commands">
      {PDF_TOUCH_SELECTION.map((id) => {
        const view = command(id)
        if (!view || view.disabledReason) return null
        const Icon = ICONS[id]
        return (
          <IconButton
            key={id}
            size="icon-xs"
            label={view.label}
            data-touch-action={id}
            onClick={view.run}
          >
            <Icon />
          </IconButton>
        )
      })}
    </div>
  )
}
