/**
 * Hide similar's matcher: what lies under a point or in a window of a page, and the groups of like
 * items, for a temporary hide. Pure: no DOM and no React. Page mm; everything named is an index
 * into the page's `LineworkPaths` and `LineworkTexts`.
 *
 * - **Read a page** with `ordinals: true` (`PageLinework`), with its snap classes (one byte per
 *   segment) and text runs. `similarIndex` reads the page once: whole objects (`./similar-objects.ts`)
 *   and flat arrays. It is the slow step and keeps by page; everything after it answers from arrays.
 * - **A group** is the objects of one family and pen (HS2), counted over the whole page. The chips
 *   widen it (`anyColor`, `anyWidth`) or narrow it (`sameShape`, `sameText`, `sameLayer`,
 *   `onlyInWindow`). A partition of the page's objects is worked out once per chip state.
 * - **What will really hide:** an index holds only what `hideableOrdinals` lets through (paths that
 *   clip stay out, a text item comes with its whole chain), so a group's `paths` and `texts` are what
 *   a mask takes and `count` counts what is left. `hidden` and `layerOn` leave out what no longer
 *   shows; a pick does not land on them.
 * - **A page that cannot be matched** gives no groups and a reason (`SIMILAR_REASON_TEXT`), never an
 *   exception: too dense, no ordinals (a PDFium reading), or no classes for this reading yet.
 */
import { PDF_HIDE_SIMILAR } from '../../config/pdf-policy'
import { lineworkGroupVisible, type PageLinework } from '../../integrations/pdf/linework'
import { isHiddenOrdinal, type PdfHiddenMask } from '../../integrations/pdf/hidden-ops'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { Point2 } from '../../geometry/vec2'
import { segmentMeetsBox } from './edge-classes'
import {
  FAMILY_KIND,
  type PageFacts,
  SIMILAR_FAMILIES,
  type SimilarFamily,
  type SimilarNotes,
  type SimilarObjects,
  pageFacts,
  similarObjects,
  toSegmentMm,
} from './similar-objects'
import type { DrawingPreset, SimilarGroup } from './similar-types'

export type { DrawingPreset, SimilarGroup } from './similar-types'

/** Why a page gives no groups. */
export type SimilarReason = 'no-ordinals' | 'too-dense' | 'no-classes'

/** What to tell the user (`no-classes` is a wait: the page's classes are on their way). */
export const SIMILAR_REASON_TEXT: Record<SimilarReason, string> = {
  'no-ordinals': 'Drawing items of this page cannot be hidden: its lines were read another way.',
  'too-dense': 'This page is too dense to match its drawing.',
  'no-classes': 'This page is still being read.',
}

/** The chips (HS2). Unset: kind and pen, over the whole page. */
export interface SimilarRefine {
  anyColor?: boolean
  anyWidth?: boolean
  sameShape?: boolean
  sameText?: boolean
  /** Same PDF layer, where the file has layers. */
  sameLayer?: boolean
  /** Only what lies in the window. A pick needs `box` for it. */
  onlyInWindow?: boolean
}

/** A page's reading. `runs` may be left out only when an index was built with them. */
export interface SimilarPage {
  linework: PageLinework
  /** One `SNAP_CLASS` per segment of this reading. */
  classes: Uint8Array
  /** The page's text runs: without them, what reads text direction finds less (`runsOfTexts`). */
  runs?: readonly PdfTextRun[]
}

/** What no longer shows: left out of every answer. */
export interface SimilarShown {
  /** The page's current mask. */
  hidden?: PdfHiddenMask | null
  /** The tab's PDF layers, as `lineworkGroupVisible` asks; absent: all on. */
  layerOn?: (layerId: string) => boolean | undefined
}

/** One page read for matching (`similarIndex`). */
export interface SimilarIndex {
  linework: PageLinework
  /** Why it answers nothing, or null. */
  reason: SimilarReason | null
  /** Time the reading took, ms. */
  ms: number
  /** @internal */
  page: ReadyPage | null
}

interface ReadyPage {
  facts: PageFacts
  objects: SimilarObjects
  partitions: Map<string, Partition>
}

/** The page's objects split by one chip state. */
interface Partition {
  /** Per object its group. */
  groupOf: Int32Array
  /** The objects of group `g`: `members[start[g]]` to `members[start[g + 1] - 1]`. */
  start: Int32Array
  members: Int32Array
}

/** Either a page or an index already built. */
type Source = SimilarPage | { index: SimilarIndex }

const memo = new WeakMap<
  PageLinework,
  { classes: Uint8Array; runs: readonly PdfTextRun[] | undefined; index: SimilarIndex }
>()

/**
 * Reads a page for matching, once: the same reading, classes and runs give the same index. Costs
 * about as much as reading a page's classes on a dense sheet, so build it off the input path; every
 * answer after it is within a frame.
 */
export function similarIndex(page: SimilarPage, notes?: SimilarNotes): SimilarIndex {
  const { linework, classes, runs } = page
  const known = similarIndexKnown(page)
  if (known) return known
  const start = performance.now()
  const finish = (reason: SimilarReason | null, ready: ReadyPage | null): SimilarIndex => {
    const index = { linework, reason, ms: performance.now() - start, page: ready }
    memo.set(linework, { classes, runs, index })
    return index
  }
  const reason = similarPageReason(page)
  if (reason) return finish(reason, null)
  const facts = pageFacts(linework, classes)
  const objects = similarObjects(facts, runs ?? runsOfTexts(linework), notes)
  return finish(null, { facts, objects, partitions: new Map() })
}

/** The index already made for this page, or null. */
export function similarIndexKnown(page: SimilarPage): SimilarIndex | null {
  const known = memo.get(page.linework)
  return known &&
    known.classes === page.classes &&
    (page.runs === undefined || known.runs === page.runs)
    ? known.index
    : null
}

/** Why a page answers nothing, known without reading it. */
export function similarPageReason({ linework, classes }: SimilarPage): SimilarReason | null {
  if (linework.tooDense) return 'too-dense'
  if (linework.ordinalCount === undefined || !linework.paths?.ordinal || !linework.texts)
    return 'no-ordinals'
  return classes.length === linework.segmentCount ? null : 'no-classes'
}

/**
 * The page's objects, for a job: the slow half of `similarIndex`, on plain arrays, so it can run in a
 * worker (`pdf.similar-index`). `similarIndexFrom` makes the index of them where the page is.
 */
export const similarPageObjects = (page: SimilarPage, notes?: SimilarNotes): SimilarObjects =>
  similarObjects(
    pageFacts(page.linework, page.classes),
    page.runs ?? runsOfTexts(page.linework),
    notes,
  )

/**
 * The index of a page whose objects were read elsewhere. Makes the page's facts here (a segment
 * grid and other things a worker cannot hand back), so `similarIndex` of the page answers at once.
 */
export function similarIndexFrom(page: SimilarPage, objects: SimilarObjects): SimilarIndex {
  const start = performance.now()
  const facts = pageFacts(page.linework, page.classes)
  const ready = { facts, objects, partitions: new Map() }
  const index = {
    linework: page.linework,
    reason: null,
    ms: performance.now() - start,
    page: ready,
  }
  memo.set(page.linework, { classes: page.classes, runs: page.runs, index })
  return index
}

/**
 * Text runs from the painted text, for a caller without the page's runs. The boxes do not say which
 * way text reads: a box longer than high reads along x, a tall one along y, both forwards. Readers
 * that need the baseline (rotated pages) find less than they would from real runs.
 */
function runsOfTexts(linework: PageLinework): PdfTextRun[] {
  const texts = linework.texts
  if (!texts) return []
  return Array.from({ length: texts.count }, (_, t) => {
    const [minX, minY, maxX, maxY] = texts.boxes.subarray(4 * t, 4 * t + 4)
    const along = maxX - minX >= maxY - minY || texts.strings[t].trim().length < 2
    return {
      text: texts.strings[t],
      startMm: { x: minX, y: minY },
      endMm: along ? { x: maxX, y: minY } : { x: minX, y: maxY },
      upMm: along ? { x: 0, y: maxY - minY } : { x: minX - maxX, y: 0 },
      boxMm: { minX, minY, maxX, maxY },
      endsLine: true,
      angleDeg: along ? 0 : 90,
    }
  })
}

const indexOf = (source: Source): SimilarIndex =>
  'index' in source ? source.index : similarIndex(source)

const refineKey = (refine: SimilarRefine) =>
  `${refine.anyColor ? 'c' : ''}${refine.anyWidth ? 'w' : ''}${refine.sameShape ? 's' : ''}${refine.sameText ? 't' : ''}${refine.sameLayer ? 'l' : ''}`

/** The groups of a chip state (see the module comment), kept per state. */
function partitionOf(page: ReadyPage, refine: SimilarRefine): Partition {
  const key = refineKey(refine)
  const known = page.partitions.get(key)
  if (known) return known
  const { objects } = page
  const n = objects.count
  let ids = Int32Array.from(objects.family)
  /** `ids` split further by `values` (each step a linear pass; two numbers in a safe key). */
  const by = (values: ArrayLike<number>) => {
    const seen = new Map<number, number>()
    const next = new Int32Array(n)
    for (let o = 0; o < n; o++) {
      const pair = ids[o] * 0x400000 + (values[o] + 1)
      let id = seen.get(pair)
      if (id === undefined) {
        id = seen.size
        seen.set(pair, id)
      }
      next[o] = id
    }
    ids = next
  }
  if (!refine.anyWidth) by(objects.width)
  if (!refine.anyColor) by(objects.color)
  if (refine.sameShape) by(objects.shape)
  if (refine.sameText) by(objects.text)
  if (refine.sameLayer) by(objects.layer)
  // Empty objects (nothing hideable) keep their group but no place in it.
  const size = (o: number) =>
    objects.pathStart[o + 1] -
    objects.pathStart[o] +
    objects.textStart[o + 1] -
    objects.textStart[o]
  let groups = 0
  for (let o = 0; o < n; o++) groups = Math.max(groups, ids[o] + 1)
  const start = new Int32Array(groups + 1)
  for (let o = 0; o < n; o++) if (size(o)) start[ids[o] + 1]++
  for (let g = 0; g < groups; g++) start[g + 1] += start[g]
  const fill = start.slice()
  const members = new Int32Array(start[groups])
  for (let o = 0; o < n; o++) if (size(o)) members[fill[ids[o]]++] = o
  const partition = { groupOf: ids, start, members }
  page.partitions.set(key, partition)
  return partition
}

/** What still shows of a page, as tests on items; `all` when nothing is left out. */
function showing(page: ReadyPage, shown: SimilarShown | undefined) {
  const { linework, paths, texts } = page.facts
  const { hidden, layerOn } = shown ?? {}
  const layerShows = (group: number) =>
    !layerOn || group < 0 || lineworkGroupVisible(linework.groups[group], layerOn)
  return {
    all: !hidden && !layerOn,
    path: (p: number) =>
      !isHiddenOrdinal(hidden, paths.ordinal![p]) &&
      (!paths.segmentCount[p] || layerShows(linework.segmentGroups[paths.firstSegment[p]])),
    text: (t: number) => !isHiddenOrdinal(hidden, texts.ordinal[t]) && layerShows(texts.groups[t]),
  }
}

const NOUNS: Record<SimilarFamily, [string, string]> = {
  grid: ['gridline', 'gridlines'],
  tag: ['tag', 'tags'],
  dimension: ['dimension', 'dimensions'],
  dashed: ['dashed line', 'dashed lines'],
  symbol: ['symbol', 'symbols'],
  text: ['text', 'texts'],
  strokes: ['text stroke', 'text strokes'],
  hatch: ['hatch line', 'hatch lines'],
  structure: ['structure line', 'structure lines'],
  line: ['line', 'lines'],
  annotation: ['annotation line', 'annotation lines'],
  furniture: ['sheet frame item', 'sheet frame items'],
  unknown: ['drawing item', 'drawing items'],
}

const countText = (count: number, nouns: readonly [string, string]) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? nouns[0] : nouns[1]}`

/** "11 tags ST 1" when they all read alike, else "17 tags". */
function labelOf(objects: SimilarObjects, family: SimilarFamily, count: number, sameText: number) {
  const noun = countText(count, NOUNS[family])
  if (sameText < 0 || family === 'grid' || family === 'dimension') return noun
  return `${noun} ${objects.names[sameText].slice('text:'.length)}`
}

/** A group's name, the same for the same chips: pen, then what narrowed it. */
function groupId(page: ReadyPage, refine: SimilarRefine, o: number, windowed: boolean): string {
  const { objects } = page
  const parts: string[] = [SIMILAR_FAMILIES[objects.family[o]]]
  if (!refine.anyWidth) parts.push(objects.names[objects.width[o]])
  if (!refine.anyColor) parts.push(objects.names[objects.color[o]])
  if (refine.sameShape && objects.shape[o] >= 0) parts.push(objects.names[objects.shape[o]])
  if (refine.sameText && objects.text[o] >= 0) parts.push(objects.names[objects.text[o]])
  if (refine.sameLayer && objects.layer[o] >= 0) parts.push(objects.names[objects.layer[o]])
  if (windowed) parts.push('window')
  return parts.join('|')
}

/** The objects `list` as a group, what no longer shows left out; null when nothing is left. */
function groupOfObjects(
  page: ReadyPage,
  list: ArrayLike<number>,
  from: number,
  to: number,
  shows: ReturnType<typeof showing>,
  meta: { id: string; kind?: SimilarGroup['kind'] },
): SimilarGroup | null {
  const { objects } = page
  const paths: number[] = []
  const texts: number[] = []
  let count = 0
  let sameText = -2
  for (let i = from; i < to; i++) {
    const o = list[i]
    const before = paths.length + texts.length
    for (let k = objects.pathStart[o]; k < objects.pathStart[o + 1]; k++)
      if (shows.all || shows.path(objects.pathList[k])) paths.push(objects.pathList[k])
    for (let k = objects.textStart[o]; k < objects.textStart[o + 1]; k++)
      if (shows.all || shows.text(objects.textList[k])) texts.push(objects.textList[k])
    if (paths.length + texts.length === before) continue
    count += objects.weight[o]
    sameText = sameText === -2 || sameText === objects.text[o] ? objects.text[o] : -1
  }
  if (!count) return null
  const family = SIMILAR_FAMILIES[objects.family[list[from]]]
  return {
    id: meta.id,
    label: labelOf(objects, family, count, sameText),
    kind: meta.kind ?? FAMILY_KIND[family],
    count,
    paths,
    texts,
  }
}

/** The objects in a window: wholly inside it, or with `crossing` touching it. */
function objectsInWindow(page: ReadyPage, box: PdfBox, crossing: boolean): number[] {
  const { objects, facts } = page
  const { boxes } = objects
  const out: number[] = []
  for (let o = 0; o < objects.count; o++) {
    const minX = boxes[4 * o]
    const minY = boxes[4 * o + 1]
    const maxX = boxes[4 * o + 2]
    const maxY = boxes[4 * o + 3]
    if (maxX < box.minX || minX > box.maxX || maxY < box.minY || minY > box.maxY) continue
    if (minX >= box.minX && maxX <= box.maxX && minY >= box.minY && maxY <= box.maxY) out.push(o)
    else if (crossing && touches(objects, facts, o, box)) out.push(o)
  }
  return out
}

/** Whether a stroke or text of the object meets the box (its own box may only surround it). */
function touches(objects: SimilarObjects, facts: PageFacts, o: number, box: PdfBox): boolean {
  const { paths, linework, texts } = facts
  const c = linework.coords
  for (let k = objects.pathStart[o]; k < objects.pathStart[o + 1]; k++) {
    const p = objects.pathList[k]
    const first = paths.firstSegment[p]
    for (let s = first; s < first + paths.segmentCount[p]; s++)
      if (
        segmentMeetsBox({ x: c[4 * s], y: c[4 * s + 1] }, { x: c[4 * s + 2], y: c[4 * s + 3] }, box)
      )
        return true
  }
  for (let k = objects.textStart[o]; k < objects.textStart[o + 1]; k++) {
    const t = objects.textList[k]
    const b = texts.boxes
    if (
      b[4 * t + 2] >= box.minX &&
      b[4 * t] <= box.maxX &&
      b[4 * t + 3] >= box.minY &&
      b[4 * t + 1] <= box.maxY
    )
      return true
  }
  return false
}

/** Whether (x, y) lies inside the path's filled area, by its segments (even-odd). */
function insideFill(facts: PageFacts, p: number, x: number, y: number): boolean {
  const { paths, linework } = facts
  const c = linework.coords
  const first = paths.firstSegment[p]
  let hit = false
  for (let s = first; s < first + paths.segmentCount[p]; s++) {
    const ay = c[4 * s + 1]
    const by = c[4 * s + 3]
    if (ay > y === by > y) continue
    const ax = c[4 * s]
    if (x < ((c[4 * s + 2] - ax) * (y - ay)) / (by - ay) + ax) hit = !hit
  }
  return hit
}

/** What a pick found. */
export interface SimilarHit {
  /** The path or text item under the point; exactly one is set. */
  path: number | null
  text: number | null
  /** The whole object it belongs to (a tag: frame, leader, text), for the highlight. */
  paths: readonly number[]
  texts: readonly number[]
}

/** The answer of a pick. */
export interface SimilarPick {
  hit: SimilarHit | null
  /** Its group, null when nothing is under the point or nothing of it can be hidden. */
  group: SimilarGroup | null
  /** Which chips mean something for this pick. */
  chips: { sameText: boolean; sameShape: boolean; sameLayer: boolean }
  reason: SimilarReason | null
}

const NO_CHIPS = { sameText: false, sameShape: false, sameLayer: false }

/** The nearest thing shown within `reachMm` of the point, or null. */
function hitAt(
  page: ReadyPage,
  point: Point2,
  reachMm: number,
  shows: ReturnType<typeof showing>,
): { path: number; text: number } | null {
  const { facts, objects } = page
  const { linework, paths } = facts
  const c = linework.coords
  const box = {
    minX: point.x - reachMm,
    minY: point.y - reachMm,
    maxX: point.x + reachMm,
    maxY: point.y + reachMm,
  }
  let text = -1
  let textMm = Infinity
  for (const t of facts.textsNear(box)) {
    if (objects.textObject[t] < 0 || !shows.text(t)) continue
    const b = facts.textBox(t)
    const dx = Math.max(b.minX - point.x, 0, point.x - b.maxX)
    const dy = Math.max(b.minY - point.y, 0, point.y - b.maxY)
    const d = Math.hypot(dx, dy)
    if (d < textMm) {
      textMm = d
      text = t
    }
  }
  if (textMm === 0) return { path: -1, text }
  let path = -1
  let pathMm = Infinity
  for (const s of facts.segments.query(box)) {
    const p = facts.pathOf[s]
    if (!facts.drawn[p] || objects.pathObject[p] < 0 || !shows.path(p)) continue
    const d = toSegmentMm(point.x, point.y, c[4 * s], c[4 * s + 1], c[4 * s + 2], c[4 * s + 3])
    if (d > reachMm) continue
    // Ink on ink: the one drawn last is the one on top.
    if (d < pathMm - 0.02 || (d < pathMm + 0.02 && paths.ordinal![p] > paths.ordinal![path])) {
      pathMm = d
      path = p
    }
  }
  if (text >= 0 && textMm <= pathMm) return { path: -1, text }
  if (path >= 0) return { path, text: -1 }
  // In a dash's gap: the joined line is there, though no stroke is.
  const { dashedLines } = objects
  for (let i = 0; i < dashedLines.length; i++) {
    const l = dashedLines[i]
    const d = toSegmentMm(
      point.x,
      point.y,
      linework.lines[4 * l],
      linework.lines[4 * l + 1],
      linework.lines[4 * l + 2],
      linework.lines[4 * l + 3],
    )
    if (d > reachMm) continue
    const first = linework.segmentLines.indexOf(l)
    const p = first >= 0 ? facts.pathOf[first] : -1
    if (p >= 0 && objects.pathObject[p] >= 0 && shows.path(p)) return { path: p, text: -1 }
  }
  // Inside a fill: the smallest one.
  let area = Infinity
  for (let p = 0; p < paths.count; p++) {
    const fill = paths.styles[paths.style[p]].fill
    if (!fill || fill === 'none' || !facts.drawn[p]) continue
    if (objects.pathObject[p] < 0 || !shows.path(p)) continue
    const b = facts.boxes
    if (
      point.x < b[4 * p] ||
      point.x > b[4 * p + 2] ||
      point.y < b[4 * p + 1] ||
      point.y > b[4 * p + 3]
    )
      continue
    const size = (b[4 * p + 2] - b[4 * p]) * (b[4 * p + 3] - b[4 * p + 1])
    if (size < area && insideFill(facts, p, point.x, point.y)) {
      area = size
      path = p
    }
  }
  return path >= 0 ? { path, text: -1 } : null
}

/**
 * What lies under a page-mm point and its group (kind and pen, with the chips). `reachMm` is how
 * far from the point counts, in page mm; a text box under the point wins over lines through it. With
 * `onlyInWindow`, `box` and `crossing` name the window.
 */
export function similarToPick(
  input: Source &
    SimilarShown & {
      point: Point2
      reachMm: number
      refine?: SimilarRefine
      box?: PdfBox
      crossing?: boolean
    },
): SimilarPick {
  const index = indexOf(input)
  const page = index.page
  if (!page) return { hit: null, group: null, chips: NO_CHIPS, reason: index.reason }
  const refine = input.refine ?? {}
  const shows = showing(page, input)
  const found = hitAt(page, input.point, input.reachMm, shows)
  if (!found) return { hit: null, group: null, chips: NO_CHIPS, reason: null }
  const { objects } = page
  const o = found.text >= 0 ? objects.textObject[found.text] : objects.pathObject[found.path]
  const partition = partitionOf(page, refine)
  const g = partition.groupOf[o]
  const windowed = !!refine.onlyInWindow && !!input.box
  const group = windowed
    ? groupInWindow(page, partition, g, input.box!, !!input.crossing, refine, shows, o)
    : groupOfObjects(page, partition.members, partition.start[g], partition.start[g + 1], shows, {
        id: groupId(page, refine, o, false),
      })
  const pathsOf = objects.pathList.slice(objects.pathStart[o], objects.pathStart[o + 1])
  const textsOf = objects.textList.slice(objects.textStart[o], objects.textStart[o + 1])
  return {
    hit: {
      path: found.path >= 0 ? found.path : null,
      text: found.text >= 0 ? found.text : null,
      paths: Array.from(pathsOf),
      texts: Array.from(textsOf),
    },
    group,
    chips: {
      sameText: objects.text[o] >= 0,
      sameShape: pathsOf.length > 0,
      sameLayer: objects.layer[o] >= 0,
    },
    reason: null,
  }
}

function groupInWindow(
  page: ReadyPage,
  partition: Partition,
  g: number,
  box: PdfBox,
  crossing: boolean,
  refine: SimilarRefine,
  shows: ReturnType<typeof showing>,
  o: number,
): SimilarGroup | null {
  const list = objectsInWindow(page, box, crossing).filter((k) => partition.groupOf[k] === g)
  return groupOfObjects(page, list, 0, list.length, shows, { id: groupId(page, refine, o, true) })
}

/** The answer of a window. */
export interface SimilarWindow {
  /** Largest first. */
  groups: SimilarGroup[]
  /** Which chips mean something for what the window holds. */
  chips: SimilarPick['chips']
  reason: SimilarReason | null
}

/**
 * The groups found in a window (page mm): wholly inside it, or with `crossing` touching it. Each
 * counts its whole page, or with `onlyInWindow` what lies in the window. Empty groups are dropped.
 */
export function similarInWindow(
  input: Source & SimilarShown & { box: PdfBox; crossing?: boolean; refine?: SimilarRefine },
): SimilarWindow {
  const index = indexOf(input)
  const page = index.page
  if (!page) return { groups: [], chips: NO_CHIPS, reason: index.reason }
  const refine = input.refine ?? {}
  const shows = showing(page, input)
  const partition = partitionOf(page, refine)
  const found = objectsInWindow(page, input.box, !!input.crossing)
  const byGroup = new Map<number, number[]>()
  const { objects } = page
  const chips = { ...NO_CHIPS }
  for (const o of found) {
    const pathCount = objects.pathStart[o + 1] - objects.pathStart[o]
    const size = pathCount + objects.textStart[o + 1] - objects.textStart[o]
    if (!size) continue
    chips.sameText ||= objects.text[o] >= 0
    chips.sameShape ||= pathCount > 0
    chips.sameLayer ||= objects.layer[o] >= 0
    const g = partition.groupOf[o]
    const list = byGroup.get(g)
    if (list) list.push(o)
    else byGroup.set(g, [o])
  }
  const windowed = !!refine.onlyInWindow
  const groups: SimilarGroup[] = []
  for (const [g, list] of byGroup) {
    const id = groupId(page, refine, list[0], windowed)
    // A group is found only by what of it in the window still shows.
    const inside =
      windowed || !shows.all ? groupOfObjects(page, list, 0, list.length, shows, { id }) : null
    if (!shows.all && !inside) continue
    const group = windowed
      ? inside
      : groupOfObjects(page, partition.members, partition.start[g], partition.start[g + 1], shows, {
          id,
        })
    if (group) groups.push(group)
  }
  groups.sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1))
  return { groups, chips, reason: null }
}

/**
 * `group` without the whole objects `left` names (a false match taken out by hand), counted and named
 * again. The same objects left out give the same id, so hiding it twice is one entry. Null when
 * nothing is left.
 */
export function similarWithout(
  input: { index: SimilarIndex } & SimilarShown & {
      group: SimilarGroup
      left: readonly Pick<SimilarHit, 'paths' | 'texts'>[]
    },
): SimilarGroup | null {
  const { index, group, left } = input
  const page = index.page
  if (!page || !left.length) return group
  const { pathObject, textObject } = page.objects
  const kept = new Set<number>()
  for (const p of group.paths) kept.add(pathObject[p])
  for (const t of group.texts) kept.add(textObject[t])
  const out = new Set<number>()
  for (const hit of left) {
    for (const p of hit.paths) if (kept.delete(pathObject[p])) out.add(pathObject[p])
    for (const t of hit.texts) if (kept.delete(textObject[t])) out.add(textObject[t])
  }
  if (!out.size) return group
  const list = [...kept].sort((a, b) => a - b)
  if (!list.length) return null
  const id = `${group.id}|without:${[...out].sort((a, b) => a - b).join(',')}`
  return groupOfObjects(page, list, 0, list.length, showing(page, input), { id, kind: group.kind })
}

/** What each preset takes, as families of objects. */
const PRESET_FAMILIES: Record<Exclude<DrawingPreset, 'structure-only'>, SimilarFamily[]> = {
  dimensions: ['dimension'],
  grids: ['grid'],
  'tags-text': ['tag', 'text', 'strokes'],
  hatch: ['hatch'],
}

const PRESET_LABEL: Record<DrawingPreset, { nouns: [string, string]; kind: SimilarGroup['kind'] }> =
  {
    dimensions: { nouns: ['dimension', 'dimensions'], kind: 'dimension' },
    grids: { nouns: ['gridline', 'gridlines'], kind: 'grid' },
    'tags-text': { nouns: ['tag or text', 'tags and texts'], kind: 'tag' },
    hatch: { nouns: ['hatch line', 'hatch lines'], kind: 'hatch' },
    'structure-only': { nouns: ['item not structure', 'items not structure'], kind: 'structure' },
  }

/** What Structure only keeps as well on a page whose classes fall short. */
const PLAIN_LINES = (['line', 'dashed'] as const).map((name) => SIMILAR_FAMILIES.indexOf(name))

/** The answer of a preset. */
export interface SimilarPreset {
  /** Null when the page holds nothing of it. */
  group: SimilarGroup | null
  reason: SimilarReason | null
  /** Structure only kept the page's plain lines too: its classes name too little as structure. */
  linesKept?: boolean
}

/**
 * One group per preset (HS7). Dimensions and gridlines keep their own text: Hide tags and text leaves
 * them. Structure only takes everything but structure, with gridlines kept whole (their strokes are
 * of class structure, and a bubble cannot stay without its line) and sheet furniture not exempt: the
 * plan names no exemption, so the title block goes too. On a page whose classes name less than
 * `structureMinShare` of its lines as structure the plain lines stay as well, and `linesKept` says
 * so: Ryan draws its walls in a thin grey pen, class `line`, and would lose them (plan, as built,
 * awaiting the owner's confirmation).
 */
export function presetGroup(
  input: Source & SimilarShown & { preset: DrawingPreset },
): SimilarPreset {
  const index = indexOf(input)
  const page = index.page
  if (!page) return { group: null, reason: index.reason }
  const { objects } = page
  const { preset } = input
  const list: number[] = []
  const linesKept =
    preset === 'structure-only' && objects.structureShare < PDF_HIDE_SIMILAR.structureMinShare
  if (preset === 'structure-only') {
    const plain = new Set<number>(linesKept ? PLAIN_LINES : [])
    for (let o = 0; o < objects.count; o++)
      if (!objects.structure[o] && !plain.has(objects.family[o])) list.push(o)
  } else {
    const wanted = new Set(PRESET_FAMILIES[preset])
    for (let o = 0; o < objects.count; o++)
      if (wanted.has(SIMILAR_FAMILIES[objects.family[o]])) list.push(o)
  }
  const { nouns, kind } = PRESET_LABEL[preset]
  const shows = showing(page, input)
  const group = groupOfObjects(page, list, 0, list.length, shows, { id: `preset:${preset}`, kind })
  if (!group) return { group: null, reason: null }
  return {
    group: { ...group, label: countText(group.count, nouns) },
    reason: null,
    ...(linesKept ? { linesKept } : {}),
  }
}
