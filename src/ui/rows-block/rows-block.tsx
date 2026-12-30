/**
 * A Rows block: an editable list of rows in an Inspector field panel, first the PDF app's Rows
 * field. Between a panel's groups it is a white block with the field rows' own lines above, below
 * and inside: a header line (icon, title, secondary text, chevron, summary at the right) that opens
 * and closes it, then its table at the panel's full width. `variant="bare"` is the table alone, for
 * a popover.
 *
 * The table is a CSS grid of the caller's columns, scrolling sideways under their minimum width (the
 * browser's bar, or the thin one with `scrollbar="thin"`; with `stickyFirst` the first column stays,
 * and a `label` column width lines it up with the panel's labels): a
 * 26px heading row, 29px rows that take a grip on hover or focus (`ReorderList`) and a × at their end,
 * totals, then a footer with Add row at the left, the caller's slots and a ⋯ menu. Copy and paste are
 * a separate layer (`rows-clipboard.tsx`) that fills the footer and the root's key handlers.
 */
import { GripVertical, MoreHorizontal, Plus, X } from 'lucide-react'
import type {
  ClipboardEventHandler,
  ComponentProps,
  KeyboardEventHandler,
  ReactNode,
  Ref,
} from 'react'
import { Button } from '../components/button'
import { DragCard } from '../components/drag-ghost'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { ReorderList } from '../components/reorder-list'
import { ScrollArea } from '../components/scroll-area'
import { FieldBlock } from '../field-block'
import { cn } from '../lib/utils'
import { ROWS_CELL_CLASS } from './rows-cells'
import { type RowsColumnWidth, rowsGridTemplate } from './rows-grid'
import { type RowsMenuEntry, rowsMenuEntries } from './rows-menu'

/** A column of the table. */
export interface RowsBlockColumn {
  /** The key of the column's cell in each row's `cells`. */
  readonly key: string
  readonly heading: ReactNode
  readonly width: RowsColumnWidth
  /** The heading's alignment; a cell aligns itself. */
  readonly align?: 'start' | 'end' | undefined
  /** The heading's hover text, for a name that may be cut short. */
  readonly title?: string | undefined
}

/** A row of the table. */
export interface RowsBlockRow {
  /** Stable across renders: React's key, `ReorderList`'s id and `data-rows-row`. */
  readonly id: string
  /** Each column's cell by its key: a `RowsTextCell`, `RowsCheckboxCell`, or a `RowsCell`. */
  readonly cells: Readonly<Record<string, ReactNode>>
  /** The whole row reads muted, as one left out of a sum. */
  readonly muted?: boolean | undefined
  /** The whole row's text is struck through. */
  readonly struck?: boolean | undefined
  /** The row picked elsewhere (on the canvas): tinted in the info color, `data-selected` on it. */
  readonly selected?: boolean | undefined
  /** `data-*` attributes on the row, for tests and the caller's own lookups (`data-pass-id`). */
  readonly dataProps?: Readonly<Record<`data-${string}`, string>> | undefined
}

/** A line under the rows: a name at the left, a value at the right half. */
export interface RowsBlockTotal {
  /** React's key and `data-rows-total`. */
  readonly key: string
  readonly label: ReactNode
  readonly value: ReactNode
  /** The value's accessible name. */
  readonly ariaLabel: string
  readonly title?: string | undefined
  readonly error?: boolean | undefined
}

export interface RowsBlockProps {
  /** `block` (default): framed, with its header line. `bare`: the table alone, as in a popover. */
  variant?: 'block' | 'bare' | undefined
  /** The block's accessible name (a `group`) and its header's title. */
  title: string
  /** `data-rows-block` on the root. */
  blockId?: string | undefined
  /** The header's icon (12px, muted). */
  icon?: ReactNode
  /** Small muted text after the title (`data-rows-from`), such as where the rows come from. */
  secondary?: ReactNode
  /** At the header's right end (`data-rows-summary`), such as `6 · 98.14 ft²`. */
  summary?: ReactNode
  /** The id the open state is remembered under (`useGroupOpen`), beside the panel's groups. */
  stateId?: string | undefined
  /** Open at first; true when absent. */
  defaultOpen?: boolean | undefined
  /** Opens the block for this mount while true, as a field group's `reveal`. */
  reveal?: boolean | undefined

  columns: readonly RowsBlockColumn[]
  rows: readonly RowsBlockRow[]
  /** Nothing can change: no grips, no ×, Add row off. */
  disabled?: boolean | undefined
  /** Each row's name in its controls' labels: `Move row 1`, `Remove row 1`. `row N` when absent. */
  rowLabel?: ((index: number) => string) | undefined
  /** Moves a row by its grip or keys; absent: the rows do not move. */
  onMove?: ((id: string, toIndex: number) => void) | undefined
  /**
   * The first column stays in place while the others scroll sideways under it. With a `label` width
   * (`RowsColumnWidth`) its line meets the field panel rows' line between label and value.
   */
  stickyFirst?: boolean | undefined
  /** `thin`: the sideways scroll shows the app's thin overlay bar (`ScrollArea`); default the browser's. */
  scrollbar?: 'native' | 'thin' | undefined
  /** Removes a row by its ×; absent: no × column. */
  onRemove?: ((id: string) => void) | undefined
  /** Lines under the rows, shown when there are rows. */
  totals?: readonly RowsBlockTotal[] | undefined
  /** A line above the table in the warning colour (`data-rows-warning`). */
  warning?: ReactNode
  /** Shown in place of the table, such as why it cannot be edited; see `RowsBlockMessage`. */
  replacement?: ReactNode
  /** The line under the heading row when there are no rows. */
  empty?: ReactNode
  /** The red line under the footer (`role="alert"`, `data-rows-error`). */
  error?: string | null | undefined

  /** Add row at the footer's left; absent: no Add row. */
  onAdd?: (() => void) | undefined
  /** Add row's words, such as `Add pass`. */
  addLabel?: string | undefined
  /** After Add row, such as a clipboard layer's `pasteHeldButton`. */
  footerStart?: ReactNode
  /** At the footer's right, before the ⋯, such as a clipboard layer's `footerButtons`. */
  footerEnd?: ReactNode
  /** The ⋯ menu's entries; none shown: no ⋯. */
  menu?: readonly (RowsMenuEntry | null | false | undefined)[] | undefined

  /** The root, which takes focus (`tabIndex={-1}`) and the key handlers of a clipboard layer. */
  rootRef?: Ref<HTMLDivElement> | undefined
  onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined
  onPaste?: ClipboardEventHandler<HTMLDivElement> | undefined
  className?: string | undefined
}

const defaultRowLabel = (index: number) => `row ${index + 1}`
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The look of a line in place of the table (`replacement`), such as a mixed selection's. */
export function RowsBlockMessage({ className, ...props }: ComponentProps<'p'>) {
  return (
    <p
      className={cn(
        'border-t dark:border-[#404754]/20 px-3 py-[9px] text-xs text-primary-600',
        className,
      )}
      {...props}
    />
  )
}

/** An editable list of rows in a field panel: framed with a header, or bare in a popover. */
export function RowsBlock(props: RowsBlockProps) {
  return props.variant === 'bare' ? <BareRowsBlock {...props} /> : <FramedRowsBlock {...props} />
}

/** The framed block: a `FieldBlock` (its header line and frame) with the table as its body. */
function FramedRowsBlock(props: RowsBlockProps) {
  const { title, blockId, icon, secondary, summary, stateId, defaultOpen = true, reveal } = props
  return (
    <FieldBlock
      title={title}
      slot="field-rows-block"
      dataProps={{ 'data-rows-block': blockId }}
      secondaryDataProps={{ 'data-rows-from': '' }}
      summaryDataProps={{ 'data-rows-summary': '' }}
      icon={icon}
      secondary={secondary}
      summary={summary}
      stateId={stateId ?? `rows/${blockId ?? title}`}
      defaultOpen={defaultOpen}
      reveal={reveal}
      rootRef={props.rootRef}
      onKeyDown={props.onKeyDown}
      onPaste={props.onPaste}
      className={props.className}
    >
      <RowsBlockBody {...props} />
    </FieldBlock>
  )
}

function BareRowsBlock(props: RowsBlockProps) {
  return (
    <div
      ref={props.rootRef}
      tabIndex={-1}
      data-rows-block={props.blockId}
      role="group"
      aria-label={props.title}
      className={cn('outline-none [&>*:first-child]:border-t-0', props.className)}
      onKeyDown={props.onKeyDown}
      onPaste={props.onPaste}
    >
      <RowsBlockBody {...props} />
    </div>
  )
}

/** The rows, their totals, the footer and the error line. */
function RowsBlockBody({
  columns,
  rows,
  disabled = false,
  rowLabel = defaultRowLabel,
  onMove,
  onRemove,
  totals,
  warning,
  replacement,
  empty,
  error,
  onAdd,
  addLabel = 'Add row',
  footerStart,
  footerEnd,
  menu,
  stickyFirst = false,
  scrollbar = 'native',
}: RowsBlockProps) {
  const { columns: template, minWidthCss } = rowsGridTemplate(
    columns.map((column) => column.width),
    !!onRemove,
  )
  const ids = rows.map((row) => row.id)
  const canMove = !!onMove && !disabled && ids.length > 1
  const hasReplacement = replacement !== undefined && replacement !== null && replacement !== false
  const menuEntries = rowsMenuEntries(menu)
  return (
    <>
      {warning !== undefined && warning !== null && warning !== false && warning !== '' && (
        <p
          data-rows-warning=""
          className="border-t dark:border-[#404754]/20 px-3 py-1 text-[11px] text-[var(--severity-warning-fg)]"
        >
          {warning}
        </p>
      )}
      {hasReplacement ? (
        replacement
      ) : (
        <RowsScroll thin={scrollbar === 'thin'}>
          <div style={{ minWidth: minWidthCss }}>
            <div
              data-rows-head=""
              className="grid h-[26px] items-center border-t dark:border-[#404754]/20 bg-primary-200/30 text-[11px] text-muted-foreground dark:bg-[#23272e]/30"
              style={{ gridTemplateColumns: template }}
            >
              {columns.map((column, at) => (
                <span
                  key={column.key}
                  title={column.title}
                  className={cn(
                    'flex h-full min-w-0 items-center border-r dark:border-[#404754]/20',
                    at === 0 ? 'ps-3 pe-1.5' : 'px-1.5',
                    column.align === 'end' && 'justify-end',
                    at === 0 && stickyFirst && STICKY_FIRST_CLASS,
                  )}
                >
                  <span className="truncate">{column.heading}</span>
                  {at === 0 && stickyFirst && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 -z-10 bg-primary-200/30 dark:bg-[#23272e]/30"
                    />
                  )}
                </span>
              ))}
              {onRemove && <span />}
            </div>
            <ReorderList
              ids={ids}
              disabled={!canMove}
              onMove={([id], toIndex) => {
                if (id) onMove?.(id, toIndex)
              }}
              renderGhost={(id) => (
                <DragCard key={id} name={capitalised(rowLabel(ids.indexOf(id)))} />
              )}
            >
              {({ movingIds }) =>
                rows.map((row, at) => {
                  const label = rowLabel(at)
                  const [first, ...rest] = columns
                  return (
                    <div
                      key={row.id}
                      {...row.dataProps}
                      data-list-drag-row={row.id}
                      data-rows-row={row.id}
                      data-selected={row.selected ? '' : undefined}
                      className={cn(
                        'group/rows-row relative grid h-[29px] items-center border-t dark:border-[#404754]/20 text-xs hover:bg-primary-200/40 dark:hover:bg-white/5',
                        movingIds.has(row.id) && 'opacity-40',
                        row.muted && 'text-muted-foreground [&_input]:text-muted-foreground',
                        row.struck && 'line-through [&_input]:line-through',
                        row.selected &&
                          'bg-(--severity-info-bg) shadow-[inset_2px_0_0_var(--info)] hover:bg-(--severity-info-bg) dark:hover:bg-(--severity-info-bg)',
                      )}
                      style={{ gridTemplateColumns: template }}
                    >
                      {canMove && (
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={`Move ${label}`}
                          aria-keyshortcuts="ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown"
                          data-list-drag-handle=""
                          className="absolute top-0 left-0 z-10 flex h-full w-3 cursor-grab touch-none items-center justify-center text-muted-foreground opacity-0 group-hover/rows-row:opacity-100 focus-visible:opacity-100 focus-visible:outline-1 focus-visible:outline-ring active:cursor-grabbing [@media(hover:none)]:opacity-100"
                        >
                          <GripVertical aria-hidden="true" className="size-3" />
                        </span>
                      )}
                      {first &&
                        (stickyFirst ? (
                          <span
                            data-rows-sticky=""
                            className={cn(
                              STICKY_FIRST_CLASS,
                              'flex h-full min-w-0 [&>span:first-child]:flex-1 [&>span:first-child]:ps-3',
                            )}
                          >
                            <CellSlot>{row.cells[first.key]}</CellSlot>
                            {/* The row's hover tint, which the cell's own background hides. */}
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 -z-10 group-hover/rows-row:bg-primary-200/40 dark:group-hover/rows-row:bg-white/5"
                            />
                          </span>
                        ) : (
                          <span className="contents [&>span:first-child]:ps-3">
                            <CellSlot>{row.cells[first.key]}</CellSlot>
                          </span>
                        ))}
                      {rest.map((column) => (
                        <CellSlot key={column.key}>{row.cells[column.key]}</CellSlot>
                      ))}
                      {onRemove && (
                        <span className="flex h-full items-center justify-center">
                          {!disabled && (
                            <button
                              type="button"
                              aria-label={`Remove ${label}`}
                              data-rows-remove=""
                              className="grid size-[18px] place-items-center rounded-[4px] text-muted-foreground opacity-0 group-hover/rows-row:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-1 focus-visible:outline-ring [@media(hover:none)]:opacity-100"
                              onClick={() => onRemove(row.id)}
                            >
                              <X aria-hidden="true" className="size-3" />
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  )
                })
              }
            </ReorderList>
            {!rows.length && empty !== undefined && empty !== null && empty !== false && (
              <p
                data-rows-empty=""
                className="border-t dark:border-[#404754]/20 px-3 py-[7px] text-xs text-muted-foreground"
              >
                {empty}
              </p>
            )}
          </div>
        </RowsScroll>
      )}
      {!hasReplacement &&
        rows.length > 0 &&
        totals?.map((total) => (
          <div
            key={total.key}
            data-rows-total={total.key}
            className="grid h-[29px] grid-cols-2 items-center border-t dark:border-[#404754]/20 text-xs"
          >
            <span className="truncate ps-3 text-primary-600">{total.label}</span>
            <output
              aria-label={total.ariaLabel}
              title={total.title}
              className={cn(
                'truncate px-2 tabular-nums text-foreground',
                total.error && 'text-destructive',
              )}
            >
              {total.value}
            </output>
          </div>
        ))}
      {(onAdd || footerStart || footerEnd || menuEntries.length > 0) && (
        <div
          data-rows-footer=""
          className="flex h-[30px] items-center gap-0.5 border-t dark:border-[#404754]/20 ps-1 pe-1.5 text-xs text-primary-600"
        >
          {onAdd && (
            <Button variant="ghost" size="xs" data-rows-add="" disabled={disabled} onClick={onAdd}>
              <Plus aria-hidden="true" />
              {addLabel}
            </Button>
          )}
          {footerStart}
          <span className="ms-auto" />
          {footerEnd}
          {menuEntries.length > 0 && (
            <>
              {footerEnd && <span aria-hidden="true" className="mx-[3px] h-3.5 w-px bg-border" />}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label="More" data-rows-more="">
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {menuEntries.map((entry, at) =>
                    entry.kind === 'separator' ? (
                      // Never first: the line takes its key from the entry above it.
                      <DropdownMenuSeparator key={`after-${menuItemId(menuEntries[at - 1])}`} />
                    ) : (
                      <DropdownMenuItem
                        key={entry.id}
                        disabled={entry.disabled ?? false}
                        onSelect={entry.onSelect}
                      >
                        {entry.icon}
                        {entry.label}
                        {entry.shortcut && (
                          <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
                        )}
                      </DropdownMenuItem>
                    ),
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      )}
      {error && (
        <p
          role="alert"
          data-rows-error=""
          className="border-t dark:border-[#404754]/20 px-3 py-1 text-xs text-destructive"
        >
          {error}
        </p>
      )}
    </>
  )
}

const menuItemId = (entry: RowsMenuEntry | undefined) =>
  entry && entry.kind !== 'separator' ? entry.id : ''

/** A cell's place: the caller's cell as given; an empty box when it has none. */
/**
 * A sticky first cell: in place at the left, above the scrolling cells (its own stacking context, so
 * a tint at `-z-10` lies over its background and under its content), opaque so they pass under it.
 */
const STICKY_FIRST_CLASS = 'sticky left-0 z-[1] bg-background'

/**
 * The table's sideways scroll: the browser's bar, or the app's thin bar. The thin bar takes a strip of
 * its own under the last row while the table overflows (`data-has-overflow-x`), out of the cells.
 */
function RowsScroll({ thin, children }: { thin: boolean; children: ReactNode }) {
  if (!thin) return <div className="overflow-x-auto">{children}</div>
  return (
    <ScrollArea
      orientation="horizontal"
      className="data-[has-overflow-x]:pb-2"
      noFade
      allowScrollChaining
      scrollbarClassName="h-1 mx-1 mb-0.5"
    >
      {children}
    </ScrollArea>
  )
}

function CellSlot({ children }: { children: ReactNode }) {
  if (children === undefined || children === null || children === false)
    return <span className={ROWS_CELL_CLASS} />
  return <>{children}</>
}
