import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEventHandler,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import { Toaster } from '../../ui/components/sonner'
import { usePhone } from '../../ui/lib/device-layout'
import { ToolbarScroll } from '../../ui/toolbar-scroll'
import { FileDropLayer } from './file-drop/file-drop-layer'
import type { AppBarMenus, AppBarProps } from '../app-bar'
import { useAppShown } from '../app-visibility'
import {
  type ShellLayout,
  ShellSlot,
  type ShellSlots,
  type ShellValueSlots,
  useShellSlots,
  useShellSlotValue,
} from '../shell-slots'
import { FramePaletteDialog } from './frame-palette'
import { useShellMenus, withShellRibbon } from '../shell-menus'
import { StatusActivitySlot } from './activity/status-activity-slot'
import { RibbonRow } from './ribbon/ribbon-row'
import { PhoneDock } from './phone/phone-dock'
import type { FileDropTarget } from './file-drop/targets'
import { StatusBarGroup } from './status-bar'

/**
 * The app frame (PDF editor plan, section 2): the ribbon row (no app bar), the side panels around
 * the canvas column under it, the dialogs and the toaster, in the order and with the classes the
 * building editor always had. Each app fills the slots; the frame holds no document of either kind.
 */
export interface AppFrameProps {
  /**
   * The app bar's values: the app's menus and command search, the open document's name, save state
   * and settings, the brand and the ribbon. Inside the shell they go to the shell's ribbon row
   * (`ShellRibbonRow`); outside it (the embed) the frame draws a `RibbonRow` from them (R17, M13).
   * Unchanged in shape: the app bar is gone, its values are not.
   */
  // biome-ignore lint/suspicious/noExplicitAny: each app's own command type (its menus' names).
  appBar: AppBarProps<any>
  /** Between the ribbon row and the layout: hidden inputs, review dialogs and notices. */
  notices?: ReactNode
  /** The layout element (`main.editor-layout`), also available to the app. */
  layoutRef?: Ref<HTMLElement>
  onLayoutPointerDownCapture?: PointerEventHandler<HTMLElement>
  /** The left side panel is shown (absent: the layout's `tools-closed` class). */
  leftOpen: boolean
  /**
   * Opens or closes the left panel (the project rail's app icon, and a project section taking the
   * panel's place). Absent: the shell cannot.
   */
  onLeftOpenChange?: (open: boolean) => void
  /** The right side panel is shown (absent: the layout's `properties-closed` class). */
  rightOpen: boolean
  /** Opens or closes the right panel (a split's focus change, `ShellLayout`); absent: the shell cannot. */
  onRightOpenChange?: (open: boolean) => void
  /** The side panels' widths and their setters, lent to the shell for a split (`ShellLayout`). */
  leftWidth?: number
  onLeftWidthChange?: (width: number) => void
  rightWidth?: number
  onRightWidthChange?: (width: number) => void
  left: ReactNode
  /** The canvas column (`FrameCanvas`). */
  canvas: ReactNode
  right: ReactNode
  /**
   * A page that only shows the document (a shared design): the canvas fills the window under this,
   * without the ribbon, notices, panels, dialogs and file drops. Outside the shell only.
   */
  viewer?: ReactNode
  /** The app's dialogs and menus over the frame (its surface router first). */
  surfaces?: ReactNode
  /**
   * What a file dropped outside every drop target does (the app's default); the frame mounts the
   * window's one drop layer. Absent: no layer.
   */
  fileDrop?: FileDropTarget | null
  /**
   * While this returns true the app bar and the side panels skip the app's renders (a canvas drag
   * holds them, instant drags; inside the shell the bar's values are not lent meanwhile); the app
   * renders once more when it turns false. Absent: never.
   */
  slotsFrozen?: () => boolean
}

/** A slot that keeps its last render while `frozen()` holds (`AppFrameProps.slotsFrozen`). */
export const FrozenSlot = memo(
  function Slot({ children }: { children: ReactNode; frozen?: () => boolean }) {
    return <>{children}</>
  },
  (_, next) => !!next.frozen?.(),
)
const Slot = FrozenSlot

/** Whether two values hold the same fields (a value lent again unchanged is not lent). */
function sameFields(a: object, b: object): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every(
    (key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key],
  )
}

/**
 * Lends the app bar's value `name` to the shell after every render, except while `hold`
 * (`slotsFrozen`: the next render after it lends the latest), and clears it when the frame goes.
 */
function useLentAppBarValue<K extends 'menus' | 'title' | 'brand' | 'ribbon'>(
  slots: ShellSlots,
  name: K,
  value: ShellValueSlots[K] | undefined,
  hold: boolean,
): void {
  const lent = useRef<ShellValueSlots[K] | undefined>(undefined)
  // A layout effect: the bar shows the app's values before the browser paints.
  useLayoutEffect(() => {
    if (hold) return
    const next = value && lent.current && sameFields(lent.current, value) ? lent.current : value
    lent.current = next
    slots.setValue(name, next)
  })
  useEffect(
    () => () => {
      lent.current = undefined
      slots.setValue(name, undefined)
    },
    [slots, name],
  )
}

/**
 * Outside the shell on a phone (PT2): the element the canvas column renders its status bar into,
 * shown by the View sheet. Inside the shell the status slot's own element does this.
 */
const PhoneStatusHost = createContext<HTMLElement | null>(null)

/** Puts `element` where it is rendered, and takes it out again. */
function HostOutlet({ element }: { element: HTMLElement }) {
  const place = useCallback(
    (anchor: HTMLDivElement | null) => {
      anchor?.append(element)
    },
    [element],
  )
  return <div ref={place} className="contents" />
}

export function AppFrame({
  appBar,
  notices,
  layoutRef,
  onLayoutPointerDownCapture,
  leftOpen,
  onLeftOpenChange,
  rightOpen,
  onRightOpenChange,
  leftWidth,
  onLeftWidthChange,
  rightWidth,
  onRightWidthChange,
  left,
  canvas,
  right,
  viewer,
  surfaces,
  fileDrop,
  slotsFrozen,
}: AppFrameProps) {
  const chromeRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const shown = useAppShown()
  // ASW-7 / PJ-6: inside the root route's shell the bar's values go to the shell's ribbon row, and the
  // shell owns the window's one file-drop layer and Toaster; outside it (the embed) all stay here.
  const slots = useShellSlots()
  // A stable target that reads the latest `fileDrop` at drag time, so the app's renders (a new
  // object each) do not re-render the shell.
  const latestDrop = useRef(fileDrop)
  latestDrop.current = fileDrop
  const stableDrop = useMemo<FileDropTarget>(
    () => ({
      get accepts() {
        return latestDrop.current?.accepts ?? []
      },
      label: (guess) => {
        const label = latestDrop.current?.label ?? ''
        return typeof label === 'function' ? label(guess) : label
      },
      onDrop: (files, at) => latestDrop.current?.onDrop(files, at),
    }),
    [],
  )
  useShellSlotValue(
    'fileDrop',
    !slots.inShell || fileDrop === undefined ? undefined : fileDrop === null ? null : stableDrop,
  )
  // The layout the shell draws for the shown app: its side panels and its pointer capture (read
  // through a ref, so the app's renders do not re-render the shell).
  const latestCapture = useRef(onLayoutPointerDownCapture)
  latestCapture.current = onLayoutPointerDownCapture
  const latestLeftOpen = useRef(onLeftOpenChange)
  latestLeftOpen.current = onLeftOpenChange
  const canSetLeft = !!onLeftOpenChange
  // The panel setters, read through a ref like the others (the apps pass new closures each render).
  const latestPanels = useRef({ onRightOpenChange, onLeftWidthChange, onRightWidthChange })
  latestPanels.current = { onRightOpenChange, onLeftWidthChange, onRightWidthChange }
  const canSetRight = !!onRightOpenChange
  const canSetLeftWidth = !!onLeftWidthChange
  const canSetRightWidth = !!onRightWidthChange
  const shellLayout = useMemo<ShellLayout>(
    () => ({
      leftOpen,
      rightOpen,
      onPointerDownCapture: (event) =>
        latestCapture.current?.(event as unknown as ReactPointerEvent<HTMLElement>),
      ...(canSetLeft && { setLeftOpen: (open: boolean) => latestLeftOpen.current?.(open) }),
      ...(canSetRight && {
        setRightOpen: (open: boolean) => latestPanels.current.onRightOpenChange?.(open),
      }),
      ...(leftWidth !== undefined && { leftWidth }),
      ...(rightWidth !== undefined && { rightWidth }),
      ...(canSetLeftWidth && {
        setLeftWidth: (width: number) => latestPanels.current.onLeftWidthChange?.(width),
      }),
      ...(canSetRightWidth && {
        setRightWidth: (width: number) => latestPanels.current.onRightWidthChange?.(width),
      }),
    }),
    [
      leftOpen,
      rightOpen,
      canSetLeft,
      canSetRight,
      leftWidth,
      rightWidth,
      canSetLeftWidth,
      canSetRightWidth,
    ],
  )
  useShellSlotValue('layout', slots.inShell ? shellLayout : undefined)
  // The app bar's values for the shell's one bar; the command search stays here, with the app's
  // contexts.
  const { paletteOpen, palette, ...menuBar } = appBar.menus
  const hold = !!slotsFrozen?.()
  const barMenus: AppBarMenus | undefined = slots.inShell
    ? { ...menuBar, captureFocus: appBar.captureFocus }
    : undefined
  useLentAppBarValue(slots, 'menus', barMenus, hold)
  useLentAppBarValue(slots, 'title', slots.inShell ? appBar.title : undefined, hold)
  useLentAppBarValue(
    slots,
    'brand',
    slots.inShell ? (appBar.brand ?? { current: 'design' }) : undefined,
    hold,
  )
  // Ribbon R4, R17: the app's ribbon for the shell's (drawn from `appBar.ribbon` outside it).
  useLentAppBarValue(slots, 'ribbon', slots.inShell ? appBar.ribbon : undefined, hold)
  // M9: the command search shows and reveals places on the ribbon the shell draws (the shell's
  // Project tab and Window group too inside a project, M6).
  const shellMenus = useShellMenus()
  const shellRibbon = useMemo(
    () => (appBar.ribbon ? withShellRibbon(appBar.ribbon, shellMenus) : undefined),
    [appBar.ribbon, shellMenus],
  )
  // Inside the shell the app's `headerRef` is the shell's ribbon row (R17).
  const headerRef = appBar.headerRef
  useLayoutEffect(() => {
    if (!slots.inShell || !headerRef) return
    const element = slots.bar()
    if (typeof headerRef === 'function') headerRef(element)
    else headerRef.current = element
    return () => {
      if (typeof headerRef === 'function') headerRef(null)
      else if (headerRef.current === element) headerRef.current = null
    }
  }, [slots, headerRef])
  // Inside the shell the app's `layoutRef` is the shell's layout element.
  useLayoutEffect(() => {
    if (!slots.inShell || !layoutRef) return
    const element = slots.layout()
    if (typeof layoutRef === 'function') layoutRef(element)
    else layoutRef.current = element
    return () => {
      if (typeof layoutRef === 'function') layoutRef(null)
      else if (layoutRef.current === element) layoutRef.current = null
    }
  }, [slots, layoutRef])
  const setLayoutRef = useCallback(
    (element: HTMLElement | null) => {
      mainRef.current = element
      if (typeof layoutRef === 'function') return layoutRef(element)
      if (layoutRef) layoutRef.current = element
    },
    [layoutRef],
  )

  // Both apps fill the shell below their actual header and notices. Keep the offset on this
  // frame, so switching apps cannot leave a stale document-wide value behind. (Inside the shell
  // the shell measures its own layout.)
  useLayoutEffect(() => {
    const chrome = chromeRef.current
    const main = mainRef.current
    if (!chrome || !main) return
    const update = () => main.style.setProperty('--editor-top', `${main.offsetTop}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(chrome)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [])

  const phone = usePhone()
  const [statusHost] = useState(() => {
    const element = document.createElement('div')
    element.style.display = 'contents'
    return element
  })

  // ASW-7 / PJ-6: inside the root route's shell every part goes to its shell slot; the canvas
  // column's parts are placed by `FrameCanvas` itself. Dialogs and menus stay in the app's slot.
  if (slots.inShell)
    return (
      <>
        <FramePaletteDialog
          open={paletteOpen}
          onOpenChange={menuBar.onPaletteOpenChange}
          palette={palette}
          ribbon={shellRibbon}
        />
        <ShellSlot name="notices">{notices}</ShellSlot>
        <ShellSlot name="left">
          <Slot frozen={slotsFrozen}>{left}</Slot>
        </ShellSlot>
        {canvas}
        <ShellSlot name="right">
          <Slot frozen={slotsFrozen}>{right}</Slot>
        </ShellSlot>
        {surfaces}
      </>
    )

  if (viewer)
    return (
      <>
        <main
          ref={setLayoutRef}
          data-shared-view
          data-testid="shared-view"
          className="dark fixed inset-0 flex overflow-hidden"
        >
          {canvas}
          {viewer}
        </main>
        <Toaster />
      </>
    )

  return (
    <>
      <div ref={chromeRef}>
        <Slot frozen={slotsFrozen}>
          {/*
           * R17, M13: the embed's ribbon row (no app bar): the app only in the workspace tile,
           *               no settings tile, the expand control at the tab row's end.
           */}
          <RibbonRow
            barRef={appBar.headerRef}
            captureFocus={appBar.captureFocus}
            values={{
              kind: appBar.brand?.current ?? 'design',
              switcher: appBar.brand ?? { current: 'design' },
              title: appBar.title,
              ribbon: appBar.ribbon,
              menus: menuBar,
              embed: appBar.embed ?? {},
            }}
          />
        </Slot>
        <FramePaletteDialog
          open={paletteOpen}
          onOpenChange={menuBar.onPaletteOpenChange}
          palette={palette}
          ribbon={appBar.ribbon}
        />
        {notices}
      </div>
      <main
        ref={setLayoutRef}
        onPointerDownCapture={onLayoutPointerDownCapture}
        className={`editor-layout ${leftOpen ? '' : 'tools-closed'} ${rightOpen ? '' : 'properties-closed'}`}
      >
        <Slot frozen={slotsFrozen}>{left}</Slot>
        <PhoneStatusHost.Provider value={phone ? statusHost : null}>
          {canvas}
        </PhoneStatusHost.Provider>
        <Slot frozen={slotsFrozen}>{right}</Slot>
      </main>
      {phone && shown && appBar.title.hasDocument && (
        <Slot frozen={slotsFrozen}>
          <PhoneDock
            ribbon={appBar.ribbon}
            layout={shellLayout}
            status={<HostOutlet element={statusHost} />}
            people={appBar.title.people}
            captureFocus={appBar.captureFocus}
          />
        </Slot>
      )}
      {surfaces}
      {/* A hidden app (kept mounted by the router) has no drop layer: drops are the shown app's. */}
      {fileDrop !== undefined && shown && <FileDropLayer fallback={fileDrop} />}
      <Toaster />
    </>
  )
}

/**
 * The canvas column (`div.scene-area`): the toolbar row, the overlays of a single canvas, the
 * workspace (or one canvas), the action bar and the status bar, top to bottom.
 */
export interface FrameCanvasProps {
  toolbar: ReactNode
  /** Drawn over a single, untiled canvas (in the tiles they go with each tile's actions). */
  overlays?: ReactNode
  /** The panes and tabs (`WorkspaceRegion`), or one canvas. */
  body: ReactNode
  /** The action bar of an untiled canvas. */
  actionBar?: ReactNode
  /** The status bar (`FrameStatusBar`), or the app's own footer for a mode. */
  statusBar?: ReactNode
  /**
   * While it holds, the toolbar, the action bar and the status bar keep their last render (as the
   * panels do, `AppFrameProps.slotsFrozen`): a pointer move of a drawing tool renders the editor,
   * and none of them shows the pointer. Absent: never.
   */
  frozen?: () => boolean
}

export function FrameCanvas({
  toolbar: toolbarNode,
  overlays,
  body,
  actionBar: actionBarNode,
  statusBar: statusBarNode,
  frozen,
}: FrameCanvasProps) {
  const toolbar = <FrozenSlot frozen={frozen}>{toolbarNode}</FrozenSlot>
  const actionBar = <FrozenSlot frozen={frozen}>{actionBarNode}</FrozenSlot>
  const statusBar = <FrozenSlot frozen={frozen}>{statusBarNode}</FrozenSlot>
  const phoneStatus = useContext(PhoneStatusHost)
  // Inside the shell the shell draws the column; its parts go to their slots.
  if (useShellSlots().inShell)
    return (
      <>
        <ShellSlot name="toolbar">{toolbar}</ShellSlot>
        <ShellSlot name="canvas">
          {overlays}
          {body}
          {actionBar}
        </ShellSlot>
        <ShellSlot name="status">{statusBar}</ShellSlot>
      </>
    )
  return (
    <div className="scene-area">
      {toolbar}
      {overlays}
      {body}

      {actionBar}

      {phoneStatus ? createPortal(statusBar, phoneStatus) : statusBar}
    </div>
  )
}

/** The region the workspace panes fill below the toolbar row. */
export function WorkspaceRegion({
  children,
  ref,
}: {
  children: ReactNode
  /** The region's element (the Estimator finds its grid there for Escape in the ribbon). */
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div
      ref={ref}
      className="editor-workspace-region"
      style={{
        flex: '1 1 0',
        minHeight: 0,
        position: 'relative',
      }}
    >
      {children}
    </div>
  )
}

/** The status bar chevrons' accessible names. */
export const STATUS_BAR_SCROLL_LABELS = {
  left: 'Scroll status bar left',
  right: 'Scroll status bar right',
} as const

/**
 * The status bar (`footer.canvas-status.status-bar`): the start group, the middle text and the end
 * group in one row that scrolls sideways with the toolbar's chevrons (`ToolbarScroll`) when the
 * window is too narrow for it; when it fits, the groups sit at the bar's two ends. The end group
 * closes with the activity slot (`StatusActivitySlot`, LMA10), one width whether or not work runs.
 */
export function FrameStatusBar({
  start,
  middle,
  end,
}: {
  start: ReactNode
  middle: ReactNode
  end: ReactNode
}) {
  return (
    <footer className="canvas-status status-bar">
      <ToolbarScroll contentClassName="status-bar-content" labels={STATUS_BAR_SCROLL_LABELS}>
        <StatusBarGroup>{start}</StatusBarGroup>
        <span className="status-bar-middle">{middle}</span>
        <StatusBarGroup side="end">
          {end}
          <StatusActivitySlot />
        </StatusBarGroup>
      </ToolbarScroll>
    </footer>
  )
}
