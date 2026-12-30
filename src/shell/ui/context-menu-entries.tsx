import { Fragment, type ReactNode } from 'react'
import { SquareTerminal } from 'lucide-react'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import { type MenuEntry, submenuLabel } from '../actions/menu-structure'
import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '../../ui/components/context-menu'
import type { MenuCommand } from './application-menu'
import { coarsePointer } from '../../ui/lib/coarse-pointer'
import { MenuShortcut } from './help-menu-search'
import { ActionLabel, MenuIcon } from './menu-labels'

/** A checkbox or radio entry runs with the menu left open, as in the menu bar. */
const toggle = (action: MenuCommand, event: Event) => {
  event.preventDefault()
  if (!action.disabled) action.run()
}

/**
 * One entry: a checkbox item, or an item with its shortcut (running after the menu closed), each
 * with the command's icon in the 16 px icon column (CI6).
 */
export function ContextMenuCommandItem({ action }: { action: MenuCommand }) {
  return action.checked !== undefined ? (
    <ContextMenuCheckboxItem
      checked={action.checked}
      disabled={action.disabled}
      onSelect={(event) => toggle(action, event)}
    >
      <MenuIcon icon={action.icon} />
      <span className="min-w-0 flex-1">{action.label}</span>
      {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
    </ContextMenuCheckboxItem>
  ) : (
    <ContextMenuItem disabled={action.disabled} onSelect={() => window.setTimeout(action.run, 0)}>
      <MenuIcon icon={action.icon} />
      <ActionLabel action={action} />
      {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
    </ContextMenuItem>
  )
}

/**
 * The entries of a right-click menu over an app's commands (the building editor's and the PDF
 * app's): items, checkbox items, and submenus with their radio groups. Each app sorts its own
 * commands into entries; `entry` draws one itself where it answers (the design's Paste submenu).
 */
export function ContextMenuEntries<A extends MenuCommand>({
  entries,
  entry,
}: {
  entries: readonly MenuEntry<A>[]
  entry?: (action: A) => ReactNode | undefined
}) {
  return entries.map(({ action, submenu, items, separator }) => (
    <Fragment key={action.id}>
      {separator && <ContextMenuSeparator />}
      {submenu ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <MenuIcon />
            {submenu.title}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {submenu.radio ? (
              <ContextMenuRadioGroup value={items.find((item) => item.checked)?.id}>
                {items.map((item) => (
                  <ContextMenuRadioItem
                    key={item.id}
                    value={item.id}
                    disabled={item.disabled}
                    onSelect={(event) => toggle(item, event)}
                  >
                    {submenuLabel(submenu, item)}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            ) : (
              items.map((item, index) => (
                <Fragment key={item.id}>
                  {item.separator && index > 0 && <ContextMenuSeparator />}
                  <ContextMenuCommandItem action={item} />
                </Fragment>
              ))
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : (
        (entry?.(action) ?? <ContextMenuCommandItem action={action} />)
      )}
    </Fragment>
  ))
}

/** The longest wait for a closing menu (its exit animation) before running anyway. */
const MENU_CLOSE_WAIT_MS = 1000

/**
 * Runs `run` once no menu is left in `doc` (the menu's window's): a closing menu stays mounted for
 * its exit animation and gives the focus back to the canvas when it unmounts, which would blur (and
 * close) the command line opened before that.
 */
function afterMenusClosed(doc: Document, run: () => void) {
  const win = ownerWindow(doc)
  const start = performance.now()
  const step = () => {
    if (doc.querySelector('[role="menu"]') && performance.now() - start < MENU_CLOSE_WAIT_MS) {
      win.requestAnimationFrame(step)
      return
    }
    // One more frame: the focus is given back as the menu unmounts.
    win.requestAnimationFrame(run)
  }
  win.requestAnimationFrame(step)
}

/**
 * The right-click menu's Command row (`/`, the menu's `command` variant): opens the command line
 * at the right-click once the menu has closed.
 */
export function ContextMenuCommandLineItem({ onOpen }: { onOpen: () => void }) {
  if (coarsePointer()) return null
  return (
    <ContextMenuItem
      variant="command"
      data-testid="context-menu-command-line"
      onSelect={(event) => afterMenusClosed(ownerDocument(event), onOpen)}
    >
      <MenuIcon icon={SquareTerminal} />
      <span className="min-w-0 flex-1">Command…</span>
      <MenuShortcut shortcut="/" />
    </ContextMenuItem>
  )
}
