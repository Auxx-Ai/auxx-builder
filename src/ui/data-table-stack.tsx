/**
 * A `DataTable` as a list of rows on a phone (`DataTable`'s `stack`), where its columns do not
 * fit: a row's label and its `inline` cells on one line, and its other cells under them, each
 * beside its column's heading, once the row is opened. The elements and the cells are the table's;
 * `data-table-stack.css` lays them out.
 */
import { SlidersHorizontal } from 'lucide-react'
import { createContext, type CSSProperties, type ReactNode, useContext, useState } from 'react'
import './data-table-stack.css'

export interface DataTableStack {
  /** The cells beside the label: the row's second or third, or its last (the row's action). */
  inline?: readonly ('2' | '3' | 'last')[]
  /** The rows are always open: they have a cell or two under the label. */
  open?: boolean
}

/** The stacked table around a row; null in a table laid out in columns. */
export const DataTableStackContext = createContext<DataTableStack | null>(null)

/** What a stacked row's label shows and toggles; null for a row that does not open. */
export const StackedRowContext = createContext<{ open: boolean; toggle: () => void } | null>(null)

/** The column headings, which the cells show before their content (CSS strings). */
export function stackHeadings(
  columns: readonly { heading: ReactNode }[],
  last: ReactNode,
): CSSProperties {
  const named = [
    ...columns.map(({ heading }, index) => [`--stack-${index + 1}`, heading] as const),
    ['--stack-last', last] as const,
  ]
  return Object.fromEntries(
    named.flatMap(([name, heading]) =>
      typeof heading === 'string' && heading ? [[name, JSON.stringify(heading)]] : [],
    ),
  )
}

/** A row's open state in a stacked table; `plain`: it has nothing under its line. */
export function useStackedRow(plain = false) {
  const stack = useContext(DataTableStackContext)
  const [open, setOpen] = useState(false)
  const opens = !!stack && !stack.open && !plain
  return {
    shown: !!stack && !plain && (stack.open || open),
    context: opens ? { open, toggle: () => setOpen(!open) } : null,
  }
}

/** The button at the end of a stacked row's label that opens its cells. */
export function StackedRowToggle() {
  const row = useContext(StackedRowContext)
  if (!row) return null
  return (
    <button
      type="button"
      className="data-table-stack-toggle"
      aria-label="Settings"
      aria-expanded={row.open}
      onClick={row.toggle}
    >
      <SlidersHorizontal aria-hidden />
    </button>
  )
}
