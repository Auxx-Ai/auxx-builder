/**
 * Picking faces of a face map (`./face-map.ts`) and turning them into outlines, shared by Fill area
 * and the Paint bucket. Pure, page mm.
 *
 * - **A seed** picks the face under it, within `PDF_FILL_AREA.pickSlackCells` of a line
 *   (`seedFace`).
 * - **A stroke** (Fill brush, the bucket's Drag modes) takes every closed face whose cells it
 *   passes through, each once in the order crossed (`pathFaces`); while the button is held it
 *   keeps its path and faces, traced for the live preview (`beginFaceStroke`, `extendFaceStroke`).
 * - **Merge:** lines up to a few cells thick between selected cells are filled in a mask, so faces
 *   touching across one line make one part (`bridgeMaskGaps`).
 * - **Outlines:** a mask's 4-connected parts traced with their holes (`fillMaskParts`), and the
 *   outer rings moved onto the drawing's lines and the kept segments (`faceOutlineRings`: the
 *   bucket's islands filled over, PB4, on the lines' centers, PB11).
 */
import { PDF_FILL_AREA } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import { cellAt, type FaceMap, faceAt } from './face-map'
import { type FillOutlineSegment, type FillTracedPart, refineOutline } from './fill-outline'
import {
  type CellGrid,
  cleanRing,
  type MaskPart,
  maskParts,
  ringArea,
  simpleRing,
} from './region-raster'
import type { PageEdges } from './regions'

// ── Seeds and strokes ────────────────────────────────────────────────────────────────────────

/** The face a seed picks, or −1. */
export const seedFace = (map: FaceMap, seed: Point2): number =>
  faceAt(map, seed, PDF_FILL_AREA.pickSlackCells)

/** The closed faces whose cells a stroke passes through, each once, in the order crossed. */
export function pathFaces(map: FaceMap, path: readonly Point2[]): number[] {
  const out: number[] = []
  const seen = new Set<number>()
  const take = (i: number) => {
    if (i < 0) return
    const label = map.labels[i]
    if (label < 0 || seen.has(label)) return
    seen.add(label)
    if (!map.faces[label]?.open) out.push(label)
  }
  if (path.length === 1) take(cellAt(map, path[0]))
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]
    const b = path[k]
    const steps = Math.max(1, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) / map.cell) * 2))
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      take(cellAt(map, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))
    }
  }
  return out
}

/** A stroke being dragged across faces. */
export interface FaceStroke {
  /** The points dragged through, page mm (a new point only past one cell from the last). */
  path: Point2[]
  /** The closed faces crossed so far, in the order crossed. */
  faces: number[]
  /** The map the faces are of (`FaceMap.key`). */
  key: string
  shift: boolean
  alt: boolean
  /** The crossed faces traced (the preview). */
  parts: MaskPart[]
}

/** The faces' outline on `map` (empty when none). */
export function tracedFaces(map: FaceMap, faces: readonly number[]): MaskPart[] {
  if (!faces.length) return []
  const wanted = new Set(faces)
  const labels = map.labels
  return maskParts(map, (i) => wanted.has(labels[i]))
}

/** A stroke pressed at `point`. */
export function beginFaceStroke(
  map: FaceMap,
  point: Point2,
  modifiers: { shift?: boolean; alt?: boolean } = {},
): FaceStroke {
  const faces = pathFaces(map, [point])
  return {
    path: [{ x: point.x, y: point.y }],
    faces,
    key: map.key,
    shift: !!modifiers.shift,
    alt: !!modifiers.alt,
    parts: tracedFaces(map, faces),
  }
}

/**
 * The stroke dragged on to `point`: the faces of the new piece added (retraced only when one is
 * new). A map of another key (a gap size changed while dragging) finds the faces of the whole path
 * again.
 */
export function extendFaceStroke(stroke: FaceStroke, map: FaceMap, point: Point2): FaceStroke {
  const last = stroke.path[stroke.path.length - 1]
  const far = Math.hypot(point.x - last.x, point.y - last.y) >= map.cell
  const path = far ? [...stroke.path, { x: point.x, y: point.y }] : stroke.path
  if (map.key !== stroke.key) {
    const faces = pathFaces(map, path)
    return { ...stroke, path, faces, key: map.key, parts: tracedFaces(map, faces) }
  }
  if (!far) return stroke
  const seen = new Set(stroke.faces)
  const added = pathFaces(map, [last, point]).filter((label) => !seen.has(label))
  if (!added.length) return { ...stroke, path }
  const faces = [...stroke.faces, ...added]
  return { ...stroke, path, faces, parts: tracedFaces(map, faces) }
}

// ── Masks ────────────────────────────────────────────────────────────────────────────────────

/**
 * The mask with the lines between selected faces filled (Merge, F9): an edge cell (no face) not
 * selected is taken when, along its row or its column, selected cells lie on both sides within
 * `maxCells` and only edge cells between. Rooms separated by one wall line then become one part,
 * traced as one outline; the walls around them stay out, since outside them nothing is selected.
 */
export function bridgeMaskGaps(
  map: Pick<FaceMap, 'cols' | 'rows' | 'labels'>,
  mask: Uint8Array,
  maxCells: number,
): Uint8Array {
  const { cols, rows, labels } = map
  const out = mask.slice()
  // Selected within `maxCells` from cell (c, r) stepping (dc, dr), through edge cells only.
  const reaches = (c: number, r: number, dc: number, dr: number): boolean => {
    for (let k = 1; k <= maxCells; k++) {
      const cc = c + dc * k
      const rr = r + dr * k
      if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) return false
      const i = rr * cols + cc
      if (mask[i]) return true
      if (labels[i] >= 0) return false
    }
    return false
  }
  // Only inside the selection's cell box: a bridge has selected cells on both sides.
  let c0 = cols
  let r0 = rows
  let c1 = -1
  let r1 = -1
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const c = i % cols
    const r = (i - c) / cols
    if (c < c0) c0 = c
    if (c > c1) c1 = c
    if (r < r0) r0 = r
    if (r > r1) r1 = r
  }
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const i = r * cols + c
      if (mask[i] || labels[i] >= 0) continue
      if (
        (reaches(c, r, -1, 0) && reaches(c, r, 1, 0)) ||
        (reaches(c, r, 0, -1) && reaches(c, r, 0, 1))
      )
        out[i] = 1
    }
  return out
}

/** The traced parts of a mask over `grid`: outer ring and holes each (Fill area's Finish step 1). */
export function fillMaskParts(grid: CellGrid, mask: Uint8Array): FillTracedPart[] {
  return maskParts(grid, mask).map((part: MaskPart) => ({ outer: part.outer, inner: part.holes }))
}

/** A cell of face `label` (its first in its box, row by row), or −1. */
export function faceCell(map: FaceMap, label: number): number {
  const face = map.faces[label]
  if (!face) return -1
  const c0 = Math.max(0, Math.floor((face.box.minX - map.box.minX) / map.cell + 1e-6))
  const r0 = Math.max(0, Math.floor((face.box.minY - map.box.minY) / map.cell + 1e-6))
  const c1 = Math.min(map.cols - 1, Math.round((face.box.maxX - map.box.minX) / map.cell) - 1)
  const r1 = Math.min(map.rows - 1, Math.round((face.box.maxY - map.box.minY) / map.cell) - 1)
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      if (map.labels[r * map.cols + c] === label) return r * map.cols + c
  return -1
}

// ── Outlines on the lines ────────────────────────────────────────────────────────────────────

/** What moving outlines onto lines reads (`faceOutlineRings`). */
export interface FaceOutlineContext {
  /** The page's edges as the face map drew them; absent: only `keep` segments are lines. */
  edges?: PageEdges
  /** Segments of the page that are no edges (`RegionPage.excluded`). */
  skip?: ReadonlySet<number>
  /** Lines an edge along them moves onto and keeps (chords, boundaries, the bucket's markups). */
  keep: readonly FillOutlineSegment[]
}

/**
 * The outer rings of a mask's parts, each moved onto the lines it runs along (the drawing's and
 * `keep`'s, `refineOutline`) and cleaned; a ring that comes out invalid is the traced one. Holes
 * are left out: an island inside a part is filled over (the Paint bucket's PB4). Parts that make
 * no valid ring are dropped.
 */
export function faceOutlineRings(
  map: CellGrid,
  mask: Uint8Array,
  context: FaceOutlineContext,
): Point2[][] {
  const out: Point2[][] = []
  for (const part of fillMaskParts(map, mask)) {
    const traced = cleanRing(part.outer)
    if (traced.length < 3) continue
    let ring = traced
    if (context.edges) {
      const refined = refineOutline([traced], {
        edges: context.edges,
        cellMm: map.cell,
        keep: context.keep,
        ...(context.skip ? { skip: context.skip } : {}),
      }).rings[0]
      if (refined && refined.length >= 3) ring = refined
    }
    const valid = (r: readonly Point2[]) =>
      r.length >= 3 && simpleRing(r) && Math.abs(ringArea(r)) > 0
    if (!valid(ring)) ring = traced
    if (!valid(ring)) continue
    out.push(ring.map((p) => ({ x: p.x, y: p.y })))
  }
  return out
}
