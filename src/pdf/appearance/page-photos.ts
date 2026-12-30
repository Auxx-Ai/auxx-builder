/**
 * Which images of a page are photographs, and where they lie on a tile (the rule and its samples
 * are in `PA-0`'s report). Pure: a page's placements go in (`PdfReader.pageImages`), with the
 * pixels of its low-resolution image; the tile material's uniforms come out, with no canvas or
 * three.js.
 *
 * - **Clusters:** real sheets paint a seal as thousands of one-pixel strips, so axis-aligned
 *   placements whose boxes touch become one; a rotated placement stays alone.
 * - **Classification:** pixels decide, so an image hidden by a layer or a wipeout reads as paper. A
 *   cluster at least 60% one bright level, or filling under half its box, is a drawing and follows
 *   the appearance; any other is a photo and leaves the tone.
 * - **The page's white point:** a page scanned on yellowed or gray paper takes that paper as white,
 *   measured on its largest scan.
 *
 * Fractions of the unrotated page (`PageImagePlacement`) are "page" here; "shown" is the same as the
 * page is drawn, rotated, Y up; a tile's uv is 0 to 1 over its rectangle, Y up.
 */
import type { PageImagePlacement, PdfRotation } from '../../integrations/pdf'
import { PAGE_TONE_MAX_PHOTOS, type PageToneMode, type Rgb } from './tone'

/** How close, as a fraction of the page, two placements' boxes come and merge. */
const CLUSTER_GAP = 0.002
/** Below this an edge component counts as zero: the placement is axis-aligned. */
const AXIS_TOLERANCE = 1e-6
/** The most points read of one cluster. */
const MAX_SAMPLES = 40_000
const LUMA_BINS = 64
/** A level is the paper when it and the next lower bin hold this share of the points. */
const PAPER_MODE_SHARE = 0.08
/** A point this close to the paper's level is paper. */
const PAPER_BAND = 0.07
/** The paper share at or above which a cluster is a drawing, and the fill below which it is. */
const DRAWING_PAPER_SHARE = 0.6
const DRAWING_FILL = 0.5
/** What it takes for a drawing to set the page's white point. */
const WHITE_POINT = { cover: 0.5, paperLevel: 0.55, paperShare: 0.6 } as const
/** A photo is keyed (its white goes to the paper) when all its corners, this far in, are this white. */
const KEY_CORNER_INSET = 0.003
const KEY_CORNER_WHITE = 0.94
/** A merged cluster filling less than this has gaps, so it is keyed too. */
const KEY_FILL = 0.98
/** How far past a tile, as a fraction of the page, a photo still counts: its rim. */
const TILE_MARGIN = 0.002

/** How long, ms, a page in Dim or Dark waits for its photos before showing toned. */
export const PAGE_HOLD_CAP_MS = 1500

type Point = { x: number; y: number }
type Box = { minX: number; minY: number; maxX: number; maxY: number }

/** Placements that lie together, seen as one image (see the module comment). */
export interface PhotoCluster {
  /** The unit square read and left out: the placement's own, or the box of a merged cluster. */
  origin: Point
  edgeS: Point
  edgeT: Point
  clip: Box | null
  /** What shows of it on the page. */
  bounds: Box
  /** Placements merged: more than one. */
  merged: boolean
  /** The placements' area over the cluster's; 1 for a placement alone. */
  fill: number
  /** The cluster's share of the page. */
  cover: number
}

/** What a cluster's pixels say. */
export interface ClusterReading {
  kind: 'drawing' | 'photo'
  paperLevel: number
  paperShare: number
  /** The mean color of the paper points; white when none. */
  white: Rgb
  keyed: boolean
}

/** A photograph on a page: what the tile material leaves out. */
export interface PagePhoto {
  origin: Point
  edgeS: Point
  edgeT: Point
  clip: Box | null
  bounds: Box
  /** Its white goes to the paper: a cut-out, an ellipse clip, a cluster with gaps. */
  keyed: boolean
  cover: number
}

/** A page's tone inputs: its photos, largest first, and the paper's own color. */
export interface PagePhotos {
  photos: readonly PagePhoto[]
  white: Rgb
}

export const NO_PAGE_PHOTOS: PagePhotos = { photos: [], white: [1, 1, 1] }

/** Pixels of a page's low-resolution image as drawn: RGBA, shown, row 0 at the bottom (flipped). */
export interface PagePixels {
  data: ArrayLike<number>
  width: number
  height: number
}

/** The page's point shown at `shown`: 0°: same; 90°: u = 1 - y, v = x; and so on. */
export function shownToPage(rotation: PdfRotation, shown: Point): Point {
  switch (rotation) {
    case 90:
      return { x: 1 - shown.y, y: shown.x }
    case 180:
      return { x: 1 - shown.x, y: 1 - shown.y }
    case 270:
      return { x: shown.y, y: 1 - shown.x }
    default:
      return shown
  }
}

/** Where page point `page` is shown: the inverse of `shownToPage`. */
export function pageToShown(rotation: PdfRotation, page: Point): Point {
  switch (rotation) {
    case 90:
      return { x: page.y, y: 1 - page.x }
    case 180:
      return { x: 1 - page.x, y: 1 - page.y }
    case 270:
      return { x: 1 - page.y, y: page.x }
    default:
      return page
  }
}

const isAxisAligned = (p: Pick<PageImagePlacement, 'edgeS' | 'edgeT'>) =>
  (Math.abs(p.edgeS.y) < AXIS_TOLERANCE && Math.abs(p.edgeT.x) < AXIS_TOLERANCE) ||
  (Math.abs(p.edgeS.x) < AXIS_TOLERANCE && Math.abs(p.edgeT.y) < AXIS_TOLERANCE)

/** The box of a unit square in page fractions. */
function squareBox(origin: Point, edgeS: Point, edgeT: Point): Box {
  const xs = [origin.x, origin.x + edgeS.x, origin.x + edgeT.x, origin.x + edgeS.x + edgeT.x]
  const ys = [origin.y, origin.y + edgeS.y, origin.y + edgeT.y, origin.y + edgeS.y + edgeT.y]
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

function overlap(a: Box, b: Box): Box | null {
  const box = {
    minX: Math.max(a.minX, b.minX),
    minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX),
    maxY: Math.min(a.maxY, b.maxY),
  }
  return box.maxX > box.minX && box.maxY > box.minY ? box : null
}

const PAGE_BOX: Box = { minX: 0, minY: 0, maxX: 1, maxY: 1 }
const area = (box: Box) => (box.maxX - box.minX) * (box.maxY - box.minY)

interface Group {
  box: Box
  count: number
  area: number
  placement: PageImagePlacement
  bounds: Box
}

/** One pass of merging: groups sorted by left edge, each joined to an earlier one it touches. */
function mergePass(groups: readonly Group[], gap: number): Group[] {
  const sorted = [...groups].sort((a, b) => a.box.minX - b.box.minX)
  const out: Group[] = []
  /** Those of `out` that may still reach the next group, by right edge. */
  let open: Group[] = []
  for (const group of sorted) {
    open = open.filter((other) => other.box.maxX + gap >= group.box.minX)
    const hit = open.find(
      (other) => other.box.minY - gap <= group.box.maxY && group.box.minY - gap <= other.box.maxY,
    )
    if (hit) {
      hit.box = {
        minX: Math.min(hit.box.minX, group.box.minX),
        minY: Math.min(hit.box.minY, group.box.minY),
        maxX: Math.max(hit.box.maxX, group.box.maxX),
        maxY: Math.max(hit.box.maxY, group.box.maxY),
      }
      hit.count += group.count
      hit.area += group.area
    } else {
      const copy = { ...group }
      out.push(copy)
      open.push(copy)
    }
  }
  return out
}

/**
 * The page's clusters (see the module comment); what lies off the page or under an empty clip is
 * dropped.
 */
export function clusterPlacements(
  placements: readonly PageImagePlacement[],
  gap = CLUSTER_GAP,
): PhotoCluster[] {
  let axis: Group[] = []
  const clusters: PhotoCluster[] = []
  for (const placement of placements) {
    const square = squareBox(placement.origin, placement.edgeS, placement.edgeT)
    const clipped = overlap(square, placement.clip ?? PAGE_BOX)
    const bounds = clipped && overlap(clipped, PAGE_BOX)
    if (!bounds) continue
    if (isAxisAligned(placement))
      axis.push({ box: bounds, count: 1, area: area(bounds), placement, bounds })
    else {
      const { origin, edgeS, edgeT, clip } = placement
      clusters.push({
        origin,
        edgeS,
        edgeT,
        clip,
        bounds,
        merged: false,
        fill: 1,
        cover: Math.min(area(bounds), Math.abs(edgeS.x * edgeT.y - edgeS.y * edgeT.x)),
      })
    }
  }
  for (;;) {
    const next = mergePass(axis, gap)
    const stable = next.length === axis.length
    axis = next
    if (stable) break
  }
  for (const group of axis) {
    const { box } = group
    if (group.count === 1) {
      const { origin, edgeS, edgeT, clip } = group.placement
      clusters.push({
        origin,
        edgeS,
        edgeT,
        clip,
        bounds: box,
        merged: false,
        fill: 1,
        cover: area(box),
      })
    } else {
      clusters.push({
        origin: { x: box.minX, y: box.minY },
        edgeS: { x: box.maxX - box.minX, y: 0 },
        edgeT: { x: 0, y: box.maxY - box.minY },
        clip: null,
        bounds: box,
        merged: true,
        fill: Math.min(1, group.area / area(box)),
        cover: area(box),
      })
    }
  }
  return clusters
}

/** The pixel of `pixels` at page point `page`, 0 to 1 per channel into `out`; false off the page. */
function pixelAt(
  pixels: PagePixels,
  rotation: PdfRotation,
  page: Point,
  out: [number, number, number],
): boolean {
  const shown = pageToShown(rotation, page)
  if (!(shown.x >= 0 && shown.x < 1 && shown.y >= 0 && shown.y < 1)) return false
  const column = Math.floor(shown.x * pixels.width)
  const row = Math.floor(shown.y * pixels.height)
  const at = 4 * (row * pixels.width + column)
  out[0] = pixels.data[at] / 255
  out[1] = pixels.data[at + 1] / 255
  out[2] = pixels.data[at + 2] / 255
  return true
}

const inBox = (box: Box | null, p: Point) =>
  !box || (p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY)

const lumaOf = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

/** What is read of a cluster: what shows of a clipped axis-aligned placement, else its square. */
function visibleFrame(cluster: PhotoCluster): Pick<PhotoCluster, 'origin' | 'edgeS' | 'edgeT'> {
  if (!cluster.clip || cluster.merged || !isAxisAligned(cluster)) return cluster
  const { minX, minY, maxX, maxY } = cluster.bounds
  return {
    origin: { x: minX, y: minY },
    edgeS: { x: maxX - minX, y: 0 },
    edgeT: { x: 0, y: maxY - minY },
  }
}

/**
 * Whether the corners of what shows are all white, `KEY_CORNER_INSET` of the page in: a pixel of the
 * preview in from the edge, whatever the photo's size. A corner off the page does not count.
 */
function cornersWhite(cluster: PhotoCluster, pixels: PagePixels, rotation: PdfRotation): boolean {
  const { origin, edgeS, edgeT } = visibleFrame(cluster)
  const inS = Math.min(0.25, KEY_CORNER_INSET / Math.hypot(edgeS.x, edgeS.y))
  const inT = Math.min(0.25, KEY_CORNER_INSET / Math.hypot(edgeT.x, edgeT.y))
  const color: [number, number, number] = [1, 1, 1]
  for (const a of [inS, 1 - inS])
    for (const b of [inT, 1 - inT]) {
      const page = {
        x: origin.x + a * edgeS.x + b * edgeT.x,
        y: origin.y + a * edgeS.y + b * edgeT.y,
      }
      if (!pixelAt(pixels, rotation, page, color)) continue
      if (Math.min(color[0], color[1], color[2]) < KEY_CORNER_WHITE) return false
    }
  return true
}

/** The rule of `PA-0`'s report over a cluster's pixels. */
export function readCluster(
  cluster: PhotoCluster,
  pixels: PagePixels,
  rotation: PdfRotation,
): ClusterReading {
  // The pixels' scale per page fraction along each axis: a turned page swaps them.
  const turned = rotation === 90 || rotation === 270
  const pxX = turned ? pixels.height : pixels.width
  const pxY = turned ? pixels.width : pixels.height
  const frame = visibleFrame(cluster)
  const widthPx = Math.hypot(frame.edgeS.x * pxX, frame.edgeS.y * pxY)
  const heightPx = Math.hypot(frame.edgeT.x * pxX, frame.edgeT.y * pxY)
  const scale = Math.min(1, Math.sqrt(MAX_SAMPLES / Math.max(1, widthPx * heightPx)))
  const columns = Math.max(4, Math.ceil(widthPx * scale))
  const rows = Math.max(4, Math.ceil(heightPx * scale))

  const bins = new Uint32Array(LUMA_BINS)
  const lumas: number[] = []
  const reds: number[] = []
  const greens: number[] = []
  const blues: number[] = []
  const color: [number, number, number] = [0, 0, 0]
  for (let row = 0; row < rows; row++) {
    const b = (row + 0.5) / rows
    for (let column = 0; column < columns; column++) {
      const a = (column + 0.5) / columns
      const page = {
        x: frame.origin.x + a * frame.edgeS.x + b * frame.edgeT.x,
        y: frame.origin.y + a * frame.edgeS.y + b * frame.edgeT.y,
      }
      if (!inBox(cluster.clip, page) || !pixelAt(pixels, rotation, page, color)) continue
      const luma = lumaOf(color)
      bins[Math.min(LUMA_BINS - 1, Math.floor(luma * LUMA_BINS))]++
      lumas.push(luma)
      reds.push(color[0])
      greens.push(color[1])
      blues.push(color[2])
    }
  }

  const count = lumas.length
  let paperLevel = -1
  for (let bin = LUMA_BINS - 1; bin >= 0 && count > 0; bin--) {
    if (bins[bin] + (bin > 0 ? bins[bin - 1] : 0) >= PAPER_MODE_SHARE * count) {
      paperLevel = (bin + 0.5) / LUMA_BINS
      break
    }
  }
  let paper = 0
  let red = 0
  let green = 0
  let blue = 0
  if (paperLevel >= 0)
    for (let i = 0; i < count; i++) {
      if (Math.abs(lumas[i] - paperLevel) > PAPER_BAND) continue
      paper++
      red += reds[i]
      green += greens[i]
      blue += blues[i]
    }
  const paperShare = count > 0 ? paper / count : 0
  const white: Rgb = paper > 0 ? [red / paper, green / paper, blue / paper] : [1, 1, 1]
  const kind =
    paperShare >= DRAWING_PAPER_SHARE || cluster.fill < DRAWING_FILL ? 'drawing' : 'photo'
  const keyed =
    kind === 'photo' &&
    ((cluster.merged && cluster.fill < KEY_FILL) || cornersWhite(cluster, pixels, rotation))
  return { kind, paperLevel: Math.max(paperLevel, 0), paperShare, white, keyed }
}

/** A page's photos, largest first, and its white point, from its clusters and pixels. */
export function classifyPage(
  clusters: readonly PhotoCluster[],
  pixels: PagePixels,
  rotation: PdfRotation,
): PagePhotos {
  if (clusters.length === 0) return NO_PAGE_PHOTOS
  const photos: PagePhoto[] = []
  let white: Rgb = NO_PAGE_PHOTOS.white
  let whiteCover = -1
  for (const cluster of clusters) {
    const reading = readCluster(cluster, pixels, rotation)
    if (reading.kind === 'photo') {
      const { origin, edgeS, edgeT, clip, bounds, cover } = cluster
      photos.push({ origin, edgeS, edgeT, clip, bounds, cover, keyed: reading.keyed })
    } else if (
      cluster.cover > whiteCover &&
      cluster.cover >= WHITE_POINT.cover &&
      reading.paperLevel >= WHITE_POINT.paperLevel &&
      reading.paperShare >= WHITE_POINT.paperShare
    ) {
      white = reading.white
      whiteCover = cluster.cover
    }
  }
  photos.sort((a, b) => b.cover - a.cover)
  return photos.length === 0 && whiteCover < 0 ? NO_PAGE_PHOTOS : { photos, white }
}

/**
 * Whether a page shows the paper's color instead of its images while its photos are not known. A
 * page with its answer, or in Original, never holds. Past the cap it shows toned and is corrected
 * when the answer comes, but it stays held while the answer is only a read of pixels already here,
 * so a preview arriving late does not flash inverted for a frame.
 */
export function pageHeldAtPaper(input: {
  mode: PageToneMode
  classified: boolean
  capped: boolean
  imagesRead: boolean
  previewReady: boolean
}): boolean {
  if (input.mode === 'original' || input.classified) return false
  return !input.capped || (input.imagesRead && input.previewReady)
}

/** Where a tile lies on its page as shown: uv (p, q) is shown (x0 + dx p, y0 + dy q). */
export interface TileFrame {
  x0: number
  y0: number
  dx: number
  dy: number
}

/** The frame of an image at `rect` on a page at `slot` (both in stack mm, Y up). */
export function tileFrame(
  rect: Box,
  slot: { left: number; right: number; bottom: number; top: number },
): TileFrame {
  const width = slot.right - slot.left
  const height = slot.top - slot.bottom
  return {
    x0: (rect.minX - slot.left) / width,
    y0: (rect.minY - slot.bottom) / height,
    dx: (rect.maxX - rect.minX) / width,
    dy: (rect.maxY - rect.minY) / height,
  }
}

/** The tile's box on the unrotated page. */
function tilePageBox(tile: TileFrame, rotation: PdfRotation): Box {
  const a = shownToPage(rotation, { x: tile.x0, y: tile.y0 })
  const b = shownToPage(rotation, { x: tile.x0 + tile.dx, y: tile.y0 + tile.dy })
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
}

/**
 * The photos a tile leaves out: those reaching it, largest first, up to `PAGE_TONE_MAX_PHOTOS`. Past
 * that the smallest follow the tone.
 */
export function selectTilePhotos(
  photos: readonly PagePhoto[],
  tile: TileFrame,
  rotation: PdfRotation,
): PagePhoto[] {
  const box = tilePageBox(tile, rotation)
  const out: PagePhoto[] = []
  for (const photo of photos) {
    const { bounds } = photo
    if (
      bounds.maxX + TILE_MARGIN < box.minX ||
      bounds.minX - TILE_MARGIN > box.maxX ||
      bounds.maxY + TILE_MARGIN < box.minY ||
      bounds.minY - TILE_MARGIN > box.maxY
    )
      continue
    out.push(photo)
    if (out.length === PAGE_TONE_MAX_PHOTOS) break
  }
  return out
}

/** What `withPageTone` reads for one tile's photos (`PAGE_TONE_UNIFORMS`), flat arrays of fixed size. */
export interface TilePhotoArrays {
  s: Float32Array
  t: Float32Array
  clip: Float32Array
}

export function createTilePhotoArrays(): TilePhotoArrays {
  return {
    s: new Float32Array(4 * PAGE_TONE_MAX_PHOTOS),
    t: new Float32Array(3 * PAGE_TONE_MAX_PHOTOS),
    clip: new Float32Array(4 * PAGE_TONE_MAX_PHOTOS),
  }
}

/** A clip box wide enough to mean none, in the tile's uv. */
const NO_CLIP = 1e6

/**
 * Writes the tile's photos into `out`, returning how many: `s = dot(s[i].xyz, (p, q, 1))` and
 * `t = dot(t[i], (p, q, 1))` take the tile's uv to the photo's unit square, `s[i].w` is 1 for keyed,
 * and `clip[i]` is its clip box in the tile's uv.
 */
export function writeTilePhotos(
  out: TilePhotoArrays,
  photos: readonly PagePhoto[],
  tile: TileFrame,
  rotation: PdfRotation,
): number {
  const chosen = selectTilePhotos(photos, tile, rotation)
  // Page (u, v) as affine functions of the tile's uv (p, q), from the rotation's mapping.
  const at = shownToPage(rotation, { x: tile.x0, y: tile.y0 })
  const alongP = shownToPage(rotation, { x: tile.x0 + tile.dx, y: tile.y0 })
  const alongQ = shownToPage(rotation, { x: tile.x0, y: tile.y0 + tile.dy })
  const up = alongP.x - at.x
  const uq = alongQ.x - at.x
  const vp = alongP.y - at.y
  const vq = alongQ.y - at.y
  chosen.forEach((photo, i) => {
    const { origin, edgeS: e, edgeT: f } = photo
    const det = e.x * f.y - e.y * f.x
    const du = at.x - origin.x
    const dv = at.y - origin.y
    out.s[4 * i] = (up * f.y - vp * f.x) / det
    out.s[4 * i + 1] = (uq * f.y - vq * f.x) / det
    out.s[4 * i + 2] = (du * f.y - dv * f.x) / det
    out.s[4 * i + 3] = photo.keyed ? 1 : 0
    out.t[3 * i] = (vp * e.x - up * e.y) / det
    out.t[3 * i + 1] = (vq * e.x - uq * e.y) / det
    out.t[3 * i + 2] = (dv * e.x - du * e.y) / det
    if (photo.clip) {
      const a = pageToShown(rotation, { x: photo.clip.minX, y: photo.clip.minY })
      const b = pageToShown(rotation, { x: photo.clip.maxX, y: photo.clip.maxY })
      out.clip[4 * i] = (Math.min(a.x, b.x) - tile.x0) / tile.dx
      out.clip[4 * i + 1] = (Math.min(a.y, b.y) - tile.y0) / tile.dy
      out.clip[4 * i + 2] = (Math.max(a.x, b.x) - tile.x0) / tile.dx
      out.clip[4 * i + 3] = (Math.max(a.y, b.y) - tile.y0) / tile.dy
    } else {
      out.clip.fill(-NO_CLIP, 4 * i, 4 * i + 2)
      out.clip.fill(NO_CLIP, 4 * i + 2, 4 * i + 4)
    }
  })
  return chosen.length
}
