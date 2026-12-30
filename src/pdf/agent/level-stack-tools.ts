/**
 * The level stack for the agent: `level_stack { area, disciplines?, aspect? }` reports a project
 * area clipped from each level's covering plan view (`readLevelStack`), rows by level (highest
 * first), a cell per discipline with the view shown, its fit's quality and residual, the share of
 * the area it shows, the area's outline on its page in PDF points and the other views it could
 * show. `area` names a saved area (id or name) or a grid range ("C–E / 4–6", with `marginMm`), read
 * without saving it. Read only; `documentKind: 'any'`, registered app-wide with the set tools.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import type { ProjectArea } from '../../persistence/project-levels'
import { SET_DISCIPLINES, type SetDiscipline } from '../../persistence/set-disciplines'
import { AREAS, areaFromGrids, areaGridRange, areaNamed } from '../drawing-index/areas'
import { readLevelList } from '../drawing-index/level-list'
import { type AreaClip, readLevelStack } from '../drawing-index/level-stack'
import { readViewFits } from '../drawing-index/view-fits'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { round } from './define'
import { drawingsFor } from './element-tools'
import { setIdField, type SetToolDeps, setTool } from './set-tools'

const PT_PER_MM = 72 / 25.4

const clipOut = (clip: AreaClip) => ({
  status: clip.status,
  ...(clip.view && {
    view: {
      documentId: clip.view.documentId,
      pageId: clip.view.pageId,
      viewId: clip.view.viewId,
      sheet: clip.view.sheetNumber,
      title: clip.view.title,
      aspect: clip.view.aspect,
      ...(clip.view.coverage && { coverage: clip.view.coverage }),
      ...(clip.view.scale !== null && { scale: Number(clip.view.scale.toPrecision(5)) }),
    },
  }),
  ...(clip.status === 'aligned' && {
    shows: round(clip.coverage, 2),
    fitQuality: clip.fitQuality,
    residualMm: clip.residualMm === null ? null : round(clip.residualMm, 1),
    // The area's outline on the page, PDF points (lower left).
    region: clip.regionMm!.map((p) => [round(p.x * PT_PER_MM, 1), round(p.y * PT_PER_MM, 1)]),
  }),
  reason: clip.reason,
  ...(clip.others.length && {
    others: clip.others.map((other) => ({
      sheet: other.sheetNumber,
      title: other.title,
      viewId: other.viewId,
      documentId: other.documentId,
    })),
  }),
})

const levelStack = (deps: SetToolDeps) =>
  setTool({
    name: 'level_stack',
    title: 'Level stack',
    description:
      "An area of the project followed through the levels (LG-6): the area (a polygon in project grid space) clipped from each level's covering plan view, rows by level (highest first), a cell per discipline. A cell's view is the finest-scale view of the level, discipline and aspect whose box holds the area (else the one showing most of it, shows < 1), fitted to the project grid (get_view_fit); unaligned: its plan is not fitted (fit_view); missing: no such plan at the level. region is the area's outline on the view's page in PDF points (lower left), to read or compare what lies inside it on each level; residualMm and fitQuality say how far the alignment may be off. area: a saved area's id or name (the project's areas, listed when none matches), or a grid range typed as \"C–E / 4–6\" grown by marginMm (default 1000 real mm), read without saving. aspect: the rows' aspect (general by default; rebar-bottom, rebar-top, pt, embeds, slab-edge, formwork or one of the user's list). disciplines: the columns (default every discipline with a plan at a level).",
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      area: z.string().min(1).describe('A saved area (id or name), or a grid range "C–E / 4–6".'),
      marginMm: z.number().finite().min(0).max(100_000).optional(),
      disciplines: z
        .array(z.enum(SET_DISCIPLINES as unknown as [SetDiscipline, ...SetDiscipline[]]))
        .min(1)
        .optional(),
      aspect: z.string().min(1).max(80).optional(),
    }),
    async run(host, input) {
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const set = drawings.set
      const fits = readViewFits(drawings.indexes, {
        findings: drawings.findings,
        grid: set?.grid,
        register: set?.sheets,
      })
      let area: ProjectArea | null = areaNamed(set?.areas, input.area)
      if (!area) {
        const typed = areaFromGrids(fits.grid, input.area, input.marginMm ?? AREAS.gridMarginMm)
        if ('refusal' in typed) {
          const saved = (set?.areas ?? []).map((each) => each.name)
          return agentRefusal(
            saved.length
              ? `No area “${input.area}” (the project's areas: ${saved.slice(0, 20).join(', ')}); or type a grid range: ${typed.refusal}`
              : `The project has no saved area “${input.area}”: ${typed.refusal}`,
          )
        }
        area = { id: 'typed', name: typed.source, polygon: typed.polygon }
      }
      const list = readLevelList(drawings.indexes, {
        findings: drawings.findings,
        register: set?.sheets,
        members: set?.members,
        aspects: aspectListFor(drawingTagsStore().getSnapshot()),
        levels: set?.levels,
        rejectedLevels: set?.rejectedLevels,
        levelShifts: set?.levelShifts,
      })
      if (!list.levels.length)
        return agentRefusal('No levels: no plan view names a level (list_sheets with withViews).')
      const stack = readLevelStack(area, {
        list,
        fits,
        ...(input.disciplines && { disciplines: input.disciplines }),
        ...(input.aspect && { aspect: input.aspect }),
      })
      const counts = { aligned: 0, unaligned: 0, missing: 0 }
      for (const row of stack.rows)
        for (const clip of Object.values(row.cells)) if (clip) counts[clip.status] += 1
      return agentOk({
        ...(set && { setId: set.documentId }),
        area: {
          id: area.id,
          name: area.name,
          ...(area.tags?.length && { tags: area.tags }),
          grids: areaGridRange(fits.grid, area.polygon),
          polygonMm: area.polygon.map((p) => [round(p.x, 0), round(p.y, 0)]),
        },
        disciplines: stack.disciplines,
        counts,
        rows: stack.rows.map((row) => ({
          level: row.level.name,
          levelId: row.level.id,
          aspect: row.aspect,
          ...(row.aspects.length > 1 && { aspects: row.aspects }),
          cells: Object.fromEntries(
            stack.disciplines.flatMap((discipline) => {
              const clip = row.cells[discipline]
              return clip ? [[discipline, clipOut(clip)]] : []
            }),
          ),
        })),
        ...(drawings.notIndexed.length && { notIndexed: drawings.notIndexed }),
      })
    },
  })

/** The level stack tool over `deps`. */
export function createLevelStackTools(deps: SetToolDeps): AnyAgentTool[] {
  return [levelStack(deps)] as AnyAgentTool[]
}
