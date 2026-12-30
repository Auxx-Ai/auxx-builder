/**
 * What a Linear dimension's string commands do: pure reads and edits over `measureLengthString`,
 * which finds a string from the geometry alone.
 *
 * - **Select string:** the selection with the other segments of the strings it touches.
 * - **Continue:** one segment at the first or last place of its string; a lone segment has both.
 *   With a whole string selected, its first and last segments (`wholeLengthString`).
 * - **Merge:** two segments that share a witness on one line become one from their outer witnesses.
 *   The first along the string's reading direction keeps its id, overrides and label; the other is
 *   removed and its comments are appended, as Combine shapes and Join do. A whole string selected
 *   merges into one segment, pair by pair from its start, in one undo step.
 * - **Split** and a typed segment value need one segment (DL6): with a whole string selected, Split
 *   is refused with the Tab hint (`pickOne`).
 * - **Split:** one segment becomes two sharing a new witness. The piece first along the reading
 *   direction keeps the id, overrides and label; the other is new, with the same type, overrides,
 *   style, layer and status.
 *
 * A segment's own frame stays: each record keeps the sense of its `a` → `b`, so its `offsetMm` and
 * witness starts keep their meaning. The string reads towards +x (or +y), whichever way a segment
 * was drawn, so a segment may run against the string; a witness start taken from a segment of the
 * other sense changes sign on Merge.
 */
import { distance, dot, type Point2, sub, unit } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import type { PdfMarkupOfKind } from '../model/markup'
import type { PdfMeasureLengthGeometry } from '../model/measurement'
import {
  measureLengthString,
  PDF_MEASURE_DIMENSION_POLICY,
  lengthContinueEnds,
} from '../tools/measure/dimension/geometry'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  deleteMarkupsMutation,
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  refuse,
  replaceMarkupsMutation,
} from './markups'

type LengthMarkup = PdfMarkupOfKind<'measure-length'>
type StringDocument = Pick<PdfDocument, 'records'>

/** An end of a string. */
export type LengthStringEnd = 'start' | 'end'

export const DIMENSION_STRING_MESSAGES = Object.freeze({
  selectLength: 'Select a Linear dimension.',
  selectOne: 'Select one Linear dimension.',
  noOthers: 'This dimension has no other segments.',
  notAtStart: 'This dimension is not at the start of its string.',
  notAtEnd: 'This dimension is not at the end of its string.',
  noLength: 'This dimension has no length.',
  merge: 'Select two dimensions that meet on one line.',
  seam: 'A dimension cut at a seam stays in its pieces.',
  outside: 'Click between the two witnesses of the dimension.',
  atWitness: 'That is a witness of the dimension. Click between the two witnesses.',
  /** DL6: where Split would be with a whole string selected. */
  pickOne: 'Tab to pick one segment',
})

const lengthOf = (document: StringDocument, id: string): LengthMarkup | null => {
  const markup = document.records.markups.find((m) => m.id === id)
  return markup?.kind === 'measure-length' ? markup : null
}

/** The selection (`ids`, in order) with the other segments of the strings its Lengths belong to. */
export function selectStringIds(document: StringDocument, ids: readonly string[]): string[] {
  const out = [...new Set(ids)]
  const have = new Set(out)
  for (const id of ids)
    for (const member of measureLengthString(document, id)?.ids ?? [])
      if (!have.has(member)) {
        have.add(member)
        out.push(member)
      }
  return out
}

/**
 * The string `ids` select whole (DL5): its ids in string order when they are exactly every segment
 * of one Length string of two or more; null otherwise (one segment, part of a string, several
 * strings, other markups).
 */
export function wholeLengthString(
  document: StringDocument,
  ids: readonly string[],
): readonly string[] | null {
  if (ids.length < 2) return null
  const string = measureLengthString(document, ids[0])?.ids
  if (!string || string.length < 2) return null
  const wanted = new Set(ids)
  return wanted.size === string.length && string.every((id) => wanted.has(id)) ? string : null
}

/** The saved geometry of a segment; a witness start of 0 is left out (absent means 0). */
function lengthGeometry(
  a: Point2,
  b: Point2,
  offsetMm: number,
  witnessAMm: number,
  witnessBMm: number,
): PdfMeasureLengthGeometry {
  return {
    a: { ...a },
    b: { ...b },
    offsetMm,
    ...(witnessAMm !== 0 ? { witnessAMm } : {}),
    ...(witnessBMm !== 0 ? { witnessBMm } : {}),
  }
}

const along = (markup: LengthMarkup, direction: Point2) =>
  dot(sub(markup.geometry.b, markup.geometry.a), direction) > 0

/** The witness start at the end of `markup` that lies on `point`. */
const witnessAt = ({ geometry: g }: LengthMarkup, point: Point2): number =>
  (distance(g.a, point) <= distance(g.b, point) ? g.witnessAMm : g.witnessBMm) ?? 0

export type LengthMergeResult =
  | { status: 'refused'; message: string }
  /** `kept`: the merged segment under the first's id. `removedId`: the other. */
  | { status: 'ok'; kept: LengthMarkup; removedId: string }

/** Merge of two Lengths; nothing is written. */
export function mergeLengths(
  document: StringDocument,
  idA: string,
  idB: string,
): LengthMergeResult {
  const refused = (message: string): LengthMergeResult => ({ status: 'refused', message })
  const markupA = lengthOf(document, idA),
    markupB = lengthOf(document, idB)
  if (!markupA || !markupB || idA === idB) return refused(DIMENSION_STRING_MESSAGES.merge)
  if (markupA.locked || markupB.locked) return refused(LOCKED_MARKUP_MESSAGE)
  if (markupA.seamItemId || markupB.seamItemId) return refused(DIMENSION_STRING_MESSAGES.seam)
  const string = measureLengthString(document, idA)
  const i = string?.ids.indexOf(idA) ?? -1,
    j = string?.ids.indexOf(idB) ?? -1
  if (!string || j < 0 || Math.abs(i - j) !== 1) return refused(DIMENSION_STRING_MESSAGES.merge)
  const at = Math.min(i, j)
  const [keeper, other] = at === i ? [markupA, markupB] : [markupB, markupA]
  const first = string.points[at],
    last = string.points[at + 2]
  const forward = along(keeper, string.direction)
  const fromFirst = witnessAt(keeper, first)
  // The other segment's start, in the keeper's sense.
  const fromLast = witnessAt(other, last) * (along(other, string.direction) === forward ? 1 : -1)
  return {
    status: 'ok',
    kept: {
      ...keeper,
      comments: [...keeper.comments, ...other.comments],
      geometry: forward
        ? lengthGeometry(first, last, keeper.geometry.offsetMm, fromFirst, fromLast)
        : lengthGeometry(last, first, keeper.geometry.offsetMm, fromLast, fromFirst),
    },
    removedId: other.id,
  }
}

export type LengthSplitResult =
  | { status: 'refused'; message: string }
  /** `kept`: the piece first along the string, under the id. `added`: the new piece. */
  | { status: 'ok'; kept: LengthMarkup; added: LengthMarkup }

/**
 * Split of the Length `id` where `point` falls on `a` → `b`; nothing is written. `witnessMm`: where
 * the new witness line starts, across `a` → `b` with the sign of `offsetMm`. Refused outside the
 * span and at a witness. `options` as for a new markup (`copiedMarkup`).
 */
export function splitLength(
  document: StringDocument,
  id: string,
  point: Point2,
  witnessMm: number,
  options?: MarkupCommandOptions,
): LengthSplitResult {
  const refused = (message: string): LengthSplitResult => ({ status: 'refused', message })
  const markup = lengthOf(document, id)
  if (!markup) return refused(DIMENSION_STRING_MESSAGES.selectOne)
  if (markup.locked) return refused(LOCKED_MARKUP_MESSAGE)
  if (markup.seamItemId) return refused(DIMENSION_STRING_MESSAGES.seam)
  const { a, b, offsetMm, witnessAMm = 0, witnessBMm = 0 } = markup.geometry
  const string = measureLengthString(document, id)
  const { minimumMm } = PDF_MEASURE_DIMENSION_POLICY
  const u = unit(sub(b, a), minimumMm)
  if (!string || !u) return refused(DIMENSION_STRING_MESSAGES.noLength)
  const span = distance(a, b)
  const at = dot(sub(point, a), u)
  if (at < -minimumMm || at > span + minimumMm) return refused(DIMENSION_STRING_MESSAGES.outside)
  if (at <= minimumMm || at >= span - minimumMm) return refused(DIMENSION_STRING_MESSAGES.atWitness)
  const middle = { x: a.x + u.x * at, y: a.y + u.y * at }
  const before = lengthGeometry(a, middle, offsetMm, witnessAMm, witnessMm)
  const after = lengthGeometry(middle, b, offsetMm, witnessMm, witnessBMm)
  const [keptGeometry, addedGeometry] = along(markup, string.direction)
    ? [before, after]
    : [after, before]
  // What belongs to the one annotation stays on the piece that keeps its id.
  const {
    labelText: _text,
    labelFont: _font,
    labelOffset: _offset,
    labelRotationDeg: _rotation,
    labelLeader: _leader,
    customValues: _values,
    ...copy
  } = copiedMarkup(markup, options)
  return {
    status: 'ok',
    kept: { ...markup, geometry: keptGeometry },
    added: { ...(copy as LengthMarkup), comments: [], geometry: addedGeometry },
  }
}

/** Merge as one undo step; `onMerged` is told the kept id. */
export function mergeLengthsMutation(
  idA: string,
  idB: string,
  options?: MarkupCommandOptions & { onMerged?(id: string): void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const result = mergeLengths(candidate, idA, idB)
    if (result.status === 'refused') refuse(result.message)
    replaceMarkupsMutation([result.kept], options)(candidate, base)
    deleteMarkupsMutation([result.removedId], { alone: true })(candidate, base)
    options?.onMerged?.(result.kept.id)
  }
}

/** Why the whole string `ids` cannot be merged into one segment; null when it can. */
function mergeStringReason(document: StringDocument, ids: readonly string[]): string | null {
  for (const id of ids) {
    const markup = lengthOf(document, id)
    if (!markup) return DIMENSION_STRING_MESSAGES.merge
    if (markup.locked) return LOCKED_MARKUP_MESSAGE
    if (markup.seamItemId) return DIMENSION_STRING_MESSAGES.seam
  }
  return null
}

/**
 * Merge of a whole string (`ids`, `wholeLengthString`) into one segment as one undo step: its first
 * segment along the string keeps its id and takes the next one, until one is left. `onMerged` is
 * told the kept id.
 */
export function mergeLengthStringMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions & { onMerged?(id: string): void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const string = wholeLengthString(candidate, ids)
    if (!string) refuse(DIMENSION_STRING_MESSAGES.merge)
    const reason = mergeStringReason(candidate, string)
    if (reason) refuse(reason)
    let kept = string[0]
    for (let left = string.length - 1; left > 0; left--) {
      const walked = measureLengthString(candidate, kept)?.ids ?? []
      const next = walked[walked.indexOf(kept) + 1]
      if (!next) refuse(DIMENSION_STRING_MESSAGES.merge)
      mergeLengthsMutation(kept, next, { ...options, onMerged: (id) => (kept = id) })(
        candidate,
        base,
      )
    }
    options?.onMerged?.(kept)
  }
}

/**
 * Split as one undo step, the new piece right after the kept one in the draw order; `onSplit` is
 * told both ids, the kept one first.
 */
export function splitLengthMutation(
  id: string,
  point: Point2,
  witnessMm: number,
  options?: MarkupCommandOptions & { onSplit?(ids: readonly string[]): void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const result = splitLength(candidate, id, point, witnessMm, options)
    if (result.status === 'refused') refuse(result.message)
    const original = lengthOf(candidate, id)!
    replaceMarkupsMutation([result.kept], options)(candidate, base)
    addMarkupCopiesMutation([original], [result.added], options)(candidate, base)
    const list = candidate.records.markups
    const added = list.findIndex((markup) => markup.id === result.added.id)
    const [piece] = list.splice(added, 1)
    list.splice(list.findIndex((markup) => markup.id === id) + 1, 0, piece)
    options?.onSplit?.([id, result.added.id])
  }
}

/** Why each string command is not offered for the selection `ids`; null: it is. */
export interface DimensionStringReasons {
  selectString: string | null
  continueStart: string | null
  continueEnd: string | null
  split: string | null
  merge: string | null
}

export function dimensionStringReasons(
  document: StringDocument,
  ids: readonly string[],
): DimensionStringReasons {
  const { selectLength, selectOne, noOthers, notAtStart, notAtEnd, merge } =
    DIMENSION_STRING_MESSAGES
  const lengths = ids.flatMap((id) => lengthOf(document, id) ?? [])
  if (!lengths.length)
    return {
      selectString: selectLength,
      continueStart: selectOne,
      continueEnd: selectOne,
      split: selectOne,
      merge,
    }
  const selectString = selectStringIds(document, ids).length > new Set(ids).size ? null : noOthers
  // A whole string: Continue at its ends, Merge of all of it, Split after Tab picks one (DL6).
  const whole = wholeLengthString(document, ids)
  if (whole) {
    const endReason = (id: string) =>
      lengthOf(document, id)?.locked ? LOCKED_MARKUP_MESSAGE : null
    return {
      selectString,
      continueStart: endReason(whole[0]),
      continueEnd: endReason(whole[whole.length - 1]),
      split: DIMENSION_STRING_MESSAGES.pickOne,
      merge: mergeStringReason(document, whole),
    }
  }
  const one = ids.length === 1 ? lengths[0] : null
  const oneReason = !one ? selectOne : one.locked ? LOCKED_MARKUP_MESSAGE : null
  const ends = one ? lengthContinueEnds(document, one.id) : []
  return {
    selectString,
    continueStart: oneReason ?? (ends.includes('start') ? null : notAtStart),
    continueEnd: oneReason ?? (ends.includes('end') ? null : notAtEnd),
    split: oneReason ?? (one?.seamItemId ? DIMENSION_STRING_MESSAGES.seam : null),
    merge:
      ids.length !== 2
        ? merge
        : (() => {
            const result = mergeLengths(document, ids[0], ids[1])
            return result.status === 'refused' ? result.message : null
          })(),
  }
}

/**
 * The segment a string command acts on for the selection `ids`: Continue from start or end the
 * first or last segment of a whole selected string (DL6), else the one selected; null when none.
 */
export function dimensionStringTarget(
  document: StringDocument,
  ids: readonly string[],
  command: 'continueStart' | 'continueEnd' | 'split',
): string | null {
  const whole = wholeLengthString(document, ids)
  if (whole) {
    if (command === 'split') return null
    return command === 'continueStart' ? whole[0] : whole[whole.length - 1]
  }
  return ids.length === 1 ? ids[0] : null
}
