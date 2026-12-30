/**
 * The settings tile at the ribbon's right end, matching the workspace tile: the person's avatar (or
 * the Settings icon without an account) with "Settings ▾" under it and the open app's ramp along
 * its top edge (`RAMPS`, tweening to a new app's as `PRM-4`). It holds what the app bar's end held:
 * the account, **Settings** (⌘ ,, the same opener as the app bar's: the document's first page, else
 * the project's General), the **Agent connection** (the chip's state and its Disconnect), **Search
 * help…** (opening the Help menu's search as a popover), a **Help** submenu (the app's Help entries
 * in its menu structure's groups, a separator between two: Getting started and a Tutorials submenu
 * with the sample, Keyboard shortcuts, Set up Auxx, About; `src/shell/help-menu.ts`) and Sign out.
 * The account menu puts its Account settings right under Settings. An app may lend a choice of its
 * own for the row below Dark mode (`LentRibbon.settingsChoice`: the PDF app's PDF appearance); the
 * others have no such row.
 *
 * With an account menu (`AppBarAccountProvider`, the cloud's) the tile hosts that menu, whose
 * trigger (the avatar) is stretched over the whole tile; the tile's entries are handed to it as
 * the app's entries (`AppBarAccount`'s `items`), so the account's header, Account settings,
 * workspaces and Sign out stay the account menu's. Without one the tile opens its own menu.
 *
 * ⇧⌘/ (Ctrl ⇧ / elsewhere) opens Search help directly (M5). The embed has no settings tile (M13).
 */
import { ChevronDown, CircleHelp, Moon, Plug, Search, Settings, Sparkles } from 'lucide-react'
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { listenAppWindows } from '../../../app-windows/listen'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '../../../ui/components/popover'
import { Switch } from '../../../ui/components/switch'
import { cn } from '../../../ui/lib/utils'
import { MenuSub, MenuSubContent } from '../phone/phone-menu'
import {
  type MenuEntry,
  plainMenuEntries,
  submenuDisabled,
  submenuLabel,
} from '../../actions/menu-structure'
import type { RibbonHome } from '../../actions/registry'
import { useAgentConnections } from '../../agent-connection'
import type { AppBarMenus, AppBarTitle } from '../../app-bar'
import { useShellSlotsStore } from '../../shell-slots'
import { AppBarAccount, useHasAppBarAccount } from '../app-bar-account'
import type { AppSwitcherCurrent } from '../app-switcher'
import type { MenuCommand } from '../application-menu'
import { HELP_PERFORMANCE_LABEL } from '../../help-menu'
import {
  performanceWindowState,
  subscribePerformanceWindow,
} from '../performance/performance-request'
import { HELP_MENU_WIDTH, HelpMenuSearch, MenuShortcut } from '../help-menu-search'
import { ActionLabel, MenuIcon } from '../menu-labels'
import { saveDarkMode, useDarkMode } from '../../../ui/lib/theme'
import type { LentRibbon, RibbonSettingsChoice } from './contracts'
import { ribbonIcon } from './ribbon-button'
import { RIBBON_ICON_PX } from './ribbon-layout'
import { useRibbonSearch } from './ribbon-reveal'
import { TileRamp, tileClassName } from './workspace-tile'

/** An app's menu entry with its ribbon home (`ResolvedAction.home`). */
type HomedCommand = MenuCommand & { home?: RibbonHome }

/** Whether `action` appears in the settings tile's own menu (`settings` or `help` / Help, M5). */
export function isSettingsTileAction(action: HomedCommand): boolean {
  return (
    action.home === 'settings' ||
    action.home === 'help' ||
    (action.home === undefined && action.menu === 'Help')
  )
}

/**
 * The app's entries of the settings tile (M5): those homed in the settings tile (after Settings),
 * and Help's (the `help` home, else the Help menu's entries while an app has not placed them yet),
 * each once, in menu order.
 */
export function settingsTileEntries<A extends HomedCommand>(
  actions: readonly A[],
): { settings: A[]; help: A[] } {
  return {
    settings: actions.filter((action) => action.home === 'settings'),
    help: actions.filter(
      (action) => action.home === 'help' || (action.home === undefined && action.menu === 'Help'),
    ),
  }
}

/**
 * The Help submenu's entries (M5): Help's actions as the app's menu structure groups them (its
 * layout's order, a separator between two groups, a submenu's actions under its first), then any
 * help-homed action of another menu as a plain row. Without a structure, the actions as given.
 */
export function helpTileEntries<A extends HomedCommand>(
  help: readonly A[],
  menuEntries?: (actions: A[], menu: string) => MenuEntry<A>[],
): MenuEntry<A>[] {
  if (!menuEntries) return plainMenuEntries(help)
  return [
    ...menuEntries([...help], 'Help'),
    ...plainMenuEntries(help.filter((action) => action.menu !== 'Help')),
  ]
}

/** Whether a key press is ⇧⌘/ (Ctrl ⇧ / off the Mac): Search help (M5). */
export const isSearchHelpKey = (event: {
  key: string
  code?: string
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}): boolean =>
  event.shiftKey &&
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  (event.code === 'Slash' || event.key === '/' || event.key === '?')

/**
 * The Settings opener of the app bar (`AppBarIdentity`): the document's settings while a document
 * is open (as ⌘,), else inside the shell the one settings dialog on the project's General.
 */
export function useSettingsOpener(title: SettingsTileTitle | undefined): (() => void) | undefined {
  const store = useShellSlotsStore()
  if (title?.onSettings && title.hasDocument) return title.onSettings
  if (!store) return undefined
  return () =>
    store.settings.set({
      open: true,
      app: null,
      section: 'project',
      projectPage: 'general',
      documentPage: null,
      projectId: null,
    })
}

/** What the tile reads of the lent title (`AppBarTitle`): whether a document is open, its Settings. */
export type SettingsTileTitle = Pick<AppBarTitle, 'hasDocument' | 'onSettings'>

/** What the tile reads of the lent menus (`AppBarMenus`). */
export type SettingsTileMenus = Pick<AppBarMenus, 'actions' | 'structure' | 'onPaletteOpenChange'>

/** Live source of full menus and ribbon, subscribed only while Search help is open. */
export interface SettingsTileSearchSource {
  read: () => { menus?: AppBarMenus; ribbon?: LentRibbon }
  subscribe: (listener: () => void) => () => void
}

export interface SettingsTileProps {
  /** The open app (its ramp); `'home'` on the home screen. */
  kind: AppSwitcherCurrent
  /** The open document as the app lends it (`AppBarTitle`): its Settings opener. */
  title?: SettingsTileTitle
  /**
   * The shown app's menus as lent (`AppBarMenus`): Help's entries, the Help search over them and
   * the command search (Search views and items too). Absent: Settings and the account only.
   */
  menus?: SettingsTileMenus
  /** The ribbon is collapsed to its tab row (R9): the tile is one row, the avatar alone. */
  collapsed?: boolean
  /** The shown app's ribbon (with the shell's places): Search help shows and reveals places (M9). */
  ribbon?: LentRibbon
  /**
   * App-lent choice below Dark mode when `ribbon` is omitted for stability (`RowSettingsTile`
   * supplies full `menus` and `ribbon` through `searchSource` only while Search help is open).
   */
  settingsChoice?: RibbonSettingsChoice
  /** Live source of full `menus` and `ribbon` read only when Search help is open. */
  searchSource?: SettingsTileSearchSource
  className?: string
}

const NOOP_SUBSCRIBE = () => () => {}
const NO_SEARCH_SOURCE = () => undefined

/**
 * Search help's live content, mounted only while the popover is open so the closed tile never
 * subscribes to unrelated toolbar/menu action changes or computes `useRibbonSearch`.
 */
function SettingsTileSearch({
  menus,
  ribbon,
  searchSource,
  query,
  onQueryChange,
  onClose,
}: {
  menus: SettingsTileMenus
  ribbon?: LentRibbon
  searchSource?: SettingsTileSearchSource
  query: string
  onQueryChange: (query: string) => void
  onClose: () => void
}) {
  const live = useSyncExternalStore(
    searchSource ? searchSource.subscribe : NOOP_SUBSCRIBE,
    searchSource ? searchSource.read : NO_SEARCH_SOURCE,
    searchSource ? searchSource.read : NO_SEARCH_SOURCE,
  )
  const liveMenus = live?.menus ?? menus
  const liveRibbon = live ? live.ribbon : ribbon
  const ribbonSearch = useRibbonSearch(liveRibbon)
  return (
    <HelpMenuSearch
      actions={liveMenus.actions}
      structure={liveMenus.structure}
      query={query}
      onQueryChange={onQueryChange}
      onRun={(action) => {
        if (action.disabled) return
        if (action.checked !== undefined) {
          action.run()
          return
        }
        onClose()
        window.setTimeout(action.run, 0)
      }}
      onSearchEverything={() => {
        onClose()
        liveMenus.onPaletteOpenChange(true)
      }}
      search={ribbonSearch}
      onReveal={(action) => {
        onClose()
        window.setTimeout(() => ribbonSearch?.reveal(action.id), 0)
      }}
    />
  )
}

/**
 * How long an entry's action waits for the menu to give focus back to its trigger when the menu
 * is not the tile's own (the account menu hosts the entries): its close animation and a margin.
 */
const AFTER_CLOSE_FALLBACK_MS = 400

/**
 * An app's own choice below Dark mode (`LentRibbon.settingsChoice`), in the manner of Agent
 * connection's row: its submenu of radio items, the current one named on the right. As Dark mode,
 * choosing leaves the menu open.
 */
function SettingsChoiceEntry({ choice }: { choice: RibbonSettingsChoice }) {
  const current = choice.options.find((option) => option.value === choice.value)
  return (
    <MenuSub>
      <DropdownMenuSubTrigger data-settings-entry={choice.id}>
        {ribbonIcon(choice.icon, RIBBON_ICON_PX.row)}
        <span className="whitespace-nowrap">{choice.label}</span>
        <span className="ml-auto whitespace-nowrap pl-4 text-xs text-muted-foreground">
          {current?.short ?? current?.label}
        </span>
      </DropdownMenuSubTrigger>
      <MenuSubContent backLabel={choice.label} className="min-w-48">
        <DropdownMenuRadioGroup value={choice.value}>
          {choice.options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              data-settings-choice={option.value}
              onSelect={(event) => {
                event.preventDefault()
                choice.onChange(option.value)
              }}
            >
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  )
}

/** Whether `action` is Help › Performance, the same label in every app (`HELP_PERFORMANCE_LABEL`). */
const isHelpPerformance = (action: MenuCommand) =>
  action.menu === 'Help' && action.label === HELP_PERFORMANCE_LABEL

/**
 * Help › Performance as Dark mode's row: its icon, and a switch on the right showing whether the
 * window is open (`performance-request.ts`). A toggle: the menu stays open.
 */
function PerformanceEntry({ action }: { action: MenuCommand }) {
  const open = useSyncExternalStore(
    subscribePerformanceWindow,
    () => performanceWindowState().open,
    () => false,
  )
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={open}
      disabled={action.disabled}
      data-settings-entry={action.id}
      data-key-action={action.id}
      onSelect={(event) => {
        event.preventDefault()
        action.run()
      }}
    >
      <MenuIcon icon={action.icon} />
      <span className="min-w-0 flex-1">{action.label}</span>
      <Switch checked={open} tabIndex={-1} aria-hidden className="pointer-events-none" />
    </DropdownMenuItem>
  )
}

/** The settings tile (R17). The frame mounts it at the ribbon row's right end. */
export function SettingsTile({
  kind,
  title,
  menus,
  collapsed = false,
  ribbon,
  settingsChoice,
  searchSource,
  className,
}: SettingsTileProps) {
  const darkMode = useDarkMode()
  const account = useHasAppBarAccount()
  const openSettings = useSettingsOpener(title)
  const { clients, disconnect } = useAgentConnections()
  const names = [...new Set(clients)]
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const canSearch = !!menus
  // An entry's action runs once the menu has closed and given focus back to the tile (its
  // `onCloseAutoFocus`), not on the next task: Search help opened before then lost its focus to
  // the tile a moment later and closed, and a dialog opened before then gave its focus back to
  // the removed menu item rather than to the tile.
  const pending = useRef<(() => void) | null>(null)
  const runPending = useCallback(() => {
    const action = pending.current
    pending.current = null
    action?.()
  }, [])
  const later = (action: () => void) => () => {
    pending.current = action
    window.setTimeout(runPending, AFTER_CLOSE_FALLBACK_MS)
  }
  // M5: ⇧⌘/ opens Search help from anywhere in the app.
  const canSearchRef = useRef(canSearch)
  canSearchRef.current = canSearch
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!canSearchRef.current || !isSearchHelpKey(event)) return
      event.preventDefault()
      setSearchOpen(true)
    }
    return listenAppWindows('window', 'keydown', onKey)
  }, [])
  const homed = settingsTileEntries((menus?.actions ?? []) as HomedCommand[])
  const run = (action: HomedCommand) => (event: Event) => {
    if (action.disabled) return
    if (action.checked !== undefined) {
      // A toggle runs with the menu left open, as in the menu bar.
      event.preventDefault()
      action.run()
    } else later(action.run)()
  }
  const entry = (action: HomedCommand, label: string = action.label) =>
    isHelpPerformance(action) ? (
      <PerformanceEntry key={action.id} action={action} />
    ) : action.checked !== undefined ? (
      <DropdownMenuCheckboxItem
        key={action.id}
        checked={action.checked}
        disabled={action.disabled}
        data-key-action={action.id}
        onSelect={run(action)}
      >
        <MenuIcon icon={action.icon} />
        <span className="min-w-0 flex-1">{label}</span>
        {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
      </DropdownMenuCheckboxItem>
    ) : (
      <DropdownMenuItem
        key={action.id}
        disabled={action.disabled}
        data-settings-entry={action.id}
        data-key-action={action.id}
        onSelect={run(action)}
      >
        <MenuIcon icon={action.icon} />
        <ActionLabel action={{ ...action, label }} />
        {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
      </DropdownMenuItem>
    )
  const helpEntries = helpTileEntries(
    homed.help,
    menus?.structure.menuEntries as
      | ((actions: HomedCommand[], menu: string) => MenuEntry<HomedCommand>[])
      | undefined,
  )
  const settingsEntry: ReactNode = (
    <DropdownMenuItem
      disabled={!openSettings}
      onSelect={openSettings && later(openSettings)}
      data-settings-entry="settings"
    >
      <Settings /> Settings
      <MenuShortcut shortcut="⌘/Ctrl ," />
    </DropdownMenuItem>
  )
  // Last in the menu, above Sign out with a separator of its own: a row with a switch on the right.
  // A toggle: the menu stays open (it was View › Dark mode in the menu bar).
  const darkModeEntry: ReactNode = (
    <>
      <DropdownMenuItem
        role="menuitemcheckbox"
        aria-checked={darkMode}
        data-settings-entry="dark-mode"
        onSelect={(event) => {
          event.preventDefault()
          saveDarkMode(!darkMode)
        }}
      >
        <Moon />
        <span className="min-w-0 flex-1">Dark mode</span>
        <Switch checked={darkMode} tabIndex={-1} aria-hidden className="pointer-events-none" />
      </DropdownMenuItem>
      {(settingsChoice ?? ribbon?.settingsChoice) && (
        <SettingsChoiceEntry choice={(settingsChoice ?? ribbon?.settingsChoice)!} />
      )}
    </>
  )
  // After Settings.
  const restEntries: ReactNode = (
    <>
      {homed.settings.map((action) => entry(action))}
      <MenuSub>
        <DropdownMenuSubTrigger data-settings-entry="agent-connection">
          <Plug /> Agent connection
          <span className="ml-auto pl-4 text-xs text-muted-foreground">
            {names.length ? 'On' : 'Off'}
          </span>
        </DropdownMenuSubTrigger>
        <MenuSubContent backLabel="Agent connection" className="min-w-48">
          <DropdownMenuLabel className="font-normal text-muted-foreground">
            {names.length ? `${names.join(', ')} can control this app` : 'No agent connected'}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-testid="agent-disconnect"
            disabled={!disconnect}
            onSelect={() => disconnect?.()}
          >
            Disconnect
          </DropdownMenuItem>
        </MenuSubContent>
      </MenuSub>
      {(canSearch || homed.help.length > 0) && (
        <>
          <DropdownMenuSeparator />
          {canSearch && (
            <DropdownMenuItem
              onSelect={later(() => setSearchOpen(true))}
              data-settings-entry="search-help"
            >
              <Search /> Search help…
              <MenuShortcut shortcut="⇧ ⌘/Ctrl /" />
            </DropdownMenuItem>
          )}
          {homed.help.length > 0 && (
            <MenuSub>
              <DropdownMenuSubTrigger data-settings-entry="help">
                <CircleHelp /> Help
              </DropdownMenuSubTrigger>
              <MenuSubContent backLabel="Help" className="min-w-56">
                {helpEntries.map(({ action, submenu, items, separator }) => (
                  <Fragment key={action.id}>
                    {separator && <DropdownMenuSeparator />}
                    {submenu ? (
                      <MenuSub>
                        <DropdownMenuSubTrigger
                          disabled={submenuDisabled(submenu, items)}
                          data-settings-entry={`help-${submenu.title.toLowerCase()}`}
                        >
                          <MenuIcon />
                          {submenu.title}
                        </DropdownMenuSubTrigger>
                        <MenuSubContent backLabel={submenu.title} className="min-w-48">
                          {items.map((item, index) => (
                            <Fragment key={item.id}>
                              {item.separator && index > 0 && <DropdownMenuSeparator />}
                              {entry(item, submenuLabel(submenu, item))}
                            </Fragment>
                          ))}
                        </MenuSubContent>
                      </MenuSub>
                    ) : (
                      entry(action)
                    )}
                  </Fragment>
                ))}
              </MenuSubContent>
            </MenuSub>
          )}
        </>
      )}
    </>
  )
  const label = !collapsed && (
    <span className="pointer-events-none flex items-center gap-0.5 text-[10px] text-muted-foreground">
      Settings <ChevronDown className="size-2.5" />
    </span>
  )
  const agentDot = names.length > 0 && (
    <span
      className="pointer-events-none absolute top-2 right-1.5 flex size-3.5 items-center justify-center rounded-full bg-accent text-accent-foreground ring-1 ring-border [&_svg]:size-2.5"
      title={`${names.join(', ')} can control this app`}
      data-testid="agent-connected-chip"
      aria-label="Agent connected"
      role="img"
    >
      <Sparkles />
    </span>
  )
  const shape = cn(tileClassName, 'w-[72px]', collapsed && 'w-auto flex-row px-2', className)
  const tile = account ? (
    // The account menu's trigger stretched over the tile (its `::after` covers it), the avatar large.
    <div
      className={cn(
        shape,
        'hover:bg-accent has-[[data-state=open]]:bg-accent',
        '[&_button[aria-haspopup=menu]]:static [&_button[aria-haspopup=menu]]:size-auto [&_button[aria-haspopup=menu]]:p-0 [&_button[aria-haspopup=menu]]:hover:bg-transparent',
        "[&_button[aria-haspopup=menu]]:after:absolute [&_button[aria-haspopup=menu]]:after:inset-0 [&_button[aria-haspopup=menu]]:after:content-['']",
        collapsed
          ? '[&_button[aria-haspopup=menu]>*]:size-5!'
          : '[&_button[aria-haspopup=menu]>*]:size-8! [&_button[aria-haspopup=menu]_svg]:size-5!',
      )}
      data-settings-tile={kind}
      data-ribbon-home="settings"
    >
      <TileRamp kind={kind} />
      <AppBarAccount items={settingsEntry} rest={restEntries} last={darkModeEntry} />
      {label}
      {agentDot}
    </div>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(shape, 'hover:bg-accent data-[state=open]:bg-accent')}
        aria-label="Settings"
        data-settings-tile={kind}
        data-ribbon-home="settings"
      >
        <TileRamp kind={kind} />
        <span
          className={cn(
            'flex items-center justify-center rounded-full bg-muted text-muted-foreground',
            collapsed ? 'size-5 [&_svg]:size-3.5' : 'size-8 [&_svg]:size-5',
          )}
        >
          <Settings />
        </span>
        {label}
        {agentDot}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="phone-menu w-64"
        onCloseAutoFocus={() => window.setTimeout(runPending, 0)}
      >
        {settingsEntry}
        {restEntries}
        <DropdownMenuSeparator />
        {darkModeEntry}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <Popover
      open={searchOpen}
      onOpenChange={(open) => {
        setSearchOpen(open)
        if (!open) setQuery('')
      }}
    >
      {/* The search opens under the tile; the wrapper keeps the tile as tall as the ribbon. */}
      <PopoverAnchor asChild>
        <div className="flex shrink-0 self-stretch">{tile}</div>
      </PopoverAnchor>
      {menus && (
        <PopoverContent
          align="end"
          sideOffset={6}
          className="max-w-[calc(100vw-32px)] p-1"
          style={{ width: HELP_MENU_WIDTH }}
          aria-label="Search help"
          onEscapeKeyDown={(event) => {
            // Escape clears the search first, then closes it (as the Help menu did).
            if (!query) return
            event.preventDefault()
            setQuery('')
          }}
        >
          {searchOpen && (
            <SettingsTileSearch
              menus={menus}
              ribbon={ribbon}
              searchSource={searchSource}
              query={query}
              onQueryChange={setQuery}
              onClose={() => {
                setSearchOpen(false)
                setQuery('')
              }}
            />
          )}
        </PopoverContent>
      )}
    </Popover>
  )
}
