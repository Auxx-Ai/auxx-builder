/**
 * Region callouts on structural plans (`DI-13` design (a)): "14" CONC SLAB", "16" MILD" / "SLAB",
 * "8'-0" THK MAT", "3" CONC ON 3" STL DECK", each with its role, its thickness, the leader from the
 * text to its dot, and the double-headed arrows crossing at the dot with where each head lands.
 * Pure: text runs and linework in page millimetres in.
 *
 * - **Phrases:** one line, or two when the first starts with a thickness and the second carries the
 *   noun ("14" MILD" / "SLAB"). A continuation that makes it no region ("3/4" SLAB" /
 *   "DEPRESSION, TYP") makes the callout `ignore`.
 * - **Roles** (`calloutRole`): `slab` (MILD, CONC, PT, NW/LW … SLAB), `mat` ([THK] MAT), `infill`
 *   (CONC ON … DECK, INFILL), `ignore` (WALL, CURB, BEAM, a depression or step). Thickness by
 *   `parseDrawnLength`; leading, or elsewhere only right before SLAB or MAT ("250 THK SLAB") or
 *   ending the phrase right after them ("SLAB 10" THK"; RY10).
 * - **Type tags** (RY9): a phrase that is a slab schedule's key (`typeTags`: ST1, MAT 1, SOG 2) is a
 *   callout of that row's thickness at certainty `TYPE_TAG_CERTAINTY` (medium), naming the row; a
 *   phrase shaped as a slab type tag (`SLAB_TYPE_TAG`) with no key is one of no thickness, for the
 *   project's schedules to give (`typeTag`).
 * - **Left out:** text in the title block and in the page's tables (`excludeBoxes`, RY10: a wall
 *   schedule's "12" SLAB DOWELS" is no callout).
 * - **Leader:** a straight piece with an end on the text's box, followed through up to three
 *   pieces end to end, as `readSpotElevations` follows a spot's; it ends at a dot (a small circle
 *   or fill) or on a line.
 * - **Arrows:** the straight lines through the dot (within `REGION_SEARCH.onDotMm`) and, at each
 *   of their ends, a head: a closed triangle past the shaft's end (its tip lands), or two short
 *   strokes back from the end (the end lands).
 */
import { distance, type Point2, projectPointOnSegment, unionExtents } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import { parseDrawnLength } from './drawn-lengths'
import { type DrawingLine, padBox } from './frame'
import { foldMark } from './schedule'
import { dotsOf } from './spot-elevations'
import { type TextPhrase, textPhrases } from './text-phrases'

/** Tuning, paper mm unless said otherwise. */
export const REGION_SEARCH = Object.freeze({
  /** A leader's end lies this close to the text's box. */
  touchMm: 1.5,
  /** Leader pieces join within this. */
  joinMm: 0.35,
  /** A line passes through the dot within this. */
  onDotMm: 1,
  /** Arrow shafts are at least this long. */
  minArrowMm: 3,
  /** An arrowhead's pieces are this long. */
  minHeadMm: 0.7,
  maxHeadMm: 6,
  /** A head's piece starts this close to the shaft's end. */
  headTouchMm: 0.8,
  /** A type tag's certainty (RY9): medium at most, the thickness is the schedule's. */
  typeTagCertainty: 0.75,
  /** Thicknesses read as a region's: 2" to 20'. */
  minThicknessMm: 50,
  maxThicknessMm: 6100,
  /** A leader's dot lies at least this far from its text (not a neighbouring spot's dot). */
  minDotFromTextMm: 5,
  /** At most this many words in a callout (longer text is a note). */
  maxWords: 9,
  /** A line under the text starts a leader when at most this many times the text's width. */
  underlineShare: 2.5,
})

export type CalloutRole = 'slab' | 'mat' | 'infill' | 'ignore'

/** What a callout's text says: its role, thickness and how sure the reading of the words is. */
export interface CalloutReading {
  role: CalloutRole
  thicknessMm: number | null
  /** 0 to 1: a full phrase ("14" CONC SLAB") 1, a bare noun ("14" SLAB", "3'-6" MAT") less. */
  certainty: number
}

/** A leading thickness: digits, feet and inch marks, dashes and fractions, then a space. */
const LEADING_LENGTH =
  /^((?:\d+\s*'\s*-?\s*)?\d+(?:\s+\d+\/\d+|\/\d+)?\s*(?:"|''|”)|\d+\s*'(?:\s*-\s*\d+(?:\s+\d+\/\d+)?\s*")?|\d+(?:\.\d+)?\s*MM)\s+(.*)$/i

const SLAB_WORDS = String.raw`(?:MILD|CONC(?:RETE)?\.?|PT|P\.T\.|NW|LW|N\.W\.|L\.W\.|NWC|LWC|STRUCT(?:URAL)?|NORMAL\s+WEIGHT|LIGHT\s*WEIGHT|REINF(?:ORCED)?\.?)`
const SLAB = new RegExp(String.raw`^(?:(${SLAB_WORDS})\s+){0,3}(?:CONC\.?\s+)?SLAB\b`, 'i')
const MAT = /^(THK\.?\s+|THICK\s+)?(?:CONC\.?\s+)?MAT\b/i
const INFILL = /\bCONC(?:RETE)?\.?\b.*\bON\b.*\bDECK\b|\bINFILL\b/i
/** Words that make a callout something else than a region of slab. */
const IGNORE =
  /\b(?:WALLS?|CURBS?|BEAMS?|FOOTINGS?|FTGS?|PADS?|COL(?:UMN)?S?|PIERS?|DEPRESSIONS?|RECESS(?:ED)?|DROP|STEP|PIT|TOPPING|SLOPE|EDGE|PLINTH|STAIRS?|RAMP)\b/i

/** A thickness written after the noun or with THK / T= ("SLAB 10" THK", "250 THK SLAB", "T=300"). */
const INNER_LENGTH =
  /(?:^|\s)(?:T\s*=\s*)?((?:\d+\s*'\s*-?\s*)?\d+(?:\s+\d+\/\d+|\/\d+)?\s*(?:"|''|”)|\d+\s*'(?:\s*-\s*\d+(?:\s+\d+\/\d+)?\s*")?|\d+(?:\.\d+)?\s*MM)(?:\s*(?:THK|THICK)\.?)?(?=\s|$)/i
const ELEVATION_WORDS = /\b(?:EL|ELEV|T\.?O\.?S?|TOP|BOTTOM|B\.?O\.?S?|SSL|FFL)\.?(?=\s|$)/i
/** A bare number with THK or after T= is millimetres ("250 THK SLAB", "SLAB T=250"). */
const BARE_THK = /(?:^|\s)(?:T\s*=\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:THK|THICK)\.?)(?=\s|$)/i

/**
 * The thickness `t` writes and the words without it: leading ("14" MILD SLAB", certainty 1), or
 * anywhere else (R8: "SLAB 10" THK", "PT SLAB 9"", "250 THK SLAB", "T=300", certainty 0.85).
 */
function thicknessOf(
  t: string,
): { text: string; rest: string; leading: boolean; before: string; after: string } | null {
  const lead = LEADING_LENGTH.exec(t)
  if (lead)
    return { text: lead[1], rest: lead[2].trim(), leading: true, before: '', after: lead[2] }
  const inner = INNER_LENGTH.exec(t)
  const bare = inner ? null : BARE_THK.exec(t)
  const found = inner ?? bare
  if (!found) return null
  const before = t.slice(0, found.index).trim()
  const after = t.slice(found.index + found[0].length).trim()
  return {
    text: inner ? inner[1] : `${bare![1] ?? bare![2]} MM`,
    rest: `${before} ${after}`.replace(/\s+/g, ' ').trim(),
    leading: false,
    before,
    after,
  }
}

/** The noun right after a thickness ("250 THK SLAB", "12" CONC MAT"). */
const NOUN_AFTER = /^(?:(?:THK|THICK)\.?\s+)?(?:CONC(?:RETE)?\.?\s+)?(?:SLAB|MAT)\b/
/** The noun right before a thickness that ends the phrase ("SLAB 10" THK", "PT SLAB 9""). */
const NOUN_BEFORE = /\b(?:SLAB|MAT)$/
/** Only a thickness word after the thickness. */
const THK_ONLY = /^(?:(?:THK|THICK)\.?)?$/

/** The words of a slab callout before SLAB, without its thickness ("14" MILD SLAB" → "MILD"). */
export function slabModifier(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim().toUpperCase()
  const rest = thicknessOf(t)?.rest ?? t
  return rest
    .replace(/^(?:THK|THICK)\.?\s+/, '')
    .replace(/\bSLAB\b.*$/, '')
    .trim()
}

/** The role and thickness `text` writes (one callout's words), or null when it is no callout. */
export function calloutRole(text: string): CalloutReading | null {
  const t = text.replace(/\s+/g, ' ').trim().toUpperCase()
  if (!t || t.split(' ').length > REGION_SEARCH.maxWords) return null
  const found = thicknessOf(t)
  if (!found) return null
  const thickness = parseDrawnLength(
    found.text
      .replace(/''/g, '"')
      .replace(/”/g, '"')
      .replace(/\s*MM$/i, 'mm'),
  )
  if (
    thickness === null ||
    thickness < REGION_SEARCH.minThicknessMm ||
    thickness > REGION_SEARCH.maxThicknessMm
  )
    return null
  // Elsewhere than first, the words must start with the noun or its modifiers, and a length
  // after an elevation word is the elevation ("SLAB EL 12'-0"").
  if (!found.leading && ELEVATION_WORDS.test(found.rest)) return null
  // RY10: elsewhere than first, the thickness sits right at the noun: SLAB or MAT right after it,
  // or right before it at the phrase's end (not "SLAB DOWELS #4 @ 12"" of a wall schedule).
  if (
    !found.leading &&
    !NOUN_AFTER.test(found.after) &&
    !(THK_ONLY.test(found.after) && NOUN_BEFORE.test(found.before))
  )
    return null
  const rest = found.leading ? found.rest : found.rest.replace(/^(?:THK|THICK)\.?\s+/, '')
  const sure = found.leading ? 1 : 0.85
  const thicknessMm = Math.round(thickness * 10) / 10
  if (INFILL.test(rest)) return { role: 'infill', thicknessMm, certainty: sure }
  const slab = SLAB.exec(rest)
  if (slab) {
    if (IGNORE.test(rest.slice(slab[0].length)))
      return { role: 'ignore', thicknessMm, certainty: 1 }
    return { role: 'slab', thicknessMm, certainty: sure * (slab[1] ? 1 : 0.85) }
  }
  const mat = MAT.exec(rest)
  if (mat) {
    if (IGNORE.test(rest.slice(mat[0].length))) return { role: 'ignore', thicknessMm, certainty: 1 }
    return { role: 'mat', thicknessMm, certainty: sure * (mat[1] ? 1 : 0.85) }
  }
  if (IGNORE.test(rest)) return { role: 'ignore', thicknessMm, certainty: 1 }
  return null
}

/** A slab schedule row a type tag names (RY9): its key, thickness and where it is. */
export interface SlabTypeTag {
  /** The key as the schedule writes it ("ST1", "MAT 1"). */
  tag: string
  thicknessMm: number
  /** The schedule's title and the row's index in its table (as read_table lists it). */
  title: string | null
  row: number
  /** The schedule's page, when known (set where the tag is resolved). */
  pageId?: string
  sheet?: string | null
}

/** A phrase shaped as a slab type tag: ST1, SOG 2, MAT-1, SL3A (RY9). */
export const SLAB_TYPE_TAG = /^(?:ST|SOG|MAT|SL|SLAB)[\s-]?\d{1,2}[A-Z]?$/i

/** The role a type tag names: MAT … a mat, else a slab. */
export const typeTagRole = (tag: string): 'slab' | 'mat' =>
  /^MAT/i.test(tag.trim()) ? 'mat' : 'slab'

/**
 * What a phrase reads as a type tag (RY9): a key of `typeTags` gives its row's thickness at
 * `REGION_SEARCH.typeTagCertainty`; a phrase shaped as one (`SLAB_TYPE_TAG`) with no key is a
 * callout of no thickness yet; else null.
 */
export function typeTagReading(
  text: string,
  typeTags?: ReadonlyMap<string, SlabTypeTag>,
): (CalloutReading & { typeTag: { tag: string; schedule?: SlabTypeTag } }) | null {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t || t.length > 12) return null
  const known = typeTags?.get(foldMark(t))
  if (known)
    return {
      role: typeTagRole(t),
      thicknessMm: known.thicknessMm,
      certainty: REGION_SEARCH.typeTagCertainty,
      typeTag: { tag: t, schedule: known },
    }
  if (!SLAB_TYPE_TAG.test(t)) return null
  return {
    role: typeTagRole(t),
    thicknessMm: null,
    certainty: REGION_SEARCH.typeTagCertainty,
    typeTag: { tag: t },
  }
}

/** A callout's arrowhead: where it lands and how it is drawn. */
export interface CalloutArrowHead {
  /** The point that lands on the region's boundary: a triangle's tip, else the shaft's end. */
  at: Point2
  /** The shaft's end the head is on. */
  base: Point2
  style: 'triangle' | 'open' | 'tick' | 'dot'
}

/** A straight line through the callout's dot. */
export interface CalloutArrow {
  a: Point2
  b: Point2
  /** The heads at `a` and `b`, null where none is drawn. */
  heads: [CalloutArrowHead | null, CalloutArrowHead | null]
}

/** A straight line of the drawing with the segments it is drawn with (dashes joined). */
export interface Stroke extends DrawingLine {
  segments: number[]
}

/** The straight strokes of a page: joined lines and lone segments, no hatch, no curves. */
export function strokesOf(linework: PageLinework | null): Stroke[] {
  if (!linework || linework.tooDense) return []
  const out: Stroke[] = []
  const byLine = new Map<number, Stroke>()
  const c = linework.coords
  const l = linework.lines
  for (let s = 0; s < linework.segmentCount; s++) {
    if (linework.segmentFlags[s] & (LINEWORK_CURVE | LINEWORK_HATCH)) continue
    if (linework.segmentArcs[s] >= 0) continue
    const line = linework.segmentLines[s]
    if (line >= 0) {
      const known = byLine.get(line)
      if (known) known.segments.push(s)
      else {
        const stroke = {
          a: { x: l[4 * line], y: l[4 * line + 1] },
          b: { x: l[4 * line + 2], y: l[4 * line + 3] },
          segments: [s],
        }
        byLine.set(line, stroke)
        out.push(stroke)
      }
      continue
    }
    out.push({
      a: { x: c[4 * s], y: c[4 * s + 1] },
      b: { x: c[4 * s + 2], y: c[4 * s + 3] },
      segments: [s],
    })
  }
  return out
}

export interface RegionCallout {
  text: string
  role: CalloutRole
  thicknessMm: number | null
  certainty: number
  boxMm: PdfBox
  /** The leader from the text to its end, empty without one. */
  leader: Point2[]
  /** Where the leader ends: a dot, or the leader's end when no dot is drawn; null without one. */
  dot: Point2 | null
  /** A dot is drawn at the leader's end. */
  dotDrawn: boolean
  /**
   * No leader: the text labels the face it sits in, and `dot` is the text's centre (R8; medium
   * confidence at most).
   */
  inFace?: true
  arrows: CalloutArrow[]
  /** The segments of its leader and arrow shafts (not region edges). */
  segments: number[]
  /**
   * RY9: a slab type tag (ST1, MAT 1): its text, and the schedule row giving its thickness (absent:
   * none on the page; the project's schedules may give it, `thicknessMm` null until then).
   */
  typeTag?: { tag: string; schedule?: SlabTypeTag }
}

export interface RegionCalloutsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
  /** Text inside this box only (a view), page mm. */
  box?: PdfBox
  /** Text in this box is left out (the title block). */
  exclude?: PdfBox | null
  /** RY10: text whose centre lies in one of these is left out too (the page's tables). */
  excludeBoxes?: readonly PdfBox[]
  /** RY9: the slab schedules' keys (folded, `foldMark`) with their rows' thicknesses. */
  typeTags?: ReadonlyMap<string, SlabTypeTag>
  /** The page's strokes (`strokesOf`), when read already. */
  strokes?: readonly Stroke[]
  /**
   * Label frames around text (`./edge-classes.ts`): a callout framed by one starts its leader from
   * the frame, never along it.
   */
  frames?: readonly PdfBox[]
  /** Strokes a leader or an arrow never takes (frames, hatch, strokes of the structure weight). */
  skipStroke?: (stroke: Stroke) => boolean
}

const distanceToBox = (p: Point2, box: PdfBox) =>
  Math.hypot(
    Math.max(box.minX - p.x, 0, p.x - box.maxX),
    Math.max(box.minY - p.y, 0, p.y - box.maxY),
  )
const overlaps = (a: PdfBox, b: PdfBox) =>
  a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY

/** The distance from `p` to the segment a→b, and where along it (0 to 1). */
export function toSegment(p: Point2, a: Point2, b: Point2): { d: number; t: number } {
  const { distance: d, t } = projectPointOnSegment(p, a, b)
  return { d, t }
}

/** A grid over lines by their boxes, for the local questions here. */
export class LineGrid {
  /** Cells by number (`cellKey`); lines over more than `LONG_CELLS` cells in `long` instead. */
  private readonly cells = new Map<number, number[]>()
  private readonly long: number[] = []
  /** Each line's box: minX, minY, maxX, maxY. */
  private readonly boxes: Float64Array
  private readonly stamp: Uint32Array
  private mark = 0
  constructor(
    readonly lines: readonly DrawingLine[],
    private readonly cell = 8,
  ) {
    const boxes = new Float64Array(4 * lines.length)
    this.boxes = boxes
    this.stamp = new Uint32Array(lines.length)
    for (let i = 0; i < lines.length; i++) {
      const { a, b } = lines[i]
      boxes[4 * i] = Math.min(a.x, b.x)
      boxes[4 * i + 1] = Math.min(a.y, b.y)
      boxes[4 * i + 2] = Math.max(a.x, b.x)
      boxes[4 * i + 3] = Math.max(a.y, b.y)
      const c0 = Math.floor(boxes[4 * i] / cell)
      const c1 = Math.floor(boxes[4 * i + 2] / cell)
      const r0 = Math.floor(boxes[4 * i + 1] / cell)
      const r1 = Math.floor(boxes[4 * i + 3] / cell)
      // A very long line is listed apart, not in its cells (queries near its middle use `near`,
      // which walks the long ones too).
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > LONG_CELLS) {
        this.long.push(i)
        continue
      }
      for (let c = c0; c <= c1; c++)
        for (let r = r0; r <= r1; r++) {
          const k = cellKey(c, r)
          const list = this.cells.get(k)
          if (list) list.push(i)
          else this.cells.set(k, [i])
        }
    }
  }
  /**
   * Lines whose box meets `box`, each once: by cell (columns, then rows), then the long lines. A
   * box over more than `LONG_CELLS` cells sees the long lines only.
   */
  query(box: PdfBox): number[] {
    const stamp = this.stamp
    const boxes = this.boxes
    const mark = ++this.mark
    const out: number[] = []
    const take = (i: number) => {
      if (stamp[i] === mark) return
      stamp[i] = mark
      if (
        boxes[4 * i] <= box.maxX &&
        box.minX <= boxes[4 * i + 2] &&
        boxes[4 * i + 1] <= box.maxY &&
        box.minY <= boxes[4 * i + 3]
      )
        out.push(i)
    }
    const c0 = Math.floor(box.minX / this.cell)
    const c1 = Math.floor(box.maxX / this.cell)
    const r0 = Math.floor(box.minY / this.cell)
    const r1 = Math.floor(box.maxY / this.cell)
    if ((c1 - c0 + 1) * (r1 - r0 + 1) <= LONG_CELLS)
      for (let c = c0; c <= c1; c++)
        for (let r = r0; r <= r1; r++) {
          const list = this.cells.get(cellKey(c, r))
          if (list) for (const i of list) take(i)
        }
    for (const i of this.long) take(i)
    return out
  }
}

const LONG_CELLS = 4096
/** One number per cell, for columns and rows within ±2^20 (8 km at 8 mm cells). */
const cellKey = (c: number, r: number) => (c + 1048576) * 2097152 + (r + 1048576)

export const lineBox = (line: DrawingLine): PdfBox => ({
  minX: Math.min(line.a.x, line.b.x),
  minY: Math.min(line.a.y, line.b.y),
  maxX: Math.max(line.a.x, line.b.x),
  maxY: Math.max(line.a.y, line.b.y),
})

/** A callout's phrase with the line under it it continues into, when that makes a callout. */
interface CalloutPhrase {
  text: string
  box: PdfBox
  height: number
  reading: CalloutReading
  typeTag?: { tag: string; schedule?: SlabTypeTag }
}

/**
 * The phrases that read as callouts, two lines joined where the first alone is not one; a phrase
 * that is none, a slab type tag (`typeTagReading`, RY9).
 */
function calloutPhrases(
  phrases: readonly TextPhrase[],
  typeTags?: ReadonlyMap<string, SlabTypeTag>,
): CalloutPhrase[] {
  const out: CalloutPhrase[] = []
  const used = new Set<number>()
  // The line right under a phrase: same direction and size, starting near its start.
  const below = (i: number): number => {
    const p = phrases[i]
    let best = -1
    let bestGap = Infinity
    phrases.forEach((q, k) => {
      if (k === i) return
      if (Math.abs(q.angleDeg - p.angleDeg) > 3 || Math.abs(q.height - p.height) > 0.25 * p.height)
        return
      const dx = q.start.x - p.start.x
      const dy = q.start.y - p.start.y
      const down = -(dx * p.up.x + dy * p.up.y)
      const along = dx * p.dir.x + dy * p.dir.y
      if (down < 0.8 * p.height || down > 2.2 * p.height) return
      // Left-aligned, or the second line within the first's span.
      const width = Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y)
      if (along < -1.5 * p.height || along > width) return
      if (down < bestGap) {
        bestGap = down
        best = k
      }
    })
    return best
  }
  phrases.forEach((phrase, i) => {
    if (used.has(i)) return
    const text = phrase.text.trim()
    const alone = calloutRole(text)
    const next = below(i)
    const nextText = next >= 0 ? phrases[next].text.trim() : ''
    const joined = next >= 0 ? calloutRole(`${text} ${nextText}`) : null
    if (alone) {
      // A continuation that makes it something else ("3/4" SLAB" / "DEPRESSION, TYP").
      if (joined && joined.role === 'ignore' && alone.role !== 'ignore') {
        used.add(next)
        out.push({
          text: `${text} ${nextText}`,
          box: unionExtents(phrase.box, phrases[next].box),
          height: phrase.height,
          reading: joined,
        })
      } else if (
        joined &&
        alone.role === 'mat' &&
        joined.role === 'mat' &&
        /^(AT|@)\b/i.test(nextText)
      ) {
        // "3'-6" THK MAT AT" / "PERIMETER".
        used.add(next)
        out.push({
          text: `${text} ${nextText}`,
          box: unionExtents(phrase.box, phrases[next].box),
          height: phrase.height,
          reading: joined,
        })
      } else out.push({ text, box: phrase.box, height: phrase.height, reading: alone })
      return
    }
    if (joined) {
      used.add(next)
      out.push({
        text: `${text} ${nextText}`,
        box: unionExtents(phrase.box, phrases[next].box),
        height: phrase.height,
        reading: joined,
      })
      return
    }
    const tag = typeTagReading(text, typeTags)
    if (tag) {
      const { typeTag, ...reading } = tag
      out.push({ text, box: phrase.box, height: phrase.height, reading, typeTag })
    }
  })
  return out
}

/** The head at end `end` of a shaft running from `from` to `end` (see the file comment). */
export function arrowHeadAt(
  end: Point2,
  from: Point2,
  grid: LineGrid,
  shaft: number,
  /**
   * Also tick heads (a short stroke across the end at 30° to 60°) and dot heads (a dot on the
   * end), for a callout's own arrows only (R8); every arrow shaft taken out of the edges stays
   * with triangles and open heads.
   */
  more?: { dots: readonly { at: Point2; size: number }[] },
): CalloutArrowHead | null {
  const s = REGION_SEARCH
  const l = distance(end, from)
  if (l < 1e-9) return null
  const u = { x: (end.x - from.x) / l, y: (end.y - from.y) / l }
  let tip: Point2 | null = null
  let tipLength = 0
  let open = 0
  let tick = false
  for (const k of grid.query(
    padBox({ minX: end.x, minY: end.y, maxX: end.x, maxY: end.y }, s.maxHeadMm),
  )) {
    if (k === shaft) continue
    const line = grid.lines[k]
    const size = distance(line.a, line.b)
    if (size < s.minHeadMm || size > s.maxHeadMm) continue
    if (more) {
      // A tick: a short stroke whose middle is on the end, slanted across the shaft.
      const mid = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }
      const cos = Math.abs(((line.b.x - line.a.x) * u.x + (line.b.y - line.a.y) * u.y) / size)
      if (
        distance(mid, end) <= s.headTouchMm &&
        cos > Math.cos(Math.PI / 3) &&
        cos < Math.cos(Math.PI / 6)
      )
        tick = true
    }
    for (const [near, far] of [
      [line.a, line.b],
      [line.b, line.a],
    ] as const) {
      if (distance(near, end) > s.headTouchMm) continue
      const v = { x: far.x - end.x, y: far.y - end.y }
      const vl = Math.hypot(v.x, v.y)
      if (vl < s.minHeadMm * 0.8) continue
      const cos = (v.x * u.x + v.y * u.y) / vl
      // Past the end, along the shaft: a triangle's side to its tip.
      if (cos > Math.cos((35 * Math.PI) / 180)) {
        if (vl > tipLength) {
          tipLength = vl
          tip = far
        }
      }
      // Back from the end, off the shaft: an open head's stroke.
      else if (
        distance(near, end) <= 0.35 &&
        -cos > Math.cos((50 * Math.PI) / 180) &&
        -cos < Math.cos((6 * Math.PI) / 180)
      )
        open++
    }
  }
  if (tip) {
    // The tip on the shaft's line (the two sides meet there).
    const t = (tip.x - end.x) * u.x + (tip.y - end.y) * u.y
    return { at: { x: end.x + u.x * t, y: end.y + u.y * t }, base: end, style: 'triangle' }
  }
  if (open >= 1) return { at: end, base: end, style: 'open' }
  if (tick) return { at: end, base: end, style: 'tick' }
  if (more?.dots.some((dot) => distance(dot.at, end) <= dot.size + 0.3))
    return { at: end, base: end, style: 'dot' }
  return null
}

/** The region callouts of a page (see the file comment). */
export function readRegionCallouts(input: RegionCalloutsInput): RegionCallout[] {
  const all = input.strokes ?? strokesOf(input.linework)
  const skip = input.skipStroke
  const lines = skip ? all.filter((stroke) => !skip(stroke)) : all
  const grid = new LineGrid(lines)
  const dots = input.linework ? dotsOf(input.linework) : []
  const dotNear = (p: Point2): Point2 | null => {
    let best: { at: Point2; d: number } | null = null
    for (const dot of dots) {
      const d = distance(dot.at, p)
      if (d <= dot.size + REGION_SEARCH.touchMm * 0.6 && (!best || d < best.d))
        best = { at: dot.at, d }
    }
    return best?.at ?? null
  }
  /** A dot on the piece from `a` to `b` (a leader running on as an arrow past its dot). */
  const dotOn = (a: Point2, b: Point2, box: PdfBox): Point2 | null => {
    let best: { at: Point2; t: number } | null = null
    for (const dot of dots) {
      if (distanceToBox(dot.at, box) < REGION_SEARCH.minDotFromTextMm) continue
      const { d, t } = toSegment(dot.at, a, b)
      if (d <= Math.max(dot.size, 0.3) + 0.2 && (!best || t < best.t)) best = { at: dot.at, t }
    }
    return best?.at ?? null
  }
  const inExcluded = (box: PdfBox) => {
    const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    return !!input.excludeBoxes?.some(
      (area) => c.x >= area.minX && c.x <= area.maxX && c.y >= area.minY && c.y <= area.maxY,
    )
  }
  const phrases = textPhrases(input.runs, input.box ? { box: input.box } : {}).filter(
    (phrase) => (!input.exclude || !overlaps(phrase.box, input.exclude)) && !inExcluded(phrase.box),
  )
  const out: RegionCallout[] = []
  for (const phrase of calloutPhrases(phrases, input.typeTags)) {
    // A framed callout's leader starts on its frame.
    const frame = input.frames?.find(
      (f) =>
        f.minX <= phrase.box.minX + 0.05 &&
        f.minY <= phrase.box.minY + 0.05 &&
        f.maxX >= phrase.box.maxX - 0.05 &&
        f.maxY >= phrase.box.maxY - 0.05,
    )
    const box = frame ?? phrase.box
    // A leader starts a little off the text (half a letter's height or so).
    const touch = Math.max(REGION_SEARCH.touchMm, 0.65 * phrase.height)
    // Leaders: pieces with an end on the text's box, followed end to end.
    let best: { points: Point2[]; dot: Point2 | null; used: Set<number> } | null = null
    // Where a leader may start: a piece with an end on the text's box, or a line running along
    // under it (the text underlined, the leader going on from either end).
    const starts: { i: number; start: Point2; end: Point2 }[] = []
    for (const i of grid.query(padBox(box, touch))) {
      const line = lines[i]
      if (distance(line.a, line.b) < 1.5) continue
      const da = distanceToBox(line.a, box)
      const db = distanceToBox(line.b, box)
      const [start, end] = da <= db ? [line.a, line.b] : [line.b, line.a]
      if (Math.min(da, db) <= touch) {
        if (distanceToBox(end, box) > touch) starts.push({ i, start, end })
        continue
      }
      let near = Infinity
      for (let k = 0; k <= 20; k++)
        near = Math.min(
          near,
          distanceToBox(
            {
              x: line.a.x + ((line.b.x - line.a.x) * k) / 20,
              y: line.a.y + ((line.b.y - line.a.y) * k) / 20,
            },
            box,
          ),
        )
      // An underline is about as long as the text; a longer line under it is an edge of the
      // drawing (a slab edge the text sits on), not a leader.
      const width = Math.max(box.maxX - box.minX, box.maxY - box.minY)
      if (
        near <= touch &&
        distance(line.a, line.b) <= REGION_SEARCH.underlineShare * width + touch
      ) {
        starts.push({ i, start: line.a, end: line.b })
        starts.push({ i, start: line.b, end: line.a })
      }
    }
    for (const { i, start, end } of starts) {
      const points = [start, end]
      const used = new Set([i])
      let onPiece = dotOn(start, end, box)
      if (onPiece) points[1] = onPiece
      for (let hop = 0; hop < 2 && !onPiece; hop++) {
        const tip = points[points.length - 1]
        if (dotNear(tip)) break
        const next = grid
          .query(
            padBox({ minX: tip.x, minY: tip.y, maxX: tip.x, maxY: tip.y }, REGION_SEARCH.joinMm),
          )
          .filter((k) => !used.has(k) && distance(lines[k].a, lines[k].b) >= 0.5)
          .map((k) => {
            const piece = lines[k]
            const nearA = distance(piece.a, tip) <= REGION_SEARCH.joinMm
            const nearB = distance(piece.b, tip) <= REGION_SEARCH.joinMm
            return nearA || nearB ? { k, other: nearA ? piece.b : piece.a } : null
          })
          .find((item) => item !== null && distanceToBox(item.other, box) > touch)
        if (!next) break
        used.add(next.k)
        onPiece = dotOn(tip, next.other, box)
        points.push(onPiece ?? next.other)
      }
      const at = points[points.length - 1]
      const near = dotNear(at)
      const dot = near && distanceToBox(near, box) >= REGION_SEARCH.minDotFromTextMm ? near : null
      const candidate = { points, dot, used }
      // A leader ending at a dot wins; then the longer one.
      if (
        !best ||
        (candidate.dot && !best.dot) ||
        (!!candidate.dot === !!best.dot && pathLength(points) > pathLength(best.points))
      )
        best = candidate
    }
    const dot = best ? (best.dot ?? best.points[best.points.length - 1]) : null
    const arrows: CalloutArrow[] = []
    const segments = [...(best?.used ?? [])].flatMap((k) => lines[k].segments)
    // A mat's dot sits on a junction of zone lines, which end at other junctions' dots: no dot
    // heads for mats.
    const more = { dots: phrase.reading.role === 'mat' ? [] : dots }
    if (dot) {
      for (const k of grid.query(
        padBox({ minX: dot.x, minY: dot.y, maxX: dot.x, maxY: dot.y }, REGION_SEARCH.onDotMm),
      )) {
        // A leader piece counts only when it runs on past the dot as an arrow (a head beyond).
        const line = lines[k]
        if (distance(line.a, line.b) < REGION_SEARCH.minArrowMm) continue
        if (toSegment(dot, line.a, line.b).d > REGION_SEARCH.onDotMm) continue
        const heads: CalloutArrow['heads'] = [
          distance(dot, line.a) > REGION_SEARCH.minArrowMm
            ? arrowHeadAt(line.a, line.b, grid, k, more)
            : null,
          distance(dot, line.b) > REGION_SEARCH.minArrowMm
            ? arrowHeadAt(line.b, line.a, grid, k, more)
            : null,
        ]
        if (!heads[0] && !heads[1]) continue
        // Ticks and dots alone make an arrow only at both ends (a line through the dot ending at
        // another line's tick or dot is no arrow).
        const drawn = heads.filter(
          (head) => head && (head.style === 'triangle' || head.style === 'open'),
        )
        if (!drawn.length && !(heads[0] && heads[1])) continue
        arrows.push({ a: line.a, b: line.b, heads })
        if (!best?.used.has(k)) segments.push(...line.segments)
      }
    }
    out.push({
      text: phrase.text,
      role: phrase.reading.role,
      thicknessMm: phrase.reading.thicknessMm,
      certainty: phrase.reading.certainty,
      boxMm: phrase.box,
      leader: best?.points ?? [],
      // No leader: the face the text sits in (R8).
      dot: dot ?? {
        x: (phrase.box.minX + phrase.box.maxX) / 2,
        y: (phrase.box.minY + phrase.box.maxY) / 2,
      },
      dotDrawn: !!best?.dot,
      ...(best ? {} : { inFace: true as const }),
      arrows,
      segments,
      ...(phrase.typeTag ? { typeTag: phrase.typeTag } : {}),
    })
  }
  return out
}

const pathLength = (points: readonly Point2[]) => {
  let sum = 0
  for (let i = 1; i < points.length; i++) sum += distance(points[i - 1], points[i])
  return sum
}
