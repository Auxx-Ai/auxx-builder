/**
 * Levels and views across a project's drawings: `project_levels` reports the level list (names,
 * aliases, elevations per discipline, the views at each by discipline and aspect), `find_views` the
 * current views by their tags or those covering a grid spot ("D/5"), and `goto_view` opens one as
 * the Levels group of the scene toolbar does: the finest view covering the spot in the aspect asked
 * for, at the same real zoom, the place left on Back's stack. Read from the drawing index
 * (`readLevelNavigation`); `goto_view` needs the PDF app (`levelNavigator`). `documentKind: 'any'`,
 * registered app-wide with the set tools.
 *
 * `goto_view { asOfIssue }`: the view chosen as above, shown in a new Sheets tab of the project
 * showing the set as that issue left it (its sheet at the revision in force then, read-only); the
 * answer says `readOnly: true`. A sheet first issued later is refused.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { capList, cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import type { Point2 } from '../../geometry/vec2'
import { isSetDiscipline, SET_DISCIPLINES } from '../../persistence/set-disciplines'
import {
  issueNamed,
  issueOrder,
  revisionIndexAsOf,
  revisionLabel,
} from '../../persistence/project-register'
import { openProjectSheets } from '../../shell/project-sheets-route'
import { projectRegister } from '../store/project-pages'
import { sheetToSheetLinks } from '../../persistence/set-findings'
import { aspectName } from '../drawing-index/aspects'
import {
  EVIDENCE_READERS,
  elevationText,
  LEVEL_SPREAD_MM,
  LEVEL_TAG_MATCH_MM,
  type LevelEvidence,
  type LevelView,
  type ListedLevel,
  listSuggestionLevels,
} from '../drawing-index/level-list'
import type { PdfBox } from '../../integrations/pdf'
import { type LevelDecisions, levelMergeSuggestions } from '../../persistence/level-merge'
import {
  chooseView,
  findViews,
  gridSpotOf,
  isCurrentView,
  keptZoom,
  type LevelNavigation,
  readLevelNavigation,
  viewAt,
} from '../drawing-index/level-navigation'
import { levelNavigator } from '../drawing-index/level-navigator'
import { viewToGrid } from '../drawing-index/view-fits'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { round } from './define'
import { drawingsFor, type Drawings } from './element-tools'
import { type IndexWant, needsIndexOf } from './index-needs'
import { drawingIndexService } from '../drawing-index/service-lending'
import type { DocumentIndex } from '../drawing-index/index-view'
import { setIdField, type SetToolDeps, setTool } from './set-tools'

const PT_PER_MM = 72 / 25.4

/** Views listed by `find_views` at most. */
const MAX_VIEWS_LISTED = 200

/** Readings listed as one elevation's provenance at most. */
const MAX_PROVENANCE = 5

const aspects = () => aspectListFor(drawingTagsStore().getSnapshot())

/** The level navigation of `drawings` (also `copy_takeoff`'s level targets, PL10). */
export function navigationOf(drawings: Drawings): LevelNavigation {
  const set = drawings.set
  return readLevelNavigation(drawings.indexes, {
    findings: drawings.findings,
    register: set?.sheets,
    members: set?.members,
    aspects: aspects(),
    levels: set?.levels,
    rejectedLevels: set?.rejectedLevels,
    levelShifts: set?.levelShifts,
    grid: set?.grid,
    links: sheetToSheetLinks(set?.sheetLinks),
  })
}

const pointOut = (point: Point2) => ({
  x: round(point.x * PT_PER_MM, 1),
  y: round(point.y * PT_PER_MM, 1),
})

const viewOut = (nav: LevelNavigation, view: LevelView, atMm?: Point2 | null) => {
  const fit = nav.fits.fit(view.documentId, view.view.entryId)
  return {
    documentId: view.documentId,
    pageId: view.pageId,
    sheet: view.sheetNumber,
    view: view.view.id,
    title: view.view.title,
    discipline: view.discipline,
    aspect: view.aspect,
    coverage: view.coverage,
    scale: view.view.scale,
    fit: fit ? fit.status : null,
    ...(fit?.residualMm != null && { fitResidualMm: round(fit.residualMm, 1) }),
    ...(atMm && { at: pointOut(atMm) }),
  }
}

const boxOut = (box: PdfBox) => ({
  minX: round(box.minX * PT_PER_MM, 1),
  minY: round(box.minY * PT_PER_MM, 1),
  maxX: round(box.maxX * PT_PER_MM, 1),
  maxY: round(box.maxY * PT_PER_MM, 1),
})

const evidenceOut = (each: LevelEvidence) => ({
  documentId: each.documentId,
  pageId: each.pageId,
  sheet: each.sheetNumber,
  box: boxOut(each.boxMm),
  text: each.text,
  reader: each.reader,
  confidence: each.confidence,
  elevationMm: round(each.elevationMm, 0),
})

/**
 * One elevation of a level with its provenance (the readings of its source, the highest
 * confidence first) and, where readings of its discipline (any reader) differ from it beyond the
 * tolerance (`LEVEL_SPREAD_MM`; `LEVEL_TAG_MATCH_MM` for slab tags), the conflict: the values read.
 */
export function elevationOut(level: ListedLevel, each: ListedLevel['elevations'][number]) {
  const rank = { high: 0, medium: 1, low: 2 } as const
  const ofDiscipline = (level.evidence ?? []).filter(
    (reading) => (reading.discipline ?? 'other') === each.discipline,
  )
  const readers = EVIDENCE_READERS[each.source] ?? []
  const behind = ofDiscipline
    .filter((reading) => readers.includes(reading.reader))
    .sort((a, b) => rank[a.confidence] - rank[b.confidence])
  const off = ofDiscipline.filter(
    (reading) =>
      Math.abs(reading.elevationMm - each.elevationMm) >
      (reading.reader === 'slab-tag' ? LEVEL_TAG_MATCH_MM : LEVEL_SPREAD_MM),
  )
  return {
    discipline: each.discipline,
    elevation: elevationText(each.elevationMm),
    elevationMm: round(each.elevationMm, 0),
    source: each.source,
    ...(behind.length && { provenance: capList(behind, MAX_PROVENANCE).rows.map(evidenceOut) }),
    ...(behind.length > MAX_PROVENANCE && { moreProvenance: behind.length - MAX_PROVENANCE }),
    ...(off.length && {
      conflict: {
        elevationsMm: [...new Set(off.map((reading) => round(reading.elevationMm, 0)))].sort(
          (a, b) => a - b,
        ),
        ...cappedList('readings', off, MAX_PROVENANCE, evidenceOut),
      },
    }),
  }
}

const levelOut = (nav: LevelNavigation, level: ListedLevel, discipline?: string) => {
  const views = level.views.filter(
    (view) => (!discipline || view.discipline === discipline) && isCurrentView(nav, view),
  )
  return {
    id: level.id,
    name: level.name,
    aliases: level.aliases,
    order: level.order,
    status: level.status,
    elevations: level.elevations.map((each) => elevationOut(level, each)),
    views: views.map((view) => viewOut(nav, view)),
    ...(level.checks.length && { checks: level.checks }),
    ...(level.mergedFrom?.length && {
      mergedFrom: level.mergedFrom.map((merge) => ({ id: merge.id, name: merge.name })),
    }),
  }
}

const disciplineInput = z
  .string()
  .min(1)
  .optional()
  .describe(`A discipline: ${SET_DISCIPLINES.join(', ')}.`)

const parseDiscipline = (value: string | undefined): string | undefined | { refusal: string } => {
  if (value === undefined) return undefined
  const folded = value.trim().toLowerCase().replace(/\s+/g, '-')
  return isSetDiscipline(folded)
    ? folded
    : { refusal: `“${value}” is no discipline (${SET_DISCIPLINES.join(', ')}).` }
}

/** An aspect by its id or name ("rebar-top", "Rebar top mat"), or the refusal. */
function parseAspect(value: string | undefined): string | undefined | { refusal: string } {
  if (value === undefined) return undefined
  const wanted = value.trim().toLowerCase()
  const found = aspects().find(
    (aspect) => aspect.id === wanted || aspect.name.toLowerCase() === wanted,
  )
  return found
    ? found.id
    : {
        refusal: `“${value}” is no aspect (${aspects()
          .map((aspect) => aspect.id)
          .join(', ')}).`,
      }
}

// ── project_levels ───────────────────────────────────────────────────────────────────────────────

const getLevels = (deps: SetToolDeps) =>
  setTool({
    name: 'project_levels',
    title: 'Project levels',
    description:
      "The project's level list as the drawing index reads it (LG-2), lowest first: each level's id, name, aliases, order, status (proposed, saved, confirmed), elevations per discipline (a section's, a level table's under a LEVEL or ELEV header, slab tags or the user's; a level without a structural elevation whose structural plans have no spot elevations read says so in elevationNote, and needsIndex names the spots pass for those pages; provenance: the readings behind it, each with documentId, pageId, sheet, box in PDF points, text, reader (level-table, level-tag, slab-tag) and confidence; conflict: readings of that discipline differing beyond the tolerance, to check before using the elevation), the levels merged into it (mergedFrom) and its plan views (sheet, view id, title, discipline, aspect, coverage overall or partial, scale, fit to the project grid); mergeSuggestions: pairs of levels that look like one floor named two ways (B8 and P8, merge_levels after asking the user). discipline limits the views to one discipline. find_views filters views by tag or grid spot; goto_view opens one.",
    effect: 'read',
    input: z.strictObject({ setId: setIdField, discipline: disciplineInput }),
    async run(host, input) {
      const discipline = parseDiscipline(input.discipline)
      if (typeof discipline === 'object') return agentRefusal(discipline.refusal)
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const nav = navigationOf(drawings)
      const spots = spotsMissing(drawings.indexes, nav.list.levels)
      const needsIndex = needsIndexOf(drawingIndexService(), spots.wants)
      return agentOk({
        ...(drawings.set && { setId: drawings.set.documentId }),
        levels: nav.list.levels.map((level) => ({
          ...levelOut(nav, level, discipline),
          ...(spots.sheets.has(level.id) && {
            elevationNote: `No structural elevation yet: the spots pass has not run on ${spots.sheets.get(level.id)!.join(', ')}, whose slab spots give it (needsIndex).`,
          }),
        })),
        unplaced: nav.list.unplaced.length,
        ...(needsIndex && { needsIndex }),
        ...mergeSuggestionsOut(nav, drawings.set),
        ...(drawings.notIndexed.length && { notIndexed: drawings.notIndexed }),
      })
    },
  })

/**
 * The structural plans whose spots pass has not run, of the levels with no structural elevation
 * (RY11): their slab spots would give it. Per document the pages (a `needsIndex` want each), per
 * level the sheets named. An index without `spotPages` (made by hand) is taken as read.
 */
export function spotsMissing(
  indexes: readonly DocumentIndex[],
  levels: readonly ListedLevel[],
): { wants: IndexWant[]; sheets: Map<string, string[]> } {
  const read = new Map<string, Set<string> | null>()
  for (const index of indexes)
    if (!read.has(index.documentId))
      read.set(index.documentId, index.spotPages ? new Set(index.spotPages) : null)
  const pages = new Map<string, Set<string>>()
  const sheets = new Map<string, string[]>()
  for (const level of levels) {
    if (level.elevations.some((each) => each.discipline === 'structural')) continue
    for (const view of level.views) {
      const structural =
        view.discipline === 'structural' ||
        view.view.planType === 'framing' ||
        view.view.planType === 'foundation'
      const done = read.get(view.documentId)
      if (!structural || !done || done.has(view.pageId)) continue
      let ids = pages.get(view.documentId)
      if (!ids) pages.set(view.documentId, (ids = new Set()))
      ids.add(view.pageId)
      const named = view.sheetNumber ?? view.view.title ?? view.view.id
      const list = sheets.get(level.id) ?? []
      if (!list.includes(named)) sheets.set(level.id, [...list, named])
    }
  }
  return {
    wants: [...pages].map(([documentId, ids]) => ({
      documentId,
      pageIds: [...ids],
      passes: ['spots'],
    })),
    sheets,
  }
}

/** The pairs of levels that look like one, for merge_levels. */
function mergeSuggestionsOut(
  nav: LevelNavigation,
  project:
    | (LevelDecisions & { dismissedLevelMerges?: readonly (readonly string[])[] })
    | null
    | undefined,
) {
  const found = levelMergeSuggestions(
    listSuggestionLevels(nav.list),
    project?.dismissedLevelMerges,
    project ?? {},
  )
  return found.length
    ? {
        mergeSuggestions: found.map(({ levels: [a, b], reason, text, detail }) => ({
          levels: [a.id, b.id],
          reason,
          text,
          detail,
        })),
      }
    : {}
}

// ── find_views ───────────────────────────────────────────────────────────────────────────────

const filterInput = {
  level: z.string().min(1).optional().describe('A level: its id, name or an alias ("L5").'),
  discipline: disciplineInput,
  aspect: z
    .string()
    .min(1)
    .optional()
    .describe('An aspect by id or name (general, rebar-bottom, rebar-top, pt, …).'),
  at: z
    .string()
    .min(1)
    .optional()
    .describe('A grid spot, two gridlines ("D/5"): only views covering it.'),
}

const findViewsTool = (deps: SetToolDeps) =>
  setTool({
    name: 'find_views',
    title: 'Find views',
    description:
      'The plan views of the project\'s current revisions by their tags (LG-1): level (id, name or alias), discipline, kind (plan, rcp, or a plan type: floor, framing, foundation, finish, roof, enlarged) and aspect; with at (a grid spot, "D/5") only the views covering it, each with where the spot lies on its page (PDF points, lower left), through the view\'s fit to the project grid. Sheets the register lists as an earlier revision are left out.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      ...filterInput,
      kind: z.string().min(1).optional().describe('plan, rcp, or a plan type (framing, floor, …).'),
    }),
    async run(host, input) {
      const discipline = parseDiscipline(input.discipline)
      if (typeof discipline === 'object') return agentRefusal(discipline.refusal)
      const aspect = parseAspect(input.aspect)
      if (typeof aspect === 'object') return agentRefusal(aspect.refusal)
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const nav = navigationOf(drawings)
      let at: Point2 | undefined
      if (input.at) {
        const spot = gridSpotOf(nav, input.at)
        if ('refusal' in spot) return agentRefusal(spot.refusal)
        at = spot
      }
      const found = findViews(nav, {
        level: input.level,
        discipline,
        kind: input.kind,
        aspect,
        at,
      })
      if (input.level && !found.length && !nav.list.levels.length)
        return agentRefusal('The project has no levels yet (analyze_document, project_levels).')
      return agentOk({
        ...(drawings.set && { setId: drawings.set.documentId }),
        views: capList(found, MAX_VIEWS_LISTED).rows.map((each) => ({
          level: each.level.name,
          levelId: each.level.id,
          ...viewOut(nav, each.view, each.atMm),
        })),
        ...(found.length > MAX_VIEWS_LISTED && { more: found.length - MAX_VIEWS_LISTED }),
      })
    },
  })

// ── goto_view ────────────────────────────────────────────────────────────────────────────────

const gotoView = (deps: SetToolDeps) =>
  setTool({
    name: 'goto_view',
    title: 'Go to view',
    description:
      'Opens a plan view of the project for the user as the scene toolbar\'s Levels group does (LG-4). With asOfIssue (an issue\'s id or name, e.g. "100CD") the sheet opens in a new Sheets tab showing the set as that issue left it (the revision in force then), read-only (readOnly: true): the views at level in discipline and aspect (default: the shown view\'s discipline and aspect, else general; another member PDF opens in its tab), the finest scale covering the grid spot at ("D/5"; default the spot at the center of the view shown), else the overall view at its nearest point; the real zoom kept from the view shown (a 1/8" view after a 1/16" one shows the same building size). The place left is put on Back\'s stack (Alt ←). Needs the PDF app open; changes nothing.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      level: z.string().min(1).describe('A level: its id, name or an alias ("L5").'),
      discipline: disciplineInput,
      aspect: filterInput.aspect,
      at: filterInput.at,
      asOfIssue: z
        .string()
        .min(1)
        .optional()
        .describe('A project issue (id or name): show the view in the set as that issue left it.'),
    }),
    async run(host, input) {
      const navigator = levelNavigator()
      if (!navigator) return agentRefusal('Open the PDF app first: goto_view shows a view there.')
      const discipline = parseDiscipline(input.discipline)
      if (typeof discipline === 'object') return agentRefusal(discipline.refusal)
      const aspect = parseAspect(input.aspect)
      if (typeof aspect === 'object') return agentRefusal(aspect.refusal)
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const nav = navigationOf(drawings)
      const from = navigator.place()
      const current = from ? viewAt(nav, from.documentId, from.pageId, from.centerMm) : null
      const fromFit = current && nav.fits.fit(current.documentId, current.view.entryId)
      let spot: Point2 | null = null
      if (input.at) {
        const named = gridSpotOf(nav, input.at)
        if ('refusal' in named) return agentRefusal(named.refusal)
        spot = named
      } else if (from && fromFit?.transform) {
        spot = viewToGrid(fromFit)?.(from.centerMm) ?? null
      }
      const wantedDiscipline = discipline ?? current?.discipline ?? undefined
      const level = findViews(nav, { level: input.level })
      if (!level.length)
        return agentRefusal(`No current plan view is at “${input.level}” (project_levels).`)
      let candidates = level
        .map((each) => each.view)
        .filter((view) => !wantedDiscipline || view.discipline === wantedDiscipline)
      if (!candidates.length)
        return agentRefusal(
          `“${input.level}” has no ${wantedDiscipline} view (project_levels lists its views).`,
        )
      const wantedAspect = aspect ?? current?.aspect ?? 'general'
      const ofAspect = candidates.filter((view) => (view.aspect ?? 'general') === wantedAspect)
      if (ofAspect.length) candidates = ofAspect
      else if (aspect)
        return agentRefusal(
          `“${input.level}” has no ${aspectName(aspect, aspects())} view in that discipline.`,
        )
      const chosen = chooseView(nav, candidates, spot)
      if (!chosen) return agentRefusal('No view to go to.')
      const shown =
        from && current
          ? {
              documentId: chosen.view.documentId,
              pageId: chosen.view.pageId,
              centerMm: chosen.pointMm,
              zoom: keptZoom(nav, from.zoom, current, chosen.view),
            }
          : spot
            ? {
                documentId: chosen.view.documentId,
                pageId: chosen.view.pageId,
                centerMm: chosen.pointMm,
                zoom: from?.zoom ?? 1,
              }
            : {
                documentId: chosen.view.documentId,
                pageId: chosen.view.pageId,
                boxMm: chosen.view.view.boxMm,
              }
      // The set as issued, in a new Sheets tab of the project (read-only).
      if (input.asOfIssue) {
        const project = drawings.set
        const issue = project ? issueNamed(project.issues, input.asOfIssue) : undefined
        if (!project || !issue)
          return agentRefusal(`The project has no issue “${input.asOfIssue}”.`)
        const page = projectRegister(project).page(chosen.view.pageId)
        if (!page) return agentRefusal('That view is not on a sheet of the project’s register.')
        const index = revisionIndexAsOf(page.sheet, issueOrder(project), issue.id)
        if (index < 0)
          return agentRefusal(
            `${page.sheet.number} was first issued after ${issue.name}: it is not in that set.`,
          )
        const frame =
          'boxMm' in shown
            ? { region: shown.boxMm }
            : { view: { centerMm: shown.centerMm, zoom: shown.zoom ?? 1 } }
        const opened = openProjectSheets({
          projectId: project.documentId,
          filter: { asOfIssueId: issue.id },
          sheetId: page.sheet.id,
          newTab: 'tab',
          frame,
        })
        if (!opened) return agentRefusal('Open the PDF app first: goto_view shows a view there.')
        return agentOk({
          opened: viewOut(nav, chosen.view, chosen.pointMm),
          level: nav.list.levels.find((each) => each.id === chosen.view.levelId)?.name ?? null,
          asOfIssue: { id: issue.id, name: issue.name, date: issue.date },
          revision: revisionLabel(page.sheet, index),
          readOnly: true,
        })
      }
      navigator.jump(shown)
      return agentOk({
        opened: viewOut(nav, chosen.view, chosen.pointMm),
        level: nav.list.levels.find((each) => each.id === chosen.view.levelId)?.name ?? null,
        kept: chosen.kept,
        ...('zoom' in shown &&
          shown.zoom !== undefined && { zoom: Number(shown.zoom.toPrecision(4)) }),
      })
    },
  })

/** The level tools over `deps`. */
export function createLevelTools(deps: SetToolDeps): AnyAgentTool[] {
  return [getLevels(deps), findViewsTool(deps), gotoView(deps)] as AnyAgentTool[]
}
