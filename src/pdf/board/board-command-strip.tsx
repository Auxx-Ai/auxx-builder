/**
 * A board tab's strip of commands: only what acts on the whole board. The board's name, type and
 * subject (its save state is the status bar's, BW5); the board's own tools (Connector, Perimeter
 * strip; with their keys, `src/pdf/app/board-actions.ts`); Clip plan and the References panel's
 * toggle (`BoardReferencesControls`); Export; Update all (DB12). Select and the PDF markup tools a
 * board runs (`BOARD_PDF_TOOLS`), zoom and Fit are the app toolbar's, which runs them on the board
 * tab. What acts on the selection is in the selection bar (`board-selection-bar.tsx`). The board's
 * settings (revisions, connector style) are edited in the Inspector's board header
 * (`inspector/board-header-section.tsx`).
 */
import { LayoutDashboard } from 'lucide-react'
import { actionIcon } from '../../ui/colour-icons/action-icon'
import type { BoardDocument } from '../../board/document'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import { renamedSubject } from './board-recipes'
import type { BoardStore } from './board-store'
import { BoardReferencesControls } from './board-references-controls'
import { BoardTypeChip } from './board-type-chip'
import { setBoardSubject, setBoardType } from './edits'
import type { BoardCommands } from './use-board-commands'

export interface BoardCommandStripProps {
  board: BoardDocument
  store: BoardStore
  commands: BoardCommands
}

export function BoardCommandStrip(props: BoardCommandStripProps) {
  const { board, store, commands } = props
  const { tools, versions } = commands
  return (
    <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1 text-sm">
      <LayoutDashboard className="size-4 text-muted-foreground" aria-hidden />
      <span className="truncate font-medium" data-board-name="">
        {board.name}
      </span>
      <BoardTypeChip
        type={board.type}
        subject={board.subject}
        onType={(type) => store.run(setBoardType(type), 'Board type')}
        onSubjectName={(name) =>
          board.subject &&
          store.run(setBoardSubject(renamedSubject(board.subject, name)), 'Rename subject')
        }
      />
      <div className="ml-auto flex items-center gap-0.5">
        <IconButton
          label="Connector"
          size="icon-xs"
          aria-pressed={tools.tool === 'connector'}
          variant={tools.tool === 'connector' ? 'secondary' : 'ghost'}
          disabledReason={
            board.items.some((item) => item.kind === 'clip') ? undefined : 'Place two clips first'
          }
          onClick={() => tools.toggleTool('connector')}
        >
          {actionIcon('polyline', 14)}
        </IconButton>
        <IconButton
          label="Perimeter strip"
          tooltip="Perimeter strip: pick a chain of edges on a plan clip (click the corners; click the first to close, double-click or Enter to end open; Alt-click a zone or area takes its outline), unrolled into a band with its lengths"
          size="icon-xs"
          aria-pressed={tools.tool === 'strip'}
          variant={tools.tool === 'strip' ? 'secondary' : 'ghost'}
          data-board-strip-tool=""
          disabledReason={
            board.items.some((item) => item.kind === 'clip') ? undefined : 'Place a plan clip first'
          }
          onClick={() => tools.toggleTool('strip')}
        >
          {actionIcon('board-strip', 14)}
        </IconButton>
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        <BoardReferencesControls commands={commands} />
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        <IconButton
          label="Export board"
          tooltip="Export the board or the selection as PNG or PDF"
          disabledReason={board.items.length ? undefined : 'The board is empty'}
          size="icon-xs"
          onClick={() => commands.exporting.setOpen(true)}
        >
          {actionIcon('export-project', 14)}
        </IconButton>
        {versions.newer.length > 0 && !versions.following && (
          <>
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            <Button variant="ghost" size="xs" data-board-update-all="" onClick={versions.updateAll}>
              {actionIcon('reload-links', 14)}
              Update all ({versions.newer.length})
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
