/**
 * The takeoff part of the PDF side of the estimate's quantity port (`AgentQuantitySource`,
 * `src/agent/core/quantities.ts`, `ES-Q`), without the drawing elements of a Set
 * (`./quantity-source.ts` adds those: the drawing index, which loads the PDF app's workspace; HL-5
 * reads the takeoff headless with this part alone): a condition's totals narrowed by zones, pages
 * and layers, and the parts of takeoff markups split by zone sets with their zones' property
 * values. Read through the background reader (the PDF on screen, an open PDF or the library, within
 * the call's scope, as every PDF read tool), and summed by the Summary's own functions
 * (`src/pdf/takeoff/quantities.ts`), so the estimate reads what the user sees. Values stay as the
 * Summary keeps them: mm, mm², mm³ or a count.
 *
 * Category sets are the choice fields (a set became the choice field of its id): every part carries
 * its value of each with its origin (`categories`, read from its `fields`), and `conditions` lists
 * each with its choices and their swatches (`zoneSets`) beside the field list (`fields`) and each
 * family's hidden field columns (`hiddenFields`).
 *
 * Takeoff fields: every part carries its value of each field that reaches its family, measures and
 * Repeat included, with its origin (`fields`), and the Repeat factor its quantities and measures
 * already carry (`repeat`, absent for 1). `markupParts` splits by the choice fields asked
 * (`fieldIds`) and always by every copies field (Levels: a part per value, each a whole copy at its
 * own Repeat), each place a zone entry of its own, so ×9 at two levels is two parts of ×9 that add
 * up to 18.
 *
 * Inputs per markup: every part carries its markup's value of each input field of its condition
 * with its origin (`inputs`), and its number, length and yes/no inputs as measures by the field's
 * name, so a work item's formula reads them by name; `conditions` lists each condition's fields. A
 * condition's totals (`condition`) leave inputs out: a density summed over objects means nothing. A
 * count whose items hold their own values comes as one object per piece (`countItemPieces`): each
 * group is a part of its own with its own values, its row told apart by an item mark (CI11). The
 * port has no book, so it cannot see a Source: an input never takes a zone's value here. Every part
 * carries its `places`, what a Category property may read on the Estimator's side, and a zone
 * part's property measures are marked `place`.
 *
 * The sheet store (`PS-1` step 2): the takeoff objects, totals, zones and pages come from the
 * target's `SheetQuery` (`./target-query.ts`), never from its records whole: `condition` reads
 * `group` (and `totals`), `conditions` the setup and the objects' markup ids, `markupParts` the
 * objects of the conditions asked for. The document gives the setup and per-markup values.
 *
 * Project scope: a request's `documentId` is the **takeoff scope id**. When
 * `options.projectTakeoff` knows it as a project, the project store's query answers (its setup view
 * gives the setup), never a PDF target: `condition` reads `group` and `totals`, `conditions` the
 * setup and the index's markup references, `markupParts` the index's references and the query's
 * objects (no sheet loads). `narrow.sheetIds` narrows by register sheet (each at its current
 * revision's page; earlier revisions' rows are not listed). Every project answer carries the
 * revision token (`projectRevisionToken`: the setup revision and the involved sheets' record
 * revisions) as its `revisionId` with its parts (`scopeRevision`), says when the query covers the
 * loaded sheets only (`partial`), and flags markups whose alignment failed (`unconfirmed`).
 */
import { categoryKey, orderedFields, type PdfCategoryOrigin, zoneChoiceOf } from '../model/zone'
import {
  fieldOnObjects,
  edgeLengthFieldId,
  holeMeasureOfFieldId,
  isFieldNames,
  isFieldRowsValue,
  isMeasureFieldId,
  MEASURE_FIELD_IDS,
  MEASURE_FIELD_NAMES,
  measureFieldDefinition,
  type PdfField,
  type PdfFieldChain,
  type PdfFieldOrigin,
  type PdfFieldPart,
  type PdfFieldResolved,
  type PdfFieldValue,
  type PdfMeasureFieldKey,
  type PdfRowsVariable,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import { rowsTotalOfFieldId, rowsVariablesOf } from '../model/rows-field'
import {
  conditionFieldDefault,
  fieldSplit,
  fieldValue,
  fieldValueChain,
  fieldValuesOfPart,
} from '../takeoff/field-values'
import { multiplierFactor, portionsMultiplier } from '../takeoff/multiplier'
import { copiesFields, fieldTargetOf, markupAsCopy, type RepeatCopy } from '../takeoff/repeat'
import {
  conditionClassRecord,
  conditionFamilyFolder,
  folderPathName,
  hostConditionIdOf,
  isExtraCondition,
  isFamilyFolder,
  topFamilyFolder,
} from '../model/condition-family'
import {
  blankConditionSizes,
  conditionRequiredFields,
  nameSizeFill,
} from '../model/condition-inputs'
import { isDefaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import {
  type AgentConditionInputField,
  type AgentInputValue,
  type AgentClassRecord,
  type AgentConditionQuantities,
  type AgentFieldChain,
  type AgentMarkupPart,
  type AgentMarkupParts,
  type AgentPartCategory,
  type AgentPartField,
  type AgentPartFieldPart,
  type AgentPartialCoverage,
  type AgentPartInput,
  type AgentPartPlace,
  type AgentQuantitySource,
  type AgentScopeRevision,
  type AgentTakeoffConditionInfo,
  type AgentTakeoffConditions,
  type AgentTakeoffField,
  type AgentTakeoffMeasure,
  type AgentTakeoffQuantityKind,
  type AgentTakeoffRowsVariable,
  type AgentTakeoffTotals,
  type AgentTakeoffValue,
  type AgentZoneNarrowing,
  type AgentZoneOutline,
  projectRevisionToken,
} from '../../agent/core/quantities'
import {
  ITEM_ZONE_SET_ID,
  itemZoneId,
  levelZoneId,
  splitOffFrom,
} from '../../project-records/takeoff-rows'
import { FIXED_INPUT_IDS, isLevelsField, isViewingField } from '../../project-records/fixed-fields'
import {
  HOLE_MEASURE_QUANTITIES,
  holeMeasureName,
  untaggedHoleMeasureName,
} from '../../project-records/hole-measures'
import { countItemPieceOf } from '../model/count-geometry'
import { countItemValueTexts, segmentsName } from '../takeoff/count-item-texts'
import type { PdfDocument } from '../model/document'
import { conditionKindOf, isTakeoffKind, type PdfTakeoffFolder } from '../model/takeoff'
import {
  type ConditionTotals,
  splitObjectByField,
  sumTakeoffQuantities,
  type ZonedObjectQuantities,
} from '../takeoff/quantities'
import type { AgentHostBase } from '../../agent/core/types'
import { sizeInName } from '../commands/family-sizes'
import { withSeamPieces } from '../commands/group-rules'
import { joinSeamParts, seamExtras, type SeamPiece } from '../takeoff/seam-parts'
import type { Measure, ObjectFilter, QueryScope, RecordRef, SheetQuery } from '../store/types'
import { MODEL_TAKEOFF_NAMES, parseRecordValue } from './model-takeoff-plan'
import { targetQuery } from './target-query'
import { queryPartial } from './query-coverage'
import { readTotalInQuery } from '../takeoff/total-reads'
import { conditionsOf } from '../model/takeoff-tree'
import {
  summedFormulaMeasures,
  summedTakeoffMeasures,
  takeoffFormulaMeasures,
  hostConditionMeasures,
  takeoffMeasures,
} from '../takeoff/measures'
import { hostedWorkItemMeasures } from '../takeoff/hosted-work-items'
import type { PdfDocumentReader } from './document-reader-core'
import { resolveMeasurementSettings } from '../measure/chain'
import { setUsedByCondition } from '../model/category'
import { conditionFormulaFields } from '../measure/condition-formulas'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { fieldValueMeasures, markupInputs, measuresUnderRowInputs } from '../takeoff/inputs'
import type { SetToolDeps } from './set-tools'
import {
  type AllowanceTakeoffDeps,
  conditionAllowances,
  withAllowanceMeasures,
} from '../checklist/allowance-takeoff'
import { companyGuidesOf } from '../checklist/owner'
import { documentZones, fieldChoiceColor, zoneDrawColor, zoneFieldsLabel } from '../takeoff/zones'
import { flattenLoop, openZoneScan, withZoneScan } from '../takeoff/zone-split'
import { ambiguousCategoryRef, lookupCategoryRef } from '../../agent/core/category-refs'
import { isCategoryRefRefusal, pdfCategorySetIds } from './category-refs'
import { scenarioReads } from './takeoff-scenario'
import { breakdownField } from '../takeoff/summary'
import { yieldToMain } from '../intake/yield'
import { rowFormulaMeasures } from '../takeoff/row-formulas'

/** How long one slice of a large read holds the thread (ms). */
const READ_SLICE_MS = 40

/**
 * A check to await between the items of a large read: it gives the main thread back once the
 * slice has run `READ_SLICE_MS`, running `around.before` first and `around.after` once back.
 */
const readSlicer = (around?: { before: () => void; after: () => void }) => {
  let sliceEnds = performance.now() + READ_SLICE_MS
  return async (): Promise<void> => {
    if (performance.now() <= sliceEnds) return
    around?.before()
    await yieldToMain()
    around?.after()
    sliceEnds = performance.now() + READ_SLICE_MS
  }
}

/** The allowance rows' reads over the set tools' deps and the reader. */
const allowanceDeps = (sets: SetToolDeps, reader: PdfDocumentReader): AllowanceTakeoffDeps => ({
  projectsContaining: (id) => sets.library.projectsContaining(id),
  readProject: (id) => sets.editor.read(id),
  readDocument: async (id) => {
    const target = await reader.target(null, id).catch(() => null)
    return target && !('refusal' in target) ? target.document : null
  },
  guides: () => companyGuidesOf(sets.library),
})

/**
 * takeoff-fields.md F1, F2, M5: the fields that are a condition's inputs since inputs became
 * fields: those that reach its family (U1) and that it or its family gives a constant default (F5
 * levels 5, 6), or that are required of its family by name; not a choice field that splits rows (a
 * category, F21), an edges-only field, a measure or Repeat. In the list's order.
 */
function conditionInputFields(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMeasurementType,
): PdfField[] {
  const folders = document.records.takeoffFolders
  const family = conditionFamilyFolder(folders, type)?.id
  return orderedFields(
    (document.records.fields ?? []).filter((field) => {
      if (field.kind === 'choice' && field.splitRows) return false
      if (!fieldOnObjects(field)) return false
      // OP20: rows are no input; their totals are measures and the field a column of its own.
      if (field.kind === 'rows') return false
      // The fixed sizes (Thickness, Height, Deduct, Waste) are the condition's sizes, read as measures.
      if (FIXED_FIELD_IDS.has(field.id) || isViewingField(field)) return false
      if (!setUsedByCondition(document, field, type.id)) return false
      const given = conditionFieldDefault(document, type.id, field.id)
      // A formula's number is a measure of its own. A formula's choice that reads something answers
      // a spec per part (F59); one that reads nothing is an implied answer and splits no lines (D14).
      if (given)
        return (
          given.default.kind === 'constant' ||
          (field.kind === 'choice' && given.default.text.includes('['))
        )
      return !!field.required && !!family && !!field.usedBy?.includes(family)
    }),
  )
}

/**
 * A condition's default value of each category (the port's sets) by set id: its or its family's
 * constant default of each choice field that splits rows (F5 levels 5, 6); before the upgrade (no
 * field list), its `categoryDefaults`. Nothing when it has none.
 */
function categoryDefaultsOf(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMeasurementType,
): { categoryDefaults?: Record<string, string> } {
  const out: Record<string, string> = {}
  for (const field of portChoiceFields(document)) {
    const given = conditionFieldDefault(document, type.id, field.id)?.default
    const value = given?.kind === 'constant' ? inputValueOf(given.value) : undefined
    if (typeof value === 'string') out[field.id] = value
  }
  return Object.keys(out).length ? { categoryDefaults: out } : {}
}

/** A field's constant value as an input holds it (`AgentInputValue`); undefined for none. */
function inputValueOf(value: PdfFieldValue | null | undefined): AgentInputValue | undefined {
  if (value === null || value === undefined) return undefined
  if (isFieldRowsValue(value) && !isFieldNames(value)) return undefined
  if (isFieldNames(value)) return value[0]
  return value as AgentInputValue
}

/** A field as the port lists it among a condition's inputs (`AgentConditionInputField`). */
function portInputField(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMeasurementType,
  field: PdfField,
): AgentConditionInputField {
  const given = conditionFieldDefault(document, type.id, field.id)
  const value = given?.default.kind === 'constant' ? inputValueOf(given.default.value) : undefined
  return {
    id: field.id,
    name: field.name,
    kind: field.kind as AgentConditionInputField['kind'],
    ...(field.kind === 'choice'
      ? { choices: (field.choices ?? []).map((choice) => choice.name) }
      : {}),
    ...(value !== undefined ? { default: value } : {}),
    ...(field.required ? { required: true } : {}),
  }
}

/** A condition's inputs a variable can read (fields since schema 75). */
const linkedFields = (document: Pick<PdfDocument, 'records'>, type: PdfMeasurementType) =>
  conditionInputFields(document, type).map((field) => portInputField(document, type, field))

const FIXED_FIELD_IDS: ReadonlySet<string> = new Set(Object.values(FIXED_INPUT_IDS))

const TAKEOFF_QUANTITIES = new Set<string>(['length', 'area', 'wall-area', 'volume', 'count'])

/** The totals' quantity columns as the port writes them (angles left out). */
function valuesOf(totals: ConditionTotals): AgentTakeoffValue[] {
  return Object.values(totals.quantities)
    .filter((total) => TAKEOFF_QUANTITIES.has(total.def.quantity))
    .map((total) => ({
      number: total.def.number,
      label: total.def.label,
      quantity: total.def.quantity as AgentTakeoffQuantityKind,
      value: total.value,
      withWaste: total.withWaste,
      text: total.text,
    }))
}

/**
 * The zone names to keep per set for `refs`, or the refusal. A zone that is gone reads its saved
 * value name (`name`, estimate schema 14): the value's other zones still narrow.
 */
function zoneNames(
  document: PdfDocument,
  query: SheetQuery,
  refs: readonly AgentZoneNarrowing[],
): Map<string, Set<string>> | { refusal: string } {
  const bySet = new Map<string, Set<string>>()
  if (!refs.length) return bySet
  const zones = new Map(query.zones().map((zone) => [zone.id, zone]))
  for (const ref of refs) {
    // C1: the set (a choice field since takeoff-fields.md F2, by the set's id) by id, name or id
    // prefix; one that is gone keeps its saved id.
    const found = lookupCategoryRef(choiceFieldsOf(document), ref.setId)
    if ('ambiguous' in found)
      return {
        refusal: ambiguousCategoryRef(ref.setId, found.ambiguous, 'choice fields'),
      }
    const set = 'found' in found ? found.found : null
    const setId = set?.id ?? ref.setId
    const zone = zones.get(ref.zoneId)
    const name = zone && zone.setId === setId ? zone.name : ref.name
    if (name === undefined)
      return {
        refusal: `There is no zone "${ref.zoneId}" of the field "${set?.name ?? ref.setId}".`,
      }
    const names = bySet.get(setId) ?? new Set<string>()
    names.add(name)
    bySet.set(setId, names)
  }
  return bySet
}

/** A value record's template id as a field; nothing for a project's own value. */
const templateIdOf = (record: { templateId?: string } | undefined) =>
  record?.templateId ? { templateId: record.templateId } : {}

/** Every choice field of the project's list in its order: what a zone narrowing may name. */
const choiceFieldsOf = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  orderedFields((document.records.fields ?? []).filter((field) => field.kind === 'choice'))

/**
 * The port's sets (a category set became the choice field of its id), which a binding splits by:
 * the choice fields whose "Split rows by this" is on (F21), in the list's order. A former choice
 * input (off) is a part's field, not a category of the estimate.
 */
const portChoiceFields = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  choiceFieldsOf(document).filter((field) => field.splitRows)

/**
 * F7: the fields the choices of `field` bring (a former set's properties), in the list's order:
 * what a Source may read of a place by name.
 */
function broughtFields(document: Pick<PdfDocument, 'records'>, field: PdfField): PdfField[] {
  const ids = new Set((field.choices ?? []).flatMap((choice) => Object.keys(choice.brings ?? {})))
  if (!ids.size) return []
  return orderedFields((document.records.fields ?? []).filter((each) => ids.has(each.id)))
}

/**
 * A brought field's name as a property of `field`: the upgrade told a property apart from a field
 * of its own name by its set's ("Clear height (Clear height)", M2), which within its set says
 * nothing, so the property keeps the name a Source has read it by.
 */
function propertyName(field: PdfField, brought: PdfField): string {
  const suffix = ` (${field.name})`
  return brought.name.endsWith(suffix) && brought.name.length > suffix.length
    ? brought.name.slice(0, -suffix.length)
    : brought.name
}

/**
 * The number and length properties of the places a part was split by, as measures marked `place` (a
 * zone part's Clear height), each name once; the zones' own, else what their value brings
 * (`placeProperties`).
 */
function placeMeasures(
  document: Pick<PdfDocument, 'records'>,
  places: readonly { setId: string; values: Readonly<Record<string, number | string>> }[],
): AgentTakeoffMeasure[] {
  const out: AgentTakeoffMeasure[] = []
  const seen = new Set<string>()
  for (const place of places) {
    const field = document.records.fields?.find((each) => each.id === place.setId)
    if (!field) continue
    for (const brought of broughtFields(document, field)) {
      if (brought.kind !== 'number' && brought.kind !== 'length') continue
      const name = propertyName(field, brought)
      const value = place.values[name]
      if (typeof value !== 'number' || seen.has(categoryKey(name))) continue
      seen.add(categoryKey(name))
      out.push({ name, quantity: brought.kind, value, place: true })
    }
  }
  return out
}

/** A brought value as a place property holds it (a number, a length in mm, or a name). */
function propertyValue(value: unknown): number | string | undefined {
  if (typeof value === 'number' || typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  return undefined
}

/** What choice `name` of `field` brings, by the brought field's name (F7). */
function choiceProperties(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  name: string | null,
): Record<string, number | string> {
  const out: Record<string, number | string> = {}
  if (name === null) return out
  const choice = field.choices?.find((each) => categoryKey(each.name) === categoryKey(name))
  for (const brought of broughtFields(document, field)) {
    const value = propertyValue(choice?.brings?.[brought.id])
    if (value !== undefined) out[propertyName(field, brought)] = value
  }
  return out
}

/**
 * A place's property values by name: for each field the choices of `field` bring, the part's value
 * when that choice brought it or the place's zone holds it itself (a zone's own over its value's),
 * else what the place's choice brings.
 */
function placeProperties(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  place: { name: string | null; zoneId: string | null },
  resolved: Readonly<Record<string, PdfFieldResolved>>,
): Record<string, number | string> {
  const out = choiceProperties(document, field, place.name)
  for (const brought of broughtFields(document, field)) {
    const value = resolved[brought.id]
    if (!value || value.notUsed) continue
    const fromPlace =
      value.broughtBy?.fieldId === field.id ||
      (!!place.zoneId && value.origin === 'zone' && value.zoneId === place.zoneId)
    const held = fromPlace ? propertyValue(value.value) : undefined
    if (held !== undefined) out[propertyName(field, brought)] = held
  }
  return out
}

/** A field of the list as the port writes it (F1, F20, F21): what the workbook reads of it. */
/**
 * F5 levels 5 and 6: the constant defaults condition `typeId` gives its objects, its own over its
 * family's, by field id (`AgentTakeoffConditionInfo.fieldDefaults`); empty with none.
 */
function conditionDefaultsOf(document: PdfDocument, typeId: string) {
  const out: NonNullable<AgentTakeoffConditionInfo['fieldDefaults']> = {}
  for (const field of document.records.fields ?? []) {
    const held = conditionFieldDefault(document, typeId, field.id)
    // A hand row holds no rows (OP14), and what a default's rows come to is the objects' measures.
    if (held?.default.kind === 'constant' && field.kind !== 'rows')
      out[field.id] = {
        value: structuredClone(held.default.value) as string | number | boolean | string[],
        origin: held.from,
      }
  }
  return Object.keys(out).length ? { fieldDefaults: out } : {}
}

/** A Rows field's variable as the port writes it (OP21). */
const portRowsVariable = (variable: PdfRowsVariable): AgentTakeoffRowsVariable => ({
  id: variable.id,
  name: variable.name,
  kind: variable.kind,
  ...(variable.total ? { total: true as const } : {}),
  ...(variable.quantity ? { quantity: variable.quantity } : {}),
  ...(variable.unit ? { unit: variable.unit } : {}),
  ...(variable.default?.kind === 'formula' ? { defaultFormula: variable.default.text } : {}),
  ...(variable.choices
    ? { choices: variable.choices.map((choice) => ({ name: choice.name })) }
    : {}),
})

function portField(field: PdfField): AgentTakeoffField {
  return {
    id: field.id,
    name: field.name,
    kind: field.kind as AgentTakeoffField['kind'],
    order: field.order,
    ...(field.templateLink ? { templateId: field.templateLink.templateId } : {}),
    ...(field.unit ? { unit: field.unit } : {}),
    ...(field.quantity ? { quantity: field.quantity } : {}),
    ...(field.default?.kind === 'formula' ? { defaultFormula: field.default.text } : {}),
    ...(field.kind === 'rows' ? { variables: rowsVariablesOf(field).map(portRowsVariable) } : {}),
    ...(field.choices
      ? {
          choices: field.choices.map((choice) => ({
            // WE30: a work item's Cost under names its hosts by choice id.
            id: choice.id,
            name: choice.name,
            ...(choice.usedBy?.length ? { usedBy: [...choice.usedBy] } : {}),
          })),
        }
      : {}),
    ...(field.several ? { several: field.several } : {}),
    ...(field.appliesTo ? { appliesTo: field.appliesTo } : {}),
    ...(field.drawingReads ? { drawingReads: true as const } : {}),
    ...(field.splitRows ? { splitRows: true as const } : {}),
    ...(field.usedBy?.length ? { usedBy: [...field.usedBy] } : {}),
    ...(field.required ? { required: true as const } : {}),
    ...(field.readOnly ? { readOnly: true as const } : {}),
    ...(field.workItem ? { workItem: structuredClone(field.workItem) } : {}),
  }
}

const zoneLabelsRead = new WeakMap<PdfDocument, Map<string, string>>()

/** Each zone's label by id ("Podium · Pour 3", `zoneFieldsLabel`), read once per document. */
function zoneLabels(document: PdfDocument): Map<string, string> {
  let labels = zoneLabelsRead.get(document)
  if (!labels) {
    labels = new Map(
      documentZones(document).map((zone) => [zone.id, zoneFieldsLabel(document, zone)]),
    )
    zoneLabelsRead.set(document, labels)
  }
  return labels
}

/** The label of the zone that gave a value (F5: "From zone Podium"); undefined: another origin. */
const zoneOfValue = (
  labels: ReadonlyMap<string, string>,
  resolved: Pick<PdfFieldResolved, 'origin' | 'zoneId'>,
): string | undefined =>
  resolved.origin === 'zone' && resolved.zoneId ? labels.get(resolved.zoneId) : undefined

/**
 * F6: the pieces of an uncut markup across zones that give a field different values, by field id,
 * each with its share of the markup and the zone's label. Only the fields that do not split rows
 * (number, length and yes/no; Repeat is the part's `repeat`) and whose pieces differ are listed:
 * the workbook's cell reads Mixed.
 */
function mixedFieldParts(
  document: PdfDocument,
  markup: PdfMarkup,
  resolved: Readonly<Record<string, PdfFieldResolved>>,
): Map<string, AgentPartFieldPart[]> {
  const out = new Map<string, AgentPartFieldPart[]>()
  const ids = Object.values(resolved)
    .filter(
      (value) =>
        !value.notUsed &&
        !isMeasureFieldId(value.fieldId) &&
        value.fieldId !== REPEAT_FIELD_ID &&
        document.records.fields?.find((field) => field.id === value.fieldId)?.kind !== 'choice',
    )
    .map((value) => value.fieldId)
  if (!ids.length) return out
  const split = fieldSplit(document, markup, ids)
  if (split.length < 2) return out
  const labels = zoneLabels(document)
  for (const id of ids) {
    const byValue = new Map<string, AgentPartFieldPart & { share: number }>()
    for (const piece of split) {
      const value = piece.values[id]
      if (!value) continue
      const zone = zoneOfValue(labels, value)
      const key = JSON.stringify([value.value, value.origin, zone ?? null])
      const held = byValue.get(key)
      if (held) held.share += piece.share
      else
        byValue.set(key, {
          value: value.value as AgentPartFieldPart['value'],
          origin: value.origin,
          share: piece.share,
          ...(zone ? { zone } : {}),
        })
    }
    const parts = [...byValue.values()]
    if (new Set(parts.map((part) => JSON.stringify(part.value))).size > 1)
      out.set(
        id,
        parts.map((part) => ({
          ...part,
          share: Number(part.share.toFixed(6)),
        })),
      )
  }
  return out
}

/**
 * A part's value in every category set and its place there, read from its field values (`fields`):
 * a set is the choice field of its id, so every choice field is listed, those that split rows (F21)
 * among them, so a bid's passes split as the workbook's rows do. A choice brings no properties:
 * those are fields of their own (`fields`).
 */
function partCategories(
  document: PdfDocument,
  markup: PdfMarkup,
  fields: readonly AgentPartField[] | null,
  resolved: Readonly<Record<string, PdfFieldResolved>>,
): { categories: AgentPartCategory[]; places: AgentPartPlace[] } {
  const categories: AgentPartCategory[] = []
  const places: AgentPartPlace[] = []
  for (const field of portChoiceFields(document)) {
    // TK28, U1: the field does not reach this object's family, so a Source reads nothing of it.
    if (!setUsedByCondition(document, field, 'typeId' in markup ? markup.typeId : undefined)) {
      categories.push({
        setId: field.id,
        setName: field.name,
        value: null,
        origin: null,
        notUsed: true,
      })
      continue
    }
    const cell = fields?.find((entry) => entry.fieldId === field.id)
    const held = cell?.value
    const names = isFieldNames(held) ? held : typeof held === 'string' ? [held] : []
    const value = names[0] ?? null
    const origin = value !== null && cell?.origin ? PLACE_ORIGINS[cell.origin] : null
    const mixed = names.length > 1 && !isLevelsField(field) ? { mixed: true as const } : {}
    categories.push({
      setId: field.id,
      setName: field.name,
      value,
      origin,
      ...mixed,
    })
    const valueTemplateId =
      value === null
        ? undefined
        : field.choices?.find((choice) => categoryKey(choice.name) === categoryKey(value))
            ?.templateId
    places.push({
      setId: field.id,
      setName: field.name,
      ...(field.templateLink ? { templateId: field.templateLink.templateId } : {}),
      value,
      ...(valueTemplateId ? { valueTemplateId } : {}),
      origin,
      ...mixed,
      properties: mixed.mixed
        ? {}
        : placeProperties(
            document,
            field,
            {
              name: value,
              zoneId: cell?.origin === 'zone' ? (resolved[field.id]?.zoneId ?? null) : null,
            },
            resolved,
          ),
    })
  }
  return { categories, places }
}

/**
 * takeoff-fields.md F6, F21: the fields `markupParts` splits by, by id: those asked (by id or
 * name, choice fields only), then every copies field (F11: a part per level, as WB59 asks); or
 * the refusal of a field that is not there.
 */
function fieldsToSplitBy(
  document: PdfDocument,
  asked: readonly string[],
): string[] | { refusal: string } {
  const fields = document.records.fields ?? []
  const out: string[] = []
  for (const ref of asked) {
    const key = ref.trim().toLowerCase()
    const field =
      fields.find((each) => each.id === ref) ??
      fields.find((each) => each.name.trim().toLowerCase() === key)
    if (!field || field.kind !== 'choice')
      return { refusal: `There is no choice field "${ref}" in the PDF.` }
    out.push(field.id)
  }
  for (const field of copiesFields(document)) out.push(field.id)
  return [...new Set(out)]
}

/** How the port writes where a field's value came from, as a category's origin. */
const PLACE_ORIGINS: Readonly<Record<PdfFieldOrigin, PdfCategoryOrigin | null>> = {
  item: 'hand',
  hand: 'hand',
  zone: 'zone',
  view: 'view',
  condition: 'default',
  family: 'default',
  default: 'default',
  drawing: null,
}

/** A measure field's name and kind (F3); `[Area]` and the like. */
function measureField(
  document: PdfDocument,
  fieldId: string,
): { name: string; kind: AgentPartField['kind'] } | null {
  const key = (Object.keys(MEASURE_FIELD_IDS) as PdfMeasureFieldKey[]).find(
    (each) => MEASURE_FIELD_IDS[each] === fieldId,
  )
  if (key) {
    const { kind, quantity } = measureFieldDefinition(key)
    return {
      name: MEASURE_FIELD_NAMES[key],
      kind: kind === 'choice' ? 'choice' : quantity === 'length' ? 'length' : 'number',
    }
  }
  // A hole measure by value (HF10), by its name as the formulas read it.
  const hole = holeMeasureOfFieldId(fieldId)
  if (hole) {
    const quantity = HOLE_MEASURE_QUANTITIES[hole.kind]
    const kind = quantity === 'length' ? ('length' as const) : ('number' as const)
    if (!('fieldId' in hole)) return { name: untaggedHoleMeasureName(hole.kind), kind }
    const field = document.records.fields?.find((each) => each.id === hole.fieldId)
    const choice = field?.choices?.find((each) => each.id === hole.choiceId)
    return field && choice
      ? { name: holeMeasureName(hole.kind, field.name, choice.name), kind }
      : null
  }
  // Edge length by tag (F10): `measure:edge-length:<field>:<choice>`.
  const prefix = edgeLengthFieldId('', '').replace(/:$/, '')
  if (!fieldId.startsWith(prefix)) return null
  const rest = fieldId.substring(prefix.length)
  const at = rest.lastIndexOf(':')
  const tagFieldId = rest.substring(0, at)
  const choiceId = rest.substring(at + 1)
  const field = document.records.fields?.find((each) => each.id === tagFieldId)
  const choice = field?.choices?.find((each) => each.id === choiceId)
  if (!field || !choice) return null
  return { name: `${field.name} · ${choice.name} length`, kind: 'length' }
}

/** A field's name, kind and book field as the port writes them; null for one that is gone. */
function fieldDefinition(
  document: PdfDocument,
  fieldId: string,
): { name: string; kind: AgentPartField['kind']; templateId?: string } | null {
  // OP12: a total reaches the port as a measure of the part, by name (`rowsTotalMeasures`).
  if (rowsTotalOfFieldId(fieldId)) return null
  if (fieldId === REPEAT_FIELD_ID) return { name: REPEAT_FIELD.name, kind: 'number' }
  if (isMeasureFieldId(fieldId)) return measureField(document, fieldId)
  const field = document.records.fields?.find((each) => each.id === fieldId)
  if (!field) return null
  return {
    name: field.name,
    kind: field.kind,
    ...(field.templateLink ? { templateId: field.templateLink.templateId } : {}),
  }
}

/** The part of a markup a piece stands for: one place and one copy, when its portions agree. */
function pieceFieldPart(piece: ZonedObjectQuantities): {
  part?: PdfFieldPart
  copies?: RepeatCopy
} {
  const portions = piece.portions ?? []
  const [first] = portions
  if (!first) return {}
  const one = portions.length === 1
  const copies = portions.every(
    (portion) => JSON.stringify(portion.copies ?? {}) === JSON.stringify(first.copies ?? {}),
  )
    ? first.copies
    : undefined
  return {
    ...(one && first.part ? { part: first.part } : {}),
    ...(copies ? { copies } : {}),
  }
}

/** The first name of a choice value (one, or the first of several); null for none. */
const firstChoice = (value: PdfFieldResolved['value'] | undefined): string | null =>
  isFieldNames(value) ? (value[0] ?? null) : typeof value === 'string' ? value : null

/**
 * A piece's takeoff fields as the port writes them: its value of every field that reaches its
 * family, measures and Repeat included (`fieldValuesOfPart`; a copy's copies field holds its one
 * value); a place for each field it was split by (a copy by its value, the anchor copy keeping the
 * markup's row as WB59's levels did; a zone's value by the zone), so rows keep apart; and the
 * Repeat factor its quantities and measures already carry. No fields before the upgrade (no field
 * list).
 */
function pieceFields(
  document: PdfDocument,
  markup: PdfMarkup,
  piece: ZonedObjectQuantities,
): {
  fields: AgentPartField[] | null
  places: {
    setId: string
    zoneId: string
    name: string | null
    origin: PdfCategoryOrigin | null
    values: Record<string, number | string>
  }[]
  repeat: number
  /** The part's values by field id (`fieldValuesOfPart`), for its places' properties. */
  resolved: Readonly<Record<string, PdfFieldResolved>>
} {
  const multiplier = portionsMultiplier(document, markup, piece.portions)
  const repeat = multiplier ? Number(multiplierFactor(multiplier).toFixed(6)) : 1
  if (!document.records.fields) return { fields: null, places: [], repeat, resolved: {} }
  const { part, copies } = pieceFieldPart(piece)
  const target = fieldTargetOf(markup, part)
  // F11, F7: a copy (a level's row) reads what its own value brings, not the first level's.
  const resolved = fieldValuesOfPart(document, markupAsCopy(target.markup, copies), target.part)
  const labels = zoneLabels(document)
  // F6: an uncut markup (no piece of it asked for) shows where zones give a field different values.
  const uncut = !piece.portions?.some((portion) => portion.part)
  const mixed = uncut ? mixedFieldParts(document, target.markup, resolved) : undefined
  const fields = Object.values(resolved).flatMap((value): AgentPartField[] => {
    // U5: a field that does not reach the part counts for nothing, so the port leaves it out.
    if (value.notUsed) return []
    const definition = fieldDefinition(document, value.fieldId)
    if (!definition) return []
    // OP20: the field says how many rows the part's object takes; its totals are the part's measures.
    if (definition.kind === 'rows')
      return [
        {
          fieldId: value.fieldId,
          ...definition,
          rowCount: isFieldRowsValue(value.value) ? value.value.length : 0,
          value: null,
          origin: value.origin,
          ...(value.error ? { error: value.error } : {}),
        },
      ]
    const copy = copies?.[value.fieldId]
    const by = value.broughtBy
    const byField = by && fieldDefinition(document, by.fieldId)
    const zone = zoneOfValue(labels, value)
    const parts = mixed?.get(value.fieldId)
    const quantity = listedQuantity(document, value.fieldId)
    return [
      {
        fieldId: value.fieldId,
        ...definition,
        // A number field holding an area converts (`AssemblyPartCell.quantity`).
        ...(quantity ? { quantity } : {}),
        value: copy !== undefined ? [copy] : (value.value as AgentPartField['value']),
        origin: value.origin,
        ...(by && byField ? { broughtBy: { field: byField.name, choice: by.choice } } : {}),
        ...(value.below
          ? {
              below: {
                value: value.below.value as AgentPartField['value'],
                origin: value.below.origin,
              },
            }
          : {}),
        ...(zone ? { zone } : {}),
        ...(value.formula ? { formula: value.formula } : {}),
        ...(parts ? { parts } : {}),
        ...(value.error ? { error: value.error } : {}),
      },
    ]
  })
  // A part of several pieces (a count's points across zones of other fields) holds one value of
  // each field it was split by: its places read it where its first piece lies, not at its middle.
  const firstPart = part ? undefined : piece.portions?.[0]?.part
  const placeTarget = firstPart ? fieldTargetOf(markup, firstPart) : target
  const placed = firstPart
    ? fieldValuesOfPart(document, markupAsCopy(placeTarget.markup, copies), placeTarget.part)
    : resolved
  const places = (piece.fieldClip ?? []).flatMap((clip) => {
    const field = document.records.fields?.find((each) => each.id === clip.fieldId)
    const value = placed[clip.fieldId]
    const copy = copies?.[clip.fieldId]
    const name = copy ?? firstChoice(value?.value)
    const origin = value?.origin ? PLACE_ORIGINS[value.origin] : null
    let zoneId = ''
    if (field && isLevelsField(field)) {
      // PLV18: a copy of Levels is a place by its choice, whichever level comes first, so a note on
      // L1's pass stays on L1 when another level leaves. No level is the markup's own row.
      if (copy === undefined) return []
      const choice = field.choices?.find((each) => categoryKey(each.name) === categoryKey(copy))
      zoneId = levelZoneId(choice?.id ?? categoryKey(copy))
    } else if (value?.origin === 'zone' && value.zoneId) zoneId = value.zoneId
    const values =
      field && setUsedByCondition(document, field, 'typeId' in markup ? markup.typeId : undefined)
        ? placeProperties(
            document,
            field,
            { name, zoneId: value?.origin === 'zone' ? (value.zoneId ?? null) : null },
            placed,
          )
        : {}
    return [{ setId: clip.fieldId, zoneId, name, origin, values }]
  })
  return { fields, places, repeat, resolved }
}

/**
 * What a row's zones (`AgentMarkupPart.zones`, as `pieceFields` makes them) name of a markup's
 * objects: the count item's piece, the copy of each copies field it reads as (the first it holds
 * has no zone of its own, WB59), and the zones it was cut at. No object: null.
 */
function chainTarget(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
  zones: readonly { setId: string; zoneId: string }[],
): { markup: PdfMarkup; part: PdfFieldPart | undefined } | null {
  const item = zones.find((zone) => zone.setId === ITEM_ZONE_SET_ID)?.zoneId
  const groupOf = (markup: PdfMarkup) => countItemPieceOf(markup)?.groupId
  const object =
    objects.find((each) => {
      const group = groupOf(each.markup)
      return item ? !!group && itemZoneId(group) === item : !group
    }) ?? objects[0]
  if (!object) return null
  const markup = object.markup
  const copyFields = copiesFields(document)
  const copy: Record<string, string> = {}
  for (const field of copyFields) {
    const value = fieldValue(document, markup, field.id).value
    const all = isFieldNames(value) ? value : typeof value === 'string' ? [value] : []
    if (all.length < 2) continue
    const zoneId = zones.find((zone) => zone.setId === field.id)?.zoneId
    copy[field.id] =
      (zoneId &&
        all.find((name) => {
          const choice = field.choices?.find((each) => categoryKey(each.name) === categoryKey(name))
          return levelZoneId(choice?.id ?? categoryKey(name)) === zoneId
        })) ||
      all[0]
  }
  const zoneIds = zones
    .filter(
      (zone) =>
        zone.zoneId &&
        zone.setId !== ITEM_ZONE_SET_ID &&
        !copyFields.some((field) => field.id === zone.setId),
    )
    .map((zone) => zone.zoneId)
  return {
    markup: markupAsCopy(markup, copy),
    part: zoneIds.length ? { zoneIds } : undefined,
  }
}

/** F27: a chain as the port gives it: a choice's field by name, a zone by its label. */
function agentFieldChain(document: PdfDocument, chain: PdfFieldChain): AgentFieldChain {
  const labels = zoneLabels(document)
  return {
    levels: chain.levels.map((level) => {
      const byField = level.broughtBy && fieldDefinition(document, level.broughtBy.fieldId)
      const zone = level.zoneId ? (labels.get(level.zoneId) ?? level.zoneName) : undefined
      return {
        origin: level.origin,
        given: level.given,
        value: level.value as AgentFieldChain['levels'][number]['value'],
        used: level.used,
        ...(level.broughtBy && byField
          ? { broughtBy: { field: byField.name, choice: level.broughtBy.choice } }
          : {}),
        ...(zone ? { zone } : {}),
        ...(level.formula !== undefined ? { formula: level.formula } : {}),
        ...(level.filled !== undefined ? { filled: level.filled } : {}),
        ...(level.error ? { error: level.error } : {}),
      }
    }),
    ...(chain.parts
      ? {
          parts: chain.parts.map((entry) => {
            const zone = zoneOfValue(labels, entry.resolved) ?? entry.zoneName
            return {
              value: entry.resolved.value as AgentFieldChain['levels'][number]['value'],
              share: entry.share,
              ...(zone ? { zone } : {}),
            }
          }),
        }
      : {}),
  }
}

/** What a listed number field measures (`PdfField.quantity`), for `AgentPartField.quantity`. */
const listedQuantity = (document: PdfDocument, fieldId: string) =>
  document.records.fields?.find((field) => field.id === fieldId)?.quantity

/** How a field's origin (F5) reads as an input's (`AgentPartInputOrigin`). */
const INPUT_ORIGINS: Readonly<Record<PdfFieldOrigin, AgentPartInput['origin']>> = {
  item: 'item',
  hand: 'markup',
  zone: 'zone',
  view: 'zone',
  condition: 'default',
  family: 'family',
  default: 'default',
  drawing: null,
}

/**
 * A part's value of each input of its condition, as the port writes it: since inputs became fields
 * (schema 75), the part's value of each of its condition's input fields by the one order
 * (`resolved`, the part's `fieldValuesOfPart`).
 */
function partInputs(
  document: PdfDocument,
  markup: PdfMarkup,
  resolved: Readonly<Record<string, PdfFieldResolved>>,
  unlinked = false,
): AgentPartInput[] {
  if (document.records.fields) {
    const type = document.records.measurementTypes.find(
      (entry) => 'typeId' in markup && entry.id === markup.typeId,
    )
    if (unlinked || !type) return []
    return conditionInputFields(document, type).map((field) => {
      const held = resolved[field.id]
      const value = inputValueOf(held?.value) ?? null
      return {
        fieldId: field.id,
        name: field.name,
        kind: field.kind as AgentPartInput['kind'],
        value,
        origin: value !== null && held?.origin ? INPUT_ORIGINS[held.origin] : null,
      }
    })
  }
  return markupInputs(document, markup)
    .filter(({ field }) => !!field.unlinked === unlinked)
    .map(({ field, value, origin }) => ({
      fieldId: field.id,
      name: field.name,
      kind: field.kind,
      value,
      origin,
    }))
}

/**
 * A part's own measures as `markupParts` gives them: the drawn ones less a job's own Formula (WB62),
 * the places' properties it does not read already, and none a row's own input of the name overrules.
 */
function partOwnMeasures(
  document: PdfDocument,
  piece: ZonedObjectQuantities,
  type: PdfMeasurementType | undefined,
  places: Parameters<typeof placeMeasures>[1],
  inputs: readonly AgentPartInput[],
): AgentTakeoffMeasure[] {
  // WB62: a job's own Formula (a formula field no preset) is a column every bid sees and none
  // prices unless a Source reads it, so it is no measure a name could pick up.
  const jobColumns = new Set(
    type
      ? conditionFormulaFields(type, document.records)
          .filter((field) => !field.preset)
          .map((field) => categoryKey(field.name))
      : [],
  )
  const read = takeoffMeasures(document, piece).filter(
    (measure) => !jobColumns.has(categoryKey(measure.name)),
  )
  const readNames = new Set(read.map((measure) => categoryKey(measure.name)))
  return measuresUnderRowInputs(
    [
      ...read,
      ...placeMeasures(document, places).filter(
        (measure) => !readNames.has(categoryKey(measure.name)),
      ),
    ],
    inputs,
  )
}

/** `query.group`'s measure of the work items (`pieceWorkItemMeasures`); none in a document with none. */
const workItemsMeasure = (document: PdfDocument): Measure[] =>
  document.records.fields?.some((field) => field.workItem)
    ? [{ each: (object) => pieceWorkItemMeasures(document, object) }]
    : []

/**
 * WE36: the work items (`PdfField.workItem`) of takeoff object or part `piece` as its workbook row
 * reads them (`row-model.ts` `measuredRow`): its condition's formula of each, and on an object
 * hosted on a wall condition the value worked out on its host's tab (`hostedWorkItemMeasures`) over
 * its own. So a total of these over objects is the sum over rows the estimate line gets
 * (`takeoffWorkItemRows`' `total`). Empty in a document with no work item.
 */
export function pieceWorkItemMeasures(
  document: PdfDocument,
  piece: ZonedObjectQuantities,
): AgentTakeoffMeasure[] {
  const fields = new Map(
    (document.records.fields ?? [])
      .filter((field) => field.workItem)
      .map((field) => [categoryKey(field.name), field]),
  )
  const items = new Set(fields.keys())
  if (!items.size) return []
  const markup = piece.markup
  const out = new Map<string, AgentTakeoffMeasure>()
  for (const measure of takeoffFormulaMeasures(document, piece))
    if (items.has(categoryKey(measure.name))) out.set(categoryKey(measure.name), measure)
  const type = document.records.measurementTypes.find((entry) => entry.id === markup.typeId)
  const hostId = hostConditionIdOf(
    document.records.measurementTypes,
    type,
    markup as { hostConditionId?: string },
  )
  if (hostId) {
    const own = pieceFields(document, markup, piece)
    const inputs = partInputs(document, markup, own.resolved)
    const measures = partOwnMeasures(document, piece, type, own.places, inputs)
    for (const item of hostedWorkItemMeasures(document, markup, hostId, own.fields ?? [], measures))
      out.set(categoryKey(item.name), item)
  }
  // A plain number keeps its work item's unit, which the Summary and saved tables show.
  return [...out.values()].map((measure) => {
    const unit = fields.get(categoryKey(measure.name))?.unit
    return measure.quantity === 'number' && unit ? { ...measure, unit } : measure
  })
}

/**
 * The zones giving a choice of field `fieldId` with their outlines (page mm, bulges flattened), for
 * the design's Color by field. A project's view holds its loaded sheets' zones.
 */
function zoneOutlines(document: PdfDocument, fieldId: string): AgentZoneOutline[] {
  return documentZones(document)
    .filter((zone) => zoneChoiceOf(zone, fieldId) !== undefined && zone.geometry.loops.length)
    .map((zone) => ({
      id: zone.id,
      name: zoneChoiceOf(zone, fieldId)!,
      color: zoneDrawColor(document, zone),
      pageId: zone.pageId,
      loops: zone.geometry.loops.map((loop) => flattenLoop(loop).map(({ x, y }) => ({ x, y }))),
    }))
}

/**
 * The markups as lists outside the PDF show them (the estimate's bind preview, Source changes and
 * takeoff sheet, instead of shortened ids): the page's label, the condition's name and the markup's
 * place among the condition's objects. `objects`: every object of the conditions of the markups
 * labeled, in the query's order.
 */
function markupLabels(
  query: SheetQuery,
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): (markup: PdfMarkup) => string {
  const pages = new Map(query.pages().map((page) => [page.id, page.label]))
  const names = new Map(document.records.measurementTypes.map((type) => [type.id, type.name]))
  const places = new Map<string, number>()
  const counts = new Map<string, number>()
  for (const object of objects) {
    // A count's item pieces are one place.
    if (places.has(object.markup.id)) continue
    const place = (counts.get(object.markup.typeId) ?? 0) + 1
    counts.set(object.markup.typeId, place)
    places.set(object.markup.id, place)
  }
  return (markup) => {
    const condition = 'typeId' in markup ? names.get(markup.typeId as string) : undefined
    const place = places.get(markup.id)
    const what = condition ? `${condition}${place ? ` ${place}` : ''}` : markup.subject
    const page = pages.get(markup.pageId)
    // Item rows of one count (CI11) are told apart by what their items hold.
    const item = countItemPieceOf(markup)
    const own = item?.group
      ? countItemValueTexts(document, item.record as PdfMeasurementMarkup, item.group).join(', ')
      : ''
    // A Linear's rows (decision 6): "Segments 1, 3".
    const segments = item && markup.kind === 'measure-polylength' ? segmentsName(item.indexes) : ''
    return [
      ...(page ? [page] : []),
      what,
      ...(segments ? [segments] : []),
      ...(own ? [own] : []),
    ].join(' · ')
  }
}

/** A project's takeoff as the source reads it (`PdfTakeoffSourceOptions.projectTakeoff`). */
export interface PdfProjectTakeoff {
  /** The project store's whole-set queries (`ProjectSheetStore.query`), with their `scope`. */
  query: SheetQuery
  /**
   * A document with the project's setup: conditions, folders, zone sets, inputs, and the records
   * per-markup values read. It must hold every sheet the query answers for (`SheetQuery.window`),
   * or a part of any other reads no scale and gives no measures.
   */
  view: PdfDocument
}

/** `createPdfTakeoffQuantitySource`'s options (all optional, so older callers are unchanged). */
export interface PdfTakeoffSourceOptions {
  /**
   * The takeoff of the project whose id a request names (the takeoff scope id), else null (the id
   * is a PDF's, read through the reader as before).
   */
  projectTakeoff?(projectId: string): PdfProjectTakeoff | null | Promise<PdfProjectTakeoff | null>
}

/** What an answer reads: a PDF target's, or a project's. */
interface TakeoffScope {
  documentId: string
  document: PdfDocument
  query: SheetQuery
  /** The project scope; null: a single PDF. */
  project: QueryScope | null
}

/** Each PDF document's condition list as answered: shared, so read only. */
const conditionsRead = new WeakMap<
  PdfDocument,
  { plain?: AgentTakeoffConditions; zoned?: AgentTakeoffConditions }
>()

/** The refusal of a project query without its scope (the store must give `SheetQuery.scope`). */
const NO_PROJECT_SCOPE = 'The project’s takeoff cannot be read here yet.'

/** The partial coverage of `query`'s answers, or undefined when they cover every sheet. */
const partialOf = (query: SheetQuery): AgentPartialCoverage | undefined =>
  queryPartial(query, 'These quantities', 'takeoff')

/** The sheets of some markup references (a project's; earlier revisions' pages map to their sheet). */
function sheetsOf(project: QueryScope, refs: readonly Pick<RecordRef, 'pageId' | 'ref'>[]) {
  const out = new Set<string>()
  for (const row of refs) {
    const sheetId = row.ref.sheetId ?? project.sheetOf(row.pageId)
    if (sheetId) out.add(sheetId)
  }
  return out
}

/**
 * The revision an answer read: a PDF's revision id, or a project's token over `sheetIds` (each
 * with its records' revision, those without records left out), with `partial` when the query
 * covers the loaded sheets only.
 */
function stampOf(
  scope: TakeoffScope,
  sheetIds: Iterable<string>,
): {
  revisionId: string
  scopeRevision?: AgentScopeRevision
  partial?: AgentPartialCoverage
} {
  const partial = partialOf(scope.query)
  if (!scope.project)
    return {
      revisionId: scope.document.revisionId,
      ...(partial && { partial }),
    }
  const project = scope.project
  const sheets = [...new Set(sheetIds)].sort().flatMap((sheetId) => {
    const revision = project.sheetRevision(sheetId)
    // The drawing revision priced, so Home can tell which issue a bid priced.
    const pageId = project.currentPageOf(sheetId)
    return revision ? [{ sheetId, revision, ...(pageId ? { pageId } : {}) }] : []
  })
  const scopeRevision: AgentScopeRevision = {
    setupRevision: project.setupRevision,
    sheets,
  }
  return {
    revisionId: projectRevisionToken(scopeRevision),
    scopeRevision,
    ...(partial && { partial }),
  }
}

/** The ids among `markupIds` whose alignment failed (`MarkupRow.unconfirmed`). */
function unconfirmedOf(query: SheetQuery, markupIds: readonly string[]): Set<string> {
  return new Set(markupIds.length ? query.unconfirmedMarkupIds(markupIds) : [])
}

/**
 * The page ids narrowed to (`pages` and, in a project, the current pages of `sheetIds`), null for
 * every page, or the refusal.
 */
function narrowedPages(
  scope: TakeoffScope,
  pages: readonly string[] | undefined,
  sheetIds: readonly string[] | undefined,
): string[] | null | { refusal: string } {
  const byPage = pages?.length ? [...pages] : null
  if (!sheetIds?.length) return byPage
  if (!scope.project) return { refusal: 'Narrowing by sheet needs a project’s takeoff.' }
  const bySheet: string[] = []
  for (const sheetId of sheetIds) {
    const pageId = scope.project.currentPageOf(sheetId)
    if (!pageId) return { refusal: `There is no sheet "${sheetId}" in the project.` }
    bySheet.push(pageId)
  }
  return byPage ? byPage.filter((pageId) => bySheet.includes(pageId)) : bySheet
}

/**
 * The PDF takeoff source over `reader`: `condition`, `conditions` and `markupParts`; with `sets`
 * (the set tools' dependencies) a condition's totals carry the Set's checklist allowances; with
 * `options.projectTakeoff` a project's takeoff answers its project id.
 */
/**
 * TK28, U1: the choice fields (the port's sets) condition `typeId` does not use, as its answer says
 * them; none: nothing.
 */
function setsNotUsedBy(document: PdfDocument, typeId: string): { setsNotUsed?: string[] } {
  const setsNotUsed = portChoiceFields(document)
    .filter((field) => !setUsedByCondition(document, field, typeId))
    .map((field) => field.id)
  return setsNotUsed.length ? { setsNotUsed } : {}
}

export function createPdfTakeoffQuantitySource(
  reader: PdfDocumentReader,
  sets?: SetToolDeps,
  options: PdfTakeoffSourceOptions = {},
): Required<
  Pick<
    AgentQuantitySource,
    | 'condition'
    | 'categoryTotals'
    | 'takeoffTotals'
    | 'conditions'
    | 'markupParts'
    | 'rowFormulas'
    | 'takeoffScenario'
    | 'fieldChain'
  >
> {
  const scopeOf = async (
    host: AgentHostBase | null,
    documentId: string | undefined,
  ): Promise<TakeoffScope | { refusal: string }> => {
    const projectScope = async (projectId: string) => {
      const project = await options.projectTakeoff?.(projectId)
      if (!project) return null
      if (!project.query.scope) return { refusal: NO_PROJECT_SCOPE }
      return {
        documentId: projectId,
        document: project.view,
        query: project.query,
        project: project.query.scope,
      }
    }
    const named = documentId ? await projectScope(documentId) : null
    if (named) return named
    const target = await reader.target(host, documentId)
    if ('refusal' in target) return target
    // A project's own view (its Sheets tab) answers as its project's takeoff, so what is bound from
    // it is keyed by the project id, never the tab's.
    const own = target.store?.projectId()
    const ownScope = own ? await projectScope(own) : null
    if (ownScope) return ownScope
    return {
      documentId: target.documentId,
      document: target.document,
      query: targetQuery(target),
      project: null,
    }
  }
  return {
    async takeoffScenario(_host, { changes }) {
      const { reader: changed, options: changedOptions } = scenarioReads(reader, options, changes)
      return createPdfTakeoffQuantitySource(changed, undefined, changedOptions)
    },

    async condition(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      const document = scope.document
      const type = document.records.measurementTypes.find(
        (candidate) => candidate.id === request.conditionId,
      )
      if (!type || !isTakeoffKind(type.kind))
        return {
          refusal: `There is no condition "${request.conditionId}" in the ${scope.project ? 'project' : 'PDF'}.`,
        }
      const narrow = request.narrow ?? {}
      const query = scope.query
      const names = zoneNames(document, query, narrow.zones ?? [])
      if ('refusal' in names) return names
      const pages = narrowedPages(scope, narrow.pages, narrow.sheetIds)
      if (pages && 'refusal' in pages) return pages
      const layers = narrow.layers?.length ? narrow.layers : null
      const filter: Omit<ObjectFilter, 'typeIds' | 'folderIds'> = {
        ...(pages ? { pageIds: pages } : {}),
        ...(layers ? { layerIds: layers } : {}),
        ...(names.size
          ? {
              zones: [...names].map(([setId, keep]) => ({
                setId,
                names: keep,
              })),
            }
          : {}),
      }
      // One group of the condition's objects (or parts in the zones): the Summary's sums.
      const workItems = workItemsMeasure(document)
      const [whole] = withZoneScan(() =>
        query.group({ ...filter, typeIds: [type.id] }, [], ['totals', 'measures', ...workItems]),
      )
      const totals =
        whole?.totals ??
        query.totals(type.id, filter) ??
        query.sum(type.id, []) ??
        sumTakeoffQuantities(document, type.id, conditionKindOf(type.kind), [])
      const markupIds = [...new Set(totals.markupIds)]
      // The sheets read: those narrowed to, else those holding the condition's objects.
      const stamp = stampOf(
        scope,
        scope.project
          ? narrow.sheetIds?.length
            ? narrow.sheetIds
            : sheetsOf(scope.project, query.recordRefs({ typeIds: [type.id] }))
          : [],
      )
      const unconfirmed = scope.project ? unconfirmedOf(query, markupIds) : new Set<string>()
      // The presets are measures already; only what a condition adds costs a walk of its objects.
      const formulas = conditionFormulaFields(type, document.records).some((f) => !f.preset)
        ? summedFormulaMeasures(document, query.objects({ ...filter, typeIds: [type.id] }))
        : []
      const answer: AgentConditionQuantities = {
        ...(formulas.length ? { formulas } : {}),
        documentId: scope.documentId,
        revisionId: stamp.revisionId,
        conditionId: type.id,
        name: type.name,
        kind: totals.kind,
        objectCount: totals.objectCount,
        uncalibrated: totals.uncalibrated,
        markupIds,
        quantities: valuesOf(totals),
        measures: whole?.measures ?? summedTakeoffMeasures(document, [], type),
        ...(whole?.eachSums?.length ? { workItems: whole.eachSums } : {}),
        ...(stamp.scopeRevision && { scopeRevision: stamp.scopeRevision }),
        ...(stamp.partial && { partial: stamp.partial }),
        ...(unconfirmed.size && { unconfirmedMarkupIds: [...unconfirmed] }),
      }
      // Assumed checklist items whose allowance names this condition, evaluated live (the whole
      // condition only: a narrowed question reads the drawn takeoff alone). A project's allowances
      // are not read here yet (they read PDF members).
      const narrowed = !!(narrow.zones?.length || pages || layers)
      if (sets && !narrowed && !scope.project) {
        // After merge, the allowances read the store (`checklist/allowance-takeoff.ts`).
        const rows = await conditionAllowances(document, type.name, allowanceDeps(sets, reader))
        if (rows.length) {
          answer.measures = withAllowanceMeasures(answer.measures ?? [], rows)
          answer.allowances = rows.map(({ measure: _measure, ...row }) => row)
        }
      }
      return answer
    },

    async categoryTotals(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      // takeoff-fields.md F2, F21: a set is the choice field of its id, grouped by its value.
      const set = breakdownField(scope.document, request.setId)
      if (!set)
        return {
          refusal: `There is no choice field "${request.setId}" in the ${scope.project ? 'project' : 'PDF'}.`,
        }
      const query = scope.query
      // One scan of the zones, not one per object.
      const groups = withZoneScan(() =>
        query.group(
          {},
          [{ kind: 'condition' }, { kind: 'field', fieldId: set.id }],
          ['measures', ...workItemsMeasure(scope.document)],
        ),
      )
      const stamp = stampOf(scope, scope.project ? sheetsOf(scope.project, query.recordRefs()) : [])
      return {
        documentId: scope.documentId,
        revisionId: stamp.revisionId,
        setId: set.id,
        rows: groups.flatMap((condition) =>
          condition.children.map((part) => ({
            conditionId: condition.key,
            value: part.key ? part.label : null,
            objectCount: part.objectCount,
            measures: part.measures ?? [],
            ...(part.eachSums?.length ? { workItems: part.eachSums } : {}),
          })),
        ),
        ...(stamp.partial && { partial: stamp.partial }),
      }
    },

    async takeoffTotals(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      const query = scope.query
      // One scan of the zones per read, the page left alive between them (`WB-Z-perf`).
      const reads: AgentTakeoffTotals['reads'][number][] = []
      const nextSlice = readSlicer()
      for (const read of request.reads) {
        await nextSlice()
        reads.push({
          key: read.key,
          ...withZoneScan(() => readTotalInQuery(scope.document, query, read)),
        })
      }
      const stamp = stampOf(scope, scope.project ? sheetsOf(scope.project, query.recordRefs()) : [])
      return {
        documentId: scope.documentId,
        revisionId: stamp.revisionId,
        reads,
        ...(stamp.partial && { partial: stamp.partial }),
      }
    },

    async conditions(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      const document = scope.document
      // A PDF read at one revision is one object: its list answers once (`WB-Z-perf`). A project's
      // answer moves with its sheets, not its view.
      const heldConditions = scope.project ? undefined : conditionsRead.get(document)
      const heldList = heldConditions?.[request.withZones ? 'zoned' : 'plain']
      if (heldList) return heldList
      const folders = document.records.takeoffFolders
      const pathOf = (folderId: string | undefined): string[] => {
        const path: string[] = []
        const seen = new Set<string>()
        let id = folderId ?? null
        while (id && !seen.has(id)) {
          seen.add(id)
          const folder = folders.find((candidate) => candidate.id === id)
          if (!folder) break
          path.unshift(folder.name)
          id = folder.parentId
        }
        return path
      }
      // WB69, WB77, WB80: what is the condition's own, what it leaves blank, what its name reads.
      const sizesOf = (type: PdfMeasurementType) => {
        const blank = blankConditionSizes(document.records, type)
        const fill = nameSizeFill(document.records, type, sizeInName(type.name))
        return {
          ...(blank.length ? { blankSizes: blank } : {}),
          ...(fill
            ? {
                nameSizes: {
                  text: fill.text,
                  sizes: fill.sizes.map(({ name, mm }) => ({ name, mm })),
                },
              }
            : {}),
        }
      }
      // The family the estimate groups the condition under (CF13).
      const familyOf = (type: PdfMeasurementType) => {
        const family = conditionFamilyFolder(folders, type)
        const top = topFamilyFolder(folders, type)
        return {
          ...(family
            ? {
                family: {
                  id: family.id,
                  name: folderPathName(folders, family.id),
                },
              }
            : {}),
          ...(top
            ? {
                topFamily: {
                  id: top.id,
                  name: folderPathName(folders, top.id),
                },
              }
            : {}),
          ...(isExtraCondition(folders, type) ? { extra: true as const } : {}),
          ...(type.hostConditionId ? { hostConditionId: type.hostConditionId } : {}),
          ...sizesOf(type),
          ...(type.familyOverrides ? { familyOverrides: [...type.familyOverrides] } : {}),
        }
      }
      const byCondition = new Map<string, string[]>()
      const add = (typeId: string, markupId: string) => {
        const ids = byCondition.get(typeId)
        // A count's item pieces are one markup.
        if (ids?.includes(markupId)) return
        if (ids) ids.push(markupId)
        else byCondition.set(typeId, [markupId])
      }
      let stamp: ReturnType<typeof stampOf>
      if (scope.project) {
        // The index's references (every sheet, no loads): the current revisions' takeoff markups.
        const typeIds = conditionsOf(document.records).map((type) => type.id)
        const refs = scope.query.recordRefs({ typeIds })
        const current = new Set(scope.query.pages().map((page) => page.id))
        for (const ref of refs) if (ref.typeId && current.has(ref.pageId)) add(ref.typeId, ref.id)
        stamp = stampOf(scope, sheetsOf(scope.project, refs))
      } else {
        for (const object of scope.query.objects()) add(object.markup.typeId, object.markup.id)
        stamp = stampOf(scope, [])
      }
      const extras = seamExtras(document)
      const answer: AgentTakeoffConditions = {
        documentId: scope.documentId,
        revisionId: stamp.revisionId,
        name: document.name,
        ...(stamp.scopeRevision && { scopeRevision: stamp.scopeRevision }),
        ...(stamp.partial && { partial: stamp.partial }),
        ...(folders.length
          ? {
              folders: folders.map((folder) => ({
                id: folder.id,
                name: folder.name,
                parentId: folder.parentId,
                // WE23: any family record (even `{}`) gives a tab; no "not priced yet".
                ...(isFamilyFolder(folder) ? { family: true as const } : {}),
                ...(folder.templateLink ? { templateLink: { ...folder.templateLink } } : {}),
                ...(folder.hiddenFields?.length ? { hiddenFields: [...folder.hiddenFields] } : {}),
              })),
            }
          : {}),
        // WE8: no `pricing`; the row's class is its family's `classRecord`.
        conditions: conditionsOf(document.records).map((type) => {
          return {
            id: type.id,
            name: type.name,
            kind: conditionKindOf(type.kind),
            ...(type.style.strokeColor ? { color: type.style.strokeColor } : {}),
            folders: pathOf(type.folderId),
            ...(type.folderId ? { folderId: type.folderId } : {}),
            ...(isDefaultMeasurementType(type) ? { seeded: true as const } : {}),
            ...familyOf(type),
            ...classRecordOf(folders, type),
            ...categoryDefaultsOf(document, type),
            ...(linkedFields(document, type).length
              ? {
                  inputFields: structuredClone(
                    linkedFields(document, type),
                  ) as AgentConditionInputField[],
                }
              : {}),
            // takeoff-fields.md F4: its Formulas are the fields with a formula default for it.
            ...(conditionFormulaFields(type, document.records).length
              ? {
                  formulas: conditionFormulaFields(type, document.records).map(
                    ({ name, text, quantity }) => ({ name, formula: text, quantity }),
                  ),
                }
              : {}),
            ...conditionDefaultsOf(document, type.id),
            // The guide entries the condition links, for the binding's guide block.
            ...(type.guideEntryIds ? { guideEntryIds: [...type.guideEntryIds] } : {}),
            ...setsNotUsedBy(document, type.id),
            markupIds: byCondition.get(type.id) ?? [],
            ...(extras.has(type.id) ? { seamExtra: extras.get(type.id)! } : {}),
          }
        }),
        // takeoff-fields.md F2, F21: the sets a binding splits by are the choice fields that split
        // rows (a set became the field of its id); a choice's colour and book choice as a value's
        // were, and the fields its choices bring (F7) as its properties.
        zoneSets: portChoiceFields(document).map((field) => ({
          ...(request.withZones ? { zones: zoneOutlines(document, field.id) } : {}),
          id: field.id,
          name: field.name,
          ...(field.templateLink ? { templateId: field.templateLink.templateId } : {}),
          ...(isLevelsField(field) ? { severalValues: true as const } : {}),
          properties: broughtFields(document, field).map((brought) => ({
            name: propertyName(field, brought),
            kind: brought.kind === 'boolean' ? 'number' : brought.kind,
            ...(brought.templateLink ? { templateId: brought.templateLink.templateId } : {}),
          })),
          values: (field.choices ?? []).map((choice) => ({
            name: choice.name,
            ...templateIdOf(choice),
            color: fieldChoiceColor(document, field.id, choice.name),
            properties: choiceProperties(document, field, choice.name),
          })),
        })),
        // F1, F20, F21: the field list, for the workbook's columns and what splits its rows.
        fields: (document.records.fields ?? []).map(portField),
      }
      if (!scope.project) {
        const kept = heldConditions ?? {}
        kept[request.withZones ? 'zoned' : 'plain'] = answer
        conditionsRead.set(document, kept)
      }
      return answer
    },

    async fieldChain(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      const { document, query } = scope
      const typeIds = [
        ...new Set(
          query.recordRefs({ ids: [request.markupId] }).flatMap((row) => row.typeId ?? []),
        ),
      ]
      const held = typeIds.length
        ? query.objects({ typeIds }).filter((object) => object.markup.id === request.markupId)
        : []
      const target = chainTarget(document, held, request.zones)
      if (!target) return { refusal: 'That object cannot be read.' }
      return agentFieldChain(
        document,
        fieldValueChain(document, target.markup, request.fieldId, target.part),
      )
    },

    async markupParts(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      const document = scope.document
      // C1: the sets by id, name or id prefix.
      const zoneSetIds = pdfCategorySetIds(document, request.zoneSetIds ?? [], {
        where: scope.project ? 'the project' : 'the PDF',
      })
      if (isCategoryRefRefusal(zoneSetIds)) return zoneSetIds
      const fieldIds = fieldsToSplitBy(document, request.fieldIds ?? [])
      if ('refusal' in fieldIds) return fieldIds
      // F2: a set asked for is the choice field of its id; the sets first, as they were asked.
      const splitFieldIds = [...new Set([...zoneSetIds, ...fieldIds])]
      const query = scope.query
      const refs = query.recordRefs({ ids: request.markupIds })
      const typeIds = [...new Set(refs.flatMap((row) => row.typeId ?? []))]
      const project = scope.project
      const unconfirmed = project ? unconfirmedOf(query, request.markupIds) : new Set<string>()
      const listed = typeIds.length ? query.objects({ typeIds }) : []
      // A count whose items hold their own values is one object per piece, each its own row.
      const objects = new Map<string, ZonedObjectQuantities[]>()
      for (const object of listed) {
        const held = objects.get(object.markup.id)
        if (held) held.push(object)
        else objects.set(object.markup.id, [object])
      }
      const labelOf = markupLabels(query, document, listed)
      // A count items were split off: a correction on its row may no longer be right.
      const splitFrom = new Set(
        document.records.markups.flatMap((entry) => {
          const from =
            entry.kind === 'measure-count' || entry.kind === 'measure-polylength'
              ? splitOffFrom(entry.id)
              : null
          return from === null ? [] : [from]
        }),
      )
      // The design record a model takeoff markup names (Color by in the design).
      const recordColumnId = document.records.markupsList.customColumns.find(
        (column) =>
          column.kind === 'text' &&
          column.name.trim().toLowerCase() === MODEL_TAKEOFF_NAMES.recordColumn.toLowerCase(),
      )?.id
      const pieceParts: SeamPiece[] = []
      const missing: string[] = []
      // Sliced, so a large read leaves the page alive (`WB-Z-perf`). A scan's memo must not outlive
      // the synchronous run that made it, so each slice has its own.
      let closeScan = openZoneScan()
      const nextSlice = readSlicer({
        before: () => closeScan(),
        after: () => {
          closeScan = openZoneScan()
        },
      })
      try {
        // A piece asked for reads with its item's others: they are one row.
        for (const markupId of withSeamPieces(
          [...objects.values()].map(([object]) => object.markup),
          request.markupIds,
        )) {
          await nextSlice()
          const held = objects.get(markupId)
          if (!held) {
            missing.push(markupId)
            continue
          }
          for (const object of held) {
            let pieces: ZonedObjectQuantities[] = [object]
            const markup = object.markup
            // takeoff-fields.md F6, F21: the sets and fields asked for, then every copies field
            // (F11: a part per level, whatever was asked, as WB59 says), each a part per value.
            for (const fieldId of splitFieldIds)
              pieces = pieces.flatMap((piece) => {
                if (piece.fieldClip?.some((clip) => clip.fieldId === fieldId)) return [piece]
                const splits = splitObjectByField(document, piece, fieldId)
                // U5: a field that does not reach the object leaves it whole.
                return splits.some((split) => split.notUsed)
                  ? [piece]
                  : splits.map((split) => split.object)
              })
            const type = document.records.measurementTypes.find(
              (entry) => entry.id === markup.typeId,
            )
            const kind = conditionKindOf((type?.kind ?? markup.kind) as never)
            const modelRecord = recordColumnId
              ? parseRecordValue(markup.customValues?.[recordColumnId])
              : null
            for (const piece of pieces) {
              const totals =
                query.sum(markup.typeId, [piece]) ??
                sumTakeoffQuantities(document, markup.typeId, kind, [piece])
              // takeoff-fields.md F5, F18: the part's fields, the places it was split by (each with
              // what its value brings, F7), its Repeat.
              const own = pieceFields(document, markup, piece)
              const zones: AgentMarkupPart['zones'] = [...own.places]
              // A count's item group is a row of its own (CI11), whatever the sets asked for.
              const item = countItemPieceOf(markup)?.groupId
              if (item)
                zones.push({
                  setId: ITEM_ZONE_SET_ID,
                  zoneId: itemZoneId(item),
                  name: null,
                  origin: null,
                  values: {},
                })
              const inputs = partInputs(document, markup, own.resolved)
              const quietInputs = partInputs(document, markup, own.resolved, true)
              const formulas = takeoffFormulaMeasures(document, piece)
              const { deductMm, wastePercent } = resolveMeasurementSettings(
                document,
                markup,
              ).quantities
              const measures = partOwnMeasures(document, piece, type, own.places, inputs)
              const sheetId = project?.sheetOf(markup.pageId)
              const hostId = hostConditionIdOf(
                document.records.measurementTypes,
                type,
                markup as { hostConditionId?: string },
              )
              // WE36: the tab's work items run on it as on one of its host's rows.
              const hostedWorkItems = hostId
                ? hostedWorkItemMeasures(document, markup, hostId, own.fields ?? [], measures)
                : []
              const part: AgentMarkupPart = {
                markupId,
                conditionId: markup.typeId,
                ...(type && conditionRequiredFields(document.records, type).length
                  ? { sizesRequired: kind }
                  : {}),
                ...(hostId
                  ? {
                      hostConditionId: hostId,
                      hostMeasures: hostConditionMeasures(document, markup, hostId),
                      ...(hostedWorkItems.length ? { hostedWorkItems } : {}),
                    }
                  : {}),
                pageId: markup.pageId,
                ...(sheetId && { sheetId }),
                ...(modelRecord && { modelRecord }),
                ...(unconfirmed.has(markupId) && {
                  unconfirmed: true as const,
                }),
                ...(countItemPieceOf(markup) || splitFrom.has(markup.id)
                  ? { itemsChangedAt: markup.modifiedAt }
                  : {}),
                ...(markup.kind === 'measure-polylength'
                  ? { linearChangedAt: markup.modifiedAt }
                  : {}),
                label: labelOf(markup),
                zones,
                ...partCategories(document, markup, own.fields, own.resolved),
                ...(inputs.length ? { inputs } : {}),
                ...(own.fields ? { fields: own.fields } : {}),
                ...(own.repeat !== 1 ? { repeat: own.repeat } : {}),
                ...(quietInputs.length ? { quietInputs } : {}),
                ...(formulas.length ? { formulas } : {}),
                ...(formulas.length && (deductMm || wastePercent)
                  ? {
                      formulaSizes: {
                        ...(deductMm ? { deductMm } : {}),
                        ...(wastePercent ? { wastePercent } : {}),
                      },
                    }
                  : {}),
                quantities: valuesOf(totals),
                measures: [
                  ...measures,
                  // A zone's property does not take an input's place: each stays its own measure.
                  ...fieldValueMeasures(
                    inputs,
                    measures.filter((measure) => !measure.place).map((measure) => measure.name),
                  ),
                ],
              }
              pieceParts.push({
                part,
                object: piece,
                ...(markup.seamItemId ? { seamItemId: markup.seamItemId } : {}),
              })
            }
          }
        }
      } finally {
        closeScan()
      }
      const pageLabels = new Map(query.pages().map((page) => [page.id, page.label]))
      const parts = joinSeamParts(
        pieceParts,
        (typeId, pieces) =>
          valuesOf(
            query.sum(typeId, pieces) ??
              sumTakeoffQuantities(
                document,
                typeId,
                conditionKindOf(pieces[0].markup.kind as never),
                pieces,
              ),
          ),
        (pageId) => pageLabels.get(pageId) ?? pageId,
      )
      const stamp = stampOf(scope, project ? sheetsOf(project, refs) : [])
      const answer: AgentMarkupParts = {
        documentId: scope.documentId,
        revisionId: stamp.revisionId,
        parts,
        missing,
        ...(stamp.scopeRevision && { scopeRevision: stamp.scopeRevision }),
        ...(stamp.partial && { partial: stamp.partial }),
      }
      return answer
    },

    // WE3, WE10: a row's formula fields as the workbook shows the row (`row-formulas.ts`).
    async rowFormulas(host, request) {
      const scope = await scopeOf(host, request.documentId)
      if ('refusal' in scope) return scope
      const { document, query } = scope
      const markups = new Map<string, PdfMeasurementMarkup | null>()
      const markupOf = (markupId: string): PdfMeasurementMarkup | null => {
        let held = markups.get(markupId)
        if (held === undefined) {
          const typeIds = [
            ...new Set(query.recordRefs({ ids: [markupId] }).flatMap((row) => row.typeId ?? [])),
          ]
          held = typeIds.length
            ? ((query.objects({ typeIds }).find((object) => object.markup.id === markupId)
                ?.markup as PdfMeasurementMarkup | undefined) ?? null)
            : null
          markups.set(markupId, held)
        }
        return held
      }
      return {
        rows: request.rows.map((ask) => ({
          formulas: rowFormulaMeasures(
            document,
            ask,
            ask.markupId === undefined ? null : markupOf(ask.markupId),
          ),
        })),
      }
    },
  }
}

/**
 * WE30: what a condition's work-item lines are classed as (`AgentTakeoffConditionInfo.
 * classRecord`): its nearest family's class record (`conditionClassRecord`). None when no family of
 * its chain gives one; a condition's own old pricing is not read (WE8).
 */
function classRecordOf(
  folders: readonly PdfTakeoffFolder[],
  type: PdfMeasurementType,
): { classRecord?: AgentClassRecord } {
  const own = conditionClassRecord(folders, type)
  return own ? { classRecord: { ...own } } : {}
}
