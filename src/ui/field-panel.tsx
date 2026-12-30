// apps/web/src/components/global/forms/field-panel.tsx
'use client'

import { dispatchAppEvent, listenAppEvent } from '../app-windows/app-events'
import { ownerWindow } from '../app-windows/owner'
import { Button } from './components/button'
import { Kbd } from './components/kbd'
import { safeLocalStorage } from './lib/safe-storage'
import { cn } from './lib/utils'
import { cva, type VariantProps } from 'class-variance-authority'
import { X } from 'lucide-react'
import type React from 'react'
import {
  Children,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Tooltip, TooltipContent, TooltipTrigger, TooltipExplanation } from './components/tooltip'
import { withStableProps } from './lib/stable-props'
import { OverrideDot } from './components/override-dot'
import './field-panel.css'
import { ValidationErrorBadge } from './validation-error-badge'
import { ErrorMessage } from './error-message'

/** Default label column width in px — matches the previous hardcoded `w-40` (10rem). */
const DEFAULT_LABEL_WIDTH = 160
const MIN_LABEL_WIDTH = 96
/** A trailing cell's width when the panel has no `columns`: the row's height, a square button. */
const FIELD_ROW_TRAILING_PX = 28
/** Max label width as a fraction of the panel width, so content never collapses. */
const MAX_LABEL_FRACTION = 0.7

/**
 * The label column's CSS width: the stored width, never past `MAX_LABEL_FRACTION` of this panel.
 * Panels of one `resizeId` share a stored width, and a width dragged in a wide panel would leave a
 * narrower one no room for its values.
 */
const labelWidthCss = (width: number) => `min(${width}px, ${MAX_LABEL_FRACTION * 100}%)`

const RESIZE_EVENT = 'auxx:field-panel-resize'
const storageKey = (resizeId: string) => `auxx:field-panel:label-w:${resizeId}`

interface FieldPanelResizeDetail {
  resizeId: string
  width: number
  /** false while dragging (DOM-only updates), true on release/reset (state + storage) */
  commit: boolean
  /** Emitting panel element, so it can ignore its own events */
  source: HTMLElement | null
}

/** To the panels of every app window (a popped-out tile's too), through the app event bus. */
const dispatchResize = (detail: FieldPanelResizeDetail) => {
  dispatchAppEvent(new CustomEvent<FieldPanelResizeDetail>(RESIZE_EVENT, { detail }))
}

/**
 * Variants for FieldPanel orientation
 * Controls how FieldPanelRow children lay out their label and content.
 * The label column width comes from --field-panel-label-w, set inline on the panel root.
 */
const fieldPanelVariants = cva(['relative grow px-0 py-0.5 flex flex-col'], {
  variants: {
    /** `plain`: rows without the panel's box or dividers, for read-only facts in a small card. */
    appearance: {
      panel: [
        'rounded-2xl bg-primary-200/30 dark:bg-[#23272e]/30 border focus-within:border-primary-300',
      ],
      plain: ['[&_[data-slot=field-row]]:border-b-0'],
    },
    /**
     * Which rule strips the bottom border from the panel's last row.
     *
     * `auto` is a DIRECT-CHILD selector, so it breaks the moment rows are
     * nested (field groups wrap their members in a section div): the last row
     * inside a group keeps a border it should not have, and a direct-child row
     * followed by a group wrapper loses one it should keep. CSS cannot express
     * "no field-row later in document order" across different parents, so
     * `managed` has the renderer mark the last row with `data-last-row`
     * instead — the honest encoding, not a shortcut.
     */
    rowBorders: {
      // The last row (nothing of the panel after it: no row, note or group) has no line; a row with
      // a note or a group after it keeps its line.
      auto: ['[&>[data-slot=field-row]:not(:has(~[data-slot]))]:border-b-0'],
      managed: ['[&_[data-slot=field-row][data-last-row]]:border-b-0'],
    },
    orientation: {
      horizontal: [
        // field-row: horizontal layout (default behavior)
        '[&_[data-slot=field-row]]:flex-row [&_[data-slot=field-row]]:items-start',
        // field-row-label: fixed width and height
        '[&_[data-slot=field-row-label]]:w-(--field-panel-label-w) [&_[data-slot=field-row-label]]:shrink-0 [&_[data-slot=field-row-label]]:min-h-7',
      ],
      vertical: [
        // field-row: vertical layout (stacked)
        '[&_[data-slot=field-row]]:flex-col [&_[data-slot=field-row]]:items-stretch',
        // field-row-label: full width
        '[&_[data-slot=field-row-label]]:w-full [&_[data-slot=field-row-label]]:shrink [&_[data-slot=field-row-label]]:pt-1.5 [&_[data-slot=field-row-label]]:pb-1 [&_[data-slot=field-row-content]]:ps-2',
        '[&_[data-slot=field-row]]:pb-1',
      ],
      responsive: [
        '@container',
        // Base (mobile): vertical layout
        '[&_[data-slot=field-row]]:flex-col [&_[data-slot=field-row]]:items-stretch',
        '[&_[data-slot=field-row-label]]:w-full [&_[data-slot=field-row-label]]:shrink [&_[data-slot=field-row-label]]:pt-1.5 [&_[data-slot=field-row-label]]:pb-1 [&_[data-slot=field-row-content]]:ps-2',
        '[&_[data-slot=field-row]]:pb-1',
      ],
    },
    /** Container width at which a responsive panel flips to horizontal (sm=24rem, md=28rem) */
    breakpoint: {
      sm: [],
      md: [],
    },
    /** `compact`: 24px rows in place of the 28px field height; after `orientation`, which sets it. */
    density: {
      default: [],
      compact: [
        '[&_[data-slot=field-row-label]]:min-h-6 [&_[data-slot=field-row-content]]:min-h-6',
      ],
    },
  },
  compoundVariants: [
    // Horizontal layout above the container breakpoint, with no gutter past the row's line
    {
      orientation: 'responsive',
      breakpoint: 'sm',
      className: [
        '@sm:[&_[data-slot=field-row]]:flex-row @sm:[&_[data-slot=field-row]]:items-start',
        '@sm:[&_[data-slot=field-row-label]]:w-(--field-panel-label-w) @sm:[&_[data-slot=field-row-label]]:shrink-0 @sm:[&_[data-slot=field-row-label]]:min-h-7',
        '@sm:[&_[data-slot=field-row-label]]:pt-0 @sm:[&_[data-slot=field-row-label]]:pb-0',
        '@sm:[&_[data-slot=field-row]]:pb-0',
        '@sm:[&_[data-slot=field-row-content]]:ps-0',
      ],
    },
    {
      orientation: 'responsive',
      breakpoint: 'md',
      className: [
        '@md:[&_[data-slot=field-row]]:flex-row @md:[&_[data-slot=field-row]]:items-start',
        '@md:[&_[data-slot=field-row-label]]:w-(--field-panel-label-w) @md:[&_[data-slot=field-row-label]]:shrink-0 @md:[&_[data-slot=field-row-label]]:min-h-7',
        '@md:[&_[data-slot=field-row-label]]:pt-0 @md:[&_[data-slot=field-row-label]]:pb-0',
        '@md:[&_[data-slot=field-row]]:pb-0',
        '@md:[&_[data-slot=field-row-content]]:ps-0',
      ],
    },
  ],
  defaultVariants: {
    appearance: 'panel',
    density: 'default',
    orientation: 'responsive',
    breakpoint: 'sm',
    rowBorders: 'auto',
  },
})

/**
 * Bordered, rounded panel that groups labeled form rows (FieldPanelRow).
 * Formerly VarEditorField — generic form-layout primitive, not workflow-specific.
 */
interface FieldPanelProps extends VariantProps<typeof fieldPanelVariants> {
  children: React.ReactNode
  validationError?: string
  error?: string | null
  validationType?: 'error' | 'warning'
  className?: string
  /**
   * Opt-in drag-resizing of the label column (horizontal / responsive-at-@sm only).
   * The width persists in localStorage under this id; mounted panels sharing the
   * same id resize together in real time. Double-click the divider to reset.
   */
  resizeId?: string
  /** Label column width in px. Also the reset target when resizing. Default 160 (the old w-40). */
  defaultLabelWidth?: number
  /**
   * Where a name starts. `auto`: after the mark slot once a row of this panel has an `override`, so
   * the panel's names line up; `always`: after the slot in any case, so names line up with the other
   * panels of an Inspector.
   */
  markSlot?: 'auto' | 'always'
  /**
   * Narrow columns after the value, in a horizontal panel: a small header row (Name, Value, then
   * these) that scrolls with the panel, and each row's `trailing` cells under them. Absent: no header.
   */
  columns?: readonly FieldPanelColumn[]
  /** The panel's test id (it was dropped before, so a spec could not find the panel). */
  'data-testid'?: string
}

/** A narrow column of a `FieldPanel`, of a fixed width. */
interface FieldPanelColumn {
  name: string
  /** In px. */
  width: number
  /** What the column means, on hover of its name. */
  tooltip?: string
  /** Small content after the name (a reset for the whole column). */
  after?: React.ReactNode
}

function FieldPanel({
  children,
  validationError,
  validationType = 'error',
  orientation = 'responsive',
  breakpoint = 'sm',
  rowBorders = 'auto',
  appearance = 'panel',
  density = 'default',
  className,
  resizeId,
  defaultLabelWidth = DEFAULT_LABEL_WIDTH,
  markSlot = 'auto',
  columns,
  'data-testid': testId,
}: FieldPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const dragState = useRef<{ startX: number; startWidth: number; maxWidth: number } | null>(null)
  const [labelWidth, setLabelWidth] = useState(defaultLabelWidth)
  const [isResizing, setIsResizing] = useState(false)
  // The label column starts after the panel's left padding, which callers can
  // override via className (e.g. p-0) — measure it instead of assuming px-1.5
  const [padLeft, setPadLeft] = useState('0.375rem')

  // Hydrate the stored width before paint (avoids a visible width jump)
  useLayoutEffect(() => {
    if (!resizeId) return
    const stored = Number(safeLocalStorage.get(storageKey(resizeId)))
    if (Number.isFinite(stored) && stored >= MIN_LABEL_WIDTH) setLabelWidth(stored)
  }, [resizeId])

  // The padding is read when the pointer first enters the panel, before it can reach the resizer
  // (shown for fine pointers only, invisible until hovered). Reading it in the mount's layout
  // effect forced a style recalculation of the whole page inside the commit: about 0.25 s after a
  // large import mounted many rows at once.
  const measurePadLeft = () => {
    const panel = panelRef.current
    if (!showResizer || !panel) return
    const value = ownerWindow(panel).getComputedStyle(panel).paddingLeft
    if (value !== padLeft) setPadLeft(value)
  }

  // Follow resizes from other mounted panels sharing this resizeId, in any app window.
  useEffect(() => {
    if (!resizeId) return
    const onResize = (e: Event) => {
      const detail = (e as CustomEvent<FieldPanelResizeDetail>).detail
      if (detail.resizeId !== resizeId || detail.source === panelRef.current) return
      if (detail.commit) {
        setLabelWidth(detail.width)
      } else {
        // Mid-drag: mutate the CSS var directly, no re-render
        panelRef.current?.style.setProperty('--field-panel-label-w', labelWidthCss(detail.width))
      }
    }
    return listenAppEvent(RESIZE_EVENT, onResize)
  }, [resizeId])

  const widthFromDrag = (clientX: number) => {
    const drag = dragState.current!
    return Math.min(
      drag.maxWidth,
      Math.max(MIN_LABEL_WIDTH, drag.startWidth + clientX - drag.startX),
    )
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const panelWidth = panelRef.current?.offsetWidth ?? 0
    dragState.current = {
      startX: e.clientX,
      startWidth: labelWidth,
      maxWidth: Math.max(MIN_LABEL_WIDTH, panelWidth * MAX_LABEL_FRACTION),
    }
    setIsResizing(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.current) return
    const width = widthFromDrag(e.clientX)
    panelRef.current?.style.setProperty('--field-panel-label-w', labelWidthCss(width))
    dispatchResize({ resizeId: resizeId!, width, commit: false, source: panelRef.current })
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.current) return
    const width = widthFromDrag(e.clientX)
    dragState.current = null
    setIsResizing(false)
    setLabelWidth(width)
    safeLocalStorage.set(storageKey(resizeId!), String(width))
    dispatchResize({ resizeId: resizeId!, width, commit: true, source: panelRef.current })
  }

  const handleDoubleClick = () => {
    setLabelWidth(defaultLabelWidth)
    safeLocalStorage.remove(storageKey(resizeId!))
    dispatchResize({
      resizeId: resizeId!,
      width: defaultLabelWidth,
      commit: true,
      source: panelRef.current,
    })
  }

  const showResizer = !!resizeId && orientation !== 'vertical'

  return (
    <div
      ref={panelRef}
      data-slot="field"
      data-testid={testId}
      data-orientation={orientation}
      data-breakpoint={breakpoint}
      data-appearance={appearance}
      data-mark-slot={markSlot === 'always' ? markSlot : undefined}
      onPointerEnter={showResizer ? measurePadLeft : undefined}
      style={
        {
          '--field-panel-label-w': labelWidthCss(labelWidth),
          ...Object.fromEntries(
            (columns ?? []).map((column, index) => [
              `--field-panel-column-${index}`,
              `${column.width}px`,
            ]),
          ),
        } as React.CSSProperties
      }
      className={cn(
        fieldPanelVariants({ appearance, density, orientation, breakpoint, rowBorders }),
        className,
      )}
    >
      {columns && (
        <div
          data-slot="field-columns"
          className="-mt-0.5 flex h-[22px] items-stretch border-b text-[10px] text-muted-foreground dark:border-b-[#404754]/20"
        >
          <div className="flex w-(--field-panel-label-w) shrink-0 items-center ps-2">Name</div>
          <div className="flex min-w-0 flex-1 items-center ps-2">Value</div>
          {columns.map((column, index) => (
            <div
              key={column.name}
              title={column.tooltip}
              className="flex shrink-0 items-center justify-center gap-0.5"
              style={{ width: `var(--field-panel-column-${index})` }}
            >
              {column.name}
              {column.after}
            </div>
          ))}
        </div>
      )}
      {children}
      {showResizer && (
        <div
          aria-hidden
          className={cn(
            // Only rendered for fine pointers (mouse/trackpad) — no drag affordance on touch devices
            'group/resizer absolute inset-y-0 z-10 hidden w-2.5 -translate-x-1/2 cursor-col-resize touch-none',
            // In responsive mode the handle also requires the container to lay out horizontally
            orientation !== 'responsive'
              ? 'pointer-fine:block'
              : breakpoint === 'md'
                ? 'pointer-fine:@md:block'
                : 'pointer-fine:@sm:block',
          )}
          style={{ left: `calc(var(--field-panel-label-w) + ${padLeft})` }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
        >
          <div
            className={cn(
              // On the row's line: the last pixel of the label column.
              'ms-1 h-full w-px bg-info opacity-0 transition-opacity group-hover/resizer:opacity-100',
              isResizing && 'opacity-100 bg-info',
            )}
          />
        </div>
      )}
      <ValidationErrorBadge error={validationError} type={validationType} />
    </div>
  )
}

/** What a host adds to a row's value cell, passed down as one object by the rows built on this. */
interface FieldRowValueCell {
  /** A small button at the cell's right end (ƒ); the control keeps clear of it, chevron and arrows too. */
  action?: React.ReactNode
  /** Shown as the row's error while it has none of its own. */
  notice?: string | null
  /** On the cell: a key handler, a ref. */
  contentProps?: React.ComponentProps<'div'>
}

interface FieldPanelRowProps {
  children: React.ReactNode
  title: React.ReactNode
  /** Compact field actions beside the override control, before the input. */
  labelActions?: React.ReactNode
  description?: string
  isRequired?: boolean
  validationError?: string
  error?: string | null
  validationType?: 'error' | 'warning'
  type?: string
  /** A small picture of what the row holds, after the mark and before the name: 12 px, muted. */
  icon?: React.ReactNode
  className?: string
  /** When provided, renders a clear button on row hover (positioned on the right edge) */
  onClear?: () => void
  /**
   * Marks this row as the panel's last one for `rowBorders: 'managed'`. Only
   * needed when rows are nested (field groups), where the default direct-child
   * rule cannot see them.
   */
  isLastRow?: boolean
  /**
   * No label column: the content takes the row's whole width (the Type row's type picker, whose
   * names are long and whose section already says Type). The control names itself (`aria-label`).
   * An `override` mark sits in a narrow slot before the control instead of on the label column.
   */
  hideLabel?: boolean
  /** `warning`: the label takes the warning color, for a value that needs attention. */
  tone?: 'warning'
  /** `warning`: an empty value's placeholder takes the warning color (a required field). */
  valueTone?: 'warning'
  /**
   * Cells after the value, each behind a divider: the cells under the panel's `columns`, in their
   * order, or a row's icon buttons (`FieldIconButton`: Go to a level's plan, Edit material), one per
   * cell, 28 px wide unless the panel's `columns` say otherwise. null: an empty cell, so the columns
   * stay lined up. They stay beside the value in a stacked layout too.
   */
  trailing?: readonly React.ReactNode[]
  /** More of the value cell: see `FieldRowValueCell`. */
  valueCell?: FieldRowValueCell
  /** On the row's own element: a click on the whole row, `data-*` hooks (a list that ticks rows). */
  rowProps?: Pick<React.HTMLAttributes<HTMLDivElement>, 'onClick'> & {
    [key: `data-${string}`]: string | boolean | undefined
  }
  /**
   * A field that follows a source (its type, the default, the line) and can override it: an
   * `OverrideDot` in the slot before the name. Faint while the value follows `from`; marked
   * (`data-override`) and resetting ("Reset <label> to <from>") while `active` or `some`.
   */
  override?: {
    active: boolean
    /** A unified parameter-source picker replaces the same dot in this slot. */
    control?: React.ReactNode
    onReset: () => void
    label: string
    /**
     * Several items, only some of which override (multi-selection inspector): marked
     * `data-override="some"` with a hollow dot; the reset resets those that do.
     */
    some?: boolean
    /** What the value follows: "type" (default), "default", "line", "edge"… */
    from?: string
    /** The reset is unavailable (a locked item); the dot keeps its tooltip. */
    disabled?: boolean
    /** The dot's own tooltip and accessible name, for a source that is no default (`ValueRow`). */
    tooltip?: string
    name?: string
    /**
     * The value reads muted: inherited, not this row's own. Default: true for a dot that is neither
     * `active` nor `some`, false with a `control` (a source mark or picker tells more than a dot, so
     * its owner says), and false for a row whose unmarked value is its own (`ValueRow`).
     */
    muted?: boolean
  }
}

/**
 * A note between the rows of a field panel (a finding, a travel message, how an edit behaves):
 * muted small text inset like the row labels. Styled in one place through
 * `[data-slot="field-note"]` (field-panel.css).
 */
function FieldNote({ className, ...props }: React.ComponentProps<'p'>) {
  return <p data-slot="field-note" className={cn('muted', className)} {...props} />
}

/**
 * An action as a row of a FieldPanel: the height, divider and hover of a field row, flat and across
 * the whole row, the small icon and label starting where the names do. `disabledReason` disables it
 * and says why on hover. Above the label resizer (it has no line to drag), as a `hideLabel` row.
 * `shortcut` ("FM") is a ghost key chip after the label, outside the label's truncation so its
 * ring is not clipped.
 */
function FieldPanelActionRow({
  icon,
  shortcut,
  disabled,
  disabledReason,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'button'>, 'title'> & {
  icon?: React.ReactNode
  shortcut?: string
  disabledReason?: string
}) {
  return (
    <button
      {...props}
      type="button"
      data-slot="field-row"
      data-action-row=""
      disabled={disabled || !!disabledReason}
      title={disabledReason}
      className={cn(
        'group/field-row relative z-20 flex w-full cursor-pointer border-b text-start text-xs text-primary-600 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring disabled:cursor-default disabled:opacity-50 dark:border-b-[#404754]/20',
        className,
      )}
    >
      <span
        data-slot="field-row-action"
        className="flex min-h-7 w-full min-w-0 items-center gap-1 ps-2 pe-1 pointer-coarse:min-h-9"
      >
        <span data-slot="field-row-mark" />
        {icon && (
          <span
            data-slot="field-row-icon"
            className="inline-flex shrink-0 text-muted-foreground [&_svg]:size-3"
          >
            {icon}
          </span>
        )}
        <span className="min-w-0 truncate">{children}</span>
        {shortcut && (
          <Kbd variant="ghost" className="ms-0.5 shrink-0">
            {shortcut}
          </Kbd>
        )}
      </span>
    </button>
  )
}

/**
 * The flat strip at the bottom of a FieldPanel for the panel's ghost `xs` buttons, divided from the
 * rows; they wrap only when they do not fit. Nothing while it has no button to show.
 */
function FieldPanelFooter({ className, children, ...props }: React.ComponentProps<'div'>) {
  if (Children.toArray(children).length === 0) return null
  return (
    <div
      {...props}
      data-slot="field-panel-footer"
      className={cn(
        'flex flex-wrap items-center gap-1 border-t px-1 py-0.5 dark:border-t-[#404754]/20',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** A row's portal cell for `FieldRowTrailing`; null until mounted, undefined outside a row. */
const FieldRowTrailingContext = createContext<HTMLDivElement | null | undefined>(undefined)

/**
 * A `FieldIconButton` from a component inside a row's value (the material picker's Edit material):
 * shown in the row's own trailing cell after the value, as if passed in `trailing`. Outside a field
 * row it stays where it is, in a 28 px box.
 */
function FieldRowTrailing({ children }: { children: React.ReactNode }) {
  const cell = useContext(FieldRowTrailingContext)
  if (cell === undefined)
    return <span className="inline-flex size-7 shrink-0 *:size-full">{children}</span>
  // Each button in a 28 px box of its own, so several share the cell with a divider between.
  return cell
    ? createPortal(<span className="flex w-7 shrink-0 *:size-full">{children}</span>, cell)
    : null
}

// Only plain field markers use this boundary. Popover triggers also receive ref
// and interaction props from Radix and keep their own subscription.
const FieldOverride = withStableProps(OverrideDot)

/**
 * Labeled row inside a FieldPanel: label (with optional icon/description) + content.
 * Formerly VarEditorFieldRow.
 */
function FieldPanelRow({
  children,
  title,
  description,
  isRequired = false,
  validationError,
  error,
  validationType = 'error',
  icon,
  className,
  onClear,
  isLastRow = false,
  override,
  labelActions,
  hideLabel = false,
  tone,
  valueTone,
  trailing,
  valueCell,
  rowProps,
}: FieldPanelRowProps) {
  // The row's portal cell, once mounted: where `FieldRowTrailing` puts a button from inside the value.
  const [portalCell, setPortalCell] = useState<HTMLDivElement | null>(null)
  const some = !override?.active && !!override?.some
  const overridden = !!override?.active || some
  const muted = !!override && (override.muted ?? (!overridden && !override.control))
  const overrideMark =
    override &&
    (override.control ?? (
      <FieldOverride
        state={some ? 'some' : overridden ? 'all' : 'none'}
        label={override.label}
        from={override.from}
        disabled={override.disabled}
        tooltip={override.tooltip}
        name={override.name}
        onReset={override.onReset}
      />
    ))
  const content = (
    <div
      {...valueCell?.contentProps}
      data-slot="field-row-content"
      className={cn(
        'w-full min-w-0 min-h-7 flex-1 relative flex flex-col justify-center items-start',
        // Read-only values (`<output>`): input metrics, dimmed so they
        // read apart from the borderless editable fields.
        '[&_output]:flex [&_output]:min-h-7 [&_output]:items-center',
        '[&_output]:px-2 [&_output]:text-xs [&_output]:text-muted-foreground',
        // No label, so no gutter after it in a stacked panel: `ps-2` would double the control's padding.
        // Above the label resizer, which would otherwise take clicks on the control's middle.
        hideLabel && 'ps-0! z-20',
        valueCell?.action && 'pe-5',
      )}
    >
      <FieldRowTrailingContext.Provider value={portalCell}>
        {children}
      </FieldRowTrailingContext.Provider>
      <ErrorMessage error={error ?? valueCell?.notice} className="field-inline-error" />
      {valueCell?.action && (
        // On the control's line, not the middle of a row with an error under it.
        <div
          data-slot="field-row-value-action"
          className="absolute end-0.5 top-0 z-10 flex h-full max-h-7 items-center"
        >
          {valueCell.action}
        </div>
      )}
    </div>
  )
  const explicitCells = trailing?.length
    ? trailing.map((cell, index) => (
        <div
          // The cells are positional, one per column.
          key={index}
          data-slot="field-row-trailing"
          // The divider is drawn by `field-panel.css` in a panel, through its padding to its border.
          className="relative flex min-h-7 shrink-0 items-center justify-center self-stretch border-s dark:border-s-[#404754]/20"
          style={{ width: `var(--field-panel-column-${index}, ${FIELD_ROW_TRAILING_PX}px)` }}
        >
          {cell}
        </div>
      ))
    : null
  const trailingCells = (
    <>
      {explicitCells}
      {/* A `FieldRowTrailing` inside the value puts its button here; hidden while empty. */}
      <div
        ref={setPortalCell}
        data-slot="field-row-trailing"
        data-portal=""
        className="relative flex min-h-7 shrink-0 items-stretch justify-center self-stretch border-s dark:border-s-[#404754]/20"
      />
    </>
  )
  return (
    <div
      {...rowProps}
      data-slot="field-row"
      data-last-row={isLastRow ? '' : undefined}
      data-override={some ? 'some' : overridden ? 'true' : undefined}
      data-labelled={hideLabel ? undefined : ''}
      data-marked={override && !hideLabel ? '' : undefined}
      data-muted={muted ? '' : undefined}
      data-value-tone={valueTone}
      className={cn('group/field-row relative flex border-b dark:border-b-[#404754]/20', className)}
    >
      {!hideLabel && (
        <div
          data-slot="field-row-label"
          className={cn(
            'relative flex flex-row gap-1 ps-2 pe-1 items-center [&_svg]:size-4',
            labelActions && 'pe-6',
          )}
        >
          {/* Shown by `field-panel.css`: in this row's panel only once one of its rows has a mark. */}
          <div data-slot="field-row-mark">{overrideMark}</div>
          {icon && (
            <span
              data-slot="field-row-icon"
              className="inline-flex shrink-0 text-muted-foreground opacity-70 [&_svg]:size-3!"
            >
              {icon}
            </span>
          )}
          <div
            data-slot="field-row-title"
            className="min-w-0 truncate text-xs"
            title={typeof title === 'string' ? title : undefined}
          >
            <span
              className={tone === 'warning' ? 'text-(--severity-warning-fg)' : 'text-primary-600'}
            >
              {title}
            </span>
            {isRequired && <span className="text-red-500">*</span>}
          </div>
          {description && (
            <TooltipExplanation
              text={description}
              // At rest out of the way; a touch screen has no hover, so it keeps it.
              className="field-row-help shrink-0 opacity-0 group-hover/field-row:opacity-100 group-focus-within/field-row:opacity-100 pointer-coarse:opacity-100"
            />
          )}
          {labelActions && (
            <div className="absolute end-1 top-1/2 z-20 flex -translate-y-1/2 items-center gap-1">
              {labelActions}
            </div>
          )}
        </div>
      )}
      {hideLabel && overrideMark ? (
        // No label column to carry the override mark: a narrow slot before the control holds it,
        // so the row keeps its full width whether or not anything overrides. One horizontal
        // wrapper, so stacked panels keep the slot beside the control.
        <div className="flex w-full min-w-0 flex-1 items-stretch">
          <div
            data-slot="field-row-override-slot"
            // The mark where a labelled row's is, so the two line up in one panel.
            className="relative z-20 flex min-h-7 w-5 shrink-0 items-center ps-1"
          >
            {overrideMark}
          </div>
          {content}
          {trailingCells}
        </div>
      ) : (
        // One horizontal box, so the trailing cells stay beside the value when the panel stacks its
        // rows; the value keeps its own height, as a direct child of the row would.
        <div
          data-slot="field-row-value"
          className="flex w-full min-w-0 flex-1 items-start self-stretch"
        >
          {content}
          {trailingCells}
        </div>
      )}
      {onClear && (
        <div className="absolute -right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover/field-row:opacity-100 transition-opacity z-10">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-4 bg-primary-500/30 text-primary-100 transition-colors hover:bg-bad-100 hover:text-bad-500"
                onClick={onClear}
              >
                <X className="size-3!" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Clear content</TooltipContent>
          </Tooltip>
        </div>
      )}
      <ValidationErrorBadge error={validationError} type={validationType} />
    </div>
  )
}

export {
  FieldPanel,
  FieldPanelActionRow,
  FieldPanelFooter,
  FieldPanelRow,
  FieldRowTrailing,
  FieldNote,
}
export type { FieldPanelColumn, FieldPanelRowProps, FieldRowValueCell }
