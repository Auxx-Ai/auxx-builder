/**
 * Copy, paste, fill and clear of the grid as pure plans. Ported from auxxai's
 * `use-cell-clipboard.ts` and `use-fill-drag.ts`, rewritten: TSV is Excel-quoted both ways (cells
 * with tabs, line breaks or a leading quote), a copy writes an HTML table beside it, numbers go out
 * as numbers (a quantity as its amount and its unit in two columns), a paste past the last row adds
 * rows, and every plan is one `GridEdit` the host commits as one undo step.
 */
import { htmlCell, htmlTable, parseHtmlFormulas, parseHtmlTable } from './clipboard-html'
import {
  type ClipCell,
  coerceForPaste,
  copyPayload,
  type GridColumn,
  type GridFormulaValue,
  parseNumberText,
} from './fields'
import { heldFormula } from './formula-edit'
import { type GridIndex, type RangeBounds, fillPairs, rangeBounds, rangeFromBounds } from './range'
import type { CellRange, CoerceReason, CopyCellPayload, GridEdit, GridRow } from './types'

/** Whether a cell must be quoted to survive TSV: a tab, a line break or a leading quote. */
const needsQuotes = (cell: string) => /[\t\n\r]/.test(cell) || cell.startsWith('"')

/** Rows of cells to TSV as Excel writes it: quoted cells double their quotes; lines end in `\n`. */
export function serializeTsv(rows: readonly (readonly string[])[]): string {
  let out = ''
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    for (let c = 0; c < row.length; c++) {
      if (c > 0) out += '\t'
      const cell = row[c]
      out += needsQuotes(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
    }
    out += '\n'
  }
  return out
}

/**
 * TSV to rows of cells as Excel and Google Sheets read it: a cell that starts with a quote runs to
 * the matching quote (doubled quotes are one, tabs and line breaks are kept); a quote that is not
 * closed right before a tab or line break makes the cell plain text. `\r\n` and `\r` end lines; a
 * final line break adds no empty row.
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = []
  if (text === '') return rows
  let row: string[] = []
  let i = 0
  const n = text.length
  const endRow = () => {
    rows.push(row)
    row = []
  }
  while (i <= n) {
    if (i === n) {
      // The text ended right after a separator or at the start of a line.
      if (row.length > 0) {
        row.push('')
        endRow()
      }
      break
    }
    let cell: string | null = null
    let next = i
    if (text[i] === '"') {
      let value = ''
      let j = i + 1
      let closed = false
      while (j < n) {
        const ch = text[j]
        if (ch === '"') {
          if (text[j + 1] === '"') {
            value += '"'
            j += 2
            continue
          }
          closed = true
          j++
          break
        }
        value += ch
        j++
      }
      if (closed && (j === n || text[j] === '\t' || text[j] === '\n' || text[j] === '\r')) {
        cell = value
        next = j
      }
    }
    if (cell === null) {
      let j = i
      while (j < n && text[j] !== '\t' && text[j] !== '\n' && text[j] !== '\r') j++
      cell = text.slice(i, j)
      next = j
    }
    row.push(cell)
    if (next >= n) {
      endRow()
      break
    }
    const sep = text[next]
    if (sep === '\t') {
      i = next + 1
      continue
    }
    // A line break: `\r\n`, `\n` or `\r`.
    i = next + (sep === '\r' && text[next + 1] === '\n' ? 2 : 1)
    endRow()
    if (i === n) break
  }
  return rows
}

/**
 * The last copy in this tab, keyed by the TSV it wrote, so a paste of that same text takes the typed
 * values (lossless, without a custom clipboard type and the browser's permission prompt).
 */
let stash: { tsv: string; rows: CopyCellPayload[][] } | null = null

export function stashCopy(tsv: string, rows: CopyCellPayload[][]): void {
  stash = { tsv, rows }
}

/**
 * Clipboard contents to cells: this tab's own copy when the text is that copy, else the TSV
 * parsed, else (no text: Safari hands some sources over as HTML only) the first HTML table.
 */
export function parseClipboardRows(plainText: string, html = ''): CopyCellPayload[][] {
  if (stash && stash.tsv === plainText) return stash.rows
  const cells = plainText ? parseTsv(plainText) : html ? parseHtmlTable(html) : []
  // CF11: this grid's formula cells from another tab carry their formulas in the HTML.
  const formulas = html ? parseHtmlFormulas(html) : []
  return cells.map((row, r) =>
    row.map((display, c) => {
      const formula = formulas[r]?.[c]
      return formula ? { display, formula } : { display }
    }),
  )
}

/** A copied cell's formula with its column's scope (CF11), when it is a formula cell of one. */
function copiedFormula(column: GridColumn, row: GridRow): CopyCellPayload['formula'] {
  const scope = column.field.formula?.clipScope
  if (scope === undefined || row.kind !== 'line') return undefined
  const text = heldFormula(column.field, row, column.id)
  return text === null ? undefined : { text, scope, from: row.id }
}

/**
 * The formula a pasted or filled cell writes (CF11): the copied formula when the target column's
 * formulas are of the same scope and its cell can hold one, its own references moved to the row
 * (`GridFormulaEditor.relocate`); else undefined (the value is written).
 */
function formulaInto(
  formula: CopyCellPayload['formula'],
  column: GridColumn,
  row: GridRow | undefined,
): GridFormulaValue | undefined {
  const editor = column.field.formula
  if (!formula || !editor || editor.clipScope !== formula.scope) return undefined
  if (row && editor.refusal?.(row, column.id)) return undefined
  // CF11: into another row, the host moves the formula's own references with it.
  if (row && formula.from !== undefined && formula.from !== row.id && editor.relocate)
    return { formula: editor.relocate(formula.text, formula.from, row.id) }
  return { formula: formula.text }
}

export interface GridData {
  rows: readonly GridRow[]
  columns: readonly GridColumn[]
  index: GridIndex
  isEditable(row: GridRow, columnId: string): boolean
}

/**
 * The cells of a range as TSV, as an HTML table and as payloads (for the same-tab stash). Both
 * clipboard forms carry numbers as numbers: plain digits in TSV, `x:num` with Excel's number format
 * in HTML; a quantity is two columns, its amount and its unit, so a spreadsheet can sum it.
 */
export function buildCopy(
  range: CellRange,
  data: GridData,
): { tsv: string; html: string; rows: CopyCellPayload[][] } {
  const b = rangeBounds(range)
  const rowIndexes: number[] = []
  for (let r = b.top; r <= b.bottom; r++) rowIndexes.push(r)
  return buildRowsCopy(rowIndexes, b.left, b.right, data)
}

/**
 * The cells of the rows at `rowIndexes` (in that order) from column `left` to `right`, as
 * `buildCopy` writes them: the copy of the selected rows in row selection mode (`TE-1` of
 * one-table-engine.md), which need not be contiguous.
 */
export function buildRowsCopy(
  rowIndexes: readonly number[],
  left: number,
  right: number,
  data: GridData,
): { tsv: string; html: string; rows: CopyCellPayload[][] } {
  const b = { left, right }
  const payloads: CopyCellPayload[][] = []
  const texts: string[][] = []
  const html: string[] = []
  for (const r of rowIndexes) {
    const row = data.rows[r]
    if (!row) continue
    const cells: CopyCellPayload[] = []
    const line: string[] = []
    let tds = ''
    for (let c = b.left; c <= b.right; c++) {
      const column = data.columns[c]
      if (!column) continue
      const value = row.values[column.id]
      const formula = copiedFormula(column, row)
      cells.push({ ...copyPayload(column.field, value), ...(formula ? { formula } : {}) })
      let clip: ClipCell[] = column.field.clip(value)
      // A header, footer or total row's label stands in the grid's first column.
      if (c === 0 && row.kind !== 'line' && row.label)
        clip = [{ text: row.label }, ...clip.slice(1).map(() => ({ text: '' }))]
      for (const [k, cell] of clip.entries()) {
        line.push(cell.text)
        tds += htmlCell(cell, k === 0 ? formula : undefined)
      }
    }
    payloads.push(cells)
    texts.push(line)
    html.push(tds)
  }
  return { tsv: serializeTsv(texts), html: htmlTable(html), rows: payloads }
}

/**
 * A pasted row laid onto the columns from `left`: a bare amount followed by a unit the target
 * quantity column knows joins into one cell (`120` and `SF` as `120 SF`), as this grid's copies
 * write quantities.
 */
export function joinUnitCells(
  row: readonly CopyCellPayload[],
  columns: readonly GridColumn[],
  left: number,
): readonly CopyCellPayload[] {
  let out: CopyCellPayload[] | null = null
  let c = left
  for (let k = 0; k < row.length; k++, c++) {
    const cell = row[k]
    const next = row[k + 1]
    const field = columns[c]?.field
    if (
      field?.isUnit &&
      next &&
      cell.raw === undefined &&
      next.raw === undefined &&
      parseNumberText(cell.display) !== null &&
      field.isUnit(next.display)
    ) {
      out ??= row.slice(0, k)
      out.push({
        display: `${cell.display.trim()} ${next.display.trim()}`,
        ...(cell.formula ? { formula: cell.formula } : {}),
      })
      k++
    } else out?.push(cell)
  }
  return out ?? row
}

export type SkipReasons = Map<CoerceReason, number>

export interface EditPlan {
  edit: GridEdit
  skipped: SkipReasons
  /** What the selection covers afterwards. */
  selection: RangeBounds
}

const bump = (reasons: SkipReasons, reason: CoerceReason, by = 1) =>
  reasons.set(reason, (reasons.get(reason) ?? 0) + by)

/**
 * The index from which a paste adds rows: right after the last line, so the rows that close the
 * grid (the last footer, the grand total, the placeholder) are past the end; with no lines, the
 * placeholder's.
 */
export function appendIndex(rows: readonly GridRow[]): number {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === 'line') return i + 1
  const placeholder = rows.findIndex((row) => row.kind === 'placeholder')
  return placeholder === -1 ? rows.length : placeholder
}

/**
 * A paste into the range: a block lands at the range's top left; one copied cell fills the whole
 * range. Rows from the placeholder on (or past the last row) become new rows of the same edit.
 * Cells that cannot take a value are skipped and counted by reason.
 */
export function buildPastePlan(
  pasted: readonly (readonly CopyCellPayload[])[],
  range: CellRange,
  data: GridData,
): EditPlan {
  const b = rangeBounds(range)
  const skipped: SkipReasons = new Map()
  const edit: GridEdit = { kind: 'paste', updates: [], newRows: [] }
  const source = pasted.map((row) => joinUnitCells(row, data.columns, b.left))
  const single = source.length === 1 && source[0].length === 1
  const height = single ? b.bottom - b.top + 1 : source.length
  const width = single
    ? b.right - b.left + 1
    : source.reduce((most, r) => Math.max(most, r.length), 0)
  const firstNew = appendIndex(data.rows)
  for (let r = 0; r < height; r++) {
    const sourceRow = single ? source[0] : source[r]
    const target = b.top + r
    const isNew = target >= firstNew
    const row = isNew ? undefined : data.rows[target]
    const values: Record<string, unknown> = {}
    let any = false
    const cols = single ? width : sourceRow.length
    for (let c = 0; c < cols; c++) {
      const cell = single ? sourceRow[0] : sourceRow[c]
      const column = data.columns[b.left + c]
      if (!column) {
        bump(skipped, 'out-of-bounds')
        continue
      }
      if (!column.editable || (row && !data.isEditable(row, column.id))) {
        bump(skipped, 'read-only')
        continue
      }
      // CF11: a formula copied in the same scope pastes as the formula.
      const formula = formulaInto(cell.formula, column, row)
      const result = formula
        ? { ok: true as const, value: formula }
        : coerceForPaste(cell, column.field)
      if (!result.ok) {
        bump(skipped, result.reason)
        continue
      }
      if (isNew) {
        values[column.id] = result.value
        any = true
      } else if (row) edit.updates.push({ rowId: row.id, columnId: column.id, value: result.value })
    }
    if (isNew && any) edit.newRows.push(values)
  }
  return {
    edit,
    skipped,
    selection: {
      top: b.top,
      left: b.left,
      bottom: b.top + height - 1,
      right: Math.min(b.left + width - 1, data.columns.length - 1),
    },
  }
}

/**
 * A fill of `preview` from `source` (the fill handle, ⌘D and ⌘R): every cell outside the source
 * takes the source cell its tile position names, coerced to its own field.
 */
export function buildFillPlan(source: RangeBounds, preview: RangeBounds, data: GridData): EditPlan {
  const skipped: SkipReasons = new Map()
  const edit: GridEdit = { kind: 'fill', updates: [], newRows: [] }
  const firstNew = appendIndex(data.rows)
  for (const pair of fillPairs(source, preview)) {
    const row = data.rows[pair.row]
    const column = data.columns[pair.col]
    const from = data.rows[pair.sourceRow]
    const fromColumn = data.columns[pair.sourceCol]
    if (!row || !column || !from || !fromColumn || pair.row >= firstNew) continue
    if (!column.editable || !data.isEditable(row, column.id)) {
      bump(skipped, 'read-only')
      continue
    }
    // CF11: a fill copies a formula cell's formula (its own-field names stay the line's own).
    const formula = formulaInto(copiedFormula(fromColumn, from), column, row)
    const payload = copyPayload(fromColumn.field, from.values[fromColumn.id])
    const result = formula
      ? { ok: true as const, value: formula }
      : coerceForPaste(payload, column.field)
    if (result.ok) edit.updates.push({ rowId: row.id, columnId: column.id, value: result.value })
    else bump(skipped, result.reason)
  }
  return { edit, skipped, selection: preview }
}

/**
 * ⌘D (down) and ⌘R (right) over the range: the first row (column) fills the rest; a range one row
 * (column) deep copies the cell above (to the left), as in Excel. Null when there is nothing to fill.
 */
export function fillShortcutBounds(
  range: CellRange,
  direction: 'down' | 'right',
): { source: RangeBounds; preview: RangeBounds } | null {
  const b = rangeBounds(range)
  if (direction === 'down') {
    const top = b.top === b.bottom ? b.top - 1 : b.top
    if (top < 0) return null
    return { source: { ...b, top, bottom: top }, preview: { ...b, top } }
  }
  const left = b.left === b.right ? b.left - 1 : b.left
  if (left < 0) return null
  return { source: { ...b, left, right: left }, preview: { ...b, left } }
}

/** Delete over the range: every editable cell cleared. */
export function buildClearPlan(range: CellRange, data: GridData): EditPlan {
  const b = rangeBounds(range)
  const rowIndexes: number[] = []
  for (let r = b.top; r <= b.bottom; r++) rowIndexes.push(r)
  return { ...buildRowsClearPlan(rowIndexes, b.left, b.right, data), selection: b }
}

/**
 * Every editable cell of the rows at `rowIndexes` from column `left` to `right` cleared, as one
 * edit: a cut of the selected rows in row selection mode. The selection is the rows' span.
 */
export function buildRowsClearPlan(
  rowIndexes: readonly number[],
  left: number,
  right: number,
  data: GridData,
): EditPlan {
  let top = rowIndexes.length ? rowIndexes[0] : 0
  let bottom = top
  for (const r of rowIndexes) {
    if (r < top) top = r
    if (r > bottom) bottom = r
  }
  const b = { top, bottom, left, right }
  const edit: GridEdit = { kind: 'clear', updates: [], newRows: [] }
  const skipped: SkipReasons = new Map()
  for (const r of rowIndexes) {
    const row = data.rows[r]
    if (!row || row.kind !== 'line') continue
    for (let c = b.left; c <= b.right; c++) {
      const column = data.columns[c]
      if (!column) continue
      if (!column.editable || !data.isEditable(row, column.id)) continue
      // A formula that failed shows no value, and Delete still clears it (CF6).
      if (row.values[column.id] == null && heldFormula(column.field, row, column.id) === null)
        continue
      edit.updates.push({ rowId: row.id, columnId: column.id, value: null })
    }
  }
  return { edit, skipped, selection: b }
}

/** One message for the skipped cells: the count and the most common reason. */
export function skippedMessage(
  skipped: SkipReasons,
  label: (r: CoerceReason) => string,
): string | null {
  let total = 0
  let top: [CoerceReason, number] | null = null
  for (const entry of skipped) {
    total += entry[1]
    if (!top || entry[1] > top[1]) top = entry
  }
  if (!top) return null
  return `${total} cell${total === 1 ? '' : 's'} skipped (mostly ${label(top[0])})`
}

/**
 * The rows a paste wrote, by id: the lines it covered, then the new ones by the ids the host gave
 * them. In a grouped or sorted view a line may move to its group, so the selection after the paste
 * follows these ids, not the indexes the paste landed on.
 */
export function pastedRowIds(
  plan: EditPlan,
  data: GridData,
  newRowIds: readonly string[],
): string[] {
  const ids: string[] = []
  const end = Math.min(plan.selection.bottom, appendIndex(data.rows) - 1)
  for (let r = plan.selection.top; r <= end; r++) {
    const row = data.rows[r]
    if (row?.kind === 'line') ids.push(row.id)
  }
  return [...ids, ...newRowIds]
}

/**
 * The selection over rows given by id, from column `left` to `right`, once all are shown: the run
 * of them around the first (all of them when they are contiguous). Null while one is not shown.
 * `elsewhere` counts those outside the run (moved to other groups).
 */
export function selectRows(
  rowIds: readonly string[],
  left: number,
  right: number,
  index: GridIndex,
): { range: CellRange; elsewhere: number } | null {
  if (rowIds.length === 0) return null
  const shown = new Set<number>()
  for (const id of rowIds) {
    const i = index.rowIdToIndex.get(id)
    if (i === undefined) return null
    shown.add(i)
  }
  const first = index.rowIdToIndex.get(rowIds[0]) as number
  let top = first
  let bottom = first
  while (shown.has(top - 1)) top--
  while (shown.has(bottom + 1)) bottom++
  const range = rangeFromBounds(index, { top, bottom, left, right })
  return range ? { range, elsewhere: shown.size - (bottom - top + 1) } : null
}
