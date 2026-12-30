/**
 * The matchers the set-wide search calls, behind one module so the job, the walk, the section and
 * the agent tools name them once: the vector matcher of `SSR-1` (`makeTemplate`, `matchTemplate` in
 * `../drawing/visual-match.ts`, pure and worker-safe; it reads tags and groups near-misses with
 * `SSR-3`'s `markHits` and `groupNearMisses`) and the raster fallback of `SSR-6`
 * (`searchRasterPage`, `boxRasterTemplate` in `./raster-search.ts`, which render the page in gray
 * first, so they run from the walk, after the vector pages).
 */
export { makeTemplate, matchTemplate, type VisualMatchPage } from '../drawing/visual-match'
export { boxRasterTemplate, type RasterPageSource, searchRasterPage } from './raster-search'
