/**
 * What `PdfFieldPickRows` works out, pure: the groups of a sample's plain list, the rows a click
 * ticks, what a heading's checkbox reads and sets, and which rows a paste skips. A skipped row is
 * not tickable; its id stays in `ticked` as it was, so its remembered tick survives a paste where
 * it does not fit.
 */
import type { PdfCopiedField, PdfFieldPasteEntry } from '../commands/copy-fields'
import { CONDITION_FIELD_GROUP_TITLES } from '../takeoff/condition-field-rows'
import { checkedRange } from '../../ui/row-selection-model'

export type PdfFieldPickGroupId = 'choices' | 'sizes' | 'numbers' | 'rows'

export interface PdfFieldPickGroup {
  id: PdfFieldPickGroupId
  title: string
  /** In the sample's order. */
  fields: PdfCopiedField[]
}

/** Why a field is not tickable, by `PdfCopiedField.fieldId`. */
export type PdfFieldPickSkips = ReadonlyMap<string, string>

const NO_SKIPS: PdfFieldPickSkips = new Map()

const ORDER: readonly PdfFieldPickGroupId[] = ['choices', 'sizes', 'numbers', 'rows']

const TITLES: Readonly<Record<PdfFieldPickGroupId, string>> = {
  choices: CONDITION_FIELD_GROUP_TITLES.choices,
  sizes: CONDITION_FIELD_GROUP_TITLES.sizes,
  numbers: CONDITION_FIELD_GROUP_TITLES.numbers,
  rows: 'Rows',
}

/** As `conditionFieldGroupOf`, from what a sample holds: it keeps a field's kind, not its quantity. */
const groupOf = ({ kind }: Pick<PdfCopiedField, 'kind'>): PdfFieldPickGroupId =>
  kind === 'rows'
    ? 'rows'
    : kind === 'choice' || kind === 'boolean'
      ? 'choices'
      : kind === 'length'
        ? 'sizes'
        : 'numbers'

/** The groups with fields, in order. Never flat: a heading's checkbox is the All and None (CA9). */
export function fieldPickGroups(fields: readonly PdfCopiedField[]): PdfFieldPickGroup[] {
  return ORDER.flatMap((id) => {
    const list = fields.filter((field) => groupOf(field) === id)
    return list.length ? [{ id, title: TITLES[id], fields: list }] : []
  })
}

/** The tickable fields of `groups`, as they are drawn: what a Shift-click's range runs over. */
export const fieldPickOrder = (
  groups: readonly Pick<PdfFieldPickGroup, 'fields'>[],
  skips: PdfFieldPickSkips = NO_SKIPS,
): string[] =>
  groups.flatMap(({ fields }) =>
    fields.flatMap(({ fieldId }) => (skips.has(fieldId) ? [] : [fieldId])),
  )

/** `ticked` with `ids` set to `on`. */
function withTicks(
  ticked: ReadonlySet<string>,
  ids: readonly string[],
  on: boolean,
): ReadonlySet<string> {
  const next = new Set(ticked)
  for (const id of ids)
    if (on) next.add(id)
    else next.delete(id)
  return next
}

/**
 * `ticked` after a click on `id`, `on` being what the row turns to: that row, or with `shift` every
 * row of `order` from `anchor` to it. The caller's anchor then moves to `id`, whichever way it went:
 * most rows begin ticked, so a range is as often unticked as ticked.
 */
export const withFieldPickClick = (
  order: readonly string[],
  ticked: ReadonlySet<string>,
  anchor: string | null,
  id: string,
  on: boolean,
  shift = false,
): ReadonlySet<string> => withTicks(ticked, checkedRange(order, anchor, id, shift), on)

/** What a heading's checkbox reads, over its tickable rows: all, some or none (CA9). */
export function fieldPickHeadingState(
  group: Pick<PdfFieldPickGroup, 'fields'>,
  ticked: ReadonlySet<string>,
  skips: PdfFieldPickSkips = NO_SKIPS,
): boolean | 'indeterminate' {
  const ids = fieldPickOrder([group], skips)
  const on = ids.filter((id) => ticked.has(id)).length
  return on === 0 ? false : on === ids.length ? true : 'indeterminate'
}

/** `ticked` after a heading's checkbox: its tickable rows set to `on`. */
export const withFieldPickHeading = (
  group: Pick<PdfFieldPickGroup, 'fields'>,
  ticked: ReadonlySet<string>,
  on: boolean,
  skips: PdfFieldPickSkips = NO_SKIPS,
): ReadonlySet<string> => withTicks(ticked, fieldPickOrder([group], skips), on)

/**
 * The rows Paste fields shows greyed, from `planFieldPaste`'s entries (CA15): a field no target takes.
 * One some targets take stays tickable; the report names the rest. With every target locked no field
 * has a reason of its own, so none is greyed.
 */
export function fieldPickSkips(
  entries: readonly Pick<PdfFieldPasteEntry, 'fieldId' | 'applies' | 'reason'>[],
): PdfFieldPickSkips {
  return new Map(
    entries.flatMap(({ fieldId, applies, reason }): [string, string][] =>
      applies === 0 && reason ? [[fieldId, reason]] : [],
    ),
  )
}
