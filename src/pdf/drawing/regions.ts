/**
 * Slab regions and openings from callouts (`DI-13` design (b) and (c)). Pure: a page's text runs
 * and linework in page millimetres in, callouts with their region candidates and X'd openings out.
 *
 * **Strong edges** (`PageEdges`): wall fill edges and solid strokes, but not hatch, curves that are
 * no circular arc (tendon profiles), dashed lines (beams, zones), gridlines, dimension lines, the
 * callouts' leaders and every arrow shaft. A dashed line an arrowhead or the callout's dot lands on
 * is a strong edge of that callout (a door opening drawn dashed across a wall gap). Mats take every
 * dashed line as an edge (their zones are drawn dashed). Slab steps (a solid line with hatch on its
 * low side) are hard edges of their own kind, `step` (`PageEdges.steps`).
 *
 * **Closing a region** (`closeRegion`): the edges inside a window (the view holding the dot, cut
 * to the arrows' extent) are drawn into a raster (`./region-raster.ts`) and the region is the
 * free area flooded from the dot. When it leaks out of the window, gaps up to
 * `REGION_CLOSING.maxChordRealMm` (at the scale there) between free ends of edges are bridged by
 * chords, which are reported; when it still leaks it is `open`: the rectangle the arrow ends span.
 * Checks: the arrows lie inside, their heads on the boundary, the area is plausible.
 *
 * **Mats** have no arrows: the faces around the dot (it sits on a junction of zone lines or on a
 * wall) are each a candidate, ranked by the side of the leader's text, up to three.
 *
 * **Openings** (`readOpenings`): two crossing straight strokes, neither along an axis, whose four
 * ends land on the boundary of the face holding the crossing; the outline is that face (any shape:
 * L-shaped, stepped, a trapezoid along a slanted wall, chamfered). An X in one leg of an L spanning
 * that leg's width takes the whole L. X'd faces side by side with only a line between them are one
 * opening; a face mostly inside a larger one (a nested X, a second X of the same face) is dropped.
 * The crossing pairs examined per page are capped (`maxPairs`), taken in turn from tiles across the
 * sheet so far parts are not starved; reaching the cap is reported (`truncated`). Infill when a callout's dot or "CONC ON … DECK" or "INFILL"
 * is inside; void for "OPEN", "OPENING", "SHAFT", or no text; `unknown` otherwise.
 */
import { distance, type Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import {
  LINEWORK_CURVE,
  LINEWORK_HATCH,
  type LineworkPathStyle,
  type PageLinework,
} from '../../integrations/pdf/linework'
import { boxCenter, padBox } from './frame'
import { type DimensionReading, readDimensions } from './dimensions'
import { parseDrawnLength } from './drawn-lengths'
import {
  annotationGroups,
  crossesItself,
  EDGE_CLASS,
  type EdgeClassName,
  type EdgeCluster,
  type EdgeIgnores,
  edgeClusters,
  heavy,
  type PagePrep,
  preparePage,
  type SymbolKind,
  segmentMeetsBox,
  segmentStyles,
} from './edge-classes'
import { findDoors, type PageDoor } from './doors'
import { edgeClassCounts } from './edge-overlay'
import { isLight, lineCover, type MatchLine, readMatchLines } from './match-lines'
import {
  arrowHeadAt,
  type CalloutArrowHead,
  LineGrid,
  type RegionCallout,
  readRegionCallouts,
  type SlabTypeTag,
  type Stroke,
  strokesOf,
  toSegment,
} from './region-callouts'
import { sideCover } from './outlines'
import {
  cleanRing,
  pointsBox,
  RegionRaster,
  ringArea,
  ringHolds,
  simpleRing,
} from './region-raster'
import { type SegmentIndex, segmentIndex } from './segment-index'
import { type TextPhrase, textPhrases } from './text-phrases'
import { PDF_REGION_SYMBOLS, PDF_ROOM_CLASSES } from '../../config/pdf-policy'
import { findWallBodies, type WallBody } from './wall-bodies'

/** Tuning; paper mm unless said otherwise. */
export const REGION_CLOSING = Object.freeze({
  /** Gaps bridged by a chord at most this long, real mm (about 1.5 m: a door in a core wall). */
  maxChordRealMm: 1800,
  /** Without a scale, chords at most this long on paper. */
  maxChordMm: 15,
  /** The window around the arrows: their extent grown by this share of it, and at least `minPadMm`. */
  padShare: 0.6,
  minPadMm: 25,
  /** Raster cells at most this size. */
  cellMm: 0.25,
  /** An arrowhead lands on the boundary within this. */
  landMm: 1.2,
  /** Ends join within this. */
  joinMm: 0.35,
  /** Regions between these real areas, mm² (0.5 m² to 50,000 m²). */
  minRealAreaMm2: 0.5e6,
  maxRealAreaMm2: 5e10,
  /** Mat candidates at most. */
  maxCandidates: 3,
  /** Seeds around a mat's dot at this distance. */
  seedMm: 1.2,
  /** Dashed lines touched by a head or the dot within this. */
  dashTouchMm: 0.8,
  /** The arrows' window grown by these factors of its pad before the whole view (R9). */
  windowGrowth: [1, 2, 4] as readonly number[],
  /** A region from a grown window needs this share of the arrowheads landing on it. */
  grownLanded: 0.75,
  /** Grey strokes thinner than this are halftone, no edges (R4). */
  halftoneMaxWidthMm: 0.3,
  /**
   * Arrow shafts are annotation lines: a stroke at least this wide with a "head" at an end (a slab
   * edge meeting the diagonal of an X'd opening) stays an edge.
   */
  arrowShaftMaxWidthMm: 0.3,
})

export const OPENING_SEARCH = Object.freeze({
  /** Diagonals at least this long. */
  minDiagonalMm: 3,
  /** Neither diagonal within this many degrees of an axis. */
  offAxisDeg: 8,
  /** The diagonals cross at this many degrees at least. */
  minCrossDeg: 15,
  /** An end lands on the face's boundary within this (a diagonal drawn to a wall's far face). */
  endMm: 2.5,
  /** Crossing pairs examined at most per page (`truncated` when reached). */
  maxPairs: 600,
  /** The diagonals are taken in turn from this many tiles a side, so the budget reaches all parts. */
  budgetTiles: 4,
  /** A face leaking out of the X's raster is read again in one this many X spans around (an L). */
  legPadFactor: 4,
  /** A face taken for an X in one of its legs is no box: under this share of its box. */
  legMaxFill: 0.8,
  /** It runs on along the leg, through the crossing, at least this many times the X's size. */
  legRunOn: 1.5,
  /** Faces left after joining with this share of their area inside a larger one are dropped. */
  dedupShare: 0.5,
  /** Faces side by side with a line at most this wide between them are one opening. */
  dividerMm: 0.8,
  /** A void at least this large (real mm²) suggests an Opening hole (10 m²). */
  largeVoidRealMm2: 10e6,
})

export type RegionStatus = 'closed' | 'open'

/** What closed a region: the edge kinds along its boundary. */
export type EdgeKind = 'wall' | 'line' | 'dashed' | 'chord' | 'match' | 'step'

export interface RegionCandidate {
  /** The outline, page mm, counterclockwise. */
  outline: Point2[]
  status: RegionStatus
  closedBy: EdgeKind[]
  /** Gaps bridged, page mm. */
  chords: { a: Point2; b: Point2 }[]
  /** Lines that stopped, carried on along their direction to the next edge, page mm. */
  extensions: { a: Point2; b: Point2 }[]
  /** Where an open region leaked out of its window, page mm. */
  gaps: Point2[]
  /** Arrowheads landing on the boundary / heads; null without arrows. */
  landed: number | null
  /** Arrow samples inside / samples; null without arrows. */
  inside: number | null
  /** Area on paper, mm². */
  areaMm2: number
  /** The match lines on its boundary: the region continues on their sheets (R2). */
  continues: { sheet: string | null }[]
}

export interface ReadRegionCallout extends RegionCallout {
  candidates: RegionCandidate[]
  /** 0 to 1 (`regionConfidence`). */
  confidence: number
  /**
   * S5: no callout of its own; the thickness passed across a step from the callout of the face on
   * the other side (minus the depth on the hatched side, plus on the other). A proposal at medium
   * confidence at most, never pre-checked.
   */
  fromStep?: StepThickness
}

/** Where a face's thickness came from across steps (`ReadRegionCallout.fromStep`). */
export interface StepThickness {
  /** The callout's text and thickness on the other side. */
  text: string
  thicknessMm: number
  /** The step's depth, mm, and its text. */
  depthMm: number
  depthText: string | null
  /** This face's side of the step: `low` (hatched) or `high`. */
  side: 'low' | 'high'
  /** The steps it was passed across, and the thicknesses they gave when they disagree. */
  steps: number
  disagree?: number[]
}

/** A slab step of a page (`readRegions`), page mm. */
export interface ReadStep {
  a: Point2
  b: Point2
  /** Where the step is marked on it. */
  at: Point2
  /** Unit normal toward the low face. */
  lowSide: Point2
  depthMm: number | null
  depthText: string | null
}

export type OpeningKind = 'void' | 'infill' | 'unknown'
/** What an opening suggests a hole is (HF16): an Opening for "OPEN", "SHAFT" or a large void. */
export type SuggestedHoleKind = 'opening' | null

/** What the drawing index may suggest of a hole; nothing saved holds it. */
export type HoleSuggestion = 'opening' | 'blockout' | 'other-slab'

/**
 * The words of a suggestion, matched by name to a holes field's choice. Labels only: a project with no
 * such choice has a plain hole.
 */
export const HOLE_SUGGESTION_NAMES: Readonly<Record<HoleSuggestion, string>> = Object.freeze({
  opening: 'Opening',
  blockout: 'Blockout',
  'other-slab': 'Other slab',
})

export interface ReadOpening {
  outline: Point2[]
  /** The X's strokes (two per face joined). */
  diagonals: { a: Point2; b: Point2 }[]
  kind: OpeningKind
  /** The text that decided the kind. */
  text: string | null
  holeKind: SuggestedHoleKind
  confidence: number
  areaMm2: number
}

export interface RegionsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
  titleBlockMm?: PdfBox | null
  /** The page's views: a region stays inside the view holding its dot. */
  views?: readonly { boxMm: PdfBox }[]
  /** Real mm per paper mm at a point, null unknown. */
  ratioAt?: (p: Point2) => number | null
  /** The page's gridlines (not edges), page mm. */
  gridLines?: readonly { a: Point2; b: Point2 }[]
  /** Leave out openings (callouts only). */
  callouts?: boolean
  openings?: boolean
  /**
   * S8: content group (PDF layer) names whose lines are annotation (default
   * `PDF_REGION_SYMBOLS.annotationLayerNames`; `SYM-4` passes the Set's setting here).
   */
  annotationLayers?: readonly string[]
  /** Optional content group ids to their names (the reader's `layers()`); else the ids are read. */
  layerNames?: ReadonlyMap<string, string> | Readonly<Record<string, string>>
  /** Segments and signatures the user said are not edges. */
  ignore?: EdgeIgnores
  /** RY10: boxes whose text is never a callout (the page's tables), page mm. */
  excludeBoxes?: readonly PdfBox[]
  /** RY9: the slab schedules' keys with their thicknesses (`readRegionCallouts`' `typeTags`). */
  typeTags?: ReadonlyMap<string, SlabTypeTag>
}

export interface RegionsResult {
  callouts: ReadRegionCallout[]
  openings: ReadOpening[]
  matchLines: MatchLine[]
  /** Slab steps. */
  steps: ReadStep[]
  /** Segments per edge class as the Edges overlay shows them (`edgeClassCounts`). */
  edgeClasses?: Partial<Record<EdgeClassName, number>>
  /** The page was too dense to read. */
  tooDense?: true
}

const meet = (a: PdfBox, b: PdfBox): PdfBox | null => {
  const box = {
    minX: Math.max(a.minX, b.minX),
    minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX),
    maxY: Math.min(a.maxY, b.maxY),
  }
  return box.minX < box.maxX && box.minY < box.maxY ? box : null
}
const holds = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

// ── Edges ────────────────────────────────────────────────────────────────────────────────────

/** Raster codes of edge kinds (0 is free); the face map (`./face-map.ts`) draws with them too. */
export const EDGE_CODE: Readonly<Record<EdgeKind, number>> = {
  wall: 1,
  line: 2,
  dashed: 3,
  chord: 4,
  match: 5,
  step: 6,
}
const CODE = EDGE_CODE
/** The values of `PageEdges.kind` by edge kind (0 is no edge), for readers outside this file. */
export const EDGE_CODES: Readonly<Record<EdgeKind, number>> = CODE
const KIND_OF_CODE: readonly (EdgeKind | null)[] = [
  null,
  'wall',
  'line',
  'dashed',
  'chord',
  'match',
  'step',
]

/** How `PageEdges` classes a page beyond the edge kinds; all optional. */
export interface PageEdgesOptions {
  /**
   * The page read before its callouts (`preparePage`): with it the label frames, hatch patches,
   * structural dashed lines, layers, floating clusters and repeated shapes are classed; without it
   * only the edge kinds (as before `SYM-1`; `readOpenings` and the slab outline).
   */
  prep?: PagePrep
  /** The page's text phrases (chords never cross one; clusters framing text). */
  phrases?: readonly TextPhrase[]
  /** The segment index, when built already (with curves). */
  index?: SegmentIndex
  /** S8: layer names that are annotation (default `PDF_REGION_SYMBOLS.annotationLayerNames`). */
  annotationLayers?: readonly string[]
  layerNames?: RegionsInput['layerNames']
  /** S9: what the user ignored. */
  ignore?: EdgeIgnores
  /** Real mm per paper mm at a point (doors, furniture and wall bodies by real size). */
  ratioAt?: (p: Point2) => number | null
}

/** The edge kind (`CODE`) drawn for each class (0: no edge). */
const KIND_OF_CLASS: readonly number[] = (() => {
  const out = new Array(16).fill(0)
  out[EDGE_CLASS.line] = EDGE_CODE.line
  out[EDGE_CLASS.wall] = EDGE_CODE.wall
  out[EDGE_CLASS.dashed] = EDGE_CODE.dashed
  out[EDGE_CLASS.structuralDashed] = EDGE_CODE.line
  out[EDGE_CLASS.match] = EDGE_CODE.match
  out[EDGE_CLASS.step] = EDGE_CODE.step
  return out
})()

/**
 * A slab step, page mm: a step line (hatch on its low side), or the edge a step profile is drawn
 * across (`PageEdges.findSteps`).
 */
export interface PageStep {
  /** The boundary between the two faces. */
  a: Point2
  b: Point2
  /** Where the step is marked on it (the faces are probed beside it). */
  at: Point2
  /** The boundary's segments (class `step` where they were lines). */
  segments: number[]
  /** A profile's own segments (class `symbol`); empty for a step line. */
  mark: number[]
  /** Unit normal of the boundary toward the low face. */
  lowSide: Point2
  /** Hatch strokes on the low side. */
  hatch: number
  /** The depth its text writes, mm, or null without one. */
  depthMm: number | null
  depthText: string | null
}

/** A step's depth text ("2"", "1 1/2"", "2" DEPR", "50", "50 MM"): mm, or null when it is none. */
export function stepDepthOf(text: string): number | null {
  const t = text.replace(/\s+/g, ' ').trim().toUpperCase()
  const words = String.raw`(?:\s*(?:DEPR(?:ESSED|ESSION)?|STEP|DN|DOWN|DROP|RECESS(?:ED)?)\.?)?`
  const inch = new RegExp(String.raw`^(\d+(?:\s+\d+\/\d+)?|\d+\/\d+)\s*(?:"|''|”)${words}$`).exec(t)
  let mm: number | null = null
  if (inch) mm = parseDrawnLength(`${inch[1]}"`)
  else {
    const metric = new RegExp(String.raw`^(\d{2,3})(?:\s*MM)?${words}$`).exec(t)
    if (metric) mm = Number(metric[1])
  }
  if (mm === null || !Number.isFinite(mm)) return null
  return mm >= 5 && mm <= PDF_REGION_SYMBOLS.stepDepthMaxMm ? Math.round(mm * 10) / 10 : null
}

/** A stopped end of an edge: where it stops, its direction out of the line, its segment. */
export interface StopEnd {
  p: Point2
  dir: Point2
  s: number
}

/** A page's segments sorted into classes and edge kinds (see the file comment and `./edge-classes.ts`). */
export class PageEdges {
  readonly index: SegmentIndex
  /** Per segment: 0 not an edge, else its `CODE` (dashed: only where touched, or for mats). */
  readonly kind: Uint8Array
  /** Per segment its class (`EDGE_CLASS`), for the Edges overlay and the rules here. */
  readonly classes: Uint8Array
  readonly strokes: Stroke[]
  /** The clusters of solid lines (with `prep` only). */
  readonly clusters: readonly EdgeCluster[]
  /** The slab steps (with `prep` only). */
  readonly steps: readonly PageStep[]
  /**
   * The swing doors (with `prep` only), their jamb lines carried on to the walls: drawn as edges
   * (`draw`) before any extension or chord, so a door closes its opening.
   */
  readonly doors: readonly PageDoor[]
  private readonly doorOf = new Map<number, number>()
  private readonly ratioAt: ((p: Point2) => number | null) | undefined
  private bodies: WallBody[] | null = null
  private readonly phrases: readonly TextPhrase[]
  private readonly clusterIndex: Int32Array | null
  private readonly phraseBoxes: PdfBox[]
  private readonly phraseCells = new Map<string, number[]>()
  private readonly styles: (LineworkPathStyle | null)[]

  constructor(
    readonly linework: PageLinework,
    excluded: ReadonlySet<number>,
    /** The page's match lines: hard edges whatever else their pieces are (R2). */
    readonly matchLines: readonly MatchLine[] = [],
    options: PageEdgesOptions = {},
  ) {
    this.index = options.index ?? segmentIndex(linework, { curves: true })
    this.ratioAt = options.ratioAt
    this.strokes = strokesOf(linework)
    const prep = options.prep
    this.styles = prep?.styles ?? segmentStyles(linework)
    const n = linework.segmentCount
    this.classes = new Uint8Array(n)
    const cls = this.classes
    const paths = linework.paths
    const pathOf = new Int32Array(n).fill(-1)
    if (paths)
      for (let p = 0; p < paths.count; p++)
        for (let k = 0; k < paths.segmentCount[p]; k++) pathOf[paths.firstSegment[p] + k] = p
    // Joined lines with gaps along them are dashed (a dash-dot gridline drawn as pieces, its dashes
    // drawn twice too: `lineCover`, as match lines are found). Dash-dot lines (gridlines, centre
    // lines): many dots among the dashes. Never an edge.
    const { covered, pieces, dots } = lineCover(linework)
    const dashedLine = new Uint8Array(linework.lineCount)
    const L = linework.lines
    for (let l = 0; l < linework.lineCount; l++) {
      const length = Math.hypot(L[4 * l + 2] - L[4 * l], L[4 * l + 3] - L[4 * l + 1])
      if (length <= covered[l] * 1.08 + 0.3) continue
      dashedLine[l] = dots[l] >= 2 && dots[l] >= 0.25 * pieces[l] ? 2 : 1
    }
    for (let s = 0; s < n; s++) {
      const flags = linework.segmentFlags[s]
      if (flags & LINEWORK_HATCH || prep?.hatch.has(s)) {
        cls[s] = EDGE_CLASS.hatch
        continue
      }
      if (excluded.has(s)) {
        cls[s] = EDGE_CLASS.annotation
        continue
      }
      if (flags & LINEWORK_CURVE && linework.segmentArcs[s] < 0) continue
      const style = pathOf[s] >= 0 && paths ? paths.styles[paths.style[pathOf[s]]] : null
      const filled = !!style?.fill && style.fill !== 'none' && !isWhite(style.fill)
      // Thin grey strokes are halftone (background, the other half past a match line): never
      // edges (R4). Heavy grey strokes are drawn so on purpose (a mat's zone lines on TOWER1 are
      // grey dashes 0.5 mm wide); grey fills are walls.
      const stroked =
        !style ||
        (!!style.stroke &&
          style.stroke !== 'none' &&
          !isWhite(style.stroke) &&
          !(isLight(style.stroke) && style.widthMm < REGION_CLOSING.halftoneMaxWidthMm))
      if (filled) cls[s] = EDGE_CLASS.wall
      else if (!stroked) continue
      else if (linework.segmentLines[s] >= 0 && dashedLine[linework.segmentLines[s]] === 2)
        cls[s] = EDGE_CLASS.annotation
      else if (
        style?.dashed ||
        (linework.segmentLines[s] >= 0 && dashedLine[linework.segmentLines[s]])
      )
        cls[s] = EDGE_CLASS.dashed
      else cls[s] = EDGE_CLASS.line
    }
    if (prep) {
      for (const frame of prep.frames)
        for (const s of frame.segments)
          if (cls[s] === EDGE_CLASS.line) cls[s] = EDGE_CLASS.annotation
      const groups = annotationGroups(
        linework,
        options.annotationLayers ?? PDF_REGION_SYMBOLS.annotationLayerNames,
        options.layerNames,
      )
      if (groups.some(Boolean))
        for (let s = 0; s < n; s++) {
          const g = linework.segmentGroups[s]
          if (g >= 0 && groups[g] && cls[s] !== EDGE_CLASS.none && cls[s] !== EDGE_CLASS.hatch)
            cls[s] = EDGE_CLASS.annotation
        }
      this.structuralDashed(prep)
    }
    for (const line of matchLines) for (const s of line.segments) cls[s] = EDGE_CLASS.match
    // Doors before the clusters (an arc and its leaf are neither structure nor a symbol).
    let doors: PageDoor[] = []
    if (prep) {
      const drawnCurve = (s: number) => {
        const style = this.styles[s]
        return (
          !!(linework.segmentFlags[s] & LINEWORK_CURVE) &&
          (!style || (!!style.stroke && style.stroke !== 'none' && !isWhite(style.stroke)))
        )
      }
      doors = findDoors(
        linework,
        this.index,
        (s) =>
          cls[s] === EDGE_CLASS.line ||
          cls[s] === EDGE_CLASS.wall ||
          cls[s] === EDGE_CLASS.annotation ||
          (cls[s] === EDGE_CLASS.none && drawnCurve(s)),
        options.ratioAt,
      )
      for (const door of doors) for (const s of door.segments) cls[s] = EDGE_CLASS.door
      // On a page with doors, a wall face at the structure weight broken by door openings joins
      // into a line with gaps; it is no dashed line unless drawn with a dash style.
      if (doors.length)
        for (let s = 0; s < n; s++)
          if (
            cls[s] === EDGE_CLASS.dashed &&
            !this.styles[s]?.dashed &&
            linework.segmentLines[s] >= 0 &&
            dashedLine[linework.segmentLines[s]] === 1 &&
            heavy(prep, s)
          )
            cls[s] = EDGE_CLASS.line
    }
    this.phrases = options.phrases ?? []
    this.phraseBoxes = this.phrases.map((phrase) => padBox(phrase.box, -0.1))
    this.phraseBoxes.forEach((box, i) => {
      for (const key of cellKeys(box)) {
        const list = this.phraseCells.get(key)
        if (list) list.push(i)
        else this.phraseCells.set(key, [i])
      }
    })
    if (prep) {
      const found = edgeClusters(linework, this.index, cls, REGION_CLOSING.joinMm)
      this.clusters = found.clusters
      this.clusterIndex = found.clusterOf
      this.symbols(prep, doors.length > 0)
    } else {
      this.clusters = []
      this.clusterIndex = null
    }
    doors.forEach((door, k) => {
      for (const s of door.segments) this.doorOf.set(s, k)
    })
    if (options.ignore) this.applyIgnores(options.ignore)
    // An ignored door (Not an edge on its arc or leaf) is none: its lines stay ignored.
    doors = doors.filter((door) => door.segments.every((s) => cls[s] === EDGE_CLASS.door))
    this.doorOf.clear()
    doors.forEach((door, k) => {
      for (const s of door.segments) this.doorOf.set(s, k)
    })
    // Steps after the clusters (a step joined to structure is a line by now).
    this.steps = prep ? this.findSteps() : []
    this.kind = new Uint8Array(n)
    for (let s = 0; s < n; s++) this.kind[s] = KIND_OF_CLASS[cls[s]]
    this.doors = doors.map((door) => ({ ...door, jamb: this.carryJamb(door) }))
  }

  /**
   * A door's jamb line carried on at each end, along itself, to the first edge within
   * `doorJambReach` of the radius (a hinge drawn a little off the wall face).
   */
  private carryJamb(door: PageDoor): { a: Point2; b: Point2 } {
    const { a, b } = door.jamb
    const length = distance(a, b)
    if (length < 1e-6) return door.jamb
    const reach = PDF_ROOM_CLASSES.doorJambReach * Math.max(...door.leaves.map((l) => l.radiusMm))
    const c = this.linework.coords
    const carry = (from: Point2, dir: Point2): Point2 => {
      const far = { x: from.x + dir.x * reach, y: from.y + dir.y * reach }
      let best = Infinity
      for (const t of this.index.query(padBox(pointsBox([from, far]), 0.05))) {
        if (!this.kind[t] || this.kind[t] === CODE.dashed) continue
        const p = { x: c[4 * t], y: c[4 * t + 1] }
        const q = { x: c[4 * t + 2], y: c[4 * t + 3] }
        const sx = q.x - p.x
        const sy = q.y - p.y
        const sl = Math.hypot(sx, sy)
        const den = dir.x * sy - dir.y * sx
        if (sl < 1e-9 || Math.abs(den) / sl < 0.05) continue
        const qx = p.x - from.x
        const qy = p.y - from.y
        const u = (qx * sy - qy * sx) / den
        const v = (qx * dir.y - qy * dir.x) / den
        if (v < -1e-3 || v > 1 + 1e-3 || u < -1e-3 || u > reach || u >= best) continue
        best = u
      }
      return best < Infinity ? { x: from.x + dir.x * best, y: from.y + dir.y * best } : from
    }
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
    return { a: carry(a, { x: -u.x, y: -u.y }), b: carry(b, u) }
  }

  /** The wall bodies of the page (`./wall-bodies.ts`), found once when first asked. */
  wallBodies(): readonly WallBody[] {
    this.bodies ??= findWallBodies(this.linework, this.index, this.classes, this.ratioAt)
    return this.bodies
  }

  /** The kind of the symbol cluster `s` belongs to, or null when it is no symbol. */
  symbolKindOf(s: number): SymbolKind | null {
    if (this.classes[s] !== EDGE_CLASS.symbol) return null
    const k = this.clusterIndex?.[s] ?? -1
    return k >= 0 ? (this.clusters[k].symbol ?? 'mark') : 'mark'
  }

  /** The door segment `s` is part of, or null. */
  doorAt(s: number): PageDoor | null {
    const k = this.doorOf.get(s)
    return k === undefined ? null : (this.doors[k] ?? null)
  }

  /** The class of segment `s` (`EDGE_CLASS`). */
  classOf(s: number): number {
    return this.classes[s]
  }

  /** The segments of the cluster of solid lines `s` belongs to (just `s` when none). */
  clusterSegments(s: number): readonly number[] {
    const door = this.doorOf.get(s)
    if (door !== undefined && this.classes[s] === EDGE_CLASS.door)
      return this.doors?.[door]?.segments ?? [s]
    const k = this.clusterIndex?.[s] ?? -1
    return k >= 0 ? this.clusters[k].segments : [s]
  }

  /**
   * What "Ignore similar" matches (S9): `shape:<hash>` for a segment of a small cluster (the same
   * shape, S7), else `style:<width>:<stroke>:<fill>:<dash>` (a long line: the same width, color
   * and dash).
   */
  signatureOf(s: number): string {
    // Every swing door is one shape: Ignore similar on a door ignores the page's doors.
    if (this.classes[s] === EDGE_CLASS.door) return 'shape:door'
    const k = this.clusterIndex?.[s] ?? -1
    const hash = k >= 0 ? this.clusters[k].hash : null
    if (hash) return `shape:${hash}`
    const style = this.styles[s]
    return `style:${(style?.widthMm ?? 0).toFixed(2)}:${style?.stroke ?? '-'}:${style?.fill ?? '-'}:${style?.dashed ? 'dash' : 'solid'}`
  }

  /** Heavy, long, single dashed lines become structure (S12): not a beam's pair, not grey. */
  private structuralDashed(prep: PagePrep): void {
    const lw = this.linework
    const c = lw.coords
    const L = lw.lines
    const cls = this.classes
    const geometry = (s: number) => {
      const l = lw.segmentLines[s]
      return l >= 0
        ? {
            key: `l${l}`,
            a: { x: L[4 * l], y: L[4 * l + 1] },
            b: { x: L[4 * l + 2], y: L[4 * l + 3] },
          }
        : {
            key: `s${s}`,
            a: { x: c[4 * s], y: c[4 * s + 1] },
            b: { x: c[4 * s + 2], y: c[4 * s + 3] },
          }
    }
    const usable = (s: number) =>
      cls[s] === EDGE_CLASS.dashed &&
      heavy(prep, s) &&
      !(prep.styles[s]?.stroke && isLight(prep.styles[s]!.stroke!))
    const decided = new Map<string, boolean>()
    const members = new Map<string, number[]>()
    for (let s = 0; s < lw.segmentCount; s++) {
      if (!usable(s)) continue
      const g = geometry(s)
      const list = members.get(g.key)
      if (list) list.push(s)
      else members.set(g.key, [s])
    }
    const beam = PDF_REGION_SYMBOLS.beamPairMaxMm
    for (const [key, list] of members) {
      const { a, b } = geometry(list[0])
      const length = distance(a, b)
      if (length < PDF_REGION_SYMBOLS.structuralDashedMinMm) {
        decided.set(key, false)
        continue
      }
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
      // A parallel heavy dashed line beside it, overlapping: a beam's two sides.
      let paired = false
      for (const t of this.index.query(padBox(pointsBox([a, b]), beam))) {
        if (!usable(t)) continue
        const other = geometry(t)
        if (other.key === key) continue
        const ol = distance(other.a, other.b)
        if (ol < 1e-6) continue
        const cos = Math.abs(((other.b.x - other.a.x) * u.x + (other.b.y - other.a.y) * u.y) / ol)
        if (cos < Math.cos((2 * Math.PI) / 180)) continue
        const ma = { x: (other.a.x + other.b.x) / 2 - a.x, y: (other.a.y + other.b.y) / 2 - a.y }
        const across = Math.abs(ma.x * u.y - ma.y * u.x)
        if (across < 0.2 || across > beam) continue
        const ta = (other.a.x - a.x) * u.x + (other.a.y - a.y) * u.y
        const tb = (other.b.x - a.x) * u.x + (other.b.y - a.y) * u.y
        const overlap = Math.min(length, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb))
        if (overlap >= 0.3 * Math.min(length, ol)) {
          paired = true
          break
        }
      }
      decided.set(key, !paired)
    }
    for (const [key, list] of members)
      if (decided.get(key)) for (const s of list) cls[s] = EDGE_CLASS.structuralDashed
  }

  /**
   * Floating clusters and repeated shapes become symbols, and on a page with doors furniture-sized
   * closed clusters (see `./edge-classes.ts`); each with its kind.
   */
  private symbols(prep: PagePrep, doors: boolean): void {
    const lw = this.linework
    const c = lw.coords
    const max = PDF_REGION_SYMBOLS.symbolMaxPaperMm
    const fit = (cluster: EdgeCluster) => {
      const b = cluster.box
      if (Math.max(b.maxX - b.minX, b.maxY - b.minY) > max) return false
      // Drawn mostly at the structure weight: structure.
      let all = 0
      let heavyLength = 0
      for (const s of cluster.segments) {
        const l = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
        all += l
        if (heavy(prep, s)) heavyLength += l
      }
      if (heavyLength > 0.5 * all) return false
      // Holding a fill (a column with its outline): structure.
      for (const s of this.index.query(b))
        if (
          this.classes[s] === EDGE_CLASS.wall &&
          holds(b, { x: c[4 * s], y: c[4 * s + 1] }) &&
          holds(b, { x: c[4 * s + 2], y: c[4 * s + 3] })
        )
          return false
      // Closed without text filling it as a tag's symbol (a column, an X'd opening): structure.
      if (cluster.freeEnds === 0 && cluster.segments.length >= 3) {
        if (crossesItself(lw, cluster.segments)) return false
        const area = Math.max((b.maxX - b.minX) * (b.maxY - b.minY), 1e-6)
        const text = this.phrasesIn(b).some((box) => {
          const m = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
          return (
            holds(b, m) &&
            ((box.maxX - box.minX + 0.2) * (box.maxY - box.minY + 0.2)) / area >= 0.08
          )
        })
        if (!text) return false
      }
      return true
    }
    // On a page with doors, a closed floating cluster of annotation weight, furniture-sized at the
    // scale and holding no text, is furniture (a table, a bed), not a room's edges; one smaller
    // than `markMaxRealMm` is a mark (a light fixture), not a column.
    const R = PDF_ROOM_CLASSES
    const ratioOf = (box: PdfBox) => {
      const r = this.ratioAt?.({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
      return r && r > 0 ? r : null
    }
    const furniture = (cluster: EdgeCluster) => {
      if (!doors || cluster.touches || cluster.freeEnds > 0 || cluster.segments.length < 3)
        return false
      const b = cluster.box
      const ratio = ratioOf(b)
      if (!ratio) return false
      const real = Math.max(b.maxX - b.minX, b.maxY - b.minY) * ratio
      // A mark (a light fixture, a detector) under `markMaxRealMm`, crossed or not; between it and
      // furniture's size a closed box is a column.
      const mark = real < R.markMaxRealMm
      if ((!mark && real < R.furnitureMinRealMm) || real > R.furnitureMaxRealMm) return false
      if (cluster.segments.some((s) => heavy(prep, s))) return false
      if (!mark && crossesItself(lw, cluster.segments)) return false
      for (const s of this.index.query(b))
        if (
          this.classes[s] === EDGE_CLASS.wall &&
          holds(b, { x: c[4 * s], y: c[4 * s + 1] }) &&
          holds(b, { x: c[4 * s + 2], y: c[4 * s + 3] })
        )
          return false
      return !this.phrasesIn(b).some((box) =>
        holds(b, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }),
      )
    }
    const ok = this.clusters.map((cluster) => fit(cluster))
    const copies = new Map<string, number>()
    this.clusters.forEach((cluster, k) => {
      if (!ok[k] || cluster.touchesFill || !cluster.hash) return
      copies.set(cluster.hash, (copies.get(cluster.hash) ?? 0) + 1)
    })
    this.clusters.forEach((cluster, k) => {
      const floating = !cluster.touches
      const repeated =
        !cluster.touchesFill &&
        !!cluster.hash &&
        (copies.get(cluster.hash) ?? 0) >= PDF_REGION_SYMBOLS.repeatedCopies
      if (!(ok[k] && (floating || repeated)) && !furniture(cluster)) return
      for (const s of cluster.segments) this.classes[s] = EDGE_CLASS.symbol
      cluster.symbol = this.symbolKind(cluster, ratioOf(cluster.box))
    })
  }

  /**
   * What a symbol cluster is: a mark when it holds text or is smaller than furniture at the scale
   * (or there is none), a fixture within `fixtureWallRealMm` of a wall or line, else furniture.
   */
  private symbolKind(cluster: EdgeCluster, ratio: number | null): SymbolKind {
    const b = cluster.box
    if (!ratio) return 'mark'
    const real = Math.max(b.maxX - b.minX, b.maxY - b.minY) * ratio
    if (real < PDF_ROOM_CLASSES.furnitureMinRealMm) return 'mark'
    if (
      this.phrasesIn(b).some((box) =>
        holds(b, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }),
      )
    )
      return 'mark'
    const near = padBox(b, PDF_ROOM_CLASSES.fixtureWallRealMm / ratio)
    const own = new Set(cluster.segments)
    const c = this.linework.coords
    for (const s of this.index.query(near)) {
      if (own.has(s)) continue
      const cls = this.classes[s]
      if (cls !== EDGE_CLASS.wall && cls !== EDGE_CLASS.line) continue
      if (
        segmentMeetsBox(
          { x: c[4 * s], y: c[4 * s + 1] },
          { x: c[4 * s + 2], y: c[4 * s + 3] },
          near,
        )
      )
        return 'fixture'
    }
    return 'furniture'
  }

  /**
   * Slab steps. An **arm** is a straight solid line (class `line`) with a hatch family on one side,
   * each hatch stroke starting at the line and lying within `stepHatchMm` of it, few on the other
   * side, and no parallel line closing the hatch off (a hatched wall). Two kinds:
   *
   * - **A step profile** (Mission Bay 12E): an arm ending on an edge E square to it, and a parallel
   *   line on E's other side starting on E a little along it (a Z: the slab's top on either side,
   *   hatched on the concrete's side). The low face is the side of the arm lying further toward
   *   the hatch. E is the step (class `step` where it is a line); the profile is a symbol.
   * - **A step line**: an arm without such a partner; it is the step itself, low on its hatch side.
   *
   * With the depth text nearest it (`stepDepthTextMm`).
   */
  private findSteps(): PageStep[] {
    const P = PDF_REGION_SYMBOLS
    const cls = this.classes
    const c = this.linework.coords
    const join = 2 * REGION_CLOSING.joinMm
    const strokeOf = new Int32Array(this.linework.segmentCount).fill(-1)
    this.strokes.forEach((stroke, k) => {
      for (const s of stroke.segments) strokeOf[s] = k
    })
    const isEdge = (s: number) =>
      cls[s] === EDGE_CLASS.line ||
      cls[s] === EDGE_CLASS.wall ||
      cls[s] === EDGE_CLASS.structuralDashed ||
      cls[s] === EDGE_CLASS.match
    const frameOf = (stroke: Stroke) => {
      const length = distance(stroke.a, stroke.b)
      const u = { x: (stroke.b.x - stroke.a.x) / length, y: (stroke.b.y - stroke.a.y) / length }
      return { length, u, n: { x: -u.y, y: u.x } }
    }
    // The strokes near a box (by their segments).
    const strokesNear = (box: PdfBox) => {
      const out = new Set<number>()
      for (const s of this.index.query(box)) if (strokeOf[s] >= 0 && isEdge(s)) out.add(strokeOf[s])
      return [...out]
    }
    // The hatch beside a stroke: per side the strokes starting at it and lying within reach.
    const hatchBeside = (stroke: Stroke) => {
      const { a, b } = stroke
      const { length, u, n } = frameOf(stroke)
      const sides = [
        { count: 0, min: Infinity, max: -Infinity },
        { count: 0, min: Infinity, max: -Infinity },
      ]
      for (const h of this.index.query(padBox(pointsBox([a, b]), P.stepHatchMm))) {
        if (cls[h] !== EDGE_CLASS.hatch) continue
        const p = { x: c[4 * h], y: c[4 * h + 1] }
        const q = { x: c[4 * h + 2], y: c[4 * h + 3] }
        const hl = distance(p, q)
        if (hl < 0.2) continue
        // Across the line, not along it.
        if (Math.abs(((q.x - p.x) * u.x + (q.y - p.y) * u.y) / hl) > 0.97) continue
        const op = (p.x - a.x) * n.x + (p.y - a.y) * n.y
        const oq = (q.x - a.x) * n.x + (q.y - a.y) * n.y
        if (op * oq < -0.01) continue
        const near = Math.min(Math.abs(op), Math.abs(oq))
        const far = Math.max(Math.abs(op), Math.abs(oq))
        if (near > P.stepTouchMm || far > P.stepHatchMm || far < 0.3) continue
        const along = ((p.x + q.x) / 2 - a.x) * u.x + ((p.y + q.y) / 2 - a.y) * u.y
        if (along < -0.5 || along > length + 0.5) continue
        const side = sides[op + oq > 0 ? 0 : 1]
        side.count++
        side.min = Math.min(side.min, along)
        side.max = Math.max(side.max, along)
      }
      const low = sides[0].count >= sides[1].count ? 0 : 1
      return {
        count: sides[low].count,
        other: sides[1 - low].count,
        cover: sides[low].count ? (sides[low].max - sides[low].min) / length : 0,
        h: low === 0 ? n : { x: -n.x, y: -n.y },
      }
    }
    const arms: { k: number; stroke: Stroke; h: Point2; hatch: number }[] = []
    for (let k = 0; k < this.strokes.length; k++) {
      const stroke = this.strokes[k]
      if (!stroke.segments.every((s) => cls[s] === EDGE_CLASS.line)) continue
      const { a, b } = stroke
      const { length, u } = frameOf(stroke)
      if (length < P.stepMinMm) continue
      const hatch = hatchBeside(stroke)
      if (hatch.count < P.stepHatchMinCount || hatch.other > 0.25 * hatch.count) continue
      if (hatch.cover < P.stepHatchCover) continue
      const { h } = hatch
      // A parallel line across the hatch: a hatched band (a wall), no step.
      const band = strokesNear(padBox(pointsBox([a, b]), P.stepHatchMm + 0.5)).some((t) => {
        if (t === k) return false
        const other = this.strokes[t]
        const f = frameOf(other)
        if (f.length < 1 || Math.abs(f.u.x * u.x + f.u.y * u.y) < 0.99) return false
        const m = { x: (other.a.x + other.b.x) / 2 - a.x, y: (other.a.y + other.b.y) / 2 - a.y }
        const across = m.x * h.x + m.y * h.y
        if (across < 0.3 || across > P.stepHatchMm + 0.5) return false
        const ta = (other.a.x - a.x) * u.x + (other.a.y - a.y) * u.y
        const tb = (other.b.x - a.x) * u.x + (other.b.y - a.y) * u.y
        const overlap = Math.min(length, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb))
        return overlap >= 0.5 * Math.min(length, f.length)
      })
      if (band) continue
      arms.push({ k, stroke, h, hatch: hatch.count })
    }
    // Profiles: per arm, the edge it ends on and the partner across it.
    interface Profile {
      arm: (typeof arms)[number]
      edge: number
      edgeLength: number
      partner: number
      at: Point2
      low: Point2
    }
    const profiles: Profile[] = []
    const reach = P.stepHatchMm * 2
    for (const arm of arms) {
      const { stroke, h } = arm
      const { length, u } = frameOf(stroke)
      let best: Profile | null = null
      for (const [p, inward] of [
        [stroke.a, u],
        [stroke.b, { x: -u.x, y: -u.y }],
      ] as const) {
        // The edge the arm ends on, square to it (the longest through its end).
        let edge = -1
        let edgeLength = 0
        for (const t of strokesNear(padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, join))) {
          if (t === arm.k) continue
          const e = this.strokes[t]
          const f = frameOf(e)
          if (f.length < 1 || Math.abs(f.u.x * u.x + f.u.y * u.y) > 0.2) continue
          if (toSegment(p, e.a, e.b).d > join || f.length <= edgeLength) continue
          edge = t
          edgeLength = f.length
        }
        if (edge < 0) continue
        const e = this.strokes[edge]
        const fe = frameOf(e)
        // The arm's side of the edge, and a parallel line on the other side starting on it,
        // hatched on the same side, the nearest along the edge.
        const armSide = Math.sign(inward.x * fe.n.x + inward.y * fe.n.y)
        for (const t of strokesNear(
          padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, reach + length),
        )) {
          if (t === arm.k || t === edge) continue
          const other = this.strokes[t]
          const fo = frameOf(other)
          if (fo.length < 0.5 * Math.min(length, 2) || Math.abs(fo.u.x * u.x + fo.u.y * u.y) < 0.99)
            continue
          for (const [q, r] of [
            [other.a, other.b],
            [other.b, other.a],
          ] as const) {
            if (toSegment(q, e.a, e.b).d > join) continue
            const jog = (q.x - p.x) * h.x + (q.y - p.y) * h.y
            if (Math.abs(jog) < 0.3 || Math.abs(jog) > reach) continue
            const side = Math.sign((r.x - q.x) * fe.n.x + (r.y - q.y) * fe.n.y)
            if (side === 0 || side === armSide) continue
            const theirs = hatchBeside(other)
            if (theirs.count < 2 || theirs.h.x * h.x + theirs.h.y * h.y < 0.9) continue
            if (
              best &&
              Math.abs(jog) >= Math.abs((best.at.x - p.x) * h.x + (best.at.y - p.y) * h.y) * 2
            )
              continue
            // The arm further toward the hatch is the low one.
            const lowSide = jog > 0 ? side : armSide
            best = {
              arm,
              edge,
              edgeLength,
              partner: t,
              at: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
              low: { x: fe.n.x * lowSide, y: fe.n.y * lowSide },
            }
          }
        }
      }
      if (best) profiles.push(best)
    }
    // One profile per mark: the one on the longest edge, then the most hatch.
    profiles.sort((x, y) => y.edgeLength - x.edgeLength || y.arm.hatch - x.arm.hatch)
    const out: PageStep[] = []
    const accepted: Profile[] = []
    const used = new Set<number>()
    const toStep = new Set<number>()
    const toSymbol = new Set<number>()
    for (const profile of profiles) {
      if (used.has(profile.arm.k) || used.has(profile.partner)) continue
      if (accepted.some((other) => distance(other.at, profile.at) < reach)) continue
      accepted.push(profile)
      used.add(profile.arm.k)
      used.add(profile.partner)
      const e = this.strokes[profile.edge]
      const mark = [...profile.arm.stroke.segments, ...this.strokes[profile.partner].segments]
      const depth = this.depthNear(profile.at, profile.at)
      for (const s of mark) toSymbol.add(s)
      for (const s of e.segments) if (cls[s] === EDGE_CLASS.line) toStep.add(s)
      out.push({
        a: e.a,
        b: e.b,
        at: profile.at,
        segments: [...e.segments],
        mark,
        lowSide: profile.low,
        hatch: profile.arm.hatch,
        depthMm: depth?.mm ?? null,
        depthText: depth?.text ?? null,
      })
    }
    // Step lines: arms that are no part of a profile.
    for (const arm of arms) {
      const { stroke, h } = arm
      if (used.has(arm.k)) continue
      if (accepted.some((profile) => toSegment(profile.at, stroke.a, stroke.b).d < reach)) continue
      const depth = this.depthNear(stroke.a, stroke.b)
      for (const s of stroke.segments) toStep.add(s)
      out.push({
        a: stroke.a,
        b: stroke.b,
        at: { x: (stroke.a.x + stroke.b.x) / 2, y: (stroke.a.y + stroke.b.y) / 2 },
        segments: [...stroke.segments],
        mark: [],
        lowSide: h,
        hatch: arm.hatch,
        depthMm: depth?.mm ?? null,
        depthText: depth?.text ?? null,
      })
    }
    for (const s of toSymbol) cls[s] = EDGE_CLASS.symbol
    for (const s of toStep) if (!toSymbol.has(s)) cls[s] = EDGE_CLASS.step
    return out
  }

  /** The depth text nearest the line a→b within `stepDepthTextMm`, or null. */
  private depthNear(a: Point2, b: Point2): { mm: number; text: string } | null {
    const reach = PDF_REGION_SYMBOLS.stepDepthTextMm
    const box = padBox(pointsBox([a, b]), reach)
    let best: { mm: number; text: string } | null = null
    let bestD: number = reach
    for (const phrase of this.phrases) {
      const p = boxCenter(phrase.box)
      if (!holds(box, p)) continue
      const mm = stepDepthOf(phrase.text)
      if (mm === null) continue
      const d = toSegment(p, a, b).d
      if (d <= bestD) {
        bestD = d
        best = { mm, text: phrase.text.trim() }
      }
    }
    return best
  }

  private applyIgnores(ignore: EdgeIgnores): void {
    for (const s of ignore.segments ?? [])
      if (s >= 0 && s < this.classes.length) this.classes[s] = EDGE_CLASS.ignored
    const signatures = new Set(ignore.signatures ?? [])
    if (!signatures.size) return
    for (let s = 0; s < this.classes.length; s++)
      if (this.classes[s] !== EDGE_CLASS.none && signatures.has(this.signatureOf(s)))
        this.classes[s] = EDGE_CLASS.ignored
  }

  /** The text phrase boxes (shrunk a little) meeting `box`. */
  private phrasesIn(box: PdfBox): PdfBox[] {
    const keys = cellKeys(box)
    const out = new Set<number>(this.phraseCells.get('*') ?? [])
    if (keys[0] === '*') this.phraseBoxes.forEach((_, i) => out.add(i))
    else for (const key of keys) for (const i of this.phraseCells.get(key) ?? []) out.add(i)
    return [...out]
      .map((i) => this.phraseBoxes[i])
      .filter(
        (b) => b.minX <= box.maxX && box.minX <= b.maxX && b.minY <= box.maxY && box.minY <= b.maxY,
      )
  }

  /** Whether the segment a→b crosses a text phrase's box (no chord across text). */
  crossesText(a: Point2, b: Point2): boolean {
    return this.phrasesIn(pointsBox([a, b])).some((box) => segmentMeetsBox(a, b, box))
  }

  /** The segments of the dashed lines within `tolerance` of `p` (whole joined lines). */
  dashedAt(p: Point2, tolerance: number): number[] {
    const lw = this.linework
    const out: number[] = []
    const lines = new Set<number>()
    for (const s of this.index.query(
      padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, tolerance),
    )) {
      if (this.kind[s] !== CODE.dashed) continue
      const l = lw.segmentLines[s]
      const a = { x: lw.coords[4 * s], y: lw.coords[4 * s + 1] }
      const b = { x: lw.coords[4 * s + 2], y: lw.coords[4 * s + 3] }
      if (l >= 0) {
        const L = lw.lines
        const la = { x: L[4 * l], y: L[4 * l + 1] }
        const lb = { x: L[4 * l + 2], y: L[4 * l + 3] }
        if (toSegment(p, la, lb).d <= tolerance) lines.add(l)
      } else if (toSegment(p, a, b).d <= tolerance) out.push(s)
    }
    // Points in a dash's gap: the joined line's whole length counts.
    for (const s of this.index.query(padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, 40))) {
      const l = lw.segmentLines[s]
      if (l < 0 || lines.has(l) || this.kind[s] !== CODE.dashed) continue
      const L = lw.lines
      if (
        toSegment(p, { x: L[4 * l], y: L[4 * l + 1] }, { x: L[4 * l + 2], y: L[4 * l + 3] }).d <=
        tolerance
      )
        lines.add(l)
    }
    if (lines.size)
      for (let s = 0; s < lw.segmentCount; s++)
        if (lines.has(lw.segmentLines[s]) && this.kind[s] === CODE.dashed) out.push(s)
    return out
  }

  /**
   * A traced outline's corners moved onto the drawing: each to the nearest end of an edge, or
   * crossing of two edges, within a few cells (a traced face lies half a cell inside its edges).
   */
  snap(outline: readonly Point2[], cell: number, skip?: ReadonlySet<number>): Point2[] {
    const c = this.linework.coords
    const reach = 2.5 * cell + 0.05
    const snapped = outline.map((p) => {
      const near = this.index
        .query(padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, reach))
        .filter((s) => this.kind[s] && !skip?.has(s))
        .map((s) => ({
          a: { x: c[4 * s], y: c[4 * s + 1] },
          b: { x: c[4 * s + 2], y: c[4 * s + 3] },
        }))
        .filter((seg) => toSegment(p, seg.a, seg.b).d <= reach)
      let best: Point2 | null = null
      let bestD = reach
      const offer = (q: Point2) => {
        const d = distance(p, q)
        if (d <= bestD) {
          bestD = d
          best = q
        }
      }
      for (const seg of near) {
        offer(seg.a)
        offer(seg.b)
      }
      const few = near.slice(0, 12)
      for (let i = 0; i < few.length; i++)
        for (let k = i + 1; k < few.length; k++) {
          const q = lineCrossing(few[i], few[k])
          if (q) offer(q)
        }
      return best ?? p
    })
    // Without the repeated corners first: a corner's neighbour must be another corner.
    return cleanRing(this.straighten(cleanRing(snapped), reach, skip))
  }

  /**
   * A ring without the corners that lie, with both neighbours, within `reach` of one edge: the
   * cells' zigzag along a diagonal edge (more than the simplifying tolerance off it, and too far
   * from the edge's ends and crossings for `snap`) becomes the edge.
   */
  private straighten(ring: readonly Point2[], reach: number, skip?: ReadonlySet<number>): Point2[] {
    const n = ring.length
    if (n < 4) return [...ring]
    const c = this.linework.coords
    // Per corner, the edges within reach of it.
    const near = ring.map(
      (p) =>
        new Set(
          this.index
            .query(padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, reach))
            .filter(
              (s) =>
                this.kind[s] &&
                !skip?.has(s) &&
                toSegment(p, { x: c[4 * s], y: c[4 * s + 1] }, { x: c[4 * s + 2], y: c[4 * s + 3] })
                  .d <= reach,
            ),
        ),
    )
    const out = ring.filter((_, i) => {
      const before = near[(i + n - 1) % n]
      const after = near[(i + 1) % n]
      for (const s of near[i]) if (before.has(s) && after.has(s)) return false
      return true
    })
    return out.length >= 3 ? out : [...ring]
  }

  /** The short pieces of a dot drawn at `p` (its circle or fill), not the lines through it. */
  dotSegments(p: Point2): number[] {
    const c = this.linework.coords
    const reach = 1.8
    return this.index
      .query(padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, reach))
      .filter((s) => {
        const a = { x: c[4 * s], y: c[4 * s + 1] }
        const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
        return distance(a, p) <= reach && distance(b, p) <= reach && distance(a, b) < 1.2
      })
  }

  /** Draws the edges inside the raster's box: `dashed` too, and `alsoDashed` as lines. */
  draw(
    raster: RegionRaster,
    options: { dashed: boolean; alsoDashed?: Iterable<number>; skip?: ReadonlySet<number> },
  ): void {
    const lw = this.linework
    const c = lw.coords
    const L = lw.lines
    // A dashed line is drawn whole, its gaps closed.
    const drawn = new Set<number>()
    const whole = (s: number, code: number) => {
      const l = lw.segmentLines[s]
      if (l < 0) {
        raster.segment({ x: c[4 * s], y: c[4 * s + 1] }, { x: c[4 * s + 2], y: c[4 * s + 3] }, code)
        return
      }
      if (drawn.has(l)) return
      drawn.add(l)
      raster.segment({ x: L[4 * l], y: L[4 * l + 1] }, { x: L[4 * l + 2], y: L[4 * l + 3] }, code)
    }
    for (const line of this.matchLines) raster.segment(line.a, line.b, CODE.match)
    // Doors close their openings along their jamb lines.
    for (const door of this.doors) raster.segment(door.jamb.a, door.jamb.b, CODE.line)
    for (const s of this.index.query(raster.box)) {
      const kind = this.kind[s]
      if (!kind || options.skip?.has(s) || kind === CODE.match) continue
      if (this.classes[s] === EDGE_CLASS.structuralDashed) {
        whole(s, CODE.line)
        continue
      }
      if (kind === CODE.dashed) {
        if (options.dashed) whole(s, CODE.dashed)
        continue
      }
      raster.segment({ x: c[4 * s], y: c[4 * s + 1] }, { x: c[4 * s + 2], y: c[4 * s + 3] }, kind)
    }
    if (options.alsoDashed) for (const s of options.alsoDashed) whole(s, CODE.dashed)
  }

  private readonly stops = new Map<boolean, StopEnd[]>()

  /**
   * The ends where an edge stops (nothing carries on past it in its direction: a wall face at a
   * door, a line short of a wall; a fill's corner counts), of solid pieces and wall faces (a dashed
   * line's own gaps are no gaps, nor a structural dashed line's or a match line's, drawn whole),
   * over the page, once per `dashed`.
   */
  private stopEnds(dashed: boolean): StopEnd[] {
    const known = this.stops.get(dashed)
    if (known) return known
    const c = this.linework.coords
    const join = REGION_CLOSING.joinMm
    const usable = (s: number) => !!this.kind[s] && (this.kind[s] !== CODE.dashed || dashed)
    const matchOf = new Map<number, MatchLine>()
    for (const line of this.matchLines) for (const s of line.segments) matchOf.set(s, line)
    const ends: StopEnd[] = []
    // The ends of a door's opening are closed by its jamb line.
    const jambEnds = this.doors.flatMap((door) => {
      const r =
        PDF_ROOM_CLASSES.doorClosedEndShare * Math.max(...door.leaves.map((l) => l.radiusMm))
      return [
        { p: door.jamb.a, r },
        { p: door.jamb.b, r },
      ]
    })
    const closedByDoor = (p: Point2) => jambEnds.some((end) => distance(end.p, p) <= end.r)
    for (let s = 0; s < this.linework.segmentCount; s++) {
      if (!usable(s) || this.kind[s] === CODE.dashed) continue
      if (this.classes[s] === EDGE_CLASS.structuralDashed) continue
      const a = { x: c[4 * s], y: c[4 * s + 1] }
      const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
      const length = distance(a, b)
      if (length < 1) continue
      const match = this.kind[s] === CODE.match ? matchOf.get(s) : undefined
      for (const [p, q] of [
        [a, b],
        [b, a],
      ] as const) {
        const dir = { x: (p.x - q.x) / length, y: (p.y - q.y) / length }
        const past = { x: p.x + dir.x * 3 * join, y: p.y + dir.y * 3 * join }
        if (match && toSegment(past, match.a, match.b).d <= join) continue
        const continued = this.index
          .query(padBox({ minX: past.x, minY: past.y, maxX: past.x, maxY: past.y }, join))
          .some(
            (t) =>
              t !== s &&
              usable(t) &&
              toSegment(
                past,
                { x: c[4 * t], y: c[4 * t + 1] },
                { x: c[4 * t + 2], y: c[4 * t + 3] },
              ).d <= join,
          )
        if (!continued && !(jambEnds.length && closedByDoor(p))) ends.push({ p, dir, s })
      }
    }
    this.stops.set(dashed, ends)
    return ends
  }

  /** The drawn geometry of edge `t` as a ray meets it: a dashed line's whole joined line. */
  private edgeLine(t: number): { a: Point2; b: Point2 } {
    const lw = this.linework
    const l = lw.segmentLines[t]
    const cls = this.classes[t]
    if (l >= 0 && (cls === EDGE_CLASS.structuralDashed || cls === EDGE_CLASS.dashed)) {
      const L = lw.lines
      return { a: { x: L[4 * l], y: L[4 * l + 1] }, b: { x: L[4 * l + 2], y: L[4 * l + 3] } }
    }
    const c = lw.coords
    return { a: { x: c[4 * t], y: c[4 * t + 1] }, b: { x: c[4 * t + 2], y: c[4 * t + 3] } }
  }

  /**
   * Extensions: each end in the window where a structural line or a wall face stops, carried on
   * along its direction to the first edge within `maxMm`, as Trim/Extend would.
   */
  extensions(
    box: PdfBox,
    maxMm: number,
    options: { dashed: boolean; skip?: ReadonlySet<number> },
  ): { a: Point2; b: Point2; end: StopEnd }[] {
    const join = REGION_CLOSING.joinMm
    const ends = this.stopEnds(options.dashed).filter(
      (end) => holds(box, end.p) && !options.skip?.has(end.s),
    )
    if (ends.length > 20000) return []
    const out: { a: Point2; b: Point2; end: StopEnd }[] = []
    const cacheKey = `${maxMm}|${options.dashed}`
    let cache = this.hits.get(cacheKey)
    if (!cache) {
      cache = new Map()
      this.hits.set(cacheKey, cache)
    }
    for (const end of ends) {
      // The first edge along the ray, kept per end (unless the caller skips it now).
      const known = cache.get(end)
      if (known && !(known.t >= 0 && options.skip?.has(known.t))) {
        if (known.t >= 0)
          out.push({
            a: end.p,
            b: { x: end.p.x + end.dir.x * known.u, y: end.p.y + end.dir.y * known.u },
            end,
          })
        continue
      }
      const far = { x: end.p.x + end.dir.x * maxMm, y: end.p.y + end.dir.y * maxMm }
      let best = Infinity
      let bestT = -1
      for (const t of this.index.query(padBox(pointsBox([end.p, far]), join))) {
        if (t === end.s || !this.kind[t] || options.skip?.has(t)) continue
        if (this.kind[t] === CODE.dashed && !options.dashed) continue
        const { a, b } = this.edgeLine(t)
        const sx = b.x - a.x
        const sy = b.y - a.y
        const den = end.dir.x * sy - end.dir.y * sx
        const sl = Math.hypot(sx, sy)
        if (sl < 1e-9 || Math.abs(den) / sl < 0.05) continue
        const qx = a.x - end.p.x
        const qy = a.y - end.p.y
        const u = (qx * sy - qy * sx) / den
        const v = (qx * end.dir.y - qy * end.dir.x) / den
        const slack = join / sl
        if (v < -slack || v > 1 + slack) continue
        if (u < 1.5 * join || u > maxMm || u >= best) continue
        best = u
        bestT = t
      }
      cache.set(end, { t: bestT, u: best })
      if (best < Infinity)
        out.push({
          a: end.p,
          b: { x: end.p.x + end.dir.x * best, y: end.p.y + end.dir.y * best },
          end,
        })
    }
    return out
  }

  /** Per gap size and dashed mode, each stopped end's first edge along its ray (`extensions`). */
  private readonly hits = new Map<string, Map<StopEnd, { t: number; u: number }>>()

  private readonly orthogonal = new Map<string, number[] | null>()

  /**
   * The window's two directions (radians, 0 to π) when its edges lie mostly along them
   * (`PDF_REGION_SYMBOLS.orthogonalShare` within `orthogonalDeg`), else null.
   */
  directions(box: PdfBox): number[] | null {
    const key = `${box.minX},${box.minY},${box.maxX},${box.maxY}`
    if (this.orthogonal.has(key)) return this.orthogonal.get(key)!
    const bins = new Float64Array(180)
    const c = this.linework.coords
    let total = 0
    for (const s of this.index.query(box)) {
      if (!this.kind[s] || this.linework.segmentFlags[s] & LINEWORK_CURVE) continue
      const dx = c[4 * s + 2] - c[4 * s]
      const dy = c[4 * s + 3] - c[4 * s + 1]
      const length = Math.hypot(dx, dy)
      if (length < 0.5) continue
      const deg = ((((Math.atan2(dy, dx) * 180) / Math.PI) % 180) + 180) % 180
      bins[Math.round(deg) % 180] += length
      total += length
    }
    let out: number[] | null = null
    if (total > 0) {
      const tol = PDF_REGION_SYMBOLS.orthogonalDeg
      const around = (d: number) => {
        let sum = 0
        for (let k = -tol; k <= tol; k++) sum += bins[(d + k + 180) % 180]
        return sum
      }
      let first = 0
      for (let d = 1; d < 180; d++) if (around(d) > around(first)) first = d
      let second = -1
      for (let d = 0; d < 180; d++) {
        const off = Math.min(Math.abs(d - first), 180 - Math.abs(d - first))
        if (off <= 2 * tol) continue
        if (second < 0 || around(d) > around(second)) second = d
      }
      const share = (around(first) + (second >= 0 ? around(second) : 0)) / total
      if (share >= PDF_REGION_SYMBOLS.orthogonalShare)
        out = [first, ...(second >= 0 ? [second] : [])].map((d) => (d * Math.PI) / 180)
    }
    this.orthogonal.set(key, out)
    return out
  }

  /** Whether direction `v` lies more than `diagonalChordDeg` off each of `dirs`. */
  private diagonal(v: Point2, dirs: readonly number[]): boolean {
    const limit = (PDF_REGION_SYMBOLS.diagonalChordDeg * Math.PI) / 180
    const angle = ((Math.atan2(v.y, v.x) % Math.PI) + Math.PI) % Math.PI
    return dirs.every((d) => {
      const off = Math.abs(angle - d)
      return Math.min(off, Math.PI - off) > limit
    })
  }

  /** Whether a diagonal edge (off `dirs`) ends at `p`. */
  private diagonalAt(p: Point2, dirs: readonly number[]): boolean {
    const c = this.linework.coords
    const join = REGION_CLOSING.joinMm
    for (const t of this.index.query(
      padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, join),
    )) {
      if (!this.kind[t]) continue
      const a = { x: c[4 * t], y: c[4 * t + 1] }
      const b = { x: c[4 * t + 2], y: c[4 * t + 3] }
      if (distance(a, p) > join && distance(b, p) > join) continue
      if (distance(a, b) < 0.5) continue
      if (this.diagonal({ x: b.x - a.x, y: b.y - a.y }, dirs)) return true
    }
    return false
  }

  /**
   * Chords over the gaps in the raster's window: pairs of free ends (an end no other edge touches)
   * at most `maxMm` apart, across from each other along one of the two pieces; ends of structural
   * edges only (annotation and symbols are no edges), never across text, and on a window drawn
   * along two directions none more than `diagonalChordDeg` off both unless a diagonal edge ends at
   * one of its ends. `skipEnds`: ends extended already.
   */
  chords(
    box: PdfBox,
    maxMm: number,
    options: { dashed: boolean; skip?: ReadonlySet<number>; skipEnds?: ReadonlySet<StopEnd> },
  ): { a: Point2; b: Point2 }[] {
    const join = REGION_CLOSING.joinMm
    const ends = this.stopEnds(options.dashed).filter(
      (end) => holds(box, end.p) && !options.skip?.has(end.s) && !options.skipEnds?.has(end),
    )
    if (ends.length > 20000) return []
    const dirs = this.directions(box)
    // Ends by cells `maxMm` wide: each end looks at its own and the neighbouring cells.
    const cells = new Map<string, number[]>()
    const cellOf = (p: Point2) => `${Math.floor(p.x / maxMm)},${Math.floor(p.y / maxMm)}`
    ends.forEach((end, i) => {
      const key = cellOf(end.p)
      const list = cells.get(key)
      if (list) list.push(i)
      else cells.set(key, [i])
    })
    const chords: { a: Point2; b: Point2 }[] = []
    const used = new Set<number>()
    const cos30 = Math.cos(Math.PI / 6)
    ends.forEach((end, i) => {
      if (used.has(i)) return
      let best = -1
      let bestD = Infinity
      const cx = Math.floor(end.p.x / maxMm)
      const cy = Math.floor(end.p.y / maxMm)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const k of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
            const other = ends[k]
            if (k === i || used.has(k) || other.s === end.s) continue
            const d = distance(end.p, other.p)
            if (d < join || d > maxMm || d >= bestD) continue
            const v = { x: (other.p.x - end.p.x) / d, y: (other.p.y - end.p.y) / d }
            // Along one of the pieces (a wall face continuing past a door), facing each other.
            const along =
              v.x * end.dir.x + v.y * end.dir.y > cos30 ||
              -(v.x * other.dir.x + v.y * other.dir.y) > cos30
            if (!along) continue
            if (
              dirs &&
              this.diagonal(v, dirs) &&
              !this.diagonalAt(end.p, dirs) &&
              !this.diagonalAt(other.p, dirs)
            )
              continue
            if (this.crossesText(end.p, other.p)) continue
            best = k
            bestD = d
          }
      if (best >= 0) {
        used.add(i)
        used.add(best)
        chords.push({ a: end.p, b: ends[best].p })
      }
    })
    return chords
  }
}

/** The 10 mm cells a box covers, or every phrase's (`['*']`) for a very large box. */
function cellKeys(box: PdfBox): string[] {
  const c0 = Math.floor(box.minX / 10)
  const c1 = Math.floor(box.maxX / 10)
  const r0 = Math.floor(box.minY / 10)
  const r1 = Math.floor(box.maxY / 10)
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > 4096) return ['*']
  const out: string[] = []
  for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) out.push(`${c},${r}`)
  return out
}

/** Where the lines through two segments cross (within both, a little past their ends), or null. */
function lineCrossing(p: { a: Point2; b: Point2 }, q: { a: Point2; b: Point2 }): Point2 | null {
  const rx = p.b.x - p.a.x
  const ry = p.b.y - p.a.y
  const sx = q.b.x - q.a.x
  const sy = q.b.y - q.a.y
  const den = rx * sy - ry * sx
  const lp = Math.hypot(rx, ry)
  const lq = Math.hypot(sx, sy)
  if (lp < 1e-9 || lq < 1e-9 || Math.abs(den) / (lp * lq) < 0.17) return null
  const t = ((q.a.x - p.a.x) * sy - (q.a.y - p.a.y) * sx) / den
  const u = ((q.a.x - p.a.x) * ry - (q.a.y - p.a.y) * rx) / den
  const slackP = 0.5 / lp
  const slackQ = 0.5 / lq
  if (t < -slackP || t > 1 + slackP || u < -slackQ || u > 1 + slackQ) return null
  return { x: p.a.x + t * rx, y: p.a.y + t * ry }
}

const isWhite = (color: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  return !!m && [m[1], m[2], m[3]].every((h) => Number.parseInt(h, 16) >= 0xf0)
}

// ── Regions ──────────────────────────────────────────────────────────────────────────────────

interface Closed {
  candidate: RegionCandidate
  mask: Uint8Array
  raster: RegionRaster
}

/** The heads of a callout's arrows. */
const headsOf = (callout: RegionCallout): CalloutArrowHead[] =>
  callout.arrows.flatMap((arrow) => arrow.heads.filter((head): head is CalloutArrowHead => !!head))

/** The edge kinds along a mask's boundary (those with at least 5 % of its edge cells). */
function closedByOf(raster: RegionRaster, mask: Uint8Array): EdgeKind[] {
  const counts = KIND_OF_CODE.map(() => 0)
  const { cols, rows, walls } = raster
  let total = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const c = i % cols
    const r = (i - c) / cols
    for (const k of [
      c > 0 ? i - 1 : -1,
      c < cols - 1 ? i + 1 : -1,
      r > 0 ? i - cols : -1,
      r < rows - 1 ? i + cols : -1,
    ]) {
      if (k < 0 || !walls[k]) continue
      counts[walls[k]]++
      total++
    }
  }
  return total
    ? (KIND_OF_CODE.map((kind, code) =>
        kind && counts[code] >= 0.05 * total ? kind : null,
      ).filter(Boolean) as EdgeKind[])
    : []
}

/** Where a mask meets its raster's border, up to four points (a leak). */
function leaksOf(raster: RegionRaster, mask: Uint8Array): Point2[] {
  const out: Point2[] = []
  const { cols, rows } = raster
  const step = Math.max(1, Math.floor((cols + rows) / 40))
  const at = (c: number, r: number) => {
    if (mask[r * cols + c] && out.length < 4) {
      const p = raster.centre(c, r)
      if (!out.some((q) => distance(p, q) < 20)) out.push(p)
    }
  }
  for (let c = 0; c < cols; c += step) {
    at(c, 0)
    at(c, rows - 1)
  }
  for (let r = 0; r < rows; r += step) {
    at(0, r)
    at(cols - 1, r)
  }
  return out
}

/** The region of the callout from `seed` in `window` (see the file comment). */
function closeRegion(
  edges: PageEdges,
  callout: RegionCallout,
  seed: Point2,
  window: PdfBox,
  options: {
    dashed: boolean
    ratio: number | null
    skip: ReadonlySet<number>
    /** False: no chords over gaps (a larger window is tried first, R9). */
    chords?: boolean
    /**
     * Chords up to this long, real mm (default `REGION_CLOSING.maxChordRealMm`), drawn even when
     * the face closes without them (Pick region's Close gaps, asked for by the user).
     */
    maxChordRealMm?: number
    /** Edges drawn by the user for this pick (Pick region's Draw edge, R7). */
    extra?: readonly { a: Point2; b: Point2 }[]
  },
): Closed | null {
  const raster = new RegionRaster(window, REGION_CLOSING.cellMm)
  // Dashed lines a head or the dot lands on are edges of this callout.
  const touched = new Set<number>()
  if (!options.dashed) {
    const points = [
      ...headsOf(callout).flatMap((head) => [head.at, head.base]),
      ...(callout.dot ? [callout.dot] : []),
    ]
    for (const p of points)
      for (const s of edges.dashedAt(p, REGION_CLOSING.dashTouchMm)) touched.add(s)
  }
  // The dot's own circle is no edge (the region is flooded from inside it).
  const skip = new Set(options.skip)
  if (callout.dot) for (const s of edges.dotSegments(callout.dot)) skip.add(s)
  edges.draw(raster, { dashed: options.dashed, alsoDashed: touched, skip })
  for (const edge of options.extra ?? []) raster.segment(edge.a, edge.b, CODE.line)
  const seedCell = (p: Point2) => {
    const i = raster.at(p)
    if (i >= 0 && !raster.walls[i]) return i
    // The dot on a line: the nearest free cell around it.
    for (let r = 1; r <= 4; r++)
      for (let dr = -r; dr <= r; dr++)
        for (let dc = -r; dc <= r; dc++) {
          const k = raster.at({ x: p.x + dc * raster.cell, y: p.y + dr * raster.cell })
          if (k >= 0 && !raster.walls[k]) return k
        }
    return -1
  }
  const cell = seedCell(seed)
  let flood = raster.flood(cell)
  if (!flood) return null
  const chords: { a: Point2; b: Point2 }[] = []
  const extensions: { a: Point2; b: Point2 }[] = []
  if ((flood.border || options.maxChordRealMm !== undefined) && options.chords !== false) {
    const maxMm =
      options.ratio && options.ratio > 0
        ? (options.maxChordRealMm ?? REGION_CLOSING.maxChordRealMm) / options.ratio
        : REGION_CLOSING.maxChordMm
    // Lines that stop are extended first; chords only where it still leaks.
    const extended = edges.extensions(window, maxMm, { dashed: options.dashed, skip })
    for (const line of extended) raster.segment(line.a, line.b, CODE.chord)
    flood = raster.flood(seedCell(seed))
    if (!flood) return null
    let found: { a: Point2; b: Point2 }[] = []
    if (flood.border || options.maxChordRealMm !== undefined) {
      found = edges.chords(window, maxMm, {
        dashed: options.dashed,
        skip,
        skipEnds: new Set(extended.map((line) => line.end)),
      })
      for (const chord of found) raster.segment(chord.a, chord.b, CODE.chord)
      flood = raster.flood(seedCell(seed))
      if (!flood) return null
    }
    // Only the chords and extensions along the region's boundary are reported.
    const along = (line: { a: Point2; b: Point2 }) =>
      raster.holds(flood!.mask, { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }, 2)
    for (const chord of found) if (along(chord)) chords.push(chord)
    for (const line of extended) if (along(line)) extensions.push({ a: line.a, b: line.b })
  }
  const heads = headsOf(callout)
  const r = Math.max(1, Math.ceil(REGION_CLOSING.landMm / raster.cell))
  const landedCount = heads.filter(
    (head) =>
      raster.nearEdge(flood!.mask, head.at, r) || raster.nearEdge(flood!.mask, head.base, r),
  ).length
  let samples = 0
  let inside = 0
  for (const arrow of callout.arrows) {
    for (let t = 0.1; t < 0.95; t += 0.1) {
      samples++
      const p = {
        x: arrow.a.x + (arrow.b.x - arrow.a.x) * t,
        y: arrow.a.y + (arrow.b.y - arrow.a.y) * t,
      }
      if (raster.holds(flood.mask, p, 2) || !holds(window, p)) inside++
    }
  }
  const open = flood.border
  const continues = edges.matchLines
    .filter((line) => {
      for (let t = 0; t <= 1; t += 1 / 64) {
        const p = {
          x: line.a.x + (line.b.x - line.a.x) * t,
          y: line.a.y + (line.b.y - line.a.y) * t,
        }
        if (holds(window, p) && raster.nearEdge(flood!.mask, p, 3)) return true
      }
      return false
    })
    .map((line) => ({ sheet: line.sheet }))
  const outline = open
    ? []
    : traceOutline(edges, raster, raster.tidy(flood.mask, seedCell(seed)), skip)
  const areaMm2 = open ? 0 : Math.abs(ringArea(outline))
  return {
    mask: flood.mask,
    raster,
    candidate: {
      outline,
      status: open ? 'open' : 'closed',
      closedBy: closedByOf(raster, flood.mask),
      chords,
      extensions,
      gaps: open ? leaksOf(raster, flood.mask) : [],
      landed: heads.length ? landedCount / heads.length : null,
      inside: samples ? inside / samples : null,
      areaMm2,
      continues,
    },
  }
}

/**
 * A mask's outline as a simple ring: traced, simplified and snapped onto the drawing; where that
 * makes it cross or touch itself (a narrow neck, a snap across a gap), less snapped and less
 * simplified, the first simple one.
 */
function traceOutline(
  edges: PageEdges,
  raster: RegionRaster,
  mask: Uint8Array,
  skip?: ReadonlySet<number>,
): Point2[] {
  let last: Point2[] = []
  for (const [tolerance, snap] of [
    [1.2, true],
    [1.2, false],
    [0.7, false],
    [0.45, false],
  ] as const) {
    const traced = raster.outline(mask, tolerance)
    last = cleanRing(snap ? edges.snap(traced, raster.cell, skip) : traced)
    if (simpleRing(last, 1e-3)) return last
  }
  return last
}

/** Whether a region's real area is plausible (`REGION_CLOSING`). */
function plausible(areaMm2: number, ratio: number | null): boolean {
  if (!ratio || ratio <= 0) return areaMm2 > 4
  const real = areaMm2 * ratio * ratio
  return real >= REGION_CLOSING.minRealAreaMm2 && real <= REGION_CLOSING.maxRealAreaMm2
}

/**
 * A callout's confidence: the product of its words' certainty, a leader to a dot, the share of
 * arrowheads landing, the chords (fewer better) and whether the arrows lie in the face; mats at
 * most medium, open regions low.
 */
export function regionConfidence(
  callout: RegionCallout,
  candidate: RegionCandidate | null,
): number {
  let value = callout.certainty * (callout.dotDrawn ? 1 : 0.7)
  if (!candidate) return round2(value * 0.2)
  if (candidate.landed !== null) value *= 0.5 + 0.5 * candidate.landed
  if (candidate.inside !== null) value *= candidate.inside >= 0.7 ? 1 : 0.7
  value *= Math.max(0.6, 0.92 ** candidate.chords.length)
  if (callout.role === 'mat') value = Math.min(value * 0.85, 0.75)
  if (callout.inFace) value = Math.min(value, 0.65)
  if (candidate.status === 'open') value = Math.min(value * 0.4, 0.35)
  return round2(value)
}

const round2 = (value: number) => Math.round(value * 100) / 100

/**
 * The windows a callout's region is looked for in, smallest first: its view cut to its arrows'
 * extent, then that grown twice, then the whole view (R9).
 */
function windowsOf(callout: RegionCallout, input: RegionsInput, page: PdfBox): PdfBox[] {
  const dot = callout.dot!
  const view = viewWindow(dot, input, page)
  const ends = callout.arrows.flatMap((arrow) => [arrow.a, arrow.b])
  if (!ends.length) return [view]
  const box = pointsBox([...ends, dot])
  const pad = Math.max(
    REGION_CLOSING.minPadMm,
    REGION_CLOSING.padShare * Math.max(box.maxX - box.minX, box.maxY - box.minY),
  )
  const out: PdfBox[] = []
  for (const factor of REGION_CLOSING.windowGrowth) {
    const next = meet(view, padBox(box, pad * factor)) ?? view
    if (!out.some((w) => sameBox(w, next))) out.push(next)
  }
  if (!out.some((w) => sameBox(w, view))) out.push(view)
  return out
}

/** The smallest view holding `p`, else the page without its title block (also the face map's). */
export function viewWindow(
  p: Point2,
  input: Pick<RegionsInput, 'views' | 'titleBlockMm'>,
  page: PdfBox,
): PdfBox {
  const views = (input.views ?? [])
    .filter((view) => holds(view.boxMm, p))
    .sort((a, b) => area(a.boxMm) - area(b.boxMm))
  let window = views[0]?.boxMm ?? page
  if (input.titleBlockMm && !views.length) {
    // The page without the title block: the side of the page away from it.
    const t = input.titleBlockMm
    if (t.minX > (page.minX + page.maxX) / 2)
      window = { ...window, maxX: Math.min(window.maxX, t.minX) }
    else if (t.maxY < (page.minY + page.maxY) / 2)
      window = { ...window, minY: Math.max(window.minY, t.maxY) }
  }
  return window
}

const sameBox = (a: PdfBox, b: PdfBox) =>
  a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY

const area = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)

/** The region candidates of one callout (see the file comment). */
function candidatesOf(
  edges: PageEdges,
  callout: RegionCallout,
  input: RegionsInput,
  page: PdfBox,
  skip: ReadonlySet<number>,
): RegionCandidate[] {
  if (!callout.dot || callout.role === 'ignore') return []
  const dot = callout.dot
  const ratio = input.ratioAt?.(dot) ?? null
  const windows = windowsOf(callout, input, page)
  const window = windows[0]
  if (callout.role === 'mat' && !callout.arrows.length && !callout.inFace) {
    // Faces around the dot, ranked by the side of the text.
    const text = boxCenter(callout.boxMm)
    const toText = { x: text.x - dot.x, y: text.y - dot.y }
    const toTextLength = Math.hypot(toText.x, toText.y) || 1
    const found: { closed: Closed; score: number }[] = []
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 + Math.PI / 8
      const seed = {
        x: dot.x + Math.cos(a) * REGION_CLOSING.seedMm,
        y: dot.y + Math.sin(a) * REGION_CLOSING.seedMm,
      }
      if (found.some((item) => item.closed.raster.holds(item.closed.mask, seed))) continue
      const closed = closeRegion(edges, callout, seed, window, { dashed: true, ratio, skip })
      if (!closed || closed.candidate.status === 'open') continue
      if (!plausible(closed.candidate.areaMm2, ratio)) continue
      if (found.some((item) => item.closed.raster.holds(item.closed.mask, seed))) continue
      // A face holding the callout's own text comes last: a leader points out of it.
      const score =
        (Math.cos(a) * toText.x + Math.sin(a) * toText.y) / toTextLength -
        (ringHolds(closed.candidate.outline, text) ? 2 : 0)
      found.push({ closed, score })
    }
    found.sort((x, y) => y.score - x.score)
    return found.slice(0, REGION_CLOSING.maxCandidates).map((item) => item.closed.candidate)
  }
  const closed = closeRegion(edges, callout, dot, window, {
    dashed: callout.role === 'mat',
    ratio,
    skip,
  })
  const heads = headsOf(callout)
  const fallback = (
    gaps: Point2[],
    chords: RegionCandidate['chords'],
    extensions: RegionCandidate['extensions'] = [],
  ): RegionCandidate[] => {
    if (!heads.length) return []
    const box = pointsBox([...heads.map((head) => head.at), dot])
    if (box.maxX - box.minX < 1 && box.maxY - box.minY < 1) return []
    // One arrow only: a band along it as wide as… nothing is known; the arrow's own box.
    const outline = [
      { x: box.minX, y: box.minY },
      { x: box.maxX, y: box.minY },
      { x: box.maxX, y: box.maxY },
      { x: box.minX, y: box.maxY },
    ]
    return [
      {
        outline,
        status: 'open',
        closedBy: [],
        chords,
        extensions,
        gaps,
        landed: null,
        inside: null,
        areaMm2: Math.abs(ringArea(outline)),
        continues: [],
      },
    ]
  }
  const fails = (c: RegionCandidate) =>
    c.status === 'open' ||
    !plausible(c.areaMm2, ratio) ||
    (c.inside !== null && c.inside < 0.5) ||
    (c.landed !== null && c.landed < 0.25)
  if (closed && !fails(closed.candidate)) return [closed.candidate]
  // A leader ending on a line or a corner without a dot (a framed tag's leader to a column): the
  // face it comes from, a little back along its last piece.
  if (!callout.dotDrawn && callout.leader.length >= 2) {
    const tip = callout.leader[callout.leader.length - 1]
    const from = callout.leader[callout.leader.length - 2]
    const length = distance(tip, from)
    if (length > 1) {
      const back = Math.min(1, length / 2)
      const seed = {
        x: tip.x + ((from.x - tip.x) / length) * back,
        y: tip.y + ((from.y - tip.y) / length) * back,
      }
      const tried = closeRegion(edges, callout, seed, window, {
        dashed: callout.role === 'mat',
        ratio,
        skip,
      })
      if (tried && !fails(tried.candidate)) return [tried.candidate]
    }
  }
  // It leaks or fails in the arrows' window: larger windows, without chords (R9), taken only when
  // the arrows say the face is theirs (heads landing on it, shafts inside).
  for (const larger of windows.slice(1)) {
    const tried = closeRegion(edges, callout, dot, larger, {
      dashed: callout.role === 'mat',
      ratio,
      skip,
      chords: false,
    })
    if (!tried || tried.candidate.status === 'open') continue
    const c = tried.candidate
    if (!fails(c) && (c.landed ?? 0) >= REGION_CLOSING.grownLanded && (c.inside ?? 0) >= 0.7)
      return [c]
    break
  }
  if (!closed) return fallback([], [])
  const c = closed.candidate
  return fallback(c.status === 'open' ? c.gaps : [], c.chords, c.extensions)
}

// ── Openings ─────────────────────────────────────────────────────────────────────────────────

const OFF_AXIS = Math.sin((OPENING_SEARCH.offAxisDeg * Math.PI) / 180)
const MIN_CROSS = Math.sin((OPENING_SEARCH.minCrossDeg * Math.PI) / 180)

/** Where strokes p and q cross inside both, or null. */
function crossing(p: Stroke, q: Stroke): { at: Point2; t: number; u: number } | null {
  const rx = p.b.x - p.a.x
  const ry = p.b.y - p.a.y
  const sx = q.b.x - q.a.x
  const sy = q.b.y - q.a.y
  const den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-12) return null
  const t = ((q.a.x - p.a.x) * sy - (q.a.y - p.a.y) * sx) / den
  const u = ((q.a.x - p.a.x) * ry - (q.a.y - p.a.y) * rx) / den
  if (t <= 0.04 || t >= 0.96 || u <= 0.04 || u >= 0.96) return null
  return { at: { x: p.a.x + t * rx, y: p.a.y + t * ry }, t, u }
}

interface FoundX {
  outline: Point2[]
  diagonals: { a: Point2; b: Point2 }[]
  /** The segments of the diagonals. */
  segments: number[]
  mask: Uint8Array
  raster: RegionRaster
  box: PdfBox
}

/** The X'd faces of a page, before kinds, and whether the pair budget ran out (see the file comment). */
function crossedFaces(
  edges: PageEdges,
  area?: PdfBox | null,
  exclude?: PdfBox | null,
): { faces: FoundX[]; truncated: boolean } {
  const s = OPENING_SEARCH
  const filtered = edges.strokes.filter((stroke) => {
    const dx = stroke.b.x - stroke.a.x
    const dy = stroke.b.y - stroke.a.y
    const length = Math.hypot(dx, dy)
    if (length < s.minDiagonalMm) return false
    if (Math.abs(dx) / length < OFF_AXIS || Math.abs(dy) / length < OFF_AXIS) return false
    // Solid strokes only (an X's diagonal may have been taken for an arrow or a dimension line:
    // those are left out of the edges, not of the diagonals).
    if (
      stroke.segments.some(
        (seg) => edges.kind[seg] === CODE.dashed || edges.kind[seg] === CODE.wall,
      )
    )
      return false
    const m = { x: (stroke.a.x + stroke.b.x) / 2, y: (stroke.a.y + stroke.b.y) / 2 }
    if (area && !holds(area, m)) return false
    if (exclude && holds(exclude, m)) return false
    return true
  })
  const candidates = spreadOverTiles(filtered, s.budgetTiles)
  const grid = new LineGrid(candidates, 10)
  const found: (FoundX & { order: number })[] = []
  let pairs = 0
  const taken = new Set<number>()
  let i = 0
  for (; i < candidates.length && pairs < s.maxPairs; i++) {
    if (taken.has(i)) continue
    const p = candidates[i]
    for (const k of grid.query({
      minX: Math.min(p.a.x, p.b.x),
      minY: Math.min(p.a.y, p.b.y),
      maxX: Math.max(p.a.x, p.b.x),
      maxY: Math.max(p.a.y, p.b.y),
    })) {
      if (k <= i || taken.has(k) || taken.has(i)) continue
      const q = candidates[k]
      const lp = distance(p.a, p.b)
      const lq = distance(q.a, q.b)
      const sin =
        Math.abs((p.b.x - p.a.x) * (q.b.y - q.a.y) - (p.b.y - p.a.y) * (q.b.x - q.a.x)) / (lp * lq)
      if (sin < MIN_CROSS) continue
      const cross = crossing(p, q)
      if (!cross) continue
      // Already inside an opening found (a third stroke of the same X, a nested one).
      if (found.some((f) => f.raster.holds(f.mask, cross.at))) continue
      pairs++
      const ends = [p.a, p.b, q.a, q.b]
      const box = pointsBox(ends)
      // An arrowhead's crossing sides are no X.
      if (Math.min(box.maxX - box.minX, box.maxY - box.minY) < s.minDiagonalMm * 0.7) continue
      const skip = new Set([...p.segments, ...q.segments])
      const span = (b: PdfBox) => Math.max(b.maxX - b.minX, b.maxY - b.minY)
      const baseCell = Math.min(0.2, Math.max(0.05, Math.max(lp, lq) / 400))
      /** The face holding the crossing in a raster `padFactor` X spans around it. */
      const faceIn = (padFactor: number, cellMm: number) => {
        const pad = Math.max(3, padFactor * span(box))
        const raster = new RegionRaster(padBox(box, pad), cellMm)
        edges.draw(raster, { dashed: false, skip })
        const seed = raster.at(cross.at)
        // A face that leaks is dropped: its flood stops at the raster's border.
        const flood = raster.flood(seed, { stopAtBorder: true })
        if (!flood) return { raster, leaks: false, face: null }
        if (flood.border) return { raster, leaks: true, face: null }
        // Long diagonals are drawn less exactly to their corners: 3 % of their length.
        const r = Math.max(1, Math.ceil(Math.max(s.endMm, 0.03 * Math.max(lp, lq)) / raster.cell))
        if (!ends.every((end) => raster.nearEdge(flood.mask, end, r)))
          return { raster, leaks: false, face: null }
        const outline = traceOutline(edges, raster, raster.tidy(flood.mask, seed), skip)
        return { raster, leaks: false, face: outline.length >= 3 ? { outline, flood, seed } : null }
      }
      /**
       * The face is no box, and the X spans its width where it crosses one way while the face runs
       * on the other way (an L's leg; an X filling a box of its own that opens aside is no leg).
       */
      const inLeg = (raster: RegionRaster, mask: Uint8Array, seed: number, outline: Point2[]) => {
        const faceBox = pointsBox(outline)
        const boxed = (faceBox.maxX - faceBox.minX) * (faceBox.maxY - faceBox.minY)
        if (Math.abs(ringArea(outline)) > s.legMaxFill * boxed) return false
        const run = maskRuns(raster, mask, seed)
        const w = box.maxX - box.minX
        const h = box.maxY - box.minY
        const slack = 2 * s.endMm
        return (
          (run.w <= w + slack && run.h >= s.legRunOn * h) ||
          (run.h <= h + slack && run.w >= s.legRunOn * w)
        )
      }
      let read = faceIn(1.2, baseCell)
      let raster = read.raster
      let outline: Point2[] = []
      let mask: Uint8Array | null = null
      if (read.face) {
        // The X spans a good part of the face (several X's may share one face: a box of two
        // shafts with no line between them), or the width of the leg of an L it lies in.
        const { outline: face, flood, seed } = read.face
        if (span(box) >= 0.3 * span(pointsBox(face)) || inLeg(raster, flood.mask, seed, face)) {
          outline = face
          mask = flood.mask
        }
      } else if (read.leaks) {
        // The face runs out of the raster: an L whose other leg runs on, read in a wider one.
        read = faceIn(s.legPadFactor, 3 * baseCell)
        const face = read.face
        if (face && inLeg(read.raster, face.flood.mask, face.seed, face.outline)) {
          raster = read.raster
          outline = face.outline
          mask = face.flood.mask
        }
      }
      if (!mask) {
        // The face leaks (a side drawn dashed, a beam under it): the quadrilateral of the X's
        // ends, when its sides are drawn (any style).
        const corners = [p.a, q.a, p.b, q.b]
        const covers = corners.map((a, c) => sideCover(edges.index, a, corners[(c + 1) % 4], skip))
        if (
          covers.filter((cover) => cover >= 0.7).length < 3 ||
          covers.some((cover) => cover < 0.4) ||
          covers.reduce((x, y) => x + y, 0) / 4 < 0.8
        )
          continue
        outline = ringArea(corners) < 0 ? [...corners].reverse() : corners
        mask = new Uint8Array(raster.cols * raster.rows)
        for (let rr = 0; rr < raster.rows; rr++)
          for (let cc = 0; cc < raster.cols; cc++)
            if (ringHolds(outline, raster.centre(cc, rr))) mask[rr * raster.cols + cc] = 1
      }
      taken.add(i)
      taken.add(k)
      found.push({
        order: candidates[i].order,
        outline,
        diagonals: [
          { a: p.a, b: p.b },
          { a: q.a, b: q.b },
        ],
        segments: [...p.segments, ...q.segments],
        mask,
        raster,
        box: pointsBox(outline),
      })
      break
    }
  }
  // In the page's order again (the tiles only share out the budget).
  found.sort((a, b) => a.order - b.order)
  return {
    faces: dropContained(mergeNeighbours(edges, found)),
    truncated: i < candidates.length,
  }
}

/**
 * Strokes taken in turn from `tiles` × `tiles` tiles over their extent (by their middles), each
 * tile in the page's order, that order kept as `order`.
 */
function spreadOverTiles<T extends Stroke>(
  strokes: readonly T[],
  tiles: number,
): (T & { order: number })[] {
  if (!strokes.length) return []
  const mids = strokes.map((st) => ({ x: (st.a.x + st.b.x) / 2, y: (st.a.y + st.b.y) / 2 }))
  const b = pointsBox(mids)
  const w = Math.max(b.maxX - b.minX, 1e-9)
  const h = Math.max(b.maxY - b.minY, 1e-9)
  const lists: (T & { order: number })[][] = Array.from({ length: tiles * tiles }, () => [])
  strokes.forEach((stroke, order) => {
    const c = Math.min(tiles - 1, Math.floor(((mids[order].x - b.minX) / w) * tiles))
    const r = Math.min(tiles - 1, Math.floor(((mids[order].y - b.minY) / h) * tiles))
    lists[r * tiles + c].push({ ...stroke, order })
  })
  const out: (T & { order: number })[] = []
  for (let k = 0; out.length < strokes.length; k++)
    for (const list of lists) if (k < list.length) out.push(list[k])
  return out
}

/** The runs of a mask through cell `seed`, along x (w) and along y (h), page mm. */
function maskRuns(raster: RegionRaster, mask: Uint8Array, seed: number): { w: number; h: number } {
  const cols = raster.cols
  const c0 = seed % cols
  const r0 = (seed - c0) / cols
  let c1 = c0
  let c2 = c0
  while (c1 > 0 && mask[r0 * cols + c1 - 1]) c1--
  while (c2 < cols - 1 && mask[r0 * cols + c2 + 1]) c2++
  let r1 = r0
  let r2 = r0
  while (r1 > 0 && mask[(r1 - 1) * cols + c0]) r1--
  while (r2 < raster.rows - 1 && mask[(r2 + 1) * cols + c0]) r2++
  return { w: (c2 - c1 + 1) * raster.cell, h: (r2 - r1 + 1) * raster.cell }
}

/**
 * Faces with more than `dedupShare` of their area inside a larger face's outline dropped (a small
 * X'd box in a corner of an X'd void is not joined when it comes first), their diagonals and
 * segments kept with that face (they stay no edges).
 */
function dropContained(faces: FoundX[]): FoundX[] {
  const share = OPENING_SEARCH.dedupShare
  const areas = faces.map((face) => Math.abs(ringArea(face.outline)))
  const byArea = faces.map((_, i) => i).sort((a, b) => areas[b] - areas[a])
  const kept: number[] = []
  const into = new Map<number, number[]>()
  for (const i of byArea) {
    const face = faces[i]
    const host = kept.find((k) => {
      const other = faces[k]
      if (!meet(face.box, other.box)) return false
      // Points on a grid over the face, inside its outline (holes left by edges inside count).
      let inside = 0
      let total = 0
      const n = 40
      const w = (face.box.maxX - face.box.minX) / n
      const h = (face.box.maxY - face.box.minY) / n
      for (let r = 0; r < n; r++)
        for (let c = 0; c < n; c++) {
          const p = { x: face.box.minX + (c + 0.5) * w, y: face.box.minY + (r + 0.5) * h }
          if (!ringHolds(face.outline, p)) continue
          total++
          if (ringHolds(other.outline, p)) inside++
        }
      return total > 0 && inside > share * total
    })
    if (host === undefined) kept.push(i)
    else into.set(host, [...(into.get(host) ?? []), i])
  }
  return faces.flatMap((face, i) => {
    if (!kept.includes(i)) return []
    const joined = into.get(i)
    if (!joined) return [face]
    return [
      {
        ...face,
        diagonals: [...face.diagonals, ...joined.flatMap((k) => faces[k].diagonals)],
        segments: [...face.segments, ...joined.flatMap((k) => faces[k].segments)],
      },
    ]
  })
}

/** X'd faces with only a line between them, as one (their union traced again). */
function mergeNeighbours(edges: PageEdges, faces: FoundX[]): FoundX[] {
  const s = OPENING_SEARCH
  const parent = faces.map((_, i) => i)
  const rootOf = (i: number): number => (parent[i] === i ? i : (parent[i] = rootOf(parent[i])))
  for (let i = 0; i < faces.length; i++)
    for (let k = i + 1; k < faces.length; k++) {
      const a = faces[i]
      const b = faces[k]
      if (!meet(padBox(a.box, s.dividerMm), padBox(b.box, s.dividerMm))) continue
      // Points of b's outline within the divider's width of a's face, along a side long enough.
      const near = sidePoints(b.outline).filter((p) =>
        a.raster.holds(a.mask, p, Math.ceil(s.dividerMm / a.raster.cell)),
      )
      if (near.length < 3) continue
      const span = pointsBox(near)
      if (Math.max(span.maxX - span.minX, span.maxY - span.minY) < 2) continue
      parent[rootOf(k)] = rootOf(i)
    }
  const groups = new Map<number, FoundX[]>()
  faces.forEach((face, i) => {
    const root = rootOf(i)
    const list = groups.get(root)
    if (list) list.push(face)
    else groups.set(root, [face])
  })
  const out: FoundX[] = []
  for (const group of groups.values()) {
    if (group.length === 1) {
      out.push(group[0])
      continue
    }
    const box = padBox(
      pointsBox(
        group.flatMap((face) => [
          { x: face.box.minX, y: face.box.minY },
          { x: face.box.maxX, y: face.box.maxY },
        ]),
      ),
      2,
    )
    const raster = new RegionRaster(box, Math.min(...group.map((face) => face.raster.cell)))
    // The union: each face's cells, then the divider cells between two of them.
    const mask = new Uint8Array(raster.cols * raster.rows)
    for (let r = 0; r < raster.rows; r++)
      for (let c = 0; c < raster.cols; c++) {
        const p = raster.centre(c, r)
        if (group.some((face) => face.raster.holds(face.mask, p))) mask[r * raster.cols + c] = 1
      }
    const reach = Math.ceil(s.dividerMm / raster.cell) + 1
    const filled = mask.slice()
    for (let r = 0; r < raster.rows; r++)
      for (let c = 0; c < raster.cols; c++) {
        const i = r * raster.cols + c
        if (mask[i]) continue
        const across = (dc: number, dr: number) => {
          let a = false
          let b = false
          for (let d = 1; d <= reach; d++) {
            const c1 = c + dc * d
            const r1 = r + dr * d
            const c2 = c - dc * d
            const r2 = r - dr * d
            if (raster.inside(c1, r1) && mask[r1 * raster.cols + c1]) a = true
            if (raster.inside(c2, r2) && mask[r2 * raster.cols + c2]) b = true
          }
          return a && b
        }
        if (across(1, 0) || across(0, 1)) filled[i] = 1
      }
    out.push({
      outline: traceOutline(edges, raster, filled),
      diagonals: group.flatMap((face) => face.diagonals),
      segments: group.flatMap((face) => face.segments),
      mask: filled,
      raster,
      box: pointsBox(group.flatMap((face) => face.outline)),
    })
  }
  void edges
  return out
}

/** Points along a ring's sides, about every millimetre. */
function sidePoints(ring: readonly Point2[]): Point2[] {
  const out: Point2[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const n = Math.max(1, Math.ceil(distance(a, b)))
    for (let k = 0; k < n; k++)
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  return out
}

/**
 * Text inside an X'd face that says nothing of what it is: element marks (B14, C3), detail and
 * section references (8, S5.07), member sizes and labels (HSS, TYP, SIM), lengths and elevations.
 */
function incidental(text: string): boolean {
  const t = text.toUpperCase().replace(/\s+/g, ' ').trim()
  if (/^[A-Z]{0,3}[-.]?\d+[A-Z]?$/.test(t)) return true
  if (/^[A-Z]{1,2}\d+(?:\.\d+)+[A-Z]?$/.test(t)) return true
  if (/^(?:HSS|TYP|TYP\.|SIM|SIM\.|EQ|C\/L|CL|NTS|UNO|U\.N\.O\.)\b/.test(t)) return true
  if (/^EL\.?\s|^T\.?O\.?[SW]?\b/.test(t)) return true
  if (/^[\d\s'"/.-]+$/.test(t)) return true
  if (/^\(\d+\)/.test(t)) return true
  return false
}

const VOID_TEXT = /\b(?:OPEN|OPENING|SHAFT)\b/i
const INFILL_TEXT = /\bCONC(?:RETE)?\.?\b.*\bON\b.*\bDECK\b|\bINFILL\b|\bDECK\b/i

/** The kind of each X'd face from the text inside it and the callouts leadered into it. */
function openingsOf(
  faces: readonly FoundX[],
  runs: readonly PdfTextRun[],
  callouts: readonly RegionCallout[],
  ratioAt: RegionsInput['ratioAt'],
): ReadOpening[] {
  const phrases = textPhrases(runs)
  return faces.map((face) => {
    const inside = phrases.filter((phrase) => ringHolds(face.outline, boxCenter(phrase.box)))
    const texts = inside.map((phrase) => phrase.text.trim()).filter((t) => t && !incidental(t))
    const leadered = callouts.find(
      (callout) => callout.dot && callout.role !== 'ignore' && ringHolds(face.outline, callout.dot),
    )
    const areaMm2 = Math.abs(ringArea(face.outline))
    const centre = boxCenter(face.box)
    const ratio = ratioAt?.(centre) ?? null
    let kind: OpeningKind
    let text: string | null = null
    let confidence: number
    const infillText = texts.find((t) => INFILL_TEXT.test(t))
    const voidText = texts.find((t) => VOID_TEXT.test(t))
    if (leadered || infillText) {
      kind = 'infill'
      text = leadered?.text ?? infillText ?? null
      confidence = 0.85
    } else if (voidText) {
      kind = 'void'
      text = voidText
      confidence = 0.9
    } else if (!texts.length) {
      kind = 'void'
      confidence = 0.6
    } else {
      kind = 'unknown'
      text = texts.join(' ')
      confidence = 0.4
    }
    const large = ratio ? areaMm2 * ratio * ratio >= OPENING_SEARCH.largeVoidRealMm2 : false
    return {
      outline: face.outline,
      diagonals: face.diagonals,
      kind,
      text,
      holeKind: kind === 'void' && (voidText || large) ? 'opening' : null,
      confidence,
      areaMm2: Math.round(areaMm2 * 100) / 100,
    }
  })
}

// ── The page ─────────────────────────────────────────────────────────────────────────────────

/** Each segment's stroke width, page mm (0 when its path's style is unknown or it is only filled). */
function segmentWidths(linework: PageLinework): Float32Array {
  const out = new Float32Array(linework.segmentCount)
  const paths = linework.paths
  if (!paths) return out
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    if (!style?.stroke || style.stroke === 'none') continue
    for (let k = 0; k < paths.segmentCount[p]; k++) out[paths.firstSegment[p] + k] = style.widthMm
  }
  return out
}

/** A tick's slant against its dimension line: 25° to 65° (a tick is drawn at 45°). */
const slantedTick = (cos: number) => cos > 0.42 && cos < 0.91

/**
 * Segments that are no region edges: dimension lines with their ticks and witness lines (a slab
 * step's hatch is no dimension's ticks: its depth "2"" is not read as a dimension), gridlines,
 * every arrow shaft. With `prep`, shafts are thinner than the page's structure weight, and hatch (a
 * slab step's) is neither a shaft nor a head. A dimension line of the structure weight is one only
 * when its length checks at the scale (`high`; else it is a wall with its size beside it), and a
 * tick of that weight only when slanted across its witness point.
 */
function notEdges(
  linework: PageLinework,
  strokes: readonly Stroke[],
  runs: readonly PdfTextRun[],
  gridLines: readonly { a: Point2; b: Point2 }[],
  prep?: PagePrep,
): Set<number> {
  const parts = notEdgeParts(linework, strokes, runs, gridLines, prep)
  return new Set([...parts.arrows, ...parts.gridlines, ...parts.dimensions])
}

/** What `notEdges` finds, by kind (snap classes, `./snap-classes.ts`, keep them apart). */
export interface NotEdgeParts {
  /** Arrow shafts. */
  arrows: Set<number>
  /** Strokes along the given gridlines. */
  gridlines: Set<number>
  /** Dimension lines, and with `prep` their ticks and witness lines. */
  dimensions: Set<number>
  /** The dimension readings (none when they could not be read). */
  readings: DimensionReading[]
}

/** `notEdges` by kind (see `notEdges`). */
export function notEdgeParts(
  linework: PageLinework,
  strokes: readonly Stroke[],
  runs: readonly PdfTextRun[],
  gridLines: readonly { a: Point2; b: Point2 }[],
  prep?: PagePrep,
): NotEdgeParts {
  const parts: NotEdgeParts = {
    arrows: new Set(),
    gridlines: new Set(),
    dimensions: new Set(),
    readings: [],
  }
  let out = parts.arrows
  const grid = new LineGrid(strokes)
  // Arrow shafts: thin strokes with a head at an end.
  const width = prep?.widths ?? segmentWidths(linework)
  const maxShaft = Math.min(REGION_CLOSING.arrowShaftMaxWidthMm, prep?.structureMm ?? Infinity)
  const body = (stroke: Stroke) => !!prep && stroke.segments.some((s) => prep.hatch.has(s))
  const headIndex = new Int32Array(strokes.length).fill(-1)
  const heads: Stroke[] = []
  strokes.forEach((stroke, k) => {
    if (body(stroke)) return
    headIndex[k] = heads.length
    heads.push(stroke)
  })
  const headGrid = prep ? new LineGrid(heads) : grid
  const shafts = new Map<string, boolean>()
  strokes.forEach((stroke, k) => {
    if (distance(stroke.a, stroke.b) < 3) return
    // A stroke at the structure weight is no shaft (`heavy`: the page's weights are rounded to 0.01
    // mm, the strokes' widths are not: a 0.2998 mm wall face on 100 Main's 0.30 mm weight).
    if (stroke.segments.some((s) => width[s] >= maxShaft || (!!prep && heavy(prep, s)))) return
    if (body(stroke)) return
    const at = prep ? headIndex[k] : k
    // Copies of a shaft find the same heads (each sees the others as the others see it; TOWER2's
    // logistics plans stack up to nine copies of their linework): asked once.
    const key = `${stroke.a.x},${stroke.a.y},${stroke.b.x},${stroke.b.y}`
    let headed = shafts.get(key)
    if (headed === undefined) {
      headed =
        !!arrowHeadAt(stroke.a, stroke.b, headGrid, at) ||
        !!arrowHeadAt(stroke.b, stroke.a, headGrid, at)
      shafts.set(key, headed)
    }
    if (headed) for (const s of stroke.segments) out.add(s)
  })
  // Gridlines: strokes along a gridline.
  out = parts.gridlines
  for (const line of gridLines) {
    const box = padBox(pointsBox([line.a, line.b]), 0.5)
    for (const k of grid.query(box)) {
      const stroke = grid.lines[k] as Stroke
      if (
        toSegment(stroke.a, line.a, line.b).d < 0.3 &&
        toSegment(stroke.b, line.a, line.b).d < 0.3
      )
        for (const s of stroke.segments) out.add(s)
    }
  }
  // Dimension lines, and (with `prep`) their ticks and witness lines.
  try {
    // Small hatch patches flagged as hatch: a slab step's hatch is no dimension's ticks.
    let read = linework
    if (prep?.hatch.size) {
      const flags = linework.segmentFlags.slice()
      for (const s of prep.hatch) flags[s] |= LINEWORK_HATCH
      read = { ...linework, segmentFlags: flags }
    }
    const dims = readDimensions({ runs, linework: read })
    out = parts.dimensions
    parts.readings = dims.dimensions
    for (const dim of dims.dimensions) {
      if (!dim.line) continue
      const box = padBox(pointsBox([dim.line.a, dim.line.b]), 0.5)
      for (const k of grid.query(box)) {
        const stroke = grid.lines[k] as Stroke
        if (
          toSegment(stroke.a, dim.line.a, dim.line.b).d >= 0.25 ||
          toSegment(stroke.b, dim.line.a, dim.line.b).d >= 0.25
        )
          continue
        // A stroke of the structure weight under a length is a wall face with its size written
        // beside it unless the marks at its witness points measure that length.
        if (prep && dim.confidence !== 'high' && stroke.segments.some((s) => heavy(prep, s)))
          continue
        for (const s of stroke.segments) out.add(s)
      }
      if (!prep || !dim.witness) continue
      const along = {
        x: dim.line.b.x - dim.line.a.x,
        y: dim.line.b.y - dim.line.a.y,
      }
      const lineLength = Math.hypot(along.x, along.y) || 1
      for (const w of dim.witness)
        for (const k of grid.query(padBox({ minX: w.x, minY: w.y, maxX: w.x, maxY: w.y }, 1.5))) {
          const stroke = grid.lines[k] as Stroke
          const length = distance(stroke.a, stroke.b)
          if (length < 1e-6 || toSegment(w, stroke.a, stroke.b).d > 0.3) continue
          const cos = Math.abs(
            ((stroke.b.x - stroke.a.x) * along.x + (stroke.b.y - stroke.a.y) * along.y) /
              (length * lineLength),
          )
          // A heavy stroke is a tick only when slanted across the witness point (an architect's
          // tick is drawn heavy); square or along the line it is a wall's end or face.
          if (stroke.segments.some((s) => heavy(prep, s)) && !(length <= 4 && slantedTick(cos)))
            continue
          // A tick across the witness point, or a witness line square to the dimension line
          // ending just past it (not a drawn edge the witness point lies on).
          const tick = length <= 4 && cos < 0.95
          const witness =
            cos < 0.17 &&
            length <= 30 &&
            Math.min(distance(stroke.a, w), distance(stroke.b, w)) <= 3
          if (tick || witness) for (const s of stroke.segments) out.add(s)
        }
    }
  } catch {
    // A page whose dimensions cannot be read keeps its lines.
  }
  return parts
}

/** A page read for regions: its callouts, edges, X'd faces and match lines. */
export interface RegionPage {
  input: RegionsInput
  callouts: RegionCallout[]
  edges: PageEdges
  /** Segments that are no edges (dimension lines, gridlines, arrows, leaders, X diagonals). */
  excluded: ReadonlySet<number>
  faces: FoundX[]
  /** The page's box, a little past its drawing. */
  page: PdfBox
}

/** The page read for regions, or null when it has no linework or too much (see readRegions). */
export function regionPage(input: RegionsInput): RegionPage | null {
  const linework = input.linework
  if (!linework || linework.tooDense) return null
  const strokes = strokesOf(linework)
  // Page weights, hatch patches and label frames before the callouts' leader walk.
  const phrases = textPhrases(input.runs)
  const index = segmentIndex(linework, { curves: true })
  const prep = preparePage(linework, index, phrases)
  const frameSegments = new Set(prep.frames.flatMap((frame) => frame.segments))
  const callouts =
    input.callouts === false
      ? []
      : readRegionCallouts({
          runs: input.runs,
          linework,
          exclude: input.titleBlockMm ?? null,
          ...(input.excludeBoxes ? { excludeBoxes: input.excludeBoxes } : {}),
          ...(input.typeTags ? { typeTags: input.typeTags } : {}),
          strokes,
          frames: prep.frames.map((frame) => frame.box),
          // A leader never takes a label frame, hatch, or a stroke of the structure weight.
          skipStroke: (stroke) =>
            stroke.segments.some(
              (s) => frameSegments.has(s) || prep.hatch.has(s) || heavy(prep, s),
            ),
        })
  const excluded = notEdges(linework, strokes, input.runs, input.gridLines ?? [], prep)
  for (const callout of callouts) for (const s of callout.segments) excluded.add(s)
  const matchLines = readMatchLines(linework, input.runs)
  const edges = new PageEdges(linework, excluded, matchLines, {
    prep,
    phrases,
    index,
    ...(input.annotationLayers ? { annotationLayers: input.annotationLayers } : {}),
    ...(input.layerNames ? { layerNames: input.layerNames } : {}),
    ...(input.ignore ? { ignore: input.ignore } : {}),
    ...(input.ratioAt ? { ratioAt: input.ratioAt } : {}),
  })
  // A little past the drawing, so lines on its extent are inside every window's raster.
  const page = padBox(pageBox(linework), 1)
  // The X's diagonals are no region edges: an infill's dot sits inside its X'd box.
  const faces = input.openings === false ? [] : crossedFaces(edges, null, input.titleBlockMm).faces
  for (const face of faces) for (const s of face.segments) excluded.add(s)
  return { input, callouts, edges, excluded, faces, page }
}

/** The region callouts and openings of a page (see the file comment). */
export function readRegions(input: RegionsInput): RegionsResult {
  const read = regionPage(input)
  if (!read) return { callouts: [], openings: [], matchLines: [], steps: [], tooDense: true }
  const { callouts, edges, excluded, faces, page } = read
  const regions: ReadRegionCallout[] = callouts.map((callout) => {
    const candidates = candidatesOf(edges, callout, input, page, excluded)
    return { ...callout, candidates, confidence: regionConfidence(callout, candidates[0] ?? null) }
  })
  const openings = openingsOf(faces, input.runs, callouts, input.ratioAt)
  return {
    callouts: [...regions, ...thicknessAcrossSteps(read, regions)],
    openings,
    matchLines: [...edges.matchLines],
    steps: edges.steps.map((step) => ({
      a: step.a,
      b: step.b,
      at: step.at,
      lowSide: step.lowSide,
      depthMm: step.depthMm,
      depthText: step.depthText,
    })),
    edgeClasses: edgeClassCounts(edges, excluded),
  }
}

/**
 * `thickness + depth`, mm to a tenth; in whole eighths of an inch when both are (7 1/4" from
 * 8" and 3/4", read the way a callout's 7 1/4" is).
 */
export function stepThickness(thicknessMm: number, depthMm: number): number {
  const eighths = (mm: number) => {
    const value = (mm / 25.4) * 8
    return Math.abs(value - Math.round(value)) < 0.02 ? Math.round(value) : null
  }
  const t = eighths(thicknessMm)
  const d = eighths(Math.abs(depthMm))
  const mm =
    t !== null && d !== null ? ((t + Math.sign(depthMm) * d) / 8) * 25.4 : thicknessMm + depthMm
  return Math.round(mm * 10) / 10
}

/**
 * Thickness across steps: a face whose callout gives its thickness and closes passes it across each
 * step on its boundary that has a depth: on the hatched (low) side the thickness minus the depth,
 * on the other side plus. The face on the other side is flooded from beside the step's middle (in
 * its view, chords where it leaks); a face some callout labels already, or one that does not close,
 * gets none. Each face is one proposal at medium confidence (low when its steps disagree), its text
 * the callout's.
 */
function thicknessAcrossSteps(
  read: RegionPage,
  regions: readonly ReadRegionCallout[],
): ReadRegionCallout[] {
  const { edges, input, page, excluded } = read
  const P = PDF_REGION_SYMBOLS
  if (!edges.steps.some((step) => step.depthMm !== null)) return []
  const labelled = regions.filter(
    (region) => region.role !== 'ignore' && region.candidates[0]?.status === 'closed',
  )
  const found: {
    callout: ReadRegionCallout
    votes: number[]
    confidence: number
  }[] = []
  let floods = 0
  // A face several callouts claim with different thicknesses passes none on.
  const sameFace = (x: ReadRegionCallout, y: ReadRegionCallout) => {
    const p = x.candidates[0]
    const q = y.candidates[0]
    return (
      Math.abs(p.areaMm2 - q.areaMm2) <= 0.01 * Math.max(p.areaMm2, q.areaMm2) &&
      sameBox(pointsBox(p.outline), pointsBox(q.outline))
    )
  }
  for (const source of labelled) {
    if (source.thicknessMm === null || source.role === 'infill') continue
    if (
      labelled.some(
        (other) =>
          other !== source &&
          other.thicknessMm !== null &&
          Math.abs(other.thicknessMm - source.thicknessMm!) > 1 &&
          sameFace(source, other),
      )
    )
      continue
    const outline = source.candidates[0].outline
    const box = pointsBox(outline)
    for (const step of edges.steps) {
      if (step.depthMm === null) continue
      const mid = step.at
      if (!holds(padBox(box, P.stepSeedMm * 2), mid)) continue
      const off = P.stepSeedMm
      const low = { x: mid.x + step.lowSide.x * off, y: mid.y + step.lowSide.y * off }
      const high = { x: mid.x - step.lowSide.x * off, y: mid.y - step.lowSide.y * off }
      const inLow = ringHolds(outline, low)
      if (inLow === ringHolds(outline, high)) continue
      const seed = inLow ? high : low
      const thicknessMm = stepThickness(source.thicknessMm, inLow ? step.depthMm : -step.depthMm)
      if (thicknessMm < 25) continue
      // A face a callout labels decides its own thickness.
      if (
        labelled.some((other) => other !== source && ringHolds(other.candidates[0].outline, seed))
      )
        continue
      const known = found.find((item) => ringHolds(item.callout.candidates[0].outline, seed))
      if (known) {
        known.votes.push(thicknessMm)
        known.confidence = Math.min(known.confidence, source.confidence)
        continue
      }
      if (floods >= P.stepMaxFaces) continue
      floods++
      const window = viewWindow(seed, input, page)
      const ratio = input.ratioAt?.(seed) ?? null
      const probe: RegionCallout = {
        text: source.text,
        role: source.role,
        thicknessMm,
        certainty: source.certainty,
        boxMm: { minX: seed.x, minY: seed.y, maxX: seed.x, maxY: seed.y },
        leader: [],
        dot: seed,
        dotDrawn: false,
        arrows: [],
        segments: [],
      }
      const closed = closeRegion(edges, probe, seed, window, {
        dashed: false,
        ratio,
        skip: excluded,
      })
      if (!closed || closed.candidate.status !== 'closed') continue
      const candidate = closed.candidate
      if (!plausible(candidate.areaMm2, ratio) || candidate.outline.length < 3) continue
      // The step does not part the two faces (they meet around its end).
      if (ringHolds(candidate.outline, inLow ? low : high)) continue
      found.push({
        callout: {
          ...probe,
          boxMm: pointsBox(candidate.outline),
          candidates: [candidate],
          confidence: 0,
          fromStep: {
            text: source.text,
            thicknessMm: source.thicknessMm,
            depthMm: step.depthMm,
            depthText: step.depthText,
            side: inLow ? 'high' : 'low',
            steps: 1,
          },
        },
        votes: [thicknessMm],
        confidence: source.confidence,
      })
    }
  }
  return found.map(({ callout, votes, confidence }) => {
    const counts = new Map<number, number>()
    for (const vote of votes) counts.set(vote, (counts.get(vote) ?? 0) + 1)
    const ranked = [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])
    const agree = ranked.length === 1 || Math.abs(ranked[ranked.length - 1][0] - ranked[0][0]) <= 1
    const thicknessMm = ranked[0][0]
    return {
      ...callout,
      thicknessMm,
      // Medium at most, never pre-checked (S5); low when the steps disagree.
      confidence: agree ? round2(Math.min(0.7, Math.max(0.5, confidence * 0.8))) : 0.4,
      fromStep: {
        ...callout.fromStep!,
        steps: votes.length,
        ...(agree ? {} : { disagree: ranked.map(([value]) => value) }),
      },
    }
  })
}

/** What Pick region found at a point: the face, closed or open with where it leaks (R7). */
export interface RegionPick {
  candidate: RegionCandidate
  /** Where an open face leaked out of its view, page mm (empty when closed). */
  leaks: Point2[]
}

/**
 * The face of `read`'s page holding `at` (Pick region, R6, R7): flooded with the page's edges
 * and `extraEdges` inside the view holding it; gaps are closed by chords only when
 * `maxChordRealMm` is given ("Close gaps up to N m"). Null when `at` is on an edge or off the page.
 */
export function pickRegion(
  read: RegionPage,
  at: Point2,
  options: {
    maxChordRealMm?: number | null
    extraEdges?: readonly { a: Point2; b: Point2 }[]
  } = {},
): RegionPick | null {
  const window = viewWindow(at, read.input, read.page)
  if (!holds(window, at)) return null
  const probe: RegionCallout = {
    text: '',
    role: 'slab',
    thicknessMm: null,
    certainty: 1,
    boxMm: { minX: at.x, minY: at.y, maxX: at.x, maxY: at.y },
    leader: [],
    dot: null,
    dotDrawn: false,
    arrows: [],
    segments: [],
  }
  const closed = closeRegion(read.edges, probe, at, window, {
    dashed: false,
    ratio: read.input.ratioAt?.(at) ?? null,
    skip: read.excluded,
    chords: options.maxChordRealMm != null,
    ...(options.maxChordRealMm != null ? { maxChordRealMm: options.maxChordRealMm } : {}),
    ...(options.extraEdges ? { extra: options.extraEdges } : {}),
  })
  if (!closed) return null
  return { candidate: closed.candidate, leaks: closed.candidate.gaps }
}

export interface OpeningsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework
  box?: PdfBox
  ratioAt?: RegionsInput['ratioAt']
}

/** The X'd openings of a page or an area of it alone (`get_page_geometry`). */
export function readOpenings(input: OpeningsInput): ReadOpening[] {
  return readOpeningsReport(input).openings
}

/**
 * `readOpenings` with whether the crossing pairs examined reached `OPENING_SEARCH.maxPairs`
 * (`truncated`: openings past the budget were not looked for).
 */
export function readOpeningsReport(input: OpeningsInput): {
  openings: ReadOpening[]
  truncated: boolean
} {
  if (input.linework.tooDense) return { openings: [], truncated: false }
  const edges = new PageEdges(input.linework, new Set())
  const { faces, truncated } = crossedFaces(edges, input.box ?? null, null)
  return { openings: openingsOf(faces, input.runs, [], input.ratioAt), truncated }
}

/** The box of a page's linework (the page, as far as it is drawn). */
function pageBox(linework: PageLinework): PdfBox {
  const c = linework.coords
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < 4 * linework.segmentCount; i += 2) {
    minX = Math.min(minX, c[i])
    maxX = Math.max(maxX, c[i])
    minY = Math.min(minY, c[i + 1])
    maxY = Math.max(maxY, c[i + 1])
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 1, maxY: 1 }
}
