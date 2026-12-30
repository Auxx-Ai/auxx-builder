/**
 * Tests only: small stand-ins for the takeoff-fields functions other streams build (H's field list,
 * A's resolver), so the bar's tests run on their own (`vi.mock(…, () => import(…))`). They follow
 * the contract's words, not every rule: Used by against the families as given, the one order as
 * item, hand, condition default, family default, field default. Not imported by app code.
 */
import { folderChain } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import {
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldContext,
  type PdfFieldDefault,
  type PdfFieldPart,
  type PdfFieldResolved,
  type PdfFieldValue,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfMarkup } from '../model/markup'

type Records = Pick<PdfDocument, 'records'>

const usedBy = (list: readonly string[] | undefined, families: readonly string[]) =>
  !list?.length || !families.length || list.some((id) => families.includes(id))

export function fieldsInContext(document: Records, context: PdfFieldContext): PdfField[] {
  const listed = [...(document.records.fields ?? [])]
    .filter((field) => usedBy(field.usedBy, context.familyIds))
    .filter((field) =>
      context.target === 'edges'
        ? field.appliesTo === 'edges' || field.appliesTo === 'both'
        : field.appliesTo !== 'edges' && !(context.target === 'zone' && field.drawingReads),
    )
    .sort((a, b) => a.order - b.order)
  // With the measures, Repeat too (objects only); the measures themselves are left out here.
  return context.measures && context.target === 'objects'
    ? [...listed, REPEAT_FIELD as PdfField]
    : listed
}

/** Every field's value of a part (`fieldValue` per field of the list, and Repeat). */
export function fieldValuesOfPart(
  document: Records,
  markup: PdfMarkup,
  part?: PdfFieldPart,
): Record<string, PdfFieldResolved> {
  const ids = [...(document.records.fields ?? []).map((field) => field.id), REPEAT_FIELD_ID]
  return Object.fromEntries(ids.map((id) => [id, fieldValue(document, markup, id, part)]))
}

/** No zones in the tests: never split. */
export const fieldSplit = (): [] => []

export const choicesInContext = (
  _document: Records,
  field: PdfField,
  context: PdfFieldContext,
): PdfFieldChoice[] =>
  (field.choices ?? []).filter((choice) => usedBy(choice.usedBy, context.familyIds))

export function fieldContextOf(
  document: Records,
  markups: readonly PdfMarkup[],
  target: PdfFieldContext['target'],
): PdfFieldContext {
  const familyIds = markups.flatMap((markup) => {
    const typeId = 'typeId' in markup ? markup.typeId : undefined
    const folderId = document.records.measurementTypes.find((type) => type.id === typeId)?.folderId
    return folderId ? [folderId] : []
  })
  return { familyIds, kinds: markups.map((markup) => markup.kind), target }
}

export const fieldReachesMarkup = (): boolean => true

export const fieldOf = (document: Records, fieldId: string): PdfField | undefined =>
  fieldId === REPEAT_FIELD_ID
    ? (REPEAT_FIELD as PdfField)
    : document.records.fields?.find((field) => field.id === fieldId)

export function conditionFieldDefault(
  document: Records,
  typeId: string,
  fieldId: string,
): { default: PdfFieldDefault; from: 'condition' | 'family' } | null {
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  const own = type?.fieldDefaults?.[fieldId]
  if (own) return { default: own, from: 'condition' }
  for (const folder of folderChain(document.records.takeoffFolders, type?.folderId)) {
    const given = folder.family?.fieldDefaults?.[fieldId]
    if (given) return { default: given, from: 'family' }
  }
  return null
}

/** The one order, short: item, hand (or the edge's own), condition, family, field default. */
export function fieldValue(
  document: Records,
  markup: PdfMarkup,
  fieldId: string,
  part?: PdfFieldPart,
): PdfFieldResolved {
  const field = fieldOf(document, fieldId)
  const levels: { value: PdfFieldValue | undefined; origin: PdfFieldResolved['origin'] }[] = []
  if (part?.pointIndex !== undefined && markup.kind === 'measure-count') {
    const groupId = markup.geometry.itemGroupIds?.[part.pointIndex]
    const group = markup.geometry.itemGroups?.find((each) => each.id === groupId)
    levels.push({ value: group?.fields?.[fieldId], origin: 'item' })
  }
  if (part?.edge && (markup.kind === 'measure-area' || markup.kind === 'measure-perimeter')) {
    const vertex = markup.geometry.loops[part.edge.chain]?.[part.edge.segment]
    levels.push({ value: vertex?.fields?.[fieldId], origin: 'item' })
  }
  levels.push({ value: 'fields' in markup ? markup.fields?.[fieldId] : undefined, origin: 'hand' })
  const typeId = 'typeId' in markup ? markup.typeId : undefined
  const given = typeId ? conditionFieldDefault(document, typeId, fieldId) : null
  if (given?.default.kind === 'constant')
    levels.push({ value: given.default.value, origin: given.from })
  if (field?.default?.kind === 'constant')
    levels.push({ value: field.default.value, origin: 'default' })
  const held = levels.filter((level) => level.value !== undefined)
  const [first, second] = held
  if (!first) return { fieldId, value: null, origin: null }
  return {
    fieldId,
    value: first.value!,
    origin: first.origin,
    ...(second ? { below: { value: second.value!, origin: second.origin } } : {}),
  }
}

const ORIGIN_TEXTS: Record<string, string> = {
  item: 'This item’s own',
  hand: 'Set by hand',
  zone: 'From zone',
  view: 'From the view',
  condition: 'Condition default',
  family: 'Family default',
  default: 'Field default',
  drawing: '(drawing)',
}

/** As the resolver's (F26, F29): the rows read a mark for every value. */
export function fieldSourceMark(
  resolved: PdfFieldResolved,
  field: Pick<PdfField, 'readOnly'> | null | undefined,
) {
  if (resolved.origin === 'drawing') return 'drawing'
  if (field?.readOnly) return 'lock'
  if (resolved.origin === 'item' || resolved.origin === 'hand') return 'hand'
  if (resolved.origin === 'zone' || resolved.origin === 'view') return 'place'
  return resolved.formula !== undefined ? 'formula' : null
}

export function mixedSourceMark(
  resolveds: readonly PdfFieldResolved[],
  field: Pick<PdfField, 'readOnly'> | null | undefined,
) {
  const marks = new Set(resolveds.map((resolved) => fieldSourceMark(resolved, field)))
  return marks.size <= 1 ? (marks.values().next().value ?? null) : { count: marks.size }
}

export const fieldOriginText = (_document: Records, resolved: PdfFieldResolved): string =>
  resolved.origin ? ORIGIN_TEXTS[resolved.origin]! : '(No value)'

export function fieldValueText(
  _document: Records,
  _fieldId: string,
  value: PdfFieldValue | null,
): string {
  if (value === null) return '(No value)'
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

export const documentFormat = () => ({})

export const fieldShownUnit = (_document: Records, field: PdfField): { kind: 'length' } | null =>
  field.kind === 'length' ? { kind: 'length' } : null
