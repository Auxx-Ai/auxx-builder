/**
 * The board's right-click menu, on the app's context menu (`src/ui/components/context-menu.tsx`, as
 * the PDF app's markup menu):
 *
 * - on an item (selected first when it was not): the selection bar's commands
 *   (`resolveBoardSelectionBar`), switches as check items with Mixed, Align to edge as a submenu;
 * - on empty board (the selection cleared): Select all, Fit board and Export. Boards have no
 *   clipboard yet, so no Paste.
 *
 * Each entry runs after the menu has closed, so its undo step and render follow the close.
 */
import { Fragment } from 'react'
import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '../../ui/components/context-menu'
import { BOARD_BAR_KEYS, type BoardBarEntry, boardBarCommandLabel } from './board-bar-model'
import { actionIcon } from '../../ui/colour-icons/action-icon'
import { BOARD_BAR_ICON_SIZE, BOARD_BAR_ICONS } from './board-selection-bar'
import type { BoardCommands } from './use-board-commands'

/** Runs after the menu has closed. */
const later = (run: () => void) => () => window.setTimeout(run, 0)

/** Entries after which a separator goes (groups as in the bar). */
const SEPARATE_AFTER = new Set(['pin', 'align-edge', 'open-source', 'compare', 'set-board-style'])

export interface BoardContextMenuProps {
  commands: BoardCommands
  /** The board has items (Select all, Export). */
  hasItems: boolean
  onFit(): void
  onExport(): void
}

export function BoardContextMenu(props: BoardContextMenuProps) {
  const { commands } = props
  const model = commands.bar.model
  return (
    <ContextMenuContent
      className="min-w-52"
      data-testid="board-context-menu"
      data-board-context-menu={model ? (model.kind ?? 'mixed') : 'board'}
    >
      {model ? (
        model.commands.map((entry, index) => (
          <Fragment key={entry.id}>
            {index > 0 && entry.id === 'delete' && <ContextMenuSeparator />}
            <Entry entry={entry} count={model.items.length} commands={commands} />
            {SEPARATE_AFTER.has(entry.id) && index < model.commands.length - 1 && (
              <ContextMenuSeparator />
            )}
          </Fragment>
        ))
      ) : (
        <>
          <ContextMenuItem disabled={!props.hasItems} onSelect={later(commands.items.selectAll)}>
            {actionIcon('select-all', BOARD_BAR_ICON_SIZE)}
            Select all
            <ContextMenuShortcut>⌘/Ctrl A</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={later(props.onFit)}>
            {actionIcon('layout-single', BOARD_BAR_ICON_SIZE)}
            Fit board
            <ContextMenuShortcut>ZF</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!props.hasItems} onSelect={later(props.onExport)}>
            {actionIcon('export-project', BOARD_BAR_ICON_SIZE)}
            Export…
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )
}

function Entry({
  entry,
  count,
  commands,
}: {
  entry: BoardBarEntry
  count: number
  commands: BoardCommands
}) {
  const label = boardBarCommandLabel(entry, count, commands.references.count)
  const disabled = !!entry.disabledReason
  const icon = actionIcon(BOARD_BAR_ICONS[entry.id], BOARD_BAR_ICON_SIZE)
  const key = BOARD_BAR_KEYS[entry.id]
  const shortcut = key ? <ContextMenuShortcut>{key}</ContextMenuShortcut> : null
  const run = later(() => commands.bar.run(entry.id))
  if (entry.id === 'align-edge')
    return (
      <ContextMenuSub>
        <ContextMenuSubTrigger disabled={disabled} title={entry.disabledReason ?? undefined}>
          {icon}
          {label}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem onSelect={later(() => commands.layout.alignToEdge('outside'))}>
            Outside the plan
          </ContextMenuItem>
          <ContextMenuItem onSelect={later(() => commands.layout.alignToEdge('inside'))}>
            Inside the plan
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
    )
  if (entry.toggle)
    return (
      <ContextMenuCheckboxItem
        checked={entry.toggle === 'mixed' ? 'indeterminate' : entry.toggle === 'on'}
        disabled={disabled}
        title={entry.disabledReason ?? undefined}
        data-board-menu-command={entry.id}
        onSelect={run}
      >
        {label}
        {shortcut}
      </ContextMenuCheckboxItem>
    )
  return (
    <ContextMenuItem
      variant={entry.id === 'delete' ? 'destructive' : undefined}
      disabled={disabled}
      title={entry.disabledReason ?? undefined}
      data-board-menu-command={entry.id}
      onSelect={run}
    >
      {icon}
      {label}
      {shortcut}
    </ContextMenuItem>
  )
}
