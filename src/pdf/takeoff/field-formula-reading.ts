/**
 * What a setup row's formula works out to: over the objects the row's level reaches, the one value
 * they agree on or a range (`formulaReadingOf`). Every value comes from the resolver, for the row's
 * own formula whatever a stronger level gives an object. A row computes this memoized on the
 * document's records, not on a keystroke.
 */
import { isFieldNames } from '../model/field'
import {
  type FormulaReading,
  type FormulaResult,
  formulaReadingOf,
  NO_FORMULA_READING,
} from '../../ui/formula-field/formula-reading'
import { folderChain } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import { isFieldFormula, type PdfFieldPart, type PdfFieldValue } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { zoneFieldValueOf } from '../model/zone'
import { fieldNameKey } from './field-list'
import {
  conditionFieldDefault,
  fieldDefinition,
  fieldFormulaValue,
  fieldShownUnit,
  fieldSplit,
  fieldValue,
  fieldValueText,
} from './field-values'
import { isTakeoffMarkup } from './zone-split'

type Read = Pick<PdfDocument, 'records' | 'pages'>

/** The objects a row's formula is for. */
export type FieldFormulaReach =
  /** A condition's default: the condition's objects. */
  | { kind: 'condition'; typeId: string }
  /** A family's default: the objects of its conditions with no nearer default. */
  | { kind: 'family'; folderId: string }
  /** A field's default: the objects it reaches with no condition's or family's default. */
  | { kind: 'field' }
  /** What a choice brings: the objects holding the choice. */
  | { kind: 'choice'; fieldId: string; choice: string }

const typeIdOf = (markup: PdfMarkup): string | undefined =>
  'typeId' in markup ? markup.typeId : undefined

/** The takeoff objects `reach` covers for field `fieldId`. */
export function fieldFormulaObjects(
  document: Read,
  fieldId: string,
  reach: FieldFormulaReach,
): PdfMarkup[] {
  const objects = document.records.markups.filter(isTakeoffMarkup) as PdfMarkup[]
  switch (reach.kind) {
    case 'condition':
      return objects.filter((markup) => typeIdOf(markup) === reach.typeId)
    case 'family': {
      const { measurementTypes, takeoffFolders } = document.records
      const covered = new Set(
        measurementTypes
          .filter((type) => {
            if (type.fieldDefaults?.[fieldId]) return false
            const chain = folderChain(takeoffFolders, type.folderId)
            const at = chain.findIndex((folder) => folder.id === reach.folderId)
            return (
              at >= 0 &&
              !chain.slice(0, at).some((folder) => folder.family?.fieldDefaults?.[fieldId])
            )
          })
          .map((type) => type.id),
      )
      return objects.filter((markup) => covered.has(typeIdOf(markup) ?? ''))
    }
    case 'field':
      return objects.filter((markup) => {
        const typeId = typeIdOf(markup)
        return !typeId || !conditionFieldDefault(document, typeId, fieldId)
      })
    case 'choice': {
      const wanted = fieldNameKey(reach.choice)
      return objects.filter((markup) => {
        const { value } = fieldValue(document, markup, reach.fieldId)
        const held = isFieldNames(value) ? value : typeof value === 'string' ? [value] : []
        return held.some((name) => fieldNameKey(name) === wanted)
      })
    }
  }
}

/** How the values of formula `text` read: in the field's unit, or the one the formula works out to. */
function readingText(document: Read, fieldId: string, text: string, typeId?: string) {
  const field = fieldDefinition(document, fieldId)
  const shown = field && fieldShownUnit(document, field, text, typeId)
  return (value: PdfFieldValue) => fieldValueText(document, fieldId, value, shown)
}

/** Formula `text` of field `fieldId` over `objects`. */
export function fieldFormulaReading(
  document: Read,
  fieldId: string,
  text: string,
  objects: readonly PdfMarkup[],
): FormulaReading {
  return formulaReadingOf(
    objects.map((markup) => fieldFormulaValue(document, markup, fieldId, text)),
    readingText(document, fieldId, text, objects[0] && typeIdOf(objects[0])),
  )
}

/** The reading of formula `text` for `reach`, or none with nothing to read it over. */
export function fieldFormulaReadingOf(
  document: Read,
  fieldId: string,
  text: string,
  reach: FieldFormulaReach | undefined,
): FormulaReading {
  if (!reach || !text.trim()) return NO_FORMULA_READING
  return fieldFormulaReading(document, fieldId, text, fieldFormulaObjects(document, fieldId, reach))
}

/** The parts of objects that lie in `zone`, for what a formula of `fieldId` reads per part (F6). */
function partsInZone(
  document: Read,
  zone: PdfZoneMarkup,
  fieldId: string,
): { markup: PdfMarkup; part: PdfFieldPart }[] {
  return document.records.markups
    .filter((markup) => markup.pageId === zone.pageId && isTakeoffMarkup(markup))
    .flatMap((markup) =>
      fieldSplit(document, markup, [fieldId])
        .filter(({ part }) => part.zoneIds?.includes(zone.id))
        .map(({ part }) => ({ markup, part })),
    )
}

/**
 * The selected zones' formulas of `fieldId`, each its own text: what it gives the zone alone (F24),
 * or with no result there (it reads an object's measures) what it gives each part inside the zone.
 */
export function zoneFormulaReading(
  document: Read,
  zones: readonly PdfZoneMarkup[],
  fieldId: string,
): FormulaReading {
  const results: FormulaResult<PdfFieldValue>[] = []
  let formula: string | undefined
  for (const zone of zones) {
    const held = zoneFieldValueOf(zone, fieldId)
    if (!isFieldFormula(held)) continue
    formula ??= held.text
    const own = fieldValue(document, zone, fieldId, { zoneIds: [zone.id] })
    if (own.zoneId === zone.id && own.value !== null && !own.error) {
      results.push({ value: own.value })
      continue
    }
    for (const { markup, part } of partsInZone(document, zone, fieldId))
      results.push(fieldFormulaValue(document, markup, fieldId, held.text, part))
  }
  return formulaReadingOf(results, readingText(document, fieldId, formula ?? ''))
}
