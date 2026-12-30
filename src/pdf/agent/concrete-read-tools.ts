/**
 * The readers for concrete (follow-up D6), read only:
 *
 * - `read_walls`: each wall run of a plan (wall bodies joined into centerline runs of one
 *   thickness, `../drawing/room-outputs.ts`) with its thickness and length in real mm at the
 *   resolver's scale (C5, the scale report in the answer) and a height from the levels (the
 *   project's level list, `../drawing-index/level-list.ts`).
 * - `read_footings`: the footing schedule's rows matched to their marks on the plans (the drawing
 *   index's elements, `../drawing-index/elements.ts`), with sizes; rows with no plan mark and plan
 *   marks with no row listed apart.
 *
 * Both give `confidence`, `reasons` and `needsReview` (C3), page their list with `limit`, `cursor`,
 * `nextCursor`, `total`, `truncated` (C2), and answer `needsIndex` for what the drawing index has
 * not read, never starting or waiting on a run (C4). The pure parts are `./concrete-readers.ts`.
 * `documentKind: 'any'` set tools, registered with the app's set tools (`./read-entry.ts`) and the
 * headless runner's (`./headless.ts`); not in the in-app PDF core, found by tool search.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, documentIdInput } from '../../agent/core/define'
import { cappedList, listPage, pagingInput } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { roomOutputs } from '../drawing/room-outputs'
import { regionPage } from '../drawing/regions'
import { drawingElements, indexChecks } from '../drawing-index/elements'
import { readLevelList } from '../drawing-index/level-list'
import { storedGridLinesOf } from '../drawing-index/regions-pass'
import type { DrawingIndexService } from '../drawing-index/service'
import { boxInput, boxOut, scaleInput, viewRef } from './area-input'
import {
  footingReadings,
  type UnscheduledMark,
  viewLevelAt,
  wallHeightOf,
  wallReadings,
  wallsByThickness,
} from './concrete-readers'
import { prepareArea } from './drawing-tools'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { pageTargetOf } from './document-read-tools'
import { drawingsFor } from './element-tools'
import { ELEMENT_INDEX_PASSES, needsIndexOf, needsIndexOfUnindexed } from './index-needs'
import { largestView } from './outline-framing-tools'
import { keeps, minConfidenceField, reviewNote, reviewSummary } from './review'
import { scaleAgrees, scaleNote, scaleReport } from './scale-resolver'
import { sizeUnreadWarning } from './schedule-conditions'
import { setIdField, setTool, type SetToolDeps } from './set-tools'
import { targetDocumentIdOf } from './target-index'

/** What `needsIndex` asks of the index service: the run going that covers a want. */
type Covering = Pick<DrawingIndexService, 'covering'>

/** `service` when it can name the run going (a headless runner's may not), else null. */
const coveringOf = (service: unknown): Covering | null =>
  service && typeof (service as Partial<Covering>).covering === 'function'
    ? (service as Covering)
    : null

const documentIdField = documentIdInput('A PDF (default the one on screen).')

/** The unscheduled plan marks `read_footings` lists at most (`unmatched.marksTotal` past it). */
const MAX_UNMATCHED_MARKS = 100

// ── read_walls ───────────────────────────────────────────────────────────────────────────────

const readWallsTool = (deps: SetToolDeps, service: Covering | null) =>
  setTool({
    name: 'read_walls',
    title: 'Read walls',
    description:
      'The walls of a plan for a concrete takeoff (W5), read only: each wall run (two parallel faces, poché or lines, 75 to 600 mm apart at the scale, pieces in line joined, door openings bridged) as a centerline in PDF points with its thickness, length (door openings included), openingLength and netLength in real mm, and a height from the levels: "height" (mm) as given, else "levels" { base, top } (level names or aliases of project_levels), else the plan view\'s level up to the next level above (floor to floor; the wall may stop under a slab or beam, so medium at best). With a height: faceAreaM2 (net length × height) and volumeM3 (× thickness). Each run has a confidence high, medium or low with reasons (shorter-than-twice-thickness: a jamb, column or tread; short-run; thick-for-a-wall; floor-to-floor; levels-in-doubt; no-levels; plan-at-no-level; scale-sources-disagree); low ones stay listed, counted in needsReview ("minConfidence" filters, "leftOut" counts). Longest first, paged ("limit", "cursor"; "total", "nextCursor", "truncated"); "byThickness" sums every run. Without view or region the largest view of the page is read. Needs a scale (the user\'s calibration first; "scale" says which, the others found and whether they agree). Heights need the drawing index (levels and views): "needsIndex" names the pass, nothing is started. Reads only: create_measurement makes markups (a PDF tool: on a project it needs the Sheets tab of the project).',
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      setId: setIdField,
      pageId: drawingPageInput.optional(),
      view: viewRef.optional(),
      region: boxInput.optional().describe('Only this part of the page, in PDF points.'),
      scale: scaleInput.optional(),
      height: z.number().positive().max(100_000).optional().describe('Wall height, real mm'),
      levels: z
        .strictObject({ base: z.string().min(1).max(100), top: z.string().min(1).max(100) })
        .optional()
        .describe(
          'The height between two levels of the project (names or aliases, project_levels).',
        ),
      minConfidence: minConfidenceField,
      // C2: the shared paging (`limit`, `cursor`; `total`, `truncated`, `nextCursor`).
      ...pagingInput(100, 500),
    }),
    async run(host, input) {
      // C1: the shared page resolver; a project's id with a register sheet reads its revision.
      const found = await pageTargetOf(deps.reader, host, input.documentId, input.pageId)
      if ('refusal' in found) return agentRefusal(found.refusal)
      const { target } = found
      const source = drawingSource(target)
      const page = await pageOf(source, found.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const view = input.view ?? (input.region ? undefined : (await largestView(source, page))?.id)
      const prepared = await prepareArea(
        source,
        {
          pageId: page.id,
          ...(view !== undefined ? { view } : {}),
          ...(input.region ? { region: input.region } : {}),
          ...(input.scale !== undefined ? { scale: input.scale } : {}),
        },
        'paths',
      )
      if (typeof prepared === 'string') return agentRefusal(prepared)
      const { scale } = prepared
      if (!scale)
        return agentRefusal(
          `${page.label} has no scale here: give "scale", or set one (set_page_scales, a PDF tool: on a project it needs the Sheets tab of the project), then read the walls again.`,
        )
      const linework = prepared.page.linework
      if (!linework || linework.tooDense)
        return agentRefusal('The page is too dense to read its walls: give a view or region.')
      const area = prepared.area ?? { minX: 0, minY: 0, maxX: page.widthMm, maxY: page.heightMm }
      const ratio = scale.ratio
      const gridLines = await storedGridLinesOf(prepared.page.document, page.id).catch(() => [])
      const read = regionPage({
        runs: prepared.page.text.runs,
        linework,
        views: [{ boxMm: area }],
        ratioAt: () => ratio,
        gridLines,
        callouts: false,
        openings: false,
      })
      if (!read)
        return agentRefusal('The page is too dense to read its walls: give a view or region.')
      const runs =
        roomOutputs(read, { pageId: page.id, footprint: false, viewIndices: [0] }).views[0]
          ?.wallRuns ?? []
      // The height: given, else from the project's levels (the index's level list).
      const notes: string[] = []
      let needsIndex: ReturnType<typeof needsIndexOf> = null
      let list: Parameters<typeof wallHeightOf>[0]['list'] = []
      let at: { levelId: string; discipline: string | null } | null = null
      if (input.height === undefined) {
        const drawings = await drawingsFor(deps, host, {
          documentId: target.documentId,
          ...(input.setId ? { setId: input.setId } : {}),
        })
        if ('refusal' in drawings) notes.push(`No height from the levels: ${drawings.refusal}`)
        else {
          const set = drawings.set
          const levelList = readLevelList(drawings.indexes, {
            findings: drawings.findings,
            ...(set?.sheets ? { register: set.sheets } : {}),
            ...(set?.members ? { members: set.members } : {}),
            ...(set?.levels ? { levels: set.levels } : {}),
            ...(set?.rejectedLevels ? { rejectedLevels: set.rejectedLevels } : {}),
            ...(set?.levelShifts ? { levelShifts: set.levelShifts } : {}),
          })
          list = levelList.levels
          const placed = levelList.levels.flatMap((level) =>
            level.views.map((each) => ({
              documentId: each.documentId,
              pageId: each.pageId,
              boxMm: each.view.boxMm,
              levelId: each.levelId,
              discipline: each.discipline,
            })),
          )
          at = viewLevelAt(placed, targetDocumentIdOf(target, page.id), page.id, {
            x: (area.minX + area.maxX) / 2,
            y: (area.minY + area.maxY) / 2,
          })
          if ((!at || !list.length) && drawings.notIndexed.length)
            needsIndex = needsIndexOf(
              service,
              drawings.notIndexed.map((each) => ({
                documentId: each.documentId,
                pageIds: null,
                passes: ['sheet', 'views', 'levels'],
              })),
            )
        }
      }
      const height = wallHeightOf({
        ...(input.height !== undefined ? { input: input.height } : {}),
        ...(input.levels ? { levels: input.levels } : {}),
        list,
        at,
      })
      if (typeof height === 'string') return agentRefusal(height)
      const walls = wallReadings(runs, height, scaleAgrees(scale))
      const review = reviewSummary(walls)
      const kept = walls.filter((wall) => keeps(wall.confidence, input.minConfidence))
      const paged = listPage(kept, input, 'read_walls')
      if (typeof paged === 'string') return agentRefusal(paged)
      if (!walls.length)
        notes.push(
          'No wall runs were read here (two parallel faces 75 to 600 mm apart at the scale): check the scale, or give the view of the plan.',
        )
      if (height.heightMm === null && !needsIndex)
        notes.push(
          'No height: give "height" or "levels" { base, top } (project_levels lists them), or place the plan at its level (project_levels).',
        )
      const note = reviewNote(review, 'wall runs')
      if (note) notes.push(note)
      const disagree = scaleNote(scale)
      if (disagree) notes.push(disagree)
      return agentOk<Record<string, unknown>>({
        documentId: target.documentId,
        pageId: page.id,
        sheet: page.label,
        ...(view !== undefined ? { view } : {}),
        area: boxOut(area),
        scale: scaleReport(scale),
        height: {
          value: height.heightMm,
          from: height.from,
          ...(height.base ? { base: height.base } : {}),
          ...(height.top ? { top: height.top } : {}),
          confidence: height.confidence,
          reasons: height.reasons,
        },
        needsReview: review.needsReview,
        byConfidence: review.byConfidence,
        byThickness: wallsByThickness(walls),
        leftOut: walls.length - kept.length,
        walls: paged.rows,
        ...paged.page,
        ...(needsIndex ? { needsIndex } : {}),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

// ── read_footings ────────────────────────────────────────────────────────────────────────────

const readFootingsTool = (deps: SetToolDeps, service: Covering | null) =>
  setTool({
    name: 'read_footings',
    title: 'Read footings',
    description:
      'The footings of the project for a concrete takeoff (W5), read only: each footing mark of the footing schedules the drawing index reads, its row (sheet, title, row index, the cells by header) matched to its marks on the plans (tags of the mark on sheets of the schedule\'s discipline, outside sections, details and the schedule itself), with its size in real mm (width, length and depth from the schedule, or a diameter; sizeText as written; varies: sides written as words) and planMarks (the count at one scale: a key plan is not counted twice) with places (sheet, pageId, at in PDF points; a tag drawn as a stack of boxes, column type / mark / top of footing elevation, gives the place columnType and topOfFooting { text, elevationMm }, and the footing topsOfFooting; at most 20 each, placesTotal past it). "matched" is true when a row has a plan mark. "unmatched": rows (schedule marks with no plan mark) and marks (plan marks of the schedule\'s family, F12 beside F1 to F10, that no row lists, at most 100 with marksTotal past it; also listed as footings with status unscheduled). Each footing has a confidence high, medium or low with reasons (no-schedule-row, no-plan-mark, no-size, size-partial, no-depth, size-varies, size-unread: the size cell is filled but not read whole, named in warnings; count-differs: the schedule\'s quantity differs from the marks); low ones stay listed and are counted in needsReview ("minConfidence" filters). "pageId": only footings marked on that plan (rows marked elsewhere move to unmatched.rows); "marks" filters. By mark, paged ("limit", "cursor"; "total", "nextCursor", "truncated"). PDFs of the project not indexed yet are named in "needsIndex" (passes tables and tags), nothing is started. Reads only: conditions_from_schedule { schedule: "footing" } makes the conditions.',
    effect: 'read',
    input: z.strictObject({
      documentId: z
        .string()
        .min(1)
        .optional()
        .describe('Only this PDF of the project (default every PDF of the project).'),
      setId: setIdField,
      pageId: drawingPageInput
        .optional()
        .describe('A plan: only the footings marked on it (with documentId when not on screen).'),
      marks: z.array(z.string().min(1).max(50)).min(1).max(500).optional(),
      minConfidence: minConfidenceField,
      // C2: the shared paging (`limit`, `cursor`; `total`, `truncated`, `nextCursor`).
      ...pagingInput(100, 500),
    }),
    async run(host, input) {
      let pageIds: Set<string> | null = null
      if (input.pageId !== undefined) {
        // C1: the shared page resolver; a project's id with a register sheet reads its revision.
        const found = await pageTargetOf(deps.reader, host, input.documentId, input.pageId)
        if ('refusal' in found) return agentRefusal(found.refusal)
        const page = await pageOf(drawingSource(found.target), found.pageId)
        if (typeof page === 'string') return agentRefusal(page)
        pageIds = new Set([page.id])
      }
      const drawings = await drawingsFor(deps, host, {
        ...(input.documentId ? { documentId: input.documentId } : {}),
        ...(input.setId ? { setId: input.setId } : {}),
      })
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const { indexes, findings } = drawings
      const elements = drawingElements(indexes, findings)
      const unscheduled: UnscheduledMark[] = indexChecks(indexes, findings)
        .filter((check) => check.kind === 'unscheduled-tag' && check.elementKind === 'footing')
        .map((check) => ({
          mark: check.mark ?? '',
          documentId: check.documentId,
          pageId: check.pageId,
          atMm: check.atMm,
        }))
        .filter((tag) => tag.mark)
      const sheetOf = (documentId: string, pageId: string) =>
        indexes
          .find((index) => index.documentId === documentId)
          ?.sheets?.find((sheet) => sheet.pageId === pageId)?.sheetNumber ?? null
      const { footings, unmatched } = footingReadings({
        elements,
        unscheduled,
        sheetOf,
        pageIds,
        marks: input.marks ?? null,
      })
      const review = reviewSummary(footings)
      const kept = footings.filter((footing) => keeps(footing.confidence, input.minConfidence))
      const paged = listPage(kept, input, 'read_footings')
      if (typeof paged === 'string') return agentRefusal(paged)
      const needsIndex = needsIndexOfUnindexed(service, drawings.notIndexed, ELEMENT_INDEX_PASSES)
      const notes: string[] = []
      if (!elements.some((element) => element.elementKind === 'footing' && element.schedule))
        notes.push(
          'No footing schedule was read in the indexed PDFs: find it (find_text "FOOTING SCHEDULE"), read it with read_table, or classify the table (get_index_issues).',
        )
      const note = reviewNote(review, 'footings')
      if (note) notes.push(note)
      // RY8: a size cell filled but not read whole is never silent.
      const warnings = footings.flatMap((footing) =>
        footing.sizeUnread ? [sizeUnreadWarning('Footing', footing.mark, footing.sizeUnread)] : [],
      )
      return agentOk<Record<string, unknown>>({
        ...(warnings.length ? { warnings } : {}),
        ...(pageIds ? { pageId: [...pageIds][0] } : {}),
        needsReview: review.needsReview,
        byConfidence: review.byConfidence,
        matched: footings.filter((footing) => footing.matched).length,
        leftOut: footings.length - kept.length,
        footings: paged.rows,
        ...paged.page,
        unmatched: {
          rows: unmatched.rows,
          // C2: the first 100, with marksTotal past it.
          ...cappedList('marks', unmatched.marks, MAX_UNMATCHED_MARKS),
        },
        ...(needsIndex ? { needsIndex } : {}),
        ...(notes.length ? { notes } : {}),
      })
    },
  })

/**
 * `read_walls` and `read_footings` over the set tools' `deps` (D6, W5); `service` names the index
 * run going in `needsIndex` (absent: none).
 */
export function createConcreteReadTools(deps: SetToolDeps, service?: unknown): AnyAgentTool[] {
  const covering = coveringOf(service)
  return [readWallsTool(deps, covering), readFootingsTool(deps, covering)] as AnyAgentTool[]
}
