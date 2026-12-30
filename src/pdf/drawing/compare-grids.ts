/**
 * Grids compared across sheets (improvement plan IM-6, IL-42 `compare_grids`): the gridlines read
 * on each page (`readGrids`), aligned on the names they share, with the spacings that differ
 * beyond a tolerance and the names some pages lack. The cross-discipline counterpart of the PDF
 * app's Compare: the grid 3.5 of an architectural plan against the structural one.
 */
import type { Point2 } from '../../geometry/vec2'
import { normalOfRadians } from './frame'
import { compareGridNames, gridCrossing, type GridsResult } from './grids'

/** One page's grids, with the scale they were read at. */
export interface PageGrids {
  /** The page's id (or any key the caller reports with). */
  page: string
  grids: GridsResult
  /** Real mm per paper mm; null: the page takes no part in the spacing check. */
  ratio: number | null
}

export interface GridSpacingComparison {
  from: string
  to: string
  /** The spacing on each page holding both lines, real mm. */
  values: { page: string; spacingMm: number }[]
  /** Largest minus smallest, mm. */
  differenceMm: number
  differs: boolean
}

export interface GridComparison {
  /** Names read on at least two pages. */
  shared: string[]
  /** Names some pages lack, with the pages that have them. */
  partial: { name: string; pages: string[] }[]
  /** Neighbour spacings of the shared names, page by page. */
  spacings: GridSpacingComparison[]
  /** Pages left out of the spacings: no scale. */
  unscaled: string[]
  /** Pages where a name is read more than once; the first reading was used. */
  ambiguous: { page: string; names: string[] }[]
}

/** One gridline's place across its family on a page, real mm. */
interface Placed {
  family: number
  across: number
}

/** The grids compared (see the module comment); `toleranceMm` defaults to 25 mm (1"). */
export function compareGrids(pages: readonly PageGrids[], toleranceMm = 25): GridComparison {
  const placed = new Map<string, Map<string, Placed>>()
  const unscaled: string[] = []
  const ambiguous: GridComparison['ambiguous'] = []
  const pagesOf = new Map<string, string[]>()
  for (const { page, grids, ratio } of pages) {
    const names = new Map<string, Placed>()
    if (grids.duplicates.length) ambiguous.push({ page, names: [...grids.duplicates] })
    grids.families.forEach((family, f) => {
      const normal = normalOfRadians(family.angleRad)
      const members = family.names.flatMap((name) => {
        const grid = grids.grids.find((g) => g.name === name)
        return grid ? [{ name, across: grid.end.x * normal.x + grid.end.y * normal.y }] : []
      })
      if (members.length === 0) return
      const sign = members.length > 1 && members.at(-1)!.across < members[0].across ? -1 : 1
      for (const m of members) {
        if (names.has(m.name)) continue
        names.set(m.name, {
          family: f,
          across: (m.across - members[0].across) * sign * (ratio ?? 0),
        })
      }
    })
    for (const name of names.keys()) pagesOf.set(name, [...(pagesOf.get(name) ?? []), page])
    if (ratio) placed.set(page, names)
    else unscaled.push(page)
  }
  const all = [...pagesOf.keys()].sort(compareGridNames)
  const shared = all.filter((name) => pagesOf.get(name)!.length > 1)
  const partial = all
    .filter((name) => pagesOf.get(name)!.length < pages.length)
    .map((name) => ({ name, pages: pagesOf.get(name)! }))
  // Neighbours: shared names in label order within a family, as the first page holding both says.
  const spacings: GridSpacingComparison[] = []
  for (let i = 0; i < shared.length; i++) {
    const from = shared[i]
    const to = shared.slice(i + 1).find((name) =>
      [...placed.values()].some((names) => {
        const a = names.get(from)
        const b = names.get(name)
        return a && b && a.family === b.family
      }),
    )
    if (!to) continue
    const values: GridSpacingComparison['values'] = []
    for (const [page, names] of placed) {
      const a = names.get(from)
      const b = names.get(to)
      if (a && b && a.family === b.family)
        values.push({ page, spacingMm: Math.abs(b.across - a.across) })
    }
    if (values.length < 2) continue
    const list = values.map((v) => v.spacingMm)
    const differenceMm = Math.max(...list) - Math.min(...list)
    spacings.push({ from, to, values, differenceMm, differs: differenceMm > toleranceMm })
  }
  return { shared, partial, spacings, unscaled, ambiguous }
}

/**
 * Every crossing of two gridlines read once on a page, page mm, each pair once and named in label
 * order; names read more than once (several drawings) are left out.
 */
export function gridCrossingsOf(
  grids: GridsResult,
): { at: readonly [string, string]; point: Point2 }[] {
  const counts = new Map<string, number>()
  for (const grid of grids.grids) counts.set(grid.name, (counts.get(grid.name) ?? 0) + 1)
  const once = grids.grids.filter((grid) => counts.get(grid.name) === 1)
  const out: { at: readonly [string, string]; point: Point2 }[] = []
  for (let i = 0; i < once.length; i++)
    for (let j = i + 1; j < once.length; j++) {
      const point = gridCrossing(once[i], once[j])
      if (!point) continue
      const names = [once[i].name, once[j].name].sort(compareGridNames)
      out.push({ at: [names[0], names[1]], point })
    }
  return out
}
