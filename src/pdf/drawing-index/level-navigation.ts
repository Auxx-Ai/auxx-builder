/**
 * Navigation through the levels and disciplines of a project's drawings: which plan view a place is
 * in, what the scene toolbar's Levels group offers from there (the levels in order with this
 * discipline's views, the disciplines and aspects at this level, the levels below and above), and
 * where a jump lands.
 *
 * - **The grid spot is kept:** the place's centre (or a clicked point) is mapped into the project
 *   grid through its view's fit and out through the target's (`viewToGrid`, `gridToView`); the zoom
 *   keeps the real zoom (a 1/8" view after a 1/4" one zooms in by two), from the two fits'
 *   transform, else the views' scales.
 * - **The view chosen (LG5):** among the target level's views of the discipline and aspect
 *   (general, then any, where the level has none of the aspect), the finest scale that covers the
 *   spot; where none covers it, the overall view at the point of its box nearest the spot; where no
 *   spot is known (an unaligned view), the overall view at its centre.
 * - **The current revision:** pages the register lists as an earlier revision of a sheet are never
 *   a target ("Projects in this design").
 * - **Match lines** naming another sheet are jumps to that sheet's view (`matchLineAt`).
 * - **Typical floors (LG19):** a view drawn once for a range of levels ("LEVEL 20-35") is at each of
 *   them (`LevelView.levelIds`). The level a place is at (`NavLevel`) is remembered by the caller:
 *   the level a jump went to while its view stays shown, else the view's lowest.
 * - **Next different drawing (LG19):** ↓ / ↑ go to the nearest level below or above that has a view
 *   of the discipline other than the one shown, so a typical floor is left in one step and levels
 *   with no view are passed over.
 *
 * Pure: read once per set of indexes (`readLevelNavigation`); the app and the agent's
 * `project_levels`, `find_views` and `goto_view` call it.
 */
import type { PdfBox } from '../../integrations/pdf'
import { distance, type Point2, pointSegmentDistance } from '../../geometry/vec2'
import { levelOfName, type ProjectGrid as SavedProjectGrid } from '../../persistence/project-levels'
import { isSupersededInRegister, type ProjectSheet } from '../../persistence/project-register'
import { isSetDiscipline, SET_DISCIPLINE_LABELS } from '../../persistence/set-disciplines'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { boxCenter, boxContains } from '../drawing/frame'
import { scaleOfText } from '../drawing/title-block'
import { aspectName, type AspectDef, GENERAL_ASPECT } from './aspects'
import type { DocumentIndex, IndexedPageMatchLine } from './index-view'
import {
  type LevelList,
  type LevelListContext,
  type LevelView,
  type ListedLevel,
  readLevelList,
} from './level-list'
import { gridPoint, parseGridSpot } from './project-grid'
import {
  gridToView,
  readViewFits,
  type ViewFit,
  type ViewFitIndex,
  viewToGrid,
  viewTransformBetween,
} from './view-fits'

/** A place on a page: its centre in page mm and the zoom (as `PdfLinkView`). */
export interface NavPlace {
  documentId: string
  pageId: string
  centerMm: Point2
  zoom: number
}

/** The levels, fits and register a set's navigation reads. */
export interface LevelNavigation {
  list: LevelList
  fits: ViewFitIndex
  links: readonly SetSheetToSheetLink[]
  register: readonly ProjectSheet[] | undefined
  indexes: readonly DocumentIndex[]
}

export interface LevelNavigationContext extends LevelListContext {
  /** The project's saved grid (`ProjectDocument.grid`). */
  grid?: SavedProjectGrid | null
  /** The project's sheet-to-sheet links: a saved link between two views is read first. */
  links?: readonly SetSheetToSheetLink[]
}

/** The navigation of `indexes` (see the file comment). */
export function readLevelNavigation(
  indexes: readonly DocumentIndex[],
  context: LevelNavigationContext = {},
): LevelNavigation {
  const { grid, links, ...listContext } = context
  return {
    list: readLevelList(indexes, listContext),
    fits: readViewFits(indexes, {
      findings: context.findings,
      grid,
      register: context.register,
    }),
    links: links ?? [],
    register: context.register,
    indexes,
  }
}

const clampToBox = (box: PdfBox, point: Point2): Point2 => ({
  x: Math.min(box.maxX, Math.max(box.minX, point.x)),
  y: Math.min(box.maxY, Math.max(box.minY, point.y)),
})

const fold = (text: string | null | undefined) => text?.trim().toUpperCase() ?? ''

/** Every placed view (a view at a level). */
const placedViews = (nav: LevelNavigation): LevelView[] => [
  ...new Map(
    nav.list.levels.flatMap((level) => level.views.map((view) => [view.key, view] as const)),
  ).values(),
]

/** Whether a view is a target: not a page the register lists as an earlier revision. */
export const isCurrentView = (nav: LevelNavigation, view: LevelView): boolean =>
  !isSupersededInRegister(nav.register, view.documentId, view.pageId)

/**
 * The view at a level a place is in: of the page's placed views, the one holding `point`, the
 * smallest where several do; else the nearest to it. Null on a page with no view at a level.
 */
export function viewAt(
  nav: LevelNavigation,
  documentId: string,
  pageId: string,
  point: Point2 | null,
): LevelView | null {
  const here = placedViews(nav).filter(
    (view) => view.documentId === documentId && view.pageId === pageId,
  )
  if (!here.length) return null
  const area = (view: LevelView) =>
    (view.view.boxMm.maxX - view.view.boxMm.minX) * (view.view.boxMm.maxY - view.view.boxMm.minY)
  if (!point) return [...here].sort((a, b) => area(b) - area(a))[0]
  const holding = here.filter((view) => boxContains(view.view.boxMm, point))
  if (holding.length) return holding.sort((a, b) => area(a) - area(b))[0]
  return [...here].sort(
    (a, b) =>
      distance(clampToBox(a.view.boxMm, point), point) -
      distance(clampToBox(b.view.boxMm, point), point),
  )[0]
}

/**
 * The level the shown view is at, remembered by the caller (LG19): a typical floor opened at LEVEL
 * 27 stays at LEVEL 27 while it is shown. Ignored for another view, or a level the view is not at.
 */
export interface NavLevel {
  viewKey: string
  levelId: string
}

/** The level a view is at: `at`'s where it names this view and one of its levels, else its lowest. */
const levelOf = (
  nav: LevelNavigation,
  view: LevelView,
  at?: NavLevel | null,
): ListedLevel | null => {
  const id =
    at && at.viewKey === view.key && view.levelIds.includes(at.levelId) ? at.levelId : view.levelId
  return nav.list.levels.find((level) => level.id === id) ?? null
}

/** A typical floor's range in short ("20–35", "P1–P3"), or null. */
export function rangeShort(view: Pick<LevelView, 'range'>): string | null {
  if (!view.range) return null
  const short = (name: string) => name.replace(/^LEVEL\s+/i, '')
  return `${short(view.range.from)}–${short(view.range.to)}`
}

/** Plans go to plans, reflected ceiling plans to reflected ceiling plans. */
const sameKind = (a: LevelView, b: LevelView) => (a.view.kind === 'rcp') === (b.view.kind === 'rcp')

/** A level's current views of `discipline` (any when null) and of `like`'s kind. */
function viewsOf(
  nav: LevelNavigation,
  level: ListedLevel,
  discipline: string | null,
  like: LevelView | null,
): LevelView[] {
  return level.views.filter(
    (view) =>
      isCurrentView(nav, view) &&
      (discipline === null || view.discipline === discipline) &&
      (!like || sameKind(view, like)),
  )
}

/** `views` of `aspect`; else of the general aspect; else all of them. */
function ofAspect(views: readonly LevelView[], aspect: string | null): LevelView[] {
  const exact = views.filter(
    (view) => (view.aspect ?? GENERAL_ASPECT) === (aspect ?? GENERAL_ASPECT),
  )
  if (exact.length) return exact
  const general = views.filter((view) => (view.aspect ?? GENERAL_ASPECT) === GENERAL_ASPECT)
  return general.length ? general : [...views]
}

/** A discipline's name ("Structural"); the value itself when not on the list. */
export const disciplineLabel = (discipline: string | null): string =>
  discipline === null
    ? 'No discipline'
    : isSetDiscipline(discipline)
      ? SET_DISCIPLINE_LABELS[discipline]
      : discipline

/** A view in a menu: its sheet and its part. */
export function viewLabel(view: LevelView, aspects?: readonly AspectDef[]): string {
  const sheet = view.sheetNumber ?? view.documentName
  const part =
    view.coverage === 'partial'
      ? (view.view.title ?? view.view.number ?? 'Partial')
      : view.coverage === 'overall'
        ? 'Overall'
        : (view.view.title ?? null)
  const aspect =
    view.aspect && view.aspect !== GENERAL_ASPECT ? aspectName(view.aspect, aspects) : null
  const range = rangeShort(view)
  return [sheet, part, aspect, range && `typ. ${range}`].filter(Boolean).join(' · ')
}

/** What the Levels group offers from a place (see the file comment). */
export interface LevelsMenu {
  /** Why the group is off (no view at a level here); null: on. */
  reason: string | null
  current: LevelView | null
  level: ListedLevel | null
  discipline: string | null
  aspect: string
  /**
   * The nearest levels below and above with a view of this discipline other than the one shown
   * (the next different drawing, LG19), or null.
   */
  below: ListedLevel | null
  above: ListedLevel | null
  /**
   * Highest first: every level of the list with its views of this discipline (empty where it has
   * none: the Level picker lists it greyed out, so the stack reads whole).
   */
  levels: { level: ListedLevel; relation: 'above' | 'this' | 'below'; views: LevelView[] }[]
  /** The disciplines with a view at this level, each with its views there. */
  disciplines: { discipline: string | null; views: LevelView[] }[]
  /** The aspects of this discipline's views at this level (general first). */
  aspects: string[]
}

const NO_LEVEL = 'This page has no plan view at a level of the project'

/** The Levels group's menus at `place` (`point`: the place's centre, page mm). */
export function levelsMenu(
  nav: LevelNavigation,
  documentId: string,
  pageId: string,
  point: Point2 | null,
  at?: NavLevel | null,
): LevelsMenu {
  const current = viewAt(nav, documentId, pageId, point)
  const level = current && levelOf(nav, current, at)
  if (!current || !level)
    return {
      reason: NO_LEVEL,
      current: null,
      level: null,
      discipline: null,
      aspect: GENERAL_ASPECT,
      below: null,
      above: null,
      levels: [],
      disciplines: [],
      aspects: [],
    }
  const discipline = current.discipline
  const aspect = current.aspect ?? GENERAL_ASPECT
  // The next different drawing (LG19): a level with a view of the discipline other than this one.
  const other = nav.list.levels.filter((each) =>
    viewsOf(nav, each, discipline, current).some((view) => view.key !== current.key),
  )
  const below = [...other].reverse().find((each) => each.order < level.order) ?? null
  const above = other.find((each) => each.order > level.order) ?? null
  const disciplines = new Map<string | null, LevelView[]>()
  for (const view of viewsOf(nav, level, null, current)) {
    const list = disciplines.get(view.discipline)
    if (list) list.push(view)
    else disciplines.set(view.discipline, [view])
  }
  const aspects = [
    ...new Set(
      viewsOf(nav, level, discipline, current).map((view) => view.aspect ?? GENERAL_ASPECT),
    ),
  ].sort((a, b) => (a === GENERAL_ASPECT ? -1 : b === GENERAL_ASPECT ? 1 : 0))
  return {
    reason: null,
    current,
    level,
    discipline,
    aspect,
    below,
    above,
    levels: [...nav.list.levels].reverse().map((each) => ({
      level: each,
      views: viewsOf(nav, each, discipline, current),
      relation: each.order > level.order ? 'above' : each.order < level.order ? 'below' : 'this',
    })),
    disciplines: [...disciplines.entries()].map(([each, views]) => ({ discipline: each, views })),
    aspects,
  }
}

/** Real mm per paper mm of a view: its fit's, else its scale label's; null when unknown. */
function ratioOf(fit: ViewFit | undefined, view: LevelView): number | null {
  return fit?.scale ?? fit?.expectedScale ?? scaleOfText(view.view.scale ?? '')?.ratio ?? null
}

/** A view chosen for a spot, with where on its page the spot lands. */
export interface ChosenView {
  view: LevelView
  fit: ViewFit | undefined
  /** Page mm of the target to centre on. */
  pointMm: Point2
  /** `spot`: the grid spot inside the view; `nearest`: its box's nearest point; `centre`: no spot. */
  kept: 'spot' | 'nearest' | 'centre'
}

/** Of `candidates`, the view for grid spot `spot` (grid mm, or null) as the file comment says. */
export function chooseView(
  nav: LevelNavigation,
  candidates: readonly LevelView[],
  spot: Point2 | null,
): ChosenView | null {
  if (!candidates.length) return null
  const placed = candidates.map((view) => {
    const fit = nav.fits.fit(view.documentId, view.view.entryId)
    const toView = fit && fit.status !== 'unaligned' ? gridToView(fit) : null
    const pointMm = spot && toView ? toView(spot) : null
    return { view, fit, pointMm, ratio: ratioOf(fit, view) }
  })
  const finest = (a: (typeof placed)[number], b: (typeof placed)[number]) =>
    (a.ratio ?? Number.POSITIVE_INFINITY) - (b.ratio ?? Number.POSITIVE_INFINITY)
  const covering = placed
    .filter((each) => each.pointMm && boxContains(each.view.view.boxMm, each.pointMm))
    .sort(finest)
  if (covering[0])
    return {
      view: covering[0].view,
      fit: covering[0].fit,
      pointMm: covering[0].pointMm as Point2,
      kept: 'spot',
    }
  const overall = (each: (typeof placed)[number]) => (each.view.coverage === 'partial' ? 1 : 0)
  const mapped = placed.filter((each) => each.pointMm)
  if (mapped.length) {
    const off = (each: (typeof placed)[number]) =>
      distance(clampToBox(each.view.view.boxMm, each.pointMm as Point2), each.pointMm as Point2)
    const best = [...mapped].sort((a, b) => overall(a) - overall(b) || off(a) - off(b))[0]
    return {
      view: best.view,
      fit: best.fit,
      pointMm: clampToBox(best.view.view.boxMm, best.pointMm as Point2),
      kept: 'nearest',
    }
  }
  const best = [...placed].sort((a, b) => overall(a) - overall(b) || finest(b, a))[0]
  return {
    view: best.view,
    fit: best.fit,
    pointMm: boxCenter(best.view.view.boxMm),
    kept: 'centre',
  }
}

/** What a jump asks for; each absent value is the current view's. */
export interface JumpRequest {
  /** A level id, or a step to the nearest level below or above with a view of the discipline. */
  level?: string | 'down' | 'up'
  /** A discipline; null: views of no discipline. */
  discipline?: string | null
  aspect?: string
  /** One view (`documentId|entryId`): the spot is kept on it, else its nearest point. */
  view?: string
  /** A sheet number: the jump goes to that sheet's view (a match line). */
  sheet?: string
  /** The spot to keep, page mm of the place's page; default the place's centre. */
  atMm?: Point2
  /**
   * Narrows a level, discipline or aspect jump's candidates at `levelName` (a stitched plan goes on
   * to the group of its kind, `stitchStepViews`); none left: all of them.
   */
  narrow?: (views: readonly LevelView[], levelName: string) => readonly LevelView[]
}

/** Where a jump lands. */
export interface JumpTarget {
  place: NavPlace
  view: LevelView
  kept: ChosenView['kept']
  /** The level the jump went to (one of the view's, LG19), to be remembered as `NavLevel`. */
  levelId: string | null
}

/** The jump from `from` that `request` asks for, or the refusal in words. */
export function jumpTarget(
  nav: LevelNavigation,
  from: NavPlace,
  request: JumpRequest,
  at?: NavLevel | null,
  /** A menu already computed for this same place and remembered level. */
  preparedMenu?: LevelsMenu,
): JumpTarget | { refusal: string } {
  const spotMm = request.atMm ?? from.centerMm
  const current = viewAt(nav, from.documentId, from.pageId, spotMm)
  const menu = current
    ? (preparedMenu ?? levelsMenu(nav, from.documentId, from.pageId, spotMm, at))
    : null
  let wantedLevel: string | null = null
  let candidates: LevelView[]
  if (request.view) {
    const view = nav.list.view(...(splitKey(request.view) as [string, string]))
    if (!view) return { refusal: 'That view is not in the drawing index.' }
    candidates = [view]
  } else if (request.sheet) {
    const wanted = fold(request.sheet)
    const onSheet = placedViews(nav).filter(
      (view) => fold(view.sheetNumber) === wanted && isCurrentView(nav, view),
    )
    if (!onSheet.length) return { refusal: `No plan view of ${request.sheet} is at a level.` }
    const atLevel = current ? onSheet.filter((view) => view.levelId === current.levelId) : []
    candidates = atLevel.length ? atLevel : onSheet
  } else {
    if (!current || !menu?.level) return { refusal: NO_LEVEL }
    const level =
      request.level === 'down'
        ? menu.below
        : request.level === 'up'
          ? menu.above
          : request.level
            ? (nav.list.levels.find((each) => each.id === request.level) ?? null)
            : menu.level
    if (!level)
      return {
        refusal:
          request.level === 'down'
            ? `No level below ${menu.level.name} has a ${disciplineLabel(menu.discipline).toLowerCase()} view`
            : request.level === 'up'
              ? `No level above ${menu.level.name} has a ${disciplineLabel(menu.discipline).toLowerCase()} view`
              : 'That level is not in the level list.',
      }
    wantedLevel = level.id
    const discipline = request.discipline !== undefined ? request.discipline : menu.discipline
    candidates = ofAspect(viewsOf(nav, level, discipline, current), request.aspect ?? menu.aspect)
    // A step goes to another drawing (LG19), never back to the typical floor shown.
    if (request.level === 'down' || request.level === 'up') {
      const others = candidates.filter((view) => view.key !== current.key)
      if (others.length) candidates = others
      else
        candidates = viewsOf(nav, level, discipline, current).filter(
          (view) => view.key !== current.key,
        )
    }
    if (!candidates.length)
      return { refusal: `${level.name} has no ${disciplineLabel(discipline).toLowerCase()} view.` }
    const narrowed = request.narrow?.(candidates, level.name)
    if (narrowed?.length) candidates = [...narrowed]
  }
  const fromFit = current ? nav.fits.fit(current.documentId, current.view.entryId) : undefined
  const toGrid = fromFit && fromFit.status !== 'unaligned' ? viewToGrid(fromFit) : null
  const spot = toGrid ? toGrid(spotMm) : null
  const chosen = chooseView(nav, candidates, spot)
  if (!chosen) return { refusal: 'No view to go to.' }
  return {
    place: {
      documentId: chosen.view.documentId,
      pageId: chosen.view.pageId,
      centerMm: chosen.pointMm,
      zoom: keptZoom(nav, from.zoom, current, chosen.view),
    },
    view: chosen.view,
    kept: chosen.kept,
    // The level asked for; else the level shown now where the view is at it too; else its lowest.
    levelId:
      wantedLevel ??
      (menu?.level && chosen.view.levelIds.includes(menu.level.id)
        ? menu.level.id
        : chosen.view.levelId),
  }
}

const splitKey = (key: string): [string, string] => {
  const at = key.indexOf('|')
  return [key.slice(0, at), key.slice(at + 1)]
}

/** The zoom on `to` that keeps the real zoom of `zoom` on `from` (unchanged where unknown). */
export function keptZoom(
  nav: LevelNavigation,
  zoom: number,
  from: LevelView | null,
  to: LevelView,
): number {
  if (!from || from.key === to.key) return zoom
  const transform = viewTransformBetween(
    nav.fits,
    nav.links,
    { documentId: from.documentId, viewId: from.view.entryId },
    { documentId: to.documentId, viewId: to.view.entryId },
  )
  if (transform && transform.scale > 0) return zoom / transform.scale
  const a = ratioOf(nav.fits.fit(from.documentId, from.view.entryId), from)
  const b = ratioOf(nav.fits.fit(to.documentId, to.view.entryId), to)
  return a && b ? (zoom * b) / a : zoom
}

/** The match line under `point` on a page that names another sheet (within `toleranceMm`). */
export function matchLineAt(
  nav: LevelNavigation,
  documentId: string,
  pageId: string,
  point: Point2,
  toleranceMm: number,
): IndexedPageMatchLine | null {
  const index = nav.indexes.find((each) => each.documentId === documentId)
  let best: IndexedPageMatchLine | null = null
  let bestMm = toleranceMm
  for (const line of index?.matchLines ?? []) {
    if (line.pageId !== pageId || !line.sheet) continue
    const off = pointSegmentDistance(point, line.a, line.b)
    if (off <= bestMm) {
      best = line
      bestMm = off
    }
  }
  return best
}

// ── For the agent ────────────────────────────────────────────────────────────────────────────

/** A grid spot ("D/5") in grid mm, or the refusal. */
export function gridSpotOf(nav: LevelNavigation, text: string): Point2 | { refusal: string } {
  const names = parseGridSpot(text)
  if (!names) return { refusal: `“${text}” is no grid spot; name two gridlines, as "D/5".` }
  if (!nav.fits.grid) return { refusal: 'The project has no grid yet (get_view_fit).' }
  const point = gridPoint(nav.fits.grid, names[0], names[1])
  return point ?? { refusal: `The project grid has no crossing ${names.join('/')}.` }
}

/** What `findViews` filters by; each absent value takes every view. */
export interface ViewFilter {
  /** A level's id, name or alias. */
  level?: string
  discipline?: string
  /** A view kind (plan, rcp) or plan type (framing, foundation, …). */
  kind?: string
  aspect?: string
  /** A grid spot in grid mm: only the views covering it. */
  at?: Point2
}

/** The current views matching `filter`, with where the spot lands on each that covers it. */
export function findViews(
  nav: LevelNavigation,
  filter: ViewFilter,
): { view: LevelView; level: ListedLevel; atMm: Point2 | null }[] {
  const level = filter.level ? levelOfName(nav.list.levels, filter.level) : null
  if (filter.level && !level) return []
  const kind = fold(filter.kind)
  const out: { view: LevelView; level: ListedLevel; atMm: Point2 | null }[] = []
  const listed = new Set<string>()
  for (const each of nav.list.levels) {
    if (level && each.id !== level.id) continue
    for (const view of each.views) {
      if (!isCurrentView(nav, view)) continue
      // A typical floor once, at its lowest level, unless a level is asked for (LG19).
      if (!level && listed.has(view.key)) continue
      listed.add(view.key)
      if (filter.discipline && view.discipline !== filter.discipline) continue
      if (filter.aspect && (view.aspect ?? GENERAL_ASPECT) !== filter.aspect) continue
      if (kind && fold(view.view.kind) !== kind && fold(view.view.planType) !== kind) continue
      let atMm: Point2 | null = null
      if (filter.at) {
        const fit = nav.fits.fit(view.documentId, view.view.entryId)
        const toView = fit && fit.status !== 'unaligned' ? gridToView(fit) : null
        atMm = toView ? toView(filter.at) : null
        if (!atMm || !boxContains(view.view.boxMm, atMm)) continue
      }
      out.push({ view, level: each, atMm })
    }
  }
  return out
}
