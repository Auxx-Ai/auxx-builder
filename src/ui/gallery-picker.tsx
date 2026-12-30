/**
 * The gallery picker: a short, fixed choice list drawn as a grid of picture tiles with a caption,
 * for the Builder, the PDF app and the Estimator. Only where the list is few (GP2, about 8 tiles,
 * GP8): no search field, no scrolling. The description under the tiles is optional and off by
 * default (GP3): a place opts in with `details`.
 *
 * The grid keeps its own roving focus in two dimensions (GP7): the active item has `tabIndex` 0
 * and the focus, the rest -1, so a popover's focus trap and a menu's content both land on it. In a
 * Radix menu the grid stops the moving keys' propagation, so the menu does not also move.
 *
 * CONTRACT: the exported names and props below are the delivery's contract; `GP-1` implements them.
 * Dependent packages code against these signatures only.
 */
import { ownerWindow } from '../app-windows/owner'
import { Check, ChevronDown } from 'lucide-react'
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from './components/button'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from './components/tooltip'
import { cn } from './lib/utils'
import { RECORD_PICKER_LOOK_CLASS, type RecordPickerLook } from './record-picker'

/** One tile. */
export interface GalleryOption<V extends string = string> {
  value: V
  /** The caption (GP10); long titles truncate with the full title in the tile's tooltip. */
  title: string
  /** An optional muted second line ("Wall tops"). */
  secondary?: string
  /**
   * The tile's picture (GP9): a hand-drawn SVG from `galleryPicture(key)`, or any node a place
   * draws from data. Decorative (`aria-hidden`); the caption names the choice. Absent: the tile
   * shows the caption only.
   */
  picture?: ReactNode
  /**
   * A small mark drawn before the caption in the trigger (a view discipline's lettered mark),
   * so the closed field shows it too. Decorative; the caption names the choice.
   */
  icon?: ReactNode
  disabled?: boolean
  /** Further attributes of the tile (`data-*`), for what finds it by them. */
  itemProps?: Readonly<Record<string, string | undefined>>
}

/**
 * A choice under the grid that has no picture (GP6: Detail level's Auto): an ordinary row, checked
 * when it is the value.
 */
export interface GalleryRow<V extends string = string> {
  value: V
  title: string
  disabled?: boolean
  itemProps?: Readonly<Record<string, string | undefined>>
}

/** What a description is drawn for (GP3): the highlighted value and the current choice. */
export interface GalleryDetailsRequest<V extends string = string> {
  value: V
  /** Null: the selection's values differ (Varies). */
  current: V | null
}

export interface GalleryPickerProps<V extends string = string> {
  options: readonly GalleryOption<V>[]
  /** Rows under the grid (GP6). */
  rows?: readonly GalleryRow<V>[]
  /** The current choice; null when the selection's values differ (Varies). */
  value: V | null
  onValueChange(value: V): void
  /** The trigger's accessible name. */
  'aria-label': string
  /** The trigger's text when no option or row has `value` (Varies, a missing value). */
  placeholder?: string
  /** Tiles per row; default 3. */
  columns?: number
  /**
   * A tile's width in the popover, in rem; default `GALLERY_TILE_REM` (7.5). Wider where the
   * captions are longer (8).
   */
  tileWidthRem?: number
  /**
   * Keeps the description area (`details`) one height whichever tile is highlighted (WLG9): room
   * for the title and this many lines of text, longer text cut at that many lines. Absent: the
   * area takes its content's height (today's behavior).
   */
  fixedDetailsLines?: number
  /**
   * Optional slot rendered between the tile grid and the details block with a top border.
   * Interacting inside it does not close the popover or trigger tile choice.
   */
  betweenGridAndDetails?: ReactNode
  /**
   * The description under the grid (GP3), only where a place opts in: drawn for the highlighted
   * tile, or the current choice when none is highlighted.
   */
  details?: (request: GalleryDetailsRequest<V>) => ReactNode
  /** The trigger's look, as `RecordPicker`'s (`field`, `cell`, `bar`). */
  look?: RecordPickerLook
  /** A trigger of the caller's own, in place of the look's button. */
  trigger?: ReactElement
  disabled?: boolean
  invalid?: boolean
  id?: string
  className?: string
  side?: 'top' | 'bottom'
  /** Also report a choice equal to `value` (an inherited value made the field's own). */
  reportUnchanged?: boolean
  /**
   * A choice leaves the focus off the trigger (a tool bar's field: the canvas keys, Enter
   * included, work next), as `RecordPicker`'s option; Escape still gives it back.
   */
  leaveFocusOnChoose?: boolean
}

/** A tile's width in the popover, in rem: the popover is about `columns` of these wide. */
export const GALLERY_TILE_REM = 7.5

/** The popover's width in rem: `columns` tiles of `tileWidthRem` (WLG8). */
export function galleryPopoverWidthRem(
  columns: number,
  tileWidthRem: number = GALLERY_TILE_REM,
): number {
  return Math.max(1, Math.floor(columns)) * tileWidthRem
}

/**
 * The grid's columns: each at least a tile's minimum width (the tile's width less the popover's
 * padding and gaps, 1 rem), sharing the rest.
 */
export function galleryGridColumns(
  columns: number,
  tileWidthRem: number = GALLERY_TILE_REM,
): string {
  return `repeat(${columns}, minmax(${tileWidthRem - 1}rem, 1fr))`
}

/**
 * The fixed-height description area's height in rem (WLG9), border-box: its padding (`p-3`), the
 * `GalleryDetails` title (`text-sm`), the gap under it (`gap-2`) and `lines` lines of its text
 * (`text-xs`, `leading-snug`). The area's top border is added to it in the style.
 */
export function galleryFixedDetailsHeightRem(lines: number): number {
  const padding = 1.5
  const title = 1.25
  const gap = 0.5
  const line = 0.75 * 1.375
  return padding + title + gap + Math.max(1, Math.floor(lines)) * line
}

/** The custom property the fixed-height area clamps `GalleryDetails`' text by (WLG9). */
const DETAILS_LINES_VAR = '--gallery-details-lines'

/**
 * The description area's style (WLG9): with `fixedDetailsLines`, one height whatever is drawn in
 * it and the line count its text is clamped at; absent, none (the content's height).
 */
export function galleryDetailsStyle(fixedDetailsLines?: number): CSSProperties | undefined {
  if (fixedDetailsLines === undefined) return undefined
  return {
    height: `calc(${galleryFixedDetailsHeightRem(fixedDetailsLines)}rem + 1px)`,
    [DETAILS_LINES_VAR]: String(Math.max(1, Math.floor(fixedDetailsLines))),
  } as CSSProperties
}

/** The fixed-height area's classes: what overflows is cut, `GalleryDetails`' text clamped. */
const FIXED_DETAILS_CLASS =
  'overflow-hidden [&_[data-gallery-details-text]]:line-clamp-(--gallery-details-lines)'

/** Whether a choice of `next` is reported (`reportUnchanged`: also the same value). */
export function galleryReportsChoice<V extends string>(
  next: V,
  value: V | null,
  reportUnchanged = false,
): boolean {
  return next !== value || reportUnchanged
}

/**
 * What the description is drawn for (GP3): the highlighted value, or the current choice when
 * none is highlighted; null (no description) when neither is known.
 */
export function galleryDetailsRequest<V extends string>(
  highlighted: V | null,
  current: V | null,
): GalleryDetailsRequest<V> | null {
  const value = highlighted ?? current
  return value === null ? null : { value, current }
}

/** The popover form: a trigger and a grid in a popover (fields, Inspector rows, bar selects). */
export function GalleryPicker<V extends string>({
  options,
  rows,
  value,
  onValueChange,
  'aria-label': label,
  placeholder = 'Choose…',
  columns = 3,
  tileWidthRem = GALLERY_TILE_REM,
  fixedDetailsLines,
  betweenGridAndDetails,
  details,
  look = 'field',
  trigger,
  disabled,
  invalid,
  id,
  className,
  side,
  reportUnchanged = false,
  leaveFocusOnChoose = false,
}: GalleryPickerProps<V>): ReactElement | null {
  const [open, setOpen] = useState(false)
  const [instantClose, setInstantClose] = useState(false)
  const chosen = useRef(false)
  const [highlighted, setHighlighted] = useState<V | null>(null)
  const current = useMemo(
    () =>
      options.find((option) => option.value === value) ?? rows?.find((row) => row.value === value),
    [options, rows, value],
  )
  const choose = (next: V) => {
    chosen.current = true
    setInstantClose(true)
    setOpen(false)
    if (galleryReportsChoice(next, value, reportUnchanged)) onValueChange(next)
  }
  const request = details ? galleryDetailsRequest(highlighted, value) : null
  const description = request && details ? details(request) : null
  const hasDescription = description != null && description !== false
  // A fixed-height area is drawn even when empty (Varies, nothing highlighted), so the popover
  // keeps its height as the pointer moves on.
  const fixed = details !== undefined && fixedDetailsLines !== undefined
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setInstantClose(false)
        setOpen(next)
        if (!next) setHighlighted(null)
      }}
    >
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-label={label}
            aria-invalid={invalid || undefined}
            variant="transparent"
            size="sm"
            id={id}
            disabled={disabled}
            data-gallery-picker=""
            className={cn(
              'justify-start gap-2 text-xs font-normal',
              RECORD_PICKER_LOOK_CLASS[look],
              className,
            )}
          >
            {options.find((option) => option.value === value)?.icon}
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-left',
                !current && 'text-muted-foreground',
              )}
            >
              {current ? current.title : placeholder}
            </span>
            <ChevronDown className="size-3.5 shrink-0 opacity-50" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side={side}
        instantClose={instantClose}
        className="max-w-[calc(100vw-1rem)] overflow-y-auto p-0"
        style={{ width: `${galleryPopoverWidthRem(columns, tileWidthRem)}rem` }}
        data-gallery-popover=""
        onCloseAutoFocus={(event) => {
          if (chosen.current && leaveFocusOnChoose) event.preventDefault()
          chosen.current = false
        }}
      >
        <GalleryGrid<V>
          options={options}
          rows={rows}
          value={value}
          columns={columns}
          tileWidthRem={tileWidthRem}
          onChoose={choose}
          onActiveChange={setHighlighted}
          aria-label={label}
        />
        {betweenGridAndDetails != null && betweenGridAndDetails !== false && (
          <div
            className="border-t px-3"
            data-gallery-between=""
            onKeyDown={(event) => {
              if (event.key === 'Escape') event.stopPropagation()
            }}
          >
            {betweenGridAndDetails}
          </div>
        )}
        {(hasDescription || fixed) && (
          <div
            className={cn('border-t bg-muted/20 p-3', fixed && FIXED_DETAILS_CLASS)}
            style={fixed ? galleryDetailsStyle(fixedDetailsLines) : undefined}
            aria-live="polite"
            data-gallery-details=""
            data-gallery-details-fixed={fixed ? '' : undefined}
          >
            {hasDescription ? description : null}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

export interface GalleryGridProps<V extends string = string> {
  options: readonly GalleryOption<V>[]
  rows?: readonly GalleryRow<V>[]
  value: V | null
  columns?: number
  /** A tile's width in rem, for the columns' minimum (WLG8); default `GALLERY_TILE_REM`. */
  tileWidthRem?: number
  onChoose(value: V): void
  /** The highlighted value as focus moves (for `details`); null when none. */
  onActiveChange?(value: V | null): void
  /**
   * `listbox` in a popover; `menu` inside a `DropdownMenuContent` (the ribbon's split buttons and
   * the view bar's menus, GP6), whose tiles are `menuitemradio`s.
   */
  role?: 'listbox' | 'menu'
  /** The grid's accessible name. */
  'aria-label'?: string
  /**
   * Whether the current choice takes the focus on mount (default true). False for a second grid
   * in one popover (the rebar Placement field's plane row), so the first keeps it.
   */
  autoFocus?: boolean
}

const GALLERY_KEYS: ReadonlySet<string> = new Set<GalleryKey>([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
])

/** The index a choice starts on: the current value's item, or the first enabled one. */
export function galleryInitialIndex(
  values: readonly string[],
  disabled: readonly boolean[],
  value: string | null,
): number {
  const chosen = value === null ? -1 : values.indexOf(value)
  if (chosen >= 0 && !disabled[chosen]) return chosen
  const first = disabled.findIndex((off) => !off)
  return first >= 0 ? first : 0
}

/**
 * `galleryNextIndex` skipping disabled items: the arrows keep going the same way past them, Home
 * and End reach the first and last enabled item; the same index when no enabled item is that way.
 */
export function galleryNextEnabledIndex(
  index: number,
  key: GalleryKey,
  disabled: readonly boolean[],
  columns: number,
  tiles?: number,
): number {
  const count = disabled.length
  if (key === 'Home' || key === 'End') {
    const forward = key === 'Home'
    for (let at = forward ? 0 : count - 1; at >= 0 && at < count; at += forward ? 1 : -1)
      if (!disabled[at]) return at
    return index
  }
  let at = index
  for (;;) {
    const next = galleryNextIndex(at, key, count, columns, tiles)
    if (next === at) return index
    if (!disabled[next]) return next
    at = next
  }
}

/**
 * The grid alone, with its own roving focus in two dimensions (GP7): Left/Right within a row,
 * Up/Down between rows, Home/End, Enter or Space chooses; the current choice is focused on mount.
 * `GalleryPicker` draws it in its popover; menus draw it in their content.
 */
export function GalleryGrid<V extends string>({
  options,
  rows = [],
  value,
  columns = 3,
  tileWidthRem = GALLERY_TILE_REM,
  onChoose,
  onActiveChange,
  role = 'listbox',
  'aria-label': label,
  autoFocus = true,
}: GalleryGridProps<V>): ReactElement | null {
  const cols = Math.max(1, Math.floor(columns))
  const tiles = options.length
  const values = useMemo(
    () => [...options.map((option) => option.value), ...rows.map((row) => row.value)],
    [options, rows],
  )
  const disabled = useMemo(
    () => [...options.map((option) => !!option.disabled), ...rows.map((row) => !!row.disabled)],
    [options, rows],
  )
  const [active, setActive] = useState(() => galleryInitialIndex(values, disabled, value))
  const activeIndex = Math.min(active, Math.max(values.length - 1, 0))
  const items = useRef<(HTMLDivElement | null)[]>([])
  const grid = useRef<HTMLDivElement | null>(null)
  const menu = role === 'menu'

  const focusItem = (index: number) => items.current[index]?.focus({ preventScroll: true })

  // The current choice takes the focus on mount. A menu's content focuses itself after its
  // children's effects, so the focus is given again a frame later when it is not in the grid.
  useEffect(() => {
    if (!autoFocus) return
    focusItem(activeIndex)
    const root = grid.current
    if (!root) return
    // The grid's own window: the app may draw it in a tile window.
    const win = ownerWindow(root)
    const frame = win.requestAnimationFrame(() => {
      if (!root.contains(root.ownerDocument.activeElement)) focusItem(activeIndex)
    })
    return () => win.cancelAnimationFrame(frame)
    // Mount only: later moves focus themselves.
  }, [])

  const choose = (index: number) => {
    if (disabled[index]) return
    const next = values[index]
    if (next !== undefined) onChoose(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The popover or menu closes on Escape (Radix, in the capture phase); the key goes no further,
    // so the editor's own Escape (clear the selection, end the tool) does not also run. A picker
    // with a search field gets this from its field; the gallery has none.
    if (event.key === 'Escape') {
      event.stopPropagation()
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (menu) event.stopPropagation()
      choose(activeIndex)
      return
    }
    if (!GALLERY_KEYS.has(event.key)) return
    event.preventDefault()
    // A Radix menu moves in a line on the same keys; the grid moves alone.
    if (menu) event.stopPropagation()
    const next = galleryNextEnabledIndex(
      activeIndex,
      event.key as GalleryKey,
      disabled,
      cols,
      tiles,
    )
    if (next !== activeIndex) {
      setActive(next)
      focusItem(next)
    }
  }

  const itemProps = (index: number, selected: boolean, off: boolean) => ({
    ref: (element: HTMLDivElement | null) => {
      items.current[index] = element
    },
    role: menu ? 'menuitemradio' : 'option',
    'aria-selected': menu ? undefined : selected,
    'aria-checked': menu ? selected : undefined,
    'aria-disabled': off || undefined,
    'data-disabled': off ? '' : undefined,
    'data-option-value': values[index],
    tabIndex: index === activeIndex ? 0 : -1,
    onFocus: () => {
      setActive(index)
      onActiveChange?.(values[index] ?? null)
    },
    onPointerMove: (event: { pointerType: string; currentTarget: HTMLDivElement }) => {
      // The pointer highlights as a menu's does, so the description follows it (GP11: on touch
      // the focus stays on the current choice).
      if (event.pointerType !== 'mouse' || off) return
      const item = event.currentTarget
      if (item.ownerDocument.activeElement !== item) item.focus({ preventScroll: true })
    },
    onClick: () => choose(index),
  })

  return (
    <div
      ref={grid}
      // Inside a menu's content (itself `role="menu"`) the grid is a group of its items, not a
      // second menu.
      role={role === 'menu' ? 'group' : role}
      data-gallery-role={role}
      aria-label={label}
      data-gallery-grid=""
      className="flex flex-col gap-1 p-1 outline-none"
      onKeyDown={onKeyDown}
    >
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: galleryGridColumns(cols, tileWidthRem) }}
      >
        {options.map((option, index) => (
          <GalleryGridTile
            key={option.value}
            option={option}
            selected={option.value === value}
            active={index === activeIndex}
            props={{
              ...itemProps(index, option.value === value, !!option.disabled),
              ...option.itemProps,
            }}
          />
        ))}
      </div>
      {rows.length > 0 && (
        <div className={cn('flex flex-col', tiles > 0 && 'border-t border-border/50 pt-1')}>
          {rows.map((row, offset) => {
            const index = tiles + offset
            const selected = row.value === value
            return (
              <div
                key={row.value}
                {...itemProps(index, selected, !!row.disabled)}
                {...row.itemProps}
                data-gallery-row=""
                className={cn(
                  'flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs outline-none select-none',
                  'focus-visible:ring-1 focus-visible:ring-ring',
                  index === activeIndex && 'bg-accent text-accent-foreground',
                  row.disabled && 'pointer-events-none opacity-50',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{row.title}</span>
                {selected && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * A tile of the grid: the tile's look in its focusable item, with the full title in a tooltip
 * when the caption is cut (GP10).
 */
function GalleryGridTile({
  option,
  selected,
  active,
  props,
}: {
  option: GalleryOption
  selected: boolean
  active: boolean
  props: Record<string, unknown>
}) {
  const [open, setOpen] = useState(false)
  const [truncated, setTruncated] = useState(false)
  // Only under the pointer: the keyboard reads the full title as the tile's name, and a tooltip
  // opened by focus would take the Escape that should close the gallery.
  const [hovered, setHovered] = useState(false)
  const element = useRef<HTMLDivElement | null>(null)
  const { ref, ...rest } = props as { ref: (element: HTMLDivElement | null) => void }
  return (
    <Tooltip
      open={open && truncated && hovered}
      onOpenChange={(next) => {
        if (next) {
          const caption = element.current?.querySelector<HTMLElement>('[data-gallery-caption]')
          setTruncated(!!caption && caption.scrollWidth > caption.clientWidth + 1)
        }
        setOpen(next)
      }}
    >
      <TooltipTrigger asChild>
        <div
          {...rest}
          ref={(node) => {
            element.current = node
            ref(node)
          }}
          data-gallery-tile=""
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          // Named by its title alone (the second line describes it), so "Flush" finds Flush.
          aria-label={option.title}
          aria-description={option.secondary}
          className="rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring aria-disabled:pointer-events-none"
        >
          <GalleryTile option={option} selected={selected} active={active} />
        </div>
      </TooltipTrigger>
      <TooltipContent className="z-[200]">
        <div className="max-w-xs">{option.title}</div>
      </TooltipContent>
    </Tooltip>
  )
}

/** One tile's look, shared by the popover and the menu forms. */
export function GalleryTile({
  option,
  selected,
  active,
}: {
  option: GalleryOption
  selected: boolean
  active: boolean
}): ReactElement | null {
  return (
    <div
      className={cn(
        // h-full: tiles in one row match the tallest, with or without a second line.
        'relative flex h-full cursor-default flex-col items-stretch gap-1 rounded-md border p-1.5 select-none',
        selected ? 'border-primary' : 'border-border',
        active && 'bg-accent text-accent-foreground',
        option.disabled && 'opacity-50',
      )}
      data-selected={selected ? '' : undefined}
    >
      {option.picture != null && (
        <div
          className="pointer-events-none flex h-16 items-center justify-center overflow-hidden rounded bg-muted/30 p-1 [&>svg]:size-full"
          aria-hidden
        >
          {option.picture}
        </div>
      )}
      <span className="truncate text-center text-xs" data-gallery-caption="">
        {option.title}
      </span>
      {option.secondary && (
        <span className="-mt-1 truncate text-center text-[10px] text-muted-foreground">
          {option.secondary}
        </span>
      )}
      {selected && <Check className="absolute top-1 right-1 size-3 text-primary" aria-hidden />}
    </div>
  )
}

/** The standard description card (GP3): picture, title, a sentence or two and a few facts. */
export function GalleryDetails({
  picture,
  title,
  badge,
  children,
  facts,
}: {
  picture?: ReactNode
  title: string
  badge?: string
  children?: ReactNode
  facts?: readonly { label: string; value: ReactNode }[]
}): ReactElement | null {
  return (
    <div className="flex flex-col gap-2" data-gallery-details-card="">
      {picture != null && (
        <div
          className="flex h-24 items-center justify-center rounded-md border bg-muted/30 p-2 [&>svg]:size-full"
          aria-hidden
        >
          {picture}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <span className="text-sm font-medium">{title}</span>
        {badge && (
          <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{badge}</span>
        )}
      </div>
      {children != null && (
        <div className="text-xs leading-snug text-muted-foreground" data-gallery-details-text="">
          {children}
        </div>
      )}
      {facts && facts.length > 0 && (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[11px]">
          {facts.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd className="m-0">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** The keys the grid moves by (GP7). */
export type GalleryKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'

/**
 * The tile index `key` moves to from `index` in a grid of `count` tiles, `columns` per row; the
 * same index where the key cannot move (no wrapping). Rows under the grid follow the tiles: Down
 * from the last row reaches the first row, `count` onward (pass `count` = tiles + rows, and
 * `tiles` = the number of tiles).
 *
 * Down from a tile with no tile under it in a short last row reaches the last tile. The rows are a
 * column of their own: Left and Right do not move in them, and Up from the first row reaches the
 * last tile. Home and End reach the first and the last item (with rows, the last row).
 */
export function galleryNextIndex(
  index: number,
  key: GalleryKey,
  count: number,
  columns: number,
  tiles: number = count,
): number {
  if (count <= 0 || index < 0 || index >= count) return index
  const cols = Math.max(1, Math.floor(columns))
  const tileCount = Math.max(0, Math.min(tiles, count))
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (index >= tileCount) {
    // A row under the grid.
    if (key === 'ArrowDown') return index + 1 < count ? index + 1 : index
    if (key === 'ArrowUp')
      return index > tileCount ? index - 1 : tileCount > 0 ? tileCount - 1 : index
    return index
  }
  const column = index % cols
  const row = Math.floor(index / cols)
  const lastRow = Math.floor((tileCount - 1) / cols)
  switch (key) {
    case 'ArrowLeft':
      return column > 0 ? index - 1 : index
    case 'ArrowRight':
      return column < cols - 1 && index + 1 < tileCount ? index + 1 : index
    case 'ArrowUp':
      return row > 0 ? index - cols : index
    case 'ArrowDown':
      if (index + cols < tileCount) return index + cols
      if (row < lastRow) return tileCount - 1
      return tileCount < count ? tileCount : index
  }
}
