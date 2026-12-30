/**
 * The workspace tile's menu (the plan of record, reversing ribbon-menus.md M2 and M3 and
 * ribbon-toolbar.md R17's separate File button): the apps as a strip across the top, a left column
 * of rows and a right column. A row with content (Library ›, Projects ›, File's Import ›, Export ›,
 * Design ›…, Personal ›) is a submenu whose content, the **pane**, is drawn exactly over the right
 * column (`paneGeometry`: no border or shadow of its own). One pane is always open (WTF9): the
 * first row's when the menu opens, then the last hovered row's; rows without content, separators
 * and the app strip leave it. A pointer heading for the pane crosses other rows without opening
 * theirs (`aimsAtColumn`, WTF10).
 *
 * The left column, in order (WTF3): inside a project the project's row (WTF5); File's create
 * entries (New Design), Library › (WTF4: clicking the row opens Explorer) and Projects ›; the app's
 * other File entries in its order with its separators and submenus (`tileFileSections`, WTF8);
 * then Home, Personal › (the workspace switcher, WS9) and, on the desktop, Windows › (DW9).
 *
 * The home screen has no File entries; the embed opens File alone, its submenus as ordinary
 * flyouts. File's entries render as the File menu drew them: a checkbox entry runs with the menu
 * left open, any other closes it first and runs on the next task (`CloseThen`); an app's own File
 * content (`contentMenus.File`) replaces them; `entrySubmenus` rows open a pane, and so do
 * `entryPanes` rows (New Design, WTF13), whose click still runs the entry.
 */
import { APP_NAME } from '../../../config/app-edition'
import { ownerWindow } from '../../../app-windows/owner'
import {
  AppWindow,
  Building2,
  LayoutGrid,
  LogOut,
  Plus,
  Settings,
  Settings2,
  User,
  Users,
  X,
} from 'lucide-react'
import {
  type ComponentProps,
  Fragment,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { DocumentWindowTarget } from '../../../app-windows/document-window-host'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSubTrigger,
} from '../../../ui/components/dropdown-menu'
import { usePhone } from '../../../ui/lib/device-layout'
import { isTouchPointer } from '../../../ui/lib/pointer-kind'
import { cn } from '../../../ui/lib/utils'
import { RecentKindIcon } from '../../../ui/recent-kind-icon'
import { openCreateWorkspace, openOrganizationSettings } from '../../account-settings'
import { formatBinding } from '../../actions/keys'
import { type MenuEntry, submenuDisabled } from '../../actions/menu-structure'
import type { AppBarMenus } from '../../app-bar'
import { CLOSE_WINDOW_BINDING, NEW_WINDOW_BINDING } from '../../document-window-actions'
import {
  closeWindow,
  focusDocumentWindow,
  newWindow,
  openInNewWindow,
  useDocumentWindowsMode,
  useOpenDocumentWindows,
  windowTargetOf,
} from '../../document-windows'
import { goHome } from '../../home'
import { composeProjectMenus, useShellMenus } from '../../shell-menus'
import { chooseWorkspace } from '../../workspace-switcher'
import { APPS, type AppSwitcherCurrent, BrandMark, type SwitchDocumentKind } from '../app-switcher'
import type { CloseThen, MenuCommand } from '../application-menu'
import { MenuShortcut } from '../help-menu-search'
import { ActionLabel, MenuIcon, ShortcutKeys } from '../menu-labels'
import { MenuSub, MenuSubContent } from '../phone/phone-menu'
import type { ProjectSwitcherValue } from '../project-switcher'
import {
  aimsAtColumn,
  type LayoutBox,
  type PaneGeometry,
  paneGeometry,
  type PointerSample,
  tileFileSections,
  trackPointer,
} from './tile-menu-model'
import type { HubRecentDocument, WorkspaceHub } from './workspace-tile'

/** The Library shortcut where the tile runs `onLibrary` without the app's action (⌘O). */
const LIBRARY_SHORTCUT: Partial<Record<AppSwitcherCurrent, string>> = {
  design: '⌘/Ctrl O',
  pdf: '⌘/Ctrl O',
}

const hubLabel = 'text-[11px] tracking-wide text-muted-foreground uppercase'

/** A pane's look: none of its own, the menu's ground shows through (WTF2); no zoom or slide. */
const paneClass =
  'min-w-0 overflow-y-auto rounded-none border-0 bg-transparent p-0 shadow-none inset-shadow-none backdrop-blur-none data-[state=open]:animate-none! data-[state=closed]:animate-none!'

/** A pointer resting on a row it crossed on the way to the pane opens that row after this (ms). */
const AIM_REST_MS = 300

/** `element`'s box in layout space: offsets summed up its offset parents (transforms ignored). */
function layoutBox(element: HTMLElement): LayoutBox {
  let left = 0
  let top = 0
  for (let at: HTMLElement | null = element; at; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft
    top += at.offsetTop
  }
  return { left, top, width: element.offsetWidth, height: element.offsetHeight }
}

/** Which pane is open and where it goes; the rows and the column register their elements. */
interface PaneHost {
  /** Panes over the right column; false: ordinary flyout submenus (the embed, a phone). */
  column: boolean
  /** A phone: a row's tap opens its submenu (`phone-menu.tsx`), never the row's own entry. */
  phone: boolean
  open: string | null
  geometry: PaneGeometry | null
  /** The open pane's drawn height: a pane taller than the column grows the column (Export ▸). */
  paneHeight: number
  /** The open pane's element, measured by a resize observer. */
  paneRef: (element: HTMLElement | null) => void
  show: (key: string) => void
  hide: (key: string) => void
  row: (key: string) => (element: HTMLElement | null) => void
  columnRef: (element: HTMLElement | null) => void
  focusRow: (key: string) => void
  /** The mouse moved over the left column or a pane: its path, for `hover`. */
  track: (event: PointerEvent) => void
  /** The mouse moved over row `key`: opens its pane, unless it is heading for the open one. */
  hover: (key: string) => void
  /** The mouse left its row: a pane waiting for it to rest there stays closed. */
  unhover: () => void
  /**
   * The pane `key` took the focus as it mounted: true (once) for the pane the menu opened by
   * itself, whose focus goes back to the rows.
   */
  returnsFocus: (key: string) => boolean
}

function usePaneHost(
  column: boolean,
  menuOpen: boolean,
  request: { key: string; serial: number } | null,
  phone: boolean,
): PaneHost {
  const rows = useRef(new Map<string, HTMLElement>())
  const columnElement = useRef<HTMLElement | null>(null)
  const [pane, setPane] = useState<{ key: string; geometry: PaneGeometry | null } | null>(null)
  const measure = useCallback((key: string): PaneGeometry | null => {
    const trigger = rows.current.get(key)
    const into = columnElement.current
    return trigger && into ? paneGeometry(layoutBox(trigger), layoutBox(into)) : null
  }, [])
  const openedByItself = useRef<string | null>(null)
  const show = useCallback(
    (key: string) => {
      openedByItself.current = null
      const geometry = measure(key)
      setPane((now) => (now?.key === key && now.geometry && !geometry ? now : { key, geometry }))
    },
    [measure],
  )
  const hide = useCallback((key: string) => setPane((now) => (now?.key === key ? null : now)), [])
  // `WS` opens the menu on a pane: shown once the rows are drawn.
  useLayoutEffect(() => {
    if (request) show(request.key)
  }, [request, show])
  // With none open (the menu just opened, or the open pane's row went) the first row's shows.
  useLayoutEffect(() => {
    if (!column || !menuOpen || pane) return
    const first = firstRow(rows.current)
    if (!first) return
    openedByItself.current = first
    const geometry = measure(first)
    setPane((now) => now ?? { key: first, geometry })
  }, [column, menuOpen, pane, measure])
  useLayoutEffect(() => {
    if (pane && !pane.geometry) {
      const geometry = measure(pane.key)
      if (geometry) setPane({ key: pane.key, geometry })
    }
  }, [pane, measure])
  const row = useCallback(
    (key: string) => (element: HTMLElement | null) => {
      if (element) rows.current.set(key, element)
      else rows.current.delete(key)
    },
    [],
  )
  const columnRef = useCallback((element: HTMLElement | null) => {
    columnElement.current = element
  }, [])
  const focusRow = useCallback(
    (key: string) => rows.current.get(key)?.focus({ preventScroll: true }),
    [],
  )
  const trail = useRef<readonly PointerSample[]>([])
  const exit = useRef<PointerSample | undefined>(undefined)
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const track = useCallback((event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    const sample = { x: event.clientX, y: event.clientY, at: event.timeStamp }
    trail.current = trackPointer(trail.current, sample)
  }, [])
  const unhover = useCallback(() => clearTimeout(resting.current), [])
  useEffect(() => unhover, [menuOpen, unhover])
  const openKey = pane?.key
  const hover = useCallback(
    (key: string) => {
      unhover()
      const enter = () => {
        if (openKey !== key) show(key)
        exit.current = trail.current.at(-1)
        focusRow(key)
      }
      const into = openKey && openKey !== key ? columnElement.current : null
      if (into && aimsAtColumn(trail.current, into.getBoundingClientRect(), exit.current))
        resting.current = setTimeout(enter, AIM_REST_MS)
      else enter()
    },
    [openKey, show, focusRow, unhover],
  )
  const returnsFocus = useCallback((key: string) => {
    const own = openedByItself.current === key
    openedByItself.current = null
    return own
  }, [])
  const [paneHeight, setPaneHeight] = useState(0)
  const observer = useRef<ResizeObserver | null>(null)
  const paneRef = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!element) {
      setPaneHeight(0)
      return
    }
    setPaneHeight(element.offsetHeight)
    const Observer = ownerWindow(element).ResizeObserver
    if (!Observer) return
    const next = new Observer(() => setPaneHeight(element.offsetHeight))
    next.observe(element)
    observer.current = next
  }, [])
  return {
    column,
    phone,
    open: column ? (pane?.key ?? null) : null,
    geometry: column ? (pane?.geometry ?? null) : null,
    paneHeight: column && pane ? paneHeight : 0,
    paneRef,
    show,
    hide,
    row,
    columnRef,
    focusRow,
    track,
    hover,
    unhover,
    returnsFocus,
  }
}

/**
 * The topmost enabled row with a pane; an `entryPanes` row (New Design) only when there is no other,
 * so the menu opens on Library and its Recent documents (WTF15).
 */
function firstRow(rows: ReadonlyMap<string, HTMLElement>): string | null {
  let first: [string, HTMLElement] | null = null
  const later = (row: HTMLElement) => row.hasAttribute('data-tile-entry-pane')
  for (const row of rows) {
    if (row[1].hasAttribute('data-disabled')) continue
    if (
      !first ||
      (later(row[1]) === later(first[1])
        ? row[1].compareDocumentPosition(first[1]) & Node.DOCUMENT_POSITION_FOLLOWING
        : later(first[1]))
    )
      first = row
  }
  return first?.[0] ?? null
}

const keepOpen = (event: Event) => event.preventDefault()

/**
 * A row with content: a submenu whose content is a pane over the right column (`host.column`), or
 * an ordinary flyout. Over the column the host decides what the mouse opens (`host.hover`) in
 * place of Radix's open delay and its 300 ms pointer grace, and a pane closes only with the menu or
 * for another pane: focus or a press elsewhere in the menu and ArrowLeft leave it open (WTF9).
 */
function PaneRow({
  host,
  paneKey,
  icon,
  label,
  heading,
  shortcut,
  disabled,
  onClick,
  rowProps,
  paneProps,
  children,
}: {
  host: PaneHost
  paneKey: string
  icon?: unknown
  label: ReactNode
  /** The pane's heading (default the label, when it is text). */
  heading?: string
  shortcut?: ReactNode
  disabled?: boolean
  onClick?: ComponentProps<typeof DropdownMenuSubTrigger>['onClick']
  rowProps?: Record<`data-${string}`, string>
  paneProps?: Record<`data-${string}`, string>
  children: ReactNode
}) {
  const geometry = host.open === paneKey ? host.geometry : null
  const title = heading ?? (typeof label === 'string' ? label : undefined)
  return (
    <MenuSub
      {...(host.column
        ? {
            open: !!geometry,
            onOpenChange: (next: boolean) => (next ? host.show(paneKey) : host.hide(paneKey)),
          }
        : {})}
    >
      <DropdownMenuSubTrigger
        ref={host.column ? host.row(paneKey) : undefined}
        disabled={disabled}
        onClick={host.phone ? undefined : onClick}
        className={cn('gap-2', shortcut && '[&>svg:last-child]:ml-1')}
        {...(host.column
          ? {
              onPointerMove: (event: ReactPointerEvent) => {
                if (event.pointerType !== 'mouse') return
                event.preventDefault() // Radix's own hover
                host.hover(paneKey)
              },
              onPointerLeave: (event: ReactPointerEvent) => {
                // Radix's grace would keep the next row from highlighting under a mouse at rest.
                event.preventDefault()
                host.unhover()
              },
            }
          : {})}
        {...rowProps}
      >
        <MenuIcon icon={icon} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {shortcut}
      </DropdownMenuSubTrigger>
      <MenuSubContent
        backLabel={title}
        data-tile-pane={paneKey}
        {...(host.column
          ? {
              avoidCollisions: false,
              updatePositionStrategy: 'always' as const,
              // Also while closing: with a flyout's look it would fade out over the next pane.
              className: paneClass,
              onFocusOutside: keepOpen,
              onInteractOutside: keepOpen,
              onKeyDown: (event: ReactKeyboardEvent) => {
                if (event.key !== 'ArrowLeft') return
                event.preventDefault()
                host.focusRow(paneKey)
              },
              // Opened from the keyboard, the menu starts on its rows, not in this pane.
              onFocus: (event: ReactFocusEvent) => {
                if (!host.returnsFocus(paneKey) || event.target !== event.currentTarget) return
                if (!event.relatedTarget) return
                event.preventDefault()
                ;(event.relatedTarget as HTMLElement).focus({ preventScroll: true })
              },
            }
          : { className: 'min-w-56' })}
        {...(geometry && {
          ref: host.paneRef,
          sideOffset: geometry.sideOffset,
          alignOffset: geometry.alignOffset,
          // As tall as the column at least; a longer pane grows the column (`paneHeight`).
          style: { width: geometry.width, minHeight: geometry.height },
        })}
        {...paneProps}
      >
        {host.column && title && <PaneHeading>{title}</PaneHeading>}
        {children}
      </MenuSubContent>
    </MenuSub>
  )
}

function PaneHeading({ children }: { children: ReactNode }) {
  return <DropdownMenuLabel className={hubLabel}>{children}</DropdownMenuLabel>
}

/** One File entry as the File menu drew it (`MenuIcon`, `MenuShortcut`, the destructive look). */
function FileItem({
  action,
  siblings,
  closeThen,
  label = action.label,
  icon = action.icon,
}: {
  action: MenuCommand
  siblings: readonly MenuCommand[]
  closeThen: CloseThen
  label?: string
  icon?: unknown
}) {
  if (action.checked !== undefined)
    return (
      <DropdownMenuCheckboxItem
        checked={action.checked}
        disabled={action.disabled}
        data-key-action={action.id}
        onSelect={(event) => {
          event.preventDefault()
          if (!action.disabled) action.run()
        }}
      >
        <MenuIcon icon={icon} />
        <span className="min-w-0 flex-1">{label}</span>
        {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
      </DropdownMenuCheckboxItem>
    )
  return (
    <DropdownMenuItem
      disabled={action.disabled}
      variant={action.destructive ? 'destructive' : undefined}
      data-key-action={action.id}
      onSelect={() => {
        if (!action.disabled) closeThen(action.run)
      }}
    >
      <MenuIcon icon={icon} />
      <ActionLabel action={{ ...action, label }} />
      {action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
      {/* Beside checkbox items a shortcut keeps their check's column free. */}
      {action.shortcut && siblings.some((a) => a.checked !== undefined) && (
        <span aria-hidden className="size-4 shrink-0" />
      )}
    </DropdownMenuItem>
  )
}

/** File entries in order: separators, submenus (as panes), `entrySubmenus` and `entryPanes` rows. */
function FileEntries({
  entries,
  menus,
  host,
  closeThen,
}: {
  entries: readonly MenuEntry<MenuCommand>[]
  menus: AppBarMenus
  host: PaneHost
  closeThen: CloseThen
}) {
  const beside = entries.map((entry) => entry.action)
  const { submenuLabel } = menus.structure
  return entries.map(({ action, submenu, items, separator }) => {
    const rows = menus.entrySubmenus?.[action.id]
    const pane = host.column ? menus.entryPanes?.[action.id] : undefined
    return (
      <Fragment key={submenu ? `submenu ${submenu.title}` : action.id}>
        {separator && <DropdownMenuSeparator />}
        {submenu ? (
          <PaneRow
            host={host}
            paneKey={submenu.title}
            icon={submenu.icon}
            label={submenu.title}
            disabled={submenuDisabled(submenu, items)}
            rowProps={{ 'data-tile-submenu': submenu.title }}
          >
            {submenu.radio ? (
              <DropdownMenuRadioGroup value={items.find((a) => a.checked)?.id}>
                {items.map((entry) => (
                  <DropdownMenuRadioItem
                    key={entry.id}
                    value={entry.id}
                    disabled={entry.disabled}
                    data-key-action={entry.id}
                    onSelect={(event) => {
                      event.preventDefault()
                      if (!entry.disabled) entry.run()
                    }}
                  >
                    {submenuLabel(submenu, entry)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            ) : (
              items.map((entry, index) => (
                <Fragment key={entry.id}>
                  {entry.separator && index > 0 && <DropdownMenuSeparator />}
                  <FileItem
                    action={entry}
                    siblings={items}
                    closeThen={closeThen}
                    label={submenuLabel(submenu, entry)}
                  />
                </Fragment>
              ))
            )}
          </PaneRow>
        ) : rows ? (
          <PaneRow
            host={host}
            paneKey={action.id}
            icon={action.icon}
            label={<ActionLabel action={action} />}
            heading={action.label}
            shortcut={action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
            disabled={action.disabled}
            rowProps={{ 'data-key-action': action.id }}
          >
            {rows.rows.map((row) => (
              <DropdownMenuItem
                key={row.id}
                disabled={!row.enabled}
                onSelect={() => closeThen(() => rows.onOption(row.id))}
              >
                <ActionLabel action={{ label: row.label, disabledReason: row.reason }} />
              </DropdownMenuItem>
            ))}
          </PaneRow>
        ) : pane ? (
          <PaneRow
            host={host}
            paneKey={action.id}
            icon={action.icon}
            label={<ActionLabel action={action} />}
            heading={action.label}
            shortcut={action.shortcut && <MenuShortcut shortcut={action.shortcut} />}
            disabled={action.disabled}
            rowProps={{ 'data-key-action': action.id, 'data-tile-entry-pane': '' }}
            onClick={(event) => {
              // The row runs its entry, as Library opens Explorer; hovering shows the pane.
              event.preventDefault()
              if (!action.disabled) closeThen(action.run)
            }}
          >
            {pane(closeThen)}
          </PaneRow>
        ) : (
          <FileItem action={action} siblings={beside} closeThen={closeThen} />
        )}
      </Fragment>
    )
  })
}

/** The small buttons at a row's end: shown on hover and focus. */
const hubRowButton =
  'rounded-sm p-0.5 text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 [[data-highlighted]_&]:opacity-100'

/** Keeps a press on a row's button from choosing the row. */
const stopPress = {
  onPointerDown: (event: { stopPropagation(): void }) => event.stopPropagation(),
  onPointerUp: (event: { stopPropagation(): void }) => event.stopPropagation(),
}

/**
 * The cog on a project's row: that project's settings, also a project that is not shown; the row
 * itself still opens the project. The dialog opens a tick after the menu closes, so its focus
 * return does not close it.
 */
function HubProjectSettingsButton({
  name,
  open,
  close,
}: {
  name: string
  open: () => void
  close: () => void
}) {
  return (
    <button
      type="button"
      className={hubRowButton}
      aria-label={`Settings of ${name}`}
      title="Project settings"
      data-hub-project-settings=""
      {...stopPress}
      onClick={(event) => {
        event.stopPropagation()
        event.preventDefault()
        close()
        window.setTimeout(open, 0)
      }}
    >
      <Settings className="size-3.5" />
    </button>
  )
}

/**
 * Open in new window on a row: a menu item cannot take a context menu, so a small button at the
 * row's end, shown on hover and focus, opens the row's project or document in a window (desktop) or
 * a browser tab (web) and closes the menu; the row itself still opens here. Nothing where windows
 * are not offered (the embed).
 */
function HubNewWindowButton({
  name,
  target,
  close,
}: {
  name: string
  target: DocumentWindowTarget | null
  close: () => void
}) {
  const mode = useDocumentWindowsMode()
  if (!mode || !target) return null
  return (
    <button
      type="button"
      className={cn('ml-auto', hubRowButton)}
      aria-label={`Open ${name} in new window`}
      title="Open in new window"
      data-hub-new-window-row=""
      {...stopPress}
      onClick={(event) => {
        event.stopPropagation()
        event.preventDefault()
        close()
        void openInNewWindow(target)
      }}
    >
      <AppWindow className="size-3.5" />
    </button>
  )
}

/** The recent documents (the Library pane; the right column of a menu without panes). */
function RecentRows({
  recent,
  close,
}: {
  recent: readonly HubRecentDocument[]
  close: () => void
}) {
  return recent.map((doc) => (
    <DropdownMenuItem key={doc.key} data-hub-recent={doc.key} onSelect={doc.open}>
      <RecentKindIcon kind={doc.kind} />
      <span className="truncate">{doc.name}</span>
      {doc.libraryId && (
        <HubNewWindowButton
          name={doc.name}
          target={windowTargetOf(doc.kind, doc.libraryId)}
          close={close}
        />
      )}
    </DropdownMenuItem>
  ))
}

/** The apps as a strip across the top (WTF2): mark and name, the open one marked Current. */
function AppStrip({
  hub,
  canSwitch,
  onChooseApp,
}: {
  hub: WorkspaceHub
  canSwitch: boolean
  onChooseApp: (kind: SwitchDocumentKind) => void
}) {
  return (
    <div className="flex gap-1" data-hub-apps="">
      {hub.apps.map((app) => (
        <DropdownMenuItem
          key={app.kind}
          data-hub-app={app.kind}
          data-document-kind={app.kind}
          aria-current={app.current || undefined}
          disabled={!app.current && !canSwitch}
          title={`${app.description} · ${app.tabs.join(' · ')}`}
          onSelect={() => onChooseApp(app.kind)}
          className={cn(
            'min-w-0 flex-1 gap-2 rounded-xl px-2 py-1.5',
            app.current && 'bg-accent font-medium',
          )}
        >
          <span className="[&_.brand-mark]:size-6">
            <BrandMark kind={app.kind} />
          </span>
          <span className="truncate">{APPS[app.kind].replace('Auxx ', '')}</span>
          {app.current && (
            <span
              data-hub-current=""
              className="ml-auto rounded-full bg-info/15 px-1.5 text-[10px] font-medium text-info"
            >
              Current
            </span>
          )}
        </DropdownMenuItem>
      ))}
    </div>
  )
}

/**
 * The Windows row: the open document windows by title, this one checked, choosing one brings it
 * forward; then New window and Close window. Desktop only; tile windows are not listed (they belong
 * to their window).
 */
function WindowsRow({ host }: { host: PaneHost }) {
  const windows = useOpenDocumentWindows()
  return (
    <PaneRow
      host={host}
      paneKey="windows"
      icon={AppWindow}
      label="Windows"
      rowProps={{ 'data-tile-row': 'windows' }}
      paneProps={{ 'data-hub-windows': '' }}
    >
      {windows.map((entry) => (
        <DropdownMenuCheckboxItem
          key={entry.windowId}
          checked={entry.current}
          data-hub-window={entry.windowId}
          onSelect={() => !entry.current && focusDocumentWindow(entry.windowId)}
        >
          <span className="truncate">{entry.title || APP_NAME}</span>
        </DropdownMenuCheckboxItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={newWindow} data-hub-new-window="">
        <MenuIcon icon={AppWindow} /> New window
        <ShortcutKeys shortcut={formatBinding(NEW_WINDOW_BINDING)} variant="ghost" />
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={closeWindow} data-hub-close-window="">
        <MenuIcon icon={X} /> Close window
        <ShortcutKeys shortcut={formatBinding(CLOSE_WINDOW_BINDING)} variant="ghost" />
      </DropdownMenuItem>
    </PaneRow>
  )
}

export interface TileMenuProps {
  /** The menu is open (false while it fades out). */
  open: boolean
  hub: WorkspaceHub
  current: AppSwitcherCurrent
  /** The shown app's menus as lent: File's entries; absent (loading, the home screen): none. */
  menus?: AppBarMenus
  /** The embed (M13): File alone. */
  embed: boolean
  /** The projects (`useProjectSwitcher`); null in the embed or without projects. */
  projects: ProjectSwitcherValue | null
  /** The tile's Library (`onLibrary`), where the app lends no Library entry. */
  onLibrary?: () => void
  /** Choosing another app is possible (switching, or inside a project). */
  canSwitch: boolean
  onChooseApp: (kind: SwitchDocumentKind) => void
  /** A pane to open (`WS`: the workspace pane); a new serial opens it again. */
  paneRequest: { key: string; serial: number } | null
  close: () => void
  closeThen: CloseThen
}

/**
 * The menu's content inside the tile's `DropdownMenuContent`. Radix mounts it on demand, so a
 * closed menu does no File composition, row construction or subscription work.
 */
export function TileMenuBody({
  open,
  hub,
  current,
  menus,
  embed,
  projects,
  onLibrary,
  canSwitch,
  onChooseApp,
  paneRequest,
  close,
  closeThen,
}: TileMenuProps) {
  const shellMenus = useShellMenus()
  const windowsMode = useDocumentWindowsMode()
  const slot = menus?.contentMenus?.File
  const sections = useMemo(() => {
    if (!menus || slot) return null
    const actions = (
      shellMenus
        ? composeProjectMenus(menus.menus, menus.actions, shellMenus).actions
        : menus.actions
    ) as MenuCommand[]
    return tileFileSections(menus.structure.menuEntries(actions, 'File'), { embed })
  }, [menus, slot, shellMenus, embed])
  const phone = usePhone()
  const column = !embed && !phone
  const host = usePaneHost(column, open, column ? paneRequest : null, phone)

  if (embed) {
    if (slot) return slot.render(closeThen)
    if (!menus || !sections) return null
    return (
      <>
        <FileEntries entries={sections.create} menus={menus} host={host} closeThen={closeThen} />
        {sections.create.length > 0 && sections.rest.length > 0 && <DropdownMenuSeparator />}
        <FileEntries entries={sections.rest} menus={menus} host={host} closeThen={closeThen} />
      </>
    )
  }

  const project = projects?.current ? projects : null
  const library = sections?.library ?? null
  const runLibrary = library ? library.run : onLibrary
  const openFile = sections?.openFile ?? []
  const workspaces = hub.workspaces
  const personal = workspaces?.choices.find((choice) => choice.active)?.personal !== false
  const settingsOrgId = workspaces?.settingsOrgId ?? null

  const projectRow = project?.current && (
    <PaneRow
      host={host}
      paneKey="project"
      icon="worksets"
      label={project.current.name}
      rowProps={{ 'data-tile-row': 'project', 'data-project-tile': project.current.id }}
    >
      {project.onOverview && (
        <DropdownMenuItem onSelect={project.onOverview} data-project-tile-overview="">
          <MenuIcon icon={LayoutGrid} /> Project overview
        </DropdownMenuItem>
      )}
      <DropdownMenuItem disabled={!project.onSettings} onSelect={project.onSettings}>
        <MenuIcon icon={Settings2} /> Project settings…
      </DropdownMenuItem>
      {project.onPeople && (
        <DropdownMenuItem onSelect={project.onPeople}>
          <MenuIcon icon={Users} /> People and roles…
        </DropdownMenuItem>
      )}
      {project.onClose && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={project.onClose} data-project-tile-close="">
            <MenuIcon icon={LogOut} /> Close project
          </DropdownMenuItem>
        </>
      )}
    </PaneRow>
  )

  const libraryRow = (runLibrary || openFile.length > 0) && (
    <PaneRow
      host={host}
      paneKey="library"
      icon="doc-folder-open"
      label="Library"
      rowProps={{ 'data-tile-row': 'library', 'data-hub-library': '' }}
      onClick={(event) => {
        // The row itself opens Explorer (WTF4); hovering it or ArrowRight shows the pane. A finger
        // does not hover: its tap shows the pane, as on every other row.
        if (isTouchPointer()) return
        event.preventDefault()
        if (runLibrary && !library?.disabled) closeThen(runLibrary)
      }}
    >
      {runLibrary && (
        <DropdownMenuItem
          disabled={library?.disabled}
          data-key-action={library?.id}
          onSelect={() => closeThen(runLibrary)}
        >
          <MenuIcon icon="file-explorer" />
          <span className="min-w-0 flex-1">Explorer</span>
          {library?.shortcut ? (
            <MenuShortcut shortcut={library.shortcut} />
          ) : (
            LIBRARY_SHORTCUT[current] && (
              <ShortcutKeys shortcut={LIBRARY_SHORTCUT[current]} variant="ghost" />
            )
          )}
        </DropdownMenuItem>
      )}
      {openFile.map((action) => (
        <FileItem
          key={action.id}
          action={action}
          siblings={openFile}
          closeThen={closeThen}
          // Not the Library row's own open folder above it.
          icon={action.icon && action.icon !== 'doc-folder-open' ? action.icon : 'doc-folder'}
        />
      ))}
      {hub.recent.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <PaneHeading>Recent</PaneHeading>
          <RecentRows recent={hub.recent} close={close} />
        </>
      )}
    </PaneRow>
  )

  const projectsRow = hub.projects && projects && (
    <PaneRow
      host={host}
      paneKey="projects"
      icon="worksets"
      label="Projects"
      rowProps={{ 'data-tile-row': 'projects' }}
    >
      {hub.projects.recent.map((entry) => {
        const shown = entry.id === hub.projects?.current?.id
        return (
          <DropdownMenuItem
            key={entry.id}
            data-project-choice={entry.id}
            aria-current={shown || undefined}
            className={cn(shown && 'bg-accent font-medium')}
            onSelect={() => !shown && projects.onOpenProject(entry.id)}
          >
            <MenuIcon icon="worksets" /> <span className="truncate">{entry.name}</span>
            <span className="ml-auto flex shrink-0 items-center gap-0.5">
              <HubProjectSettingsButton
                name={entry.name}
                open={() => projects.onProjectSettings(entry.id)}
                close={close}
              />
              {!shown && (
                <HubNewWindowButton
                  name={entry.name}
                  target={{ kind: 'project', projectId: entry.id }}
                  close={close}
                />
              )}
            </span>
          </DropdownMenuItem>
        )
      })}
      {hub.projects.recent.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem onSelect={projects.onAllProjects}>
        <MenuIcon icon="worksets" /> All projects…
      </DropdownMenuItem>
    </PaneRow>
  )

  const workspaceRow = workspaces && (
    <PaneRow
      host={host}
      paneKey="workspace"
      icon={personal ? 'workspace-person' : Building2}
      label={workspaces.name}
      heading="Workspaces"
      shortcut={
        sections?.switcher?.shortcut && <MenuShortcut shortcut={sections.switcher.shortcut} />
      }
      rowProps={{ 'data-tile-row': 'workspace', 'data-workspace-switcher': '' }}
      paneProps={{ 'data-workspace-switcher-menu': '' }}
    >
      <DropdownMenuRadioGroup
        value={workspaces.choices.find((choice) => choice.active)?.id ?? ''}
        onValueChange={(id) => void chooseWorkspace(id)}
      >
        {workspaces.choices.map((choice) => (
          <DropdownMenuRadioItem
            key={choice.id}
            value={choice.id}
            data-workspace-choice={choice.id}
          >
            {choice.personal ? <User /> : <Building2 />}
            <span className="truncate">{choice.name}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      {/* The dialogs open a tick after the menu closes, so its focus return does not close them. */}
      <DropdownMenuItem
        onSelect={() => window.setTimeout(openCreateWorkspace, 0)}
        data-workspace-new=""
      >
        <MenuIcon icon={Plus} /> New workspace…
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!settingsOrgId}
        onSelect={() =>
          settingsOrgId && window.setTimeout(() => openOrganizationSettings(settingsOrgId), 0)
        }
        data-workspace-settings=""
      >
        <MenuIcon icon={Settings2} /> Workspace settings…
      </DropdownMenuItem>
    </PaneRow>
  )

  const create = menus && sections && sections.create.length > 0 && (
    <FileEntries entries={sections.create} menus={menus} host={host} closeThen={closeThen} />
  )
  const rest = slot
    ? slot.render(closeThen)
    : menus &&
      sections &&
      sections.rest.length > 0 && (
        <FileEntries entries={sections.rest} menus={menus} host={host} closeThen={closeThen} />
      )
  const desktop = windowsMode === 'desktop'
  const homeRow = hub.home && (
    <DropdownMenuItem onSelect={goHome} data-tile-row="home" data-switch-home="">
      <MenuIcon icon="home" /> Home
    </DropdownMenuItem>
  )
  const groups: ReactNode[] = [
    // First on a phone: on its side the menu's end is below the fold.
    phone && homeRow,
    projectRow,
    (create || libraryRow || projectsRow) && (
      <>
        {create}
        {libraryRow}
        {projectsRow}
      </>
    ),
    rest,
    ((!phone && homeRow) || workspaceRow || desktop) && (
      <>
        {!phone && homeRow}
        {workspaceRow}
        {desktop && <WindowsRow host={host} />}
      </>
    ),
  ].filter(Boolean)

  const rows = groups.map((group, index) => (
    <Fragment key={index}>
      {index > 0 && <DropdownMenuSeparator />}
      {group}
    </Fragment>
  ))
  return (
    <>
      {hub.apps.length > 1 && (
        <>
          <AppStrip hub={hub} canSwitch={canSwitch} onChooseApp={onChooseApp} />
          <DropdownMenuSeparator />
        </>
      )}
      {phone ? (
        <div data-tile-rows="">{rows}</div>
      ) : (
        <div className="flex gap-1.5">
          <div
            className="w-[260px] shrink-0"
            data-tile-rows=""
            // The panes' moves come here too: they are portalled children of the rows.
            onPointerMoveCapture={(event) => host.track(event.nativeEvent)}
          >
            {rows}
          </div>
          <div className="flex min-w-0 flex-1 flex-col border-l pl-1.5">
            <div
              ref={host.columnRef}
              className="flex min-h-0 flex-1 flex-col"
              // The open pane covers this box and grows it when taller.
              style={
                host.open && host.geometry
                  ? { minHeight: Math.max(host.geometry.height, host.paneHeight) }
                  : undefined
              }
              data-tile-column=""
            >
              {/* Only a menu without a single pane (no Library, projects or workspaces). */}
              {open && !host.open && hub.recent.length > 0 && (
                <>
                  <PaneHeading>Recent</PaneHeading>
                  <RecentRows recent={hub.recent} close={close} />
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
