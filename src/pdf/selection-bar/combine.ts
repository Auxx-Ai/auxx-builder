/**
 * Combine shapes on the selection bar: whether the selection offers the Merge button, and the
 * keepers its ▾ lists (CB4). Pure.
 *
 * - **Offered** when the selection is two or more markups on one page that all take part in a
 *   combine (`combineReason`'s guards); geometry refusals show when it runs.
 * - **Keepers:** one entry per condition (an Area's or Perimeter's measurement type) or markup type
 *   present among the markups that may keep (measurements over plain shapes, CB3); a plain shape
 *   without a type is named by its kind. Listed only when there are two or more; each names the
 *   first selected markup of its condition or type as the keeper, and `current` marks the default
 *   keeper's.
 */
import { zoneLabelOf } from '../model/zone'
import { combineReason } from '../commands/combine'
import { combineCandidates, combineKeeper } from '../edit/combine'
import { isMultiRegionKind, type PdfRegionMarkup } from '../edit/region-markups'
import type { PdfDocument } from '../model/document'
import { TYPED_MARKUP_KIND_LABELS } from '../model/markup-type'

/** One entry of the Merge ▾'s keeper list. */
export interface PdfCombineKeeperChoice {
  /** The markup that keeps (the first selected of this condition or type). */
  keeperId: string
  /** The condition's, type's or kind's name. */
  label: string
  /** The default keeper's entry. */
  current: boolean
}

/** Whether the selection `ids` offers Combine on the selection bar (guards only). */
export const pdfCombineOffered = (document: PdfDocument, ids: readonly string[]): boolean =>
  ids.length >= 2 && combineReason(document, ids, 'merge') === null

const ZONE_LABEL = 'Zone'

/** The condition, type or kind a keeper is named by, and its key. */
function keeperKey(document: PdfDocument, markup: PdfRegionMarkup): { key: string; label: string } {
  if (markup.kind === 'measure-area' || markup.kind === 'measure-perimeter') {
    const type = document.records.measurementTypes.find((item) => item.id === markup.typeId)
    return { key: `condition:${markup.typeId}`, label: type?.name || 'Condition' }
  }
  if (markup.kind === 'zone')
    return { key: `zone:${markup.id}`, label: zoneLabelOf(markup) || ZONE_LABEL }
  const typeId = markup.markupTypeId
  const type = typeId ? document.records.markupTypes?.find((item) => item.id === typeId) : undefined
  if (type) return { key: `type:${type.id}`, label: type.name }
  return { key: `kind:${markup.kind}`, label: TYPED_MARKUP_KIND_LABELS[markup.kind] }
}

/**
 * The keepers the Merge ▾ lists for the selection `ids` (in selection order), or none when the
 * selection holds one condition or type only (CB4). Zones keep their own name; the ▾ lists them only
 * when they differ (a zone set's zones are its values).
 */
export function pdfCombineKeeperChoices(
  document: PdfDocument,
  ids: readonly string[],
): PdfCombineKeeperChoice[] {
  if (!pdfCombineOffered(document, ids)) return []
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  const markups = [...new Set(ids)].flatMap((id) => byId.get(id) ?? [])
  const { candidates } = combineCandidates(markups)
  const measured = candidates.some((markup) => isMultiRegionKind(markup.kind))
  const allowed = candidates.filter((markup) => !measured || isMultiRegionKind(markup.kind))
  const keeper = combineKeeper(candidates)
  const choices = new Map<string, PdfCombineKeeperChoice>()
  for (const markup of allowed) {
    const { key, label } = keeperKey(document, markup)
    const existing = choices.get(key)
    if (existing) {
      if (markup.id === keeper?.id) existing.current = true
      continue
    }
    choices.set(key, { keeperId: markup.id, label, current: markup.id === keeper?.id })
  }
  return choices.size > 1 ? [...choices.values()] : []
}
