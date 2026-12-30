/**
 * Tables read as schedules (tables; improvement log IL-68; `read_table { interpret: 'schedule' }`):
 * the table's **kind** guessed from its title and header keywords (door, window, column, beam,
 * footing (`ES-8`), finish, room, hardware, fixture, equipment, else generic), its **key column**
 * (MARK, TAG, NO., TYPE, ID), its quantity column, and each row by its mark with its values parsed:
 * sizes (`3'-0" x 7'-0"`, `24"x36"`, `900 x 2100`) and widths, heights and depths in mm, and level
 * ranges (`L1–P1`, FROM and TO columns). A column schedule keeps its own reading
 * (`./column-schedule.ts`) as segments per mark and level range with their bars; a beam schedule
 * gives width and depth per mark. Pure: the rows of a table (`./table.ts`) in.
 *
 * Header rows: the first row, and up to three more under it while they read as headings (most cells
 * words of headings or bracketed notes such as "(IN)", or one heading with a digit such as "2 HR"
 * alone in its row), leaving a body row. Each column's header joins its cells top to bottom; a
 * blank cell over a heading takes the group heading to its left ("SIZE" over "WIDTH", "HEIGHT"). A
 * row repeating the header (a schedule split over two columns) is left out.
 *
 * Sizes: feet and inches with marks or a dash only (`3-0 X 7-0`), the four door digits (`3070`), a
 * pair's leaf (`PR 3'-0" x 7'-0"`), units written (`45mm`, `2.1 m`), bare decimals in metres (`0.9
 * x 2.1`). Bare numbers read in the column header's unit ("(IN)"), else the system the row is
 * written in (a `900 x 2100` row reads its thickness 45 in mm), the schedule's, or the document's
 * (`documentUnitOf`, derived from its tables, never saved); with none of them, inches below 100 and
 * millimetres from 100, as column schedules write them (`24 x 36`, `600 x 600`).
 */
import { parseColumnSize, readColumnSchedule } from './column-schedule'
import { type BarSize, parseBarSize, parseRebar, type RebarCallout } from './rebar'
import {
  HEADER_ORDER,
  isScheduleKind,
  SCHEDULE_KIND_DEFS,
  type ScheduleKind,
  TITLE_ORDER,
} from './schedule-kinds'
import { parseDrawnLength } from './drawn-lengths'
import { DEFAULT_MARK_PATTERN } from './marks'

export { SCHEDULE_KINDS, type ScheduleKind } from './schedule-kinds'

export type ScheduleConfidence = 'high' | 'medium' | 'low'

export interface ScheduleKindGuess {
  kind: ScheduleKind
  /** High: the title names it; medium: the headers suggest it; low: generic. */
  confidence: ScheduleConfidence
}

/** One body row of a schedule, by its mark. */
export interface ScheduleRow {
  /** Its index in the table's rows (as `read_table` lists them, header rows included). */
  index: number
  mark: string
  /** The row's texts by header (a blank header is "Column 3"). */
  values: Record<string, string>
  /** Sides in mm read from a size or width, height and depth columns; absent when none. */
  widthMm?: number
  heightMm?: number
  depthMm?: number
  thicknessMm?: number
  /** A length (a pile's, a grade beam's) and a round section's diameter, mm. */
  lengthMm?: number
  diameterMm?: number
  /** The size cell as written, when there is one. */
  size?: string
  /**
   * The size cell's header and text when the cell is filled but not read whole (RY8): no side, or
   * some sides, read as lengths (the sides read are kept).
   */
  sizeUnread?: { column: string; text: string }
  /**
   * Sides written as words, not lengths (`48" x VARIES`: depth "VARIES"), as written: the other
   * sides are still read.
   */
  varies?: Partial<Record<SideName, string>>
  /** The level range the row applies to (FROM / TO, or one cell "L1–P1"). */
  levels?: { from: string; to: string }
  /** The quantity column's number (a bar bending schedule's total number of bars). */
  quantity?: number
  /**
   * The bars its reinforcement columns call out (`./rebar.ts`), each with the header of its column;
   * a bar bending schedule's row: its bar, with the total count and each bar's length.
   */
  bars?: ScheduleBar[]
  /** A bar bending schedule's shape code (ACI or BS 8666), as written. */
  shape?: string
}

export interface ScheduleBar extends RebarCallout {
  column: string
}

export type SideName = 'width' | 'height' | 'depth' | 'thickness'

/** A beam schedule's size per mark (kind beam). */
export interface BeamScheduleEntry {
  mark: string
  widthMm: number | null
  depthMm: number | null
  size: string | null
  /** The depth as written when it is no length ("VARIES", "SEE PLAN"): to be taken per beam. */
  depthVaries?: string
}

/** A column schedule's segment as one record. */
export interface ColumnScheduleEntry {
  mark: string
  fromLevel: string
  toLevel: string
  size: string
  widthMm: number | null
  depthMm: number | null
  diameterMm?: number
  reinf?: string
}

export interface ScheduleReading extends ScheduleKindGuess {
  /** One header per column (joined over two header rows). */
  headers: string[]
  headerRows: number
  /** The key column's header and index, or null and -1 when there is none. */
  keyColumn: string | null
  keyIndex: number
  quantityColumn: string | null
  rows: ScheduleRow[]
  /** A column schedule's segments (kind column, read as `column-schedule`). */
  columns?: ColumnScheduleEntry[]
  /** A beam schedule's sizes per mark (kind beam). */
  beams?: BeamScheduleEntry[]
}

const clean = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()
const upper = (text: string | null | undefined) => clean(text ?? '').toUpperCase()

/** The kind a table's title and header row suggest (the registry's title, then header words). */
export function guessScheduleKind(
  title: string | null,
  rows: readonly (readonly string[])[],
): ScheduleKindGuess {
  const named = upper(title)
  for (const kind of TITLE_ORDER)
    if (SCHEDULE_KIND_DEFS[kind].title?.test(named)) return { kind, confidence: 'high' }
  const { headers } = headersOf(rows)
  const heads = headers.map(upper).join(' | ')
  for (const kind of HEADER_ORDER)
    if (SCHEDULE_KIND_DEFS[kind].headers?.(heads, rows)) return { kind, confidence: 'medium' }
  return { kind: 'generic', confidence: 'low' }
}

/**
 * A cell that reads as a value rather than a heading: a number or size ("2 HR", `3'-0"`, "48"), a
 * mark ("201", "W1", "HM1", "S0.01"), bars ("(4) #6", "#5 @ 12\""), a dash, or one mark ("X").
 */
const VALUE_CELL = /^(?:[-–—]+|\d.*|[A-Z]{1,5}[-.]?\d+[A-Z\d.-]*|\(\d+\).*|#\d.*|[^\sA-Z\d]|X)$/i
/** Words of headings, for header rows after the first. */
const HEADER_WORD =
  /\b(MARK|MK|NO|NUMBER|TYPE|SIZE|WIDTH|HEIGHT|DEPTH|LENGTH|THK|THICK(NESS)?|MAT(ERIA)?L|FINISH|FRAME|DOOR|WINDOW|RATING|FIRE|LABEL|HARDWARE|HDWR|REMARKS?|COMMENTS?|NOTES?|LEVELS?|LOCATION|QTY|QUANTITY|COUNT|DESCRIPTION|DETAILS?|HEAD|JAMB|SILL|GLAZING|ELEV(ATION)?|REINF\w*|BARS?|TOP|BOTTOM|DIA(M(ETER)?)?|SPACING|CONFIG\w*|ROOM|NAME|AREA|FLOOR|CEILING|OPENING|ROUGH|NOMINAL|LEAF|PANEL|UNDER ?CUT|ID|TAG|FROM|TO|SHEET|TITLE|DATE|REV(ISION)?|WEIGHT|SHAPE|CODE|MEMBERS?|EACH|TOTAL|STIRRUPS|TIES|SPLICE|LEFT|RIGHT|CONT(INUOUS)?|MID(DLE|SPAN)?|ENDS?|SUPPORTS?|EMBED(MENT)?|CAPACITY|WALL|SLAB|PILE|BEAM|COLUMN|FOOTING)\b/i
/** A heading in brackets: a unit or a note on the column ("(IN)", "(MIN)", "(WIDTHxDEPTH)"). */
const BRACKETED = /^\(.*\)$/

const isValueCell = (cell: string) => VALUE_CELL.test(cell)

/**
 * Whether row `index` (after the first) is one more header row: its cells headings (most of them
 * words of headings or bracketed notes), or one heading with a digit ("2 HR") on its own under
 * them, the key column's cell blank.
 */
function isHeaderRow(row: readonly string[]): boolean {
  const filled = row.map(clean).filter(Boolean)
  if (!filled.length) return false
  const values = filled.filter(isValueCell).length
  const headings = filled.filter(
    (cell) => !isValueCell(cell) && (HEADER_WORD.test(cell) || BRACKETED.test(cell)),
  ).length
  if (!values) return headings >= Math.max(1, filled.length / 2)
  return values === 1 && filled.length <= 2 && !clean(row[0]) && headings + 1 === filled.length
}

/** Most header rows a schedule has. */
const MAX_HEADER_ROWS = 4

/**
 * The header of each column and how many rows it takes (see the file comment): the first row, and
 * up to three more under it while they read as headings (`isHeaderRow`), leaving a body row. A
 * column's header joins its cells top to bottom; a blank cell over a heading takes the group
 * heading to its left in that row ("SIZE" over "WIDTH", "HEIGHT").
 */
export function headersOf(rows: readonly (readonly string[])[]): {
  headers: string[]
  headerRows: number
} {
  if (!rows.length) return { headers: [], headerRows: 0 }
  const width = Math.max(...rows.map((row) => row.length))
  let count = 1
  while (count < Math.min(MAX_HEADER_ROWS, rows.length - 1) && isHeaderRow(rows[count])) count++
  const grid = rows.slice(0, count).map((row) => row.map(clean))
  const below = (r: number, i: number) => grid.slice(r + 1).some((row) => !!row[i])
  const groups: string[] = new Array(count).fill('')
  const headers: string[] = []
  for (let i = 0; i < width; i++) {
    const parts: string[] = []
    grid.forEach((row, r) => {
      const cell = row[i] ?? ''
      if (cell) {
        groups[r] = below(r, i) ? cell : ''
        parts.push(cell)
      } else if (groups[r] && below(r, i)) parts.push(groups[r])
    })
    headers.push(parts.join(' ') || `Column ${i + 1}`)
  }
  return { headers, headerRows: count }
}

/** Key headers in order of preference. */
const KEY_HEADERS: readonly RegExp[] = [
  /^(MARK|MK\.?)$|\bMARK\b/,
  /^TAG$|\bTAG\b/,
  /^(SYM\.?|SYMB\.?|SYMBOL)$|\bSYMBOL$/,
  /^(NO\.?|NUMBER|#)$|\b(DOOR|ROOM|WINDOW|OPENING|COLUMN|BEAM) ?(NO\.?|NUMBER|#)$|\b(DOOR|WINDOW|OPENING) LOCATION$/,
  /^TYPE$|\bTYPE( MARK)?$/,
  /^ID$/,
]
const QUANTITY_HEADER = /^(QTY\.?|QUANTITY|COUNT|NO\.? (REQ|REQUIRED)\.?|NUMBER REQUIRED)$|\bQTY\b/

/** A body cell that reads as a mark (`DEFAULT_MARK_PATTERN`, F2A). */
const MARK_CELL = new RegExp(`^${DEFAULT_MARK_PATTERN}$`, 'i')

/**
 * The key column of a schedule's headers: MARK, TAG, SYM. (SYMBOL), NO., TYPE, ID; else, given
 * the body rows (RY6), the first column most of whose filled cells (at least two) read as marks;
 * else -1.
 */
export function keyColumnOf(
  headers: readonly string[],
  body: readonly (readonly string[])[] = [],
): number {
  const heads = headers.map(upper)
  for (const pattern of KEY_HEADERS) {
    const found = heads.findIndex(
      (head) => pattern.test(head) && !QUANTITY_HEADER.test(head) && !/\bHARDWARE\b/.test(head),
    )
    if (found >= 0) return found
  }
  for (let i = 0; i < headers.length; i++) {
    if (QUANTITY_HEADER.test(heads[i])) continue
    const cells = body.map((row) => clean(row[i])).filter(Boolean)
    const marks = cells.filter((cell) => MARK_CELL.test(cell)).length
    if (marks >= 2 && marks > cells.length / 2) return i
  }
  return -1
}

/** The unit of a length written without one. */
export type BareUnit = 'in' | 'ft' | 'mm' | 'm'
/** The system a document or schedule writes its sizes in, read from its cells (not saved). */
export type UnitSystem = 'imperial' | 'metric'

const BARE_UNIT_OF: Readonly<Record<UnitSystem, BareUnit>> = { imperial: 'in', metric: 'mm' }

/** Feet and inches with their marks: `3'-0"`, `1 3/4"`, `24"x36"`. */
const FEET_INCHES = /\d\s*(?:['"’”]|'')/
/** Millimetres: written so, or a size of two sides from 100 up without marks (`900 x 2100`). */
const MILLIMETRES = /\d\s*mm\b|^\s*\d{3,5}\s*[xX×]\s*\d{3,5}\b/i

/** The system a cell is written in, or null. */
function cellSystem(text: string): UnitSystem | null {
  const imperial = FEET_INCHES.test(text)
  const metric = MILLIMETRES.test(text)
  return imperial === metric ? null : imperial ? 'imperial' : 'metric'
}

/** The system most of `cells` are written in (at least twice the other), or null. */
export function unitSystemOf(cells: Iterable<string>): UnitSystem | null {
  let imperial = 0
  let metric = 0
  for (const cell of cells) {
    const system = cellSystem(cell)
    if (system === 'imperial') imperial++
    else if (system === 'metric') metric++
  }
  if (imperial >= 2 * metric && imperial > 0) return 'imperial'
  if (metric >= 2 * imperial && metric > 0) return 'metric'
  return null
}

/**
 * A document's unit default (the plan's "document unit setting", derived, never saved): the system
 * most cells of its tables are written in, when one clearly leads (at least three cells).
 */
export function documentUnitOf(
  tables: readonly { rows: readonly (readonly string[])[] }[],
): UnitSystem | null {
  const cells = tables.flatMap((table) => table.rows.flat())
  const system = unitSystemOf(cells)
  if (!system) return null
  const evidence = cells.filter((cell) => cellSystem(cell) === system).length
  return evidence >= 3 ? system : null
}

/** The unit a header names for its column's bare numbers: "(IN)", "(MM)", "(M)", "(FT)". */
function headerUnit(header: string): BareUnit | null {
  const unit = /\((IN|INCH(?:ES)?|"|FT|FEET|MM|M)\.?\)/i.exec(header)?.[1]?.toUpperCase()
  if (!unit) return null
  if (unit === 'MM') return 'mm'
  if (unit === 'M') return 'm'
  if (unit === 'FT' || unit === 'FEET') return 'ft'
  return 'in'
}

const MM_PER: Readonly<Record<BareUnit, number>> = { in: 25.4, ft: 304.8, mm: 1, m: 1000 }

/**
 * A side as written, in mm: lengths with marks (`3'-0"`, `1 3/4"`), with a unit (`45mm`, `2.1 m`),
 * feet and inches with a dash only (`3-0`, `6-8`), inches and a fraction (`1-3/4`), and bare
 * numbers in `unit`; without one, inches below 100 and millimetres from 100 (column schedules'
 * `24 x 36` and `600 x 600`).
 */
export function sideMm(text: string, unit: BareUnit | null = null): number | null {
  const t = text.replace(/''/g, '"').trim()
  if (!t) return null
  const withUnit = /^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/i.exec(t)
  if (withUnit) {
    const value =
      Number(withUnit[1]) * { mm: 1, cm: 10, m: 1000 }[withUnit[2].toLowerCase() as 'mm']
    return value > 0 ? value : null
  }
  if (/['"’”]/.test(t)) return parseDrawnLength(t.replace(/[’]/g, "'").replace(/[”]/g, '"'))
  const fraction = /^(\d+)[-\s](\d+)\/(\d+)$/.exec(t)
  if (fraction && Number(fraction[3]) > 0)
    return (Number(fraction[1]) + Number(fraction[2]) / Number(fraction[3])) * 25.4
  const dashed = /^(\d{1,2})-(\d{1,2})$/.exec(t)
  if (dashed && Number(dashed[2]) < 12 && unit !== 'mm' && unit !== 'm')
    return Number(dashed[1]) * 304.8 + Number(dashed[2]) * 25.4
  if (!/^\d+(?:\.\d+)?$/.test(t)) return null
  const value = Number(t)
  if (!Number.isFinite(value) || value <= 0) return null
  if (unit) return value * MM_PER[unit]
  return value < 100 ? value * 25.4 : value
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

/** Words before a door size naming a pair or a count ("PR", "PAIR", "(2)"): the leaf's size follows. */
const PAIR_PREFIX = /^(?:PR\.?|PAIR(?: OF)?|DBL\.?|DOUBLE|\(2\)|2\s*@)\s*/i

/**
 * A size cell as two or three sides in mm ("3'-0\" x 7'-0\"", "24\"x36\"", "900 x 2100 x 45",
 * "3-0 X 7-0", "PR 3'-0\" x 7'-0\""), or null when it is no size. Bare numbers read in `unit`
 * (`sideMm`); bare decimals below 10 in a size not read in inches are metres ("0.9 x 2.1").
 */
export function parseSize(text: string, unit: BareUnit | null = null): number[] | null {
  const read = parseSizeSides(text, unit)
  if (!read || read.words.some(Boolean) || read.unread) return null
  return read.sides as number[]
}

/** A side written as a word, not a length ("VARIES", "VAR.", "SEE PLAN", "TBD", "V.I.F."). */
const SIDE_WORD = /^[A-Z][A-Z .'/-]{1,23}$/i

/**
 * `parseSize` side by side: a side written as a word (`48" x VARIES`) is null in `sides` and its
 * text in `words`, the other sides read; a side that is neither (RY8) is null in `sides` and its
 * text in `unread`, the other sides still read; null when no side is a length.
 */
export function parseSizeSides(
  text: string,
  unit: BareUnit | null = null,
): { sides: (number | null)[]; words: (string | null)[]; unread?: string[] } | null {
  const cell = clean(text).replace(PAIR_PREFIX, '')
  const parts = cell.split(/\s*[xX×]\s*/)
  if (parts.length < 2 || parts.length > 3) {
    const round = parseColumnSize(cell)
    return round?.diameterMm ? { sides: [round.diameterMm], words: [null] } : null
  }
  const words = parts.map((part) => (SIDE_WORD.test(part) ? part : null))
  const lengths = parts.filter((_, i) => !words[i])
  const metres =
    unit !== 'in' && lengths.every((part) => /^\d\.\d+$/.test(part) && Number(part) < 10)
  const sides = parts.map((part, i) => (words[i] ? null : sideMm(part, metres ? 'm' : unit)))
  const unread = parts.filter((_, i) => sides[i] === null && !words[i])
  if (unread.length || sides.every((side) => side === null)) {
    const column = parseColumnSize(cell)
    if (column?.widthMm && column.depthMm)
      return { sides: [column.widthMm, column.depthMm], words: [null, null] }
    // RY8: keep the sides that read; the others are named unread.
    if (sides.every((side) => side === null)) return null
  }
  const out = { sides: sides.map((side) => (side === null ? null : round3(side))), words }
  return unread.length ? { ...out, unread } : out
}

/**
 * A door or window size in the trade's four digits ("3070": 3'-0" by 7'-0", "2868": 2'-8" by
 * 6'-8"), feet and inches of width then height, or null.
 */
export function parseDoorDigits(text: string): [number, number] | null {
  const digits = /^\(?(\d)(\d)(\d)(\d)\)?$/.exec(clean(text).replace(PAIR_PREFIX, ''))
  if (!digits) return null
  const [w, wi, h, hi] = digits.slice(1).map(Number)
  if (!w || !h) return null
  return [round3(w * 304.8 + wi * 25.4), round3(h * 304.8 + hi * 25.4)]
}

/** A level range in one cell ("L1–P1", "ROOF - L33", "LEVEL 2 TO LEVEL 5"), or null. */
export function parseLevelRange(text: string): { from: string; to: string } | null {
  const t = clean(text)
  const split = /^(.+?)\s+(?:TO|THRU|THROUGH)\s+(.+)$/i.exec(t) ?? /^(.+?)\s*[–—]\s*(.+)$/.exec(t)
  if (split) return { from: clean(split[1]), to: clean(split[2]) }
  const hyphen = /^([A-Z]{1,5}\s?\d{0,3}[A-Z]?)\s*-\s*([A-Z]{1,5}\s?\d{0,3}[A-Z]?)$/i.exec(t)
  if (hyphen && /[A-Z]/i.test(hyphen[1]) && /[A-Z]/i.test(hyphen[2]))
    return { from: hyphen[1], to: hyphen[2] }
  return null
}

const SIZE_HEADER = /\bSIZE\b|\bDIM(ENSION)?S?\b|\bOPENING\b(?! NO)/
const WIDTH_HEADER = /\bWIDTH\b|^W$|\bWD\.?$/
const HEIGHT_HEADER = /\bHEIGHT\b|^H$|\bHT\.?$/
const DEPTH_HEADER = /\bDEPTH\b|^D$/
const THICKNESS_HEADER = /\bTHICK(NESS)?\b|\bTHK\.?$/
const LENGTH_HEADER = /\bLENGTH\b|\bLG\.?$/
const DIAMETER_HEADER = /\bDIA(M(ETER)?)?\b\.?|Ø/
const FROM_HEADER = /^(FROM|BOTTOM|BASE)( LEVEL)?$|\bFROM\b/
const TO_HEADER = /^(TO|TOP)( LEVEL)?$|\bTO\b/
const LEVELS_HEADER = /\bLEVELS?\b|\bFLOORS?\b/
/** A header naming one side only ("DOOR SIZE WIDTH"), not a size of two ("SIZE (W x D)"). */
const oneSide = (head: string) =>
  [WIDTH_HEADER, HEIGHT_HEADER, DEPTH_HEADER, THICKNESS_HEADER].filter((side) => side.test(head))
    .length === 1

/** Columns of reinforcement: bars, stirrups, ties, dowels, vertical and horizontal bars. */
const BARS_HEADER =
  /\bREINF\w*|\bBARS?\b|\bSTIRRUPS?\b|\bTIES\b|\bDOWELS?\b|\bVERT(ICAL)?\b|\bHORIZ(ONTAL)?\b|\bREBAR\b/

/** A bar bending schedule's columns by role (-1 when absent). */
interface BendingColumns {
  size: number
  members: number
  each: number
  total: number
  count: number
  length: number
  shape: number
}

/** The columns of a bar bending schedule (BS 8666 or ACI): size, counts, length and shape. */
function bendingColumns(heads: readonly string[], keyIndex: number): BendingColumns {
  const find = (pattern: RegExp, except: number[] = []) =>
    heads.findIndex((head, i) => i !== keyIndex && !except.includes(i) && pattern.test(head))
  const size = find(/\b(TYPE AND SIZE|BAR SIZE|SIZE|DIA(M(ETER)?)?\.?)\b/)
  const members = find(/\b(NO\.?|NUMBER) OF (MBRS|MEMBERS)\b|\bMEMBERS\b|\bMBRS\b/)
  const each = find(/\bIN EACH\b|\bEACH\b/, [members])
  const total = find(/\bTOTAL\b(?!.*\b(LENGTH|WEIGHT|MASS)\b)/, [members, each])
  const count = find(/^(NO\.?|NUMBER|QTY\.?|QUANTITY|NO\.? OF BARS)$/)
  const length = find(/\bLENGTH\b(?!.*\bTOTAL\b)/)
  const shape = find(/\bSHAPE( CODE)?\b|\bBEND TYPE\b/)
  return { size: size >= 0 ? size : find(/\bTYPE\b/), members, each, total, count, length, shape }
}

/**
 * A bar bending schedule row's bar: its size (a bare number is a diameter in mm in a metric
 * schedule, a bar number in an imperial one), its total count (TOTAL, else members × each, else
 * NO.) and each bar's length.
 */
function bendingBar(
  row: readonly string[],
  columns: BendingColumns,
  system: UnitSystem | null,
  length: (column: number, size: BarSize) => number | null,
): RebarCallout | null {
  const cell = row[columns.size] ?? ''
  const bare = /^\d{1,2}$/.test(cell.trim())
  const size = bare
    ? parseBarSize(system === 'imperial' ? `#${cell.trim()}` : `Ø${cell.trim()}`)
    : (parseBarSize(cell) ?? parseRebar(cell)[0]?.size ?? null)
  if (!size) return null
  const number = (column: number) => {
    const value = Number((row[column] ?? '').replace(/[^\d.]/g, ''))
    return column >= 0 && value > 0 ? value : null
  }
  const total =
    number(columns.total) ??
    (number(columns.members) !== null && number(columns.each) !== null
      ? number(columns.members)! * number(columns.each)!
      : null) ??
    number(columns.count) ??
    number(columns.each)
  const bar: RebarCallout = { text: cell, size }
  if (total !== null) bar.count = total
  if (columns.length >= 0 && row[columns.length]) {
    const mm = length(columns.length, size)
    if (mm) bar.lengthMm = round3(mm)
  }
  return bar
}

/** The table's rows read as a schedule (see the file comment). */
export function readSchedule(
  title: string | null,
  rows: readonly (readonly string[])[],
  given: { kind?: string; keyColumn?: string; unit?: UnitSystem | null } = {},
): ScheduleReading {
  const guess = guessScheduleKind(title, rows)
  const kind: ScheduleKind = isScheduleKind(given.kind) ? given.kind : guess.kind
  const confidence: ScheduleConfidence = given.kind ? 'high' : guess.confidence
  const { headers, headerRows } = headersOf(rows)
  const heads = headers.map(upper)
  let keyIndex = given.keyColumn ? heads.findIndex((head) => head === upper(given.keyColumn)) : -1
  const kindKey = SCHEDULE_KIND_DEFS[kind].key
  if (keyIndex < 0 && kindKey) keyIndex = heads.findIndex((head) => kindKey.test(head))
  if (keyIndex < 0) keyIndex = keyColumnOf(headers, rows.slice(headerRows))
  const quantityIndex = heads.findIndex((head) => QUANTITY_HEADER.test(head))
  const columnOf = (pattern: RegExp, except: number[] = []) =>
    heads.findIndex((head, i) => pattern.test(head) && !except.includes(i) && i !== keyIndex)
  const sizeIndex = heads.findIndex(
    (head, i) => SIZE_HEADER.test(head) && !oneSide(head) && i !== keyIndex,
  )
  const widthIndex = columnOf(WIDTH_HEADER, [sizeIndex])
  const heightIndex = columnOf(HEIGHT_HEADER, [sizeIndex])
  const depthIndex = columnOf(DEPTH_HEADER, [sizeIndex])
  const thicknessIndex = columnOf(THICKNESS_HEADER, [sizeIndex])
  const lengthIndex = columnOf(LENGTH_HEADER, [sizeIndex])
  const diameterIndex = columnOf(DIAMETER_HEADER, [sizeIndex])
  // Bare numbers: the header's unit, else the row's system, the schedule's, the document's.
  const columnUnits = headers.map(headerUnit)
  // Reinforcement columns (bars read from their callouts), and a bar bending schedule's columns.
  const barColumns = heads.flatMap((head, i) =>
    BARS_HEADER.test(head) && i !== keyIndex ? [i] : [],
  )
  const bending = kind === 'bar-bending' ? bendingColumns(heads, keyIndex) : null
  const scheduleSystem = unitSystemOf(rows.slice(headerRows).flat()) ?? given.unit ?? null
  const fromIndex = columnOf(FROM_HEADER)
  const toIndex = columnOf(TO_HEADER, [fromIndex])
  const levelsIndex = fromIndex < 0 ? columnOf(LEVELS_HEADER) : -1
  const body: ScheduleRow[] = []
  for (let index = headerRows; index < rows.length; index++) {
    const row = rows[index].map(clean)
    if (!row.some(Boolean)) continue
    // A repeated header row.
    if (
      row.filter(Boolean).length >= 2 &&
      row.every((cell, i) => !cell || upper(cell) === heads[i])
    )
      continue
    const mark = keyIndex >= 0 ? (row[keyIndex] ?? '') : ''
    const values: Record<string, string> = {}
    headers.forEach((header, i) => {
      if (row[i]) values[header] = row[i]
    })
    const out: ScheduleRow = { index, mark, values }
    const system = unitSystemOf(row) ?? scheduleSystem
    const unitOf = (column: number) => columnUnits[column] ?? (system ? BARE_UNIT_OF[system] : null)
    const tall = SCHEDULE_KIND_DEFS[kind].sides === 'tall'
    let read =
      sizeIndex >= 0 && row[sizeIndex] ? parseSizeSides(row[sizeIndex], unitOf(sizeIndex)) : null
    if (!read && sizeIndex >= 0 && (kind === 'door' || kind === 'window')) {
      const digits = parseDoorDigits(row[sizeIndex])
      if (digits) read = { sides: digits, words: [null, null] }
    }
    if (sizeIndex >= 0 && row[sizeIndex]) {
      out.size = row[sizeIndex]
      if (!read || read.unread)
        out.sizeUnread = { column: headers[sizeIndex], text: row[sizeIndex] }
    }
    const varies: Partial<Record<SideName, string>> = {}
    if (read) {
      // Doors and windows: width × height (× thickness); beams and columns: width × depth.
      const { sides, words } = read
      if (sides.length === 1 && sides[0] !== null)
        out.widthMm = out.depthMm = out.diameterMm = sides[0]
      else {
        const names: SideName[] = ['width', tall ? 'height' : 'depth', 'thickness']
        sides.forEach((value, i) => {
          if (value !== null) out[`${names[i]}Mm`] = value
          else if (words[i]) varies[names[i]] = words[i]!
        })
      }
    }
    const side = (column: number) =>
      column >= 0 && row[column] ? sideMm(row[column], unitOf(column)) : null
    // RY6b: a footing schedule's DEPTH is its thickness, never its plan length.
    const footing = kind === 'footing'
    const sideColumns: [SideName, number][] = [
      ['width', widthIndex],
      ['height', heightIndex],
      ['depth', footing ? -1 : depthIndex],
      ['thickness', footing && thicknessIndex < 0 ? depthIndex : thicknessIndex],
    ]
    for (const [name, column] of sideColumns) {
      const value = side(column)
      if (value !== null) {
        out[`${name}Mm`] = round3(value)
        delete varies[name]
      } else if (
        column >= 0 &&
        row[column] &&
        out[`${name}Mm`] === undefined &&
        SIDE_WORD.test(row[column])
      )
        varies[name] = row[column]
    }
    if (Object.keys(varies).length) out.varies = varies
    const length = side(lengthIndex)
    if (length !== null) out.lengthMm = round3(length)
    const diameter = diameterIndex >= 0 && row[diameterIndex] ? parseSize(row[diameterIndex]) : null
    const across = diameter?.length === 1 ? diameter[0] : side(diameterIndex)
    if (across !== null) out.diameterMm = round3(across)
    if (fromIndex >= 0 && toIndex >= 0 && row[fromIndex] && row[toIndex])
      out.levels = { from: row[fromIndex], to: row[toIndex] }
    else if (levelsIndex >= 0 && row[levelsIndex]) {
      const range = parseLevelRange(row[levelsIndex])
      if (range) out.levels = range
    }
    if (quantityIndex >= 0 && row[quantityIndex]) {
      const quantity = Number(row[quantityIndex].replace(/[^\d.]/g, ''))
      if (Number.isFinite(quantity) && /\d/.test(row[quantityIndex])) out.quantity = quantity
    }
    const bars = barColumns.flatMap((i) =>
      row[i] ? parseRebar(row[i]).map((bar) => ({ ...bar, column: headers[i] })) : [],
    )
    if (bending) {
      // Lengths in the header's unit, the row's or schedule's, else the bar's own (mm for T16).
      const bar = bendingBar(row, bending, system, (i, size) =>
        sideMm(
          row[i] ?? '',
          columnUnits[i] ?? (system ? BARE_UNIT_OF[system] : size.system === 'us' ? 'in' : 'mm'),
        ),
      )
      if (bar) {
        out.bars = [{ ...bar, column: headers[bending.size] }]
        if (bar.count !== undefined) out.quantity = bar.count
      }
      if (bending.shape >= 0 && row[bending.shape]) out.shape = row[bending.shape]
    } else if (bars.length) out.bars = bars
    body.push(out)
  }
  const reading: ScheduleReading = {
    kind,
    confidence,
    headers,
    headerRows,
    keyColumn: keyIndex >= 0 ? headers[keyIndex] : null,
    keyIndex,
    quantityColumn: quantityIndex >= 0 ? headers[quantityIndex] : null,
    rows: body,
  }
  if (kind === 'column') {
    const columns = readColumnSchedule(rows)
    if (columns) {
      reading.columns = columns.marks.flatMap((m) =>
        m.segments.map((segment) => ({
          mark: m.mark,
          fromLevel: segment.from,
          toLevel: segment.to,
          size: segment.size,
          widthMm: segment.widthMm,
          depthMm: segment.depthMm,
          ...(segment.diameterMm ? { diameterMm: segment.diameterMm } : {}),
          ...(segment.reinf ? { reinf: segment.reinf } : {}),
        })),
      )
      // The marks run across the header: the rows are the marks' own.
      reading.keyColumn = 'MARK'
      reading.keyIndex = -1
      reading.rows = []
    }
  }
  if (kind === 'beam')
    reading.beams = body
      .filter((row) => row.mark)
      .map((row) => {
        const depthMm = row.depthMm ?? row.heightMm ?? null
        const varies = depthMm === null ? (row.varies?.depth ?? row.varies?.height) : undefined
        return {
          mark: row.mark,
          widthMm: row.widthMm ?? null,
          depthMm,
          size: row.size ?? null,
          ...(varies ? { depthVaries: varies } : {}),
        }
      })
  return reading
}

/** The marks a schedule lists (rows' marks, or a column schedule's marks), once each. */
export function scheduleMarks(reading: ScheduleReading): string[] {
  const marks = reading.columns
    ? reading.columns.map((entry) => entry.mark)
    : reading.rows.map((row) => row.mark)
  return [...new Set(marks.filter(Boolean))]
}

/**
 * A schedule's headers as one key, to know a continued schedule by (case, spaces and punctuation
 * aside); empty when fewer than two columns have headers of their own.
 */
export function headersKey(headers: readonly string[]): string {
  const named = headers.filter((header) => !/^Column \d+$/.test(header))
  if (named.length < 2) return ''
  return headers.map((header) => header.toUpperCase().replace(/[^A-Z0-9]/g, '')).join('|')
}

/**
 * A mark folded for matching: case, spaces and dashes aside ("c-3" and "C3" match); dots kept, so
 * "1.1" and "11" stay two marks.
 */
export const foldMark = (mark: string): string => mark.toUpperCase().replace(/[\s\-–—]/g, '')
