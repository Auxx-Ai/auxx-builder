/**
 * The document scans of the condition quantities (`quantities.ts`) behind the file store's
 * `SheetQuery.objects` and `SheetQuery.totals`: imported only by the sheet store
 * (`src/pdf/store/**`), the other scan modules and tests (`.dependency-cruiser.cjs`,
 * `document-scans-store-only`); features ask the store's query.
 */
import { countItemPieces } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { conditionKindOf, isTakeoffKind, type PdfTakeoffZoneRef } from '../model/takeoff'
import { isMeasurementMarkup } from '../measure/scale'
import {
  type ConditionTotals,
  restrictObjectToZones,
  sumTakeoffQuantities,
  type TakeoffObjectQuantities,
  takeoffObjectQuantities,
} from './quantities'

/** What `conditionTotalsInDocument` sums. */
export interface ConditionTotalsOptions {
  /** Only objects on these pages; absent: every page. */
  pageIds?: readonly string[]
  /** Only the parts with this value of the zone's field (on any page). */
  zone?: PdfTakeoffZoneRef
}

const objectCache = new WeakMap<PdfDocument, Map<string, TakeoffObjectQuantities[]>>()
const totalsCache = new WeakMap<PdfDocument, Map<string, ConditionTotals>>()

/**
 * The takeoff objects of every condition with their quantities, by type id (memoized): the document
 * scan behind the file store's `SheetQuery.objects` (`src/pdf/store` and tests only; features ask
 * the query).
 */
export function takeoffObjectsByConditionInDocument(
  document: PdfDocument,
): ReadonlyMap<string, TakeoffObjectQuantities[]> {
  let byType = objectCache.get(document)
  if (byType) return byType
  byType = new Map()
  for (const markup of document.records.markups) {
    if (!isMeasurementMarkup(markup) || !isTakeoffKind(markup.kind)) continue
    // A count whose items, or a Linear whose segments, hold their own values is one object per
    // piece: every sum below reads ordinary objects, and `object.markup` is the piece.
    for (const piece of countItemPieces(markup)) {
      const object = takeoffObjectQuantities(document, piece)
      if (!object) continue
      const list = byType.get(piece.typeId)
      if (list) list.push(object)
      else byType.set(piece.typeId, [object])
    }
  }
  objectCache.set(document, byType)
  return byType
}

/**
 * The totals of condition `typeId` (its three quantities and object count), memoized per document
 * revision (a document object is never changed after a command) and options: the document scan
 * behind the file store's `SheetQuery.totals` (`src/pdf/store` and tests only; features ask the
 * query).
 */
export function conditionTotalsInDocument(
  document: PdfDocument,
  typeId: string,
  options: ConditionTotalsOptions = {},
): ConditionTotals | null {
  const type = document.records.measurementTypes.find((candidate) => candidate.id === typeId)
  if (!type || !isTakeoffKind(type.kind)) return null
  const key = `${typeId}\u0000${options.pageIds ? [...options.pageIds].sort().join(',') : '*'}\u0000${
    options.zone ? `${options.zone.fieldId}:${options.zone.name}` : '*'
  }`
  let cache = totalsCache.get(document)
  const cached = cache?.get(key)
  if (cached) return cached
  const pages = options.pageIds ? new Set(options.pageIds) : null
  const zone = options.zone
  const objects = (takeoffObjectsByConditionInDocument(document).get(typeId) ?? []).flatMap(
    (object) => {
      if (pages && !pages.has(object.markup.pageId)) return []
      if (!zone) return [object]
      // takeoff-fields.md F21: a field's id narrows to its value (`restrictObjectToZones`).
      const part = restrictObjectToZones(document, object, zone.fieldId, new Set([zone.name]))
      return part ? [part] : []
    },
  )
  const totals = sumTakeoffQuantities(document, typeId, conditionKindOf(type.kind), objects)
  if (!cache) totalsCache.set(document, (cache = new Map()))
  cache.set(key, totals)
  return totals
}
