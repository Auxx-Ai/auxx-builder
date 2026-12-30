/**
 * What Auto-setup made: the records an Auto-setup step writes (a calibration, a link, a page's
 * label) carry `autoSetup: { step, key }`, so a later run finds its own results and offers an
 * **update** when the drawing index reads otherwise, while a record without the mark (drawn by
 * hand, or edited by hand since, which clears it) gives a **replace** row and is never changed
 * unasked.
 *
 * No schema step: the field is optional, older readers ignore it, and it is validated when present
 * (`autoSetupMarkErrors`).
 */
import {
  isNonBlankText,
  isOneOf,
  isPlainObject,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'

/** The steps of Auto-setup, in the popover's order (`ASU-5` adds grids and levels later). */
export const PDF_AUTO_SETUP_STEP_KINDS = [
  'page-scales',
  'scale-regions',
  'links',
  'labels',
  'bookmarks',
] as const
export type PdfAutoSetupStepKind = (typeof PDF_AUTO_SETUP_STEP_KINDS)[number]

/** The mark on a record Auto-setup wrote: the step and the row's key within it. */
export interface PdfAutoSetupMark {
  step: PdfAutoSetupStepKind
  /** The row's key within its step (`AutoSetupRowDraft.key`): stable across reads of the index. */
  key: string
}

const MARK_KEYS = keysOf<PdfAutoSetupMark>()(['step', 'key'])

/** A mark of `step` for the row `key`. */
export const autoSetupMark = (step: PdfAutoSetupStepKind, key: string): PdfAutoSetupMark => ({
  step,
  key,
})

/** Whether `record` carries the mark of `step` (and of the row `key` when given). */
export function hasAutoSetupMark(
  record: { autoSetup?: PdfAutoSetupMark },
  step: PdfAutoSetupStepKind,
  key?: string,
): boolean {
  const mark = record.autoSetup
  return !!mark && mark.step === step && (key === undefined || mark.key === key)
}

/** `record` without its mark (a hand edit of what Auto-setup made); the same object when unmarked. */
export function withoutAutoSetupMark<T extends { autoSetup?: PdfAutoSetupMark }>(record: T): T {
  if (record.autoSetup === undefined) return record
  const { autoSetup: _mark, ...rest } = record
  return rest as T
}

/** The errors of a saved mark on `where`; empty when valid. */
export function autoSetupMarkErrors(mark: unknown, where: string): string[] {
  if (!isPlainObject(mark)) return [`${where} needs its Auto-setup mark as an object.`]
  const errors = unsupportedKeys(mark, MARK_KEYS).map(
    (key) => `The Auto-setup mark of ${where} has an unsupported field "${key}".`,
  )
  if (!isOneOf(PDF_AUTO_SETUP_STEP_KINDS, mark.step))
    errors.push(`${where} needs the Auto-setup step that made it.`)
  if (!isNonBlankText(mark.key)) errors.push(`${where} needs the key of its Auto-setup row.`)
  return errors
}

/**
 * `record`'s mark moved from page `fromPageId` to `toPageId`: a calibration copied onto a sheet's
 * new revision (Bring in issue's carry forward, a slip sheet) stays Auto-setup's, keyed to its new
 * page, so a later run there offers an update and not a replace. The page-scales key is the page id
 * and the scale-regions key starts with it (`viewRegionKey`); another step's mark, or one not keyed
 * to `fromPageId`, is kept as it is. The same object when nothing changes.
 */
export function withAutoSetupMarkOnPage<T extends { autoSetup?: PdfAutoSetupMark }>(
  record: T,
  fromPageId: string,
  toPageId: string,
): T {
  const mark = record.autoSetup
  if (!mark || fromPageId === toPageId) return record
  let key: string | null = null
  if (mark.step === 'page-scales' && mark.key === fromPageId) key = toPageId
  else if (mark.step === 'scale-regions' && mark.key.startsWith(`${fromPageId}:`))
    key = `${toPageId}${mark.key.slice(fromPageId.length)}`
  return key === null ? record : { ...record, autoSetup: { step: mark.step, key } }
}
