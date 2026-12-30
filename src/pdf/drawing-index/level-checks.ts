/**
 * Checks of levels and grids across the set: listed on the Issues tab of the Drawing index beside
 * the index's own checks (`./elements.ts`) and by `get_index_issues`, read from the level list
 * (`./level-list.ts`), the fits to the project grid (`./view-fits.ts`) and the column tags
 * (`drawingElements`). Pure.
 *
 * - **grid-spacing:** the spacing of two neighbouring gridlines of the project grid, measured on
 *   each aligned plan view naming both (across its crossings, at the view's scale label), differing
 *   between disciplines (each discipline's median, by more than `LEVEL_CHECKS.spacingToleranceMm`)
 *   or at one level of a discipline against its other levels (two or more of them).
 * - **grid-missing:** a gridline of the project grid some disciplines' plans name and another's,
 *   whose plans read grids, never name; and a name a discipline's plans read that a saved grid
 *   lacks. Where the other discipline names a line between the same two neighbours ("3A" against
 *   "3.5"), the text proposes it as an alias (set in Project › Levels and grids).
 * - **level-elevation:** at a level, the difference between two disciplines' elevations unlike the
 *   difference at the other levels (their median, three levels or more holding both), by more than
 *   `LEVEL_SPREAD_MM`.
 * - **view-without-level:** a plan view naming no level.
 * - **level-missing-discipline:** a level with no plan view of a discipline whose plans are at two
 *   levels or more, between its lowest and highest (a site plan at one level asks for nothing).
 * - **column-stack:** a column (its tagged shape, else its tag, through its view's fit) with no
 *   column within `columnMatchMm` (`columnTagMatchMm` for tags without a shape) on the next level
 *   up or down of its discipline that tags columns, where a general plan of that level covers the
 *   spot; columns read on several views of a level count once.
 *
 * An exclusion over a check's place dismisses it, as for the index's checks.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import type { ProjectGrid as SavedProjectGrid } from '../../persistence/project-levels'
import {
  isSetDiscipline,
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
} from '../../persistence/set-disciplines'
import { scaleOfText } from '../drawing/title-block'
import { compareGridNames } from '../drawing/grids'
import type { DocumentIndex } from './index-view'
import { drawingElements, type IndexCheck, IndexScope } from './elements'
import {
  elevationText,
  LEVEL_SPREAD_MM,
  type LevelList,
  type LevelListContext,
  type LevelView,
  type ListedLevel,
  readLevelList,
} from './level-list'
import { gridNameResolver, gridPoint, type ProjectGrid } from './project-grid'
import { gridToView, readViewFits, type ViewFit, type ViewFitIndex, viewToGrid } from './view-fits'

/** Tolerances of the checks. */
export const LEVEL_CHECKS = Object.freeze({
  /** Spacings within this of each other are one (real mm, 2"). */
  spacingToleranceMm: 50,
  /** A column's shape this close to one on the next level stacks (real mm, about 1'). */
  columnMatchMm: 300,
  /** A column read from its tag alone (no shape) this close stacks (real mm, about 5'). */
  columnTagMatchMm: 1500,
  /** A point this close to a crossing is named by it ("at D/5", real mm). */
  spotMm: 1500,
})

/** What the checks are read with: the level list's context and the project's saved grid. */
export interface LevelCheckContext extends LevelListContext {
  grid?: SavedProjectGrid | null
}

const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
const holds = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const disciplineName = (discipline: string) =>
  isSetDiscipline(discipline) ? SET_DISCIPLINE_LABELS[discipline] : discipline
/** Disciplines in the one list's order. */
const byDiscipline = (a: string, b: string) =>
  SET_DISCIPLINES.indexOf(a as never) - SET_DISCIPLINES.indexOf(b as never) ||
  (a < b ? -1 : a > b ? 1 : 0)

/** A check at a view (its box), naming its entry. */
const atView = (
  view: LevelView,
): Pick<IndexCheck, 'documentId' | 'pageId' | 'atMm' | 'boxMm' | 'entryIds'> => ({
  documentId: view.documentId,
  pageId: view.pageId,
  atMm: centre(view.view.boxMm),
  boxMm: view.view.boxMm,
  entryIds: [view.view.entryId],
})

const sheetOf = (view: LevelView) => view.sheetNumber ?? view.documentName

/** The intermediate gridline's base and that it is one ("3.5", "3A", "C.1" → 3, 3, C), or null. */
function intermediateBase(name: string): string | null {
  const match = /^(\d+)(?:\.\d+|[A-Z]|')$/.exec(name) ?? /^([A-Z]+)(?:\.\d+|\d+|')$/.exec(name)
  return match ? match[1] : null
}

/** The checks of levels and grids of the set (see the file comment). */
export function levelChecks(
  indexes: readonly DocumentIndex[],
  context: LevelCheckContext = {},
  /** The list and fits of these indexes and this context, when the caller holds them. */
  read?: { list: LevelList; fits: ViewFitIndex },
): IndexCheck[] {
  const findings = context.findings ?? []
  const list = read?.list ?? readLevelList(indexes, context)
  const fits =
    read?.fits ??
    readViewFits(indexes, { findings, grid: context.grid, register: context.register })
  const scope = new IndexScope(indexes, findings)
  const checks: IndexCheck[] = []
  const add = (check: IndexCheck) => {
    if (!scope.exclusionAt(check)) checks.push(check)
  }
  const plans = list.levels.flatMap((level) =>
    level.views.filter((view) => view.view.kind === 'plan').map((view) => ({ level, view })),
  )
  const fitOf = (view: LevelView) => fits.fit(view.documentId, view.view.entryId)

  for (const view of list.unplaced) {
    if (view.view.kind !== 'plan') continue
    add({
      id: `view-without-level:${view.documentId}:${view.view.entryId}`,
      kind: 'view-without-level',
      text: `Plan “${view.view.title ?? view.view.id}” on ${sheetOf(view)} is at no level`,
      ...atView(view),
    })
  }
  missingDisciplines(list.levels, plans, add)
  elevationDifferences(list.levels, add)
  if (fits.grid) {
    const resolve = gridNameResolver(fits.grid)
    gridNames(fits.grid, plans, resolve, add)
    gridSpacings(fits.grid, plans, fitOf, resolve, add)
  }
  columnStacks(indexes, findings, list.levels, fits.grid, fitOf, add)
  return checks
}

type Add = (check: IndexCheck) => void
type Placed = { level: ListedLevel; view: LevelView }

// ── Levels and disciplines ───────────────────────────────────────────────────────────────────

/** Levels with no plan of a discipline whose plans are at two levels or more, within its range. */
function missingDisciplines(levels: readonly ListedLevel[], plans: readonly Placed[], add: Add) {
  const orders = new Map<string, Set<number>>()
  for (const { level, view } of plans) {
    if (!view.discipline) continue
    const set = orders.get(view.discipline) ?? new Set<number>()
    set.add(level.order)
    orders.set(view.discipline, set)
  }
  for (const [discipline, at] of [...orders].sort((a, b) => byDiscipline(a[0], b[0]))) {
    if (at.size < 2) continue
    const low = Math.min(...at)
    const high = Math.max(...at)
    const name = disciplineName(discipline)
    for (const level of levels) {
      if (level.order <= low || level.order >= high || at.has(level.order)) continue
      const here = plans.find((plan) => plan.level === level)?.view
      const near = here ?? plans.find((plan) => plan.view.discipline === discipline)?.view
      if (!near) continue
      add({
        id: `level-missing-discipline:${level.id}:${discipline}`,
        kind: 'level-missing-discipline',
        text: `${level.name} has no ${name.toLowerCase()} plan; ${name.toLowerCase()} plans run from ${levels[low].name} to ${levels[high].name}`,
        ...atView(near),
        entryIds: here ? [here.view.entryId] : [],
      })
    }
  }
}

/** A level whose difference between two disciplines' elevations is unlike the other levels'. */
function elevationDifferences(levels: readonly ListedLevel[], add: Add) {
  const disciplines = [
    ...new Set(levels.flatMap((level) => level.elevations.map((each) => each.discipline))),
  ].sort(byDiscipline)
  for (const [i, first] of disciplines.entries())
    for (const second of disciplines.slice(i + 1)) {
      const diffs = levels.flatMap((level) => {
        const a = level.elevations.find((each) => each.discipline === first)
        const b = level.elevations.find((each) => each.discipline === second)
        return a && b ? [{ level, mm: b.elevationMm - a.elevationMm }] : []
      })
      if (diffs.length < 3) continue
      for (const { level, mm } of diffs) {
        const others = median(diffs.filter((each) => each.level !== level).map((each) => each.mm))
        if (Math.abs(mm - others) <= LEVEL_SPREAD_MM) continue
        const words = (d: number) =>
          Math.abs(d) < 0.5
            ? `level with ${disciplineName(first)}`
            : `${elevationText(Math.abs(d))} ${d < 0 ? 'below' : 'above'} ${disciplineName(first)}`
        const view =
          level.views.find((each) => each.discipline === second) ??
          level.views.find((each) => each.discipline === first) ??
          level.views[0]
        if (!view) continue
        add({
          id: `level-elevation:${level.id}:${first}:${second}`,
          kind: 'level-elevation',
          text: `${level.name}: ${disciplineName(second)} is ${words(mm)}; at the other levels ${words(others)}`,
          ...atView(view),
        })
      }
    }
}

// ── Grids ────────────────────────────────────────────────────────────────────────────────────

/** Gridlines some disciplines lack, and names a saved grid lacks, with an alias proposed. */
function gridNames(
  grid: ProjectGrid,
  plans: readonly Placed[],
  resolve: (name: string) => string,
  add: Add,
) {
  const names = new Map<string, Set<string>>()
  const first = new Map<string, LevelView>()
  for (const { view } of plans) {
    const read = view.view.grids?.names ?? []
    if (!view.discipline || read.length < 2) continue
    const set = names.get(view.discipline) ?? new Set<string>()
    for (const name of read) set.add(resolve(name))
    names.set(view.discipline, set)
    const best = first.get(view.discipline)
    if (!best || read.length > (best.view.grids?.names.length ?? 0))
      first.set(view.discipline, view)
  }
  const disciplines = [...names.keys()].sort(byDiscipline)
  const known = new Set(grid.names)
  /** The one name `discipline` reads that no other does, between the same neighbours as `name`. */
  const likely = (name: string, discipline: string, among: (other: string) => boolean) => {
    const base = intermediateBase(name)
    if (!base) return null
    const found = [...(names.get(discipline) ?? [])].filter(
      (other) => other !== name && intermediateBase(other) === base && among(other),
    )
    return found.length === 1 ? found[0] : null
  }
  for (const name of grid.names) {
    const having = disciplines.filter((discipline) => names.get(discipline)?.has(name))
    if (!having.length || having.length === disciplines.length) continue
    for (const discipline of disciplines) {
      if (having.includes(discipline)) continue
      const view = first.get(discipline)
      if (!view) continue
      const theirs = likely(name, discipline, (other) =>
        having.every((each) => !names.get(each)?.has(other)),
      )
      add({
        id: `grid-missing:${name}:${discipline}`,
        kind: 'grid-missing',
        text: `Gridline ${name} is on ${having.map(disciplineName).join(' and ')} plans and on no ${disciplineName(discipline).toLowerCase()} plan${theirs ? `; they name ${theirs}: an alias of ${name}?` : ''}`,
        ...atView(view),
      })
    }
  }
  if (grid.source !== 'saved') return
  for (const discipline of disciplines) {
    const view = first.get(discipline)
    if (!view) continue
    for (const name of [...(names.get(discipline) ?? [])].sort(compareGridNames)) {
      if (known.has(name)) continue
      const base = intermediateBase(name)
      const ours = names.get(discipline) ?? new Set<string>()
      const candidates = base
        ? grid.names.filter(
            (line) => line !== name && intermediateBase(line) === base && !ours.has(line),
          )
        : []
      add({
        id: `grid-missing:${name}:${discipline}:unlisted`,
        kind: 'grid-missing',
        text: `Gridline ${name} of the ${disciplineName(discipline).toLowerCase()} plans is not in the project grid${candidates.length === 1 ? `: an alias of ${candidates[0]}?` : ''}`,
        ...atView(view),
      })
    }
  }
}

/** A view's spacing of two gridlines of one family, real mm, or null (one not crossed). */
function viewSpacing(
  view: LevelView,
  from: string,
  to: string,
  resolve: (name: string) => string,
  ratio: number,
): number | null {
  const grids = view.view.grids
  if (!grids) return null
  const family = grids.families.find((each) => each.names.some((name) => resolve(name) === from))
  if (!family || !family.names.some((name) => resolve(name) === to)) return null
  // The view's own direction of the family (the project grid's turned as the view is drawn).
  const rad = (family.angleDeg * Math.PI) / 180
  const normal = { x: -Math.sin(rad), y: Math.cos(rad) }
  const across = (name: string) => {
    const values = grids.crossings.flatMap((crossing) =>
      crossing.grids.some((each) => resolve(each) === name)
        ? [crossing.point.x * normal.x + crossing.point.y * normal.y]
        : [],
    )
    return values.length ? median(values) : null
  }
  const a = across(from)
  const b = across(to)
  return a === null || b === null ? null : Math.abs(b - a) * ratio
}

/** Spacings that differ between disciplines, or at one level of a discipline. */
function gridSpacings(
  grid: ProjectGrid,
  plans: readonly Placed[],
  fitOf: (view: LevelView) => ViewFit | undefined,
  resolve: (name: string) => string,
  add: Add,
) {
  const tolerance = LEVEL_CHECKS.spacingToleranceMm
  for (const family of grid.families)
    for (const spacing of family.spacings) {
      const label = `${spacing.from}–${spacing.to}`
      const values = plans.flatMap(({ level, view }) => {
        const fit = fitOf(view)
        const ratio = scaleOfText(view.view.scale ?? '')?.ratio ?? null
        if (!view.discipline || !ratio || !fit || fit.status === 'unaligned') return []
        const mm = viewSpacing(view, spacing.from, spacing.to, resolve, ratio)
        return mm === null ? [] : [{ level, view, discipline: view.discipline, mm }]
      })
      const disciplines = [...new Set(values.map((each) => each.discipline))].sort(byDiscipline)
      // Between disciplines: each one's median.
      const medians = disciplines.map((discipline) => ({
        discipline,
        mm: median(values.filter((each) => each.discipline === discipline).map((each) => each.mm)),
      }))
      if (medians.length > 1) {
        const all = medians.map((each) => each.mm)
        if (Math.max(...all) - Math.min(...all) > tolerance) {
          const odd = [...medians].sort(
            (a, b) => Math.abs(b.mm - spacing.spacingMm) - Math.abs(a.mm - spacing.spacingMm),
          )[0]
          const view = values.find((each) => each.discipline === odd.discipline)?.view
          if (view)
            add({
              id: `grid-spacing:${label}`,
              kind: 'grid-spacing',
              text: `Grid spacing ${label} differs between disciplines: ${medians.map((each) => `${disciplineName(each.discipline)} ${elevationText(each.mm)}`).join(', ')}`,
              ...atView(view),
            })
        }
      }
      // Between the levels of a discipline: a level against its other levels' median.
      for (const discipline of disciplines) {
        const ofDiscipline = values.filter((each) => each.discipline === discipline)
        const levels = [...new Set(ofDiscipline.map((each) => each.level))]
        if (levels.length < 3) continue
        const atLevel = new Map(
          levels.map((level) => [
            level,
            median(ofDiscipline.filter((each) => each.level === level).map((each) => each.mm)),
          ]),
        )
        for (const level of levels) {
          const mm = atLevel.get(level) as number
          const others = median(
            levels.filter((each) => each !== level).map((each) => atLevel.get(each) as number),
          )
          if (Math.abs(mm - others) <= tolerance) continue
          const view = ofDiscipline.find((each) => each.level === level)?.view
          if (!view) continue
          add({
            id: `grid-spacing:${label}:${discipline}:${level.id}`,
            kind: 'grid-spacing',
            text: `Grid spacing ${label} on the ${disciplineName(discipline).toLowerCase()} plan of ${level.name} (${sheetOf(view)}) is ${elevationText(mm)}; at the other levels ${elevationText(others)}`,
            ...atView(view),
          })
        }
      }
    }
}

// ── Columns ──────────────────────────────────────────────────────────────────────────────────

interface Column {
  mark: string
  at: Point2
  tight: boolean
  level: ListedLevel
  discipline: string
  documentId: string
  pageId: string
  pageMm: Point2
  boxMm: PdfBox | null
  tagId: string | null
  sheet: string
}

/** The grid crossing nearest a point within `spotMm` ("D/5"), or null. */
function spotNamer(grid: ProjectGrid | null): (at: Point2) => string | null {
  const crossings: { name: string; at: Point2 }[] = []
  for (const [i, first] of (grid?.families ?? []).entries())
    for (const second of grid?.families.slice(i + 1) ?? [])
      for (const a of first.lines)
        for (const b of second.lines) {
          const at = grid ? gridPoint(grid, a.name, b.name) : null
          if (at) crossings.push({ name: [a.name, b.name].sort(compareGridNames).join('/'), at })
        }
  return (at) => {
    let best: { name: string; d: number } | null = null
    for (const crossing of crossings) {
      const d = Math.hypot(crossing.at.x - at.x, crossing.at.y - at.y)
      if (d <= LEVEL_CHECKS.spotMm && (!best || d < best.d)) best = { name: crossing.name, d }
    }
    return best?.name ?? null
  }
}

/** Columns with no column on the next level up or down of their discipline (see the file comment). */
function columnStacks(
  indexes: readonly DocumentIndex[],
  findings: LevelCheckContext['findings'],
  levels: readonly ListedLevel[],
  grid: ProjectGrid | null,
  fitOf: (view: LevelView) => ViewFit | undefined,
  add: Add,
) {
  const columns = drawingElements(indexes, findings ?? []).filter(
    (element) => element.elementKind === 'column',
  )
  if (!columns.length) return
  // The general plans of each page with a fit, smallest first, so a point finds its view.
  const general = levels.flatMap((level) =>
    level.views.flatMap((view) => {
      const fit = fitOf(view)
      return view.view.kind === 'plan' &&
        (view.aspect ?? 'general') === 'general' &&
        view.discipline &&
        fit?.transform
        ? [{ level, view, fit, discipline: view.discipline }]
        : []
    }),
  )
  if (!general.length) return
  const area = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)
  general.sort((a, b) => area(a.view.view.boxMm) - area(b.view.view.boxMm))
  const read: Column[] = []
  for (const element of columns)
    for (const occurrence of element.occurrences) {
      const pageMm = occurrence.shape ? centre(occurrence.shape.boxMm) : occurrence.atMm
      const placed = general.find(
        (each) =>
          each.view.documentId === occurrence.documentId &&
          each.view.pageId === occurrence.pageId &&
          holds(each.view.view.boxMm, pageMm),
      )
      const map = placed && viewToGrid(placed.fit)
      if (!placed || !map) continue
      read.push({
        mark: element.mark,
        at: map(pageMm),
        tight: !!occurrence.shape,
        level: placed.level,
        discipline: placed.discipline,
        documentId: occurrence.documentId,
        pageId: occurrence.pageId,
        pageMm: occurrence.atMm,
        boxMm: occurrence.boxMm ?? occurrence.shape?.boxMm ?? null,
        tagId: occurrence.tagId ?? null,
        sheet: placed.view.sheetNumber ?? placed.view.documentName,
      })
    }
  const near = (a: Column, b: Column) =>
    Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) <=
    (a.tight && b.tight ? LEVEL_CHECKS.columnMatchMm : LEVEL_CHECKS.columnTagMatchMm)
  // One column per place and level (an overall and a partial plan both tag it).
  const unique: Column[] = []
  for (const column of read)
    if (
      !unique.some(
        (each) =>
          each.level === column.level &&
          each.discipline === column.discipline &&
          near(each, column),
      )
    )
      unique.push(column)
  const spot = spotNamer(grid)
  const disciplines = [...new Set(unique.map((column) => column.discipline))]
  for (const discipline of disciplines) {
    const ofDiscipline = unique.filter((column) => column.discipline === discipline)
    const tagging = [...new Set(ofDiscipline.map((column) => column.level))].sort(
      (a, b) => a.order - b.order,
    )
    const covers = (level: ListedLevel, at: Point2) =>
      general.some((each) => {
        if (each.level !== level || each.discipline !== discipline) return false
        const map = gridToView(each.fit)
        return !!map && holds(each.view.view.boxMm, map(at))
      })
    tagging.forEach((level, i) => {
      for (const [other, word] of [
        [tagging[i + 1], 'above'],
        [tagging[i - 1], 'below'],
      ] as const) {
        if (!other) continue
        for (const column of ofDiscipline) {
          if (column.level !== level || !covers(other, column.at)) continue
          if (ofDiscipline.some((each) => each.level === other && near(each, column))) continue
          const where = spot(column.at)
          add({
            id: `column-stack:${discipline}:${level.id}:${word}:${Math.round(column.at.x / 100)}:${Math.round(column.at.y / 100)}`,
            kind: 'column-stack',
            text: `Column ${column.mark}${where ? ` at ${where}` : ''} on ${level.name} (${column.sheet}) has no column ${word} it on ${other.name}`,
            documentId: column.documentId,
            pageId: column.pageId,
            atMm: column.pageMm,
            boxMm: column.boxMm,
            elementKind: 'column',
            mark: column.mark,
            entryIds: column.tagId ? [column.tagId] : [],
          })
        }
      }
    })
  }
}
