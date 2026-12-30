/**
 * Areas in project-grid space: a named, tagged polygon in the project grid's real mm, saved on the
 * project (`ProjectDocument.areas`, `ProjectArea` in `persistence/project-levels.ts`) and shared by
 * every level stack, board, overlay and category of the project. Pure: made, edited and named here;
 * the level stack (`./level-stack.ts`) clips it from each level's views.
 *
 * An area is made three ways, each giving its polygon in grid mm:
 *
 * - **By grids** (`areaFromGrids`): "C–E / 4–6" names a range of gridlines in each of two families;
 *   the area is the parallelogram between the outer lines grown by a margin (real mm) across each
 *   family. One name in a family ("C / 4–6") is a band of one line with its margin.
 * - **Drawn on a fitted plan** (`areaFromPagePoints`): the points drawn on a page (page mm) mapped
 *   into the grid through the fit of the view holding them (`viewToGrid`).
 * - **From a detected region** (`regionChoices`, `areaFromRegion`): a slab region's outline or an
 *   opening of the regions pass on a fitted plan, mapped the same way.
 *
 * Edits (`withArea`, `withoutArea`) give the project's next areas, checked by `projectAreasErrors`;
 * points are kept to 0.1 mm.
 */
import { boundsOf, type Point2, signedArea } from '../../geometry/vec2'
import {
  PROJECT_LEVEL_LIMITS,
  type ProjectArea,
  projectAreasErrors,
} from '../../persistence/project-levels'
import { compareGridNames } from '../drawing/grids'
import type { DocumentIndex } from './index-view'
import { foldGridName, gridLineOf, type GridLines, normalOf } from './project-grid'
import { type ViewFit, type ViewFitIndex, viewToGrid } from './view-fits'

/** Adjustable values of areas. */
export const AREAS = Object.freeze({
  /** The margin round an area typed by grids, real mm (about 3'). */
  gridMarginMm: 1000,
  /** Detected regions offered at most (`regionChoices`). */
  maxRegionChoices: 400,
  /** Points of an area are kept to this, real mm. */
  pointStepMm: 0.1,
})

/** An area edit: the project's next areas, or the refusal. */
export type AreaChange = { areas: ProjectArea[] } | { refusal: string }

/** A polygon made for an area: grid mm, counterclockwise, and how it was made in words. */
export interface AreaShape {
  polygon: Point2[]
  /** "C–E / 4–6 + 1000 mm", "drawn on S-104", "8\" SLAB on S-104". */
  source: string
}

/** Where the line at offset `o1` of the family at `a1` meets the one at `o2` of `a2`; null: parallel. */
function crossingOf(a1: number, o1: number, a2: number, o2: number): Point2 | null {
  const n1 = normalOf(a1)
  const n2 = normalOf(a2)
  const det = n1.x * n2.y - n1.y * n2.x
  if (Math.abs(det) < 1e-9) return null
  return { x: (o1 * n2.y - n1.y * o2) / det, y: (n1.x * o2 - o1 * n2.x) / det }
}

const step = (value: number) => Math.round(value / AREAS.pointStepMm) * AREAS.pointStepMm || 0

/** `polygon` counterclockwise, its points kept to 0.1 mm. */
export function cleanPolygon(polygon: readonly Point2[]): Point2[] {
  const out = polygon.map((p) => ({ x: step(p.x), y: step(p.y) }))
  return signedArea(out) < 0 ? out.reverse() : out
}

/**
 * The two ranges of "C–E / 4–6" (or "C-E/4-6", "C to E / 4 to 6", "C / 4–6"), each one or two
 * folded names; null when the text is not two ranges.
 */
export function parseGridRange(text: string): [string[], string[]] | null {
  const parts = text
    .split(/[/×]/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length !== 2) return null
  const range = (part: string) =>
    part
      .split(/\s*(?:–|—|\.\.|\bto\b|-)\s*/i)
      .map((name) => name.trim())
      .filter(Boolean)
      .map(foldGridName)
  const first = range(parts[0])
  const second = range(parts[1])
  if (!first.length || first.length > 2 || !second.length || second.length > 2) return null
  return [first, second]
}

/**
 * The area of a grid range ("C–E / 4–6", `parseGridRange`) in `grid`: between the outer lines of
 * each range grown by `marginMm` across its family; or why not (unknown names, one family, ranges
 * in one family).
 */
export function areaFromGrids(
  grid: GridLines | null,
  text: string,
  marginMm: number = AREAS.gridMarginMm,
): AreaShape | { refusal: string } {
  if (!grid) return { refusal: 'There is no project grid: fit the plans to the grid first.' }
  const ranges = parseGridRange(text)
  if (!ranges) return { refusal: 'Type two grid ranges, as “C–E / 4–6”.' }
  const sides: { angleDeg: number; lo: number; hi: number; names: string[] }[] = []
  for (const names of ranges) {
    const lines = names.map((name) => ({ name, line: gridLineOf(grid, name) }))
    const missing = lines.find((each) => !each.line)
    if (missing) return { refusal: `The project grid has no gridline ${missing.name}.` }
    const family = lines[0].line!.family
    if (lines.some((each) => each.line!.family !== family))
      return { refusal: `${names.join(' and ')} are not gridlines of one direction.` }
    const offsets = lines.map((each) => each.line!.line.offsetMm)
    sides.push({
      angleDeg: family.angleDeg,
      lo: Math.min(...offsets) - Math.max(0, marginMm),
      hi: Math.max(...offsets) + Math.max(0, marginMm),
      names,
    })
  }
  const [a, b] = sides
  const corners = [
    crossingOf(a.angleDeg, a.lo, b.angleDeg, b.lo),
    crossingOf(a.angleDeg, a.hi, b.angleDeg, b.lo),
    crossingOf(a.angleDeg, a.hi, b.angleDeg, b.hi),
    crossingOf(a.angleDeg, a.lo, b.angleDeg, b.hi),
  ]
  if (corners.some((corner) => !corner))
    return {
      refusal: `${a.names.join('–')} and ${b.names.join('–')} run the same way: name a range across each.`,
    }
  const polygon = cleanPolygon(corners as Point2[])
  if (Math.abs(signedArea(polygon)) < 1) return { refusal: 'The area is empty: give a margin.' }
  return {
    polygon,
    source: `${a.names.join('–')} / ${b.names.join('–')}${marginMm > 0 ? ` + ${Math.round(marginMm)} mm` : ''}`,
  }
}

const holds = (fit: ViewFit, p: Point2) =>
  p.x >= fit.boxMm.minX && p.x <= fit.boxMm.maxX && p.y >= fit.boxMm.minY && p.y <= fit.boxMm.maxY

/**
 * The fitted view of a page a drawn shape belongs to: the one whose box holds its centre, else the
 * one holding most of its points, else the page's only fitted view; null when none.
 */
export function fitHolding(
  fits: ViewFitIndex,
  page: { documentId: string; pageId: string },
  pointsMm: readonly Point2[],
): ViewFit | null {
  const fitted = fits.fits.filter(
    (fit) => fit.documentId === page.documentId && fit.pageId === page.pageId && !!fit.transform,
  )
  if (!fitted.length || !pointsMm.length) return null
  const box = boundsOf(pointsMm)
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const byCentre = fitted.filter((fit) => holds(fit, centre))
  if (byCentre.length)
    // The smallest view holding it (an enlarged plan inside an overall one's box).
    return byCentre.sort((p, q) => boxArea(p) - boxArea(q))[0]
  const counted = fitted
    .map((fit) => ({ fit, count: pointsMm.filter((p) => holds(fit, p)).length }))
    .sort((p, q) => q.count - p.count)
  if (counted[0].count > 0) return counted[0].fit
  return fitted.length === 1 ? fitted[0] : null
}

const boxArea = (fit: ViewFit) =>
  (fit.boxMm.maxX - fit.boxMm.minX) * (fit.boxMm.maxY - fit.boxMm.minY)

const viewName = (fit: ViewFit) => fit.sheetNumber ?? fit.title ?? 'the plan'

/**
 * The area of points drawn on a page (page mm: a box's corners, a polygon's), mapped into the grid
 * through the fit of the view holding them (`fitHolding`); or why not.
 */
export function areaFromPagePoints(
  fits: ViewFitIndex,
  page: { documentId: string; pageId: string },
  pointsMm: readonly Point2[],
  what = 'drawn on',
): (AreaShape & { fit: ViewFit }) | { refusal: string } {
  if (pointsMm.length < 3) return { refusal: 'Draw at least three corners.' }
  const fit = fitHolding(fits, page, pointsMm)
  const map = fit ? viewToGrid(fit) : null
  if (!fit || !map) {
    const unaligned = fits.fits.some(
      (each) => each.documentId === page.documentId && each.pageId === page.pageId,
    )
    return {
      refusal: unaligned
        ? 'This plan is not fitted to the project grid: Pick fit… in the Drawing index first.'
        : 'Draw the area on a plan view of the drawing index.',
    }
  }
  const polygon = cleanPolygon(pointsMm.map(map))
  if (Math.abs(signedArea(polygon)) < 1) return { refusal: 'The area is empty.' }
  return { polygon, source: `${what} ${viewName(fit)}`, fit }
}

/** A detected region (or opening) of a fitted plan an area can be made from. */
export interface RegionChoice {
  /** `documentId|pageId|id`. */
  key: string
  documentId: string
  pageId: string
  /** "S-104 · 8\" SLAB", "S-104 · Opening SHAFT". */
  label: string
  /** Page mm. */
  outline: Point2[]
  fit: ViewFit
}

/**
 * The slab regions (each callout's first closed outline) and openings of the regions pass that lie
 * on a fitted plan view, as an area can be made of them (at most `maxRegionChoices`).
 */
export function regionChoices(
  indexes: readonly DocumentIndex[],
  fits: ViewFitIndex,
): RegionChoice[] {
  const out: RegionChoice[] = []
  const add = (
    index: DocumentIndex,
    pageId: string,
    id: string,
    text: string,
    outline: readonly Point2[],
  ) => {
    if (out.length >= AREAS.maxRegionChoices || outline.length < 3) return
    const fit = fitHolding(fits, { documentId: index.documentId, pageId }, outline)
    if (!fit) return
    out.push({
      key: `${index.documentId}|${pageId}|${id}`,
      documentId: index.documentId,
      pageId,
      label: `${viewName(fit)} · ${text}`,
      outline: outline.map((p) => ({ ...p })),
      fit,
    })
  }
  const seen = new Set<string>()
  for (const index of indexes) {
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    for (const region of index.regions ?? []) {
      const candidate =
        region.candidates.find((each) => each.status === 'closed') ?? region.candidates[0]
      if (candidate) add(index, region.pageId, region.id, region.text, candidate.outline)
    }
    for (const opening of index.openings ?? [])
      add(
        index,
        opening.pageId,
        opening.id,
        `Opening${opening.text ? ` ${opening.text}` : ''}`,
        opening.outline,
      )
  }
  return out
}

/** The area of a detected region (`regionChoices`), or why not. */
export function areaFromRegion(
  fits: ViewFitIndex,
  choice: Pick<RegionChoice, 'documentId' | 'pageId' | 'outline' | 'label'>,
): AreaShape | { refusal: string } {
  const made = areaFromPagePoints(fits, choice, choice.outline)
  return 'refusal' in made ? made : { polygon: made.polygon, source: choice.label }
}

/**
 * The gridlines an area spans, "C–E / 4–6": per family (the grid's order), the first and last line
 * whose offset lies within the polygon's extent across it; null when it spans none.
 */
export function areaGridRange(grid: GridLines | null, polygon: readonly Point2[]): string | null {
  if (!grid || !polygon.length) return null
  const parts: string[] = []
  for (const family of grid.families) {
    const n = normalOf(family.angleDeg)
    const across = polygon.map((p) => p.x * n.x + p.y * n.y)
    const lo = Math.min(...across)
    const hi = Math.max(...across)
    const names = family.lines
      .filter((line) => line.offsetMm >= lo - 1e-6 && line.offsetMm <= hi + 1e-6)
      .map((line) => line.name)
      .sort(compareGridNames)
    if (!names.length) continue
    parts.push(names.length === 1 ? names[0] : `${names[0]}–${names.at(-1)}`)
  }
  return parts.length ? parts.join(' / ') : null
}

/** A new area id not used by `areas` ("area-1", "area-2", …). */
export function newAreaId(areas: readonly ProjectArea[] = []): string {
  const taken = new Set(areas.map((area) => area.id))
  for (let n = areas.length + 1; ; n++) if (!taken.has(`area-${n}`)) return `area-${n}`
}

/** Tags as an area keeps them: trimmed, lower case, each once, no blanks. */
export const cleanTags = (tags: readonly string[]): string[] =>
  [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))].slice(
    0,
    PROJECT_LEVEL_LIMITS.tags,
  )

/**
 * `areas` with `area` in it (its id's area replaced, else added last), cleaned (name trimmed, tags
 * `cleanTags`, polygon `cleanPolygon`); or the refusal of an invalid one.
 */
export function withArea(areas: readonly ProjectArea[] | undefined, area: ProjectArea): AreaChange {
  const tags = cleanTags(area.tags ?? [])
  const cleaned: ProjectArea = {
    id: area.id,
    name: area.name.trim(),
    ...(tags.length ? { tags } : {}),
    polygon: cleanPolygon(area.polygon),
  }
  const list = [...(areas ?? [])]
  const at = list.findIndex((each) => each.id === area.id)
  if (at >= 0) list[at] = cleaned
  else list.push(cleaned)
  const errors = projectAreasErrors(list)
  return errors.length ? { refusal: errors.slice(0, 2).join(' ') } : { areas: list }
}

/** `areas` without area `id` (unchanged when it is not there). */
export const withoutArea = (areas: readonly ProjectArea[] | undefined, id: string): AreaChange => ({
  areas: (areas ?? []).filter((area) => area.id !== id),
})

/** An area of `areas` by id, else by name (folded), else null. */
export function areaNamed(
  areas: readonly ProjectArea[] | undefined,
  ref: string,
): ProjectArea | null {
  const list = areas ?? []
  const wanted = ref.trim().toUpperCase()
  return (
    list.find((area) => area.id === ref) ??
    list.find((area) => area.name.trim().toUpperCase() === wanted) ??
    null
  )
}
