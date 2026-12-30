/**
 * The page-to-page transform `compare_grids` reports (improvement log IL-72): the similarity
 * (offset, uniform scale, turn; no mirror) that best maps one page's grid crossings onto another's,
 * least squares, with its residual, fitted as `link_sheets` fits two sheets (`fitSheetToSheet`).
 * Pure: grids as `readGrids` reads them (page mm) in, PDF points out.
 */
import { capList } from '../../agent/core/paging'
import { gridCrossingsOf } from '../drawing/compare-grids'
import type { GridsResult } from '../drawing/grids'
import { fitSheetToSheet } from '../project/sheet-links'
import { MM_PER_POINT } from '../../units/paper'
import { round } from './define'

/** Crossing misses listed per transform at most. */
const MISSES_LISTED = 40

/** One page's grids as compare_grids read them. */
export interface GridTransformPage {
  pageId: string
  grids: GridsResult
  /** Real mm per paper mm, or null. */
  ratio: number | null
}

/** The transform from `from`'s points to `to`'s, as reported; null with fewer than two shared crossings. */
export function gridTransformOut(from: GridTransformPage, to: GridTransformPage) {
  const crossings = (page: GridTransformPage) =>
    gridCrossingsOf(page.grids).map((c) => ({
      at: c.at,
      point: { x: c.point.x / MM_PER_POINT, y: c.point.y / MM_PER_POINT },
    }))
  const fit = fitSheetToSheet(crossings(from), crossings(to))
  if (!fit) return null
  const [a, b, c, d, e, f] = fit.transform
  const r6 = (v: number) => Number(v.toFixed(6)) || 0
  // A miss in real mm on `to` (its scale), when it has one.
  const real = (pt: number) =>
    to.ratio === null ? undefined : round(pt * MM_PER_POINT * to.ratio, 1)
  const worst = fit.missesPt.reduce((m, v) => Math.max(m, v), 0)
  return {
    from: from.pageId,
    to: to.pageId,
    offset: { x: round(e, 2), y: round(f, 2) },
    scale: Number(fit.scale.toPrecision(6)),
    rotationDeg: round(fit.rotationDeg, 3),
    transform: { a: r6(a), b: r6(b), c: r6(c), d: r6(d), e: r6(e), f: r6(f) },
    crossings: fit.pairs.length,
    residualPt: round(fit.residualPt, 2),
    worstPt: round(worst, 2),
    ...(to.ratio !== null ? { residualMm: real(fit.residualPt), worstMm: real(worst) } : {}),
    misses: capList(fit.pairs, MISSES_LISTED).rows.map((pair, index) => ({
      at: [...pair.at],
      from: { x: round(pair.from.x, 2), y: round(pair.from.y, 2) },
      to: { x: round(pair.to.x, 2), y: round(pair.to.y, 2) },
      missPt: round(fit.missesPt[index], 2),
    })),
    ...(fit.pairs.length > MISSES_LISTED ? { missesCut: fit.pairs.length - MISSES_LISTED } : {}),
  }
}
