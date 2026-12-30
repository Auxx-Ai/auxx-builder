import * as React from 'react'
import { useDeviceLayout } from '../lib/device-layout'
import { isElement } from '../../app-windows/dom-guards'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { cn } from '../lib/utils'
import { keepKeyboardClosedOnOpen } from '../lib/coarse-pointer'
import { RESIZE_HANDLE_X } from '../lib/resize-handle'
import { Sheet, SheetContent, SheetPortal, SheetTitle } from './sheet'
import { ScrollArea } from './scroll-area'
import { PanelHeader } from './panel-header'
import { DockableDrawer } from './dockable-drawer'
import { PropertySheet } from './property-sheet'
import './dock-panel.css'
export type DockSide = 'left' | 'right'

/** The Inspector panels' vertical scrollbar (design, PDF, Estimator): 4px wide, 2px from the edge. */
export const INSPECTOR_SCROLLBAR = 'w-1 mr-0.5'
/**
 * Whether the dock panel around a component scrolls its body as one (null: not in a dock panel).
 * A `splitBody` panel docked beside the canvas does not: its sections scroll on their own
 * (`SplitSections`, sidebar split sections plan); as an overlay it scrolls as one.
 */
const DockPanelBodyScrolls = React.createContext<boolean | null>(null)
export function useDockPanelBodyScrolls(): boolean | null {
  return React.useContext(DockPanelBodyScrolls)
}
/** Keeps a dock size within its bounds. */
function clampDockSize(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
/** The bounds and side a resize drag reads on each move (the latest props). */
export interface DockResizeBounds {
  side: DockSide
  minWidth: number
  maxWidth: number
}
/**
 * One resize-handle drag (panel state plan): moves only change a draft width, shown by the panel;
 * the release commits it once, and only when it differs from the width the drag started at.
 */
export function createDockResizeDrag(
  bounds: () => DockResizeBounds,
  onDraft: (width: number | null) => void,
  onCommit: (width: number) => void,
) {
  let drag: { x: number; width: number; draft: number } | null = null
  return {
    get active() {
      return drag !== null
    },
    start(x: number, width: number) {
      drag = { x, width, draft: width }
    },
    move(x: number) {
      if (!drag) return
      const { side, minWidth, maxWidth } = bounds()
      const draft = clampDockSize(
        drag.width + (x - drag.x) * (side === 'left' ? 1 : -1),
        minWidth,
        maxWidth,
      )
      if (draft === drag.draft) return
      drag.draft = draft
      onDraft(draft)
    },
    /** Ends the drag (pointer up or lost capture; a second call does nothing). */
    end() {
      if (!drag) return
      const { width, draft } = drag
      drag = null
      onDraft(null)
      if (draft !== width) onCommit(draft)
    },
  }
}
export interface DockPanelProps {
  /**
   * On a phone (`usePhone`): a right panel is the property sheet with its three heights
   * (`PropertySheet`), a left one a sheet from the left over most of the width.
   */
  phoneSheet?: boolean
  /** The property sheet's line under its title, shown at every height. */
  phoneSummary?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  side?: DockSide
  title: string
  actions?: React.ReactNode
  headerContent?: React.ReactNode
  closeLabel?: string
  showCloseButton?: boolean
  width?: number
  onWidthChange?: (width: number) => void
  minWidth?: number
  maxWidth?: number
  isDocked?: boolean
  children: React.ReactNode
  /** Persistent Inspector session controls above its independently scrolling property fields. */
  fixedContent?: React.ReactNode
  /** Laid over the scroll area (absolutely positioned by the caller), so it never moves the content. */
  overlay?: React.ReactNode
  className?: string
  compactHeaderActions?: boolean
  /** The header's height: `sm` for a slim header holding a compact field (the PDF sidebar's). */
  headerSize?: 'default' | 'sm'
  /** Classes added to the header (`PanelHeader`'s `className`). */
  headerClassName?: string
  viewportClassName?: string
  scrollbarClassName?: string
  /** Starting another editing operation reveals its property inputs at the top. */
  scrollResetKey?: string
  /**
   * Docked beside the canvas, the body does not scroll: its children lay out their own scrolling
   * (`SplitSections`). As an overlay (narrow windows) or a phone sheet it scrolls as one.
   */
  splitBody?: boolean
  /** Under the body, always in view (`BrowserSelectionBar`). */
  footer?: React.ReactNode
}
/** The narrowest left panel on a tablet, CSS px. */
const TABLET_BROWSER_MIN_PX = 330

export function DockPanel({
  open,
  phoneSheet = false,
  phoneSummary,
  onOpenChange,
  side = 'right',
  title,
  actions,
  headerContent,
  closeLabel,
  showCloseButton = true,
  width: savedWidth = 300,
  onWidthChange,
  minWidth: smallest = 240,
  maxWidth = 480,
  isDocked = true,
  children,
  fixedContent,
  overlay,
  className,
  viewportClassName = 'p-3',
  scrollbarClassName,
  scrollResetKey,
  compactHeaderActions = false,
  headerSize = 'default',
  headerClassName,
  splitBody = false,
  footer,
}: DockPanelProps) {
  // A finger's rows keep their buttons in view: narrower, a browser on a tablet cuts its names.
  const floor = useDeviceLayout() === 'tablet' && side === 'left' ? TABLET_BROWSER_MIN_PX : 0
  const minWidth = Math.max(smallest, floor)
  const width = Math.max(savedWidth, floor)
  // The panel's window (a popped-out tile's, tile windows brief) decides whether it is narrow.
  const tile = useTileWindow()
  const [narrow, setNarrow] = React.useState(
    () => typeof window !== 'undefined' && tile.window.innerWidth < 900,
  )
  const [draftWidth, setDraftWidth] = React.useState<number | null>(null)
  const latest = React.useRef({ side, minWidth, maxWidth, onWidthChange })
  latest.current = { side, minWidth, maxWidth, onWidthChange }
  const [drag] = React.useState(() =>
    createDockResizeDrag(
      () => latest.current,
      setDraftWidth,
      (value) => latest.current.onWidthChange?.(value),
    ),
  )
  // The draft shows only while dragging; otherwise the `width` prop is the width.
  const shownWidth = draftWidth ?? width
  React.useEffect(() => {
    const query = tile.window.matchMedia('(max-width: 899px)')
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [tile])
  const resize = (value: number) => onWidthChange?.(clampDockSize(value, minWidth, maxWidth))
  const content = (split: boolean) => (
    <>
      <PanelHeader
        title={title}
        headerContent={headerContent}
        actions={actions}
        compactActions={compactHeaderActions}
        size={headerSize}
        className={headerClassName}
        closeLabel={closeLabel}
        onClose={showCloseButton ? () => onOpenChange(false) : undefined}
      />
      {fixedContent && (
        <div className="max-h-[40%] shrink-0 overflow-y-auto border-b px-3 py-2">
          {fixedContent}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <DockPanelBodyScrolls.Provider value={!split}>
          {split ? (
            <div
              data-dock-panel-split-body
              className={cn('flex min-h-0 flex-1 flex-col', viewportClassName)}
            >
              {children}
            </div>
          ) : (
            <ScrollArea
              key={scrollResetKey ?? 'properties'}
              className="min-h-0 flex-1"
              viewportClassName={viewportClassName}
              scrollbarClassName={scrollbarClassName}
              noFade
            >
              {children}
            </ScrollArea>
          )}
        </DockPanelBodyScrolls.Provider>
        {overlay}
      </div>
      {footer}
    </>
  )
  if (phoneSheet && side === 'right') {
    if (!open) return null
    return (
      <PropertySheet
        label="Properties panel"
        className={className}
        header={
          <>
            <PanelHeader
              title={title}
              headerContent={headerContent}
              actions={actions}
              compactActions={compactHeaderActions}
              size={headerSize}
              className={headerClassName}
              closeLabel={closeLabel}
              onClose={() => onOpenChange(false)}
            />
            {phoneSummary && (
              <p className="phone-properties-summary" role="status">
                {phoneSummary}
              </p>
            )}
            {fixedContent && <div className="phone-properties-fixed">{fixedContent}</div>}
          </>
        }
      >
        <ScrollArea
          key={scrollResetKey ?? 'properties'}
          className="min-h-0 flex-1"
          viewportClassName={viewportClassName}
          scrollbarClassName={scrollbarClassName}
          noFade
        >
          <DockPanelBodyScrolls.Provider value={true}>{children}</DockPanelBodyScrolls.Provider>
        </ScrollArea>
        {overlay}
      </PropertySheet>
    )
  }
  if (!isDocked && !phoneSheet)
    return (
      <DockableDrawer
        open={open}
        onOpenChange={onOpenChange}
        isDocked={false}
        width={width}
        onWidthChange={resize}
        minWidth={minWidth}
        maxWidth={maxWidth}
        overlay={false}
        title={title}
      >
        <aside
          className={cn('flex h-full min-h-0 flex-col overflow-hidden bg-background', className)}
        >
          {content(false)}
        </aside>
      </DockableDrawer>
    )
  if ((narrow || phoneSheet) && side === 'left')
    return (
      // A phone's sheet is not modal: its dock stays in reach, one tap from Browse to Properties.
      <Sheet open={open} onOpenChange={onOpenChange} modal={!phoneSheet}>
        {phoneSheet && open && (
          <SheetPortal>
            <div aria-hidden className="dock-panel-scrim" />
          </SheetPortal>
        )}
        <SheetContent
          side={side}
          showCloseButton={false}
          onInteractOutside={(event) => {
            // The dock's buttons open and close the panels themselves; the focus may go anywhere.
            if (!phoneSheet) return
            const { target } = event
            if (
              event.type === 'dismissableLayer.focusOutside' ||
              (isElement(target) && target.closest('[data-phone-dock-bar]'))
            )
              event.preventDefault()
          }}
          // Its search field takes no focus by itself: that would raise the keyboard.
          onOpenAutoFocus={keepKeyboardClosedOnOpen}
          data-phone-sheet={phoneSheet || undefined}
          className={cn(
            'dock-panel-sheet flex h-auto! flex-col gap-0 overflow-hidden p-0',
            // The sheet ends above the on-screen keyboard (`--keyboard-inset`, 0 with a mouse); a
            // phone's also above its dock (`dock-panel.css`).
            !phoneSheet && 'bottom-[var(--keyboard-inset,0px)]! w-[min(90vw,360px)]! max-w-none!',
            className,
          )}
        >
          <SheetTitle className="sr-only">{title}</SheetTitle>
          {content(false)}
        </SheetContent>
      </Sheet>
    )
  if (!open) return null
  return (
    <aside
      className={cn(
        'relative flex min-h-0 shrink-0 flex-col bg-background',
        side === 'left' ? 'border-r' : 'border-l',
        className,
      )}
      style={{ width: shownWidth }}
    >
      {/* The content clips here, not on the panel, so the resize handle can sit outside it. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
        {content(splitBody)}
      </div>
      {onWidthChange && (
        <div
          role="separator"
          aria-label={`Resize ${title.toLowerCase()}`}
          aria-orientation="vertical"
          aria-valuenow={shownWidth}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          tabIndex={0}
          data-resizing={draftWidth !== null || undefined}
          // Outside the panel: the whole gap to the next panel (`--editor-panel-gap`, 0 where the
          // panels touch), its line and grip at the gap's centre.
          className={cn(
            'group/resize absolute inset-y-0 z-10 -translate-x-1/2 touch-none cursor-col-resize',
            RESIZE_HANDLE_X,
            // Grey on hover and focus, `--info` only while dragging.
            'before:bg-muted-foreground/40 data-[resizing]:before:bg-info',
          )}
          style={{
            width: 'max(var(--editor-panel-gap, 0px), 5px)',
            left:
              side === 'left'
                ? 'calc(100% + 1px + var(--editor-panel-gap, 0px) / 2)'
                : 'calc(-1px - var(--editor-panel-gap, 0px) / 2)',
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault()
              resize(width + (event.key === 'ArrowRight' ? 20 : -20) * (side === 'left' ? 1 : -1))
            }
          }}
          onPointerDown={(event) => {
            event.preventDefault()
            drag.start(event.clientX, width)
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            if (drag.active && event.currentTarget.hasPointerCapture(event.pointerId))
              drag.move(event.clientX)
          }}
          onPointerUp={(event) => {
            drag.end()
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onLostPointerCapture={() => drag.end()}
        >
          <span
            aria-hidden
            className={cn(
              // Opaque, over the line.
              'pointer-events-none absolute top-1/2 left-1/2 z-10 h-8 w-1 -translate-1/2 rounded-full',
              'bg-muted-foreground opacity-0 transition-opacity',
              'group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100',
              'group-data-[resizing]/resize:bg-info group-data-[resizing]/resize:opacity-100',
            )}
          />
        </div>
      )}
    </aside>
  )
}
export function DockPanelFrame({ children, className }: React.ComponentProps<'div'>) {
  return <div className={cn('min-h-0 flex-1', className)}>{children}</div>
}
