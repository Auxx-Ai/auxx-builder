/**
 * The inspection card kit: the PDF inspector's card as shared parts, so every app inspects with the
 * same card: the frame (an `AnchoredCard` with a grip, keyboard and a steady height), the header
 * (grip, back, icon and title with an optional menu, history, copy, pin, collapse, close), the
 * place line, notices, kind chips ("All 4 · 1 column · 2 walls"), item rows that drill in, fact
 * rows with a source column, a rail ("Up the building", "Down the building") and footer actions.
 * The UI style guide's "Inspection cards" says when to use it; the logic is in
 * `inspect-card-model.ts`.
 *
 * CONTRACT (coordinator): component names and props are fixed; props may only be added.
 */
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  History,
  MoreHorizontal,
  Pin,
  PinOff,
  TriangleAlert,
  X,
} from 'lucide-react'
import { ownerWindow } from '../../app-windows/owner'
import { actionIcon, type ColourIconId } from '../colour-icons/action-icon'
import { DisabledReasonIcon } from '../disabled-reason-icon'
import { FieldPanel, FieldPanelRow } from '../field-panel'
import { cn } from '../lib/utils'
import {
  AnchoredCard,
  AnchoredCardFooter,
  AnchoredCardGrip,
  AnchoredCardHeader,
  anchoredPopoverClassName,
} from './anchored-card'
import { Badge } from './badge'
import { Button } from './button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu'
import { IconButton } from './icon-button'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './popover'
import { PressedButtons } from './pressed-buttons'
import { RailRow } from './rail-row'
import { ScrollArea } from './scroll-area'
import { Section } from './section'
import { RowHoverActions, TreeRow } from './tree-row'
import {
  cardKeyDown,
  INSPECT_CARD_MAX_HEIGHT,
  INSPECT_CARD_WIDTH,
  InspectCardGripContext,
  steadyFloor,
  steadyMinHeight,
} from './inspect-card-model'

export {
  cardKeyDown,
  INSPECT_CARD_MAX_HEIGHT,
  INSPECT_CARD_WIDTH,
  InspectCardGripContext,
  inspectChipLabel,
  inspectCountLabel,
} from './inspect-card-model'

/** Moves the card; arrow keys move it too, Shift for a longer step. None outside a host's grip. */
export function InspectCardGrip({ label = 'Move inspection card' }: { label?: string }) {
  const grip = useContext(InspectCardGripContext)
  if (!grip) return null
  return <AnchoredCardGrip label={label} data-inspect-card-grip="" {...grip} />
}

export interface InspectCardProps extends Omit<ComponentProps<'div'>, 'title'> {
  /** Accessible name of the card (role dialog). */
  label: string
  /** Default `INSPECT_CARD_WIDTH` (320 px). */
  width?: number
  /** Default `INSPECT_CARD_MAX_HEIGHT` (70% of the window, at most 560 px). */
  maxHeight?: number | string
  /** The card does not shrink while it shows the same thing (this key); none: it follows content. */
  steadyKey?: string
  /** Escape closes; arrow keys and Tab stay inside. */
  onClose(): void
}

/** The frame: an anchored card, keyboard handling, pointer and wheel events kept off the canvas. */
export function InspectCard({
  label,
  width = INSPECT_CARD_WIDTH,
  maxHeight = INSPECT_CARD_MAX_HEIGHT,
  steadyKey,
  onClose,
  className,
  style,
  children,
  ref,
  onKeyDown,
  onClick,
  onWheel,
  ...props
}: InspectCardProps) {
  const root = useRef<HTMLDivElement | null>(null)
  useSteadyHeight(root, steadyKey, maxHeight)
  return (
    <AnchoredCard
      {...props}
      ref={(node) => {
        root.current = node
        if (typeof ref === 'function') return ref(node)
        if (ref) ref.current = node
      }}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={{ maxHeight, width, ...style }}
      className={cn('pointer-events-auto max-w-full', className)}
      onKeyDown={(event) => {
        cardKeyDown(event, root.current, onClose)
        onKeyDown?.(event)
      }}
      // Pointer-down must reach document listeners so a menu can dismiss on clicks elsewhere in
      // this card. Canvas picking listens on the canvas itself.
      onClick={(event) => {
        event.stopPropagation()
        onClick?.(event)
      }}
      onWheel={(event) => {
        event.stopPropagation()
        onWheel?.(event)
      }}
    >
      {children}
    </AnchoredCard>
  )
}

/**
 * The card does not shrink while it shows one thing (`key`): a closing form or a reread leaves the
 * footer where the pointer is. Growing is allowed, and the card's limit still holds.
 */
function useSteadyHeight(
  root: RefObject<HTMLElement | null>,
  key: string | undefined,
  maxHeight: number | string,
) {
  const floor = useRef(0)
  const limit = useRef(maxHeight)
  limit.current = maxHeight
  const on = key !== undefined
  useLayoutEffect(() => {
    floor.current = 0
    if (root.current) root.current.style.minHeight = ''
  }, [root, key])
  useLayoutEffect(() => {
    const element = root.current
    if (!element || !on) return
    const { ResizeObserver: Observer } = ownerWindow(element)
    if (!Observer) return
    const observer = new Observer(() => {
      const next = steadyFloor(floor.current, element.offsetHeight)
      if (next === null) return
      floor.current = next
      element.style.minHeight = steadyMinHeight(next, limit.current)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [root, on])
}

/** A moment of `true` after `flash()`, for a confirmation that takes no room. */
export function useInspectFlash(ms = 1200) {
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const flash = () => {
    if (timer.current) clearTimeout(timer.current)
    setOn(true)
    timer.current = setTimeout(() => setOn(false), ms)
  }
  return [on, flash] as const
}

/** Copy, turning to a tick for a moment. Without `onCopy` the text goes to the clipboard. */
export function InspectCopyButton(props: {
  label: string
  text(): string
  onCopy?(text: string): void
}) {
  const [copied, flash] = useInspectFlash()
  return (
    <IconButton
      size="icon-2xs"
      label={props.label}
      data-inspect-done={copied ? '' : undefined}
      onClick={(event) => {
        const text = props.text()
        if (props.onCopy) props.onCopy(text)
        else void ownerWindow(event.currentTarget).navigator.clipboard?.writeText(text)
        flash()
      }}
    >
      {copied ? <Check /> : <Copy />}
    </IconButton>
  )
}

export interface InspectCardHeaderProps {
  title: ReactNode
  icon?: ReactNode
  /** Items of a menu opened from the title ("Not the right item?"); none: a plain title. */
  titleMenu?: ReactNode
  /** The title menu button's accessible name; default "<title>, change item" for a text title. */
  titleMenuLabel?: string
  /** Shown when the card shows one item of a list. */
  onBack?(): void
  backLabel?: string
  /** Recent inspections, oldest first; the menu lists them newest first. */
  history?: {
    entries: readonly { id: string; label: string }[]
    currentId?: string
    onSelect(id: string): void
    label?: string
  }
  /** Extra header buttons before copy, pin and close. */
  actions?: ReactNode
  copy?: { label: string; text(): string; onCopy?(text: string): void }
  pin?: { pinned: boolean; onToggle(): void; label?: string }
  collapse?: { collapsed: boolean; onToggle(): void }
  onClose(): void
  closeLabel?: string
}

const TITLE_CLASS = 'min-w-0 flex-1 truncate px-1 text-[13px] font-semibold'

export function InspectCardHeader(props: InspectCardHeaderProps) {
  const { history } = props
  const historyLabel = history?.label ?? 'Recent inspections'
  return (
    <AnchoredCardHeader className="h-7.5 gap-0.5 pr-1 pl-1">
      <InspectCardGrip />
      {props.onBack && (
        <IconButton
          size="icon-2xs"
          label={props.backLabel ?? 'Back to the list'}
          onClick={props.onBack}
        >
          <ArrowLeft />
        </IconButton>
      )}
      {props.titleMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              aria-label={
                props.titleMenuLabel ??
                (typeof props.title === 'string' ? `${props.title}, change item` : undefined)
              }
              className="min-w-0 flex-1 justify-start gap-1.5 rounded-sm px-1 text-[13px] font-semibold"
            >
              {props.icon}
              <span className="truncate">{props.title}</span>
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            {props.titleMenu}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : props.icon ? (
        <strong className={cn(TITLE_CLASS, 'flex items-center gap-1.5')}>
          {props.icon}
          <span className="truncate">{props.title}</span>
        </strong>
      ) : (
        <strong className={TITLE_CLASS}>{props.title}</strong>
      )}
      {!!history?.entries.length && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton size="icon-2xs" label={historyLabel}>
              <History />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{historyLabel}</DropdownMenuLabel>
            {[...history.entries].reverse().map((entry) => (
              <DropdownMenuItem
                key={entry.id}
                disabled={entry.id === history.currentId}
                onSelect={() => history.onSelect(entry.id)}
              >
                {entry.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {props.actions}
      {props.copy && <InspectCopyButton {...props.copy} />}
      {props.pin && (
        <IconButton
          size="icon-2xs"
          label={props.pin.label ?? (props.pin.pinned ? 'Unpin' : 'Pin')}
          aria-pressed={props.pin.pinned}
          onClick={props.pin.onToggle}
        >
          {props.pin.pinned ? <PinOff /> : <Pin />}
        </IconButton>
      )}
      {props.collapse && (
        <IconButton
          size="icon-2xs"
          label={props.collapse.collapsed ? 'Expand' : 'Collapse'}
          aria-expanded={!props.collapse.collapsed}
          onClick={props.collapse.onToggle}
        >
          {props.collapse.collapsed ? <ChevronDown /> : <ChevronUp />}
        </IconButton>
      )}
      <IconButton size="icon-2xs" label={props.closeLabel ?? 'Close'} onClick={props.onClose}>
        <X />
      </IconButton>
    </AnchoredCardHeader>
  )
}

const PLACE_CLASS = 'flex w-full shrink-0 items-center gap-1 px-2.5 pb-1.5 text-[11px]'

/**
 * The muted line under the header (sheet · level · grid · scale), shortest first. With `menu` it
 * opens a popover of how it is read (`menu` is the popover's content; `InspectPopoverHeader` first).
 */
export function InspectPlaceLine(props: {
  children: ReactNode
  menu?: ReactNode
  /** The trigger's accessible name; default "<line>, how this is read" for a text line. */
  label?: string
  /** The popover's accessible name. */
  menuLabel?: string
  menuClassName?: string
  /** Radix focuses the first control (often Close, with its tooltip); a field may take it instead. */
  onMenuOpenAutoFocus?(event: Event): void
}) {
  if (!props.menu)
    return (
      <div className={cn(PLACE_CLASS, 'text-muted-foreground')}>
        <span className="min-w-0 flex-1 truncate">{props.children}</span>
      </div>
    )
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={
            props.label ??
            (typeof props.children === 'string' ? `${props.children}, how this is read` : undefined)
          }
          className={cn(
            PLACE_CLASS,
            'text-left text-muted-foreground hover:text-foreground focus-visible:text-foreground focus-visible:outline-none',
          )}
        >
          <span className="min-w-0 flex-1 truncate">{props.children}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={props.menuLabel ?? 'How this is read'}
        className={cn(anchoredPopoverClassName, props.menuClassName ?? 'w-64')}
        onOpenAutoFocus={props.onMenuOpenAutoFocus}
      >
        {props.menu}
      </PopoverContent>
    </Popover>
  )
}

/** The header of a popover opened from the card: its title and Close. */
export function InspectPopoverHeader(props: { title: ReactNode; closeLabel?: string }) {
  return (
    <AnchoredCardHeader className="h-7.5 pr-1 pl-2.5">
      <strong className="min-w-0 flex-1 truncate text-[13px] font-semibold">{props.title}</strong>
      <PopoverClose asChild>
        <IconButton size="icon-2xs" label={props.closeLabel ?? 'Close'}>
          <X />
        </IconButton>
      </PopoverClose>
    </AnchoredCardHeader>
  )
}

/** A reread in the background: a line over the card's edge that takes no room of its own. */
export function InspectUpdatingBar({
  on,
  label = 'Updating inspection…',
}: {
  on: boolean
  label?: string
}) {
  return (
    <div className="relative h-0" role="status">
      {on && (
        <>
          <span className="sr-only">{label}</span>
          <span
            data-inspect-updating=""
            className="absolute inset-x-0 top-0 h-px animate-pulse bg-info"
          />
        </>
      )}
    </div>
  )
}

/** The scrolling body; notices (`Notice`) go first, inside `InspectNotices`. */
export function InspectCardBody({ children }: { children: ReactNode }) {
  return (
    <ScrollArea
      className="flex min-h-0 flex-1 flex-col"
      viewportClassName="min-h-0 flex-1"
      scrollbarClassName="w-1 mr-0.5 my-1"
      noFade
    >
      {children}
    </ScrollArea>
  )
}

export function InspectNotices({ children }: { children: ReactNode }) {
  return <div className="border-t [&>[data-slot=notice]]:border-t-0">{children}</div>
}

/** The class of a link-styled action inside a card's `Notice`. */
export const INSPECT_NOTICE_LINK_CLASS = 'h-auto shrink-0 p-0 text-xs underline'

/** A notice's inline action ("Analyze this sheet", "Remove"). */
export function InspectNoticeAction(props: { label: string; onClick(): void }) {
  return (
    <Button variant="link" size="xs" className={INSPECT_NOTICE_LINK_CLASS} onClick={props.onClick}>
      {props.label}
    </Button>
  )
}

/** Kind chips over a list: "All 4", "1 column", "2 walls · 238′-10″" (`inspectChipLabel`). */
export function InspectChips<T extends string>(props: {
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onValueChange(value: T): void
}) {
  return (
    <PressedButtons
      label={props.label}
      options={props.options}
      value={props.value}
      onValueChange={props.onValueChange}
      className="shrink flex-wrap p-1.5 text-[11px]"
    />
  )
}

/** The list of `InspectItemRow`s. */
export function InspectItems({ children }: { children: ReactNode }) {
  return <div className="px-1 pb-1">{children}</div>
}

export interface InspectItemRowProps {
  icon?: ReactNode
  title: ReactNode
  /** Attention count, as a warning badge. */
  warnings?: number
  /** Short value at the row's end ("18″ × 18″", "12″"). */
  meta?: ReactNode
  onOpen(): void
  /** Hover or focus: show it in the work. */
  onPreview?(active: boolean): void
  /** A check before the icon picks the row (to compare two items, say). */
  selection?: { label: string; selected: boolean; selecting: boolean; onToggle(): void }
}

/** One item of the list (a compact `TreeRow`); a click drills into it. */
export function InspectItemRow(props: InspectItemRowProps) {
  const { selection } = props
  return (
    <TreeRow
      compact
      selectable={!!selection}
      selectionLabel={selection?.label}
      selected={selection?.selected}
      selecting={selection?.selecting}
      onSelectChange={selection && (() => selection.onToggle())}
      icon={props.icon}
      title={props.title}
      secondary={
        (!!props.warnings || props.meta != null) && (
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            {!!props.warnings && (
              <Badge tone="warning">
                <TriangleAlert aria-hidden />
                {props.warnings}
              </Badge>
            )}
            {props.meta != null && <span className="tabular-nums">{props.meta}</span>}
          </span>
        )
      }
      trailing={<ChevronRight aria-hidden className="size-3 text-muted-foreground" />}
      onRowClick={props.onOpen}
      onPreviewChange={props.onPreview}
    />
  )
}

/** A list of `InspectFact` rows (label column, value, source), read-only and compact. */
export function InspectFacts({ children }: { children: ReactNode }) {
  return (
    <FieldPanel
      appearance="plain"
      density="compact"
      orientation="horizontal"
      defaultLabelWidth={84}
      className="py-1 pr-1 [&_[data-slot=field-row-title]]:whitespace-normal [&_[data-slot=field-row-title]]:[overflow-wrap:anywhere]"
    >
      {children}
    </FieldPanel>
  )
}

/** A fact's row with one or more `InspectFactValue`s (a value per reading that disagrees). */
export function InspectFactRow(props: { label: ReactNode; tone?: 'warning'; children: ReactNode }) {
  return (
    <FieldPanelRow
      title={props.label}
      {...(props.tone ? { tone: props.tone } : {})}
      className="[&_[data-slot=field-row-content]]:ps-0"
    >
      {props.children}
    </FieldPanelRow>
  )
}

export interface InspectFactValueProps {
  value: ReactNode
  /** Where it was read ("Drawn", "Schedule", "Level 7 floor"). */
  source?: ReactNode
  /** Bold: the first fact, or one that conflicts. */
  emphasis?: boolean
  /** Inferred rather than read: a dotted underline. */
  inferred?: boolean
  /** The button's accessible name ("Size: 18″ × 18″, open source …"). */
  label?: string
  onOpen?(): void
  /** Hover or focus: show where it was read. */
  onPreview?(active: boolean): void
  /** Hover actions at the row's end (copy, correct). */
  actions?: ReactNode
  /** `data-*` attributes on the value's button. */
  data?: Readonly<Record<`data-${string}`, string | undefined>>
}

/** A value and its source: hover shows where it was read, a click opens it. */
export function InspectFactValue(props: InspectFactValueProps) {
  return (
    <div
      className="group/tree-row relative flex min-h-6 w-full items-center rounded-sm hover:bg-accent [--tree-row-fill:var(--accent)]"
      onMouseEnter={() => props.onPreview?.(true)}
      onMouseLeave={() => props.onPreview?.(false)}
    >
      <button
        type="button"
        {...props.data}
        aria-label={props.label}
        className="flex min-w-0 flex-1 items-baseline gap-1.5 rounded-sm px-1 py-0.5 text-left outline-none focus-visible:bg-accent"
        onFocus={() => props.onPreview?.(true)}
        onClick={props.onOpen}
      >
        <span
          className={cn(
            'min-w-0 flex-1 tabular-nums',
            props.emphasis && 'font-semibold',
            props.inferred &&
              'underline decoration-muted-foreground decoration-dotted underline-offset-3',
          )}
        >
          {props.value}
        </span>
        {props.source && (
          <span className="shrink-0 text-[10px] text-muted-foreground">{props.source}</span>
        )}
      </button>
      {props.actions && <RowHoverActions>{props.actions}</RowHoverActions>}
    </div>
  )
}

export interface InspectFactProps {
  label: ReactNode
  value: ReactNode
  /** Where it was read ("Drawn", "Schedule", "Level 7 floor"). */
  source?: ReactNode
  tone?: 'warning'
  /** The first or a conflicting fact reads bold. */
  emphasis?: boolean
  /** Inferred rather than read: a dotted underline. */
  inferred?: boolean
  onOpen?(): void
  onPreview?(active: boolean): void
  /** Hover actions at the row's end (copy, correct). */
  actions?: ReactNode
}

/** A fact with one value; for several, `InspectFactRow` with `InspectFactValue`s. */
export function InspectFact({ label, tone, ...value }: InspectFactProps) {
  return (
    <InspectFactRow label={label} tone={tone}>
      <InspectFactValue {...value} />
    </InspectFactRow>
  )
}

export interface InspectRailRow {
  id: string
  /** The step ("LEVEL 7", "FDN → LEVEL 3"). */
  lead: ReactNode
  value: ReactNode
  detail?: ReactNode
  /** A warning line under the value. */
  note?: ReactNode
  /** At the end: the sheet or element it opens. */
  end?: ReactNode
  current?: boolean
  onOpen?(): void
  onPreview?(active: boolean): void
}

/** A collapsible vertical sequence: "Up the building", "Down the building". */
export function InspectRail(props: {
  title: string
  /** Remembers open or closed per card kind. */
  stateId: string
  summary?: ReactNode
  warned?: boolean
  /** The warning mark's accessible name. */
  warnedLabel?: string
  rows: readonly InspectRailRow[]
}) {
  return (
    <Section
      variant="inline"
      stateId={props.stateId}
      title={props.title}
      secondary={
        (props.warned || props.summary != null) && (
          <>
            {props.warned && (
              <TriangleAlert
                aria-label={props.warnedLabel ?? 'Some steps disagree'}
                className="size-3 shrink-0 text-(--severity-warning-fg)"
              />
            )}
            {props.summary}
          </>
        )
      }
    >
      <div className="px-1.5 pb-1.5">
        {props.rows.map((row) => (
          <RailRow
            key={row.id}
            lead={row.lead}
            value={
              <>
                {row.value}
                {row.detail && (
                  <span className="font-normal text-muted-foreground"> {row.detail}</span>
                )}
              </>
            }
            note={row.note}
            end={row.end}
            current={row.current}
            disabled={!row.onOpen}
            onMouseEnter={() => row.onPreview?.(true)}
            onMouseLeave={() => row.onPreview?.(false)}
            onFocus={() => row.onPreview?.(true)}
            onClick={() => row.onOpen?.()}
          />
        ))}
      </div>
    </Section>
  )
}

export interface InspectCardAction {
  id: string
  label: string
  icon?: ReactNode
  /** A colour icon in place of `icon`: 14 px in the footer, 16 px in the menu. */
  colourIcon?: ColourIconId
  /** Tooltip text; default the label. */
  tooltip?: string
  /**
   * Returns (or resolves to) `true` when done: the button turns to a tick for a moment. A press
   * while one runs is ignored, so a second click writes nothing twice. Other results are ignored.
   */
  onClick(): unknown
  /** Disabled, with this reason in its tooltip (or the menu entry's reason mark). */
  disabledReason?: string
  /** Disabled whatever the reason says (a menu entry with no reason). */
  disabled?: boolean
  /** In the "…" menu: a separator before this entry. */
  separated?: boolean
}

function actionGlyph(action: InspectCardAction, size: number) {
  return action.colourIcon ? actionIcon(action.colourIcon, size) : action.icon
}

/** A footer action, turning to a tick when its `onClick` says it was done. */
function InspectFooterAction({ action }: { action: InspectCardAction }) {
  const [done, flash] = useInspectFlash()
  const running = useRef(false)
  return (
    <IconButton
      variant="ghost"
      size="xs"
      label={action.label}
      tooltip={action.tooltip ?? action.label}
      disabledReason={action.disabledReason}
      disabled={action.disabled}
      data-inspect-done={done ? '' : undefined}
      className="shrink-0"
      wrap
      onClick={async () => {
        if (running.current) return
        running.current = true
        try {
          if ((await action.onClick()) === true) flash()
        } finally {
          running.current = false
        }
      }}
    >
      {done ? <Check /> : actionGlyph(action, 14)}
      {action.label}
    </IconButton>
  )
}

/** Footer actions with icon and text shown in the footer; past this many they go to the menu. */
export const INSPECT_FOOTER_MAX_ACTIONS = 3

/** Footer actions (at most three, with icon and text); the rest and `more` go in a "…" menu at the end. */
export function InspectCardFooter(props: {
  actions: readonly InspectCardAction[]
  more?: readonly InspectCardAction[]
  moreLabel?: string
}) {
  // Past three, actions go to the menu: a fourth one does not fit the card's width.
  const shown = props.actions.slice(0, INSPECT_FOOTER_MAX_ACTIONS)
  const more = [...props.actions.slice(INSPECT_FOOTER_MAX_ACTIONS), ...(props.more ?? [])]
  return (
    <AnchoredCardFooter className="min-w-0">
      {shown.map((action) => (
        <InspectFooterAction key={action.id} action={action} />
      ))}
      {!!more.length && (
        <>
          <span className="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="icon-2xs" label={props.moreLabel ?? 'More actions'}>
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {more.map((action) => [
                action.separated && <DropdownMenuSeparator key={`${action.id}:separator`} />,
                <DropdownMenuItem
                  key={action.id}
                  disabled={action.disabled ?? !!action.disabledReason}
                  onSelect={() => void action.onClick()}
                >
                  {actionGlyph(action, 16)}
                  {action.label}
                  <DisabledReasonIcon className="ml-auto" reason={action.disabledReason} />
                </DropdownMenuItem>,
              ])}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </AnchoredCardFooter>
  )
}
