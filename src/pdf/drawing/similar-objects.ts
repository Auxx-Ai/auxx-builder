/**
 * The drawing items of a page as objects, for Hide similar: every painted path and text item of a
 * `PageLinework` read with `ordinals: true` goes to one object, and a match takes objects whole.
 * Pure, page mm. `./similar.ts` groups them.
 *
 * Hiding is per path (a hide takes a whole path), so everything here ends in paths: readers claim
 * segments, and a path goes to the object holding `PDF_HIDE_SIMILAR.pathShare` of its length. A path
 * of several segments an object only touches stays out, so it does not take the rest with it. Ink
 * that shares a path with an object of its own family makes one object with it: it cannot be split.
 *
 * First come, first served, in this order:
 *
 * - **Grids** (`./grids.ts`): the strokes along a gridline in the pen of the one leaving its bubble
 *   (a wall on the line stays), its bubbles and its label.
 * - **Tags:** a text in a frame (`labelFrames`), a text in a symbol (`tagSymbols`: circles and small
 *   closed paths), a text ringed by strokes drawn next to it in the list (`ringOf`), or a text with a
 *   leader drawn next to it (`leaderOf`). Then what the tag drew around itself: drawing order and
 *   contact together find it (`growTag`), since a leader often touches neither frame nor text (Ryan's
 *   `ST 1`: frame, text, level, its line and marker, in a row).
 * - **Dimensions** (`./dimensions.ts`): the line between the witness points, ticks, witness lines and
 *   text. No reading without its line: a bare length is text.
 * - **Dashed runs:** joined lines that look like a dash pattern (`dashPattern`), and paths with a
 *   real dash. Never from the pen: dashes here are separate strokes in the walls' pen.
 * - **Symbols:** clusters of segments of class `symbol` (`edgeClusters`).
 * - **Text:** a chain of show ops (a chain hides whole; `./hidden-ops.ts`).
 * - **The rest** path by path, by the class holding most of its length.
 *
 * A white mask drawn just before a text goes with that text's object. Paths that draw nothing else
 * (white or unpainted) belong to no object: nothing shows to match, and there is no count to keep.
 */
import { PDF_HIDE_SIMILAR, PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import { type Point2, pointSegmentDistance } from '../../geometry/vec2'
import { hideableOrdinals } from '../../integrations/pdf/hidden-ops'
import {
  LINEWORK_HATCH,
  type LineworkPathStyle,
  type LineworkPaths,
  type PageLinework,
} from '../../integrations/pdf/linework'
import type { LineworkTexts } from '../../integrations/pdf/linework-text'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { SNAP_CLASS } from '../snap/snap-class'
import { boxCenter, boxOfCorners, padBox } from './frame'
import { readDimensions, type DimensionReading } from './dimensions'
import { edgeClusters, labelFrames, shapeHash } from './edge-classes'
import { readGrids, type GridReading } from './grids'
import { drawnPolygon, type DrawnPolygon } from './polygon'
import { type SegmentIndex, segmentIndex } from './segment-index'
import { invisible } from './snap-classes'
import type { SimilarGroup } from './similar-types'
import { boxGrid, isMaskFill, tagSymbols } from './tag-objects'
import { type TextPhrase, textPhrases } from './text-phrases'

const S = PDF_HIDE_SIMILAR

/** What an object is, finer than `SimilarGroup['kind']`: a dashed line and a leader are both lines. */
export const SIMILAR_FAMILIES = [
  'grid',
  'tag',
  'dimension',
  'dashed',
  'symbol',
  'text',
  'strokes',
  'hatch',
  'structure',
  'line',
  'annotation',
  'furniture',
  'unknown',
] as const

export type SimilarFamily = (typeof SIMILAR_FAMILIES)[number]

const FAMILY = Object.fromEntries(SIMILAR_FAMILIES.map((name, i) => [name, i])) as Record<
  SimilarFamily,
  number
>

/** The kind a family shows as. */
export const FAMILY_KIND: Record<SimilarFamily, SimilarGroup['kind']> = {
  grid: 'grid',
  tag: 'tag',
  dimension: 'dimension',
  dashed: 'line',
  symbol: 'symbol',
  text: 'text',
  strokes: 'text',
  hatch: 'hatch',
  structure: 'structure',
  line: 'line',
  annotation: 'line',
  furniture: 'unknown',
  unknown: 'unknown',
}

/** The objects of a page (see the module comment), one array entry per object. */
export interface SimilarObjects {
  count: number
  /** Index into `SIMILAR_FAMILIES`. */
  family: Uint8Array
  /** What the object counts for: a string of dimensions drawn as one path holds several. */
  weight: Int32Array
  /** Its stroke width (or a text's font and size), and its color: indices into `names`. */
  width: Int32Array
  color: Int32Array
  /** Its words, its PDF layer, its shape: indices into `names`, -1 without. */
  text: Int32Array
  layer: Int32Array
  shape: Int32Array
  /** Kept by Structure only: structure, and gridlines with their bubbles (see `presetGroup`). */
  structure: Uint8Array
  /** Of the page's drawn length, the share of class structure (gridlines apart; see `presetGroup`). */
  structureShare: number
  /** `[minX, minY, maxX, maxY]` per object. */
  boxes: Float64Array
  /** Object `o` holds `pathList[pathStart[o]]` to `pathList[pathStart[o + 1] - 1]`: only hideable paths. */
  pathStart: Int32Array
  pathList: Int32Array
  textStart: Int32Array
  textList: Int32Array
  /** Per path and text item its object, -1 for what draws nothing. */
  pathObject: Int32Array
  textObject: Int32Array
  /** The strings behind `width`, `color`, `text` and `layer`. */
  names: readonly string[]
  /** Per object the shape of a dashed run or a symbol, read while finding it, else null. */
  knownShape: readonly (string | null)[]
  /** Joined lines of the dashed runs, for picking in a gap. */
  dashedLines: Int32Array
}

/** What a page's reading gives per path and text item. */
export interface PageFacts {
  linework: PageLinework
  classes: Uint8Array
  paths: LineworkPaths
  texts: LineworkTexts
  /** Per segment its path. */
  pathOf: Int32Array
  /** Per path its length, its box (`Infinity` when empty) and the class holding most of its length. */
  lengths: Float64Array
  boxes: Float64Array
  classOf: Uint8Array
  /** Per ordinal its path `p`, or `-2 - t` for text item `t`, or -1 for an op that paints no item. */
  itemAt: Int32Array
  /** Per path whether it shows: not white, not unpainted. */
  drawn: Uint8Array
  /** Per path and text item whether a hide can take it (`hideableOrdinals`). */
  hideablePaths: Uint8Array
  hideableTexts: Uint8Array
  textBox(t: number): PdfBox
  textsNear(box: PdfBox): number[]
  /** Every segment, curves and hatch too. */
  segments: SegmentIndex
}

const boxAt = (boxes: Float64Array, i: number): PdfBox => ({
  minX: boxes[4 * i],
  minY: boxes[4 * i + 1],
  maxX: boxes[4 * i + 2],
  maxY: boxes[4 * i + 3],
})
const meets = (a: PdfBox, b: PdfBox) =>
  a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY
const within = (inner: PdfBox, outer: PdfBox) =>
  inner.minX >= outer.minX &&
  inner.maxX <= outer.maxX &&
  inner.minY >= outer.minY &&
  inner.maxY <= outer.maxY
const spanOf = (box: PdfBox) => Math.max(box.maxX - box.minX, box.maxY - box.minY)

/** The distance from (px, py) to the segment a→b. */
export function toSegmentMm(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  return pointSegmentDistance({ x: px, y: py }, { x: ax, y: ay }, { x: bx, y: by })
}

/** What a page's reading gives per item (see `PageFacts`). */
export function pageFacts(linework: PageLinework, classes: Uint8Array): PageFacts {
  const paths = linework.paths!
  const texts = linework.texts!
  const c = linework.coords
  const pathOf = new Int32Array(linework.segmentCount).fill(-1)
  const lengths = new Float64Array(paths.count)
  const boxes = new Float64Array(4 * paths.count)
  const classOf = new Uint8Array(paths.count)
  const byClass = new Float64Array(16)
  for (let p = 0; p < paths.count; p++) {
    const first = paths.firstSegment[p]
    const end = first + paths.segmentCount[p]
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    byClass.fill(0)
    for (let s = first; s < end; s++) {
      pathOf[s] = p
      const length = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
      lengths[p] += length
      byClass[classes[s] & 15] += length + 1e-6
      minX = Math.min(minX, c[4 * s], c[4 * s + 2])
      minY = Math.min(minY, c[4 * s + 1], c[4 * s + 3])
      maxX = Math.max(maxX, c[4 * s], c[4 * s + 2])
      maxY = Math.max(maxY, c[4 * s + 1], c[4 * s + 3])
    }
    boxes.set([minX, minY, maxX, maxY], 4 * p)
    let top = 0
    for (let k = 1; k < 16; k++) if (byClass[k] > byClass[top]) top = k
    classOf[p] = top
  }
  const itemAt = new Int32Array(linework.ordinalCount ?? 0).fill(-1)
  const ordinal = paths.ordinal!
  for (let p = 0; p < paths.count; p++) if (ordinal[p] >= 0) itemAt[ordinal[p]] = p
  for (let t = 0; t < texts.count; t++) if (texts.ordinal[t] >= 0) itemAt[texts.ordinal[t]] = -2 - t
  // One call over everything: what it leaves out, a mask could not hold.
  const every = (count: number) => Array.from({ length: count }, (_, i) => i)
  const allowed = new Set(
    hideableOrdinals(linework, { paths: every(paths.count), texts: every(texts.count) }),
  )
  const hideablePaths = new Uint8Array(paths.count)
  const drawn = new Uint8Array(paths.count)
  for (let p = 0; p < paths.count; p++) {
    if (allowed.has(ordinal[p])) hideablePaths[p] = 1
    if (!invisible(paths.styles[paths.style[p]])) drawn[p] = 1
  }
  const hideableTexts = new Uint8Array(texts.count)
  for (let t = 0; t < texts.count; t++) if (allowed.has(texts.ordinal[t])) hideableTexts[t] = 1
  const textBoxes = every(texts.count).map((t) => boxAt(texts.boxes, t))
  const grid = boxGrid(textBoxes)
  return {
    linework,
    classes,
    paths,
    texts,
    pathOf,
    lengths,
    boxes,
    classOf,
    itemAt,
    drawn,
    hideablePaths,
    hideableTexts,
    textBox: (t) => textBoxes[t],
    textsNear: (box) => grid.query(box).filter((t) => meets(textBoxes[t], box)),
    segments: segmentIndex(linework, { curves: true, hatch: true }),
  }
}

/** Objects as they are found: union-find over them, and who holds which segment and text. */
class Claims {
  readonly segments: Int32Array
  readonly texts: Int32Array
  private readonly parent: number[] = []
  readonly family: number[] = []
  readonly weight: number[] = []
  readonly words: (string | null)[] = []
  /** The path naming an object's pen, -1 for the longest. */
  readonly penPath: number[] = []
  readonly shape: (string | null)[] = []

  constructor(private readonly facts: PageFacts) {
    this.segments = new Int32Array(facts.linework.segmentCount).fill(-1)
    this.texts = new Int32Array(facts.texts.count).fill(-1)
  }

  create(family: SimilarFamily, words: string | null = null): number {
    const id = this.parent.length
    this.parent.push(id)
    this.family.push(FAMILY[family])
    this.weight.push(1)
    this.words.push(words)
    this.penPath.push(-1)
    this.shape.push(null)
    return id
  }

  root(id: number): number {
    while (this.parent[id] !== id) {
      this.parent[id] = this.parent[this.parent[id]]
      id = this.parent[id]
    }
    return id
  }

  union(a: number, b: number): void {
    const ra = this.root(a)
    const rb = this.root(b)
    if (ra === rb) return
    this.parent[rb] = ra
    this.weight[ra] += this.weight[rb]
    if (this.words[rb] !== null && this.words[rb] !== this.words[ra])
      this.words[ra] = [this.words[ra], this.words[rb]].filter(Boolean).join(' ')
    if (this.penPath[ra] < 0) this.penPath[ra] = this.penPath[rb]
    this.shape[ra] ??= this.shape[rb]
  }

  /** Who holds segment `s`, -1 for nobody. */
  ownerOf(s: number): number {
    const owner = this.segments[s]
    return owner < 0 ? -1 : this.root(owner)
  }

  /** `id` takes segment `s` unless another family holds it; its own family joins it. */
  claim(id: number, s: number): void {
    const owner = this.segments[s]
    if (owner < 0) this.segments[s] = id
    else if (this.family[owner] === this.family[id]) this.union(owner, id)
  }

  claimPath(id: number, p: number): void {
    const first = this.facts.paths.firstSegment[p]
    for (let s = first; s < first + this.facts.paths.segmentCount[p]; s++) this.claim(id, s)
  }

  /** `id` takes text item `t` with its chain: a chain hides whole. */
  claimText(id: number, t: number): void {
    const { chain, count } = this.facts.texts
    const first = chain[t]
    for (let k = first; k < count && chain[k] === first; k++) {
      const owner = this.texts[k]
      if (owner < 0) this.texts[k] = id
      else if (this.family[owner] === this.family[id]) this.union(owner, id)
    }
  }

  textOwner(t: number): number {
    const owner = this.texts[t]
    return owner < 0 ? -1 : this.root(owner)
  }
}

/** The strokes with both ends within `mm` of a→b, by `keep`. */
function strokesAlong(
  facts: PageFacts,
  a: Point2,
  b: Point2,
  mm: number,
  keep: (s: number) => boolean = () => true,
): number[] {
  const c = facts.linework.coords
  return facts.segments
    .query(padBox(boxOfCorners(a, b), mm + 0.05))
    .filter(
      (s) =>
        keep(s) &&
        toSegmentMm(c[4 * s], c[4 * s + 1], a.x, a.y, b.x, b.y) < mm &&
        toSegmentMm(c[4 * s + 2], c[4 * s + 3], a.x, a.y, b.x, b.y) < mm,
    )
}

const pathLength = (linework: PageLinework, s: number) => {
  const c = linework.coords
  return Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
}

/** Gridlines with their bubbles and labels (see the module comment). */
function claimGrids(facts: PageFacts, claims: Claims, grids: readonly GridReading[]): void {
  const { linework, paths } = facts
  const c = linework.coords
  for (const grid of grids) {
    const id = claims.create('grid', grid.name)
    const along = strokesAlong(facts, grid.start, grid.end, S.onGridMm).filter(
      (s) => !(linework.segmentFlags[s] & LINEWORK_HATCH),
    )
    // The pen of the stroke leaving the bubble: a wall face lying on the line stays a wall.
    let pen = -1
    let nearest = Infinity
    for (const s of along) {
      const d = Math.min(
        Math.hypot(c[4 * s] - grid.end.x, c[4 * s + 1] - grid.end.y),
        Math.hypot(c[4 * s + 2] - grid.end.x, c[4 * s + 3] - grid.end.y),
      )
      if (d < nearest) {
        nearest = d
        pen = paths.style[facts.pathOf[s]]
      }
    }
    for (const s of along) {
      if (paths.style[facts.pathOf[s]] !== pen) continue
      claims.claim(id, s)
      if (claims.penPath[id] < 0) claims.penPath[id] = facts.pathOf[s]
    }
    for (const center of grid.bubbleCentres) {
      const reach = grid.bubbleRadiusMm * 1.15 + 0.1
      const box = padBox({ minX: center.x, minY: center.y, maxX: center.x, maxY: center.y }, reach)
      for (const s of facts.segments.query(box)) {
        const a = Math.hypot(c[4 * s] - center.x, c[4 * s + 1] - center.y)
        const b = Math.hypot(c[4 * s + 2] - center.x, c[4 * s + 3] - center.y)
        if (a <= reach && b <= reach) claims.claim(id, s)
      }
      for (const t of facts.textsNear(box)) {
        const at = boxCenter(facts.textBox(t))
        if (Math.hypot(at.x - center.x, at.y - center.y) < grid.bubbleRadiusMm * 0.85)
          claims.claimText(id, t)
      }
    }
  }
}

/** Whether a path may be part of a tag: drawn, no wall and no hatch, of a tag's size. */
function tagPart(facts: PageFacts, claims: Claims, p: number, id: number): boolean {
  const { paths, classOf } = facts
  const count = paths.segmentCount[p]
  if (count === 0 || count > S.tagItemMaxSegments) return false
  if (!facts.drawn[p]) return false
  const klass = classOf[p]
  if (klass === SNAP_CLASS.structure || klass === SNAP_CLASS.hatch) return false
  if (spanOf(boxAt(facts.boxes, p)) > S.tagItemMaxMm) return false
  const owner = claims.ownerOf(paths.firstSegment[p])
  return owner < 0 || owner === claims.root(id)
}

/**
 * What a tag drew next to it: walking the list from the tag's own ops, the items that touch what
 * it holds so far. Order alone would take the next tag; contact alone would take the wall a leader
 * ends on. A pass repeats the walk, for parts that only touch a later find. Text joins a tag with a
 * symbol (the level under Ryan's `ST 1`), not a leader's: the next line of a note touches its first.
 */
function growTag(
  facts: PageFacts,
  claims: Claims,
  id: number,
  seeds: readonly number[],
  takesText: boolean,
): void {
  const { paths, texts, itemAt } = facts
  const held: PdfBox[] = []
  const member = new Set<number>(seeds)
  let lo = Infinity
  let hi = -Infinity
  for (const item of seeds) {
    held.push(item >= 0 ? boxAt(facts.boxes, item) : facts.textBox(-2 - item))
    const ordinal = item >= 0 ? paths.ordinal![item] : texts.ordinal[-2 - item]
    lo = Math.min(lo, ordinal)
    hi = Math.max(hi, ordinal)
  }
  const touches = (box: PdfBox) => held.some((part) => meets(part, padBox(box, S.tagNearMm)))
  const walk = (from: number, step: -1 | 1): boolean => {
    let found = false
    let misses = 0
    for (let o = from; o >= 0 && o < itemAt.length && misses < S.tagMissOps; o += step) {
      if (held.length >= S.tagMaxItems) break
      const item = itemAt[o]
      if (item === -1) continue
      if (member.has(item)) {
        misses = 0
        continue
      }
      const box = item >= 0 ? boxAt(facts.boxes, item) : facts.textBox(-2 - item)
      const part =
        item >= 0
          ? tagPart(facts, claims, item, id)
          : takesText &&
            claims.textOwner(-2 - item) < 0 &&
            texts.strings[-2 - item].length <= S.tagMaxChars
      if (!part || !touches(box)) {
        misses++
        continue
      }
      misses = 0
      member.add(item)
      held.push(box)
      if (item >= 0) claims.claimPath(id, item)
      else claims.claimText(id, -2 - item)
      lo = Math.min(lo, o)
      hi = Math.max(hi, o)
      found = true
    }
    return found
  }
  // From the far end: a part skipped on the way out may touch what was found beyond it.
  for (let pass = 0; pass < 4; pass++) {
    const back = walk(hi, -1)
    const on = walk(lo, 1)
    if (!(back || on)) break
  }
}

/** The small closed paths a tag's symbol can be. */
function closedPaths(facts: PageFacts): DrawnPolygon[] {
  const { paths, linework, classOf } = facts
  const c = linework.coords
  const out: DrawnPolygon[] = []
  for (let p = 0; p < paths.count; p++) {
    const count = paths.segmentCount[p]
    if (count < 3 || count > S.tagItemMaxSegments) continue
    if (spanOf(boxAt(facts.boxes, p)) > PDF_REGION_SYMBOLS.symbolMaxPaperMm) continue
    if (classOf[p] === SNAP_CLASS.structure || classOf[p] === SNAP_CLASS.hatch) continue
    if (!facts.drawn[p]) continue
    const first = paths.firstSegment[p]
    const last = first + count - 1
    const closed =
      Math.hypot(c[4 * last + 2] - c[4 * first], c[4 * last + 3] - c[4 * first + 1]) < 0.05
    if (!closed) continue
    const points: Point2[] = []
    let area = 0
    for (let s = first; s <= last; s++) {
      points.push({ x: c[4 * s], y: c[4 * s + 1] })
      area += c[4 * s] * c[4 * s + 3] - c[4 * s + 2] * c[4 * s + 1]
    }
    out.push(drawnPolygon(points, Math.abs(area) / 2, 0))
  }
  return out
}

/**
 * The paths drawn just around text `t` that ring it, or none: strokes in all four directions from
 * its middle, none through it. A tag's oval is often separate strokes and half circles (100CD's
 * `MT9`), which neither a label frame nor a closed path nor an ellipse of arcs finds.
 */
function ringOf(facts: PageFacts, claims: Claims, t: number, id: number): number[] {
  const { linework, paths, texts, itemAt } = facts
  const c = linework.coords
  const box = facts.textBox(t)
  const size = texts.styles[texts.style[t]].sizeMm
  const outer = padBox(box, 1.5 * size)
  // A text's box is an estimate: a frame may cut its edge, not its middle.
  const inner = padBox(box, -0.25 * Math.min(box.maxX - box.minX, box.maxY - box.minY))
  const at = boxCenter(box)
  const parts: number[] = []
  let sides = 0
  for (let k = -S.ringOps; k <= S.ringOps; k++) {
    const p = itemAt[texts.ordinal[t] + k]
    if (p === undefined || p < 0 || !tagPart(facts, claims, p, id)) continue
    if (!within(boxAt(facts.boxes, p), outer)) continue
    const first = paths.firstSegment[p]
    let side = 0
    for (let s = first; s < first + paths.segmentCount[p]; s++) {
      const ax = c[4 * s]
      const ay = c[4 * s + 1]
      const bx = c[4 * s + 2]
      const by = c[4 * s + 3]
      if (ay > at.y !== by > at.y) {
        const x = ax + ((at.y - ay) * (bx - ax)) / (by - ay)
        if (x > inner.minX && x < inner.maxX) return []
        side |= x < at.x ? 1 : 2
      }
      if (ax > at.x !== bx > at.x) {
        const y = ay + ((at.x - ax) * (by - ay)) / (bx - ax)
        if (y > inner.minY && y < inner.maxY) return []
        side |= y < at.y ? 4 : 8
      }
    }
    if (side) {
      sides |= side
      parts.push(p)
    }
  }
  return sides === 15 ? parts : []
}

/** The leader drawn within a few ops of text `t`, or -1. */
function leaderOf(facts: PageFacts, claims: Claims, t: number, id: number): number {
  const { linework, paths, texts, itemAt } = facts
  const c = linework.coords
  const box = facts.textBox(t)
  const size = texts.styles[texts.style[t]].sizeMm
  const at = texts.ordinal[t]
  for (let k = 1; k <= S.tagReachOps; k++)
    for (const o of [at - k, at + k]) {
      if (o < 0 || o >= itemAt.length) continue
      const p = itemAt[o]
      if (p < 0 || !tagPart(facts, claims, p, id)) continue
      if (
        paths.segmentCount[p] > S.leaderMaxSegments ||
        facts.lengths[p] > S.leaderMaxMm ||
        paths.styles[paths.style[p]].fill
      )
        continue
      const pathBox = boxAt(facts.boxes, p)
      const beyond = Math.max(
        box.minX - pathBox.minX,
        pathBox.maxX - box.maxX,
        box.minY - pathBox.minY,
        pathBox.maxY - box.maxY,
      )
      if (beyond < S.leaderMinMm) continue
      // It reaches the text, and leaves it: a straight stroke along the text underlines it.
      const near = padBox(box, 0.5 * size)
      const first = paths.firstSegment[p]
      const wide = box.maxX - box.minX >= box.maxY - box.minY
      let reaches = false
      let leaves = false
      for (let s = first; s < first + paths.segmentCount[p]; s++) {
        const a = { x: c[4 * s], y: c[4 * s + 1] }
        const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
        reaches ||= meets(boxOfCorners(a, b), near)
        const dx = Math.abs(b.x - a.x)
        const dy = Math.abs(b.y - a.y)
        leaves ||= (wide ? dy : dx) > 0.25 * Math.hypot(dx, dy)
      }
      if (reaches && leaves) return p
    }
  return -1
}

/** Tags: in frames, in symbols, then on leaders (see the module comment). */
function claimTags(
  facts: PageFacts,
  claims: Claims,
  phrases: readonly TextPhrase[],
  index: SegmentIndex,
  dimensionTexts: ReadonlySet<number>,
): void {
  const { linework, paths, texts, classes } = facts
  const hatch = new Set<number>()
  for (let s = 0; s < linework.segmentCount; s++) if (classes[s] === SNAP_CLASS.hatch) hatch.add(s)
  const free = (t: number) => claims.textOwner(t) < 0 && !dimensionTexts.has(t)
  const wordsOf = (items: readonly number[]) =>
    items
      .map((t) => texts.strings[t].trim())
      .filter(Boolean)
      .join(' ')
  const finish = (
    id: number,
    items: readonly number[],
    parts: readonly number[],
    takesText = true,
  ) => {
    for (const t of items) claims.claimText(id, t)
    growTag(facts, claims, id, [...parts, ...items.map((t) => -2 - t)], takesText)
  }
  for (const frame of labelFrames(linework, index, phrases, hatch)) {
    if (frame.segments.some((s) => claims.ownerOf(s) >= 0)) continue
    if (frame.segments.some((s) => classes[s] === SNAP_CLASS.structure)) continue
    const items = facts
      .textsNear(frame.box)
      .filter((t) => free(t) && within(centreBox(facts.textBox(t)), frame.box))
    if (!items.length) continue
    const id = claims.create('tag', wordsOf(items))
    const parts = new Set<number>()
    for (const s of frame.segments) {
      claims.claim(id, s)
      parts.add(facts.pathOf[s])
    }
    claims.penPath[id] = facts.pathOf[frame.segments[0]]
    finish(id, items, [...parts])
  }
  const short: number[] = []
  for (let t = 0; t < texts.count; t++)
    if (free(t) && texts.strings[t].trim() && texts.strings[t].length <= S.tagMaxChars)
      short.push(t)
  const closed = closedPaths(facts)
  const symbols = tagSymbols(
    short.map((t) => ({ text: texts.strings[t], boxMm: facts.textBox(t) })),
    linework,
    closed,
  )
  short.forEach((t, i) => {
    const box = symbols[i].boxMm
    if (!box || !free(t)) return
    const id = claims.create('tag', texts.strings[t].trim())
    // The symbol's paths: what lies within its box (a closed path, a circle, an oval's arc pieces)
    // and was drawn with the text; a wall stub under the tag lies there too, far off in the list.
    const reach = padBox(box, 0.2)
    const parts = new Set<number>()
    for (const s of facts.segments.query(reach)) {
      const p = facts.pathOf[s]
      const apart = Math.abs(paths.ordinal![p] - texts.ordinal[t])
      if (apart <= S.ringOps && within(boxAt(facts.boxes, p), reach)) parts.add(p)
    }
    const taken = [...parts].filter((p) => p >= 0 && tagPart(facts, claims, p, id))
    if (!taken.length) return
    for (const p of taken) claims.claimPath(id, p)
    claims.penPath[id] = taken.reduce((a, b) => (facts.lengths[b] > facts.lengths[a] ? b : a))
    finish(id, [t], taken)
  })
  for (const t of short) {
    if (!free(t)) continue
    const id = claims.create('tag', texts.strings[t].trim())
    const ring = ringOf(facts, claims, t, id)
    if (ring.length) {
      for (const p of ring) claims.claimPath(id, p)
      claims.penPath[id] = ring[0]
      finish(id, [t], ring)
      continue
    }
    const leader = leaderOf(facts, claims, t, id)
    if (leader < 0) continue
    claims.claimPath(id, leader)
    claims.penPath[id] = leader
    finish(id, [t], [leader], false)
  }
}

const centreBox = (box: PdfBox): PdfBox => {
  const c = boxCenter(box)
  return { minX: c.x, minY: c.y, maxX: c.x, maxY: c.y }
}

const holds = (box: PdfBox, at: { x: number; y: number }) =>
  at.x >= box.minX && at.x <= box.maxX && at.y >= box.minY && at.y <= box.maxY

/**
 * The text items of a dimension's words: those within them, and an item covering them. One show op
 * can hold a whole string of dimensions (100CD Structural S2.01: seven values in one op), and its
 * centre then falls between them.
 */
const dimensionItems = (facts: PageFacts, reading: DimensionReading) =>
  facts.textsNear(reading.textBox).filter((t) => {
    const box = facts.textBox(t)
    return holds(reading.textBox, boxCenter(box)) || holds(box, boxCenter(reading.textBox))
  })

/**
 * A reading with its line and marks, at the sheet's scale or with none to check: a length in a
 * schedule's cell also reads a table rule as its line, at a scale of its own.
 */
const sureDimension = (reading: DimensionReading): reading is DimensionReading & SureParts =>
  !!reading.line && !!reading.witness && reading.confidence !== 'low'

interface SureParts {
  line: NonNullable<DimensionReading['line']>
  witness: NonNullable<DimensionReading['witness']>
}

/** Dimensions with their lines, marks and text (see the module comment). */
function claimDimensions(
  facts: PageFacts,
  claims: Claims,
  readings: readonly DimensionReading[],
): void {
  const { linework, classes } = facts
  const c = linework.coords
  for (const reading of readings) {
    if (!sureDimension(reading)) continue
    // An item another dimension holds is shared: the two join, as `claimText` does for a family.
    const items = dimensionItems(facts, reading).filter((t) => {
      const owner = claims.textOwner(t)
      return owner < 0 || claims.family[owner] === FAMILY.dimension
    })
    if (!items.length) continue
    const usable = (s: number) =>
      classes[s] !== SNAP_CLASS.structure && classes[s] !== SNAP_CLASS.hatch
    const [w0, w1] = reading.witness
    const line = strokesAlong(facts, reading.line.a, reading.line.b, S.onDimensionMm, usable)
    const dx = w1.x - w0.x
    const dy = w1.y - w0.y
    const span = Math.hypot(dx, dy) || 1
    const along = (x: number, y: number) => ((x - w0.x) * dx + (y - w0.y) * dy) / span
    const inSpan = line.filter((s) => {
      const a = along(c[4 * s], c[4 * s + 1])
      const b = along(c[4 * s + 2], c[4 * s + 3])
      return Math.max(a, b) >= -0.5 && Math.min(a, b) <= span + 0.5
    })
    if (!inSpan.length) continue
    const id = claims.create('dimension', reading.text.trim())
    claims.penPath[id] = facts.pathOf[inSpan[0]]
    for (const s of inSpan) claims.claim(id, s)
    for (const t of items) claims.claimText(id, t)
    // Ticks, arrows and witness lines: what the classes call a dimension at the witness points.
    for (const w of reading.witness) {
      const box = padBox({ minX: w.x, minY: w.y, maxX: w.x, maxY: w.y }, 1.5)
      for (const s of facts.segments.query(box))
        if (classes[s] === SNAP_CLASS.dimension) claims.claim(id, s)
    }
  }
}

/** A joined line that looks like dashes: its pieces apart along it, and their pattern. */
function dashPattern(linework: PageLinework, line: number, segments: readonly number[]) {
  const c = linework.coords
  const ax = linework.lines[4 * line]
  const ay = linework.lines[4 * line + 1]
  const dx = linework.lines[4 * line + 2] - ax
  const dy = linework.lines[4 * line + 3] - ay
  const span = Math.hypot(dx, dy)
  if (span < S.dashMinSpanMm) return null
  const ux = dx / span
  const uy = dy / span
  const at = (x: number, y: number) => (x - ax) * ux + (y - ay) * uy
  const spans = segments
    .map((s) => {
      const a = at(c[4 * s], c[4 * s + 1])
      const b = at(c[4 * s + 2], c[4 * s + 3])
      return [Math.min(a, b), Math.max(a, b)] as [number, number]
    })
    .sort((p, q) => p[0] - q[0])
  const pieces: [number, number][] = []
  for (const piece of spans) {
    const last = pieces.at(-1)
    if (last && piece[0] <= last[1] + 0.05) last[1] = Math.max(last[1], piece[1])
    else pieces.push([...piece])
  }
  if (pieces.length < 2) return null
  const lengths = pieces.map((piece) => piece[1] - piece[0])
  const gaps = pieces.slice(1).map((piece, i) => piece[0] - pieces[i][1])
  const gapped = gaps.reduce((sum, gap) => sum + gap, 0)
  if (gapped < S.dashGapShare * span) return null
  if (pieces.length === 2) {
    if (Math.max(...lengths) > S.dashPairMaxMm) return null
  } else if (Math.max(...lengths.slice(1, -1)) > S.dashMaxMm) return null
  // The pattern: the lengths inside the run (its ends may be cut), to a quarter millimetre.
  const quarter = (mm: number) => Math.round(mm * 4) / 4
  const inside = lengths.length > 2 ? lengths.slice(1, -1) : lengths
  const pattern = [...new Set(inside.map(quarter))].sort((a, b) => a - b).slice(0, 4)
  const gap = quarter(gaps.slice().sort((a, b) => a - b)[gaps.length >> 1])
  return { pattern: `${pattern.join(',')}/${gap}` }
}

/** Dashed runs of joined lines, not hatch, on segments nobody holds yet. */
function claimDashes(facts: PageFacts, claims: Claims): number[] {
  const { linework } = facts
  const byLine = new Map<number, number[]>()
  for (let s = 0; s < linework.segmentCount; s++) {
    const line = linework.segmentLines[s]
    if (line < 0 || linework.lineFlags[line] & LINEWORK_HATCH) continue
    const list = byLine.get(line)
    if (list) list.push(s)
    else byLine.set(line, [s])
  }
  const lines: number[] = []
  for (const [line, segments] of byLine) {
    const free = segments.filter((s) => claims.ownerOf(s) < 0)
    if (free.length < segments.length / 2) continue
    const dash = dashPattern(linework, line, segments)
    if (!dash) continue
    lines.push(line)
    const id = claims.create('dashed')
    claims.shape[id] = dash.pattern
    claims.penPath[id] = facts.pathOf[segments[0]]
    for (const s of free) claims.claim(id, s)
  }
  return lines
}

/** Clusters of class `symbol` that nobody holds. */
function claimSymbols(facts: PageFacts, claims: Claims): void {
  const { linework, classes } = facts
  const asLines = new Uint8Array(linework.segmentCount)
  let any = false
  for (let s = 0; s < linework.segmentCount; s++)
    if (classes[s] === SNAP_CLASS.symbol && claims.ownerOf(s) < 0) {
      asLines[s] = 1
      any = true
    }
  if (!any) return
  // `EDGE_CLASS.line` is 1: every marked segment is a line to the clusters.
  for (const cluster of edgeClusters(linework, facts.segments, asLines, 0.35).clusters) {
    const id = claims.create('symbol')
    claims.shape[id] = cluster.hash
    for (const s of cluster.segments) claims.claim(id, s)
  }
}

/** Per path the root of the object it goes to, -1 for none (see the module comment). */
function pathOwners(facts: PageFacts, claims: Claims): Int32Array {
  const { paths, linework } = facts
  const out = new Int32Array(paths.count).fill(-1)
  const shares = new Map<number, { length: number; owners: Set<number> }>()
  for (let p = 0; p < paths.count; p++) {
    const first = paths.firstSegment[p]
    const count = paths.segmentCount[p]
    if (count === 0) continue
    if (count === 1) {
      out[p] = claims.ownerOf(first)
      continue
    }
    shares.clear()
    for (let s = first; s < first + count; s++) {
      const owner = claims.ownerOf(s)
      if (owner < 0) continue
      const family = claims.family[owner]
      const share = shares.get(family) ?? { length: 0, owners: new Set() }
      share.length += pathLength(linework, s) + 1e-6
      share.owners.add(owner)
      shares.set(family, share)
    }
    let best: { length: number; owners: Set<number> } | null = null
    for (const share of shares.values()) if (!best || share.length > best.length) best = share
    if (!best || best.length < S.pathShare * (facts.lengths[p] + count * 1e-6)) continue
    const [head, ...rest] = best.owners
    for (const owner of rest) claims.union(head, owner)
    out[p] = head
  }
  for (let p = 0; p < paths.count; p++) if (out[p] >= 0) out[p] = claims.root(out[p])
  return out
}

/** A white mask drawn just before text `t`, or -1 (see the module comment). */
function maskOf(facts: PageFacts, t: number): number {
  const { paths, texts, itemAt } = facts
  const at = boxCenter(facts.textBox(t))
  const stop = Math.max(-1, texts.ordinal[t] - S.maskOps)
  for (let o = texts.ordinal[t] - 1; o > stop; o--) {
    const p = itemAt[o]
    if (p < 0) continue
    const style = paths.styles[paths.style[p]]
    if (!isMask(style) || paths.segmentCount[p] > S.maskMaxSegments) return -1
    const box = padBox(boxAt(facts.boxes, p), style.widthMm / 2)
    if (spanOf(box) > S.maskMaxMm) return -1
    return at.x >= box.minX && at.x <= box.maxX && at.y >= box.minY && at.y <= box.maxY ? p : -1
  }
  return -1
}

/** Paints only white: a filled box, or the thick white stroke of an MTEXT mask. */
function isMask(style: LineworkPathStyle): boolean {
  const stroke = !!style.stroke && style.stroke !== 'none'
  const fill = !!style.fill && style.fill !== 'none'
  if (!stroke && !fill) return false
  return (!stroke || isMaskFill(style.stroke!)) && (!fill || isMaskFill(style.fill!))
}

/** The family of a path no reader took, by its class. */
function familyOfClass(klass: number): SimilarFamily {
  switch (klass) {
    case SNAP_CLASS.structure:
      return 'structure'
    case SNAP_CLASS.line:
      return 'line'
    case SNAP_CLASS.dimension:
      return 'dimension'
    case SNAP_CLASS.annotation:
      return 'annotation'
    case SNAP_CLASS.symbol:
      return 'symbol'
    case SNAP_CLASS.shx:
      return 'strokes'
    case SNAP_CLASS.hatch:
      return 'hatch'
    case SNAP_CLASS.furniture:
      return 'furniture'
    default:
      return 'unknown'
  }
}

/** A pen as a width and a color: fills have no width (see `SimilarObjects`). */
const widthName = (style: LineworkPathStyle) =>
  !style.stroke || style.stroke === 'none' ? 'fill' : `${Math.round(style.widthMm * 100) / 100}mm`
const colorName = (style: LineworkPathStyle) =>
  (!style.stroke || style.stroke === 'none' ? style.fill : style.stroke) ?? 'none'

/** The page's objects (see the module comment). Needs `paths`, `texts` and ordinals. */
export function similarObjects(
  facts: PageFacts,
  runs: readonly PdfTextRun[],
  notes: SimilarNotes = {},
): SimilarObjects {
  const { linework, classes, texts } = facts
  const claims = new Claims(facts)
  const flags = linework.segmentFlags.slice()
  for (let s = 0; s < flags.length; s++)
    if (classes[s] === SNAP_CLASS.hatch) flags[s] |= LINEWORK_HATCH
  const read = { ...linework, segmentFlags: flags }
  const index = segmentIndex(read)
  // Each reader may fail on a page's oddities: what it would have found falls back to kind + pen.
  const attempt = <T>(name: string, fallback: T, run: () => T): T => {
    const start = performance.now()
    try {
      return run()
    } catch (error) {
      notes.failed?.(name, error)
      return fallback
    } finally {
      notes.took?.(name, performance.now() - start)
    }
  }
  const phrases = attempt('phrases', [], () => textPhrases(runs))
  const readings = attempt(
    'dimensions',
    [],
    () => readDimensions({ runs, linework: read, index }).dimensions,
  )
  const grids = attempt(
    'grids',
    [],
    () => readGrids({ runs, linework: read, index, dimensions: readings }).grids,
  )
  attempt('grids', undefined, () => claimGrids(facts, claims, grids))
  const dimensionTexts = new Set<number>()
  for (const reading of readings)
    if (sureDimension(reading))
      for (const t of dimensionItems(facts, reading)) dimensionTexts.add(t)
  attempt('tags', undefined, () => claimTags(facts, claims, phrases, index, dimensionTexts))
  attempt('dimensions', undefined, () => claimDimensions(facts, claims, readings))
  const dashedLines = attempt('dashes', [] as number[], () => claimDashes(facts, claims))
  attempt('symbols', undefined, () => claimSymbols(facts, claims))
  // One object per text chain nobody holds.
  for (let t = 0; t < texts.count; t++)
    if (texts.strings[t].trim() && claims.textOwner(t) < 0)
      claims.claimText(claims.create('text', chainWords(texts, t)), t)
  const start = performance.now()
  const table = tableOf(facts, claims, pathOwners(facts, claims), dashedLines)
  notes.took?.('table', performance.now() - start)
  return table
}

/** Reports of a reading, for surveys. */
export interface SimilarNotes {
  failed?(reader: string, error: unknown): void
  took?(reader: string, ms: number): void
}

const chainWords = (texts: LineworkTexts, t: number) => {
  const first = texts.chain[t]
  let words = ''
  for (let k = first; k < texts.count && texts.chain[k] === first; k++) words += texts.strings[k]
  return words.trim()
}

/** The finds as flat arrays, each object with its pen, layer, box and hideable items. */
function tableOf(
  facts: PageFacts,
  claims: Claims,
  owners: Int32Array,
  dashedLines: readonly number[],
): SimilarObjects {
  const { linework, paths, texts, classes } = facts
  const names: string[] = []
  const nameIds = new Map<string, number>()
  const nameOf = (name: string) => {
    let id = nameIds.get(name)
    if (id === undefined) {
      id = names.length
      names.push(name)
      nameIds.set(name, id)
    }
    return id
  }
  // Objects in claims' numbering get a row; paths nobody holds get one each.
  const rows = new Map<number, number>()
  const family: number[] = []
  const penPath: number[] = []
  const roots: number[] = []
  const rowOf = (root: number) => {
    let row = rows.get(root)
    if (row === undefined) {
      row = family.length
      rows.set(root, row)
      family.push(claims.family[root])
      penPath.push(claims.penPath[root])
      roots.push(root)
    }
    return row
  }
  const pathObject = new Int32Array(paths.count).fill(-1)
  const textObject = new Int32Array(texts.count).fill(-1)
  for (let t = 0; t < texts.count; t++) {
    const owner = claims.textOwner(t)
    if (owner >= 0) textObject[t] = rowOf(owner)
  }
  for (let p = 0; p < paths.count; p++) {
    if (!facts.drawn[p]) continue
    const style = paths.styles[paths.style[p]]
    if (owners[p] >= 0) pathObject[p] = rowOf(owners[p])
    else {
      pathObject[p] = family.length
      family.push(
        FAMILY[
          style.dashed && facts.classOf[p] !== SNAP_CLASS.hatch
            ? 'dashed'
            : style.fill === 'pattern' && (!style.stroke || style.stroke === 'none')
              ? 'hatch'
              : familyOfClass(facts.classOf[p])
        ],
      )
      penPath.push(p)
      roots.push(-1)
    }
  }
  // Masks go with their text.
  for (let t = 0; t < texts.count; t++) {
    if (textObject[t] < 0) continue
    const mask = maskOf(facts, t)
    if (mask >= 0 && pathObject[mask] < 0) pathObject[mask] = textObject[t]
  }
  const count = family.length
  const pathCounts = new Int32Array(count + 1)
  const textCounts = new Int32Array(count + 1)
  for (let p = 0; p < paths.count; p++)
    if (pathObject[p] >= 0 && facts.hideablePaths[p]) pathCounts[pathObject[p] + 1]++
  for (let t = 0; t < texts.count; t++)
    if (textObject[t] >= 0 && facts.hideableTexts[t]) textCounts[textObject[t] + 1]++
  for (let o = 0; o < count; o++) {
    pathCounts[o + 1] += pathCounts[o]
    textCounts[o + 1] += textCounts[o]
  }
  const pathList = new Int32Array(pathCounts[count])
  const textList = new Int32Array(textCounts[count])
  const pathFill = pathCounts.slice()
  const textFill = textCounts.slice()
  const out = {
    width: new Int32Array(count).fill(-1),
    color: new Int32Array(count).fill(-1),
    text: new Int32Array(count).fill(-1),
    layer: new Int32Array(count).fill(-1),
    weight: new Int32Array(count).fill(1),
    structure: new Uint8Array(count),
    boxes: new Float64Array(4 * count),
  }
  for (let i = 0; i < 4 * count; i += 4) {
    out.boxes[i] = out.boxes[i + 1] = Infinity
    out.boxes[i + 2] = out.boxes[i + 3] = -Infinity
  }
  const stretch = (o: number, box: PdfBox) => {
    const b = out.boxes
    const i = 4 * o
    b[i] = Math.min(b[i], box.minX)
    b[i + 1] = Math.min(b[i + 1], box.minY)
    b[i + 2] = Math.max(b[i + 2], box.maxX)
    b[i + 3] = Math.max(b[i + 3], box.maxY)
  }
  const layerOf = (group: number) =>
    group >= 0 && linework.groups[group]
      ? nameOf(`layer:${linework.groups[group].layerIds.join(',')}`)
      : -1
  const longest = new Int32Array(count).fill(-1)
  const structureLength = new Float64Array(count)
  const allLength = new Float64Array(count)
  for (let p = 0; p < paths.count; p++) {
    const o = pathObject[p]
    if (o < 0) continue
    if (facts.hideablePaths[p]) pathList[pathFill[o]++] = p
    if (paths.segmentCount[p]) {
      stretch(o, {
        minX: facts.boxes[4 * p],
        minY: facts.boxes[4 * p + 1],
        maxX: facts.boxes[4 * p + 2],
        maxY: facts.boxes[4 * p + 3],
      })
      if (out.layer[o] < 0) out.layer[o] = layerOf(linework.segmentGroups[paths.firstSegment[p]])
    }
    if (!facts.drawn[p]) continue
    if (longest[o] < 0 || facts.lengths[p] > facts.lengths[longest[o]]) longest[o] = p
    allLength[o] += facts.lengths[p]
    const first = paths.firstSegment[p]
    for (let s = first; s < first + paths.segmentCount[p]; s++)
      if (classes[s] === SNAP_CLASS.structure) structureLength[o] += pathLength(linework, s)
  }
  for (let t = 0; t < texts.count; t++) {
    const o = textObject[t]
    if (o < 0) continue
    if (facts.hideableTexts[t]) textList[textFill[o]++] = t
    stretch(o, facts.textBox(t))
    if (out.layer[o] < 0) out.layer[o] = layerOf(texts.groups[t])
  }
  const knownShape: (string | null)[] = new Array(count).fill(null)
  let drawnStructure = 0
  let drawnLines = 0
  for (let o = 0; o < count; o++) {
    const root = roots[o]
    if (root >= 0) {
      out.weight[o] = claims.weight[root]
      if (claims.words[root]) out.text[o] = nameOf(`text:${claims.words[root]}`)
      knownShape[o] = claims.shape[root]
    }
    const p = penPath[o] >= 0 ? penPath[o] : longest[o]
    if (p >= 0) {
      const style = paths.styles[paths.style[p]]
      out.width[o] = nameOf(widthName(style))
      out.color[o] = nameOf(colorName(style))
    } else {
      const t = textList[textCounts[o]] ?? -1
      const style =
        t >= 0 && textCounts[o + 1] > textCounts[o] ? texts.styles[texts.style[t]] : null
      out.width[o] = nameOf(style ? `${style.font} ${Math.round(style.sizeMm * 100) / 100}mm` : '')
      out.color[o] = nameOf(style?.fill ?? 'none')
    }
    const name = SIMILAR_FAMILIES[family[o]]
    out.structure[o] =
      name === 'structure' ||
      name === 'grid' ||
      (name === 'dashed' && structureLength[o] >= 0.5 * allLength[o] && allLength[o] > 0)
        ? 1
        : 0
    if (name === 'structure' || (name === 'dashed' && out.structure[o]))
      drawnStructure += allLength[o]
    else if (name === 'line' || name === 'dashed') drawnLines += allLength[o]
  }
  const table = {
    count,
    structureShare: drawnStructure / (drawnStructure + drawnLines || 1),
    family: Uint8Array.from(family),
    ...out,
    pathStart: pathCounts,
    pathList,
    textStart: textCounts,
    textList,
    pathObject,
    textObject,
    names,
    knownShape,
    dashedLines: Int32Array.from(dashedLines),
  }
  return { ...table, shape: shapesOf(facts, table, nameOf) }
}

/** Per object its shape for Same shape, as an index into `names`, -1 for none. */
function shapesOf(
  facts: PageFacts,
  objects: Omit<SimilarObjects, 'shape'>,
  nameOf: (name: string) => number,
) {
  const { paths, linework } = facts
  const out = new Int32Array(objects.count).fill(-1)
  const c = linework.coords
  for (let o = 0; o < objects.count; o++) {
    const known = objects.knownShape[o]
    if (known !== null) {
      out[o] = nameOf(`shape:${SIMILAR_FAMILIES[objects.family[o]]}:${known}`)
      continue
    }
    if (objects.pathStart[o + 1] - objects.pathStart[o] !== 1) continue
    const p = objects.pathList[objects.pathStart[o]]
    const count = paths.segmentCount[p]
    if (count === 0 || count > S.shapeMaxSegments) continue
    const first = paths.firstSegment[p]
    // One stroke: its length is its shape, and `shapeHash` would only spell that out.
    out[o] =
      count === 1
        ? nameOf(
            `shape:${Math.round(Math.hypot(c[4 * first + 2] - c[4 * first], c[4 * first + 3] - c[4 * first + 1]) / PDF_REGION_SYMBOLS.shapeHashMm)}`,
          )
        : nameOf(
            `shape:${shapeHash(
              linework,
              Array.from({ length: count }, (_, k) => first + k),
            )}`,
          )
  }
  return out
}
