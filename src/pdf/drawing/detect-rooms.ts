/**
 * The rooms pass: every room of a page's floor plans proposed at once, without a click per room.
 * Pure, page mm; run in the `pdf.detect-rooms` worker job (`../jobs/detect-rooms.ts`). `RM-5`'s
 * outputs (footprint, walls, doors) read this result. How rooms are told from other faces is
 * docs/plans/editor/pdf-room-detection-overhaul.md, `RD-1`.
 *
 * - **Without annotation** (`./room-lines.ts`): the view is read without its bubbles, tags,
 *   leaders, section and dimension lines, crossed voids, dashed detail boundaries and stair treads.
 * - **Which views** (`roomViewSkip`): plans and reflected ceiling plans, and views of no known kind
 *   (untitled, or the whole sheet). Not elevations, sections, details, schedules or legends; not key,
 *   framing, foundation or roof plans (the view's `kind` and `planType` as the drawing index reads
 *   them from its title). A view needs a scale (areas are real), between `PDF_DETECT_ROOMS`'s
 *   `minViewRatio` (larger is a detail) and `maxViewRatio` (smaller is a key plan). A page without
 *   views is one view (the page without its title block) at the sheet's scale.
 * - **Only the plan** (`pageLayout`, `./plan-extent.ts`): no rooms mostly (`asideFaceShare` of
 *   their box) inside the index's tables, the title block, a legend or key plan under its heading,
 *   or a block of notes. A view the index could not bound (none, untitled, the sheet's own title as
 *   `wholeSheet`, or one view over `sheetViewShare` of the drawing area) is bounded by the
 *   gridlines' extent, else by the largest cluster of structure linework: rooms only with their
 *   seed inside it (`outside-plan`). A face holding a heading in a small closed frame is a legend.
 *   **Cells** (`cell`): a face its text covers by `cellTextShare`, or a rectangle with text at most
 *   `cellTextHeights` text heights across with two more like it in its row or column.
 * - **Faces:** the view's face map exactly as Fill area and the score's `face-map-split` proposer
 *   build it (`buildFaceMap`: edges with door jambs first, extensions and chords up to the gap,
 *   then necks split up to `maxDoorRealMm`), then joined where no wall stands between them and
 *   split between room tags (`./room-walls.ts`).
 * - **Plausibility** (dropped faces are counted by reason in `dropped`): closed (an open face is
 *   the outside, or a room leaking to it); `minRoomM2` to `maxRoomM2` real; not a **sliver** (its
 *   widest place, twice the distance transform's peak, under `minRoomWidthRealMm`); not a **wall
 *   cavity** (at least `cavityShare` of its cells between the faces of one of the page's wall
 *   bodies); not **inside a symbol** (its box within a symbol cluster's: a fixture, furniture, a
 *   tag); not **hatched** without a name (hatch strokes over it at `hatchDensity`: paving, earth, a
 *   site outside the building); not **poché** (no wider than `pocheMaxRealMm` and stippled at
 *   `stippleDensity`: a concrete wall drawn with its material); its seed in the view itself (not in
 *   a smaller view drawn inside it).
 * - **Outlines** (Fill area's Finish, the same functions): the face traced from its cells
 *   (`faceParts`); annotation islands (a tag's box, an arrowhead) filled and other islands
 *   (columns, shafts, a closet standing in a room) kept as holes (`annotationIsland`,
 *   `holesOfParts` with Columns as holes); the rings moved onto the linework (`refineFillParts`,
 *   chords, virtual doors and door jambs keeping their place): the **net** outline. The **gross**
 *   outline is the net one measured to the walls' centerline (`measureToOffset`); null when no edge
 *   lies on a recognised wall (`grossStatus` says why).
 * - **Names:** the room's name and number read inside it (`readRoomName`).
 * - **Openings and touching rooms:** each virtual door, door jamb line and chord is looked at from
 *   both sides (`sideCells` cells off it); a room lists those on its boundary and the rooms across
 *   a virtual door or a door (`touching`), for the review's Merge (RM1). Chords make no touching
 *   rooms: most close a gap at a wall's end.
 * - **Confidence:** high with no reason against it; reasons are `virtual-doors` (cut at a neck),
 *   `no-name`, `no-opening` (no door or virtual door on its boundary), `open-neighbour`
 *   (across a virtual door from an open face: split off the outside), `unusual-shape` (under
 *   `minBoxShare` of its box, or longer than `maxElongation` times its width), `hatched`,
 *   `few-walls` and `two-names`. Low with any of the last five, with `no-opening` and `no-name` together (a shaft, a tub, a
 *   counter drawn closed), or with three reasons; medium otherwise. `two-names` counts less when a
 *   leader brought the others (a closet off the room, too small to hold its name).
 *
 * Ids are stable across runs of the same page: page, view and a hash of the room's seed (the cell
 * deepest inside it). The result is structured-cloneable.
 */
import { PDF_DETECT_ROOMS, PDF_FILL_AREA, PDF_PLAN_EXTENT } from '../../config/pdf-policy'
import { PDF_ROOM_SPLIT, PDF_ROOM_WALLS } from '../../config/pdf-rooms-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { EDGE_CLASS } from './edge-classes'
import {
  buildFaceMap,
  cellAt,
  cellCentre,
  type FaceMap,
  type FaceSegment,
  faceMapView,
  faceParts,
} from './face-map'
import { annotationIsland, type FillPartRings, holesOfParts } from './fill-holes'
import {
  type FillOutlineContext,
  type FillOutlineSegment,
  measureToOffset,
  refineFillParts,
} from './fill-outline'
import { type MaskPart, maskParts, ringArea } from './region-raster'
import {
  isAsideHeading,
  type PageAside,
  type PlanExtent,
  pageLayout,
  shareInside,
} from './plan-extent'
import type { RegionPage } from './regions'
import { readRoomName, type RoomTag, roomTags } from './room-names'
import { edgeDistance } from './room-split'
import {
  joinFacesWithoutWalls,
  type RoomWalls,
  enclosedShares,
  splitBetweenTags,
  stippleOf,
  wallBodyCells,
} from './room-walls'
import { drawnOnce, type PlanLines, planLines } from './room-lines'
import { phraseCentre, type TextPhrase, textPhrases } from './text-phrases'

const P = PDF_DETECT_ROOMS
const X = PDF_PLAN_EXTENT

/** Where a room's outline lies: the inside face (net) or the walls' centerline (gross). */
export type RoomMeasureTo = 'inside' | 'centerline'

export interface DetectRoomsOptions {
  /** Close gaps up to this, real mm; null closes none. */
  gapRealMm: number | null
  /** Split faces at necks up to this wide, real mm; 0 splits none. */
  maxDoorRealMm: number
  /** Rooms from this real area, m²… */
  minRoomM2: number
  /** …to this, m². */
  maxRoomM2: number
  /** The outlines wanted: `centerline` adds the gross outline (the net one is always made). */
  measureTo: readonly RoomMeasureTo[]
}

export const DEFAULT_DETECT_ROOMS_OPTIONS: Readonly<DetectRoomsOptions> = Object.freeze({
  gapRealMm: PDF_FILL_AREA.defaultGapRealMm,
  maxDoorRealMm: PDF_ROOM_SPLIT.maxDoorRealMm,
  minRoomM2: P.minRoomM2,
  maxRoomM2: P.maxRoomM2,
  measureTo: Object.freeze(['inside', 'centerline'] as RoomMeasureTo[]),
})

/** What the pass knows of a view beside its box (`RegionPage.input.views`, same order). */
export interface DetectRoomsView {
  title: string | null
  /** The drawing index's kind (`viewKindOf`: plan, rcp, elevation, section, detail, …). */
  kind?: string | null
  /** The drawing index's plan type (`planTypeOf`: floor, key, framing, …). */
  planType?: string | null
  /**
   * The view is the sheet taken as one view (the index found no view title: its title is the
   * sheet's). Its box then holds the tables and notes beside the plan: the pass finds the plan's
   * extent (`pageLayout`).
   */
  wholeSheet?: boolean
}

export interface DetectRoomsInput {
  pageId: string
  /** The page read for regions (`faceMapRegionPage`). */
  read: RegionPage
  /** Per view of `read.input.views`, its title and kind; absent: untitled views. */
  views?: readonly (DetectRoomsView | null | undefined)[]
  options?: Partial<DetectRoomsOptions>
  /** Only these views (indices into `read.input.views`; −1 the page); absent: every view. */
  viewIndices?: readonly number[]
  /** The page's text phrases, when joined already. */
  phrases?: readonly TextPhrase[]
  /** The drawing index's tables on the page (the `tables` pass), page mm: no rooms in them. */
  tables?: readonly PdfBox[]
}

/** An outline of a room: its outer ring and holes, page mm, and its real area. */
export interface RoomOutline {
  outer: Point2[]
  holes: Point2[][]
  /** Real m², holes taken out. */
  m2: number
}

export type RoomConfidence = 'high' | 'medium' | 'low'
export type RoomReason =
  | 'virtual-doors'
  | 'no-name'
  | 'no-opening'
  | 'open-neighbour'
  | 'unusual-shape'
  | 'hatched'
  | 'few-walls'
  | 'two-names'

/** How the gross outline came out: measured, partly (some edges found no wall), or none. */
export type RoomGrossStatus = 'measured' | 'partial' | 'no-wall' | 'invalid' | 'not-asked'

/** A door on a room's boundary: its jamb line (`PageEdges.doors`). */
export interface RoomDoor {
  /** Its index in the page's doors (`PageEdges.doors`). */
  index: number
  kind: 'single' | 'double'
  a: Point2
  b: Point2
  widthRealMm: number | null
}

export interface DetectedRoom {
  /** `pageId:v<view>:<hash of the seed>`: the same room keeps it when the page is read again. */
  id: string
  /** The cell deepest inside the room, page mm (a Fill click there takes it). */
  seed: Point2
  /** The room's name ("OFFICE") and number ("204"), and both as its subject; null when none read. */
  name: string | null
  number: string | null
  label: string | null
  /** The middle of its name on the drawing, page mm (its area label stays clear of it). */
  nameAt?: Point2 | null
  /** Its room tags when it holds several (Split parts them). */
  tags?: RoomTag[]
  /** On the inside faces of its walls. */
  net: RoomOutline
  /** On its walls' centerline; null when not asked or no wall was found (`grossStatus`). */
  gross: RoomOutline | null
  grossStatus: RoomGrossStatus
  confidence: RoomConfidence
  reasons: RoomReason[]
  /** The virtual doors on its boundary, page mm. */
  virtualDoors: FaceSegment[]
  /** The chords (gaps closed up to the gap size) on its boundary, page mm. */
  chords: FaceSegment[]
  /** The doors whose jamb lines are on its boundary. */
  doors: RoomDoor[]
  /** Rooms across a virtual door or a door (Merge, RM1). */
  touching: string[]
  /** Its widest place, real mm. */
  widthRealMm: number
}

/** Why a face is no room. */
export type RoomDropReason =
  | 'open'
  | 'small'
  | 'large'
  | 'sliver'
  | 'cavity'
  | 'symbol'
  | 'hatch'
  | 'poche'
  | 'other-view'
  | 'outside-plan'
  | 'aside'
  | 'cell'
  | 'no-walls'
  | 'invalid'

export interface DetectedRoomsView {
  /** Its index in the page's views; −1 for a page without views. */
  viewIndex: number
  title: string | null
  /** Real mm per paper mm; null when the view has none (then skipped). */
  ratio: number | null
  rooms: DetectedRoom[]
  /** Why the view was not read (`roomViewSkip`), or null. */
  skipped: string | null
  /** Faces that are no room, by reason. */
  dropped: Partial<Record<RoomDropReason, number>>
  /**
   * The plan's extent when the view had to be bounded (no view, untitled, the sheet as one view):
   * rooms only inside it (`pageLayout`); null: the view's box is the plan's.
   */
  extent: { box: PdfBox; source: 'grids' | 'linework' } | null
  /** The tables, notes, legends, key plan and title block in the view: no rooms in them. */
  asides: PageAside[]
  ms: number
}

export interface DetectedRooms {
  pageId: string
  views: DetectedRoomsView[]
  ms: number
}

/** Why a view is not read for rooms, or null when it is (see the file comment). */
export function roomViewSkip(view: DetectRoomsView | null | undefined, ratio: number | null) {
  const kind = view?.kind ?? null
  if (kind && kind !== 'plan' && kind !== 'rcp' && kind !== 'other') return `${kind} view`
  const plan = view?.planType ?? null
  if (plan === 'key' || plan === 'framing' || plan === 'foundation' || plan === 'roof')
    return `${plan} plan`
  if (!ratio || ratio <= 0) return 'no scale'
  if (ratio > P.maxViewRatio) return 'scale of a key plan'
  if (ratio < P.minViewRatio) return 'scale of a detail'
  return null
}

/** Why a ceiling plan is not read beside a floor plan of the page. */
const TWIN_CEILING = 'ceiling plan of the floor plan on this page'

const FAR = 65535

/** FNV-1a of a string, 8 hex digits. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

const holds = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/** A point of view `index` that no smaller view holds (the face map's window is that view). */
function pointOfView(views: readonly { boxMm: PdfBox }[], index: number): Point2 | null {
  const b = views[index].boxMm
  for (let k = 0; k <= 8; k++)
    for (let j = 0; j <= 8; j++) {
      // The centre first, then a grid over the box.
      const p =
        k === 0 && j === 0
          ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
          : {
              x: b.minX + ((b.maxX - b.minX) * (k + 0.5)) / 9,
              y: b.minY + ((b.maxY - b.minY) * (j + 0.5)) / 9,
            }
      if (faceMapView(views, p) === index) return p
    }
  return null
}

const boxArea = (b: PdfBox) => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY)
const overlapArea = (a: PdfBox, b: PdfBox | null) =>
  b
    ? Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) *
      Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY))
    : 0

const loopArea = (loop: readonly Point2[]) => Math.abs(ringArea(loop as Point2[]))

/** The real area of an outline's loops, m². */
const outlineM2 = (outer: readonly Point2[], holes: readonly Point2[][], ratio: number) =>
  ((loopArea(outer) - holes.reduce((sum, hole) => sum + loopArea(hole), 0)) * ratio * ratio) / 1e6

const plain = (loop: readonly { x: number; y: number }[]): Point2[] =>
  loop.map((p) => ({ x: p.x, y: p.y }))

/**
 * One view prepared once for the rooms pass and its outputs (`RM-5`'s footprint reads the same):
 * its face map at the request's gap and neck settings, the plan's extent and the asides (tables,
 * title block, notes, legends and key plans, framed legends included), so what the rooms pass
 * leaves out the footprint leaves out too.
 */
export interface RoomPlanView {
  /** Its index in the page's views; −1 for a page without views. */
  viewIndex: number
  title: string | null
  /** Real mm per paper mm; null when the view has none. */
  ratio: number | null
  /** Why the view is not read (`roomViewSkip`), or null; a skipped view has no map. */
  skipped: string | null
  map: FaceMap | null
  /** The wall evidence `map`'s faces were joined by. */
  walls: RoomWalls | null
  /** The page as `map` read it: without its annotation lines. */
  lines: PlanLines | null
  /** The plan's extent when the view had to be bounded (see `DetectedRoomsView.extent`). */
  extent: PlanExtent | null
  /** No rooms (and no footprint) mostly inside these. */
  asides: PageAside[]
  /** The time preparing it took, ms. */
  ms: number
}

/** A page's views prepared for the rooms pass and its outputs (`prepareRoomPlan`). */
export interface RoomPlan {
  pageId: string
  options: DetectRoomsOptions
  phrases: readonly TextPhrase[]
  views: RoomPlanView[]
}

/** Prepares the views of `input` once (see `RoomPlanView`). */
export function prepareRoomPlan(input: DetectRoomsInput): RoomPlan {
  const { read, pageId } = input
  const options: DetectRoomsOptions = { ...DEFAULT_DETECT_ROOMS_OPTIONS, ...input.options }
  const boxes = read.input.views ?? []
  const phrases = drawnOnce(input.phrases ?? textPhrases(read.input.runs))
  const indices = input.viewIndices ?? (boxes.length ? boxes.map((_, i) => i) : [-1])
  const views: RoomPlanView[] = []
  // A ceiling plan beside a floor plan shows the same rooms: read once, unless asked for.
  const readable = (kind: 'floor' | 'rcp') =>
    boxes.flatMap((box, i) => {
      const info = input.views?.[i] ?? null
      const centre = {
        x: (box.boxMm.minX + box.boxMm.maxX) / 2,
        y: (box.boxMm.minY + box.boxMm.maxY) / 2,
      }
      const is = info?.kind === 'rcp' ? 'rcp' : 'floor'
      return is === kind && !roomViewSkip(info, read.input.ratioAt?.(centre) ?? null) ? [i] : []
    })
  const twins = new Set(!input.viewIndices && readable('floor').length ? readable('rcp') : [])
  for (const viewIndex of indices) {
    const t = performance.now()
    const at = viewIndex >= 0 ? pointOfView(boxes, viewIndex) : null
    const info = viewIndex >= 0 ? (input.views?.[viewIndex] ?? null) : null
    const title = info?.title ?? null
    const ratioPoint =
      at ??
      (viewIndex >= 0
        ? {
            x: (boxes[viewIndex].boxMm.minX + boxes[viewIndex].boxMm.maxX) / 2,
            y: (boxes[viewIndex].boxMm.minY + boxes[viewIndex].boxMm.maxY) / 2,
          }
        : { x: (read.page.minX + read.page.maxX) / 2, y: (read.page.minY + read.page.maxY) / 2 })
    const ratio = read.input.ratioAt?.(ratioPoint) ?? null
    const skipped =
      viewIndex >= 0 && !at
        ? 'covered by other views'
        : (roomViewSkip(info, ratio) ?? (twins.has(viewIndex) ? TWIN_CEILING : null))
    if (skipped || !ratio) {
      views.push({
        viewIndex,
        title,
        ratio,
        skipped: skipped ?? 'no scale',
        map: null,
        walls: null,
        lines: null,
        extent: null,
        asides: [],
        ms: 0,
      })
      continue
    }
    // The plan without the drawing's annotation: rooms are bounded by what is built.
    const lines = planLines(read, phrases, ratio)
    const faces = buildFaceMap({
      read: lines.read,
      at,
      gapRealMm: options.gapRealMm,
      maxDoorRealMm: options.maxDoorRealMm,
      pageKey: pageId,
    })
    const tags = roomTags(lines.phrases)
    const walls = splitBetweenTags(
      joinFacesWithoutWalls(faces, lines.read.edges, ratio, tags),
      ratio,
      tags,
    )
    const map = walls.map
    // The plan's extent when the index could not bound it (see `pageLayout`).
    const drawing = boxArea(read.page) - overlapArea(read.page, read.input.titleBlockMm ?? null)
    const sheetLike =
      viewIndex < 0 ||
      !title ||
      !!info?.wholeSheet ||
      boxArea(boxes[viewIndex].boxMm) >= X.sheetViewShare * drawing
    const layout = pageLayout({
      read,
      window: map.window,
      phrases,
      ...(input.tables ? { tables: input.tables } : {}),
      extent: sheetLike,
    })
    views.push({
      viewIndex,
      title,
      ratio,
      skipped: null,
      map,
      walls,
      lines,
      extent: layout.extent,
      asides: [...layout.asides, ...framedLegends(map, phrases)],
      ms: performance.now() - t,
    })
  }
  return { pageId, options, phrases, views }
}

/** Framed legends: a small closed face holding a heading ("LEGEND", "NOTES") is a legend's frame. */
function framedLegends(map: FaceMap, phrases: readonly TextPhrase[]): PageAside[] {
  const { labels, faces } = map
  const out: PageAside[] = []
  const windowArea = boxArea(map.window)
  for (const phrase of phrases) {
    if (!holds(map.window, phraseCentre(phrase)) || !isAsideHeading(phrase)) continue
    const i = cellAt(map, phraseCentre(phrase))
    const label = i >= 0 ? labels[i] : -1
    if (label < 0 || faces[label].open) continue
    if (boxArea(faces[label].box) <= X.asideMaxShare * windowArea)
      out.push({ kind: 'legend', box: faces[label].box })
  }
  return out
}

/**
 * The rooms of a page's plan views (see the file comment), on `plan` when prepared already (the
 * job prepares it once for the rooms and the outputs), else prepared here.
 */
export function detectRooms(input: DetectRoomsInput & { plan?: RoomPlan }): DetectedRooms {
  const start = performance.now()
  const { read, pageId } = input
  const plan = input.plan ?? prepareRoomPlan(input)
  const { options } = plan
  const boxes = read.input.views ?? []
  const views: DetectedRoomsView[] = []
  for (const prepared of plan.views) {
    const t = performance.now()
    const { viewIndex, title, ratio, map } = prepared
    if (prepared.skipped || !ratio || !map) {
      views.push({
        viewIndex,
        title,
        ratio,
        rooms: [],
        skipped: prepared.skipped ?? 'no scale',
        dropped: {},
        extent: null,
        asides: [],
        ms: 0,
      })
      continue
    }
    const found = roomsOfMap(map, {
      pageId,
      viewIndex,
      read: prepared.lines?.read ?? read,
      ratio,
      options,
      phrases: prepared.lines?.phrases ?? plan.phrases,
      carried: prepared.lines?.carried ?? null,
      inView: (p) => viewIndex < 0 || faceMapView(boxes, p) === viewIndex,
      extent: prepared.extent?.box ?? null,
      asides: prepared.asides,
      walls: prepared.walls,
    })
    views.push({
      viewIndex,
      title,
      ratio,
      ...found,
      extent: prepared.extent,
      asides: found.asides,
      skipped: null,
      ms: Math.round(prepared.ms + performance.now() - t),
    })
  }
  return { pageId, views, ms: Math.round(performance.now() - start) }
}

interface MapContext {
  pageId: string
  viewIndex: number
  read: RegionPage
  ratio: number
  options: DetectRoomsOptions
  phrases: readonly TextPhrase[]
  /** Those a leader carried to where it ends. */
  carried: ReadonlySet<TextPhrase> | null
  inView: (p: Point2) => boolean
  /** Rooms only with their seed in this box (the plan's extent); null: anywhere in the view. */
  extent: PdfBox | null
  /** No rooms mostly inside these. */
  asides: readonly PageAside[]
  /** The wall evidence of the map's faces. */
  walls: RoomWalls | null
}

/** A face that passed the plausibility tests, before its outlines. */
interface Candidate {
  label: number
  seed: Point2
  widthRealMm: number
  hatched: boolean
  boxShare: number
  elongation: number
  /** The phrases in its box. */
  local: TextPhrase[]
  /** A rectangle with text hugging it (a table's or legend's cell, when others line up with it). */
  cellLike: boolean
}

/** One of these alone makes a room one to look at (`low`). */
const TO_CHECK: ReadonlySet<RoomReason> = new Set([
  'open-neighbour',
  'unusual-shape',
  'hatched',
  'few-walls',
  'two-names',
])

/** The rooms of one view's face map. */
function roomsOfMap(
  map: FaceMap,
  context: MapContext,
): {
  rooms: DetectedRoom[]
  dropped: Partial<Record<RoomDropReason, number>>
  asides: PageAside[]
} {
  const { read, ratio, options } = context
  const phrases = context.phrases.filter((phrase) => holds(map.window, phraseCentre(phrase)))
  const { cols, rows, cell, labels, faces } = map
  const edges = read.edges
  const n = cols * rows
  const dropped: Partial<Record<RoomDropReason, number>> = {}
  const drop = (reason: RoomDropReason) => {
    dropped[reason] = (dropped[reason] ?? 0) + 1
  }
  const cellM2 = (cell * cell * ratio * ratio) / 1e6
  // Closed faces of a room's size; the rest dropped at once.
  const sized = new Uint8Array(faces.length)
  /** A garage or a hall: larger than a room may be, but with walls round it. */
  const walled = (label: number, m2: number) =>
    m2 <= PDF_ROOM_WALLS.maxWalledRoomM2 &&
    (context.walls?.wallShare?.[label] ?? 0) >= PDF_ROOM_WALLS.fewWallsShare
  faces.forEach((face, label) => {
    const m2 = face.cellCount * cellM2
    if (face.open) drop('open')
    else if (m2 < options.minRoomM2) {
      // Slivers, swing quadrants and casework: most faces of a plan; not counted one by one.
      if (m2 >= 0.25 * options.minRoomM2) drop('small')
    } else if (m2 > options.maxRoomM2 && !walled(label, m2)) drop('large')
    else sized[label] = 1
  })
  // Per face its deepest cell (the distance transform's peak) and its cells in wall bodies.
  const distance = edgeDistance(labels, cols, rows)
  const deepest = new Int32Array(faces.length).fill(-1)
  const depth = new Uint16Array(faces.length)
  const cavityMask = wallBodyCells(map, edges.wallBodies())
  const cavity = new Int32Array(faces.length)
  for (let i = 0; i < n; i++) {
    const label = labels[i]
    if (label < 0 || !sized[label]) continue
    if (distance[i] > depth[label] || deepest[label] < 0) {
      depth[label] = distance[i]
      deepest[label] = i
    }
    if (cavityMask[i]) cavity[label]++
  }
  // Hatch over each face: the length of hatch strokes whose middles lie in it, page mm.
  const hatch = new Float64Array(faces.length)
  const c = edges.linework.coords
  for (const s of edges.index.query(map.window)) {
    if (edges.classes[s] !== EDGE_CLASS.hatch) continue
    const i = cellAt(map, {
      x: (c[4 * s] + c[4 * s + 2]) / 2,
      y: (c[4 * s + 1] + c[4 * s + 3]) / 2,
    })
    if (i >= 0 && labels[i] >= 0 && sized[labels[i]])
      hatch[labels[i]] += Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
  }
  const stipple = stippleOf(map, edges)
  const symbolBoxes = edges.clusters
    .filter((cluster) => cluster.symbol !== null)
    .map((cluster) => cluster.box)
    .filter(
      (box) =>
        box.maxX >= map.window.minX &&
        box.minX <= map.window.maxX &&
        box.maxY >= map.window.minY &&
        box.minY <= map.window.maxY,
    )
  // The asides, framed legends included (`prepareRoomPlan`).
  const asides = [...context.asides]
  const candidates: Candidate[] = []
  faces.forEach((face, label) => {
    if (!sized[label]) return
    const cells = face.cellCount
    const peak = depth[label] >= FAR ? Math.max(cols, rows) * 3 : depth[label]
    // The free width across the peak: 2·s − 1 cells (the transform counts to edge cell centres).
    const widthRealMm = Math.max(0, (2 * peak) / 3 - 1) * cell * ratio
    if (cavity[label] >= P.cavityShare * cells) return drop('cavity')
    if (widthRealMm < P.minRoomWidthRealMm) return drop('sliver')
    // A band of wall drawn with its material (a concrete wall's stipple) between its faces; a
    // hatched one goes as hatched without a name below.
    if (widthRealMm <= P.pocheMaxRealMm && stipple[label] >= P.stippleDensity) return drop('poche')
    const b = face.box
    const slack = cell
    if (
      symbolBoxes.some(
        (box) =>
          b.minX >= box.minX - slack &&
          b.maxX <= box.maxX + slack &&
          b.minY >= box.minY - slack &&
          b.maxY <= box.maxY + slack,
      )
    )
      return drop('symbol')
    const seed = cellCentre(map, deepest[label])
    if (!context.inView(seed)) return drop('other-view')
    if (context.extent && !holds(context.extent, seed)) return drop('outside-plan')
    if (asides.some((aside) => shareInside(b, aside.box) >= X.asideFaceShare)) return drop('aside')
    // Only the phrases in the face's box (a sheet has thousands).
    const local = phrases.filter((phrase) => holds(b, phraseCentre(phrase)))
    // A face its text covers much of is a cell of a table or legend.
    const text = local.reduce((sum, phrase) => sum + overlapArea(b, phrase.box), 0)
    if (text >= X.cellTextShare * cells * cell * cell) return drop('cell')
    const boxCells = ((b.maxX - b.minX) * (b.maxY - b.minY)) / (cell * cell)
    const widthCells = widthRealMm / (cell * ratio)
    const boxShare = boxCells > 0 ? cells / boxCells : 1
    const textHeight = Math.max(0, ...local.map((phrase) => phrase.height))
    candidates.push({
      label,
      seed,
      widthRealMm,
      hatched: hatch[label] >= P.hatchDensity * cells * cell * cell,
      boxShare,
      elongation: widthCells > 0 ? cells / (widthCells * widthCells) : Infinity,
      local,
      cellLike:
        local.length > 0 &&
        boxShare >= X.cellBoxShare &&
        Math.min(b.maxX - b.minX, b.maxY - b.minY) <= X.cellTextHeights * textHeight,
    })
  })
  // Cells of a table: rectangles with text, lined up in a row or column with two more like them.
  const cellBoxes = candidates.filter((c) => c.cellLike).map((c) => faces[c.label].box)
  const near = (a: number, b: number) => Math.abs(a - b) <= 2 * cell
  const like = (a: number, b: number) =>
    Math.abs(a - b) <= X.cellSizeTolerance * Math.max(a, b) + cell
  const tableCell = (b: PdfBox) =>
    cellBoxes.filter(
      (o) =>
        o !== b &&
        ((near(o.minY, b.minY) && near(o.maxY, b.maxY) && like(o.maxX - o.minX, b.maxX - b.minX)) ||
          (near(o.minX, b.minX) && near(o.maxX, b.maxX) && like(o.maxY - o.minY, b.maxY - b.minY))),
    ).length >= 2
  for (let k = candidates.length - 1; k >= 0; k--) {
    if (!candidates[k].cellLike || !tableCell(faces[candidates[k].label].box)) continue
    candidates.splice(k, 1)
    drop('cell')
  }
  // Kept segments: chords, virtual doors and door jambs keep their place on the outlines.
  const doors = edges.doors
  const keep: FillOutlineSegment[] = [
    ...map.chords,
    ...map.virtualDoors,
    ...doors.map((door) => door.jamb),
  ]
  const outline: FillOutlineContext = {
    edges,
    cellMm: cell,
    keep,
    skip: read.excluded,
    ratioAt: () => ratio,
  }
  const gross = options.measureTo.includes('centerline')
  const holeOptions = { ratio, columnsAsHoles: true }
  const rooms: DetectedRoom[] = []
  const roomOf = new Map<number, number>()
  const wallShares: number[] = []
  // A plan of single lines has no wall bodies to look for.
  const enclosed = context.walls?.wallShare ? enclosedShares(map, edges, ratio) : null
  const enclosures: number[] = []
  const elongations: number[] = []
  const tagsIn = new Map<number, RoomTag[]>()
  for (const tag of roomTags(phrases)) {
    const i = cellAt(map, tag)
    if (i >= 0 && labels[i] >= 0) tagsIn.set(labels[i], [...(tagsIn.get(labels[i]) ?? []), tag])
  }
  // A name a leader brings into a room is a closet's off it; two written in it are two rooms.
  const carried = context.carried
  const placedTags = new Map<number, number>()
  for (const tag of carried?.size ? roomTags(phrases.filter((p) => !carried.has(p))) : []) {
    const i = cellAt(map, tag)
    if (i >= 0 && labels[i] >= 0) placedTags.set(labels[i], (placedTags.get(labels[i]) ?? 0) + 1)
  }
  /** Per room with several tags, how many are written in it. */
  const writtenIn = new Map<number, number>()
  const used = new Set<string>()
  /** The net outline of traced rings (as Fill area's Finish makes it), or null when not valid. */
  const netOf = (part: { outer: Point2[]; holes: Point2[][] }, local: readonly TextPhrase[]) => {
    const open = {
      outer: part.outer,
      inner: part.holes.filter(
        (ring) => !annotationIsland(ring, { phrases: local, marks: map.marks }),
      ),
    }
    const [refined] = refineFillParts([open], { ...outline, keep, measureTo: 'inside' }).parts
    for (const rings of [refined, refined.traced]) {
      if (rings.outer.length < 3) continue
      const result = holesOfParts([rings], holeOptions)
      if (result.issues.length || !result.geometry.loops.length) continue
      const [outer, ...holes] = result.geometry.loops
      return { outer: plain(outer), holes: holes.map(plain) }
    }
    return null
  }
  for (const candidate of candidates) {
    const parts = faceParts(map, candidate.label)
    if (!parts.length) {
      drop('invalid')
      continue
    }
    const part = parts.reduce((a, b) => (b.cellCount > a.cellCount ? b : a))
    const traced: FillPartRings = { outer: part.outer, inner: part.holes }
    const local = candidate.local
    const reading = readRoomName(traced, { phrases })
    if (candidate.hatched && !reading) {
      drop('hatch')
      continue
    }
    // Drawn solid: a wall's poché, a tree; a room shaded on a plan is named.
    if (!reading && (context.walls?.fillShare[candidate.label] ?? 0) >= PDF_ROOM_WALLS.fillShare) {
      drop('poche')
      continue
    }
    // A face pinched at a corner traces into an outline touching itself: without its pinches.
    const net = netOf(part, local) ?? netOf(unpinched(map, candidate.label), local)
    if (!net) {
      drop('invalid')
      continue
    }
    let grossOutline: RoomOutline | null = null
    let grossStatus: RoomGrossStatus = 'not-asked'
    if (gross) {
      const measured = measureToOffset([net.outer, ...net.holes], outline, 'centerline')
      const walls = measured.edges.some((ring) => ring.some((edge) => edge.measure === 'wall'))
      if (!walls) grossStatus = 'no-wall'
      else {
        const [outer = net.outer, ...holes] = measured.rings
        const check = holesOfParts([{ outer, inner: holes }], holeOptions)
        if (check.issues.length || !check.geometry.loops.length) grossStatus = 'invalid'
        else {
          const [o, ...h] = check.geometry.loops
          const gOuter = plain(o)
          const gHoles = h.map(plain)
          grossOutline = { outer: gOuter, holes: gHoles, m2: outlineM2(gOuter, gHoles, ratio) }
          grossStatus = measured.fellBack ? 'partial' : 'measured'
        }
      }
    }
    const seed = candidate.seed
    let id = `${context.pageId}:v${context.viewIndex}:${hash(`${Math.round(seed.x * 2)},${Math.round(seed.y * 2)}`)}`
    for (let k = 2; used.has(id); k++) id = `${id.replace(/~\d+$/, '')}~${k}`
    used.add(id)
    const reasons: RoomReason[] = []
    if (!reading) reasons.push('no-name')
    if (candidate.boxShare < P.minBoxShare || candidate.elongation > P.maxElongation)
      reasons.push('unusual-shape')
    if (candidate.hatched) reasons.push('hatched')
    const wallShare = context.walls?.wallShare?.[candidate.label] ?? 1
    wallShares.push(wallShare)
    const enclosure = enclosed?.[candidate.label] ?? 1
    enclosures.push(enclosure)
    elongations.push(candidate.elongation)
    if (wallShare < PDF_ROOM_WALLS.fewWallsShare || enclosure < PDF_ROOM_WALLS.fewEnclosedShare)
      reasons.push('few-walls')
    const tags = tagsIn.get(candidate.label) ?? []
    if (tags.length > 1) {
      reasons.push('two-names')
      const written = carried?.size ? (placedTags.get(candidate.label) ?? 0) : tags.length
      writtenIn.set(rooms.length, written)
    }
    roomOf.set(candidate.label, rooms.length)
    rooms.push({
      id,
      seed,
      name: reading?.name ?? null,
      number: reading?.number ?? null,
      label: reading?.text ?? null,
      nameAt: reading?.at ?? null,
      ...(tags.length > 1 ? { tags } : {}),
      net: { ...net, m2: outlineM2(net.outer, net.holes, ratio) },
      gross: grossOutline,
      grossStatus,
      confidence: 'high',
      reasons,
      virtualDoors: [],
      chords: [],
      doors: [],
      touching: [],
      widthRealMm: Math.round(candidate.widthRealMm),
    })
  }
  // Openings: each virtual door and door seen from both sides.
  const sideOf = (a: Point2, b: Point2): [number, number] => {
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length < 1e-9) return [-1, -1]
    const nx = -(b.y - a.y) / length
    const ny = (b.x - a.x) / length
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const look = (sign: number) => {
      for (let k = 1; k <= P.sideCells; k++) {
        const i = cellAt(map, { x: mid.x + sign * nx * k * cell, y: mid.y + sign * ny * k * cell })
        if (i >= 0 && labels[i] >= 0) return labels[i]
      }
      return -1
    }
    return [look(1), look(-1)]
  }
  const openNeighbour = new Set<number>()
  const link = (sides: [number, number], add: (room: number) => void, guessed: boolean) => {
    const [p, q] = sides
    const rp = roomOf.get(p)
    const rq = roomOf.get(q)
    if (rp !== undefined) add(rp)
    if (rq !== undefined && rq !== rp) add(rq)
    if (rp !== undefined && rq !== undefined && rp !== rq) {
      const a = rooms[rp]
      const b = rooms[rq]
      if (!a.touching.includes(b.id)) a.touching.push(b.id)
      if (!b.touching.includes(a.id)) b.touching.push(a.id)
    }
    // A door to the outside is a door; an opening guessed there may be a leak.
    if (!guessed) return
    if (rp !== undefined && q >= 0 && faces[q]?.open) openNeighbour.add(rp)
    if (rq !== undefined && p >= 0 && faces[p]?.open) openNeighbour.add(rq)
  }
  for (const door of map.virtualDoors)
    link(
      sideOf(door.a, door.b),
      (room) => rooms[room].virtualDoors.push({ a: door.a, b: door.b }),
      true,
    )
  // Chords: on the rooms either side, no touching (most close a gap at a wall's end).
  for (const chord of map.chords)
    for (const side of new Set(sideOf(chord.a, chord.b))) {
      const room = roomOf.get(side)
      if (room !== undefined) rooms[room].chords.push({ a: chord.a, b: chord.b })
    }
  doors.forEach((door, index) => {
    const mid = { x: (door.jamb.a.x + door.jamb.b.x) / 2, y: (door.jamb.a.y + door.jamb.b.y) / 2 }
    if (!holds(map.window, mid)) return
    link(
      sideOf(door.jamb.a, door.jamb.b),
      (room) =>
        rooms[room].doors.push({
          index,
          kind: door.kind,
          a: door.jamb.a,
          b: door.jamb.b,
          widthRealMm: door.widthRealMm,
        }),
      false,
    )
  })
  const isEnclosed = (k: number) =>
    wallShares[k] >= PDF_ROOM_WALLS.noRoomShare && enclosures[k] >= PDF_ROOM_WALLS.siteShare
  const indexOf = new Map(rooms.map((room, k) => [room.id, k]))
  const isStrip = (room: DetectedRoom, k: number) =>
    !room.doors.length &&
    !room.virtualDoors.length &&
    room.widthRealMm <= PDF_ROOM_WALLS.stripRealMm &&
    elongations[k] >= PDF_ROOM_WALLS.stripElongation
  const isRoom = (room: DetectedRoom, k: number) => {
    if (room.name) return true
    if (isStrip(room, k)) return false
    if (room.doors.length) return enclosures[k] >= PDF_ROOM_WALLS.siteDoorShare
    // An alcove or a hall split off at an opening is as much a room as the one it opens to.
    return isEnclosed(k) || room.touching.some((id) => isEnclosed(indexOf.get(id)!))
  }
  const gone = new Set(rooms.filter((room, k) => !isRoom(room, k)).map((room) => room.id))
  for (let k = 0; k < gone.size; k++) drop('no-walls')
  const out = rooms.map((room, k): DetectedRoom => {
    const reasons = [...room.reasons]
    if (room.virtualDoors.length) reasons.unshift('virtual-doors')
    if (!room.virtualDoors.length && !room.doors.length) reasons.push('no-opening')
    if (openNeighbour.has(k)) reasons.push('open-neighbour')
    const strong =
      reasons.some(
        (reason) =>
          TO_CHECK.has(reason) && !(reason === 'two-names' && (writtenIn.get(k) ?? 0) < 2),
      ) ||
      (reasons.includes('no-opening') && reasons.includes('no-name'))
    return {
      ...room,
      touching: room.touching.filter((id) => !gone.has(id)),
      reasons,
      confidence: strong || reasons.length >= 3 ? 'low' : reasons.length ? 'medium' : 'high',
    }
  })
  return { rooms: out.filter((room) => !gone.has(room.id)), dropped, asides }
}

/**
 * The largest part of a face with the cells removed that touch the rest only at a corner (two
 * cells of the face diagonal in a 2 × 2 block whose other two are not): its outline cannot touch
 * itself there.
 */
function unpinched(map: FaceMap, label: number): MaskPart {
  const { cols, rows, labels } = map
  const face = map.faces[label]
  const c0 = Math.max(0, Math.floor((face.box.minX - map.box.minX) / map.cell + 1e-6))
  const r0 = Math.max(0, Math.floor((face.box.minY - map.box.minY) / map.cell + 1e-6))
  const c1 = Math.min(cols - 1, Math.round((face.box.maxX - map.box.minX) / map.cell) - 1)
  const r1 = Math.min(rows - 1, Math.round((face.box.maxY - map.box.minY) / map.cell) - 1)
  const inside = new Set<number>()
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) if (labels[r * cols + c] === label) inside.add(r * cols + c)
  const has = (c: number, r: number) =>
    c >= 0 && r >= 0 && c < cols && r < rows && inside.has(r * cols + c)
  const neighbours = (c: number, r: number) =>
    +has(c - 1, r) + +has(c + 1, r) + +has(c, r - 1) + +has(c, r + 1)
  for (let pass = 0, changed = true; changed && pass < 8; pass++) {
    changed = false
    for (let r = r0 - 1; r <= r1; r++)
      for (let c = c0 - 1; c <= c1; c++) {
        const a = has(c, r)
        const b = has(c + 1, r)
        const d = has(c, r + 1)
        const e = has(c + 1, r + 1)
        // Diagonal pairs with the other two cells empty.
        const pairs: [number, number][][] = []
        if (a && e && !b && !d)
          pairs.push([
            [c, r],
            [c + 1, r + 1],
          ])
        if (b && d && !a && !e)
          pairs.push([
            [c + 1, r],
            [c, r + 1],
          ])
        for (const [p, q] of pairs) {
          const drop = neighbours(p[0], p[1]) <= neighbours(q[0], q[1]) ? p : q
          inside.delete(drop[1] * cols + drop[0])
          changed = true
        }
      }
  }
  const parts = maskParts(map, (i) => inside.has(i), 0.5, { c0, r0, c1, r1 })
  return parts.length
    ? parts.reduce((x, y) => (y.cellCount > x.cellCount ? y : x))
    : { outer: [], holes: [], cellCount: 0, firstCell: -1 }
}
