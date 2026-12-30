/**
 * Room names for Fill area's Room names switch ("Finish" step 5): the name read inside a filled
 * part becomes its Area's subject.
 *
 * - **A room label reading first:** the drawing index has no room-label pass today (its weak tags
 *   are door and room numbers without their names), so the caller may pass `labels` (a future
 *   reading, or room tags read elsewhere); the first one inside the part wins.
 * - **Else a tag:** a stacked name block directly above (or below) a room number ("ART MAKING" over
 *   "SPACE" over "LL38"), whole and in reading order. It wins over any loose word in the part.
 * - **Else the best loose name:** one holding a word rooms are named with first, then the largest by
 *   text height, then the longest. With neither, a void's "OPEN TO BELOW".
 * - **Never a name:** dimensions and room sizes, elevations and levels, areas, numbers and marks;
 *   drafting abbreviations ("V.I.F.", "SIM, OPP"), lines made of drafting, material and equipment
 *   words only ("WOOD", "SOFFIT ABOVE"), equipment and revision marks, partition types ("H6D4"),
 *   sheet references ("M2.02"), and every line of a note, also one that reads like a name alone
 *   ("REFER TO …" over "PARKING LOT INFORMATION"). No name rather than a wrong one.
 * - **Lines first (`textLines`):** text drawn several times over for a bold look counts once, and
 *   words set apart on one baseline join. Below and above follow the text's own up direction.
 *
 * Pure, page mm; a name is inside when its middle lies inside the outer ring and in no island, a tag
 * also when its number or the line beside it does. A name is read whole before that is asked, so a word
 * past the outline is not lost. Of several tags inside, the largest wins, then the most central.
 */
import { PDF_FILL_ROOMS } from '../../config/pdf-fill-rooms-policy'
import { dot, type Point2 } from '../../geometry/vec2'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { FillPartRings } from './fill-holes'
import { type BareNumberUnit, parseDrawnLength, parseElevationText } from './drawn-lengths'
import { DEFAULT_MARK_PATTERN } from './marks'
import { ringHolds } from './region-raster'
import { phraseCentre, type TextPhrase, textPhrases } from './text-phrases'

/** A room label read elsewhere (a future drawing-index pass): its text and where it stands. */
export interface RoomLabel {
  text: string
  at: Point2
}

/** Where the text comes from: the page's runs, or phrases already joined (`textPhrases`). */
export type RoomTextSource = { runs: readonly PdfTextRun[] } | { phrases: readonly TextPhrase[] }

export interface RoomNameOptions {
  /** Room labels read before the phrases (first inside the part wins). */
  labels?: readonly RoomLabel[]
  /** What a bare number means on this drawing (metric dimensions), as the dimension readers. */
  bare?: BareNumberUnit
  /** The set's mark pattern (`markPattern`); default `DEFAULT_MARK_PATTERN`. */
  mark?: RegExp
}

/** The name read inside a part. */
export interface RoomNameReading {
  /** The subject: the name lines and the room number, one space between. */
  text: string
  /** The name alone (its lines joined). */
  name: string
  /** The room number line, or null. */
  number: string | null
  /** The name's middle (page mm). */
  at: Point2
  source: 'label' | 'text'
}

const DEFAULT_MARK = new RegExp(`^${DEFAULT_MARK_PATTERN}$`, 'i')
/** Feet or inch marks after a digit, a metric length, or a size "12 x 14": dimensions. */
const LENGTH_TEXT = /\d\s*['"′″]|\d\s*(?:mm|cm|m)\b|\d\s*[xX×]\s*\d/
/** Areas and counts written in a room ("250 SF", "23.5 m²", "SF: 120"). */
const AREA_TEXT = /\b(?:S\.?F\.?|SQ\.?\s?FT\.?|M2|M²|SQM)\b|m²/i
/** Elevations and levels: "EL. 100'-0"", "T.O. SLAB", "FFL", "LEVEL 2". */
const LEVEL_TEXT =
  /^(?:EL(?:EV(?:ATION)?)?\.?:?\s*[+±-]?\d|T\.\s?O\.|T\/O\b|B\.\s?O\.|B\/O\b|F\.?F\.?L\b|S\.?S\.?L\b|R\.?L\b|LEVEL\s|LVL\s)/i
/** A tag: one word of up to eight letters, digits, dots and dashes with a digit. */
const TAG = /^(?=.*\d)[A-Z0-9][A-Z0-9.-]{0,7}$/i
/** A room number line: "204", "1.12", "B-104", "#204", "RM 204", "ROOM 204A", "LL55BB". */
const ROOM_NUMBER = /^(?:(?:RM\.?|ROOM|NO\.?|#)\s*)?[A-Z]{0,2}[.-]?[0-9][0-9A-Z.-]{0,6}$/i
/** A partition type: letter, digit, letter, and a digit or none ("H6D4", "E3D", "B6H"). */
const PARTITION_TYPE = /^[A-Z]\d[A-Z]\d?$/i
/**
 * A sheet, by its discipline letter and two decimals ("A4.17", "M2.02"). B and L are left out: they
 * start the room numbers of basements and levels ("B1.04", "L2.10").
 */
const SHEET = String.raw`(?:\d{1,2}\/)?(?:[ACEGIMPQST]|AD|AI|FA|FP|ID)-?\d{1,2}\.\d{2}`
const SHEET_ONLY = new RegExp(`^${SHEET}$`, 'i')
const SHEET_INSIDE = new RegExp(`(?:^|\\s)${SHEET}(?=$|[\\s,.;)])`, 'i')
/** An area written as one word ("250SF"), and a mark of two letters, a dash and a count. */
const NO_ROOM_NUMBER = /^(?:\d{2,}(?:SF|M2|SQM)|[A-Z]{2}-\d{1,2})$/i
/** What stands beside a name on its line and is not part of it: a partition type, "UP", "DN". */
const BESIDE_NAME = /\s+(?:[A-Z]\d[A-Z]\d?|UP|DN)$/i
/** Only digits, signs and separators. */
const NUMBER_ONLY = /^[\d\s.,#+±/()-]+$/
/** Notes and abbreviations that are never a name. */
const NOT_A_NAME =
  /^(?:TYP\.?|SIM\.?|U\.?N\.?O\.?|N\.?T\.?S\.?|DN|UP|EQ\.?|CL|C\/L|NIC|N\.I\.C\.?|OPEN|ABOVE|BELOW|D\/?W|W\/?D|REF\.?|BW|HP|SMALL CAR|WALK-?OFF( MAT)?|MAT|SEE SHEET .*|SLOPE .*|(PROPERTY|SETBACK|MATCH) ?LINE.*)$/i
/** Rooms numbered in their name ("ELEV #1C", "STAIR 2", "Suite 323"): a tag on their own. */
const NUMBERED_NAME =
  /^(?:ELEV(?:ATOR)?|(?:EXIT |FIRE )?STAIR|SUITE|UNIT|APT|OFFICE|ROOM|SHOP)\.?\s*#?\s*[A-Z]?\d{1,4}[A-Z]?$/i

/** Words rooms are named with: such a name is preferred among loose words. */
const ROOM_WORD =
  /(?<!\p{L})(?:ROOMS?|RM|OFFICES?|HALL(?:WAY)?|CORR(?:IDOR)?|LOBBY|FOYER|VEST(?:IBULE)?|ENTRY|ENTRANCE|RECEPTION|CLO(?:SET)?|STORAGE|STOR|PANTRY|KITCHEN(?:ETTE)?|DINING|LIVING|BED(?:ROOM)?|BATH(?:ROOM)?|TOILETS?|RESTROOMS?|WC|W\.C|WIC|POWDER|SHOWER|LOCKERS?|LAUNDRY|MEN|WOMEN|JANITOR(?:IAL)?|MECH(?:ANICAL)?|ELEC(?:TRICAL)?|TELECOM|BOILER|MEP|EMR|STAIRS?|ELEV(?:ATOR)?|SHAFT|GALLERY|LIBRARY|THEATER|CLASSROOM|LAB(?:ORATORY)?|WORKSHOP|STUDIO|SHOP|STORE|RETAIL|CAFE|LOUNGE|GYM|FITNESS|GARAGE|PARKING|SUITE|UNIT|APT|APARTMENT|TERRACE|BALCONY|PATIO|COURTYARD|STUDY|DEN|CONFERENCE|MEETING|LOADING|TRASH|KÜCHE|BAD|FLUR|DIELE|KELLER|BÜRO|ZIMMER|ABSTELLRAUM|TREPPENHAUS)(?!\p{L})/iu
/** Words only a note's sentence holds; no name is made with them. */
const NOTE_WORD =
  /(?:^|[\s(])(?:TO|FOR|FROM|AT|BY|PER|SEE|REFER|WITH|WHERE|THROUGH|THIS|SHALL|INSTALL|PROVIDE|RECEIVE|VERIFY|ALIGN|MATCH|REMOVE|RELOCATE|REPLACE|FURNISH|COORDINATE|DEMOLISH|PATCH|EXPOSE|MAINTAIN|SCHEDULED|INDICATED|CONTRACTOR|EXTENT|INTERSECTION|NOTES?)(?=$|[\s,.:;)])/i
/** A void's description, a line or stacked: no room's name, but what an unnamed void is. */
const VOID = /^\(?OPEN TO (?:BELOW|ABOVE)\)?$/i
/**
 * Drafting, material, building part and equipment words. A line of these alone is no name; beside
 * any other word they are fine ("WOOD SHOP", "FLOOR MANAGER").
 */
const DRAFTING_WORDS = new Set(
  `TYP TYPICAL SIM SIMILAR OPP OPPOSITE EQ UNO UON NTS VIF NIC AFF CLR CLEAR MIN MAX REF TBD ADA ALIGN
  FINISH FINISHED FACE FIN EXISTING EXIST NEW FUTURE DEMO DEMOLITION ABOVE BELOW OVERHEAD OPEN OPENING
  OPENINGS BEYOND HIDDEN LINE EDGE CENTERLINE EXTENT RECESS RECESSED SLOPE SLOPED CONTINUOUS CONT ADDITIONAL
  UP DN DOWN END TOP BOTTOM SIDE NORTH SOUTH EAST WEST PARTIAL INFILL AREA DETAIL SECTION ELEVATION PLAN
  SCHEDULE LEGEND NOTE NOTES TYPE NUMBER INFORMATION INFO SITE CONSTRUCTION LOWER UPPER LEVEL FLOOR FLOORS
  RFI ASI CCD BULLETIN ADDENDUM REVISION REV CLARIFICATION SUBMISSION PRICING
  WOOD BLOCK BRICK CMU CONCRETE CONC STEEL STL METAL GLASS GYP GWB PLASTER CEMENT CEM TILE CARPET VINYL PVC
  RUBBER STONE TERRAZZO GRAIN COAT PAINT PAINTED MESH WIRE TOPPING FLOORING UNDERLAYMENT LEVELING SELF-LEVELING
  ROOFING INSULATION WATERPROOFING MEMBRANE
  WALL WALLS PARTITION PARTITIONS DOOR DOORS WINDOW WINDOWS SOFFIT CEILING ROOF SLAB BEAM BEAMS COLUMN
  COLUMNS JOIST JOISTS HEADER CURB PAD PARAPET OVERHANG LANDING PLATFORM GRATE GRATING GUARDRAIL HANDRAIL
  RAILING LEDGE FRAMING STRUCTURE STRUCTURAL FOOTING SUPPORT SUPPORTS GRID TREAD TREADS RISERS
  FEC FE FHC FHV FDC FACP DRAIN SINK GRILLE GRILLES DIFFUSER DUCT DUCTS DUCTWORK HVAC AHU FCU VAV RTU
  EQUIP PIPE PIPES PIPING PUMP PUMPS VALVE HATCH PANEL PANELS LADDER RACK RACKS SCREEN SHELF SHELVES
  SHELVING CASEWORK COUNTER CABINET CABINETS BENCH REFRIGERATOR DISHWASHER WASHER DRYER RANGE EXTINGUISHER
  EJECTOR EJECTORS SEWAGE SUMP SHEET TITLE JOB DRAWN CHECKED SCALE DATE`.split(/\s+/),
)
const JOINING = /^(?:AND|OF|THE|A|OR|&|\+|\/|-|–)$/i
/** Lines that say nothing alone but are part of the name they stand in ("NORTH AND" over "LOBBY"). */
const NAME_PART =
  /^(?:(?:NORTH|SOUTH|EAST|WEST|UPPER|LOWER|OPEN|WOOD|METAL|GLASS|STONE|PAINT|AND|OF|THE|OR|&|\/)\s?)+$/i
/** Short names without a vowel, among marks and abbreviations that look the same ("CL", "BP 9"). */
const SHORT_NAME = /^(?:WC|RM|BR|MBR|STR|LDR|WHG)$/i
/** An elevator by its own mark, else read as a drawing mark. */
const ELEVATOR_MARK = /^[A-Z]?EV[- ]?\d{1,2}$/i
/** Words standing apart on one baseline join within this many text heights. */
const WORD_GAP = 1
/** Lines of one name above its number at most ("VISIBLE ART", "STORAGE /", "SCHOLAR STUDY", "ROOM"). */
const TAG_NAME_LINES = 4
/** A line with more words than this is a sentence. */
const NAME_WORDS = 6

const letters = (text: string) => (text.match(/\p{L}/gu) ?? []).length

/** Whether every word is drafting vocabulary, an abbreviation with dots or a code with digits. */
function draftingOnly(text: string): boolean {
  return text
    .toUpperCase()
    .split(/[\s,;:/()]+/)
    .filter(Boolean)
    .every((word) => {
      if (/^(?:W\.C|W\.I\.C)\.?$/.test(word)) return false
      if (JOINING.test(word) || /\d/.test(word) || /^(?:\p{L}\.)+\p{L}?$/u.test(word)) return true
      const bare = word.replace(/^[.'"-]+|[.'"-]+$/g, '')
      return bare.length < 2 || DRAFTING_WORDS.has(bare)
    })
}

/** An abbreviation of two or three capitals without a vowel, with or without a count. */
function shortMark(text: string): boolean {
  const word = /^([A-Z]{2,3})\.?(?:[- ]?\d{1,3}[A-Z]?)?$/.exec(text)?.[1]
  return !!word && !/[AEIOUY]/.test(word) && !SHORT_NAME.test(word)
}

/** Whether a line belongs to a note's sentence rather than to a name. */
function isNoteLine(text: string): boolean {
  if (text.length > PDF_FILL_ROOMS.nameMaxChars || NOTE_WORD.test(text)) return true
  if (text.split(' ').filter((word) => letters(word) > 0).length > NAME_WORDS) return true
  if (SHEET_ONLY.test(text)) return false
  return (/[,;:]$/.test(text) || SHEET_INSIDE.test(` ${text}`)) && !ROOM_WORD.test(text)
}

function isRoomNumber(text: string): boolean {
  return (
    ROOM_NUMBER.test(text) &&
    !PARTITION_TYPE.test(text) &&
    !SHEET_ONLY.test(text) &&
    !NO_ROOM_NUMBER.test(text)
  )
}

/** One space between words, and the hyphens some fonts give as control characters. */
const cleanText = (text: string) =>
  text
    .replace(/\p{Cc}/gu, (c) => (/\s/.test(c) ? ' ' : '-'))
    .replace(/\s+/g, ' ')
    .trim()

const withoutBeside = (text: string): string =>
  BESIDE_NAME.test(text) ? withoutBeside(text.replace(BESIDE_NAME, '')) : text

/** Whether a phrase can be (part of) a room name. */
export function isRoomNameText(text: string, options: RoomNameOptions = {}): boolean {
  const t = withoutBeside(cleanText(text))
  if (ELEVATOR_MARK.test(t)) return true
  if (!t || t.length > PDF_FILL_ROOMS.nameMaxChars) return false
  if (letters(t) < PDF_FILL_ROOMS.nameMinLetters) return false
  if (NUMBER_ONLY.test(t) || NOT_A_NAME.test(t)) return false
  if (LENGTH_TEXT.test(t) || AREA_TEXT.test(t) || LEVEL_TEXT.test(t)) return false
  if (parseDrawnLength(t, options.bare ?? null) !== null) return false
  if (parseElevationText(t, options.bare ?? null) !== null) return false
  if (TAG.test(t) || (options.mark ?? DEFAULT_MARK).test(t)) return false
  return !shortMark(t) && !draftingOnly(t) && !isNoteLine(t)
}

const insidePart = (part: FillPartRings, p: Point2) =>
  ringHolds(part.outer, p) && !part.inner.some((ring) => ringHolds(ring, p))

/** Where `other` stands from `name`: along its baseline and along its up direction, page mm. */
function offset(name: TextPhrase, other: TextPhrase) {
  const a = phraseCentre(name)
  const b = phraseCentre(other)
  const d = { x: b.x - a.x, y: b.y - a.y }
  return { along: dot(d, name.dir), up: dot(d, name.up) }
}

/** Whether `other` is a line of the same block as `name`: one line below (or above, `side` 1). */
function stacked(
  name: TextPhrase,
  other: TextPhrase,
  side: -1 | 1,
  gapHeights: number = PDF_FILL_ROOMS.lineGapHeights,
): boolean {
  if (dot(name.dir, other.dir) < 0.98) return false
  const { along, up } = offset(name, other)
  const h = name.height
  const pitch = side * up
  return (
    Math.abs(along) <= PDF_FILL_ROOMS.lineAlignHeights * h &&
    pitch > 0.6 * h &&
    pitch <= gapHeights * h
  )
}

/**
 * The phrases as whole lines: text drawn again over itself once, and words on one baseline joined
 * ("SEMINAR" and "ROOM" set a little wider than a phrase's word space). A number, a size, a
 * partition type or a sheet starts no line, as a grid bubble or a tag beside a name would.
 */
function textLines(phrases: readonly TextPhrase[]): TextPhrase[] {
  const cell = phrases.reduce((max, p) => Math.max(max, p.height * WORD_GAP), 10)
  const grid = new Map<string, TextPhrase[]>()
  const near = (p: Point2) => {
    const found: TextPhrase[] = []
    const cx = Math.floor(p.x / cell)
    const cy = Math.floor(p.y / cell)
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++) found.push(...(grid.get(`${x},${y}`) ?? []))
    return found
  }
  const words: TextPhrase[] = []
  for (const phrase of phrases) {
    const text = cleanText(phrase.text)
    if (!text) continue
    const again = near(phrase.start).some(
      (p) =>
        p.text === text &&
        dot(p.dir, phrase.dir) > 0.98 &&
        Math.hypot(p.start.x - phrase.start.x, p.start.y - phrase.start.y) < 0.25 * phrase.height,
    )
    if (again) continue
    const word = { ...phrase, text }
    const key = `${Math.floor(word.start.x / cell)},${Math.floor(word.start.y / cell)}`
    grid.set(key, [...(grid.get(key) ?? []), word])
    words.push(word)
  }
  const next = new Map<TextPhrase, TextPhrase>()
  const joined = new Set<TextPhrase>()
  for (const word of words) {
    const t = word.text
    if (NUMBER_ONLY.test(t) && !JOINING.test(t)) continue
    if (LENGTH_TEXT.test(t) || PARTITION_TYPE.test(t) || SHEET_ONLY.test(t)) continue
    const h = word.height
    let best: TextPhrase | null = null
    let bestAhead = WORD_GAP * h
    for (const p of near(word.end)) {
      if (p === word || joined.has(p) || dot(p.dir, word.dir) < 0.998) continue
      if (Math.abs(p.height - h) > 0.15 * h || LENGTH_TEXT.test(p.text)) continue
      const d = { x: p.start.x - word.end.x, y: p.start.y - word.end.y }
      const ahead = dot(d, word.dir)
      if (ahead < -0.3 * h || ahead > bestAhead || Math.abs(dot(d, word.up)) > 0.2 * h) continue
      best = p
      bestAhead = ahead
    }
    if (!best) continue
    next.set(word, best)
    joined.add(best)
  }
  const lines: TextPhrase[] = []
  for (const word of words) {
    if (joined.has(word)) continue
    const line = { ...word }
    for (let p = next.get(word); p; p = next.get(p)) {
      line.text += ` ${p.text}`
      line.end = p.end
      line.runs = [...line.runs, ...p.runs]
      line.box = {
        minX: Math.min(line.box.minX, p.box.minX),
        minY: Math.min(line.box.minY, p.box.minY),
        maxX: Math.max(line.box.maxX, p.box.maxX),
        maxY: Math.max(line.box.maxY, p.box.maxY),
      }
    }
    line.text = withoutBeside(line.text)
    lines.push(line)
  }
  return lines
}

/** A name's lines from the top, and its room number when it stands in a tag. */
interface NameBlock {
  lines: TextPhrase[]
  name: string
  number: TextPhrase | null
}

/** The names among `lines`: those in a tag with their number, and the loose ones. */
function nameBlocks(lines: readonly TextPhrase[], options: RoomNameOptions) {
  const numbers = lines.filter((line) => isRoomNumber(line.text))
  const isNumber = new Set(numbers)
  const text = lines.filter((line) => !isNumber.has(line))
  const names = text.filter((line) => isRoomNameText(line.text, options))
  // Lines that name nothing alone join a name beside them.
  const parts = new Set([...names, ...text.filter((line) => NAME_PART.test(line.text))])
  const sameHeight = (a: TextPhrase, b: TextPhrase) =>
    Math.abs(a.height - b.height) <= PDF_FILL_ROOMS.sameHeightShare * a.height
  /** The next line of `line`'s paragraph, centered on it or starting with it. */
  const beside = (line: TextPhrase, side: -1 | 1) => {
    let best: TextPhrase | null = null
    for (const p of text) {
      if (p === line || !sameHeight(line, p) || dot(line.dir, p.dir) < 0.98) continue
      const d = { x: p.start.x - line.start.x, y: p.start.y - line.start.y }
      const up = side * dot(d, line.up)
      if (up <= 0.6 * line.height || up > PDF_FILL_ROOMS.lineGapHeights * line.height) continue
      if (Math.abs(dot(d, line.dir)) > line.height && !stacked(line, p, side)) continue
      if (!best || up < side * offset(line, best).up) best = p
    }
    return best
  }
  /** The whole paragraph `line` stands in, from the top. */
  const paragraph = (line: TextPhrase) => {
    const all = [line]
    for (const side of [1, -1] as const)
      for (let p = beside(line, side); p && !all.includes(p); p = beside(p, side))
        if (side === 1) all.unshift(p)
        else all.push(p)
    return all
  }
  const inNote = new Map<TextPhrase, boolean>()
  const isNote = (line: TextPhrase) => {
    const known = inNote.get(line)
    if (known !== undefined) return known
    const all = paragraph(line)
    const note = all.some((p) => isNoteLine(p.text))
    for (const p of all) inNote.set(p, note)
    return note
  }
  const used = new Set<TextPhrase>()
  const blockFrom = (first: TextPhrase, sides: readonly (-1 | 1)[], max: number) => {
    const block = [first]
    for (const side of sides)
      while (block.length < max) {
        const edge = side === 1 ? block[0] : block[block.length - 1]
        const p = [...parts].find(
          (q) =>
            !block.includes(q) && !used.has(q) && sameHeight(first, q) && stacked(edge, q, side),
        )
        if (!p) break
        if (side === 1) block.unshift(p)
        else block.push(p)
      }
    return block
  }
  const nameOf = (block: readonly TextPhrase[]) => {
    const name = block
      .map((line) => line.text)
      .join(' ')
      .replace(/^[\s/&+–-]+|[\s/&+–-]+$/g, '')
    return /^(?:AND|OF|OR)\s|\s(?:AND|OF|OR|THE)$/i.test(name) ? null : name
  }
  /** The name line next to a number on one side of it, or null. */
  const lineAt = (number: TextPhrase, side: -1 | 1) => {
    // A lone digit is as often a callout or a grid's: only close and centered under its name.
    const weak = (number.text.match(/[0-9]/g) ?? []).length < 2
    let best: TextPhrase | null = null
    for (const name of names) {
      if (used.has(name) || number.height > 1.5 * name.height) continue
      if (number.height < PDF_FILL_ROOMS.numberMinHeightShare * name.height) continue
      const gap = weak ? PDF_FILL_ROOMS.lineGapHeights : PDF_FILL_ROOMS.numberGapHeights
      if (!stacked(name, number, side === 1 ? -1 : 1, gap)) continue
      const at = offset(name, number)
      if (weak && Math.abs(at.along) > 0.75 * name.height) continue
      if (isNote(name) && (weak || !ROOM_WORD.test(name.text))) continue
      if (!best || Math.abs(at.up) < Math.abs(offset(best, number).up)) best = name
    }
    return best
  }
  const tagged: NameBlock[] = []
  // A number under its name first; only then one above a name that has none below.
  const numbered = new Set<TextPhrase>()
  for (const side of [1, -1] as const)
    for (const number of numbers) {
      if (numbered.has(number)) continue
      const first = lineAt(number, side)
      if (!first) continue
      const block = blockFrom(first, [side], TAG_NAME_LINES)
      const name = nameOf(block)
      if (!name) continue
      for (const line of block) used.add(line)
      numbered.add(number)
      tagged.push({ lines: block, name, number })
    }
  const loose: NameBlock[] = []
  for (const line of names) {
    if (used.has(line) || isNote(line)) continue
    const block = blockFrom(line, [-1, 1], PDF_FILL_ROOMS.nameMaxLines)
    for (const p of block) used.add(p)
    const name = nameOf(block)
    if (name) loose.push({ lines: block, name, number: null })
  }
  /** The descriptions of voids ("OPEN TO BELOW"), on one line or stacked. */
  const voids = () => {
    const found: NameBlock[] = []
    for (const line of text) {
      if (!/^\(?OPEN\b/i.test(line.text)) continue
      const all = paragraph(line)
      const name = all.map((p) => p.text).join(' ')
      if (VOID.test(name)) found.push({ lines: all, name, number: null })
    }
    return found
  }
  return { tagged, loose, voids }
}

/** The names read last from a list of phrases: a page's rooms are asked for one by one. */
const readNames = new WeakMap<
  readonly TextPhrase[],
  { bare: unknown; mark: unknown; names: ReturnType<typeof nameBlocks> }
>()

function namesOf(phrases: readonly TextPhrase[], options: RoomNameOptions) {
  const { bare, mark } = options
  const known = readNames.get(phrases)
  if (known && known.bare === bare && known.mark === mark) return known.names
  const names = nameBlocks(textLines(phrases), options)
  readNames.set(phrases, { bare, mark, names })
  return names
}

const middle = (lines: readonly TextPhrase[]): Point2 => {
  const a = phraseCentre(lines[0])
  const b = phraseCentre(lines[lines.length - 1])
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** The line of a tag's name that its number stands beside. */
const besideNumber = ({ lines, number }: NameBlock) =>
  number && offset(lines[0], number).up > 0 ? lines[0] : lines[lines.length - 1]

const middleOfBox = (ring: readonly Point2[]): Point2 => {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of ring) {
    box.minX = Math.min(box.minX, p.x)
    box.minY = Math.min(box.minY, p.y)
    box.maxX = Math.max(box.maxX, p.x)
    box.maxY = Math.max(box.maxY, p.y)
  }
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
}

/** The room name inside `part`, or null when it holds none (see the module's rules). */
export function readRoomName(
  part: FillPartRings,
  source: RoomTextSource,
  options: RoomNameOptions = {},
): RoomNameReading | null {
  for (const label of options.labels ?? []) {
    const text = label.text.replace(/\s+/g, ' ').trim()
    if (text && insidePart(part, label.at))
      return { text, name: text, number: null, at: label.at, source: 'label' }
  }
  const phrases = 'phrases' in source ? source.phrases : textPhrases(source.runs)
  const { tagged, loose, voids } = namesOf(phrases, options)
  const inside = (block: NameBlock) =>
    insidePart(part, middle(block.lines)) ||
    (!!block.number &&
      [besideNumber(block), block.number].some((line) => insidePart(part, phraseCentre(line))))
  const tags = tagged.filter(inside)
  const center = middleOfBox(part.outer)
  const off = (block: NameBlock) => {
    const at = middle(block.lines)
    return Math.hypot(at.x - center.x, at.y - center.y)
  }
  const better = (a: NameBlock, b: NameBlock) => {
    const word = Number(ROOM_WORD.test(b.name)) - Number(ROOM_WORD.test(a.name))
    if (!a.number && word) return word > 0
    const [ha, hb] = [a.lines[0].height, b.lines[0].height]
    if (Math.abs(hb - ha) > ha * 0.001) return hb > ha
    return a.number ? off(b) < off(a) : b.name.length > a.name.length
  }
  const found = tags.length ? tags : loose.filter(inside)
  const blocks = found.length ? found : voids().filter(inside)
  if (!blocks.length) return null
  const { lines, name, number } = blocks.reduce((a, b) => (better(a, b) ? b : a))
  return {
    text: number ? `${name} ${number.text}` : name,
    name,
    number: number?.text ?? null,
    at: middle(lines),
    source: 'text',
  }
}

/** The room name for a part (`readRoomName`'s text), or null. */
export function roomNameIn(
  part: FillPartRings,
  source: RoomTextSource,
  options: RoomNameOptions = {},
): string | null {
  return readRoomName(part, source, options)?.text ?? null
}

/** A room tag: where it stands and what it says ("OFFICE 204"). */
export interface RoomTag extends Point2 {
  text: string
}

/**
 * Where the page's room tags stand, one point per tag: a room number with a name directly above or
 * below it ("OFFICE" over "204"), or a name numbered in itself ("ELEV #1C", "Suite 323"). Stronger
 * evidence of a room than words alone ("WALK-OFF MAT").
 */
export function roomTags(phrases: readonly TextPhrase[], options: RoomNameOptions = {}): RoomTag[] {
  const { tagged, loose } = namesOf(phrases, options)
  const tags: RoomTag[] = tagged.map((block) => ({
    ...phraseCentre(besideNumber(block)),
    text: `${block.name} ${block.number!.text}`,
  }))
  for (const { lines } of loose)
    for (const line of lines)
      if (NUMBERED_NAME.test(line.text)) tags.push({ ...phraseCentre(line), text: line.text })
  return tags
}
