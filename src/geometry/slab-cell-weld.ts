/**
 * Convex cell welding (`slab-surface.ts`, `weldCells`): welds polygon corners and inserts any
 * welded vertex lying inside another cell's edge, using a uniform spatial grid above
 * `WELD_GRID_MIN_POINTS`. Split from `slab-surface.ts`.
 */
import { EPS, ringPerimeter, ringPoints, Welder } from './slab-plan-polygons'
import { distance, type Point2, signedArea } from './vec2'
import type { Cell, Partition, PlaneDef, Prepared } from './slab-surface'

interface WeldPointGrid {
  minX: number
  minY: number
  sizeX: number
  sizeY: number
  columns: number
  rows: number
  pad: number
  heads: Int32Array
  next: Int32Array
}

/** Below this point count, a direct scan beats spatial-grid setup overhead. */
const WELD_GRID_MIN_POINTS = 32

function buildWeldPointGrid(points: readonly Point2[]): WeldPointGrid | null {
  const count = points.length
  if (count <= WELD_GRID_MIN_POINTS) return null
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (let i = 0; i < count; i += 1) {
    const p = points[i]
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  const spanX = maxX - minX,
    spanY = maxY - minY
  let columns: number, rows: number
  if (spanX > 0 && spanY > 0) {
    const cellSize = Math.max(Math.sqrt((spanX * spanY) / count), 1e-6)
    columns = Math.min(count, Math.max(1, Math.ceil(spanX / cellSize)))
    rows = Math.min(count, Math.max(1, Math.ceil(spanY / cellSize)))
  } else if (spanX > 0) {
    columns = Math.min(count, Math.max(1, Math.ceil(Math.sqrt(count))))
    rows = 1
  } else if (spanY > 0) {
    columns = 1
    rows = Math.min(count, Math.max(1, Math.ceil(Math.sqrt(count))))
  } else {
    return null
  }
  const sizeX = columns > 1 ? spanX / columns : 1
  const sizeY = rows > 1 ? spanY / rows : 1
  const heads = new Int32Array(columns * rows).fill(-1)
  const next = new Int32Array(count)
  for (let id = 0; id < count; id += 1) {
    const p = points[id]
    const c = Math.min(columns - 1, Math.max(0, Math.floor((p.x - minX) / sizeX)))
    const r = Math.min(rows - 1, Math.max(0, Math.floor((p.y - minY) / sizeY)))
    const bucket = r * columns + c
    next[id] = heads[bucket]
    heads[bucket] = id
  }
  const pad = Math.max(
    EPS,
    (Math.abs(minX) + Math.abs(maxX) + Math.abs(minY) + Math.abs(maxY) + 1) * 1e-12,
  )
  return { minX, minY, sizeX, sizeY, columns, rows, pad, heads, next }
}

/** Convex cells welded into a conforming partition: no vertex inside another cell's edge. */
export function weldCells(
  prepared: Prepared,
  cells: readonly { plane: number; polygon: Point2[] }[],
  planes: PlaneDef[],
): Partition {
  // Weld, seeded with the boundary so its corners keep their exact coordinates.
  const welder = new Welder()
  for (const point of prepared.footprint) welder.id(point)
  for (const hole of prepared.holes) for (const point of hole) welder.id(point)
  const welded: Cell[] = []
  for (const cell of cells) {
    const ring: number[] = []
    for (const point of cell.polygon) {
      const id = welder.id(point)
      if (ring[ring.length - 1] !== id) ring.push(id)
    }
    while (ring.length > 1 && ring[0] === ring[ring.length - 1]) ring.pop()
    if (ring.length < 3) continue
    const polygon = ringPoints(welder.points, ring)
    // A sliver no wider than the weld distance has no area to keep.
    if (signedArea(polygon) <= (EPS * ringPerimeter(polygon)) / 2) continue
    welded.push({ plane: cell.plane, ring })
  }
  // Put every welded vertex that lies inside a cell's edge into that edge.
  const points = welder.points
  const grid = buildWeldPointGrid(points)
  const between: { id: number; station: number }[] = []
  for (const cell of welded) {
    const ring: number[] = []
    for (let index = 0; index < cell.ring.length; index += 1) {
      const u = cell.ring[index],
        v = cell.ring[(index + 1) % cell.ring.length],
        p = points[u],
        q = points[v]
      ring.push(u)
      const length = distance(p, q)
      if (!(length > 2 * EPS)) continue
      const dx = q.x - p.x,
        dy = q.y - p.y
      const minX = Math.min(p.x, q.x) - EPS,
        maxX = Math.max(p.x, q.x) + EPS,
        minY = Math.min(p.y, q.y) - EPS,
        maxY = Math.max(p.y, q.y) + EPS
      const crossTol = EPS * length,
        maxStation = length - EPS
      between.length = 0
      const testCandidate = (id: number) => {
        if (id === u || id === v) return
        const w = points[id]
        if (w.x < minX || w.x > maxX || w.y < minY || w.y > maxY) return
        const wx = w.x - p.x,
          wy = w.y - p.y
        if (Math.abs(dx * wy - dy * wx) > crossTol) return
        const station = (wx * dx + wy * dy) / length
        if (station > EPS && station < maxStation) between.push({ id, station })
      }
      if (!grid) {
        for (let id = 0; id < points.length; id += 1) testCandidate(id)
      } else {
        const { minX: gx, minY: gy, sizeX, sizeY, columns, rows, pad, heads, next } = grid
        const colOf = (x: number) =>
          Math.min(columns - 1, Math.max(0, Math.floor((x - gx) / sizeX)))
        const rowOf = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - gy) / sizeY)))
        const cLo = colOf(minX - pad),
          cHi = colOf(maxX + pad),
          rLo = rowOf(minY - pad),
          rHi = rowOf(maxY + pad)
        if (cLo === cHi || rLo === rHi) {
          for (let r = rLo; r <= rHi; r += 1) {
            const rowOffset = r * columns
            for (let c = cLo; c <= cHi; c += 1) {
              for (let id = heads[rowOffset + c]; id !== -1; id = next[id]) testCandidate(id)
            }
          }
        } else if (Math.abs(dx) >= Math.abs(dy)) {
          const slope = dy / dx
          const halfY = crossTol / Math.abs(dx) + pad
          for (let c = cLo; c <= cHi; c += 1) {
            const x0 = Math.max(minX - pad, gx + c * sizeX - pad)
            const x1 = Math.min(maxX + pad, gx + (c + 1) * sizeX + pad)
            const y0 = p.y + slope * (x0 - p.x)
            const y1 = p.y + slope * (x1 - p.x)
            const r0 = Math.max(rLo, rowOf(Math.min(y0, y1) - halfY))
            const r1 = Math.min(rHi, rowOf(Math.max(y0, y1) + halfY))
            for (let r = r0; r <= r1; r += 1) {
              for (let id = heads[r * columns + c]; id !== -1; id = next[id]) testCandidate(id)
            }
          }
        } else {
          const invSlope = dx / dy
          const halfX = crossTol / Math.abs(dy) + pad
          for (let r = rLo; r <= rHi; r += 1) {
            const y0 = Math.max(minY - pad, gy + r * sizeY - pad)
            const y1 = Math.min(maxY + pad, gy + (r + 1) * sizeY + pad)
            const x0 = p.x + invSlope * (y0 - p.y)
            const x1 = p.x + invSlope * (y1 - p.y)
            const c0 = Math.max(cLo, colOf(Math.min(x0, x1) - halfX))
            const c1 = Math.min(cHi, colOf(Math.max(x0, x1) + halfX))
            const rowOffset = r * columns
            for (let c = c0; c <= c1; c += 1) {
              for (let id = heads[rowOffset + c]; id !== -1; id = next[id]) testCandidate(id)
            }
          }
        }
      }
      if (between.length > 1) between.sort((s, t) => s.station - t.station || s.id - t.id)
      for (const entry of between) ring.push(entry.id)
    }
    cell.ring = ring
  }
  return { planes, points, cells: welded }
}
