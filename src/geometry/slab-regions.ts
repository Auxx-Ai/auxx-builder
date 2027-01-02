/** The outlines of a slab's partition cells, joined into regions (`slab-surface.ts`). */
import type { Region } from './topology'
import type { Point2 } from './vec2'
import { orientation, signedArea, locatePointInPolygon, pointInPolygon } from './vec2'
import { ringPoints, EPS } from './slab-plan-polygons'

function dropCollinear(points: Point2[]): Point2[] {
  const result = [...points]
  for (let index = 0; result.length > 3 && index < result.length; ) {
    const n = result.length
    if (
      orientation(result[(index - 1 + n) % n], result[(index + 1) % n], result[index], EPS) === 0
    ) {
      result.splice(index, 1)
      index = Math.max(0, index - 1)
    } else index += 1
  }
  return result
}

/** The outline of a set of cells: shells counterclockwise with their holes clockwise. */
export function traceRegions(points: Point2[], rings: number[][]): Region[] {
  if (rings.length === 1 && rings[0].length === 3) {
    // One triangle (most faces of a TIN): its own outline, as the trace below finds it.
    const shell = ringPoints(points, rings[0])
    const areaMm2 = signedArea(shell)
    return areaMm2 > 0 ? [{ shell, holes: [], areaMm2 }] : []
  }
  const directed = new Map<string, [number, number]>()
  for (const ring of rings)
    for (let index = 0; index < ring.length; index += 1) {
      const u = ring[index],
        v = ring[(index + 1) % ring.length]
      if (!directed.delete(`${v}:${u}`)) directed.set(`${u}:${v}`, [u, v])
    }
  const leaving = new Map<number, number[]>()
  for (const [u, v] of directed.values()) {
    const list = leaving.get(u)
    if (list) list.push(v)
    else leaving.set(u, [v])
  }
  const shells: Point2[][] = [],
    holes: Point2[][] = []
  for (const [start, ends] of leaving)
    while (ends.length) {
      const loop = [start]
      let current = ends.pop() as number
      while (current !== start) {
        loop.push(current)
        const next = leaving.get(current)?.pop()
        if (next === undefined) break
        current = next
      }
      const outline = dropCollinear(ringPoints(points, loop))
      if (outline.length < 3) continue
      if (signedArea(outline) > 0) shells.push(outline)
      else holes.push(outline)
    }
  const regions: Region[] = shells.map((shell) => ({
    shell,
    holes: [],
    areaMm2: signedArea(shell),
  }))
  for (const hole of holes) {
    const probe = { x: (hole[0].x + hole[1].x) / 2, y: (hole[0].y + hole[1].y) / 2 }
    const owner =
      regions.find((region) => locatePointInPolygon(probe, region.shell, EPS) === 'inside') ??
      regions.find((region) => pointInPolygon(hole[0], region.shell))
    if (!owner) continue
    owner.holes.push(hole)
    owner.areaMm2 += signedArea(hole)
  }
  return regions.sort((p, q) => q.areaMm2 - p.areaMm2)
}
