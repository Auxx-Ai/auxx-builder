/**
 * Match properties (`MP`): pick up a markup's style (`matchSampleOfMarkup`) and paint it onto other
 * markups (`matchPropertiesMutation`), by groups shared across kinds (`PDF_MATCH_GROUPS`), each
 * value written only onto a target that has it.
 *
 * Which values a markup has is read from the selection bar's field descriptions of that markup
 * (`pdfMarkupBarFields`): a markup has a line color, width, pattern, fill, opacity or line ends
 * where the bar shows the field, so a field the bar gains is matched by the same rule. Text boxes
 * and callouts take the format painter's text sample (`paintedMarkup`, the character and paragraph
 * format and the box's fit, alignment and padding); a measurement's label font is its text size and
 * color.
 *
 * Measurements take every value as their own value over their type, as the selection bar writes
 * them (`setMeasurementOverridesMutation`; Reset to type is the way back), and only a value that
 * differs from the one in force (a value already equal stays the type's). With Match type a
 * measurement of the source's kind also takes the source's type first. The kinds' remembered
 * styles (`markup-defaults.ts`) are never written (Q10). Locked targets are left and counted.
 *
 * Field answers go with the Fields group, Rows fields among them (OP31): the source's
 * `PdfCopiedFields`, written once over all the targets of a paint by `pasteCopiedFieldsMutation`,
 * so a skip is reported and the rows read as one table.
 *
 * Links have every style value whatever their look shows, so one link's style matches onto
 * another's; a link's look (Appearance and Hover) goes with the Line and Fill groups onto links
 * only.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { switchEntry } from '../../shell/command-line/entry-kinds'
import type { StatusFieldTranslator } from '../../shell/command-line/status-bar-entries'
import type { StatusRow } from '../../shell/ui/tool-status-bar'
import {
  copiedFieldsOf,
  type PdfCopiedFields,
  pasteCopiedFieldsMutation,
} from '../commands/copy-fields'
import {
  PDF_MATCH_GROUP_LABELS,
  PDF_MATCH_GROUP_TOOLTIPS,
  PDF_MATCH_GROUPS,
  type PdfMatchGroup,
  type PdfMatchOptions,
  type PdfMatchOutcome,
  type PdfMatchSample,
  type PdfMatchMeasurementValues,
} from '../commands/match-properties'
import {
  type MarkupCommandOptions,
  markupCommandTime,
  type PdfMarkupPatch,
  type PdfMarkupStylePatch,
  updateMarkupsMutation,
} from '../commands/markups'
import { isDimensionMeasurementKind, typeQuantityFields } from '../measure/chain'
import {
  isMeasurementMarkup,
  measurementFields,
  type PdfMeasurementValuesPatch,
  resolveMeasurementChain,
  setMeasurementOverridesMutation,
  setMeasurementsTypeMutation,
} from '../commands/measurement-types'
import {
  formatSampleOfMarkup,
  isRichTextMarkup,
  isTextFrameMarkup,
  type PdfTextFormatSample,
  paintedMarkup,
} from '../commands/text-format'
import { setZoneColorMutation, setZoneTintMutation } from '../commands/zones'
import { ZONE_COLOR_FIELD } from '../inspector/zone-fields'
import type { PdfDocument } from '../model/document'
import {
  leaderEndOf,
  lineEndSizesOf,
  type PdfMarkup,
  type PdfMeasurementMarkup,
} from '../model/markup'
import type { PdfMeasurementQuantities } from '../model/measurement-type'
import { zoneOwnColor } from '../model/zone'
import { zoneDrawColor } from '../takeoff/zones'
import { sameFillPattern } from '../model/fill-pattern-edit'
import { notePopupColorOf } from '../model/note'
import { hasNote } from '../commands/note-edits'
import type { PdfAppStatusField } from '../tools/common'
import { LINE_END_FIELD, LINE_START_FIELD, pdfMarkupBarFields } from './resolve'

/** The style values a markup has, as its selection bar shows them. */
interface MatchPresence {
  stroke: boolean
  /** The line color may be None (kinds with an area). */
  strokeMayBeNone: boolean
  width: boolean
  pattern: boolean
  fill: boolean
  /** The closed shapes' fill pattern, in the Fill group. */
  fillPattern: boolean
  zoneColor: boolean
  opacity: boolean
  lineEnds: boolean
  /** A text box or callout with leaders: their End (L5). */
  leaderEnd: boolean
}

/** A link has every style value, whatever its look shows (its bar shows only the look's). */
const LINK_PRESENCE: Readonly<MatchPresence> = {
  stroke: true,
  strokeMayBeNone: true,
  width: true,
  pattern: true,
  fill: true,
  fillPattern: false,
  zoneColor: false,
  opacity: true,
  lineEnds: false,
  leaderEnd: false,
}

function presenceOf(document: PdfDocument, markup: PdfMarkup): MatchPresence {
  if (markup.kind === 'link') return { ...LINK_PRESENCE }
  const has: MatchPresence = {
    stroke: false,
    strokeMayBeNone: false,
    width: false,
    pattern: false,
    fill: false,
    fillPattern: false,
    zoneColor: false,
    opacity: false,
    lineEnds: false,
    leaderEnd: false,
  }
  for (const field of pdfMarkupBarFields(document, markup)) {
    if (field.kind === 'line-style') {
      has.stroke = !!field.color
      has.strokeMayBeNone = field.allowNone
      has.width = !!field.widthPt
      has.pattern = !!field.pattern
      continue
    }
    if (!('field' in field)) continue
    if (field.field === 'style.fillColor') has.fill = true
    else if (field.field === 'style.fillPattern') has.fillPattern = true
    else if (field.field === ZONE_COLOR_FIELD) has.zoneColor = true
    else if (field.field === 'style.opacityPct') has.opacity = true
    else if (field.field === LINE_START_FIELD) has.lineEnds = true
    else if (field.field === LINE_END_FIELD && isTextFrameMarkup(markup)) has.leaderEnd = true
  }
  return has
}

const lineEndsOf = (markup: PdfMarkup) =>
  markup.kind === 'line' || markup.kind === 'arrow' ? markup.geometry.lineEnds : null

/** A line's or arrow's end sizes (null: Auto), beside `lineEndsOf`. */
const lineEndSizesOfMarkup = (markup: PdfMarkup) =>
  markup.kind === 'line' || markup.kind === 'arrow' ? lineEndSizesOf(markup.geometry) : null

/** The display values of a measurement in force (the Measurement group). */
function measurementValues(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
): PdfMatchMeasurementValues {
  const chain = resolveMeasurementChain(document, markup)
  const fields = new Set<string>(measurementFields(markup.kind))
  const values: PdfMatchMeasurementValues = {}
  // The label in force, matched onto measurements of the same kind only.
  values.label = chain.labelText
  if (fields.has('countSymbol')) values.countSymbol = chain.countSymbol
  if (fields.has('countSizeMm')) values.countSizeMm = chain.countSizeMm
  const quantities: Record<string, unknown> = {}
  for (const key of typeQuantityFields(chain.type))
    if (chain.quantities[key] !== undefined) quantities[key] = chain.quantities[key]
  if (Object.keys(quantities).length)
    values.quantities = quantities as PdfMatchMeasurementValues['quantities']
  return values
}

/**
 * What `markup` gives Match properties: each value it has, as in force. `projectId`: its PDF's project,
 * which a document does not know (`copiedFieldsOf`).
 */
export function matchSampleOfMarkup(
  document: PdfDocument,
  markup: PdfMarkup,
  projectId: string | null = null,
): PdfMatchSample {
  const has = presenceOf(document, markup)
  const sample: PdfMatchSample = {
    source: { id: markup.id, kind: markup.kind },
    layer: { layerId: markup.layerId, statusId: markup.statusId },
  }
  const line: NonNullable<PdfMatchSample['line']> = {}
  if (has.stroke) line.strokeColor = markup.style.strokeColor
  if (has.width) line.lineWidthMm = markup.style.lineWidthMm
  if (has.pattern) line.linePattern = markup.style.linePattern
  if (Object.keys(line).length) sample.line = line
  if (has.fill)
    sample.fill = {
      fillColor: markup.style.fillColor,
      ...(has.fillPattern ? { fillPattern: markup.style.fillPattern ?? null } : {}),
    }
  else if (has.zoneColor && markup.kind === 'zone')
    sample.fill = { fillColor: zoneDrawColor(document, markup) }
  // Each group takes its color's opacity.
  if (has.opacity) sample.opacity = markup.style.opacity
  if (has.opacity && has.fill) sample.fillOpacity = markup.style.fillOpacity
  // A zone's tint goes with its color, onto zones.
  if (markup.kind === 'zone') sample.zoneTint = markup.style.fillOpacity
  const ends = has.lineEnds ? lineEndsOf(markup) : null
  const sizes = ends && lineEndSizesOfMarkup(markup)
  if (ends)
    sample.lineEnds = {
      start: ends[0],
      end: ends[1],
      // Each end's size goes with it (ES10).
      ...(sizes ? { startSizeMm: sizes[0], endSizeMm: sizes[1] } : {}),
    }
  if (has.leaderEnd && isTextFrameMarkup(markup)) {
    sample.leaderEnd = leaderEndOf(markup.geometry)
    sample.leaderEndSizeMm = markup.geometry.leaderEndSizeMm ?? null
  }
  if (markup.kind === 'link')
    sample.link = { appearance: markup.geometry.appearance, hover: markup.geometry.hover }
  if (isRichTextMarkup(markup)) {
    const text = formatSampleOfMarkup(markup)
    if (text) sample.text = text
  }
  // A note's icon and popup color; a text markup's note's popup color.
  if (hasNote(markup))
    sample.note = {
      ...(markup.kind === 'note' && markup.style.noteIcon
        ? { noteIcon: markup.style.noteIcon }
        : {}),
      popupColor: notePopupColorOf(markup.style),
    }
  const fields = copiedFieldsOf(document, { kind: 'markups', ids: [markup.id] }, projectId)
  if (fields) sample.fields = fields
  if (isMeasurementMarkup(markup)) {
    const chain = resolveMeasurementChain(document, markup)
    if (isDimensionMeasurementKind(markup.kind)) {
      sample.endMarks = chain.lineEnds
      sample.endMarkSizeMm = chain.endMarkSizeMm
    }
    sample.text = {
      character: {
        sizePt: chain.textSizePt,
        color: chain.textColor,
        bold: chain.textBold,
        italic: chain.textItalic,
      },
      paragraph: {},
    }
    sample.measurement = {
      kind: markup.kind,
      typeId: markup.typeId,
      values: measurementValues(document, markup),
    }
  }
  return sample
}

/** A format picked up in a text editor: the Text group alone. */
export const matchSampleOfText = (text: PdfTextFormatSample): PdfMatchSample => ({ text })

const findMarkup = (document: PdfDocument, id: string): PdfMarkup | undefined =>
  document.records.markups.find((markup) => markup.id === id)

/** The Line and Fill groups' style values for `target`, only those that change it. */
function stylePatchFor(
  document: PdfDocument,
  target: PdfMarkup,
  sample: PdfMatchSample,
  options: PdfMatchOptions,
): {
  style: PdfMarkupStylePatch
  /** The zone's own color after it (`null`: none, its value's swatch); undefined: as it is. */
  zoneColor: string | null | undefined
  zoneTint: number | null
} {
  const { groups } = options
  const has = presenceOf(document, target)
  const style: PdfMarkupStylePatch = {}
  let zone: string | null | undefined
  let tint: number | null = null
  if (groups.line && sample.line) {
    const { strokeColor, lineWidthMm, linePattern } = sample.line
    if (has.stroke && strokeColor !== undefined && (strokeColor !== null || has.strokeMayBeNone))
      style.strokeColor = strokeColor
    if (has.width && lineWidthMm !== undefined) style.lineWidthMm = lineWidthMm
    if (has.pattern && linePattern !== undefined) style.linePattern = linePattern
  }
  if (groups.fill && sample.fill) {
    if (has.fill) style.fillColor = sample.fill.fillColor
    const { fillPattern } = sample.fill
    if (
      has.fillPattern &&
      fillPattern !== undefined &&
      !sameFillPattern(target.style.fillPattern, fillPattern)
    )
      style.fillPattern = fillPattern && structuredClone(fillPattern)
    else if (has.zoneColor && target.kind === 'zone' && sample.fill.fillColor)
      zone = sample.fill.fillColor
    if (
      target.kind === 'zone' &&
      sample.zoneTint !== undefined &&
      sample.zoneTint !== target.style.fillOpacity
    )
      tint = sample.zoneTint
  }
  // A picture has one opacity and no Line row to go with: it comes with either group.
  const whole = !has.stroke && !has.fill
  if ((groups.line || (groups.fill && whole)) && has.opacity && sample.opacity !== undefined)
    style.opacity = sample.opacity
  if (groups.fill && has.opacity && has.fill && sample.fillOpacity !== undefined)
    style.fillOpacity = sample.fillOpacity
  if (sample.note && hasNote(target)) {
    const { noteIcon, popupColor } = sample.note
    if (groups.line && noteIcon && target.kind === 'note') style.noteIcon = noteIcon
    if (groups.fill && popupColor && popupColor !== notePopupColorOf(target.style))
      style.popupColor = popupColor
  }
  for (const key of Object.keys(style) as (keyof typeof style)[])
    if (
      key !== 'fillPattern' &&
      Object.is(style[key], target.style[key as keyof PdfMarkup['style']])
    )
      delete style[key]
  // The color drawn is matched (D3): the target's value's swatch is none of its own.
  if (zone && target.kind === 'zone') {
    const next = zone.toLowerCase()
    const swatch = zoneDrawColor(document, {
      ...target,
      style: { ...target.style, strokeColor: null },
    }).toLowerCase()
    zone = next === swatch ? null : next
    if (zone === zoneOwnColor(target)) zone = undefined
  }
  return { style, zoneColor: zone, zoneTint: tint }
}

/** The Layer and status group's patch for `target`; layers and statuses unknown here are left. */
function layerPatchFor(
  document: PdfDocument,
  target: PdfMarkup,
  sample: PdfMatchSample,
  options: PdfMatchOptions,
): PdfMarkupPatch {
  if (!options.groups['layer-status'] || !sample.layer) return {}
  const patch: PdfMarkupPatch = {}
  const { layerId, statusId } = sample.layer
  if (layerId !== target.layerId && document.layers.some((layer) => layer.id === layerId))
    patch.layerId = layerId
  if (
    statusId !== target.statusId &&
    document.markupStatuses.some((status) => status.id === statusId)
  )
    patch.statusId = statusId
  return patch
}

/** Paints `sample` onto one plain (not a measurement) markup. */
function paintPlain(
  candidate: PdfDocument,
  base: PdfDocument,
  target: PdfMarkup,
  sample: PdfMatchSample,
  options: PdfMatchOptions,
  command: MarkupCommandOptions | undefined,
): void {
  const { groups } = options
  // Text first: the painter's sample, its box's fit, alignment and padding (its line and fill are
  // the Line and Fill groups').
  if (groups.text && sample.text && isRichTextMarkup(target)) {
    const { box, ...format } = sample.text
    const next = paintedMarkup(target, format)
    if (box && isTextFrameMarkup(next)) {
      next.geometry.fit = box.fit
      next.geometry.verticalAlign = box.verticalAlign
      next.geometry.paddingMm = box.paddingMm
    }
    if (JSON.stringify(next) !== JSON.stringify(target)) {
      next.modifiedAt = markupCommandTime(command)
      const index = candidate.records.markups.findIndex((item) => item.id === target.id)
      candidate.records.markups[index] = next
    }
  }
  const current = findMarkup(candidate, target.id) ?? target
  const { style, zoneColor: zone, zoneTint } = stylePatchFor(candidate, current, sample, options)
  const patch: PdfMarkupPatch = { ...layerPatchFor(candidate, current, sample, options) }
  if (Object.keys(style).length) patch.style = style
  const ends = lineEndsOf(current)
  if (groups['line-ends'] && sample.lineEnds && ends && presenceOf(candidate, current).lineEnds) {
    const geometry: NonNullable<PdfMarkupPatch['geometry']> = {}
    if (ends[0] !== sample.lineEnds.start) geometry.lineStart = sample.lineEnds.start
    if (ends[1] !== sample.lineEnds.end) geometry.lineEnd = sample.lineEnds.end
    const [startSize, endSize] = lineEndSizesOfMarkup(current) ?? [null, null]
    const { startSizeMm, endSizeMm } = sample.lineEnds
    if (startSizeMm !== undefined && startSizeMm !== startSize) geometry.startSizeMm = startSizeMm
    if (endSizeMm !== undefined && endSizeMm !== endSize) geometry.endSizeMm = endSizeMm
    if (Object.keys(geometry).length) patch.geometry = geometry
  }
  // A text box's or callout's leader end, onto one that has leaders (its End field shows).
  if (
    groups['line-ends'] &&
    sample.leaderEnd &&
    isTextFrameMarkup(current) &&
    presenceOf(candidate, current).leaderEnd
  ) {
    const geometry: NonNullable<PdfMarkupPatch['geometry']> = {}
    if (leaderEndOf(current.geometry) !== sample.leaderEnd) geometry.lineEnd = sample.leaderEnd
    // Its size with it (ES10).
    if (
      sample.leaderEndSizeMm !== undefined &&
      sample.leaderEndSizeMm !== (current.geometry.leaderEndSizeMm ?? null)
    )
      geometry.endSizeMm = sample.leaderEndSizeMm
    if (Object.keys(geometry).length) patch.geometry = geometry
  }
  // A link's look onto a link (LK11), with the Line and Fill groups.
  if ((groups.line || groups.fill) && sample.link && current.kind === 'link') {
    const geometry: NonNullable<PdfMarkupPatch['geometry']> = {}
    if (current.geometry.appearance !== sample.link.appearance)
      geometry.linkAppearance = sample.link.appearance
    if (current.geometry.hover !== sample.link.hover) geometry.linkHover = sample.link.hover
    if (Object.keys(geometry).length) patch.geometry = geometry
  }
  if (Object.keys(patch).length) updateMarkupsMutation([target.id], patch, command)(candidate, base)
  if (zone !== undefined) setZoneColorMutation([target.id], zone, command)(candidate, base)
  if (zoneTint !== null) setZoneTintMutation([target.id], zoneTint, command)(candidate, base)
}

/** Paints `sample` onto one measurement: own values over its type, its type with Match type. */
function paintMeasurement(
  candidate: PdfDocument,
  base: PdfDocument,
  target: PdfMeasurementMarkup,
  sample: PdfMatchSample,
  options: PdfMatchOptions,
  command: MarkupCommandOptions | undefined,
): void {
  const { groups } = options
  const source = sample.measurement
  if (
    options.matchType &&
    source &&
    source.kind === target.kind &&
    source.typeId !== target.typeId &&
    candidate.records.measurementTypes.some(
      (type) => type.id === source.typeId && type.kind === target.kind,
    )
  )
    setMeasurementsTypeMutation([target.id], source.typeId, command)(candidate, base)
  const current = findMarkup(candidate, target.id)
  if (!current || !isMeasurementMarkup(current)) return
  const chain = resolveMeasurementChain(candidate, current)
  const own: PdfMeasurementValuesPatch = {}
  const { style } = stylePatchFor(candidate, current, sample, options)
  const { font: _font, ...measurementStyle } = style
  if (Object.keys(measurementStyle).length) own.style = measurementStyle
  if (
    groups['line-ends'] &&
    sample.endMarks &&
    isDimensionMeasurementKind(current.kind) &&
    chain.lineEnds !== sample.endMarks
  )
    own.lineEnds = sample.endMarks
  // The size with the marks: a set size as the target's own; Auto clears the target's own size (it
  // then follows its type's).
  if (
    groups['line-ends'] &&
    sample.endMarkSizeMm !== undefined &&
    isDimensionMeasurementKind(current.kind) &&
    chain.endMarkSizeMm !== sample.endMarkSizeMm &&
    (sample.endMarkSizeMm !== null || current.overrides.endMarkSizeMm !== undefined)
  )
    own.endMarkSizeMm = sample.endMarkSizeMm
  if (groups.text && sample.text) {
    const { sizePt, color, bold, italic } = sample.text.character
    if (bold !== undefined && bold !== chain.textBold) own.textBold = bold
    if (italic !== undefined && italic !== chain.textItalic) own.textItalic = italic
    if (sizePt !== undefined && sizePt !== chain.textSizePt) own.textSizePt = sizePt
    if (color !== undefined && color.toLowerCase() !== chain.textColor)
      own.textColor = color.toLowerCase()
  }
  if (groups.measurement && source) {
    const fields = new Set<string>(measurementFields(current.kind))
    const { values } = source
    if (values.label != null && source.kind === current.kind && values.label !== chain.labelText)
      own.label = values.label
    if (
      fields.has('countSymbol') &&
      values.countSymbol != null &&
      values.countSymbol !== chain.countSymbol
    )
      own.countSymbol = values.countSymbol
    if (
      fields.has('countSizeMm') &&
      values.countSizeMm != null &&
      values.countSizeMm !== chain.countSizeMm
    )
      own.countSizeMm = values.countSizeMm
    const quantities: Record<string, unknown> = {}
    for (const key of typeQuantityFields(chain.type)) {
      const value = values.quantities?.[key]
      if (value != null && value !== chain.quantities[key as keyof PdfMeasurementQuantities])
        quantities[key] = value
    }
    if (Object.keys(quantities).length)
      own.quantities = quantities as PdfMeasurementValuesPatch['quantities']
  }
  if (Object.keys(own).length)
    setMeasurementOverridesMutation([current.id], own, command)(candidate, base)
  const after = findMarkup(candidate, current.id) ?? current
  const layer = layerPatchFor(candidate, after, sample, options)
  if (Object.keys(layer).length)
    updateMarkupsMutation([current.id], layer, command)(candidate, base)
}

/** Where a sample's fields start with nothing remembered (CA14): what a caller with no ticks paints. */
const startingTicks = (fields: PdfCopiedFields): Set<string> =>
  new Set(fields.entries.filter((entry) => !entry.multiplies).map((entry) => entry.fieldId))

/**
 * Paints `sample` onto the markups with `ids` in one step (one click or one marquee): each takes the
 * groups `options` turns on, where it has the value. The source itself, unknown ids and locked
 * markups are left. The Fields group writes `tickedFields` (`PdfCopiedField.fieldId`), by default the
 * fields that start ticked. `onDone` reports how many changed, how many were locked, and the Fields
 * group's plan.
 */
export function matchPropertiesMutation(
  ids: readonly string[],
  sample: PdfMatchSample,
  options: PdfMatchOptions,
  command?: MarkupCommandOptions & {
    tickedFields?: ReadonlySet<string>
    onDone?: (outcome: PdfMatchOutcome) => void
  },
): HistoryMutation<PdfDocument> {
  const { tickedFields, onDone, ...markupCommand } = command ?? {}
  return (candidate, base) => {
    const outcome: PdfMatchOutcome = { changed: 0, locked: 0 }
    const before = new Map<string, string>()
    for (const id of new Set(ids)) {
      if (id === sample.source?.id) continue
      const target = findMarkup(candidate, id)
      if (!target) continue
      if (target.locked) {
        outcome.locked += 1
        continue
      }
      before.set(id, JSON.stringify(target))
      if (isMeasurementMarkup(target))
        paintMeasurement(candidate, base, target, sample, options, markupCommand)
      else paintPlain(candidate, base, target, sample, options, markupCommand)
    }
    if (options.groups.fields && sample.fields && before.size)
      pasteCopiedFieldsMutation(
        sample.fields,
        tickedFields ?? startingTicks(sample.fields),
        { kind: 'markups', ids: [...before.keys()] },
        {
          ...markupCommand,
          onPlan: (plan) => {
            outcome.fields = plan
          },
        },
      )(candidate, base)
    for (const [id, was] of before)
      if (JSON.stringify(findMarkup(candidate, id)) !== was) outcome.changed += 1
    onDone?.(outcome)
  }
}

/** The bar field of Match type (Q9). */
export const MATCH_TYPE_FIELD = 'match.type'

/** What the Fields chip reads (CA5, CA16): how many of the source's answers are ticked, while on. */
export const matchFieldsChipText = (on: boolean, ticked: number, total: number): string =>
  on && total
    ? `${PDF_MATCH_GROUP_LABELS.fields} ${ticked} of ${total}`
    : PDF_MATCH_GROUP_LABELS.fields

/**
 * The tool's options row: a switch per group, the Fields group a chip over the answers of the source
 * held (`fields`), then Match type.
 */
export const matchOptionsRow = (
  options: PdfMatchOptions,
  fields: PdfCopiedFields | null = null,
): StatusRow<PdfAppStatusField> => ({
  fields: [
    ...PDF_MATCH_GROUPS.map((group) =>
      group === 'fields'
        ? {
            kind: 'match-fields' as const,
            field: `match.${group}`,
            label: PDF_MATCH_GROUP_LABELS[group],
            tooltip: PDF_MATCH_GROUP_TOOLTIPS[group],
            on: options.groups[group],
            entries: fields?.entries ?? null,
            place: fields?.source.place ?? null,
          }
        : {
            kind: 'switch' as const,
            field: `match.${group}`,
            label: PDF_MATCH_GROUP_LABELS[group],
            tooltip: PDF_MATCH_GROUP_TOOLTIPS[group],
            on: options.groups[group],
          },
    ),
    {
      kind: 'switch' as const,
      field: MATCH_TYPE_FIELD,
      label: 'Match type',
      tooltip: 'Also give measurements of the same kind the source’s measurement type',
      on: options.matchType,
    },
  ],
})

/** The Fields chip on the command line (R6): a switch, as the other groups. */
export const translateMatchField: StatusFieldTranslator<PdfAppStatusField> = (field, emit) =>
  field.kind === 'match-fields'
    ? switchEntry({
        id: field.field,
        label: field.label,
        on: field.on,
        set: (on) => emit(field, on),
      })
    : null

/** `options` with the switch `field` of `matchOptionsRow` set to `on`. */
export function matchOptionsWith(
  options: PdfMatchOptions,
  field: string,
  on: boolean,
): PdfMatchOptions {
  if (field === MATCH_TYPE_FIELD) return { ...options, matchType: on }
  const group = field.slice('match.'.length) as PdfMatchGroup
  if (!field.startsWith('match.') || !PDF_MATCH_GROUPS.includes(group)) return options
  return { ...options, groups: { ...options.groups, [group]: on } }
}
