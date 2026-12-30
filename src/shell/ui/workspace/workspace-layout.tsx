import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { ownerWindow } from '../../../app-windows/owner'
import { currentPlatform } from '../../actions/keys'
import { tileMaximizeShortcut } from '../../actions/tile-keys'
import type { AppKeyScope } from '../../keyboard/bindings'
import { useKeymapVersion } from '../../keyboard/use-keymap'
import {
  type ClosedEntry,
  presentationViewId,
  WORKSPACE_STRIP_DEFAULT_RATIO,
  type WorkspaceActivationCause,
  type WorkspaceOperations,
  type WorkspacePresentation,
  type WorkspaceState,
  type WorkspaceSurfaceIdentity,
} from '../../workspace/contracts'
import { presentationIdentity, presetTiles } from '../../workspace/selectors'
import {
  closedTabSet,
  closedTabs,
  closedTile,
  rememberClosed,
  tileCloseRefusal,
  tileClosesWorkspace,
} from '../../workspace/tab-commands'
import {
  nextFocusedTabAfterDelete,
  nextTabSelection,
  selectedTabs,
  tabClickModifiers,
  tabSetOf,
  tabsToDelete,
} from '../../workspace/tab-selection'
import { tabSetLead } from '../../workspace/tab-set'
import { windowLayout } from '../../workspace/windows'
import { Button } from '../../../ui/components/button'
import { IconButton } from '../../../ui/components/icon-button'
import { toast } from '../../../ui/components/sonner'
import { usePhone } from '../../../ui/lib/device-layout'
import { ToolbarScroll, type ToolbarScrollDirection } from '../../../ui/toolbar-scroll'
import {
  activeToolbarBottom,
  compactSwitcherBottom,
  dividerTilePairs,
  workspaceGeometryWithStrip,
  workspaceNeedsCompactMode,
} from './layout-model'
import {
  type TileWindowController,
  TileWindowFrame,
  TileWindows,
  useTileWindowController,
  type WorkspaceTileWindows,
} from './tile-window'
import { TileActivity, useBusyViews } from '../activity/tile-activity'
import { applyTabDrop, tabDropPlan, tabSetDropPlan, tabSetMove } from './drop-zones'
import { PhoneTabs } from './phone-tabs'
import { startTabDrag, type TabDrag, type TabDropTarget, useTabDrag } from './tab-drag'
import {
  clearTabSelection,
  getTabSelection,
  setTabSelection,
  useTabSelection,
} from './tab-selection-store'
import { useTileMaximizeKeyHost } from './tile-maximize-key'
import type { ScreenPoint } from './tile-window-model'
import { WorkspaceLayoutMenu } from './workspace-layout-menu'
import { WorkspaceTabMenu } from './workspace-tab-menu'
import './workspace.css'

const TAB_SCROLL_LABELS: Record<ToolbarScrollDirection, string> = {
  left: 'Scroll tabs left',
  right: 'Scroll tabs right',
}

export interface WorkspaceLayoutProps {
  state: WorkspaceState
  operations: WorkspaceOperations
  viewName: (viewId: string) => string
  /**
   * A tab's name where it is not its view's (a document tab of the PDF app); absent or undefined:
   * `viewName` of the tab's view.
   */
  tabName?: (presentation: WorkspacePresentation) => string | undefined
  /** An icon before a tab's name (a PDF's, with its cloud badge); absent or null: none. */
  tabIcon?: (presentation: WorkspacePresentation) => ReactNode
  /** A mark after a tab's name (who is in a live design's view, LD5b); absent or null: none. */
  tabMarker?: (presentation: WorkspacePresentation) => ReactNode
  renderPresentation: (identity: WorkspaceSurfaceIdentity) => ReactNode
  actionPresentationId?: string | null
  renderActions?: (identity: WorkspaceSurfaceIdentity, displaced: boolean) => ReactNode
  /**
   * A floating toolbar on the active tile (the PDF app's scene toolbar), drawn over the tiles so a
   * narrow tile's runs on over the tiles beside it; absent or null: none.
   */
  renderActiveToolbar?: (identity: WorkspaceSurfaceIdentity) => ReactNode
  /**
   * A band in a tile: a row of its own between the tile's header and surface, or after the surface
   * (`tileBandEdge`), so the surface shrinks and its overlays stay on it; a press or focus in it
   * takes the tile. Absent or null: no row.
   */
  renderTileBand?: (identity: WorkspaceSurfaceIdentity) => ReactNode
  /** The edge of every tile's band; absent: `top`. One slot, so a move keeps the band mounted. */
  tileBandEdge?: 'top' | 'bottom'
  /** The height of a tile's `bottom` band, which `renderActiveToolbar`'s toolbar clears; absent: 0. */
  tileBandBottomPx?: (identity: WorkspaceSurfaceIdentity) => number
  /**
   * On a phone: what floats over the shown view's top edge (the view's name with the list of all
   * views, Plan and 3D).
   */
  phoneViewBar?: () => ReactNode
  /** Whether that bar reaches every open view with one tap: a phone then shows no row of tabs. */
  phoneBarCovers?: (open: readonly WorkspacePresentation[]) => boolean
  notice?: string | null
  onClearNotice?: () => void
  /** Reject a pointer event before it reaches a scene when an owner holds physical capture. */
  onBeforeSurfaceInput?: (
    identity: WorkspaceSurfaceIdentity,
    cause: WorkspaceActivationCause,
  ) => boolean
  /**
   * Closing the workspace's last tile (tile close, TC6, TC14: `tileClosesWorkspace`), by its `x`,
   * Close all in tile or the `x` of its only tab: the app closes what it shows. Absent: the host
   * has no close, and the last tile's close is disabled (TC17: the embed).
   */
  onCloseLast?: () => void
  /**
   * A control centred on the stretch of a divider two tiles share (the PDF app's sync chain): the
   * tile before it (left or top) and after it; null or absent: none. Drawn beside the divider, so
   * it never starts a resize drag.
   */
  dividerAction?: (beforeTileId: string, afterTileId: string) => ReactNode
  /**
   * Hears which tile fills the layout (a maximized tile, or the active one in the compact layout),
   * null when every tile shows: the PDF app ends a sync link when its other tile is hidden.
   */
  onFilledTileChange?: (tileId: string | null) => void
  /** The app whose keymap the tile's Maximize tooltip prints; absent: no key shown. */
  keyScope?: AppKeyScope
  /**
   * The tile windows (tile windows plan, TW1): the platform's host and the document's name and
   * file for the windows' titles. Absent or without a host, tabs never leave the main window and
   * saved windows give their tabs back to it (TW9).
   */
  tileWindows?: WorkspaceTileWindows
}

/** A tab's name: the app's (`tabName`), else its view's. */
function presentationName(
  state: WorkspaceState,
  presentationId: string,
  viewName: WorkspaceLayoutProps['viewName'],
  tabName: WorkspaceLayoutProps['tabName'],
): string {
  const presentation = state.presentations[presentationId]
  return presentation
    ? (tabName?.(presentation) ?? viewName(presentationViewId(presentation) ?? ''))
    : ''
}

/**
 * The workspace's tiles: the main window's here, each tile window's in its own window
 * (`TileWindows`, TW4) with its compact chrome (TW7).
 */
export function WorkspaceLayout(props: WorkspaceLayoutProps) {
  const { state, operations, viewName, tabName, tileWindows } = props
  const nameOf = (id: string) => presentationName(state, id, viewName, tabName)
  const controller = useTileWindowController(state, operations, tileWindows, nameOf)
  useTileMaximizeKeyHost({ state, operations })
  /** Tabs closed in any window (their × or their menu), for Reopen closed tab. */
  const closed = useRef({
    documentId: state.documentId,
    tabs: [] as ClosedEntry[],
  })
  if (closed.current.documentId !== state.documentId)
    closed.current = { documentId: state.documentId, tabs: [] }
  const remember = (tabs: ClosedEntry[]) => {
    closed.current.tabs = rememberClosed(closed.current.tabs, tabs)
  }
  const shared = { controller, closed: closed.current.tabs, remember }
  return (
    <>
      <WindowLayout {...props} {...shared} windowId={null} />
      <TileWindows
        state={state}
        operations={operations}
        tileWindows={tileWindows}
        tabName={nameOf}
        renderWindow={(windowId) => (
          <TileWindowFrame
            documentName={tileWindows?.documentName ?? ''}
            layoutMenu={
              <WorkspaceLayoutMenu state={state} operations={operations} windowId={windowId} />
            }
          >
            <WindowLayout {...props} {...shared} windowId={windowId} />
          </TileWindowFrame>
        )}
      />
    </>
  )
}

/** The tab a drag leads with: of a set, its `tabSetLead` in the tile it left; else the pressed tab. */
function dragLead(state: WorkspaceState, drag: TabDrag): string {
  const ids = drag.presentationIds
  if (!ids || ids.length < 2) return drag.presentationId
  const tile = state.tiles.find((entry) => entry.presentationIds.includes(drag.presentationId))
  return tabSetLead(tile?.displayedPresentationId ?? drag.presentationId, ids, drag.presentationId)
}

/** What `drag` would do on `target`: a set's lead's plan (`tabSetDropPlan`), or the tab's own. */
function dragPlan(
  state: WorkspaceState,
  operations: WorkspaceOperations,
  drag: TabDrag,
  target: TabDropTarget,
) {
  return drag.presentationIds && drag.presentationIds.length > 1 && operations.moveTabs
    ? tabSetDropPlan(state, operations, dragLead(state, drag), target)
    : tabDropPlan(state, operations, drag.presentationId, target)
}

/** A tile side within this fraction of the layout's side touches it (its corners may round). */
const EDGE_EPSILON = 1e-6

/** The layout of one window: the main window (`windowId` null) or a tile window. */
function WindowLayout({
  keyScope,
  state,
  operations,
  viewName,
  tabName,
  tabIcon,
  tabMarker,
  renderPresentation,
  actionPresentationId,
  renderActions,
  renderActiveToolbar,
  renderTileBand,
  tileBandEdge = 'top',
  tileBandBottomPx,
  phoneViewBar,
  phoneBarCovers,
  notice,
  onClearNotice,
  onBeforeSurfaceInput,
  onCloseLast,
  dividerAction,
  onFilledTileChange,
  windowId,
  controller,
  closed,
  remember,
}: WorkspaceLayoutProps & {
  windowId: string | null
  controller: TileWindowController | null
  closed: readonly ClosedEntry[]
  remember: (tabs: ClosedEntry[]) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  // The Maximize tooltip prints the person's key, so a change there draws it again.
  useKeymapVersion()
  const [size, setSize] = useState({ width: 1200, height: 800 })
  useEffect(() => {
    const target = element.current
    if (!target) return
    const observer = new (ownerWindow(target).ResizeObserver)(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [])
  /** This window's tiles, preset, ratios, maximized tile and strip (TW4); `state` is every window's. */
  const layout = useMemo(() => windowLayout(state, windowId), [state, windowId])
  /** The operations that lay out a window, on this one. */
  const layoutOperations = useMemo<WorkspaceOperations>(
    () =>
      windowId === null
        ? operations
        : {
            ...operations,
            setPreset: (preset) => operations.setPreset(preset, windowId),
            setRatios: (ratios) => operations.setRatios(ratios, windowId),
            maximize: (tileId) => operations.maximize(tileId, windowId),
            cycle: (direction) => operations.cycle(direction, windowId),
          },
    [operations, windowId],
  )
  const stripRatio = layout.strip?.ratio ?? null
  // A phone shows the active view alone, whatever the saved layout.
  const phone = usePhone() && windowId === null
  const compact =
    phone || workspaceNeedsCompactMode(layout.preset, size.width, size.height, stripRatio)
  /** The active tab's tile while it is in this window (one active tab across windows, TW8). */
  const activeTileId = presentationIdentity(layout)?.tileId ?? null
  // Views drawing for the first time (LMA13): their tiles are `aria-busy`.
  const busyViews = useBusyViews(state.documentId)
  const filledTileId =
    (phone ? null : layout.maximizedTileId) ??
    (compact ? (activeTileId ?? layout.tiles[0]?.id ?? null) : null)
  const filledTileListener = useRef(onFilledTileChange)
  filledTileListener.current = onFilledTileChange
  useEffect(() => filledTileListener.current?.(filledTileId), [filledTileId])
  const actionOwner = presentationIdentity(
    layout,
    actionPresentationId ?? state.activePresentationId,
  )
  const ownerVisible =
    actionOwner &&
    (!filledTileId || actionOwner.tileId === filledTileId) &&
    layout.tiles.some((tile) => tile.displayedPresentationId === actionOwner.presentationId)
  const actionTargetId = ownerVisible ? actionOwner.presentationId : state.activePresentationId
  const geometry = workspaceGeometryWithStrip(
    layout.preset,
    layout.ratios,
    stripRatio,
    size.width,
    size.height,
  )
  const laidOut = presetTiles(layout)
  /** A tile's place as a share of the layout, or null where another tile fills it. */
  const rectOf = (tile: (typeof layout.tiles)[number]) =>
    filledTileId
      ? tile.id === filledTileId
        ? { x: 0, y: 0, width: 1, height: 1 }
        : null
      : tile.id === layout.strip?.tileId
        ? geometry.strip!
        : geometry.tiles[laidOut.indexOf(tile)]
  const activeTile = layout.tiles.find((tile) => tile.id === activeTileId)
  const activeRect = activeTile ? rectOf(activeTile) : null
  const activeIdentity =
    activeRect && presentationIdentity(layout, activeTile!.displayedPresentationId)
  const activeToolbar = activeIdentity && renderActiveToolbar?.(activeIdentity)
  /** The tile filling a compact layout, whose bottom band the tile switcher clears. */
  const filledTile = layout.tiles.find((tile) => tile.id === filledTileId)
  const filledIdentity =
    filledTile && presentationIdentity(layout, filledTile.displayedPresentationId)
  const nameOf = (id: string) => presentationName(state, id, viewName, tabName)
  const tileName = (tileId: string) => {
    const tile = layout.tiles.find((entry) => entry.id === tileId)
    if (!tile) return ''
    const place =
      tile.id === layout.strip?.tileId ? 'Bottom tile' : `Tile ${laidOut.indexOf(tile) + 1}`
    return `${place} · ${nameOf(tile.displayedPresentationId)}`
  }
  /** The tab drag running in any window, for the insertion line and the target tile here. */
  const tabDrag = useTabDrag()
  /** The tab selection (tab multi-select), of a tile in any window. */
  const selection = useTabSelection()
  /** What the running drag would do over this window (tile drop zones), for its preview here. */
  const dropPlan =
    tabDrag?.target && layout.tiles.some((tile) => tile.id === tabDrag.target!.tileId)
      ? dragPlan(state, operations, tabDrag, tabDrag.target)
      : null
  /** The state a release reads: a drag outlives the render it started in. */
  const stateRef = useRef(state)
  stateRef.current = state
  /**
   * A released tab drag: a set of tabs (tab multi-select, TMSQ6) moves together, led by its lead,
   * all or nothing; a single tab, or a set where the app cannot move tabs together, as always.
   */
  const dropTabs = (drag: TabDrag, target: TabDropTarget) => {
    const current = stateRef.current
    const ids = drag.presentationIds
    if (ids && ids.length > 1 && operations.moveTabs) {
      const lead = dragLead(current, drag)
      operations.moveTabs(ids, lead, tabSetMove(tabSetDropPlan(current, operations, lead, target)))
      clearTabSelection()
      return
    }
    const id = drag.presentationId
    applyTabDrop(operations, id, tabDropPlan(current, operations, id, target))
  }
  /** The share of the layout's height above the bottom strip, where the preset's tiles are. */
  const presetShare = geometry.strip?.y ?? 1
  const previewRect =
    dropPlan?.kind === 'edge'
      ? {
          ...dropPlan.rect,
          y: dropPlan.rect.y * presetShare,
          height: dropPlan.rect.height * presetShare,
        }
      : dropPlan?.kind === 'strip'
        ? (geometry.strip ?? {
            x: 0,
            y: 1 - WORKSPACE_STRIP_DEFAULT_RATIO,
            width: 1,
            height: WORKSPACE_STRIP_DEFAULT_RATIO,
          })
        : null
  const refusedTile =
    dropPlan?.kind === 'tab' && dropPlan.refused
      ? layout.tiles.find((tile) => tile.id === dropPlan.target.tileId)
      : undefined
  const refusedRect = refusedTile
    ? dropPlan?.kind === 'tab' && dropPlan.target.outer
      ? { x: 0, y: 0, width: 1, height: 1 }
      : rectOf(refusedTile)
    : null
  /**
   * A tab dragged out of every app window opens in a new window there (TW5); a tile window's only
   * tab takes its window along; the main window's only tab stays, with the reason.
   */
  const dropOutside = (drag: TabDrag, tab: HTMLElement, at: ScreenPoint, grab: ScreenPoint) => {
    if (!controller) return
    const { presentationId } = drag
    const ids =
      drag.presentationIds && drag.presentationIds.length > 1 ? drag.presentationIds : null
    const set = ids && operations.moveTabs ? { ids, lead: dragLead(stateRef.current, drag) } : null
    // A set holding every tab of this window is its only tab dragged out: the window goes along.
    const everyTab =
      !!set &&
      layout.tiles.every((entry) => entry.presentationIds.every((id) => set.ids.includes(id)))
    const refusal =
      everyTab || !!controller.reason('move-to-new-window', set?.lead ?? presentationId)
    if (refusal && windowId !== null)
      return controller.moveWindow(windowId, {
        x: at.x - grab.x,
        y: at.y - grab.y,
      })
    if (refusal) return toast.info('The main window keeps its last tab.')
    const tile = tab.closest('.workspace-tile')?.getBoundingClientRect()
    controller.run(
      'move-to-new-window',
      presentationId,
      {
        at,
        ...(tile && { size: { width: tile.width, height: tile.height } }),
      },
      set ?? undefined,
    )
    if (set) clearTabSelection()
  }
  const activate = (
    identity: WorkspaceSurfaceIdentity,
    cause: WorkspaceActivationCause,
    event: { preventDefault: () => void; stopPropagation: () => void },
  ) => {
    if (onBeforeSurfaceInput?.(identity, cause) === false) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    flushSync(() => operations.activate(identity.presentationId, cause))
  }
  /** Why tile `tileId` cannot close (TC17), or null. `state`: the last tile is across windows. */
  const tileRefusal = (tileId: string) =>
    tileCloseRefusal(state, tileId, {
      canCloseLast: !!onCloseLast,
      refusal: operations.closeRefusal,
    })
  /**
   * The one close of a whole tile (TC6, TC7): its `x`, Close all in tile and the `x` of its only
   * tab. The last tile: the app closes what it shows. Another: its tabs close, remembered as one.
   */
  const closeTile = (tileId: string) => {
    if (tileRefusal(tileId)) return
    if (tileClosesWorkspace(state, tileId)) {
      onCloseLast?.()
      return
    }
    const ids = state.tiles.find((tile) => tile.id === tileId)?.presentationIds ?? []
    const whole = operations.restoreTile ? closedTile(state, tileId) : null
    remember(whole ? [whole] : closedTabs(state, ids))
    if (operations.closePresentations) operations.closePresentations(ids)
    else for (const id of ids) operations.closePresentation(id)
  }
  /** Closes tab `id` of `tile`: its tile too where it is the tile's only one. */
  const closeTab = (tile: (typeof layout.tiles)[number], id: string) => {
    if (tile.presentationIds.length === 1) {
      closeTile(tile.id)
      return
    }
    remember(closedTabs(layout, [id]))
    operations.closePresentation(id)
  }
  const openIds = layout.tiles.flatMap((tile) => tile.presentationIds)
  const phoneTabbed =
    phone &&
    openIds.length > 1 &&
    !phoneBarCovers?.(openIds.flatMap((id) => state.presentations[id] ?? []))
  /** Tile `identity`'s band, or null where the app draws none (SHB1). */
  const tileBand = (identity: WorkspaceSurfaceIdentity) => {
    const band = renderTileBand?.(identity)
    if (band === null || band === undefined || band === false) return null
    return (
      <div
        className="workspace-tile-band"
        data-edge={tileBandEdge}
        onPointerDownCapture={(event) => activate(identity, 'header', event)}
        // The keyboard's way in, in any window; a press has taken the tile by now. An effect may
        // move the focus here, so no `flushSync` as for a press.
        onFocusCapture={() => {
          if (
            identity.presentationId !== state.activePresentationId &&
            onBeforeSurfaceInput?.(identity, 'header') !== false
          )
            operations.activate(identity.presentationId, 'header')
        }}
      >
        {band}
      </div>
    )
  }
  return (
    <div
      className="workspace-layout"
      ref={element}
      data-testid="multi-view-workspace"
      data-preset={layout.preset}
      data-compact={compact || undefined}
      data-window-id={windowId ?? undefined}
      // One tile fills the layout: a drag adds tabs only, no edge splits.
      data-filled={filledTileId ? '' : undefined}
    >
      {compact && !phone && !layout.maximizedTileId && (
        <nav
          className="workspace-compact-switcher"
          aria-label="Workspace tiles"
          style={{
            bottom: compactSwitcherBottom(
              filledIdentity ? tileBandBottomPx?.(filledIdentity) : undefined,
            ),
          }}
        >
          {layout.tiles.map((tile, index) => (
            <Button
              key={tile.id}
              size="xs"
              variant={tile.id === activeTileId ? 'secondary' : 'ghost'}
              onClick={() => operations.activate(tile.displayedPresentationId, 'header')}
            >
              Tile {index + 1}
            </Button>
          ))}
        </nav>
      )}
      {layout.tiles.map((tile, index) => {
        const rect = rectOf(tile)
        if (!rect) return null
        const isStrip = tile.id === layout.strip?.tileId
        const identity = presentationIdentity(layout, tile.displayedPresentationId)!
        const closeRefusal = tileRefusal(tile.id)
        const onlyTab = tile.presentationIds.length === 1
        /** The tabs selected in this tile (tab multi-select), which show the selection tint. */
        const selectedHere = selectedTabs(selection, tile)
        const style: CSSProperties = {
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`,
          height: `${rect.height * 100}%`,
        }
        return (
          <section
            key={tile.id}
            className="workspace-tile"
            style={style}
            data-tile-id={tile.id}
            data-active={tile.id === activeTileId || undefined}
            data-strip={isStrip || undefined}
            data-edge-top={rect.y <= EDGE_EPSILON || undefined}
            data-edge-left={rect.x <= EDGE_EPSILON || undefined}
            data-edge-right={rect.x + rect.width >= 1 - EDGE_EPSILON || undefined}
            data-edge-bottom={rect.y + rect.height >= 1 - EDGE_EPSILON || undefined}
            aria-label={isStrip ? 'Bottom tile' : `View tile ${index + 1}`}
            aria-busy={busyViews.has(identity.presentationId) || undefined}
            data-drop-target={
              (dropPlan?.kind === 'tab' &&
                dropPlan.target.tileId === tile.id &&
                dropPlan.target.before === undefined &&
                !tile.presentationIds.includes(tabDrag!.presentationId)) ||
              undefined
            }
          >
            {phone ? (
              phoneTabbed && (
                <PhoneTabs
                  tabs={layout.tiles.flatMap((entry) =>
                    entry.presentationIds.map((id) => ({
                      id,
                      name: nameOf(id),
                      icon: tabIcon?.(state.presentations[id]),
                      marker: tabMarker?.(state.presentations[id]),
                    })),
                  )}
                  shownId={tile.displayedPresentationId}
                  onShow={(id) => operations.activate(id, 'header')}
                  onClose={(id) => closeTab(tile, id)}
                />
              )
            ) : (
              <header
                className="workspace-tile-header"
                onClick={() => operations.activate(tile.displayedPresentationId, 'header')}
              >
                {/*
                 * The tabs scroll sideways with a chevron at each end they can scroll to, as the
                 *                     toolbars do; the maximize and close buttons stay outside, always in view.
                 */}
                <ToolbarScroll
                  className="workspace-tabs"
                  contentClassName="workspace-tabs-content"
                  revealKey={tile.displayedPresentationId}
                  labels={TAB_SCROLL_LABELS}
                  chevronSize="icon-xs"
                >
                  <div
                    className="workspace-tablist"
                    role="tablist"
                    aria-label={`Tile ${index + 1} views`}
                    // Escape in the tab row clears the tab selection (TMSQ2); Delete/Backspace closes
                    // the selected tabs or the single focused tab while focus stays in the row (TMSQ9).
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        clearTabSelection()
                        return
                      }
                      if (
                        (event.key === 'Delete' || event.key === 'Backspace') &&
                        !event.metaKey &&
                        !event.ctrlKey &&
                        !event.altKey
                      ) {
                        const focusedId =
                          (event.target as Element | null)
                            ?.closest('.workspace-tab')
                            ?.getAttribute('data-presentation-id') ?? null
                        if (focusedId === null) return
                        event.preventDefault()
                        event.stopPropagation()
                        const ids = tabsToDelete(getTabSelection(), tile, focusedId)
                        if (ids.length === 0) return
                        if (tile.presentationIds.every((id) => ids.includes(id))) {
                          closeTile(tile.id)
                          clearTabSelection()
                          return
                        }
                        const nextFocusId = nextFocusedTabAfterDelete(tile, ids)
                        remember(
                          ids.length > 1 ? [closedTabSet(layout, ids)] : closedTabs(layout, ids),
                        )
                        if (ids.length > 1 && operations.closePresentations)
                          operations.closePresentations(ids)
                        else for (const id of ids) operations.closePresentation(id)
                        clearTabSelection()
                        if (nextFocusId !== null) {
                          const tablist = event.currentTarget
                          ownerWindow(tablist).requestAnimationFrame(() => {
                            Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'))
                              .find((el) => el.getAttribute('data-presentation-id') === nextFocusId)
                              ?.focus({ preventScroll: true })
                          })
                        }
                      }
                    }}
                  >
                    {tile.presentationIds.map((id) => {
                      const presentation = state.presentations[id]
                      const name = nameOf(id)
                      const icon = tabIcon?.(presentation)
                      const drop = tabDrag?.target?.tileId === tile.id ? tabDrag.target : null
                      return (
                        <WorkspaceTabMenu
                          key={id}
                          state={layout}
                          operations={layoutOperations}
                          presentationId={id}
                          tileName={tileName}
                          closed={closed}
                          onClosing={remember}
                          closeRefusal={closeRefusal}
                          onCloseTile={() => closeTile(tile.id)}
                          windows={controller}
                          inTileWindow={windowId !== null}
                          selection={tabSetOf(selection, tile, id)}
                        >
                          <div
                            className="workspace-tab"
                            data-toolbar-item={id}
                            data-selected={selectedHere.includes(id) || undefined}
                            // A disabled button gets no pointer events: the tab carries its reason.
                            title={(onlyTab && closeRefusal) || undefined}
                            data-displayed={id === tile.displayedPresentationId || undefined}
                            data-presentation-id={id}
                            data-drop={
                              drop?.before === id
                                ? 'before'
                                : drop?.before === null && id === tile.presentationIds.at(-1)
                                  ? 'after'
                                  : undefined
                            }
                            // A tab dragged onto a tab row goes before the tab under the pointer's
                            // half (reordering within its tile too), onto a tile's surface to the end
                            // of that tile, in any window (TW5).
                            // A press on a tab of a selection of two or more drags the selection
                            // (TMSQ6); a press on another tab drags it alone and, once it drags,
                            // ends the selection. A press with ⌘ or Shift is a click, never a drag.
                            onPointerDown={(event) => {
                              const tab = event.currentTarget
                              if ((event.target as Element).closest('.workspace-tab-close')) return
                              const modifiers = tabClickModifiers(event, currentPlatform())
                              if (modifiers.toggle || modifiers.shift) return
                              const set = tabSetOf(getTabSelection(), tile, id)
                              const drag: TabDrag = {
                                presentationId: id,
                                ...(set && { presentationIds: set }),
                                target: null,
                              }
                              startTabDrag(event, id, {
                                presentationIds: set,
                                ...(!set && { onStart: clearTabSelection }),
                                onDrop: (target) => dropTabs(drag, target),
                                onOutside: (at, grab) => dropOutside(drag, tab, at, grab),
                                ...(controller?.dragGhost() && {
                                  outsideGhost: {
                                    ghost: controller.dragGhost()!,
                                    windowId,
                                  },
                                }),
                              })
                            }}
                            // A right-click outside the selection opens the tab's own menu (TMSQ5).
                            onContextMenu={() => {
                              if (!tabSetOf(getTabSelection(), tile, id)) clearTabSelection()
                            }}
                          >
                            <button
                              type="button"
                              role="tab"
                              aria-selected={id === tile.displayedPresentationId}
                              title={name}
                              data-presentation-id={id}
                              // ⌘-click (Ctrl off macOS) and Shift-click select tabs and leave the
                              // shown one (TMS1); a plain click shows the tab and ends the selection.
                              // Enter and Space carry their modifiers in the click.
                              onClick={(event) => {
                                event.stopPropagation()
                                event.currentTarget.focus({ preventScroll: true })
                                const modifiers = tabClickModifiers(event, currentPlatform())
                                if (modifiers.toggle || modifiers.shift) {
                                  setTabSelection(
                                    nextTabSelection(getTabSelection(), tile, id, modifiers),
                                  )
                                  return
                                }
                                clearTabSelection()
                                operations.activate(id, 'header')
                              }}
                            >
                              {icon ? (
                                <span className="workspace-tab-icon" aria-hidden="true">
                                  {icon}
                                </span>
                              ) : null}
                              {name}
                              {tabMarker?.(presentation)}
                              {selectedHere.includes(id) && (
                                <span className="sr-only">, selected</span>
                              )}
                            </button>
                            <Button
                              className="workspace-tab-close"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Close ${name} tab`}
                              disabled={onlyTab && !!closeRefusal}
                              onClick={(event) => {
                                event.stopPropagation()
                                closeTab(tile, id)
                              }}
                            >
                              <X />
                            </Button>
                          </div>
                        </WorkspaceTabMenu>
                      )
                    })}
                  </div>
                </ToolbarScroll>
                <IconButton
                  size="icon-xs"
                  label={layout.maximizedTileId === tile.id ? 'Restore tiles' : 'Maximize tile'}
                  shortcut={keyScope ? tileMaximizeShortcut(keyScope) : undefined}
                  wrap
                  disabled={layout.tiles.length < 2}
                  onClick={(event) => {
                    event.stopPropagation()
                    operations.activate(tile.displayedPresentationId, 'header')
                    layoutOperations.maximize(layout.maximizedTileId === tile.id ? null : tile.id)
                  }}
                >
                  {layout.maximizedTileId === tile.id ? <Minimize2 /> : <Maximize2 />}
                </IconButton>
                <IconButton
                  size="icon-xs"
                  label="Close tile"
                  wrap
                  disabledReason={closeRefusal ?? undefined}
                  onClick={(event) => {
                    event.stopPropagation()
                    closeTile(tile.id)
                  }}
                >
                  <X />
                </IconButton>
              </header>
            )}
            {tileBand(identity)}
            <div
              className="workspace-tile-surface"
              data-presentation-id={identity.presentationId}
              onPointerDownCapture={(event) => {
                // A press in a tile's view ends the tab selection (TMSQ2) and leaves the tab row
                // even when the canvas prevents default pointer focus changes (TMSQ9).
                clearTabSelection()
                const active = ownerWindow(event.currentTarget).document.activeElement
                if (active?.closest('.workspace-tablist')) (active as HTMLElement).blur()
                if ((event.target as Element).closest('.workspace-tile-actions')) {
                  if (ownerVisible) flushSync(() => operations.activate(actionTargetId, 'header'))
                  return
                }
                // Navigation chrome over the canvas (the view cube, `data-surface-chrome`) takes
                // the tile like its header does: no canvas input, so no tool may refuse it.
                if ((event.target as Element).closest('[data-surface-chrome]')) {
                  if (identity.presentationId !== state.activePresentationId)
                    flushSync(() => operations.activate(identity.presentationId, 'header'))
                  return
                }
                activate(identity, event.button === 1 ? 'middle-drag' : 'canvas', event)
              }}
              onWheelCapture={(event) => {
                if (!(event.target as Element).closest('.workspace-tile-actions'))
                  activate(identity, 'wheel', event)
              }}
              // With tile windows open, focus moving into a main tile (the keyboard, or a press
              // the surface's pointerdown did not see) activates its tab; the main window's own
              // focus does not (TW8 as amended).
              onFocusCapture={
                windowId === null && state.windows?.length && operations.focusWindow
                  ? (event) => {
                      if (!(event.target as Element).closest('.workspace-tile-actions'))
                        operations.focusWindow?.(null, tile.id)
                    }
                  : undefined
              }
            >
              {identity.presentationId === actionTargetId && renderActions && (
                <div
                  className="workspace-tile-actions"
                  data-action-presentation-id={actionOwner?.presentationId}
                >
                  {renderActions(identity, !ownerVisible)}
                </div>
              )}
              {renderPresentation(identity)}
              {phone && phoneViewBar?.()}
            </div>
            <TileActivity documentId={state.documentId} viewKey={identity.presentationId} />
          </section>
        )
      })}
      {!filledTileId &&
        geometry.dividers.map((divider) => {
          const strip = divider.index === 'strip'
          const ratioOf = () =>
            strip
              ? (layout.strip?.ratio ?? WORKSPACE_STRIP_DEFAULT_RATIO)
              : layout.ratios[divider.index as number]
          /** Writes the divider's position as a share of the canvas from its top or left edge. */
          const write = (position: number) => {
            if (strip) operations.setStripRatio?.(1 - position)
            else {
              const ratios = [...layout.ratios]
              ratios[divider.index as number] = position
              layoutOperations.setRatios(ratios)
            }
          }
          const position = strip ? 1 - ratioOf() : ratioOf()
          return (
            <div
              key={divider.index}
              className={`workspace-divider workspace-divider-${divider.direction}`}
              role="separator"
              tabIndex={0}
              aria-label={
                strip ? 'Resize bottom tile' : `Resize divider ${(divider.index as number) + 1}`
              }
              aria-orientation={divider.direction === 'vertical' ? 'vertical' : 'horizontal'}
              aria-valuemin={5}
              aria-valuemax={95}
              aria-valuenow={Math.round(position * 100)}
              style={{
                left: `${divider.x * 100}%`,
                top: `${divider.y * 100}%`,
                [divider.direction === 'vertical' ? 'height' : 'width']: `${divider.length * 100}%`,
              }}
              onDoubleClick={() => write(strip ? 1 - WORKSPACE_STRIP_DEFAULT_RATIO : 0.5)}
              onKeyDown={(event) => {
                if (event.key === 'Home') {
                  event.preventDefault()
                  if (strip) write(1 - WORKSPACE_STRIP_DEFAULT_RATIO)
                  else layoutOperations.setRatios([0.5, 0.5, 0.5])
                  return
                }
                const delta =
                  divider.direction === 'vertical'
                    ? event.key === 'ArrowLeft'
                      ? -0.025
                      : event.key === 'ArrowRight'
                        ? 0.025
                        : 0
                    : event.key === 'ArrowUp'
                      ? -0.025
                      : event.key === 'ArrowDown'
                        ? 0.025
                        : 0
                if (delta) {
                  event.preventDefault()
                  write(position + delta)
                }
              }}
              onPointerDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId) || !element.current)
                  return
                const bounds = element.current.getBoundingClientRect()
                write(
                  divider.direction === 'vertical'
                    ? (event.clientX - bounds.left) / bounds.width
                    : (event.clientY - bounds.top) / bounds.height,
                )
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId)
              }}
            />
          )
        })}
      {dividerAction &&
        !filledTileId &&
        geometry.dividers.flatMap((divider) => {
          const rects = layout.tiles.map(rectOf)
          return dividerTilePairs(divider, rects).map((pair) => {
            const before = layout.tiles[pair.before]
            const after = layout.tiles[pair.after]
            const action = dividerAction(before.id, after.id)
            if (!action) return null
            const middle = (pair.start + pair.end) / 2
            const vertical = divider.direction === 'vertical'
            return (
              <div
                key={`${divider.index}:${before.id}:${after.id}`}
                className="workspace-divider-action"
                data-before-tile-id={before.id}
                data-after-tile-id={after.id}
                style={{
                  left: `${(vertical ? divider.x : middle) * 100}%`,
                  top: `${(vertical ? middle : divider.y) * 100}%`,
                }}
              >
                {action}
              </div>
            )
          })
        })}
      {activeRect && activeToolbar && (
        <div
          className="workspace-active-toolbar"
          style={{
            bottom: activeToolbarBottom(
              activeRect,
              activeIdentity ? tileBandBottomPx?.(activeIdentity) : undefined,
            ),
          }}
        >
          {/* The tile's left edge; it gives way first where the toolbar would pass the right edge. */}
          <div
            className="workspace-active-toolbar-inset"
            style={{ flexBasis: activeRect.x * size.width }}
          />
          {activeToolbar}
        </div>
      )}
      {previewRect && (
        <div
          className="workspace-drop-preview"
          data-testid="workspace-drop-preview"
          style={{
            left: `${previewRect.x * 100}%`,
            top: `${previewRect.y * 100}%`,
            width: `${previewRect.width * 100}%`,
            height: `${previewRect.height * 100}%`,
          }}
        />
      )}
      {refusedRect && dropPlan?.kind === 'tab' && (
        <div
          className="workspace-drop-refusal"
          role="status"
          style={{
            left: `${(refusedRect.x + refusedRect.width / 2) * 100}%`,
            top: `${(refusedRect.y + refusedRect.height / 2) * 100}%`,
          }}
        >
          {dropPlan.refused}
        </div>
      )}
      {notice && (
        <div className="workspace-notice" role="status">
          {notice}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss workspace message"
            onClick={onClearNotice}
          >
            <X />
          </Button>
        </div>
      )}
    </div>
  )
}

export function WorkspaceSurfaceMessage({
  kind,
  children,
}: {
  kind: 'loading' | 'empty' | 'error'
  children: ReactNode
}) {
  return (
    <div className="workspace-surface-message" role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}
