import type { ReactNode } from 'react'
import type {
  ClosedEntry,
  TabDropSide,
  TabSplit,
  WorkspaceOperations,
  WorkspaceState,
  WorkspaceTile,
} from '../../workspace/contracts'
import {
  closedTabSet,
  closedTabs,
  reopenEntry,
  splitRefusal,
  tabCloseGroups,
  tabSetCloseGroups,
  tabSetSplitRefusal,
} from '../../workspace/tab-commands'
import { dropRefusal } from '../../workspace/tab-drop'
import { tabSetLead } from '../../workspace/tab-set'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '../../../ui/components/context-menu'
import type { TileWindowController } from './tile-window'
import type { TileWindowCommand } from './tile-window-commands'

/** An entry; `reason` disables it and is shown under its label. */
function Entry({
  reason,
  disabled,
  onSelect,
  children,
}: {
  reason?: string | null
  disabled?: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <ContextMenuItem
      disabled={disabled || !!reason}
      title={reason ?? undefined}
      // Runs after the menu closed, as the other context menus' entries do.
      onSelect={() => window.setTimeout(onSelect, 0)}
    >
      <span className="flex flex-col">
        {children}
        {reason && (
          <span className="max-w-56 whitespace-normal text-xs text-muted-foreground">{reason}</span>
        )}
      </span>
    </ContextMenuItem>
  )
}

/**
 * A tab's right-click menu in every app's workspace (`tab-commands.ts`): Close and Close others,
 * Split right and down, Duplicate tab and Duplicate in new tile where the app copies the tab, Move to tile,
 * Maximize, Reopen closed tab; where the app opens tile windows (TW5), Move to new window and
 * Duplicate in new window, and in a tile window Move to main window. Entries the app's operations
 * lack are left out; `onClosing` is told which tabs close before they do (for Reopen closed tab),
 * and closing every tab of the tile is `onCloseTile`, the tile `x`'s action (tile close, TC6, TC7).
 * `state` and `operations` are the tab's window's (`windowLayout`): its tiles, its splits.
 *
 * With `selection`, the tab is one of several selected tabs of its tile (tab multi-select, TMSQ5)
 * and the menu acts on all of them: a "N tabs" header, Close N tabs (one Reopen entry, TMSQ7),
 * Close other tabs in tile, Close all other tabs, Split right and down, Move to new tile, Move to
 * tile, Move to new or main window (the set moves together by `operations.moveTabs`, led by
 * `tabSetLead`; left out where the app lacks it) and Reopen closed tab.
 */
export function WorkspaceTabMenu({
  state,
  operations,
  presentationId,
  tileName,
  closed,
  onClosing,
  closeRefusal,
  onCloseTile,
  windows,
  inTileWindow,
  selection,
  children,
}: {
  state: WorkspaceState
  operations: WorkspaceOperations
  presentationId: string
  /** A tile's name in Move to tile: its number, or the bottom tile, and its shown tab's name. */
  tileName: (tileId: string) => string
  /** Closed tabs and tiles, the last closed last; those open again are passed over. */
  closed: readonly ClosedEntry[]
  onClosing: (tabs: ClosedEntry[]) => void
  /** Why the tab's whole tile cannot close (TC17), or null. */
  closeRefusal: string | null
  /** Closes the tab's whole tile, as its `x` does. */
  onCloseTile: () => void
  /** The tile window commands; null where the app opens no tile windows. */
  windows: TileWindowController | null
  /** The tab is in a tile window: Move to main window is offered. */
  inTileWindow: boolean
  /** The selected tabs the tab is one of, in tile order (`tabSetOf`); null: the tab alone. */
  selection: readonly string[] | null
  children: ReactNode
}) {
  const tile = state.tiles.find((entry) => entry.presentationIds.includes(presentationId))
  const set = tile && selection && selection.length > 1 ? selection : null
  const close = (ids: readonly string[]) => {
    if (!ids.length) return
    if (tile?.presentationIds.every((id) => ids.includes(id))) return onCloseTile()
    onClosing(closedTabs(state, ids))
    if (operations.closePresentations) operations.closePresentations(ids)
    else for (const id of ids) operations.closePresentation(id)
  }
  const groups = tabCloseGroups(state, presentationId)
  const inStrip = !!tile && tile.id === state.strip?.tileId
  const split = (direction: TabSplit, duplicate = false) =>
    operations.splitPresentation?.(presentationId, direction, duplicate)
  /** Split left and Split up: as a drop on that edge of the tab's tile (DZ12). */
  const edge = (side: TabDropSide) => ({ tileId: tile?.id ?? null, windowId: null, side })
  const reopen = reopenEntry(closed, state.presentations)
  const reopenEntryItem = operations.restorePresentation && (
    <Entry
      disabled={!reopen}
      onSelect={() => {
        if (!reopen) return
        if ('batch' in reopen) {
          // Each restore reads the latest workspace, so the set comes back tab by tab, each at
          // its place (lowest index first); tabs open again are passed over.
          for (const tab of reopen.batch)
            if (!state.presentations[tab.presentation.id]) operations.restorePresentation!(tab)
        } else if ('tabs' in reopen) operations.restoreTile?.(reopen)
        else operations.restorePresentation!(reopen)
      }}
    >
      Reopen closed tab
    </Entry>
  )
  const maximized = !!tile && state.maximizedTileId === tile.id
  /** A tile window command's entry, where it is offered for this tab. */
  const windowEntry = (command: TileWindowCommand, label: string) => {
    const reason = windows?.reason(command, presentationId)
    if (reason === undefined) return null
    return (
      <Entry reason={reason} onSelect={() => windows!.run(command, presentationId)}>
        {label}
      </Entry>
    )
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        // A tab's menu only: never a surface's menu around it.
        onContextMenu={(event) => event.stopPropagation()}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent data-testid="workspace-tab-menu">
        {set ? (
          <TabSetEntries
            state={state}
            operations={operations}
            tile={tile!}
            ids={set}
            tileName={tileName}
            onClosing={onClosing}
            closeRefusal={closeRefusal}
            onCloseTile={onCloseTile}
            windows={windows}
            inTileWindow={inTileWindow}
            presentationId={presentationId}
            inStrip={inStrip}
          />
        ) : (
          <>
            <Entry
              reason={tile?.presentationIds.length === 1 ? closeRefusal : null}
              onSelect={() => close([presentationId])}
            >
              Close
            </Entry>
            <Entry disabled={!groups.others.length} onSelect={() => close(groups.others)}>
              Close other tabs in tile
            </Entry>
            {!inStrip && (
              <Entry disabled={!groups.everywhere.length} onSelect={() => close(groups.everywhere)}>
                Close all other tabs
              </Entry>
            )}
            <Entry disabled={!groups.right.length} onSelect={() => close(groups.right)}>
              Close tabs to the right
            </Entry>
            <Entry reason={closeRefusal} onSelect={() => close(groups.tile)}>
              Close all in tile
            </Entry>
            <ContextMenuSeparator />
            {operations.duplicatePresentation && operations.canDuplicate?.(presentationId) && (
              <Entry onSelect={() => operations.duplicatePresentation!(presentationId)}>
                Duplicate tab
              </Entry>
            )}
            {operations.splitPresentation && (
              <>
                <Entry
                  reason={splitRefusal(state, presentationId, 'right')}
                  onSelect={() => split('right')}
                >
                  Split right
                </Entry>
                <Entry
                  reason={splitRefusal(state, presentationId, 'down')}
                  onSelect={() => split('down')}
                >
                  Split down
                </Entry>
                {operations.dropPresentation && tile && (
                  <>
                    <Entry
                      reason={dropRefusal(state, presentationId, edge('left'))}
                      onSelect={() => operations.dropPresentation!(presentationId, edge('left'))}
                    >
                      Split left
                    </Entry>
                    <Entry
                      reason={dropRefusal(state, presentationId, edge('top'))}
                      onSelect={() => operations.dropPresentation!(presentationId, edge('top'))}
                    >
                      Split up
                    </Entry>
                  </>
                )}
                {operations.canDuplicate?.(presentationId) && (
                  <Entry
                    reason={splitRefusal(state, presentationId, 'new', true)}
                    onSelect={() => split('new', true)}
                  >
                    Duplicate in new tile
                  </Entry>
                )}
                <Entry
                  reason={splitRefusal(state, presentationId, 'new')}
                  onSelect={() => split('new')}
                >
                  Move to new tile
                </Entry>
              </>
            )}
            {windows && (
              <>
                {windowEntry('move-to-new-window', 'Move to new window')}
                {windowEntry('duplicate-in-new-window', 'Duplicate in new window')}
                {inTileWindow && windowEntry('move-to-main-window', 'Move to main window')}
              </>
            )}
            <ContextMenuSub>
              <ContextMenuSubTrigger disabled={state.tiles.length < 2}>
                Move to tile
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {state.tiles
                  .filter((entry) => entry !== tile)
                  .map((entry) => (
                    <Entry
                      key={entry.id}
                      onSelect={() => operations.movePresentation(presentationId, entry.id)}
                    >
                      {tileName(entry.id)}
                    </Entry>
                  ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
            <Entry
              disabled={!tile || state.tiles.length < 2}
              onSelect={() => {
                operations.activate(presentationId, 'header')
                operations.maximize(maximized ? null : tile!.id)
              }}
            >
              {maximized ? 'Restore tiles' : 'Maximize tile'}
            </Entry>
          </>
        )}
        {set && <ContextMenuSeparator />}
        {reopenEntryItem}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * The entries of the menu of several selected tabs `ids` of `tile` (TMSQ5); `presentationId` is the
 * right-clicked one. Close, Close tabs to the right, the duplicates, Split left and up and Maximize
 * are left out.
 */
function TabSetEntries({
  state,
  operations,
  tile,
  ids,
  presentationId,
  tileName,
  onClosing,
  closeRefusal,
  onCloseTile,
  windows,
  inTileWindow,
  inStrip,
}: {
  state: WorkspaceState
  operations: WorkspaceOperations
  tile: WorkspaceTile
  ids: readonly string[]
  presentationId: string
  tileName: (tileId: string) => string
  onClosing: (tabs: ClosedEntry[]) => void
  closeRefusal: string | null
  onCloseTile: () => void
  windows: TileWindowController | null
  inTileWindow: boolean
  inStrip: boolean
}) {
  const lead = tabSetLead(tile.displayedPresentationId, ids)
  const wholeTile = tile.presentationIds.every((id) => ids.includes(id))
  const groups = tabSetCloseGroups(state, ids)
  const closeSet = () => {
    if (wholeTile) return onCloseTile()
    onClosing([closedTabSet(state, ids)])
    if (operations.closePresentations) operations.closePresentations(ids)
    else for (const id of ids) operations.closePresentation(id)
  }
  /** Closes tabs outside the set, one Reopen entry each, as the single tab's menu does. */
  const closeOthers = (others: readonly string[]) => {
    if (!others.length) return
    onClosing(closedTabs(state, others))
    if (operations.closePresentations) operations.closePresentations(others)
    else for (const id of others) operations.closePresentation(id)
  }
  const moveTabs = operations.moveTabs
  const splitEntry = (split: TabSplit, label: string) => (
    <Entry
      reason={tabSetSplitRefusal(state, ids, lead, split)}
      onSelect={() => moveTabs!(ids, lead, { kind: 'split', split })}
    >
      {label}
    </Entry>
  )
  const windowEntry = (command: TileWindowCommand, label: string) => {
    const reason = windows?.reason(command, lead)
    if (reason === undefined) return null
    return (
      <Entry
        reason={reason}
        onSelect={() => windows!.run(command, presentationId, undefined, { ids, lead })}
      >
        {label}
      </Entry>
    )
  }
  return (
    <>
      <ContextMenuLabel>{`${ids.length} tabs`}</ContextMenuLabel>
      <ContextMenuSeparator />
      <Entry reason={wholeTile ? closeRefusal : null} onSelect={closeSet}>
        {`Close ${ids.length} tabs`}
      </Entry>
      <Entry disabled={!groups.others.length} onSelect={() => closeOthers(groups.others)}>
        Close other tabs in tile
      </Entry>
      {!inStrip && (
        <Entry disabled={!groups.everywhere.length} onSelect={() => closeOthers(groups.everywhere)}>
          Close all other tabs
        </Entry>
      )}
      {moveTabs && (
        <>
          <ContextMenuSeparator />
          {splitEntry('right', 'Split right')}
          {splitEntry('down', 'Split down')}
          {splitEntry('new', 'Move to new tile')}
          {windows && (
            <>
              {windowEntry('move-to-new-window', 'Move to new window')}
              {inTileWindow && windowEntry('move-to-main-window', 'Move to main window')}
            </>
          )}
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={state.tiles.length < 2}>
              Move to tile
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {state.tiles
                .filter((entry) => entry !== tile)
                .map((entry) => (
                  <Entry
                    key={entry.id}
                    onSelect={() => moveTabs(ids, lead, { kind: 'tile', tileId: entry.id })}
                  >
                    {tileName(entry.id)}
                  </Entry>
                ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        </>
      )}
    </>
  )
}
