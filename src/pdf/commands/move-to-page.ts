/**
 * Moving markups to another page of the same document as one undo step: the markups keep their ids,
 * so their groups, replies and links follow, as a delete and an add with the same ids would. A
 * markup in a group brings its whole top-level group, and the groups move with it. `same` keeps the
 * place in page millimetres (from the lower-left corner), moved only as far as it takes to lie on
 * the target page; `fit` also scales the moved markups down about their joint lower-left corner
 * when they are larger than the target page. Refused: a locked markup, a piece of a linked item
 * across a seam, and a calibrated measurement whose scale would change (copy it instead, so the
 * takeoff is not silently re-measured).
 */
import { compose, scaleAbout, translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { isMeasurementMarkup, measurementScale } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { groupMarkupIds, groupWithDescendants, topGroupOf } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import {
  markupCommandTime,
  type MarkupCommandOptions,
  markupExtent,
  markupsById,
  putMarkup,
  refuse,
  refuseLocked,
  transformedMarkup,
} from './markups'

export const PDF_MOVE_TO_PAGE_PLACES = ['same', 'fit'] as const
export type PdfMoveToPagePlace = (typeof PDF_MOVE_TO_PAGE_PLACES)[number]

/** How far a scale may differ and still count as the same, as a fraction of it. */
const SAME_SCALE = 1e-9

export const MOVE_MEASUREMENT_SCALE_MESSAGE =
  'A calibrated measurement cannot move to a page of another scale: its quantity would change. Copy it there instead (copy_markups toPageIds), then delete it here.'

/** The ids `ids` stand for: each markup, with every markup of its top-level group. */
export function idsWithWholeGroups(document: PdfDocument, ids: readonly string[]): string[] {
  const { groups, markups } = document.records
  const out = new Set<string>()
  for (const markup of markupsById(document, ids)) {
    out.add(markup.id)
    const top = topGroupOf(groups, markup)
    if (top) for (const id of groupMarkupIds({ groups, markups }, top)) out.add(id)
  }
  return markups.filter((markup) => out.has(markup.id)).map((markup) => markup.id)
}

/** Whether two scales (null: none) read the same. */
const sameScale = (a: number | null, b: number | null) =>
  a === b || (a !== null && b !== null && Math.abs(a - b) <= SAME_SCALE * Math.max(a, b))

/**
 * Moves the markups `ids` (with their whole groups) to page `toPageId` in one step. `onMoved` gets
 * the ids moved, in record order.
 */
export function moveMarkupsToPageMutation(
  ids: readonly string[],
  toPageId: string,
  place: PdfMoveToPagePlace = 'same',
  options?: MarkupCommandOptions & { onMoved?: (ids: string[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const target = candidate.pages.find((page) => page.id === toPageId)
    if (!target) refuse('The target page is not in the document.')
    const moving = markupsById(candidate, idsWithWholeGroups(candidate, ids)).filter(
      (markup) => markup.pageId !== toPageId,
    )
    if (!moving.length) refuse('The markups are already on that page.')
    refuseLocked(moving)
    if (moving.some((markup) => markup.seamItemId))
      refuse('A piece of an item linked across a seam stays on its sheet.')
    const extents = moving.map(markupExtent)
    const minX = Math.min(...extents.map((e) => e.minX))
    const minY = Math.min(...extents.map((e) => e.minY))
    const maxX = Math.max(...extents.map((e) => e.maxX))
    const maxY = Math.max(...extents.map((e) => e.maxY))
    const width = maxX - minX
    const height = maxY - minY
    const fits = width <= target.widthMm && height <= target.heightMm
    if (!fits && place === 'same')
      refuse(
        'The markups are larger than the target page: move them with at: "fit" to scale them down to it.',
      )
    const factor = fits ? 1 : Math.min(target.widthMm / width, target.heightMm / height)
    // The joint box after the scale, moved onto the page as little as it takes.
    const scaled = { minX, minY, maxX: minX + width * factor, maxY: minY + height * factor }
    const dx =
      scaled.minX < 0
        ? -scaled.minX
        : scaled.maxX > target.widthMm
          ? target.widthMm - scaled.maxX
          : 0
    const dy =
      scaled.minY < 0
        ? -scaled.minY
        : scaled.maxY > target.heightMm
          ? target.heightMm - scaled.maxY
          : 0
    const transform = compose(
      scaleAbout({ x: minX, y: minY }, factor),
      translation({ x: dx, y: dy }),
    )
    const now = markupCommandTime(options)
    const moved: PdfMarkup[] = []
    for (const markup of moving) {
      const next = { ...transformedMarkup(markup, transform, candidate), pageId: toPageId }
      if (isMeasurementMarkup(markup)) {
        const before = measurementScale(candidate, markup)?.ratio ?? null
        if (before !== null) {
          const after = measurementScale(candidate, next as typeof markup)?.ratio ?? null
          if (!sameScale(before, after) || factor !== 1) refuse(MOVE_MEASUREMENT_SCALE_MESSAGE)
        }
      }
      moved.push(next)
    }
    for (const markup of moved) putMarkup(candidate, markup, now)
    // The groups of the moved markups go with them (a group never spans pages).
    const movedIds = new Set(moved.map((markup) => markup.id))
    const groups = new Set<string>()
    for (const markup of moved) {
      const top = topGroupOf(candidate.records.groups, markup)
      if (top) for (const id of groupWithDescendants(candidate.records.groups, top)) groups.add(id)
    }
    candidate.records.groups = candidate.records.groups.map((group) =>
      groups.has(group.id) ? { ...group, pageId: toPageId } : group,
    )
    options?.onMoved?.(candidate.records.markups.filter((m) => movedIds.has(m.id)).map((m) => m.id))
  }
}
