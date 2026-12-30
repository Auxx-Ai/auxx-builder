/** Inspect and level readings share the room detector's mutually-nearest parallel wall faces. */
import { PDF_WALL_PAIRS } from '../../config/pdf-policy'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { denseInkOf } from './dense-ink'
import { EDGE_CLASS } from './edge-classes'
import { findWallBodies, type WallBody } from './wall-bodies'
import { segmentIndex } from './segment-index'
import { snapClassesOf } from './snap-classes'
import { SNAP_CLASS } from '../snap/snap-class'

export interface WallPairReading {
  walls: WallBody[]
  /** The page was too large to pair: a whole-page limit, so a smaller window changes nothing. */
  truncated: boolean
}
interface KeptWalls {
  walls: WallBody[]
  /** Classified with the page's text, which changes the classes. */
  text: boolean
  /** The basis of the sheet furniture left out ('': none). */
  furniture: string
}
const cache = new WeakMap<PageLinework, Map<number, KeptWalls>>()
function keep(linework: PageLinework, ratio: number, kept: KeptWalls) {
  const known = cache.get(linework) ?? new Map<number, KeptWalls>()
  if (known.size >= 4) known.clear()
  known.set(ratio, kept)
  cache.set(linework, known)
}
function wallsOf(linework: PageLinework, ratio: number, classes: Uint8Array): WallBody[] {
  const edges = new Uint8Array(classes.length)
  for (let i = 0; i < classes.length; i++)
    edges[i] =
      classes[i] === SNAP_CLASS.structure || classes[i] === SNAP_CLASS.line
        ? EDGE_CLASS.line
        : EDGE_CLASS.ignored
  // Parallel strokes of traced artwork and packed detail are no walls.
  const dense = denseInkOf(linework)
  return findWallBodies(linework, segmentIndex(linework), edges, () => ratio).filter((w) => {
    const [a, b] = w.centerline
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    return (
      Math.hypot(b.x - a.x, b.y - a.y) >= w.thicknessMm * 3 &&
      !dense.some(
        ({ boxMm: d }) =>
          middle.x >= d.minX && middle.x <= d.maxX && middle.y >= d.minY && middle.y <= d.maxY,
      )
    )
  })
}
/**
 * Whether the page's walls are kept at `ratio`, classified with text when `text` asks for it and
 * without the furniture of basis `furniture` when given.
 */
export function hasWallPairs(
  linework: PageLinework,
  ratio: number,
  text: boolean,
  furniture?: string,
): boolean {
  const kept = cache.get(linework)?.get(ratio)
  return !!kept && (kept.text || !text) && (furniture === undefined || kept.furniture === furniture)
}
/** Pairs classes worked out elsewhere (a worker) and keeps the walls for `readWallPairs`. */
export function keepWallPairs(
  linework: PageLinework,
  ratio: number,
  classes: Uint8Array,
  text: boolean,
  furniture = '',
): void {
  keep(linework, ratio, { walls: wallsOf(linework, ratio, classes), text, furniture })
}
export function readWallPairs(
  linework: PageLinework,
  ratio: number,
  runs: readonly PdfTextRun[] = [],
  box?: PdfBox,
): WallPairReading {
  if (linework.tooDense) return { walls: [], truncated: true }
  if (!Number.isFinite(ratio) || ratio <= 0) return { walls: [], truncated: false }
  // Text affects classification: never reuse a reading without it for a call with it.
  let walls = hasWallPairs(linework, ratio, runs.length > 0)
    ? cache.get(linework)?.get(ratio)?.walls
    : undefined
  if (!walls) {
    if (linework.segmentCount > PDF_WALL_PAIRS.inlineSegments) return { walls: [], truncated: true }
    walls = wallsOf(linework, ratio, snapClassesOf(linework, { runs, ratioAt: () => ratio }))
    if (!runs.length) keep(linework, ratio, { walls, text: false, furniture: '' })
  }
  return {
    walls: box
      ? walls.filter((w) => {
          const points = w.faces.flatMap((f) => [f.a, f.b])
          return (
            Math.max(...points.map((p) => p.x)) >= box.minX &&
            Math.min(...points.map((p) => p.x)) <= box.maxX &&
            Math.max(...points.map((p) => p.y)) >= box.minY &&
            Math.min(...points.map((p) => p.y)) <= box.maxY
          )
        })
      : walls,
    truncated: false,
  }
}
