/**
 * Tile windows of the workspace (tile windows plan, TW1, TW5 to TW9, TW14, TW15, TW17): each
 * `WorkspaceWindow` of the state is an operating system window the main renderer opened
 * (`TileWindowHost.open`), drawn by this same React tree through `createPortal` into its
 * document, so the stores, undo and autosave are the main window's. A window is added to the app
 * window registry while open (app-wide listeners hear it), takes the main document's styles
 * (`mirrorStyles`), provides its window to everything inside (`TileWindowContext`) and has a
 * toaster of its own. Its compact chrome (TW7) is the tiles' tab rows, the views' own toolbars and
 * a thin status bar.
 *
 * A window opened by a command opens synchronously in the user's gesture (`openTabWindow` mints
 * the id, opens the window, then asks the workspace for `openWindow`) and is kept here until its
 * `TileWindow` mounts; a window of the saved layout (TW9) opens when it mounts. A window leaves
 * the state when it closes (`closeWindow`), when its layout became the main window's (TW15) or
 * when another document's workspace replaces this one; its `TileWindow` then closes the operating
 * system window. Without a host (the web, the Shopify embed) saved windows give their tabs back to
 * the main window at once.
 */
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { addAppWindow, mainWindow, noteAppWindowUse } from '../../../app-windows/registry'
import { mirrorStyles } from '../../../app-windows/mirror-styles'
import {
  type TileWindow as TileWindowValue,
  TileWindowContext,
} from '../../../app-windows/tile-window-context'
import type { TileDragGhost, TileWindowHost } from '../../../app-windows/tile-window-host'
import { useAppHidden } from '../../../ui/components/portal-container'
import { TileWindowToaster, toast } from '../../../ui/components/sonner'
import type {
  WorkspaceOperations,
  WorkspaceState,
  WorkspaceWindow,
} from '../../workspace/contracts'
import { windowOfPresentation } from '../../workspace/selectors'
import { workspaceWindowId } from '../../workspace/windows'
import { FrameStatusBar, WorkspaceRegion } from '../app-frame'
import { StatusBarText } from '../status-bar'
import {
  setTileWindowCommands,
  type TileWindowCommand,
  tileWindowCommandReason,
} from './tile-window-commands'
import {
  newTileWindowBounds,
  type ScreenPoint,
  screenRectOf,
  tileWindowTitle,
  windowTitleTab,
} from './tile-window-model'

/** What the workspace's tile windows need of the app (`WorkspaceLayoutProps.tileWindows`). */
export interface WorkspaceTileWindows {
  /** The platform's tile windows; absent where there are none (saved windows come back). */
  host?: TileWindowHost
  /** The open document's name, in each window's title (TW14). */
  documentName: string
  /** The open document's file, shown in each window's title bar on macOS (TW14); null for none. */
  representedFile?: string | null
}

/** An operating system window of a tile window, from its opening until its `TileWindow` lets go. */
interface WindowSlot {
  readonly win: Window
  mounted: boolean
  /** A close waiting for a remount in the same turn (React's StrictMode runs effects twice). */
  closing?: ReturnType<typeof setTimeout>
}

/** The open tile windows by id. */
const slots = new Map<string, WindowSlot>()

/** The `Window` of open tile window `windowId`, if any. */
const windowOfId = (windowId: string | null): Window | undefined =>
  windowId === null ? mainWindow() : slots.get(windowId)?.win

/** How often and how far apart a new window's placement is asked for (`TileWindow`). */
const PLACEMENT_TRIES = 4
const PLACEMENT_RETRY_MS = 250

/** The events that tell which window the person uses (`noteAppWindowUse`, toasts go there). */
const USE_EVENTS = ['focus', 'pointerdown', 'keydown'] as const

/** Notes each use of window `win` until the returned function runs. */
function noteUses(win: Window): () => void {
  const note = () => noteAppWindowUse(win)
  for (const type of USE_EVENTS) win.addEventListener(type, note, true)
  return () => {
    for (const type of USE_EVENTS) win.removeEventListener(type, note, true)
  }
}

/** How a tab command that opens a window is given its place. */
export interface TileWindowOpenPlace {
  /** A tab dragged out of every window: the screen point it was dropped at. */
  at?: ScreenPoint
  /** The size of the tile the tab leaves. */
  size?: { width: number; height: number }
}

/** Runs the tile window commands of one workspace (`useTileWindowController`). */
export interface TileWindowController {
  /** As `tileWindowCommandReason`, for tab `presentationId`. */
  reason(command: TileWindowCommand, presentationId: string): string | null | undefined
  /**
   * Runs `command` on tab `presentationId`; nothing where `reason` is not null. With `set` (tab
   * multi-select), the selected tabs `set.ids` go together, led by `set.lead` (`moveTabs`).
   */
  run(
    command: TileWindowCommand,
    presentationId: string,
    place?: TileWindowOpenPlace,
    set?: { ids: readonly string[]; lead: string },
  ): void
  /** Moves tile window `windowId` so its top left corner is at `at` (its only tab dragged out). */
  moveWindow(windowId: string, at: ScreenPoint): void
  /** The platform's picture of a tab dragged outside every window, if it has one. */
  dragGhost(): TileDragGhost | undefined
}

/**
 * The tile window commands of a workspace that has a host (desktop), registered for the app's
 * actions while its app is shown; null without a host or without the workspace's window operations.
 */
export function useTileWindowController(
  state: WorkspaceState,
  operations: WorkspaceOperations,
  tileWindows: WorkspaceTileWindows | undefined,
  tabName: (presentationId: string) => string,
): TileWindowController | null {
  const latest = useRef({ state, operations, tileWindows, tabName })
  latest.current = { state, operations, tileWindows, tabName }
  const host = tileWindows?.host
  const offered = !!host && !!operations.openWindow
  const controller = useMemo<TileWindowController | null>(() => {
    if (!offered) return null
    const reason: TileWindowController['reason'] = (command, presentationId) =>
      tileWindowCommandReason(
        latest.current.state,
        latest.current.operations,
        command,
        presentationId,
      )
    return {
      reason,
      dragGhost: () => latest.current.tileWindows?.host?.dragGhost,
      moveWindow(windowId, at) {
        const win = windowOfId(windowId)
        const host = latest.current.tileWindows?.host
        if (!win || !host) return
        const bounds = screenRectOf(win)
        host.setBounds(windowId, { ...bounds, x: Math.round(at.x), y: Math.round(at.y) })
      },
      run(command, presentationId, place = {}, set) {
        const { state: current, operations: ops, tileWindows: windows } = latest.current
        // A set of tabs moves together (tab multi-select), never duplicates; without `moveTabs`,
        // the tab alone.
        const together =
          set && set.ids.length > 1 && command !== 'duplicate-in-new-window' && ops.moveTabs
            ? set
            : null
        const tab = together?.lead ?? presentationId
        if (reason(command, tab) !== null) return
        if (command === 'move-to-main-window') {
          if (together)
            ops.moveTabs!(together.ids, together.lead, { kind: 'to-window', windowId: null })
          else ops.moveToWindow?.(tab, null)
          windowOfId(null)?.focus()
          return
        }
        if (!windows?.host || !ops.openWindow) return
        const opener = windowOfId(windowOfPresentation(current, tab)) ?? mainWindow()
        if (!opener) return
        const id = workspaceWindowId()
        const bounds = newTileWindowBounds({ opener: screenRectOf(opener), ...place })
        const win = windows.host.open({
          id,
          title: tileWindowTitle(latest.current.tabName(tab), windows.documentName),
          bounds,
        })
        if (!win) {
          toast.error('The window could not open.')
          return
        }
        slots.set(id, { win, mounted: false })
        // Committed at once, so the window's `TileWindow` has mounted when the workspace took it.
        flushSync(() => {
          const opening = { id, bounds, displayId: '' }
          if (together)
            ops.moveTabs!(together.ids, together.lead, { kind: 'window', window: opening })
          else ops.openWindow!(tab, opening, command !== 'move-to-new-window')
        })
        // A move the workspace refused (a running command keeps its tab) mounts no window.
        if (slots.get(id)?.mounted) return
        slots.delete(id)
        // At once, through the window itself too: the host may not know it yet.
        win.close()
        windows.host.close(id)
      },
    }
  }, [offered])
  // Both apps stay mounted while one is hidden: the commands are the shown app's workspace's.
  const hidden = useAppHidden()
  useEffect(() => {
    if (!controller || hidden) return
    return setTileWindowCommands({
      reason: (command) => controller.reason(command, latest.current.state.activePresentationId),
      run: (command) => controller.run(command, latest.current.state.activePresentationId),
    })
  }, [controller, hidden])
  return controller
}

/**
 * Every tile window of `state`, each rendered by `renderWindow` into its own window; without a
 * host, the saved windows' tabs back in the main window (TW9).
 */
export function TileWindows({
  state,
  operations,
  tileWindows,
  tabName,
  renderWindow,
}: {
  state: WorkspaceState
  operations: WorkspaceOperations
  tileWindows: WorkspaceTileWindows | undefined
  tabName: (presentationId: string) => string
  renderWindow: (windowId: string) => ReactNode
}) {
  const host = tileWindows?.host
  const documentName = tileWindows?.documentName ?? ''
  const representedFile = tileWindows?.representedFile ?? null
  const windows = state.windows ?? []
  const closeWindow = useEffectEvent((windowId: string) => operations.closeWindow?.(windowId))
  const placeWindow = useEffectEvent(
    (windowId: string, placement: Parameters<NonNullable<WorkspaceOperations['placeWindow']>>[1]) =>
      operations.placeWindow?.(windowId, placement),
  )
  const ids = windows.map((entry) => entry.id).join(' ')
  useEffect(() => {
    if (host || !ids) return
    for (const id of ids.split(' ')) closeWindow(id)
  }, [host, ids])
  useEffect(() => {
    if (!host) return
    const stopClosed = host.onClosed((id) => closeWindow(id))
    const stopPlaced = host.onPlacementChanged((id, placement) => placeWindow(id, placement))
    return () => {
      stopClosed()
      stopPlaced()
    }
  }, [host])
  const anyWindow = !!host && windows.length > 0
  // The main window's focus activates nothing (TW8 as amended): its chrome (ribbon, Inspector,
  // panels) keeps the active tab, which may be a tile window's; a main tile activates its tab on
  // a press or focus inside it (`WorkspaceLayout`).
  useEffect(() => {
    const main = mainWindow()
    if (!anyWindow || !main) return
    return noteUses(main)
  }, [anyWindow])
  if (!host) return null
  return windows.map((entry) => {
    const titleTab = windowTitleTab(state, entry.id)
    return (
      <TileWindow
        key={entry.id}
        entry={entry}
        host={host}
        operations={operations}
        title={tileWindowTitle(titleTab ? tabName(titleTab) : '', documentName)}
        representedFile={representedFile}
      >
        {renderWindow(entry.id)}
      </TileWindow>
    )
  })
}

/** Gets the window of `entry` (opened by a command, or opened here) and renders into it. */
function TileWindow({
  entry,
  host,
  operations,
  title,
  representedFile,
  children,
}: {
  entry: WorkspaceWindow
  host: TileWindowHost
  operations: WorkspaceOperations
  title: string
  representedFile: string | null
  children: ReactNode
}) {
  const [tile, setTile] = useState<{ value: TileWindowValue; root: HTMLElement } | null>(null)
  const { id } = entry
  const opening = useRef({ entry, title })
  opening.current = { entry, title }
  const closeWindow = useEffectEvent(() => operations.closeWindow?.(id))
  const focusWindow = useEffectEvent(() => operations.focusWindow?.(id))
  // Read once open; right after `window.open` the main process may not know the window yet, so a
  // missing placement is asked again a few times.
  const placeWindow = useEffectEvent((tries = PLACEMENT_TRIES) => {
    void host.placement(id).then((placement) => {
      if (placement) operations.placeWindow?.(id, placement)
      else if (tries > 1 && slots.get(id)?.mounted)
        setTimeout(() => placeWindow(tries - 1), PLACEMENT_RETRY_MS)
    })
  })
  useLayoutEffect(() => {
    let slot = slots.get(id)
    if (slot) clearTimeout(slot.closing)
    else {
      const { entry: saved, title: savedTitle } = opening.current
      const win = host.open({
        id,
        title: savedTitle,
        bounds: saved.bounds,
        fullScreen: saved.fullScreen,
      })
      if (!win) {
        closeWindow()
        return
      }
      slot = { win, mounted: false }
      slots.set(id, slot)
    }
    const kept = slot
    kept.mounted = true
    const { win } = kept
    const doc = win.document
    const root = doc.createElement('div')
    root.className = 'tile-window-root'
    doc.body.append(root)
    const stopStyles = mirrorStyles(document, doc)
    const removeWindow = addAppWindow(win)
    const stopUse = noteUses(win)
    const focus = () => focusWindow()
    win.addEventListener('focus', focus)
    setTile({ value: { window: win, document: doc }, root })
    placeWindow()
    return () => {
      win.removeEventListener('focus', focus)
      stopUse()
      removeWindow()
      stopStyles()
      root.remove()
      setTile(null)
      kept.mounted = false
      kept.closing = setTimeout(() => {
        if (slots.get(id) !== kept) return
        slots.delete(id)
        host.close(id)
      }, 0)
    }
  }, [host, id])
  useEffect(() => {
    if (!tile) return
    tile.value.document.title = title
    host.setTitle(id, title)
  }, [host, id, tile, title])
  useEffect(() => {
    if (tile) host.setRepresentedFile(id, representedFile)
  }, [host, id, tile, representedFile])
  if (!tile) return null
  return createPortal(
    <TileWindowContext value={tile.value}>
      {children}
      <TileWindowToaster />
    </TileWindowContext>,
    tile.root,
  )
}

/**
 * A tile window's compact chrome (TW7): the window's layout over a thin status bar with the
 * window's layout menu and the document's name.
 */
export function TileWindowFrame({
  layoutMenu,
  documentName,
  children,
}: {
  layoutMenu: ReactNode
  documentName: string
  children: ReactNode
}) {
  return (
    <div className="tile-window-frame" data-testid="tile-window">
      <div className="scene-area">
        <WorkspaceRegion>{children}</WorkspaceRegion>
        <FrameStatusBar
          start={
            <>
              {layoutMenu}
              <StatusBarText>{documentName}</StatusBarText>
            </>
          }
          middle={null}
          end={null}
        />
      </div>
    </div>
  )
}
