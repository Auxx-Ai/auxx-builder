/**
 * Changes inside an area between levels for the agent: `area_changes { area, discipline? }` reads
 * the area's semantic timeline (`../drawing-index/area-changes.ts`): per discipline the levels
 * upward, runs with no change, each changed level with its changes (walls, slab outline and
 * thickness, openings, steps, columns that do not stack or change size) and a place to go to.
 *
 * The area is a saved project area (by name or id; `ProjectDocument.areas`, LG-6's), a polygon in
 * project grid mm, or a grid range ("C–E/4–6"). The clips are LG-6's level stack's (`areaClips`,
 * read as `levelClipsOf`): a saved area keeps its id. Walls are read from each
 * view's painted paths (the page's linework, `pdf-content`), the rest from the drawing index. The
 * visual diff (clouds) is the stack's: it renders pages and is not run here. Read only;
 * `documentKind: 'any'`, registered app-wide with the set tools.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import type { Point2 } from '../../geometry/vec2'
import type { PageLinework } from '../../integrations/pdf/linework'
import { levelOfName } from '../../persistence/project-levels'
import { SET_DISCIPLINES, type SetDiscipline } from '../../persistence/set-disciplines'
import {
  type AreaLevelClip,
  type AreaTimeline,
  areaTimeline,
  levelClipsOf,
} from '../drawing-index/area-changes'
import { areaLevelReading, gridRangePolygon } from '../drawing-index/area-readings'
import { drawingElements } from '../drawing-index/elements'
import type { DocumentIndex } from '../drawing-index/index-view'
import { readLevelList } from '../drawing-index/level-list'
import { areaClips } from '../drawing-index/level-stack'
import { readViewFits } from '../drawing-index/view-fits'
import { round } from './define'
import { drawingSource } from './drawing-source'
import { drawingsFor, type Drawings } from './element-tools'
import { setIdField, type SetToolDeps, setTool } from './set-tools'

const PT_PER_MM = 72 / 25.4

/** Pages whose linework is read for walls at most per call. */
const MAX_WALL_PAGES = 60

/** The area a call names, in grid mm, or a refusal. */
export function areaOfInput(
  drawings: Pick<Drawings, 'set'>,
  grid: Parameters<typeof gridRangePolygon>[0] | null,
  input: { area?: string; polygon?: Point2[]; grids?: string; marginMm?: number },
): { id?: string; name: string; polygon: Point2[] } | string {
  const given = [input.area, input.polygon, input.grids].filter((v) => v !== undefined).length
  if (given !== 1)
    return 'Name one of area (a project area), polygon (grid mm) or grids ("C–E/4–6").'
  if (input.polygon) return { name: 'Area', polygon: input.polygon }
  if (input.grids !== undefined) {
    if (!grid) return 'There is no project grid to read a grid range on (get_view_fit).'
    const polygon = gridRangePolygon(grid, input.grids, input.marginMm ?? 0)
    if (!polygon)
      return `No grid range “${input.grids}” on the project grid (two ranges of two families, "C–E/4–6").`
    return { name: input.grids, polygon }
  }
  const wanted = input.area!.trim().toUpperCase()
  const areas = drawings.set?.areas ?? []
  const found = areas.find(
    (area) => area.id === input.area || area.name.trim().toUpperCase() === wanted,
  )
  if (!found)
    return areas.length
      ? `No project area “${input.area}”: ${areas.map((area) => area.name).join(', ')}.`
      : `The project has no areas yet (LG-6); give polygon (grid mm) or grids ("C–E/4–6").`
  return {
    id: found.id,
    name: found.name,
    polygon: found.polygon.map((p) => ({ x: p.x, y: p.y })),
  }
}

/** What a run reads besides the drawings: each clip's linework, or null (walls not read). */
export type AreaLinework = (clip: AreaLevelClip) => Promise<PageLinework | null>

/** The area's clips and timelines over `drawings` (the tool's work, apart from its input). */
export async function areaChangesOf(
  drawings: Pick<Drawings, 'set' | 'indexes' | 'findings'>,
  area: { id?: string; name: string; polygon: Point2[] },
  options: { disciplines?: readonly SetDiscipline[]; linework?: AreaLinework } = {},
): Promise<{
  clips: AreaLevelClip[]
  timelines: AreaTimeline[]
  grid: ReturnType<typeof readViewFits>['grid']
}> {
  const set = drawings.set
  const context = {
    findings: drawings.findings,
    ...(set && {
      register: set.sheets,
      members: set.members,
      levels: set.levels,
      rejectedLevels: set.rejectedLevels,
      levelShifts: set.levelShifts,
    }),
  }
  const list = readLevelList(drawings.indexes, context)
  const fits = readViewFits(drawings.indexes, {
    findings: drawings.findings,
    ...(set && { grid: set.grid, register: set.sheets }),
  })
  const clips = levelClipsOf(
    areaClips(
      { id: area.id ?? 'area', name: area.name, polygon: area.polygon },
      { list, fits, ...(options.disciplines && { disciplines: options.disciplines }) },
    ),
  )
  const elements = drawingElements(drawings.indexes, drawings.findings)
  const levelOrder = (name: string) => levelOfName(list.levels, name)?.order ?? null
  const indexOf = new Map<string, DocumentIndex>(
    drawings.indexes.map((index) => [index.documentId, index]),
  )
  const readings = []
  for (const clip of clips) {
    const linework = options.linework ? await options.linework(clip).catch(() => null) : null
    readings.push(
      areaLevelReading(clip, indexOf.get(clip.view.documentId), { elements, levelOrder, linework }),
    )
  }
  return { clips, timelines: areaTimeline(area, readings, fits.grid), grid: fits.grid }
}

/** Each clip's page linework with painted paths through the reader, at most `MAX_WALL_PAGES`. */
function readerLinework(deps: SetToolDeps, host: AgentHostBase | null): AreaLinework {
  const sources = new Map<string, Promise<ReturnType<typeof drawingSource> | null>>()
  let pages = 0
  return async (clip) => {
    if (++pages > MAX_WALL_PAGES) return null
    const id = clip.view.documentId
    let source = sources.get(id)
    if (!source) {
      source = deps.reader
        .target(host, id)
        .then((target) => ('refusal' in target ? null : drawingSource(target)))
      sources.set(id, source)
    }
    const read = await source
    return read ? read.linework(clip.view.pageId, true) : null
  }
}

const pt = (p: Point2) => ({ x: round(p.x * PT_PER_MM, 1), y: round(p.y * PT_PER_MM, 1) })
const mm = (p: Point2) => ({ x: round(p.x, 0), y: round(p.y, 0) })

const pointInput = z.strictObject({ x: z.number().finite(), y: z.number().finite() })

const areaChanges = (deps: SetToolDeps) =>
  setTool({
    name: 'area_changes',
    title: 'Changes in an area between levels',
    description:
      'How an area (a core, a slab, a shaft) changes through the levels (LG-7): per discipline the levels upward with, for each, what differs from the level below inside the area, read from the drawing index through each plan view\'s fit to the project grid (get_view_fit): walls ending, starting, moved or thinner (from the views\' poché, read from the pages), the slab outline or thickness changed, openings added, closed or resized, slab steps added or gone (the regions pass, detect_regions), columns that stop, start (do not stack) or change size (the shapes pass and column tags, sizes from the column schedule at the level). "text" reads like "Core: as below L1–L8, wall on D ends at L9, opening added at D/5 at L10, ends at ROOF"; each step has its level and goTo (the sheet, page and point in PDF points to open, and the grid point). A kind not read on a level (a pass not run) is not compared there. The area: area (a saved project area by name or id), polygon (project grid mm, as get_view_fit\'s grid) or grids ("C–E/4–6", with marginMm). Per level the general plan view covering the area is used, the finest scale first; unaligned views are listed as not compared. discipline limits to one (default all). The visual linework diff (clouds) is shown in the level stack, not here.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      area: z.string().min(1).optional().describe('A project area, by name or id.'),
      polygon: z.array(pointInput).min(3).max(1000).optional().describe('Project grid mm.'),
      grids: z.string().min(3).optional().describe('A grid range, "C–E/4–6".'),
      marginMm: z.number().min(0).max(50_000).optional().describe('Around a grid range, real mm.'),
      discipline: z.enum(SET_DISCIPLINES).optional(),
      walls: z
        .boolean()
        .optional()
        .describe('Read walls from the pages (default true; false is quicker).'),
    }),
    async run(host, input) {
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const fits = readViewFits(drawings.indexes, {
        findings: drawings.findings,
        ...(drawings.set && { grid: drawings.set.grid, register: drawings.set.sheets }),
      })
      const area = areaOfInput(drawings, fits.grid, input)
      if (typeof area === 'string') return agentRefusal(area)
      const run = await areaChangesOf(drawings, area, {
        ...(input.discipline && { disciplines: [input.discipline] }),
        ...(input.walls !== false && { linework: readerLinework(deps, host) }),
      })
      if (!run.clips.length)
        return agentRefusal(
          `No plan view at a level covers “${area.name}”${input.discipline ? ` in ${input.discipline}` : ''} (get_view_fit; the levels: the Drawing index’s Levels tab).`,
        )
      return agentOk({
        ...(drawings.set && { setId: drawings.set.documentId }),
        area: { name: area.name, polygonMm: area.polygon.map(mm) },
        levels: run.clips.map((clip) => ({
          level: clip.level.name,
          discipline: clip.discipline,
          sheet: clip.view.sheetNumber,
          view: clip.view.title ?? clip.view.viewId,
          fit: clip.transform ? (clip.fitQuality ?? 'unchecked') : 'unaligned',
        })),
        timelines: run.timelines.map((timeline) => ({
          discipline: timeline.discipline,
          text: timeline.text,
          steps: timeline.steps.map((step) => ({
            kind: step.kind,
            level: step.level.name,
            ...(step.fromLevel && { fromLevel: step.fromLevel.name }),
            text: step.text,
            ...(step.changes.length && {
              changes: step.changes.map((change) => ({
                kind: change.kind,
                text: change.text,
                gridMm: mm(change.gridMm),
              })),
            }),
            goTo: step.goTo && {
              documentId: step.goTo.documentId,
              pageId: step.goTo.pageId,
              sheet: step.goTo.sheetNumber,
              pointPt: pt(step.goTo.pageMm),
              gridMm: mm(step.goTo.gridMm),
            },
          })),
        })),
        ...(drawings.notIndexed.length && { notIndexed: drawings.notIndexed }),
      })
    },
  })

/** The area change tools over `deps`. */
export function createAreaChangeTools(deps: SetToolDeps): AnyAgentTool[] {
  return [areaChanges(deps)] as AnyAgentTool[]
}
