/**
 * Levels read from a drawing (improvement plan IM-6, IL-27/IL-38 `read_levels`): level tags of
 * sections and elevations ("LEVEL 9" over "91' - 0"", "B3 - 8TH STREET" over "-33' - 6"", "ROOF EL.
 * 24'-6"") and reference elevation tables in notes ("LEVEL 9 91' - 0""). Pure: text runs and
 * linework in page millimetres in, levels with their evidence out.
 *
 * - **Tag:** an elevation phrase (a signed length, optionally after `EL.`) with a level name on the
 *   line above it or before it on the same line, the name looking like a level (LEVEL, ROOF, B1,
 *   T.O. SLAB, …) or the elevation written with `EL.`. A name before it on its line is a level
 *   table's row only under a LEVEL or ELEV column header (RY11: a pile schedule's "P6 12'-0"" is no
 *   level); without one, a name with a level word (LEVEL 9) reads as a tag, a bare mark not. A
 *   length in a note's sentence (the text before it reads as a sentence, or a unit or qualifier
 *   follows: "+4' MIN.", `inNoteSentence`) is none, nor is a sentence a name.
 * - **Evidence:** the level line (a long straight line parallel to the text ending near the tag)
 *   and the target symbol (a circle beside the tag).
 * - **Check:** tags drawn with level lines in one elevation must sit at heights that match their
 *   elevations at the scale; a tag off that line is low confidence.
 */
import { dot, type Point2, unionExtents } from '../../geometry/vec2'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { ReadingConfidence } from './dimensions'
import { median } from './drawing-frame'
import { padBox } from './frame'
import { type BareNumberUnit, parseDrawnLength, parseElevationText } from './drawn-lengths'
import { type SegmentIndex, segmentIndex } from './segment-index'
import { inNoteSentence, isNoteSentence, type TextPhrase, textPhrases } from './text-phrases'

/** One level as read, page mm. */
export interface LevelReading {
  name: string
  elevationMm: number
  /** The name and elevation as the page writes them. */
  nameText: string
  elevationText: string
  box: PdfBox
  /** A tag drawn in a section or elevation, or a row of a reference elevation table. */
  source: 'tag' | 'table'
  /** The level line found beside the tag, page mm. */
  line: { a: Point2; b: Point2 } | null
  /** A target symbol (circle) beside the tag. */
  symbol: boolean
  confidence: ReadingConfidence
}

export interface LevelsResult {
  levels: LevelReading[]
  /** One entry per level name, sorted by elevation, for `create_level`. */
  unique: { name: string; elevationMm: number; count: number }[]
  /** Names read with different elevations. */
  conflicts: { name: string; elevationsMm: number[] }[]
}

export interface ReadLevelsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
  box?: PdfBox
  /** Real mm per paper mm, for the height check. */
  ratio?: number | null
  /** What a bare number means (metric elevations: m). */
  bare?: BareNumberUnit
  index?: SegmentIndex
}

/** Words of a level name. */
const LEVEL_WORD =
  /\b(?:LEVEL|LVL|ROOF|GROUND|GRADE|BASEMENT|PODIUM|MEZZ\w*|PARAPET|PENTHOUSE|PLAZA|FLOOR|SLAB|STREET|DECK|T\.?\s?O\.?|TOP|B\.?\s?O\.?|BOTTOM|FFL|SSL|DATUM)\b/i
/** Words and marks of a level name. */
const LEVEL_NAME = new RegExp(`${LEVEL_WORD.source}|^(?:B|L|P|LL|UL|LG|UG)-?\\d{1,3}[A-Z]?\\b`, 'i')

/** Callouts that name a member or a slab by its size, not a level ("14" MILD SLAB", "W16x36"). */
const MEMBER_CALLOUT = /^(?:\d+(?:\s*\d+\/\d+)?\s*["″]|W\d+\s*X|HSS|\(\d+\))/i

/** A name and an elevation on one phrase: "LEVEL 3 EL. 24'-6"", "ROOF +91'-0"". */
const NAME_THEN_ELEVATION = /^(.*?[A-Z].*?)\s+((?:EL(?:EV(?:ATION)?)?\.?:?\s*)?[+-]?\s*\d.*)$/i

/** The levels of the page's area (see the module comment). */
export function readLevels(input: ReadLevelsInput): LevelsResult {
  const phrases = textPhrases(input.runs, input.box ? { box: input.box } : {})
  const bare = input.bare ?? null
  const index =
    input.index ??
    (input.linework
      ? segmentIndex(input.linework, { box: input.box && padBox(input.box, 100) })
      : null)
  const levels: LevelReading[] = []
  for (const phrase of phrases) {
    // One phrase holding both: "LEVEL 3 EL. 24'-6"".
    const both = NAME_THEN_ELEVATION.exec(phrase.text)
    const named = both && !isNoteSentence(both[1]) ? parseElevationText(both[2], bare) : null
    const tagged = named && (LEVEL_NAME.test(both![1]) || named.prefixed)
    const elevation = tagged ? null : parseElevationText(phrase.text, bare)
    if (!tagged && !elevation) continue
    // A length in a note's sentence ("SLAB STEPS DOWN +4' MIN.") is no level.
    if (inNoteSentence(phrase, phrases)) continue
    if (tagged) {
      levels.push(reading(both![1], both![2], named.mm, phrase.box, 'tag'))
      continue
    }
    if (!elevation) continue
    const found = nameFor(phrase, phrases, bare)
    // A spot elevation under a member or slab callout keeps no name.
    const name = found && !MEMBER_CALLOUT.test(found.phrase.text) ? found : null
    if (!name) {
      if (elevation.prefixed) levels.push(reading('', phrase.text, elevation.mm, phrase.box, 'tag'))
      continue
    }
    if (!LEVEL_NAME.test(name.phrase.text) && !elevation.prefixed) continue
    const box = unionExtents(phrase.box, name.phrase.box)
    levels.push(reading(name.phrase.text, phrase.text, elevation.mm, box, name.source))
  }
  if (index)
    for (const level of levels) {
      if (level.source !== 'tag') continue
      const h = Math.max(1, (level.box.maxY - level.box.minY) / 2.5)
      level.line = levelLine(index, level.box, h)
      level.symbol = symbolNear(index.linework, level.box, h)
    }
  for (const level of levels)
    level.confidence =
      level.source === 'table'
        ? 'medium'
        : LEVEL_NAME.test(level.nameText) && (level.line || level.symbol)
          ? 'high'
          : 'medium'
  checkHeights(levels, input.ratio ?? null)
  return { levels, ...summary(levels) }
}

function reading(
  nameText: string,
  elevationText: string,
  elevationMm: number,
  box: PdfBox,
  source: LevelReading['source'],
): LevelReading {
  return {
    name: nameText.replace(/\s+/g, ' ').trim(),
    elevationMm,
    nameText: nameText.trim(),
    elevationText: elevationText.trim(),
    box,
    source,
    line: null,
    symbol: false,
    confidence: 'medium',
  }
}

/**
 * The name of an elevation phrase: the phrase just before it on its own line (a table row), else
 * the phrase on the line above it, overlapping it along the text (a tag). Never a length itself.
 */
function nameFor(
  elevation: TextPhrase,
  phrases: readonly TextPhrase[],
  bare: BareNumberUnit,
): { phrase: TextPhrase; source: LevelReading['source'] } | null {
  const { dir, up, height: h } = elevation
  const e0 = dot(elevation.start, dir)
  const e1 = dot(elevation.end, dir)
  const base = dot(elevation.start, up)
  let above: { phrase: TextPhrase; d: number } | null = null
  let before: { phrase: TextPhrase; d: number } | null = null
  for (const p of phrases) {
    if (p === elevation || dot(p.dir, dir) < 0.99) continue
    if (parseDrawnLength(p.text, bare) !== null || p.text.length > 40 || isNoteSentence(p.text))
      continue
    const p0 = dot(p.start, dir)
    const p1 = dot(p.end, dir)
    const rise = dot(p.start, up) - base
    if (rise > 0.6 * h && rise < 2.6 * h && p0 < e1 + h && p1 > e0 - h) {
      if (!above || rise < above.d) above = { phrase: p, d: rise }
    } else if (Math.abs(rise) < 0.3 * h && p1 <= e0 + 0.2 * h && e0 - p1 < 6 * h) {
      if (!before || e0 - p1 < before.d) before = { phrase: p, d: e0 - p1 }
    }
  }
  // RY11: a row is a level table's only under a LEVEL or ELEV header (a pile or footing schedule's
  // "P6 12'-0"" is none). Without one a row named with a level word ("LEVEL 9 91'-0"" in a note's
  // list) still reads, as a tag (no table's weight); a bare mark does not.
  if (before && tableHeaderAbove(before.phrase, elevation, phrases))
    return { phrase: before.phrase, source: 'table' }
  if (before && LEVEL_WORD.test(before.phrase.text)) return { phrase: before.phrase, source: 'tag' }
  if (above) return { phrase: above.phrase, source: 'tag' }
  return null
}

/** A level table's column header: LEVEL, ELEV., ELEVATION, … with no figure in it. */
const LEVEL_TABLE_HEADER = /\b(?:LEVELS?|LVLS?|ELEV(?:ATION)?S?|EL)\b/i
/** How far above a row its table's header may be, in text heights (a table of 25 levels). */
const HEADER_REACH = 60

/**
 * Whether a LEVEL or ELEV header stands above the row of `name` and `elevation` (RY11): a phrase
 * along the same direction, above the row within `HEADER_REACH` heights, over the name's or the
 * elevation's column, reading as a header.
 */
function tableHeaderAbove(
  name: TextPhrase,
  elevation: TextPhrase,
  phrases: readonly TextPhrase[],
): boolean {
  const { dir, up, height: h } = elevation
  const from = dot(name.start, dir) - h
  const to = dot(elevation.end, dir) + h
  const base = dot(elevation.start, up)
  return phrases.some((p) => {
    if (p === name || p === elevation || dot(p.dir, dir) < 0.99) return false
    if (p.text.length > 40 || /\d/.test(p.text) || !LEVEL_TABLE_HEADER.test(p.text)) return false
    const rise = dot(p.start, up) - base
    return (
      rise > 0.6 * h && rise < HEADER_REACH * h && dot(p.start, dir) < to && dot(p.end, dir) > from
    )
  })
}

/** The longest straight line parallel to x ending within reach of the tag box, page mm. */
function levelLine(index: SegmentIndex, box: PdfBox, h: number): LevelReading['line'] {
  const reach = 10 * h
  const lw = index.linework
  const found = index.query({
    minX: box.minX - reach,
    minY: box.minY - 2 * h,
    maxX: box.maxX + reach,
    maxY: box.maxY + 2 * h,
  })
  let best: { a: Point2; b: Point2; len: number } | null = null
  const seen = new Set<number>()
  for (const i of found) {
    const line = lw.segmentLines[i]
    if (line >= 0 && seen.has(line)) continue
    if (line >= 0) seen.add(line)
    const k = line >= 0 ? lw.lines : lw.coords
    const j = line >= 0 ? line : i
    const a = { x: k[4 * j], y: k[4 * j + 1] }
    const b = { x: k[4 * j + 2], y: k[4 * j + 3] }
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 8 * h || Math.abs(b.y - a.y) > 0.01 * len) continue
    const y = (a.y + b.y) / 2
    if (y < box.minY - 2 * h || y > box.maxY + 2 * h) continue
    const gap = Math.min(
      Math.abs(Math.min(a.x, b.x) - box.maxX),
      Math.abs(Math.max(a.x, b.x) - box.minX),
    )
    if (gap > reach) continue
    if (!best || len > best.len) best = { a, b, len }
  }
  return best ? { a: best.a, b: best.b } : null
}

/** Whether a small circle (a target symbol) lies beside the tag box. */
function symbolNear(linework: PageLinework, box: PdfBox, h: number): boolean {
  return linework.arcs.some(
    (arc) =>
      arc.radiusMm > 0.3 * h &&
      arc.radiusMm < 3 * h &&
      arc.center.x > box.minX - 6 * h &&
      arc.center.x < box.maxX + 6 * h &&
      arc.center.y > box.minY - 3 * h &&
      arc.center.y < box.maxY + 3 * h,
  )
}

/**
 * Tags with level lines, grouped by where their lines run (one elevation view each): each tag's
 * line height against its elevation at the scale (or the scale they agree on); a tag more than 2 %
 * of the group's height range off is low confidence.
 */
function checkHeights(levels: LevelReading[], ratio: number | null): void {
  const lined = levels.filter((l) => l.line)
  const groups: LevelReading[][] = []
  for (const level of lined) {
    const x = level.box.minX
    const group = groups.find((g) => Math.abs(g[0].box.minX - x) < 30)
    if (group) group.push(level)
    else groups.push([level])
  }
  for (const group of groups) {
    if (group.length < 3) continue
    const ys = group.map((l) => (l.line!.a.y + l.line!.b.y) / 2)
    const es = group.map((l) => l.elevationMm)
    let k = ratio
    if (!k) {
      const slopes: number[] = []
      for (let i = 0; i < group.length; i++)
        for (let j = i + 1; j < group.length; j++)
          if (Math.abs(ys[j] - ys[i]) > 1) slopes.push((es[j] - es[i]) / (ys[j] - ys[i]))
      k = median(slopes)
    }
    if (!(k > 0)) continue
    const offset = median(es.map((e, i) => e - ys[i] * k!))
    const range = Math.max(...es) - Math.min(...es)
    group.forEach((level, i) => {
      if (Math.abs(es[i] - (offset + ys[i] * k!)) > Math.max(0.02 * range, 150))
        level.confidence = 'low'
    })
  }
}

/** One entry per name (the most read elevation), sorted by elevation; names read differently. */
function summary(levels: readonly LevelReading[]): Omit<LevelsResult, 'levels'> {
  const byName = new Map<string, LevelReading[]>()
  for (const level of levels) {
    if (!level.name || level.confidence === 'low') continue
    const key = level.name.toUpperCase()
    byName.set(key, [...(byName.get(key) ?? []), level])
  }
  const unique: LevelsResult['unique'] = []
  const conflicts: LevelsResult['conflicts'] = []
  for (const readings of byName.values()) {
    const elevations = [...new Set(readings.map((l) => Math.round(l.elevationMm)))]
    if (elevations.length > 1)
      conflicts.push({ name: readings[0].name, elevationsMm: elevations.sort((a, b) => a - b) })
    const counts = new Map<number, number>()
    for (const l of readings)
      counts.set(Math.round(l.elevationMm), (counts.get(Math.round(l.elevationMm)) ?? 0) + 1)
    const [elevationMm, count] = [...counts].sort((a, b) => b[1] - a[1])[0]
    unique.push({ name: readings[0].name, elevationMm, count })
  }
  unique.sort((a, b) => a.elevationMm - b.elevationMm)
  return { unique, conflicts }
}
