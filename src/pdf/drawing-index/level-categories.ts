/**
 * Takeoff categories from the levels and grids, planned for one PDF from its index, as plain data
 * its commands apply (`src/pdf/commands/view-categories.ts`):
 *
 * - **A Level category set** proposed from the level list: its values the levels, highest first
 *   (as a section reads), each view of the PDF at a level (`ViewTags.levelId`) giving that level to
 *   what is drawn in it, with no zone (`PdfZoneSet.byView`). A zone or a value set by hand still
 *   overrides (`model/category.ts`).
 * - **Aspect** and **Discipline** sets the same way: a plan's aspect (the aspect list's names;
 *   plans only, as `readViewTags` tags them) and each sheet's discipline (its whole page), so the
 *   Summary, the Markups List's filters and an estimate's lines and roles can take "Rebar top mat"
 *   quantities only from views of that aspect, or only the structural sheets'. Only the aspects
 *   found on the plans become values, in the aspect list's order.
 * - **Areas as zones:** each project area (LG14: in project grid space) mapped onto every fitted
 *   view at a level through the view's fit (`gridToView`), clipped to the view's box: "Core" on
 *   S-102 to S-112, so takeoff splits by it. Unaligned views and views the area misses get none.
 *
 * Key plans take no value (`isTaggedPlan`). Pure.
 */
import type { Point2 } from '../../geometry/vec2'
import { intersectRegion } from '../../geometry/regions'
import {
  levelValuesOf,
  type ProjectArea,
  type ProjectLevel,
} from '../../persistence/project-levels'
import { type ChoiceLevel, choiceLevelOf } from '../../persistence/project-levels-field'
import type { ListedLevel } from './level-list'
import {
  isSetDiscipline,
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
} from '../../persistence/set-disciplines'
import type { AreaZoneInput, ViewCategoryInput } from '../commands/view-categories'
import { type PdfViewTag, VIEW_TAG_SET_NAMES } from '../model/zone'
import { type AspectDef, BUILT_IN_ASPECTS } from './aspects'
import type { DocumentIndex } from './index-view'
import { gridToView, type ViewFitIndex } from './view-fits'
import { isTaggedPlan, type ViewTagIndex } from './view-tags'

/** The set the areas are placed in. */
export const AREAS_SET_NAME = 'Areas'

/** What the plans read besides the PDF's index. */
export interface LevelCategoryContext {
  /** The view tags, read with the level list (`readViewTags(…, { levels })`). */
  tags: ViewTagIndex
  /**
   * The level list, lowest first (`LevelList.levels`, or the saved levels). With its `views`, each view
   * gives every level it covers (PLV7); without, its level.
   */
  levels: readonly (Pick<ProjectLevel, 'id' | 'name' | 'order'> &
    Partial<Pick<ListedLevel, 'views' | 'saved' | 'elevations'>>)[]
  /** The aspect list in force. */
  aspects?: readonly AspectDef[]
  /** Only these pages (a Scope, `TFI2`); absent: every page. */
  pageIds?: ReadonlySet<string>
  /** A scope narrower than the tab: only the levels its views are at, not the whole list. */
  onlyLevelsInUse?: boolean
}

/**
 * The sheets of one index, or of the indexes of a view's pages (a project tab's sheet files), each
 * with its index.
 */
const indexSheets = (indexes: DocumentIndex | readonly DocumentIndex[]) =>
  ((Array.isArray(indexes) ? indexes : [indexes]) as readonly DocumentIndex[]).flatMap((index) =>
    (index.sheets ?? []).map((sheet) => ({ index, sheet })),
  )

/**
 * The Level, Aspect and Discipline sets by view for the PDF of `index` (see the file comment),
 * each with every value and the views that give one; a tag no view of the PDF has is left out
 * (`only` limits the tags). Several indexes: the pages of each (a project tab's sheet files).
 */
export function viewCategoryPlans(
  indexes: DocumentIndex | readonly DocumentIndex[],
  context: LevelCategoryContext,
  only: readonly PdfViewTag[] = ['level', 'aspect', 'discipline'],
): ViewCategoryInput[] {
  const aspects = context.aspects ?? BUILT_IN_ASPECTS
  const levelName = new Map(context.levels.map((level) => [level.id, level.name]))
  const aspectName = new Map(aspects.map((aspect) => [aspect.id, aspect.name]))
  const views: Record<PdfViewTag, ViewCategoryInput['views'][number][]> = {
    level: [],
    aspect: [],
    discipline: [],
  }
  const disciplines = new Set<string>()
  const coveredBy = new Map<string, readonly (string | null)[]>()
  for (const level of context.levels)
    for (const view of level.views ?? [])
      if (view.levelIds.length) coveredBy.set(view.key, view.levelIds)
  for (const { index, sheet } of indexSheets(indexes)) {
    if (context.pageIds && !context.pageIds.has(sheet.pageId)) continue
    const discipline = context.tags.sheet(index.documentId, sheet.entryId)?.discipline.value
    if (discipline && discipline in SET_DISCIPLINE_LABELS) {
      disciplines.add(discipline)
      views.discipline.push({
        pageId: sheet.pageId,
        name: SET_DISCIPLINE_LABELS[discipline as keyof typeof SET_DISCIPLINE_LABELS],
      })
    }
    for (const view of sheet.views ?? []) {
      if (view.kind === 'plan' && !isTaggedPlan(view)) continue
      const tags = context.tags.view(index.documentId, view.entryId)
      const box = { ...view.boxMm }
      // PLV7: lowest first; every level of a typical plan's range, its discipline with them (PLV12).
      const ids = coveredBy.get(`${index.documentId}|${view.entryId}`) ?? [tags?.levelId]
      const names = ids.flatMap((id) => (id ? (levelName.get(id) ?? []) : []))
      if (names.length)
        views.level.push({
          pageId: sheet.pageId,
          box,
          name: names[0]!,
          ...(names.length > 1 ? { names } : {}),
          ...(discipline && isSetDiscipline(discipline) ? { discipline } : {}),
        })
      const aspect = isTaggedPlan(view) ? tags?.aspect.value : null
      if (aspect)
        views.aspect.push({ pageId: sheet.pageId, box, name: aspectName.get(aspect) ?? aspect })
    }
  }
  const levelsInUse = new Set(views.level.flatMap((view) => view.names ?? [view.name]))
  const aspectsInUse = new Set(views.aspect.map((view) => view.name))
  const listedAspects = aspects.map((aspect) => aspect.name)
  const values: Record<PdfViewTag, string[]> = {
    // WB53: lowest first, so a wall's first level is its lowest; not as a section reads.
    level: [...context.levels]
      .sort((a, b) => a.order - b.order)
      .map((level) => level.name)
      .filter((name) => !context.onlyLevelsInUse || levelsInUse.has(name)),
    // TFI5: only what a plan names; an aspect no longer on the list still has its views' value.
    aspect: [
      ...listedAspects.filter((name) => aspectsInUse.has(name)),
      ...[...aspectsInUse].filter((name) => !listedAspects.includes(name)),
    ],
    discipline: SET_DISCIPLINES.filter((each) => disciplines.has(each)).map(
      (each) => SET_DISCIPLINE_LABELS[each],
    ),
  }
  return only
    .filter((tag) => views[tag].length)
    .map((tag) => ({
      tag,
      setName: VIEW_TAG_SET_NAMES[tag],
      values: values[tag],
      views: views[tag],
      ...(tag === 'level' ? { levels: choiceLevelsOf(context.levels) } : {}),
    }))
}

/** What each listed level's choice knows of it (PLV18): saved or proposed, with its elevations. */
function choiceLevelsOf(
  levels: LevelCategoryContext['levels'],
): Readonly<Record<string, ChoiceLevel>> {
  const list = levels.map((level) => ({
    ...(level.saved ? levelValuesOf(level.saved) : {}),
    id: level.id,
    name: level.name,
    order: level.order,
    ...(level.elevations ? { elevations: level.elevations } : {}),
    ...(level.saved?.mergedFrom ? { mergedFrom: level.saved.mergedFrom } : {}),
  }))
  return Object.fromEntries(
    levels.map((level) => [
      level.name,
      choiceLevelOf(list, level.id, { saved: level.saved !== null && level.saved !== undefined }),
    ]),
  )
}

/** What the areas are placed with. */
export interface AreaZoneContext {
  fits: ViewFitIndex
  tags: ViewTagIndex
  /** Only views of these disciplines (`SetDiscipline`); absent: every discipline. */
  disciplines?: readonly string[]
  /** Only these pages (a Scope, `TFI2`); absent: every page. */
  pageIds?: ReadonlySet<string>
}

/** An area's outline on a view smaller than this (page mm²) is no zone. */
const MIN_AREA_MM2 = 1e-6

/** Twice a ring's signed area. */
const twiceArea = (ring: readonly Point2[]) =>
  ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length]
    return sum + p.x * q.y - q.x * p.y
  }, 0)

/** A ring's points with its closing point (the first again, as an overlay gives it) left out. */
const openRing = (ring: readonly Point2[]) => {
  const points = ring.map(({ x, y }) => ({ x, y }))
  const [first, last] = [points[0], points.at(-1)]
  if (points.length > 3 && first && last && first.x === last.x && first.y === last.y) points.pop()
  return points
}

/**
 * The zones of `areas` on the fitted views at a level of the PDF of `index` (see the file comment):
 * per area and view, the area's polygon through the fit, clipped to the view's box, as a filled
 * region's loops (each piece's outline and its holes). Views in sheet order, areas in their order.
 * Several indexes: the pages of each.
 */
export function areaZonePlans(
  indexes: DocumentIndex | readonly DocumentIndex[],
  areas: readonly ProjectArea[],
  context: AreaZoneContext,
): AreaZoneInput[] {
  const zones: AreaZoneInput[] = []
  if (!areas.length) return zones
  for (const { index, sheet } of indexSheets(indexes)) {
    if (context.pageIds && !context.pageIds.has(sheet.pageId)) continue
    for (const view of sheet.views ?? []) {
      if (!isTaggedPlan(view)) continue
      const tags = context.tags.view(index.documentId, view.entryId)
      if (!tags?.levelId) continue
      if (context.disciplines && !context.disciplines.includes(tags.discipline ?? '')) continue
      const fit = context.fits.fit(index.documentId, view.entryId)
      const toView = fit ? gridToView(fit) : null
      if (!toView) continue
      const { minX, minY, maxX, maxY } = view.boxMm
      const frame = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ]
      const where = [sheet.sheetNumber, view.title].filter(Boolean).join(' · ')
      for (const area of areas) {
        const shell = area.polygon.map(toView)
        const areaMm2 = Math.abs(twiceArea(shell)) / 2
        if (shell.length < 3 || areaMm2 <= MIN_AREA_MM2) continue
        const pieces = intersectRegion({ shell, holes: [], areaMm2 }, frame)
        const loops = pieces.flatMap((piece) => [piece.shell, ...piece.holes])
        if (!loops.length) continue
        zones.push({
          pageId: sheet.pageId,
          name: area.name,
          loops: loops.map(openRing),
          where: where || sheet.pageId,
        })
      }
    }
  }
  return zones
}
