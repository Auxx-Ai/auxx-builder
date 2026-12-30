/**
 * Validation of zone sets (`records.zoneSets`) and the rules zone markups keep among themselves.
 * Since takeoff-fields.md F12 (schema 75) a zone sets fields (`zoneFields`) and the rules are per
 * field: zones that give a value of the same choice field or Repeat never overlap on a page
 * (`ZONES_OVERLAP_MESSAGE`; number fields may, `zoneOverlapRefused`), and a zone's choice value is
 * unique on its page within its field. With the document's field list a zone's values are checked
 * against it too: a field of the list, one a zone can set (not read from the drawing, F8, nor for
 * edges only), a value of its kind and, for a choice, one of its choices. Every markup command is
 * validated whole (`PdfHistory`), so these rules refuse an add, a move, a geometry edit or a paste
 * as one step with these messages. A zone's own fields are checked with the markup
 * (`markup-validation.ts`).
 */
import type { Point2 } from '../../geometry/vec2'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import { DECIMAL_PLACES_MAX } from '../../units/length'
import { isFieldFormula, type PdfField, type PdfFieldPlaceValues, REPEAT_FIELD } from './field'
import type { PdfZoneMarkup } from './markup'
import { fillPatternErrors, isMarkupColor } from './markup-validation'
import { isSetDiscipline } from '../../persistence/set-disciplines'
import type { PdfMeasureVertex } from './measurement'
import { flattenVertices, polygonInside, polygonsOverlap } from './polygon'
import { regionFilledParts, regionIssues } from './region'
import { regionOverlapsThatCount } from './region-repair'
import {
  type PdfCategoryByView,
  type PdfCategoryValue,
  type PdfCategoryView,
  PDF_VIEW_TAGS,
  PDF_VIEW_VALUE_LIMIT,
  PDF_ZONE_PROPERTY_KINDS,
  PDF_ZONE_SET_APPLIES_TO,
  type PdfZoneProperty,
  type PdfZoneSet,
  ZONE_LABEL_SEPARATOR,
  ZONE_NEEDS_FIELD_MESSAGE,
  ZONES_OVERLAP_MESSAGE,
  zoneFieldRefusal,
  zoneFieldValueOf,
  zoneGives,
  zoneValueRefusal,
  zoneColumnSetIdOf,
  zoneNameTakenMessage,
  zoneOverlapRefused,
} from './zone'

const SET_KEYS = keysOf<PdfZoneSet>()([
  'id',
  'name',
  'order',
  'properties',
  'values',
  'appliesTo',
  'byView',
  'templateLink',
  'severalValues',
  'usedBy',
])
const BY_VIEW_KEYS = keysOf<PdfCategoryByView>()(['tag', 'views'])
const VIEW_KEYS = keysOf<PdfCategoryView>()(['pageId', 'box', 'name', 'names', 'discipline'])
const BOX_KEYS = ['minX', 'minY', 'maxX', 'maxY'] as const
const VALUE_KEYS = keysOf<PdfCategoryValue>()([
  'id',
  'name',
  'color',
  'fillPattern',
  'values',
  'templateId',
])
const PROPERTY_KEYS = keysOf<PdfZoneProperty>()([
  'id',
  'name',
  'kind',
  'choices',
  'decimals',
  'default',
  'multiplier',
  'templateId',
])
const TEMPLATE_LINK_KEYS = ['bookId', 'templateId'] as const

/** A set's property or value keeps its id in the template; absent is valid. */
const templateIdErrors = (id: unknown, where: string): string[] =>
  id === undefined || isSafeId(id) ? [] : [`${where} needs a valid template id or none.`]

/** The errors of a folder's or a set's link to a cost book's template; absent is valid. */
export function templateLinkErrors(link: unknown, where: string): string[] {
  if (link === undefined) return []
  return isPlainObject(link) &&
    !unsupportedKeys(link, TEMPLATE_LINK_KEYS).length &&
    isSafeId(link.bookId) &&
    isSafeId(link.templateId)
    ? []
    : [`${where} needs a template link with a book id and a template id.`]
}

/**
 * The errors of a set's properties; `valid` gets each well-formed property by id, for the zones'
 * values.
 */
function propertyErrors(list: unknown, set: string, valid: Map<string, PdfZoneProperty>): string[] {
  if (!Array.isArray(list)) return [`The zone set "${set}" needs a property list.`]
  const errors: string[] = []
  const names = new Set<string>()
  let multipliers = 0
  list.forEach((property: unknown, index) => {
    const at = `Property ${index + 1} of the zone set "${set}"`
    if (!isPlainObject(property)) {
      errors.push(`${at} must be an object.`)
      return
    }
    errors.push(
      ...unsupportedKeys(property, PROPERTY_KEYS).map(
        (key) => `${at} has an unsupported field "${key}".`,
      ),
      ...templateIdErrors(property.templateId, at),
    )
    let ok = true
    if (!isSafeId(property.id) || valid.has(property.id)) {
      errors.push(`${at} needs an id of its own.`)
      ok = false
    }
    if (!isNonBlankText(property.name)) {
      errors.push(`${at} needs a name.`)
      ok = false
    } else if (names.has(nameKey(property.name)))
      errors.push(`${at} repeats the property name "${property.name}".`)
    else names.add(nameKey(property.name))
    if (!isOneOf(PDF_ZONE_PROPERTY_KINDS, property.kind)) {
      errors.push(`${at} needs a length, number, text or choice kind.`)
      return
    }
    const choices = property.choices
    if (property.kind === 'choice') {
      if (
        !Array.isArray(choices) ||
        !choices.length ||
        !choices.every((choice) => isNonBlankText(choice)) ||
        new Set(choices).size !== choices.length
      ) {
        errors.push(`${at} needs at least one choice, each once.`)
        ok = false
      }
    } else if (choices !== undefined)
      errors.push(`${at} of kind ${property.kind} saves no choices.`)
    if (property.decimals !== undefined) {
      if (property.kind !== 'number')
        errors.push(`${at} of kind ${property.kind} saves no decimals.`)
      else if (
        !Number.isInteger(property.decimals) ||
        (property.decimals as number) < 0 ||
        (property.decimals as number) > DECIMAL_PLACES_MAX
      )
        errors.push(`${at} needs decimals from 0 to ${DECIMAL_PLACES_MAX}.`)
    }
    // The multiplier (schema 27): `true` on one number property of the set at most.
    if (property.multiplier !== undefined) {
      if (property.multiplier !== true) errors.push(`${at} needs multiplier true or no multiplier.`)
      else if (property.kind !== 'number')
        errors.push(`${at} is a ${property.kind}; only a number property can be the multiplier.`)
      else if (++multipliers === 2)
        errors.push(`The zone set "${set}" has more than one multiplier property.`)
    }
    if (!ok) return
    const checked = property as unknown as PdfZoneProperty
    if (checked.default !== undefined) {
      const refusal = zoneValueRefusal(checked, checked.default)
      if (refusal)
        errors.push(`The default of ${at.charAt(0).toLowerCase()}${at.slice(1)}: ${refusal}`)
    }
    valid.set(checked.id, checked)
  })
  return errors
}

/**
 * The errors of a set's value records (schema 28): ids of their own, names unique within the set, a
 * swatch color or none, property values as a zone's.
 */
/**
 * The errors of a set's values by view (schema 40): a tag of `PDF_VIEW_TAGS`, at most
 * `PDF_VIEW_VALUE_LIMIT` views, each on a page by id with a named value and, when boxed, a box of
 * finite page mm with its minimum under its maximum.
 */
function byViewErrors(byView: unknown, set: string): string[] {
  const at = `The values by view of the category set "${set}"`
  if (!isPlainObject(byView)) return [`${at} must be an object.`]
  const errors = unsupportedKeys(byView, BY_VIEW_KEYS).map(
    (key) => `${at} have an unsupported field "${key}".`,
  )
  if (!isOneOf(PDF_VIEW_TAGS, byView.tag)) errors.push(`${at} need a level, aspect or discipline.`)
  if (!Array.isArray(byView.views) || byView.views.length > PDF_VIEW_VALUE_LIMIT) {
    errors.push(`${at} need a list of at most ${PDF_VIEW_VALUE_LIMIT} views.`)
    return errors
  }
  byView.views.forEach((view: unknown, index) => {
    const which = `View ${index + 1} of ${at.charAt(0).toLowerCase()}${at.slice(1)}`
    if (!isPlainObject(view)) {
      errors.push(`${which} must be an object.`)
      return
    }
    errors.push(
      ...unsupportedKeys(view, VIEW_KEYS).map(
        (key) => `${which} has an unsupported field "${key}".`,
      ),
    )
    if (!isSafeId(view.pageId)) errors.push(`${which} needs its page.`)
    if (!isNonBlankText(view.name)) errors.push(`${which} needs a value.`)
    if (
      view.names !== undefined &&
      !(Array.isArray(view.names) && view.names.length && view.names.every(isNonBlankText))
    )
      errors.push(`${which} needs its levels as names, or none.`)
    if (view.discipline !== undefined && !isSetDiscipline(view.discipline))
      errors.push(`${which} needs a discipline, or none.`)
    const box = view.box
    if (box !== undefined) {
      const valid =
        isPlainObject(box) &&
        unsupportedKeys(box, BOX_KEYS).length === 0 &&
        BOX_KEYS.every((key) => isFiniteNumber(box[key])) &&
        (box.minX as number) < (box.maxX as number) &&
        (box.minY as number) < (box.maxY as number)
      if (!valid) errors.push(`${which} needs a box of page mm or none.`)
    }
  })
  return errors
}

function categoryValueErrors(
  list: unknown,
  set: string,
  properties: ReadonlyMap<string, PdfZoneProperty>,
): string[] {
  if (!Array.isArray(list)) return [`The category set "${set}" needs a value list.`]
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  list.forEach((value: unknown, index) => {
    const at = `Value ${index + 1} of the category set "${set}"`
    if (!isPlainObject(value)) {
      errors.push(`${at} must be an object.`)
      return
    }
    errors.push(
      ...unsupportedKeys(value, VALUE_KEYS).map(
        (key) => `${at} has an unsupported field "${key}".`,
      ),
      ...templateIdErrors(value.templateId, at),
    )
    if (!isSafeId(value.id) || ids.has(value.id)) errors.push(`${at} needs an id of its own.`)
    else ids.add(value.id)
    if (!isNonBlankText(value.name)) errors.push(`${at} needs a name.`)
    else if (names.has(nameKey(value.name)))
      errors.push(`${at} repeats the value name "${value.name.trim()}".`)
    else names.add(nameKey(value.name))
    if (value.color !== undefined && !isMarkupColor(value.color))
      errors.push(`${at} needs a #rrggbb color or none.`)
    if (value.fillPattern !== undefined) errors.push(...fillPatternErrors(value.fillPattern, at))
    if (value.values !== undefined) {
      if (!isPlainObject(value.values)) errors.push(`${at} needs its property values by property.`)
      else
        for (const [id, entry] of Object.entries(value.values)) {
          const property = properties.get(id)
          if (!property) errors.push(`${at} has a value for an unknown property "${id}".`)
          else {
            const refusal = zoneValueRefusal(property, entry)
            if (refusal) errors.push(`${at}: ${refusal}`)
          }
        }
    }
  })
  return errors
}

/** A raw zone's label for messages: its choice values, else its subject. */
function rawZoneLabel(markup: Record<string, unknown>): string {
  const values = isPlainObject(markup.zoneFields) ? Object.values(markup.zoneFields) : []
  const choices = values.flatMap((value) =>
    typeof value === 'string' && value.trim() ? [value.trim()] : [],
  )
  if (choices.length) return choices.join(ZONE_LABEL_SEPARATOR)
  return typeof markup.subject === 'string' ? markup.subject.trim() : ''
}

/** What a zone can hold: a choice's name (not blank), a finite number, yes/no or a formula (F24). */
const isZoneFieldValue = (value: unknown): boolean =>
  (typeof value === 'string' && value.trim() !== '') ||
  isFiniteNumber(value) ||
  typeof value === 'boolean' ||
  (isPlainObject(value) &&
    value.kind === 'formula' &&
    isNonBlankText(value.text) &&
    Object.keys(value).length === 2)

/**
 * The errors of zones' field values: at least one, each a field id with a value a zone can give (a
 * choice's name, a number, yes/no; a zone gives one value per field). With the document's field
 * list (`fields`, `records.fields`; absent: before the upgrade, not checked against it), each value
 * is checked against its field: a field of the list (or Repeat), one a zone can set (F8, U3), a
 * value of its kind and, for a choice field with choices, one of them. A zone without `zoneFields`
 * (not upgraded) is the markup's own business.
 */
export function zoneFieldValueErrors(markups: readonly unknown[], fields?: unknown): string[] {
  const errors: string[] = []
  const byId = new Map<string, PdfField>([[REPEAT_FIELD.id, REPEAT_FIELD as PdfField]])
  const checkFields = Array.isArray(fields)
  if (checkFields)
    for (const field of fields as unknown[])
      if (isPlainObject(field) && isSafeId(field.id) && isNonBlankText(field.name))
        byId.set(field.id, field as unknown as PdfField)
  for (const markup of markups) {
    if (!isPlainObject(markup) || markup.kind !== 'zone' || markup.zoneFields === undefined)
      continue
    const zone = rawZoneLabel(markup)
    if (!isPlainObject(markup.zoneFields)) {
      errors.push(`The zone "${zone}" needs its field values by field.`)
      continue
    }
    const entries = Object.entries(markup.zoneFields)
    if (!entries.length) errors.push(ZONE_NEEDS_FIELD_MESSAGE)
    for (const [id, value] of entries) {
      if (!isSafeId(id)) {
        errors.push(`The zone "${zone}" has a value of a field without a valid id.`)
        continue
      }
      if (!isZoneFieldValue(value)) {
        errors.push(
          `The zone "${zone}" needs a choice, a number, yes/no or a formula for each field.`,
        )
        continue
      }
      if (!checkFields) continue
      const field = byId.get(id)
      if (!field) {
        errors.push(`The zone "${zone}" has a value of an unknown field "${id}".`)
        continue
      }
      // A value left on a read-only field (F23) is ignored by the resolver, not a refused document.
      const refusal = zoneFieldRefusal({ ...field, readOnly: undefined }, value)
      if (refusal) {
        errors.push(`The zone "${zone}": ${refusal}`)
        continue
      }
      const choices: unknown[] = Array.isArray(field.choices) ? field.choices : []
      if (
        !isFieldFormula(value) &&
        field.kind === 'choice' &&
        choices.length &&
        !choices.some(
          (choice) =>
            isPlainObject(choice) &&
            typeof choice.name === 'string' &&
            nameKey(choice.name) === nameKey(value as string),
        )
      )
        errors.push(
          `The zone "${zone}" gives ${field.name} "${(value as string).trim()}", which is not one of its choices.`,
        )
    }
  }
  return errors
}

type Loops = readonly (readonly PdfMeasureVertex[])[]

interface FilledPart {
  outer: Point2[]
  holes: Point2[][]
}

const partsCache = new WeakMap<Loops, FilledPart[]>()

/** A region's filled parts as straight-edged polygons (bulges flattened), cached per loops array. */
function filledParts(loops: Loops): FilledPart[] {
  let parts = partsCache.get(loops)
  if (!parts) {
    const flat = loops.map((loop) => flattenVertices(loop, true))
    parts = regionFilledParts(loops).map((part) => ({
      outer: flat[part.outer],
      holes: part.holes.map((hole) => flat[hole]),
    }))
    partsCache.set(loops, parts)
  }
  return parts
}

/** Whether two filled parts share area: their outlines overlap and neither lies in a hole of the other. */
function partsOverlap(a: FilledPart, b: FilledPart): boolean {
  if (!polygonsOverlap(a.outer, b.outer)) return false
  if (a.holes.some((hole) => polygonInside(b.outer, hole))) return false
  if (b.holes.some((hole) => polygonInside(a.outer, hole))) return false
  return true
}

/**
 * Whether two regions (zones' loops) share area: a piece of their intersection larger than
 * `PDF_ZONES.overlapAreaMm2` and wider than `PDF_ZONES.borderSnapMm`. Touching borders, and the
 * hair's overlap of borders traced over one line, do not count (the zone split folds such slivers).
 * When the overlay fails, the outlines' overlap decides.
 */
function regionsOverlap(a: Loops, b: Loops): boolean {
  if (regionIssues(a).length || regionIssues(b).length) return false
  const pa = filledParts(a)
  const pb = filledParts(b)
  if (!pa.some((x) => pb.some((y) => partsOverlap(x, y)))) return false
  const pieces = regionOverlapsThatCount(a, b)
  return pieces === null || pieces.length > 0
}

const nameKey = (name: string) => name.trim().toLowerCase()

/**
 * Why `loops` giving `zoneFields` (values by field id) cannot be a zone on `pageId` (Draw zone's
 * check before it hands the zone over): the region's first issue, the overlap message (a zone that
 * gives a value of one of its choice fields or Repeat overlaps it), or a choice value taken on the
 * page; null when it can. No field: the document has none yet (only the region is checked).
 * `exceptId`: the zone itself, when an edit is checked.
 */
export function zonePlacementRefusal(
  zones: readonly PdfZoneMarkup[],
  zoneFields: Readonly<PdfFieldPlaceValues>,
  pageId: string,
  loops: Loops,
  exceptId?: string,
): string | null {
  const issue = regionIssues(loops)[0]
  if (issue) return issue
  const others = zones.filter((zone) => zone.id !== exceptId && zone.pageId === pageId)
  for (const [fieldId, value] of Object.entries(zoneFields)) {
    const ofField = others.filter((zone) => zoneGives(zone, fieldId))
    if (
      zoneOverlapRefused(fieldId, value) &&
      ofField.some((zone) => regionsOverlap(zone.geometry.loops, loops))
    )
      return ZONES_OVERLAP_MESSAGE
    // A choice's name is unique on its page within its field; numbers and yes/no may repeat.
    if (typeof value !== 'string') continue
    const wanted = nameKey(value)
    if (
      ofField.some((zone) => {
        const held = zoneFieldValueOf(zone, fieldId)
        return typeof held === 'string' && nameKey(held) === wanted
      })
    )
      return zoneNameTakenMessage(value.trim())
  }
  return null
}

/**
 * The rules among a document's zone markups (each otherwise valid), per field and page: unique
 * choice values, no overlap among the zones that give a value of a choice field or Repeat
 * (`zoneOverlapRefused`: zones of a number field may overlap, so documents the upgrade merged never
 * fail to open). One message per broken pair or value (a pair sharing several fields once).
 */
function zoneMarkupRuleErrors(zones: readonly PdfZoneMarkup[]): string[] {
  const errors: string[] = []
  const names = new Set<string>()
  const groups = new Map<string, PdfZoneMarkup[]>()
  for (const zone of zones)
    for (const [fieldId, value] of Object.entries(zone.zoneFields ?? {})) {
      const key = `${fieldId}\n${zone.pageId}`
      if (typeof value === 'string') {
        const named = `${key}\n${nameKey(value)}`
        if (names.has(named)) errors.push(zoneNameTakenMessage(value.trim()))
        names.add(named)
      }
      // Zones of a number field may overlap (the smallest holding a part gives it its value).
      if (!zoneOverlapRefused(fieldId, value)) continue
      const group = groups.get(key)
      if (group) group.push(zone)
      else groups.set(key, [zone])
    }
  const pairs = new Set<string>()
  for (const group of groups.values())
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) {
        const pair = `${group[i].id}\n${group[j].id}`
        if (pairs.has(pair)) continue
        pairs.add(pair)
        if (regionsOverlap(group[i].geometry.loops, group[j].geometry.loops))
          errors.push(ZONES_OVERLAP_MESSAGE)
      }
  return errors
}

/** Whether a raw markup is a zone that can be checked against the others. */
function isCheckableZone(markup: unknown): markup is PdfZoneMarkup {
  if (!isPlainObject(markup) || markup.kind !== 'zone') return false
  const geometry = markup.geometry
  const zoneFields = markup.zoneFields
  return (
    isPlainObject(zoneFields) &&
    Object.keys(zoneFields).length > 0 &&
    Object.values(zoneFields).every(isZoneFieldValue) &&
    typeof markup.pageId === 'string' &&
    isPlainObject(geometry) &&
    Array.isArray(geometry.loops) &&
    geometry.loops.every(
      (loop: unknown) =>
        Array.isArray(loop) &&
        loop.length >= 2 &&
        loop.every((v: unknown) => isPlainObject(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y)),
    ) &&
    !regionIssues(geometry.loops as PdfMeasureVertex[][]).length
  )
}

/**
 * The errors of a document's zone sets and of the rules among its zone markups; `listColumns` the
 * Markups List's setup (a zone column must name a set); `fields` the document's field list
 * (`records.fields`), against which the zones' values are checked (absent: not checked against it,
 * `zoneFieldValueErrors`). Empty when valid.
 */
export function zoneRecordErrors(
  sets: unknown,
  markups: unknown,
  listColumns: unknown,
  fields?: unknown,
): string[] {
  const errors: string[] = []
  const setIds = new Set<string>()
  const properties = new Map<string, Map<string, PdfZoneProperty>>()
  if (!Array.isArray(sets)) errors.push('A PDF document needs its zone set list.')
  else {
    const names = new Set<string>()
    for (const set of sets as unknown[]) {
      if (!isPlainObject(set)) {
        errors.push('A zone set must be an object.')
        continue
      }
      errors.push(
        ...unsupportedKeys(set, SET_KEYS).map(
          (key) => `A zone set has an unsupported field "${key}".`,
        ),
        ...templateLinkErrors(set.templateLink, 'A zone set'),
      )
      if (!isSafeId(set.id)) errors.push('A zone set needs a valid id.')
      else if (setIds.has(set.id)) errors.push(`The zone set id "${set.id}" is repeated.`)
      else setIds.add(set.id)
      if (!isNonBlankText(set.name)) errors.push('A zone set needs a name.')
      else if (names.has(nameKey(set.name)))
        errors.push(`The zone set name "${set.name}" is repeated.`)
      else names.add(nameKey(set.name))
      if (!isFiniteNumber(set.order)) errors.push('A zone set needs its order.')
      // ET2 (schema 30): what the set's values are given to.
      if (set.appliesTo !== undefined && !PDF_ZONE_SET_APPLIES_TO.includes(set.appliesTo as never))
        errors.push(`The zone set "${String(set.name)}" applies to objects, edges or both.`)
      const valid = new Map<string, PdfZoneProperty>()
      if (set.properties !== undefined)
        errors.push(...propertyErrors(set.properties, String(set.name), valid))
      if (set.values !== undefined)
        errors.push(...categoryValueErrors(set.values, String(set.name), valid))
      if (set.byView !== undefined) errors.push(...byViewErrors(set.byView, String(set.name)))
      if (set.severalValues !== undefined && set.severalValues !== true)
        errors.push(
          `The zone set "${String(set.name)}" saves several values as true, or not at all.`,
        )
      // TK28 (schema 71). An id may name no folder: a member PDF holds the project's list and only
      // the folders it shows, and a set keeps its last family's id when that family is deleted.
      if (
        set.usedBy !== undefined &&
        (!Array.isArray(set.usedBy) ||
          !set.usedBy.every(isSafeId) ||
          new Set(set.usedBy).size !== set.usedBy.length)
      )
        errors.push(`The zone set "${String(set.name)}" saves Used by as a list of family ids.`)
      if (isSafeId(set.id) && !properties.has(set.id)) properties.set(set.id, valid)
    }
  }
  if (Array.isArray(markups)) {
    errors.push(...zoneMarkupRuleErrors((markups as unknown[]).filter(isCheckableZone)))
    errors.push(...zoneFieldValueErrors(markups as unknown[], fields))
  }
  if (isPlainObject(listColumns) && Array.isArray(listColumns.columns))
    for (const column of listColumns.columns as unknown[]) {
      const setId =
        isPlainObject(column) && typeof column.id === 'string' ? zoneColumnSetIdOf(column.id) : null
      if (setId !== null && !setIds.has(setId))
        errors.push('A Zone column of the Markups List needs a zone set of the document.')
    }
  return errors
}

/** The zone set ids of a raw set list (for the markups' references). */
export function zoneSetIdsOf(sets: unknown): Set<string> {
  const ids = new Set<string>()
  if (Array.isArray(sets))
    for (const set of sets as unknown[]) if (isPlainObject(set) && isSafeId(set.id)) ids.add(set.id)
  return ids
}
