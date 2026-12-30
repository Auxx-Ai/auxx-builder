/**
 * Fold lines of a varying area: whether an area needs a fold, what a fold may be, the fold prompt's
 * model (Fold A and Fold B, each with its volume) and what becomes of folds when the outline
 * changes. Pure.
 *
 * A fold runs between two points of the outline: the engine keeps a line only between points it has
 * (`SlabShapeInput.lines`), and an interior point would need a value nothing saves. A fold's end drawn
 * on an edge adds a point there (`fold-tool.ts`).
 */
import { closedMeshVolumeMm3, slabMesh } from '../../geometry/slab-surface'
import { type Point2, turn } from '../../geometry/vec2'
import type {
  PdfFoldLine,
  PdfMeasureAreaGeometry,
  PdfMeasureVertex,
  PdfVaryingValue,
} from '../model/measurement'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { varyingNeedsFold, varyingNumber, varyingSurfaceInputs } from './varying-surface-input'

export const FOLD_TEXTS = Object.freeze({
  ends: 'A fold runs between two points of the outline.',
  inside: 'A fold stays inside the area.',
  crosses: 'Folds cannot cross.',
  same: 'That fold is already there.',
  arc: 'A fold ends at a point or on a straight edge.',
  pick: 'Click a point or a straight edge of the outline.',
  needed: 'The points are not on one plane: choose where it folds.',
  noArea: 'Only an area with a varying field folds.',
})

/** How close two page points are to be one (page mm). */
const SAME_POINT_MM = 1e-3

const same = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= SAME_POINT_MM

type Loops = readonly (readonly PdfMeasureVertex[])[]

/** Whether two segments cross away from their ends. */
function properlyCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const ab = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const cd = Math.hypot(d.x - c.x, d.y - c.y) || 1
  const c1 = turn(a, b, c) / ab
  const c2 = turn(a, b, d) / ab
  const c3 = turn(c, d, a) / cd
  const c4 = turn(c, d, b) / cd
  const off = SAME_POINT_MM
  return (
    ((c1 > off && c2 < -off) || (c1 < -off && c2 > off)) &&
    ((c3 > off && c4 < -off) || (c3 < -off && c4 > off))
  )
}

/** Why `fold` cannot be one of the area's folds beside `others`, or null when it can. */
export function foldProblem(
  loops: Loops,
  fold: PdfFoldLine,
  others: readonly PdfFoldLine[] = [],
): string | null {
  const { a, b } = fold
  if (same(a, b)) return FOLD_TEXTS.ends
  const points = loops.flat()
  if (!points.some((point) => same(point, a)) || !points.some((point) => same(point, b)))
    return FOLD_TEXTS.ends
  const rings = loops.map((loop) => flattenVertices(loop, true))
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++)
      if (properlyCross(a, b, ring[i], ring[(i + 1) % ring.length])) return FOLD_TEXTS.inside
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const places = rings.map((ring) => pointInPolygon(middle, ring))
  if (places.includes('boundary')) return FOLD_TEXTS.inside
  // Loops nest (A5): a place is filled when an odd number of loops hold it.
  if (places.filter((place) => place === 'inside').length % 2 === 0) return FOLD_TEXTS.inside
  for (const other of others) {
    if ((same(other.a, a) && same(other.b, b)) || (same(other.a, b) && same(other.b, a)))
      return FOLD_TEXTS.same
    if (properlyCross(a, b, other.a, other.b)) return FOLD_TEXTS.crosses
  }
  return null
}

/**
 * The first varying field whose values leave a part off one plane with no fold in it (VF4): the app
 * asks, and the object stays flagged and its field blank until answered. Null: nothing to ask.
 */
export function foldNeededField(
  geometry: Pick<PdfMeasureAreaGeometry, 'loops' | 'folds' | 'varyingFieldIds'>,
): string | null {
  return (geometry.varyingFieldIds ?? []).find((id) => varyingNeedsFold(geometry, id)) ?? null
}

/** One answer the prompt offers. */
export interface PdfFoldChoice {
  label: 'Fold A' | 'Fold B'
  fold: PdfFoldLine
  /** The field's values at the fold's two ends (real mm). */
  fromMm: number
  toMm: number
  /** The volume this fold gives, real mm³; null with no scale. */
  volumeMm3: number | null
}

/** The fold prompt of an area that needs one. */
export interface PdfFoldPrompt {
  fieldId: string
  /** The points of its loops. */
  pointCount: number
  /** Each diagonal of four points that lies inside; none past four points: Draw fold only. */
  choices: PdfFoldChoice[]
}

/**
 * The prompt for an area (VF4), or null when it needs no fold. `ratio`: real mm per page mm, null with
 * no scale (no volumes). Four points give their two diagonals, Fold A from the first point; more than
 * four, or arcs or holes, give Draw fold only.
 */
export function foldPromptOf(
  geometry: Pick<PdfMeasureAreaGeometry, 'loops' | 'folds' | 'varyingFieldIds'>,
  ratio: number | null,
): PdfFoldPrompt | null {
  const fieldId = foldNeededField(geometry)
  if (!fieldId) return null
  const { loops } = geometry
  const pointCount = loops.reduce((sum, loop) => sum + loop.length, 0)
  const [loop] = loops
  const four = loops.length === 1 && loop.length === 4 && !loop.some((vertex) => vertex.bulge)
  const choices: PdfFoldChoice[] = []
  if (four)
    for (const [label, from, to] of [
      ['Fold A', 0, 2],
      ['Fold B', 1, 3],
    ] as const) {
      const fold: PdfFoldLine = {
        a: { x: loop[from].x, y: loop[from].y },
        b: { x: loop[to].x, y: loop[to].y },
      }
      if (foldProblem(loops, fold)) continue
      const inputs = ratio ? varyingSurfaceInputs({ loops, folds: [fold] }, fieldId, ratio) : null
      choices.push({
        label,
        fold,
        fromMm: varyingNumber(loop[from].varying?.[fieldId]) ?? 0,
        toMm: varyingNumber(loop[to].varying?.[fieldId]) ?? 0,
        volumeMm3: inputs
          ? inputs.reduce((sum, input) => sum + closedMeshVolumeMm3(slabMesh(input)), 0)
          : null,
      })
    }
  return { fieldId, pointCount, choices }
}

/**
 * Folds after the outline changed from `before` to `after` by a grip, a node or a Move inside the
 * loops: with the same points in the same order an end follows its point; otherwise an end stays only
 * where a point still is. A fold whose point went, or that no longer fits, is dropped.
 */
export function foldsAfterOutlineEdit(
  before: Loops,
  after: Loops,
  folds: readonly PdfFoldLine[],
): PdfFoldLine[] {
  const aligned =
    before.length === after.length &&
    before.every((loop, index) => loop.length === after[index].length)
  const endAfter = (end: Point2): Point2 | null => {
    if (aligned)
      for (let l = 0; l < before.length; l++)
        for (let i = 0; i < before[l].length; i++)
          if (same(before[l][i], end)) return { x: after[l][i].x, y: after[l][i].y }
    const kept = after.flat().find((point) => same(point, end))
    return kept ? { x: kept.x, y: kept.y } : null
  }
  const kept: PdfFoldLine[] = []
  for (const fold of folds) {
    const a = endAfter(fold.a)
    const b = endAfter(fold.b)
    if (!a || !b) continue
    const moved = { a, b }
    if (!foldProblem(after, moved, kept)) kept.push(moved)
  }
  return kept
}

/**
 * The varying values of a point in `loops` at a place (`point` on one of its points, or along a
 * straight edge, read linearly there, so a point added on an edge leaves the surface as it was).
 * Undefined: none.
 */
export function varyingAtPlace(
  loops: Loops,
  point: Point2,
): Record<string, PdfVaryingValue> | undefined {
  const on = loops.flat().find((vertex) => same(vertex, point))
  if (on) return on.varying ? structuredClone(on.varying) : undefined
  for (const loop of loops)
    for (let i = 0; i < loop.length; i++) {
      const start = loop[i]
      const end = loop[(i + 1) % loop.length]
      if (start.bulge || !start.varying || !end.varying) continue
      const run = Math.hypot(end.x - start.x, end.y - start.y)
      if (run <= SAME_POINT_MM) continue
      const along =
        ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) /
        run ** 2
      if (along <= 0 || along >= 1) continue
      const off = Math.abs(turn(start, end, point)) / run
      if (off > SAME_POINT_MM) continue
      const values: Record<string, PdfVaryingValue> = {}
      for (const [fieldId, value] of Object.entries(start.varying)) {
        const from = varyingNumber(value)
        const to = varyingNumber(end.varying[fieldId])
        if (from !== undefined && to !== undefined) values[fieldId] = from + (to - from) * along
      }
      return Object.keys(values).length ? values : undefined
    }
  return undefined
}
