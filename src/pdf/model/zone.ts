/**
 * Zones and zone sets (zones as markups since schema 16). A zone is a markup of kind `zone`
 * (`PdfZoneMarkup`): a filled region on one page (any number of loops nested by depth, as an
 * area's, A5) that **sets fields** (schema 75): `zoneFields` holds a value for each project field
 * it gives what lies in it, choice or number, at least one, never a field the drawing reads (F8) or
 * one that applies to edges only. Zones that give a value of the same field never overlap on a
 * page; zones that share no field may ("Pour 3" inside "Podium"). A zone's choice value is unique
 * on its page within its field; the same value on several pages is one value in the Summary. A
 * zone's label is its choice values in field order ("Podium · Pour 3", `zoneFieldsLabel`), or with
 * none its typed name (`subject`). Zones are not takeoff objects, not in the Markups List and
 * exported only when Export's Include zones asks. Since schema 73 a zone's color is its own only as
 * an override: without one it draws its first choice value's swatch.
 *
 * `PdfZoneSet` below is the model before fields. A current document holds no `records.zoneSets`:
 * `upgrade-v74.ts` turns them into choice fields of their ids and validation refuses them from
 * schema 75. The type stays for what still takes a set's shape over a choice field
 * (`zone-validation.ts`, `edge-tags.ts`, `level-categories.ts`) and for the upgrades.
 *
 * Since schema 28 a zone set is a **category set**: its values are named members ("Podium", "Tower
 * typical") that exist with or without zones. A value's identity is its name within the set, as a
 * zone's (`categoryKey`); a zone names its value of each of its sets. `values` saves the values
 * that need a record: one without zones, one with a swatch or with property values (the default for
 * its zones, a zone's own value wins). The values of a set are its records and every name its
 * zones, hand assignments and condition defaults use (`src/pdf/takeoff/categories.ts`).
 *
 * Since schema 40 a set may take its values **by view** (`byView`): the views of the document's
 * pages with the value of one of their tags (the level, the aspect or the discipline the drawing
 * index reads), so a takeoff object drawn in a view has that value with no zone drawn; a zone or a
 * value set by hand still overrides.
 */
import {
  COUNTS_AS_FIELD_ID,
  fieldAllowsNegative,
  isPlacementField,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import type { TakeoffTemplateLink } from '../../takeoff/contract/template'
import {
  fieldOnObjects,
  fieldFormulaBlock,
  fieldReadOnlyMessage,
  isFieldFormula,
  isMeasureFieldId,
  type PdfField,
  type PdfFieldAppliesTo,
  type PdfFieldPlaceValue,
  type PdfFieldPlaceValues,
  REPEAT_FIELD_ID,
} from './field'
import type { PdfFillPattern, PdfMarkup, PdfZoneMarkup } from './markup'

export interface PdfZoneSet {
  id: string
  /** Unique among the sets (trimmed, case-insensitive). */
  name: string
  /** Place among the sets (ascending; the Zone sets dialog's order). */
  order: number
  /**
   * The properties every zone of the set holds a value for (schema 23), in their order; the first
   * is shown on the zone's label. Absent: none.
   */
  properties?: PdfZoneProperty[]
  /**
   * The set's value records (schema 28), in their order (the Categories dialog's). Absent: none
   * (the values are the names its zones, hand assignments and condition defaults use).
   */
  values?: PdfCategoryValue[]
  /**
   * What the set's values are given to (schema 30): takeoff objects (by zone, by hand or by a
   * condition default), the edges of areas, perimeters and Linear segments (several values per
   * edge, ET3), or both. Absent: objects.
   */
  appliesTo?: PdfZoneSetAppliesTo
  /**
   * Values by view (schema 40): the views (or whole sheets) of the document's pages with the value
   * of `tag` each gives what is drawn in it. Absent: none (zones, hand and defaults only).
   */
  byView?: PdfCategoryByView
  /**
   * The category set of a cost book's takeoff template this set is the project's copy of. It is how
   * the set is matched, never its name. Absent: a set of the project's or the PDF's own.
   */
  templateLink?: TakeoffTemplateLink
  /**
   * A takeoff object may hold several values of this set by hand, the levels a repeating wall or
   * column covers. No other set may. Absent: one value per object.
   */
  severalValues?: true
  /**
   * Categories limited to families (schema 71): the folders (families or tabs, what lies under them
   * included) whose objects the set applies to. Absent: or empty: every family. An object in
   * another family has no value of the set at all (`setAppliesToMarkup`); one of no family has what
   * it always had (WB49). An id no folder holds names nothing here: one a member PDF was not shown,
   * or the last family of a set, kept when it is deleted so that the set does not reach every
   * family (`keepUsedByFolders`).
   */
  usedBy?: string[]
}

import type { SetDiscipline } from '../../persistence/set-disciplines'

/** The view tags a set can take its values by: the drawing index's `readViewTags`. */
export const PDF_VIEW_TAGS = ['level', 'aspect', 'discipline'] as const
export type PdfViewTag = (typeof PDF_VIEW_TAGS)[number]

/** The set names a set by view is made with (the Drawing index's Takeoff categories). */
export const VIEW_TAG_SET_NAMES: Readonly<Record<PdfViewTag, string>> = {
  level: 'Levels',
  aspect: 'Aspect',
  discipline: 'Discipline',
}

/** A set's values by view: which tag, and each view's value, as read when the set was made. */
export interface PdfCategoryByView {
  tag: PdfViewTag
  /** At most `PDF_VIEW_VALUE_LIMIT`; boxes may nest (a sheet's whole page round its views). */
  views: PdfCategoryView[]
}

/** A view (or a whole sheet) of a page with its value. */
export interface PdfCategoryView {
  pageId: string
  /** The view's box, page mm; absent: the whole page. */
  box?: { minX: number; minY: number; maxX: number; maxY: number }
  /** The value's name ("LEVEL 4", "Rebar top mat", "Structural"). */
  name: string
  /** The system Levels field (PLV7): every level the view covers, lowest first, `name` the first. */
  names?: string[]
  /** The system Levels field (PLV12): the sheet's discipline, what its heights read. */
  discipline?: SetDiscipline
}

/** Most views one set saves. */
export const PDF_VIEW_VALUE_LIMIT = 10_000

/**
 * The value of a set by view at `point` on `pageId`: the smallest view box holding it (a whole page
 * is larger than every box), null where none does or the set takes no values by view.
 */
export function viewCategoryAt(
  set: Pick<PdfZoneSet, 'byView'> | undefined,
  pageId: string,
  point: { x: number; y: number },
): string | null {
  return viewEntryAt(set, pageId, point)?.name ?? null
}

/** The view entry of a set by view at `point` on `pageId`, as `viewCategoryAt` chooses it. */
export function viewEntryAt(
  set: Pick<PdfZoneSet, 'byView'> | undefined,
  pageId: string,
  point: { x: number; y: number },
): PdfCategoryView | null {
  let best: PdfCategoryView | null = null
  let bestArea = Infinity
  for (const view of set?.byView?.views ?? []) {
    if (view.pageId !== pageId) continue
    const box = view.box
    if (
      box &&
      (point.x < box.minX || point.x > box.maxX || point.y < box.minY || point.y > box.maxY)
    )
      continue
    const area = box ? (box.maxX - box.minX) * (box.maxY - box.minY) : Infinity
    if (best === null || area < bestArea) {
      best = view
      bestArea = area
    }
  }
  return best
}

/** What a category set's values are given to (ET2). */
export const PDF_ZONE_SET_APPLIES_TO = ['objects', 'edges', 'both'] as const
export type PdfZoneSetAppliesTo = (typeof PDF_ZONE_SET_APPLIES_TO)[number]

/** The Categories dialog's words for `appliesTo`. */
export const ZONE_SET_APPLIES_TO_LABELS: Readonly<Record<PdfZoneSetAppliesTo, string>> = {
  objects: 'Objects',
  edges: 'Edges',
  both: 'Objects and edges',
}

/** Whether the set's values tag edges (ET2: Edges, or Objects and edges). */
export const setAppliesToEdges = (set: { appliesTo?: PdfFieldAppliesTo }): boolean =>
  set.appliesTo === 'edges' || set.appliesTo === 'both'

/**
 * Whether the set's values are given to takeoff objects (absent, Objects, or Objects and edges):
 * not a field of edges only, nor of holes.
 */
export const setAppliesToObjects = (set: { appliesTo?: PdfFieldAppliesTo }): boolean =>
  fieldOnObjects(set)

/**
 * A value of a category set: a named member with or without zones. Its name is its identity (zones,
 * hand assignments and condition defaults name it), unique within the set (trimmed,
 * case-insensitive).
 */
export interface PdfCategoryValue {
  id: string
  name: string
  /**
   * The swatch, `#rrggbb` (Color by, the color of its zones that have none of their own); absent:
   * the set's palette in turn (since schema 73; before it, its first zone's color).
   */
  color?: string
  /**
   * The value's hatch (schema 46): what View › Pattern by draws on the takeoff objects of this
   * value that take a pattern, over their fill. Absent: none (they keep their own pattern).
   */
  fillPattern?: PdfFillPattern
  /**
   * Its values of the set's properties by property id, as a zone's: the default of every part with
   * this value; a zone of the value may hold its own. Absent: none.
   */
  values?: Record<string, PdfZoneValue>
  /** The template's value this is, in a set with `template`. */
  templateId?: string
}

/**
 * Where a takeoff object's value of a category set comes from (TK5), strongest first: assigned by
 * hand on the markup, the zone its part lies in, the view it is drawn in (a set by view), its
 * condition's default. None of them: "(No value)".
 */
export const PDF_CATEGORY_ORIGINS = ['hand', 'zone', 'view', 'default'] as const
export type PdfCategoryOrigin = (typeof PDF_CATEGORY_ORIGINS)[number]

/** The key a category value (or a zone's name) is matched by: trimmed, case-insensitive. */
export const categoryKey = (name: string): string => name.trim().toLowerCase()

/** The record of the value `name` in `set`, if it has one. */
export const categoryValueRecord = (
  set: Pick<PdfZoneSet, 'values'> | undefined,
  name: string,
): PdfCategoryValue | undefined =>
  set?.values?.find((value) => categoryKey(value.name) === categoryKey(name))

/** What a zone property holds: a real length (mm), a number, free text or one of a list. */
export const PDF_ZONE_PROPERTY_KINDS = ['length', 'number', 'text', 'choice'] as const
export type PdfZonePropertyKind = (typeof PDF_ZONE_PROPERTY_KINDS)[number]

/** A property of a zone set ("Clear height", a length); its values are on the zones (`values`). */
export interface PdfZoneProperty {
  id: string
  /** Not blank; unique within its set (trimmed, case-insensitive). */
  name: string
  kind: PdfZonePropertyKind
  /** `choice` only: the choices, at least one, each once. */
  choices?: string[]
  /** `number` only: decimals shown, 0 to `DECIMAL_PLACES_MAX`; absent: as typed. */
  decimals?: number
  /**
   * The value outside any zone (Q4), of the property's kind (a length in mm); absent: none ("—" and
   * the "without a band" count).
   */
  default?: PdfZoneValue
  /**
   * `number` only, one property per set at most (schema 27): the **multiplier**. What a takeoff
   * object has inside a zone of the set counts the zone's value times in the Summary, the Markups
   * List's totals and `get_takeoff` ("Floors" 9 on a typical level). A zone without a value, and a
   * part outside every zone without a `default`, count once. Absent: not a multiplier.
   */
  multiplier?: true
  /** The template's property this is, in a set with `template`. */
  templateId?: string
}

/** The multiplier property of a set: its number property marked `multiplier`, if any. */
export const zoneMultiplierProperty = (
  set: Pick<PdfZoneSet, 'properties'>,
): PdfZoneProperty | undefined =>
  set.properties?.find((property) => property.multiplier === true && property.kind === 'number')

/** A zone's value of a property: a number for `length` (mm, >= 0) and `number`, text otherwise. */
export type PdfZoneValue = number | string

/** Why `value` cannot be a value of `property`; null when it can. */
export function zoneValueRefusal(
  property: Pick<PdfZoneProperty, 'name' | 'kind' | 'choices'>,
  value: unknown,
): string | null {
  switch (property.kind) {
    case 'length':
      // Zero is a length too (a ground level's elevation, no step); formulas blank a division by it.
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? null
        : `${property.name} needs a length of zero or more.`
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${property.name} needs a number.`
    case 'text':
      return typeof value === 'string' ? null : `${property.name} needs text.`
    case 'choice':
      return typeof value === 'string' && (property.choices ?? []).includes(value)
        ? null
        : `${property.name} needs one of its choices.`
  }
}

const propertyKey = (name: string) => name.trim().toLowerCase()

/**
 * `value` as `property` can hold it (`null`: it cannot): numbers from text that reads as one (a
 * length of zero or more), text from numbers, a choice only when still offered.
 */
export function convertedZoneValue(
  value: PdfZoneValue,
  property: Pick<PdfZoneProperty, 'name' | 'kind' | 'choices'>,
): PdfZoneValue | null {
  let next: PdfZoneValue | null
  switch (property.kind) {
    case 'length':
    case 'number': {
      const number = typeof value === 'number' ? value : Number(value.trim().replace(',', '.'))
      next = typeof value === 'string' && !value.trim() ? null : number
      break
    }
    case 'text':
    case 'choice':
      next = String(value).trim() || null
  }
  return next !== null && zoneValueRefusal(property, next) === null ? next : null
}

/**
 * Zone values carried to the properties `to` (another set's, or the same set's after an edit): a
 * value keeps its property by id, else goes to the property of the same name; values that the
 * property cannot hold, and of properties `to` lacks, are dropped. `undefined` when none is left.
 */
export function remapZoneValues(
  values: Readonly<Record<string, PdfZoneValue>> | undefined,
  from: readonly PdfZoneProperty[],
  to: readonly PdfZoneProperty[],
): Record<string, PdfZoneValue> | undefined {
  if (!values) return undefined
  const out: Record<string, PdfZoneValue> = {}
  for (const [id, value] of Object.entries(values)) {
    const source = from.find((property) => property.id === id)
    const target =
      to.find((property) => property.id === id) ??
      (source
        ? to.find((property) => propertyKey(property.name) === propertyKey(source.name))
        : undefined)
    if (!target || out[target.id] !== undefined) continue
    const next = convertedZoneValue(value, target)
    if (next !== null) out[target.id] = next
  }
  return Object.keys(out).length ? out : undefined
}

/** The built-in markup layer zones go on (A8): seeded on first use, by fixed id. */
export const ZONES_LAYER_ID = 'zones'
export const ZONES_LAYER_NAME = 'Zones'

/**
 * The Zones layer as it is seeded into `layers` (visible; "Zones 2" etc. when a user layer has the
 * name). The caller adds it.
 */
export function zonesLayerRecord(layers: readonly unknown[]): {
  id: string
  name: string
  visible: boolean
} {
  const taken = new Set(
    layers.flatMap((layer) =>
      layer && typeof layer === 'object' && typeof (layer as { name?: unknown }).name === 'string'
        ? [(layer as { name: string }).name.trim().toLowerCase()]
        : [],
    ),
  )
  let name = ZONES_LAYER_NAME
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${ZONES_LAYER_NAME} ${n}`
  return { id: ZONES_LAYER_ID, name, visible: true }
}

/** The plan's name for a document's first set ("Drawing the first zone offers Zones"). */
export const FIRST_ZONE_SET_NAME = 'Zones'

/**
 * Zones that give a value of the same choice field, or of Repeat, never overlap on a page (owner
 * decision in phase 2). Zones of a number field may overlap: a part reads the value of the smallest
 * zone holding it (`zoneOverlapRefused`).
 */
export const ZONES_OVERLAP_MESSAGE = 'Zones that set the same field cannot overlap.'

/**
 * Whether two zones giving field `fieldId` may not overlap (owner decision in phase 2): only a
 * choice value (a choice's name, or several) and Repeat refuse it. Other number, length and yes/no
 * values may overlap, and the smallest zone holding a part gives it its value.
 */
export const zoneOverlapRefused = (fieldId: string, value: PdfFieldPlaceValue): boolean =>
  fieldId === REPEAT_FIELD_ID || typeof value === 'string' || Array.isArray(value)
/** A zone's choice value is unique on its page within its field. */
export const zoneNameTakenMessage = (name: string): string =>
  `There is already a zone of "${name}" on this page.`
/** A zone cleared of its last field value (F12: at least one). */
export const ZONE_NEEDS_FIELD_MESSAGE = 'A zone needs a value of at least one field.'
/** @deprecated The schema 74 name of `ZONE_NEEDS_FIELD_MESSAGE`. */
export const ZONE_NEEDS_CATEGORY_MESSAGE = ZONE_NEEDS_FIELD_MESSAGE

/** The colors a new zone takes in turn (the next not used in its set, else cycled). */
export const ZONE_COLORS: readonly string[] = Object.freeze([
  '#2f9e44',
  '#1971c2',
  '#e8590c',
  '#9c36b5',
  '#f08c00',
  '#0c8599',
  '#c2255c',
  '#5c940d',
])

export const isZoneMarkup = (markup: PdfMarkup): markup is PdfZoneMarkup => markup.kind === 'zone'

// ── A zone's fields (schema 75) ─────────────────────────────────────

/** The field values a zone gives what lies in it (`zoneFields`), none before the upgrade. */
export const zoneFieldsOf = (zone: Pick<PdfZoneMarkup, 'zoneFields'>): PdfFieldPlaceValues =>
  zone.zoneFields ?? {}

/** The fields a zone gives a value of, in its record order (field order as the commands write it). */
export const zoneFieldIdsOf = (zone: Pick<PdfZoneMarkup, 'zoneFields'>): string[] =>
  Object.keys(zoneFieldsOf(zone))

/** A zone's value of field `fieldId`; undefined when it gives none. */
export function zoneFieldValueOf(
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
  fieldId: string,
): PdfFieldPlaceValue | undefined {
  const values = zone.zoneFields
  return values && Object.hasOwn(values, fieldId) ? values[fieldId] : undefined
}

/** Whether a zone gives a value of field `fieldId`. */
export const zoneGives = (zone: Pick<PdfZoneMarkup, 'zoneFields'>, fieldId: string): boolean =>
  zoneFieldValueOf(zone, fieldId) !== undefined

/**
 * A zone's choice of field `fieldId` (a choice field's value is the choice's name, F1); undefined
 * when it gives none, or a value that is not a choice (a number, yes/no).
 */
export function zoneChoiceOf(
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
  fieldId: string,
): string | undefined {
  const value = zoneFieldValueOf(zone, fieldId)
  return typeof value === 'string' ? value : undefined
}

/** A zone's choice values in its record order, trimmed, blanks left out. */
export const zoneChoiceValuesOf = (zone: Pick<PdfZoneMarkup, 'zoneFields'>): string[] =>
  Object.values(zoneFieldsOf(zone)).flatMap((value) =>
    typeof value === 'string' && value.trim() ? [value.trim()] : [],
  )

/** The words between a zone's values in its label ("Podium · Pour 3"). */
export const ZONE_LABEL_SEPARATOR = ' · '

/**
 * A zone's label read without its document (F12): its choice values in its record order, which the
 * commands keep in field order, else its typed name (`subject`). `zoneFieldsLabel`
 * (`../takeoff/zones.ts`) orders them by the document's fields.
 */
export function zoneLabelOf(zone: Pick<PdfZoneMarkup, 'zoneFields' | 'subject'>): string {
  const choices = zoneChoiceValuesOf(zone)
  return choices.length ? choices.join(ZONE_LABEL_SEPARATOR) : zone.subject.trim()
}

/** The fields in their list order (`order`, ties by name). */
export function orderedFields<F extends Pick<PdfField, 'order' | 'name'>>(
  fields: readonly F[],
): F[] {
  return [...fields].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
}

/**
 * `values` in the order of `fields` (`orderedFields`), choice names trimmed; a field `fields` lacks
 * (Repeat, one that is gone) goes last, in its order.
 */
export function orderedZoneFields(
  fields: readonly Pick<PdfField, 'id' | 'order' | 'name'>[],
  values: Readonly<PdfFieldPlaceValues>,
): PdfFieldPlaceValues {
  const order = new Map(orderedFields(fields).map((field, index) => [field.id, index]))
  const ids = Object.keys(values)
  const rank = (id: string) => order.get(id) ?? fields.length + ids.indexOf(id)
  const out: PdfFieldPlaceValues = {}
  for (const id of [...ids].sort((a, b) => rank(a) - rank(b))) {
    const value = values[id]
    out[id] = typeof value === 'string' ? value.trim() : value
  }
  return out
}

/** Why a zone cannot set field `name` at all: the drawing reads it (F8). */
export const zoneDrawingReadsMessage = (name: string): string =>
  `${name} is read from the drawing, so a zone cannot set it.`
/** Why a zone cannot set field `name`: it applies to edges only (U3). */
export const zoneEdgesOnlyMessage = (name: string): string =>
  `${name} applies to edges only, so a zone cannot set it.`

/**
 * Whether a zone can hold a value of `field` (F8, F12, F23, U3): not a measure, not a field the
 * drawing reads, not a read-only one, not one that applies to edges only. Repeat (F18) can.
 */
export const zoneCanHoldField = (
  field: Pick<PdfField, 'id' | 'drawingReads' | 'appliesTo' | 'readOnly' | 'templateLink'>,
): boolean =>
  !isPlacementField(field) &&
  !isMeasureFieldId(field.id) &&
  field.drawingReads !== true &&
  fieldOnObjects(field) &&
  field.readOnly !== true

/**
 * Why a zone cannot give `value` for `field` (F8, F12); null when it can. A zone gives one value per
 * field: a choice's name (not blank; that it is one of the field's choices is checked against the
 * list, `zone-validation.ts`), a number, a length of zero or more (mm) or yes/no; or a formula
 * (F24), unless the field takes none (`fieldFormulaBlock`).
 */
export function zoneFieldRefusal(
  field: Pick<
    PdfField,
    'id' | 'name' | 'kind' | 'drawingReads' | 'appliesTo' | 'readOnly' | 'templateLink'
  >,
  value: unknown,
): string | null {
  if (isMeasureFieldId(field.id) || field.drawingReads === true)
    return zoneDrawingReadsMessage(field.name)
  if (field.appliesTo === 'edges') return zoneEdgesOnlyMessage(field.name)
  // takeoff-hole-fields.md, HF7: zones do not set a hole's value.
  if (field.appliesTo === 'holes') return `${field.name} applies to holes, so a zone cannot set it.`
  // takeoff-sloped-and-volumes.md, VF18: it says what an object is.
  // TP1: Placement too; Offset a zone may set.
  if (
    field.id === COUNTS_AS_FIELD_ID ||
    field.id === SIDE_SLOPE_FIELD_ID ||
    isPlacementField(field)
  )
    return `A zone cannot set ${field.name}.`
  if (field.readOnly === true) return fieldReadOnlyMessage(field.name)
  if (isFieldFormula(value)) {
    if (typeof value.text !== 'string' || !value.text.trim())
      return `The formula of ${field.name} is blank.`
    return fieldFormulaBlock(field)
  }
  switch (field.kind) {
    // OP14: rows come from an object or a default, never a zone.
    case 'rows':
      return `A zone cannot set ${field.name}: rows come from an object or a default.`
    case 'choice':
      return typeof value === 'string' && value.trim()
        ? null
        : `${field.name} needs one of its choices.`
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${field.name} needs a number.`
    case 'length':
      if (fieldAllowsNegative(field))
        return typeof value === 'number' && Number.isFinite(value)
          ? null
          : `${field.name} needs a length.`
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? null
        : `${field.name} needs a length of zero or more.`
    case 'boolean':
      return typeof value === 'boolean' ? null : `${field.name} needs yes or no.`
  }
}

/** The zone markups of a document's markup list, in record order. */
export const zoneMarkups = (markups: readonly PdfMarkup[]): PdfZoneMarkup[] =>
  markups.filter(isZoneMarkup)

/**
 * A zone's own color, its stroke (the tint and the dashed outline), or null for none (schema 73): a
 * zone without one draws its value's swatch (`zoneDrawColor` in `../takeoff/zones.ts`), so its
 * color is an override.
 */
export const zoneOwnColor = (zone: Pick<PdfZoneMarkup, 'style'>): string | null =>
  zone.style.strokeColor

/** A zone set column of the Markups List: `zone:<set id>`. */
export type PdfZoneColumnKey = `zone:${string}`
export const zoneColumnKey = (setId: string): PdfZoneColumnKey => `zone:${setId}`
/** The zone set id of a list column key, or `null` for another column. */
export const zoneColumnSetIdOf = (key: string): string | null =>
  key.startsWith('zone:') ? key.slice('zone:'.length) : null
