/**
 * What the drawing index reads inside an area on one level, for `./area-changes.ts`: pure, the
 * index (and a page's linework when given) in, an `AreaLevelReading` in project grid mm out.
 *
 * - **Slabs, openings, steps** from the regions pass (`DocumentIndex.regions`, `openings`, `steps`)
 *   where the page's pass is current: a callout's first candidate outline meeting the area, with
 *   its thickness; an X'd opening or a step whose middle lies in it.
 * - **Columns** from the shapes pass where current: filled shapes in the area near square at a
 *   column's size (real sides from `AREA_READINGS`), each with the mark of a tag claiming it; the
 *   column schedule's size at the level (`ColumnScheduleEntry` of the mark whose level range holds
 *   the level) over the drawn size.
 * - **Walls** from the page's painted paths (`pageGeometry` fills: poché) when the caller gives the
 *   linework (read with `paths: true`): filled rectangles at least `wallRatio` times as long as
 *   thick, their centre line and thickness. Walls drawn as two lines with no fill are not read.
 *
 * Also an area given by grids ("C–E/4–6", `gridRangePolygon`). The clips are LG-6's
 * (`areaClips` in `./level-stack.ts`, through `levelClipsOf`).
 */
import type { Point2 } from '../../geometry/vec2'
import type { PageLinework } from '../../integrations/pdf/linework'
import { applySheetTransform } from '../project/sheet-links'
import { boxCenter } from '../drawing/frame'
import { pageGeometry } from '../drawing/geometry'
import { readWallPairs } from '../drawing/wall-pairs'
import type {
  AreaColumn,
  AreaLevelClip,
  AreaLevelReading,
  AreaOpening,
  AreaSlab,
  AreaStep,
  AreaWall,
} from './area-changes'
import type { DrawingElement } from './elements'
import type { DocumentIndex } from './index-view'
import { foldGridName, type GridLines, gridLineOf, gridPoint } from './project-grid'

/** Sizes the readings take, real mm. */
export const AREA_READINGS = Object.freeze({
  /** A column's sides lie within these. */
  columnMinMm: 150,
  columnMaxMm: 2000,
  /** A column is at most this much longer than wide. */
  columnRatio: 3,
  /** A wall is at least this much longer than thick, and its thickness within these. */
  wallRatio: 3,
  wallMinMm: 75,
  wallMaxMm: 1500,
})

const A = AREA_READINGS

function inside(p: Point2, polygon: readonly Point2[]): boolean {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

const centroidOf = (points: readonly Point2[]): Point2 => ({
  x: points.reduce((s, p) => s + p.x, 0) / (points.length || 1),
  y: points.reduce((s, p) => s + p.y, 0) / (points.length || 1),
})

/** Whether two polygons meet: a vertex of either inside the other (enough for slabs and areas). */
const meets = (a: readonly Point2[], b: readonly Point2[]) =>
  a.some((p) => inside(p, b)) || b.some((p) => inside(p, a)) || inside(centroidOf(a), b)

/** Real mm per paper mm of a fit transform (its scale). */
const realPerPaper = (transform: NonNullable<AreaLevelClip['transform']>) =>
  Math.sqrt(Math.abs(transform[0] * transform[3] - transform[1] * transform[2]))

/** What the reading of one clip is read with besides its index. */
export interface AreaReadingContext {
  /** The set's elements (`drawingElements`): column marks with their schedule's sizes. */
  elements?: readonly DrawingElement[]
  /** A level name's place from the lowest (the level list's `order`), for the schedule's ranges. */
  levelOrder?: (name: string) => number | null
  /** The view's page linework read with painted paths: walls are read only with it. */
  linework?: PageLinework | null
}

/** The schedule's size of column `mark` at `order`, or null. */
function scheduledSize(
  elements: readonly DrawingElement[],
  mark: string,
  order: number,
  levelOrder: (name: string) => number | null,
): Pick<AreaColumn, 'widthMm' | 'depthMm' | 'size'> | null {
  const folded = mark.trim().toUpperCase()
  for (const element of elements) {
    if (element.elementKind !== 'column' || element.mark.trim().toUpperCase() !== folded) continue
    for (const segment of element.schedule?.segments ?? []) {
      const from = levelOrder(segment.fromLevel)
      const to = levelOrder(segment.toLevel)
      if (from === null || to === null) continue
      if (order < Math.min(from, to) || order > Math.max(from, to)) continue
      const round = segment.diameterMm ?? null
      return {
        widthMm: round ?? segment.widthMm,
        depthMm: round ?? segment.depthMm,
        size: segment.size,
      }
    }
  }
  return null
}

/** The reading of `clip` from `index` (its view's document; see the file comment). */
export function areaLevelReading(
  clip: AreaLevelClip,
  index: DocumentIndex | undefined,
  context: AreaReadingContext = {},
): AreaLevelReading {
  const empty: AreaLevelReading = {
    clip,
    walls: [],
    slabs: [],
    openings: [],
    steps: [],
    columns: [],
    read: { walls: false, regions: false, columns: false },
  }
  const transform = clip.transform
  if (!transform || !index || clip.regionMm.length < 3) return empty
  const toGrid = (p: Point2) => applySheetTransform(transform, p)
  const ratio = realPerPaper(transform)
  const pageId = clip.view.pageId
  const region = clip.regionMm
  const holds = (p: Point2) => inside(p, region)
  const out = { ...empty, read: { ...empty.read } }

  if (index.regionPages?.includes(pageId)) {
    out.read.regions = true
    const seen = new Set<string>()
    for (const callout of index.regions ?? []) {
      if (callout.pageId !== pageId || callout.role === 'ignore') continue
      const outline = callout.candidates[0]?.outline
      if (!outline || outline.length < 3 || !meets(outline, region)) continue
      const key = outline.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')
      if (seen.has(key)) continue
      seen.add(key)
      out.slabs.push({
        outline: outline.map(toGrid),
        thicknessMm: callout.thicknessMm,
        text: callout.text,
      } satisfies AreaSlab)
    }
    for (const opening of index.openings ?? [])
      if (opening.pageId === pageId && holds(centroidOf(opening.outline)))
        out.openings.push({
          outline: opening.outline.map(toGrid),
          text: opening.text ?? null,
        } satisfies AreaOpening)
    for (const step of index.steps ?? [])
      if (
        step.pageId === pageId &&
        holds({ x: (step.a.x + step.b.x) / 2, y: (step.a.y + step.b.y) / 2 })
      )
        out.steps.push({
          a: toGrid(step.a),
          b: toGrid(step.b),
          depthMm: step.depthMm,
        } satisfies AreaStep)
  }

  if (index.shapePages.includes(pageId)) {
    out.read.columns = true
    const marks = new Map<string, string>()
    for (const tag of index.tags) {
      const shapeId = tag.pageId === pageId ? index.tagLinks[tag.entryId]?.shapeId : null
      if (shapeId && !marks.has(shapeId)) marks.set(shapeId, tag.text)
    }
    for (const shape of index.shapes) {
      if (shape.pageId !== pageId) continue
      const centre = boxCenter(shape.boxMm)
      if (!holds(centre)) continue
      const width = shape.widthMm * ratio
      const length = shape.lengthMm * ratio
      if (width < A.columnMinMm || length > A.columnMaxMm || length > A.columnRatio * width)
        continue
      const mark = marks.get(shape.entryId) ?? null
      const scheduled =
        mark && context.elements && context.levelOrder
          ? scheduledSize(context.elements, mark, clip.level.order, context.levelOrder)
          : null
      out.columns.push({
        at: toGrid(centre),
        mark,
        widthMm: scheduled?.widthMm ?? Math.round(width),
        depthMm: scheduled?.depthMm ?? Math.round(length),
        size: scheduled?.size ?? null,
      } satisfies AreaColumn)
    }
  }

  const linework = context.linework
  if (linework && !linework.tooDense && linework.paths) {
    out.read.walls = true
    const xs = region.map((p) => p.x)
    const ys = region.map((p) => p.y)
    const geometry = pageGeometry({
      linework,
      group: 'fill',
      box: {
        minX: Math.min(...xs),
        minY: Math.min(...ys),
        maxX: Math.max(...xs),
        maxY: Math.max(...ys),
      },
      limit: Number.MAX_SAFE_INTEGER,
    })
    for (const group of geometry.fills)
      for (const shape of group.shapes) {
        const rectangle = shape.rectangle
        if (!rectangle) continue
        const thickness = rectangle.widthMm * ratio
        if (rectangle.lengthMm < A.wallRatio * rectangle.widthMm) continue
        if (thickness < A.wallMinMm || thickness > A.wallMaxMm) continue
        const centre = centroidOf(shape.points)
        if (!holds(centre)) continue
        const half = rectangle.lengthMm / 2
        const u = { x: Math.cos(rectangle.directionRad), y: Math.sin(rectangle.directionRad) }
        out.walls.push({
          a: toGrid({ x: centre.x - u.x * half, y: centre.y - u.y * half }),
          b: toGrid({ x: centre.x + u.x * half, y: centre.y + u.y * half }),
          thicknessMm: Math.round(thickness),
        } satisfies AreaWall)
      }
  }
  if (linework && !linework.tooDense) {
    const paired = readWallPairs(linework, ratio)
    for (const wall of paired.walls) {
      const a = wall.centerline[0]
      const b = wall.centerline[wall.centerline.length - 1]
      if (!holds({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) continue
      const ga = toGrid(a),
        gb = toGrid(b)
      const middle = { x: (ga.x + gb.x) / 2, y: (ga.y + gb.y) / 2 }
      // A filled body is already read above; retain a single physical wall.
      if (
        out.walls.some(
          (w) =>
            Math.hypot((w.a.x + w.b.x) / 2 - middle.x, (w.a.y + w.b.y) / 2 - middle.y) < 10 &&
            Math.abs(w.thicknessMm - wall.thicknessMm * ratio) < 10,
        )
      )
        continue
      out.walls.push({ a: ga, b: gb, thicknessMm: Math.round(wall.thicknessMm * ratio) })
    }
    if (!paired.truncated) out.read.walls = true
  }
  return out
}

/**
 * The polygon of a grid range ("C–E/4–6", "C-E / 4-6"): the four crossings of each family's first
 * and last line, grown by `marginMm` outward; null when a name is not on the grid or both ranges
 * are of one family.
 */
export function gridRangePolygon(grid: GridLines, text: string, marginMm = 0): Point2[] | null {
  const ranges = text.split('/').map((part) =>
    part
      .split(/[–—-]|\bTO\b/i)
      .map((name) => foldGridName(name))
      .filter(Boolean),
  )
  if (ranges.length !== 2 || ranges.some((range) => range.length < 1 || range.length > 2))
    return null
  const [first, second] = ranges.map((range) => (range.length === 1 ? [range[0], range[0]] : range))
  const a = gridLineOf(grid, first[0])
  const b = gridLineOf(grid, second[0])
  if (!a || !b || a.family === b.family) return null
  const corners = [
    gridPoint(grid, first[0], second[0]),
    gridPoint(grid, first[1], second[0]),
    gridPoint(grid, first[1], second[1]),
    gridPoint(grid, first[0], second[1]),
  ]
  if (corners.some((p) => !p)) return null
  const points = corners as Point2[]
  if (!marginMm) return points
  const centre = centroidOf(points)
  return points.map((p) => {
    // Outward along both families' directions: each corner moved away from the centre by the
    // margin on each axis of the grid (the families need not be square).
    const dx = p.x - centre.x
    const dy = p.y - centre.y
    const d = Math.hypot(dx, dy) || 1
    return { x: p.x + (dx / d) * marginMm * Math.SQRT2, y: p.y + (dy / d) * marginMm * Math.SQRT2 }
  })
}
