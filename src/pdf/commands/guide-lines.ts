/**
 * Guide line and ruler commands (model in `../model/guide-line.ts`). Each is a `HistoryMutation`
 * run as one atomic, undoable command with `runPdfCommand(history, mutation)` (or composed with
 * other mutations into one step).
 *
 * Rules shared by every command here:
 * - a locked guide line refuses every change but unlocking (RG12, as a locked markup:
 *   `LOCKED_GUIDE_LINE_MESSAGE`); a locked line may still be copied (the copies are unlocked);
 * - guide lines on an earlier page version are read-only (`SUPERSEDED_PAGE_MESSAGE`), as markups;
 * - only horizontal and vertical guide lines are made until `RGL-6` (RG8): a transform that would
 *   leave one angled is refused (`GUIDE_LINE_ANGLED_MESSAGE`);
 * - a guide line may lie off its page (it is drawn and snaps only where it crosses the page);
 * - new ids come from `options.newId` (default random), as the markup commands'.
 *
 * Commands: `addGuideLinesMutation`, `moveGuideLinesMutation`, `setGuideLinePositionMutation`,
 * `copyGuideLinesMutation` (Copy and Array), `deleteGuideLinesMutation`,
 * `setGuideLinesLockedMutation`, `updateGuideLinesMutation` (name, color),
 * `transformGuideLinesMutation` (Rotate in 90° steps, Mirror), `flipGuideLinesMutation`,
 * `copyGuideLinesToPagesMutation`, `setRulerOriginMutation`, `setRulerUnitsMutation`.
 */
import {
  applyPoint,
  isFiniteTransform,
  isRigid,
  type Transform2D,
} from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import {
  flippedGuideLine,
  GUIDE_LINE_NAME_MAX,
  guideLineAlong,
  guideLineAtPosition,
  guideLinesCopiedToPages,
  isAxisGuideLine,
  movedGuideLine,
  normalizedGuideLine,
  type PdfGuideLine,
  type PdfRulerUnits,
  PDF_RULER_UNITS,
} from '../model/guide-line'
import { isMarkupColor } from '../model/markup-validation'
import { isSupersededPage, SUPERSEDED_PAGE_MESSAGE } from '../model/page-versions'
import { type MarkupCommandOptions, markupCommandId, refuse } from './markups'

export const LOCKED_GUIDE_LINE_MESSAGE = 'A locked guide line cannot be changed. Unlock it first.'
export const GUIDE_LINE_ANGLED_MESSAGE = 'Guide lines can only be horizontal or vertical for now.'
export const GUIDE_LINE_REFUSALS = Object.freeze({
  none: 'No guide line is selected.',
  gone: 'A selected guide line no longer exists.',
  noPage: 'The guide line’s page is not in the document.',
  noPages: 'Choose the pages to copy the guide lines to.',
  nothingToAdd: 'There is no guide line to add.',
  idTaken: (id: string) => `The guide line id "${id}" is already in use.`,
  name: `A guide line’s name has 1 to ${GUIDE_LINE_NAME_MAX} characters.`,
  color: 'A guide line’s color is #rrggbb.',
  units: 'Ruler units are real or paper.',
  origin: 'The ruler origin needs a point on the page.',
  transform: 'Guide lines move, turn and mirror only; they are not scaled.',
})

/** Options of the commands that make guide lines: ids, and the new ids handed back. */
export interface GuideLineCommandOptions extends MarkupCommandOptions {
  /** The ids of the guide lines the command made, in order. */
  onCreated?: (ids: string[]) => void
}

/** The document's guide line list, created when absent. */
function linesOf(candidate: PdfDocument): PdfGuideLine[] {
  candidate.records.guideLines ??= []
  return candidate.records.guideLines
}

/** Drops an emptied list (saved only with at least one). */
function tidy(candidate: PdfDocument): void {
  if (candidate.records.guideLines && !candidate.records.guideLines.length)
    delete candidate.records.guideLines
}

/** Refuses a page that is not a current page of the document (superseded pages are read-only). */
function refuseNotCurrentPage(candidate: PdfDocument, pageId: string): void {
  if (candidate.pages.some((page) => page.id === pageId)) return
  refuse(isSupersededPage(candidate, pageId) ? SUPERSEDED_PAGE_MESSAGE : GUIDE_LINE_REFUSALS.noPage)
}

/** The guide lines with `ids`, in the document's order; refuses none or an unknown id. */
export function guideLinesById(candidate: PdfDocument, ids: readonly string[]): PdfGuideLine[] {
  if (!ids.length) refuse(GUIDE_LINE_REFUSALS.none)
  const wanted = new Set(ids)
  const found = (candidate.records.guideLines ?? []).filter((line) => wanted.has(line.id))
  if (found.length !== wanted.size) refuse(GUIDE_LINE_REFUSALS.gone)
  return found
}

/** The guide lines with `ids` to change: refuses locked ones and ones on earlier page versions. */
function changeable(candidate: PdfDocument, ids: readonly string[]): PdfGuideLine[] {
  const lines = guideLinesById(candidate, ids)
  for (const line of lines) refuseNotCurrentPage(candidate, line.pageId)
  if (lines.some((line) => line.locked)) refuse(LOCKED_GUIDE_LINE_MESSAGE)
  return lines
}

function refuseAngled(line: PdfGuideLine): PdfGuideLine {
  if (!isAxisGuideLine(line)) refuse(GUIDE_LINE_ANGLED_MESSAGE)
  return line
}

/** Writes `next` in place of the line with its id. */
function replace(candidate: PdfDocument, next: PdfGuideLine): void {
  const list = linesOf(candidate)
  const index = list.findIndex((line) => line.id === next.id)
  list[index] = next
}

/**
 * Adds whole guide lines as given (`createGuideLine`; the ruler drag and the Guide line tool, paste).
 * Refuses none, a repeated id, a page that is not a current page, or an angled line.
 */
export function addGuideLinesMutation(
  lines: readonly PdfGuideLine[],
  options?: GuideLineCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!lines.length) refuse(GUIDE_LINE_REFUSALS.nothingToAdd)
    const list = linesOf(candidate)
    const ids = new Set(list.map((line) => line.id))
    for (const line of lines) {
      if (ids.has(line.id)) refuse(GUIDE_LINE_REFUSALS.idTaken(line.id))
      ids.add(line.id)
      refuseNotCurrentPage(candidate, line.pageId)
      list.push(refuseAngled(normalizedGuideLine(structuredClone(line))))
    }
    options?.onCreated?.(lines.map((line) => line.id))
  }
}

/** Moves the guide lines with `ids` by `delta` (page mm; only the part along each normal counts). */
export function moveGuideLinesMutation(
  ids: readonly string[],
  delta: Point2,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    for (const line of changeable(candidate, ids)) replace(candidate, movedGuideLine(line, delta))
  }
}

/**
 * Moves the guide line `id` to `position` along its normal (`guideLinePosition`: y of a horizontal
 * line, x of a vertical one, page mm): a typed value in its badge.
 */
export function setGuideLinePositionMutation(
  id: string,
  position: number,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!Number.isFinite(position)) refuse('Type a position.')
    const [line] = changeable(candidate, [id])
    replace(candidate, guideLineAtPosition(line, position))
  }
}

/**
 * Copies of the guide lines with `ids`, one set per offset (Copy: one offset; Array: several), on
 * their own pages; unlocked, name and color kept. Locked lines may be copied.
 */
export function copyGuideLinesMutation(
  ids: readonly string[],
  offsets: readonly Point2[],
  options?: GuideLineCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const lines = guideLinesById(candidate, ids)
    for (const line of lines) refuseNotCurrentPage(candidate, line.pageId)
    if (!offsets.length) refuse(GUIDE_LINE_REFUSALS.nothingToAdd)
    const made: string[] = []
    const list = linesOf(candidate)
    for (const offset of offsets)
      for (const line of lines) {
        const copy = movedGuideLine(
          { ...structuredClone(line), id: markupCommandId(options), locked: false },
          offset,
        )
        list.push(copy)
        made.push(copy.id)
      }
    options?.onCreated?.(made)
  }
}

/** Deletes the guide lines with `ids`; refuses a locked one. */
export function deleteGuideLinesMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    changeable(candidate, ids)
    const removed = new Set(ids)
    candidate.records.guideLines = linesOf(candidate).filter((line) => !removed.has(line.id))
    tidy(candidate)
  }
}

/** Locks or unlocks the guide lines with `ids` (RG12, `LK`/`UL`). */
export function setGuideLinesLockedMutation(
  ids: readonly string[],
  locked: boolean,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const lines = guideLinesById(candidate, ids)
    for (const line of lines) refuseNotCurrentPage(candidate, line.pageId)
    for (const line of lines) replace(candidate, { ...line, locked })
  }
}

/** Sets the name and/or color of the guide lines with `ids` (null: none, the preference color). */
export function updateGuideLinesMutation(
  ids: readonly string[],
  patch: { name?: string | null; color?: string | null },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    let name = patch.name
    if (typeof name === 'string') {
      name = name.trim() || null
      if (name && name.length > GUIDE_LINE_NAME_MAX) refuse(GUIDE_LINE_REFUSALS.name)
    }
    const color = typeof patch.color === 'string' ? patch.color.toLowerCase() : patch.color
    if (color != null && !isMarkupColor(color)) refuse(GUIDE_LINE_REFUSALS.color)
    for (const line of changeable(candidate, ids))
      replace(candidate, {
        ...line,
        ...(name !== undefined ? { name } : {}),
        ...(color !== undefined ? { color } : {}),
      })
  }
}

/**
 * The line under a rigid transform (move, rotate, mirror), or null when the transform is not rigid
 * or finite. The result may be angled; the commands refuse that until `RGL-6`.
 */
export function transformedGuideLine(
  line: PdfGuideLine,
  transform: Transform2D,
): PdfGuideLine | null {
  if (!isFiniteTransform(transform) || !isRigid(transform)) return null
  const along = guideLineAlong(line.direction)
  const point = applyPoint(transform, line.point)
  const further = applyPoint(transform, { x: line.point.x + along.x, y: line.point.y + along.y })
  const angle = (Math.atan2(further.y - point.y, further.x - point.x) * 180) / Math.PI
  const snapped = Math.round(angle / 90) * 90
  return normalizedGuideLine({
    ...line,
    point,
    direction: { angle: Math.abs(angle - snapped) < 1e-7 ? snapped : angle },
  })
}

/**
 * The guide lines with `ids` under `transform` (Rotate in 90° steps, Mirror; Move works too).
 * Refuses a transform that scales and one that leaves a line angled (RG8).
 */
export function transformGuideLinesMutation(
  ids: readonly string[],
  transform: Transform2D,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    for (const line of changeable(candidate, ids)) {
      const next = transformedGuideLine(line, transform)
      if (!next) refuse(GUIDE_LINE_REFUSALS.transform)
      replace(candidate, refuseAngled(next))
    }
  }
}

/**
 * Flip orientation (RG8) of the guide lines with `ids`: each turned 90° about its point nearest
 * `about` (the selection's center or the page's), horizontal becoming vertical and back.
 */
export function flipGuideLinesMutation(
  ids: readonly string[],
  about: Point2,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    for (const line of changeable(candidate, ids))
      replace(candidate, refuseAngled(flippedGuideLine(line, about)))
  }
}

/**
 * Copy guide lines to pages… (RG9): the guide lines with `ids` copied to each of `pageIds` at the
 * same page-mm place (`guideLinesCopiedToPages`: not onto their own page, nor where the same line
 * already is). Refuses no target page or one that is not a current page; copying nothing new is no
 * change.
 */
export function copyGuideLinesToPagesMutation(
  ids: readonly string[],
  pageIds: readonly string[],
  options?: GuideLineCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const lines = guideLinesById(candidate, ids)
    if (!pageIds.length) refuse(GUIDE_LINE_REFUSALS.noPages)
    for (const pageId of pageIds) refuseNotCurrentPage(candidate, pageId)
    const copies = guideLinesCopiedToPages(
      lines,
      pageIds,
      () => markupCommandId(options),
      candidate.records.guideLines ?? [],
    )
    if (copies.length) linesOf(candidate).push(...copies)
    options?.onCreated?.(copies.map((line) => line.id))
  }
}

/**
 * Sets the ruler origin of page `pageId` (RG3: the corner square's drag), page mm; null resets it to
 * the page's top left (double-click on the corner square).
 */
export function setRulerOriginMutation(
  pageId: string,
  origin: Point2 | null,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    refuseNotCurrentPage(candidate, pageId)
    const page = candidate.pages.find((item) => item.id === pageId)!
    if (origin === null) {
      delete page.rulerOrigin
      return
    }
    if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) refuse(GUIDE_LINE_REFUSALS.origin)
    page.rulerOrigin = { x: origin.x, y: origin.y }
  }
}

/** Sets what the rulers of the pages `pageIds` read (RG2: Real or Paper); null: the default. */
export function setRulerUnitsMutation(
  pageIds: readonly string[],
  units: PdfRulerUnits | null,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!pageIds.length) refuse('Select pages first.')
    if (units !== null && !PDF_RULER_UNITS.includes(units)) refuse(GUIDE_LINE_REFUSALS.units)
    for (const pageId of pageIds) refuseNotCurrentPage(candidate, pageId)
    const wanted = new Set(pageIds)
    for (const page of candidate.pages) {
      if (!wanted.has(page.id)) continue
      if (units === null) delete page.rulerUnits
      else page.rulerUnits = units
    }
  }
}

/** Removes the guide lines on the pages `pageIds` (Delete pages; pages gone from an opened file). */
export function removeGuideLinesOnPages(
  candidate: PdfDocument,
  pageIds: ReadonlySet<string>,
): void {
  if (!candidate.records.guideLines) return
  candidate.records.guideLines = candidate.records.guideLines.filter(
    (line) => !pageIds.has(line.pageId),
  )
  tidy(candidate)
}
