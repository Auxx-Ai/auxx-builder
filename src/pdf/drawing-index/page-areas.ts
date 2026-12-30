/**
 * The areas the drawing index reads a page's grids and levels in (`analysis.ts`: the whole page,
 * then each view, as read_grids and read_levels read them by default), with their scale, as pure
 * functions of the page's views and text, so a worker computes the same variants as the main
 * thread's `prepareArea` (`../agent/drawing-tools.ts`, which uses the same helpers). Worker-safe: no
 * store, reader or agent import.
 *
 * A sheet file's page has no calibrations (a page's calibrations are records of the project's
 * sheet, never of its file), so the scale is the view's, else the one scale text in the area.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { roundDecimals } from '../../units/numbers'
import { MM_PER_POINT } from '../../units/paper'
import { boxCenter, boxContains } from '../drawing/frame'
import type { DrawingView } from '../drawing/views'
import { scaleTextMatches } from '../measure/scale-text'
import type { PageArea } from './page-passes'
import { areaVariant } from './passes'

/**
 * A view's box as the readers take it: to PDF points rounded to 0.01 pt and back (the agent tools'
 * `mmToPt` and `pointToMm`), so the area and its variant are those of `prepareArea`.
 */
export function viewAreaMm(box: PdfBox): PdfBox {
  const mm = (value: number) => roundDecimals(value / MM_PER_POINT, 2) * MM_PER_POINT
  const [ax, bx] = [mm(box.minX), mm(box.maxX)]
  const [ay, by] = [mm(box.minY), mm(box.maxY)]
  return {
    minX: Math.min(ax, bx),
    minY: Math.min(ay, by),
    maxX: Math.max(ax, bx),
    maxY: Math.max(ay, by),
  }
}

/** The one scale written in `area` (the page when null), or null (none, or several). */
export function textScaleIn(
  area: PdfBox | null,
  runs: readonly PdfTextRun[],
): { ratio: number; source: 'scale-text' } | null {
  const inArea = area ? runs.filter((run) => boxContains(area, boxCenter(run.boxMm))) : runs
  const named = scaleTextMatches(inArea)
  return named.length === 1 ? { ratio: named[0].ratio, source: 'scale-text' } : null
}

/** The grids and levels areas of a sheet file's page with `views` (see the file comment). */
export function sheetFileAreas(
  views: readonly DrawingView[],
  runs: readonly PdfTextRun[],
): { grids: PageArea[]; levels: PageArea[] } {
  const grids: PageArea[] = []
  const levels: PageArea[] = []
  for (const view of [undefined, ...views]) {
    const area = view ? viewAreaMm(view.boxMm) : null
    if (area && (area.maxX - area.minX < 1e-3 || area.maxY - area.minY < 1e-3)) continue
    const scale = view?.scale?.ratio
      ? { ratio: view.scale.ratio, source: 'view' as const }
      : textScaleIn(area, runs)
    grids.push({ variant: areaVariant(area, scale, null), area, scale })
    levels.push({ variant: areaVariant(area, scale?.ratio ?? null), area, scale })
  }
  return { grids, levels }
}
