/**
 * The grid engine: an Excel-like grid over the rows of a pure row model, on `@tanstack/react-table`
 * (headless: columns, headers and sizing) and `@tanstack/react-virtual` (rows). No grid library.
 *
 * - Cells are pure functions of their row and column. The selection, the active cell, the fill
 *   preview, the copied range and the editor are drawn by one overlay from arithmetic (row index ×
 *   row height, column offsets), so moving the selection renders no cell and is right for rows
 *   that are not mounted.
 * - Rows and columns are virtualized: a row renders the frozen columns and the columns in view
 *   (`columnWindow`), each placed on the CSS grid by its column number, and column widths are one
 *   CSS variable (`--grid-template`), so a resize renders no row.
 * - Frozen columns (`frozenColumns`) are sticky; the overlay cuts ranges at their edge.
 * - Column layout: the host's columns under a personal layout (`layout`, `resolveColumnLayout`):
 *   order, hidden and shown columns, widths and the frozen count. A header drags to move its column
 *   (past 5 px; across the frozen edge it freezes or unfreezes), the freeze line (shown on hover)
 *   drags to set the frozen count, a header's menu (right-click, Shift+F10) sorts, freezes, moves,
 *   hides, shows hidden columns and fits or resets the width, a double click on the resize edge
 *   fits it, and Alt+Shift+← and → move the active column. Every change is one `onLayoutChange`;
 *   the grid stores nothing.
 * - Sorting: the header menu, or Enter on a focused header, asks the host for a new order. A
 *   click sorts only where the host asks for it (`sortOnHeaderClick`, TE5 of one-table-engine.md:
 *   the PDF and builder tables; the Estimator keeps #654, no click sort): a click under the drag
 *   threshold cycles ascending, descending and off, Shift+click adds a level, and the header shows
 *   the sort mark.
 * - Keyboard focus is a hidden textarea at the active cell: typing goes into it and opens the
 *   editor with what was typed, and an input method composes there (shown over the cell) before
 *   the editor opens with the composed text. Copy, cut and paste are its native events, so the
 *   browser asks no clipboard permission; a paste that carries no data (older WebKit) is read from
 *   what it inserted.
 * - Every write (an inline edit, a paste, a fill, a delete, a replace) is one `GridEdit` through
 *   the adapter, which the host commits as one undoable mutation. A paste past the last row adds
 *   rows, and the selection follows the pasted rows by id wherever the view puts them.
 * - Choice cells (`choiceField`) edit through a `cmdk` Command list on a popover at the cell (the
 *   primitives the house `Command` and `Popover` are made of: the grid imports no app component),
 *   filtered by
 *   what is typed; yes/no cells (`booleanField`) draw a check box that a click, Space, F2 or a
 *   double click toggles (Space toggles every yes/no cell of the range to the active cell's
 *   opposite, one edit). A cell `mark` (`GridRow.marks`) draws the override dot with its tooltip.
 * - Formula cells (`GridField.formula`; opt-in, absent from grids that do not ask): typing `=`, or
 *   a text draft that becomes `=…`, opens the host's formula editor at the cell (widened past a
 *   narrow one), as do Enter, F2, a double click and a click to edit on a cell that holds a formula
 *   (`formulaOf`, shown with its `=`). Enter, Tab and Escape act as in the text editor, and the
 *   commit is one `GridEdit` whose value is a `GridFormulaValue` (`formula-edit.ts`). Quick math on
 *   the value over a formula cell (`*2`) writes the formula wrapped (`(F)*2`, CF6); a plain value
 *   replaces it. While the editor has a pointing handler (CF16), a press on another cell is offered
 *   to it and, taken, moves nothing.
 * - Keys: arrows, ⌘-arrows, Shift to extend, Tab and Enter (with Shift), Home and End (⌘ for the
 *   corners), Page Up and Down, ⌘A, F2 or a double click to edit, typing to replace, Escape,
 *   Delete, ⌘C, ⌘X, ⌘V, ⌘D and ⌘R (fill down and right), ⌘F (find and replace), ⌘Z and ⌘⇧Z (or
 *   ⌘Y), Shift+F10 or the context menu key for the cell menu, ⌘↵ for the row action if any.
 * - Accessibility: `grid`, `row`, `columnheader` and `gridcell` roles with row and column indexes
 *   (of the whole grid, so they stay right while virtualized), `aria-expanded` on group headers
 *   and expandable lines, `aria-selected` on rows in row selection mode, `aria-readonly` on cells
 *   that take no edits, and a polite live region naming the active cell.
 * - For the PDF and builder tables (`TE-1` of one-table-engine.md), each optional and absent from
 *   the Estimator's grids:
 *   - row selection mode (`rowSelection`, TE3): the host's set of row ids, drawn as a tint on the
 *     selected rows (a per-row flag, so a new selection renders only the rows it changes); a click
 *     moves the active cell and reports the row (⌘/Ctrl toggles, Shift extends), arrows report the
 *     row they reach, Shift+drag still selects a cell range for paste and fill, a right-click
 *     selects an unselected row first, copy with no cell range copies the selected rows, and
 *     `revealRowId` scrolls its row into view;
 *   - expandable lines (`GridRow.expandable`, `onToggleRow`): a chevron in the first column, and ←
 *     and → there; the host adds the `child` rows (a `child` row may open too);
 *   - sticky group headers (`stickyGroupHeaders`): the group header of the rows in view stays
 *     under the column header row until the next one pushes it up (a copy drawn sticky over its
 *     group's rows, so it costs no scroll handler);
 *   - a grid as tall as its rows (`fitHeight`), for tables stacked in one scrolling area: it
 *     scrolls only sideways and leaves showing a row to that area;
 *   - click to edit (`editOnClick`): a plain click on an editable cell opens its editor, and the
 *     editable cells show it (a field's hover look, a chevron on choice cells);
 *   - content over the columns (`topContent`), which scrolls away with the grid before the header
 *     sticks: a page of its own needs no second scroll area;
 *   - bands over the header (`GridColumn.band`) and a last column pinned at the right
 *     (`GridColumn.pinEnd`);
 *   - a row action (`rowAction`, "go to"): a narrow gutter before the columns, frozen at the
 *     left and not a column (the overlay and hit tests shift by its width, `lead`), with the
 *     action's icon button on the rows that have it; a click selects the row and runs it, and
 *     ⌘/Ctrl+Enter runs it for the active cell's row;
 *   - a row gutter (`rowGutter`, the Estimator's status column): in the same frozen track, a
 *     chevron cell (the tree's chevron moves there from the first column) and the host's status
 *     cell, with the host's header over them;
 *   - dimmed rows (`GridRow.dimmed`), `warning` and `title` cell marks, a link field (`linkField`:
 *     a click on the text or Enter calls `onActivateCell`), an empty state (`emptyText`), and
 *     `onRowPointerDown` so a host can drag rows out (the grid starts no range drag when the host
 *     prevents the default), and `onRowContextMenu` so a host's own context menu can serve a row.
 *     Rows carry `data-grid-row-id` and `data-grid-row-kind` (besides `data-row-id` and
 *     `data-grid-row`); the header strip, search, Columns and Export CSV are `GridToolbar`'s.
 *
 * Nothing here imports the model, estimates or designs: rows, columns and writes are the host's.
 */
import {
  type ColumnDef,
  type ColumnSizingState,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { overlayInsetStep, overlayOffsets } from './overlay-inset'
import { fitKind, measureEntries } from './fit-measure'
import { anchorScrollBy } from './row-anchor'
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Check, ChevronDown, ChevronRight, Crosshair, TriangleAlert } from 'lucide-react'
import { isElement, isHTMLElement } from '../../app-windows/dom-guards'
import { ownerWindow } from '../../app-windows/owner'
import { expandChange, type ExpandChange, isEmptyExpandChange } from '../lib/expand/levels'
import { type ExpandPress, type ExpandSource, useExpandScope } from '../lib/expand/scope'
import { RESIZE_HANDLE_X, RESIZE_LINE_AT_LEFT, RESIZE_LINE_AT_RIGHT } from '../lib/resize-handle'
import { useDeviceLayout } from '../lib/device-layout'
import { useTouchPointer } from '../lib/pointer-kind'
import { cn } from '../lib/utils'
import { type CellEditorHost, OpenCellEditor } from './cell-editors'
import { RangeHandles } from './range-handles'
import { dragRangeHandle, startTouchPress, type TouchPress } from './touch-gestures'
import { asksBlockedEdit, clickEditKind, isClickRelease, isPlainPress } from './click-edit'
import {
  applyGridExpandChange,
  gridExpandNodes,
  type GridExpandKeys,
  treeKeyStep,
} from './expand-keys'
import {
  buildClearPlan,
  buildCopy,
  buildFillPlan,
  buildPastePlan,
  buildRowsClearPlan,
  buildRowsCopy,
  type EditPlan,
  fillShortcutBounds,
  type GridData,
  parseClipboardRows,
  pastedRowIds,
  selectRows,
  skippedMessage,
  stashCopy,
} from './clipboard'
import {
  type GridColumn,
  type GridColumnBand,
  type GridFormulaPointHandler,
  reasonLabel,
} from './fields'
import { editCommit, editOpening, heldFormula, switchesToFormula } from './formula-edit'
import { FindBar } from './find-bar'
import { GridMenu, type GridMenuState } from './grid-menu'
import {
  cappedFrozenWidths,
  type ColumnWindow,
  cleanLayout,
  columnAtViewportX,
  columnBandSpans,
  columnSlotAtViewportX,
  columnSpan,
  columnWindow,
  type FitEntry,
  fitColumnWidth,
  fitEntries,
  groupStops,
  hideColumn,
  MIN_COLUMN_WIDTH,
  moveColumn,
  type PersonalGridLayout,
  columnHeaderHeight,
  gridHeaderHeight,
  pageRowCount,
  pinnedGroupHeader,
  resolveColumnLayout,
  revealColumn,
  revealRow,
  rowsHoldHeight,
  rowAtViewportY,
  rowSpan,
  showColumn,
  slotViewportX,
  visibleColumns,
  columnEdgeAtViewportX,
  columnEdgeViewportX,
} from './layout'
import {
  buildGridIndex,
  endpointAt,
  fillPreview,
  isSingleCell,
  type MoveKey,
  moveRange,
  rangeBounds,
  remapRange,
  selectAll,
  singleRange,
} from './range'
import { placeholderAfter } from './row-model'
import { rowIdSet, selectedRowIndexes } from './row-selection'
import {
  BANDED_FROZEN_STYLE,
  BANDED_LINE_STYLE,
  BODY_STYLE,
  bandedRows,
  COLUMN_HEADER_STYLE,
  DEFAULT_GRID_ROW_HEIGHT,
  FIGURES_FONT,
  FROZEN_SLOT_STYLE,
  type GridRowHeight,
  isNumericField,
  ROW_SLOT_STYLE,
  rowStyleVariables,
  slotOfRow,
} from './row-style'
import {
  createSelectionStore,
  type EditingState,
  type SelectionStore,
  useSelection,
} from './selection-store'
import type {
  CellAddress,
  CellRange,
  GridAdapter,
  GridCellMark,
  GridEdit,
  GridMenuItem,
  GridMenuTarget,
  GridRow,
  GridRowAction,
  GridRowGutter,
  GridRowSelection,
  GridRowStyle,
  RangeEndpoint,
} from './types'
import { usePointerDrag } from './use-pointer-drag'
import { cycleSort, type GridView, nextSort } from './view'

const NOT_AN_EDIT =
  '[data-grid-toggle], [data-grid-check], [data-grid-link], [data-grid-source-mark], [data-grid-row-action]'

/** The least row height on a phone or a tablet, in px. */
const HANDHELD_ROW_HEIGHT = 40
/** The share of a phone's or tablet's grid the frozen columns may cover. */
const HANDHELD_FROZEN_SHARE = 0.5
/** Narrower than this a tablet's grid keeps one frozen column. */
const HANDHELD_TWO_FROZEN_PX = 600

/** The default row height (`rowHeight` changes it per grid); the header strip has the same. */
export const GRID_ROW_HEIGHT = DEFAULT_GRID_ROW_HEIGHT
const FILL_AXIS_LOCK_PX = 4
const MOVE_KEYS = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
  'Enter',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])
const MOD_LABEL =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
const NO_ROWS: GridRow[] = []

/** Timings the grid reports for a harness; a host may ignore them. */
export type GridTiming = (
  name: 'copy' | 'paste-plan' | 'fill-plan' | 'clear-plan' | 'replace-plan',
  ms: number,
) => void

export interface DataGridProps {
  label: string
  rows: readonly GridRow[]
  /** The host's columns in its order (a view's); `layout` decides what shows and where. */
  columns: readonly GridColumn[]
  /** Columns the host can show beyond `columns` (the fields a view leaves out): Show hidden columns. */
  extraColumns?: readonly GridColumn[]
  adapter: GridAdapter
  /** The first N columns stay in place when the grid scrolls sideways (a layout may differ). */
  frozenColumns?: number
  /**
   * The person's layout over `columns`, with `onLayoutChange` taking each change; without
   * `onLayoutChange` the grid keeps its layout for as long as it lives.
   */
  layout?: PersonalGridLayout
  onLayoutChange?(layout: PersonalGridLayout): void
  /** The host's entries of a column header's menu, after the grid's (Edit view, Update view). */
  columnMenuItems?(columnId: string): GridMenuItem[]
  /** Collapses or expands a group (its header's `groupKey`). */
  onToggleGroup?(groupKey: string): void
  /** A short message for the user (skipped cells, a refused edit). */
  onMessage?(message: string): void
  /** A double click on a cell that takes no edit (a link-like cell: show its source). */
  onActivateCell?(row: GridRow, columnId: string): void
  /**
   * A click on a mark with `data-grid-source-mark` (`renderCellMark`): the press has selected the
   * cell, and the host opens what the mark tells. Absent: the mark only marks.
   */
  onCellSourceMark?(address: CellAddress): void
  /**
   * Typing, F2, a double click, a one-value paste or Delete on a line's single cell that takes no
   * edit: the host says why at the cell (its blocked card) instead of the grid refusing in silence.
   * Enter asks too, only when the column takes edits but this row's cell does not
   * (`column.editable` and not `isEditable`); elsewhere Enter moves down.
   */
  onBlockedEdit?(address: CellAddress): void
  /**
   * An inline edit the host refused (`applyEdit` not ok): true when the host showed the reason itself
   * (at the cell, ECS14); otherwise the grid passes it to `onMessage`.
   */
  onEditRefused?(address: CellAddress, reason: string): boolean
  /**
   * ECS7: a one-line strip under the open cell editor saying what typing will do, or null. `close`
   * shuts the editor without writing the draft (for a button in the strip that writes itself).
   * Memoise it; it is asked as the draft changes.
   */
  renderEditHint?(row: GridRow, columnId: string, draft: string, close: () => void): React.ReactNode
  /**
   * A mark the host draws before the cell's text; the grid knows nothing of what it means. The host
   * memoises this, or every row redraws. The Markups List works its marks out here, as a cell draws,
   * and keeps their presses from the grid. The workbook reads `GridCellMark.source` here and sets
   * `data-grid-source-mark` on the mark, so its click reaches `onCellSourceMark`.
   */
  renderCellMark?(row: GridRow, columnId: string): React.ReactNode
  /** The host's own entries of the cell context menu, after the grid's. */
  contextMenuItems?(target: GridMenuTarget): GridMenuItem[]
  /**
   * The line order the host applies (the view's `sort`), shown on the headers. With
   * `onSortChange` the header menu, or Enter on a focused header, asks for a new order (Shift adds a
   * level, see `nextSort`); the
   * host sorts, through the row model.
   */
  sort?: GridView['sort']
  onSortChange?(sort: NonNullable<GridView['sort']>): void
  onTiming?: GridTiming
  className?: string
  /** The selection changed (a host's inspector and selection sum follow it); null: none. */
  onSelectionChange?(range: CellRange | null): void
  /** A cell's editor opened (true) or closed, committed or canceled (a live document holds meanwhile). */
  onEditingChange?(editing: boolean): void
  /** Commands of the host: select a row, focus the grid, open find. */
  apiRef?: Ref<DataGridApi | null>
  /**
   * The look of each kind of row, as CSS variables on the grid's root; the house look where it
   * names nothing. Selection, the active cell, the editor and find stay house-styled. Pass a stable
   * object: a new one rewrites the variables.
   */
  rowStyle?: GridRowStyle
  /** Row height in px, also the header's: compact 24, normal 28 (default), comfortable 32. */
  rowHeight?: GridRowHeight
  /**
   * A click on a header sorts (`TE-0` of one-table-engine.md; needs `onSortChange`): under the drag
   * threshold it cycles ascending, descending and off (`cycleSort`), Shift+click adds a level, and
   * the header shows the sort mark (▲ or ▼, with the level when there are several). Default off:
   * the Estimator keeps #654 (no click sort, no mark).
   */
  sortOnHeaderClick?: boolean
  /**
   * Row selection mode: the host's selected rows, drawn with the row selection look, and its
   * activation callback. Absent: the grid selects cell ranges only, as before.
   */
  rowSelection?: GridRowSelection
  /**
   * A host search's hits: each of these rows is tinted, the current one more and outlined, as the
   * PDF's text hits. Absent: none.
   */
  foundRows?: GridFoundRows
  /**
   * A running action's preview over the rows: `added` rows are tinted, `removed` ones struck
   * through, and a `changed` row's cells that `before` names show the old value struck through,
   * then → and the new one. View only: the rows are the host's.
   */
  previewRows?: GridPreviewRows
  /** The chevron of an expandable line (`GridRow.expandable`), or ← and → on its first cell. */
  onToggleRow?(row: GridRow): void
  /**
   * The grid is a list of the expand and collapse keys: `[`, `]`, ⌘/Ctrl `[` and `]` act on its
   * group headers (with `onToggleGroup`) and expandable lines (with `onToggleRow`), always on the
   * whole table, whatever row the active cell is on. A grid with no such row still types the key
   * into its cell. An object says more than `true` can.
   */
  expandKeys?: boolean | GridExpandKeys
  /**
   * The group header of the rows in view stays under the column header row until the next one
   * pushes it up. Default off.
   */
  stickyGroupHeaders?: boolean
  /** Shown in the body when there are no rows (the columns stay). */
  emptyText?: string
  /**
   * Content under the rows, inside the grid's scroll area (the empty estimate's Next step card): as
   * wide as the grid while the columns scroll; takes its own keys and pointer, as `topContent`
   * does. Nothing over it moves when it comes or goes.
   */
  bottomContent?: React.ReactNode
  /**
   * Content above the column header, inside the grid's scroll area (the takeoff workbook's work
   * items): it scrolls away with the rows, then the header sticks, and the rows stay virtualized.
   * It stays as wide as the grid while the columns scroll, and takes its own keys and pointer.
   */
  topContent?: React.ReactNode
  /**
   * A bar between `topContent` and the column header (the takeoff workbook's table toolbar and
   * formula bar): it scrolls up with `topContent`, then sticks over the header, which sticks under
   * it. As wide as the grid while the columns scroll; takes its own keys and pointer.
   */
  stickyBar?: React.ReactNode
  /**
   * A bar over the top of the grid's scroll area (the estimate's selection bar), shown while
   * `content` is not null. The scroll area never changes size or place and no row moves on screen:
   * the bar overlays it, the column header sticks `height` lower under it, and a spacer of `height`
   * between the header and the rows, with the scroll moved by as much in the same frame, keeps the
   * first rows reachable (`overlay-inset.ts`). Never scrolls to show anything when it appears.
   * Opt-in; absent: none.
   */
  overlayBar?: { height: number; content: React.ReactNode }
  /**
   * `topContent` changing height leaves the rows where they stand on screen: the scroll takes the
   * change, with room added below the rows when they are too few to scroll. Off by default. A host
   * turns it on once its first read has settled, so what opens with the rows still shows.
   */
  keepRowsInPlace?: boolean
  /**
   * The rows on screen stay where they are when rows come or go above them: a new `rows` that
   * inserts or removes rows above the first fully visible one scrolls by their net height in the
   * same layout effect, before paint, so that row keeps its y; rows that come or go inside or below
   * the visible range simply appear or go. A change that reorders the rows that stay (a new sort or
   * grouping) keeps the scroll (`row-anchor.ts`). Opt-in; not with `fitHeight`.
   */
  anchorVisibleRows?: boolean
  /**
   * Room after the last row, CSS px, so the last rows scroll clear of a toolbar floating over the
   * grid's bottom (the PDF app's: the old schedule view's `pb-24`). Default none.
   */
  bottomInset?: number
  /**
   * The grid is as tall as its column header and rows (and the empty state, and a horizontal
   * scroll bar if the columns overflow): it scrolls only sideways, renders every row, and a
   * scrolling host around it (the Drawing index panel's tables, stacked in one scrolling area)
   * scrolls it; a revealed row (`revealRowId`, keys, `selectRow`) is scrolled into view there.
   * Sticky group headers do not pin (the grid never scrolls down). Room after the last row
   * belongs to the host's content then, not `bottomInset`. Default off: the grid fills its box.
   */
  fitHeight?: boolean
  /**
   * The grid renders no column header row (nor band row) of its own: the host draws the headings
   * above the grid (the schedule view's header grid). The rows then start at the grid's top, and
   * hit testing, scrolling a row into view, range and drag selection and the rows' places all
   * count no header. The header's sort, resize, freeze and column menus are the host's to offer.
   * Default off.
   */
  hideColumnHeader?: boolean
  /**
   * Click to edit (the PDF and builder tables, as their old always-shown inputs): a single plain
   * click on an editable cell selects as usual and, on release, opens its editor (a text cell's
   * input with its value, a choice cell's list); a click while editing commits and acts on the
   * new cell. A press with Shift, ⌘/Ctrl or Alt, one that becomes a drag (the host's row drag, a
   * range drag) and a click on a yes/no check box or a link open none. Editable cells show it:
   * a field's hover look on text cells, a chevron on choice cells. Default off (the Estimator:
   * a double click, F2 or typing edits).
   */
  editOnClick?: boolean
  /**
   * A press on a row's cell, before the grid acts on it: a host that starts a drag of its own
   * (the Markups List's rows onto a condition) calls `preventDefault`, and the grid then selects
   * as for a click but starts no range drag.
   */
  onRowPointerDown?(row: GridRow, event: PointerEvent<HTMLDivElement>): void
  /**
   * A right-click on a row's cell, before the grid's cell menu: a host whose own context menu
   * serves the row (the Markups List's markup menu) selects it its way and answers true; the grid
   * then only moves the active cell there and leaves the event alone (no default prevented, no cell
   * menu). Answering false keeps the grid's menu.
   */
  onRowContextMenu?(row: GridRow, event: React.MouseEvent<HTMLDivElement>): boolean
  /**
   * A row's own action, "go to" in the PDF and builder tables (with click to edit a click edits, so
   * going to a row's place gets a button of its own): a narrow gutter before the columns, frozen at
   * the left and not one of `columns` (ids, indexes, ranges, copy, CSV, the layout and Fit width
   * are unaffected), shows the action's icon button on the rows it `has`; muted until the row is
   * hovered or selected. A click selects the row (row selection mode) and moves the active cell
   * there, then runs it; it opens no editor and starts no drag. ⌘/Ctrl+Enter on the active cell
   * runs it too. Absent: no gutter (the Estimator).
   */
  rowAction?: GridRowAction
  /**
   * ⌘/Ctrl+Backspace or Delete: the host deletes the selected rows (the Estimator's Delete lines).
   * Delete alone clears the cells. Absent: the modified key does nothing.
   */
  onDeleteLines?(): void
  /**
   * The selection's colour: `amber` while the host reads keys as shortcuts, not typing (the
   * Estimator's `/` shortcut mode). Absent: the primary blue.
   */
  selectionTone?: 'amber'
  /**
   * The row gutter: the tree's chevron cell and the host's status cell in the frozen track before
   * the columns (after `rowAction`'s button), not one of `columns` and no stop for the active cell.
   * Absent: none.
   */
  rowGutter?: GridRowGutter
  /**
   * Space (no ⌘/Ctrl or Alt) before the grid acts on it: a host that takes the key (a check
   * column toggling the selected rows' checks, `useCheckColumn`) answers true, and the grid then
   * toggles no yes/no cell and types nothing. Absent: Space as before.
   */
  onSpaceKey?(): boolean
}

/** A running action's preview of rows (`DataGridProps.previewRows`), by row id. */
export interface GridPreviewRows {
  kinds: ReadonlyMap<string, GridPreviewKind>
  /** A changed row's old values by column id, only of the cells that changed. */
  before?: ReadonlyMap<string, Readonly<Record<string, unknown>>>
}

export type GridPreviewKind = 'added' | 'changed' | 'removed'

/** What a host can ask of its grid. */
/** A host search's hits on the grid (`DataGridProps.foundRows`), by row id. */
export interface GridFoundRows {
  ids: ReadonlySet<string>
  /** The hit stepped to; null before the first step. */
  current: string | null
}

/** Whether row `id` is a hit of `found`, and the current one. */
export const foundRowState = (
  found: GridFoundRows | undefined,
  id: string,
): 'hit' | 'current' | undefined =>
  !found || !found.ids.has(id) ? undefined : found.current === id ? 'current' : 'hit'

export interface DataGridApi {
  /** Selects the cell of `rowId` (the first column, or `columnId`) and scrolls it into view. */
  selectRow(rowId: string, columnId?: string): boolean
  /** Selects whole rows by id (an anchor at the first, the range over the last). */
  selectRows(rowIds: readonly string[]): boolean
  /** Selects nothing. */
  clearSelection(): void
  focus(): void
  /** The current selection. */
  range(): CellRange | null
  /** Opens the find and replace bar, as ⌘F does. */
  openFind(): void
  /** The cell of `rowId` and `columnId` on screen (to anchor a card at), or null when not drawn. */
  cellElement(rowId: string, columnId: string): HTMLElement | null
  /**
   * Selects the cell and opens its editor as Enter does (a formula cell's formula editor: a card's
   * Edit). False when the cell is not shown or takes no edit.
   */
  editCell(rowId: string, columnId: string): boolean
}

/** Enter from the last line goes on to the placeholder, over the footers and the total. */
function enterPastEnd(
  data: GridData,
  from: RangeEndpoint,
  key: string,
  shift: boolean,
  next: CellRange,
): CellRange {
  if (key !== 'Enter' || shift || data.rows[from.rowIndex]?.kind !== 'line') return next
  const placeholder = placeholderAfter(data.rows, from.rowIndex)
  if (placeholder === null) return next
  const at = endpointAt(data.index, placeholder, from.colIndex)
  return at ? singleRange(at) : next
}

const NO_LAYOUT: PersonalGridLayout = {}
/**
 * Pointer travel before a press on a header becomes a column drag; less is a click, which sorts
 * only with `sortOnHeaderClick` (else the header menu sorts). In row selection mode, too, a press
 * on a selected row that moves less than this is a click.
 */
const HEADER_DRAG_THRESHOLD_PX = 5
/**
 * An editable cell's look with click to edit (`editOnClick`): on hover a field's tint inside the
 * cell, as the old schedule view's inline inputs and select triggers (`hover:bg-primary-200/60`,
 * `rounded-sm`); a pseudo-element, so it needs no state and no wrapper.
 */
const CLICK_EDIT_CELL_CLASS =
  'group/edit before:pointer-events-none before:absolute before:inset-x-1 before:inset-y-[3px] before:rounded-sm before:transition-colors hover:before:bg-primary-200/60'
/** A cell's and a header's room beside the text: `px-2` and the right border. */
const CELL_PADDING_PX = 17
/** The first column's indent per row depth, as `GridRowView` draws it. */
const DEPTH_INDENT_PX = 12
/** The override dot and its margin (`size-1.5 mr-1.5`), a check box, a toggle's margin. */
const MARK_PX = 12
const CHECK_PX = 16
const TOGGLE_MARGIN_PX = 4
/** The warning icon and its gap (`size-3.5 mr-1`). */
const WARNING_PX = 18
/** What "3 sources" takes before a cell's value (`GridCellMark.sourceCount`). */
const SOURCE_COUNT_PX = 52
/** How strongly a tinted row (`GridRow.tint`) shows its colour. */
const TINT_PERCENT = 22
/** A row's tint as a background layer over its own colour. */
const tintWash = (color: string) => {
  const mixed = `color-mix(in srgb, ${color} ${TINT_PERCENT}%, transparent)`
  return `linear-gradient(${mixed}, ${mixed})`
}
/** The gap between a header's name and its sort mark (`gap-1`). */
const SORT_GAP_PX = 4
/** The row action's gutter (`rowAction`): a 14 px icon in a 24 px button and the right border. */
export const ROW_ACTION_GUTTER_PX = 26
/** The row gutter's chevron cell (`rowGutter.chevron`), px. */
export const ROW_GUTTER_CHEVRON_PX = 16
/** The row gutter's status cell (`rowGutter.renderStatus`) unless the host sets a width, px. */
export const ROW_GUTTER_STATUS_PX = 22

/** The frozen track before the columns: the row action's button, then the row gutter's cells. */
export function rowGutterWidth(
  rowAction: GridRowAction | undefined,
  rowGutter: GridRowGutter | undefined,
): number {
  return (
    (rowAction ? ROW_ACTION_GUTTER_PX : 0) +
    (rowGutter?.chevron ? ROW_GUTTER_CHEVRON_PX : 0) +
    (rowGutter?.renderStatus ? (rowGutter.width ?? ROW_GUTTER_STATUS_PX) : 0)
  )
}

/** A header drag in progress: the column, its drop slot and where the chip and line show. */
interface ColumnDrag {
  from: number
  slot: number
  header: string
  x: number
  y: number
  lineX: number
}

const sameWindow = (a: ColumnWindow, b: ColumnWindow) => a.start === b.start && a.end === b.end

/** How many times ⌘] goes on as rows open: past any real nesting, so a refusing host ends it. */
const MAX_EXPAND_PASSES = 16
/** How long rows the overlay bar moves take to slide there (`overlayBar`). */
const OVERLAY_SHIFT_MS = 120
/** A second press this soon after that move was aimed before it. */
const SHIFT_PRESS_MS = 500

/** A cell's corner source mark (`GridCellMark.source`), drawn by the host; not a count's. */
const cornerMarkOf = (mark: GridCellMark | undefined) =>
  mark?.sourceCount === undefined && mark?.source ? mark.source : null

/** The ids of the columns where some row has a corner source mark, sorted. */
export function cornerMarkColumns(rows: readonly GridRow[]): string[] {
  const ids = new Set<string>()
  for (const row of rows)
    if (row.marks)
      for (const [id, mark] of Object.entries(row.marks)) if (cornerMarkOf(mark)) ids.add(id)
  return [...ids].sort()
}

export function DataGrid(props: DataGridProps) {
  const { rows, adapter, onMessage, onTiming, onToggleGroup, onToggleRow, rowSelection } = props
  // The columns where some row has a corner source mark: every cell in them keeps the mark's room,
  // so a column's values line up whether their row has a mark or not. Keyed by the ids, so an edit
  // that changes no column's set redraws no row.
  const markColumnsKey = useMemo(() => cornerMarkColumns(rows).join('\u0000'), [rows])
  const markColumns = useMemo(
    () => new Set(markColumnsKey ? markColumnsKey.split('\u0000') : []),
    [markColumnsKey],
  )
  // ECS14 and ECS7: read when used, so a new callback rebuilds no handler.
  const onBlockedEditRef = useRef(props.onBlockedEdit)
  onBlockedEditRef.current = props.onBlockedEdit
  const onEditRefusedRef = useRef(props.onEditRefused)
  onEditRefusedRef.current = props.onEditRefused
  // Row selection mode (TE3): the host's selected ids as a set, and the callbacks read when used.
  const selectedIds = useMemo(
    () => rowIdSet(rowSelection?.selectedRowIds),
    [rowSelection?.selectedRowIds],
  )
  const rowSelectionRef = useRef(rowSelection)
  rowSelectionRef.current = rowSelection
  const selectedRef = useRef(selectedIds)
  selectedRef.current = selectedIds
  /** Reports a row to the host in row selection mode (never the placeholder). */
  const activateRow = useCallback((row: GridRow | undefined, shift: boolean, toggle: boolean) => {
    const selection = rowSelectionRef.current
    if (!selection || !row || row.kind === 'placeholder') return
    selection.onActivateRow(row, { shift, toggle })
  }, [])
  // The layout: the host's (with `onLayoutChange`), else the grid's own for its lifetime.
  const [ownLayout, setOwnLayout] = useState<PersonalGridLayout>(NO_LAYOUT)
  const { onLayoutChange } = props
  const layout = onLayoutChange ? (props.layout ?? NO_LAYOUT) : ownLayout
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const changeLayout = useCallback(
    (next: PersonalGridLayout) => {
      const clean = cleanLayout(next)
      if (onLayoutChange) onLayoutChange(clean)
      else setOwnLayout(clean)
    },
    [onLayoutChange],
  )
  const resolvedLayout = useMemo(
    () =>
      resolveColumnLayout(props.columns, layout, {
        extra: props.extraColumns,
        frozen: props.frozenColumns,
      }),
    [props.columns, props.extraColumns, props.frozenColumns, layout],
  )
  const columns = resolvedLayout.columns
  const device = useDeviceLayout()
  const phone = device === 'phone'
  const [view, setView] = useState({ scrollLeft: 0, width: 1600 })
  // A phone and a tablet's narrow pane keep one column in place: two would halve its width.
  const oneFrozen = phone || (device === 'tablet' && view.width < HANDHELD_TWO_FROZEN_PX)
  const frozen = oneFrozen ? Math.min(resolvedLayout.frozen, 1) : resolvedLayout.frozen
  const pinEnd = columns.length - 1 >= frozen && !!columns[columns.length - 1]?.pinEnd
  // A phone and a tablet get rows a finger can hit, and frozen columns that leave room to scroll.
  const handheld = device !== 'desktop'
  const touch = useTouchPointer()
  const rowHeight: number = Math.max(
    props.rowHeight ?? DEFAULT_GRID_ROW_HEIGHT,
    handheld ? HANDHELD_ROW_HEIGHT : 0,
  )
  // The row action's gutter (`rowAction`) and the row gutter (`rowGutter`): one frozen track, and
  // the columns start after it, everywhere x is reckoned.
  const lead = rowGutterWidth(props.rowAction, props.rowGutter)
  const hasBands = columns.some((column) => column.band)
  // The column header row: two lines where a column has a sub-header; the band row over it.
  const columnsHeaderHeight = columnHeaderHeight(columns, rowHeight)
  // None when the host draws its own header (`hideColumnHeader`): the rows start at the top.
  const showHeader = !props.hideColumnHeader
  const headerHeight = gridHeaderHeight(columns, rowHeight, !showHeader)
  // Where the rows start in the scroll area: under `topContent` and the header.
  const topRef = useRef<HTMLDivElement | null>(null)
  const [topHeight, setTopHeight] = useState(0)
  const hasTop = props.topContent !== undefined && props.topContent !== null
  // The sticky bar over the header (`stickyBar`): what stays over the rows is it and the header.
  const barRef = useRef<HTMLDivElement | null>(null)
  const [barMeasured, setBarHeight] = useState(0)
  const hasBar =
    props.stickyBar !== undefined && props.stickyBar !== null && props.stickyBar !== false
  const barHeight = hasBar ? barMeasured : 0
  const stuckHeight = headerHeight + barHeight
  // The host's bar over the scroll area (`overlayBar`): the header sticks under it, a spacer keeps
  // the first rows reachable, and the scroll takes the spacer, so no row moves unless it must
  // (`overlay-inset.ts`).
  const overlay = props.overlayBar
  const overlayHeight = overlay?.height ?? 0
  const overlayShown =
    !!overlay &&
    overlay.content !== undefined &&
    overlay.content !== null &&
    overlay.content !== false
  // Drawn with the bar from the start: nothing on screen to keep in place yet.
  const [spacerOn, setSpacerOn] = useState(overlayShown)
  const insets = overlayOffsets({
    top: hasTop ? topHeight : 0,
    inFlow: stuckHeight,
    height: overlayHeight,
    shown: overlayShown,
    spacer: !!overlay && spacerOn,
  })
  // What hides the rows' top on screen: the header, a sticky bar and the overlay bar while shown.
  const coveredHeight = insets.cover
  const rowsTop = insets.rowsTop
  const spacerHeight = overlay && spacerOn ? overlayHeight : 0
  useLayoutEffect(() => {
    const el = barRef.current
    if (!hasBar || !el) return
    setBarHeight(el.offsetHeight)
    const observer = new (ownerWindow(el).ResizeObserver)(() => setBarHeight(el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasBar])
  const scrollRef = useRef<HTMLDivElement | null>(null)
  // The scroll steps that keep the rows on screen where they are, in one layout effect before paint:
  // the overlay bar's spacer going in or out (`overlayBar`) and rows coming or going above the first
  // visible one (`anchorVisibleRows`). Both start from the scroll as it stood before the commit,
  // read while rendering (before the DOM changes and the browser clamps it: the spacer or rows
  // taken out at the bottom of the scroll would otherwise count twice), and set it once. Declared
  // before the overlay bar's own effect and the reveals, which then scroll from there.
  const anchorRows = !!props.anchorVisibleRows && !props.fitHeight
  const anchored = useRef<{ rows: readonly GridRow[]; rowsTop: number; cover: number } | null>(null)
  const overlayScroll = useRef(0)
  // How far the rows move on screen with the spacer's step, and when they last did.
  const overlayShift = useRef(0)
  const shiftedAt = useRef(Number.NEGATIVE_INFINITY)
  const committedSpacer = useRef(spacerOn)
  const scrollBefore = useRef<number | null>(null)
  if (
    (anchorRows && anchored.current && anchored.current.rows !== rows) ||
    committedSpacer.current !== spacerOn
  )
    scrollBefore.current = scrollRef.current?.scrollTop ?? null
  useLayoutEffect(() => {
    const last = anchored.current
    anchored.current = { rows, rowsTop, cover: coveredHeight }
    const spacerMoved = committedSpacer.current !== spacerOn
    committedSpacer.current = spacerOn
    const top = scrollBefore.current
    scrollBefore.current = null
    const el = scrollRef.current
    if (!el || top === null) return
    let by = 0
    if (anchorRows && last && last.rows !== rows)
      by += anchorScrollBy({
        before: last.rows.map((row) => row.id),
        after: rows.map((row) => row.id),
        scrollTop: top,
        rowsTop: last.rowsTop,
        cover: last.cover,
        rowHeight,
      })
    let shift = 0
    if (spacerMoved) {
      by += overlayScroll.current
      overlayScroll.current = 0
      shift = overlayShift.current
      overlayShift.current = 0
    }
    if (by || spacerMoved) el.scrollTop = Math.max(0, top + by)
    // Rows the bar moved (near the top) slide there rather than jump.
    const body = bodyRef.current
    if (!shift || !body) return
    shiftedAt.current = performance.now()
    if (ownerWindow(body).matchMedia('(prefers-reduced-motion: reduce)').matches) return
    body.animate([{ transform: `translateY(${-shift}px)` }, { transform: 'none' }], {
      duration: OVERLAY_SHIFT_MS,
      easing: 'ease-out',
    })
  })
  // The overlay bar shows or hides: the spacer goes in or out, and the scroll moves by as much in
  // the same frame (the effect above, in the commit that draws the spacer), before paint. Showing,
  // the active row stays under the header; hiding near the top, the rows move up into the gap.
  const overlayState = useRef({ shown: overlayShown, spacer: spacerOn, height: overlayHeight })
  overlayState.current = { shown: overlayShown, spacer: spacerOn, height: overlayHeight }
  const rowsStart = useRef({ top: 0, rowHeight })
  rowsStart.current = { top: hasTop ? topHeight : 0, rowHeight }
  const hasOverlay = !!overlay
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!hasOverlay || !el) return
    const { spacer, height } = overlayState.current
    // The active row's top under the header before the bar shows: the spacer is out, so the rows
    // start at `top` in the content and the header's bottom is at its height on screen.
    const at = store.get().range?.anchor
    const room = at
      ? rowsStart.current.top + at.rowIndex * rowsStart.current.rowHeight - el.scrollTop
      : undefined
    const step = overlayInsetStep(spacer, overlayShown, el.scrollTop, height, room)
    if (step.spacer === spacer) return
    overlayScroll.current += step.scrollBy
    overlayShift.current += step.shift
    setSpacerOn(step.spacer)
  }, [hasOverlay, overlayShown])
  // The bar stops short of the scroller's vertical scroll bar.
  const [overlayRight, setOverlayRight] = useState(0)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!hasOverlay || !el) return
    const measure = () => setOverlayRight(Math.max(0, el.offsetWidth - el.clientWidth))
    measure()
    const observer = new (ownerWindow(el).ResizeObserver)(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasOverlay])
  const rowsHoldRef = useRef<HTMLDivElement | null>(null)
  const keepRows = useRef(false)
  keepRows.current = !!props.keepRowsInPlace
  useLayoutEffect(() => {
    const el = topRef.current
    if (!hasTop || !el) return
    let last = el.getBoundingClientRect().height
    setTopHeight(el.offsetHeight)
    const observer = new (ownerWindow(el).ResizeObserver)(() => {
      const height = el.getBoundingClientRect().height
      const scroller = scrollRef.current
      const hold = rowsHoldRef.current
      if (keepRows.current && scroller && hold && height !== last) {
        const scrollTop = Math.max(0, scroller.scrollTop + height - last)
        hold.style.height = `${rowsHoldHeight(scrollTop, scroller.clientHeight, hold.offsetTop)}px`
        scroller.scrollTop = scrollTop
      }
      last = height
      setTopHeight(el.offsetHeight)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasTop])
  const gridId = useId()
  // The header row and the body: where Fit width measures texts as they draw.
  const headerRowRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const [store] = useState(createSelectionStore)
  const [finding, setFinding] = useState(false)
  const [menu, setMenu] = useState<GridMenuState | null>(null)
  // A column header's menu, and its Show hidden columns check list.
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number; columnId: string } | null>(
    null,
  )
  const [columnsMenu, setColumnsMenu] = useState<{ x: number; y: number } | null>(null)
  const [composing, setComposing] = useState(false)
  const composingRef = useRef(false)
  /** A paste whose event carried no data: its text arrives as an insertion into the input. */
  const pasteFallback = useRef(false)
  /** The rows of the last paste, selected once the host shows them (`selectRows`). */
  const pending = useRef<{ rowIds: string[]; left: number; right: number } | null>(null)

  // Headless columns: sizing from react-table (no rows: it never builds a row model). The layout's
  // widths, or a resize drag's while it lasts: one layout change when it ends.
  const [dragSizing, setDragSizing] = useState<ColumnSizingState | null>(null)
  const columnSizing = dragSizing ?? resolvedLayout.widths
  const sizingRef = useRef(columnSizing)
  sizingRef.current = columnSizing
  const columnDefs = useMemo<ColumnDef<GridRow>[]>(
    () =>
      columns.map((c) => ({
        id: c.id,
        header: c.header,
        size: c.width,
        minSize: MIN_COLUMN_WIDTH,
      })),
    [columns],
  )
  const table = useReactTable({
    data: NO_ROWS,
    columns: columnDefs,
    getCoreRowModel: getCoreRowModel(),
    columnResizeMode: 'onChange',
    state: { columnSizing },
    onColumnSizingChange: (updater) =>
      setDragSizing(typeof updater === 'function' ? updater(sizingRef.current) : updater),
  })
  const resizingColumnId = table.getState().columnSizingInfo.isResizingColumn || null
  const resizing = !!resizingColumnId
  // A body edge drag (`beginEdgeResize`) commits its own width when it ends.
  const edgeResizing = useRef(false)
  useEffect(() => {
    if (resizing || edgeResizing.current || !dragSizing) return
    const current = layoutRef.current
    changeLayout({ ...current, widths: { ...current.widths, ...dragSizing } })
    setDragSizing(null)
  }, [resizing, dragSizing, changeLayout])
  const headers = table.getHeaderGroups()[0]?.headers ?? []
  const sizes = headers.map((h) => h.getSize())
  const widths =
    handheld && !dragSizing
      ? cappedFrozenWidths(sizes, frozen, view.width * HANDHELD_FROZEN_SHARE - lead)
      : sizes
  const widthKey = widths.join(',')
  const offsets = useMemo(() => {
    const out = [0]
    for (const w of widthKey ? widthKey.split(',').map(Number) : [])
      out.push(out[out.length - 1] + w)
    return out
  }, [widthKey])
  const totalWidth = offsets[offsets.length - 1]

  const index = useMemo(
    () =>
      buildGridIndex(
        rows.map((r) => r.id),
        columns.map((c) => c.id),
      ),
    [rows, columns],
  )
  const data = useMemo<GridData>(
    () => ({ rows, columns, index, isEditable: (row, id) => adapter.isEditable(row, id) }),
    [rows, columns, index, adapter],
  )
  const dataRef = useRef(data)
  dataRef.current = data
  // Click to edit: the per-cell rule the rows draw the editable look from (one per adapter).
  const clickEditing = !!props.editOnClick || columns.some((column) => column.editOnClick)
  const clickEditable = useMemo(
    () =>
      clickEditing && !adapter.readOnly
        ? (row: GridRow, columnId: string) =>
            (!!props.editOnClick ||
              !!dataRef.current.columns.find((column) => column.id === columnId)?.editOnClick) &&
            adapter.isEditable(row, columnId)
        : undefined,
    [clickEditing, props.editOnClick, adapter],
  )

  // Keep the selection on its ids when rows or columns change; select the last paste's rows.
  useLayoutEffect(() => {
    const { range, copied } = store.get()
    const paste = pending.current
    const selected = paste ? selectRows(paste.rowIds, paste.left, paste.right, index) : null
    if (selected) {
      pending.current = null
      if (selected.elsewhere > 0)
        onMessage?.(
          `${selected.elsewhere.toLocaleString()} more pasted line${selected.elsewhere === 1 ? '' : 's'} went to other groups`,
        )
    }
    store.set({
      range: selected?.range ?? remapRange(range, index),
      copied: remapRange(copied, index),
    })
  }, [index, store, onMessage])

  // The columns in view, from the horizontal scroll; rows render only these and the frozen ones.
  const window = useMemo(
    () => columnWindow(offsets, view.scrollLeft, view.width - lead, frozen),
    [offsets, view, frozen, lead],
  )
  const windowRef = useRef(window)
  if (!sameWindow(windowRef.current, window)) windowRef.current = window
  const stableWindow = windowRef.current
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let last = { scrollLeft: el.scrollLeft, width: el.clientWidth }
    setView(last)
    const update = () => {
      if (el.scrollLeft === last.scrollLeft && el.clientWidth === last.width) return
      last = { scrollLeft: el.scrollLeft, width: el.clientWidth }
      // The window only changes now and then; the scroll offset matters only to frozen columns.
      setView((current) => {
        // Frozen columns and the row action's gutter cut the overlay at the scroll offset.
        if (frozen > 0 || lead > 0) return last
        const before = columnWindow(offsets, current.scrollLeft, current.width, 0)
        const after = columnWindow(offsets, last.scrollLeft, last.width, 0)
        return sameWindow(before, after) ? current : last
      })
    }
    el.addEventListener('scroll', update, { passive: true })
    const observer = new (ownerWindow(el).ResizeObserver)(update)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [offsets, frozen, lead])

  // The frozen edge's shadow: one element beside the scroller, on the edge of the frozen columns,
  // shown as the columns scroll under them (full after `EDGE_SHADOW_FADE_PX`). Written to the DOM
  // on scroll, so scrolling renders nothing; from under `topContent` (while in view) to the rows' end.
  const edgeShadowRef = useRef<HTMLDivElement | null>(null)
  const frozenEdge = frozen > 0 ? lead + offsets[frozen] : 0
  useLayoutEffect(() => {
    const el = scrollRef.current
    const shadow = edgeShadowRef.current
    if (!el || !shadow) return
    const paint = () => {
      const band = rowsBand(el, topRef.current, bodyRef.current)
      shadow.style.left = `${el.offsetLeft + frozenEdge}px`
      shadow.style.top = `${band.top}px`
      shadow.style.height = `${band.height}px`
      shadow.style.opacity = String(Math.min(el.scrollLeft / EDGE_SHADOW_FADE_PX, 1))
    }
    paint()
    el.addEventListener('scroll', paint, { passive: true })
    const observer = new (ownerWindow(el).ResizeObserver)(paint)
    observer.observe(el)
    if (topRef.current) observer.observe(topRef.current)
    if (bodyRef.current) observer.observe(bodyRef.current)
    return () => {
      el.removeEventListener('scroll', paint)
      observer.disconnect()
    }
  }, [frozenEdge])

  const fitHeight = !!props.fitHeight
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    // As tall as its rows (`fitHeight`): every row shows, from the first render on.
    overscan: fitHeight ? Math.max(12, rows.length) : 12,
    scrollMargin: rowsTop,
  })
  // A new height measures every row again (the virtualizer keeps its sizes otherwise).
  const measuredHeight = useRef(rowHeight)
  useLayoutEffect(() => {
    if (measuredHeight.current === rowHeight) return
    measuredHeight.current = rowHeight
    virtualizer.measure()
  }, [virtualizer, rowHeight])

  const focusGrid = useCallback(() => inputRef.current?.focus({ preventScroll: true }), [])

  /**
   * Excel's Tab-then-Enter: Enter after a run of Tabs goes to the next row in the column the run
   * started from (typing a line across its columns, then Enter for the next line).
   */
  const tabColumn = useRef<number | null>(null)
  const tabReturn = useCallback((key: string, fromCol: number, next: CellRange): CellRange => {
    if (key === 'Tab') {
      tabColumn.current ??= fromCol
      return next
    }
    const col = tabColumn.current
    tabColumn.current = null
    if (key !== 'Enter' || col === null) return next
    const at = endpointAt(dataRef.current.index, next.anchor.rowIndex, col)
    return at ? singleRange(at) : next
  }, [])

  const stickyGroups = !!props.stickyGroupHeaders
  /**
   * Scrolls the cell at (row, column) into view, by arithmetic; a column below 0 only the row.
   * As tall as its rows (`fitHeight`), the grid asks the host's scrolling area to show the row
   * (`scrollIntoView`, nearest), keeping its own sideways scroll for the column.
   */
  const reveal = useCallback(
    (rowIndex: number, colIndex: number) => {
      const el = scrollRef.current
      if (!el) return
      if (fitHeight) {
        const left = el.scrollLeft
        el.querySelector<HTMLElement>(
          `[data-grid-row][aria-rowindex="${rowIndex + 2}"]`,
        )?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        el.scrollLeft = left
      } else {
        const top =
          revealRow(
            rowIndex,
            el.scrollTop - (rowsTop - coveredHeight),
            el.clientHeight,
            rowHeight,
            coveredHeight,
            stickyGroups ? 1 : 0,
          ) +
          (rowsTop - coveredHeight)
        if (top !== el.scrollTop) el.scrollTop = top
      }
      if (colIndex < 0) return
      // A pinned last column is always in view, and the others stop short of it.
      if (pinEnd && colIndex === columns.length - 1) return
      const left = revealColumn(
        offsets,
        colIndex,
        el.scrollLeft,
        el.clientWidth - lead - (pinEnd ? (widths[columns.length - 1] ?? 0) : 0),
        frozen,
      )
      if (left !== el.scrollLeft) el.scrollLeft = left
    },
    [
      offsets,
      frozen,
      rowHeight,
      coveredHeight,
      rowsTop,
      stickyGroups,
      fitHeight,
      lead,
      pinEnd,
      widths,
      columns.length,
    ],
  )

  const timed = useCallback(
    <T,>(name: Parameters<GridTiming>[0], run: () => T): T => {
      const start = performance.now()
      const out = run()
      onTiming?.(name, performance.now() - start)
      return out
    },
    [onTiming],
  )

  /** Runs an edit plan: one write, the skipped cells in one message, the selection on the result. */
  const runPlan = useCallback(
    (plan: EditPlan) => {
      const { edit, skipped } = plan
      let newRowIds: string[] = []
      const before = dataRef.current
      if (edit.updates.length > 0 || edit.newRows.length > 0) {
        const result = adapter.applyEdit(edit)
        if (!result.ok) {
          onMessage?.(result.reason)
          return
        }
        newRowIds = result.newRowIds ?? []
      }
      const message = skippedMessage(skipped, reasonLabel)
      if (message) onMessage?.(message)
      const b = plan.selection
      if (edit.kind === 'paste') {
        // The pasted rows by id: a grouped or sorted view may put them anywhere.
        pending.current = {
          rowIds: pastedRowIds(plan, before, newRowIds),
          left: b.left,
          right: b.right,
        }
      }
      const current = dataRef.current.index
      const end = (r: number, c: number) =>
        r < current.rowIds.length
          ? endpointAt(current, r, c)
          : { rowId: '', columnId: current.columnIds[c] ?? '', rowIndex: r, colIndex: c }
      const anchor = end(b.top, b.left)
      const focus = end(b.bottom, b.right)
      if (anchor && focus) store.set({ range: { anchor, focus }, copied: null })
    },
    [adapter, onMessage, store],
  )

  /**
   * ECS14 for a single cell's paste or Delete, and Enter: when the range is one line cell that takes
   * no edit, the host's blocked card opens there (true). `forRow` (Enter) asks only for a cell
   * blocked for this row: a column that never takes edits (a computed Total) leaves Enter moving.
   */
  const openBlocked = useCallback(
    (range: CellRange, forRow = false) => {
      const onBlocked = onBlockedEditRef.current
      if (!onBlocked || adapter.readOnly || !isSingleCell(range)) return false
      const { rows: currentRows, columns: currentColumns } = dataRef.current
      const row = currentRows[range.anchor.rowIndex]
      const column = currentColumns[range.anchor.colIndex]
      const editable = (r: GridRow, id: string) => adapter.isEditable(r, id)
      if (!row || !column || !asksBlockedEdit(row, column, editable, forRow)) return false
      onBlocked({ rowId: row.id, columnId: column.id })
      return true
    },
    [adapter],
  )

  const paste = useCallback(
    (text: string, html: string) => {
      const range = store.get().range
      if (!range || (!text && !html) || adapter.readOnly) return
      const source = parseClipboardRows(text, html)
      // One value onto one blocked cell: its card says why, as typing does (ECS14).
      if (source.length === 1 && source[0]?.length === 1 && openBlocked(range)) return
      const plan = timed('paste-plan', () => buildPastePlan(source, range, dataRef.current))
      runPlan(plan)
    },
    [adapter, openBlocked, runPlan, store, timed],
  )

  const clear = useCallback(() => {
    const range = store.get().range
    if (range && !adapter.readOnly)
      runPlan(timed('clear-plan', () => buildClearPlan(range, dataRef.current)))
  }, [adapter, runPlan, store, timed])

  // Copy, cut and paste: the native events of the focused input.
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    const onCopy = (e: ClipboardEvent) => {
      if (store.get().editing) return
      e.preventDefault()
      const range = store.get().range
      // Row selection mode with no cell range: the selected rows, every column shown.
      const current = dataRef.current
      const rowIndexes =
        rowSelectionRef.current && (!range || isSingleCell(range))
          ? selectedRowIndexes(current.rows, selectedRef.current)
          : []
      if (rowIndexes.length > 0 && e.clipboardData) {
        const start = performance.now()
        const right = current.columns.length - 1
        const { tsv, html, rows: payloads } = buildRowsCopy(rowIndexes, 0, right, current)
        e.clipboardData.setData('text/plain', tsv)
        e.clipboardData.setData('text/html', html)
        stashCopy(tsv, payloads)
        onTiming?.('copy', performance.now() - start)
        // A cut clears the rows' editable cells as one edit; the selection stays on the rows.
        if (e.type === 'cut' && !adapter.readOnly) {
          const plan = timed('clear-plan', () => buildRowsClearPlan(rowIndexes, 0, right, current))
          const result = plan.edit.updates.length ? adapter.applyEdit(plan.edit) : null
          if (result && !result.ok) onMessage?.(result.reason)
        }
      } else if (range && e.clipboardData) {
        const start = performance.now()
        const { tsv, html, rows: payloads } = buildCopy(range, current)
        e.clipboardData.setData('text/plain', tsv)
        e.clipboardData.setData('text/html', html)
        stashCopy(tsv, payloads)
        onTiming?.('copy', performance.now() - start)
        store.set({ copied: range })
        if (e.type === 'cut') clear()
      }
      input.value = ''
    }
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      const html = e.clipboardData?.getData('text/html') ?? ''
      if (!text && !html) {
        // No data on the event: let the input take the text and read it there (onInput).
        pasteFallback.current = true
        input.value = ''
        return
      }
      e.preventDefault()
      input.value = ''
      paste(text, html)
    }
    input.addEventListener('copy', onCopy)
    input.addEventListener('cut', onCopy)
    input.addEventListener('paste', onPaste)
    return () => {
      input.removeEventListener('copy', onCopy)
      input.removeEventListener('cut', onCopy)
      input.removeEventListener('paste', onPaste)
    }
  }, [adapter, clear, onMessage, onTiming, paste, store, timed])

  /**
   * Toggles the yes/no cells of `range` that take edits to the opposite of the active cell's value,
   * as one edit; false when none does.
   */
  const toggleCells = useCallback(
    (range: CellRange) => {
      const { rows: currentRows, columns: currentColumns } = dataRef.current
      if (adapter.readOnly) return false
      const anchorRow = currentRows[range.anchor.rowIndex]
      const anchorColumn = currentColumns[range.anchor.colIndex]
      if (!anchorRow || anchorColumn?.field.type !== 'boolean') return false
      const next = anchorRow.values[anchorColumn.id] !== true
      const b = rangeBounds(range)
      const updates: GridEdit['updates'] = []
      for (let r = b.top; r <= b.bottom; r++) {
        const row = currentRows[r]
        if (!row || row.kind === 'placeholder') continue
        for (let c = b.left; c <= b.right; c++) {
          const column = currentColumns[c]
          if (column?.field.type !== 'boolean' || !column.editable) continue
          if (!adapter.isEditable(row, column.id)) continue
          updates.push({ rowId: row.id, columnId: column.id, value: next })
        }
      }
      if (!updates.length) return false
      const result = adapter.applyEdit({ kind: 'edit', updates, newRows: [] })
      if (!result.ok) onMessage?.(result.reason)
      return true
    },
    [adapter, onMessage],
  )

  const startEdit = useCallback(
    (range: CellRange, initial: string | null) => {
      const { rows: currentRows, columns: currentColumns } = dataRef.current
      const row = currentRows[range.anchor.rowIndex]
      const column = currentColumns[range.anchor.colIndex]
      if (!row || !column || adapter.readOnly) return false
      const editable =
        row.kind === 'placeholder'
          ? column.editable
          : column.editable && adapter.isEditable(row, column.id)
      if (!editable) {
        // ECS14: the host says why at the cell; the key is taken, so it types nowhere else.
        if (row.kind === 'line' && onBlockedEditRef.current) {
          onBlockedEditRef.current({ rowId: row.id, columnId: column.id })
          return true
        }
        return false
      }
      // A yes/no cell toggles rather than opening an editor (typing "x" or "no" still edits).
      if (column.field.type === 'boolean' && initial === null && row.kind !== 'placeholder')
        return toggleCells(singleRange(range.anchor))
      // Formula cells (`GridField.formula`): `=` opens the host's editor, as does a held formula.
      const opening = editOpening(column.field, row, column.id, initial)
      if (opening.kind === 'refused') {
        onMessage?.(opening.reason)
        return true
      }
      const editing: EditingState = {
        rowId: row.id,
        columnId: column.id,
        initial: opening.initial,
        typed: initial !== null,
        ...(opening.kind === 'formula' && { formula: true }),
      }
      store.set({ range: singleRange(range.anchor), editing })
      return true
    },
    [adapter, onMessage, store, toggleCells],
  )

  /** The range to act on, or the first cell when there is none yet. */
  const rangeOrFirst = useCallback(() => {
    const state = store.get()
    if (state.range) return state.range
    const first = endpointAt(dataRef.current.index, 0, 0)
    if (!first) return null
    const range = singleRange(first)
    store.set({ range })
    return range
  }, [store])

  const fill = useCallback(
    (direction: 'down' | 'right') => {
      const range = store.get().range
      if (!range || adapter.readOnly) return
      const bounds = fillShortcutBounds(range, direction)
      if (bounds)
        runPlan(
          timed('fill-plan', () => buildFillPlan(bounds.source, bounds.preview, dataRef.current)),
        )
    },
    [adapter, runPlan, store, timed],
  )

  /** Copy or cut from the menu: the input's own copy command, as ⌘C would run it. */
  const copyCommand = useCallback(
    (cut: boolean) => {
      const input = inputRef.current
      if (!input) return
      focusGrid()
      input.value = ' '
      input.select()
      if (!input.ownerDocument.execCommand(cut ? 'cut' : 'copy'))
        onMessage?.(`Press ${MOD_LABEL}${cut ? 'X' : 'C'} to ${cut ? 'cut' : 'copy'}`)
      input.value = ''
    },
    [focusGrid, onMessage],
  )
  const pasteCommand = useCallback(async () => {
    focusGrid()
    try {
      const text = await navigator.clipboard.readText()
      paste(text, '')
    } catch {
      onMessage?.(`Press ${MOD_LABEL}V to paste`)
    }
  }, [focusGrid, onMessage, paste])

  const openMenu = useCallback(
    (x: number, y: number) => {
      const range = store.get().range
      const current = dataRef.current
      if (!range) return
      const row = current.rows[range.anchor.rowIndex]
      const column = current.columns[range.anchor.colIndex]
      if (!row || !column) return
      const readOnly = !!adapter.readOnly
      const items: GridMenuItem[] = [
        {
          id: 'cut',
          label: 'Cut',
          shortcut: `${MOD_LABEL}X`,
          disabled: readOnly,
          onSelect: () => copyCommand(true),
        },
        {
          id: 'copy',
          label: 'Copy',
          shortcut: `${MOD_LABEL}C`,
          onSelect: () => copyCommand(false),
        },
        {
          id: 'paste',
          label: 'Paste',
          shortcut: `${MOD_LABEL}V`,
          disabled: readOnly,
          onSelect: () => void pasteCommand(),
        },
        {
          id: 'fill-down',
          label: 'Fill down',
          shortcut: `${MOD_LABEL}D`,
          disabled: readOnly,
          separator: true,
          onSelect: () => fill('down'),
        },
        {
          id: 'fill-right',
          label: 'Fill right',
          shortcut: `${MOD_LABEL}R`,
          disabled: readOnly,
          onSelect: () => fill('right'),
        },
        {
          id: 'clear',
          label: 'Clear contents',
          shortcut: 'Delete',
          disabled: readOnly,
          onSelect: clear,
        },
        {
          id: 'find',
          label: 'Find and replace…',
          shortcut: `${MOD_LABEL}F`,
          separator: true,
          onSelect: () => setFinding(true),
        },
      ]
      const extra = props.contextMenuItems?.({ row, columnId: column.id, range }) ?? []
      if (extra.length > 0) extra[0] = { ...extra[0], separator: true }
      setHeaderMenu(null)
      setColumnsMenu(null)
      setMenu({ x, y, items: [...items, ...extra] })
    },
    [adapter, clear, copyCommand, fill, pasteCommand, props.contextMenuItems, store],
  )
  const closeMenu = useCallback(() => {
    setMenu(null)
    focusGrid()
  }, [focusGrid])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const fromInput = e.target === inputRef.current
    if (!fromInput && e.target !== scrollRef.current) return
    // An input method is composing in the input: its keys are its own.
    if (e.nativeEvent.isComposing || e.key === 'Process' || e.keyCode === 229) return
    const mod = e.metaKey || e.ctrlKey
    const state = store.get()
    const current = dataRef.current
    if (mod && !e.altKey) {
      const key = e.key.toLowerCase()
      if (key === 'z' || key === 'y') {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) adapter.redo()
        else adapter.undo()
        return
      }
      if (key === 'a') {
        e.preventDefault()
        store.set({ range: selectAll(current.index) })
        return
      }
      if (key === 'f') {
        e.preventDefault()
        setFinding(true)
        return
      }
      if ((key === 'c' || key === 'x' || key === 'v') && state.range) {
        // Let the browser deliver the event to the input (WebKit copies only with a selection).
        const input = inputRef.current
        if (!input) return
        if (!fromInput) focusGrid()
        input.value = key === 'v' ? '' : ' '
        input.select()
        return
      }
      if ((key === 'd' || key === 'r') && state.range) {
        e.preventDefault()
        fill(key === 'd' ? 'down' : 'right')
        return
      }
    }
    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault()
      const range = rangeOrFirst()
      const el = scrollRef.current
      if (!range || !el) return
      const rect = el.getBoundingClientRect()
      const span = columnSpan(
        offsets,
        range.anchor.colIndex,
        range.anchor.colIndex,
        el.scrollLeft,
        frozen,
        lead,
      )
      openMenu(
        rect.left + (span?.left ?? 0) - el.scrollLeft + 8,
        rect.top + rowsTop + (range.anchor.rowIndex + 1) * rowHeight - el.scrollTop,
      )
      return
    }
    // With no selection yet, keys start from the first cell.
    const range =
      state.range ?? (MOVE_KEYS.has(e.key) || e.key.length === 1 ? rangeOrFirst() : null)
    if (!range) return
    // ⌘/Ctrl+Enter runs the active row's action (`rowAction`); without one it moves as Enter.
    if (e.key === 'Enter' && mod && !e.altKey && !e.shiftKey && props.rowAction) {
      e.preventDefault()
      runRowAction(range.anchor.rowIndex)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      store.set({ range: isSingleCell(range) ? range : singleRange(range.anchor), copied: null })
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      // ⌘/Ctrl with it: the host deletes the selected rows (`onDeleteLines`); never a clear.
      if (mod && !e.altKey && !e.shiftKey) {
        if (!adapter.readOnly) props.onDeleteLines?.()
        return
      }
      // Row selection mode: the host deletes the selected rows' items when it asks to.
      const onDeleteRows = rowSelectionRef.current?.onDeleteRows
      if (onDeleteRows && isSingleCell(range)) onDeleteRows()
      // Delete on one blocked cell: its card says why, as typing does (ECS14).
      else if (!openBlocked(range)) clear()
      return
    }
    if (e.key === 'F2') {
      e.preventDefault()
      startEdit(range, null)
      return
    }
    if (e.key === ' ' && !mod && !e.altKey && !state.editing && props.onSpaceKey?.()) {
      e.preventDefault()
      return
    }
    if (e.key === ' ' && !mod && !e.altKey && toggleCells(range)) {
      e.preventDefault()
      return
    }
    const row = current.rows[range.anchor.rowIndex]
    // Tree keys on the first column (ECS6 of estimate-cell-sources.md): ← closes an open group
    // header or expandable line, else selects the closest visible parent row (a group header or
    // the line it is under); → opens a closed one, else moves one cell right as anywhere else.
    if (
      row &&
      (onToggleGroup || onToggleRow) &&
      !e.shiftKey &&
      !e.altKey &&
      !mod &&
      range.anchor.colIndex === 0 &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
      const step = treeKeyStep(current.rows, range.anchor.rowIndex, e.key === 'ArrowLeft', {
        groups: !!onToggleGroup,
        lines: !!onToggleRow,
      })
      if (step?.kind === 'toggle') {
        e.preventDefault()
        if (row.kind === 'group-header') onToggleGroup?.(row.groupKey as string)
        else onToggleRow?.(row)
        return
      }
      if (step?.kind === 'parent') {
        const ep = endpointAt(current.index, step.index, 0)
        if (ep) {
          e.preventDefault()
          store.set({ range: singleRange(ep) })
          reveal(step.index, 0)
          activateRow(current.rows[step.index], false, false)
          return
        }
      }
    }
    // Enter on a link cell follows the link (`linkField`).
    const activeColumn = current.columns[range.anchor.colIndex]
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !mod &&
      !e.altKey &&
      activeColumn?.field.type === 'link' &&
      row &&
      isLinkCell(row, activeColumn) &&
      props.onActivateCell
    ) {
      e.preventDefault()
      props.onActivateCell(row, activeColumn.id)
      return
    }
    // Alt+Shift+← and → move the active cell's column.
    if (e.altKey && e.shiftKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      const c = range.anchor.colIndex
      moveColumnTo(c, e.key === 'ArrowLeft' ? c - 1 : c + 2)
      return
    }
    // ECS14 (amended): Enter on a cell blocked for this row (a locked line, a book item's code)
    // opens its card; on a column that never takes edits it moves down as on any cell.
    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey && openBlocked(range, true)) {
      e.preventDefault()
      tabColumn.current = null
      return
    }
    if (MOVE_KEYS.has(e.key)) {
      e.preventDefault()
      const pageRows = pageRowCount(scrollRef.current?.clientHeight ?? 0, rowHeight)
      const next = tabReturn(
        e.key,
        range.anchor.colIndex,
        enterPastEnd(
          current,
          range.anchor,
          e.key,
          e.shiftKey,
          moveRange(range, e.key as MoveKey, { shift: e.shiftKey, mod, pageRows }, current.index),
        ),
      )
      store.set({ range: next })
      reveal(next.focus.rowIndex, next.focus.colIndex)
      // Row selection mode: the row the keys reached is activated (Shift extends to it).
      const from = e.shiftKey ? range.focus.rowIndex : range.anchor.rowIndex
      const to = e.shiftKey ? next.focus.rowIndex : next.anchor.rowIndex
      if (to !== from) activateRow(current.rows[to], e.shiftKey, false)
      return
    }
    // Type to replace: a key typed into the input opens the editor with it (onInput); a key on the
    // grid itself (the input lost focus) opens it here.
    if (!fromInput && e.key.length === 1 && !mod && !e.altKey) {
      if (startEdit(range, e.key)) e.preventDefault()
    }
  }

  /** Text typed (or, with no paste data, pasted) into the input. */
  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const input = e.currentTarget
    const native = e.nativeEvent as InputEvent
    if (composingRef.current || native.isComposing) return
    const text = input.value
    input.value = ''
    if (pasteFallback.current || native.inputType === 'insertFromPaste') {
      pasteFallback.current = false
      paste(text, '')
      return
    }
    const range = rangeOrFirst()
    if (text.trim() !== '' || text === ' ') if (range) startEdit(range, text)
  }

  const onCompositionStart = () => {
    composingRef.current = true
    setComposing(true)
    rangeOrFirst()
  }
  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = false
    setComposing(false)
    const input = e.currentTarget
    const text = input.value || e.data
    input.value = ''
    const range = store.get().range
    if (text && range) startEdit(range, text)
  }

  /** The cell under a viewport point, by arithmetic (right during autoscroll). */
  const cellAt = useCallback(
    (x: number, y: number) => {
      const el = scrollRef.current
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const row = rowAtViewportY(y - rect.top, el.scrollTop, rowHeight, rowsTop)
      const col = columnAtViewportX(
        offsets,
        x - rect.left - lead,
        el.scrollLeft,
        frozen,
        pinEnd
          ? { width: widths[columns.length - 1] ?? 0, viewport: el.clientWidth - lead }
          : undefined,
      )
      const { index: current } = dataRef.current
      return {
        rowIndex: Math.max(0, Math.min(current.rowIds.length - 1, row)),
        colIndex: Math.max(0, Math.min(current.columnIds.length - 1, col)),
      }
    },
    [offsets, frozen, rowHeight, rowsTop, lead, pinEnd, widths, columns.length],
  )

  const beginDrag = usePointerDrag(scrollRef)

  // --- Column layout ---
  const [announcement, setAnnouncement] = useState('')
  const [columnDrag, setColumnDrag] = useState<ColumnDrag | null>(null)
  const [freezeDrag, setFreezeDrag] = useState<{ slot: number; lineX: number } | null>(null)

  /**
   * Moves the column at `from` to the gap `slot` (see `moveColumn`; only a drag is `crossing`, so
   * the keyboard and the menu keep the frozen count): one layout change; the selection collapses
   * to the active cell, which stays on its column, and the move is announced.
   */
  const moveColumnTo = useCallback(
    (from: number, slot: number, crossing = false) => {
      const ids = columns.map((column) => column.id)
      const moved = moveColumn(ids, from, slot, frozen, crossing)
      if (moved.order.every((id, i) => id === ids[i]) && moved.frozen === frozen) return
      const current = layoutRef.current
      const range = store.get().range
      if (range) store.set({ range: singleRange(range.anchor) })
      changeLayout({
        ...current,
        order: moved.order,
        ...(moved.frozen !== frozen ? { frozen: moved.frozen } : {}),
      })
      setAnnouncement(
        `Moved ${columns[from]?.header ?? 'column'} to column ${moved.index + 1} of ${ids.length}`,
      )
    },
    [columns, frozen, store, changeLayout],
  )

  const setFrozen = useCallback(
    (count: number) =>
      changeLayout({
        ...layoutRef.current,
        frozen: Math.max(0, Math.min(count, columns.length - 1)),
      }),
    [columns.length, changeLayout],
  )

  const setWidth = useCallback(
    (columnId: string, width: number | null) => {
      const current = layoutRef.current
      const widths = { ...current.widths }
      if (width === null) delete widths[columnId]
      else widths[columnId] = Math.max(MIN_COLUMN_WIDTH, Math.round(width))
      changeLayout({ ...current, widths })
    },
    [changeLayout],
  )

  /**
   * Fit width: the widest of the header and the values of the rows the grid holds, each measured
   * in the font, size, weight and figures its cell draws with, plus the cell's padding, indent and
   * marks, as `GridRowView` lays them out; with `sortOnHeaderClick`, the header's sort mark too.
   */
  const sortMarks = !!props.sortOnHeaderClick
  const { sort: currentSort } = props
  const fitWidth = useCallback(
    (columnId: string) => {
      const c = columns.findIndex((column) => column.id === columnId)
      const column = columns[c]
      const body = bodyRef.current
      // Without a header row of its own (`hideColumnHeader`), the header's look measures in the body.
      const header = headerRowRef.current ?? body
      if (!column || !header || !body) return
      const measure = (entries: readonly FitEntry[]) => measureEntries(entries, header, body)
      const numeric = isNumericField(column.field.type)
      const toggles = c === 0 && !!onToggleGroup
      const rowToggles = c === 0 && !!onToggleRow
      const mark = sortMarks ? sortMark(currentSort, column.id) : ''
      const markWidth = mark
        ? SORT_GAP_PX + measure([{ text: mark, kind: 'sort-mark', extra: 0 }])[0]
        : 0
      // A column some row marks keeps the mark's room on every cell (`cornerMarkColumns`).
      const keepsMarkRoom = cornerMarkColumns(dataRef.current.rows).includes(column.id)
      function* entries(): Generator<FitEntry> {
        yield {
          text: column.subHeader ? `${column.header} ${column.subHeader}` : column.header,
          kind: 'header',
          extra: CELL_PADDING_PX + markWidth,
        }
        for (const row of dataRef.current.rows) {
          if (row.kind === 'placeholder') continue
          const isLine = row.kind === 'line'
          const isLabel = c === 0 && !isLine && !!row.label
          const value = row.values[column.id]
          let extra = CELL_PADDING_PX + (c === 0 ? row.depth * DEPTH_INDENT_PX : 0)
          const cellMark = row.marks?.[column.id]?.kind
          if (row.marks?.[column.id]?.sourceCount !== undefined) extra += SOURCE_COUNT_PX
          else if (row.marks?.[column.id]?.source) extra += MARK_PX
          else if (props.renderCellMark?.(row, column.id)) extra += MARK_PX
          else if (cellMark === 'override' || keepsMarkRoom) extra += MARK_PX
          else if (cellMark === 'warning' || cellMark === 'swatch') extra += WARNING_PX
          let text = isLabel ? (row.label as string) : column.field.format(value)
          if (
            column.field.type === 'boolean' &&
            !isLabel &&
            (isLine || typeof value === 'boolean') &&
            typeof value !== 'number'
          ) {
            text = ''
            extra += CHECK_PX
          }
          if (toggles && row.kind === 'group-header' && row.groupKey) {
            text = `${row.expanded === false ? '▸' : '▾'}${text}`
            extra += TOGGLE_MARGIN_PX
          }
          if (rowToggles && isExpandableRow(row)) {
            text = `${row.expanded ? '▾' : '▸'}${text}`
            extra += TOGGLE_MARGIN_PX
          }
          yield { text, kind: fitKind(slotOfRow(row), numeric && !isLabel), extra }
        }
      }
      setWidth(columnId, fitColumnWidth(fitEntries(entries()), measure))
    },
    [columns, setWidth, onToggleGroup, onToggleRow, sortMarks, currentSort],
  )

  const hide = useCallback(
    (columnId: string) => {
      if (columns.length <= 1) return
      const ids = columns.map((column) => column.id)
      changeLayout(hideColumn(layoutRef.current, columnId, { ids, frozen: resolvedLayout.frozen }))
    },
    [columns, resolvedLayout.frozen, changeLayout],
  )

  /** Columns the person can show here: the host's hidden here, then its extra ones. */
  const hiddenColumns = useMemo(() => {
    const drawn = new Set(columns.map((column) => column.id))
    return [...props.columns, ...(props.extraColumns ?? [])].filter(
      (column, i, all) =>
        !drawn.has(column.id) && all.findIndex((entry) => entry.id === column.id) === i,
    )
  }, [columns, props.columns, props.extraColumns])

  const baseIds = useMemo(() => props.columns.map((column) => column.id), [props.columns])
  const columnItems = (): GridMenuItem[] => [
    ...columns.map((column) => ({
      id: `column:${column.id}`,
      label: column.header,
      checked: true,
      keepOpen: true,
      disabled: columns.length <= 1,
      onSelect: () => hide(column.id),
    })),
    ...hiddenColumns.map((column, i) => ({
      id: `column:${column.id}`,
      label: column.header,
      checked: false,
      keepOpen: true,
      separator: i === 0,
      onSelect: () => changeLayout(showColumn(layoutRef.current, column.id, baseIds)),
    })),
  ]

  /** The header menu of column `columnId`: the grid's commands, then the host's. */
  const headerItems = (columnId: string, x: number, y: number): GridMenuItem[] => {
    const c = columns.findIndex((column) => column.id === columnId)
    if (c < 0) return []
    const items: GridMenuItem[] = []
    const { onSortChange } = props
    if (onSortChange)
      items.push(
        {
          id: 'sort-ascending',
          label: 'Sort ascending',
          onSelect: () => onSortChange([{ field: columnId, descending: false }]),
        },
        {
          id: 'sort-descending',
          label: 'Sort descending',
          onSelect: () => onSortChange([{ field: columnId, descending: true }]),
        },
        {
          id: 'clear-sort',
          label: 'Clear sort',
          disabled: !props.sort?.length,
          onSelect: () => onSortChange([]),
        },
      )
    items.push(
      {
        id: 'freeze',
        label: 'Freeze up to this column',
        separator: true,
        disabled: c + 1 >= columns.length || frozen === c + 1,
        onSelect: () => setFrozen(c + 1),
      },
      {
        id: 'unfreeze',
        label: 'Unfreeze columns',
        disabled: frozen === 0,
        onSelect: () => setFrozen(0),
      },
      {
        id: 'move-left',
        label: 'Move left',
        shortcut: '⌥⇧←',
        separator: true,
        disabled: c === 0,
        onSelect: () => moveColumnTo(c, c - 1),
      },
      {
        id: 'move-right',
        label: 'Move right',
        shortcut: '⌥⇧→',
        disabled: c === columns.length - 1,
        onSelect: () => moveColumnTo(c, c + 2),
      },
      {
        id: 'move-start',
        label: 'Move to start',
        disabled: c === 0,
        onSelect: () => moveColumnTo(c, 0),
      },
      {
        id: 'hide',
        label: 'Hide column',
        separator: true,
        disabled: columns.length <= 1,
        onSelect: () => hide(columnId),
      },
    )
    if (hiddenColumns.length > 0)
      items.push({
        id: 'show-hidden',
        label: 'Show hidden columns…',
        onSelect: () => setColumnsMenu({ x, y }),
      })
    items.push(
      {
        id: 'fit-width',
        label: 'Fit width',
        separator: true,
        onSelect: () => fitWidth(columnId),
      },
      {
        id: 'reset-width',
        label: 'Reset width',
        disabled: layout.widths?.[columnId] === undefined,
        onSelect: () => setWidth(columnId, null),
      },
    )
    const extra = props.columnMenuItems?.(columnId) ?? []
    if (extra.length > 0) extra[0] = { ...extra[0], separator: true }
    return [...items, ...extra]
  }

  const closeHeaderMenu = useCallback(() => {
    setHeaderMenu(null)
    focusGrid()
  }, [focusGrid])
  const closeColumnsMenu = useCallback(() => {
    setColumnsMenu(null)
    focusGrid()
  }, [focusGrid])

  const openHeaderMenu = (columnId: string, x: number, y: number) => {
    setMenu(null)
    setColumnsMenu(null)
    setHeaderMenu({ x, y, columnId })
  }

  /**
   * A press on a header: past the threshold it drags the column, else it is a click, which sorts
   * with `sortOnHeaderClick` (TE5).
   */
  const onHeaderPointerDown = (e: PointerEvent<HTMLDivElement>, from: number) => {
    if (e.button !== 0 || store.get().editing) return
    if ((e.target as HTMLElement).closest('[data-grid-resizer],[data-grid-freeze-line]')) return
    const start = { x: e.clientX, y: e.clientY }
    const header = columns[from]?.header ?? ''
    const pointerId = e.pointerId
    const doc = e.currentTarget.ownerDocument
    let cancelled = false
    let slot = from
    const track = (x: number, y: number) => {
      const el = scrollRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const vx = x - rect.left - lead
      slot = columnSlotAtViewportX(offsets, vx, el.scrollLeft, frozen)
      setColumnDrag({
        from,
        slot,
        header,
        x,
        y,
        lineX: rect.left + lead + slotViewportX(offsets, slot, el.scrollLeft, frozen),
      })
    }
    const waitMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < HEADER_DRAG_THRESHOLD_PX) return
      stopWaiting()
      // A finger scrolls the grid by its header; columns move from the header's menu.
      if (ev.pointerType === 'touch') return
      track(ev.clientX, ev.clientY)
      beginDrag({
        pointerId,
        x: ev.clientX,
        y: ev.clientY,
        cursor: 'grabbing',
        axis: 'x',
        onMove: track,
        onEscape: () => {
          cancelled = true
        },
        onEnd: () => {
          setColumnDrag(null)
          // A drag across the frozen edge freezes or unfreezes the column.
          if (!cancelled) moveColumnTo(from, slot, true)
        },
      })
    }
    const stopWaiting = () => {
      doc.removeEventListener('pointermove', waitMove)
      doc.removeEventListener('pointerup', click)
      doc.removeEventListener('pointercancel', stopWaiting)
    }
    // Released before the threshold: a click (TE5).
    const click = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      stopWaiting()
      const { onSortChange, sortOnHeaderClick } = props
      const column = columns[from]
      if (sortOnHeaderClick && onSortChange && column)
        onSortChange(cycleSort(props.sort, column.id, ev.shiftKey))
    }
    doc.addEventListener('pointermove', waitMove)
    doc.addEventListener('pointerup', click)
    doc.addEventListener('pointercancel', stopWaiting)
  }

  /** The freeze line's drag: snaps the frozen count to a column boundary, one change on drop. */
  const onFreezeLinePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    let cancelled = false
    let slot = frozen
    const track = (x: number) => {
      const el = scrollRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      slot = Math.min(
        columns.length - 1,
        columnSlotAtViewportX(offsets, x - rect.left - lead, el.scrollLeft, frozen),
      )
      setFreezeDrag({
        slot,
        lineX: rect.left + lead + slotViewportX(offsets, slot, el.scrollLeft, frozen),
      })
    }
    track(e.clientX)
    beginDrag({
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      cursor: 'col-resize',
      axis: 'x',
      onMove: (x) => track(x),
      onEscape: () => {
        cancelled = true
      },
      onEnd: () => {
        setFreezeDrag(null)
        if (!cancelled && slot !== frozen) setFrozen(slot)
      },
    })
  }

  /** Keys on a focused header: its menu, a move, a sort. */
  const onHeaderKeyDown = (e: KeyboardEvent<HTMLDivElement>, c: number) => {
    const column = columns[c]
    if (!column) return
    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault()
      const rect = e.currentTarget.getBoundingClientRect()
      openHeaderMenu(column.id, rect.left + 8, rect.bottom)
    } else if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      moveColumnTo(c, e.key === 'ArrowLeft' ? c - 1 : c + 2)
      // The header re-renders in its new place: keep the focus on it.
      ownerWindow(e.currentTarget).requestAnimationFrame(() =>
        scrollRef.current
          ?.querySelector<HTMLElement>(`[data-grid-column="${CSS.escape(column.id)}"]`)
          ?.focus({ preventScroll: true }),
      )
    } else if ((e.key === 'Enter' || e.key === ' ') && props.onSortChange) {
      e.preventDefault()
      // As a click where a click sorts (TE5); else as before.
      const next = props.sortOnHeaderClick ? cycleSort : nextSort
      props.onSortChange(next(props.sort, column.id, e.shiftKey))
    }
  }

  /**
   * The cell under a pointer event: by arithmetic, except over the pinned copy of a group header
   * (`stickyGroupHeaders`), which stands for its own row.
   */
  const hitCell = (e: { clientX: number; clientY: number; target: EventTarget }) => {
    const at = cellAt(e.clientX, e.clientY)
    const pinned = (e.target as HTMLElement).closest<HTMLElement>('[data-grid-pinned]')
    if (at && pinned) at.rowIndex = Number(pinned.dataset.gridPinned)
    return at
  }

  /**
   * Runs the row action (`rowAction`) of the row at `rowIndex`: the active cell moves to the row
   * (its column kept), the row is selected in row selection mode, then the host acts. No editor.
   */
  const runRowAction = (rowIndex: number) => {
    const action = props.rowAction
    const current = dataRef.current
    const row = current.rows[rowIndex]
    if (!action || !row || !action.has(row)) return false
    const col = store.get().range?.anchor.colIndex ?? 0
    const ep = endpointAt(current.index, rowIndex, Math.min(col, current.columns.length - 1))
    if (ep) store.set({ range: singleRange(ep) })
    activateRow(row, false, false)
    action.onActivate(row)
    return true
  }

  /**
   * A press in the row action's gutter: it commits an open editor and keeps the focus on the
   * grid; nothing else (no selection, no range or row drag). Its button acts on the click.
   */
  const onGutterPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (store.get().editing) {
      const focused = e.currentTarget.ownerDocument.activeElement
      if (isHTMLElement(focused) && focused.closest('[data-grid-editor]')) focused.blur()
      if (store.get().editing) store.set({ editing: null })
    }
    focusGrid()
  }

  /**
   * The body's resize strip: the column edge under a mouse at `clientX` (within
   * `BODY_EDGE_HIT_PX`), or null where a press means something else (an open editor, the fill
   * handle, a button in the cell, the gutter).
   */
  const edgeAt = (clientX: number, target: EventTarget | null): number | null => {
    const el = scrollRef.current
    if (!el || store.get().editing) return null
    if (
      isElement(target) &&
      target.closest('[data-grid-fill-handle],[data-grid-gutter],button,a,input,[role="button"]')
    )
      return null
    const vx = clientX - el.getBoundingClientRect().left - lead
    const pinnedLeft = pinEnd
      ? el.clientWidth - lead - (widths[columns.length - 1] ?? 0)
      : undefined
    const c = columnEdgeAtViewportX(
      pinEnd ? offsets.slice(0, -1) : offsets,
      vx,
      el.scrollLeft,
      frozen,
      BODY_EDGE_HIT_PX,
      pinnedLeft,
    )
    return c
  }

  /** The column edge the line shows: hovered in the body or on a header's handle. */
  const [edgeHover, setEdgeHover] = useState<number | null>(null)
  const [edgeDrag, setEdgeDrag] = useState<number | null>(null)
  const onBodyPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const c = e.pointerType === 'mouse' && e.buttons === 0 ? edgeAt(e.clientX, e.target) : null
    if (c !== edgeHover) setEdgeHover(c)
  }
  // The hovered edge moves with the columns: the next pointer move finds it again.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || edgeHover === null) return
    const clear = () => setEdgeHover(null)
    el.addEventListener('scroll', clear, { passive: true, once: true })
    return () => el.removeEventListener('scroll', clear)
  }, [edgeHover])

  /** Drags column `c`'s right edge from the body: live widths, one layout change on release. */
  const beginEdgeResize = (e: PointerEvent<HTMLDivElement>, c: number) => {
    const el = scrollRef.current
    const column = columns[c]
    if (!el || !column) return
    e.preventDefault()
    e.stopPropagation()
    const contentX = (x: number) => (c < frozen ? x : x + el.scrollLeft)
    const startX = contentX(e.clientX)
    const startWidth = widths[c] ?? column.width
    let width = startWidth
    let cancelled = false
    edgeResizing.current = true
    setEdgeDrag(c)
    beginDrag({
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      cursor: 'col-resize',
      axis: 'x',
      onMove: (x) => {
        width = Math.max(MIN_COLUMN_WIDTH, Math.round(startWidth + contentX(x) - startX))
        setDragSizing({ ...sizingRef.current, [column.id]: width })
      },
      onEscape: () => {
        cancelled = true
      },
      onEnd: () => {
        edgeResizing.current = false
        setEdgeDrag(null)
        setDragSizing(null)
        if (cancelled || width === startWidth) return
        const current = layoutRef.current
        changeLayout({ ...current, widths: { ...current.widths, [column.id]: width } })
      },
    })
  }

  const onBodyPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // A mouse after a finger (a tablet with both): its clicks are no taps.
    if (e.pointerType !== 'touch') {
      touchPress.current?.end()
      touchPress.current = null
    }
    if (e.button !== 0) return
    if (e.pointerType === 'mouse') {
      const edge = edgeAt(e.clientX, e.target)
      if (edge !== null) return beginEdgeResize(e, edge)
    }
    if ((e.target as HTMLElement).closest('[data-grid-gutter]')) return onGutterPointerDown(e)
    const openEditor = store.get().editing
    pointedPress.current = false
    // CF16 pointing: an open formula editor may take a press on another cell (a reference); the
    // selection, the editor and the focus stay (the body prevents its mousedown too).
    const point = openEditor?.formula ? pointRef.current : null
    if (openEditor && point) {
      const take = () => {
        const on = hitCell(e)
        const { rows, index } = dataRef.current
        const row = on ? rows[on.rowIndex] : undefined
        const columnId = on ? index.columnIds[on.colIndex] : undefined
        return (
          !!row &&
          columnId !== undefined &&
          !(row.id === openEditor.rowId && columnId === openEditor.columnId) &&
          point(row, columnId)
        )
      }
      // A finger may be scrolling to the cell it wants: it points when it lifts without moving.
      if (e.pointerType === 'touch') return armTouch(e, () => (pointedPress.current = take()))
      if (take()) {
        e.preventDefault()
        pointedPress.current = true
        return
      }
    }
    // A finger may be about to scroll: its press acts when it ends as a tap (`onBodyClick`).
    if (e.pointerType === 'touch') return armTouch(e)
    pressCell(e, false)
  }

  /** The finger on the body: a tap in the making, or a hold that opens the cell's menu. */
  const touchPress = useRef<TouchPress | null>(null)
  useEffect(() => () => touchPress.current?.end(), [])
  const armTouch = (e: PointerEvent<HTMLDivElement>, onTap?: () => void) => {
    touchPress.current?.end()
    touchPress.current = startTouchPress(e, onTap)
  }

  /**
   * A tap: selects the cell as a press does. A second tap on the selected cell edits it, as does
   * the first on a new line's row or where a click edits.
   */
  const tapCell = (e: React.MouseEvent<HTMLDivElement>) => {
    const before = store.get().range?.anchor
    pressCell(e as unknown as PointerEvent<HTMLDivElement>, true)
    const { range, editing } = store.get()
    if (!range || editing) return
    if ((e.target as HTMLElement).closest(NOT_AN_EDIT)) return
    const { anchor } = range
    const row = dataRef.current.rows[anchor.rowIndex]
    const column = dataRef.current.columns[anchor.colIndex]
    if (!row || !column) return
    const again = before?.rowId === anchor.rowId && before.columnId === anchor.columnId
    const editsOnClick =
      (props.editOnClick || column.editOnClick) &&
      !adapter.readOnly &&
      !!clickEditKind(row, column, (r, id) => adapter.isEditable(r, id))
    if (!again && !editsOnClick && row.kind !== 'placeholder') return
    if (!startEdit(range, null)) props.onActivateCell?.(row, column.id)
  }

  /** What a press on a cell does: at once with a mouse or pen, on the tap with a finger. */
  const pressCell = (e: PointerEvent<HTMLDivElement>, tapped: boolean) => {
    const openEditor = store.get().editing
    if (openEditor) {
      // Click to edit: a press on another cell commits the open editor (its blur) and goes on.
      const on = clickEditing || tapped ? hitCell(e) : null
      if (!on) return
      const { rowIds, columnIds } = dataRef.current.index
      if (
        rowIds[on.rowIndex] === openEditor.rowId &&
        columnIds[on.colIndex] === openEditor.columnId
      )
        return
      const focused = e.currentTarget.ownerDocument.activeElement
      if (isHTMLElement(focused) && focused.closest('[data-grid-editor]')) focused.blur()
      // A choice list has no commit on blur: it closes.
      if (store.get().editing) store.set({ editing: null })
    }
    const target = e.target as HTMLElement
    if (target.closest('[data-grid-toggle]')) return
    // The second press of a double click just after the overlay bar moved the rows was aimed at the
    // row the first one selected: it keeps that selection, so the double click edits that row.
    if (
      e.detail >= 2 &&
      performance.now() - shiftedAt.current < SHIFT_PRESS_MS &&
      store.get().range
    )
      return
    const at = hitCell(e)
    if (!at) return
    const ep = endpointAt(dataRef.current.index, at.rowIndex, at.colIndex)
    if (!ep) return
    const row = dataRef.current.rows[at.rowIndex]
    // Click to edit: a plain press on an editable cell opens its editor if released as a click.
    const pressedColumn = dataRef.current.columns[at.colIndex]
    const clickEdit =
      !tapped &&
      (props.editOnClick || pressedColumn?.editOnClick) &&
      !adapter.readOnly &&
      isPlainPress(e) &&
      !!row &&
      !!pressedColumn &&
      !target.closest('[data-grid-check], [data-grid-link], [data-grid-source-mark]') &&
      // The cell's own rule is asked on release, over the rows the press's selection made (the
      // Drawing index's Key column takes edits on the chosen table only).
      !!clickEditKind(row, pressedColumn, () => true)
    // The host may start a drag of its own from the row: then no range drag here.
    if (row && !tapped) props.onRowPointerDown?.(row, e)
    const hostDrag = tapped || e.defaultPrevented
    e.preventDefault()
    focusGrid()
    tabColumn.current = null
    const selection = rowSelectionRef.current
    const toggle = e.metaKey || e.ctrlKey
    // A click on a check box selects its cell and toggles it.
    if (target.closest('[data-grid-check]') && !e.shiftKey) {
      store.set({ range: singleRange(ep) })
      if (selection) activateRow(row, false, toggle)
      toggleCells(singleRange(ep))
      return
    }
    const existing = store.get().range
    store.set({
      range: e.shiftKey && existing ? { anchor: existing.anchor, focus: ep } : singleRange(ep),
    })
    if (selection && row) {
      const selected = selectedRef.current
      if (tapped || e.shiftKey || toggle || !selected.has(row.id) || selected.size < 2)
        activateRow(row, e.shiftKey, toggle)
      else {
        // A plain press on one of several selected rows selects it alone only when released
        // without moving: a drag of the rows (the host's) keeps them all selected.
        const start = { x: e.clientX, y: e.clientY }
        const pointerId = e.pointerId
        const doc = e.currentTarget.ownerDocument
        const done = () => {
          doc.removeEventListener('pointerup', up)
          doc.removeEventListener('pointercancel', done)
        }
        const up = (ev: globalThis.PointerEvent) => {
          if (ev.pointerId !== pointerId) return
          done()
          if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < HEADER_DRAG_THRESHOLD_PX)
            activateRow(row, false, false)
        }
        doc.addEventListener('pointerup', up)
        doc.addEventListener('pointercancel', done)
      }
    }
    if (clickEdit) editOnRelease(e, row.id, pressedColumn.id)
    // In row selection mode only Shift+drag selects a cell range (TE3).
    if (hostDrag || (selection && !e.shiftKey)) return
    beginDrag({
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      onMove: (x, y) => {
        const cell = cellAt(x, y)
        const range = store.get().range
        if (!cell || !range) return
        const focus = endpointAt(dataRef.current.index, cell.rowIndex, cell.colIndex)
        if (
          focus &&
          (focus.rowIndex !== range.focus.rowIndex || focus.colIndex !== range.focus.colIndex)
        )
          store.set({ range: { anchor: range.anchor, focus } })
      },
      onEnd: () => {
        // The rows follow a Shift+drag to where it ended.
        const range = store.get().range
        if (selection && range && range.focus.rowIndex !== ep.rowIndex)
          activateRow(dataRef.current.rows[range.focus.rowIndex], true, false)
      },
    })
  }

  /**
   * Click to edit: opens the cell's editor when this press ends as a click (released within the
   * slop, no editor open, the active cell still on it). Registered after the row selection's own
   * release listeners (the host's, the grid's deferred activation), so the row is selected first;
   * the editor is keyed by row and column ids, so it stays open over the host's new rows.
   */
  const editOnRelease = (e: PointerEvent<HTMLDivElement>, rowId: string, columnId: string) => {
    const press = { x: e.clientX, y: e.clientY }
    const pointerId = e.pointerId
    const doc = e.currentTarget.ownerDocument
    const done = () => {
      doc.removeEventListener('pointerup', up)
      doc.removeEventListener('pointercancel', done)
    }
    const up = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      done()
      if (!isClickRelease(press, { x: ev.clientX, y: ev.clientY })) return
      const { editing, range } = store.get()
      if (editing || !range) return
      const { anchor, focus } = range
      if (anchor.rowId !== rowId || anchor.columnId !== columnId) return
      if (focus.rowId !== rowId || focus.columnId !== columnId) return
      const row = dataRef.current.rows[anchor.rowIndex]
      const column = dataRef.current.columns[anchor.colIndex]
      if (!row || !column || !clickEditKind(row, column, (r, id) => adapter.isEditable(r, id)))
        return
      startEdit(range, null)
    }
    doc.addEventListener('pointerup', up)
    doc.addEventListener('pointercancel', done)
  }

  /** A click on a link's text follows it (`linkField`); with a modifier it only selects. */
  const onBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // A press the formula editor took as a reference (CF16) is no click on the cell.
    if (pointedPress.current) return
    // A finger's press waited for this; a hold already opened the menu.
    const finger = touchPress.current
    if (finger?.held) return void (touchPress.current = null)
    if (finger && !(e.target as HTMLElement).closest('[data-grid-gutter]')) tapCell(e)
    if ((e.target as HTMLElement).closest('[data-grid-row-action]')) {
      const at = hitCell(e)
      if (at) runRowAction(at.rowIndex)
      focusGrid()
      return
    }
    if ((e.target as HTMLElement).closest('[data-grid-source-mark]')) {
      const at = hitCell(e)
      const ep = at && endpointAt(dataRef.current.index, at.rowIndex, at.colIndex)
      if (ep && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey)
        props.onCellSourceMark?.({ rowId: ep.rowId, columnId: ep.columnId })
      return
    }
    if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || !props.onActivateCell) return
    if (!(e.target as HTMLElement).closest('[data-grid-link]')) return
    const at = hitCell(e)
    const row = at ? dataRef.current.rows[at.rowIndex] : undefined
    const column = at ? dataRef.current.columns[at.colIndex] : undefined
    if (row && column && isLinkCell(row, column)) props.onActivateCell(row, column.id)
  }

  const onBodyContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (store.get().editing) return
    // The row action's gutter has no menu.
    if ((e.target as HTMLElement).closest('[data-grid-gutter]')) {
      e.preventDefault()
      return
    }
    const at = hitCell(e)
    const hostRow = at ? dataRef.current.rows[at.rowIndex] : undefined
    // The host's own menu on this row: the active cell moves there, the event goes on.
    if (at && hostRow && props.onRowContextMenu?.(hostRow, e)) {
      const ep = endpointAt(dataRef.current.index, at.rowIndex, at.colIndex)
      if (ep) store.set({ range: singleRange(ep) })
      return
    }
    e.preventDefault()
    if (!at) return
    const range = store.get().range
    const inside =
      range &&
      (() => {
        const b = rangeBounds(range)
        return (
          at.rowIndex >= b.top &&
          at.rowIndex <= b.bottom &&
          at.colIndex >= b.left &&
          at.colIndex <= b.right
        )
      })()
    const row = dataRef.current.rows[at.rowIndex]
    // Row selection mode: a row not selected is selected first, as a click would.
    const unselected = !!rowSelectionRef.current && !!row && !selectedRef.current.has(row.id)
    if (!inside || unselected) {
      const ep = endpointAt(dataRef.current.index, at.rowIndex, at.colIndex)
      if (ep) store.set({ range: singleRange(ep) })
    }
    if (unselected) activateRow(row, false, false)
    focusGrid()
    openMenu(e.clientX, e.clientY)
  }

  const onBodyDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Taps edit by themselves (`tapCell`).
    if (touchPress.current) return
    // A double click on a column edge fits the column, as on the header's.
    const edge = edgeAt(e.clientX, e.target)
    if (edge !== null && columns[edge]) return fitWidth(columns[edge].id)
    // A double click on the row action's button runs it twice, and edits nothing.
    if ((e.target as HTMLElement).closest('[data-grid-gutter]')) return
    // A second click on a source mark asks for its chain again, and edits nothing.
    if ((e.target as HTMLElement).closest('[data-grid-source-mark]')) return
    const range = store.get().range
    if (!range || startEdit(range, null)) return
    const row = dataRef.current.rows[range.anchor.rowIndex]
    const column = dataRef.current.columns[range.anchor.colIndex]
    if (row && column) props.onActivateCell?.(row, column.id)
  }

  const beginFill = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      e.stopPropagation()
      e.preventDefault()
      const source = store.get().range
      if (!source || adapter.readOnly) return
      const start = { x: e.clientX, y: e.clientY }
      let axis: 'vertical' | 'horizontal' | null = null
      beginDrag({
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        cursor: 'crosshair',
        onMove: (x, y) => {
          if (!axis) {
            const dx = Math.abs(x - start.x)
            const dy = Math.abs(y - start.y)
            if (Math.max(dx, dy) < FILL_AXIS_LOCK_PX) return
            axis = dy >= dx ? 'vertical' : 'horizontal'
          }
          const cell = cellAt(x, y)
          if (!cell) return
          const preview = fillPreview(source, axis, cell, dataRef.current.index)
          if (preview) store.set({ fillDrag: { source, preview, axis } })
        },
        onEnd: () => {
          const drag = store.get().fillDrag
          store.set({ fillDrag: null })
          if (!drag) return
          const s = rangeBounds(drag.source)
          const p = rangeBounds(drag.preview)
          if (p.top === s.top && p.bottom === s.bottom && p.left === s.left && p.right === s.right)
            return
          runPlan(timed('fill-plan', () => buildFillPlan(s, p, dataRef.current)))
        },
        onEscape: () => store.set({ fillDrag: null }),
      })
    },
    [adapter, beginDrag, cellAt, runPlan, store, timed],
  )

  const beginRangeHandle = useCallback(
    (e: PointerEvent<HTMLDivElement>, corner: 'start' | 'end') =>
      dragRangeHandle(e, corner, {
        store,
        index: () => dataRef.current.index,
        cellAt,
        beginDrag,
        onEnd(focus) {
          if (rowSelectionRef.current)
            activateRow(dataRef.current.rows[focus.rowIndex], true, false)
        },
      }),
    [activateRow, beginDrag, cellAt, store],
  )

  const commitEdit = useCallback(
    (editing: EditingState, draft: string, move: { key: MoveKey; shift: boolean } | null) => {
      const current = dataRef.current
      const r = current.index.rowIdToIndex.get(editing.rowId)
      const c = current.index.columnIdToIndex.get(editing.columnId)
      const row = r === undefined ? undefined : current.rows[r]
      const column = c === undefined ? undefined : current.columns[c]
      if (!row || !column || r === undefined || c === undefined) {
        store.set({ editing: null })
        return true
      }
      const isNew = row.kind === 'placeholder'
      // Quick math first (`GridField.calc`: `*2`, `1000+10%`), on the value the cell shows; a
      // formula (the formula editor's text, or quick math wrapping a held one) as a
      // `GridFormulaValue` (`formula-edit.ts`).
      const parsed = editCommit(
        column.field,
        draft,
        isNew
          ? null
          : { value: row.values[column.id], formula: heldFormula(column.field, row, column.id) },
        !!editing.formula,
      )
      if (!parsed.ok) {
        onMessage?.(`${column.header}: ${reasonLabel(parsed.reason)}`)
        return false
      }
      store.set({ editing: null })
      const { unchanged } = parsed
      let newRowId: string | undefined
      if (!unchanged) {
        const result = adapter.applyEdit({
          kind: 'edit',
          updates: isNew ? [] : [{ rowId: row.id, columnId: column.id, value: parsed.value }],
          newRows: isNew ? [{ [column.id]: parsed.value }] : [],
        })
        if (!result.ok) {
          const shown =
            !isNew &&
            !!onEditRefusedRef.current?.({ rowId: row.id, columnId: column.id }, result.reason)
          if (!shown) onMessage?.(result.reason)
        } else newRowId = result.newRowIds?.[0]
      }
      if (move) {
        const at = endpointAt(current.index, r, c)
        if (at) {
          let next = tabReturn(
            move.key,
            c,
            enterPastEnd(
              current,
              at,
              move.key,
              move.shift,
              moveRange(
                singleRange(at),
                move.key,
                { shift: move.shift, mod: false, pageRows: 1 },
                current.index,
              ),
            ),
          )
          // Tab across a line typed on the placeholder stays on the new line (its index is
          // resolved from its id when the rows update); Enter goes on to the placeholder.
          if (newRowId && move.key !== 'Enter' && next.anchor.rowId === row.id)
            next = singleRange({ ...next.anchor, rowId: newRowId })
          store.set({ range: next })
          reveal(next.anchor.rowIndex, next.anchor.colIndex)
        }
      }
      focusGrid()
      return true
    },
    [adapter, focusGrid, onMessage, reveal, store, tabReturn],
  )

  const cancelEdit = useCallback(() => {
    store.set({ editing: null })
    focusGrid()
  }, [focusGrid, store])
  // Formula cells: the text editor hands over to the host's formula editor when its draft
  // becomes `=…` (`GridField.formula`); false where the cell takes no formula.
  const switchToFormula = useCallback(
    (editing: EditingState, draft: string) => {
      const current = dataRef.current
      const r = current.index.rowIdToIndex.get(editing.rowId)
      const c = current.index.columnIdToIndex.get(editing.columnId)
      const row = r === undefined ? undefined : current.rows[r]
      const column = c === undefined ? undefined : current.columns[c]
      if (!row || !column || !switchesToFormula(column.field, row, column.id, draft)) return false
      store.set({ editing: { ...editing, initial: draft, typed: true, formula: true } })
      return true
    },
    [store],
  )
  // CF16 pointing: the open formula editor's handler for presses on other cells
  // (`GridFormulaEditorProps.registerPointing`), dropped when the formula editor closes.
  const pointRef = useRef<GridFormulaPointHandler | null>(null)
  // A press the handler took: its mousedown keeps the focus in the formula editor.
  const pointedPress = useRef(false)
  const registerPointing = useCallback((handler: GridFormulaPointHandler) => {
    pointRef.current = handler
    return () => {
      if (pointRef.current === handler) pointRef.current = null
    }
  }, [])
  useEffect(
    () =>
      store.subscribe(() => {
        if (!store.get().editing?.formula) pointRef.current = null
      }),
    [store],
  )
  // ECS7: the host's hint for the open editor's row and column.
  const { renderEditHint } = props
  const editHint = useMemo(
    () =>
      renderEditHint
        ? (editing: EditingState, draft: string, close: () => void) => {
            const current = dataRef.current
            const r = current.index.rowIdToIndex.get(editing.rowId)
            const row = r === undefined ? undefined : current.rows[r]
            return row && row.kind !== 'placeholder'
              ? renderEditHint(row, editing.columnId, draft, close)
              : null
          }
        : undefined,
    [renderEditHint],
  )
  // Quick math's result while the editor's text is a calculation (`GridField.calc`), formatted as
  // the cell shows it; nothing for plain text or a calculation not finished yet.
  const calcPreview = useCallback((editing: EditingState, draft: string): string | null => {
    const current = dataRef.current
    const r = current.index.rowIdToIndex.get(editing.rowId)
    const c = current.index.columnIdToIndex.get(editing.columnId)
    const row = r === undefined ? undefined : current.rows[r]
    const column = c === undefined ? undefined : current.columns[c]
    if (!row || !column?.field.calc) return null
    const result = column.field.calc(
      draft,
      row.kind === 'placeholder' ? undefined : row.values[column.id],
    )
    return result?.ok ? `= ${column.field.format(result.value)}` : null
  }, [])

  const goToMatch = useCallback(
    (match: { rowIndex: number; colIndex: number }) => {
      const at = endpointAt(dataRef.current.index, match.rowIndex, match.colIndex)
      if (!at) return
      store.set({ range: singleRange(at) })
      reveal(match.rowIndex, match.colIndex)
    },
    [reveal, store],
  )
  const replace = useCallback(
    (plan: EditPlan) => {
      timed('replace-plan', () => runPlan(plan))
    },
    [runPlan, timed],
  )
  const closeFind = useCallback(() => {
    setFinding(false)
    focusGrid()
  }, [focusGrid])
  const activeCell = useCallback(() => store.get().range?.anchor ?? null, [store])

  // The expand and collapse keys. `rows` holds no rows of closed ones, so a ⌘] goes on after each
  // render until none is left closed; a host holding the whole tree (`nodes`) needs one pass.
  const expandOptions = typeof props.expandKeys === 'object' ? props.expandKeys : undefined
  const expandNodes = () =>
    expandOptions?.nodes?.() ??
    gridExpandNodes(rows, {
      groups: !!onToggleGroup,
      lines: !!onToggleRow,
      hasChildren: expandOptions?.hasChildren,
    })
  const applyExpand = (change: ExpandChange) =>
    expandOptions?.apply
      ? expandOptions.apply(change)
      : applyGridExpandChange(rows, change, { onToggleGroup, onToggleRow })
  const expandingAll = useRef<(ExpandPress & { passes: number }) | null>(null)
  const expandScope = useExpandScope(
    props.expandKeys
      ? ({
          nodes: expandNodes,
          apply: (change, press) => {
            applyExpand(change)
            if (press.command === 'expand-all' && !expandOptions?.nodes)
              expandingAll.current = { ...press, passes: MAX_EXPAND_PASSES }
          },
          // The whole table, whatever the active cell's row: taking that row's subtree only when
          // the focus moved last (not the pointer) made the same key act on one row or all.
          focusedRow: () => null,
        } satisfies ExpandSource)
      : null,
  )
  useEffect(() => {
    const press = expandingAll.current
    if (!press) return
    const change = expandChange(expandNodes(), press.command, press.rootId)
    if (isEmptyExpandChange(change) || press.passes <= 1) expandingAll.current = null
    else expandingAll.current = { ...press, passes: press.passes - 1 }
    if (!isEmptyExpandChange(change)) applyExpand(change)
  }, [rows])

  // Whether the active cell would start an edit, on the hidden input: the expand keys' plain `[` and
  // `]` then go to the cell (`isExpandGridInputKey`), as a formula `[Name]` starts with one.
  useLayoutEffect(() => {
    const mark = () => {
      const input = inputRef.current
      if (!input) return
      const at = store.get().range?.anchor
      const { rows: now, columns: cols } = dataRef.current
      const row = at && now[at.rowIndex]
      const column = at && cols[at.colIndex]
      const editable =
        !!row &&
        !!column &&
        !adapter.readOnly &&
        (row.kind === 'placeholder'
          ? !!column.editable
          : !!column.editable && adapter.isEditable(row, column.id))
      if (editable) input.setAttribute('data-grid-input-editable', '')
      else input.removeAttribute('data-grid-input-editable')
    }
    mark()
    return store.subscribe(mark)
  }, [store, adapter, rows, columns])

  // The host follows the selection (its inspector); only when the range itself changes.
  const { onSelectionChange } = props
  useEffect(() => {
    if (!onSelectionChange) return
    let last = store.get().range
    onSelectionChange(last)
    return store.subscribe(() => {
      const next = store.get().range
      if (next === last) return
      last = next
      onSelectionChange(next)
    })
  }, [store, onSelectionChange])

  // The host hears when a cell's editor opens and closes.
  const { onEditingChange } = props
  useEffect(() => {
    if (!onEditingChange) return
    let open = !!store.get().editing
    return store.subscribe(() => {
      const next = !!store.get().editing
      if (next === open) return
      open = next
      onEditingChange(next)
    })
  }, [store, onEditingChange])

  // Row selection mode: a new `revealRowId` scrolls its row into view once the row is shown, and
  // the active cell follows it there when the selection left the active cell's row.
  const revealRowId = rowSelection?.revealRowId ?? null
  const lastReveal = useRef<string | null>(null)
  const pendingReveal = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (revealRowId !== lastReveal.current) {
      lastReveal.current = revealRowId
      pendingReveal.current = revealRowId
    }
    const id = pendingReveal.current
    if (!id) return
    const at = index.rowIdToIndex.get(id)
    if (at === undefined) return
    pendingReveal.current = null
    const active = store.get().range?.anchor
    if (!store.get().editing && (!active || !selectedRef.current.has(active.rowId))) {
      const ep = endpointAt(index, at, active?.colIndex ?? 0)
      if (ep) store.set({ range: singleRange(ep) })
    }
    reveal(at, -1)
  }, [revealRowId, index, reveal, store])

  useImperativeHandle(
    props.apiRef,
    (): DataGridApi => ({
      selectRow(rowId, columnId) {
        const index = dataRef.current.index
        const rowIndex = index.rowIds.indexOf(rowId)
        if (rowIndex < 0) return false
        const colIndex = columnId ? Math.max(0, index.columnIds.indexOf(columnId)) : 0
        const at = endpointAt(index, rowIndex, colIndex)
        if (!at) return false
        store.set({ range: singleRange(at), editing: null })
        reveal(rowIndex, colIndex)
        return true
      },
      selectRows(rowIds) {
        const index = dataRef.current.index
        const positions = rowIds
          .map((id) => index.rowIds.indexOf(id))
          .filter((at) => at >= 0)
          .sort((a, b) => a - b)
        if (!positions.length) return false
        const anchor = endpointAt(index, positions[0], 0)
        const focus = endpointAt(index, positions[positions.length - 1], index.columnIds.length - 1)
        if (!anchor || !focus) return false
        store.set({ range: { anchor, focus }, editing: null })
        reveal(positions[0], 0)
        return true
      },
      clearSelection() {
        store.set({ range: null, editing: null })
      },
      focus: focusGrid,
      range: () => store.get().range,
      openFind: () => setFinding(true),
      cellElement(rowId, columnId) {
        const index = dataRef.current.index
        const r = index.rowIdToIndex.get(rowId)
        const c = index.columnIdToIndex.get(columnId)
        if (r === undefined || c === undefined) return null
        const doc = scrollRef.current?.ownerDocument ?? document
        return doc.getElementById(`${gridId}-${r}-${c}`)
      },
      editCell(rowId, columnId) {
        const index = dataRef.current.index
        const rowIndex = index.rowIdToIndex.get(rowId)
        const colIndex = index.columnIdToIndex.get(columnId)
        if (rowIndex === undefined || colIndex === undefined) return false
        const at = endpointAt(index, rowIndex, colIndex)
        if (!at) return false
        const range = singleRange(at)
        store.set({ range, editing: null })
        reveal(rowIndex, colIndex)
        return startEdit(range, null)
      },
    }),
    [store, reveal, focusGrid, gridId, startEdit],
  )

  const virtualRows = virtualizer.getVirtualItems()
  // The style's variables, rebuilt only when the style changes; the banded lines, only if it bands.
  const styleVariables = useMemo(() => rowStyleVariables(props.rowStyle), [props.rowStyle])
  const bands = !!props.rowStyle?.bandBackground
  const banded = useMemo(() => (bands ? bandedRows(rows) : null), [bands, rows])
  const style = {
    ...styleVariables,
    '--grid-row-height': `${rowHeight}px`,
    // The row action's gutter is the first track (`rowAction`); the columns follow it.
    '--grid-template': [...(lead ? [lead] : []), ...widths].map((w) => `${w}px`).join(' '),
    ...Object.fromEntries(
      Array.from({ length: frozen }, (_, c) => [`--grid-frozen-${c}`, `${lead + offsets[c]}px`]),
    ),
    // As tall as its rows (`fitHeight`): the content's height, else the box's.
    height: fitHeight ? undefined : '100%',
    // The browser's own scroll anchoring would count a change `keepRowsInPlace` already took.
    // So would it count the overlay bar's spacer, which the grid's own scroll step takes.
    ...(props.keepRowsInPlace || hasOverlay ? { overflowAnchor: 'none' } : {}),
  } as CSSProperties
  const scrollLeft = frozen > 0 || lead > 0 ? view.scrollLeft : 0
  // The header row, the body and its rows run the grid's full width when the columns are
  // narrower (their backgrounds, rules, bands and tints; the columns keep `--grid-template`, so
  // the room after the last column is empty), and the columns' width when wider (scrolling).
  const fullWidth = `max(${lead + totalWidth}px, 100%)`
  // Sticky group headers: the header of the rows in view, drawn only once its own row is under
  // the column header (so the selection overlay on it stays visible while it is in place).
  const stops = useMemo(() => (stickyGroups ? groupStops(rows) : null), [stickyGroups, rows])
  // How far the rows have gone under the header: `topContent` scrolls away first.
  const scrollTop = Math.max(0, (virtualizer.scrollOffset ?? 0) - (rowsTop - coveredHeight))
  const pinnedSpan = stops
    ? pinnedGroupHeader(rows, stops, Math.max(0, Math.floor(scrollTop / rowHeight)))
    : null
  const pinned = pinnedSpan && pinnedSpan.index * rowHeight < scrollTop ? pinnedSpan : null
  const pinnedRow = pinned ? rows[pinned.index] : undefined
  const selecting = !!rowSelection
  // The grid track of the first column: after the row action's gutter when there is one.
  const firstTrack = lead ? 2 : 1
  const rowAction = props.rowAction
  const actionLabel = rowAction?.label
  const actionIcon = rowAction?.icon
  const rowGutter = props.rowGutter
  const gutterChevron = !!rowGutter?.chevron
  const renderStatus = rowGutter?.renderStatus
  const statusWidth = rowGutter?.width
  const gutter = useMemo<RowGutter | undefined>(
    () =>
      lead === 0
        ? undefined
        : {
            action:
              actionLabel === undefined ? undefined : { label: actionLabel, icon: actionIcon },
            chevron: gutterChevron,
            renderStatus,
            statusWidth: renderStatus ? (statusWidth ?? ROW_GUTTER_STATUS_PX) : 0,
          },
    // The gutter's shape, not the host's object: a new `rowGutter` each render redraws no row.
    [lead, actionLabel, actionIcon, gutterChevron, renderStatus, statusWidth],
  )
  const gutterHeader = rowGutter?.renderHeader?.()

  // The host's overlay bar (`overlayBar`) over the scroll area, which keeps its box: the bar and
  // the scroller share a frame, the bar stopping short of the vertical scroll bar.
  // Placed by `edgeShadowRef`'s effect, in the scroller's own offset parent; over the header and
  // the scrolling cells, under the overlay bar.
  const edgeShadow = frozen > 0 && (
    <div
      ref={edgeShadowRef}
      aria-hidden
      data-grid-frozen-shadow=""
      className="pointer-events-none absolute z-[32] w-3 bg-linear-to-r from-black/10 to-transparent opacity-0 transition-opacity duration-150 dark:from-black/40"
    />
  )
  // The column edge line: one line down the header and the rows at the edge hovered or dragged
  // (from the body's strip or the header's handle). Placed at render: it shows while the pointer
  // is still or the widths change, and a scroll clears the hover.
  const lineColumn =
    edgeDrag ??
    (resizingColumnId ? columns.findIndex((column) => column.id === resizingColumnId) : null) ??
    edgeHover
  let edgeLine: React.ReactNode = null
  const lineScroller = scrollRef.current
  if (lineColumn !== null && lineColumn >= 0 && lineScroller) {
    const x = columnEdgeViewportX(offsets, lineColumn, lineScroller.scrollLeft, frozen)
    const hidden = lineColumn >= frozen && frozen > 0 && x <= offsets[frozen]
    const band = rowsBand(lineScroller, topRef.current, bodyRef.current)
    if (!hidden)
      edgeLine = (
        <div
          aria-hidden
          data-grid-edge-line=""
          className="pointer-events-none absolute z-[33] w-px bg-info"
          style={{
            left: lineScroller.offsetLeft + lead + x - 1,
            top: band.top,
            height: band.height,
          }}
        />
      )
  }
  const withOverlay = (scroller: React.ReactNode) =>
    hasOverlay ? (
      <div className="relative flex min-h-0 flex-1 flex-col" data-grid-overlay-host="">
        {scroller}
        {edgeShadow}
        {edgeLine}
        {overlayShown && (
          <div
            data-grid-overlay-bar=""
            className="absolute top-0 left-0 z-[40]"
            style={{ right: overlayRight, height: overlayHeight }}
          >
            {overlay?.content}
          </div>
        )}
      </div>
    ) : (
      <>
        {scroller}
        {edgeShadow}
        {edgeLine}
      </>
    )

  return (
    // `isolate`: the header's and editors' z-indexes stay inside the grid, under a tile's ring.
    <div className={cn('relative isolate flex min-h-0 flex-col', props.className)}>
      {finding && (
        <FindBar
          data={data}
          active={activeCell}
          onGoTo={goToMatch}
          onReplace={replace}
          readOnly={!!adapter.readOnly}
          onClose={closeFind}
        />
      )}
      {withOverlay(
        <div
          ref={scrollRef}
          role="grid"
          aria-label={props.label}
          aria-rowcount={rows.length + 1}
          aria-colcount={columns.length}
          aria-multiselectable
          aria-readonly={adapter.readOnly || undefined}
          tabIndex={-1}
          data-grid=""
          {...expandScope}
          onKeyDown={onKeyDown}
          onFocus={(e) => {
            // The grid itself takes no keys: its input does.
            if (e.target === scrollRef.current) focusGrid()
          }}
          className={cn(
            'relative bg-background text-sm text-foreground outline-none',
            // Over a column edge: the resize cursor over every cell's own.
            'data-[grid-edge-hover]:cursor-col-resize data-[grid-edge-hover]:**:cursor-col-resize!',
            fitHeight
              ? 'shrink-0 overflow-x-auto overflow-y-hidden'
              : 'min-h-0 flex-1 overflow-auto',
          )}
          data-grid-fit-height={fitHeight || undefined}
          data-grid-edge-hover={edgeHover !== null || edgeDrag !== null || undefined}
          style={style}
        >
          {hasTop && (
            // The grid's keys and pointer stop here: what is in it is the host's.
            <div
              ref={topRef}
              data-grid-top=""
              className="sticky left-0"
              style={{ width: view.width }}
              onKeyDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
            >
              {props.topContent}
            </div>
          )}
          {hasBar && (
            // Sticks over the header; the grid's keys and pointer stop here, as over `topContent`.
            <div
              ref={barRef}
              data-grid-bar=""
              className="sticky top-0 left-0 z-[31] bg-background"
              style={{ width: view.width }}
              onKeyDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
            >
              {props.stickyBar}
            </div>
          )}
          {showHeader && (
            <div
              ref={headerRowRef}
              role="row"
              aria-rowindex={1}
              data-grid-header=""
              className="sticky top-0 z-30 grid border-b border-border"
              style={{
                ...COLUMN_HEADER_STYLE,
                top: barHeight + insets.headerTop,
                boxShadow: undefined,
                gridTemplateColumns: 'var(--grid-template)',
                width: fullWidth,
                height: headerHeight,
              }}
            >
              {hasBands &&
                columnBandSpans(columns, frozen, pinEnd).map(({ band, start, end, stuck }) => (
                  <div
                    key={`${band.id}:${start}`}
                    aria-hidden
                    data-grid-band={band.id}
                    className={cn(
                      'flex h-(--grid-row-height) min-w-0 items-center justify-center border-r border-b border-border px-2 text-xs',
                      band.tone && BAND_TONES[band.tone],
                      stuck && 'sticky z-[1]',
                      stuck === 'end' && 'right-0 border-l',
                    )}
                    style={{
                      gridColumn: `${start + firstTrack} / ${end + firstTrack + 1}`,
                      gridRowStart: 1,
                      ...(stuck === 'start' ? { left: `var(--grid-frozen-${start})` } : {}),
                    }}
                  >
                    {stuck === 'end' ? null : <span className="truncate">{band.label}</span>}
                  </div>
                ))}
              {visibleColumns(columns.length, frozen, stableWindow, pinEnd).map((c) => {
                const header = headers[c]
                const column = columns[c]
                if (!header || !column) return null
                return (
                  <div
                    key={header.id}
                    role="columnheader"
                    tabIndex={-1}
                    aria-colindex={c + 1}
                    aria-readonly={!column.editable || undefined}
                    aria-sort={ariaSort(props.sort, column.id)}
                    aria-keyshortcuts="Shift+F10 Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
                    data-grid-column={column.id}
                    title={column.subHeader ? `${column.header} · ${column.subHeader}` : undefined}
                    data-grid-dragging={columnDrag?.from === c || undefined}
                    className={cn(
                      'relative flex cursor-grab truncate border-r border-border px-2 outline-none focus-visible:ring-1 focus-visible:ring-primary focus-visible:ring-inset',
                      // A sub-header goes beneath the name, on the side the column's values align to.
                      column.subHeader
                        ? cn(
                            'flex-col justify-center leading-4',
                            column.field.align === 'end' ? 'items-end' : 'items-start',
                          )
                        : cn('items-center', column.field.align === 'end' && 'justify-end'),
                      c < frozen && 'sticky z-[1]',
                      pinEnd && c === columns.length - 1 && 'sticky right-0 z-[1] border-l',
                      columnDrag?.from === c && 'opacity-50',
                    )}
                    style={{
                      ...COLUMN_HEADER_STYLE,
                      height: columnsHeaderHeight,
                      gridColumnStart: c + firstTrack,
                      gridRowStart: hasBands ? 2 : 1,
                      ...(c < frozen ? { left: `var(--grid-frozen-${c})` } : {}),
                    }}
                    onPointerDown={(e) => onHeaderPointerDown(e, c)}
                    onKeyDown={(e) => onHeaderKeyDown(e, c)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.currentTarget.focus({ preventScroll: true })
                      openHeaderMenu(column.id, e.clientX, e.clientY)
                    }}
                  >
                    {column.subHeader ? (
                      <>
                        <span className="flex max-w-full min-w-0 items-center">
                          <span className="truncate">{column.header}</span>
                          {props.sortOnHeaderClick && sortMark(props.sort, column.id) && (
                            <span
                              aria-hidden
                              data-grid-sort-mark=""
                              className="ml-1 shrink-0 text-xs"
                            >
                              {sortMark(props.sort, column.id)}
                            </span>
                          )}
                        </span>
                        <span
                          data-grid-subheader=""
                          className="max-w-full min-w-0 truncate text-xs text-muted-foreground"
                        >
                          {column.subHeader}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="truncate">{column.header}</span>
                        {props.sortOnHeaderClick && sortMark(props.sort, column.id) && (
                          <span
                            aria-hidden
                            data-grid-sort-mark=""
                            className="ml-1 shrink-0 text-xs"
                          >
                            {sortMark(props.sort, column.id)}
                          </span>
                        )}
                      </>
                    )}
                    <div
                      aria-hidden
                      data-grid-resizer=""
                      onPointerDown={header.getResizeHandler()}
                      onPointerEnter={() => setEdgeHover(c)}
                      onPointerLeave={() => setEdgeHover(null)}
                      onDoubleClick={() => fitWidth(column.id)}
                      className={cn(
                        'absolute top-0 right-0 h-full w-1.5 cursor-col-resize',
                        RESIZE_HANDLE_X,
                        RESIZE_LINE_AT_RIGHT,
                      )}
                    />
                    {(c === frozen - 1 || (frozen === 0 && c === 0)) && (
                      <div
                        aria-hidden
                        title="Drag to freeze columns"
                        data-grid-freeze-line=""
                        onPointerDown={onFreezeLinePointerDown}
                        className={cn(
                          'absolute top-0 z-[2] h-full w-1 cursor-col-resize',
                          RESIZE_HANDLE_X,
                          frozen === 0 ? cn('left-0', RESIZE_LINE_AT_LEFT) : 'right-1.5',
                        )}
                      />
                    )}
                  </div>
                )
              })}
              {lead > 0 && (
                // The row action's gutter has no header of its own (`rowAction`); the row gutter's
                // is the host's (`rowGutter.renderHeader`).
                <div
                  aria-hidden={gutterHeader ? undefined : true}
                  data-grid-gutter=""
                  className="sticky left-0 z-[2] flex h-(--grid-row-height) items-center justify-end border-r border-border"
                  style={{
                    ...COLUMN_HEADER_STYLE,
                    gridColumnStart: 1,
                    gridRowStart: 1,
                    ...(hasBands ? { gridRowEnd: 3 } : {}),
                    height: headerHeight,
                  }}
                >
                  {gutterHeader && (
                    <HostGutterContent
                      className="flex h-full items-center justify-center"
                      style={{ width: rowGutterOwnWidth(props.rowGutter) }}
                    >
                      {gutterHeader}
                    </HostGutterContent>
                  )}
                </div>
              )}
            </div>
          )}
          {spacerHeight > 0 && (
            // The overlay bar's spacer (`overlayBar`): the first rows scroll out from under it.
            <div
              aria-hidden
              data-grid-overlay-spacer=""
              style={{ height: spacerHeight, width: fullWidth }}
            />
          )}
          <div
            ref={bodyRef}
            role="rowgroup"
            className="relative"
            style={{
              ...BODY_STYLE,
              // The rows' height (`getTotalSize` leaves out the header's scroll margin): a grid as
              // tall as its rows (`fitHeight`) takes its height from it.
              height: rows.length * rowHeight,
              width: fullWidth,
            }}
            onPointerDown={onBodyPointerDown}
            onMouseDown={(e) => {
              // CF16: a press the formula editor took moves no focus out of it.
              if (pointedPress.current) e.preventDefault()
            }}
            onPointerMove={onBodyPointerMove}
            onPointerLeave={() => setEdgeHover(null)}
            onClick={onBodyClick}
            onDoubleClick={onBodyDoubleClick}
            onContextMenu={onBodyContextMenu}
          >
            {virtualRows.map((item) => {
              const row = rows[item.index]
              return row ? (
                <GridRowView
                  key={row.id}
                  gridId={gridId}
                  row={row}
                  rowIndex={item.index}
                  top={item.start - rowsTop}
                  height={rowHeight}
                  banded={banded?.[item.index] === 1}
                  columns={columns}
                  frozen={frozen}
                  pinEnd={pinEnd}
                  start={stableWindow.start}
                  end={stableWindow.end}
                  onToggleGroup={onToggleGroup}
                  onToggleRow={onToggleRow}
                  selectable={selecting}
                  selected={selecting && selectedIds.has(row.id)}
                  found={foundRowState(props.foundRows, row.id)}
                  preview={props.previewRows?.kinds.get(row.id)}
                  previewBefore={props.previewRows?.before?.get(row.id)}
                  clickEditable={clickEditable}
                  renderCellMark={props.renderCellMark}
                  markColumns={markColumns}
                  gutter={gutter}
                  hasAction={!!rowAction?.has(row)}
                />
              ) : null
            })}
            {pinned && pinnedRow && (
              // The pinned copy sticks under the column header within its group's rows, so the next
              // group header pushes it up. It stands for its row (`hitCell`).
              <div
                aria-hidden
                className="pointer-events-none absolute left-0 z-[11]"
                style={{
                  top: pinned.index * rowHeight,
                  height: (pinned.end - pinned.index) * rowHeight,
                  width: '100%',
                }}
              >
                <div
                  data-grid-pinned={pinned.index}
                  className="pointer-events-auto sticky bg-background shadow-sm"
                  style={{ top: coveredHeight, height: rowHeight }}
                >
                  <GridRowView
                    gridId={gridId}
                    row={pinnedRow}
                    rowIndex={pinned.index}
                    top={0}
                    height={rowHeight}
                    banded={false}
                    columns={columns}
                    frozen={frozen}
                    pinEnd={pinEnd}
                    start={stableWindow.start}
                    end={stableWindow.end}
                    onToggleGroup={onToggleGroup}
                    onToggleRow={onToggleRow}
                    selectable={selecting}
                    selected={selecting && selectedIds.has(pinnedRow.id)}
                    found={foundRowState(props.foundRows, pinnedRow.id)}
                    pinned
                    gutter={gutter}
                    hasAction={!!rowAction?.has(pinnedRow)}
                  />
                </div>
              </div>
            )}
            <SelectionOverlay
              store={store}
              offsets={offsets}
              columns={columns}
              frozen={frozen}
              scrollLeft={scrollLeft}
              lead={lead}
              rowHeight={rowHeight}
              readOnly={!!adapter.readOnly}
              tone={props.selectionTone}
              onFillPointerDown={beginFill}
              onRangeHandle={beginRangeHandle}
              rowSelection={!!props.rowSelection}
              onCommit={commitEdit}
              onCancel={cancelEdit}
              onFormula={switchToFormula}
              registerPointing={registerPointing}
              editHint={editHint}
              calcPreview={calcPreview}
            />
            <textarea
              ref={inputRef}
              aria-label={`${props.label}: type to edit the active cell`}
              aria-describedby={`${gridId}-active`}
              // It holds the focus for the keys: no keyboard on screen until a cell is edited.
              inputMode={touch ? 'none' : undefined}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-grid-input=""
              onInput={onInput}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
              className={cn(
                'absolute z-30 resize-none overflow-hidden border-0 p-0 px-2 text-sm leading-(--grid-row-height) outline-none',
                composing
                  ? 'border-2 border-primary bg-background text-foreground'
                  : 'pointer-events-none bg-transparent text-transparent caret-transparent opacity-0',
              )}
              style={ActiveRect.useRect(store, offsets, frozen, scrollLeft, lead, rowHeight)}
            />
            <ActiveCellAnnouncer
              id={`${gridId}-active`}
              store={store}
              rows={rows}
              columns={columns}
            />
          </div>
          {props.keepRowsInPlace && <div ref={rowsHoldRef} aria-hidden data-grid-rows-hold="" />}
          {props.emptyText !== undefined && rows.length === 0 && (
            <p
              data-grid-empty=""
              className="sticky left-0 m-0 px-3 py-2 text-sm text-muted-foreground"
            >
              {props.emptyText}
            </p>
          )}
          {props.bottomContent !== undefined && props.bottomContent !== null && (
            // The grid's keys and pointer stop here: what is in it is the host's.
            <div
              data-grid-bottom=""
              className="sticky left-0"
              style={{ width: view.width }}
              onKeyDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
            >
              {props.bottomContent}
            </div>
          )}
          {!!props.bottomInset && (
            <div aria-hidden data-grid-bottom-inset="" style={{ height: props.bottomInset }} />
          )}
          {spacerHeight > 0 && (
            // With the spacer in, the content is always at least the spacer taller than the scroll
            // area, so the scroll can take it even with few rows (`overlayBar`).
            <div
              aria-hidden
              data-grid-overlay-reach=""
              className="pointer-events-none invisible absolute top-0 left-0 w-px"
              style={{ height: `calc(100% + ${spacerHeight}px)` }}
            />
          )}
        </div>,
      )}
      {menu && <GridMenu menu={menu} onClose={closeMenu} />}
      {headerMenu && (
        <GridMenu
          menu={{
            x: headerMenu.x,
            y: headerMenu.y,
            label: 'Column actions',
            items: headerItems(headerMenu.columnId, headerMenu.x, headerMenu.y),
          }}
          onClose={closeHeaderMenu}
        />
      )}
      {columnsMenu && (
        <GridMenu
          menu={{ x: columnsMenu.x, y: columnsMenu.y, label: 'Columns', items: columnItems() }}
          onClose={closeColumnsMenu}
        />
      )}
      {columnDrag && (
        <>
          <div
            aria-hidden
            data-grid-drop-line=""
            className="pointer-events-none fixed z-50 w-0.5 bg-primary"
            style={{
              left: columnDrag.lineX - 1,
              top: scrollRef.current?.getBoundingClientRect().top ?? 0,
              height: scrollRef.current?.clientHeight ?? 0,
            }}
          />
          <div
            aria-hidden
            data-grid-drag-chip=""
            className="pointer-events-none fixed z-50 rounded-md border border-border bg-popover px-2 py-1 text-sm text-popover-foreground shadow-md"
            style={{ left: columnDrag.x + 8, top: columnDrag.y + 8 }}
          >
            {columnDrag.header}
          </div>
        </>
      )}
      {freezeDrag && (
        <div
          aria-hidden
          data-grid-freeze-preview=""
          className="pointer-events-none fixed z-50 w-1 bg-primary"
          style={{
            left: freezeDrag.lineX - 2,
            top: scrollRef.current?.getBoundingClientRect().top ?? 0,
            height: scrollRef.current?.clientHeight ?? 0,
          }}
        />
      )}
      <div aria-live="polite" aria-atomic className="sr-only" data-grid-layout-announce="">
        {announcement}
      </div>
    </div>
  )
}

/**
 * Whether a row opens and closes on its own (`GridRow.expandable`): a line, or a child row that
 * holds rows of its own (a Summary breakdown level with a level under it).
 */
function isExpandableRow(row: GridRow): boolean {
  return (row.kind === 'line' || row.kind === 'child') && !!row.expandable
}

/** Whether a cell draws as a link: a link field's text on a line or a child row. */
function isLinkCell(row: GridRow, column: GridColumn): boolean {
  return (
    column.field.type === 'link' &&
    (row.kind === 'line' || row.kind === 'child') &&
    column.field.format(row.values[column.id]) !== ''
  )
}

/** A header's sort mark: the direction, and the level when there are several. */
function sortMark(sort: GridView['sort'], field: string): string {
  const at = sort?.findIndex((s) => s.field === field) ?? -1
  if (!sort || at === -1) return ''
  return `${sort[at].descending ? '▼' : '▲'}${sort.length > 1 ? at + 1 : ''}`
}

function ariaSort(sort: GridView['sort'], field: string): 'ascending' | 'descending' | undefined {
  const first = sort?.[0]
  if (first?.field !== field) return undefined
  return first.descending ? 'descending' : 'ascending'
}

/** A band's tint: opaque, as a sticky band covers what scrolls under it. */
const BAND_TONES: Record<NonNullable<GridColumnBand['tone']>, string> = {
  takeoff: 'bg-blue-50 dark:bg-blue-950',
  calculated: 'bg-green-50 dark:bg-green-950',
  bid: 'bg-violet-50 dark:bg-violet-950',
  workItem: 'bg-teal-50 dark:bg-teal-950',
}

/**
 * Rows take their look from their style slot (`row-style.ts`: CSS variables with the house tokens
 * as fallbacks); the placeholder stays house-styled. Frozen cells cover the cells that scroll under
 * them, so they take an opaque form of the row's background.
 */
const PLACEHOLDER_CLASS = 'text-muted-foreground italic'
const PLACEHOLDER_FROZEN_CLASS = 'bg-background'
/**
 * Where the header and the rows show, in the scroller's offset parent: from under `topContent`
 * (while it is in view) to the rows' end, not over what the host puts under them. The frozen
 * edge's shadow and the column edge line run over it.
 */
function rowsBand(
  el: HTMLElement,
  top: HTMLElement | null,
  body: HTMLElement | null,
): { top: number; height: number } {
  const start = Math.max(0, (top?.offsetHeight ?? 0) - el.scrollTop)
  const end = body
    ? Math.min(el.clientHeight, body.offsetTop + body.offsetHeight - el.scrollTop)
    : el.clientHeight
  return { top: el.offsetTop + start, height: Math.max(0, end - start) }
}

/** How far the columns scroll under the frozen ones before the edge's shadow is full (px). */
const EDGE_SHADOW_FADE_PX = 24
/** The body's resize strip: how far either side of a column edge a press resizes (px). */
const BODY_EDGE_HIT_PX = 2

interface GridRowViewProps {
  gridId: string
  row: GridRow
  rowIndex: number
  top: number
  height: number
  /** Takes the style's band (every other line). */
  banded: boolean
  columns: readonly GridColumn[]
  frozen: number
  /** The last column is pinned at the right (`GridColumn.pinEnd`). */
  pinEnd?: boolean
  /** The column window (see `columnWindow`). */
  start: number
  end: number
  onToggleGroup?(groupKey: string): void
  onToggleRow?(row: GridRow): void
  /** Row selection mode: the row reports `aria-selected`, and `selected` draws its tint. */
  selectable?: boolean
  selected?: boolean
  /** A host search's hit (`DataGridProps.foundRows`): `current` for the one stepped to. */
  found?: 'hit' | 'current'
  /** A running action's preview of the row (`DataGridProps.previewRows`). */
  preview?: GridPreviewKind
  /** A changed row's old values of the cells that changed. */
  previewBefore?: Readonly<Record<string, unknown>>
  /** The sticky copy of a group header: no ids, so it is never taken for its row. */
  pinned?: boolean
  /** Click to edit (`editOnClick`): the adapter's per-cell rule, for the editable cells' look. */
  clickEditable?: (row: GridRow, columnId: string) => boolean
  /** `DataGridProps.renderCellMark`; memoised by the host, or every row redraws. */
  renderCellMark?: (row: GridRow, columnId: string) => React.ReactNode
  /** The columns whose cells keep a corner mark's room, marked or not (`cornerMarkColumns`). */
  markColumns?: ReadonlySet<string>
  /** The row action's gutter (`rowAction`), drawn before the columns; absent: none. */
  gutter?: RowGutter
  /** The row has the action: the gutter shows its button. */
  hasAction?: boolean
}

/**
 * What the gutter draws: the row action's button (`rowAction`: its name and icon), then the row
 * gutter's chevron and status cells (`rowGutter`).
 */
interface RowGutter {
  action?: { label: string; icon?: React.ReactNode }
  chevron: boolean
  renderStatus?: (row: GridRow) => React.ReactNode
  /** The status cell's width, px; 0 without one. */
  statusWidth: number
}

/** The row gutter's own cells (`rowGutter`: chevron and status), without the row action's. */
function rowGutterOwnWidth(rowGutter: GridRowGutter | undefined): number {
  return rowGutterWidth(undefined, rowGutter)
}

/**
 * The host's content in the gutter (its status cell and header). React passes a portalled
 * popover's or menu's events up to here: they stop here, so the grid takes no press, click or
 * menu from them; presses on the content itself go on to the gutter (commit, focus the grid).
 */
function HostGutterContent({ children, ...props }: React.ComponentProps<'div'>) {
  const fromPortal = (e: React.SyntheticEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) e.stopPropagation()
  }
  return (
    <div
      data-grid-gutter-host=""
      onPointerDown={fromPortal}
      onClick={fromPortal}
      onDoubleClick={fromPortal}
      onContextMenu={fromPortal}
      {...props}
    >
      {children}
    </div>
  )
}

/**
 * One row: memoized on its row object, the column window and its selected flag, so an edit or a
 * new row selection renders only the rows it changes.
 */
const GridRowView = memo(function GridRowView({
  gridId,
  row,
  rowIndex,
  top,
  height,
  banded,
  columns,
  frozen,
  pinEnd,
  start,
  end,
  onToggleGroup,
  onToggleRow,
  selectable,
  selected,
  found,
  preview,
  previewBefore,
  pinned,
  clickEditable,
  renderCellMark,
  markColumns,
  gutter,
  hasAction,
}: GridRowViewProps) {
  const isLine = row.kind === 'line'
  const expandable = isExpandableRow(row) && !!onToggleRow
  const takesEdits = isLine || row.kind === 'placeholder'
  const slot = slotOfRow(row)
  // A muted line keeps the part look over banding.
  const band = banded && !row.muted
  const rowLook = band ? BANDED_LINE_STYLE : slot ? ROW_SLOT_STYLE[slot] : undefined
  const frozenLook = band ? BANDED_FROZEN_STYLE : slot ? FROZEN_SLOT_STYLE[slot] : undefined
  const firstTrack = gutter ? 2 : 1
  // The tree's chevron draws in the row gutter's own cell (`rowGutter.chevron`, ECS5).
  const gutterChevron = !!gutter?.chevron
  const toggle =
    row.kind === 'group-header' && row.groupKey && onToggleGroup
      ? {
          open: row.expanded !== false,
          name: row.label ?? '',
          run: () => onToggleGroup(row.groupKey as string),
        }
      : expandable
        ? {
            open: !!row.expanded,
            name: String(columns[0]?.field.format(row.values[columns[0].id]) ?? ''),
            run: () => onToggleRow?.(row),
          }
        : null
  // A Color by tint (`GridRow.tint`): a translucent wash over the row's own background.
  const wash = isLine && row.tint ? tintWash(row.tint) : undefined
  return (
    <div
      role={pinned ? undefined : 'row'}
      aria-rowindex={pinned ? undefined : rowIndex + 2}
      aria-expanded={
        row.kind === 'group-header'
          ? row.expanded !== false
          : expandable
            ? !!row.expanded
            : undefined
      }
      aria-selected={selectable && !pinned && row.kind !== 'placeholder' ? !!selected : undefined}
      data-grid-row={pinned ? undefined : row.kind}
      data-row-id={pinned ? undefined : row.id}
      data-grid-row-id={pinned ? undefined : row.id}
      data-grid-row-kind={row.kind}
      data-grid-row-selected={selected || undefined}
      data-grid-preview={preview}
      className={cn(
        'group/row absolute left-0 grid border-b border-border/60',
        !slot && PLACEHOLDER_CLASS,
      )}
      data-grid-row-tint={wash ? row.tint : undefined}
      style={{
        ...rowLook,
        ...(wash ? { backgroundImage: wash } : {}),
        transform: `translateY(${top}px)`,
        gridTemplateColumns: 'var(--grid-template)',
        // The body's width: the row's look runs on past the last column (`fullWidth`).
        width: '100%',
        height,
      }}
    >
      {visibleColumns(columns.length, frozen, { start, end }, pinEnd).map((c) => {
        const column = columns[c]
        const value = row.values[column.id]
        let text = column.field.format(value)
        const isLabel = c === 0 && !isLine && !!row.label
        if (isLabel) text = row.label as string
        const isPinned = !!pinEnd && c === columns.length - 1 && c >= frozen
        // A pinned cell covers what scrolls under it, as a frozen one does.
        const isFrozen = c < frozen || isPinned
        const mark = row.marks?.[column.id]
        // The host draws it (`renderCellMark`); a count is too wide for the corner.
        const cornerMark = cornerMarkOf(mark)
        // The mark's room on every cell of a column some row marks, so its values line up.
        const keepsMarkRoom = !cornerMark && !isLabel && !!markColumns?.has(column.id)
        const link = isLinkCell(row, column)
        // A yes/no value draws as a check box (lines; a header or total may count instead).
        const check =
          column.field.type === 'boolean' &&
          !isLabel &&
          (isLine || typeof value === 'boolean') &&
          typeof value !== 'number'
        // Click to edit: a field's hover look on text cells, a chevron on choice cells.
        const clickEdit =
          clickEditable && !pinned && !isLabel ? clickEditKind(row, column, clickEditable) : null
        return (
          <div
            key={column.id}
            id={pinned ? undefined : `${gridId}-${rowIndex}-${c}`}
            role="gridcell"
            aria-colindex={c + 1}
            aria-readonly={!takesEdits || !column.editable || undefined}
            title={mark?.title}
            data-grid-mark={mark?.kind}
            data-grid-mark-tone={mark?.tone}
            data-grid-click-edit={clickEdit ?? undefined}
            className={cn(
              // No height of its own: the row's track (its height less the rule) stretches it, so
              // an opaque frozen cell stops short of the row's `border-b` instead of covering it.
              'flex min-w-0 items-center border-r border-border/40 px-2',
              (c !== 0 || isLine) && 'overflow-hidden',
              column.field.align === 'end' && c !== 0 && 'justify-end',
              clickEdit && CLICK_EDIT_CELL_CLASS,
              clickEdit === 'text' && 'cursor-text',
              (clickEdit || cornerMark) && !isFrozen && 'relative',
              cornerMark && 'group/cell pl-3.5',
              keepsMarkRoom && 'pl-3.5',
              mark?.tone === 'muted' && 'text-muted-foreground',
              mark?.tone === 'info' && 'text-info',
              mark?.tone === 'error' && 'bg-destructive/10 text-destructive',
              isFrozen && 'sticky z-[2]',
              isPinned && 'right-0 border-l border-border',
              isFrozen && !slot && PLACEHOLDER_FROZEN_CLASS,
              // A dimmed row dims its cells' content: frozen cells stay opaque.
              row.dimmed && '*:opacity-50',
              preview === 'removed' && 'text-muted-foreground line-through',
              mark?.kind === 'off' && 'bg-muted/50 text-muted-foreground',
            )}
            style={{
              ...(isFrozen ? frozenLook : undefined),
              // A frozen cell is opaque: it carries the row's wash over its own background.
              ...(isFrozen && wash && frozenLook?.background
                ? { background: `${wash}, ${String(frozenLook.background)}` }
                : {}),
              ...(!isLabel && isNumericField(column.field.type)
                ? { fontFamily: FIGURES_FONT }
                : {}),
              gridColumnStart: c + firstTrack,
              gridRowStart: 1,
              ...(c === 0 ? { paddingLeft: 8 + row.depth * 12 } : {}),
              ...(isFrozen && !isPinned ? { left: `var(--grid-frozen-${c})` } : {}),
            }}
          >
            {c === 0 &&
            !gutterChevron &&
            row.kind === 'group-header' &&
            row.groupKey &&
            onToggleGroup ? (
              <button
                type="button"
                data-grid-toggle=""
                tabIndex={-1}
                aria-label={`${row.expanded === false ? 'Expand' : 'Collapse'} ${row.label}`}
                className="mr-1 text-muted-foreground"
                onClick={() => onToggleGroup(row.groupKey as string)}
              >
                {row.expanded === false ? '▸' : '▾'}
              </button>
            ) : null}
            {c === 0 && !gutterChevron && expandable ? (
              <button
                type="button"
                data-grid-toggle=""
                data-grid-row-toggle=""
                tabIndex={-1}
                aria-expanded={!!row.expanded}
                aria-label={`${row.expanded ? 'Collapse' : 'Expand'} ${text}`}
                className="mr-1 text-muted-foreground"
                onClick={() => onToggleRow?.(row)}
              >
                {row.expanded ? '▾' : '▸'}
              </button>
            ) : null}
            {mark?.kind === 'warning' && (
              <TriangleAlert
                role="img"
                aria-label={mark.title}
                data-grid-warning=""
                className="mr-1 size-3.5 shrink-0 text-yellow-600 dark:text-yellow-400"
              />
            )}
            {mark?.kind === 'swatch' && (
              <span
                role="img"
                aria-label={mark.title}
                data-grid-swatch={mark.color}
                className="mr-1.5 size-3 shrink-0 rounded-sm border border-black/20"
                style={{ background: mark.color }}
              />
            )}
            {renderCellMark?.(row, column.id)}
            {mark?.kind === 'override' && !cornerMark && (
              <span
                aria-hidden
                data-grid-override=""
                className="mr-1.5 size-1.5 shrink-0 rounded-full bg-info"
              />
            )}
            {check ? (
              // Drawn as the house Checkbox; the grid handles the click (it owns the pointer).
              <span
                role="img"
                aria-label={`${column.header}: ${value === true ? 'yes' : 'no'}`}
                data-grid-check=""
                data-state={value === true ? 'checked' : 'unchecked'}
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center rounded-sm border border-primary-300 shadow-sm',
                  value === true &&
                    'border-blue-800 bg-info text-primary-foreground dark:text-white',
                  (!takesEdits || !column.editable) && 'opacity-50',
                )}
              >
                {value === true && <Check className="size-2.5" strokeWidth={4} aria-hidden />}
              </span>
            ) : (
              /* A header, footer or total label runs on over the empty cells beside it. */
              <span
                role={link ? 'link' : undefined}
                data-grid-link={link || undefined}
                className={cn(
                  'whitespace-nowrap',
                  c === 0 && !isLine
                    ? // Beside a narrow frozen column (phone, tablet) it would run over the figures.
                      'relative z-[1] overflow-visible [html[data-device=phone]_&]:truncate [html[data-device=tablet]_&]:truncate'
                    : 'truncate',
                  link && 'cursor-pointer text-info underline-offset-2 hover:underline',
                  // Over the hover look (a positioned pseudo-element under it).
                  clickEdit && 'relative',
                  clickEdit === 'choice' && 'pr-1',
                )}
              >
                {previewBefore && column.id in previewBefore && (
                  <span data-grid-preview-before="" className="text-muted-foreground">
                    <s>{column.field.format(previewBefore[column.id])}</s>
                    {' → '}
                  </span>
                )}
                {(!isLabel && column.field.display?.(value)) || text}
              </span>
            )}
            {clickEdit === 'choice' && (
              <ChevronDown
                aria-hidden
                data-grid-choice-mark=""
                className="relative ml-auto size-3.5 shrink-0 text-muted-foreground opacity-60 group-hover/edit:opacity-100"
              />
            )}
          </div>
        )
      })}
      {gutter && (
        // The row action's gutter (`rowAction`) and the row gutter (`rowGutter`): sticky before the
        // frozen columns, opaque so the columns scroll under it; its buttons are no tab stops
        // (⌘/Ctrl+Enter runs the action, ← and → on the first column toggle). Placed by its grid
        // track, it follows the cells: they stay the row's first children.
        <div
          data-grid-gutter=""
          className={cn(
            'sticky left-0 z-[2] flex items-center border-r border-border/40',
            gutter.action && !gutter.chevron && !gutter.renderStatus && 'justify-center',
            !slot && PLACEHOLDER_FROZEN_CLASS,
          )}
          style={{ ...frozenLook, gridColumnStart: 1, gridRowStart: 1 }}
        >
          {gutter.action && (
            <span
              className="flex shrink-0 items-center justify-center"
              style={{ width: ROW_ACTION_GUTTER_PX - 1 }}
            >
              {hasAction && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={gutter.action.label}
                  title={gutter.action.label}
                  data-grid-row-action=""
                  className="flex size-5 items-center justify-center rounded-sm text-muted-foreground/50 transition-colors group-hover/row:text-foreground group-data-[grid-row-selected]/row:text-foreground hover:bg-primary-200/60 hover:text-primary"
                >
                  {gutter.action.icon ?? <Crosshair aria-hidden className="size-3.5" />}
                </button>
              )}
            </span>
          )}
          {gutter.chevron && (
            <span
              data-grid-gutter-chevron=""
              className="flex h-full shrink-0 items-center justify-center"
              style={{ width: ROW_GUTTER_CHEVRON_PX }}
            >
              {toggle && (
                <button
                  type="button"
                  data-grid-toggle=""
                  data-grid-row-toggle={row.kind === 'group-header' ? undefined : ''}
                  tabIndex={-1}
                  aria-expanded={toggle.open}
                  aria-label={`${toggle.open ? 'Collapse' : 'Expand'} ${toggle.name}`}
                  className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-primary-200/60 hover:text-foreground"
                  onClick={toggle.run}
                >
                  {toggle.open ? (
                    <ChevronDown aria-hidden className="size-3.5" />
                  ) : (
                    <ChevronRight aria-hidden className="size-3.5" />
                  )}
                </button>
              )}
            </span>
          )}
          {gutter.renderStatus && (
            <HostGutterContent
              data-grid-gutter-status=""
              className="flex h-full shrink-0 items-center justify-center"
              style={{ width: gutter.statusWidth }}
            >
              {gutter.renderStatus(row)}
            </HostGutterContent>
          )}
        </div>
      )}
      {found && (
        // A search hit over the row, frozen cells included: the PDF's text hit amber, the current
        // one stronger with a line above and below.
        <div
          aria-hidden
          data-grid-found={found}
          className={cn(
            'pointer-events-none absolute inset-0 z-[3]',
            found === 'current'
              ? 'bg-amber-300/45 shadow-[inset_0_1px_0_var(--color-amber-500),inset_0_-1px_0_var(--color-amber-500)] dark:bg-amber-600/35'
              : 'bg-amber-200/30 dark:bg-amber-600/15',
          )}
        />
      )}
      {preview && preview !== 'changed' && (
        // A running action's preview (RA3, RA5): the rows it adds tinted, those it removes struck.
        <div
          aria-hidden
          data-grid-preview-mark={preview}
          className={cn(
            'pointer-events-none absolute inset-0 z-[3]',
            preview === 'added'
              ? 'bg-amber-200/35 shadow-[inset_3px_0_0_var(--color-amber-500)] dark:bg-amber-600/20'
              : 'bg-muted/40',
          )}
        />
      )}
      {selected && (
        // The row selection look over the row, frozen cells included.
        <div
          aria-hidden
          data-grid-row-tint=""
          className="pointer-events-none absolute inset-0 z-[3] bg-info/15"
        />
      )}
    </div>
  )
})

/** The rectangle of a range on the body, frozen columns and their cut edge included. */
function rectOf(
  range: CellRange,
  offsets: readonly number[],
  frozen: number,
  scrollLeft: number,
  lead: number,
  rowHeight: number,
): CSSProperties | null {
  const b = rangeBounds(range)
  const span = columnSpan(offsets, b.left, b.right, scrollLeft, frozen, lead)
  if (!span) return null
  return {
    ...rowSpan(b.top, b.bottom, rowHeight),
    left: span.left,
    width: span.width,
    // Over frozen cells too (they sit above the scrolling ones).
    zIndex: b.left < frozen ? 12 : undefined,
  }
}

/** The active cell's rectangle, for the input that sits on it. */
const ActiveRect = {
  useRect(
    store: SelectionStore,
    offsets: readonly number[],
    frozen: number,
    scrollLeft: number,
    lead: number,
    rowHeight: number,
  ): CSSProperties {
    const anchor = useSelection(store, (s) => s.range?.anchor ?? null)
    const rect = anchor
      ? rectOf(singleRange(anchor), offsets, frozen, scrollLeft, lead, rowHeight)
      : null
    return rect ?? { top: 0, left: 0, width: 1 }
  },
}

/** A polite live region naming the active cell: its column, row and text. */
function ActiveCellAnnouncer(props: {
  id: string
  store: SelectionStore
  rows: readonly GridRow[]
  columns: readonly GridColumn[]
}) {
  const anchor = useSelection(props.store, (s) => s.range?.anchor ?? null)
  const row = anchor ? props.rows[anchor.rowIndex] : undefined
  const column = anchor ? props.columns[anchor.colIndex] : undefined
  let text = ''
  if (row && column) {
    const value =
      anchor?.colIndex === 0 && row.kind !== 'line' && row.label
        ? row.label
        : column.field.format(row.values[column.id])
    const where =
      row.kind === 'line' ? `row ${anchor ? anchor.rowIndex + 1 : ''}` : row.kind.replace('-', ' ')
    const state =
      row.kind === 'group-header'
        ? row.expanded === false
          ? ', collapsed'
          : ', expanded'
        : isExpandableRow(row)
          ? row.expanded
            ? ', expanded'
            : ', collapsed'
          : ''
    text = `${column.header}, ${where}: ${value || 'blank'}${state}`
  }
  return (
    <div id={props.id} aria-live="polite" aria-atomic className="sr-only" data-grid-announce="">
      {text}
    </div>
  )
}

interface OverlayProps extends CellEditorHost {
  store: SelectionStore
  /** `DataGridProps.selectionTone`. */
  tone?: 'amber'
  offsets: readonly number[]
  columns: readonly GridColumn[]
  frozen: number
  scrollLeft: number
  /** The row action's gutter before the columns (`rowAction`), px. */
  lead: number
  rowHeight: number
  readOnly: boolean
  onFillPointerDown(e: PointerEvent<HTMLDivElement>): void
  /** A finger on a corner of the selection: it drags that corner. */
  onRangeHandle(e: PointerEvent<HTMLDivElement>, corner: 'start' | 'end'): void
  /** The grid selects rows (`DataGridProps.rowSelection`): it grows downward only. */
  rowSelection: boolean
}

/** The selection, active cell, fill handle, fill preview, copied range and editor, in one layer. */
function SelectionOverlay(props: OverlayProps) {
  const { store, offsets, frozen, scrollLeft, lead, rowHeight } = props
  const range = useSelection(store, (s) => s.range)
  const fill = useSelection(store, (s) => s.fillDrag)
  const copied = useSelection(store, (s) => s.copied)
  const editing = useSelection(store, (s) => s.editing)
  const touch = useTouchPointer()
  if (!range) return null
  const active = singleRange(range.anchor)
  const single = isSingleCell(range)
  const rangeRect = rectOf(range, offsets, frozen, scrollLeft, lead, rowHeight)
  const activeRect = rectOf(active, offsets, frozen, scrollLeft, lead, rowHeight)
  const fillRect = fill ? rectOf(fill.preview, offsets, frozen, scrollLeft, lead, rowHeight) : null
  const copiedRect = copied ? rectOf(copied, offsets, frozen, scrollLeft, lead, rowHeight) : null
  return (
    <>
      {!single && rangeRect && (
        <div
          data-grid-range=""
          data-grid-selection-tone={props.tone}
          className={cn(
            'pointer-events-none absolute z-10 border',
            props.tone === 'amber'
              ? 'border-amber-500/80 bg-amber-400/15'
              : 'border-primary/70 bg-primary/10',
          )}
          style={rangeRect}
        />
      )}
      {activeRect && (
        <div
          data-grid-active=""
          data-grid-selection-tone={props.tone}
          className={cn(
            'pointer-events-none absolute z-10 border-2',
            props.tone === 'amber' ? 'border-amber-500' : 'border-primary',
          )}
          style={activeRect}
        />
      )}
      {touch && !editing && rangeRect && (
        <RangeHandles
          rect={rangeRect}
          tone={props.tone}
          endOnly={props.rowSelection}
          onPointerDown={props.onRangeHandle}
        />
      )}
      {!touch && !editing && !fill && !props.readOnly && rangeRect && (
        <div
          data-grid-fill-handle=""
          onPointerDown={props.onFillPointerDown}
          className="absolute z-20 flex size-3.5 cursor-crosshair items-center justify-center pointer-coarse:size-11"
          style={{
            top: (rangeRect.top as number) + (rangeRect.height as number) - 7,
            left: (rangeRect.left as number) + (rangeRect.width as number) - 7,
          }}
        >
          <div className="size-1.5 bg-primary ring-1 ring-background" />
        </div>
      )}
      {fillRect && (
        <div
          data-grid-fill-preview=""
          className="pointer-events-none absolute z-20 border-2 border-dashed border-primary"
          style={fillRect}
        />
      )}
      {copiedRect && (
        <div
          data-grid-copied=""
          className="pointer-events-none absolute z-20 border border-dashed border-foreground/70"
          style={copiedRect}
        />
      )}
      {editing && activeRect && (
        <OpenCellEditor
          {...props}
          editing={editing}
          style={activeRect}
          column={props.columns[range.anchor.colIndex]}
        />
      )}
    </>
  )
}
