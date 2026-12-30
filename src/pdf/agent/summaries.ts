/**
 * What the PDF agent tools return for pages, markups, scales, measurements and conditions: plain
 * JSON in PDF points and real millimetres (`./define.ts`, `PDF_FRAME_NOTE`).
 */
import { zoneFieldsLabel } from '../takeoff/zones'
import { markupExtent } from '../commands/markups'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument, PdfPage } from '../model/document'
import {
  markupDefaultSubject,
  markupNoteText,
  markupText,
  type PdfMarkup,
  type PdfMeasurementMarkup,
} from '../model/markup'
import { conditionKindOf, isTakeoffKind } from '../model/takeoff'
import { formatScaleName } from '../measure/format'
import { pageRegions, pageScaleOf } from '../measure/regions'
import { regionHoles, type RealHole } from '../measure/quantities'
import { isMeasurementMarkup, measureValue, wholeMeasureValue } from '../measure/scale'
import { holeFieldsOf } from '../takeoff/field-list'
import { mmToPt, pointToPt, round } from './define'
import type { PageRow, SheetQuery } from '../store/types'
import {
  countItemGroupOf,
  countItemOwnHeightMm,
  countItemPieceOf,
  countItemPieces,
} from '../model/count-geometry'
import { segmentsName } from '../takeoff/count-item-texts'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import type { PdfCountItemGroup } from '../model/measurement'
import { isMeasureFieldId, type PdfFieldResolved } from '../model/field'
import { rowsTotalOfFieldId } from '../model/rows-field'
import {
  fieldOriginText,
  holeFieldValue,
  fieldSplit,
  fieldValuesOfPart,
  fieldValueText,
} from '../takeoff/field-values'
import { fieldNameOf, namedFieldValue, namedFieldValues } from './field-refs'

/** A scale (page scale or region): its ratio of real mm per paper mm and its name. */
export function scaleSummary(calibration: PdfCalibration) {
  return {
    calibrationId: calibration.id,
    ratio: round(calibration.ratio, 6),
    name: formatScaleName(calibration),
    ...(calibration.region
      ? {
          region: calibration.region.name,
          outline: calibration.region.outline.map(pointToPt),
        }
      : {}),
  }
}

/**
 * The pages `pageIds` (absent: every page, in order; unknown ids left out) as `list_pages` lists
 * them, from the sheet store's page rows and markup references; scales from `document`.
 */
export function pageSummaries(
  query: SheetQuery,
  document: PdfDocument,
  pageIds?: readonly string[],
) {
  const rows = query.pages(pageIds ? { ids: pageIds } : {})
  const byId = new Map(rows.map((row) => [row.id, row]))
  const counts = new Map<string, number>()
  for (const markup of query.recordRefs(pageIds ? { pageIds } : {}))
    counts.set(markup.pageId, (counts.get(markup.pageId) ?? 0) + 1)
  return (pageIds ?? rows.map((row) => row.id)).flatMap((id) => {
    const row = byId.get(id)
    return row ? [pageSummary(document, row, counts.get(id) ?? 0)] : []
  })
}

/** One page of the page order, with its markup count. */
function pageSummary(document: PdfDocument, page: PageRow, markupCount: number) {
  const pageScale = pageScaleOf(document, page.id)
  return {
    id: page.id,
    number: page.index + 1,
    label: page.label,
    widthPt: mmToPt(page.widthMm),
    heightPt: mmToPt(page.heightMm),
    rotation: page.rotation,
    markupCount,
    scale: pageScale ? scaleSummary(pageScale) : null,
    scaleRegions: pageRegions(document, page.id).map(scaleSummary),
  }
}

/** The page `pageId`, or null. */
export const pageOf = (document: PdfDocument, pageId: string): PdfPage | null =>
  document.pages.find((page) => page.id === pageId) ?? null

/** A markup as lists show it: kind, page, subject, status, layer, text and bounds in points. */
/**
 * One resolved field value as the tools return it: the field by id and name, the value and its
 * text, where it came from ("From zone Podium", "Condition default") and what Reset would show
 * (`below`). A formula default carries its text; a formula that cannot run its `error`.
 */
export function fieldValueSummary(document: PdfDocument, resolved: PdfFieldResolved) {
  return {
    fieldId: resolved.fieldId,
    name: fieldNameOf(document, resolved.fieldId),
    value: namedFieldValue(document, resolved.fieldId, resolved.value),
    text: fieldValueText(document, resolved.fieldId, resolved.value),
    origin: resolved.origin,
    from: fieldOriginText(document, resolved),
    ...(resolved.broughtBy
      ? {
          broughtBy: {
            field: fieldNameOf(document, resolved.broughtBy.fieldId),
            choice: resolved.broughtBy.choice,
          },
        }
      : {}),
    ...(resolved.zoneId ? { zoneId: resolved.zoneId } : {}),
    ...(resolved.formula !== undefined ? { formula: resolved.formula } : {}),
    ...(resolved.below
      ? {
          below: {
            value: namedFieldValue(document, resolved.fieldId, resolved.below.value),
            text: fieldValueText(document, resolved.fieldId, resolved.below.value),
            origin: resolved.below.origin,
          },
        }
      : {}),
    ...(resolved.error ? { error: resolved.error } : {}),
  }
}

/**
 * A takeoff object's fields (replaces the categories and inputs of `TK-1` and `TK-3`): every field
 * that reaches its family, Repeat included, with its value, origin and the value below
 * (`fieldValueSummary`); the measures are its quantities and are left out (`measures` keeps them,
 * origin `drawing`). Across zones that set different values (F6) `parts` lists each part's share
 * and the values that differ. Nothing for other markups.
 */
export function markupFieldsSummary(
  document: PdfDocument,
  markup: PdfMarkup,
  options: { measures?: boolean; parts?: boolean } = {},
): { fields?: ReturnType<typeof fieldValueSummary>[]; parts?: Record<string, unknown>[] } {
  if (!isTakeoffKind(markup.kind)) return {}
  const values = fieldValuesOfPart(document, markup)
  // OP12: a Rows field's totals show beside its rows where it holds any, though they are measures.
  const rowsTotalShown = (fieldId: string) => {
    const total = rowsTotalOfFieldId(fieldId)
    const held = total && values[total.fieldId]?.value
    return Array.isArray(held) && held.length > 0
  }
  const resolved = Object.values(values).filter(
    (value) =>
      !value.notUsed &&
      (options.measures || !isMeasureFieldId(value.fieldId) || rowsTotalShown(value.fieldId)),
  )
  if (!resolved.length) return {}
  const fields = resolved.map((value) => fieldValueSummary(document, value))
  if (options.parts === false) return { fields }
  const zoned = resolved
    .filter((value) => value.origin === 'zone' || value.below?.origin === 'zone')
    .map((value) => value.fieldId)
  const split = zoned.length ? fieldSplit(document, markup, zoned) : []
  if (split.length < 2) return { fields }
  return {
    fields,
    parts: split.map((part) => ({
      share: round(part.share, 4),
      ...(part.part.zoneIds?.length ? { zoneIds: [...part.part.zoneIds] } : {}),
      values: Object.fromEntries(
        Object.values(part.values).map((value) => [
          fieldNameOf(document, value.fieldId),
          fieldValueText(document, value.fieldId, value.value),
        ]),
      ),
    })),
  }
}

/** A zone's field values by field name (F12) and its label ("Podium · Pour 3"). */
const zoneFieldsSummary = (document: PdfDocument, markup: PdfMarkup) =>
  markup.kind === 'zone'
    ? {
        zoneFields: namedFieldValues(document, markup.zoneFields ?? {}),
        zoneName: zoneFieldsLabel(document, markup),
      }
    : {}

/** A markup's bounds in PDF points. */
function boundsOf(markup: PdfMarkup) {
  const extent = markupExtent(markup)
  return {
    x: mmToPt(extent.minX),
    y: mmToPt(extent.minY),
    width: mmToPt(extent.maxX - extent.minX),
    height: mmToPt(extent.maxY - extent.minY),
  }
}

/**
 * `list_markups`' short row (agent token budget, Q5): what tells markups apart and places them
 * (id, page, kind, text, condition and value, bounds); `subject` only when not the kind's default
 * and `locked` only when locked. Author, status, layer, fields and modifiedAt are in
 * the full row (`markupSummary`).
 */
/** A text markup's note as plain text, when it has one. */
const attachedNoteOf = (markup: PdfMarkup): { note?: string } => {
  const note = markup.kind === 'text-markup' ? markupNoteText(markup) : null
  return note === null ? {} : { note }
}

export function markupRow(document: PdfDocument, markup: PdfMarkup) {
  const text = markupText(markup)
  return {
    id: markup.id,
    pageId: markup.pageId,
    kind: markup.kind,
    ...(markup.subject !== markupDefaultSubject(markup) ? { subject: markup.subject } : {}),
    ...(markup.locked ? { locked: true } : {}),
    ...(markup.groupId ? { groupId: markup.groupId } : {}),
    ...(text ? { text } : {}),
    ...attachedNoteOf(markup),
    // A zone's field values by name and its label.
    ...zoneFieldsSummary(document, markup),
    ...(isMeasurementMarkup(markup)
      ? { typeId: markup.typeId, value: measureValue(document, markup).text.label }
      : {}),
    bounds: boundsOf(markup),
  }
}

export function markupSummary(document: PdfDocument, markup: PdfMarkup) {
  const text = markupText(markup)
  const measurement = isMeasurementMarkup(markup)
  return {
    id: markup.id,
    pageId: markup.pageId,
    kind: markup.kind,
    subject: markup.subject,
    author: markup.author,
    statusId: markup.statusId,
    layerId: markup.layerId,
    locked: markup.locked,
    ...(markup.groupId ? { groupId: markup.groupId } : {}),
    ...(text ? { text } : {}),
    ...attachedNoteOf(markup),
    // A zone's field values by name and its label.
    ...zoneFieldsSummary(document, markup),
    ...(measurement
      ? {
          typeId: markup.typeId,
          value: measureValue(document, markup).text.label,
        }
      : {}),
    // pdf-markup-types.md: the markup type it follows and the fields it sets itself.
    ...(markup.markupTypeId
      ? {
          markupType:
            document.records.markupTypes?.find((type) => type.id === markup.markupTypeId)?.name ??
            markup.markupTypeId,
          ...(markup.ownStyle ? { ownStyle: markup.ownStyle } : {}),
        }
      : {}),
    // pdf-markup-type-fonts.md (TF2): a label font other than the default.
    ...(markup.labelFont ? { labelFont: markup.labelFont } : {}),
    // pdf-images-for-agents.md: the file an image was placed from.
    ...(markup.kind === 'image' && markup.geometry.fileName
      ? { fileName: markup.geometry.fileName }
      : {}),
    ...markupFieldsSummary(document, markup),
    bounds: boundsOf(markup),
    modifiedAt: markup.modifiedAt,
  }
}

/**
 * `value` with page millimetres written in PDF points: `{ x, y }` points and every `…Mm` number
 * (as `…Pt`). Other values as saved.
 */
export function inPoints(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inPoints)
  if (!value || typeof value !== 'object') return value
  const entries = Object.entries(value as Record<string, unknown>)
  const point =
    typeof (value as { x?: unknown }).x === 'number' &&
    typeof (value as { y?: unknown }).y === 'number'
  return Object.fromEntries(
    entries.map(([key, item]) => {
      if (point && (key === 'x' || key === 'y')) return [key, mmToPt(item as number)]
      if (typeof item === 'number' && key.endsWith('Mm'))
        return [`${key.slice(0, -2)}Pt`, mmToPt(item)]
      return [key, inPoints(item)]
    }),
  )
}

/**
 * The geometry keys that place a markup, per kind (`list_markups { include: ['points'] }`): points,
 * loops, strokes, quads, ends, boxes, anchors and centres, with a count's rotations and marks.
 * Text, line ends, assets and link actions are left to `get_markup_details`.
 */
const PLACING_KEYS: { readonly [K in PdfMarkup['kind']]: readonly string[] } = {
  pen: ['strokes'],
  highlighter: ['strokes'],
  'text-markup': ['quads'],
  line: ['start', 'end'],
  arrow: ['start', 'end'],
  polyline: ['points'],
  polygon: ['points'],
  cloud: ['points'],
  rectangle: ['box'],
  ellipse: ['box'],
  'text-box': ['box', 'leaders'],
  callout: ['box', 'leaders'],
  note: ['anchor'],
  stamp: ['box'],
  image: ['box'],
  link: ['shape', 'box', 'points'],
  zone: ['loops'],
  'measure-length': ['a', 'b', 'offsetMm'],
  'measure-polylength': ['points'],
  'measure-area': ['loops'],
  'measure-perimeter': ['loops'],
  'measure-count': ['points', 'rotations', 'marks'],
  'measure-angle': ['vertex', 'a', 'b', 'radiusMm'],
  'measure-radius': ['center', 'radiusMm', 'angleDeg'],
  'measure-diameter': ['center', 'radiusMm', 'angleDeg'],
  'measure-arc-length': ['center', 'radiusMm', 'startDeg', 'sweepDeg', 'offsetMm'],
}

/**
 * The markup's placing geometry in PDF points: the keys of `PLACING_KEYS` its geometry has, written
 * as `get_markup_details` writes geometry (`…Mm` as `…Pt`; a vertex's `bulge` kept). A count's
 * `rotations` are radians counterclockwise from +X, one per point, as saved.
 */
export function markupPoints(markup: PdfMarkup): Record<string, unknown> {
  const geometry = markup.geometry as unknown as Record<string, unknown>
  const picked: Record<string, unknown> = {}
  for (const key of PLACING_KEYS[markup.kind])
    if (geometry[key] !== undefined) picked[key] = geometry[key]
  return inPoints(picked) as Record<string, unknown>
}

const roundOr = (value: number | undefined, places = 3) =>
  value === undefined ? undefined : round(value, places)

/**
 * What creating a measurement answers (`create_measurement`, also in `apply_batch`): its value, its
 * other texts (volume…), its condition and what to fix. Its ids, scale, quantities in mm and holes
 * are `get_measurements`' (`measurementSummary`): repeated for every measurement of a batch they filled
 * the agent's context with what it did not read again.
 */
export function measurementMade(document: PdfDocument, markup: PdfMeasurementMarkup) {
  const summary = measurementSummary(document, markup, { holeValues: false })
  const texts = Object.fromEntries(
    Object.entries(summary.texts).filter(([, text]) => text !== summary.value),
  )
  return {
    value: summary.value,
    ...(Object.keys(texts).length ? { texts } : {}),
    ...(summary.typeName ? { typeName: summary.typeName } : {}),
    ...(summary.calibrated ? {} : { calibrated: false }),
    ...(summary.holes ? { holeCount: summary.holes.length } : {}),
    ...(summary.issues.length ? { issues: summary.issues } : {}),
  }
}

/**
 * One hole of an area as the tools list it: its loop, one hole's real size (no Repeat, a seam notch
 * its own piece with `share`) and the value of each holes field that reaches the area, with where
 * it comes from. No field: no `values`, a plain hole.
 */
function holeSummary(document: PdfDocument, markup: PdfMeasurementMarkup, hole: RealHole) {
  const values = holeFieldsOf(document, markup).map((field) => {
    const resolved = holeFieldValue(document, markup, hole.loop, field.id)
    return {
      field: field.name,
      value: namedFieldValue(document, field.id, resolved.value),
      origin: resolved.origin,
      ...(resolved.error ? { error: resolved.error } : {}),
    }
  })
  return {
    loop: hole.loop,
    areaMm2: round(hole.areaMm2, 3),
    perimeterMm: round(hole.perimeterMm, 3),
    ...(hole.share !== undefined ? { share: round(hole.share, 4) } : {}),
    ...(values.length ? { values } : {}),
  }
}

/** The holes of area `markup` as `holeSummary` lists them; none without a scale, as its size needs one. */
export function holeSummaries(document: PdfDocument, markup: PdfMeasurementMarkup) {
  if (markup.kind !== 'measure-area' || !regionHoles(markup.geometry).length) return []
  const holes = wholeMeasureValue(document, markup).quantities?.holes ?? []
  return holes.map((hole) => holeSummary(document, markup, hole))
}

/**
 * A measurement's value: real quantities in mm, mm², mm³ (angles in degrees) and their text.
 * `holeValues: false` leaves out each hole's size and values, for a caller that only counts them.
 */
export function measurementSummary(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  options: { holeValues?: boolean } = {},
) {
  const value = wholeMeasureValue(document, markup)
  const type = document.records.measurementTypes.find((item) => item.id === markup.typeId)
  const q = value.quantities
  const quantities = q
    ? Object.fromEntries(
        Object.entries({
          lengthMm: roundOr(q.lengthMm),
          areaMm2: roundOr(q.areaMm2),
          wallAreaMm2: roundOr(q.wallAreaMm2),
          planAreaMm2: roundOr(q.planAreaMm2),
          volumeMm3: roundOr(q.volumeMm3, 0),
          perimeterMm: roundOr(q.perimeterMm),
          enclosedAreaMm2: roundOr(q.enclosedAreaMm2),
          count: q.count,
          segmentCount: q.segmentCount,
          angleDeg: q.angleRad === undefined ? undefined : round((q.angleRad * 180) / Math.PI, 4),
          footprintAreaMm2: roundOr(q.footprintAreaMm2),
          footprintPerimeterMm: roundOr(q.footprintPerimeterMm),
          contactAreaMm2: roundOr(q.contactAreaMm2),
        }).filter(([, v]) => v !== undefined),
      )
    : null
  // Each hole (HF17): its loop (for set_hole_fields), size and values; only a count asked for: no values.
  const holes = q?.holes?.length
    ? q.holes.map((hole) =>
        options.holeValues === false ? { loop: hole.loop } : holeSummary(document, markup, hole),
      )
    : undefined
  const {
    main,
    label,
    scale,
    lines: _lines,
    above: _above,
    valueLine: _line,
    ...texts
  } = value.text
  return {
    id: markup.id,
    pageId: markup.pageId,
    kind: markup.kind,
    typeId: markup.typeId,
    typeName: type?.name ?? null,
    isCondition: isTakeoffKind(markup.kind),
    label,
    value: main,
    scale,
    calibrated: !value.scaled || !!value.scale,
    quantities,
    ...(holes ? { holes } : {}),
    ...countItemValuesSummary(document, markup),
    ...linearSegmentValuesSummary(document, markup),
    texts,
    issues: value.issues.map((issue) => issue.message),
  }
}

/**
 * `get_measurements`' short row (agent token budget, Q5): id, page, kind, condition, the value as
 * the scale writes it and the real quantities; `calibrated: false`, the hole count, a count's item
 * values and the issues only when there are any. The full row (`measurementSummary`) adds the type's name, the label, the
 * scale, every text and each hole.
 */
export function measurementRow(document: PdfDocument, markup: PdfMeasurementMarkup) {
  const summary = measurementSummary(document, markup, { holeValues: false })
  return {
    id: summary.id,
    pageId: summary.pageId,
    kind: summary.kind,
    typeId: summary.typeId,
    value: summary.value,
    quantities: summary.quantities,
    ...(summary.calibrated ? {} : { calibrated: false }),
    ...(summary.holes ? { holeCount: summary.holes.length } : {}),
    ...(summary.itemValues ? { itemValues: summary.itemValues } : {}),
    ...(summary.segmentValues ? { segmentValues: summary.segmentValues } : {}),
    ...(summary.issues.length ? { issues: summary.issues } : {}),
  }
}

/**
 * The points of a count that hold their own values: a row per item group with its point indexes
 * (only `only` of them), its own Height and its own field values by field name (F5 level 1).
 * Nothing for other markups or a count without them, so an ordinary count costs no tokens.
 */
export function countItemValuesSummary(
  document: PdfDocument,
  markup: PdfMarkup,
  only?: readonly number[],
): { itemValues?: Record<string, unknown>[] } {
  if (markup.kind !== 'measure-count') return {}
  const { geometry } = markup
  const wanted = only && new Set(only)
  const groups = new Map<string, { indexes: number[]; group: PdfCountItemGroup }>()
  for (const index of geometry.points.keys()) {
    const group = countItemGroupOf(geometry, index)
    if (group && (!wanted || wanted.has(index))) {
      const entry = groups.get(group.id) ?? { indexes: [], group }
      entry.indexes.push(index)
      groups.set(group.id, entry)
    }
  }
  if (!groups.size) return {}
  return {
    itemValues: [...groups.values()].map(({ indexes, group }) => {
      // An item's Height is its group's value of the fixed Height field: `heightMm`, not a field.
      const heightMm = countItemOwnHeightMm(group)
      const { [FIXED_INPUT_IDS.heightMm]: _, ...fields } = group.fields ?? {}
      return {
        indexes,
        ...(heightMm !== undefined ? { heightMm } : {}),
        ...(Object.keys(fields).length ? { fields: namedFieldValues(document, fields) } : {}),
      }
    }),
  }
}

/**
 * The segments of a Linear that hold their own values: a row per value set with its segment indexes
 * (as `set_takeoff_field`'s `segmentIndexes` names them), its name and its own field values by
 * field name (F5 level 1), each set its own row of the takeoff. Nothing for other markups or a
 * Linear without them, so an ordinary Linear costs no tokens.
 */
export function linearSegmentValuesSummary(
  document: PdfDocument,
  markup: PdfMarkup,
): { segmentValues?: Record<string, unknown>[] } {
  if (markup.kind !== 'measure-polylength') return {}
  const rows = countItemPieces(markup).flatMap((piece) => {
    const of = countItemPieceOf(piece)
    if (!of?.group) return []
    return [
      {
        segmentIndexes: of.indexes,
        name: segmentsName(of.indexes),
        share: round(of.share, 4),
        fields: namedFieldValues(document, of.group.fields ?? {}),
      },
    ]
  })
  return rows.length ? { segmentValues: rows } : {}
}

/** The measurement types of the document; those of the takeoff kinds are conditions. */
export function measurementTypeSummaries(document: PdfDocument) {
  return document.records.measurementTypes.map((type) => ({
    id: type.id,
    name: type.name,
    kind: type.kind,
    ...(isTakeoffKind(type.kind) ? { condition: conditionKindOf(type.kind) } : {}),
  }))
}
