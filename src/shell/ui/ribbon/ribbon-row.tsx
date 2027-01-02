/**
 * The ribbon row: the top of the window in the three apps, in place of the app bar, which is gone.
 * The row is a `header` (the apps' `headerRef`, the shell's `store.bar`) holding one `Ribbon`,
 * which draws, 6 px apart on the muted ground:
 *
 * - the **workspace tile** (`WorkspaceTile`): the app's mark and the File pill; its menu the hub
 *   and the app's File entries (which took File out of the tab row);
 * - the **ribbon panel**: the app's Sidebar toggle, Undo and Redo (`FileHistory`), the tabs,
 *   the document crumb (`DocumentCrumb`), Search (⌘K), the agent button, the app's docks, the
 *   collapse chevron and the app's Inspector toggle, over the button row;
 * - the **settings tile** (`SettingsTile`): the account, Settings, Dark mode, the agent connection
 *   and Help; none in the embed (M13).
 *
 * Inside a project the shell's places join the app's ribbon (`withShellRibbon`, M6). The side
 * panels, the workspace and the status bar sit under the row; inside a project its tab bar and rail
 * sit under the row too (the brief's `RB-1c` notes). Under 800 px the ribbon collapses to its tab
 * row by itself (`Ribbon`, R12); a phone has `PhoneHeader` in its place and the ribbon in the
 * dock's Tools sheet. The activity indicator's bar lies over the row's bottom edge
 * (`RibbonActivityBar`).
 */
import { Expand, Minimize } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import {
  type ComponentProps,
  type PointerEventHandler,
  type Ref,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react'
import { Button } from '../../../ui/components/button'
import { usePhone } from '../../../ui/lib/device-layout'
import { AgentMenuButton } from '../../agent/agent-buttons'
import type { AppBarEmbed, AppBarMenus, AppBarTitle } from '../../app-bar'
import { useKeptShape } from '../stable-shape'
import type { KeptAppKind } from '../../app-visibility'
import { useShellMenus, withShellRibbon } from '../../shell-menus'
import { setWindowTitle, windowTitleText } from '../../document-windows'
import { setActiveWindowDocument } from '../../../app-windows/window-documents'
import { type ShellSlotsStore, useShownSlotValue } from '../../shell-slots'
import type { AppSwitcher, AppSwitcherCurrent, SwitchDocumentKind } from '../app-switcher'
import { PhoneHeader } from '../phone/phone-header'
import { useProjectSwitcher } from '../project-switcher'
import type { LentRibbon } from './contracts'
import { DocumentCrumb } from './document-crumb'
import { FileHistory } from './file-history'
import { RibbonActivityBar } from '../activity/ribbon-activity-bar'
import { useShownRibbon } from './lent-ribbon'
import { Ribbon, RibbonSearchField } from './ribbon'
import { useRibbonChrome } from './ribbon-context'
import type { RibbonHome } from '../../actions/registry'
import type { MenuCommand } from '../application-menu'
import {
  isSettingsTileAction,
  SettingsTile,
  type SettingsTileMenus,
  type SettingsTileSearchSource,
  type SettingsTileTitle,
} from './settings-tile'
import { type HubRecentDocument, WorkspaceTile } from './workspace-tile'

/** What the row shows, from the shown app's lent values (inside the shell) or `AppBarProps` (embed). */
export interface RibbonRowValues {
  /** The app whose tiles these are (the stripes' ramp). */
  kind: SwitchDocumentKind
  /** The workspace tile's switcher (an app, or `'home'` on the home screen). */
  switcher: Omit<ComponentProps<typeof AppSwitcher>, 'current'> & {
    current: AppSwitcherCurrent
    /** The hub's Recent documents (`AppBarBrand.recent`). */
    recent?: readonly HubRecentDocument[]
  }
  /** The open document (absent: none, the project overview shows the project's). */
  title?: AppBarTitle
  /** The app's ribbon (`LentRibbon`); absent while its chunk loads, on the overview and home. */
  ribbon?: LentRibbon
  /**
   * The menus as lent (`AppBarMenus`; the project overview's own): File (in the workspace tile),
   * Undo, Redo, Help and the command search. Absent while the app's chunk loads.
   */
  menus?: AppBarMenus
  /** The app's chunk is loading: the ribbon's skeleton (`RibbonTabsSkeleton`). */
  loading?: boolean
  /** The embed (M13): the tile shows the app only, no settings tile, the expand control at the end. */
  embed?: AppBarEmbed
}

/** The workspace tile, compact while the ribbon is collapsed (it reads the ribbon's chrome). */
function RowWorkspaceTile(props: Omit<ComponentProps<typeof WorkspaceTile>, 'collapsed'>) {
  const { collapsed } = useRibbonChrome()
  return <WorkspaceTile {...props} collapsed={collapsed} />
}

/** `SettingsTile` rendered again only when one of its props is a new object. */
const MemoSettingsTile = memo(SettingsTile)

/**
 * The settings tile, compact while the ribbon is collapsed. It gets only what it reads, kept from
 * render to render (`CC-6` round 2): the app lends a new title, menus and ribbon on every render,
 * so a commit that changes nothing the tile shows does not render it. Its handlers call the latest
 * lent ones.
 */
export function RowSettingsTile({
  kind,
  title,
  menus,
  ribbon,
}: {
  kind: AppSwitcherCurrent
  title?: AppBarTitle
  menus?: AppBarMenus
  ribbon?: LentRibbon
}) {
  const { collapsed } = useRibbonChrome()
  const latest = useRef({ title, menus })
  latest.current = { title, menus }
  const searchSnapshot = useRef<{ menus?: AppBarMenus; ribbon?: LentRibbon }>({ menus, ribbon })
  if (searchSnapshot.current.menus !== menus || searchSnapshot.current.ribbon !== ribbon) {
    searchSnapshot.current = { menus, ribbon }
  }
  const searchListeners = useRef(new Set<() => void>())
  useEffect(() => {
    if (!searchListeners.current.size) return
    for (const listener of searchListeners.current) listener()
  }, [menus, ribbon])
  const searchSource = useMemo<SettingsTileSearchSource>(
    () => ({
      read: () => searchSnapshot.current,
      subscribe: (listener) => {
        searchListeners.current.add(listener)
        return () => {
          searchListeners.current.delete(listener)
        }
      },
    }),
    [],
  )
  const hasTitle = !!title
  const hasDocument = !!title?.hasDocument
  const canOpenSettings = !!title?.onSettings
  const tileTitle = useMemo<SettingsTileTitle | undefined>(
    () =>
      hasTitle
        ? {
            hasDocument,
            ...(canOpenSettings ? { onSettings: () => latest.current.title?.onSettings?.() } : {}),
          }
        : undefined,
    [hasTitle, hasDocument, canOpenSettings],
  )
  const filteredActions = menus?.actions.filter((action) =>
    isSettingsTileAction(action as MenuCommand & { home?: RibbonHome }),
  )
  const actions = useKeptShape(filteredActions)
  const structure = menus?.structure
  const tileMenus = useMemo<SettingsTileMenus | undefined>(
    () =>
      actions && structure
        ? {
            actions,
            structure,
            onPaletteOpenChange: (open) => latest.current.menus?.onPaletteOpenChange(open),
          }
        : undefined,
    [actions, structure],
  )
  const settingsChoice = useKeptShape(ribbon?.settingsChoice)
  return (
    <MemoSettingsTile
      kind={kind}
      title={tileTitle}
      menus={tileMenus}
      settingsChoice={settingsChoice}
      searchSource={searchSource}
      collapsed={collapsed}
    />
  )
}

/** An empty ribbon for the shell's Project tab where no app lends one (the project overview, M6). */
const emptyRibbon = (app: SwitchDocumentKind): LentRibbon => ({
  app,
  tabs: [],
  actions: { toolbar: [], menu: [] },
})

/**
 * The row itself: one `Ribbon` with the tiles and the tab row's parts as its slots (R3a, R17).
 * `barRef` is the app's `headerRef` (an app finds its name field in it).
 */
export function RibbonRow({
  values,
  barRef,
  captureFocus,
  ...data
}: {
  values: RibbonRowValues
  barRef?: Ref<HTMLElement>
  captureFocus?: PointerEventHandler<HTMLElement>
} & Record<`data-${string}`, string | boolean | undefined>) {
  const { kind, embed, menus, title } = values
  // M6: inside a project the shell's Project tab and Window group join the app's ribbon; on the
  // overview they are the whole ribbon.
  const shellMenus = useShellMenus()
  const empty = useMemo(() => emptyRibbon(kind), [kind])
  const lent = values.ribbon ?? (shellMenus && !values.loading ? empty : undefined)
  const ribbon = useMemo(
    () => (lent && !embed ? withShellRibbon(lent, shellMenus) : lent),
    [lent, shellMenus, embed],
  )
  const tabs = useMemo(
    () => values.ribbon?.tabs.filter((tab) => !tab.contextual).map((tab) => tab.label),
    [values.ribbon],
  )
  const onPaletteOpenChange = menus?.onPaletteOpenChange
  // The home screen: no document, no ribbon, no menus. The row keeps its shape (compact tiles
  // beside a one-row panel, the workspace tile reading Home) without a disabled Undo and Redo that
  // have nothing to act on.
  const home = !ribbon && !values.loading && !menus && values.switcher.current === 'home'
  const phone = usePhone()
  const workspaceTile = (
    <RowWorkspaceTile
      {...values.switcher}
      {...(tabs && values.switcher.current === kind ? { tabs } : {})}
      menus={menus}
      embed={!!embed}
    />
  )
  const settingsTile = embed ? undefined : (
    <RowSettingsTile kind={values.switcher.current} title={title} menus={menus} ribbon={ribbon} />
  )
  const history = home ? undefined : <FileHistory menus={menus} />
  if (phone)
    return (
      <header
        ref={barRef}
        className="ribbon-row phone-header activity-host"
        data-ribbon-row={kind}
        data-embed={embed ? '' : undefined}
        onPointerDownCapture={captureFocus}
        {...data}
      >
        <PhoneHeader
          workspaceTile={workspaceTile}
          settingsTile={settingsTile}
          name={title && <DocumentCrumb title={title} project={null} />}
          history={history}
          onSearch={onPaletteOpenChange && (() => onPaletteOpenChange(true))}
          end={embed?.connected && <EmbedExpansion embed={embed} />}
        />
        <RibbonActivityBar activeDocumentId={title?.hasDocument ? title.id : null} />
      </header>
    )
  return (
    <header
      ref={barRef}
      className="ribbon-row activity-host"
      data-ribbon-row={kind}
      data-embed={embed ? '' : undefined}
      onPointerDownCapture={captureFocus}
      {...data}
    >
      <Ribbon
        ribbon={ribbon}
        loading={values.loading}
        embed={!!embed}
        // Escape in the ribbon returns to the app's canvas (M11); none on the overview and home.
        onEscape={values.ribbon?.focusCanvas}
        workspaceTile={workspaceTile}
        settingsTile={settingsTile}
        start={history}
        end={
          <>
            <DocumentCrumb title={title} />
            {title?.people}
            {title?.share}
            {embed?.connected && <EmbedExpansion embed={embed} />}
          </>
        }
        search={
          onPaletteOpenChange && (
            <>
              {!embed && <AgentMenuButton />}
              <RibbonSearchField onOpen={() => onPaletteOpenChange(true)} shortcut="⌘K" />
            </>
          )
        }
      />
      <RibbonActivityBar activeDocumentId={title?.hasDocument ? title.id : null} />
    </header>
  )
}

/** The switcher's kind of each kept app. */
const BRAND_KINDS: Record<KeptAppKind, SwitchDocumentKind> = {
  design: 'design',
  pdf: 'pdf',
  estimator: 'estimate',
}

/**
 * The shell's ribbon row (R17, replacing `ShellAppBar`), drawn by `ShellFrame` above every route
 * the root route shows and never remounted by a route change. Its values are the shown app's
 * (`useShownSlotValue`), so a tab switch changes only what belongs to the app; the row and its
 * tiles stay mounted. While the app's chunk loads: the tiles and an empty tab row. On the home
 * screen the workspace tile reads Home; on the project overview the project's own title.
 */
export function ShellRibbonRow({
  store,
  app,
  overview,
  onLibrary,
  home = false,
  onSwitchApp,
  overviewBar,
}: {
  store: ShellSlotsStore
  /** The shown app (null: none, the project overview or the home screen). */
  app: KeptAppKind | null
  /** The project's overview is shown (no app ribbon, no document title). */
  overview: boolean
  /** The switcher's Library… while no app lends its brand (the project overview). */
  onLibrary?: () => void
  /** The home screen is shown (`app` null): the tile with Auxx's brand. */
  home?: boolean
  /** The home screen's switcher choosing an app (the shell's navigation to it). */
  onSwitchApp?: (kind: SwitchDocumentKind) => void
  /** The project overview's own menus and project name (`useProjectOverviewBar`), while shown. */
  overviewBar?: { menus: AppBarMenus; title: AppBarTitle } | null
}) {
  const menus = useShownSlotValue(store, app, 'menus')
  const title = useShownSlotValue(store, app, 'title')
  const brand = useShownSlotValue(store, app, 'brand')
  const ribbon = useShownRibbon(store, app)
  const project = useProjectSwitcher()
  const setBar = useCallback(
    (element: HTMLElement | null) => {
      store.bar.current = element
    },
    [store],
  )
  const kind = brand?.current ?? (app ? BRAND_KINDS[app] : 'design')
  const loading = !!app && !menus
  // The native window's title: the project, the loose document, or the focused sheet tab's name on
  // a project's Sheets tab.
  const documentName = app && !loading && title?.hasDocument ? (title.name ?? null) : null
  const projectName = project?.current?.name ?? null
  const windowTitle = windowTitleText({
    project: projectName,
    document: documentName,
    projectSheet: !!project?.current && !!title?.id && title.id === project.current.id,
  })
  useEffect(() => setWindowTitle(windowTitle), [windowTitle])
  const activeDocumentId = app && !loading && title?.hasDocument ? (title.id ?? null) : null
  useEffect(() => setActiveWindowDocument(activeDocumentId), [activeDocumentId])
  const switcher: RibbonRowValues['switcher'] =
    home && !app
      ? { current: 'home', onSwitch: onSwitchApp, onLibrary }
      : brand || project?.current
        ? (brand ?? { current: kind, onLibrary })
        : // Until the app lends its brand: the same switcher on the shell's navigation, so the
          // tile does not change shape when the app has loaded.
          { current: kind, onSwitch: onSwitchApp, onLibrary }
  return (
    <MotionConfig reducedMotion="user">
      <RibbonRow
        barRef={setBar}
        captureFocus={menus?.captureFocus}
        data-shell-app-bar={app ?? ''}
        data-project-overview-bar={overview || undefined}
        values={{
          kind,
          switcher,
          title: app && !loading ? title : (overviewBar?.title ?? undefined),
          ribbon: app ? ribbon : undefined,
          loading,
          menus: app ? menus : (overviewBar?.menus ?? undefined),
        }}
      />
    </MotionConfig>
  )
}

/** The embed's expand and collapse control, at the tab row's right (M13). */
function EmbedExpansion({ embed }: { embed: AppBarEmbed }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={embed.expanded ? 'Collapse builder' : 'Expand builder'}
      title={embed.expanded ? 'Collapse builder' : 'Expand builder'}
      onClick={embed.onExpansion}
    >
      {embed.expanded ? <Minimize size={16} /> : <Expand size={16} />}
    </Button>
  )
}
