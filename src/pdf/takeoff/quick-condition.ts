/**
 * The quick condition: the small form that makes a condition without leaving the sheet, on the
 * Inspect card with what was read filled in and under the measure tools' Condition picker with
 * nothing filled in. More options opens the Condition dialog on the same draft. Sizes are in the
 * fields of the kind, never under the schedule's own names.
 */
import type { ConditionSwatch } from '../../config/swatches'
import type { HistoryMutation } from '../../shell/history/document-history'
import { familySizeValues, parseSizeText, type SizeUnit } from '../commands/family-sizes'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import type { PdfDocument } from '../model/document'

export type QuickKind =
  | 'measure-count'
  | 'measure-polylength'
  | 'measure-area'
  | 'measure-perimeter'

export const QUICK_KINDS: readonly QuickKind[] = [
  'measure-count',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
]

/** The size fields of a kind, in order. */
export const QUICK_KIND_SIDES: Readonly<Record<QuickKind, readonly string[]>> = {
  'measure-count': ['Width', 'Length', 'Height'],
  'measure-polylength': ['Width', 'Height'],
  'measure-area': ['Thickness'],
  'measure-perimeter': ['Height'],
}

export const isQuickKind = (kind: string): kind is QuickKind =>
  (QUICK_KINDS as readonly string[]).includes(kind)

/** What the form opens on. */
export interface QuickConditionSeed {
  kind: QuickKind
  /** The type switch's entries, a reason on those that cannot be taken off here; one: no switch. */
  kinds: readonly QuickKind[]
  reasons?: Partial<Record<QuickKind, string>>
  names: Partial<Record<QuickKind, string>>
  /** mm by field of `QUICK_KIND_SIDES`; a gap is a field left to the user. */
  sizes: Partial<Record<QuickKind, readonly (number | undefined)[]>>
  folderId: string | null
  /** A folder to make for it, offered in the Folder field (the schedule's own, or none). */
  newFolderName?: string
  /** The values come from a read: an empty size field says so. */
  read?: boolean
  /** The name is to be typed over: selected when the form opens. */
  provisionalName?: boolean
  /** A remark above the fields: the mark at another size. */
  note?: string
}

/** The form's result. */
export interface QuickConditionDraft {
  kind: QuickKind
  name: string
  folderId: string | null
  newFolderName?: string
  values: PdfMeasurementValuesPatch
  swatch: ConditionSwatch
}

/** A size field as typed: mm; undefined when blank, null when it does not read as one length. */
export function sizeFieldMm(text: string, unit: SizeUnit): number | undefined | null {
  const sides = parseSizeText(text.replace(/″/g, '"').replace(/′/g, "'"), unit)
  if (!sides) return null
  if (!sides.length) return undefined
  return sides.length === 1 ? sides[0] : null
}

/** A kind's values from its fields. */
export function quickValues(
  kind: QuickKind,
  sides: readonly (number | undefined)[],
): PdfMeasurementValuesPatch {
  const given = (values: readonly (number | undefined)[]) =>
    values.filter((side): side is number => side !== undefined)
  if (kind === 'measure-polylength') {
    const [width, depth] = sides
    if (width !== undefined) return familySizeValues(kind, given([width, depth]))
    return depth === undefined ? {} : { quantities: { heightMm: depth } }
  }
  if (kind === 'measure-count') {
    const [width, length, height] = sides
    return {
      ...familySizeValues(kind, given([width, length])),
      ...(height !== undefined ? { quantities: { heightMm: height } } : {}),
    }
  }
  return familySizeValues(kind, given(sides))
}

/**
 * The draft as one undo step: its folder if it needs one, the condition, and `place`'s objects of
 * it, so Undo after Create & count takes all of them back.
 */
export function quickConditionMutation(
  draft: QuickConditionDraft,
  options: {
    onAdded?: (id: string) => void
    place?: (typeId: string) => HistoryMutation<PdfDocument>
  } = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    let folderId = draft.folderId
    if (draft.newFolderName)
      addTakeoffFolderMutation(draft.newFolderName, null, { onAdded: (id) => (folderId = id) })(
        candidate,
        base,
      )
    let added = ''
    addConditionMutation(
      {
        kind: draft.kind,
        name: draft.name,
        folderId,
        values: draft.values,
        swatch: draft.swatch,
      },
      { onAdded: (id) => (added = id) },
    )(candidate, base)
    options.place?.(added)(candidate, base)
    options.onAdded?.(added)
  }
}
