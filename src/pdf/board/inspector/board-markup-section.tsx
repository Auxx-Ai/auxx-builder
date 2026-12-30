/**
 * The board's markups in the Inspector: the PDF's own `PdfMarkupInspector` on the board page
 * document (`boardPageDocument`), each edit one board undo step through the runner
 * (`boardRunCommand`, BA4). A board has no layers, statuses or groups (Q3): those rows are not
 * shown (`board`). While a text box's text is typed in place, its Text section formats the selected
 * characters through the open editor.
 */
import { PdfMarkupInspector } from '../../inspector/markup-inspector'
import { boardPageDocument, boardRunCommand } from '../board-page-document'
import { useBoardEditingText } from '../use-board-pdf-tools'
import type { BoardInspectorMarkupSlotInput } from './board-inspector'

export function BoardMarkupSection({ board, store, ids, units }: BoardInspectorMarkupSlotInput) {
  const editing = useBoardEditingText(store)
  return (
    <PdfMarkupInspector
      document={boardPageDocument(board)}
      markupIds={ids}
      run={boardRunCommand(store)}
      units={units}
      editingTextMarkupId={editing}
      board
    />
  )
}
