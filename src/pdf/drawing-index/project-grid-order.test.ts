/**
 * The project grid's building order: picking the next view from buckets gives what counting every
 * remaining view per view placed gave, ties and all. `scanningDerive` below is the code as it was
 * before that package, unchanged.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { compareGridNames } from '../drawing/grids'
import { applySheetTransform, fitSheetTransform } from '../project/sheet-links'
import {
  deriveProjectGrid,
  gridPoint,
  PROJECT_GRID,
  type ProjectGrid,
  type ProjectGridLine,
  type ProjectGridView,
} from './project-grid'

const oldFold = (name: string): string => name.trim().replace(/\s+/g, ' ').toUpperCase()

/** A crossing's key: its two folded names in label order. */
const pairKey = (a: string, b: string) => [a, b].sort(compareGridNames).join('|')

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

const normalOf = (angleDeg: number): Point2 => {
  const rad = (angleDeg * Math.PI) / 180
  return { x: -Math.sin(rad), y: Math.cos(rad) }
}

/** The names a view reads: its families' and its crossings', folded (and `resolve`d). */
const namesOf = (view: ProjectGridView, resolve: (name: string) => string = oldFold) =>
  new Set([
    ...view.families.flatMap((family) => family.names.map(resolve)),
    ...view.crossings.flatMap((crossing) => crossing.grids.map(resolve)),
  ])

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

/** As `deriveProjectGrid` was: every remaining view's shared crossings counted per view placed. */
function scanningDerive(views: readonly ProjectGridView[]): ProjectGrid | null {
  const agreed = agreedNames(views)
  const scaled = views.flatMap((view) => {
    const ratio = view.ratio
    if (!ratio) return []
    const seen = new Set<string>()
    const crossings = view.crossings.flatMap((crossing) => {
      const a = oldFold(crossing.grids[0])
      const b = oldFold(crossing.grids[1])
      const key = pairKey(a, b)
      if (a === b || !agreed.has(a) || !agreed.has(b) || seen.has(key)) return []
      seen.add(key)
      const point = { x: crossing.point.x * ratio, y: crossing.point.y * ratio }
      return [{ key, names: [a, b] as const, point }]
    })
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
  const add = (entry: (typeof scaled)[number], map: (p: Point2) => Point2, turnDeg: number) => {
    builtFrom.push(entry.view.key)
    for (const crossing of entry.crossings) {
      const at = map(crossing.point)
      const have = placed.get(crossing.key)
      if (have) {
        have.x += at.x
        have.y += at.y
        have.n += 1
      } else placed.set(crossing.key, { names: crossing.names, x: at.x, y: at.y, n: 1 })
    }
    for (const family of entry.view.families)
      for (const name of family.names.map(oldFold)) {
        if (!agreed.has(name)) continue
        const list = angles.get(name)
        const angle = halfTurn(family.angleDeg + turnDeg)
        if (list) list.push(angle)
        else angles.set(name, [angle])
      }
  }
  add(scaled[0], (p) => p, 0)
  const rest = scaled.slice(1)
  for (;;) {
    let best = -1
    let most = 1
    rest.forEach((entry, i) => {
      const shared = entry.crossings.filter((crossing) => placed.has(crossing.key)).length
      if (shared > most) {
        best = i
        most = shared
      }
    })
    if (best < 0) break
    const [entry] = rest.splice(best, 1)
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

/** A small seeded generator, so a failure repeats. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const letter = (i: number) => String.fromCharCode(65 + i)

/** Views of one building: parts of its grid, at their scales, turned, some misread or off scale. */
function generated(seed: number, count: number): ProjectGridView[] {
  const next = random(seed)
  const int = (below: number) => Math.floor(next() * below)
  const columns = 3 + int(10)
  const rows = 2 + int(8)
  const spacing = 6000 + int(3) * 1000
  const views: ProjectGridView[] = []
  for (let v = 0; v < count; v++) {
    // A second building now and then: names of its own, nothing shared with the first.
    const other = next() < 0.08
    const from = int(columns - 1)
    const to = Math.min(columns - 1, from + 1 + int(columns))
    const low = int(rows - 1)
    const high = Math.min(rows - 1, low + 1 + int(rows))
    const ratio = next() < 0.1 ? null : [48, 96, 96, 192][int(4)]
    const scale = (ratio ?? 96) * (next() < 0.08 ? 1.3 : 1)
    const turn = next() < 0.25 ? int(4) * 0.5 * Math.PI : 0
    const noise = next() < 0.1 ? 600 : 3
    const cos = Math.cos(turn)
    const sin = Math.sin(turn)
    const dx = next() * 400
    const dy = next() * 400
    const number = (i: number) => {
      const name = `${other ? 'X' : ''}${i + 1}`
      return next() < 0.05 ? ` ${name} ` : name
    }
    const named = (j: number) => {
      const name = `${other ? 'q' : letter(j)}${other ? j : ''}`
      return next() < 0.1 ? name.toLowerCase() : name
    }
    const crossings: ProjectGridView['crossings'][number][] = []
    for (let i = from; i <= to; i++)
      for (let j = low; j <= high; j++) {
        const x = (i * spacing + (next() - 0.5) * noise) / scale
        const y = (j * spacing + (next() - 0.5) * noise) / scale
        const point: Point2 = { x: x * cos - y * sin + dx, y: x * sin + y * cos + dy }
        const grids: [string, string] = next() < 0.5 ? [number(i), named(j)] : [named(j), number(i)]
        crossings.push({ grids, point })
        // Read twice, and a misread pair of one line with itself.
        if (next() < 0.03) crossings.push({ grids: [grids[1], grids[0]], point: { x: 0, y: 0 } })
        if (next() < 0.02) crossings.push({ grids: [grids[0], grids[0]], point })
      }
    views.push({
      key: `view-${v}`,
      crossings,
      families:
        next() < 0.2
          ? []
          : [
              {
                angleDeg: 90 + (turn * 180) / Math.PI,
                names: Array.from({ length: to - from + 1 }, (_, i) => number(from + i)),
              },
              {
                angleDeg: (turn * 180) / Math.PI,
                names: Array.from({ length: high - low + 1 }, (_, j) => named(low + j)),
              },
            ],
      ratio,
    })
  }
  return views
}

/** Views that all tie: the same crossings at the same scale, each a little off the others. */
const tied = (count: number): ProjectGridView[] =>
  Array.from({ length: count }, (_, v) => ({
    key: `tie-${v}`,
    crossings: ['1', '2', '3'].flatMap((a, i) =>
      ['A', 'B'].map((b, j) => ({
        grids: [a, b] as const,
        point: { x: i * 60 + v * 0.01, y: j * 60 - v * 0.01 },
      })),
    ),
    families: [],
    ratio: 96,
  }))

describe('the project grid built from buckets (LR-6a)', () => {
  it('gives what counting every remaining view gave', () => {
    let partial = 0
    for (let seed = 1; seed <= 120; seed++) {
      const views = generated(seed, 2 + (seed % 7) * 12)
      const was = scanningDerive(views)
      expect(deriveProjectGrid(views), `seed ${seed}`).toEqual(was)
      // Read again, with what the views' readings keep.
      expect(deriveProjectGrid(views), `seed ${seed}, again`).toEqual(was)
      if (was && was.builtFrom.length > 2 && was.builtFrom.length < views.length) partial++
    }
    // The fixtures reach what matters: views left out and views placed late.
    expect(partial).toBeGreaterThan(30)
  })

  it('keeps the order of views that tie', () => {
    const views = tied(40)
    const grid = deriveProjectGrid(views)
    expect(grid).toEqual(scanningDerive(views))
    expect(grid?.builtFrom).toEqual(views.map((view) => view.key))
  })

  it('reads a view named only through crossings placed late', () => {
    // A chain: each view shares two crossings with the one before, and the sort places it last.
    const views: ProjectGridView[] = Array.from({ length: 30 }, (_, v) => ({
      key: `chain-${v}`,
      crossings: ['A', 'B'].flatMap((b, j) =>
        [v, v + 1].map((i) => ({
          grids: [String(i + 1), b] as const,
          point: { x: (i * 6000) / 96, y: (j * 6000) / 96 },
        })),
      ),
      families: [],
      ratio: 96,
    }))
    const grid = deriveProjectGrid(views)
    expect(grid).toEqual(scanningDerive(views))
    expect(grid?.builtFrom).toHaveLength(30)
  })

  it('leaves out nothing but what it left out, with no views and one view', () => {
    expect(deriveProjectGrid([])).toEqual(scanningDerive([]))
    const one = generated(5, 1)
    expect(deriveProjectGrid(one)).toEqual(scanningDerive(one))
  })
})
