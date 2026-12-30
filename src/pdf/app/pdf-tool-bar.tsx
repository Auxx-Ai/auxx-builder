/**
 * The bar of the running hosted tool in the PDF app. A sketch session's icon-only modify buttons
 * leave the bar while the ribbon's button row shows, and stay where it does not: a tile window, a
 * collapsed ribbon, a phone (ES2). The check is here, where the bar renders, because only here is
 * its window known: the app draws the bar in the followed tab's tile, which may be in a tile
 * window. The tool's row keeps the field, so its typed event still routes (the ribbon sends it),
 * and the app's bar keys read the whole row. A field the tool flags `hiddenOnBar` leaves it
 * everywhere, so it also leaves the command line, which reads the rows on screen.
 */
import { useMemo } from 'react'
import { useRibbonButtonsShowing } from '../../shell/ui/ribbon/ribbon-visibility'
import {
  type StatusField,
  ToolStatusBar,
  type ToolStatusBarProps,
  type ToolStatusRow,
} from '../../shell/ui/tool-status-bar'
import { SKETCH_MODIFY_FIELD } from '../measure/sketch'
import type { PdfAppStatusField } from '../tools/common'

/** A field the ribbon's Edit sketch tab holds: the modify tools, Simplify, Connect and Merge points. */
const onSketchTab = (field: StatusField<PdfAppStatusField>) =>
  field.kind === 'simplify' ||
  field.kind === 'sketch-points' ||
  ('field' in field && field.field === SKETCH_MODIFY_FIELD)

/** `row` without the fields the Edit sketch tab holds; `row` itself when it has none. */
export function withoutSketchModifyField(
  row: ToolStatusRow<PdfAppStatusField>,
): ToolStatusRow<PdfAppStatusField> {
  const fields = row.row?.fields
  if (!fields?.some(onSketchTab)) return row
  return {
    ...row,
    row: {
      ...row.row!,
      fields: fields.filter((field) => !onSketchTab(field)),
    },
  }
}

/** `row` without the fields its tool flags `hiddenOnBar`; `row` itself when it has none. */
export function withoutHiddenFields(
  row: ToolStatusRow<PdfAppStatusField>,
): ToolStatusRow<PdfAppStatusField> {
  const fields = row.row?.fields
  const hidden = (field: StatusField<PdfAppStatusField>) =>
    'hiddenOnBar' in field && !!field.hiddenOnBar
  if (!fields?.some(hidden)) return row
  return { ...row, row: { ...row.row!, fields: fields.filter((field) => !hidden(field)) } }
}

export function PdfToolBar({ row, ...bar }: ToolStatusBarProps<PdfAppStatusField>) {
  const ribbonButtons = useRibbonButtonsShowing()
  const shown = useMemo(
    () => withoutHiddenFields(ribbonButtons ? withoutSketchModifyField(row) : row),
    [row, ribbonButtons],
  )
  return <ToolStatusBar row={shown} {...bar} />
}
