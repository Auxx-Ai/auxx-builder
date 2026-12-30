/**
 * The label of any labelled markup: set it, reset it to its type and Value only, over measurements,
 * zones and the plain kinds of LB8 at once. Each is one atomic `PdfHistory` step over `ids`. A
 * measurement's own label goes through `writeMeasurementLabel` (with a dimension's stale reference,
 * LB4); a typed plain markup's own label is its `labelText` with `labelText` in `ownStyle` (MT3); a
 * zone's is its `labelText` (absent: its name).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { resolveMeasurementSettings } from '../measure/chain'
import { isMeasurementMarkup } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { applyLabelFontPatch, type PdfLabelFontPatch, takesLabelFont } from '../model/label-font'
import { defaultLabelText, LABEL_KEYS, takesLabel } from '../model/label-text'
import type { PdfMarkup, PdfMarkupKind } from '../model/markup'
import {
  isTypedMarkupKind,
  markupFieldIs,
  type PdfMarkupTypeField,
  markupTypeValue,
  materializeMarkupType,
  writeMarkupField,
} from '../model/markup-type'
import { PDF_DIMENSION_MEASUREMENT_KINDS } from '../model/measurement'
import { isTakeoffKind } from '../model/takeoff'
import { writeMeasurementLabel } from './dimension-text'
import { markupTypeOf } from './markup-types'
import {
  type MarkupCommandOptions,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
} from './markups'

export const LABEL_KINDS_ONLY_MESSAGE =
  'Only measurements, zones, lines, arrows, polylines and closed shapes have a label.'
export const VALUE_ONLY_MESSAGE = 'Value only belongs to dimensions and takeoff objects.'

const DIMENSION_KINDS: ReadonlySet<string> = new Set(PDF_DIMENSION_MEASUREMENT_KINDS)

/**
 * The label Value only writes on markups of `kind` (LB26): a dimension's value, a takeoff object's
 * first quantity; null where it is not offered (zones, plain markups).
 */
export function valueOnlyLabelText(kind: PdfMarkupKind): string | null {
  if (DIMENSION_KINDS.has(kind)) return `[${LABEL_KEYS.value}]`
  if (isTakeoffKind(kind)) return `[${LABEL_KEYS.quantity(1)}]`
  return null
}

/** Why Value only is not offered for `markups`, or null: some of them takes it and none is locked. */
export function valueOnlyLabelReason(markups: readonly PdfMarkup[]): string | null {
  const offered = markups.filter((markup) => valueOnlyLabelText(markup.kind) !== null)
  if (!offered.length) return VALUE_ONLY_MESSAGE
  if (offered.some((markup) => markup.locked)) return 'A selected markup is locked.'
  return null
}

/**
 * The label its type, condition or kind gives `markup` (what Reset to type shows): a measurement's
 * type's, a typed plain markup's type's, else the kind's default (a zone's name, nothing).
 */
export function inheritedLabelText(document: PdfDocument, markup: PdfMarkup): string {
  if (isMeasurementMarkup(markup))
    return resolveMeasurementSettings(document, { ...markup, labelText: undefined }).labelText
  if (isTypedMarkupKind(markup.kind)) {
    const type = markupTypeOf(document, markup)
    if (type) return markupTypeValue(type, markup.kind, 'labelText') as string
  }
  return defaultLabelText(markup.kind)
}

/** Whether `markup` has a label of its own over its type or default (the override dot, LB3). */
export function hasOwnMarkupLabel(document: PdfDocument, markup: PdfMarkup): boolean {
  if (isMeasurementMarkup(markup) || markup.kind === 'zone') return markup.labelText !== undefined
  if (isTypedMarkupKind(markup.kind) && markupTypeOf(document, markup))
    return !!markup.ownStyle?.includes('labelText')
  return false
}

/**
 * Writes `text` as `markup`'s own label (in place), or with null follows its type (its default)
 * again. `document` holds `markup` as it is before.
 */
export function writeMarkupLabel(
  document: PdfDocument,
  markup: PdfMarkup,
  text: string | null,
): void {
  if (isMeasurementMarkup(markup)) {
    writeMeasurementLabel(document, markup, text)
    return
  }
  if (markup.kind === 'zone') {
    if (text === null) delete markup.labelText
    else markup.labelText = text
    return
  }
  const type = isTypedMarkupKind(markup.kind) ? markupTypeOf(document, markup) : undefined
  if (!type) {
    writeMarkupField(markup, 'labelText', text ?? '')
    return
  }
  const own: PdfMarkupTypeField[] = (markup.ownStyle ?? []).filter((field) => field !== 'labelText')
  if (text !== null) {
    writeMarkupField(markup, 'labelText', text)
    if (!markupFieldIs(markup, 'labelText', markupTypeValue(type, type.kind, 'labelText')))
      own.push('labelText')
  }
  if (own.length) markup.ownStyle = own
  else delete markup.ownStyle
  if (text === null) materializeMarkupType(markup, type)
}

function labelledMarkups(candidate: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const markups = markupsById(candidate, ids)
  if (!markups.every((markup) => takesLabel(markup.kind))) refuse(LABEL_KINDS_ONLY_MESSAGE)
  refuseLocked(markups)
  return markups
}

/** Runs `edit` on each markup of `markups`; `modifiedAt` changes only where the markup did. */
function editLabels(
  markups: readonly PdfMarkup[],
  options: MarkupCommandOptions | undefined,
  edit: (markup: PdfMarkup) => void,
): void {
  const now = markupCommandTime(options)
  for (const markup of markups) {
    const before = JSON.stringify(markup)
    edit(markup)
    if (JSON.stringify(markup) !== before) markup.modifiedAt = now
  }
}

/** Sets the label of the markups `ids` (LB1, LB14); null follows their type again (Reset to type). */
export const setMarkupsLabelMutation =
  (
    ids: readonly string[],
    text: string | null,
    options?: MarkupCommandOptions,
  ): HistoryMutation<PdfDocument> =>
  (candidate) =>
    editLabels(labelledMarkups(candidate, ids), options, (markup) =>
      writeMarkupLabel(candidate, markup, text),
    )

/** Reset to type of the label alone (LB3). */
export const resetMarkupsLabelMutation = (
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> => setMarkupsLabelMutation(ids, null, options)

/**
 * Value only (LB26): the label of every selected dimension becomes its value and of every takeoff
 * object its first quantity; a type or condition whose label is already that is followed again
 * rather than copied. Other selected markups are left as they are; refused when none takes it.
 */
export const valueOnlyLabelMutation =
  (ids: readonly string[], options?: MarkupCommandOptions): HistoryMutation<PdfDocument> =>
  (candidate) => {
    const markups = markupsById(candidate, ids).filter(
      (markup) => valueOnlyLabelText(markup.kind) !== null,
    )
    if (!markups.length) refuse(VALUE_ONLY_MESSAGE)
    refuseLocked(markups)
    editLabels(markups, options, (markup) => {
      const text = valueOnlyLabelText(markup.kind)!
      writeMarkupLabel(
        candidate,
        markup,
        inheritedLabelText(candidate, markup) === text ? null : text,
      )
    })
  }

export const LABEL_FONT_KINDS_ONLY_MESSAGE =
  'Only lines, arrows, polylines, closed shapes and zones have a label font.'

/**
 * Sets the label font of the markups `ids`: the parts of `patch` over each one's font in force
 * (`color: null` follows the line again); null follows their type again (Reset to type), or the
 * default font on an untyped markup. A typed markup's changed font becomes its own value through
 * the funnel (MT3). The labelled plain kinds only.
 */
export const setMarkupsLabelFontMutation =
  (
    ids: readonly string[],
    patch: PdfLabelFontPatch | null,
    options?: MarkupCommandOptions,
  ): HistoryMutation<PdfDocument> =>
  (candidate) => {
    const markups = markupsById(candidate, ids)
    if (!markups.every((markup) => takesLabelFont(markup.kind)))
      refuse(LABEL_FONT_KINDS_ONLY_MESSAGE)
    refuseLocked(markups)
    editLabels(markups, options, (markup) => {
      const type = markupTypeOf(candidate, markup)
      if (patch) {
        writeMarkupField(
          markup,
          'labelFont',
          applyLabelFontPatch(markup.labelFont, patch, markup.kind),
        )
        return
      }
      if (!type) {
        delete markup.labelFont
        return
      }
      const own = (markup.ownStyle ?? []).filter((field) => field !== 'labelFont')
      if (own.length) markup.ownStyle = own
      else delete markup.ownStyle
      materializeMarkupType(markup, type)
    })
  }
