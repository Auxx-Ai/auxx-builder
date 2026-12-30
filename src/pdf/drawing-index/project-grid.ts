/**
 * The project grid: the gridlines most plan views of the set agree on, as one grid in real mm,
 * which every plan view is fitted to once (`./view-fits.ts`), so the overall and partial plans, the
 * disciplines and the levels all meet in one space. Pure.
 *
 * - **Names:** a gridline named on at least two plan views (every name with one view), folded to
 *   upper case.
 * - **Built** from the view with the most crossings of those names (its page axes at its scale are
 *   the grid's axes: the grid has no turn of its own), then view by view, the one sharing the most
 *   crossings with what is placed first: each fitted on those crossings (`fitSheetTransform`, its
 *   real mm onto the grid's) and its crossings added, averaged where placed already. A view whose
 *   fit misses by more than `PROJECT_GRID.maxResidualMm`, or lands at a scale off its own by more
 *   than `scaleTolerance` (a wrong scale label, another drawing), adds nothing. Views without a
 *   scale take no part in the building (they are still fitted).
 * - **Families** by direction (within `familyToleranceDeg`), as `readGrids` reads wings at an angle
 *   as families of their own; lines in label order, each placed across its family at the mean of
 *   its crossings with lines of other families (parallel lines do not cross: a crossing of two lines
 *   of one family is a misread, a diagonal labelled "1" crossing 8, and lies on the other line, so
 *   it would move this one by the families' distance over its count of crossings); spacings between
 *   neighbours; the origin at the crossing of the first line of each of the first two families, as
 *   `readGrids` measures from.
 * - **Saved** (LG3): the project's grid (`ProjectDocument.grid`, `project-levels.ts`; saved with
 *   the first saved fit, `withSavedFit`) replaces the derived one, so the saved fits measured in it
 *   keep their meaning; names the views read that it lacks are listed (`unlisted`) for review.
 * - **Aliases**: a saved line's other names ("3A" for 3.5), set in Project › Levels and grids. A
 *   view naming an alias reads as naming the line (`resolveGridName`, `gridLineOf`), so its
 *   crossings fit and its names are not unlisted.
 *
 * `compareGrids` (`../drawing/compare-grids.ts`) compares whole readings page by page; the index
 * keeps each view's names, families and crossings (`IndexedViewGrids`), which this reads instead.
 */
import type { Point2 } from '../../geometry/vec2'
import type {
  ProjectGrid as SavedProjectGrid,
  ProjectValueStatus,
} from '../../persistence/project-levels'
import { normalOfRadians } from '../drawing/frame'
import { compareGridNames } from '../drawing/grids'
import { applySheetTransform, fitSheetTransform } from '../project/sheet-links'

/** Tolerances of the project grid. */
export const PROJECT_GRID = Object.freeze({
  /** A view placed with a residual above this (real mm) adds nothing to the grid. */
  maxResidualMm: 150,
  /** A view placed at a scale off its own by more than this share adds nothing. */
  scaleTolerance: 0.05,
  /** Gridlines within this many degrees are one family. */
  familyToleranceDeg: 3,
})

/** A plan view's grids as the project grid reads them (`IndexedViewGrids`), page mm. */
export interface ProjectGridView {
  /** Any key the caller reports with (`documentId|viewId`). */
  key: string
  crossings: readonly { grids: readonly [string, string]; point: Point2 }[]
  families: readonly { angleDeg: number; names: readonly string[] }[]
  /** Real mm per paper mm, or null (no scale read). */
  ratio: number | null
}

/** A gridline of the project grid with its family. */
export interface ProjectGridLine {
  name: string
  /** Its other names, folded (a saved grid's); absent when none. */
  aliases?: readonly string[]
  /** Along the family's normal (−sin, cos of its angle) from the origin, real mm. */
  offsetMm: number
}

/** Parallel gridlines of the project grid in label order, with their direction and spacings. */
export interface ProjectGridFamily {
  /** Degrees in [0, 180). */
  angleDeg: number
  lines: ProjectGridLine[]
  /** Between neighbours in label order, real mm. */
  spacings: { from: string; to: string; spacingMm: number }[]
}

/** Gridlines in families, as `gridPoint` reads them (a project grid, or one being built). */
export interface GridLines {
  families: readonly { angleDeg: number; lines: readonly ProjectGridLine[] }[]
}

/** The project grid (see the file comment), real mm from its origin. */
export interface ProjectGrid {
  families: ProjectGridFamily[]
  /** The two gridlines whose crossing is (0, 0), or null (one family only). */
  origin: [string, string] | null
  /** Every gridline's name, family by family. */
  names: string[]
  /** Derived from the views, or the project's saved one (`saved`). */
  source: 'derived' | 'saved'
  saved: SavedProjectGrid | null
  /** The views the derived grid was built from (their keys), in order; empty for a saved grid. */
  builtFrom: string[]
  /** Names the views agree on that a saved grid lacks; empty for a derived grid. */
  unlisted: string[]
}

/** Texts remembered per question below: a project writes few, and the limit only forgets them. */
const TEXTS_KEPT = 20_000

const foldedNames = new Map<string, string>()
/** A gridline's name as the project grid compares it: trimmed, upper case. */
export const foldGridName = (name: string): string => {
  let folded = foldedNames.get(name)
  if (folded === undefined) {
    folded = name.trim().replace(/\s+/g, ' ').toUpperCase()
    if (foldedNames.size >= TEXTS_KEPT) foldedNames.clear()
    foldedNames.set(name, folded)
  }
  return folded
}

const pairKeys = new Map<string, string>()
/** A crossing's key: its two folded names in label order. */
const pairKey = (a: string, b: string) => {
  const id = `${a}\u0000${b}`
  let key = pairKeys.get(id)
  if (key === undefined) {
    key = [a, b].sort(compareGridNames).join('|')
    if (pairKeys.size >= TEXTS_KEPT) pairKeys.clear()
    pairKeys.set(id, key)
  }
  return key
}

/** A view's crossings of two lines, folded, the first of each pair: page mm. */
interface ReadCrossing {
  key: string
  names: readonly [string, string]
  point: Point2
}
/** What a view's readings read as, kept with them: an unchanged sheet is not read again. */
const readCrossings = new WeakMap<ProjectGridView['crossings'], ReadCrossing[]>()
const readNames = new WeakMap<
  ProjectGridView['crossings'],
  { families: ProjectGridView['families']; names: Set<string> }
>()

function crossingsOfView(view: ProjectGridView): ReadCrossing[] {
  let read = readCrossings.get(view.crossings)
  if (!read) {
    const seen = new Set<string>()
    read = []
    for (const crossing of view.crossings) {
      const a = foldGridName(crossing.grids[0])
      const b = foldGridName(crossing.grids[1])
      const key = pairKey(a, b)
      if (a === b || seen.has(key)) continue
      seen.add(key)
      read.push({ key, names: [a, b], point: crossing.point })
    }
    readCrossings.set(view.crossings, read)
  }
  return read
}

/** An angle in degrees into [0, 180). */
const halfTurn = (deg: number) => {
  const turned = ((deg % 180) + 180) % 180
  return turned >= 180 - 1e-9 ? 0 : turned
}
/** The difference of two directions, degrees in (−90, 90]. */
const directionDiff = (a: number, b: number) => {
  const d = halfTurn(a - b)
  return d > 90 ? d - 180 : d
}
/** The mean of directions (degrees, modulo 180), unwrapped about the first. */
const meanDirection = (values: readonly number[]) =>
  halfTurn(
    values[0] + values.reduce((sum, v) => sum + directionDiff(v, values[0]), 0) / values.length,
  )

/** The unit normal of a line at `angleDeg` degrees, turned a quarter counterclockwise from its direction. */
export const normalOf = (angleDeg: number): Point2 => {
  return normalOfRadians((angleDeg * Math.PI) / 180)
}

/** The names a view reads: its families' and its crossings', folded (and `resolve`d). */
export function namesOf(
  view: ProjectGridView,
  resolve: (name: string) => string = foldGridName,
): Set<string> {
  // Kept with the view's readings; `resolve` of a grid without aliases is `foldGridName`.
  const held = resolve === foldGridName ? readNames.get(view.crossings) : undefined
  if (held?.families === view.families) return held.names
  const names = new Set([
    ...view.families.flatMap((family) => family.names.map(resolve)),
    ...view.crossings.flatMap((crossing) => crossing.grids.map(resolve)),
  ])
  if (resolve === foldGridName) readNames.set(view.crossings, { families: view.families, names })
  return names
}

/** The names at least two of `views` read (every name of a lone view). */
function agreedNames(
  views: readonly ProjectGridView[],
  resolve?: (name: string) => string,
): Set<string> {
  const counts = new Map<string, number>()
  for (const view of views)
    for (const name of namesOf(view, resolve)) counts.set(name, (counts.get(name) ?? 0) + 1)
  const need = Math.min(2, views.length)
  return new Set([...counts].filter(([, count]) => count >= need).map(([name]) => name))
}

/** The direction of the line through `points` (their principal axis), degrees in [0, 180). */
function directionOf(points: readonly Point2[]): number {
  const n = points.length
  const mx = points.reduce((sum, p) => sum + p.x, 0) / n
  const my = points.reduce((sum, p) => sum + p.y, 0) / n
  let xx = 0
  let xy = 0
  let yy = 0
  for (const p of points) {
    xx += (p.x - mx) ** 2
    xy += (p.x - mx) * (p.y - my)
    yy += (p.y - my) ** 2
  }
  return halfTurn((Math.atan2(2 * xy, xx - yy) * 90) / Math.PI)
}

/** The grid of `families` with its spacings, names and origin, from offsets about any point. */
function gridOf(
  families: readonly { angleDeg: number; lines: ProjectGridLine[] }[],
  origin: [string, string] | null,
  rest: Pick<ProjectGrid, 'source' | 'saved' | 'builtFrom' | 'unlisted'>,
): ProjectGrid {
  const ordered = families
    .map((family) => ({
      angleDeg: family.angleDeg,
      lines: [...family.lines].sort((a, b) => compareGridNames(a.name, b.name)),
    }))
    .filter((family) => family.lines.length)
    .sort((a, b) => compareGridNames(a.lines[0].name, b.lines[0].name))
  // The origin: the names given, else the first line of each of the first two families.
  const names =
    origin ?? (ordered.length > 1 ? [ordered[0].lines[0].name, ordered[1].lines[0].name] : null)
  const at = names ? gridPoint({ families: ordered }, names[0], names[1]) : null
  const shifted = ordered.map((family) => {
    const normal = normalOf(family.angleDeg)
    const shift = at ? at.x * normal.x + at.y * normal.y : 0
    const lines = family.lines.map((line) => ({
      name: line.name,
      ...(line.aliases?.length ? { aliases: line.aliases } : {}),
      offsetMm: line.offsetMm - shift,
    }))
    return {
      angleDeg: family.angleDeg,
      lines,
      spacings: lines.slice(1).map((line, i) => ({
        from: lines[i].name,
        to: line.name,
        spacingMm: Math.abs(line.offsetMm - lines[i].offsetMm),
      })),
    }
  })
  return {
    families: shifted,
    origin: at && names ? [names[0], names[1]] : null,
    names: shifted.flatMap((family) => family.lines.map((line) => line.name)),
    ...rest,
  }
}

/**
 * Which view goes next while the grid is built: of those not taken, the one sharing the most
 * crossings with what is placed (two at least), the first in their order on a tie. Each view keeps
 * its count, raised as a crossing it names is placed; a view is in one heap of positions per count
 * it has had (stale entries dropped when reached), so a project's views cost about their crossings.
 */
class NextViewPicker {
  private readonly viewsAt = new Map<string, number[]>()
  private readonly shared: Int32Array
  private readonly taken: Uint8Array
  /** Per count, the positions that reached it, a min-heap. */
  private readonly heaps: number[][] = []
  private most = 0

  constructor(entries: readonly { crossings: readonly { key: string }[] }[]) {
    this.shared = new Int32Array(entries.length)
    this.taken = new Uint8Array(entries.length)
    entries.forEach((entry, at) => {
      for (const { key } of entry.crossings) {
        const list = this.viewsAt.get(key)
        if (list) list.push(at)
        else this.viewsAt.set(key, [at])
      }
    })
  }

  take(at: number) {
    this.taken[at] = 1
  }

  /** A crossing named for the first time: the views naming it share one more. */
  placed(key: string) {
    for (const at of this.viewsAt.get(key) ?? []) {
      if (this.taken[at]) continue
      const count = ++this.shared[at]
      if (count < 2) continue
      if (count > this.most) this.most = count
      heapPush((this.heaps[count] ??= []), at)
    }
    this.viewsAt.delete(key)
  }

  /** The next view's position, taken; -1 when none shares two crossings. */
  next(): number {
    for (; this.most >= 2; this.most--) {
      const heap = this.heaps[this.most]
      while (heap?.length) {
        const at = heapPop(heap)
        if (this.taken[at] || this.shared[at] !== this.most) continue
        this.taken[at] = 1
        return at
      }
    }
    return -1
  }
}

function heapPush(heap: number[], value: number) {
  let at = heap.length
  heap.push(value)
  while (at > 0) {
    const parent = (at - 1) >> 1
    if (heap[parent] <= value) break
    heap[at] = heap[parent]
    at = parent
  }
  heap[at] = value
}

function heapPop(heap: number[]): number {
  const top = heap[0]
  const last = heap.pop() as number
  const size = heap.length
  if (size) {
    let at = 0
    for (;;) {
      let child = 2 * at + 1
      if (child >= size) break
      if (child + 1 < size && heap[child + 1] < heap[child]) child++
      if (heap[child] >= last) break
      heap[at] = heap[child]
      at = child
    }
    heap[at] = last
  }
  return top
}

/** The project grid the plan views of `views` agree on (see the file comment), or null. */
export function deriveProjectGrid(views: readonly ProjectGridView[]): ProjectGrid | null {
  const agreed = agreedNames(views)
  const scaled = views.flatMap((view) => {
    const ratio = view.ratio
    if (!ratio) return []
    const crossings: { key: string; names: readonly [string, string]; point: Point2 }[] = []
    // A pair names the same two lines whichever crossing of it comes first.
    for (const { key, names, point } of crossingsOfView(view))
      if (agreed.has(names[0]) && agreed.has(names[1]))
        crossings.push({ key, names, point: { x: point.x * ratio, y: point.y * ratio } })
    return crossings.length ? [{ view, crossings }] : []
  })
  if (!scaled.length) return null
  scaled.sort(
    (a, b) => b.crossings.length - a.crossings.length || (b.view.ratio ?? 0) - (a.view.ratio ?? 0),
  )
  const placed = new Map<
    string,
    { names: readonly [string, string]; x: number; y: number; n: number }
  >()
  const angles = new Map<string, number[]>()
  const builtFrom: string[] = []
  const picker = new NextViewPicker(scaled)
  picker.take(0)
  const add = (entry: (typeof scaled)[number], map: (p: Point2) => Point2, turnDeg: number) => {
    builtFrom.push(entry.view.key)
    for (const crossing of entry.crossings) {
      const at = map(crossing.point)
      const have = placed.get(crossing.key)
      if (have) {
        have.x += at.x
        have.y += at.y
        have.n += 1
      } else {
        placed.set(crossing.key, { names: crossing.names, x: at.x, y: at.y, n: 1 })
        picker.placed(crossing.key)
      }
    }
    for (const family of entry.view.families)
      for (const name of family.names.map(foldGridName)) {
        if (!agreed.has(name)) continue
        const list = angles.get(name)
        const angle = halfTurn(family.angleDeg + turnDeg)
        if (list) list.push(angle)
        else angles.set(name, [angle])
      }
  }
  add(scaled[0], (p) => p, 0)
  for (;;) {
    const best = picker.next()
    if (best < 0) break
    const entry = scaled[best]
    const pairs = entry.crossings.flatMap((crossing) => {
      const have = placed.get(crossing.key)
      return have
        ? [{ sheet: crossing.point, design: { x: have.x / have.n, y: have.y / have.n } }]
        : []
    })
    const fit = fitSheetTransform(pairs)
    if (
      !fit ||
      fit.residualMm > PROJECT_GRID.maxResidualMm ||
      Math.abs(fit.scale - 1) > PROJECT_GRID.scaleTolerance
    )
      continue
    add(entry, (p) => applySheetTransform(fit.transform, p), fit.rotationDeg)
  }
  // Each gridline's crossings, then its direction: as its views read it, else its crossings'.
  const pointsOf = new Map<string, Point2[]>()
  /** Each gridline's crossings with the line it crosses there. */
  const crossingsOf = new Map<string, { point: Point2; other: string }[]>()
  for (const crossing of placed.values())
    for (const [index, name] of crossing.names.entries()) {
      const point = { x: crossing.x / crossing.n, y: crossing.y / crossing.n }
      const list = pointsOf.get(name)
      if (list) list.push(point)
      else pointsOf.set(name, [point])
      const other = crossing.names[1 - index]
      const withOther = crossingsOf.get(name)
      if (withOther) withOther.push({ point, other })
      else crossingsOf.set(name, [{ point, other }])
    }
  const directed = [...pointsOf].flatMap(([name, points]) => {
    const read = angles.get(name)
    if (read?.length) return [{ name, angleDeg: meanDirection(read), points }]
    return points.length > 1 ? [{ name, angleDeg: directionOf(points), points }] : []
  })
  const families: { angles: number[]; members: typeof directed }[] = []
  for (const line of directed.sort((a, b) => a.angleDeg - b.angleDeg)) {
    const family = families.find(
      (each) =>
        Math.abs(directionDiff(line.angleDeg, meanDirection(each.angles))) <=
        PROJECT_GRID.familyToleranceDeg,
    )
    if (family) {
      family.angles.push(line.angleDeg)
      family.members.push(line)
    } else families.push({ angles: [line.angleDeg], members: [line] })
  }
  const familyOf = new Map<string, number>()
  families.forEach((family, index) => {
    for (const line of family.members) familyOf.set(line.name, index)
  })
  // A line's crossings with lines of other families (see the file comment); all of them when it
  // has none such.
  const acrossOf = (line: (typeof directed)[number]) => {
    const across = (crossingsOf.get(line.name) ?? [])
      .filter(({ other }) => familyOf.get(other) !== familyOf.get(line.name))
      .map(({ point }) => point)
    return across.length ? across : line.points
  }
  return gridOf(
    families.map((family) => {
      const angleDeg = meanDirection(family.angles)
      const normal = normalOf(angleDeg)
      return {
        angleDeg,
        lines: family.members.map((line) => {
          const points = acrossOf(line)
          return {
            name: line.name,
            offsetMm:
              points.reduce((sum, p) => sum + p.x * normal.x + p.y * normal.y, 0) / points.length,
          }
        }),
      }
    }),
    null,
    { source: 'derived', saved: null, builtFrom, unlisted: [] },
  )
}

/** The project's saved grid read as a project grid; `agreed`: the names the views read (`unlisted`). */
export function gridFromSaved(saved: SavedProjectGrid, agreed: Iterable<string> = []): ProjectGrid {
  const grid = gridOf(
    saved.families.map((family) => ({
      angleDeg: family.angleDeg,
      lines: family.lines.map((line) => ({
        name: foldGridName(line.name),
        ...(line.aliases?.length ? { aliases: line.aliases.map(foldGridName) } : {}),
        offsetMm: line.offsetMm,
      })),
    })),
    saved.origin ? [foldGridName(saved.origin[0]), foldGridName(saved.origin[1])] : null,
    { source: 'saved', saved, builtFrom: [], unlisted: [] },
  )
  const names = new Set(grid.names)
  grid.unlisted = [...new Set(agreed)].filter((name) => !names.has(name)).sort(compareGridNames)
  return grid
}

/** The project grid in force: the project's saved one (`saved`), else the one `views` agree on. */
export function projectGridOf(
  views: readonly ProjectGridView[],
  saved?: SavedProjectGrid | null,
): ProjectGrid | null {
  if (!saved) return deriveProjectGrid(views)
  const resolve = gridNameResolver(saved)
  return gridFromSaved(saved, agreedNames(views, resolve))
}

/**
 * A name as the saved grid names it: folded, an alias read as its line's name ("3A" → "3.5"); a
 * name the grid lacks folded only.
 */
export function gridNameResolver(
  grid:
    | { families: readonly { lines: readonly { name: string; aliases?: readonly string[] }[] }[] }
    | null
    | undefined,
): (name: string) => string {
  const byAlias = new Map<string, string>()
  for (const family of grid?.families ?? [])
    for (const line of family.lines)
      for (const alias of line.aliases ?? [])
        byAlias.set(foldGridName(alias), foldGridName(line.name))
  if (!byAlias.size) return foldGridName
  return (name) => {
    const folded = foldGridName(name)
    return byAlias.get(folded) ?? folded
  }
}

/** A name as `grid` names it: an alias read as its line's name (`gridNameResolver`). */
export const resolveGridName = (grid: GridLines | null | undefined, name: string): string =>
  gridNameResolver(grid)(name)

/** The grid as the project saves it (offsets rounded to 0.1 mm, angles to 0.001°), `status`. */
export const savedGridOf = (grid: ProjectGrid, status: ProjectValueStatus): SavedProjectGrid => ({
  families: grid.families.map((family) => ({
    angleDeg: Number(family.angleDeg.toFixed(3)) % 180,
    lines: family.lines.map((line) => ({
      name: line.name,
      ...(line.aliases?.length ? { aliases: [...line.aliases] } : {}),
      offsetMm: Number(line.offsetMm.toFixed(1)) || 0,
    })),
  })),
  ...(grid.origin ? { origin: [grid.origin[0], grid.origin[1]] as [string, string] } : {}),
  status,
})

/** The family and line of a gridline of the grid, or null. */
export function gridLineOf<G extends GridLines>(
  grid: G,
  name: string,
): { family: G['families'][number]; line: ProjectGridLine } | null {
  const folded = foldGridName(name)
  for (const family of grid.families) {
    const line =
      family.lines.find((each) => each.name === folded) ??
      family.lines.find((each) => each.aliases?.some((alias) => foldGridName(alias) === folded))
    if (line) return { family, line }
  }
  return null
}

/** Where gridlines `a` and `b` of the grid cross, real mm; null: unknown names or parallel. */
export function gridPoint(grid: GridLines, a: string, b: string): Point2 | null {
  const first = gridLineOf(grid, a)
  const second = gridLineOf(grid, b)
  if (!first || !second || first.family === second.family) return null
  const n1 = normalOf(first.family.angleDeg)
  const n2 = normalOf(second.family.angleDeg)
  const det = n1.x * n2.y - n1.y * n2.x
  if (Math.abs(det) < 1e-9) return null
  const o1 = first.line.offsetMm
  const o2 = second.line.offsetMm
  return { x: (o1 * n2.y - n1.y * o2) / det, y: (n1.x * o2 - o1 * n2.x) / det }
}

/** "D/5" (or "5/D"): the two names of a grid spot, or null. */
export function parseGridSpot(text: string): [string, string] | null {
  const parts = text
    .split(/[/×,]|\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
  return parts.length === 2 ? [foldGridName(parts[0]), foldGridName(parts[1])] : null
}
