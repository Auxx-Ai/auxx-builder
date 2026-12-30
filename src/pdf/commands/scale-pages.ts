/**
 * Scales across pages as commands (PDF scales across pages): each is one atomic `PdfHistory`
 * command (one undo step) for every page it changes.
 *
 * - **Remove scale** (Pages panel): the page scales of the pages, not their regions.
 * - **Set page scales** (Detect scales' Apply): each page its own scale.
 * - **Copy scale** (Copy scale from…, Copy to pages…, Copy region to pages…): the source page's
 *   page scale and/or scale regions to other pages. A points calibration is copied as its ratio
 *   (its two points belong to the source page). A target page whose regions cannot take a copied
 *   region (too small, a region of the same name, an overlap) is refused whole and reported; the
 *   other pages still get the copy.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfCalibration, PdfCalibrationSource } from '../model/calibration'
import type { PdfDocument, PdfPage } from '../model/document'
import { createCalibration } from '../model/factory'
import {
  overlappingRegions,
  outlineBounds,
  type PdfScaleRegionCalibration,
  pageRegions,
  pageScaleOf,
} from '../measure/regions'
import { type PdfScaleInput, setScaleMutation } from './calibrations'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { findOrRefuse, type MarkupCommandOptions, markupCommandId, refuse } from './markups'
import { PAGE_GONE_MESSAGE } from './page-target'

export const NO_PAGE_SCALES_MESSAGE = 'None of these pages has a page scale.'
export const NO_SCALES_CHOSEN_MESSAGE = 'Choose a scale for at least one page.'
export const NOTHING_TO_COPY_CHOSEN_MESSAGE = 'Choose the page scale, the scale regions or both.'
export const NO_COPY_TARGETS_MESSAGE = 'Choose at least one page other than the one copied from.'
export const noScaleToCopyMessage = (label: string): string => `Page ${label} has no scale to copy.`
export const noPageScaleToCopyMessage = (label: string): string =>
  `Page ${label} has no page scale.`
export const noRegionsToCopyMessage = (label: string): string =>
  `Page ${label} has no scale regions.`
export const regionTooLargeReason = (name: string): string => `too small for ${name}`
export const regionNameExistsReason = (name: string): string => `already has ${name}`
export const regionOverlapReason = (name: string): string => `overlaps ${name}`

const pageOf = (candidate: PdfDocument, pageId: string): PdfPage =>
  findOrRefuse(candidate.pages, pageId, PAGE_GONE_MESSAGE)

// ── Remove scale ─────────────────────────────────────────────────────────────────────────────

/**
 * Removes the page scale of each page that has one (regions stay): measurements read "Not
 * calibrated" or take their region's scale. Refuses when none of the pages has one.
 */
export function removePageScalesMutation(pageIds: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const pages = new Set(pageIds)
    const doomed = candidate.records.calibrations.filter(
      (item) => item.region === null && pages.has(item.pageId),
    )
    if (!doomed.length) refuse(NO_PAGE_SCALES_MESSAGE)
    const ids = new Set(doomed.map((item) => item.id))
    candidate.records.calibrations = candidate.records.calibrations.filter(
      (item) => !ids.has(item.id),
    )
  }
}

export function removePdfPageScales(
  history: PdfHistory,
  pageIds: readonly string[],
): PdfCommandResult {
  return runPdfCommand(history, removePageScalesMutation(pageIds))
}

// ── Set page scales ──────────────────────────────────────────────────────────────────────────

/** One page and the scale it gets. */
export interface PdfPageScaleEntry {
  pageId: string
  scale: PdfScaleInput
}

/** Sets each page's own page scale (created, or replaced keeping its id), all in one step. */
export function setPageScalesMutation(
  entries: readonly PdfPageScaleEntry[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!entries.length) refuse(NO_SCALES_CHOSEN_MESSAGE)
    for (const entry of entries)
      setScaleMutation({ kind: 'page' }, [entry.pageId], entry.scale, options)(candidate, base)
  }
}

// ── Copy scale ───────────────────────────────────────────────────────────────────────────────

export interface PdfCopyScaleOptions {
  /** Copy the source's page scale. */
  pageScale: boolean
  /** Copy the source's scale regions. */
  regions: boolean
  /** Only these regions of the source (Copy region to pages…); absent: every region. */
  regionIds?: readonly string[]
  /** A region of the same name on a target page is replaced; else that page is refused. */
  replaceSameName?: boolean
}

/** A target page that got nothing, and why ("overlaps Detail 3"). */
export interface PdfCopyScaleRefusal {
  pageId: string
  label: string
  reason: string
}

export interface PdfCopyScaleReport {
  /** The pages that got the copy, in document order. */
  copiedPageIds: string[]
  refused: PdfCopyScaleRefusal[]
}

/** "A-205: overlaps Detail 3". */
export const copyRefusalText = (refusal: PdfCopyScaleRefusal): string =>
  `${refusal.label}: ${refusal.reason}`

/** What a copy writes: the scale with a points source replaced by its ratio as a custom scale. */
function copiedScale(calibration: PdfCalibration): PdfScaleInput {
  const source: PdfCalibrationSource =
    calibration.source.kind === 'points'
      ? { kind: 'preset', presetId: 'custom' }
      : structuredClone(calibration.source)
  return { ratio: calibration.ratio, source, format: structuredClone(calibration.format) }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Why `page` cannot take `regions` (the first reason), or null; `replaced` gets the page's
 * regions of the same names when `replaceSameName`.
 */
function regionsRefusal(
  candidate: PdfDocument,
  page: PdfPage,
  regions: readonly PdfScaleRegionCalibration[],
  replaceSameName: boolean,
  replaced: Set<string>,
): string | null {
  const existing = pageRegions(candidate, page.id)
  const e = 1e-6
  for (const region of regions) {
    const bounds = outlineBounds(region.region.outline)
    if (bounds.minX < -e || bounds.minY < -e) return regionTooLargeReason(region.region.name)
    if (bounds.maxX > page.widthMm + e || bounds.maxY > page.heightMm + e)
      return regionTooLargeReason(region.region.name)
    const named = existing.filter((other) => sameName(other.region.name, region.region.name))
    if (named.length && !replaceSameName) return regionNameExistsReason(region.region.name)
    for (const other of named) replaced.add(other.id)
  }
  for (const region of regions) {
    const overlap = overlappingRegions(candidate, page.id, region.region.outline).find(
      (other) => !replaced.has(other.id),
    )
    if (overlap) return regionOverlapReason(overlap.region.name)
  }
  return null
}

/**
 * Copies the page scale and/or the scale regions of `sourcePageId` to `targetPageIds` (the
 * source itself skipped) in one step. An existing page scale on a target is replaced (its id
 * kept); regions keep name, outline, ratio and format. A target refused for its regions gets
 * nothing; `onReport` lists the copied and refused pages. Refuses the command when nothing can
 * be copied or every target is refused.
 */
export function copyScaleMutation(
  sourcePageId: string,
  targetPageIds: readonly string[],
  copy: PdfCopyScaleOptions,
  options?: MarkupCommandOptions & { onReport?: (report: PdfCopyScaleReport) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const source = pageOf(candidate, sourcePageId)
    if (!copy.pageScale && !copy.regions) refuse(NOTHING_TO_COPY_CHOSEN_MESSAGE)
    const pageScale = copy.pageScale ? pageScaleOf(candidate, source.id) : null
    const wanted = copy.regionIds ? new Set(copy.regionIds) : null
    const regions = copy.regions
      ? pageRegions(candidate, source.id).filter((region) => !wanted || wanted.has(region.id))
      : []
    if (!pageScale && !regions.length) {
      if (copy.pageScale && !copy.regions) refuse(noPageScaleToCopyMessage(source.label))
      if (copy.regions && !copy.pageScale) refuse(noRegionsToCopyMessage(source.label))
      refuse(noScaleToCopyMessage(source.label))
    }
    const order = new Map(candidate.pages.map((page, index) => [page.id, index]))
    const targets = [...new Set(targetPageIds)]
      .filter((pageId) => pageId !== source.id)
      .map((pageId) => pageOf(candidate, pageId))
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    if (!targets.length) refuse(NO_COPY_TARGETS_MESSAGE)
    const newId = () => markupCommandId(options)
    const report: PdfCopyScaleReport = { copiedPageIds: [], refused: [] }
    for (const page of targets) {
      const replaced = new Set<string>()
      const reason = regions.length
        ? regionsRefusal(candidate, page, regions, copy.replaceSameName === true, replaced)
        : null
      if (reason) {
        report.refused.push({ pageId: page.id, label: page.label, reason })
        continue
      }
      if (pageScale)
        setScaleMutation(
          { kind: 'page' },
          [page.id],
          copiedScale(pageScale),
          options,
        )(candidate, candidate)
      if (replaced.size)
        candidate.records.calibrations = candidate.records.calibrations.filter(
          (item) => !replaced.has(item.id),
        )
      for (const region of regions)
        candidate.records.calibrations.push(
          createCalibration(
            {
              pageId: page.id,
              region: {
                name: region.region.name,
                outline: region.region.outline.map((p) => ({ x: p.x, y: p.y })),
              },
              ...copiedScale(region),
            },
            newId,
          ),
        )
      report.copiedPageIds.push(page.id)
    }
    if (!report.copiedPageIds.length)
      refuse(report.refused.map(copyRefusalText).join('; ') || NO_COPY_TARGETS_MESSAGE)
    options?.onReport?.(report)
  }
}

/** Copies scales (see `copyScaleMutation`); returns the report when committed. */
export function copyPdfScale(
  history: PdfHistory,
  sourcePageId: string,
  targetPageIds: readonly string[],
  copy: PdfCopyScaleOptions,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; report: PdfCopyScaleReport | null } {
  let report: PdfCopyScaleReport | null = null
  const result = runPdfCommand(
    history,
    copyScaleMutation(sourcePageId, targetPageIds, copy, {
      ...options,
      onReport: (next) => (report = next),
    }),
  )
  return { result, report: result.status === 'committed' ? report : null }
}
