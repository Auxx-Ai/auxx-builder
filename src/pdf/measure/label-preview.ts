/**
 * What the Label field shows for selected markups of any labelled kind: the label in force (Mixed
 * where they differ), whether they write their own over the type, the badges the picker offers with
 * each one's sample value from the selection, and the live result of a text. Pure over the
 * document: the field, the T popover and the Markups List read the same answers.
 */
import { hasOwnMarkupLabel, valueOnlyLabelText } from '../commands/label'
import type { PdfDocument } from '../model/document'
import { takesLabel } from '../model/label-text'
import type { PdfMarkup, PdfMarkupKind } from '../model/markup'
import { isTypedMarkupKind } from '../model/markup-type'
import { isTakeoffKind } from '../model/takeoff'
import { dimensionStaleMessage } from './dimension-text'
import {
  labelBadgeCatalogue,
  type PdfLabelBadge,
  type PdfResolvedLabel,
  resolvePlainMarkupLabel,
  resolveZoneLabel,
  zoneLabelTextOf,
} from './label'
import { isMeasurementMarkup, measureValue } from './scale'
import { markupTypeOf } from '../commands/markup-types'

/** The label text in force on `markup`: its own, else its type's, else its kind's default. */
export function markupLabelText(document: PdfDocument, markup: PdfMarkup): string {
  if (isMeasurementMarkup(markup)) return measureValue(document, markup).settings.labelText
  if (markup.kind === 'zone') return zoneLabelTextOf(markup)
  return markup.labelText ?? ''
}

/** `markup`'s label as it would read with `text` (the field's live result). */
export function resolveMarkupLabel(
  document: PdfDocument,
  markup: PdfMarkup,
  text: string,
): PdfResolvedLabel {
  if (isMeasurementMarkup(markup)) {
    const { lines, valueLine, above } = measureValue(document, { ...markup, labelText: text }).text
    return { lines, valueLine, above }
  }
  if (markup.kind === 'zone') return resolveZoneLabel(document, { ...markup, labelText: text })
  return resolvePlainMarkupLabel(document, { ...markup, labelText: text })
}

/** One badge of the picker with its sample value from the selection. */
export interface PdfLabelFieldBadge extends PdfLabelBadge {
  /** Resolved when first read (`labelFieldState`): a document's fields make many badges. */
  readonly sample: string
}

/** `badge` with its sample on `markup`, resolved when the picker or a badge's tooltip reads it. */
function sampledBadge(
  document: PdfDocument,
  markup: PdfMarkup,
  badge: PdfLabelBadge,
): PdfLabelFieldBadge {
  let sample: string | undefined
  return {
    ...badge,
    get sample() {
      sample ??= resolveMarkupLabel(document, markup, `[${badge.key}]`).lines.join(' ')
      return sample
    },
  }
}

/** The Label field's view of selected markups (`labelFieldState`). */
export interface PdfLabelFieldState {
  ids: string[]
  /** The label in force; Mixed where they differ. */
  text: { value: string | undefined; mixed: boolean }
  /**
   * Who of them writes an own label over its source (the override dot, LB3); null when none has a
   * source to follow (untyped plain markups).
   */
  own: { state: 'none' | 'some' | 'all'; from: 'type' | 'condition' | 'default' } | null
  /** The badges every one of them offers (LB12), in the catalogue's order. */
  badges: PdfLabelFieldBadge[]
  /** Value only (LB26) is offered: some of them is a dimension or a takeoff object. */
  valueOnly: boolean
  /** The stale guard's message of a dimension among them (LB4), or null. */
  stale: string | null
  /** Some of them is locked: the field is read only. */
  locked: boolean
}

const catalogueOf = (document: PdfDocument, markup: PdfMarkup): PdfLabelBadge[] =>
  labelBadgeCatalogue(document, markup.kind, {
    ...(isMeasurementMarkup(markup) ? { type: measureValue(document, markup).settings.type } : {}),
    ...(markup.kind === 'zone' ? { zoneFieldIds: Object.keys(markup.zoneFields ?? {}) } : {}),
    ...(markup.kind === 'measure-area' && markup.geometry.varyingFieldIds
      ? { varyingFieldIds: markup.geometry.varyingFieldIds }
      : {}),
  })

/**
 * The badges a drawing tool's Label offers for `kind`: no markup exists to sample, so none has a
 * value; a value reads on the drawn markup.
 */
export const toolLabelBadges = (document: PdfDocument, kind: PdfMarkupKind): PdfLabelFieldBadge[] =>
  labelBadgeCatalogue(document, kind).map((badge) => ({ ...badge, sample: '' }))

/** The Label field's state over `markups`; null unless every one of them takes a label. */
export function labelFieldState(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
): PdfLabelFieldState | null {
  const [first] = markups
  if (!first || !markups.every((markup) => takesLabel(markup.kind))) return null
  const texts = new Set(markups.map((markup) => markupLabelText(document, markup)))
  const sourced = markups.filter(
    (markup) =>
      isMeasurementMarkup(markup) ||
      markup.kind === 'zone' ||
      (isTypedMarkupKind(markup.kind) && !!markupTypeOf(document, markup)),
  )
  const ownCount = sourced.filter((markup) => hasOwnMarkupLabel(document, markup)).length
  const from = sourced.every((markup) => isTakeoffKind(markup.kind))
    ? 'condition'
    : sourced.every((markup) => markup.kind === 'zone')
      ? 'default'
      : 'type'
  // The badges all of them offer, sampled on the first.
  let badges = catalogueOf(document, first)
  for (const markup of markups.slice(1)) {
    const keys = new Set(catalogueOf(document, markup).map((badge) => badge.key))
    badges = badges.filter((badge) => keys.has(badge.key))
  }
  const stale =
    markups
      .filter(isMeasurementMarkup)
      .map((markup) => measureValue(document, markup).dimensionText?.stale ?? null)
      .find((message) => message !== null) ?? null
  return {
    ids: markups.map((markup) => markup.id),
    text:
      texts.size === 1 ? { value: [...texts][0], mixed: false } : { value: undefined, mixed: true },
    own: sourced.length
      ? {
          state: ownCount === 0 ? 'none' : ownCount === sourced.length ? 'all' : 'some',
          from,
        }
      : null,
    badges: badges.map((badge) => sampledBadge(document, first, badge)),
    valueOnly: markups.some((markup) => valueOnlyLabelText(markup.kind) !== null),
    stale: stale === null ? null : dimensionStaleMessage(stale),
    locked: markups.some((markup) => markup.locked),
  }
}

/** The live result of `text` on the first of `markups`, its lines joined by `separator`. */
export function labelFieldResult(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  text: string,
  separator = ' · ',
): string {
  const [first] = markups
  return first ? resolveMarkupLabel(document, first, text).lines.join(separator) : ''
}
