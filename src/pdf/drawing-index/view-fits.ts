/**
 * A fit per view: every plan view of the set fitted once to the project grid (`./project-grid.ts`),
 * a similarity from its page mm to the grid's real mm. Any view-to-view transform is then one
 * view's fit followed by the inverse of the other's (`viewToView`); navigation, overlays and the
 * level stack call that, or `viewTransformBetween`, which reads a saved sheet-to-sheet link first.
 * Pure.
 *
 * A view's fit (`ViewFit.status`):
 *
 * - **grid:** fitted on the crossings it names that the grid names too (`fitSheetTransform`: move,
 *   turn, uniform scale; least squares), with two or more; it stands with a residual of at most
 *   `VIEW_FITS.maxResidualMm` and, where the view's scale is read, a fitted scale within
 *   `scaleTolerance` of it.
 * - **crossing** (LG8's fallback): one crossing plus the view's scale, no turn; of the crossings,
 *   the one whose placement misses the others least, standing where the worst miss is at most
 *   `maxResidualMm` (a lone crossing has nothing to check it: no residual).
 * - **saved:** a fit finding (`FitFinding`): recorded on the view's entry, it is the fit as saved
 *   (a two-point pick, a fit confirmed); kept against its register sheet from another revision, it
 *   stands until the revision's own grid fit does, which then wins and keeps it as `previous`
 *   (refit on a new revision, "Projects in this design").
 * - **unaligned:** none of these; a two-point pick (`fitFromPicks`) saved as a fit
 *   (`withSavedFit`) aligns it.
 *
 * `quality` is good at a residual of at most `goodResidualMm` (25 mm, the `LG-3` acceptance), poor
 * above; null where nothing checks the fit. The residual is shown wherever the fit is used, so a
 * poor fit looks poor. A saved fit is measured in the saved project grid: saving the first fit
 * saves the grid in force too, as the project's `grid` (`withSavedFit`). A saved gridline's aliases
 * ("3A" for 3.5) are read as the line, so a view naming the line otherwise still fits.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import type { ProjectGrid as SavedProjectGrid } from '../../persistence/project-levels'
import type { ProjectSheet } from '../../persistence/project-register'
import {
  addFindings,
  classificationApplies,
  type ClassifiedEntry,
  deleteFindings,
  type FindingInput,
  type FitFinding,
  type FitMethod,
  type FitPair,
  type SetFinding,
  type SetSheetLink,
  type SetSheetToSheetLink,
  foldViewNumber,
  SHEET_VIEW_MATCH_PT,
} from '../../persistence/set-findings'
import { scaleOfText } from '../drawing/title-block'
import {
  applySheetTransform,
  composeSheetTransforms,
  fitSheetTransform,
  invertSheetTransform,
  type SheetToSheetFit,
  sheetTransformScale,
} from '../project/sheet-links'
import type { DocumentIndex, IndexedView } from './index-view'
import { LINKED_SHEETS, type SheetLinkCandidate } from './linked-sheets'
import {
  gridNameResolver,
  gridPoint,
  type ProjectGrid,
  type ProjectGridView,
  projectGridOf,
  savedGridOf,
} from './project-grid'
import { aspectName, type AspectDef } from './aspects'
import { isTaggedPlan, sheetKeyOf, type ViewTagIndex, viewTarget } from './view-tags'

/** Tolerances of a view's fit. */
export const VIEW_FITS = Object.freeze({
  /** A fit with a residual (real mm) at most this is good (the `LG-3` acceptance: 1"). */
  goodResidualMm: 25,
  /** A fit misses badly above this (real mm, 1'): it does not stand. */
  maxResidualMm: 300,
  /** The fitted scale may differ from the view's own by this share. */
  scaleTolerance: 0.05,
  /** A new revision's fit moved by more than this (real mm) is a What changed row. */
  movedMm: 25,
})

/** The affine of a fit (x' = a·x + c·y + e, y' = b·x + d·y + f), as sheet links save it. */
export type FitTransform = SetSheetLink['transform']

export type ViewFitStatus = 'grid' | 'crossing' | 'saved' | 'unaligned'

/** A crossing of the view the grid names too, and how far the fit puts it off, real mm. */
export interface ViewFitPair {
  at: [string, string]
  pageMm: Point2
  gridMm: Point2
  /** Null while the view is unaligned. */
  missMm: number | null
}

/** A view of a page, as the fits and the transforms between views name it. */
export interface ViewRef {
  documentId: string
  /** The view's entry id (`view:…`). */
  viewId: string
}

/** A plan view's fit to the project grid (see the file comment). */
export interface ViewFit extends ViewRef {
  pageId: string
  /** The reader's id on the page (`v1`). */
  readerViewId: string
  sheetNumber: string | null
  title: string | null
  boxMm: PdfBox
  status: ViewFitStatus
  /** How the transform in force was made; null when unaligned. */
  method: FitMethod | null
  /** Page mm of the view to the project grid's real mm; null when unaligned. */
  transform: FitTransform | null
  /** The view's crossings the grid names, with their misses through the fit. */
  pairs: ViewFitPair[]
  /** Root mean square of the misses, real mm; null: nothing to check. */
  residualMm: number | null
  worstMm: number | null
  /** Real mm per paper mm the fit gives, and the view's scale label's. */
  scale: number | null
  expectedScale: number | null
  /** The view's turn in the grid, degrees counterclockwise. */
  rotationDeg: number | null
  quality: 'good' | 'poor' | null
  /** The fit in words ("6 crossings", "one crossing (D/5) and the scale", why it is unaligned). */
  reason: string
  /** The saved fit in force (status `saved`), or null. */
  finding: FitFinding | null
  /** A saved fit of an earlier revision, kept while this revision's own fit stands. */
  previous: FitFinding | null
  /** What a saved fit of the view is written against (its entry, its register sheet). */
  target: ClassifiedEntry
}

/** Every plan view's fit of a set, with the project grid they are fitted to. */
export interface ViewFitIndex {
  grid: ProjectGrid | null
  fits: ViewFit[]
  fit(documentId: string, viewId: string): ViewFit | undefined
}

/** What the fits are read with besides the indexes. */
export interface ViewFitContext {
  findings?: readonly SetFinding[]
  /** The project's saved grid (`ProjectDocument.grid`): the grid in force where saved. */
  grid?: SavedProjectGrid | null
  /** The project's drawing register (`ProjectDocument.sheets`): saved fits follow its sheets. */
  register?: readonly ProjectSheet[]
}

const PT_PER_MM = 72 / 25.4

const keyOf = (ref: ViewRef) => `${ref.documentId}|${ref.viewId}`
const crossingKey = (a: string, b: string) => [a, b].sort().join('|')

/** The quality of a residual (see the file comment). */
export const fitQuality = (residualMm: number | null): ViewFit['quality'] =>
  residualMm === null ? null : residualMm <= VIEW_FITS.goodResidualMm ? 'good' : 'poor'

/** `pairs` with their misses through `transform`, and the residual and worst miss. */
function checked(pairs: readonly ViewFitPair[], transform: FitTransform | null) {
  if (!transform)
    return { pairs: pairs.map((pair) => ({ ...pair, missMm: null })), rms: null, worst: null }
  const out = pairs.map((pair) => {
    const at = applySheetTransform(transform, pair.pageMm)
    return { ...pair, missMm: Math.hypot(at.x - pair.gridMm.x, at.y - pair.gridMm.y) }
  })
  if (!out.length) return { pairs: out, rms: null, worst: null }
  const misses = out.map((pair) => pair.missMm)
  return {
    pairs: out,
    rms: Math.sqrt(misses.reduce((sum, miss) => sum + miss * miss, 0) / misses.length),
    worst: Math.max(...misses),
  }
}

const parts = (transform: FitTransform) => ({
  scale: sheetTransformScale(transform),
  rotationDeg: (Math.atan2(transform[1], transform[0]) * 180) / Math.PI,
})

/** The transform of one crossing and a scale, no turn: `page` lands on `grid`. */
const crossingTransform = (page: Point2, grid: Point2, ratio: number): FitTransform => [
  ratio,
  0,
  0,
  ratio,
  grid.x - ratio * page.x,
  grid.y - ratio * page.y,
]

type Derived = Pick<
  ViewFit,
  'status' | 'method' | 'transform' | 'pairs' | 'residualMm' | 'worstMm' | 'reason'
>

/** What every view's fit asks of the grid, kept for one reading of the fits. */
function gridAnswers(grid: ProjectGrid | null) {
  if (!grid) return null
  // A gridline named by one of its aliases is that line.
  const resolve = gridNameResolver(grid)
  const pairs = new Map<string, { key: string; at: Point2 | null }>()
  return {
    resolve,
    pair(a: string, b: string) {
      const id = `${a}\u0000${b}`
      let held = pairs.get(id)
      if (!held) {
        held = { key: crossingKey(a, b), at: gridPoint(grid, a, b) }
        pairs.set(id, held)
      }
      return held
    },
  }
}

/** A view's fit from its own grids (grid, crossing or unaligned; see the file comment). */
function deriveFit(
  view: IndexedView,
  grid: ReturnType<typeof gridAnswers>,
  ratio: number | null,
): Derived {
  const unaligned = (reason: string, pairs: ViewFitPair[] = []): Derived => ({
    status: 'unaligned',
    method: null,
    transform: null,
    pairs,
    residualMm: null,
    worstMm: null,
    reason,
  })
  const crossings = view.grids?.crossings ?? []
  if (!crossings.length) return unaligned('no grid crossings read')
  if (!grid) return unaligned('no project grid')
  const seen = new Set<string>()
  const pairs: ViewFitPair[] = crossings.flatMap((crossing) => {
    const a = grid.resolve(crossing.grids[0])
    const b = grid.resolve(crossing.grids[1])
    const { key, at } = grid.pair(a, b)
    if (!at || seen.has(key)) return []
    seen.add(key)
    return [{ at: [a, b], pageMm: { ...crossing.point }, gridMm: { ...at }, missMm: null }]
  })
  if (!pairs.length) return unaligned('no crossing the project grid names', pairs)
  let failed: string | null = null
  if (pairs.length >= 2) {
    const fit = fitSheetTransform(
      pairs.map((pair) => ({ sheet: pair.pageMm, design: pair.gridMm })),
    )
    if (fit) {
      const scaleOff = ratio !== null && Math.abs(fit.scale / ratio - 1) > VIEW_FITS.scaleTolerance
      if (fit.residualMm <= VIEW_FITS.maxResidualMm && !scaleOff) {
        const result = checked(pairs, fit.transform)
        // Two crossings fix a similarity exactly: nothing checks the fit.
        const lone = pairs.length === 2
        return {
          status: 'grid',
          method: 'grid',
          transform: fit.transform,
          pairs: result.pairs,
          residualMm: lone ? null : result.rms,
          worstMm: lone ? null : result.worst,
          reason: `${pairs.length} crossings`,
        }
      }
      failed = scaleOff
        ? `the grids fit at 1:${fit.scale.toFixed(0)} where the view’s scale is 1:${ratio!.toFixed(0)}`
        : `the grids fit to ${Math.round(fit.residualMm)} mm`
    }
  }
  if (ratio === null)
    return unaligned(failed ?? 'one crossing and no scale', checked(pairs, null).pairs)
  // One crossing and the scale, no turn: the crossing that misses the others least.
  let best: {
    transform: FitTransform
    result: ReturnType<typeof checked>
    pair: ViewFitPair
  } | null = null
  for (const pair of pairs) {
    const transform = crossingTransform(pair.pageMm, pair.gridMm, ratio)
    const result = checked(pairs, transform)
    if (!best || (result.worst ?? 0) < (best.result.worst ?? 0)) best = { transform, result, pair }
  }
  if (!best) return unaligned(failed ?? 'no crossing')
  const lone = pairs.length === 1
  if (!lone && (best.result.worst ?? 0) > VIEW_FITS.maxResidualMm)
    return unaligned(
      `${failed ?? 'the grids do not fit'}; one crossing and the scale miss by ${Math.round(best.result.worst ?? 0)} mm`,
      checked(pairs, null).pairs,
    )
  return {
    status: 'crossing',
    method: 'crossing',
    transform: best.transform,
    pairs: best.result.pairs,
    residualMm: lone ? null : best.result.rms,
    worstMm: lone ? null : best.result.worst,
    reason: `one crossing (${best.pair.at.join('/')}) and the scale`,
  }
}

/** A saved fit's transform (PDF points to grid mm) as page mm to grid mm. */
export const fitTransformFromPoints = (transform: FitTransform): FitTransform => [
  transform[0] * PT_PER_MM,
  transform[1] * PT_PER_MM,
  transform[2] * PT_PER_MM,
  transform[3] * PT_PER_MM,
  transform[4],
  transform[5],
]
/** A fit's transform (page mm to grid mm) as PDF points to grid mm, as a saved fit keeps it. */
export const fitTransformToPoints = (transform: FitTransform): FitTransform => [
  transform[0] / PT_PER_MM,
  transform[1] / PT_PER_MM,
  transform[2] / PT_PER_MM,
  transform[3] / PT_PER_MM,
  transform[4],
  transform[5],
]

/** The fit of a view on `finding` (status `saved`), checked against its own crossings. */
function savedFit(derived: Derived, finding: FitFinding, inherited: boolean): Derived {
  const transform = fitTransformFromPoints(finding.transform)
  const result = checked(derived.pairs, transform)
  const residual = result.pairs.length >= 2 ? result.rms : (finding.residualMm ?? null)
  const how =
    finding.method === 'points'
      ? 'points picked by hand'
      : finding.method === 'crossing'
        ? 'one crossing and the scale, saved'
        : 'grid crossings, saved'
  return {
    status: 'saved',
    method: finding.method,
    transform,
    pairs: result.pairs,
    residualMm: residual,
    worstMm: result.pairs.length >= 2 ? result.worst : null,
    reason: inherited ? `${how} on an earlier revision` : how,
  }
}

const scaleRatios = new Map<string, number | null>()
/** Real mm per paper mm of a scale's text, or null; a project writes few of them. */
function ratioOfScale(text: string | null | undefined): number | null {
  const scale = text ?? ''
  let ratio = scaleRatios.get(scale)
  if (ratio === undefined) {
    ratio = scaleOfText(scale)?.ratio ?? null
    if (scaleRatios.size >= 1000) scaleRatios.clear()
    scaleRatios.set(scale, ratio)
  }
  return ratio
}

/** The saved fits that apply to a view (`classificationApplies`), in the order saved. */
function savedFitsOver(saved: readonly FitFinding[]) {
  const byEntry = new Map<string, number[]>()
  const bySheet = new Map<string, number[]>()
  const add = (map: Map<string, number[]>, key: string, at: number) => {
    const list = map.get(key)
    if (list) list.push(at)
    else map.set(key, [at])
  }
  saved.forEach((finding, at) => {
    add(byEntry, `${finding.entry.documentId}|${finding.entry.entryId}`, at)
    if (finding.sheet) add(bySheet, finding.sheet.sheetId, at)
  })
  return (target: ClassifiedEntry): FitFinding[] => {
    const own = byEntry.get(`${target.documentId}|${target.entryId}`) ?? []
    const kept = target.sheet ? (bySheet.get(target.sheet.sheetId) ?? []) : []
    if (!own.length && !kept.length) return []
    return [...new Set([...own, ...kept])]
      .sort((a, b) => a - b)
      .map((at) => saved[at])
      .filter((finding) => classificationApplies(finding, target))
  }
}

/** The grids of a plan view as the project grid reads them, or null without crossings. */
const gridViewOf = (documentId: string, view: IndexedView): ProjectGridView | null =>
  view.grids?.crossings.length
    ? {
        key: `${documentId}|${view.entryId}`,
        crossings: view.grids.crossings,
        families: view.grids.families,
        ratio: ratioOfScale(view.scale),
      }
    : null

/** The grids of every tagged plan view of `indexes`, the first index of a document answering. */
export function planGridViews(indexes: readonly DocumentIndex[]): ProjectGridView[] {
  const seen = new Set<string>()
  const views: ProjectGridView[] = []
  for (const index of indexes) {
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    for (const sheet of index.sheets ?? [])
      for (const view of sheet.views ?? []) {
        const grid = isTaggedPlan(view) ? gridViewOf(index.documentId, view) : null
        if (grid) views.push(grid)
      }
  }
  return views
}

/**
 * The project grid in force over `indexes` (the saved one, else the one the plan views agree on),
 * without working out each view's fit: what `readViewFits` reads its fits against, for a page that
 * shows the grid alone (the level review).
 */
export function projectGridOfIndexes(
  indexes: readonly DocumentIndex[],
  saved: ViewFitContext['grid'],
): ProjectGrid | null {
  return projectGridOf(planGridViews(indexes), saved)
}

/**
 * Every plan view's fit to the project grid (see the file comment): the grid in force (the saved
 * one of `context.grid`, else the one the plan views agree on), then each tagged plan view of
 * `indexes` (key plans left out), the first index of a document answering.
 */
export function readViewFits(
  indexes: readonly DocumentIndex[],
  context: ViewFitContext = {},
): ViewFitIndex {
  const findings = context.findings ?? []
  const seen = new Set<string>()
  const plans: {
    index: DocumentIndex
    sheet: NonNullable<DocumentIndex['sheets']>[number]
    view: IndexedView
  }[] = []
  for (const index of indexes) {
    if (seen.has(index.documentId)) continue
    seen.add(index.documentId)
    for (const sheet of index.sheets ?? [])
      for (const view of sheet.views ?? [])
        if (isTaggedPlan(view)) plans.push({ index, sheet, view })
  }
  const grid = projectGridOf(
    plans.flatMap(({ index, view }) => gridViewOf(index.documentId, view) ?? []),
    context.grid,
  )
  const saved = findings.filter((finding): finding is FitFinding => finding.kind === 'fit')
  const applyingTo = savedFitsOver(saved)
  const answers = gridAnswers(grid)
  const fits: ViewFit[] = []
  for (const { index, sheet, view } of plans) {
    const ratio = ratioOfScale(view.scale)
    const target = viewTarget(
      index.documentId,
      view,
      sheetKeyOf(context.register, index.documentId, sheet.pageId),
    )
    const applying = applyingTo(target)
    const own =
      applying
        .filter(
          (finding) =>
            finding.entry.documentId === index.documentId && finding.entry.entryId === view.entryId,
        )
        .at(-1) ?? null
    const inherited = own ? null : (applying.at(-1) ?? null)
    const derived = deriveFit(view, answers, ratio)
    let chosen: Derived = derived
    let finding: FitFinding | null = null
    let previous: FitFinding | null = null
    if (own) {
      chosen = savedFit(derived, own, false)
      finding = own
    } else if (inherited) {
      if (derived.status === 'grid') previous = inherited
      else {
        chosen = savedFit(derived, inherited, true)
        finding = inherited
      }
    }
    const shape = chosen.transform ? parts(chosen.transform) : null
    fits.push({
      documentId: index.documentId,
      pageId: sheet.pageId,
      viewId: view.entryId,
      readerViewId: view.id,
      sheetNumber: sheet.sheetNumber,
      title: view.title,
      boxMm: view.boxMm,
      ...chosen,
      scale: shape?.scale ?? null,
      expectedScale: ratio,
      rotationDeg: shape?.rotationDeg ?? null,
      quality: fitQuality(chosen.residualMm),
      finding,
      previous,
      target,
    })
  }
  const byKey = new Map(fits.map((fit) => [keyOf(fit), fit]))
  return { grid, fits, fit: (documentId, viewId) => byKey.get(`${documentId}|${viewId}`) }
}

// ── Transforms ───────────────────────────────────────────────────────────────────────────────

/** The map from a view's page mm to the project grid's real mm, or null (unaligned). */
export function viewToGrid(fit: Pick<ViewFit, 'transform'>): ((point: Point2) => Point2) | null {
  const transform = fit.transform
  return transform ? (point) => applySheetTransform(transform, point) : null
}

/** The map from the project grid's real mm to a view's page mm, or null (unaligned). */
export function gridToView(fit: Pick<ViewFit, 'transform'>): ((point: Point2) => Point2) | null {
  const inverse = fit.transform ? invertSheetTransform(fit.transform) : null
  return inverse ? (point) => applySheetTransform(inverse, point) : null
}

/** A transform from one view's page mm to another's (`viewToView`, `viewTransformBetween`). */
export interface ViewTransform {
  from: ViewRef
  to: ViewRef
  /** Page mm of `from` to page mm of `to`. */
  transform: FitTransform
  /** Paper mm of `to` per paper mm of `from` (2 for a 1/8" view onto a 1/4" one). */
  scale: number
  rotationDeg: number
  /**
   * How far off it may be, real mm: the two fits' residuals together (root of the sum of their
   * squares; null where neither is checked), or a saved link's residual at `to`'s scale.
   */
  residualMm: number | null
  quality: ViewFit['quality']
  /** From the two fits, or a saved sheet-to-sheet link (read first). */
  source: 'fits' | 'link'
  /** The worse of the two fits' statuses (`link`: the link's). */
  status: ViewFitStatus | 'link'
}

const STATUS_ORDER: readonly ViewFitStatus[] = ['grid', 'saved', 'crossing', 'unaligned']

/**
 * The transform from view `from`'s page mm to view `to`'s (the one's fit, then the inverse of the
 * other's; the plan's "any view-to-view transform"), or null when either is unaligned. The public
 * API of the levels and grids navigation, overlays and level stack.
 */
export function viewToView(from: ViewFit, to: ViewFit): ViewTransform | null {
  if (!from.transform || !to.transform) return null
  const back = invertSheetTransform(to.transform)
  if (!back) return null
  const transform = composeSheetTransforms(from.transform, back)
  const residuals = [from.residualMm, to.residualMm].filter(
    (value): value is number => value !== null,
  )
  const residualMm = residuals.length
    ? Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0))
    : null
  const status =
    STATUS_ORDER[Math.max(STATUS_ORDER.indexOf(from.status), STATUS_ORDER.indexOf(to.status))]
  return {
    from: { documentId: from.documentId, viewId: from.viewId },
    to: { documentId: to.documentId, viewId: to.viewId },
    transform,
    ...parts(transform),
    residualMm,
    quality: fitQuality(residualMm),
    source: 'fits',
    status,
  }
}

/** A transform in PDF points of both pages as one in page mm (or back, `toPoints`). */
const pointsTransform = (transform: FitTransform, toPoints: boolean): FitTransform => {
  const k = toPoints ? PT_PER_MM : 1 / PT_PER_MM
  return [
    transform[0],
    transform[1],
    transform[2],
    transform[3],
    transform[4] * k,
    transform[5] * k,
  ]
}

/**
 * The transform from view `from` to view `to` (page mm), reading a saved sheet-to-sheet link
 * between them first ("Existing links": a link made before keeps its own transform), else from
 * their fits (`viewToView`); null when neither gives one.
 */
export function viewTransformBetween(
  fits: ViewFitIndex,
  links: readonly SetSheetToSheetLink[],
  from: ViewRef,
  to: ViewRef,
): ViewTransform | null {
  const fromFit = fits.fit(from.documentId, from.viewId)
  const toFit = fits.fit(to.documentId, to.viewId)
  // A link end names the view, or only its page (a link made on the whole page).
  const ends = (place: SetSheetToSheetLink['pdf'], ref: ViewRef, fit: ViewFit | undefined) =>
    place.documentId === ref.documentId &&
    (place.viewId === undefined
      ? !!fit && place.pageId === fit.pageId
      : place.viewId === ref.viewId)
  for (const link of links) {
    const forward = ends(link.pdf, from, fromFit) && ends(link.to, to, toFit)
    const backward = ends(link.pdf, to, toFit) && ends(link.to, from, fromFit)
    if (!forward && !backward) continue
    const points = forward ? link.transform : invertSheetTransform(link.transform)
    if (!points) continue
    const transform = pointsTransform(points, false)
    // The link's residual is in points of its `to` page: real mm at that view's scale.
    const ratio = forward ? toFit?.expectedScale : fromFit?.expectedScale
    const residualMm =
      link.residualPt !== undefined && ratio ? (link.residualPt / PT_PER_MM) * ratio : null
    return {
      from: { ...from },
      to: { ...to },
      transform,
      ...parts(transform),
      residualMm,
      quality: fitQuality(residualMm),
      source: 'link',
      status: 'link',
    }
  }
  return fromFit && toFit ? viewToView(fromFit, toFit) : null
}

// ── Sheet links from fits ────────────────────────────────────────────────────────────────────

/**
 * What linking `from` to `to` (Find linked sheets) reads from their fits instead of a pair fit: the
 * transform in PDF points of both pages, with the crossings both views name and their misses
 * through it (points of `to`), shaped as `fitSheetToSheet`'s; null when either view is unaligned or
 * fitted on one crossing (no turn: not a link's alignment).
 */
export function linkFitFromViews(from: ViewFit, to: ViewFit): SheetToSheetFit | null {
  const usable = (fit: ViewFit) => fit.status === 'grid' || fit.status === 'saved'
  if (!usable(from) || !usable(to)) return null
  const between = viewToView(from, to)
  if (!between) return null
  const transform = pointsTransform(between.transform, true)
  const theirs = new Map(to.pairs.map((pair) => [crossingKey(pair.at[0], pair.at[1]), pair]))
  const pairs: SheetToSheetFit['pairs'] = []
  const missesPt: number[] = []
  for (const pair of from.pairs) {
    const other = theirs.get(crossingKey(pair.at[0], pair.at[1]))
    if (!other) continue
    const a = { x: pair.pageMm.x * PT_PER_MM, y: pair.pageMm.y * PT_PER_MM }
    const b = { x: other.pageMm.x * PT_PER_MM, y: other.pageMm.y * PT_PER_MM }
    const at = applySheetTransform(transform, a)
    pairs.push({ at: pair.at, from: a, to: b })
    missesPt.push(Math.hypot(at.x - b.x, at.y - b.y))
  }
  const residualPt = missesPt.length
    ? Math.sqrt(missesPt.reduce((sum, miss) => sum + miss * miss, 0) / missesPt.length)
    : 0
  return { transform, residualPt, missesPt, pairs, ...parts(transform) }
}

/**
 * Whether a link of `candidate` derived from the views' fits (`linkFitFromViews`) stands: both
 * fits good where checked, and the transform's scale within `LINKED_SHEETS.scaleTolerance` of the
 * views' scales. No count of shared crossings: each view is fitted to the grid on its own.
 */
export function judgeFitsLink(
  candidate: Pick<SheetLinkCandidate, 'from' | 'to'>,
  from: ViewFit,
  to: ViewFit,
  fit: SheetToSheetFit,
): { ok: true } | { ok: false; reason: string } {
  if (from.quality === 'poor' || to.quality === 'poor')
    return { ok: false, reason: 'a view’s fit to the project grid is poor' }
  const expected = candidate.from.ratio / candidate.to.ratio
  if (Math.abs(fit.scale - expected) > expected * LINKED_SHEETS.scaleTolerance)
    return {
      ok: false,
      reason: `the fits give ${fit.scale.toFixed(3)} where the views' scales give ${expected.toFixed(3)}`,
    }
  return { ok: true }
}

// ── Saving a fit ─────────────────────────────────────────────────────────────────────────────

/** A pair picked by hand: a point on the view (page mm) and the grid point it lies on (real mm). */
export interface FitPick {
  pageMm: Point2
  gridMm: Point2
  at?: [string, string]
}

/**
 * The fit of points picked by hand (LG8: the alignment dialog's two-point pick), least squares
 * with turn and scale, and its residual (null with two pairs: nothing checks it); null with fewer
 * than two distinct points.
 */
export function fitFromPicks(
  picks: readonly FitPick[],
): { transform: FitTransform; residualMm: number | null } | null {
  const fit = fitSheetTransform(picks.map((pick) => ({ sheet: pick.pageMm, design: pick.gridMm })))
  if (!fit) return null
  return { transform: fit.transform, residualMm: picks.length > 2 ? fit.residualMm : null }
}

/**
 * The fitted view a two-point pick of `fit` reads the grid from (LG8: the alignment dialog's other
 * page): a view on another page fitted on the grid or saved, not poor, in `documentIds` when given
 * (the PDFs open), the best checked first; null when there is none.
 */
export function pickReference(
  fits: ViewFitIndex,
  fit: ViewFit,
  documentIds?: ReadonlySet<string>,
): ViewFit | null {
  const rank = (each: ViewFit) => (each.quality === 'good' ? 0 : 1)
  return (
    fits.fits
      .filter(
        (each) =>
          (each.status === 'grid' || each.status === 'saved') &&
          each.quality !== 'poor' &&
          !(each.documentId === fit.documentId && each.pageId === fit.pageId) &&
          (!documentIds || documentIds.has(each.documentId)),
      )
      .sort((a, b) => rank(a) - rank(b) || b.pairs.length - a.pairs.length)[0] ?? null
  )
}

const holds = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/**
 * The project grid point under `pointMm` on a page (a two-point pick's other page): through the
 * fitted view whose box holds it, else the page's only fitted view; null when none.
 */
export function gridPointOnPage(
  fits: ViewFitIndex,
  page: { documentId: string; pageId: string },
  pointMm: Point2,
): { gridMm: Point2; fit: ViewFit } | null {
  const fitted = fits.fits.filter(
    (each) =>
      each.documentId === page.documentId && each.pageId === page.pageId && !!each.transform,
  )
  const fit =
    fitted.find((each) => holds(each.boxMm, pointMm)) ?? (fitted.length === 1 ? fitted[0] : null)
  const map = fit ? viewToGrid(fit) : null
  return fit && map ? { gridMm: map(pointMm), fit } : null
}

/**
 * The fit of a view from points picked on its page (`older`, page mm) and the same points on a
 * page with a fitted view (`newer`, mapped into the grid through it, `gridPointOnPage`); the
 * refusal when a point is not on a fitted view or the points lie together.
 */
export function fitFromPagePicks(
  fits: ViewFitIndex,
  pairs: readonly { older: Point2; newer: Point2 }[],
  newer: { documentId: string; pageId: string },
): { save: FitToSave; scale: number; rotationDeg: number } | { refusal: string } {
  const picks: FitPick[] = []
  for (const pair of pairs) {
    const at = gridPointOnPage(fits, newer, pair.newer)
    if (!at)
      return {
        refusal: 'Pick the points on the right inside a view fitted to the project grid.',
      }
    picks.push({ pageMm: pair.older, gridMm: at.gridMm })
  }
  const fit = fitFromPicks(picks)
  if (!fit) return { refusal: 'The picked points lie together. Pick points far apart.' }
  return {
    save: { method: 'points', transform: fit.transform, residualMm: fit.residualMm, picks },
    ...parts(fit.transform),
  }
}

/** What saving a fit writes: how it was made, its transform (page mm) and the picks. */
export interface FitToSave {
  method: FitMethod
  transform: FitTransform
  residualMm?: number | null
  picks?: readonly FitPick[]
}

const r = (value: number, digits: number) => Number(value.toFixed(digits)) || 0

/** The fit to save of a fit standing (confirmed as it is), or null when unaligned. */
export const fitToConfirm = (fit: ViewFit): FitToSave | null =>
  fit.transform && fit.method
    ? {
        method: fit.method,
        transform: fit.transform,
        residualMm: fit.residualMm,
        picks: fit.pairs.map((pair) => ({ pageMm: pair.pageMm, gridMm: pair.gridMm, at: pair.at })),
      }
    : null

/** A project's findings and grid as a fit edit reads and writes them (`ProjectDocument`'s). */
export interface FitProject {
  findings?: readonly SetFinding[]
  grid?: SavedProjectGrid
}

/** A fit edit: the project's next findings and grid, or the refusal. */
export type FitChange = { findings: SetFinding[]; grid?: SavedProjectGrid } | { refusal: string }

/**
 * `project` with `save` as the view's saved fit (`FitFinding`, kept against its register sheet):
 * every saved fit that applied to the view replaced, and the grid in force saved as the project's
 * `grid` first when none is (saved fits are measured in the saved grid; `proposed` when the agent
 * saves it, `confirmed` by the user). By the user, checked, unless `by` says otherwise (the
 * agent's, unchecked until confirmed). The refusals of an invalid fit.
 */
export function withSavedFit(
  project: FitProject,
  fit: Pick<ViewFit, 'target' | 'pageId' | 'boxMm'>,
  save: FitToSave,
  grid: ProjectGrid | null,
  options: { by?: 'user' | 'agent'; confirmed?: boolean; newId?: () => string } = {},
): FitChange {
  const findings = project.findings ?? []
  const by = options.by ?? 'user'
  const confirmed = options.confirmed ?? by === 'user'
  const stamp = { source: by, confidence: 1, ...(confirmed ? { confirmed: true as const } : {}) }
  const replaced = findings
    .filter((finding) => finding.kind === 'fit' && classificationApplies(finding, fit.target))
    .map((finding) => finding.id)
  const rest = deleteFindings(findings, replaced).findings
  let saved = project.grid
  if (!saved) {
    if (!grid) return { refusal: 'There is no project grid to fit the view to.' }
    saved = savedGridOf(grid, confirmed ? 'confirmed' : 'proposed')
  }
  const added: FindingInput[] = []
  const box = fit.boxMm
  added.push({
    kind: 'fit',
    entry: {
      documentId: fit.target.documentId,
      pageId: fit.pageId,
      entryId: fit.target.entryId,
      box: {
        x: box.minX * PT_PER_MM,
        y: box.minY * PT_PER_MM,
        width: (box.maxX - box.minX) * PT_PER_MM,
        height: (box.maxY - box.minY) * PT_PER_MM,
      },
    },
    ...(fit.target.sheet ? { sheet: { ...fit.target.sheet } } : {}),
    method: save.method,
    transform: fitTransformToPoints(save.transform).map((value) =>
      Number(value.toPrecision(12)),
    ) as FitTransform,
    ...(save.residualMm !== null && save.residualMm !== undefined
      ? { residualMm: r(save.residualMm, 1) }
      : {}),
    ...(save.picks?.length
      ? {
          pairs: save.picks.slice(0, 50).map(
            (pick): FitPair => ({
              point: { x: r(pick.pageMm.x * PT_PER_MM, 3), y: r(pick.pageMm.y * PT_PER_MM, 3) },
              grid: { x: r(pick.gridMm.x, 1), y: r(pick.gridMm.y, 1) },
              ...(pick.at ? { at: [pick.at[0], pick.at[1]] as [string, string] } : {}),
            }),
          ),
        }
      : {}),
    ...stamp,
  })
  const result = addFindings(rest, added, options.newId)
  return result.errors.length
    ? { refusal: result.errors.slice(0, 3).join(' ') }
    : { findings: result.findings, grid: saved }
}

/** `findings` without the saved fits that apply to the view (back to the fit the index derives). */
export function withoutSavedFit(
  findings: readonly SetFinding[],
  fit: Pick<ViewFit, 'target'>,
): SetFinding[] {
  const ids = findings
    .filter((finding) => finding.kind === 'fit' && classificationApplies(finding, fit.target))
    .map((finding) => finding.id)
  return deleteFindings(findings, ids).findings
}

// ── In words ─────────────────────────────────────────────────────────────────────────────────

/** "6 crossings · 4 mm", "One crossing and the scale", "Picked · 12 mm", "Unaligned". */
export function fitText(fit: ViewFit): string {
  const residual = fit.residualMm === null ? '' : ` · ${Math.round(fit.residualMm)} mm`
  switch (fit.status) {
    case 'grid':
      return `${fit.pairs.length} crossings${residual}`
    case 'crossing':
      return `One crossing and the scale${residual}`
    case 'saved':
      return `${fit.method === 'points' ? 'Picked' : 'Saved'}${fit.finding && !(fit.finding.entry.documentId === fit.documentId && fit.finding.entry.entryId === fit.viewId) ? ' (earlier revision)' : ''}${residual}`
    case 'unaligned':
      return 'Unaligned'
  }
}

// ── On a new revision ────────────────────────────────────────────────────────────────────────

/**
 * What changed in a plan view between two revisions of its sheet ("Projects in this design",
 * What changed): the gridlines added and removed, the level and aspect, and the fit (its status,
 * and how far it moved: the view's centre through the older revision's fit and through the newer
 * one's, real mm).
 */
export interface ViewRevisionChange {
  older: ViewFit
  newer: ViewFit
  gridsAdded: string[]
  gridsRemoved: string[]
  level: { from: string | null; to: string | null } | null
  aspect: { from: string | null; to: string | null } | null
  /** Null where either revision is unaligned. */
  movedMm: number | null
  /** The fit's status where it changed between aligned and unaligned. */
  fit: { from: ViewFitStatus; to: ViewFitStatus } | null
  /** "grids C.5 added, fit moved 40 mm". */
  text: string
}

const centreOf = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })

/** The gridline names of a view of the indexes, folded, an alias as its line's name. */
function viewNames(
  indexes: readonly DocumentIndex[],
  fit: ViewFit,
  resolve: (name: string) => string,
): Set<string> {
  const index = indexes.find((each) => each.documentId === fit.documentId)
  const sheet = index?.sheets?.find((each) => each.pageId === fit.pageId)
  const view = sheet?.views?.find((each) => each.entryId === fit.viewId)
  return new Set((view?.grids?.names ?? []).map(resolve))
}

/** The number of a view of the indexes, folded, or null. */
function viewNumber(indexes: readonly DocumentIndex[], fit: ViewFit): string | null {
  const index = indexes.find((each) => each.documentId === fit.documentId)
  const view = index?.sheets
    ?.find((each) => each.pageId === fit.pageId)
    ?.views?.find((each) => each.entryId === fit.viewId)
  return view?.number?.trim() ? foldViewNumber(view.number) : null
}

/**
 * The plan views of page `older` matched to those of page `newer` (two revisions of one sheet) by
 * their number, unnumbered ones by their boxes' centres (within `SHEET_VIEW_MATCH_PT`), each with
 * what changed (`ViewRevisionChange`); views where nothing changed are left out.
 */
export function viewRevisionChanges(
  indexes: readonly DocumentIndex[],
  fits: ViewFitIndex,
  tags: ViewTagIndex | null,
  older: { documentId: string; pageId: string },
  newer: { documentId: string; pageId: string },
  aspects?: readonly AspectDef[],
): ViewRevisionChange[] {
  const on = (page: typeof older) =>
    fits.fits.filter((fit) => fit.documentId === page.documentId && fit.pageId === page.pageId)
  const before = on(older)
  const used = new Set<ViewFit>()
  const out: ViewRevisionChange[] = []
  const nearMm = SHEET_VIEW_MATCH_PT / PT_PER_MM
  const resolve = gridNameResolver(fits.grid)
  for (const next of on(newer)) {
    const number = viewNumber(indexes, next)
    const centre = centreOf(next.boxMm)
    const last =
      before.find(
        (fit) => !used.has(fit) && number !== null && viewNumber(indexes, fit) === number,
      ) ??
      before.find((fit) => {
        if (used.has(fit) || number !== null || viewNumber(indexes, fit) !== null) return false
        const at = centreOf(fit.boxMm)
        return Math.hypot(at.x - centre.x, at.y - centre.y) <= nearMm
      })
    if (!last) continue
    used.add(last)
    const was = viewNames(indexes, last, resolve)
    const now = viewNames(indexes, next, resolve)
    const gridsAdded = [...now].filter((name) => !was.has(name))
    const gridsRemoved = [...was].filter((name) => !now.has(name))
    const tagOf = (fit: ViewFit) => tags?.view(fit.documentId, fit.viewId)
    const levelFrom = tagOf(last)?.level.value ?? null
    const levelTo = tagOf(next)?.level.value ?? null
    const aspectFrom = tagOf(last)?.aspect.value ?? null
    const aspectTo = tagOf(next)?.aspect.value ?? null
    const oldMap = viewToGrid(last)
    const newMap = viewToGrid(next)
    const movedMm =
      oldMap && newMap
        ? Math.hypot(oldMap(centre).x - newMap(centre).x, oldMap(centre).y - newMap(centre).y)
        : null
    const aligned = (fit: ViewFit) => fit.status !== 'unaligned'
    const fitChange =
      aligned(last) !== aligned(next) ? { from: last.status, to: next.status } : null
    const words: string[] = []
    if (gridsAdded.length) words.push(`grids ${gridsAdded.join(', ')} added`)
    if (gridsRemoved.length) words.push(`grids ${gridsRemoved.join(', ')} removed`)
    // RL12: a level renumbered between the two issues is no change of level.
    const sameLevel =
      (tagOf(last)?.mappedLevel ?? levelFrom) === (tagOf(next)?.mappedLevel ?? levelTo)
    const level = sameLevel ? null : { from: levelFrom, to: levelTo }
    if (level) words.push(`level ${level.from ?? 'none'} → ${level.to ?? 'none'}`)
    const aspect = aspectFrom !== aspectTo ? { from: aspectFrom, to: aspectTo } : null
    const named = (id: string | null) => (id ? aspectName(id, aspects) : 'none')
    if (aspect) words.push(`aspect ${named(aspect.from)} → ${named(aspect.to)}`)
    if (fitChange) words.push(aligned(next) ? 'fitted now' : 'now unaligned')
    else if (movedMm !== null && movedMm > VIEW_FITS.movedMm)
      words.push(`fit moved ${Math.round(movedMm)} mm`)
    if (!words.length) continue
    out.push({
      older: last,
      newer: next,
      gridsAdded,
      gridsRemoved,
      level,
      aspect,
      movedMm,
      fit: fitChange,
      text: words.join(', '),
    })
  }
  return out
}
