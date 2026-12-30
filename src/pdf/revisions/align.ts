/**
 * The automatic alignment of a sheet's new revision onto the revision before it. Pure: the caller
 * reads each revision's page (size, grids, title block, frame, text) and runs Compare.
 *
 * Candidates, tried in this order (`alignmentCandidates`):
 * 1. **identity**, when both pages' boxes match within `identityToleranceMm` and the rotation is
 *    equal (and the matched points below, if any, do not say otherwise);
 * 2. **grid**: the gridline crossings of plan views both revisions name, fitted as a similarity
 *    (preferred over the frame: markups sit on the drawing, not on the frame);
 * 3. **title-block**: texts that appear once on each page inside the title block (labels, the
 *    firm, the project) and the drawing frame's corners, fitted together.
 *
 * Each fit is robust (`robustSimilarity`: two-point hypotheses, the one with most pairs within
 * `inlierToleranceMm`, refitted on those), so a revision date or a changed note does not pull it.
 *
 * Every candidate is then **verified with Compare** (`verifyAlignment`): far too much changed ink
 * (`maxChangedInkShare`), or one region covering most of the page (`maxRegionShare`), fails it.
 * The first that passes is the alignment (`alignRevision`), `auto-good` when its residual and
 * Compare are both within the good limits, else `auto-poor`; none passing is `failed`, and the
 * markups stay on the earlier revision until a person confirms one (Align pages).
 */
import { REVISION_ALIGNMENT } from '../../config/revision-alignment-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import type { RevisionAlignment } from '../../persistence/project-register'
import { alignmentResidual, DEFAULT_PAGE_ALIGNMENT, fitSimilarity } from '../compare/alignment'
import { foldGridName } from '../drawing-index/project-grid'
import { drawingFrame } from '../drawing/views'
import type { DrawingLine } from '../drawing/frame'
import {
  applySimilarity,
  type PdfAlignmentPointPair,
  type PdfSimilarityTransform,
} from '../model/page-alignment'

/** One revision's page as the alignment reads it (page mm of the unrotated page). */
export interface RevisionPageGeometry {
  widthMm: number
  heightMm: number
  /** The page's rotation, degrees (0, 90, 180, 270). */
  rotation: number
  /** The plan views' grid crossings (the grids pass, `IndexedView.grids`), per view. */
  gridViews?: readonly {
    boxMm?: PdfBox
    crossings: readonly { grids: readonly [string, string]; point: Point2 }[]
  }[]
  /** The title block (`findTitleBlock`, `IndexedSheet.titleBlockMm`); null or absent: unknown. */
  titleBlockMm?: PdfBox | null
  /** The drawing frame, found on all four sides (`sheetFrameOf`); null or absent: none. */
  frameMm?: PdfBox | null
  /** The page's text runs: each run's text and where it starts. */
  texts?: readonly { text: string; at: Point2 }[]
}

export type AlignmentCandidateMethod = 'identity' | 'grid' | 'title-block'

/** A candidate transform from the earlier revision's page mm to the new revision's. */
export interface AlignmentCandidate {
  method: AlignmentCandidateMethod
  transform: PdfSimilarityTransform
  /** Root mean square of the inlier pairs' misses, mm (identity: of the other candidates' pairs). */
  residualMm: number
  /** The pairs it was fitted to (inliers), earlier revision → new revision. */
  points: PdfAlignmentPointPair[]
  /** "6 crossings", "9 title-block texts and the frame", "same page box". */
  detail: string
}

// ── Robust fit ───────────────────────────────────────────────────────────────────────────────

export interface RobustFit {
  transform: PdfSimilarityTransform
  residualMm: number
  inliers: PdfAlignmentPointPair[]
}

const scaleAllowed = (transform: PdfSimilarityTransform) =>
  Math.abs(transform.scale - 1) <= REVISION_ALIGNMENT.maxScaleChange

const miss = (transform: PdfSimilarityTransform, pair: PdfAlignmentPointPair) => {
  const at = applySimilarity(transform, pair.older)
  return Math.hypot(at.x - pair.newer.x, at.y - pair.newer.y)
}

/**
 * The similarity most pairs agree on: every two-pair hypothesis (of the first `maxFitPairs`) is
 * scored by its pairs within `toleranceMm`, the best refitted on them by least squares. Null when
 * fewer than `minPairs` agree or the scale is out of range.
 */
export function robustSimilarity(
  pairs: readonly PdfAlignmentPointPair[],
  minPairs: number,
  toleranceMm: number = REVISION_ALIGNMENT.inlierToleranceMm,
): RobustFit | null {
  const used = pairs.slice(0, REVISION_ALIGNMENT.maxFitPairs)
  if (used.length < Math.max(2, minPairs)) return null
  let best: { inliers: PdfAlignmentPointPair[]; residual: number } | null = null
  for (let i = 0; i < used.length; i++)
    for (let j = i + 1; j < used.length; j++) {
      const fit = fitSimilarity([used[i], used[j]])
      if (!fit.ok || !scaleAllowed(fit.transform)) continue
      const inliers = used.filter((pair) => miss(fit.transform, pair) <= toleranceMm)
      const residual = alignmentResidual(fit.transform, inliers)
      if (
        !best ||
        inliers.length > best.inliers.length ||
        (inliers.length === best.inliers.length && residual < best.residual)
      )
        best = { inliers, residual }
    }
  if (!best || best.inliers.length < Math.max(2, minPairs)) return null
  const fit = fitSimilarity(best.inliers)
  if (!fit.ok || !scaleAllowed(fit.transform)) return null
  // The refit may move off a pair the hypothesis held: keep the pairs it still holds.
  const inliers = best.inliers.filter((pair) => miss(fit.transform, pair) <= toleranceMm)
  if (inliers.length < Math.max(2, minPairs)) return null
  return {
    transform: fit.transform,
    residualMm: alignmentResidual(fit.transform, inliers),
    inliers,
  }
}

// ── The candidates ───────────────────────────────────────────────────────────────────────────

const quarter = (rotation: number) => ((Math.round(rotation / 90) % 4) + 4) % 4

/** Identity: the same box (within `identityToleranceMm`) and the same rotation. */
export function identityCandidate(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
  checkPairs: readonly PdfAlignmentPointPair[] = [],
): AlignmentCandidate | null {
  const tolerance = REVISION_ALIGNMENT.identityToleranceMm
  if (
    Math.abs(older.widthMm - newer.widthMm) > tolerance ||
    Math.abs(older.heightMm - newer.heightMm) > tolerance ||
    quarter(older.rotation) !== quarter(newer.rotation)
  )
    return null
  const residualMm = alignmentResidual(DEFAULT_PAGE_ALIGNMENT, checkPairs)
  // The drawing moved on the same sheet (a plot at an offset): the points say so before Compare.
  if (checkPairs.length && residualMm > REVISION_ALIGNMENT.inlierToleranceMm) return null
  return {
    method: 'identity',
    transform: DEFAULT_PAGE_ALIGNMENT,
    residualMm,
    points: [],
    detail: 'same page box',
  }
}

/** A crossing's key: its two gridline names folded, in any order. */
export const crossingKey = (grids: readonly [string, string]) =>
  grids
    .map(foldGridName)
    .sort((a, b) => a.localeCompare(b))
    .join('/')

/** One crossing both revisions show (`sharedGridCrossings`). */
export interface SharedGridCrossing {
  grids: readonly [string, string]
  older: Point2
  newer: Point2
}

/**
 * The crossings both pages' plan views name (by their folded gridline names), each once: from the
 * larger views first, for Align by grids (revision links) to suggest and to fit.
 */
export function sharedGridCrossings(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
): SharedGridCrossing[] {
  const firsts = (page: RevisionPageGeometry) => {
    const found = new Map<string, { grids: readonly [string, string]; point: Point2 }>()
    const views = [...(page.gridViews ?? [])].sort((a, b) => boxArea(b.boxMm) - boxArea(a.boxMm))
    for (const view of views)
      for (const crossing of view.crossings) {
        const key = crossingKey(crossing.grids)
        if (!found.has(key)) found.set(key, crossing)
      }
    return found
  }
  const theirs = firsts(older)
  const out: SharedGridCrossing[] = []
  for (const [key, crossing] of firsts(newer)) {
    const from = theirs.get(key)
    if (from)
      out.push({
        grids: crossing.grids,
        older: { ...from.point },
        newer: { ...crossing.point },
      })
  }
  return out
}

const boxArea = (box: PdfBox | undefined) =>
  box ? (box.maxX - box.minX) * (box.maxY - box.minY) : 0

/**
 * Grid: of every pair of plan views (one per revision), the crossings both name (by their folded
 * gridline names), fitted robustly; the view pair with most agreeing crossings (then the larger
 * views) wins. Null with fewer than `gridMinPairs`.
 */
export function gridCandidate(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
): AlignmentCandidate | null {
  const views = (page: RevisionPageGeometry) =>
    [...(page.gridViews ?? [])].sort((a, b) => boxArea(b.boxMm) - boxArea(a.boxMm))
  let best: RobustFit | null = null
  for (const from of views(older)) {
    const own = new Map<string, Point2>()
    for (const crossing of from.crossings) {
      const key = crossingKey(crossing.grids)
      if (!own.has(key)) own.set(key, crossing.point)
    }
    for (const to of views(newer)) {
      const seen = new Set<string>()
      const pairs: PdfAlignmentPointPair[] = []
      for (const crossing of to.crossings) {
        const key = crossingKey(crossing.grids)
        const at = own.get(key)
        if (!at || seen.has(key)) continue
        seen.add(key)
        pairs.push({ older: { ...at }, newer: { ...crossing.point } })
      }
      const fit = robustSimilarity(pairs, REVISION_ALIGNMENT.gridMinPairs)
      if (fit && (!best || fit.inliers.length > best.inliers.length)) best = fit
    }
  }
  if (!best) return null
  const count = best.inliers.length
  return {
    method: 'grid',
    transform: best.transform,
    residualMm: best.residualMm,
    points: best.inliers,
    detail: `${count} ${count === 1 ? 'crossing' : 'crossings'}`,
  }
}

const inside = (box: PdfBox, p: Point2, pad = 2) =>
  p.x >= box.minX - pad && p.x <= box.maxX + pad && p.y >= box.minY - pad && p.y <= box.maxY + pad

const cleanText = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The texts that appear once on the page (inside its title block when known), by text. */
function uniqueTexts(page: RevisionPageGeometry): Map<string, Point2> {
  const counts = new Map<string, number>()
  const at = new Map<string, Point2>()
  for (const run of page.texts ?? []) {
    const text = cleanText(run.text)
    if (text.length < 3) continue
    if (page.titleBlockMm && !inside(page.titleBlockMm, run.at)) continue
    counts.set(text, (counts.get(text) ?? 0) + 1)
    at.set(text, run.at)
  }
  for (const [text, count] of counts) if (count > 1) at.delete(text)
  return at
}

const corners = (box: PdfBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

/**
 * Title block: texts that appear once on each page (inside the title block when it is known)
 * matched by their text, and the frame's corners when both pages have one, fitted robustly
 * together. Null when fewer than `textMinPairs` texts agree and no frame matches either.
 */
export function titleBlockCandidate(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
): AlignmentCandidate | null {
  const theirs = uniqueTexts(older)
  const texts: PdfAlignmentPointPair[] = []
  for (const [text, at] of uniqueTexts(newer)) {
    const from = theirs.get(text)
    if (from) texts.push({ older: { ...from }, newer: { ...at } })
  }
  const frame: PdfAlignmentPointPair[] =
    older.frameMm && newer.frameMm
      ? corners(older.frameMm).map((p, i) => ({ older: p, newer: corners(newer.frameMm!)[i] }))
      : []
  const textFit = robustSimilarity(texts, REVISION_ALIGNMENT.textMinPairs)
  const frameFit = frame.length ? robustSimilarity(frame, 3) : null
  let fit: RobustFit | null = null
  if (textFit && frameFit) {
    // Both: refit on the agreeing texts and the frame's corners that agree with them.
    fit = robustSimilarity([...frame, ...textFit.inliers], REVISION_ALIGNMENT.textMinPairs)
  }
  fit ??= textFit ?? frameFit
  if (!fit) return null
  const textCount = fit.inliers.filter((pair) => !frame.includes(pair)).length
  const withFrame = fit.inliers.some((pair) => frame.includes(pair))
  const parts = [
    textCount ? `${textCount} title-block ${textCount === 1 ? 'text' : 'texts'}` : null,
    withFrame ? 'the frame' : null,
  ].filter(Boolean)
  return {
    method: 'title-block',
    transform: fit.transform,
    residualMm: fit.residualMm,
    points: fit.inliers,
    detail: parts.join(' and '),
  }
}

/** The candidates in the order they are tried (see the file comment). */
export function alignmentCandidates(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
): AlignmentCandidate[] {
  const grid = gridCandidate(older, newer)
  const title = titleBlockCandidate(older, newer)
  const fits = [grid, title].filter(
    (candidate): candidate is AlignmentCandidate =>
      !!candidate && candidate.residualMm <= REVISION_ALIGNMENT.maxResidualMm,
  )
  const identity = identityCandidate(older, newer, fits[0]?.points ?? [])
  return [identity, ...fits].filter((candidate): candidate is AlignmentCandidate => !!candidate)
}

/**
 * The drawing frame of a page from its straight lines (`drawingFrame`), when a border line was
 * found on all four sides; null otherwise (a side without one falls back to the page's edge, which
 * says nothing of where the drawing lies).
 */
export function sheetFrameOf(
  widthMm: number,
  heightMm: number,
  lines: readonly DrawingLine[],
): PdfBox | null {
  const { boxMm } = drawingFrame(widthMm, heightMm, lines)
  const found = boxMm.minX > 0 && boxMm.minY > 0 && boxMm.maxX < widthMm && boxMm.maxY < heightMm
  return found ? boxMm : null
}

// ── Verification ─────────────────────────────────────────────────────────────────────────────

/** What Compare found for a candidate (`CompareJobPairResult` with its ink counts). */
export interface AlignmentDiff {
  regions: readonly {
    newerMm: { minX: number; minY: number; maxX: number; maxY: number }
    addedPx: number
    removedPx: number
  }[]
  /** Pixels per mm of the newer page's bitmap. */
  pxPerMm: number
  newerSizeMm: { widthMm: number; heightMm: number }
  /** Dark pixels of each page (`CompareJobPairResult.olderInkPx`); absent: assumed. */
  olderInkPx?: number
  newerInkPx?: number
}

export interface AlignmentCheck {
  pass: boolean
  /** Within the good limits too. */
  good: boolean
  /** Changed pixels over both pages' ink. */
  changedShare: number
  /** The largest region's box over the page. */
  largestRegionShare: number
  /** Why it failed, in words; null when it passed. */
  reason: string | null
}

const percent = (share: number) => `${Math.round(share * 100)}%`

/** Whether Compare says the candidate lines the drawings up (see the file comment). */
export function verifyAlignment(diff: AlignmentDiff): AlignmentCheck {
  const pageMm2 = diff.newerSizeMm.widthMm * diff.newerSizeMm.heightMm
  const pagePx = pageMm2 * diff.pxPerMm * diff.pxPerMm
  const assumed = pagePx * REVISION_ALIGNMENT.assumedInkShare
  const ink = Math.max(1, (diff.olderInkPx ?? assumed / 2) + (diff.newerInkPx ?? assumed / 2))
  let changed = 0
  let largest = 0
  for (const region of diff.regions) {
    changed += region.addedPx + region.removedPx
    const box = region.newerMm
    largest = Math.max(largest, Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY))
  }
  const changedShare = Math.min(1, changed / ink)
  const largestRegionShare = pageMm2 > 0 ? Math.min(1, largest / pageMm2) : 0
  const reason =
    changedShare > REVISION_ALIGNMENT.maxChangedInkShare
      ? `${percent(changedShare)} of the ink changed`
      : largestRegionShare > REVISION_ALIGNMENT.maxRegionShare
        ? `one change covers ${percent(largestRegionShare)} of the page`
        : null
  return {
    pass: reason === null,
    good:
      reason === null &&
      changedShare <= REVISION_ALIGNMENT.goodChangedInkShare &&
      largestRegionShare <= REVISION_ALIGNMENT.goodRegionShare,
    changedShare,
    largestRegionShare,
    reason,
  }
}

// ── The alignment of one revision ────────────────────────────────────────────────────────────

/** One candidate tried, with what Compare said. */
export interface AlignmentTry {
  candidate: AlignmentCandidate
  check: AlignmentCheck
  diff: AlignmentDiff
}

/** What `alignRevision` decided: the record (without `fromRevision`) and what was tried. */
export interface AlignmentOutcome {
  alignment: Omit<RevisionAlignment, 'fromRevision'>
  /** The candidate taken and its Compare; null when it failed. */
  chosen: AlignmentTry | null
  tried: AlignmentTry[]
  /** Why it failed, in words; null when it did not. */
  failure: string | null
}

const keptPoints = (points: readonly PdfAlignmentPointPair[]) =>
  points.slice(0, REVISION_ALIGNMENT.keptPoints).map((pair) => ({
    older: { x: pair.older.x, y: pair.older.y },
    newer: { x: pair.newer.x, y: pair.newer.y },
  }))

const plainTransform = (transform: PdfSimilarityTransform): PdfSimilarityTransform => ({
  scale: transform.scale,
  rotationDeg: transform.rotationDeg,
  translateMm: { x: transform.translateMm.x, y: transform.translateMm.y },
})

/**
 * Tries the candidates of the two pages in order, each verified with `compare` (Compare of the
 * earlier revision's page onto the new one through the candidate), and returns the first that
 * passes, or `failed`. Rejects only when `compare` does (cancelled).
 */
export async function alignRevision(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
  compare: (transform: PdfSimilarityTransform) => Promise<AlignmentDiff>,
): Promise<AlignmentOutcome> {
  const candidates = alignmentCandidates(older, newer)
  const tried: AlignmentTry[] = []
  for (const candidate of candidates) {
    const diff = await compare(candidate.transform)
    const check = verifyAlignment(diff)
    const attempt = { candidate, check, diff }
    tried.push(attempt)
    if (!check.pass) continue
    const good = check.good && candidate.residualMm <= REVISION_ALIGNMENT.goodResidualMm
    return {
      alignment: {
        transform: plainTransform(candidate.transform),
        method: candidate.method,
        residualMm: candidate.residualMm,
        confidence: good ? 'auto-good' : 'auto-poor',
        ...(candidate.points.length ? { points: keptPoints(candidate.points) } : {}),
      },
      chosen: attempt,
      tried,
      failure: null,
    }
  }
  // Failed: the first candidate (or none) is kept for the record; markups stay put.
  const first = candidates[0]
  return {
    alignment: {
      transform: plainTransform(first?.transform ?? DEFAULT_PAGE_ALIGNMENT),
      method: first?.method ?? 'identity',
      residualMm: first?.residualMm ?? 0,
      confidence: 'failed',
      ...(first?.points.length ? { points: keptPoints(first.points) } : {}),
    },
    chosen: null,
    tried,
    failure: candidates.length
      ? `No alignment checked out with Compare (${tried
          .map((attempt) => `${attempt.candidate.method}: ${attempt.check.reason}`)
          .join('; ')}).`
      : 'Nothing to align the revisions by: the page sizes differ and no grids or title block match.',
  }
}
