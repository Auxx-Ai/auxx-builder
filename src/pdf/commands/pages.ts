/**
 * Page operations on a PDF document (Insert pages, copy, paste, duplicate, delete and move in the
 * Pages section), each one atomic `PdfHistory` command.
 *
 * - **Insert** takes the new source (the old file with the new pages appended,
 *   `session/page-files`) and the new pages, placed at an index of the page order; markups,
 *   calibrations (page scales and scale regions) and the measurement types the markups need come in
 *   the same step. Undo restores the old source with the old page list.
 * - **Delete** removes pages with the markups and calibrations on them; the last page cannot be
 *   deleted. Their pages stay in the source file, unused (export writes only the document's pages).
 * - **Move** changes the page order only (the Pages section's drag and Alt ↑/↓).
 * - A new page's label is the next free number after the highest numbered label; a copy keeps its
 *   label with " (2)", " (3)"… so labels stay unique (Go to page).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument, PdfPage, PdfSource } from '../model/document'
import {
  isBuiltInFieldId,
  type PdfField,
  type PdfFieldPlaceValues,
  type PdfFieldValues,
} from '../model/field'
import { countItemGroupsOf } from '../model/count-geometry'
import type { PdfGuideLine } from '../model/guide-line'
import type { PdfMarkup } from '../model/markup'
import type { PdfMarkupType } from '../model/markup-type'
import type { PdfLinearSegment } from '../model/measurement'
import type { PdfMeasurementType } from '../model/measurement-type'
import { withEarlierVersions } from '../model/page-versions'
import { adoptMarkupTypes } from './markup-types'
import { markupCommandId, refuse } from './markups'
import { adoptMeasurementTypes } from './measurement-types'
import { adoptPastedZoneFields } from './zones'
import { removeFormWidgetsOnPages } from './form-authoring'
import { removeGuideLinesOnPages } from './guide-lines'

export const PAGE_REFUSALS = Object.freeze({
  lastPage: 'A PDF keeps at least one page.',
  noPages: 'Select pages first.',
  gone: 'A page no longer exists.',
  stale: 'The PDF changed while the pages were added; try again.',
})

/** Labels for `count` new pages: copies keep theirs with a suffix, others are numbered on. */
export function newPageLabels(
  existing: readonly Pick<PdfPage, 'label'>[],
  wanted: readonly (string | null)[],
): string[] {
  const taken = new Set(existing.map((page) => page.label.toLowerCase()))
  let number = Math.max(
    existing.length,
    ...existing.map((page) => (/^\d+$/.test(page.label) ? Number(page.label) : 0)),
  )
  return wanted.map((label) => {
    let next: string
    if (label === null || /^\d+$/.test(label)) {
      do next = String(++number)
      while (taken.has(next))
    } else {
      next = label
      for (let copy = 2; taken.has(next.toLowerCase()); copy++) next = `${label} (${copy})`
    }
    taken.add(next.toLowerCase())
    return next
  })
}

/**
 * Inserts `pages` at `index` of the page order with the document's new `source`, and `markups` and
 * `calibrations` (already on the new pages' ids). Measurements take the types they use from
 * `measurementTypes` (copied from their document) or the kind's Default (`adoptMeasurementTypes`);
 * plain markups the markup types they follow, the target's of the same kind and name winning over
 * `markupTypes` (`adoptMarkupTypes`). `previousAssetId` is the source the pages were built on: a
 * document whose source changed meanwhile is refused (its file no longer has those indexes).
 */
export function insertPagesMutation(input: {
  previousAssetId: string
  source: PdfSource
  index: number
  pages: PdfPage[]
  markups?: PdfMarkup[]
  calibrations?: PdfCalibration[]
  /** Guide lines of the new pages (already on their ids; page paste and duplicate, RG9). */
  guideLines?: PdfGuideLine[]
  measurementTypes?: PdfMeasurementType[]
  /** The markup types the plain markups among `markups` follow, from their document (MT2). */
  markupTypes?: PdfMarkupType[]
  /**
   * The project fields the values among `markups` are held by (their document's `records.fields`),
   * adopted by `adoptPastedFields`.
   */
  fields?: PdfField[]
  onInserted?: (ids: string[]) => void
}): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (candidate.source.assetId !== input.previousAssetId) refuse(PAGE_REFUSALS.stale)
    if (!input.pages.length) refuse(PAGE_REFUSALS.noPages)
    candidate.source = { ...input.source }
    const index = Math.max(0, Math.min(input.index, candidate.pages.length))
    candidate.pages.splice(index, 0, ...structuredClone(input.pages))
    if (input.markups?.length) {
      const markups = structuredClone(input.markups)
      adoptMeasurementTypes(candidate, markups, input.measurementTypes)
      adoptMarkupTypes(candidate, markups, input.markupTypes ?? [])
      candidate.records.markups.push(...markups)
      // The zones' fields by C's rules (F12), then every other holder's (objects, items, edges).
      adoptPastedZoneFields(
        candidate,
        new Set(markups.map((markup) => markup.id)),
        input.fields ?? [],
        () => markupCommandId(),
      )
      adoptPastedFields(candidate, markups, input.fields ?? [])
    }
    if (input.calibrations?.length)
      candidate.records.calibrations.push(...structuredClone(input.calibrations))
    if (input.guideLines?.length)
      (candidate.records.guideLines ??= []).push(...structuredClone(input.guideLines))
    input.onInserted?.(input.pages.map((page) => page.id))
  }
}

/** Every holder of field values on `markup` (F5, F10, F12, F17): object, zone, count items, edges. */
function heldFieldValues(markup: PdfMarkup): PdfFieldPlaceValues[] {
  const held: PdfFieldPlaceValues[] = []
  if (markup.kind === 'zone') {
    if (markup.zoneFields) held.push(markup.zoneFields)
    return held
  }
  if ('fields' in markup && markup.fields) held.push(markup.fields)
  for (const group of countItemGroupsOf(markup)) if (group.fields) held.push(group.fields)
  const geometry = 'geometry' in markup ? (markup.geometry as object) : null
  const chains: unknown[] = []
  if (geometry && 'points' in geometry && Array.isArray(geometry.points))
    chains.push(geometry.points)
  if (geometry && 'loops' in geometry && Array.isArray(geometry.loops))
    chains.push(...geometry.loops)
  for (const chain of chains)
    for (const vertex of chain as { fields?: PdfFieldValues; segment?: PdfLinearSegment }[]) {
      if (vertex.fields) held.push(vertex.fields)
      if (vertex.segment?.fields) held.push(vertex.segment.fields)
    }
  return held
}

/**
 * Takeoff-fields.md F2: the fields that values on pasted `markups` are held by join the target's
 * list. A field the target has (same id) stays; a linked copy of the same book field
 * (`templateLink`) is used in its place, never one of the same name (WB27); any other is added with
 * its id, its name made free with " (2)". Values held by a field neither list has are dropped.
 * Choices are named, so values need no remapping.
 */
export function adoptPastedFields(
  candidate: PdfDocument,
  markups: readonly PdfMarkup[],
  fields: readonly PdfField[],
): void {
  const holders = markups.flatMap(heldFieldValues)
  if (!holders.length) return
  const list = (candidate.records.fields ??= [])
  const copied = new Map(fields.map((field) => [field.id, field]))
  const chosen = new Map<string, string | null>()
  const fieldFor = (fieldId: string): string | null => {
    if (chosen.has(fieldId)) return chosen.get(fieldId)!
    const source = copied.get(fieldId)
    const link = source?.templateLink
    const linked =
      link &&
      list.find(
        (field) =>
          field.templateLink?.bookId === link.bookId &&
          field.templateLink.templateId === link.templateId,
      )
    let id: string | null = linked
      ? linked.id
      : list.some((field) => field.id === fieldId)
        ? fieldId
        : null
    if (id === null && source) {
      id = fieldId
      const order = list.reduce((most, field) => Math.max(most, field.order + 1), 0)
      // Names are unique in the list: a copy whose name is taken reads "Phase (2)".
      const taken = new Set(list.map((field) => field.name.trim().toLowerCase()))
      let name = source.name.trim()
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${source.name.trim()} (${n})`
      list.push({ ...structuredClone(source), id, name, order })
    }
    chosen.set(fieldId, id)
    return id
  }
  for (const values of holders)
    for (const fieldId of Object.keys(values)) {
      if (isBuiltInFieldId(fieldId)) continue
      const id = fieldFor(fieldId)
      if (id === fieldId) continue
      const value = values[fieldId]
      delete values[fieldId]
      if (id !== null) values[id] = value
    }
}

/**
 * Deletes the pages with `ids` and every markup (zones too), calibration, guide line, alignment and
 * owned form field box on them, in one step; a page's earlier versions (slip sheets) go with it.
 */
export function deletePagesMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!ids.length) refuse(PAGE_REFUSALS.noPages)
    if (!ids.every((id) => candidate.pages.some((page) => page.id === id)))
      refuse(PAGE_REFUSALS.gone)
    const removed = withEarlierVersions(candidate, ids)
    if (candidate.pages.every((page) => removed.has(page.id))) refuse(PAGE_REFUSALS.lastPage)
    candidate.pages = candidate.pages.filter((page) => !removed.has(page.id))
    if (candidate.pageVersions) {
      const versions = candidate.pageVersions.filter((page) => !removed.has(page.id))
      if (versions.length) candidate.pageVersions = versions
      else delete candidate.pageVersions
    }
    candidate.records.markups = candidate.records.markups.filter(
      (markup) => !removed.has(markup.pageId),
    )
    candidate.records.calibrations = candidate.records.calibrations.filter(
      (calibration) => !removed.has(calibration.pageId),
    )
    removeGuideLinesOnPages(candidate, removed)
    // Form field boxes on them (an owned form), fields left empty too.
    removeFormWidgetsOnPages(candidate, removed)
    // Alignments of a removed page, as the newer or (within this PDF) the older side.
    candidate.records.pageAlignments = candidate.records.pageAlignments.filter(
      (item) =>
        !removed.has(item.newerPageId) &&
        !(item.older.documentId === candidate.documentId && removed.has(item.older.pageId)),
    )
  }
}

/**
 * Moves the pages with `ids` together, in document order, to before the page `beforeId` (`null`:
 * to the end). Markups and calibrations follow their pages by id; nothing else changes.
 */
export function movePagesMutation(
  ids: readonly string[],
  beforeId: string | null,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!ids.length) refuse(PAGE_REFUSALS.noPages)
    const moving = new Set(ids)
    if (!ids.every((id) => candidate.pages.some((page) => page.id === id)))
      refuse(PAGE_REFUSALS.gone)
    const staying = candidate.pages.filter((page) => !moving.has(page.id))
    // An anchor among the moved pages (or one that left the document) names no place.
    const index =
      beforeId === null ? staying.length : staying.findIndex((page) => page.id === beforeId)
    if (index < 0) refuse(PAGE_REFUSALS.gone)
    staying.splice(index, 0, ...candidate.pages.filter((page) => moving.has(page.id)))
    candidate.pages = staying
  }
}

/** Where new pages go: after the last of `selectedIds` in page order, else after `currentId`. */
export function insertionIndex(
  pages: readonly Pick<PdfPage, 'id'>[],
  selectedIds: readonly string[],
  currentId: string | null,
): number {
  const selected = new Set(selectedIds)
  let last = -1
  pages.forEach((page, index) => {
    if (selected.has(page.id)) last = index
  })
  if (last >= 0) return last + 1
  const current = currentId === null ? -1 : pages.findIndex((page) => page.id === currentId)
  return current >= 0 ? current + 1 : pages.length
}
