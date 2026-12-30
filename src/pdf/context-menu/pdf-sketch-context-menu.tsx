/**
 * The right-click menu while a sketch session runs: the node and edge entries of the point or line
 * of the sketch under the right-click (Insert vertex, Delete node, Make arc or Straighten, Delete
 * edge; on a selected node also Connect and Merge points), each sent to the session as one step of
 * its own undo. Away from the sketch it says where to right-click.
 */
import { ContextMenuCommandLineItem } from '../../shell/ui/context-menu-entries'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from '../../ui/components/context-menu'

export interface PdfSketchContextMenuEntry {
  id: string
  label: string
  /** Its key, shown at the right (Connect's `J`). */
  shortcut?: string
  /** Why it is greyed now (Connect without two nodes selected), or absent. */
  disabledReason?: string | null
  run(): void
}

/** Runs after the menu has closed, so the session's step and its render follow the close. */
const later = (run: () => void) => () => window.setTimeout(run, 0)

export const SKETCH_MENU_EMPTY = 'Right-click a point or a line of the sketch.'

export function PdfSketchContextMenu({
  entries,
  onCommandLine,
}: {
  entries: readonly PdfSketchContextMenuEntry[]
  /** Opens the command line at the right-click (`/`), first in the menu; absent: none. */
  onCommandLine?: () => void
}) {
  return (
    <ContextMenuContent data-testid="pdf-context-menu" data-pdf-context-menu="sketch">
      {onCommandLine && (
        <>
          <ContextMenuCommandLineItem onOpen={onCommandLine} />
          <ContextMenuSeparator />
        </>
      )}
      {entries.length ? (
        entries.map((entry) => (
          <ContextMenuItem
            key={entry.id}
            variant={entry.id.startsWith('delete') ? 'destructive' : undefined}
            disabled={!!entry.disabledReason}
            title={entry.disabledReason ?? undefined}
            data-sketch-menu-entry={entry.id}
            onSelect={later(entry.run)}
          >
            {entry.label}
            {entry.shortcut && <ContextMenuShortcut>{entry.shortcut}</ContextMenuShortcut>}
          </ContextMenuItem>
        ))
      ) : (
        <ContextMenuItem disabled>{SKETCH_MENU_EMPTY}</ContextMenuItem>
      )}
    </ContextMenuContent>
  )
}
