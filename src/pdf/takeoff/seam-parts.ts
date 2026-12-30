/**
 * A linked item as a takeoff reads it (`WB-Z-rows`). A shape drawn across a seam is one ordinary
 * markup per sheet, sharing `seamItemId`. The Summary folds them into one row (`summary.ts`); this
 * does the same for what reads parts, so the workbook shows one row and a bid prices one pass. Each
 * piece keeps its own scale, so the quantities are the pieces' sum, read by the Summary's own
 * function. Pieces lying in different zones of a set stay apart: each is that zone's row. A part of
 * an ordinary markup passes through as it is.
 */
import type { AgentMarkupPart, AgentTakeoffMeasure } from '../../agent/core/quantities'
import { isItemZoneId } from '../../project-records/takeoff-rows'
import type { PdfDocument } from '../model/document'
import { summedMeasure } from './measures'
import type { ZonedObjectQuantities } from './quantities'

/** What a linked item's row starts with. */
export const SEAM_ROW_PREFIX = 'Linked: '

/** One piece as read: its part, what it was read from, and the item it is of. */
export interface SeamPiece {
  part: AgentMarkupPart
  object: ZonedObjectQuantities
  seamItemId?: string
}

/** Measures of the pieces by name: what sums adds, and a size or an input stays the first's. */
function joinedMeasures(
  lists: readonly (readonly AgentTakeoffMeasure[])[],
  summed: (name: string) => boolean,
): AgentTakeoffMeasure[] {
  const out = new Map<string, AgentTakeoffMeasure>()
  for (const list of lists)
    for (const measure of list) {
      const held = out.get(measure.name)
      if (!held) out.set(measure.name, { ...measure })
      else if (summed(measure.name) && !measure.place)
        held.value = (held.value ?? 0) + (measure.value ?? 0)
    }
  return [...out.values()]
}

// An item group has no name, and is a row of its own: its id tells it apart.
const cellOf = ({ part }: SeamPiece) =>
  part.zones
    .map((zone) => `${zone.setId}=${zone.name ?? (isItemZoneId(zone.zoneId) ? zone.zoneId : '')}`)
    .sort()
    .join('\u0001')

/**
 * `pieces` as parts, those of one item, condition and zones as one. `quantities` sums a condition's
 * objects; `pageLabel` names a page.
 */
export function joinSeamParts(
  pieces: readonly SeamPiece[],
  quantities: (typeId: string, objects: ZonedObjectQuantities[]) => AgentMarkupPart['quantities'],
  pageLabel: (pageId: string) => string,
): AgentMarkupPart[] {
  if (!pieces.some((piece) => piece.seamItemId)) return pieces.map((piece) => piece.part)
  const joined = new Map<string, SeamPiece[]>()
  const keyOf = (piece: SeamPiece) =>
    piece.seamItemId
      ? [piece.seamItemId, piece.part.conditionId, piece.part.hostConditionId, cellOf(piece)].join(
          '\u0000',
        )
      : null
  for (const piece of pieces) {
    const key = keyOf(piece)
    if (key) joined.set(key, [...(joined.get(key) ?? []), piece])
  }
  return pieces.flatMap((piece) => {
    const key = keyOf(piece)
    const group = key ? joined.get(key)! : [piece]
    if (group[0] !== piece) return []
    if (group.length < 2) return [piece.part]
    const parts = group.map((entry) => entry.part)
    const pages = [...new Set(parts.map((part) => pageLabel(part.pageId)))]
    const name = piece.part.label?.split(' · ').at(-1)
    const measures = parts.map((part) => part.measures ?? [])
    const formulas = parts.map((part) => part.formulas ?? [])
    return [
      {
        ...piece.part,
        label: `${SEAM_ROW_PREFIX}${pages.join(' + ')}${name ? ` · ${name}` : ''}`,
        seamPieces: parts.map(({ markupId, zones }) => ({
          markupId,
          zones: zones.map(({ setId, zoneId }) => ({ setId, zoneId })),
        })),
        quantities: quantities(
          piece.part.conditionId,
          group.map((entry) => entry.object),
        ),
        ...(piece.part.measures ? { measures: joinedMeasures(measures, summedMeasure) } : {}),
        ...(piece.part.formulas ? { formulas: joinedMeasures(formulas, () => true) } : {}),
        ...(parts.some((part) => part.unconfirmed) ? { unconfirmed: true as const } : {}),
      },
    ]
  })
}

/** What the linked items of `document` add to each condition's markups beyond one each. */
export function seamExtras(document: Pick<PdfDocument, 'pages' | 'records'>): Map<string, number> {
  const extras = new Map<string, number>()
  const seen = new Set<string>()
  const pages = new Set(document.pages.map((page) => page.id))
  for (const markup of document.records.markups) {
    if (!markup.seamItemId || !pages.has(markup.pageId)) continue
    const typeId = (markup as { typeId?: string }).typeId
    if (!typeId) continue
    const key = `${typeId}\u0000${markup.seamItemId}`
    if (seen.has(key)) extras.set(typeId, (extras.get(typeId) ?? 0) + 1)
    seen.add(key)
  }
  return extras
}
