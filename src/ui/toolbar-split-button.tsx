import { ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ToolbarItem } from '../shell/actions/registry'
import { MenuIcon } from '../shell/ui/menu-labels'
import { actionIcon } from './colour-icons/action-icon'
import { Button } from './components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { IconButton } from './components/icon-button'
import { Kbd, KbdGroup } from './components/kbd'

/**
 * A split button of the top toolbar's tool row: the toolbar items sharing one `menu` behind one
 * button. The main part runs the last used item (the first until one was used) and looks like any
 * tool button; the arrow opens a menu of every item. Last used is kept per browser session, never
 * in the design.
 */

/** Session storage key: one object, the last used item id per menu id. */
export const TOOLBAR_LAST_USED_KEY = 'auxx-builder-toolbar-last-v1'

/** The arrow's accessible name per menu id; a menu not listed is named by `toolbarMenuLabel`. */
const TOOLBAR_MENU_LABELS: Readonly<Record<string, string>> = {
  'sketch-simplify': 'Ways to simplify',
  annotate: 'More annotation tools',
  'clipboard-copy': 'More copy commands',
  'clipboard-cut': 'More cut commands',
  component: 'More component tools',
  'detail-component': 'More detail component commands',
  'detail-level': 'More detail levels',
  dimension: 'More dimension kinds',
  foundation: 'More foundation kinds',
  group: 'More group commands',
  hide: 'More hide and isolate commands',
  mirror: 'More Mirror tools',
  'pdf-appearance': 'PDF appearance choices',
  revision: 'More revision commands',
  'sketch-mirror': 'More Mirror tools',
  sweep: 'More sweep kinds',
  'view-template': 'More view template commands',
}

/**
 * The arrow's accessible name: the menu's own name, or "More <text> tools" where every item shows
 * the same text (the variants of one tool), or "More tools".
 */
export function toolbarMenuLabel(
  menu: string,
  items: readonly Pick<ToolbarItem, 'text'>[],
): string {
  const named = TOOLBAR_MENU_LABELS[menu]
  if (named) return named
  const text = items[0]?.text
  return text && items.every((item) => item.text === text) ? `More ${text} tools` : 'More tools'
}

/**
 * The item the main part shows: the menu's fixed default where it has one (`menuDefault`, R21),
 * else a pressed item (a tool running, however it was started), else the last used one while the
 * menu still has it, else the first.
 */
export function splitButtonItem<T extends Pick<ToolbarItem, 'id' | 'pressed' | 'menuDefault'>>(
  items: readonly T[],
  lastUsedId: string | null | undefined,
): T | undefined {
  return (
    items.find((item) => item.menuDefault) ??
    items.find((item) => item.pressed) ??
    items.find((item) => item.id === lastUsedId) ??
    items[0]
  )
}

/**
 * The stored last used item ids by menu id. Storage failures and unreadable values give no entry;
 * an entry that is not a string is dropped.
 */
export function readToolbarLastUsed(storage: Pick<Storage, 'getItem'>): Record<string, string> {
  try {
    const value: unknown = JSON.parse(storage.getItem(TOOLBAR_LAST_USED_KEY) ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    )
  } catch {
    return {}
  }
}

/** Stores `id` as the last used item of `menu`, keeping the other menus' entries; a failure is ignored. */
export function writeToolbarLastUsed(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  menu: string,
  id: string,
): void {
  try {
    storage.setItem(
      TOOLBAR_LAST_USED_KEY,
      JSON.stringify({ ...readToolbarLastUsed(storage), [menu]: id }),
    )
  } catch {
    /* Session storage is optional. */
  }
}

const NO_STORAGE: Pick<Storage, 'getItem' | 'setItem'> = {
  getItem: () => null,
  setItem: () => {},
}

/** `window.sessionStorage`, or a store that holds nothing where reaching it throws. */
function sessionStore(): Pick<Storage, 'getItem' | 'setItem'> {
  try {
    return window.sessionStorage
  } catch {
    return NO_STORAGE
  }
}

export interface ToolbarSplitButtonProps {
  /** The `menu` id the items share; also the key of their last used entry. */
  menu: string
  /**
   * Every item of the menu, in the menu's order. Their icons are colour icon ids (CI9), drawn at
   * 16 px on the main part and in the menu's icon column (`actionIcon`, CI6).
   */
  items: readonly ToolbarItem<unknown>[]
}

export function ToolbarSplitButton({ menu, items }: ToolbarSplitButtonProps) {
  const [lastUsed, setLastUsed] = useState(() => readToolbarLastUsed(sessionStore())[menu] ?? null)
  const remember = useCallback(
    (id: string) => {
      setLastUsed(id)
      writeToolbarLastUsed(sessionStore(), menu, id)
    },
    [menu],
  )
  // A tool started another way (chord, application menu, command search) is the last used too.
  const pressedId = items.find((item) => item.pressed)?.id
  useEffect(() => {
    if (pressedId) remember(pressedId)
  }, [pressedId, remember])
  // A chosen item leaves the focus off the arrow, so Enter and Space go to the canvas tools next.
  const chosen = useRef(false)

  const shown = splitButtonItem(items, lastUsed)
  if (!shown) return null
  const run = (item: ToolbarItem<unknown>) => {
    remember(item.id)
    item.run()
  }
  return (
    // The outer element is the row's marked button: scroll into view shows both parts.
    <div
      className="toolbar-split"
      data-toolbar-item={shown.id}
      data-toolbar-menu={menu}
      data-pressed={shown.pressed || undefined}
    >
      <IconButton
        className="toolbar-split-main"
        variant={shown.pressed ? 'secondary' : 'ghost'}
        size="sm"
        label={shown.label}
        tooltip={shown.title ?? shown.label}
        shortcut={shown.shortcut}
        aria-keyshortcuts={shown.keyShortcuts}
        aria-pressed={shown.pressed}
        disabled={shown.disabled}
        disabledReason={shown.disabledReason}
        onClick={() => run(shown)}
      >
        {actionIcon(shown.icon, 16)}
        <span data-toolbar-part="text">{shown.text}</span>{' '}
        <KbdGroup variant="ghost" size="xs" data-toolbar-part="shortcut">
          <Kbd>{shown.shortcut}</Kbd>
        </KbdGroup>
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={items.every((item) => item.disabled)}>
          <Button
            variant={shown.pressed ? 'secondary' : 'ghost'}
            size="sm"
            className="toolbar-split-arrow"
            aria-label={toolbarMenuLabel(menu, items)}
          >
            <ChevronDown size={12} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="min-w-48"
          onCloseAutoFocus={(event) => {
            if (chosen.current) event.preventDefault()
            chosen.current = false
          }}
        >
          {items.map((item) => {
            return (
              <DropdownMenuItem
                key={item.id}
                aria-label={item.label}
                aria-keyshortcuts={item.keyShortcuts}
                data-toolbar-menu-item={item.id}
                disabled={item.disabled}
                onSelect={() => {
                  chosen.current = true
                  run(item)
                }}
              >
                <MenuIcon icon={item.icon} />
                <span className="min-w-0 flex-1">{item.label}</span>
                {item.shortcut && <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
