/**
 * A lookup table edited from a work item's panel (mockups "Work items on the takeoff sheet", screen
 * 1, and "the harder cases", screen A): pure changes to the book's table record
 * (`TemplateBookTable`, the lent shape of `LookupTable`, keyed by field ids with bands, MC1, MC2,
 * MC14, MC16). Each gives the whole table, which the panel saves through the book's own command
 * (`saveBookLookupTable` in the cost book, `bookWithTableSave` from a project), so there is one
 * table record and one save; nothing here saves.
 *
 * A choice axis keys a cell by the choice's code, else its name (F49); a band axis by its upper limit
 * as written, `over` above the last, `*` for every band (MC16).
 */
import type { TakeoffTemplateField, TakeoffTemplateFieldChoice } from './contract/fields'
import type { TakeoffTemplate, TakeoffTemplateGroup } from './contract/template'
import { fieldsOf } from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import { tabFields } from './work-item-panel-model'

/** MC14: the band above the last limit. */
export const BAND_OVER = 'over'
/** MC16: a cell covering every band of its axis. */
export const EVERY_BAND = '*'

export type TableAxis = 'row' | 'col'

/** A field a table can sit on, as Down and Across offer it. */
export interface TableAxisField {
  id: string
  name: string
  /** `choice`: one line per choice; `tags`: one per tag (WE28); `number`: cut into bands (MC14). */
  kind: 'choice' | 'tags' | 'number'
  unit?: string
}

const onObjects = (field: TakeoffTemplateField) =>
  !field.appliesTo || field.appliesTo === 'objects' || field.appliesTo === 'both'

function axisFieldOf(field: TakeoffTemplateField): TableAxisField | null {
  if (field.workItem || !onObjects(field)) return null
  if (field.kind === 'choice' && field.several !== 'copies')
    return { id: field.id, name: field.name, kind: field.several === 'tags' ? 'tags' : 'choice' }
  if (field.kind === 'number' || field.kind === 'length')
    return {
      id: field.id,
      name: field.name,
      kind: 'number',
      ...(field.unit ? { unit: field.unit } : {}),
    }
  return null
}

/**
 * The fields a table on tab `group` can sit on: its choice fields on objects (a tags field
 * included, WE28) and its number and length fields, by bands (MC14). No work item, no copies field.
 */
export function tableAxisFields(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
): TableAxisField[] {
  return tabFields(template, group).flatMap((field) => axisFieldOf(field) ?? [])
}

/** A field of the template as an axis, wherever it is used; null: gone, or no axis. */
export function tableAxisField(template: TakeoffTemplate, id: string): TableAxisField | null {
  const field = fieldsOf(template).find((entry) => entry.id === id)
  return field ? axisFieldOf(field) : null
}

/** A choice as a cell names it: its code, else its name (F49). */
export const choiceKey = (choice: TakeoffTemplateFieldChoice) => choice.code ?? choice.name

/** The band codes of rising `limits`: each limit as written, then `over`. */
export const bandCodes = (limits: readonly number[]): string[] => [...limits.map(String), BAND_OVER]

/** The keys a cell may name on an axis: the choices' keys, or the bands' with `*`. */
function axisKeys(
  template: TakeoffTemplate,
  fieldId: string,
  bands: readonly number[] | undefined,
): Set<string> {
  if (bands) return new Set([...bandCodes(bands), EVERY_BAND])
  const field = fieldsOf(template).find((entry) => entry.id === fieldId)
  return new Set((field?.choices ?? []).map(choiceKey))
}

const sameCell = (cell: TemplateBookTable['cells'][number], row: string, col: string | undefined) =>
  cell.row === row && cell.col === col

/**
 * Cell (`row`, `col`) set: `ref` an item id, `null` a cell of nothing (prices nothing, WE27, and
 * raises nothing), `undefined` cleared (no cell: such a row raises WE35's Issue). `col` only on a
 * table with an Across.
 */
export function withTableCell(
  table: TemplateBookTable,
  row: string,
  col: string | undefined,
  ref: string | null | undefined,
): TemplateBookTable {
  const at = table.colField ? col : undefined
  const cells = table.cells.filter((cell) => !sameCell(cell, row, at))
  if (ref !== undefined) cells.push({ row, ...(at !== undefined ? { col: at } : {}), ref })
  return { ...table, cells }
}

const bandsKey = (axis: TableAxis) => (axis === 'row' ? 'rowBands' : 'colBands')

/** `table` with its band limits on `axis` replaced, each cell's band moved as `rename` says. */
function withBands(
  table: TemplateBookTable,
  axis: TableAxis,
  limits: readonly number[],
  rename: (code: string) => string | null,
): TemplateBookTable {
  const cells = table.cells.flatMap((cell) => {
    const code = cell[axis]
    if (code === undefined || code === EVERY_BAND) return [cell]
    const next = rename(code)
    return next === null ? [] : [{ ...cell, [axis]: next }]
  })
  return { ...table, [bandsKey(axis)]: [...limits], cells }
}

/** A table's limits on `axis`; refused when that axis is no band axis. */
function limitsOf(table: TemplateBookTable, axis: TableAxis): readonly number[] | null {
  return (axis === 'row' ? table.rowBands : table.colBands) ?? null
}

/** The next limit `+ Band` offers: one step above the last (the last step, else the last again). */
export function nextBandLimit(limits: readonly number[]): number {
  const last = limits.at(-1) ?? 0
  const before = limits.at(-2)
  const step = before === undefined ? last : last - before
  return last + (step > 0 ? step : 1)
}

/**
 * `+ Band`: a limit above the last on `axis`. The new band starts with the cells the band above the
 * old last limit held (`over`), so nothing is priced differently until a cell is changed.
 */
export function addTableBand(
  table: TemplateBookTable,
  axis: TableAxis,
  limit?: number,
  words: (limit: number) => string = String,
): TemplateBookTable | { refusal: string } {
  const limits = limitsOf(table, axis)
  if (!limits) return { refusal: 'That axis is not cut into bands.' }
  const added = limit ?? nextBandLimit(limits)
  if (!Number.isFinite(added) || (limits.length && added <= limits.at(-1)!))
    return { refusal: `A new band's limit is above ${words(limits.at(-1)!)}.` }
  const copies = table.cells
    .filter((cell) => cell[axis] === BAND_OVER)
    .map((cell) => ({ ...cell, [axis]: String(added) }))
  const next = withBands(table, axis, [...limits, added], (code) => code)
  return { ...next, cells: [...next.cells, ...copies] }
}

/**
 * A band limit changed: it must stay between its neighbours; its cells follow it. `words` puts a
 * limit in the refusal as the panel shows it (`bandLimitText`).
 */
export function setTableBandLimit(
  table: TemplateBookTable,
  axis: TableAxis,
  index: number,
  value: number,
  words: (limit: number) => string = String,
): TemplateBookTable | { refusal: string } {
  const limits = limitsOf(table, axis)
  if (!limits || index < 0 || index >= limits.length) return { refusal: 'That band is gone.' }
  if (!Number.isFinite(value)) return { refusal: 'Type a number.' }
  const below = limits[index - 1]
  const above = limits[index + 1]
  if ((below !== undefined && value <= below) || (above !== undefined && value >= above))
    return {
      refusal:
        below !== undefined && above !== undefined
          ? `Type a limit between ${words(below)} and ${words(above)}.`
          : below !== undefined
            ? `Type a limit above ${words(below)}.`
            : `Type a limit below ${words(above!)}.`,
    }
  const old = String(limits[index])
  const next = limits.map((limit, at) => (at === index ? value : limit))
  return withBands(table, axis, next, (code) => (code === old ? String(value) : code))
}

/**
 * A band limit removed, with the cells of its band (the band above it takes its values). The last
 * limit stays: an axis with no limit is no band axis.
 */
export function removeTableBand(
  table: TemplateBookTable,
  axis: TableAxis,
  index: number,
): TemplateBookTable | { refusal: string } {
  const limits = limitsOf(table, axis)
  if (!limits || index < 0 || index >= limits.length) return { refusal: 'That band is gone.' }
  if (limits.length === 1) return { refusal: 'A band axis keeps at least one limit.' }
  const gone = String(limits[index])
  return withBands(
    table,
    axis,
    limits.filter((_, at) => at !== index),
    (code) => (code === gone ? null : code),
  )
}

/** The limits a number axis starts with (the cost book's dialog starts at 1 as well). */
export const FIRST_BAND_LIMITS: readonly number[] = [1]

/**
 * Down (`row`) or Across (`col`) set to field `fieldId` (null: no Across). The cells of a key the
 * new field has go on; the others go. Adding an Across copies each cell to every key of it (a band
 * axis: one `*` cell, MC16), and dropping it keeps, per row, the first cell the table holds for
 * it, so neither changes what a row is priced by where the fields allow.
 */
export function setTableAxis(
  template: TakeoffTemplate,
  table: TemplateBookTable,
  axis: TableAxis,
  fieldId: string | null,
): TemplateBookTable | { refusal: string } {
  if (axis === 'row' && !fieldId) return { refusal: 'A table needs a field down its side.' }
  const other = axis === 'row' ? table.colField : table.rowField
  if (fieldId && fieldId === other) return { refusal: 'Down and Across are two different fields.' }
  const field = fieldId ? tableAxisField(template, fieldId) : null
  if (fieldId && !field) return { refusal: 'That field cannot hold a table.' }
  if (axis === 'row') {
    if (fieldId === table.rowField) return table
    const { rowBands: _bands, ...rest } = table
    const rowBands = field!.kind === 'number' ? [...FIRST_BAND_LIMITS] : undefined
    const keys = axisKeys(template, fieldId!, rowBands)
    return {
      ...rest,
      rowField: fieldId!,
      ...(rowBands ? { rowBands } : {}),
      cells: table.cells.filter((cell) => keys.has(cell.row)),
    }
  }
  if ((fieldId ?? undefined) === table.colField) return table
  const { colField: hadAcross, colBands: _bands, ...rest } = table
  if (!fieldId) {
    const keep: TemplateBookTable['cells'][number][] = []
    for (const cell of table.cells)
      if (!keep.some((held) => held.row === cell.row)) keep.push({ row: cell.row, ref: cell.ref })
    return { ...rest, cells: keep }
  }
  const colBands = field!.kind === 'number' ? [...FIRST_BAND_LIMITS] : undefined
  const keys = axisKeys(template, fieldId, colBands)
  const cells = hadAcross
    ? table.cells.filter((cell) => cell.col !== undefined && keys.has(cell.col))
    : table.cells.flatMap((cell) =>
        (colBands ? [EVERY_BAND] : [...keys]).map((col) => ({ ...cell, col })),
      )
  return { ...rest, colField: fieldId, ...(colBands ? { colBands } : {}), cells }
}

/**
 * A new table of items (WE9) named `name`, Down on `rowField` and Across on `colField` when given,
 * with no cell yet: every line warns until an item is picked.
 */
export function newItemTable(
  template: TakeoffTemplate,
  init: { id: string; name: string; rowField: string; colField?: string },
  taken: readonly { name: string }[] = [],
): TemplateBookTable | { refusal: string } {
  const name = init.name.trim()
  if (!name) return { refusal: 'Name the table.' }
  if (taken.some((table) => table.name.trim().toLowerCase() === name.toLowerCase()))
    return { refusal: `The book already has a table named ${name}.` }
  const down = tableAxisField(template, init.rowField)
  if (!down) return { refusal: 'Pick the field down its side.' }
  const across = init.colField ? tableAxisField(template, init.colField) : null
  if (init.colField && !across) return { refusal: 'That field cannot hold a table.' }
  if (across && across.id === down.id)
    return { refusal: 'Down and Across are two different fields.' }
  return {
    id: init.id,
    name,
    target: 'item',
    rowField: down.id,
    ...(down.kind === 'number' ? { rowBands: [...FIRST_BAND_LIMITS] } : {}),
    ...(across ? { colField: across.id } : {}),
    ...(across?.kind === 'number' ? { colBands: [...FIRST_BAND_LIMITS] } : {}),
    cells: [],
  }
}

/**
 * Who uses table `tableId` (WE9: a table can be shared by work items and assembly members): the
 * template's work items priced by it, and the assemblies the book lends (`readers`). `shared`: the
 * line the panel shows when anyone else uses it, else null.
 */
export function tableUses(
  template: TakeoffTemplate,
  table: Pick<TemplateBookTable, 'id' | 'readers'>,
): { workItems: string[]; assemblies: string[]; shared: string | null } {
  const workItems = fieldsOf(template)
    .filter(
      (field) =>
        field.workItem?.pricedBy?.kind === 'table' && field.workItem.pricedBy.table.id === table.id,
    )
    .map((field) => field.name)
  const assemblies = [...(table.readers ?? [])]
  const count = workItems.length + assemblies.length
  if (count < 2) return { workItems, assemblies, shared: null }
  const parts = [
    workItems.length
      ? `${workItems.length} work ${workItems.length === 1 ? 'item' : 'items'} (${workItems.join(', ')})`
      : '',
    assemblies.length
      ? `${assemblies.length} ${assemblies.length === 1 ? 'assembly' : 'assemblies'} (${assemblies.join(', ')})`
      : '',
  ].filter(Boolean)
  return {
    workItems,
    assemblies,
    shared: `Shared: used by ${parts.join(' and ')}. A change here changes it for all of them.`,
  }
}
