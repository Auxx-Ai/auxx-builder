/**
 * The takeoff sheet's columns as grid fields: the workbook's element tabs
 * (`src/takeoff/element-grid.ts`, the takeoff sheet of workbook-to-estimate.md WE5) and the
 * Estimator's Line rows tile (`src/estimator/app/line-rows-grid.ts`, WE15), so they show the same
 * columns the same way. It lives in the shell because the workbook may not load estimator code: it
 * knows the column kinds and nothing of the estimate.
 */
import {
  booleanField,
  choiceField,
  DEFAULT_FORMAT,
  type GridChoice,
  type GridColumn,
  type GridFormatContext,
  numberField,
  textField,
} from '../ui/grid/fields'

/** The kinds of column a takeoff sheet has (the workbook's; Line rows uses a few of them). */
export type TakeoffSheetColumnKind =
  | 'source'
  | 'category'
  | 'role'
  | 'include'
  | 'input'
  | 'member'
  | 'formula'
  | 'condition'
  | 'status'
  | 'measure'
  | 'size'
  /** workbook-to-estimate.md WE7: a work item, worked out by the workbook: read-only, summed. */
  | 'workItem'

/** What a column builder needs to know of a sheet column. */
export interface TakeoffSheetColumnSpec {
  id: string
  kind: TakeoffSheetColumnKind
  header: string
}

/** Source, the categories, Role and Include stay in place when the sheet scrolls sideways. */
export const isFrozenTakeoffSheetKind = (kind: TakeoffSheetColumnKind): boolean =>
  kind === 'source' ||
  kind === 'condition' ||
  kind === 'category' ||
  kind === 'role' ||
  kind === 'include'

/**
 * The grid column of a sheet column: Source as text (counted in footers), a category or the Role as
 * a choice (`choices`, with `noValue` naming no value of a category), Include as yes or no, inputs
 * and members as numbers to three places (members summed). Categories, Role, Include and inputs
 * take edits unless `readOnly`. The workbook's: the condition and status as read-only text, a
 * measure as a number summed in footers (a correction), a size as a number that is not, a work item
 * (WE7) as a read-only number summed in footers.
 */
export function takeoffSheetGridColumn(
  column: TakeoffSheetColumnSpec,
  options: {
    format?: GridFormatContext
    choices?: readonly GridChoice[]
    noValue?: string
    readOnly?: boolean
  } = {},
): GridColumn {
  const format = options.format ?? DEFAULT_FORMAT
  const editable = !options.readOnly
  const base = { id: column.id, header: column.header }
  switch (column.kind) {
    case 'source':
      return { ...base, width: 150, field: textField({ aggregate: 'count' }), editable: false }
    case 'category':
      return {
        ...base,
        width: 130,
        field: choiceField(options.choices ?? [], { blank: options.noValue }),
        editable,
      }
    case 'role':
      return { ...base, width: 90, field: choiceField(options.choices ?? []), editable }
    case 'include':
      return { ...base, width: 64, field: booleanField(), editable }
    case 'input':
      return { ...base, width: 100, field: numberField(3, format, 'none'), editable }
    case 'member':
      return { ...base, width: 120, field: numberField(3, format, 'sum'), editable: false }
    case 'formula': {
      // A calculator column (WB48): worked out, so read-only, with no total, since a height has
      // none; a row may give text or yes/no.
      const field = numberField(3, format, 'none')
      const text = (value: unknown) =>
        typeof value === 'string'
          ? value
          : typeof value === 'boolean'
            ? value
              ? 'Yes'
              : 'No'
            : field.format(value)
      return { ...base, width: 110, field: { ...field, format: text }, editable: false }
    }
    case 'condition':
      return { ...base, width: 150, field: textField(), editable: false }
    case 'status':
      return { ...base, width: 84, field: textField(), editable: false }
    case 'measure':
      return { ...base, width: 100, field: numberField(2, format, 'sum'), editable }
    case 'size':
      return { ...base, width: 90, field: numberField(3, format, 'none'), editable }
    case 'workItem':
      // WE20: a work item is always a sum over rows, so its Total adds up whatever it measures.
      return { ...base, width: 110, field: numberField(2, format, 'sum'), editable: false }
  }
}
