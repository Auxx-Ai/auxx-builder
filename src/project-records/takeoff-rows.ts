/**
 * The project's takeoff rows (project schema 33): what a project owns of a takeoff beyond its
 * markups, saved on the project document (`takeoffRows`).
 *
 * - **A hand row** is a row with no page or geometry, tied to a condition (WB5). Its measures are
 *   named as a markup's (`AgentTakeoffMeasure`) and kept in the same units (mm, mm², mm³, counts),
 *   because a row has no variables until a bid reads it through its own map.
 * - **A correction** replaces one measure of one measured row for every bid. It is keyed by the
 *   row's id (`takeoffRowId`) and the measure's name, never by variable (WB-A's decision). The
 *   drawing keeps its value; a correction of a measure the row does not give reads nothing.
 * - **`heldReads`** (project schema 39, `WB-Z-open`): an entry saved before a read that reaches it
 *   more widely. A correction typed now moves a Live bid as ever; one that already stood must not
 *   move a saved bid with no edit, so the new read waits in Review (`read-changes.ts`). The upgrade
 *   writes it and any later write of the entry drops it.
 *
 * Pure: the shapes, their validation and the edits. `src/project-records` is what both the library
 * and the Estimator's core may read, so nothing here names either.
 */
import { thicknessAlias } from './fixed-fields'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'

/** How a measure's value reads, as `AgentTakeoffMeasure.quantity`. */
export const TAKEOFF_ROW_QUANTITIES = [
  'length',
  'area',
  'wall-area',
  'volume',
  'count',
  'number',
] as const
export type TakeoffRowQuantity = (typeof TAKEOFF_ROW_QUANTITIES)[number]

/** Where a hand row's condition lives: a member PDF, or the project's own sheets. */
export interface ProjectHandRowScope {
  id: string
  kind: 'document' | 'project'
}

/**
 * What marks a level's part of a markup in a row's and a pass's `zones`: a level is no zone, but a
 * wall on three levels is three rows and three passes, and `takeoffRowId` and a pass's key tell
 * parts apart by zone id. The first value a markup held keeps zone id '' (no zone, as a value by
 * hand always had), so its row and pass keep their ids and what is keyed by them.
 */
const LEVEL_MARK = 'level:'

/** The zone id of a further level's part; `key` is its value's record id, else its name's key. */
export const levelZoneId = (key: string): string => `${LEVEL_MARK}${key}`

/** Whether a part's zone id is a level's: read whatever sets a line splits by. */
export const isLevelZoneId = (zoneId: string): boolean => zoneId.startsWith(LEVEL_MARK)

/**
 * What marks the items of a count that hold their own values in a row's and a pass's `zones`: an
 * item group is no zone either, but it may price differently, so it is a row and a pass of its own.
 * Items on the count's own values have no mark, so their row and pass keep their ids. A group id is
 * scoped to its count, as the markup id beside it says.
 */
const ITEM_MARK = 'item:'

/** The set id of an item group's entry in a part's `zones`: no category set has it. */
export const ITEM_ZONE_SET_ID = 'count-item'

/** The zone id of the part of a count's item group `groupId`. */
export const itemZoneId = (groupId: string): string => `${ITEM_MARK}${groupId}`

/** Whether a part's zone id is an item group's. */
export const isItemZoneId = (zoneId: string): boolean => zoneId.startsWith(ITEM_MARK)

/** The item group of the first item mark among `zones`; null for a row without one. */
export const itemGroupOfZones = (zones: readonly { zoneId: string }[]): string | null => {
  const mark = zones.find((zone) => isItemZoneId(zone.zoneId))
  return mark ? mark.zoneId.slice(ITEM_MARK.length) : null
}

/** Whether a part's zone id tells a row apart whatever sets a line splits by: a level or items. */
export const isRowMarkZoneId = (zoneId: string): boolean =>
  isLevelZoneId(zoneId) || isItemZoneId(zoneId)

/** What joins a piece cut from a markup to the markup it came from, in the piece's id. */
const CUT_MARK = '~cut~'

/**
 * The id of a piece cut from markup `markupId` at `zones` (none: a part left outside them, or items
 * split off a count); `unique` is any new id. Items split off a count name the item groups they
 * took whole, by `itemZoneId`: a row that left its count with them.
 */
export const cutPieceId = (
  markupId: string,
  unique: string,
  zones: readonly { setId: string; zoneId: string }[] = [],
): string =>
  `${markupId}${CUT_MARK}${zones.map((zone) => `${zone.setId}=${zone.zoneId}`).join(',')}~${unique}`

/** The markup a piece was first cut from; a markup never cut is its own. */
export const cutOriginOf = (markupId: string): string => markupId.split(CUT_MARK)[0]!

/** The zones of each cut of a piece, in turn; an empty list is a cut at no zone. */
const cutChainOf = (markupId: string): { setId: string; zoneId: string }[][] =>
  markupId
    .split(CUT_MARK)
    .slice(1)
    .map((cut) =>
      cut
        .split('~')[0]!
        .split(',')
        .filter(Boolean)
        .map((zone) => {
          const [setId, zoneId] = zone.split('=') as [string, string]
          return { setId, zoneId }
        }),
    )

/** The zones a piece was cut at, each cut's in turn; empty for a markup never cut. */
export const cutZonesOf = (markupId: string): { setId: string; zoneId: string }[] =>
  cutChainOf(markupId).flat()

/**
 * The markup items were split off to make piece `markupId`: that markup's row stands with fewer
 * items. Null for a markup never cut and for a piece cut at a zone, which took its row along.
 */
export function splitOffFrom(markupId: string): string | null {
  const at = markupId.lastIndexOf(CUT_MARK)
  if (at < 0) return null
  const zones = markupId.slice(at + CUT_MARK.length).split('~')[0]!
  return zones.split(',').every((zone) => !zone || isItemZoneId(zone.slice(zone.indexOf('=') + 1)))
    ? markupId.slice(0, at)
    : null
}

/**
 * The zones of the row of the markup it was cut from that part `zones` of piece `markupId` still
 * is, or null: no piece, or a row of its own. The chain of cuts is walked: a row stays with what
 * kept its id, so one cut that did not take this part's row ends it, however the others read. Such a
 * cut names no zone (a Split's items, a part left outside: new takeoff) or only item groups that are
 * not this part's. The group a piece was cut at is a row it took whole; `itemZoneId('')` is the
 * count's own row, for a part with no group. A cut at a place adds the part's own group: a zone's
 * cut keeps its items' rows.
 *
 * `linear`: a Linear's piece cut at a segment row is wholly on that set, so the set folded into its
 * own values and its part has no mark: the row is the one its id names.
 */
export function cutRowZones(
  markupId: string,
  zones: readonly { setId: string; zoneId: string }[],
  { linear = false }: { linear?: boolean } = {},
): { setId: string; zoneId: string }[] | null {
  const chain = cutChainOf(markupId)
  const marks = zones.filter((zone) => isItemZoneId(zone.zoneId))
  const taken =
    linear && !marks.length
      ? chain
          .flat()
          .filter((zone) => isItemZoneId(zone.zoneId))
          .at(-1)
      : undefined
  const items = taken && taken.zoneId !== itemZoneId('') ? [taken] : marks
  const own = taken?.zoneId ?? items[0]?.zoneId ?? itemZoneId('')
  for (const cut of chain) {
    const groups = cut.filter((zone) => isItemZoneId(zone.zoneId))
    if (!cut.length || (groups.length && !groups.some((zone) => zone.zoneId === own))) return null
  }
  if (!chain.length) return null
  const places = chain.flat().filter((zone) => !isItemZoneId(zone.zoneId))
  const place = places.length ? places : zones.filter((zone) => !isItemZoneId(zone.zoneId))
  return [...place, ...items].map(({ setId, zoneId }) => ({ setId, zoneId }))
}

/**
 * Whether two markups are one drawing: the same one, or pieces of one. A cut writes nothing on a
 * bid or the project's record, whose histories are not the drawing's, so what they keep of a row (a
 * pass, a correction) finds the piece through its id. No field is saved for it.
 */
export const sameDrawing = (a: string, b: string): boolean => cutOriginOf(a) === cutOriginOf(b)

/** A value typed on a hand row. */
export interface ProjectHandMeasure {
  quantity: TakeoffRowQuantity
  value: number
}

/** A row with no geometry (WB5). Each optional map is present only with at least one entry. */
export interface ProjectHandRow {
  id: string
  scope: ProjectHandRowScope
  conditionId: string
  /** A fractional key, as `Pass.order`. */
  order: number
  note?: string
  /** By measure name. */
  measures?: Record<string, ProjectHandMeasure>
  /**
   * By condition input field id.
   *
   * @deprecated Upgrade only: project schema 43 (`upgrade-project-v42.ts`) moves it into `fields`
   * and validation refuses it after. Read `handRowValues`.
   */
  inputs?: Record<string, number | string | boolean>
  /**
   * Category set id → value name; null: "(No value)".
   *
   * @deprecated Upgrade only: project schema 43 (`upgrade-project-v42.ts`) moves it into `fields`
   * (a set's field kept its id) and validation refuses it after. Read `handRowValues`.
   */
  categories?: Record<string, string | null>
  /**
   * The row's field values (takeoff-fields.md F5 level 2, as an object's by hand), by project field
   * id: a number (a length in mm), a choice's name, yes/no, several choices; null: "(No value)",
   * over the condition's default.
   */
  fields?: Record<string, number | string | boolean | string[] | null>
  /** ISO 8601. */
  createdAt: string
  createdBy?: string
  /**
   * Saved before a row with no markup beside it could bind its condition (schema 39): that bind
   * waits for a person. Any typed cell drops it.
   */
  heldReads?: true
}

/** One measure of one measured row, corrected for every bid. */
export interface ProjectTakeoffCorrection {
  /** `takeoffRowId` of the row: compared, never parsed. */
  rowId: string
  /** The measure's name (`AgentTakeoffMeasure.name`). */
  measure: string
  /** In the measure's own unit. */
  value: number
  /** "Verified on S-301". */
  reason?: string
  /** ISO 8601. */
  at: string
  by?: string
  /**
   * Saved before whole-condition passes and following reads took corrections (schema 39): those reads
   * wait in Review. Any later write of this row's measure drops it.
   */
  heldReads?: true
}

/** The project's takeoff rows. `revision` rises with every write, so a reader can compare it. */
export interface ProjectTakeoffRows {
  revision: number
  /** Present only with at least one. */
  handRows?: ProjectHandRow[]
  /** Present only with at least one. */
  corrections?: ProjectTakeoffCorrection[]
}

const ROWS_KEYS = keysOf<ProjectTakeoffRows>()(['revision', 'handRows', 'corrections'])
const HAND_KEYS = keysOf<ProjectHandRow>()([
  'id',
  'scope',
  'conditionId',
  'order',
  'note',
  'measures',
  // Upgrade only (refused below): the type keeps them for project schema 43's step.
  'inputs',
  'categories',
  'fields',
  'createdAt',
  'createdBy',
  'heldReads',
])
const SCOPE_KEYS = keysOf<ProjectHandRowScope>()(['id', 'kind'])
const MEASURE_KEYS = keysOf<ProjectHandMeasure>()(['quantity', 'value'])
const CORRECTION_KEYS = keysOf<ProjectTakeoffCorrection>()([
  'rowId',
  'measure',
  'value',
  'reason',
  'at',
  'by',
  'heldReads',
])

const isOptionalText = (value: unknown) => value === undefined || typeof value === 'string'

function handRowErrors(row: unknown, where: string): string[] {
  if (!isPlainObject(row)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(row, HAND_KEYS).length) errors.push(`${where} has unsupported fields.`)
  if (!isSafeId(row.id)) errors.push(`${where} needs a valid id.`)
  if (!isSafeId(row.conditionId)) errors.push(`${where} needs its condition.`)
  if (!isFiniteNumber(row.order)) errors.push(`${where} needs its order.`)
  if (!isNonBlankText(row.createdAt)) errors.push(`${where} needs when it was made.`)
  if (!isOptionalText(row.note) || !isOptionalText(row.createdBy))
    errors.push(`${where} has a note or author that is not text.`)
  if (row.heldReads !== undefined && row.heldReads !== true)
    errors.push(`${where} has a held mark that is not true.`)
  const scope = row.scope
  if (
    !isPlainObject(scope) ||
    unsupportedKeys(scope, SCOPE_KEYS).length ||
    !isSafeId(scope.id) ||
    (scope.kind !== 'document' && scope.kind !== 'project')
  )
    errors.push(`${where} needs the scope of its condition.`)
  if (row.measures !== undefined) {
    const measures = row.measures
    if (
      !isPlainObject(measures) ||
      !Object.keys(measures).length ||
      !Object.values(measures).every(
        (entry) =>
          isPlainObject(entry) &&
          !unsupportedKeys(entry, MEASURE_KEYS).length &&
          isOneOf(TAKEOFF_ROW_QUANTITIES, entry.quantity) &&
          isFiniteNumber(entry.value),
      )
    )
      errors.push(`${where} needs measures with a quantity and a value, or none.`)
  }
  // takeoff-fields.md M1: the old model's values are the upgrade's to read (project schema 43).
  if (row.inputs !== undefined || row.categories !== undefined)
    errors.push(`${where} holds inputs or categories: its values are fields now.`)
  if (row.fields !== undefined) {
    const fields = row.fields
    const fieldValue = (value: unknown) =>
      value === null ||
      isFiniteNumber(value) ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
    if (
      !isPlainObject(fields) ||
      !Object.keys(fields).length ||
      !Object.values(fields).every(fieldValue)
    )
      errors.push(`${where} needs field values of a number, text, yes/no or choices, or none.`)
  }
  return errors
}

function correctionErrors(entry: unknown, where: string): string[] {
  if (!isPlainObject(entry)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(entry, CORRECTION_KEYS).length)
    errors.push(`${where} has unsupported fields.`)
  if (!isNonBlankText(entry.rowId)) errors.push(`${where} needs its row.`)
  if (!isNonBlankText(entry.measure)) errors.push(`${where} needs its measure.`)
  if (!isFiniteNumber(entry.value)) errors.push(`${where} needs a value.`)
  if (!isNonBlankText(entry.at)) errors.push(`${where} needs when it was made.`)
  if (!isOptionalText(entry.reason) || !isOptionalText(entry.by))
    errors.push(`${where} has a reason or author that is not text.`)
  if (entry.heldReads !== undefined && entry.heldReads !== true)
    errors.push(`${where} has a held mark that is not true.`)
  return errors
}

/** The errors of `ProjectDocument.takeoffRows`: exact keys, ids and row measures once each. */
export function projectTakeoffRowsErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'A project’s takeoff rows'
  if (!isPlainObject(value)) return [`${where} must be an object, or absent.`]
  const errors: string[] = []
  if (unsupportedKeys(value, ROWS_KEYS).length) errors.push(`${where} have unsupported fields.`)
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 1)
    errors.push(`${where} need a whole revision above 0.`)
  const { handRows, corrections } = value
  if (handRows !== undefined) {
    if (!Array.isArray(handRows) || !handRows.length)
      errors.push(`${where} need a list of hand rows, or none.`)
    else {
      const ids = new Set<unknown>()
      handRows.forEach((row: unknown, at) => {
        errors.push(...handRowErrors(row, `Hand row ${at + 1}`))
        const id = isPlainObject(row) ? row.id : undefined
        if (ids.has(id)) errors.push(`Hand row ${at + 1} repeats an id.`)
        ids.add(id)
      })
    }
  }
  if (corrections !== undefined) {
    if (!Array.isArray(corrections) || !corrections.length)
      errors.push(`${where} need a list of corrections, or none.`)
    else {
      const keys = new Set<string>()
      corrections.forEach((entry: unknown, at) => {
        errors.push(...correctionErrors(entry, `Correction ${at + 1}`))
        const key = isPlainObject(entry) ? correctionKey(entry) : ''
        if (keys.has(key)) errors.push(`Correction ${at + 1} repeats a row’s measure.`)
        keys.add(key)
      })
    }
  }
  return errors
}

const nameKey = (name: unknown) => String(name).trim().toLowerCase()
const correctionKey = (entry: { rowId?: unknown; measure?: unknown }) =>
  `${String(entry.rowId)}\u0000${nameKey(entry.measure)}`

/** Whether two measure names are one, as the takeoff matches them. */
export const sameMeasureName = (a: string, b: string) => {
  const other = thicknessAlias(a)
  return nameKey(a) === nameKey(b) || (other !== undefined && nameKey(other) === nameKey(b))
}

/** A correction as it reads over a measure. */
export type MeasureCorrection = Pick<ProjectTakeoffCorrection, 'measure' | 'value' | 'heldReads'> &
  Partial<Pick<ProjectTakeoffCorrection, 'at'>>

/** What a row's corrections make of one measure. */
export interface CorrectedMeasure<T extends MeasureCorrection> {
  value: number
  /** The correction that sets it: its own, else the one it follows. */
  by: T
  /** It follows another measure's correction (a formula), rather than holding its own. */
  follows: boolean
}

/**
 * A row's corrections: `measure(name, drawn)` is what corrects that measure, or null. The one reading of a correction, for the bid's reads and the workbook's rows.
 * `formulas` (`rowFormulaMoves`, `WB-Z-rows`) says what a condition's formulas move by under them:
 * each follows the measures it reads, so a held correction holds it too, and its own correction wins.
 */
export function correctionsOver<T extends MeasureCorrection>(
  list: readonly T[],
  formulas?: (
    corrected: (name: string, drawn: number | null) => number | null,
  ) => ReadonlyMap<string, number>,
): (name: string, drawn: number | null) => CorrectedMeasure<T> | null {
  const over = (name: string) => list.find((entry) => sameMeasureName(entry.measure, name))
  const measured = (name: string): CorrectedMeasure<T> | null => {
    const own = over(name)
    return own ? { value: own.value, by: own, follows: false } : null
  }
  const moved = formulas?.((name, drawn) => measured(name)?.value ?? drawn)
  if (!moved?.size) return measured
  const by = list.find((entry) => entry.heldReads) ?? list[0]
  return (name, drawn) => {
    const fix = measured(name)
    const shift = moved.get(nameKey(name))
    if (fix || shift === undefined || drawn === null) return fix
    return { value: drawn + shift, by, follows: true }
  }
}

/** How a measure typed by name reads: mm, mm², mm³, a count, or a plain number. */
export function measureQuantity(name: string): TakeoffRowQuantity {
  const text = nameKey(name)
  if (text === 'wall area') return 'wall-area'
  if (text.includes('area')) return 'area'
  if (text.includes('volume')) return 'volume'
  if (text.includes('count') || text === 'segments') return 'count'
  if (/length|perimeter|depth|thickness|height|width/.test(text)) return 'length'
  return 'number'
}

const compacted = (rows: ProjectTakeoffRows): ProjectTakeoffRows => {
  const { handRows, corrections, ...rest } = rows
  return {
    ...rest,
    ...(handRows?.length ? { handRows } : {}),
    ...(corrections?.length ? { corrections } : {}),
  }
}

/** `rows` (absent: none yet) after `change`, at the next revision. */
export function reviseTakeoffRows(
  rows: ProjectTakeoffRows | undefined,
  change: (draft: ProjectTakeoffRows) => void,
): ProjectTakeoffRows {
  const draft = structuredClone(rows ?? { revision: 0 })
  change(draft)
  draft.revision += 1
  return compacted(draft)
}

/** Sets a correction on `draft`, or removes it with `value` null. Whether anything changed. */
export function setTakeoffCorrection(
  draft: ProjectTakeoffRows,
  entry: Omit<ProjectTakeoffCorrection, 'value'> & { value: number | null },
): boolean {
  const list = draft.corrections ?? []
  const at = list.findIndex((other) => correctionKey(other) === correctionKey(entry))
  if (entry.value === null) {
    if (at < 0) return false
    list.splice(at, 1)
    draft.corrections = list
    return true
  }
  if (at >= 0 && list[at].value === entry.value && (list[at].reason ?? '') === (entry.reason ?? ''))
    return false
  const { rowId, measure, value, reason, at: when, by } = entry
  const next: ProjectTakeoffCorrection = {
    rowId,
    measure,
    value,
    ...(reason?.trim() ? { reason: reason.trim() } : {}),
    at: when,
    ...(by ? { by } : {}),
  }
  if (at >= 0) list[at] = next
  else list.push(next)
  draft.corrections = list
  return true
}

/**
 * Where the markup id at the head of `rest` ends: its first ':' past the cuts it names, whose zones
 * hold ':' and whose unique part runs to the next '~'. -1: the id is all of it. A level's key may
 * hold either mark, so only what precedes the row's zones is read as a cut.
 */
function markupIdEnd(rest: string): number {
  let from = 0
  for (;;) {
    const colon = rest.indexOf(':', from)
    const cut = rest.indexOf(CUT_MARK, from)
    if (cut < 0 || (colon >= 0 && colon < cut)) return colon
    from = rest.indexOf('~', cut + CUT_MARK.length) + 1
    if (!from) return -1
  }
}

/**
 * The markup and zones of measured row `rowId` of `documentId`; null for any other row. The one
 * reading of a row id: `takeoffRowId`'s format is compared everywhere else, but ids that move must be
 * rebuilt in order, and a whole-condition pass must find the rows of its markups.
 */
export function measuredRowOf(
  rowId: string,
  documentId: string,
): { markupId: string; zones: { setId: string; zoneId: string }[] } | null {
  const head = `markup:${documentId}:`
  if (!rowId.startsWith(head)) return null
  const rest = rowId.slice(head.length)
  const at = markupIdEnd(rest)
  return {
    markupId: at < 0 ? rest : rest.slice(0, at),
    zones: (at < 0 ? [] : rest.slice(at + 1).split(',')).map((zone) => {
      const mark = zone.indexOf('=')
      return { setId: zone.slice(0, mark), zoneId: zone.slice(mark + 1) }
    }),
  }
}

/** Row id `rowId` of PDF `documentId` through `idMap`, on scope `to`. */
function rehomedRowId(
  rowId: string,
  documentId: string,
  idMap: ReadonlyMap<string, string>,
  to: string,
): string {
  const row = measuredRowOf(rowId, documentId)
  if (!row) return rowId
  const zones = row.zones.map(({ setId, zoneId }) => `${idMap.get(setId) ?? setId}=${zoneId}`)
  return `markup:${to}:${row.markupId}${zones.length ? `:${zones.sort().join(',')}` : ''}`
}

/**
 * `rows` following PDF `documentId`'s ids onto the project's, as a bid's links do (`rehome.ts`): a
 * hand row's scope, condition and category sets, a correction's row. `to`: the project, when the
 * PDF's takeoff becomes its sheets. `rows` itself when nothing moves. Without this a correction
 * stops applying and a Live bid takes the uncorrected value with no edit.
 */
export function rehomeTakeoffRows(
  rows: ProjectTakeoffRows | undefined,
  documentId: string,
  idMap: ReadonlyMap<string, string>,
  to: string = documentId,
): ProjectTakeoffRows | undefined {
  if (!rows) return rows
  const handRows = rows.handRows?.map((row): ProjectHandRow => {
    if (row.scope.id !== documentId) return row
    const { fields } = row
    return {
      ...row,
      scope: to === documentId ? row.scope : { id: to, kind: 'project' },
      conditionId: idMap.get(row.conditionId) ?? row.conditionId,
      ...(fields
        ? {
            fields: Object.fromEntries(
              Object.entries(fields).map(([fieldId, value]) => [
                idMap.get(fieldId) ?? fieldId,
                value,
              ]),
            ),
          }
        : {}),
    }
  })
  const moved = rows.corrections?.map((entry) => ({
    ...entry,
    rowId: rehomedRowId(entry.rowId, documentId, idMap, to),
  }))
  // Two rows that become one keep the first, as a bid's links merge.
  const corrections = moved?.filter(
    (entry, at) => moved.findIndex((other) => correctionKey(other) === correctionKey(entry)) === at,
  )
  const next = { ...rows, handRows, corrections }
  if (JSON.stringify(next) === JSON.stringify(rows)) return rows
  return reviseTakeoffRows(rows, (draft) => {
    draft.handRows = handRows
    draft.corrections = corrections
  })
}

/** A map without `key`, or with it; undefined when that leaves it empty. */
function withEntry<T>(
  map: Record<string, T> | undefined,
  key: string,
  value: T | undefined,
): Record<string, T> | undefined {
  const next = { ...map }
  if (value === undefined) delete next[key]
  else next[key] = value
  return Object.keys(next).length ? next : undefined
}

function assign<K extends 'measures' | 'fields'>(
  row: ProjectHandRow,
  key: K,
  value: ProjectHandRow[K],
) {
  if (value === undefined) delete row[key]
  else row[key] = value
}

/** A hand row's measure typed, or cleared with null. */
export function setHandMeasure(row: ProjectHandRow, name: string, value: number | null): void {
  const found = Object.keys(row.measures ?? {}).find((entry) => sameMeasureName(entry, name))
  assign(
    row,
    'measures',
    withEntry(
      row.measures,
      found ?? name,
      value === null ? undefined : { quantity: measureQuantity(name), value },
    ),
  )
}

/**
 * A hand row's input typed, or cleared with null: its value of the input's field (an input kept its
 * id as a field), as `setHandField`.
 */
export function setHandInput(
  row: ProjectHandRow,
  fieldId: string,
  value: number | string | boolean | null,
): void {
  setHandField(row, fieldId, value ?? undefined)
}

/**
 * A hand row's value of a field, or with undefined removed (the condition's default again); null is
 * "(No value)" over the default.
 */
export function setHandField(
  row: ProjectHandRow,
  fieldId: string,
  value: number | string | boolean | string[] | null | undefined,
): void {
  assign(row, 'fields', withEntry(row.fields, fieldId, value))
}

/**
 * A hand row's category value set, or cleared with null: its value of the set's field (a set kept
 * its id as a field), as `setHandField`.
 */
export function setHandCategory(row: ProjectHandRow, setId: string, value: string | null): void {
  setHandField(row, setId, value ?? undefined)
}

/**
 * A hand row's values as the readers of inputs and categories take them (the estimator's hand
 * part): its `fields` by id, a field of several values by its first. Ids stay across the upgrade, so
 * an input's or a set's id finds its field's value.
 */
export function handRowValues(row: ProjectHandRow): {
  inputs: Record<string, number | string | boolean>
  categories: Record<string, string | null>
} {
  const inputs: Record<string, number | string | boolean> = {}
  const categories: Record<string, string | null> = {}
  for (const [id, value] of Object.entries(row.fields ?? {})) {
    const one = Array.isArray(value) ? value[0] : value
    if (one === undefined) continue
    if (one === null || typeof one === 'string') categories[id] = one
    if (one !== null) inputs[id] = one
  }
  return { inputs, categories }
}
