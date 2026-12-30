/**
 * Types of the grid engine (spike UQ2). The engine knows rows, columns, fields and one write
 * callback; it knows nothing of estimates, designs or documents, so a walled-off chunk can load it.
 */
import type { ReactNode } from 'react'

/** One cell by ids: ids are the truth, indexes are derived from the rows shown. */
export interface CellAddress {
  rowId: string
  columnId: string
}

/**
 * A range end: ids plus the indexes they had in the rows and columns shown. `remapRange` re-derives
 * the indexes whenever the rows or columns change, so a selection survives sorting and filtering.
 * An empty `rowId` is resolved from `rowIndex` at the next remap (a paste that added rows selects
 * them before their ids exist).
 */
export interface RangeEndpoint extends CellAddress {
  rowIndex: number
  colIndex: number
}

/** The active range: the anchor is the active cell, the focus the corner that moves. */
export interface CellRange {
  anchor: RangeEndpoint
  focus: RangeEndpoint
}

/** What one copied cell carries: the text written to the clipboard and, in the same tab, the value. */
export interface CopyCellPayload {
  display: string
  raw?: unknown
  /** The field type it came from, so a paste into the same type takes `raw` as is. */
  fieldType?: string
  /**
   * A formula cell's formula (without its `=`) and the scope it holds in
   * (`GridFormulaEditor.clipScope`): a paste into the same scope writes the formula (CF11).
   */
  formula?: {
    text: string
    scope: string
    /** The row it was copied from (CF11: its own references follow the paste, `relocate`). */
    from?: string
  }
}

/**
 * Row kinds. `child` and `note` sit under a line and take no edits (a schedule kit's parts, a
 * Summary breakdown, a remark); a `note` may also stand alone before the grand total. A schedule
 * table's kinds map as item → line, group → group-header, subtotal → group-footer and total →
 * grand-total.
 */
export type GridRowKind =
  | 'line'
  | 'child'
  | 'note'
  | 'group-header'
  | 'group-footer'
  | 'grand-total'
  | 'placeholder'

/** One row the grid shows, from a pure row model. Only `line` and `placeholder` rows take edits. */
export interface GridRow {
  id: string
  kind: GridRowKind
  /** Group nesting, 0 at the top. */
  depth: number
  /** Header, footer and total text. */
  label?: string
  /** Cell values by column id: line values, or subtotals on footers and the grand total. */
  values: Readonly<Record<string, unknown>>
  /** The group key of headers and footers. */
  groupKey?: string
  /**
   * Group headers: whether the group's lines show. Expandable lines (`expandable`): whether the
   * host shows the `child` rows under it.
   */
  expanded?: boolean
  /**
   * Lines: the line opens and closes on its own (a Summary breakdown, a sheet's views; TE-1 of
   * one-table-engine.md): a chevron in the first column calls `DataGridProps.onToggleRow`, and the
   * host adds or removes the `child` rows under it. A `child` row may open too, over the rows under
   * it (a Summary breakdown level with another level under it).
   */
  expandable?: boolean
  /**
   * The row's content at half opacity (a markup on a hidden layer, a rejected sheet). Unlike
   * `muted` it keeps the row's look and takes edits as before.
   */
  dimmed?: boolean
  /**
   * Lines: drawn in the muted `part` look (a line kept but with nothing to count, such as a split
   * line its categories' roles emptied). It still takes edits.
   */
  muted?: boolean
  /**
   * Marks on cells by column id: an `override` cell (a value set by hand over another) shows the
   * house override dot, a `warning` cell a warning icon before its content, and a `title` cell
   * only a tooltip; `title` is the tooltip of each (and the warning icon's label).
   */
  marks?: Readonly<Record<string, GridCellMark>>
  /**
   * Lines: a colour washed over the row (any CSS color; the grid draws it translucent), a schedule
   * row's Color by value. Its `swatch` mark shows the colour itself.
   */
  tint?: string
}

/**
 * A mark on one cell (`GridRow.marks`): `override` (a value set by hand), `warning` (an icon,
 * labelled by `title`), `title` (a plain tooltip: a long text, a converted value's source;
 * `warning` and `title` are TE-1 of one-table-engine.md) or `swatch` (a square of `color` before
 * the content, a Color by value's).
 */
export interface GridCellMark {
  /** `off`: the cell does not apply to its row: greyed, empty, with `title` saying why. */
  kind: 'override' | 'warning' | 'title' | 'swatch' | 'off'
  /** The tooltip: what the value replaces ("Takeoff 13′-6″"), the warning, the full text. */
  title: string
  /** `swatch`: the square's colour (any CSS color). */
  color?: string
  /**
   * A value's source mark as the host names it, which its `renderCellMark` draws in the cell's corner
   * (the grid only makes room); `title` says which.
   */
  source?: string | null
  /** A mark with a count, too wide for the corner, which `renderCellMark` draws before the value. */
  sourceCount?: number
  /**
   * The value's look: `muted` a derived or blocked value, `info` one typed over a linked source;
   * `error` a value that could not be worked out (a formula that failed), which shows empty on a
   * red wash. Absent: the row's look.
   */
  tone?: 'muted' | 'info' | 'error'
}

/** The keys held when a row is activated in row selection mode: Shift extends, ⌘/Ctrl toggles. */
export interface GridRowModifiers {
  shift: boolean
  toggle: boolean
}

/**
 * Row selection mode (TE3 and TE-1 of one-table-engine.md): the host keeps a set of selected row
 * ids (synced with its canvas) and decides the new set when a row is activated; the grid keeps an
 * active cell inside it for keys, editing and copy.
 */
export interface GridRowSelection {
  /** The selected rows by id; ids of rows not shown are ignored. */
  selectedRowIds: ReadonlySet<string> | readonly string[]
  /**
   * A click on a row's cell, an arrow key that moves the active cell to another row, the end of a
   * Shift+drag, or a right-click on a row not selected. Every row kind but the placeholder is
   * reported; the host ignores rows it cannot select.
   */
  onActivateRow(row: GridRow, modifiers: GridRowModifiers): void
  /** When it changes, the row with this id is scrolled into view (once it is shown). */
  revealRowId?: string | null
  /**
   * Delete or Backspace with no cell range (the active cell alone): the host deletes the selected
   * rows' items (the Markups List's markups). Absent: Delete clears the active cell as before.
   */
  onDeleteRows?(): void
}

/**
 * A row's own action (the PDF and builder tables' "go to"): a small icon button in a narrow
 * leading gutter, frozen at the left before the host's columns and not one of them (column ids,
 * indexes, ranges, copy, CSV and the layout are unaffected). ⌘/Ctrl+Enter on the active cell runs
 * it too.
 */
export interface GridRowAction {
  /** The button's accessible name and tooltip ("Go to markup"). */
  label: string
  /** The button's icon; a crosshair when absent. */
  icon?: ReactNode
  /** Whether the row has the action (the button shows on these rows only). */
  has(row: GridRow): boolean
  /**
   * Runs the action. A click on the button first selects the row (`rowSelection.onActivateRow`,
   * no modifiers) and moves the active cell there; it opens no editor and starts no drag.
   */
  onActivate(row: GridRow): void
}

/**
 * The row gutter (`GV-5` adds row selection and the drag handle to it later): frozen at the left
 * before the host's columns and not one of them (column ids, indexes, ranges, copy, CSV and the
 * layout are unaffected), and no stop for the active cell. Two cells: the tree's chevron
 * (`chevron`), then the host's status cell. After the row action's button when there is one
 * (`rowAction`).
 */
export interface GridRowGutter {
  /**
   * The expand and collapse chevron of group headers (`onToggleGroup`) and expandable lines
   * (`onToggleRow`) draws in the gutter's own cell, not in the first column (ECS5); the first
   * column keeps its depth indent. A click on it toggles.
   */
  chevron: boolean
  /**
   * The row's status cell; keep it memoised, or every row redraws. A press in what it draws
   * commits an open editor and keeps the focus on the grid; its clicks are the host's.
   */
  renderStatus?(row: GridRow): ReactNode
  /** The gutter's header cell (a filter, Expand all, ECS11); empty when absent. */
  renderHeader?(): ReactNode
  /** The status cell's width, px (22 by default); no status cell without `renderStatus`. */
  width?: number
}

/**
 * A check column (drawn by `useCheckColumn` in `src/ui/typed-table/check-column.tsx` as the row
 * gutter): the host keeps the checked row ids and takes each new set through `onChange`. Locked
 * rows show checked and never toggle.
 */
export interface GridRowCheck {
  checked: ReadonlySet<string>
  locked?: ReadonlySet<string>
  onChange: (next: ReadonlySet<string>) => void
}

export type CoerceReason =
  | 'read-only'
  | 'not-a-number'
  | 'wrong-unit'
  | 'not-a-code'
  | 'not-a-choice'
  | 'not-yes-or-no'
  | 'unknown-column'
  | 'out-of-bounds'

export type ParseResult = { ok: true; value: unknown } | { ok: false; reason: CoerceReason }

/** One write: a cell of an existing row. */
export interface CellUpdate extends CellAddress {
  value: unknown
}

/**
 * One user action's writes (an inline edit, a paste, a fill, a delete). The host turns the whole
 * of it into one mutation and one undo step; `newRows` are lines a paste or an edit on the
 * placeholder adds after the last row, as values by column id.
 */
export interface GridEdit {
  kind: 'edit' | 'paste' | 'fill' | 'clear'
  updates: CellUpdate[]
  newRows: Array<Record<string, unknown>>
}

/** The write seam (auxxai's `CellSelectionConfig`, rewritten: no server, no optimistic writes). */
export interface GridAdapter {
  readOnly?: boolean
  /** Whether a cell takes edits; asked only at write entry points, never per render. */
  isEditable(row: GridRow, columnId: string): boolean
  /**
   * Applies one action's writes as one undoable step; returns the ids of the rows it added, in
   * order, or the reason when refused.
   */
  applyEdit(edit: GridEdit): { ok: true; newRowIds?: string[] } | { ok: false; reason: string }
  undo(): void
  redo(): void
}

/**
 * The kinds of row a style can dress: the header strip, group headers and footers by level (deeper
 * levels take level 3), lines, assembly members (`child`), notes and the grand total. `placeholder`
 * rows stay house-styled. See `slotOfRow`.
 */
export type GridStyleSlot =
  | 'columnHeader'
  | 'group1Header'
  | 'group1Total'
  | 'group2Header'
  | 'group2Total'
  | 'group3Header'
  | 'group3Total'
  | 'line'
  | 'part'
  | 'note'
  | 'grandTotal'

/** The look of one slot. Every property is optional: what is absent keeps the house look. */
export interface GridSlotStyle {
  /** Any CSS color, already resolved for the current light or dark mode. */
  background?: string
  color?: string
  /** A CSS font-family stack. */
  fontFamily?: string
  /** px */
  fontSize?: number
  fontWeight?: 400 | 500 | 700
  italic?: boolean
  uppercase?: boolean
  rule?: 'none' | 'above' | 'below' | 'double-below'
}

/**
 * A resolved table style for the grid (the engine's own type: a host resolves its stored styles to
 * this). The grid turns it into CSS variables on its root, so styling costs no per-row work.
 */
export interface GridRowStyle {
  slots: Partial<Record<GridStyleSlot, GridSlotStyle>>
  /** Background of every other body line (green-bar banding). */
  bandBackground?: string
  /** Tabular figures in numeric cells (default true). */
  tabularFigures?: boolean
  /** Font stack for numeric cells only. */
  figuresFontFamily?: string
}

/** One entry of the cell context menu; the host adds its own after the grid's. */
export interface GridMenuItem {
  id: string
  label: string
  /** The key that does the same, shown beside the label. */
  shortcut?: string
  disabled?: boolean
  /** A tooltip: why a disabled item is refused. */
  title?: string
  /** A rule above the item. */
  separator?: boolean
  /** An item of a check list (`menuitemcheckbox`): whether it is on. */
  checked?: boolean
  /** The menu stays open after it runs (a check list's toggles). */
  keepOpen?: boolean
  onSelect(): void
}

/** What a context menu opened on: the cell under the pointer and the selection then. */
export interface GridMenuTarget {
  row: GridRow
  columnId: string
  range: CellRange
}
