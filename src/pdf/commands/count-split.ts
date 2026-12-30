/**
 * Split, Join and Move to condition of a count's items, each one undo step that keeps the takeoff's
 * totals.
 *
 * - **Split** writes picked items as a new count through the zone cut's writing (`cutCountItems`):
 *   the count's own values, the items' rotations, marks and groups, and an id that names the count
 *   (`cutPieceId`). What is left keeps the id, its rows, its passes and its corrections. A piece
 *   names the groups it took whole, so a pass or a correction on such a row follows it.
 * - **Split by mark**: one count per distinct mark. Items without a mark stay; with none, the first
 *   mark does.
 * - **Move to condition**: Split, then `reassignConditionMutation`: what the items hold goes as a
 *   markup's own does on that command, kept under an input of the same id and dropped by reconcile
 *   otherwise. Rotations stay, whatever the new shape, as on a whole count. Every item picked: the
 *   count itself is reassigned, on its id.
 * - **Join**: counts of one condition on one page become the first of them. Its values stay the
 *   count's own and every other item takes what it held as a group (CI13). A count's own value an
 *   item lacks has two ways: the Height or input the item reads from its condition is held by the
 *   item, and what an item cannot say it lacks (a category, known limit; an input a zone property
 *   may fill or that has no value) leaves the count and goes on the items that hold it. What groups
 *   cannot hold (Waste, CI12; a Deduct off the list), a Markups List column's values and the host
 *   must agree, or the Join is refused. Field values join as categories do: the first count's stay
 *   its own where every item holds or reads them, else they go on the items.
 */
import { isFieldNames } from '../model/field'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import type { HistoryMutation } from '../../shell/history/document-history'
import { conditionOfMarkup } from '../takeoff/inputs'
import { resolveMeasurementSettings } from '../measure/chain'
import {
  countGeometry,
  countItemGroupOf,
  countItemValuesOver,
  countPointValues,
  holdCountItemGroup,
  type PdfCountItemOwnValues,
  type PdfCountItemValues,
} from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfFieldValues } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import type { PdfCountItemGroup } from '../model/measurement'
import { isSizedCountType } from '../model/measurement-type'
import { categoryKey } from '../model/zone'
import { fieldValue } from '../takeoff/field-values'
import type { PdfCountPointTarget } from './count-points'
import { cutCountItems } from './cut-markup'
import {
  deleteMarkupsMutation,
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  markupById,
  markupCommandId,
  refuse,
  replaceMarkupsMutation,
} from './markups'
import { reassignConditionMutation, reassignRefusal } from './takeoff'

type CountMarkup = Extract<PdfMarkup, { kind: 'measure-count' }>

export const COUNT_SPLIT_MESSAGES = Object.freeze({
  notCount: 'Select one count.',
  noPicks: 'Pick items of the count first.',
  every: 'Every item is picked, so there is nothing to split off.',
  noMarks: 'No item of this count has a mark.',
  oneMark: 'Every item has the same mark, so there is nothing to split.',
  sameCondition: 'These items are on that condition already.',
  noCondition: 'There is no other Count condition.',
  joinTwo: 'Select two or more counts.',
  joinKind: 'Only counts join.',
  joinCondition: 'Only counts of one condition join.',
  joinPage: 'Only counts on one page join.',
  joinSeam: 'A count cut at a seam stays in its pieces.',
  joinSettings:
    'These counts differ in Waste or Deduct, which stay on a count, so they stay apart.',
  joinColumns: 'These counts hold different values in a Markups List column, so they stay apart.',
  joinHost: 'These counts sit on different hosts, so they stay apart.',
})

const asCount = (markup: PdfMarkup | undefined) =>
  markup?.kind === 'measure-count' ? markup : null

/** The picks a count still has, each once and in order. */
function livePicks(count: CountMarkup, indexes: readonly number[]): number[] {
  const size = count.geometry.points.length
  return [...new Set(indexes)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < size)
    .sort((a, b) => a - b)
}

/** Why the picks `picked` of the one selected count cannot leave it; null: they can be moved. */
export function countPicksRefusal(
  selected: readonly PdfMarkup[],
  picked: readonly number[] | null | undefined,
): string | null {
  const count = selected.length === 1 ? asCount(selected[0]) : null
  if (!count) return COUNT_SPLIT_MESSAGES.notCount
  if (count.locked) return LOCKED_MARKUP_MESSAGE
  return livePicks(count, picked ?? []).length ? null : COUNT_SPLIT_MESSAGES.noPicks
}

/** Why Split is not offered for the selection and its picks, or null. */
export function countSplitRefusal(
  selected: readonly PdfMarkup[],
  picked: readonly number[] | null | undefined,
): string | null {
  const refusal = countPicksRefusal(selected, picked)
  if (refusal) return refusal
  const count = selected[0] as CountMarkup
  return livePicks(count, picked ?? []).length === count.geometry.points.length
    ? COUNT_SPLIT_MESSAGES.every
    : null
}

/** Why Move to condition is not offered for the selection and its picks, or null. */
export function countMoveRefusal(
  document: Pick<PdfDocument, 'records'>,
  selected: readonly PdfMarkup[],
  picked: readonly number[] | null | undefined,
): string | null {
  const refusal = countPicksRefusal(selected, picked)
  if (refusal) return refusal
  const count = selected[0] as CountMarkup
  return countConditionsBeside(document, count).length ? null : COUNT_SPLIT_MESSAGES.noCondition
}

/** The Count conditions `count` is not on. */
export const countConditionsBeside = (
  document: Pick<PdfDocument, 'records'>,
  count: Pick<CountMarkup, 'typeId'>,
) =>
  document.records.measurementTypes.filter(
    (type) => type.kind === 'measure-count' && type.id !== count.typeId,
  )

/** The items of `count` by distinct mark, in order of first use; `none`: those without a mark. */
function itemsByMark(count: CountMarkup) {
  const { marks } = countPointValues(count.geometry)
  const by = new Map<string, number[]>()
  const none: number[] = []
  marks.forEach((mark, index) => {
    if (!mark) return void none.push(index)
    const list = by.get(mark)
    if (list) list.push(index)
    else by.set(mark, [index])
  })
  return { none, marked: [...by.values()] }
}

/** Why Split by mark is not offered for the selection, or null. */
export function countSplitByMarkRefusal(selected: readonly PdfMarkup[]): string | null {
  const count = selected.length === 1 ? asCount(selected[0]) : null
  if (!count) return COUNT_SPLIT_MESSAGES.notCount
  if (count.locked) return LOCKED_MARKUP_MESSAGE
  const { none, marked } = itemsByMark(count)
  if (!marked.length) return COUNT_SPLIT_MESSAGES.noMarks
  return marked.length === 1 && !none.length ? COUNT_SPLIT_MESSAGES.oneMark : null
}

/** The count of `markupId` a command may change; refuses another kind and a locked one. */
function unlockedCount(candidate: PdfDocument, markupId: string): CountMarkup {
  const count = asCount(markupById(candidate, markupId))
  if (!count) refuse(COUNT_SPLIT_MESSAGES.notCount)
  if (count.locked) refuse(LOCKED_MARKUP_MESSAGE)
  return count
}

/**
 * Split: the picked items become a new count of the same condition, one undo step. `onSplit` gets
 * its id. Refuses another kind, a locked count, no items and every item.
 */
export function splitCountItemsMutation(
  selection: PdfCountPointTarget,
  options?: MarkupCommandOptions & { onSplit?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const count = unlockedCount(candidate, selection.markupId)
    const picks = livePicks(count, selection.indexes)
    if (!picks.length) refuse(COUNT_SPLIT_MESSAGES.noPicks)
    if (picks.length === count.geometry.points.length) refuse(COUNT_SPLIT_MESSAGES.every)
    const [id] = cutCountItems(candidate, base, count, [picks], options)
    options?.onSplit?.(id)
  }
}

/**
 * Split by mark: one count per distinct mark, one undo step. `onSplit` gets every count it leaves,
 * the one that kept the id first.
 */
export function splitCountByMarkMutation(
  markupId: string,
  options?: MarkupCommandOptions & { onSplit?: (ids: string[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const count = unlockedCount(candidate, markupId)
    const refusal = countSplitByMarkRefusal([count])
    if (refusal) refuse(refusal)
    const { none, marked } = itemsByMark(count)
    const pieces = none.length ? marked : marked.slice(1)
    options?.onSplit?.([markupId, ...cutCountItems(candidate, base, count, pieces, options)])
  }
}

/**
 * Move to condition: the picked items go to Count condition `typeId`, the Split and the reassign one
 * undo step. `onMoved` gets the count that holds them. Refuses what Split and the reassign refuse,
 * except that every item picked moves the count itself.
 */
export function moveCountItemsMutation(
  selection: PdfCountPointTarget,
  typeId: string,
  options?: MarkupCommandOptions & { onMoved?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const count = unlockedCount(candidate, selection.markupId)
    const refusal = reassignRefusal(candidate, [count.id], typeId)
    if (refusal) refuse(refusal)
    if (count.typeId === typeId) refuse(COUNT_SPLIT_MESSAGES.sameCondition)
    const picks = livePicks(count, selection.indexes)
    if (!picks.length) refuse(COUNT_SPLIT_MESSAGES.noPicks)
    const whole = picks.length === count.geometry.points.length
    const [id] = whole ? [count.id] : cutCountItems(candidate, base, count, [picks], options)
    reassignConditionMutation([id], typeId, options)(candidate, base)
    options?.onMoved?.(id)
  }
}

// ── Join ─────────────────────────────────────────────────────────────────────────────────────

/** What must agree: the settings a group cannot hold (Waste, CI12; a Deduct off the list). */
function settingsNoGroupHolds(document: Pick<PdfDocument, 'records'>, count: CountMarkup): string {
  const { heightMm: _, ...rest } = resolveMeasurementSettings(document, count).quantities
  return JSON.stringify(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** A count's Markups List values, equal for equal values: no group holds them. */
const columnValuesKey = (count: CountMarkup): string =>
  JSON.stringify(
    Object.entries(count.customValues ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )

/** The host in force: the count's own, else its condition's. */
const hostOf = (document: Pick<PdfDocument, 'records'>, count: CountMarkup) =>
  count.hostConditionId ?? conditionOfMarkup(document, count)?.hostConditionId ?? null

/** Why the counts `ids` (the first is the keeper) cannot join, or null. */
export function countJoinRefusal(
  document: Pick<PdfDocument, 'records'>,
  ids: readonly string[],
): string | null {
  if (new Set(ids).size < 2) return COUNT_SPLIT_MESSAGES.joinTwo
  const counts = ids.map((id) => document.records.markups.find((markup) => markup.id === id))
  if (!counts.every((markup) => asCount(markup))) return COUNT_SPLIT_MESSAGES.joinKind
  const [first, ...others] = counts as CountMarkup[]
  if ([first, ...others].some((count) => count.locked)) return LOCKED_MARKUP_MESSAGE
  if (others.some((count) => count.typeId !== first.typeId))
    return COUNT_SPLIT_MESSAGES.joinCondition
  if (others.some((count) => count.pageId !== first.pageId)) return COUNT_SPLIT_MESSAGES.joinPage
  if ([first, ...others].some((count) => count.seamItemId)) return COUNT_SPLIT_MESSAGES.joinSeam
  // A typed number belongs to one count: even equal ones (5 and 5) would total 5 once joined.
  const typedNumber = (count: CountMarkup) =>
    Object.values(count.customValues ?? {}).some((value) => typeof value === 'number')
  if (
    typedNumber(first) ||
    others.some((count) => typedNumber(count) || columnValuesKey(count) !== columnValuesKey(first))
  )
    return COUNT_SPLIT_MESSAGES.joinColumns
  if (others.some((count) => hostOf(document, count) !== hostOf(document, first)))
    return COUNT_SPLIT_MESSAGES.joinHost
  const settings = settingsNoGroupHolds(document, first)
  return others.some((count) => settingsNoGroupHolds(document, count) !== settings)
    ? COUNT_SPLIT_MESSAGES.joinSettings
    : null
}

/** One value a count or an item holds. */
interface HeldValue {
  /** Equal for equal values. */
  same: string
  /** Writes it on an item's values. */
  write: (values: PdfCountItemOwnValues) => void
}

/** The values one count's or item's `values` hold, by a key per field. */
function heldValues(
  values: PdfCountItemValues,
  { sized }: { sized: boolean },
): Map<string, HeldValue> {
  const out = new Map<string, HeldValue>()
  if (sized && values.heightMm !== undefined) out.set('height', heightValue(values.heightMm))
  return out
}

/**
 * The field values a count or an item holds, by `field:<id>`: an item's over its count's, as the
 * one order reads them. Height is `heldValues`' (`height`).
 */
function heldFieldValues(fields: Readonly<PdfFieldValues> | undefined): Map<string, HeldValue> {
  const out = new Map<string, HeldValue>()
  for (const [fieldId, value] of Object.entries(fields ?? {}))
    if (fieldId !== FIXED_INPUT_IDS.heightMm)
      out.set(`field:${fieldId}`, {
        same: JSON.stringify(
          typeof value === 'string'
            ? categoryKey(value)
            : isFieldNames(value)
              ? value.map(categoryKey).sort()
              : value,
        ),
        write: (target) => {
          target.fields = {
            ...target.fields,
            [fieldId]: structuredClone(value),
          }
        },
      })
  return out
}

/** `heldValues` with the field values of `count` and `group` (the item's over the count's). */
const heldWithFields = (
  values: Map<string, HeldValue>,
  count: CountMarkup,
  group: PdfCountItemGroup | null,
): Map<string, HeldValue> =>
  new Map([...values, ...heldFieldValues({ ...count.fields, ...group?.fields })])

/** An item's Height: its value of the fixed Height field, as a count's. */
const heightValue = (heightMm: number): HeldValue => ({
  same: String(heightMm),
  write: (target) => {
    target.fields = { ...target.fields, [FIXED_INPUT_IDS.heightMm]: heightMm }
  },
})

/** The value of field `key` that `count`, holding none, reads anyway: an item can hold that. */
function readValue(
  document: Pick<PdfDocument, 'records'>,
  count: CountMarkup,
  key: string,
): HeldValue | undefined {
  if (key === 'height') {
    const heightMm = resolveMeasurementSettings(document, count).quantities.heightMm
    return heightMm === undefined ? undefined : heightValue(heightMm)
  }
  if (key.startsWith('field:')) {
    // takeoff-fields.md F5: what the count reads below the values by hand, its condition's, its
    // family's or the field's own default; a zone's or a view's is the place's, not the count's.
    const fieldId = key.slice('field:'.length)
    const pages = 'pages' in document ? (document as Pick<PdfDocument, 'pages'>).pages : []
    const { itemGroupIds: _ids, itemGroups: _groups, ...geometry } = count.geometry
    const own = { ...count, geometry } as CountMarkup
    const resolved = fieldValue({ records: document.records, pages }, own, fieldId)
    if (resolved.value === null || resolved.value === undefined) return undefined
    if (!['condition', 'family', 'default'].includes(resolved.origin ?? '')) return undefined
    return heldFieldValues({ [fieldId]: resolved.value }).get(key)
  }
  return undefined
}

/**
 * Join: the counts `ids` become the first of them, its id, rows and comments kept and the others'
 * added, one undo step; the items in their order. `onJoined` gets the id. Refuses what
 * `countJoinRefusal` names. The others' rows go with them: their passes read as gone in Review.
 */
export function joinCountsMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions & { onJoined?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const refusal = countJoinRefusal(candidate, ids)
    if (refusal) refuse(refusal)
    const unique = [...new Set(ids)]
    const counts = unique.map((id) => markupById(candidate, id) as CountMarkup)
    const [first] = counts
    const shape = {
      sized: isSizedCountType(resolveMeasurementSettings(candidate, first).type),
    }
    const sources = counts.flatMap((count) => {
      const groups = [null, ...(count.geometry.itemGroups ?? [])]
      return groups.map((group) => ({
        count,
        group,
        values: heldWithFields(heldValues(countItemValuesOver(count, group), shape), count, group),
      }))
    })
    const read = (count: CountMarkup, key: string) => readValue(candidate, count, key)
    // A value of the first count some item can neither hold nor read: not the count's any more.
    const own = heldWithFields(heldValues(countItemValuesOver(first, null), shape), first, null)
    const leaving = [...own.keys()].filter((key) =>
      sources.some(({ count, values }) => !values.has(key) && !read(count, key)),
    )
    for (const key of leaving) own.delete(key)
    const groups: PdfCountItemGroup[] = []
    const itemId = new Map<string, string>()
    const sourceKey = (count: CountMarkup, groupId: string) => `${count.id}\u0000${groupId}`
    for (const { count, group, values } of sources) {
      const wanted: PdfCountItemOwnValues = {}
      for (const key of new Set([...values.keys(), ...own.keys()])) {
        const value = values.get(key) ?? read(count, key)
        if (value && value.same !== own.get(key)?.same) value.write(wanted)
      }
      const id = Object.keys(wanted).length
        ? holdCountItemGroup(groups, {
            id: group?.id ?? markupCommandId(options),
            ...wanted,
          })
        : ''
      itemId.set(sourceKey(count, group?.id ?? ''), id)
    }
    const items = counts.flatMap((count) => {
      const { rotations, marks } = countPointValues(count.geometry)
      return count.geometry.points.map((point, index) => ({
        point,
        rotation: rotations[index],
        mark: marks[index],
        group: itemId.get(sourceKey(count, countItemGroupOf(count.geometry, index)?.id ?? '')),
      }))
    })
    const joined = structuredClone(first)
    for (const key of leaving) {
      if (key.startsWith('field:')) {
        if (joined.fields) delete joined.fields[key.slice('field:'.length)]
        if (joined.fields && !Object.keys(joined.fields).length) delete joined.fields
      } else if (key === 'height') {
        delete joined.overrides.quantities?.heightMm
        if (joined.fields) delete joined.fields[FIXED_INPUT_IDS.heightMm]
        if (joined.fields && !Object.keys(joined.fields).length) delete joined.fields
      }
    }
    joined.geometry = countGeometry(
      items.map((item) => item.point),
      {
        rotations: items.map((item) => item.rotation),
        marks: items.map((item) => item.mark),
        itemGroupIds: items.map((item) => item.group ?? ''),
        itemGroups: groups,
      },
    )
    joined.comments = counts.flatMap((count) => count.comments)
    replaceMarkupsMutation([joined], options)(candidate, base)
    deleteMarkupsMutation(unique.slice(1), { alone: true })(candidate, base)
    options?.onJoined?.(first.id)
  }
}
