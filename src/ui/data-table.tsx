/**
 * The table shell shared by the graphics table of the Visibility/Graphics dialog
 * (`graphics-table.tsx`) and the parameter table of the family parameter dialog
 * (`parameter-editor/`): the layout and the look of a row, a cell and a heading, with no knowledge
 * of what a cell holds. Both tables take every class of a row, a cell and a heading from here, so a
 * change to one changes both.
 *
 * Layout: every column has a width (`DataTableColumn.width`), headings wrap, and the last column
 * takes what is left, so its content does not move the columns; or one column opts in to taking
 * what is left (`DataTableColumn.flex`, a preview), and the last column keeps its `minWidth`. Without a `last` column an empty
 * filler takes what is left instead (every row ends in a `DataTableFillerCell`), so every column
 * resizes and scrolls alike. The table is its own scroll area
 * (`scrollClassName` caps its height): the heading row stays at its top, and where the columns are
 * wider than their container it scrolls sideways under the first column (the row label) and the
 * last column, which stay in place with a line on their inner edge (`data-overflow` on the
 * wrapper).
 *
 * Column widths: dragging the right edge of a heading resizes its column, as the label column of a
 * field panel does (a line that shows on hover; double-click resets). The widths are saved in
 * local storage under `storageKey`, by `widthKey`, so tables that share a key line up.
 *
 * Rows: `DataTableRow` (or any element with `DATA_TABLE_ROW_CLASS`, a `<tbody>` holding a row and
 * the note under it) with `DataTableRowLabel`, `DataTableCell` and `DataTableLastCell`. A cell
 * holds a control with `DATA_TABLE_CELL_CLASS` (a value that is edited on click) or content in
 * `DATA_TABLE_TEXT_CLASS` (a value that is only shown).
 *
 * Rows that expand: a row with cells of its own opens rows under it. `DataTableRowChevron` in its
 * label (`TreeRow`'s chevron), `useDataTableExpanded` for which are open, and the rows under it,
 * rendered only while open, as `DataTableRow`s with `DataTableRowLabel depth={1}`. `DataTableGroup`
 * is for a header holding only a label and a count.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type HTMLAttributes,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { ownerWindow } from '../app-windows/owner'
import { CollapsibleChevron } from './components/collapsible'
import { type ExpandChange, withExpandChange } from './lib/expand/levels'
import { type ExpandSource, useExpandScope } from './lib/expand/scope'
import { TreeRow } from './components/tree-row'
import { ScrollArea } from './components/scroll-area'
import {
  type DataTableStack,
  DataTableStackContext,
  StackedRowContext,
  StackedRowToggle,
  stackHeadings,
  useStackedRow,
} from './data-table-stack'
import { usePhone } from './lib/device-layout'
import { safeLocalStorage } from './lib/safe-storage'
import { parseStoredWidths } from './lib/stored-widths'
import { cn } from './lib/utils'
import { clamp } from '../units/numbers'

/** The box of a cell's content: its height, padding and type size. */
const CELL_BOX = 'flex h-7 w-full min-w-0 items-center gap-1.5 px-1.5 text-left text-xs'

/** A value that is only shown: the box of a cell without its hover. */
export const DATA_TABLE_TEXT_CLASS = CELL_BOX

/**
 * A cell that is edited on click (a button, a select trigger): hover, focus ring, disabled, muted
 * while `data-inherited` and held while `data-state="open"`.
 */
export const DATA_TABLE_CELL_CLASS = `${CELL_BOX} rounded-md transition-colors hover:bg-primary-200/60 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info disabled:pointer-events-none disabled:opacity-40 data-[inherited=true]:opacity-55 data-[state=open]:bg-primary-200/60`

/** The content of a row label: as tall as a cell. */
export const DATA_TABLE_LABEL_CLASS = 'flex min-h-7 min-w-0 items-center gap-1.5'

/** What the cells of a row hang their state on: the last row's line, the selected row's tint. */
export const DATA_TABLE_ROW_CLASS = 'group/row'

/** The tint of a selected row and of a marked column, under the cell's content. */
const TINT = 'before:pointer-events-none before:absolute before:inset-0 before:-z-10'
/** Sticky cells of the table: opaque, over the cells that scroll under them. */
const STICKY = cn(
  'sticky z-[1] bg-background dark:bg-primary-100',
  TINT,
  'group-data-[selected=true]/row:before:bg-primary-200/60',
)
/** The heading row: over the rows that scroll under it; its two corner cells over the rest. */
const STICKY_HEAD = cn(
  'sticky top-0 z-[2] bg-background dark:bg-primary-100',
  TINT,
  'data-[marked=true]:text-foreground data-[marked=true]:before:bg-accent/40',
)
const STICKY_CORNER = 'z-[3]'
/**
 * Headings wrap ("Projection / lines"); borders are on the cells, since a collapsed row border
 * does not follow a sticky cell.
 */
const HEAD = cn(
  'border-b px-1.5 py-1.5 text-left align-bottom font-medium text-primary-600 text-xs leading-tight',
  STICKY_HEAD,
)
const LINE = 'border-b border-primary-200/60 group-last/row:border-b-0 dark:border-b-[#404754]/20'

const MIN_COLUMN_WIDTH = 48
const MIN_LABEL_WIDTH = 120
const MAX_COLUMN_WIDTH = 480

export interface DataTableColumn {
  key: string
  heading: ReactNode
  /** Default width in px. */
  width: number
  /** The least a drag leaves; 120 for the first column and 48 for the others when not given. */
  minWidth?: number
  /** The name the width is saved and shared under, when not `key` (the columns of one kind). */
  widthKey?: string
  /** The column is the marked one (the current type): its heading is tinted. */
  marked?: boolean
  /**
   * The column takes the width the others leave (a preview), never less than `minWidth`; `width`
   * is then unused and it has no resize handle. The last column then keeps only its `minWidth`.
   */
  flex?: boolean
}

/** A column width within its limits, in whole px. */
export function clampColumnWidth(width: number, minWidth = MIN_COLUMN_WIDTH): number {
  return Math.round(clamp(width, minWidth, MAX_COLUMN_WIDTH))
}

/**
 * The widths of a table's `<col>`s, the columns' then the trailing one (the last column or the
 * filler), and the table's least width; `widthOf` is a column's width (a CSS length). Without a
 * flex column the trailing col has no width and takes what is left; with one, the flex column has
 * none and takes what is left, and the trailing col keeps `lastMinWidth`.
 */
export function dataTableLayout(
  columns: readonly DataTableColumn[],
  widthOf: (column: DataTableColumn) => string,
  minWidthOf: (column: DataTableColumn) => number,
  lastMinWidth = 0,
): { cols: (string | undefined)[]; minWidth: string } {
  const flexed = columns.some((column) => column.flex)
  const cols = [
    ...columns.map((column) => (column.flex ? undefined : widthOf(column))),
    flexed ? `${lastMinWidth}px` : undefined,
  ]
  const parts = columns.map((column) => (column.flex ? `${minWidthOf(column)}px` : widthOf(column)))
  return { cols, minWidth: `calc(${[...parts, `${lastMinWidth}px`].join(' + ')})` }
}

const storedColumnWidths = (storageKey: string): Record<string, number> =>
  parseStoredWidths(safeLocalStorage.get(storageKey))

/** The widths the user set, by width key; `set(key, null)` goes back to the default. */
function useColumnWidths(storageKey: string) {
  const [widths, setWidths] = useState(() => storedColumnWidths(storageKey))
  const set = (key: string, width: number | null) => {
    const next = { ...widths }
    if (width === null) delete next[key]
    else next[key] = width
    setWidths(next)
    safeLocalStorage.set(storageKey, JSON.stringify(next))
  }
  return [widths, set] as const
}

const columnVar = (widthKey: string) => `--data-table-col-${widthKey}`

/**
 * The drag handle on the right edge of a column heading (the field panel's label divider, per
 * column): a line down the table that shows on hover and while dragging. A drag writes the
 * column's CSS variable on `root` and commits once on release; a double-click resets the column.
 */
function ColumnResizer({
  column,
  widthKey,
  width,
  minWidth,
  root,
  onCommit,
}: {
  column: string
  widthKey: string
  width: number
  minWidth: number
  root: RefObject<HTMLElement | null>
  onCommit: (width: number | null) => void
}) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)
  const [resizing, setResizing] = useState(false)
  const widthAt = (clientX: number, from: { startX: number; startWidth: number }) =>
    clampColumnWidth(from.startWidth + clientX - from.startX, minWidth)
  const show = (value: number) => root.current?.style.setProperty(columnVar(widthKey), `${value}px`)
  const end = (event: PointerEvent<HTMLDivElement>, commit: boolean) => {
    const from = drag.current
    if (!from) return
    drag.current = null
    setResizing(false)
    if (commit) onCommit(widthAt(event.clientX, from))
    else show(from.startWidth)
  }
  return (
    <div
      aria-hidden
      data-column-resizer={column}
      // Fine pointers only (mouse, trackpad): no drag affordance on touch devices.
      className="group/resizer absolute inset-y-0 right-0 hidden w-2 cursor-col-resize touch-none pointer-fine:block"
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { startX: event.clientX, startWidth: width }
        setResizing(true)
      }}
      onPointerMove={(event) => drag.current && show(widthAt(event.clientX, drag.current))}
      onPointerUp={(event) => end(event, true)}
      onPointerCancel={(event) => end(event, false)}
      onDoubleClick={() => onCommit(null)}
    >
      {/*
       * The line is as tall as the table shows only while it shows: at rest it has no height. A
       * line that kept `--data-table-h` would hold the scroll height of the layout before when
       * the rows shrink (the variable follows a step later), so the table scrolled by what it
       * lost and its scroll area kept a scrollbar with nothing to scroll.
       */}
      <div
        className={cn(
          'absolute top-0 right-0 h-0 w-px bg-info opacity-0 transition-opacity group-hover/resizer:h-(--data-table-h) group-hover/resizer:opacity-100',
          resizing && 'h-(--data-table-h) bg-info opacity-100',
        )}
      />
    </div>
  )
}

/**
 * True while `element` is wider than what it shows, so it scrolls sideways. Also keeps
 * `--data-table-h`, the height it shows: the length of a column resizer's line.
 */
function useOverflowing<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [overflowing, setOverflowing] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      setOverflowing(element.scrollWidth > element.clientWidth + 1)
      element.style.setProperty('--data-table-h', `${element.clientHeight}px`)
    }
    const observer = new (ownerWindow(element).ResizeObserver)(measure)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    measure()
    return () => observer.disconnect()
  }, [])
  return [ref, overflowing] as const
}

export interface DataTableProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Accessible name of the table. */
  label: string
  /** The columns with a width; the first is the row label, which stays in place. */
  columns: readonly DataTableColumn[]
  /**
   * The last column, which stays in place and has no width of its own: `minWidth` is the least it
   * keeps (its control, and room for the vertical scrollbar beside it). Without it an empty filler
   * column takes what is left.
   */
  last?: { heading: ReactNode; minWidth: number }
  /** Where the column widths are saved in local storage. */
  storageKey: string
  /** Classes of the table's scroll viewport: its `max-h-*`. */
  scrollClassName?: string
  /**
   * The table takes the height its flex column leaves (a dialog capped to the screen) rather than
   * a `max-h-*`, and scrolls within it.
   */
  fill?: boolean
  /**
   * At the ends of its scroll the wheel goes on to the scroll around it (a table in a scrolling
   * page); by default it stops at the table.
   */
  allowScrollChaining?: boolean
  /**
   * Its rows that open and close, to the expand and collapse keys: `[` and `]` with the pointer or
   * the focus in the table act on it. Absent or null: the table is no target (a flat table, or one
   * whose rows do not open).
   */
  expand?: ExpandSource | null
  /** On a phone the rows are a list, their cells under them (`data-table-stack.tsx`). */
  stack?: DataTableStack
  /** The table's `<tbody>` (or several): rows of `DataTableRow`. */
  children: ReactNode
}

/** The wrapper, the scroll area, the heading row and the column widths; the rows are the children. */
export function DataTable({
  label,
  columns,
  last,
  storageKey,
  scrollClassName,
  fill,
  allowScrollChaining,
  expand = null,
  stack: phoneStack,
  children,
  className,
  style,
  ...props
}: DataTableProps) {
  const root = useRef<HTMLDivElement>(null)
  const expandScope = useExpandScope(expand)
  const stack = (usePhone() && phoneStack) || null
  const [widths, setWidth] = useColumnWidths(storageKey)
  const [scroller, overflowing] = useOverflowing<HTMLDivElement>()
  const widthKeyOf = (column: DataTableColumn) => column.widthKey ?? column.key
  const minWidthOf = (column: DataTableColumn) =>
    column.minWidth ?? (column === columns[0] ? MIN_LABEL_WIDTH : MIN_COLUMN_WIDTH)
  const widthOf = (column: DataTableColumn) => {
    const stored = widths[widthKeyOf(column)]
    return stored === undefined ? column.width : clampColumnWidth(stored, minWidthOf(column))
  }
  const layout = dataTableLayout(
    columns,
    (column) => `var(${columnVar(widthKeyOf(column))})`,
    minWidthOf,
    last?.minWidth,
  )
  return (
    <div
      ref={root}
      // `isolate`: the sticky cells' z-indexes stay inside the table, under a tile's ring.
      className={cn(
        'group/table isolate',
        fill && 'flex min-h-0 flex-1 flex-col',
        stack && 'data-table-stack',
        className,
      )}
      data-stack-inline={stack?.inline?.join(' ')}
      data-overflow={overflowing || undefined}
      style={
        {
          ...Object.fromEntries(
            columns
              .filter((column) => !column.flex)
              .map((column) => [columnVar(widthKeyOf(column)), `${widthOf(column)}px`]),
          ),
          ...(stack && stackHeadings(columns, last?.heading)),
          ...style,
        } as CSSProperties
      }
      {...props}
      {...expandScope}
    >
      {/* No fade: the heading row stays at the top of the viewport. */}
      <ScrollArea
        orientation="both"
        noFade
        className={fill ? 'min-h-0 flex-1' : undefined}
        allowScrollChaining={allowScrollChaining}
        viewportRef={scroller}
        viewportClassName={scrollClassName}
        // Over the sticky cells, so the ends of the horizontal scrollbar show.
        scrollbarClassName="z-[4]"
      >
        <table
          aria-label={label}
          className="w-full table-fixed border-separate border-spacing-0 text-xs"
          // The last column (or a flex column) has no width of its own: it takes what the others leave.
          style={stack ? undefined : { minWidth: layout.minWidth }}
        >
          <DataTableCols columns={columns} widths={layout.cols} />
          <thead>
            <tr>
              {columns.map((column, index) => (
                <th
                  key={column.key}
                  scope="col"
                  data-marked={column.marked || undefined}
                  className={cn(
                    HEAD,
                    index === 0 && STICKY_CORNER,
                    index === 0 && 'left-0 group-data-[overflow=true]/table:border-e',
                  )}
                >
                  {column.heading}
                  {!column.flex && (
                    <ColumnResizer
                      column={column.key}
                      widthKey={widthKeyOf(column)}
                      width={widthOf(column)}
                      minWidth={minWidthOf(column)}
                      root={root}
                      onCommit={(width) => setWidth(widthKeyOf(column), width)}
                    />
                  )}
                </th>
              ))}
              {last ? (
                <th
                  scope="col"
                  className={cn(
                    HEAD,
                    STICKY_CORNER,
                    'right-0 pe-3.5 group-data-[overflow=true]/table:border-s',
                  )}
                >
                  {last.heading}
                </th>
              ) : (
                <th aria-hidden className={HEAD} />
              )}
            </tr>
          </thead>
          <DataTableStackContext value={stack}>{children}</DataTableStackContext>
        </table>
        {/* Room for the horizontal scrollbar under the last row. */}
        <div aria-hidden className="hidden h-3.5 shrink-0 group-data-[overflow=true]/table:block" />
      </ScrollArea>
    </div>
  )
}

/** The `<colgroup>` of a table: the columns' widths (`dataTableLayout`), then the trailing col. */
function DataTableCols({
  columns,
  widths,
}: {
  columns: readonly DataTableColumn[]
  widths: readonly (string | undefined)[]
}) {
  return (
    <colgroup>
      {columns.map((column, index) => (
        <col key={column.key} style={widths[index] ? { width: widths[index] } : undefined} />
      ))}
      <col style={widths[columns.length] ? { width: widths[columns.length] } : undefined} />
    </colgroup>
  )
}

/** A row; `selected` tints its cells; `plain`: in a stacked table it has only its line. */
export function DataTableRow({
  selected,
  plain,
  stackSecond,
  className,
  style,
  ...props
}: ComponentProps<'tr'> & {
  selected?: boolean
  plain?: boolean
  /** In a stacked table: the row's second cell stands beside its label, after this caption. */
  stackSecond?: string
}) {
  const stacked = useStackedRow(plain)
  return (
    <StackedRowContext value={stacked.context}>
      <tr
        data-selected={selected || undefined}
        data-stack-open={stacked.shown || undefined}
        data-stack-second={stackSecond ? '' : undefined}
        style={
          stackSecond
            ? ({ '--stack-second': JSON.stringify(stackSecond), ...style } as CSSProperties)
            : style
        }
        className={cn(DATA_TABLE_ROW_CLASS, className)}
        {...props}
      />
    </StackedRowContext>
  )
}

/** How far a row under an expanded row is indented, per depth. */
const ROW_INDENT_PX = 24

/**
 * The first cell of a row, which stays in place; its content takes `DATA_TABLE_LABEL_CLASS`. `depth`
 * indents a row under an expanded row.
 */
export function DataTableRowLabel({
  depth = 0,
  className,
  style,
  children,
  ...props
}: ComponentProps<'th'> & { depth?: number }) {
  return (
    <th
      scope="row"
      className={cn(
        LINE,
        STICKY,
        'left-0 py-0.5 pe-2 text-left font-normal group-data-[overflow=true]/table:border-e',
        className,
      )}
      style={depth ? { paddingInlineStart: depth * ROW_INDENT_PX, ...style } : style}
      {...props}
    >
      {children}
      <StackedRowToggle />
    </th>
  )
}

/**
 * The chevron of a row that expands (`TreeRow`'s), in its label. `onToggle` null keeps the room, so a
 * row with nothing under it lines up with those that have.
 */
export function DataTableRowChevron({
  label,
  open,
  onToggle,
}: {
  /** What it opens: "Expand LEVEL 3" and "Collapse LEVEL 3". */
  label: string
  open: boolean
  onToggle: (() => void) | null
}) {
  if (!onToggle) return <span aria-hidden className="size-6 shrink-0" />
  return (
    <button
      type="button"
      aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}
      aria-expanded={open}
      className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
      onClick={onToggle}
    >
      <CollapsibleChevron open={open} className="size-3.5" />
    </button>
  )
}

/**
 * Which rows of a table are open, by a key of the caller's; all closed at first. `apply` takes a
 * press of the expand and collapse keys (the table's `expand` source).
 */
export function useDataTableExpanded() {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = useCallback(
    (key: string) =>
      setOpen((last) => {
        const next = new Set(last)
        if (!next.delete(key)) next.add(key)
        return next
      }),
    [],
  )
  const apply = useCallback(
    (change: ExpandChange) => setOpen((last) => withExpandChange(last, 'open', change)),
    [],
  )
  return { isOpen: (key: string) => open.has(key), toggle, apply }
}

/**
 * A cell. `padded` insets a control that has no padding of its own (a checkbox, a switch);
 * `marked` tints the cell of the marked column.
 */
export function DataTableCell({
  padded,
  marked,
  className,
  ...props
}: ComponentProps<'td'> & { padded?: boolean; marked?: boolean }) {
  return (
    <td
      data-marked={marked || undefined}
      className={cn(
        LINE,
        'py-0.5 group-data-[selected=true]/row:bg-primary-200/60 data-[marked=true]:bg-accent/40',
        padded && 'px-1.5',
        className,
      )}
      {...props}
    />
  )
}

/** The last cell of a row, which stays in place: the row's action. */
export function DataTableLastCell({ className, ...props }: ComponentProps<'td'>) {
  return (
    <td
      className={cn(
        LINE,
        STICKY,
        'right-0 py-0.5 ps-1 pe-3.5 text-right group-data-[overflow=true]/table:border-s',
        className,
      )}
      {...props}
    />
  )
}

/** The empty last cell of a row in a table without a `last` column: the filler's line and tint. */
export function DataTableFillerCell({ className, ...props }: ComponentProps<'td'>) {
  return (
    <td
      aria-hidden
      className={cn(LINE, 'group-data-[selected=true]/row:bg-primary-200/60', className)}
      {...props}
    />
  )
}

/** A collapsible row group with the parent table's resizable column layout. */
export function DataTableGroup({
  label,
  count,
  columns,
  open,
  onToggleOpen,
  children,
}: {
  label: string
  count: number
  columns: readonly DataTableColumn[]
  open: boolean
  onToggleOpen: () => void
  children: ReactNode
}) {
  return (
    <tbody data-table-group={label}>
      <tr>
        <td colSpan={columns.length + 1} className="p-0">
          <TreeRow
            title={label}
            secondary={count}
            compact
            expandable
            chevronPosition="start"
            connector={false}
            isOpen={open}
            onToggleOpen={onToggleOpen}
            rowClassName="rounded-none border-b pe-3.5 text-xs font-medium"
          >
            <table
              aria-label={`${label} parameters`}
              className="w-full table-fixed border-separate border-spacing-0 text-xs"
            >
              <DataTableCols
                columns={columns}
                widths={
                  dataTableLayout(
                    columns,
                    (column) => `var(${columnVar(column.widthKey ?? column.key)})`,
                    (column) => column.minWidth ?? MIN_COLUMN_WIDTH,
                  ).cols
                }
              />
              {children}
            </table>
          </TreeRow>
        </td>
      </tr>
    </tbody>
  )
}
