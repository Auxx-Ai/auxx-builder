import { Check, LocateFixed, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import type { MenuStructure } from '../actions/menu-structure'
import type { MenuCommand } from './application-menu'
import { Kbd, KbdGroup } from '../../ui/components/kbd'
import { menuCheckIndicatorStyles } from '../../ui/components/menu-styles'
import { DisabledReasonIcon } from '../../ui/disabled-reason-icon'
import { cn } from '../../ui/lib/utils'
import { MenuIcon, ShortcutKeys } from './menu-labels'
import type { RibbonSearch } from './ribbon/ribbon-reveal'
import { SearchClearButton } from '../../ui/components/search-clear'

/** An entry's shortcut as ghost keys at its right; the entry's name keeps the shortcut's text. */
export function MenuShortcut({ shortcut }: { shortcut: string }) {
  return (
    <span className="ml-auto flex shrink-0 items-center pl-4">
      <span className="sr-only">{shortcut}</span>
      <ShortcutKeys shortcut={shortcut} variant="ghost" className="ml-0" />
    </span>
  )
}

/** The filled blue check of a checked entry, or its empty place. */
function CheckMark({ checked }: { checked?: boolean }) {
  return (
    <span className="ml-auto flex size-4 shrink-0 items-center justify-center">
      {checked && (
        <span className={menuCheckIndicatorStyles}>
          <Check />
        </span>
      )}
    </span>
  )
}

/** The Help menu's width while it holds the search, in px. */
export const HELP_MENU_WIDTH = 320

/**
 * The Help search (as in the macOS Help menu; in the settings tile's Help): a field that finds the
 * app's commands by name. Each result shows its command's icon (the 16 px icon column, CI6), where
 * it lives on the ribbon (`Tab › Group`, or File, Settings, Help: M9; the menu path while the app
 * lends no ribbon), its shortcut and why it is disabled. Arrow keys move, Enter runs, Shift+Enter
 * or the result's Show button reveals it on the ribbon (M9, replacing the menu reveal).
 */
export function HelpMenuSearch<A extends MenuCommand>({
  actions,
  structure,
  query,
  onQueryChange,
  onRun,
  onSearchEverything,
  search,
  onReveal,
}: {
  actions: A[]
  /** The app's menu structure: what the search covers, entry paths and submenus. */
  structure: MenuStructure<A>
  query: string
  onQueryChange: (query: string) => void
  /** Runs a result: a checkbox or radio entry in place, any other closing the menu. */
  onRun: (action: A) => void
  /** Opens command search (views and insertable items as well). */
  onSearchEverything: () => void
  /** The app's ribbon places (`useRibbonSearch`); absent: results show their menu path. */
  search?: RibbonSearch
  /**
   * Reveals a result on the ribbon (M9): the caller closes what holds the search, then calls
   * `search.reveal`. Absent: no Show button.
   */
  onReveal?: (action: A) => void
}) {
  const { menuPath, searchMenuActions, submenuLabel, submenuOf } = structure
  const input = useRef<HTMLInputElement>(null)
  const tile = useTileWindow()
  // The menu focuses itself as it opens; the field takes the focus right after.
  useEffect(() => {
    const win = tile.window
    const frame = win.requestAnimationFrame(() => input.current?.focus())
    return () => win.cancelAnimationFrame(frame)
  }, [tile])
  // M9: an entry is found by its ribbon place too ("graphics" finds View › Graphics' entries).
  const results = searchMenuActions(actions, query, (action) => search?.placeOf(action.id)?.path)
  const [active, setActive] = useState(0)
  useEffect(() => setActive(0), [query])
  const current = results[Math.min(active, results.length - 1)]
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current?.id])
  const searching = query.trim() !== ''
  return (
    <>
      <div className="-mx-1 -mt-1 flex items-center border-b border-border/50 ps-3 pe-1">
        <Search className="mr-2 size-4 shrink-0 opacity-50" />
        <input
          ref={input}
          role="combobox"
          aria-label="Search menus"
          aria-expanded={searching}
          aria-controls="help-menu-search-results"
          aria-activedescendant={current ? `help-menu-result-${current.id}` : undefined}
          aria-autocomplete="list"
          placeholder="Search menus"
          autoComplete="off"
          spellCheck={false}
          className="flex h-8 w-full bg-transparent py-1 text-sm outline-hidden placeholder:text-muted-foreground max-sm:text-base"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            // Escape is the menu's: it clears the field first (the menu's `onEscapeKeyDown`).
            if (event.key === 'Escape') return
            // An empty field leaves the arrows and Tab to the menu bar.
            if (!searching && (event.key.startsWith('Arrow') || event.key === 'Tab')) return
            // Typed characters are the field's, not the menu's type-ahead.
            event.stopPropagation()
            if (!searching) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setActive((index) => Math.max(0, Math.min(results.length - 1, index + step)))
            } else if (event.key === 'Enter' && current) {
              event.preventDefault()
              if (event.shiftKey && onReveal && search?.placeOf(current.id)) onReveal(current)
              else if (!event.shiftKey) onRun(current)
            }
          }}
        />
        <SearchClearButton value={query} className="mr-0.5" />
      </div>
      {searching && (
        <div
          ref={list}
          id="help-menu-search-results"
          role="listbox"
          aria-label="Menu items"
          className="flex max-h-[min(50vh,360px)] flex-col gap-px overflow-y-auto pt-1"
        >
          {results.map((action, index) => {
            const submenu = submenuOf(action)
            const place = search?.placeOf(action.id)
            return (
              <div
                key={action.id}
                id={`help-menu-result-${action.id}`}
                role="option"
                tabIndex={-1}
                aria-selected={action === current}
                aria-disabled={action.disabled || undefined}
                className={cn(
                  'flex cursor-default items-center gap-2 rounded-xl px-2 py-1 text-sm select-none',
                  action === current && 'bg-accent/50 text-accent-foreground',
                )}
                // The field keeps the focus, so typing goes on after a click or a toggle.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => onRun(action)}
              >
                <MenuIcon icon={action.icon} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2">
                    <span className={cn('min-w-0 truncate', action.disabled && 'opacity-50')}>
                      {submenu ? submenuLabel(submenu, action) : action.label}
                    </span>
                    <DisabledReasonIcon reason={action.disabledReason} />
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {place ? place.path : menuPath(action)}
                  </span>
                </span>
                {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
                {action.checked !== undefined && <CheckMark checked={action.checked} />}
                {place && onReveal && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Show ${action.label} in ${place.path}`}
                    title={`Show in ${place.path} (Shift+Enter)`}
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground',
                      action !== current && 'invisible',
                    )}
                    onClick={(event) => {
                      event.stopPropagation()
                      onReveal(action)
                    }}
                  >
                    <LocateFixed className="size-3.5" />
                  </button>
                )}
              </div>
            )
          })}
          {!results.length && (
            <>
              <p className="px-2 py-1.5 text-sm text-muted-foreground">No menu items found.</p>
              <button
                type="button"
                className="flex items-center gap-2 rounded-xl px-2 py-1 text-left text-sm hover:bg-accent/50"
                onMouseDown={(event) => event.preventDefault()}
                onClick={onSearchEverything}
              >
                <span className="flex-1">Search views and items too</span>
                <KbdGroup variant="ghost" size="sm" aria-hidden="true">
                  <Kbd shortcut="meta" />
                  <Kbd>K</Kbd>
                </KbdGroup>
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}
