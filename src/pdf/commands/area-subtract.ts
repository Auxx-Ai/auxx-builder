/**
 * Cutting a new Area out of the Areas of other conditions under it (improvement log IL-90), so the
 * regions of one floor never overlap: an Area of "Slab 12″" drawn over the "Slab 8″" Area is
 * subtracted from it in the same undo step as the add.
 *
 * `overlappingAreaIds` names the Areas a region overlaps (the app's prompt, the agent's
 * `subtractFrom: 'overlapping'`); `subtractAreaMutation` runs inside the add's mutation, so both
 * edits are one undo step. An Area the cut covers whole is deleted.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { loopsWithEdgeTagsByPlace } from '../model/edge-tags'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { regionOverlapsThatCount, subtractRegionLoops } from '../model/region-repair'
import {
  markupCommandTime,
  type MarkupCommandOptions,
  type PdfMarkupGeometryEdit,
  refuse,
  setMarkupGeometriesMutation,
} from './markups'

type AreaMarkup = Extract<PdfMeasurementMarkup, { kind: 'measure-area' }>

const isArea = (markup: PdfMarkup): markup is AreaMarkup => markup.kind === 'measure-area'

/** A region about to be added (or just added): where it is and which condition it takes. */
export interface PdfAreaCut {
  pageId: string
  /** Its condition (measurement type); Areas of this condition are never subtracted from. */
  typeId: string
  loops: readonly (readonly PdfMeasureVertex[])[]
  /** The Area itself, once added (never subtracted from itself). */
  id?: string
}

/**
 * The Areas of other conditions on the cut's page whose filled region overlaps the cut's (touching
 * borders and a sliver along them do not count, `regionOverlapsThatCount`), in the document's order.
 * Locked Areas are left out (they cannot change).
 */
export function overlappingAreaIds(document: PdfDocument, cut: PdfAreaCut): string[] {
  return document.records.markups
    .filter(
      (markup): markup is AreaMarkup =>
        isArea(markup) &&
        markup.id !== cut.id &&
        markup.pageId === cut.pageId &&
        markup.typeId !== cut.typeId &&
        !markup.locked,
    )
    .filter((markup) => !!regionOverlapsThatCount(markup.geometry.loops, cut.loops)?.length)
    .map((markup) => markup.id)
}

/** What a subtraction did to each Area. */
export interface PdfAreaSubtractResult {
  /** Areas with the cut taken out of them. */
  subtracted: string[]
  /** Areas the cut covered whole, deleted. */
  removed: string[]
  /** Areas the overlap could not be taken from (the result is no valid region), left as they were. */
  skipped: string[]
}

export const AREA_SUBTRACT_TARGET_MESSAGE = 'Only Areas on the same page can be subtracted from.'

/**
 * Takes the Area `cutId` (already in the candidate) out of `targets`: `'overlapping'` (the Areas of
 * other conditions it overlaps, `overlappingAreaIds`) or named Areas (any condition; refused when
 * one is not an Area on the cut's page, is locked, or is the cut itself). Each target takes the
 * region minus the cut; one the cut covers whole is deleted. `onResult` hears what happened.
 */
export function subtractAreaMutation(
  cutId: string,
  targets: 'overlapping' | readonly string[],
  options: MarkupCommandOptions & { onResult?: (result: PdfAreaSubtractResult) => void } = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const cut = candidate.records.markups.find((markup) => markup.id === cutId)
    if (!cut || !isArea(cut)) refuse('The Area to subtract no longer exists.')
    const area = cut as AreaMarkup
    const ids =
      targets === 'overlapping'
        ? overlappingAreaIds(candidate, {
            id: area.id,
            pageId: area.pageId,
            typeId: area.typeId,
            loops: area.geometry.loops,
          })
        : [...new Set(targets)]
    if (targets !== 'overlapping')
      for (const id of ids) {
        const target = candidate.records.markups.find((markup) => markup.id === id)
        if (!target) refuse(`The markup "${id}" no longer exists.`)
        if (id === area.id) refuse('An Area cannot be subtracted from itself.')
        if (!isArea(target) || target.pageId !== area.pageId) refuse(AREA_SUBTRACT_TARGET_MESSAGE)
        if (target.locked) refuse('A locked markup cannot be changed. Unlock it first.')
      }
    const now = markupCommandTime(options)
    const result: PdfAreaSubtractResult = { subtracted: [], removed: [], skipped: [] }
    const edits: PdfMarkupGeometryEdit[] = []
    for (const id of ids) {
      const target = candidate.records.markups.find((markup) => markup.id === id) as AreaMarkup
      const cutOut = subtractRegionLoops(target.geometry.loops, area.geometry.loops)
      if (cutOut.status === 'unchanged') continue
      if (cutOut.status === 'failed') result.skipped.push(id)
      else if (cutOut.status === 'empty') result.removed.push(id)
      else {
        // The old hole values no longer pair with the new loops by index (the cut may merge or
        // reorder holes): left out, so the reconcile step carries them by overlap (HF6).
        const { holeFields: _values, ...geometry } = target.geometry
        // Each edge left of the Area keeps its tags; the cut's edges are new.
        const loops = loopsWithEdgeTagsByPlace(cutOut.loops, target.geometry.loops)
        edits.push({ id, geometry: { ...geometry, loops } })
        result.subtracted.push(id)
      }
    }
    if (edits.length) setMarkupGeometriesMutation(edits, { now })(candidate, base)
    if (result.removed.length) {
      const removed = new Set(result.removed)
      candidate.records.markups = candidate.records.markups.filter((m) => !removed.has(m.id))
    }
    options.onResult?.(result)
  }
}
