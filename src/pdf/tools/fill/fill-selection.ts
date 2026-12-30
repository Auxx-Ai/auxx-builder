/**
 * Fill area's selection: **a list of operations**, not a kept mask. Each operation has a mode (New,
 * Add, Subtract, Intersect) and a shape: a face picked by a seed (Fill click), the faces a stroke
 * crosses (Fill brush) or a polygon (Pen and Rectangle; an existing Area's loops). The list is
 * evaluated against the current face map into a cell mask, in order; faces are found again from
 * their seeds, so a new gap size or a new boundary re-resolves every face picked so far.
 *
 * - **Face:** the face under the seed (within `PDF_FILL_AREA.pickSlackCells` of a line). An open
 *   face (it reaches the window's border, F2) is left out unless the operation takes it anyway
 *   (`takeOpen`: the second click on the same open face).
 * - **Faces:** every closed face whose cells the stroke passes through; the stroke itself is never
 *   part of the selection.
 * - **Polygon:** the cells whose centres lie inside the outline and its holes (even-odd), edges
 *   and faces alike: a Pen outline covers what it encloses whatever the drawing has there.
 *
 * Masks are `Uint8Array`s over the map's cells (1 in). Outlines for the preview and for Finish are
 * traced on a crop of the map around the mask (`maskParts`), so a small selection on a large sheet
 * traces only its own cells. Pure, page mm.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { FaceMap } from '../../drawing/face-map'
import { pathFaces, seedFace } from '../../drawing/face-pick'
import type { CellGrid } from '../../drawing/region-raster'

// The outlines moved to the drawing modules with the rooms pass, which traces rooms too.
export { faceParts } from '../../drawing/face-map'
export { cellBox, maskParts } from '../../drawing/region-raster'
// Seeds, strokes and Merge's bridges are shared with the Paint bucket.
export { bridgeMaskGaps, pathFaces, seedFace } from '../../drawing/face-pick'

/** How an operation combines with the selection before it (F3). */
export type FillMode = 'new' | 'add' | 'subtract' | 'intersect'
export const FILL_MODES: readonly FillMode[] = ['new', 'add', 'subtract', 'intersect']
export const FILL_MODE_LABELS: Readonly<Record<FillMode, string>> = Object.freeze({
  new: 'New',
  add: 'Add',
  subtract: 'Subtract',
  intersect: 'Intersect',
})

/** What an operation takes (see the file comment). */
export type FillShape =
  /** Fill click: the face under `seed`; `takeOpen`: an open face is taken anyway (F2). */
  | { kind: 'face'; seed: Point2; takeOpen?: boolean }
  /** Fill brush: the closed faces the stroke crosses. */
  | { kind: 'faces'; path: Point2[] }
  /** Pen, Rectangle, an existing Area (F11): the outline with its holes, even-odd. */
  | { kind: 'polygon'; points: Point2[]; holes?: Point2[][] }

export interface FillOperation {
  mode: FillMode
  shape: FillShape
}

/** What one operation resolved to on a map. */
export interface FillResolved {
  /** The faces it took (face and faces shapes). */
  faces: number[]
  /** A face it left out because it is open (a face shape without `takeOpen`). */
  openFace: number | null
  /** Its seed is on no face of the map (outside the window, or on a line). */
  missed: boolean
}

/** A selection evaluated on one map. */
export interface FillEvaluation {
  /** The map's key (`FaceMap.key`) it was evaluated on. */
  key: string
  /** The cells selected (1 in). */
  mask: Uint8Array
  /** How many. */
  cells: number
  /** Per operation, in order. */
  resolved: FillResolved[]
}

/**
 * The mode of the next operation: the held modifiers first (Shift+Alt Intersect, Shift Add, Alt
 * Subtract), else the bar's chosen mode, else New for the first operation and Add after it. The
 * first operation of a session combines with nothing, so it is always New.
 */
export function fillOperationMode(
  count: number,
  chosen: FillMode | null,
  modifiers: { shift?: boolean; alt?: boolean } = {},
): FillMode {
  if (count === 0) return 'new'
  if (modifiers.shift && modifiers.alt) return 'intersect'
  if (modifiers.shift) return 'add'
  if (modifiers.alt) return 'subtract'
  if (chosen && chosen !== 'new') return chosen
  return chosen ?? 'add'
}

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────

/** The cells (1 in) whose centres lie inside `rings` by the even-odd rule (scanline). */
export function polygonCells(map: CellGrid, rings: readonly (readonly Point2[])[]): Uint8Array {
  const mask = new Uint8Array(map.cols * map.rows)
  const xs: number[] = []
  for (let r = 0; r < map.rows; r++) {
    const y = map.box.minY + (r + 0.5) * map.cell
    xs.length = 0
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]
        const b = ring[(i + 1) % ring.length]
        if (a.y <= y === b.y <= y) continue
        xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x))
      }
    if (xs.length < 2) continue
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      // Cells whose centre x lies in [xs[k], xs[k + 1]).
      const c0 = Math.max(0, Math.ceil((xs[k] - map.box.minX) / map.cell - 0.5))
      const c1 = Math.min(map.cols - 1, Math.ceil((xs[k + 1] - map.box.minX) / map.cell - 0.5) - 1)
      for (let c = c0; c <= c1; c++) mask[r * map.cols + c] = 1
    }
  }
  return mask
}

/** The cells of `shape` on `map`, with what it resolved to. */
export function shapeCells(
  map: FaceMap,
  shape: FillShape,
): { cells: Uint8Array | ((i: number) => boolean); resolved: FillResolved } {
  if (shape.kind === 'polygon') {
    const cells = polygonCells(map, [shape.points, ...(shape.holes ?? [])])
    return { cells, resolved: { faces: [], openFace: null, missed: false } }
  }
  const faces =
    shape.kind === 'faces'
      ? pathFaces(map, shape.path)
      : (() => {
          const label = seedFace(map, shape.seed)
          return label >= 0 ? [label] : []
        })()
  let openFace: number | null = null
  if (shape.kind === 'face' && faces.length && map.faces[faces[0]].open && !shape.takeOpen) {
    openFace = faces[0]
    faces.length = 0
  }
  const missed = shape.kind === 'face' && !faces.length && openFace === null
  const labels = map.labels
  const wanted = new Set(faces)
  const only = faces.length === 1 ? faces[0] : null
  const cells =
    only !== null
      ? (i: number) => labels[i] === only
      : (i: number) => wanted.size > 0 && wanted.has(labels[i])
  return { cells, resolved: { faces, openFace, missed } }
}

/** `mask` changed in place by one operation; what it resolved to. */
export function applyFillOperation(
  map: FaceMap,
  mask: Uint8Array,
  operation: FillOperation,
): FillResolved {
  const { cells, resolved } = shapeCells(map, operation.shape)
  const inside = typeof cells === 'function' ? cells : (i: number) => cells[i] === 1
  const n = mask.length
  switch (operation.mode) {
    case 'new':
      for (let i = 0; i < n; i++) mask[i] = inside(i) ? 1 : 0
      break
    case 'add':
      if (typeof cells !== 'function') {
        for (let i = 0; i < n; i++) if (cells[i]) mask[i] = 1
      } else if (resolved.faces.length) for (let i = 0; i < n; i++) if (inside(i)) mask[i] = 1
      break
    case 'subtract':
      if (typeof cells !== 'function' || resolved.faces.length)
        for (let i = 0; i < n; i++) if (mask[i] && inside(i)) mask[i] = 0
      break
    case 'intersect':
      for (let i = 0; i < n; i++) if (mask[i] && !inside(i)) mask[i] = 0
      break
  }
  return resolved
}

/** The operations evaluated on `map` in order (F7: every face found again from its seed). */
export function evaluateFillSelection(
  map: FaceMap,
  operations: readonly FillOperation[],
): FillEvaluation {
  const mask = new Uint8Array(map.labels.length)
  const resolved = operations.map((operation) => applyFillOperation(map, mask, operation))
  return { key: map.key, mask, cells: countCells(mask), resolved }
}

/**
 * `evaluation` with one more operation (the same map): the mask copied and the operation applied,
 * without evaluating the list again.
 */
export function extendFillEvaluation(
  map: FaceMap,
  evaluation: FillEvaluation,
  operation: FillOperation,
): FillEvaluation {
  if (evaluation.key !== map.key) throw new Error('The evaluation is of another face map.')
  const mask = evaluation.mask.slice()
  const resolved = applyFillOperation(map, mask, operation)
  return {
    key: map.key,
    mask,
    cells: countCells(mask),
    resolved: [...evaluation.resolved, resolved],
  }
}

export function countCells(mask: Uint8Array): number {
  let count = 0
  for (let i = 0; i < mask.length; i++) count += mask[i]
  return count
}

// ── Outlines ─────────────────────────────────────────────────────────────────────────────────
