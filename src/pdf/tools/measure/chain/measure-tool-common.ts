/**
 * What the chain measure tools (Polylength, Area, Perimeter) and Count share (PDF-3 brief, P3-j):
 *
 * - the **type of a run**: Create Similar's values for that run only, else the last type used for
 *   the kind in this document (`auxx-pdf-measure-types` v1), else the kind's Default type;
 * - the **Type field** of the amber action bar (`measure.type`), whose change re-resolves the
 *   subject and style through the type chain (system defaults → type → own values);
 * - the **draft** a measure tool commits: a `PdfMarkupDraft` with its measurement fields.
 *
 * - the **sticky field values** of the takeoff kinds (before it the sticky categories, and the
 *   sticky inputs): the values the bar's **Fields** chip and its number rows set, by field id,
 *   given by hand (F5 level 2) to every object drawn until changed. Kept per document for the
 *   session (`stickyFields`), shared by every takeoff tool; a run takes those of the fields that
 *   apply to its condition (U3: its family and kind), and a value stays sticky for the conditions
 *   it does apply to. The chip is the One list picker over every choice and yes/no field, a number
 *   or length field the condition marks for the bar is a row beside it.
 * - the **sticky edge tags** of the kinds with edges: the values of the tags fields that apply to
 *   edges, headings of the Fields chip on a takeoff run (`setup.edgeTags`, by field id), given to
 *   every edge drawn until changed as its `fields`; kept per document for the session
 *   (`stickyEdgeTags`), shared by Linear, Area and Perimeter.
 *
 * The last-used-type memory is the Measure tool's (`../dimension/measure-type-memory.ts`): one
 * stored shape for `auxx-pdf-measure-types` v1, shared by every measure tool.
 */
import { fieldAllowsNegative, isViewingField } from '../../../../project-records/fixed-fields'
import type { StatusField } from '../../../../shell/ui/tool-status-bar'
import type { PdfDocument } from '../../../model/document'
import {
  fieldOnObjects,
  type PdfField,
  type PdfFieldContext,
  type PdfFieldOrigin,
  type PdfFieldResolved,
  type PdfFieldValue,
  type PdfFieldValues,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../../../model/field'
import { isTakeoffKind } from '../../../model/takeoff'
import { LABEL_KEYS, labelHasRef } from '../../../model/label-text'
import { isDimensionMeasurementKind as isDimensionKind } from '../../../measure/chain'
import type { PdfMeasureTypeMemory } from '../dimension/measure-type-memory'
import { measurementSubjectAndStyle } from '../../../model/factory'
import {
  FIELD_RESET_VALUE,
  type PdfMarkupDraft,
  type PdfToolStatusField,
  readCategoryChipValue,
  readFieldChipValue,
} from '../../common'
import { fieldOf, fieldsInContext } from '../../../takeoff/field-list'
import { conditionFieldDefault } from '../../../takeoff/field-values'
import {
  chipNames,
  chipNameValue,
  conditionBarFieldIds,
  fieldChipRow,
  fieldNumberRefusal,
  fieldNumberStatusField,
  fieldsStatusField,
  isChipField,
  isNumberRowField,
  type PdfFieldUnitValue,
} from '../../../selection-bar/field-chip'
import { ZONE_LENGTH_FALLBACK } from '../../../takeoff/zone-values'
import { hasTaggableEdges, type PdfEdgeTags } from '../../../model/edge-tags'
import { edgeTagsStatusField, liveEdgeTags, withEdgeTagChip } from '../../edge-tags/edge-tag-field'
import type { PdfMarkupStyle } from '../../../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../../../model/measurement'
import {
  defaultMeasurementType,
  fallbackMeasurementType,
  type PdfMeasurementOverrides,
  type PdfMeasurementType,
} from '../../../model/measurement-type'

export {
  appMeasureTypeMemory,
  memoryMeasureTypeMemory,
  type PdfMeasureTypeMemory,
} from '../dimension/measure-type-memory'

// ── The run's type ───────────────────────────────────────────────────────────────────────────

/** Create Similar's values for one run (`PdfCreateSimilarSource` of `src/pdf/edit/create-similar`). */
export interface PdfMeasureRunSeed {
  typeId?: string
  overrides?: PdfMeasurementOverrides
  label?: string
}

/** What a measure tool's run draws with: the type, own values, and the subject and style in force. */
export interface PdfMeasureRunSetup {
  kind: PdfMeasurementKind
  typeId: string
  overrides: PdfMeasurementOverrides
  label?: string
  subject: string
  style: PdfMarkupStyle
  /** A Create Similar run: the type it uses is not remembered. */
  similar: boolean
  /**
   * Takeoff kinds: values by hand, by field id, every object drawn holds (the sticky values of the
   * fields that apply to the run's condition); absent: none.
   */
  fields?: PdfFieldValues
  /**
   * Kinds with edges (ET7): the tags every edge drawn takes from now on (the bar's Edge tags
   * chip); absent: none. Edges already placed keep the tags they were drawn with.
   */
  edgeTags?: PdfEdgeTags
}

// ── Sticky field values ──────────────────────────────────────────────

const sticky = new Map<string, PdfFieldValues>()

/**
 * Whether field `fieldId` of `document` can be sticky: a field it has that objects take (an
 * edges-only field is given to edges, never to a new object, U3).
 */
const stickable = (document: PdfDocument, fieldId: string): boolean => {
  const field = fieldOf(document, fieldId)
  return field !== undefined && fieldOnObjects(field)
}

/**
 * The sticky field values of `document` (by field id), those of fields it no longer has, or that
 * apply to edges only now, left out.
 */
export function stickyFields(document: PdfDocument): PdfFieldValues {
  const saved = sticky.get(document.documentId) ?? {}
  return Object.fromEntries(
    Object.entries(saved).filter(([fieldId]) => stickable(document, fieldId)),
  )
}

/**
 * The context of a run (U3): the condition's family and the run's kind, objects. The family is
 * the condition's folder; `fieldsInContext` reads Used by up its folders, as `setUsedByCondition`.
 */
export function runFieldContext(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfMeasurementKind,
  typeId: string | undefined,
): PdfFieldContext {
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  return { familyIds: type?.folderId ? [type.folderId] : [], kinds: [kind], target: 'objects' }
}

/** The fields a run's bar and drafts take (U3, U4): those in its context, and Repeat. */
function runFieldList(
  document: PdfDocument,
  kind: PdfMeasurementKind,
  typeId: string | undefined,
): PdfField[] {
  const listed = fieldsInContext(document, runFieldContext(document, kind, typeId))
  return listed.some((field) => field.id === REPEAT_FIELD_ID)
    ? listed
    : [...listed, REPEAT_FIELD as PdfField]
}

/**
 * The sticky values the run of condition `typeId` takes: those of the fields that apply to it
 * (TK28, U3). The others stay sticky for the conditions they apply to.
 */
export function runFields(
  document: PdfDocument,
  kind: PdfMeasurementKind,
  typeId: string | undefined,
): PdfFieldValues {
  if (!isTakeoffKind(kind)) return {}
  const ids = new Set(runFieldList(document, kind, typeId).map((field) => field.id))
  return Object.fromEntries(
    Object.entries(stickyFields(document)).filter(([fieldId]) => ids.has(fieldId)),
  )
}

/** The setup with its `fields` taken again from the sticky values (absent when none apply). */
function withRunFields(document: PdfDocument, setup: PdfMeasureRunSetup): PdfMeasureRunSetup {
  const { fields: _old, ...rest } = setup
  const fields = runFields(document, setup.kind, setup.typeId)
  return Object.keys(fields).length ? { ...rest, fields } : rest
}

// The sidebar and the canvas follow the sticky values: they listen here.
const stickyListeners = new Set<() => void>()
let stickyVersion = 0
const stickyChanged = () => {
  stickyVersion++
  for (const listener of stickyListeners) listener()
}

/** Listens to changes of the sticky values (`useSyncExternalStore`); returns the unsubscribe. */
export function subscribeStickyFields(listener: () => void): () => void {
  stickyListeners.add(listener)
  return () => stickyListeners.delete(listener)
}

/** A number that changes with every change of the sticky values (the store's snapshot). */
export const stickyFieldsVersion = (): number => stickyVersion

/** Forgets every document's sticky values (tests). */
export const clearStickyFields = (): void => {
  sticky.clear()
  stickyChanged()
}

/**
 * Sets the sticky value of field `fieldId` in `document`; null clears it. A running takeoff tool
 * keeps its run's values until told through its chip's field (`MEASURE_FIELDS_FIELD`).
 */
export function setStickyField(
  document: PdfDocument,
  fieldId: string,
  value: PdfFieldValue | null,
): void {
  const values = { ...(sticky.get(document.documentId) ?? {}) }
  // An edges-only field is not sticky: clearing it is still allowed.
  if (value !== null && !stickable(document, fieldId)) return
  if (value === null || (Array.isArray(value) && !value.length)) delete values[fieldId]
  else values[fieldId] = value
  sticky.set(document.documentId, values)
  stickyChanged()
}

/**
 * @deprecated takeoff-fields.md: categories are choice fields; read `stickyFields`. The sticky
 * values that are one choice's name, by field id.
 */
export function stickyCategories(document: PdfDocument): Record<string, string> {
  return Object.fromEntries(
    Object.entries(stickyFields(document)).flatMap(([fieldId, value]) =>
      typeof value === 'string' ? [[fieldId, value] as const] : [],
    ),
  )
}

/** @deprecated Use `setStickyField`: the sticky choice `name` of field `fieldId` (null clears it). */
export const setStickyCategory = (
  document: PdfDocument,
  fieldId: string,
  name: string | null,
): void => setStickyField(document, fieldId, name?.trim() ? name.trim() : null)

/** @deprecated Use `subscribeStickyFields`. */
export const subscribeStickyCategories = subscribeStickyFields
/** @deprecated Use `stickyFieldsVersion`. */
export const stickyCategoriesVersion = stickyFieldsVersion
/** @deprecated Use `clearStickyFields`. */
export const clearStickyCategories = clearStickyFields
/** @deprecated Use `clearStickyFields`: the sticky inputs are sticky field values now. */
export const clearStickyInputs = clearStickyFields

/** The bar's Fields chip of a run (`fieldChipValue`). */
export const MEASURE_FIELDS_FIELD = 'measure.fields'
/** @deprecated The Categories chip is the Fields chip (F19): `MEASURE_FIELDS_FIELD`. */
export const MEASURE_CATEGORIES_FIELD = MEASURE_FIELDS_FIELD

/** The field name of a number row of a run: this prefix and the field's id. */
export const MEASURE_FIELD_ROW_PREFIX = 'measure.field:'

/**
 * What a field shows on a run before anything is drawn: the default the condition, its family or
 * the field gives (F5 levels 5 to 7). Zones and views are not known until the object is placed.
 */
function runDefault(
  document: PdfDocument,
  typeId: string | undefined,
  field: PdfField,
): PdfFieldResolved {
  const given = typeId ? conditionFieldDefault(document, typeId, field.id) : null
  const value = given?.default ?? field.default
  const origin: PdfFieldOrigin | null = given ? given.from : field.default ? 'default' : null
  if (!value || !origin) return { fieldId: field.id, value: null, origin: null }
  return value.kind === 'constant'
    ? { fieldId: field.id, value: value.value, origin }
    : { fieldId: field.id, value: null, origin, formula: value.text }
}

/** A field's value on a run: the sticky value by hand over the default, as the next object takes it. */
function runFieldUnit(
  document: PdfDocument,
  setup: Pick<PdfMeasureRunSetup, 'typeId' | 'fields'>,
  field: PdfField,
): PdfFieldUnitValue {
  const below = runDefault(document, setup.typeId, field)
  const held = setup.fields?.[field.id]
  if (held === undefined) return { resolved: below, own: false }
  return {
    own: true,
    resolved: {
      fieldId: field.id,
      value: held,
      origin: 'hand',
      ...(below.origin ? { below: { value: below.value, origin: below.origin } } : {}),
    },
  }
}

/**
 * The bar's **Fields** chip of a takeoff run and its number rows (F19; none for other kinds); Edit
 * sketch's for the edited measurement's values (S9, `numbers: false`). The chip is there without a
 * field too: its list says so and Edit fields… makes one.
 */
export function measureFieldsStatusFields(
  document: PdfDocument,
  setup: Pick<PdfMeasureRunSetup, 'kind' | 'typeId' | 'fields' | 'edgeTags'>,
  options: { numbers?: boolean /** @deprecated `numbers`. */; inputs?: boolean } = {},
): PdfToolStatusField[] {
  if (!isTakeoffKind(setup.kind)) return []
  const context = runFieldContext(document, setup.kind, setup.typeId)
  const fields = runFieldList(document, setup.kind, setup.typeId)
  // The tags of every edge drawn are headings of the same chip (F10; in place of the Edge tags chip).
  const edgeFields = runEdgeTagFields(document, setup)
  const edgeIds = new Set(edgeFields.map((field) => field.id))
  const chip = fieldsStatusField(
    MEASURE_FIELDS_FIELD,
    [
      ...fields
        // TP7: a run's chip stays as it was; Viewing's fields are set on the object or its condition.
        .filter((field) => isChipField(field) && !edgeIds.has(field.id) && !isViewingField(field))
        .map((field) =>
          fieldChipRow(document, field, context, [runFieldUnit(document, setup, field)]),
        ),
      ...edgeFields.map((field) => {
        const tags = setup.edgeTags?.[field.id]
        return fieldChipRow(document, field, { ...context, target: 'edges' }, [
          {
            resolved: {
              fieldId: field.id,
              value: tags ? [...tags] : null,
              origin: tags ? 'hand' : null,
            },
            own: !!tags,
          },
        ])
      }),
    ],
    { familyIds: context.familyIds },
  )
  if (options.numbers === false || options.inputs === false) return [chip]
  // A row per field the condition marks for the bar, and per field the run holds a value of.
  const marked = new Set([
    ...conditionBarFieldIds(document, setup.typeId),
    ...Object.keys(setup.fields ?? {}),
  ])
  const rows = fields
    .filter((field) => isNumberRowField(field) && marked.has(field.id))
    .map((field) =>
      fieldNumberStatusField(document, field, [runFieldUnit(document, setup, field)], {
        field: `${MEASURE_FIELD_ROW_PREFIX}${field.id}`,
        preferences: ZONE_LENGTH_FALLBACK,
      }),
    )
  return [chip, ...rows]
}

/** @deprecated The Categories chip is the Fields chip (F19): `measureFieldsStatusFields`. */
export const measureCategoriesStatusField = measureFieldsStatusFields

/** The setup with field `fieldId` sticky at `value` (null clears it), which stays for the next runs. */
function withStickyField(
  document: PdfDocument,
  setup: PdfMeasureRunSetup,
  fieldId: string,
  value: PdfFieldValue | null,
): PdfMeasureRunSetup {
  setStickyField(document, fieldId, value)
  return withRunFields(document, setup)
}

/** A chip change as the Fields chip emits it; a zone chip's value (`categoryChipValue`) is a set. */
function chipChange(value: unknown) {
  const change = readFieldChipValue(value)
  if (change) return change
  const legacy = readCategoryChipValue(value)
  return legacy
    ? {
        fieldId: legacy.setId,
        op: legacy.name ? ('set' as const) : ('clear' as const),
        name: legacy.name,
      }
    : null
}

/**
 * The setup after the Fields chip or a number row took `value`, or null when the input is neither.
 * A number the field refuses leaves the run as it was.
 */
export function applyMeasureFieldsField(
  document: PdfDocument,
  setup: PdfMeasureRunSetup,
  name: string | null,
  value: unknown,
): PdfMeasureRunSetup | null {
  if (!isTakeoffKind(setup.kind)) return null
  if (name === MEASURE_FIELDS_FIELD) {
    const change = chipChange(value)
    const field = change ? fieldOf(document, change.fieldId) : undefined
    if (!change || !field || !isChipField(field)) return null
    if (runEdgeTagFields(document, setup).some((each) => each.id === field.id)) {
      // An edge tags field (F10): the tags every edge drawn takes from now on.
      const now = setup.edgeTags?.[field.id] ?? []
      const tag = change.name.trim()
      const next =
        change.op === 'clear'
          ? []
          : change.op === 'set'
            ? tag
              ? [tag]
              : []
            : change.op === 'add'
              ? now.includes(tag)
                ? now
                : [...now, tag]
              : now.filter((each) => each !== tag)
      const { [field.id]: _old, ...others } = setup.edgeTags ?? {}
      const tags = next.length ? { ...others, [field.id]: next } : others
      const kept = Object.keys(tags).length ? tags : undefined
      setStickyEdgeTags(document, kept)
      const { edgeTags: _tags, ...rest } = setup
      return kept ? { ...rest, edgeTags: kept } : rest
    }
    if (change.op === 'clear' || (change.op === 'set' && !change.name.trim()))
      return withStickyField(document, setup, field.id, null)
    if (change.op === 'set') {
      const picked = chipNameValue(field, change.name.trim())
      return withStickyField(document, setup, field.id, field.several ? [String(picked)] : picked)
    }
    // Several values (F11): the values in force, the name added or taken off.
    const now = chipNames(runFieldUnit(document, setup, field).resolved.value)
    const next =
      change.op === 'add'
        ? now.includes(change.name)
          ? now
          : [...now, change.name]
        : now.filter((each) => each !== change.name)
    return withStickyField(document, setup, field.id, next.length ? next : null)
  }
  if (!name?.startsWith(MEASURE_FIELD_ROW_PREFIX)) return null
  const field = fieldOf(document, name.slice(MEASURE_FIELD_ROW_PREFIX.length))
  if (!field || !isNumberRowField(field)) return null
  const text = typeof value === 'string' ? value.trim() : value
  if (text === FIELD_RESET_VALUE || text === '' || text === null || text === undefined)
    return withStickyField(document, setup, field.id, null)
  const number = Number(text)
  const refusal = fieldNumberRefusal(
    {
      label: field.name,
      numberKind: field.kind === 'length' ? 'length' : 'number',
      ...(field.id === REPEAT_FIELD_ID ? { repeat: true } : {}),
      ...(fieldAllowsNegative(field) ? { allowNegative: true } : {}),
    },
    number,
  )
  return refusal ? setup : withStickyField(document, setup, field.id, number)
}

/** @deprecated The Categories chip is the Fields chip (F19): `applyMeasureFieldsField`. */
export const applyMeasureCategoriesField = applyMeasureFieldsField

// ── Sticky edge tags ─────────────────────────────────────────────────

const stickyEdges = new Map<string, PdfEdgeTags>()

/** The sticky edge tags of `document`, those of sets gone or no longer on edges left out. */
export const stickyEdgeTags = (document: PdfDocument): PdfEdgeTags | undefined =>
  liveEdgeTags(document, stickyEdges.get(document.documentId))

/** Sets the sticky edge tags of `document` (undefined: none); Edit sketch's chip too. */
export function setStickyEdgeTags(document: PdfDocument, tags: PdfEdgeTags | undefined): void {
  if (tags) stickyEdges.set(document.documentId, tags)
  else stickyEdges.delete(document.documentId)
}

/**
 * The values every edge of the run takes: the chip's edge tags as the edge's `fields`, `{
 * [fieldId]: string[] }` (the chip's ids are tags fields that apply to edges); undefined: none.
 * What the tools write on a vertex, through `withEdgeFields` (`model/edge-tags.ts`).
 */
export function runEdgeFields(
  document: PdfDocument,
  setup: Pick<PdfMeasureRunSetup, 'edgeTags'>,
): PdfFieldValues | undefined {
  const tags = liveEdgeTags(document, setup.edgeTags)
  if (!tags) return undefined
  const fields: PdfFieldValues = {}
  for (const [fieldId, names] of Object.entries(tags))
    if (names.length) fields[fieldId] = [...names]
  return Object.keys(fields).length ? fields : undefined
}

/** Forgets every document's sticky edge tags (tests). */
export const clearStickyEdgeTags = (): void => stickyEdges.clear()

export const MEASURE_EDGE_TAGS_FIELD = 'measure.edgeTags'

export const MEASURE_EDGE_TAGS_NOTE =
  'Every edge drawn takes these tags until they are changed; a change applies from the edge being drawn on.'

/** The bar's Edge tags chip for a Linear, Area or Perimeter run (none without an edge set). */
export function measureEdgeTagsStatusField(
  document: PdfDocument,
  setup: PdfMeasureRunSetup,
): PdfToolStatusField[] {
  // takeoff-fields.md F19: on a takeoff run the Fields chip holds the edge tags fields too.
  if (!hasTaggableEdges(setup.kind) || isTakeoffKind(setup.kind)) return []
  return edgeTagsStatusField(
    document,
    MEASURE_EDGE_TAGS_FIELD,
    setup.edgeTags,
    MEASURE_EDGE_TAGS_NOTE,
  )
}

/**
 * The tags fields (choice, several values as tags) that apply to the edges of a run with edges
 * (F10, F11), in list order: the Fields chip's edge headings, written to `setup.edgeTags`.
 */
function runEdgeTagFields(
  document: PdfDocument,
  setup: Pick<PdfMeasureRunSetup, 'kind' | 'typeId'>,
): PdfField[] {
  if (!hasTaggableEdges(setup.kind) || !isTakeoffKind(setup.kind)) return []
  return fieldsInContext(document, {
    ...runFieldContext(document, setup.kind, setup.typeId),
    target: 'edges',
  }).filter((field) => field.kind === 'choice' && field.several === 'tags')
}

/** The setup after the Edge tags chip changed, or null when the input is not the chip's. */
export function applyMeasureEdgeTagsField(
  document: PdfDocument,
  setup: PdfMeasureRunSetup,
  field: string | null,
  value: unknown,
): PdfMeasureRunSetup | null {
  if (field !== MEASURE_EDGE_TAGS_FIELD || !hasTaggableEdges(setup.kind)) return null
  const changed = withEdgeTagChip(document, setup.edgeTags, value)
  if (!changed) return null
  setStickyEdgeTags(document, changed.tags)
  const { edgeTags: _old, ...rest } = setup
  return changed.tags ? { ...rest, edgeTags: changed.tags } : rest
}

/** The type of `kind` with `typeId` in the document, or null. */
export function measureTypeById(
  document: PdfDocument,
  kind: PdfMeasurementKind,
  typeId: string | null | undefined,
): PdfMeasurementType | null {
  if (!typeId) return null
  return document.records.measurementTypes.find((t) => t.id === typeId && t.kind === kind) ?? null
}

const typeOrDefault = (document: PdfDocument, kind: PdfMeasurementKind, typeId?: string | null) =>
  measureTypeById(document, kind, typeId) ??
  fallbackMeasurementType(document.records.measurementTypes, kind) ??
  defaultMeasurementType(kind)

/** The setup of `type` with own `overrides` (its subject and style in force). */
export function measureSetupOf(
  kind: PdfMeasurementKind,
  type: PdfMeasurementType,
  overrides: PdfMeasurementOverrides,
  options: { label?: string; similar?: boolean } = {},
): PdfMeasureRunSetup {
  return {
    kind,
    typeId: type.id,
    overrides: structuredClone(overrides),
    ...(options.label !== undefined ? { label: options.label } : {}),
    ...measurementSubjectAndStyle(type, overrides),
    similar: !!options.similar,
  }
}

/**
 * The setup a run of `kind` starts with: the seed's type and values (Create Similar), else the
 * remembered type, else the Default; a type no longer in the document falls back to the Default.
 */
export function beginMeasureSetup(
  document: PdfDocument,
  kind: PdfMeasurementKind,
  memory: PdfMeasureTypeMemory | null,
  seed?: PdfMeasureRunSeed,
): PdfMeasureRunSetup {
  const withSticky = (setup: PdfMeasureRunSetup): PdfMeasureRunSetup => {
    const edgeTags = hasTaggableEdges(kind) ? stickyEdgeTags(document) : undefined
    const withFields = withRunFields(document, setup)
    return { ...withFields, ...(edgeTags ? { edgeTags } : {}) }
  }
  if (seed?.typeId !== undefined) {
    const type = typeOrDefault(document, kind, seed.typeId)
    // A dimension's label without its value is its own measured text: not copied (the new dimension
    // follows its type's label).
    const label =
      seed.label !== undefined &&
      isDimensionKind(kind) &&
      !labelHasRef(seed.label, LABEL_KEYS.value)
        ? undefined
        : seed.label
    return withSticky(measureSetupOf(kind, type, seed.overrides ?? {}, { label, similar: true }))
  }
  const remembered = memory?.read(document.documentId, kind) ?? null
  return withSticky(measureSetupOf(kind, typeOrDefault(document, kind, remembered), {}))
}

/** Writes the run's type as the kind's last one (not for a Create Similar run). */
export function rememberMeasureType(
  memory: PdfMeasureTypeMemory | null,
  document: PdfDocument,
  setup: PdfMeasureRunSetup,
): void {
  if (!memory || setup.similar) return
  memory.write(document.documentId, setup.kind, setup.typeId)
}

// ── The Type field ───────────────────────────────────────────────────────────────────────────

export const MEASURE_TYPE_FIELD = 'measure.type'

/** The bar's Type field: the document's types of the kind (Edit sketch's too, S9). */
export function measureTypeStatusField(
  document: PdfDocument,
  setup: Pick<PdfMeasureRunSetup, 'kind' | 'typeId'>,
): StatusField {
  const types = document.records.measurementTypes.filter((t) => t.kind === setup.kind)
  const options = types.map((t) => ({ value: t.id, label: t.name, tooltip: t.name }))
  return {
    kind: 'choice',
    field: MEASURE_TYPE_FIELD,
    // Takeoff kinds call their type a condition.
    label: isTakeoffKind(setup.kind) ? 'Condition' : 'Type',
    as: 'select',
    value: setup.typeId,
    options: options.length
      ? options
      : [{ value: setup.typeId, label: 'Default', tooltip: 'Default' }],
  }
}

/**
 * The setup after the Type field took `value`, or null when the input is not the Type field or
 * names no type of the kind. Own values of the run are kept (they still win over the new type).
 */
export function applyMeasureTypeField(
  document: PdfDocument,
  setup: PdfMeasureRunSetup,
  field: string | null,
  value: unknown,
): PdfMeasureRunSetup | null {
  // The Fields chip and its rows (F19) are fields of the run's setup too.
  const chip =
    applyMeasureFieldsField(document, setup, field, value) ??
    applyMeasureEdgeTagsField(document, setup, field, value)
  if (chip) return chip
  if (field !== MEASURE_TYPE_FIELD || typeof value !== 'string') return null
  const type = measureTypeById(document, setup.kind, value)
  if (!type) return null
  const next = measureSetupOf(setup.kind, type, setup.overrides, {
    label: setup.label,
    similar: setup.similar,
  })
  // The new condition takes the sticky values of the fields that apply to it (U3): a size of the
  // same family keeps them all, and what the last condition skipped comes back on one that uses it.
  return {
    ...withRunFields(document, next),
    ...(setup.edgeTags ? { edgeTags: setup.edgeTags } : {}),
  }
}

// ── Drafts ───────────────────────────────────────────────────────────────────────────────────

/** The draft of a measurement of the run's type on `pageId`. */
export function measureDraft(
  setup: PdfMeasureRunSetup,
  pageId: string,
  geometry: PdfMeasurementGeometryMap[PdfMeasurementKind],
): PdfMarkupDraft {
  return {
    kind: setup.kind,
    pageId,
    geometry: structuredClone(geometry),
    style: structuredClone(setup.style),
    subject: setup.subject,
    measurement: {
      typeId: setup.typeId,
      overrides: structuredClone(setup.overrides),
      ...(setup.label !== undefined ? { label: setup.label } : {}),
      ...(setup.fields && Object.keys(setup.fields).length
        ? { fields: structuredClone(setup.fields) }
        : {}),
    },
  } as PdfMarkupDraft
}
