/**
 * Where the Markups List's field values come from: a field cell's source mark and the chain it
 * opens, and the text of a field's optional Source column ("Zone Podium", "By hand", "Formula",
 * "Default"), for sorting and the CSV. All read from the resolver (`fieldSplit`, `fieldValueChain`,
 * `mixedSourceMark`), when a cell asks.
 */
import type { FieldChainViewProps } from '../../ui/field-value-chain'
import type { PdfFieldTarget } from '../commands/fields'
import { fieldChainBody } from '../inspector/field-rows'
import type { PdfDocument } from '../model/document'
import type {
  PdfFieldChain,
  PdfFieldChainEntry,
  PdfFieldPart,
  PdfFieldResolved,
  PdfFieldSourceMark,
} from '../model/field'
import type { FieldShownUnit } from '../takeoff/field-units'
import {
  fieldMarkupShownUnit,
  fieldSplit,
  fieldValue,
  fieldValueChain,
  fieldValueText,
  mixedSourceMark,
} from '../takeoff/field-values'
import { isTakeoffMarkup } from '../takeoff/zone-split'
import { zoneFieldsLabel } from '../takeoff/zones'
import { isZoneMarkup } from '../model/zone'
import type { MarkupsListEntry } from './entries'

/** A field cell's source: what `FieldSourceMark` is given, the chain built when it opens. */
export interface MarkupsListFieldSource {
  /** The source; null: a plain default, or see `count`. */
  mark: PdfFieldSourceMark | null
  /** The parts have this many sources ("3 sources", F29). */
  count?: number
  /** The mark's name and tooltip ("Height: Zone Podium"). */
  label: string
  /** The value's chain; `actions` are what the list can do from it. */
  chain(actions: MarkupsListChainActions): FieldChainViewProps
}

/** What a chain's Reset and links do; absent: not offered (another document of a set). */
export interface MarkupsListChainActions {
  onReset?: (target: PdfFieldTarget, fieldId: string) => void
  onOpenZone?: (zoneId: string) => void
  onEditCondition?: (typeId: string) => void
}

const zoneLabel = (document: PdfDocument, zoneId: string): string | null => {
  const zone = document.records.markups.find((markup) => markup.id === zoneId)
  return zone && isZoneMarkup(zone) ? zoneFieldsLabel(document, zone) : null
}

/** A resolved value's source as the Source column writes it; '' for no value of its own. */
export function fieldSourceText(document: PdfDocument, resolved: PdfFieldResolved): string {
  if (resolved.notUsed) return ''
  switch (resolved.origin) {
    case 'drawing':
      return 'Drawing'
    case 'item':
      return 'On item'
    case 'hand':
      return 'By hand'
    case 'zone': {
      const label = resolved.zoneId ? zoneLabel(document, resolved.zoneId) : null
      return label ? `Zone ${label}` : 'Zone'
    }
    case 'view':
      return 'View'
    case 'condition':
    case 'family':
    case 'default':
      // F28: these look the same at a glance; the chain tells them apart.
      return resolved.formula !== undefined ? 'Formula' : 'Default'
    default:
      return ''
  }
}

/** What a row's markup takes of `fieldId`: each part of it, of each count item piece. */
function entryResolveds(entry: MarkupsListEntry, fieldId: string): PdfFieldResolved[] {
  return (entry.pieces ?? [entry]).flatMap(({ document, markup }) =>
    !isTakeoffMarkup(markup)
      ? []
      : fieldSplit(document, markup, [fieldId]).flatMap((part) => {
          const resolved = part.values[fieldId]
          return resolved && !resolved.notUsed ? [resolved] : []
        }),
  )
}

/** The Source column's text of a row: each source its parts take, once, in part order. */
export function entrySourceText(entry: MarkupsListEntry, fieldId: string): string {
  const texts = entryResolveds(entry, fieldId).map((resolved) =>
    fieldSourceText(entry.document, resolved),
  )
  return [...new Set(texts.filter(Boolean))].join(', ')
}

/** The Source column's text of a part or a count's point. */
export function fieldPartSourceText(
  entry: MarkupsListEntry,
  fieldId: string,
  part: PdfFieldPart,
): string {
  if (!isTakeoffMarkup(entry.markup)) return ''
  return fieldSourceText(entry.document, fieldValue(entry.document, entry.markup, fieldId, part))
}

/** What Reset takes away of the level in force; null when that is not held on this markup. */
function resetTarget(
  used: PdfFieldChainEntry | undefined,
  markupId: string,
  part: PdfFieldPart | undefined,
): PdfFieldTarget | null {
  if (used?.origin === 'hand') return { kind: 'markups', ids: [markupId] }
  if (used?.origin === 'item' && part?.pointIndex !== undefined)
    return { kind: 'items', markupId, pointIndexes: [part.pointIndex] }
  return null
}

/** `chain` as the chain card draws it (F27): the Inspector's levels, with the list's Reset and links. */
export function chainViewProps(
  document: PdfDocument,
  markupId: string,
  chain: PdfFieldChain,
  part: PdfFieldPart | undefined,
  actions: MarkupsListChainActions,
  typeId?: string,
  shown?: FieldShownUnit | null,
): FieldChainViewProps {
  const text = (value: PdfFieldResolved['value']) =>
    fieldValueText(document, chain.fieldId, value, shown)
  const used = chain.levels.find((level) => level.used)
  const reset = actions.onReset
  const target = reset ? resetTarget(used, markupId, part) : null
  const { parts } = chain
  return {
    title: chain.name,
    value: parts
      ? [...new Set(parts.map((item) => text(item.resolved.value)))].join(', ')
      : (chain.resolved.error ?? text(chain.resolved.value)),
    ...fieldChainBody(
      document,
      chain,
      part?.pointIndex === undefined ? 'object' : 'item',
      typeId,
      {
        ...(actions.onOpenZone ? { openZone: actions.onOpenZone } : {}),
        ...(actions.onEditCondition ? { editCondition: actions.onEditCondition } : {}),
      },
      shown ?? undefined,
    ),
    ...(reset && target ? { onReset: () => reset(target, chain.fieldId) } : {}),
  }
}

/**
 * A field cell's source (F26, F29): of the whole row, or with `part` of a part or a point. Null when
 * the row's markup takes no value of the field.
 */
export function entryFieldSource(
  entry: MarkupsListEntry,
  fieldId: string,
  part?: PdfFieldPart,
): MarkupsListFieldSource | null {
  const { document, markup } = entry
  if (!isTakeoffMarkup(markup)) return null
  const field = document.records.fields?.find((item) => item.id === fieldId)
  if (!field) return null
  const resolveds = part
    ? [fieldValue(document, markup, fieldId, part)]
    : entryResolveds(entry, fieldId)
  if (!resolveds.length || resolveds.every((resolved) => resolved.notUsed)) return null
  const shown = mixedSourceMark(resolveds, field)
  const texts = [...new Set(resolveds.map((resolved) => fieldSourceText(document, resolved)))]
  const counted = typeof shown === 'object' && shown !== null ? shown.count : undefined
  return {
    mark: typeof shown === 'object' ? null : shown,
    ...(counted !== undefined ? { count: counted } : {}),
    label:
      counted !== undefined
        ? `${field.name}: ${counted} sources`
        : field.readOnly
          ? `${field.name}: read-only`
          : `${field.name}: ${texts.filter(Boolean).join(', ') || 'Default'}`,
    chain: (actions) => {
      const chain = fieldValueChain(document, markup, fieldId, part)
      return chainViewProps(
        document,
        markup.id,
        chain,
        part,
        actions,
        typeof markup.typeId === 'string' ? markup.typeId : undefined,
        fieldMarkupShownUnit(document, markup, fieldId, chain.resolved.formula),
      )
    },
  }
}
