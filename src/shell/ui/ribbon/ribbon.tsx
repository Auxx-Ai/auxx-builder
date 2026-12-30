import { PanelLeft, PanelRight, Search } from 'lucide-react'
import {
  type CSSProperties,
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { flushSync } from 'react-dom'
import { listenAppWindows } from '../../../app-windows/listen'
import { ownerWindow } from '../../../app-windows/owner'
import { SimpleTooltip } from '../../../ui/components/tooltip'
import { useDeviceLayout } from '../../../ui/lib/device-layout'
import { raiseKeyboardInTap } from '../../../ui/lib/coarse-pointer'
import { useTouchPointer } from '../../../ui/lib/pointer-kind'
import { cn } from '../../../ui/lib/utils'
import {
  type RibbonPreferenceStore,
  ribbonPreferenceStore,
  useRibbonCollapsed,
  useRibbonDisplay,
  useRibbonTab,
} from '../../../ui/ribbon-preference'
import { ToolbarScroll } from '../../../ui/toolbar-scroll'
import type { ToolbarMenuButton } from '../../actions/registry'
import {
  type RibbonButtonEntry,
  type RibbonGroupModel,
  type RibbonListRow,
  type RibbonListSection,
  type RibbonTabModel,
  ribbonModel,
} from '../../actions/ribbon-places'
import { actionsOnDevice } from './device-actions'
import { RibbonTabsSkeleton } from '../app-skeleton'
import { ToolsBody } from '../phone/tools-body'
import { RibbonQuickButton } from './ribbon-button'
import { type RibbonChrome, RibbonChromeContext, useRibbonChrome } from './ribbon-context'
import {
  RibbonFoldMeasurer,
  type RibbonLayoutSignature,
  ribbonLayoutSignature,
  sameRibbonLayoutSignature,
} from './ribbon-fold'
import { RibbonGroup } from './ribbon-group'
import { RibbonOptionsMenu } from './ribbon-options-menu'
import {
  chooseRibbonTab,
  INITIAL_RIBBON_TAB_STATE,
  nextRibbonTabState,
  ribbonAutoCollapsed,
  ribbonBodyHeightPx,
  ribbonCollapsedAt,
  ribbonSizing,
  ribbonTouchSizing,
  type RibbonTabState,
  type RibbonPresentation,
  tabsWithPressedButton,
  hasRunningTool,
} from './ribbon-layout'
import { type LentRibbon, ribbonGroupKey } from './contracts'
import { useRibbonReveal } from './ribbon-reveal'
import { useWindowWidth } from './ribbon-visibility'
import './ribbon.css'
import { traceSubtree } from '../../history/commit-trace-profiler'
import { keepShape, useKeptShape } from '../stable-shape'

/**
 * The ribbon: one row across the window's top in the three apps. The workspace tile at its left and
 * the settings tile at its right (`RB-1b`'s, passed as slots) beside a rounded panel holding the
 * tab row over the button row. The tabs, groups and buttons come from the app's lent ribbon through
 * `ribbonModel`; everything around the tabs is a slot, so the shell (`RB-1c`'s frame) and `RB-1b`
 * place their parts without this file knowing them.
 *
 * Tab row, left to right (R11, R17): `sidebarToggle`, the app's `docksStart`, `start` (File, Undo,
 * Redo), the tabs, `search` right after them (the AI tab and ⌘K); at the right `end` (the crumb),
 * the app's `docksEnd`, the Ribbon options chevron and `inspectorToggle`.
 */
export interface RibbonProps {
  /** The shown app's ribbon (`useShownRibbon`, `AppBarProps.ribbon`); absent: an empty tab row. */
  ribbon: LentRibbon | undefined
  /** The workspace tile, left of the panel (`RB-1b`'s `WorkspaceTile`). */
  workspaceTile?: ReactNode
  /** The settings tile, right of the panel (`RB-1b`'s `SettingsTile`). */
  settingsTile?: ReactNode
  /**
   * The tab row's first control when the app lends none (`LentRibbon.sidebarToggle`, R11): the
   * apps lend their own toggles, so the frame passes none today.
   */
  sidebarToggle?: ReactNode
  /** After the app's `docksStart`, before the tabs: File, Undo, Redo, Save. */
  start?: ReactNode
  /** After the tabs, at the right: the project and document crumb. */
  end?: ReactNode
  /** Right after the tabs: the AI tab and the ⌘K button (R11; `RibbonSearchField`). */
  search?: ReactNode
  /** The tab row's last control when the app lends none (`LentRibbon.inspectorToggle`, R11). */
  inspectorToggle?: ReactNode
  /** The app's chunk is loading: muted tab names and an empty button row, no tabs. */
  loading?: boolean
  /** The Shopify embed (R14): small buttons at every width, never collapsed, no collapse control. */
  embed?: boolean
  /**
   * Escape in the ribbon (M11): gives the focus back to the app's canvas (`LentRibbon.focusCanvas`)
   * and says whether a canvas took it. Absent, or false: the focused control is blurred.
   */
  onEscape?: () => boolean
  /** The saved state (tests pass their own; the browser tab's shared store by default). */
  store?: RibbonPreferenceStore
  className?: string
}

const NO_TABS: LentRibbon['tabs'] = []

const FOCUSABLE = '[data-ribbon-button], [data-ribbon-group-name]'

/** The shown, enabled-or-not focus stops of an element, in order (M11: arrows move between them). */
const focusStops = (root: HTMLElement | null) =>
  root ? Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)) : []

function sameArrayByRef<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameMenuButton(
  a: ToolbarMenuButton | undefined,
  b: ToolbarMenuButton | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.id === b.id && a.label === b.label && Object.is(a.icon, b.icon)
}

function sameListRow(a: RibbonListRow, b: RibbonListRow): boolean {
  return (
    a.id === b.id &&
    a.label === b.label &&
    a.shortcut === b.shortcut &&
    a.disabled === b.disabled &&
    a.disabledReason === b.disabledReason &&
    a.liveDisabled === b.liveDisabled &&
    a.checked === b.checked &&
    a.checkedFromButton === b.checkedFromButton &&
    Object.is(a.icon, b.icon) &&
    a.button === b.button &&
    a.run === b.run
  )
}

const keepItem = <T,>(prev: T | undefined, next: T): T => {
  if (prev === undefined || prev === next) return next
  const kept = keepShape(prev, next)
  return kept === prev ? prev : next
}

const entryKey = (entry: RibbonButtonEntry): string =>
  entry.kind === 'item' ? `item:${entry.item.id}` : `menu:${entry.menu}`

function reuseButtonEntry(
  prev: RibbonButtonEntry | undefined,
  next: RibbonButtonEntry,
): RibbonButtonEntry {
  if (!prev || prev.kind !== next.kind) return next
  if (prev.kind === 'item' && next.kind === 'item') {
    const item = keepItem(prev.item, next.item)
    return item === prev.item && prev.size === next.size ? prev : { ...next, item }
  }
  if (prev.kind === 'menu' && next.kind === 'menu') {
    const prevById = new Map(prev.items.map((item) => [item.id, item]))
    const items = next.items.map((item) => keepItem(prevById.get(item.id), item))
    const sameItems = sameArrayByRef(prev.items, items)
    if (
      prev.menu === next.menu &&
      prev.size === next.size &&
      sameMenuButton(prev.button, next.button) &&
      sameItems
    )
      return prev
    return { ...next, items: sameItems ? prev.items : items }
  }
  return next
}

function reuseListSection(
  prev: RibbonListSection | undefined,
  next: RibbonListSection,
): RibbonListSection {
  if (!prev) return next
  const prevById = new Map(prev.rows.map((row) => [row.id, row]))
  const rows = next.rows.map((row) => {
    const before = prevById.get(row.id)
    return before && sameListRow(before, row) ? before : row
  })
  const sameRows = sameArrayByRef(prev.rows, rows)
  if (prev.title === next.title && prev.submenu === next.submenu && sameRows) return prev
  return { ...next, rows: sameRows ? prev.rows : rows }
}

function reuseGroup(prev: RibbonGroupModel | undefined, next: RibbonGroupModel): RibbonGroupModel {
  if (!prev) return next
  const prevEntries = new Map(prev.buttons.map((entry) => [entryKey(entry), entry]))
  const buttons = next.buttons.map((entry) =>
    reuseButtonEntry(prevEntries.get(entryKey(entry)), entry),
  )
  const sameButtons = sameArrayByRef(prev.buttons, buttons)

  const prevSections = new Map<string | undefined, RibbonListSection>()
  for (const section of prev.list)
    if (!prevSections.has(section.title)) prevSections.set(section.title, section)
  const list = next.list.map((section) =>
    reuseListSection(prevSections.get(section.title), section),
  )
  const sameList = sameArrayByRef(prev.list, list)

  if (
    prev.id === next.id &&
    prev.label === next.label &&
    prev.icon === next.icon &&
    prev.priority === next.priority &&
    sameButtons &&
    sameList
  )
    return prev
  return {
    ...next,
    buttons: sameButtons ? prev.buttons : buttons,
    list: sameList ? prev.list : list,
  }
}

function reuseTab(prev: RibbonTabModel | undefined, next: RibbonTabModel): RibbonTabModel {
  if (!prev) return next
  const prevGroups = new Map(prev.groups.map((group) => [group.id, group]))
  const groups = next.groups.map((group) => reuseGroup(prevGroups.get(group.id), group))
  const sameGroups = sameArrayByRef(prev.groups, groups)
  if (
    prev.id === next.id &&
    prev.label === next.label &&
    prev.contextual === next.contextual &&
    sameGroups
  )
    return prev
  return { ...next, groups: sameGroups ? prev.groups : groups }
}

/**
 * Reuses unchanged tabs, groups, button entries and list sections from `prev`, so a view or
 * selection change that only updates a few actions leaves untouched tabs, groups and buttons with
 * identical object references and lets their `memo` wrappers skip rendering.
 */
export function reuseRibbonModel(
  prev: readonly RibbonTabModel[],
  next: RibbonTabModel[],
): RibbonTabModel[] {
  if (!prev.length) return next
  const prevTabs = new Map(prev.map((tab) => [tab.id, tab]))
  const tabs = next.map((tab) => reuseTab(prevTabs.get(tab.id), tab))
  return sameArrayByRef(prev, tabs) ? (prev as RibbonTabModel[]) : tabs
}

/**
 * The lent ribbon's tabs and its model (`ribbonModel`), kept while the tabs and actions read the
 * same (`useKeptShape`): the app lends new ones on every render, and a commit that changes no
 * button keeps the model, so the open tab's button row (`RibbonBody`, memoized) does not render
 * again. When a few actions change, `reuseRibbonModel` preserves unchanged tabs, groups and button
 * entries. The buttons run the latest lent handlers.
 */
export function useRibbonModel(ribbon: LentRibbon | undefined): {
  tabs: LentRibbon['tabs']
  model: RibbonTabModel[]
} {
  const tabs = useKeptShape(ribbon?.tabs ?? NO_TABS)
  const actions = useKeptShape(ribbon?.actions)
  const device = useDeviceLayout()
  const prevModel = useRef<RibbonTabModel[]>([])
  const model = useMemo(() => {
    const next = actions ? ribbonModel(actionsOnDevice(actions, device), { tabs }) : []
    const kept = reuseRibbonModel(prevModel.current, next)
    prevModel.current = kept
    return kept
  }, [actions, tabs, device])
  return { tabs, model }
}

function Ribbon({
  ribbon,
  workspaceTile,
  settingsTile,
  sidebarToggle,
  start,
  end,
  search,
  inspectorToggle,
  embed = false,
  onEscape,
  store = ribbonPreferenceStore(),
  className,
  loading = false,
}: RibbonProps) {
  const app = ribbon?.app ?? 'design'
  const savedCollapsed = useRibbonCollapsed(store)
  const savedTab = useRibbonTab(app, store)
  const display = useRibbonDisplay(store)
  // Shortcut badges on the buttons, in the embed too: it has no Ribbon options, so the default (on)
  // holds there unless Settings turned it off.
  const preferences = store.preferences()
  const readBadges = () => preferences.get('general.ribbonShortcutBadges')
  const badges = useSyncExternalStore(preferences.subscribe, readBadges, readBadges)
  // A finger has no chords to type: the buttons keep the room for their labels until a mouse or a
  // physical key is used.
  const shownBadges = badges && !useTouchPointer()
  const setBadges = useCallback(
    (on: boolean) => {
      store.preferences().set('general.ribbonShortcutBadges', on)
    },
    [store],
  )
  const width = useWindowWidth()
  const touch = useDeviceLayout() === 'tablet'
  const sizing = touch ? ribbonTouchSizing(display) : ribbonSizing(display, width, embed)
  const autoCollapsed = ribbonAutoCollapsed(width, embed, touch)
  const collapsed = ribbonCollapsedAt(savedCollapsed, width, embed, touch)

  const { tabs, model } = useRibbonModel(ribbon)
  // A mode's own row (Walk) in place of the tabs; the open tab is kept for when it goes.
  const exclusive = ribbon?.exclusiveRow

  // The open tab (R10, the plan's Tab memory); a change of app starts over from its saved tab.
  const [tabState, setTabState] = useState<{ app: string; state: RibbonTabState }>({
    app,
    state: INITIAL_RIBBON_TAB_STATE,
  })
  const current = tabState.app === app ? tabState.state : INITIAL_RIBBON_TAB_STATE
  const next = nextRibbonTabState(current, tabs, savedTab)
  if (next !== tabState.state || tabState.app !== app) setTabState({ app, state: next })
  const active = next.active
  const activeTab = model.find((tab) => tab.id === active)
  const marked = useMemo(() => tabsWithPressedButton(model, active), [model, active])

  const [peek, setPeek] = useState(false)
  useEffect(() => {
    if (!collapsed) setPeek(false)
  }, [collapsed])

  // Search's Reveal (`ribbon-reveal.ts`): the request opens its tab (a contextual one without
  // saving it), the overlay when the window keeps the ribbon collapsed, and the group's list for a
  // list-only entry; the module outlines the element.
  const reveal = useRibbonReveal(ribbon?.app)
  const [revealedList, setRevealedList] = useState<{
    group: string
    serial: number
    section?: string
  } | null>(null)
  const revealSerial = useRef(0)
  useEffect(() => {
    if (!reveal || reveal.serial === revealSerial.current) return
    revealSerial.current = reveal.serial
    const { target } = reveal
    if (target.kind !== 'ribbon') return
    setTabState((value) => ({
      app,
      state: chooseRibbonTab(
        value.app === app ? value.state : INITIAL_RIBBON_TAB_STATE,
        target.tab,
      ),
    }))
    if (autoCollapsed) setPeek(true)
    setRevealedList(
      target.listOnly
        ? {
            group: target.group,
            serial: reveal.serial,
            ...(target.section !== undefined ? { section: target.section } : {}),
          }
        : null,
    )
  }, [reveal, app, autoCollapsed])

  const panelRef = useRef<HTMLDivElement>(null)
  const tabListRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const choose = useCallback(
    (id: string) => {
      setTabState((value) => ({ app, state: chooseRibbonTab(value.state, id) }))
      if (!tabs.find((tab) => tab.id === id)?.contextual) store.setTab(app, id)
    },
    [app, tabs, store],
  )
  // The Show gallery of Ribbon options (RO3), a tab's double-click and ⌃F1 (RO5); the window's
  // width keeps it collapsed under 800 px (RO6).
  const setCollapsed = useCallback(
    (value: boolean) => {
      if (embed || autoCollapsed) return
      store.setCollapsed(value)
      setPeek(false)
    },
    [embed, autoCollapsed, store],
  )
  const toggleCollapsed = useCallback(
    () => setCollapsed(!savedCollapsed),
    [setCollapsed, savedCollapsed],
  )

  const escape = useCallback(() => {
    setPeek(false)
    if (!onEscape?.()) (document.activeElement as HTMLElement | null)?.blur?.()
  }, [onEscape])

  // A command can take its own button away (Select All opens Modify | Multi-Select): the focus goes
  // to the canvas, as after Escape, instead of to nothing.
  const focusedControl = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const control = focusedControl.current
    if (!control || control.isConnected) return
    focusedControl.current = null
    const page = control.ownerDocument
    if (page.activeElement === page.body) onEscape?.()
  })

  const focusActiveTab = useCallback(() => {
    tabListRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
  }, [])

  // ↓ from a tab in a collapsed ribbon opens the overlay, then focuses its first button.
  const [focusBody, setFocusBody] = useState(false)
  useEffect(() => {
    if (!focusBody) return
    setFocusBody(false)
    focusStops(bodyRef.current)[0]?.focus()
  }, [focusBody])

  // F10 and ⌃F2 focus the tab row (M11); ⌃F1 collapses or expands (R9). Only the shown ribbon.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!panelRef.current?.getClientRects().length) return
      const plain = !event.altKey && !event.metaKey && !event.shiftKey
      if (
        (event.key === 'F10' && plain && !event.ctrlKey) ||
        (event.key === 'F2' && plain && event.ctrlKey)
      ) {
        event.preventDefault()
        focusActiveTab()
      } else if (event.key === 'F1' && plain && event.ctrlKey) {
        event.preventDefault()
        toggleCollapsed()
      }
    }
    return listenAppWindows('window', 'keydown', onKey)
  }, [focusActiveTab, toggleCollapsed])

  // A press outside the panel closes the collapsed ribbon's overlay (R9).
  useEffect(() => {
    if (!peek) return
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (panelRef.current?.contains(target)) return
      // Menus opened from the overlay are portalled; a press in one is not outside.
      if (target?.closest('[data-radix-popper-content-wrapper]')) return
      setPeek(false)
    }
    // A press in a popped-out tile's window is outside too.
    return listenAppWindows('document', 'pointerdown', onDown, true)
  }, [peek])

  const onTabClick = useCallback(
    (id: string) => {
      if (collapsed) setPeek(id !== active || !peek)
      choose(id)
    },
    [collapsed, active, peek, choose],
  )

  // M11: arrows move between tabs, ↓ enters the buttons, Escape goes back to the canvas.
  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return
    // A mode's row has one tab: the arrows have nowhere to go.
    const keyTabs = exclusive ? [] : tabs
    const index = keyTabs.findIndex((tab) => tab.id === active)
    const move = (to: number) => {
      const tab = keyTabs[(to + keyTabs.length) % keyTabs.length]
      if (!tab) return
      event.preventDefault()
      choose(tab.id)
      ownerWindow(event.currentTarget).requestAnimationFrame(focusActiveTab)
    }
    if (event.key === 'ArrowRight') move(index + 1)
    else if (event.key === 'ArrowLeft') move(index - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(keyTabs.length - 1)
    else if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (collapsed) setPeek(true)
      setFocusBody(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      escape()
    }
  }

  const onBodyKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Keys in a menu opened from the row bubble here through React; the menu handles its own.
    if (!event.currentTarget.contains(event.target as Node)) return
    const stops = focusStops(bodyRef.current)
    const index = stops.indexOf(event.target as HTMLElement)
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      if (index < 0) return
      event.preventDefault()
      const step = event.key === 'ArrowRight' ? 1 : -1
      stops[(index + step + stops.length) % stops.length]?.focus()
    } else if (event.key === 'ArrowUp' && !(event.target as Element).closest('[aria-haspopup]')) {
      event.preventDefault()
      focusActiveTab()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      escape()
    }
  }

  const hasActiveTab = !!activeTab
  const hasExclusive = !!exclusive
  const afterRunRef = useRef({ tabs, active, choose })
  afterRunRef.current = { tabs, active, choose }
  const chrome: RibbonChrome = useMemo(
    () => ({
      mode: sizing.mode,
      largeRow: sizing.largeRow,
      touch,
      // The tiles go compact with the panel: collapsed, or with no tab to show (the home screen).
      collapsed: !hasExclusive && (collapsed || (!loading && !hasActiveTab)),
      embed,
      badges: shownBadges,
      ...(ribbon?.describe ? { describe: ribbon.describe } : {}),
      afterRun: () => {
        setPeek(false)
        // A command run from another tab while an edit session's tab shows goes back to it, as
        // Revit's, so Finish and the session's commands stay at hand.
        const current = afterRunRef.current
        const session = current.tabs.find((tab) => tab.session)
        if (session && session.id !== current.active) current.choose(session.id)
      },
    }),
    [
      sizing.mode,
      sizing.largeRow,
      touch,
      collapsed,
      loading,
      hasActiveTab,
      embed,
      shownBadges,
      ribbon?.describe,
      hasExclusive,
    ],
  )

  // The panel toggles keep their places while the app's chunk loads and on the project overview
  // (no app toggles yet): disabled stand-ins, so File and the tabs do not shift when the app's
  // own toggles arrive. None on the home screen (no ribbon).
  const placeholders = !!ribbon || loading
  const leftToggle =
    ribbon?.sidebarToggle ??
    sidebarToggle ??
    (placeholders ? (
      <RibbonQuickButton label="Sidebar" disabled data-panel-toggle-placeholder="left">
        <PanelLeft />
      </RibbonQuickButton>
    ) : undefined)
  const rightToggle =
    ribbon?.inspectorToggle ??
    inspectorToggle ??
    (placeholders && !embed ? (
      <RibbonQuickButton label="Inspector" disabled data-panel-toggle-placeholder="right">
        <PanelRight />
      </RibbonQuickButton>
    ) : undefined)
  const bodyId = `ribbon-body-${app}`
  // Remount the search slot when entering/leaving a session or exclusive mode (e.g. Family Editor)
  // so its tooltip ("Search commands ⌘K") never stays stuck open across the tab-row switch (F20).
  const searchResetKey = `${exclusive?.id ?? ''}:${tabs.find((tab) => tab.session)?.id ?? ''}`
  const showBody = !collapsed || peek
  // A contextual tab's button row is drawn in the action bar's amber with its own amber border
  // (`.ribbon-contextual` in `ribbon.css`); the tab row above keeps the panel's grey border.
  const contextualBody = !!exclusive || (showBody && !!activeTab?.contextual)
  return (
    <RibbonChromeContext.Provider value={chrome}>
      <div
        className={cn('ribbon flex shrink-0 gap-1.5 px-1.5 pt-1.5', className)}
        // The tab row's height and the button row's (`.ribbon-body-row` in `ribbon.css`; 94 px large, CI11).
        style={
          {
            '--ribbon-tab-row-height': touch ? '2.75rem' : sizing.largeRow ? '2rem' : '1.75rem',
            '--ribbon-body-height': `${ribbonBodyHeightPx(sizing.mode, touch)}px`,
          } as CSSProperties
        }
        data-ribbon={app}
        data-collapsed={collapsed || undefined}
        data-ribbon-mode={sizing.mode}
      >
        {workspaceTile}
        <div
          ref={panelRef}
          role="toolbar"
          aria-label="Ribbon"
          onFocus={(event) => {
            // Menus opened from the ribbon are portalled: their focus is not the ribbon's.
            if (event.currentTarget.contains(event.target)) focusedControl.current = event.target
          }}
          className="ribbon-panel relative min-w-0 flex-1 rounded-lg border bg-background shadow-xs"
        >
          <div
            className={cn(
              'ribbon-tab-row flex items-center gap-0.5 px-1',
              touch ? 'h-11' : sizing.largeRow ? 'h-8' : 'h-7',
              // The amber body draws the line under the tabs itself (CMT12).
              (!collapsed || exclusive) && !contextualBody && 'border-b',
            )}
          >
            {leftToggle}
            {leftToggle && <RibbonDivider />}
            {ribbon?.docksStart}
            {start}
            {(start || ribbon?.docksStart) && (ribbon || loading) && <RibbonDivider />}
            {loading && <RibbonTabsSkeleton />}
            <ToolbarScroll
              className="ribbon-tabs"
              contentClassName="ribbon-tabs-content"
              revealKey={active ? `tab:${active}` : null}
              labels={{ left: 'Scroll tabs left', right: 'Scroll tabs right' }}
            >
              <div
                ref={tabListRef}
                role="tablist"
                aria-label="Ribbon tabs"
                className="flex items-stretch gap-0.5"
                onKeyDown={onTabKeyDown}
              >
                {exclusive ? (
                  <RibbonTabButton
                    id={exclusive.id}
                    label={exclusive.label}
                    contextual
                    app={app}
                    selected
                    expanded
                    marked={false}
                    onClick={() => {}}
                    onDoubleClick={() => {}}
                  />
                ) : null}
                {(exclusive ? [] : model).map((tab) => (
                  <RibbonTabButton
                    key={tab.id}
                    id={tab.id}
                    label={tab.label}
                    contextual={tab.contextual}
                    app={app}
                    selected={tab.id === active}
                    expanded={showBody}
                    marked={marked.has(tab.id)}
                    onClick={onTabClick}
                    onDoubleClick={toggleCollapsed}
                  />
                ))}
              </div>
            </ToolbarScroll>
            <Fragment key={searchResetKey}>{search}</Fragment>
            {/* The tabs hug their labels (`ribbon.css`); the rest of the row goes to the right. */}
            <span className="min-w-0 flex-1" data-ribbon-spacer="" />
            {end && <div className="flex min-w-0 shrink items-center">{end}</div>}
            {ribbon?.docksEnd && <RibbonDivider />}
            {ribbon?.docksEnd}
            {/*
             * Ribbon options: also under 800 px; none in the embed (R14), nor without a ribbon
             *                 (the home screen).
             */}
            {!embed && (ribbon || loading) && (
              <RibbonOptionsMenu
                collapsed={savedCollapsed}
                narrow={autoCollapsed}
                display={display}
                badges={badges}
                onCollapsedChange={setCollapsed}
                onDisplayChange={store.setDisplay}
                onBadgesChange={setBadges}
              />
            )}
            {rightToggle}
          </div>
          {loading && !collapsed && <div className="ribbon-body-row" aria-hidden />}
          {exclusive ? (
            <div
              id={bodyId}
              ref={bodyRef}
              role="tabpanel"
              aria-label={exclusive.label}
              className="ribbon-body ribbon-contextual ri-signals"
              data-ribbon-exclusive={exclusive.id}
              onKeyDown={onBodyKeyDown}
            >
              <div className="ribbon-body-row flex items-center gap-1 px-2">
                {exclusive.content}
              </div>
            </div>
          ) : (
            showBody &&
            activeTab && (
              <div
                id={bodyId}
                ref={bodyRef}
                role="tabpanel"
                aria-label={activeTab.label}
                className={cn(
                  'ribbon-body',
                  collapsed && 'ribbon-peek',
                  // Its icons in Amber with signals.
                  activeTab.contextual && 'ribbon-contextual ri-signals',
                )}
                onKeyDown={onBodyKeyDown}
              >
                {touch && collapsed ? (
                  // PT7: a finger's buttons, with their names, in place of one scrolling row.
                  <div className="ribbon-touch-peek">
                    <ToolsBody
                      tab={activeTab}
                      content={ribbon?.groupContent}
                      reveal={revealedList}
                      onCommand={chrome.afterRun ?? (() => {})}
                    />
                  </div>
                ) : (
                  <RibbonBody
                    tab={activeTab}
                    fold={sizing.fold}
                    revealedList={revealedList}
                    content={ribbon?.groupContent}
                  />
                )}
              </div>
            )
          )}
        </div>
        {settingsTile}
      </div>
    </RibbonChromeContext.Provider>
  )
}

/** A 1 px divider of the tab row. */
function RibbonDivider({ wide }: { wide?: boolean }) {
  return <span aria-hidden className={cn('h-4 w-px shrink-0 bg-border', wide ? 'mx-2' : 'mx-1')} />
}

/**
 * One tab (R10, R13): `--secondary` with a 2 px `--info` underline when open; a contextual tab with
 * the action bar's amber at its top edge; a dot when a pressed tool's button is on it (the plan's
 * Behaviour). A double-click collapses or expands the ribbon (R9).
 */
const RibbonTabButton = memo(function RibbonTabButton({
  id,
  label,
  contextual,
  app,
  selected,
  expanded,
  marked,
  onClick,
  onDoubleClick,
}: {
  id: string
  label: string
  contextual?: boolean
  app: string
  selected: boolean
  expanded: boolean
  marked: boolean
  onClick: (id: string) => void
  onDoubleClick: () => void
}) {
  return (
    <button
      type="button"
      role="tab"
      id={`ribbon-tab-${app}-${id}`}
      aria-selected={selected}
      aria-controls={selected && expanded ? `ribbon-body-${app}` : undefined}
      tabIndex={selected ? 0 : -1}
      data-ribbon-tab={id}
      data-toolbar-item={`tab:${id}`}
      data-contextual={contextual || undefined}
      onClick={() => onClick(id)}
      onDoubleClick={onDoubleClick}
      // The button fills the tab row's height (its marks sit on the panel's edges, as the mockup's);
      // the pill inside is the 24 px tab the eye reads.
      className={cn(
        'ribbon-tab group/tab relative flex h-full shrink-0 items-center px-px text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground',
        (selected || contextual) && 'text-foreground',
      )}
    >
      {contextual && (
        <span
          aria-hidden
          data-ribbon-tab-edge=""
          className="absolute inset-x-1 top-0 h-[3px] rounded-full bg-[var(--action-bar-border)]"
        />
      )}
      <span
        className={cn(
          'ribbon-tab-pill relative flex h-6 items-center rounded px-2.5 group-hover/tab:bg-accent group-focus-visible/tab:ring-2 group-focus-visible/tab:ring-ring',
          selected && 'bg-secondary font-medium',
          // A contextual tab is amber across its whole pill.
          contextual && 'bg-[var(--action-bar-bg)] group-hover/tab:bg-[var(--action-bar-bg)]',
        )}
      >
        {label}
        {marked && (
          <span
            aria-hidden
            data-ribbon-tab-dot=""
            className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-info"
          />
        )}
      </span>
      {selected && !contextual && (
        <span aria-hidden className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-info" />
      )}
    </button>
  )
})

/**
 * The open tab's button row (R5, the plan's Overflow): its groups divided by 1 px lines; when they
 * do not fit, the groups stack, fold by priority and finally scroll (R19).
 * Under `memo`: `Ribbon` renders with every render of the app, whose slots are new each time.
 */
const RibbonBody = memo(function RibbonBody({
  tab,
  fold,
  revealedList,
  content,
}: {
  tab: RibbonTabModel
  fold: boolean
  /** A list-only entry revealed by Search (M9): its group's list opens. */
  revealedList: { group: string; serial: number; section?: string } | null
  /** The app's own content by `tab:group` (`LentRibbon.groupContent`). */
  content?: LentRibbon['groupContent']
}) {
  const { mode, badges } = useRibbonChrome()
  // A group kept for lent content (`RibbonGroupSpec.content`) that has none now is left out.
  const shown = tab.groups.filter(
    (group) =>
      group.buttons.length > 0 ||
      group.list.length > 0 ||
      content?.[ribbonGroupKey(tab.id, group.id)] !== undefined,
  )
  const outerRef = useRef<HTMLDivElement>(null)
  const [states, setStates] = useState<ReadonlyMap<string, RibbonPresentation>>(() => new Map())
  const layout = ribbonLayoutSignature({
    tabId: tab.id,
    mode,
    fold,
    badges,
    shown,
    revealedList,
    content,
  })
  const options = shown.map((group, i) => {
    const fields = content?.[ribbonGroupKey(tab.id, group.id)] !== undefined
    const adjustable = fold && !fields && group.buttons.length > 0
    const compact =
      adjustable &&
      (mode === 'large' || mode === 'dense') &&
      group.buttons.some((b) => b.size === 'large')
    const menu = adjustable && i > 0 && !hasRunningTool(group)
    const requested = states.get(group.id)
    const state: RibbonPresentation =
      requested === 'menu' && menu
        ? 'menu'
        : requested === 'compact' && compact
          ? 'compact'
          : 'full'
    return { id: group.id, key: layout.keys[i], priority: group.priority, state, compact, menu }
  })
  const latest = useRef(options)
  const [measurer] = useState(
    () =>
      new RibbonFoldMeasurer({
        read: () => {
          const outer = outerRef.current
          if (!outer) return { groups: [], rowWidth: 0 }
          const nodes = outer.querySelectorAll<HTMLElement>('[data-ribbon-group]')
          const groups = latest.current.map((opt, i) => {
            const el = nodes[i]
            return {
              ...opt,
              width: el.offsetWidth,
              locked:
                el.contains(el.ownerDocument.activeElement) ||
                !!el.querySelector('[aria-expanded="true"]'),
            }
          })
          return { groups, rowWidth: outer.clientWidth }
        },
        apply: (next) => {
          const choices = new Map(latest.current.map((g, i) => [g.id, next[i]]))
          flushSync(() => setStates(choices))
        },
      }),
  )
  const lastLayout = useRef<RibbonLayoutSignature | null>(null)
  useLayoutEffect(() => {
    const eligibilityChanged = options.some((o, i) => o.menu !== latest.current[i]?.menu)
    latest.current = options
    if (
      !eligibilityChanged &&
      lastLayout.current !== null &&
      sameRibbonLayoutSignature(lastLayout.current, layout)
    )
      return
    lastLayout.current = layout
    measurer.request()
  })

  useLayoutEffect(() => {
    const outer = outerRef.current
    if (!outer) return
    measurer.attach(outer)
    const fonts = outer.ownerDocument.fonts
    const refresh = () => {
      measurer.reset()
      measurer.request()
    }
    fonts?.addEventListener('loadingdone', refresh)
    // Split buttons may change their last-used face locally. A closed popover also releases
    // its trigger for resizing, even if the outer row width hasn't changed.
    const Observer = ownerWindow(outer).MutationObserver
    const observer =
      Observer &&
      new Observer((changes) => {
        if (changes.some((c) => c.attributeName === 'data-ribbon-button')) refresh()
        else if (
          changes.some((c) => (c.target as HTMLElement).getAttribute('aria-expanded') !== 'true')
        )
          measurer.request()
      })
    observer?.observe(outer, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-expanded', 'data-ribbon-button'],
    })
    return () => {
      observer?.disconnect()
      fonts?.removeEventListener('loadingdone', refresh)
      measurer.detach()
    }
  }, [measurer])

  return (
    <div
      ref={outerRef}
      onBlur={() => measurer.request()}
      className={cn('ribbon-body-row flex px-1', mode === 'large' ? 'pt-1' : 'pt-0.5')}
    >
      <ToolbarScroll
        className="ribbon-body-scroll"
        contentClassName="ribbon-body-content"
        labels={{ left: 'Scroll tools left', right: 'Scroll tools right' }}
      >
        {shown.map((group, index) => (
          <div key={group.id} className="flex items-stretch">
            {index > 0 && <span aria-hidden className="mx-1 my-1 w-px bg-border" />}
            <RibbonGroup
              group={group}
              folded={options[index].state === 'menu'}
              compact={options[index].state === 'compact'}
              revealSerial={revealedList?.group === group.id ? revealedList.serial : undefined}
              revealSection={revealedList?.group === group.id ? revealedList.section : undefined}
              content={content?.[ribbonGroupKey(tab.id, group.id)]}
            />
          </div>
        ))}
      </ToolbarScroll>
    </div>
  )
})

/**
 * The command search of the tab row (R11), right after the tabs: a compact ⌘K button opening the
 * palette (`CommandSearch`); the frame passes `onOpen`.
 */
export function RibbonSearchField({
  onOpen,
  shortcut = '⌘K',
  placeholder = 'Search commands',
  className,
}: {
  onOpen: () => void
  shortcut?: string
  placeholder?: string
  className?: string
}) {
  // Ignore programmatic focus right after mount (e.g. dialog close fallback when entering Family
  // Editor remounts the search slot) and non-keyboard focus so "Search commands ⌘K" never stays
  // stuck open over the ribbon (F20).
  const acceptFocusTooltip = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const win = ownerWindow(button.current)
    let outer = 0
    let inner = 0
    outer = win.requestAnimationFrame(() => {
      inner = win.requestAnimationFrame(() => {
        acceptFocusTooltip.current = true
      })
    })
    return () => {
      win.cancelAnimationFrame(outer)
      win.cancelAnimationFrame(inner)
    }
  }, [])
  return (
    <SimpleTooltip content={placeholder} shortcut={shortcut} closeOnClick>
      <button
        ref={button}
        type="button"
        data-ribbon-search=""
        aria-label={placeholder}
        aria-keyshortcuts={shortcut}
        onClick={(event) => {
          raiseKeyboardInTap(event.currentTarget.ownerDocument)
          onOpen()
        }}
        onFocus={(e) => {
          let focusVisible = false
          try {
            focusVisible = e.currentTarget.matches(':focus-visible')
          } catch {
            focusVisible = false
          }
          if (!acceptFocusTooltip.current || !focusVisible) e.preventDefault()
        }}
        className={cn(
          'ml-1 flex h-6 shrink-0 items-center gap-1 rounded-md border bg-muted/50 px-1.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:border-ring',
          className,
        )}
      >
        <Search className="size-3.5 shrink-0" />
        <kbd className="font-sans text-[11px]">{shortcut}</kbd>
      </button>
    </SimpleTooltip>
  )
}

/** `Ribbon` under a `Profiler` in the profiling build. */
const TracedRibbon = traceSubtree('ribbon', Ribbon)
export { TracedRibbon as Ribbon }
