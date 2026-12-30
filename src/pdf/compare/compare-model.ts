/**
 * The Compare dialog and its results without React (brief P5-i): the request the dialog opens on,
 * the page pairs it compares (a page against a page, or a document against a document paired by
 * label then order, unmatched pages listed), each pair's alignment, the options as the clouds'
 * style, the clouds of a run per document (the newer one, and the older one with "Also mark the
 * older sheet"; one document when both sides are of the same PDF), and the Compare results
 * section's rows (the last run per page pair).
 *
 * The run itself (the `pdf.compare` job, then the commands) is `./run-compare.ts`.
 *
 * Compare with previous version (S5, C13): the older side may be an earlier version of a sheet
 * (slip sheets, `pageVersions`), a page of the same document and source file that is not in the
 * page order. It is read-only, so "Also mark the older sheet" leaves it unmarked.
 */
import { PDF_COMPARE, type PdfCompareSensitivity } from '../../config/pdf-compare-policy'
import type { CompareJobOutput } from '../jobs/compare'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfCompareChange, PdfCompareSide } from '../model/link'
import type { PdfMarkup } from '../model/markup'
import type { PdfAlignedPageRef, PdfSimilarityTransform } from '../model/page-alignment'
import { findPdfPage, isSupersededPage } from '../model/page-versions'
import { defaultAlignPagesRequest } from './align-pages-model'
import { alignmentFor } from './alignment'
import { type CompareCloudStyle, compareCloudMarkups } from './clouds'
import type { CompareBoxMm } from './diff'
import { pairComparePages } from './pairs'

/** A page against a page, or a document against a document (L7). */
export type CompareMode = 'pages' | 'documents'

/** The dialog's options (L7): what is found and how the clouds look. */
export interface CompareOptions {
  sensitivity: PdfCompareSensitivity
  /** A region smaller than this on both sides is dropped, mm. */
  minChangeMm: number
  /** Changes on the newer page only, and on the older page only; `#rrggbb`. */
  addedColor: string
  removedColor: string
  /** The cloud style: line width and scallop (arc) length, mm. */
  lineWidthMm: number
  arcLengthMm: number
  /** Also mark the older sheet: its own clouds around the older bounds (side `older`). */
  markOlder: boolean
}

export const defaultCompareOptions = (): CompareOptions => ({
  sensitivity: PDF_COMPARE.defaultSensitivity,
  minChangeMm: PDF_COMPARE.minChangeMm,
  addedColor: PDF_COMPARE.addedColor,
  removedColor: PDF_COMPARE.removedColor,
  lineWidthMm: PDF_COMPARE.cloudLineWidthMm,
  arcLengthMm: PDF_COMPARE.cloudArcMm,
  markOlder: false,
})

/** What Compare runs. In `documents` mode only the sides' document ids count. */
export interface CompareRequest {
  mode: CompareMode
  older: PdfAlignedPageRef
  newer: PdfAlignedPageRef
  options: CompareOptions
  /**
   * `pages` mode: the older page's alignment onto the newer one, chosen by the caller (an issue's
   * Compare, `issuePairAlignment`); absent: the one saved on the newer document, else the default.
   */
  alignment?: PdfSimilarityTransform
}

/**
 * The request `Document › Compare…` opens on: the active page as the newer side and its likely
 * older page as Align pages finds it (the same label in another open PDF, …), page against page.
 */
export function defaultCompareRequest(
  documents: readonly PdfDocument[],
  activeId: string,
  pageId: string | null,
  options: CompareOptions = defaultCompareOptions(),
): CompareRequest | null {
  const pair = defaultAlignPagesRequest(documents, activeId, pageId)
  return pair ? { mode: 'pages', older: pair.older, newer: pair.newer, options } : null
}

const documentOf = (documents: readonly PdfDocument[], id: string) =>
  documents.find((document) => document.documentId === id)

/**
 * Compare with previous version (S5, C13): the earlier version a slip sheet replaced (older)
 * against the current page (newer), page against page in `document`; null when the page has no
 * earlier version. The older sheet is read-only, so the request does not mark it.
 */
export function previousVersionCompareRequest(
  document: PdfDocument,
  pageId: string,
  options: CompareOptions = defaultCompareOptions(),
): CompareRequest | null {
  const page = document.pages.find((candidate) => candidate.id === pageId)
  const previous = page?.previousVersionId
  if (!previous || !findPdfPage(document, previous)) return null
  return {
    mode: 'pages',
    older: { documentId: document.documentId, pageId: previous },
    newer: { documentId: document.documentId, pageId },
    options: { ...options, markOlder: false },
  }
}

/**
 * An earlier version of a sheet (older) against a later page of its chain (newer), page against
 * page in `document` (a detail board clip's Compare, DB12: the version the clip shows against the
 * current page, however many slip sheets apart); null when either page is not in the document.
 */
export function versionsCompareRequest(
  document: PdfDocument,
  olderPageId: string,
  newerPageId: string,
  options: CompareOptions = defaultCompareOptions(),
): CompareRequest | null {
  if (olderPageId === newerPageId) return null
  if (!findPdfPage(document, olderPageId) || !findPdfPage(document, newerPageId)) return null
  return {
    mode: 'pages',
    older: { documentId: document.documentId, pageId: olderPageId },
    newer: { documentId: document.documentId, pageId: newerPageId },
    options: { ...options, markOlder: false },
  }
}

/** Whether the request's older page is an earlier version (read-only: never marked). */
export function compareOlderIsVersion(
  documents: readonly PdfDocument[],
  request: Pick<CompareRequest, 'mode' | 'older'>,
): boolean {
  if (request.mode !== 'pages') return false
  const older = documentOf(documents, request.older.documentId)
  return !!older && isSupersededPage(older, request.older.pageId)
}

/** One pair to compare: the pages, how they were paired and the older page's alignment. */
export interface ComparePlanPair {
  older: PdfPage
  newer: PdfPage
  by: 'page' | 'label' | 'order'
  /** Older page mm → newer page mm: the remembered alignment, else the default. */
  transform: PdfSimilarityTransform
  /** An alignment is remembered on the newer document for this pair. */
  aligned: boolean
}

/** The pairs of a request with their documents, and the pages left unmatched. */
export interface ComparePlan {
  older: PdfDocument
  newer: PdfDocument
  pairs: ComparePlanPair[]
  unmatchedOlder: PdfPage[]
  unmatchedNewer: PdfPage[]
}

export const COMPARE_REFUSALS = Object.freeze({
  notOpen: 'A picked PDF is no longer open.',
  samePage: 'Pick two different pages to compare.',
  sameDocument: 'Pick two different PDFs to compare documents.',
  noPairs: 'No pages of the two PDFs pair up.',
  minChange: 'The minimum change size cannot be negative.',
  noDifferences: 'Compare found no differences.',
})

/** The pairs `request` compares, or why it cannot run. */
export function comparePlan(
  documents: readonly PdfDocument[],
  request: CompareRequest,
): ComparePlan | string {
  if (!(request.options.minChangeMm >= 0)) return COMPARE_REFUSALS.minChange
  const older = documentOf(documents, request.older.documentId)
  const newer = documentOf(documents, request.newer.documentId)
  if (!older || !newer) return COMPARE_REFUSALS.notOpen
  const planned = (olderPage: PdfPage, newerPage: PdfPage, by: ComparePlanPair['by']) => {
    const use = alignmentFor(
      newer,
      { documentId: older.documentId, pageId: olderPage.id },
      newerPage.id,
    )
    return {
      older: olderPage,
      newer: newerPage,
      by,
      transform: use.transform,
      aligned: !!use.alignment,
    }
  }
  if (request.mode === 'pages') {
    // The older page may be an earlier version (Compare with previous version, S5).
    const olderPage = findPdfPage(older, request.older.pageId)
    const newerPage = newer.pages.find((page) => page.id === request.newer.pageId)
    if (!olderPage || !newerPage) return COMPARE_REFUSALS.notOpen
    if (older === newer && olderPage === newerPage) return COMPARE_REFUSALS.samePage
    const pair = planned(olderPage, newerPage, 'page')
    return {
      older,
      newer,
      pairs: [request.alignment ? { ...pair, transform: request.alignment, aligned: true } : pair],
      unmatchedOlder: [],
      unmatchedNewer: [],
    }
  }
  if (older === newer) return COMPARE_REFUSALS.sameDocument
  const pairing = pairComparePages(older.pages, newer.pages)
  if (!pairing.pairs.length) return COMPARE_REFUSALS.noPairs
  return {
    older,
    newer,
    pairs: pairing.pairs.map((pair) => planned(pair.older, pair.newer, pair.by)),
    unmatchedOlder: pairing.unmatchedOlder,
    unmatchedNewer: pairing.unmatchedNewer,
  }
}

/** The options as the clouds' style (overriding the policy defaults for this run). */
export const compareCloudStyle = (options: CompareOptions): Partial<CompareCloudStyle> => ({
  addedColor: options.addedColor,
  removedColor: options.removedColor,
  lineWidthMm: options.lineWidthMm,
  arcLengthMm: options.arcLengthMm,
})

/** The clouds of a run for one document: one undo step there. */
export interface CompareRunStep {
  documentId: string
  markups: PdfMarkup[]
}

export interface CompareRunInput {
  runId: string
  plan: ComparePlan
  /** The job's output: one result per plan pair, in order. */
  output: CompareJobOutput
  options: CompareOptions
  author: string
  now: string
  newId?: () => string
}

/**
 * The clouds of a run per document: the newer document's first, then the older one's with
 * "Also mark the older sheet" (every region around its older bounds). When both sides are of one
 * PDF it is one step. A document without clouds has no step, so a run without differences has
 * none.
 */
export function compareRunSteps(input: CompareRunInput): CompareRunStep[] {
  const { plan, options } = input
  const style = compareCloudStyle(options)
  const clouds = (pageId: string, side: PdfCompareSide, index: number) =>
    compareCloudMarkups({
      runId: input.runId,
      pageId,
      side,
      regions: input.output.pairs[index]?.regions ?? [],
      author: input.author,
      now: input.now,
      style,
      ...(input.newId ? { newId: input.newId } : {}),
    })
  const newer = plan.pairs.flatMap((pair, index) => clouds(pair.newer.id, 'newer', index))
  // An earlier version is read-only: never marked (the command would refuse the step).
  const older = options.markOlder
    ? plan.pairs.flatMap((pair, index) =>
        isSupersededPage(plan.older, pair.older.id) ? [] : clouds(pair.older.id, 'older', index),
      )
    : []
  const steps: CompareRunStep[] = []
  if (plan.older === plan.newer) {
    const markups = [...newer, ...older]
    if (markups.length) steps.push({ documentId: plan.newer.documentId, markups })
    return steps
  }
  if (newer.length) steps.push({ documentId: plan.newer.documentId, markups: newer })
  if (older.length) steps.push({ documentId: plan.older.documentId, markups: older })
  return steps
}

// --- Compare results (the left panel's section) ---------------------------------------------------

/** One region of a result: what changed and where, on both pages. */
export interface CompareResultRegion {
  change: PdfCompareChange
  newerMm: CompareBoxMm
  olderMm: CompareBoxMm
}

/**
 * The last run of one page pair, kept for the Compare results section while the app is open (not
 * saved: the clouds are the saved result).
 */
export interface CompareResultPair {
  runId: string
  older: PdfAlignedPageRef
  newer: PdfAlignedPageRef
  olderLabel: string
  newerLabel: string
  /** The older document's name, to tell a pair against another PDF. */
  olderName: string
  /** The run marked the older page too. */
  markedOlder: boolean
  regions: CompareResultRegion[]
}

/** A run's result pairs, regions in the job's order (largest first). */
export function compareResultPairs(input: CompareRunInput): CompareResultPair[] {
  const { plan } = input
  return plan.pairs.map((pair, index) => ({
    runId: input.runId,
    older: { documentId: plan.older.documentId, pageId: pair.older.id },
    newer: { documentId: plan.newer.documentId, pageId: pair.newer.id },
    olderLabel: isSupersededPage(plan.older, pair.older.id)
      ? `${pair.older.label} (earlier version)`
      : pair.older.label,
    newerLabel: pair.newer.label,
    olderName: plan.older.name,
    markedOlder: input.options.markOlder && !isSupersededPage(plan.older, pair.older.id),
    regions: (input.output.pairs[index]?.regions ?? []).map((region) => ({
      change: region.change,
      newerMm: region.newerMm,
      olderMm: region.olderMm,
    })),
  }))
}

const pairKey = (pair: Pick<CompareResultPair, 'older' | 'newer'>) =>
  `${pair.older.documentId}|${pair.older.pageId}>${pair.newer.documentId}|${pair.newer.pageId}`

/** The last run per page pair: `next` replaces the pairs it covers and comes first. */
export function mergeCompareResults(
  previous: readonly CompareResultPair[],
  next: readonly CompareResultPair[],
): CompareResultPair[] {
  const covered = new Set(next.map(pairKey))
  return [...next, ...previous.filter((pair) => !covered.has(pairKey(pair)))]
}

/** The results without one run's pairs (its clouds were removed). */
export const withoutCompareRun = (
  pairs: readonly CompareResultPair[],
  runId: string,
): CompareResultPair[] => pairs.filter((pair) => pair.runId !== runId)

/** One row of the section: a region on a page of the active document. */
export interface CompareResultRow {
  /** Unique in the section. */
  key: string
  runId: string
  pageId: string
  side: PdfCompareSide
  change: PdfCompareChange
  boundsMm: CompareBoxMm
  /** Where Go to centers the view, page mm. */
  centerMm: { x: number; y: number }
}

/** One pair's rows, with its heading. */
export interface CompareResultGroup {
  key: string
  runId: string
  /** "A-201 against A-201 (Set)". */
  heading: string
  side: PdfCompareSide
  rows: CompareResultRow[]
}

export const compareBoxCenter = (box: CompareBoxMm): { x: number; y: number } => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
})

/**
 * The section's groups for `documentId`: each pair whose newer page is in it (the newer bounds),
 * else whose older page is (the older bounds). Pairs of other documents are left out.
 */
export function compareResultGroups(
  pairs: readonly CompareResultPair[],
  documentId: string,
): CompareResultGroup[] {
  return pairs.flatMap((pair) => {
    const side: PdfCompareSide | null =
      pair.newer.documentId === documentId
        ? 'newer'
        : pair.older.documentId === documentId
          ? 'older'
          : null
    if (!side) return []
    const key = pairKey(pair)
    const other = pair.older.documentId === pair.newer.documentId ? '' : ` (${pair.olderName})`
    const heading =
      side === 'newer'
        ? `${pair.newerLabel} against ${pair.olderLabel}${other}`
        : `${pair.olderLabel} (older) against ${pair.newerLabel}`
    const pageId = side === 'newer' ? pair.newer.pageId : pair.older.pageId
    const rows = pair.regions.map((region, index) => {
      const boundsMm = side === 'newer' ? region.newerMm : region.olderMm
      return {
        key: `${key}#${index}`,
        runId: pair.runId,
        pageId,
        side,
        change: region.change,
        boundsMm,
        centerMm: compareBoxCenter(boundsMm),
      }
    })
    return [{ key, runId: pair.runId, heading, side, rows }]
  })
}

/**
 * The row Previous (`-1`) or Next (`1`) goes to from `currentKey`, through every group's rows in
 * order, wrapping around; from none, the first (or the last); null without rows.
 */
export function steppedCompareRow(
  rows: readonly CompareResultRow[],
  currentKey: string | null,
  step: 1 | -1,
): CompareResultRow | null {
  if (!rows.length) return null
  const index = rows.findIndex((row) => row.key === currentKey)
  if (index < 0) return step === 1 ? rows[0] : rows[rows.length - 1]
  return rows[(index + step + rows.length) % rows.length]
}

const CHANGE_LABELS: Readonly<Record<PdfCompareChange, string>> = Object.freeze({
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
})

/** "Added", "Removed", "Changed". */
export const compareChangeLabel = (change: PdfCompareChange): string => CHANGE_LABELS[change]

/** "120 × 45 mm". */
export function compareBoxText(box: CompareBoxMm): string {
  const size = (value: number) => String(Math.max(1, Math.round(value)))
  return `${size(box.maxX - box.minX)} × ${size(box.maxY - box.minY)} mm`
}

// --- Remove compare results -----------------------------------------------------------------------

/** A run whose clouds are in a document. */
export interface CompareRunInfo {
  runId: string
  /** Its clouds in this document. */
  count: number
  /** The clouds' earliest `createdAt` (ISO 8601). */
  createdAt: string
}

/** The compare runs with clouds in `document`, newest first. */
export function compareRunsOf(document: PdfDocument): CompareRunInfo[] {
  const runs = new Map<string, CompareRunInfo>()
  for (const markup of document.records.markups) {
    const runId = markup.compare?.runId
    if (!runId) continue
    const run = runs.get(runId)
    if (!run) runs.set(runId, { runId, count: 1, createdAt: markup.createdAt })
    else {
      run.count++
      if (markup.createdAt < run.createdAt) run.createdAt = markup.createdAt
    }
  }
  return [...runs.values()].sort((a, b) =>
    a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1,
  )
}

/**
 * The runs Remove compare results takes: those of the selected clouds (the context menu over a
 * cloud, or the Document menu with clouds selected), else the document's newest run.
 */
export function compareRunsToRemove(
  document: PdfDocument | null | undefined,
  selected: readonly PdfMarkup[],
): string[] {
  const runIds = [...new Set(selected.flatMap((markup) => markup.compare?.runId ?? []))]
  if (runIds.length) return runIds
  const newest = document ? compareRunsOf(document)[0] : undefined
  return newest ? [newest.runId] : []
}

/** The documents among `documents` with clouds of `runId` (Remove takes one step in each). */
export const compareRunDocuments = (
  documents: readonly PdfDocument[],
  runId: string,
): PdfDocument[] =>
  documents.filter((document) =>
    document.records.markups.some((markup) => markup.compare?.runId === runId),
  )
