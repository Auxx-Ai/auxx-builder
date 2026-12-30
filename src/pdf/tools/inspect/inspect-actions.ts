import type { PdfDisplayUnits } from '../../app/format'
import type { InspectItem } from '../../drawing-index/inspect-types'
import { addFindings, type SetFinding } from '../../../persistence/set-findings'
import { MM_PER_POINT } from '../../../units/paper'
import { measurementScale } from '../../measure/scale'
import type { PdfDocument } from '../../model/document'
import { defaultMeasureFormat } from '../../model/factory'
import { newPdfId } from '../../model/document'
import type { HistoryMutation } from '../../../shell/history/document-history'
import type { QuickKind } from '../../takeoff/quick-condition'
import { defaultMarkupStyle } from '../../model/markup'
import { noteContentFromPlain, defaultNotePopupBox, closedNotePopup } from '../../model/note'
import { markupFromDraft, type PdfMarkupDraft } from '../common'
import { addMarkupsMutation } from '../../commands/markups'
import { lengthOffsetAt } from '../measure/dimension/geometry'
import {
  appMeasureTypeMemory,
  measureToolTypeId,
  type PdfMeasureTypeMemory,
} from '../measure/dimension/measure-type-memory'
import { measureDraftLook } from '../measure/dimension/tool'

/** How far off the measured edge a card's dimension line sits, on paper. */
const DIMENSION_OFFSET_MM = 5

export const inspectItemReport = (item: InspectItem) =>
  [
    item.label,
    ...item.values.map(
      (v) =>
        `${v.label}: ${v.value} [${v.source}; ${v.certainty}]${v.warning ? ` — ${v.warning}` : ''}`,
    ),
    ...item.warnings.map((w) => `Warning: ${w}`),
    `Source: ${item.evidence.documentId} / ${item.evidence.pageId}${item.evidence.entryId ? ` / ${item.evidence.entryId}` : ''}`,
    `Paper bounds (mm): ${Object.values(item.evidence.boxMm)
      .map((n) => n.toFixed(2))
      .join(', ')}`,
  ].join('\n')

/** What the card can place from what was read. */
export type InspectTakeoffKind = Exclude<QuickKind, 'measure-perimeter'>

const TAKEOFF_ITEMS: readonly InspectItem['kind'][] = [
  'column',
  'wall',
  'slab',
  'opening',
  'beam',
  'tag',
  'unknown',
]

const closedOutline = (item: InspectItem) => (item.evidence.outline?.length ?? 0) >= 3

const wallLength = (item: InspectItem) =>
  item.values.find((v) => v.dimension && v.label.toLowerCase().includes('length'))?.dimension

/** Why no condition can be made from this item; null when one can. */
function inspectionConditionReason(item: InspectItem): string | null {
  if (!TAKEOFF_ITEMS.includes(item.kind))
    return 'Takeoff needs a recognized item or a closed outline.'
  if (item.kind === 'unknown' && !closedOutline(item)) return 'Pick a closed outline first.'
  return null
}

/** Why `kind` cannot be taken off on this item (a count sits at its middle, so it always can). */
export function inspectionTakeoffReason(
  item: InspectItem,
  kind: InspectTakeoffKind,
): string | null {
  if (kind === 'measure-count') return null
  if (!item.scaleRatio) return 'Set the page or inspection scale first.'
  if (kind === 'measure-area') return closedOutline(item) ? null : 'No closed outline here.'
  return wallLength(item) ? null : 'No measured center line here.'
}

/** The edges Dimension places: every measured side of an item, a wall's first (its run or width). */
function dimensionEdges(item: InspectItem) {
  const edges = item.values.flatMap((v) =>
    v.dimension && v.certainty === 'measured' && v.numberMm !== undefined ? [v.dimension] : [],
  )
  return item.kind === 'wall' ? edges.slice(0, 1) : edges
}

export function inspectionActionReason(
  action: 'dimension' | 'takeoff' | 'note' | 'issue' | 'correct',
  item: InspectItem,
): string | null {
  if (action === 'dimension' && (!item.scaleRatio || !dimensionEdges(item).length))
    return 'No measured edge. Pick an outline or calibrate the page first.'
  if (action === 'takeoff') return inspectionConditionReason(item)
  if (action === 'correct' && !item.correction)
    return 'Choose a recognized tag or thickness callout to correct its reading.'
  return null
}

const noteDraft = (
  page: PdfDocument['pages'][number],
  item: InspectItem,
  anchor: { x: number; y: number },
): PdfMarkupDraft => ({
  kind: 'note',
  pageId: page.id,
  subject: item.label,
  style: defaultMarkupStyle('note'),
  geometry: {
    anchor,
    content: noteContentFromPlain(inspectItemReport(item)),
    popup: closedNotePopup(defaultNotePopupBox(anchor, page)),
  },
})

/**
 * The markup of a draft with the report as its comment. It follows the scale at its place, as one
 * drawn by hand; only a scale the card read elsewhere (typed on the card, or a view's with no
 * calibration here) stays on the markup, in the project's units.
 */
function sourcedMarkup(
  document: PdfDocument,
  draft: PdfMarkupDraft,
  item: InspectItem,
  author: string,
  units: PdfDisplayUnits,
) {
  const now = new Date().toISOString()
  const markup = markupFromDraft(draft, { id: newPdfId(), author, now })
  if (
    'typeId' in markup &&
    item.scaleRatio &&
    measurementScale(document, markup)?.ratio !== item.scaleRatio
  )
    markup.ownScale = {
      ratio: item.scaleRatio,
      source: { kind: 'file', text: `Inspection 1:${item.scaleRatio}` },
      format: defaultMeasureFormat(units === 'in' ? 'imperial' : 'metric'),
    }
  markup.comments.push({ id: newPdfId(), author, createdAt: now, text: inspectItemReport(item) })
  return markup
}

/** One dimension of `edge` on the side away from the item, of the type `DI` would take. */
function dimensionDraft(
  document: PdfDocument,
  pageId: string,
  item: InspectItem,
  edge: { a: { x: number; y: number }; b: { x: number; y: number } },
  memory: PdfMeasureTypeMemory,
): PdfMarkupDraft {
  const kind = 'measure-length'
  const typeId = measureToolTypeId(document, kind, memory)
  const box = item.evidence.boxMm
  const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
  const side = lengthOffsetAt(edge.a, edge.b, middle) > 0 ? -1 : 1
  return {
    kind,
    pageId,
    ...measureDraftLook(document, { kind, typeId, overrides: {} }),
    geometry: { ...edge, offsetMm: side * DIMENSION_OFFSET_MM },
    measurement: { typeId },
  }
}

/** An explicit card action becomes one ordinary PDF command. Provenance is saved in a comment. */
export function inspectionMarkupMutation(
  document: PdfDocument,
  item: InspectItem,
  action: 'dimension' | 'note',
  author: string,
  units: PdfDisplayUnits,
  memory: PdfMeasureTypeMemory = appMeasureTypeMemory,
) {
  const reason = inspectionActionReason(action, item)
  if (reason) throw new Error(reason)
  const page = document.pages.find((p) => p.id === item.evidence.pageId)
  if (!page) throw new Error('The inspected page is no longer in this document.')
  const box = item.evidence.boxMm
  const drafts =
    action === 'note'
      ? [noteDraft(page, item, { x: box.maxX, y: box.maxY })]
      : dimensionEdges(item).map((edge) => dimensionDraft(document, page.id, item, edge, memory))
  return addMarkupsMutation(
    drafts.map((draft) => sourcedMarkup(document, draft, item, author, units)),
  )
}

/** One object of condition `typeId` on the item, as `kind`; provenance in its comment. */
export function inspectionPlacementMutation(
  document: PdfDocument,
  item: InspectItem,
  kind: InspectTakeoffKind,
  typeId: string,
  author: string,
  units: PdfDisplayUnits,
): HistoryMutation<PdfDocument> {
  const reason = inspectionTakeoffReason(item, kind)
  if (reason) throw new Error(reason)
  const page = document.pages.find((p) => p.id === item.evidence.pageId)
  if (!page) throw new Error('The inspected page is no longer in this document.')
  const box = item.evidence.boxMm
  const base = { pageId: page.id, subject: item.label, measurement: { typeId } }
  const draft: PdfMarkupDraft =
    kind === 'measure-count'
      ? {
          ...base,
          kind,
          style: defaultMarkupStyle(kind),
          geometry: { points: [{ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }] },
        }
      : kind === 'measure-polylength'
        ? {
            ...base,
            kind,
            style: defaultMarkupStyle(kind),
            geometry: { points: [wallLength(item)!.a, wallLength(item)!.b] },
          }
        : {
            ...base,
            kind,
            style: defaultMarkupStyle(kind),
            geometry: { loops: [item.evidence.outline!.map((p) => ({ ...p }))] },
          }
  return addMarkupsMutation([sourcedMarkup(document, draft, item, author, units)])
}

const SAME_POINT_MM = 3

/**
 * The tags of the item's mark to count as well: on this document's pages, of the view scale of the
 * tag inspected where its scale is known (a key plan shows the same columns again), without those
 * condition `typeId` already counts. `elsewhere`: tags in the project's other PDFs, whose
 * conditions are their own.
 */
export function inspectionOtherTags(document: PdfDocument, item: InspectItem, typeId?: string) {
  const occurrences = item.takeoffMark?.occurrences ?? []
  const box = item.evidence.boxMm
  const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y) <= SAME_POINT_MM
  const here = occurrences.find(
    (occ) => occ.pageId === item.evidence.pageId && near(occ.atMm, middle),
  )
  const sameScale = occurrences.filter((occ) => !here?.scale || occ.scale === here.scale)
  const counted = document.records.markups.flatMap((markup) =>
    markup.kind === 'measure-count' && 'typeId' in markup && markup.typeId === typeId
      ? (markup.geometry as { points: { x: number; y: number }[] }).points.map((point) => ({
          pageId: markup.pageId,
          point,
        }))
      : [],
  )
  const pages = new Set(document.pages.map((page) => page.id))
  const tags = sameScale.filter(
    (occ) =>
      pages.has(occ.pageId) &&
      !(occ.pageId === item.evidence.pageId && near(occ.atMm, middle)) &&
      !counted.some((c) => c.pageId === occ.pageId && near(c.point, occ.atMm)),
  )
  return { tags, elsewhere: sameScale.filter((occ) => !pages.has(occ.pageId)).length }
}

/** Counts `tags` on condition `typeId`, one object per page, one undo step. */
export function inspectionCountTagsMutation(
  item: InspectItem,
  tags: ReturnType<typeof inspectionOtherTags>['tags'],
  typeId: string,
  author: string,
): HistoryMutation<PdfDocument> {
  const byPage = new Map<string, { x: number; y: number }[]>()
  for (const tag of tags) byPage.set(tag.pageId, [...(byPage.get(tag.pageId) ?? []), tag.atMm])
  const now = new Date().toISOString()
  return addMarkupsMutation(
    [...byPage].map(([pageId, points]) =>
      markupFromDraft(
        {
          kind: 'measure-count',
          pageId,
          subject: item.label,
          style: defaultMarkupStyle('measure-count'),
          geometry: { points },
          measurement: { typeId },
        },
        { id: newPdfId(), author, now },
      ),
    ),
  )
}

/** Keeps issue notes/corrections in the project's existing findings history and source frame. */
export function inspectionFindingChange(
  findings: readonly SetFinding[],
  item: InspectItem,
  action: 'issue' | 'correct',
  text: string,
  field = 'text',
) {
  const evidence =
    action === 'correct' ? (item.correction?.evidence ?? item.evidence) : item.evidence
  const box = evidence.boxMm
  const region = {
    x: box.minX / MM_PER_POINT,
    y: box.minY / MM_PER_POINT,
    width: (box.maxX - box.minX) / MM_PER_POINT,
    height: (box.maxY - box.minY) / MM_PER_POINT,
  }
  if (action === 'correct' && !item.correction)
    return { refusal: 'Choose a recognized tag or thickness callout.' }
  const correctionField = item.correction?.field ?? field
  const value = correctionField === 'thicknessMm' ? Number(text) : text
  if (
    action === 'correct' &&
    correctionField === 'thicknessMm' &&
    (!Number.isFinite(value) || Number(value) <= 0)
  )
    return { refusal: 'Thickness must be a positive number in millimeters.' }
  const base = {
    source: 'user' as const,
    confidence: 1,
    confirmed: true as const,
    evidence: [{ documentId: evidence.documentId, pageId: evidence.pageId, boxes: [region] }],
  }
  const result = addFindings(findings, [
    action === 'issue'
      ? {
          ...base,
          kind: 'note',
          text: `Inspection issue: ${text}\n\n${inspectItemReport(item)}`.slice(0, 4000),
          scope: { documentId: evidence.documentId, pageId: evidence.pageId, region },
        }
      : {
          ...base,
          kind: 'correction',
          entry: {
            documentId: evidence.documentId,
            pageId: evidence.pageId,
            entryId: evidence.entryId!,
            box: region,
          },
          field: correctionField,
          value,
        },
  ])
  return result.errors.length ? { refusal: result.errors.join(' ') } : { findings: result.findings }
}
