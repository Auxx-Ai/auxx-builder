/**
 * Which copied fields are ticked: remembered per field, a field not seen before starting ticked,
 * one that multiplies quantities (Levels, Repeat) unticked. Only a tick that differs from where its
 * field starts is saved, in the preference `pdfMarkup.copyFieldTicks` (synced, not shown), so the
 * list stays short. A book's linked field is remembered by its link, so it is the same field in
 * every PDF that has a copy of it (CA7).
 *
 * Read and written with a `(storage)` as `match-properties.ts`; the rest is pure.
 */
import { preferenceStoreFor } from '../../shell/preference-store-for'
import type { PdfCopiedField, PdfCopiedFields } from '../commands/copy-fields'

const PREFERENCE_ID = 'pdfMarkup.copyFieldTicks'

/** The most ticks kept, the latest changed last: the preference is synced with the account. */
export const COPY_FIELD_TICKS_LIMIT = 300

/** The remembered ticks, by `copiedFieldKey`. */
export type PdfCopyFieldTicks = Readonly<Record<string, boolean>>

type TickedField = Pick<PdfCopiedField, 'fieldId' | 'templateLink' | 'multiplies'>

/** What a field's tick is remembered under. */
export const copiedFieldKey = ({ fieldId, templateLink }: TickedField): string =>
  templateLink ? `book:${templateLink.bookId}:${templateLink.templateId}` : fieldId

/** Where a field starts, not yet remembered: ticked, unless it multiplies quantities (CA14). */
export const copiedFieldStartsTicked = (entry: TickedField): boolean => !entry.multiplies

/** Whether `entry` is ticked with `remembered`. */
export const isCopiedFieldTicked = (entry: TickedField, remembered: PdfCopyFieldTicks): boolean =>
  remembered[copiedFieldKey(entry)] ?? copiedFieldStartsTicked(entry)

/** The ticked fields of `sample` (`PdfCopiedField.fieldId`), what the paste plan is given. */
export const tickedCopiedFields = (
  sample: Pick<PdfCopiedFields, 'entries'>,
  remembered: PdfCopyFieldTicks,
): Set<string> =>
  new Set(
    sample.entries
      .filter((entry) => isCopiedFieldTicked(entry, remembered))
      .map((entry) => entry.fieldId),
  )

/** `remembered` with `entry` ticked or not: a tick where its field starts is not kept. */
export function withCopiedFieldTick(
  remembered: PdfCopyFieldTicks,
  entry: TickedField,
  on: boolean,
): PdfCopyFieldTicks {
  const key = copiedFieldKey(entry)
  const { [key]: _old, ...rest } = remembered
  const next = on === copiedFieldStartsTicked(entry) ? rest : { ...rest, [key]: on }
  const keys = Object.keys(next)
  if (keys.length <= COPY_FIELD_TICKS_LIMIT) return next
  return Object.fromEntries(keys.slice(-COPY_FIELD_TICKS_LIMIT).map((each) => [each, next[each]]))
}

/** `remembered` with `entries` ticked as `ticked` says (`PdfCopiedField.fieldId`). */
export function withCopiedFieldTicks(
  remembered: PdfCopyFieldTicks,
  entries: readonly TickedField[],
  ticked: ReadonlySet<string>,
): PdfCopyFieldTicks {
  return entries.reduce(
    (next, entry) =>
      isCopiedFieldTicked(entry, next) === ticked.has(entry.fieldId)
        ? next
        : withCopiedFieldTick(next, entry, ticked.has(entry.fieldId)),
    remembered,
  )
}

export const readCopyFieldTicks = (storage: Pick<Storage, 'getItem'>): PdfCopyFieldTicks =>
  preferenceStoreFor(storage).get(PREFERENCE_ID, 'pdf') ?? {}

/** Writes the ticks; none kept is a reset (nothing stays saved). */
export function writeCopyFieldTicks(
  storage: Pick<Storage, 'setItem'>,
  remembered: PdfCopyFieldTicks,
): void {
  preferenceStoreFor(storage).set(
    PREFERENCE_ID,
    Object.keys(remembered).length ? remembered : null,
    'pdf',
  )
}
