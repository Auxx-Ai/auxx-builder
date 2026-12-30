/**
 * Page scales and scale regions as commands (brief `P3-f`). Each is one atomic `PdfHistory` command
 * (one undo step): measurements save only their page geometry and take their scale live
 * (`scaleAt`), so a recalibration updates every value on the pages or regions it touches in that
 * one step.
 *
 * - **Set a scale** (Calibrate, Choose a scale) for the page scale or a region, on many pages at
 *   once (Apply to, the page picker: This page, Selected pages, All pages, a range such as
 *   "1-5, 8" or page labels). A page scale is created where
 *   a page has none and replaced (same id) where it has one. A region's scale goes to that region
 *   and, on the other pages applied to, to their regions of the same name.
 * - **Add a region** (Scale region): refuses an outline that crosses itself or overlaps another
 *   region of its page ("Scale regions cannot overlap.").
 * - **Edit a region's outline**, **rename** it (unique on its page), **change the format** of
 *   scales, **delete** scales. Deleting a scale measurements use is allowed: they fall back to the
 *   page scale or read "Not calibrated".
 *
 * Saved picked points are rounded to the 0.001 mm grid, region outlines to 0.01 mm
 * (`roundCalibrationPoints`).
 */
import { withoutAutoSetupMark } from '../model/auto-setup-mark'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { PDF_MEASURE } from '../../config/pdf-policy'
import type { PdfCalibration, PdfCalibrationSource, PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument, PdfPage } from '../model/document'
import { createCalibration } from '../model/factory'
import { isCalibrationRatio } from '../model/measure-validation'
import { roundCalibrationPoints } from '../model/serialization'
import {
  isScaleRegion,
  nextScaleRegionName,
  type PdfScaleRegionCalibration,
  pageRegions,
  pageScaleOf,
  regionNameTaken,
  regionPlacementRefusal,
} from '../measure/regions'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { findOrRefuse, type MarkupCommandOptions, markupCommandId, refuse } from './markups'
import { type PdfPageTarget, resolvePageTarget } from './page-target'

// ── Messages ─────────────────────────────────────────────────────────────────────────────────

export const CALIBRATION_GONE_MESSAGE = 'The scale no longer exists.'
export const REGION_GONE_MESSAGE = 'The scale region no longer exists.'
export const PAGE_GONE_MESSAGE = 'The page is not in the document.'
export const REGION_NAME_BLANK_MESSAGE = 'A scale region needs a name.'
export const REGION_OFF_PAGE_MESSAGE = 'A scale region must lie on its page.'
export const NO_TARGET_PAGES_MESSAGE = 'Choose at least one page.'
export const CALIBRATION_POINTS_TOO_CLOSE_MESSAGE = `Pick two points at least ${PDF_MEASURE.minCalibrationPaperMm} mm apart on the page.`
export const REAL_LENGTH_MESSAGE = 'Enter a real length greater than zero.'
export const RATIO_RANGE_MESSAGE = `The scale must lie between 1:${PDF_MEASURE.ratioRange[0]} and 1:${PDF_MEASURE.ratioRange[1].toLocaleString('en-US')}.`
export const regionNameTakenMessage = (name: string): string =>
  `There is already a scale region named "${name}" on this page.`
export const regionMissingOnPagesMessage = (name: string, pages: readonly string[]): string =>
  `There is no scale region named "${name}" on page ${pages.join(', ')}.`

// ── Scale values ─────────────────────────────────────────────────────────────────────────────

/** What a calibration sets: the ratio, where it came from and the units it shows (M3). */
export interface PdfScaleInput {
  /** Real mm per paper mm. */
  ratio: number
  source: PdfCalibrationSource
  format: PdfMeasureFormat
}

/**
 * The ratio of a two-point calibration: the typed real length over the paper distance of `a` and
 * `b`. Refuses points closer than `PDF_MEASURE.minCalibrationPaperMm`, a real length that is not
 * positive and a ratio outside `PDF_MEASURE.ratioRange`.
 */
export function pointsCalibrationRatio(
  a: Point2,
  b: Point2,
  realMm: number,
): { ok: true; ratio: number } | { ok: false; error: string } {
  const paperMm = Math.hypot(b.x - a.x, b.y - a.y)
  if (!(paperMm >= PDF_MEASURE.minCalibrationPaperMm))
    return { ok: false, error: CALIBRATION_POINTS_TOO_CLOSE_MESSAGE }
  if (!(Number.isFinite(realMm) && realMm > 0)) return { ok: false, error: REAL_LENGTH_MESSAGE }
  const ratio = realMm / paperMm
  return isCalibrationRatio(ratio) ? { ok: true, ratio } : { ok: false, error: RATIO_RANGE_MESSAGE }
}

/** The scale input of a two-point calibration, or the refusal. */
export function pointsScaleInput(
  a: Point2,
  b: Point2,
  realMm: number,
  format: PdfMeasureFormat,
): { ok: true; scale: PdfScaleInput } | { ok: false; error: string } {
  const ratio = pointsCalibrationRatio(a, b, realMm)
  if (!ratio.ok) return ratio
  return {
    ok: true,
    scale: {
      ratio: ratio.ratio,
      source: { kind: 'points', a: { ...a }, b: { ...b }, realMm },
      format: structuredClone(format),
    },
  }
}

function checkedScale(scale: PdfScaleInput): PdfScaleInput {
  if (!isCalibrationRatio(scale.ratio)) refuse(RATIO_RANGE_MESSAGE)
  return structuredClone(scale)
}

// ── Apply to ─────────────────────────────────────────────────────────────────────────────────

/**
 * The Calibrate dialog's and bar's Apply to: the page picker's target (`./page-target`: This page,
 * Selected pages, All pages, Pages "1-5, 8" or labels).
 */
export type PdfApplyTo = PdfPageTarget

export {
  PAGE_RANGE_FORMAT_MESSAGE,
  pageRangeOutOfBoundsMessage,
  parsePageRange,
} from './page-target'

/**
 * The ids of the pages an Apply to names, in document order; `currentPageId` for This page and
 * `selectedPageIds` (the Pages panel's selection) for Selected pages.
 */
export function applyToPageIds(
  document: PdfDocument,
  currentPageId: string,
  applyTo: PdfPageTarget,
  selectedPageIds: readonly string[] = [],
): { ok: true; pageIds: string[] } | { ok: false; error: string } {
  return resolvePageTarget(document, applyTo, { currentPageId, selectedPageIds })
}

// ── Lookups ──────────────────────────────────────────────────────────────────────────────────

function pageOf(candidate: PdfDocument, pageId: string): PdfPage {
  return findOrRefuse(candidate.pages, pageId, PAGE_GONE_MESSAGE)
}

function calibrationOf(candidate: PdfDocument, id: string): PdfCalibration {
  return findOrRefuse(candidate.records.calibrations, id, CALIBRATION_GONE_MESSAGE)
}

function regionOf(candidate: PdfDocument, id: string): PdfScaleRegionCalibration {
  const calibration = candidate.records.calibrations.find((item) => item.id === id)
  if (!calibration || !isScaleRegion(calibration)) refuse(REGION_GONE_MESSAGE)
  return calibration
}

/** Replaces the calibration with the same id by `next`, rounded. */
function store(candidate: PdfDocument, next: PdfCalibration): void {
  const list = candidate.records.calibrations
  const index = list.findIndex((item) => item.id === next.id)
  const rounded = roundCalibrationPoints(next)
  if (index < 0) list.push(rounded)
  else list[index] = rounded
}

const pageLabel = (candidate: PdfDocument, pageId: string): string =>
  candidate.pages.find((page) => page.id === pageId)?.label ?? pageId

function outlineOnPage(outline: readonly Point2[], page: PdfPage): boolean {
  const e = 1e-6
  return outline.every(
    (p) => p.x >= -e && p.y >= -e && p.x <= page.widthMm + e && p.y <= page.heightMm + e,
  )
}

// ── Set a scale ──────────────────────────────────────────────────────────────────────────────

/** What a Set scale writes to: the page scale, or a region (and same-named regions elsewhere). */
export type PdfScaleTarget = { kind: 'page' } | { kind: 'region'; calibrationId: string }

/**
 * Sets the scale of `target` on each page of `pageIds` in one step. For the page scale, each page
 * gets one (created, or replaced keeping its id). For a region, the region itself and, on the
 * other pages of `pageIds`, the region with the same name (case-insensitive); refuses when one of
 * those pages has none.
 */
export function setScaleMutation(
  target: PdfScaleTarget,
  pageIds: readonly string[],
  scale: PdfScaleInput,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const checked = checkedScale(scale)
    // A hand edit clears Auto-setup's mark (AS10); its own step marks again after.
    const withScale = (calibration: PdfCalibration): PdfCalibration => ({
      ...withoutAutoSetupMark(calibration),
      ratio: checked.ratio,
      source: structuredClone(checked.source),
      format: structuredClone(checked.format),
    })
    if (target.kind === 'page') {
      if (!pageIds.length) refuse(NO_TARGET_PAGES_MESSAGE)
      for (const pageId of new Set(pageIds)) {
        pageOf(candidate, pageId)
        const existing = pageScaleOf(candidate, pageId)
        store(
          candidate,
          existing
            ? withScale(existing)
            : createCalibration({ pageId, region: null, ...checked }, () =>
                markupCommandId(options),
              ),
        )
      }
      return
    }
    const region = regionOf(candidate, target.calibrationId)
    const name = region.region.name.trim().toLowerCase()
    const targets: PdfScaleRegionCalibration[] = [region]
    const missing: string[] = []
    for (const pageId of new Set(pageIds)) {
      if (pageId === region.pageId) continue
      pageOf(candidate, pageId)
      const match = pageRegions(candidate, pageId).find(
        (other) => other.region.name.trim().toLowerCase() === name,
      )
      if (match) targets.push(match)
      else missing.push(pageLabel(candidate, pageId))
    }
    if (missing.length) refuse(regionMissingOnPagesMessage(region.region.name, missing))
    for (const item of targets) store(candidate, withScale(item))
  }
}

/** Sets the scale of `target` on `pageIds` (see `setScaleMutation`). */
export function setPdfScale(
  history: PdfHistory,
  target: PdfScaleTarget,
  pageIds: readonly string[],
  scale: PdfScaleInput,
  options?: MarkupCommandOptions,
): PdfCommandResult {
  return runPdfCommand(history, setScaleMutation(target, pageIds, scale, options))
}

// ── Regions ──────────────────────────────────────────────────────────────────────────────────

export interface NewScaleRegionInput {
  pageId: string
  /** Absent or blank: the next "Region N" of the page. */
  name?: string
  /** Closed and simple, page mm, first point not repeated. */
  outline: readonly Point2[]
  scale: PdfScaleInput
}

/** Adds a region; refuses an invalid outline, one off its page, an overlap or a taken name. */
export function addScaleRegionMutation(
  input: NewScaleRegionInput,
  options?: MarkupCommandOptions & { onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const page = pageOf(candidate, input.pageId)
    const outline = input.outline.map((p) => ({ x: p.x, y: p.y }))
    const refusal = regionPlacementRefusal(candidate, page.id, outline)
    if (refusal) refuse(refusal)
    if (!outlineOnPage(outline, page)) refuse(REGION_OFF_PAGE_MESSAGE)
    const name = input.name?.trim() || nextScaleRegionName(candidate, page.id)
    if (regionNameTaken(candidate, page.id, name)) refuse(regionNameTakenMessage(name))
    const checked = checkedScale(input.scale)
    const calibration = createCalibration(
      { pageId: page.id, region: { name, outline }, ...checked },
      () => markupCommandId(options),
    )
    store(candidate, calibration)
    options?.onAdded?.(calibration.id)
  }
}

/** Adds a region; returns its id when committed. */
export function addPdfScaleRegion(
  history: PdfHistory,
  input: NewScaleRegionInput,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; calibrationId: string | null } {
  let calibrationId: string | null = null
  const result = runPdfCommand(
    history,
    addScaleRegionMutation(input, { ...options, onAdded: (id) => (calibrationId = id) }),
  )
  return { result, calibrationId: result.status === 'committed' ? calibrationId : null }
}

/** Replaces a region's outline (vertex grips, Edit sketch); refuses as adding does. */
export function setScaleRegionOutlineMutation(
  id: string,
  outline: readonly Point2[],
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const region = regionOf(candidate, id)
    const page = pageOf(candidate, region.pageId)
    const next = outline.map((p) => ({ x: p.x, y: p.y }))
    const refusal = regionPlacementRefusal(candidate, page.id, next, id)
    if (refusal) refuse(refusal)
    if (!outlineOnPage(next, page)) refuse(REGION_OFF_PAGE_MESSAGE)
    store(candidate, {
      ...withoutAutoSetupMark(region),
      region: { ...region.region, outline: next },
    })
  }
}

export function setPdfScaleRegionOutline(
  history: PdfHistory,
  id: string,
  outline: readonly Point2[],
): PdfCommandResult {
  return runPdfCommand(history, setScaleRegionOutlineMutation(id, outline))
}

/** Renames a region: trimmed, not blank, unique on its page (case-insensitive). */
export function renameScaleRegionMutation(id: string, name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const region = regionOf(candidate, id)
    const trimmed = name.trim()
    if (!trimmed) refuse(REGION_NAME_BLANK_MESSAGE)
    if (regionNameTaken(candidate, region.pageId, trimmed, id))
      refuse(regionNameTakenMessage(trimmed))
    store(candidate, {
      ...withoutAutoSetupMark(region),
      region: { ...region.region, name: trimmed },
    })
  }
}

export function renamePdfScaleRegion(
  history: PdfHistory,
  id: string,
  name: string,
): PdfCommandResult {
  return runPdfCommand(history, renameScaleRegionMutation(id, name))
}

// ── Format and delete ────────────────────────────────────────────────────────────────────────

/** Sets the display units and precision (M3) of one or more scales; the ratio stays. */
export function setCalibrationFormatMutation(
  ids: readonly string[],
  format: PdfMeasureFormat,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!ids.length) refuse(CALIBRATION_GONE_MESSAGE)
    for (const id of new Set(ids))
      store(candidate, { ...calibrationOf(candidate, id), format: structuredClone(format) })
  }
}

export function setPdfCalibrationFormat(
  history: PdfHistory,
  ids: readonly string[],
  format: PdfMeasureFormat,
): PdfCommandResult {
  return runPdfCommand(history, setCalibrationFormatMutation(ids, format))
}

/**
 * Deletes page scales and regions in one step. Measurements that used them take the page scale
 * (a deleted region) or read "Not calibrated" (a deleted page scale) until recalibrated.
 */
export function deleteCalibrationsMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const doomed = new Set(ids)
    if (!doomed.size) refuse(CALIBRATION_GONE_MESSAGE)
    for (const id of doomed) calibrationOf(candidate, id)
    candidate.records.calibrations = candidate.records.calibrations.filter(
      (item) => !doomed.has(item.id),
    )
  }
}

export function deletePdfCalibrations(
  history: PdfHistory,
  ids: readonly string[],
): PdfCommandResult {
  return runPdfCommand(history, deleteCalibrationsMutation(ids))
}
