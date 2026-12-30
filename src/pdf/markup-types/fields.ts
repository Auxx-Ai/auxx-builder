/**
 * What the Inspector and the selection bar show of the selected markups' type: their Type (Mixed
 * where they differ, "None" for untyped), the kind's types, and per chain field whether the
 * selected typed markups set it themselves (every one, some, none), which the rows mark as the
 * measurement Inspector does; Reset to type clears them.
 */
import type { PdfRowOverride } from '../inspector/fields'
import type { PdfFieldState } from '../inspector/markup-fields'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  isTypedMarkupKind,
  markupTypeById,
  markupTypeFields,
  type PdfMarkupTypeField,
  type PdfTypedMarkupKind,
} from '../model/markup-type'
import { resetMarkupsToTypeMutation } from '../commands/markup-types'
import { markupTypeFieldOptions, NO_MARKUP_TYPE } from './tool-type'

export type PdfOwnState = 'all' | 'some' | 'none'

export interface PdfMarkupTypeFieldStates {
  kind: PdfTypedMarkupKind
  ids: string[]
  /** The type id, `NO_MARKUP_TYPE` for untyped; Mixed where they differ. */
  typeId: PdfFieldState<string>
  options: { value: string; label: string }[]
  /** Of the typed markups among them: who sets each field itself. */
  own: Readonly<Record<PdfMarkupTypeField, PdfOwnState>>
  anyOwn: boolean
  /** Of the typed markups: how many set any style value themselves (the Type row's override mark). */
  ownStyle: PdfOwnState
  /** How many fields the typed markups set themselves, each counted once (the Type picker's badge). */
  ownCount: number
  anyTyped: boolean
  anyLocked: boolean
}

const ownStateOf = (count: number, of: number): PdfOwnState =>
  count === 0 ? 'none' : count === of ? 'all' : 'some'

/** The states of `markups` when they are of one kind that takes types, else null. */
export function markupTypeFieldStates(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfMarkupTypeFieldStates | null {
  const [first] = markups
  if (!first || !isTypedMarkupKind(first.kind)) return null
  const kind = first.kind
  if (markups.some((markup) => markup.kind !== kind)) return null
  const typeOf = (markup: PdfMarkup) =>
    markupTypeById(document.records, markup.markupTypeId, kind)
      ? markup.markupTypeId!
      : NO_MARKUP_TYPE
  const ids = new Set(markups.map(typeOf))
  const typed = markups.filter((markup) => typeOf(markup) !== NO_MARKUP_TYPE)
  const own = {} as Record<PdfMarkupTypeField, PdfOwnState>
  for (const field of markupTypeFields(kind)) {
    const count = typed.filter((markup) => markup.ownStyle?.includes(field)).length
    own[field] = ownStateOf(count, typed.length)
  }
  return {
    kind,
    ids: markups.map((markup) => markup.id),
    typeId:
      ids.size === 1 ? { value: [...ids][0], mixed: false } : { value: undefined, mixed: true },
    options: markupTypeFieldOptions(document, kind),
    own,
    anyOwn: typed.some((markup) => !!markup.ownStyle?.length),
    ownStyle: ownStateOf(typed.filter((markup) => !!markup.ownStyle?.length).length, typed.length),
    ownCount: Object.values(own).filter((state) => state !== 'none').length,
    anyTyped: typed.length > 0,
    anyLocked: markups.some((markup) => markup.locked),
  }
}

/**
 * The override mark of a row showing `fields` (marked when any of them is own; its reset resets
 * them all), or undefined while no selected markup follows a type.
 */
export function markupTypeOverride(
  states: PdfMarkupTypeFieldStates | null,
  fields: readonly PdfMarkupTypeField[],
  label: string,
  run: PdfRunCommand,
): PdfRowOverride | undefined {
  if (!states?.anyTyped) return undefined
  const shown = fields.filter((field) => field in states.own)
  if (!shown.length) return undefined
  return {
    active: shown.some((field) => states.own[field] === 'all'),
    some: shown.some((field) => states.own[field] === 'some'),
    label,
    from: 'type',
    disabled: states.anyLocked,
    onReset: () => void run(resetMarkupsToTypeMutation(states.ids, shown)),
  } as PdfRowOverride
}
