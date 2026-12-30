/**
 * Commands of the Markups List (PDF-3 plan): the list setup saved with the document
 * (`records.markupsList`: columns, widths, filter, sort, grouping), one undoable edit per change,
 * as a schedule view's setup is with a design; the cell edits of Status, Subject, Layer, Label and
 * the custom columns, one undoable command each over the markups edited (Mixed for several); and
 * the custom columns' setup: add, change, delete and order.
 *
 * Every function returns a `HistoryMutation` for `PdfRunCommand` (the Inspector's runner). A
 * change that leaves the setup as it was writes nothing, so it leaves no undo entry.
 */
import { clamp } from '../../units/numbers'
import type { HistoryMutation } from '../../shell/history/document-history'
import { writeMeasurementLabel } from '../commands/dimension-text'
import {
  markupCommandId,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
  type MarkupCommandOptions,
} from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import { roundMarkupPoints } from '../model/markup'
import { DECIMAL_PLACES_MAX } from '../../units/length'
import type { PdfMarkup } from '../model/markup'
import {
  customColumnIdOf,
  customColumnKey,
  isBuiltinGrouping,
  isBuiltinListColumn,
  PDF_CUSTOM_COLUMN_KINDS,
  PDF_CUSTOM_NUMBER_SPLITS,
  type PdfCustomNumberSplit,
  type PdfRuleBand,
  type PdfRuleOtherwise,
  PDF_MARKUPS_LIST_COLUMNS,
  type PdfCustomColumn,
  type PdfCustomColumnKind,
  type PdfMarkupsListColumnKey,
  type PdfMarkupsListFilter,
  type PdfMarkupsListGroupBy,
  type PdfMarkupsListSetup,
  type PdfMarkupsListSort,
} from '../model/markups-list'
import { isMeasurementMarkup } from '../measure/scale'
import type { MarkupsListEditableColumn } from './columns'
import type { PdfField } from '../model/field'
import {
  customFormulaError,
  formulaFieldsOf,
  formulaNameKey,
  NO_CHOICE,
  renameInFormula,
} from './custom-columns'
import { setMarkupsListNoteTextMutation } from './note-cells'

export const LAST_COLUMN_MESSAGE = 'The Markups List needs at least one column.'
export const UNKNOWN_CUSTOM_COLUMN_MESSAGE = 'The custom column no longer exists.'
export const FORMULA_CELL_MESSAGE =
  'A formula column is computed. Change its formula in Custom columns.'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Writes `next` as the list setup when it differs (one undoable edit). */
function writeSetup(
  update: (setup: PdfMarkupsListSetup) => PdfMarkupsListSetup,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const current = candidate.records.markupsList
    const next = update(structuredClone(current))
    if (!same(current, next)) candidate.records.markupsList = next
  }
}

/** Replaces the whole setup (Reset, or a setup prepared elsewhere). */
export const setMarkupsListSetupMutation = (setup: PdfMarkupsListSetup) =>
  writeSetup(() => structuredClone(setup))

/**
 * Where a column goes among the shown ones: built-in columns in the default order, then custom
 * columns in their setup order.
 */
function columnRank(setup: PdfMarkupsListSetup, id: PdfMarkupsListColumnKey): number {
  if (isBuiltinListColumn(id)) return PDF_MARKUPS_LIST_COLUMNS.indexOf(id)
  const custom = setup.customColumns.findIndex((column) => column.id === customColumnIdOf(id))
  return PDF_MARKUPS_LIST_COLUMNS.length + (custom < 0 ? setup.customColumns.length : custom)
}

/** Shows `id` where `columnRank` puts it among the shown columns (no-op when shown). */
function showColumn(setup: PdfMarkupsListSetup, id: PdfMarkupsListColumnKey): void {
  if (setup.columns.some((column) => column.id === id)) return
  const order = columnRank(setup, id)
  const before = setup.columns.findIndex((column) => columnRank(setup, column.id) > order)
  setup.columns.splice(before < 0 ? setup.columns.length : before, 0, { id, widthPx: null })
}

/**
 * Shows or hides a column (the column picker). A shown column goes where the default order puts
 * it among the shown ones, custom columns after the built-in ones; hiding the last column is
 * refused.
 */
export const setMarkupsListColumnVisibleMutation = (
  id: PdfMarkupsListColumnKey,
  visible: boolean,
) =>
  writeSetup((setup) => {
    const index = setup.columns.findIndex((column) => column.id === id)
    if (!visible) {
      if (index < 0) return setup
      if (setup.columns.length === 1) refuse(LAST_COLUMN_MESSAGE)
      setup.columns.splice(index, 1)
      return setup
    }
    const customId = customColumnIdOf(id)
    if (customId !== null && !setup.customColumns.some((column) => column.id === customId))
      refuse(UNKNOWN_CUSTOM_COLUMN_MESSAGE)
    showColumn(setup, id)
    return setup
  })

/** Moves a shown column to `toIndex` among the shown columns (clamped). */
export const moveMarkupsListColumnMutation = (id: PdfMarkupsListColumnKey, toIndex: number) =>
  writeSetup((setup) => {
    const index = setup.columns.findIndex((column) => column.id === id)
    if (index < 0) return setup
    const [column] = setup.columns.splice(index, 1)
    const target = clamp(Math.round(toIndex), 0, setup.columns.length)
    setup.columns.splice(target, 0, column)
    return setup
  })

/**
 * Orders the shown columns as `ids` (a header dragged in the grid): those named first in that
 * order, the others after them as they were; ids not shown are skipped.
 */
export const setMarkupsListColumnOrderMutation = (ids: readonly string[]) =>
  writeSetup((setup) => {
    const named = new Set(ids)
    const byId = new Map(setup.columns.map((column) => [column.id as string, column]))
    setup.columns = [
      ...ids.flatMap((id) => {
        const column = byId.get(id)
        return column ? [column] : []
      }),
      ...setup.columns.filter((column) => !named.has(column.id)),
    ]
    return setup
  })

/** A shown column's width in CSS px, or `null` for its natural width. */
export const setMarkupsListColumnWidthMutation = (
  id: PdfMarkupsListColumnKey,
  widthPx: number | null,
) =>
  writeSetup((setup) => {
    const column = setup.columns.find((candidate) => candidate.id === id)
    if (!column) return setup
    if (widthPx !== null && !(Number.isFinite(widthPx) && widthPx > 0))
      refuse('A column width must be a positive number.')
    column.widthPx = widthPx === null ? null : Math.round(widthPx)
    return setup
  })

/** Changes the filter fields present in `patch`. */
export const setMarkupsListFilterMutation = (
  patch: Partial<Omit<PdfMarkupsListFilter, 'overriddenText'>> & { overriddenText?: boolean },
) =>
  writeSetup((setup) => {
    for (const [key, value] of Object.entries(patch) as [keyof PdfMarkupsListFilter, unknown][])
      if (value !== undefined)
        (setup.filter as unknown as Record<string, unknown>)[key] = structuredClone(value)
    // An empty zone filter is saved as none (the shape of a document without zones), Overridden
    // text off as none (DE11).
    if (setup.filter.zones && !setup.filter.zones.length) delete setup.filter.zones
    if ((setup.filter.overriddenText as boolean | undefined) === false)
      delete setup.filter.overriddenText
    return setup
  })

/** Sorts by a column, or by creation order with `null`. */
export const setMarkupsListSortMutation = (sort: PdfMarkupsListSort | null) =>
  writeSetup((setup) => ({ ...setup, sort: sort && { ...sort } }))

/** A header click: ascending, then descending, then creation order again. */
export function nextMarkupsListSort(
  current: PdfMarkupsListSort | null,
  columnId: PdfMarkupsListColumnKey,
): PdfMarkupsListSort | null {
  if (current?.columnId !== columnId) return { columnId, direction: 'ascending' }
  return current.direction === 'ascending' ? { columnId, direction: 'descending' } : null
}

/** Groups by a built-in grouping, or by a custom column's values (`custom:<id>`). */
export const setMarkupsListGroupingMutation = (groupBy: PdfMarkupsListGroupBy) =>
  writeSetup((setup) => {
    if (!isBuiltinGrouping(groupBy) && !customColumnOfKeyIn(setup.customColumns, groupBy))
      refuse(UNKNOWN_CUSTOM_COLUMN_MESSAGE)
    return { ...setup, groupBy }
  })

const customColumnOfKeyIn = (columns: readonly PdfCustomColumn[], key: string) => {
  const id = customColumnIdOf(key)
  return id !== null && columns.some((column) => column.id === id)
}

/**
 * One cell edit over `ids` (the edited row, or every selected row when it is one of several
 * selected): Status and Layer take an id of the document's lists, Subject a text that is not blank,
 * Label (measurements only; others are skipped) the measurement's own label text (references in
 * brackets, as the cell's editor shows it), where an empty text returns it to its type's. A
 * measurement's typed subject becomes its own (`overrides`), so a type edit keeps it. Locked
 * markups refuse the edit; markups the edit leaves as they were keep their `modifiedAt`.
 */
export function editMarkupsListCellMutation(
  ids: readonly string[],
  column: MarkupsListEditableColumn,
  value: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markups = markupsById(candidate, ids)
    refuseLocked(markups)
    // A note's text: the notes of one plain paragraph among them.
    if (column === 'comments') {
      setMarkupsListNoteTextMutation(markups, value, options)(candidate, base)
      return
    }
    if (column === 'status' && !candidate.markupStatuses.some((status) => status.id === value))
      refuse('The markup status is not in the document.')
    if (column === 'layer' && !candidate.layers.some((layer) => layer.id === value))
      refuse('The markup layer is not in the document.')
    const text = value.trim()
    if (column === 'subject' && !text) refuse('A markup’s subject cannot be blank.')
    if (column === 'label' && !markups.some(isMeasurementMarkup))
      refuse('Only measurements have a label.')
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const next = structuredClone(markup)
      if (column === 'status') next.statusId = value
      else if (column === 'layer') next.layerId = value
      else if (column === 'subject') {
        next.subject = text
        if (isMeasurementMarkup(next)) next.overrides = { ...next.overrides, subject: text }
      } else if (isMeasurementMarkup(next))
        // With a dimension's stale reference (LB4).
        writeMeasurementLabel(candidate, next, text ? value : null)
      if (same(next, markup)) continue
      next.modifiedAt = now
      const index = candidate.records.markups.findIndex((item) => item.id === markup.id)
      candidate.records.markups[index] = roundMarkupPoints(next)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Custom columns (P4-g)

/** A markup with `values` as its custom values (absent when empty). */
function withCustomValues(markup: PdfMarkup, values: Record<string, string | number>): PdfMarkup {
  const next = { ...markup }
  if (Object.keys(values).length) next.customValues = values
  else delete next.customValues
  return next
}

/**
 * One custom cell edit over `ids` (as `editMarkupsListCellMutation`): a text column takes the text
 * (blank clears it), a number column a number (blank clears it; a comma decimal is read), a choice
 * column one of its choices or `NO_CHOICE`/blank to clear it. Formula columns are computed and
 * refuse the edit. Locked markups refuse it; markups left as they were keep their `modifiedAt`.
 * A value is not a change of geometry or style: an imported markup stays unedited (Export writes
 * `/BSIColumnData` from `customValues`).
 */
export function editMarkupsListCustomCellMutation(
  ids: readonly string[],
  columnId: string,
  value: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const column = candidate.records.markupsList.customColumns.find((c) => c.id === columnId)
    if (!column) refuse(UNKNOWN_CUSTOM_COLUMN_MESSAGE)
    if (column.kind === 'formula' || column.kind === 'rule') refuse(FORMULA_CELL_MESSAGE)
    const markups = markupsById(candidate, ids)
    refuseLocked(markups)
    const text = value === NO_CHOICE ? '' : value.trim()
    let next: string | number | undefined = text || undefined
    if (text && column.kind === 'number') {
      const number = Number(text.replace(',', '.'))
      if (!Number.isFinite(number)) refuse(`Type a number for ${column.name}.`)
      next = number
    }
    if (text && column.kind === 'choice' && !column.choices?.includes(text))
      refuse(`${text} is not one of the choices of ${column.name}.`)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const values = { ...markup.customValues }
      if (next === undefined) delete values[column.id]
      else values[column.id] = next
      if (same(values, markup.customValues ?? {})) continue
      const index = candidate.records.markups.findIndex((item) => item.id === markup.id)
      candidate.records.markups[index] = { ...withCustomValues(markup, values), modifiedAt: now }
    }
  }
}

/** A custom column as the setup dialog writes it (its id comes from the command). */
export interface PdfCustomColumnDraft {
  name: string
  kind: PdfCustomColumnKind
  choices?: readonly string[]
  expression?: string
  decimals?: number
  /** `number` only: how a value divides over zone parts; absent: `share`. */
  split?: PdfCustomNumberSplit
  /** `rule` only (edited by `ZR-3`): the bands, at least one. */
  bands?: readonly PdfRuleBand[]
  /** `rule` only: the value when no band holds. */
  otherwise?: PdfRuleOtherwise
}

/**
 * `draft` checked and tidied against the other columns: a name that is not blank and differs from
 * every other column's (ignoring case), at least one choice (trimmed, each once), a formula that
 * evaluates (when `checkFormula`: a formula broken by another column's change can still be renamed),
 * decimals from 0 to `DECIMAL_PLACES_MAX`; fields the kind does not save dropped.
 */
function checkedColumn(
  id: string,
  draft: PdfCustomColumnDraft,
  others: readonly PdfCustomColumn[],
  extra: string | undefined,
  /** The fields a formula may name (F2, `formulaFieldsOf`); `null`: the formula is not checked. */
  checkFormula: readonly PdfField[] | null,
): PdfCustomColumn {
  const name = draft.name.trim()
  if (!name) refuse('A custom column needs a name.')
  if (others.some((other) => formulaNameKey(other.name) === formulaNameKey(name)))
    refuse(`There is already a column named ${name}.`)
  if (!PDF_CUSTOM_COLUMN_KINDS.includes(draft.kind)) refuse('Unknown custom column kind.')
  const column: PdfCustomColumn = { id, name, kind: draft.kind }
  if (draft.kind === 'choice') {
    const choices = [...new Set((draft.choices ?? []).map((c) => c.trim()).filter(Boolean))]
    if (!choices.length) refuse('A choice column needs at least one choice.')
    column.choices = choices
  }
  if (draft.kind === 'formula') {
    const expression = (draft.expression ?? '').trim()
    if (!expression) refuse('A formula column needs its formula.')
    column.expression = expression
    const error = checkFormula
      ? customFormulaError(column, [...others, column], checkFormula)
      : null
    if (error) refuse(error)
  }
  if ((draft.kind === 'number' || draft.kind === 'formula') && draft.decimals !== undefined) {
    if (
      !Number.isInteger(draft.decimals) ||
      draft.decimals < 0 ||
      draft.decimals > DECIMAL_PLACES_MAX
    )
      refuse(`Decimals go from 0 to ${DECIMAL_PLACES_MAX}.`)
    column.decimals = draft.decimals
  }
  if (draft.kind === 'number' && draft.split !== undefined) {
    if (!PDF_CUSTOM_NUMBER_SPLITS.includes(draft.split)) refuse('Unknown number split.')
    column.split = draft.split
  }
  if (draft.kind === 'rule') {
    const bands = (draft.bands ?? []).map((band) => {
      const when = band.when.trim()
      const label = band.label.trim()
      if (!when || !label) refuse('Every band of a rule column needs its condition and a label.')
      if (band.value !== undefined && !Number.isFinite(band.value))
        refuse('A band value needs to be a number.')
      return band.value === undefined ? { when, label } : { when, label, value: band.value }
    })
    if (!bands.length) refuse('A rule column needs at least one band.')
    column.bands = bands
    if (draft.otherwise) {
      const label = draft.otherwise.label.trim()
      if (!label) refuse('The otherwise of a rule column needs a label.')
      const value = draft.otherwise.value
      if (value !== undefined && !Number.isFinite(value))
        refuse('A band value needs to be a number.')
      column.otherwise = value === undefined ? { label } : { label, value }
    }
    // Each band's condition is a formula, checked as a formula column's.
    const error = checkFormula
      ? customFormulaError(column, [...others, column], checkFormula)
      : null
    if (error) refuse(error)
  }
  if (extra !== undefined) column.extra = extra
  return column
}

/**
 * A saved value as the column `column` keeps it after a change of kind or choices: numbers from
 * text that reads as one, text from numbers, choices only when still offered; formulas none.
 */
function convertedValue(value: string | number, column: PdfCustomColumn): string | number | null {
  switch (column.kind) {
    case 'formula':
    case 'rule':
      return null
    case 'text':
      return String(value)
    case 'number': {
      if (typeof value === 'number') return value
      const number = Number(value.trim().replace(',', '.'))
      return value.trim() && Number.isFinite(number) ? number : null
    }
    case 'choice': {
      const text = String(value)
      return column.choices?.includes(text) ? text : null
    }
  }
}

/** Every markup's value of `column` converted (`convertedValue`), or removed with `null`. */
function convertValues(candidate: PdfDocument, column: PdfCustomColumn | null, id: string): void {
  candidate.records.markups = candidate.records.markups.map((markup) => {
    const value = markup.customValues?.[id]
    if (value === undefined) return markup
    const next = column ? convertedValue(value, column) : null
    if (next === value) return markup
    const values = { ...markup.customValues }
    if (next === null) delete values[id]
    else values[id] = next
    return withCustomValues(markup, values)
  })
}

/**
 * Adds a custom column after the others and shows it at the end of the list (Custom columns ›
 * Add column); its id from `options.newId`.
 */
export function addCustomColumnMutation(
  draft: PdfCustomColumnDraft,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const setup = candidate.records.markupsList
    const id = markupCommandId(options)
    setup.customColumns.push(
      checkedColumn(id, draft, setup.customColumns, undefined, formulaFieldsOf(candidate.records)),
    )
    showColumn(setup, customColumnKey(id))
  }
}

/**
 * Changes a custom column (the setup dialog's fields): a new name is written into every formula
 * that names it; a new kind or choice list converts the saved values (`convertedValue`), dropping
 * those the column can no longer hold, on locked markups too (a column edit, as a deletion is).
 * Values are not markup edits: `modifiedAt` stays.
 */
export function editCustomColumnMutation(
  id: string,
  patch: Partial<PdfCustomColumnDraft>,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const setup = candidate.records.markupsList
    const index = setup.customColumns.findIndex((column) => column.id === id)
    if (index < 0) refuse(UNKNOWN_CUSTOM_COLUMN_MESSAGE)
    const current = setup.customColumns[index]
    const draft: PdfCustomColumnDraft = { ...current, ...patch }
    // Fields of another kind are dropped by `checkedColumn`; a cleared optional field is removed.
    if ('decimals' in patch && patch.decimals === undefined) delete draft.decimals
    if ('split' in patch && patch.split === undefined) delete draft.split
    if ('otherwise' in patch && patch.otherwise === undefined) delete draft.otherwise
    const others = setup.customColumns.filter((column) => column.id !== id)
    const next = checkedColumn(
      id,
      draft,
      others,
      current.extra,
      'expression' in patch || 'kind' in patch || 'bands' in patch
        ? formulaFieldsOf(candidate.records)
        : null,
    )
    if (same(next, current)) return
    if (next.name !== current.name)
      for (const other of others) {
        if (other.kind === 'rule' && other.bands) {
          // A rule's conditions are formulas too.
          other.bands = other.bands.map((band) => {
            const when = renameInFormula(band.when, current.name, next.name)
            return when === null ? band : { ...band, when }
          })
          continue
        }
        if (other.kind !== 'formula' || !other.expression) continue
        const renamed = renameInFormula(other.expression, current.name, next.name)
        if (renamed !== null) other.expression = renamed
      }
    setup.customColumns[index] = next
    if (next.kind !== current.kind || !same(next.choices, current.choices))
      convertValues(candidate, next, id)
  }
}

/**
 * Deletes a custom column: its definition, its place among the shown columns, the sort by it and
 * every markup's value of it. Refused when it is the only shown column.
 */
/** Deletes the custom columns `ids` as one edit; refused as a whole when one cannot be deleted. */
export function deleteCustomColumnsMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const id of ids) deleteCustomColumnMutation(id)(candidate, base)
  }
}

export function deleteCustomColumnMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const setup = candidate.records.markupsList
    if (!setup.customColumns.some((column) => column.id === id))
      refuse(UNKNOWN_CUSTOM_COLUMN_MESSAGE)
    const key = customColumnKey(id)
    const shown = setup.columns.filter((column) => column.id !== key)
    if (!shown.length) refuse(LAST_COLUMN_MESSAGE)
    setup.customColumns = setup.customColumns.filter((column) => column.id !== id)
    setup.columns = shown
    if (setup.sort?.columnId === key) setup.sort = null
    if (setup.groupBy === key) setup.groupBy = 'none'
    convertValues(candidate, null, id)
  }
}

/**
 * Moves a custom column to `toIndex` among the custom columns (clamped): Bluebeam's column order
 * (`/BSIAnnotColumns`, `/BSIColumnData`). Its place among the shown columns is moved with
 * `moveMarkupsListColumnMutation`.
 */
export const moveCustomColumnMutation = (id: string, toIndex: number) =>
  writeSetup((setup) => {
    const index = setup.customColumns.findIndex((column) => column.id === id)
    if (index < 0) refuse(UNKNOWN_CUSTOM_COLUMN_MESSAGE)
    const [column] = setup.customColumns.splice(index, 1)
    const target = clamp(Math.round(toIndex), 0, setup.customColumns.length)
    setup.customColumns.splice(target, 0, column)
    return setup
  })

/**
 * The distinct text values the listed markups hold in a column, in first-use order: the choices a
 * column starts with when it becomes a choice column.
 */
export function customColumnValues(query: SheetQuery, id: string): string[] {
  const values = new Set<string>()
  for (const row of query.markups()) {
    const value = row.customValues[id]
    if (value !== undefined && String(value).trim()) values.add(String(value).trim())
  }
  return [...values]
}
