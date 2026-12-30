/**
 * How many times a takeoff object, or a part of it, counts: its Repeat factor (`repeat.ts`) times
 * its Levels copies. This replaces the per-set zone multipliers of pdf-tab-conflicts.md `PSC-3`,
 * which multiplied each other: Repeat is one field, given by the one order (a zone, a value it
 * brings, a hand value, a default), and the upgrade (M4) turns the old multipliers into it.
 *
 * - **Per part.** A whole object is split by the zones that set Repeat (`fieldSplit` over
 *   `REPEAT_FIELD_ID`), each part at its own factor; a part already split (a portion with its
 *   `part`, or the old zone cells' zone ids) reads its own factor.
 * - **Copies** (F11). A copies field's values (Levels) count each as a whole copy, at its own
 *   Repeat; a portion that names its copy (`copies`, a row per level) counts that one copy.
 * - **Weights.** One factor everywhere is applied as it is. Different factors weight each quantity
 *   by the parts' real values of it, else by their share (areas by area, lengths by length, counts
 *   by points).
 *
 * Formulas see one floor: quantities in custom formulas and rules are the drawn ones, and the
 * totals of number and formula columns are multiplied as quantities are. The Objects count is the
 * drawn objects. There is no "zone without a value" any more (Repeat defaults to 1), so
 * `withoutValue` is always false; it stays for the readers that still show it.
 */
import { countItemPieceOf } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { type PdfFieldPart, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import type { RealQuantities } from '../measure/quantities'
import { fieldSplit } from './field-values'
import {
  countsMoreThanOnce,
  partCountFactor,
  type RepeatCopy,
  repeatsAtAll,
  repeatText,
} from './repeat'
import { isTakeoffMarkup, type PdfZoneCellZone, zonePartQuantities } from './zone-split'

/** One piece of an object at one factor. */
export interface MultiplierPiece {
  /** Its share of the whole markup. */
  share: number
  /** Its real quantities; null without a scale (computed only when the factors differ). */
  real: RealQuantities | null
  factor: number
  /** Always false since Repeat (F18) defaults to 1; kept for the readers that show it. */
  withoutValue: boolean
}

/** How an object, or a part of it, is multiplied. */
export interface ObjectMultiplier {
  /** One factor for every piece, or null when they differ. */
  uniform: number | null
  /** The distinct factors, ascending. */
  factors: readonly number[]
  /** Always false since Repeat (F18); kept for the readers that show it. */
  withoutValue: boolean
  pieces: readonly MultiplierPiece[]
}

/**
 * A piece of a markup a multiplier is asked for (a `ZonePortion`): where it lies, by the resolver's
 * part (`part`) or by the old zone cells (`zones`, their zone ids), and the copy it stands for.
 * Neither `part` nor `zones`: the whole markup.
 */
export interface RepeatPortion {
  part?: PdfFieldPart
  zones?: readonly PdfZoneCellZone[]
  /** The copy of each copies field this piece stands for (a row per level); absent: every copy. */
  copies?: RepeatCopy
  /** Its share of the markup (1 when absent). */
  share?: number
  /** Its real quantities, when known (a `ZonePortion`'s): they weigh portions of different factors. */
  real?: RealQuantities | null
}

/**
 * The factor of the quantity `pick` reads (a piece's real quantities to a number): the pieces'
 * factors weighted by it, else by share. 1 for no pieces.
 */
export function multiplierFactor(
  multiplier: ObjectMultiplier,
  pick?: (real: RealQuantities) => number | undefined,
): number {
  if (multiplier.uniform !== null) return multiplier.uniform
  const { pieces } = multiplier
  if (pick && pieces.every((piece) => piece.real && pick(piece.real) !== undefined)) {
    let weight = 0
    let sum = 0
    for (const piece of pieces) {
      const value = pick(piece.real!)!
      weight += value
      sum += value * piece.factor
    }
    if (weight > 0) return sum / weight
  }
  let weight = 0
  let sum = 0
  for (const piece of pieces) {
    weight += piece.share
    sum += piece.share * piece.factor
  }
  return weight > 0 ? sum / weight : 1
}

/** The resolver's part a portion stands for; undefined: the whole markup. */
function portionPart(portion: RepeatPortion | undefined): PdfFieldPart | undefined {
  if (!portion) return undefined
  if (portion.part) return portion.part
  if (!portion.zones) return undefined
  // An old zone cell: the zones it lies in (none: outside every zone).
  return {
    zoneIds: portion.zones.flatMap((zone) => (zone.zoneId ? [zone.zoneId] : [])),
  }
}

const partKey = (part: PdfFieldPart | undefined): string =>
  part
    ? [
        part.zoneIds ? [...part.zoneIds].sort().join(',') : '*',
        part.pointIndex ?? '',
        part.edge ? `${part.edge.chain}.${part.edge.segment}` : '',
        part.segmentGroupId ?? '*',
      ].join('|')
    : 'whole'

const copyKey = (copy: RepeatCopy | undefined): string =>
  copy
    ? Object.entries(copy)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([fieldId, name]) => `${fieldId}=${name}`)
        .join(',')
    : '*'

const ofPieces = (
  pieces: {
    share: number
    factor: number
    real: () => RealQuantities | null
  }[],
): ObjectMultiplier => {
  const factors = [...new Set(pieces.map((piece) => piece.factor))].sort((a, b) => a - b)
  const uniform = factors.length <= 1 ? (factors[0] ?? 1) : null
  return {
    uniform,
    factors: factors.length ? factors : [1],
    withoutValue: false,
    pieces: pieces.map((piece) => ({
      share: piece.share,
      factor: piece.factor,
      withoutValue: false,
      // Real quantities only weigh different factors.
      real: uniform === null ? piece.real() : null,
    })),
  }
}

const cache = new WeakMap<PdfDocument, Map<string, ObjectMultiplier | null>>()

/**
 * How `markup` is multiplied (F18, F11), or only `portion` of it (a zone part's piece, a copy); null
 * when nothing in the document can count anything more than once or the markup is no takeoff
 * object (it counts once). Memoized per document revision.
 */
export function markupMultiplier(
  document: PdfDocument,
  markup: PdfMarkup,
  portion?: RepeatPortion,
): ObjectMultiplier | null {
  if (!isTakeoffMarkup(markup)) return null
  const drawn = markup
  if (!countsMoreThanOnce(document)) return null
  const part = portionPart(portion)
  // A count's pieces share its id and may differ in their items' values.
  const piece = countItemPieceOf(markup)?.groupId ?? ''
  const key = `${markup.id}\u0000${piece}\u0000${partKey(part)}\u0000${copyKey(portion?.copies)}`
  let byKey = cache.get(document)
  if (byKey?.has(key)) return byKey.get(key)!
  let result: ObjectMultiplier
  if (part || !repeatsAtAll(document)) {
    // One place (or Repeat set nowhere): one factor, its copies counted.
    const factor = partCountFactor(document, markup, part, portion?.copies)
    result = ofPieces([{ share: portion?.share ?? 1, factor, real: () => null }])
  } else {
    // The whole markup: its parts by the zones that set Repeat, each at its own factor.
    const split = fieldSplit(document, markup, [REPEAT_FIELD_ID])
    const parts = split.length ? split : null
    result = parts
      ? ofPieces(
          parts.map((each) => ({
            share: each.share,
            factor: partCountFactor(document, markup, each.part, portion?.copies),
            real: () => zonePartQuantities(document, drawn, each),
          })),
        )
      : ofPieces([
          {
            share: 1,
            factor: partCountFactor(document, markup, undefined, portion?.copies),
            real: () => null,
          },
        ])
  }
  if (!byKey) cache.set(document, (byKey = new Map()))
  byKey.set(key, result)
  return result
}

/**
 * How the pieces `portions` of `markup` (a part; absent: the whole markup) are multiplied
 * together; null when nothing is (every factor 1).
 */
export function portionsMultiplier(
  document: PdfDocument,
  markup: PdfMarkup,
  portions?: readonly RepeatPortion[],
): ObjectMultiplier | null {
  const parts = portions?.length
    ? portions.map((portion) => markupMultiplier(document, markup, portion))
    : [markupMultiplier(document, markup)]
  const present = parts.filter((part): part is ObjectMultiplier => !!part)
  if (!present.length) return null
  // A portion at one factor holds no real quantities of its own (`ofPieces`); across portions of
  // different factors each weighs by its own (a segment, a hole, an area where it lies), not by
  // its share, so a count is not spread over pieces it does not lie in.
  const pieces = parts.flatMap((part, at) =>
    part
      ? part.pieces.map((piece) =>
          piece.real || part.pieces.length > 1
            ? piece
            : { ...piece, real: portions?.[at]?.real ?? null },
        )
      : [],
  )
  const factors = [...new Set(pieces.map((piece) => piece.factor))].sort((a, b) => a - b)
  if (factors.every((factor) => factor === 1)) return null
  if (present.length === 1) return present[0]
  return {
    uniform: factors.length <= 1 ? (factors[0] ?? 1) : null,
    factors: factors.length ? factors : [1],
    withoutValue: false,
    pieces,
  }
}

/** A factor as the lists write it: "×9", "×2.5" ("×1" for 1, unlike `repeatText`). */
export const formatFactor = (factor: number): string => repeatText(factor) || '×1'

/** A multiplier's factors as text ("×9", or "×4, ×9" for a markup across zones). */
export const multiplierText = (multiplier: ObjectMultiplier): string =>
  multiplier.factors.map(formatFactor).join(', ')

/** The name of what multiplies, for messages: the Repeat field (F18). */
export const multiplierNames = (_document?: Pick<PdfDocument, 'records'>): string => 'Repeat'

/** Whether anything in `document` can count a markup more than once (Repeat or copies, F18, F11). */
export const multipliesAtAll = (document: Pick<PdfDocument, 'records'>): boolean =>
  countsMoreThanOnce(document)
