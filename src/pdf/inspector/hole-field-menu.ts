/**
 * The pick of a holes field's choices, for the sheet's hole badge and the right-click Hole submenu,
 * over the first holes field of the area in list order: its choices, then Inherited, which drops
 * what the holes hold of their own. A row of `holeFieldRowsOf`, so it reads and writes as the
 * Inspector does. Pure.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { HOLE_FIELD_TEXTS } from '../commands/hole-fields'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { categoryKey } from '../model/zone'
import type { PdfMarkup } from '../model/markup'
import {
  choiceRowValue,
  fieldRowResetMutation,
  fieldRowWriteMutation,
  holeFieldRowsOf,
} from './field-rows'

/** The row that goes back to what a hole inherits. */
export const HOLE_MENU_INHERITED = 'inherited'
const INHERITED_LABEL = 'Inherited'

export interface PdfHoleFieldMenu {
  fieldId: string
  fieldName: string
  /** One value, or several as tags, where a pick adds or takes off. */
  tags: boolean
  /** `Hole` for one hole, `Holes` for several: the submenu's name. */
  title: string
  /** The holes it writes, as `setHoleFieldValuesMutation` names them. */
  loops: readonly number[]
  /** The choices, each row's id its name as it is written, then Inherited. */
  rows: readonly { id: string; label: string }[]
  /** The row that reads checked: the one value all hold of their own; Inherited when none holds one. */
  value: string | null
  /** The values every hole of `loops` reads, own or inherited: a tags field's marks. */
  checked: readonly string[]
  /** Why nothing may be picked, or null. */
  disabledReason: string | null
  /** The write of a pick, one undo step. */
  choose(id: string): HistoryMutation<PdfDocument>
}

/**
 * The menu of `markup`'s first holes field over `loops` (`PaperHole.loop`s; none: every hole). Null where
 * the rows are: any other markup, no holes, a family with no holes field.
 */
export function holeFieldMenu(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  loops: readonly number[] = [],
): PdfHoleFieldMenu | null {
  const rows = holeFieldRowsOf(document, markup, loops)
  const row = rows?.rows[0]
  if (!rows?.holes || !row) return null
  const { field } = row
  const tags = field.several === 'tags'
  const checked = row.chosen.filter((chosen) => chosen.on === 'all').map((chosen) => chosen.name)
  const value =
    row.own === 'none'
      ? HOLE_MENU_INHERITED
      : row.own === 'all' && !row.state.mixed && checked.length === 1
        ? checked[0]
        : null
  return {
    fieldId: field.id,
    fieldName: field.name,
    tags,
    title: rows.holes.loops.length === 1 ? 'Hole' : 'Holes',
    loops: rows.holes.loops,
    rows: [
      ...row.choices.map((choice) => ({ id: choice.name, label: choice.name })),
      { id: HOLE_MENU_INHERITED, label: INHERITED_LABEL },
    ],
    value,
    checked,
    disabledReason: rows.locked
      ? LOCKED_MARKUP_MESSAGE
      : row.readOnly
        ? HOLE_FIELD_TEXTS.readOnly(field.name)
        : null,
    choose: (id) => {
      if (id === HOLE_MENU_INHERITED) return fieldRowResetMutation(rows, field.id)
      const on = !checked.some((name) => categoryKey(name) === categoryKey(id))
      return fieldRowWriteMutation(rows, field.id, choiceRowValue(row, id, on))
    },
  }
}
