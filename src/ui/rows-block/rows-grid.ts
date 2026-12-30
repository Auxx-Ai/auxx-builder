/**
 * The column grid of a Rows block (`rows-block.tsx`): each column's width as a CSS grid track, and the
 * width under which the table scrolls sideways rather than squeezing its cells.
 */

/**
 * A column's width: `min` pixels; with `fr`, it also takes that share of the room left over. With
 * `label`, the field panel's label column width (`--field-panel-label-w`), so the column's line
 * meets the panel rows' line between label and value; `min` is the width outside a panel.
 */
export interface RowsColumnWidth {
  readonly min: number
  readonly fr?: number | undefined
  readonly label?: boolean | undefined
}

/** The field panel's label column width, set on the panel root (`field-panel.tsx`). */
const LABEL_WIDTH_VAR = '--field-panel-label-w'

/** The width of the trailing column that holds a row's ×. */
export const ROWS_REMOVE_COLUMN_WIDTH = 24

/**
 * One track: `44px` for a fixed column, `minmax(58px,1fr)` for one that grows,
 * `var(--field-panel-label-w,154px)` for one as wide as the panel's labels.
 */
export function rowsColumnTrack(width: RowsColumnWidth): string {
  if (width.label) return `var(${LABEL_WIDTH_VAR},${width.min}px)`
  return width.fr === undefined ? `${width.min}px` : `minmax(${width.min}px,${width.fr}fr)`
}

/**
 * The grid of `widths`, with the remove column after them when `removeColumn`: its
 * `grid-template-columns` and the minimum width of the whole table, in pixels (a label column at its
 * `min`) and as CSS (a label column at the panel's label width).
 */
export function rowsGridTemplate(
  widths: readonly RowsColumnWidth[],
  removeColumn: boolean,
): { columns: string; minWidth: number; minWidthCss: string } {
  const tracks = widths.map(rowsColumnTrack)
  if (removeColumn) tracks.push(`${ROWS_REMOVE_COLUMN_WIDTH}px`)
  const remove = removeColumn ? ROWS_REMOVE_COLUMN_WIDTH : 0
  const fixed = widths.reduce((sum, width) => (width.label ? sum : sum + width.min), 0) + remove
  const labels = widths.filter((width) => width.label).map(rowsColumnTrack)
  return {
    columns: tracks.join(' '),
    minWidth: widths.reduce((sum, width) => sum + width.min, 0) + remove,
    minWidthCss: labels.length ? `calc(${[...labels, `${fixed}px`].join(' + ')})` : `${fixed}px`,
  }
}
