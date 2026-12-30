/**
 * Takeoff, zones and scales tools of a PDF: conditions and their folders, the Summary's setup and
 * views, zones as `edit_zones` (zones set fields), saved scales, Copy scale and page scales. Each
 * wraps the app's own commands (`../commands/takeoff.ts`, `zones.ts`, `saved-scales.ts`,
 * `scale-pages.ts`) as one undo step "Agent: …".
 */
import { fileSheetQuery } from '../store/file-query'
import * as texts from './takeoff-tool-texts'
import { calibration, calibrationFields } from './edit-tools'
import type { PageRef } from '../../persistence/page-ref'
import type { SheetQuery, ZoneRow } from '../store/types'
import { z } from 'zod'
import { agentOk, withInputAliases } from '../../agent/core/define'
import { compactInput, detailInput, fieldsInput, shapeItems } from '../../agent/core/rows'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { PDF_LINE_PATTERNS } from '../../model/sketch'
import type { UnitFamily } from '../../units/length'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import { saveScaleMutation } from '../commands/saved-scales'
import {
  copyScaleMutation,
  type PdfCopyScaleReport,
  type PdfPageScaleEntry,
  setPageScalesMutation,
} from '../commands/scale-pages'
import {
  addConditionMutation,
  addProjectFamilyMutation,
  addTakeoffFolderMutation,
  deleteConditionMutation,
  deleteTakeoffFolderMutation,
  duplicateConditionMutation,
  editConditionMutation,
  familyChangeRefusal,
  type FamilyMoveReport,
  moveConditionsAcrossFamiliesMutation,
  moveRowsMutation,
  familyMoveRefusal,
  moveConditionsToFamilyMutation,
  moveTakeoffItemsMutation,
  renameTakeoffFolderMutation,
  resetConditionToFamilyMutation,
  saveTakeoffViewMutation,
  setTakeoffFamilyMutation,
  setTakeoffSummaryMutation,
  TAKEOFF_MESSAGES,
  updateTakeoffViewMutation,
} from '../commands/takeoff'
import {
  addZoneMutation,
  renameZoneMutation,
  setZoneColorMutation,
  setZoneFieldsMutation,
  setZoneTintMutation,
} from '../commands/zones'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { isDefaultMeasurementType } from '../model/measurement-type'
import { conditionsOf } from '../model/takeoff-tree'
import { fieldFormulaUnitCheck } from '../takeoff/field-values'
import { zoneFieldsLabel } from '../takeoff/zones'
import { pageScaleOf } from '../measure/regions'
import { ratioScaleInput } from '../measure/scale-list'
import type { PdfDocument } from '../model/document'
import { customColumnIdOf, customColumnKey } from '../model/markups-list'
import { formulaNameKey } from '../list/custom-columns'
import { defaultMeasureFormat } from '../model/factory'
import { PDF_FONT_FAMILIES, type PdfZoneMarkup } from '../model/markup'
import { isZoneMarkup, ZONE_LABEL_SEPARATOR } from '../model/zone'
import { newPdfId } from '../model/document'
import {
  addFieldChoiceMutation,
  setFieldDefaultMutation,
  setFieldZoneOptOutMutation,
} from '../commands/field-list'
import {
  fieldFormulaBlock,
  fieldReadOnlyMessage,
  type PdfField,
  type PdfFieldDefault,
  type PdfFieldDefaults,
  type PdfFieldPlaceValue,
  type PdfFieldPlaceValues,
} from '../model/field'
import {
  type AgentFieldInput,
  fieldNameOf,
  isFieldRefRefusal,
  namedFieldDefaults,
  newChoiceNames,
  pdfFieldOf,
  pdfFieldValueOf,
  projectFieldsOf,
  sizeFieldOf,
} from './field-refs'
import {
  conditionFamilyFolder,
  isExtraCondition,
  isUnsortedCondition,
  folderChain,
  folderPathName,
  familySource,
} from '../model/condition-family'
import {
  GROUP_FOLDER_NAMES,
  groupFolderOf,
  newConditionGroupKind,
} from '../checklist/condition-groups'
import { takeoffFolderSubtree } from '../model/takeoff-tree'
import { addFamilySizesMutation, type FamilySize, parseSizeList } from '../commands/family-sizes'
import {
  type PdfMeasurementType,
  PDF_BAND_JUSTIFICATIONS,
  PDF_COUNT_SHAPES,
  PDF_LINEAR_DRAW_AS,
} from '../model/measurement-type'
import {
  conditionKindOf,
  isTakeoffKind,
  PDF_SCHEDULE_TARGETS,
  type PdfScheduleTarget,
  PDF_FAMILY_FIELDS,
  PDF_TAKEOFF_SUMMARY_COLUMNS,
  type PdfConditionFamily,
  type PdfTakeoffBreakdown,
  type PdfTakeoffKind,
  isBuiltinSummaryColumn,
  type PdfTakeoffSummaryColumnKey,
  type PdfTakeoffSummarySetup,
} from '../model/takeoff'
import {
  matchCondition,
  matchFolder,
  noConditionRefusal,
  noFolderRefusal,
  resolveFolderRef,
  unknownConditionRefusal,
  unknownFolderRefusal,
} from './condition-refs'
import {
  definePdfEditTool,
  definePdfTool,
  type PdfEditTool,
  pointToMm,
  ptPoint,
  ptToMm,
  round,
} from './define'
import { actionFieldRefusal, conditionFieldRefusal } from './kind-fields'
import type { PdfAgentHost } from './host'
import { PDF_COLUMN_EDIT_TOOLS } from './column-tools'
import { fieldSummary, namedPlaceValues } from './field-tools'
import { scaleSummary } from './summaries'
import { partialField } from './query-coverage'
import { colorInput, pageRef, pageRefs, resolvePage, resolvePages } from './tool-helpers'
import { resolveQueryPages } from './page-resolver'
import { fillPatternInput } from './text-input'

/** Ids the plans give new records, so results can name them. */
const newIds = () => {
  const made: string[] = []
  return { made, options: { onAdded: (id: string) => void made.push(id) } }
}

// ── Conditions ─────────────────────────────────────────────────────────────────────────────────

const CONDITION_KINDS = {
  linear: 'measure-polylength',
  area: 'measure-area',
  perimeter: 'measure-perimeter',
  count: 'measure-count',
} as const satisfies Record<string, PdfTakeoffKind>

const conditionValues = {
  subject: z.string().max(200).nullable().optional(),
  label: z
    .string()
    .max(2000)
    .nullable()
    .optional()
    .describe(
      'The label on its objects (pdf-labels.md, LB14): text with references in brackets ([q:1] to [q:3] its quantities, [name] the condition, [zone:<set id>] a category or zone value, [col:<column id>], [subject], [page]; \\[ a literal bracket), a line break for another line, empty for no label; null the default ([q:1])',
    ),
  strokeColor: colorInput.nullable().optional(),
  fillColor: colorInput.nullable().optional(),
  // Areas and sized counts draw it over their fill.
  fillPattern: fillPatternInput.optional(),
  opacity: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('The line’s opacity, and the fill’s too unless fillOpacity is given'),
  fillOpacity: z.number().min(0).max(1).optional().describe('The fill’s opacity alone'),
  lineWidth: z.number().min(0).max(100).optional().describe('PDF points'),
  linePattern: z.enum(PDF_LINE_PATTERNS).optional(),
  textSizePt: z.number().min(1).max(400).nullable().optional(),
  textColor: colorInput.nullable().optional(),
  // Schema 56: the label's typeface, background and Follow line. Kept short: create_condition is in
  // the PDF core, under TB-6's 10k-token budget (tool-list.test.ts).
  textFamily: z.enum(PDF_FONT_FAMILIES).nullable().optional(),
  textBackground: colorInput.nullable().optional(),
  textFollowsLine: z.boolean().nullable().optional().describe('true: line color'),
  depthMm: z.number().positive().nullable().optional().describe('Area: the input Thickness'),
  heightMm: z
    .number()
    .positive()
    .nullable()
    .optional()
    .describe('Linear, perimeter, sized count: the Height field’s default'),
  deductMm: z.number().positive().nullable().optional().describe('The Deduct field’s default'),
  slopeDeg: z.number().min(0).lt(90).nullable().optional(),
  wastePercent: z
    .number()
    .min(0)
    .max(1000)
    .nullable()
    .optional()
    .describe('No assembly only: a formula; an assembly holds its own waste'),
  drawAs: z.enum(PDF_LINEAR_DRAW_AS).nullable().optional().describe('Linear: line or band'),
  thicknessMm: z.number().positive().nullable().optional().describe('Linear band: real thickness'),
  justification: z.enum(PDF_BAND_JUSTIFICATIONS).nullable().optional(),
  countShape: z.enum(PDF_COUNT_SHAPES).nullable().optional(),
  countDiameterMm: z.number().positive().nullable().optional(),
  countWidthMm: z.number().positive().nullable().optional(),
  countLengthMm: z.number().positive().nullable().optional(),
  // TF1, TF2 (schema 58). Kept short for the PDF core's budget.
  attachedFaces: z
    .number()
    .int()
    .min(0)
    .max(4)
    .nullable()
    .optional()
    .describe('Rectangular count: faces against a wall, off Contact area; gives Wall deduction'),
  sizeIsProjection: z
    .boolean()
    .nullable()
    .optional()
    .describe('With attachedFaces: the size is the projection out of the wall'),
  fieldDefaults: z
    .record(
      z.string().min(1),
      z
        .union([
          z.number(),
          z.string().min(1).max(200),
          z.boolean(),
          z.array(z.string().min(1).max(200)).max(200),
          z.strictObject({ formula: z.string().min(1).max(2000) }),
        ])
        .nullable(),
    )
    .nullable()
    .optional()
    .describe(
      'takeoff-fields.md F4: the default its objects take per field (field id or name → a value, lengths in real mm, a choice by id or name, or { formula: "[Area] * [Thickness]" }) when nothing stronger gives one (by hand, zone, view); null for a field clears that default, null for the whole field clears every default given here',
    ),
  fieldZoneOptOut: z
    .array(z.string().min(1))
    .max(50)
    .nullable()
    .optional()
    .describe(
      'F9: fields (id, id prefix or name) whose zones and views it ignores: always its default there. Replaces the list; null clears it.',
    ),
  hostConditionId: z
    .string()
    .nullable()
    .optional()
    .describe(
      'WB-T15, WE36: the Linear or Perimeter condition this area or sized count belongs to: its objects are rows on its host’s tab, reading the host condition’s sizes and inputs; null: none',
    ),
}

type ConditionValues = {
  [K in keyof typeof conditionValues]?: z.output<(typeof conditionValues)[K]>
}

const has = (input: object, key: string) => (input as Record<string, unknown>)[key] !== undefined

/**
 * The values patch of the condition fields given; null when none is. With `document`, sizes that
 * became fields (M5) are left to `fieldStepsOf`.
 */
function valuesPatch(
  input: ConditionValues,
  document?: PdfDocument,
): PdfMeasurementValuesPatch | null {
  const patch: PdfMeasurementValuesPatch = {}
  const style: Record<string, unknown> = {}
  if (has(input, 'strokeColor')) style.strokeColor = input.strokeColor
  if (has(input, 'fillColor')) style.fillColor = input.fillColor
  if (has(input, 'fillPattern')) style.fillPattern = input.fillPattern
  if (has(input, 'opacity')) style.opacity = style.fillOpacity = input.opacity
  if (has(input, 'fillOpacity')) style.fillOpacity = input.fillOpacity
  if (has(input, 'lineWidth')) style.lineWidthMm = ptToMm(input.lineWidth!)
  if (has(input, 'linePattern')) style.linePattern = input.linePattern
  if (Object.keys(style).length) patch.style = style
  for (const key of [
    'subject',
    'label',
    'textSizePt',
    'textColor',
    'textFamily',
    'textBackground',
    'textFollowsLine',
    'drawAs',
    'thicknessMm',
    'justification',
    'countShape',
    'countDiameterMm',
    'countWidthMm',
    'countLengthMm',
    'attachedFaces',
    'sizeIsProjection',
    'hostConditionId',
  ] as const)
    if (has(input, key)) (patch as Record<string, unknown>)[key] = input[key]
  const quantities: Record<string, unknown> = {}
  // M5: a size that became a field is the field's default (`fieldStepsOf`); the rest stay here.
  for (const key of ['depthMm', 'heightMm', 'deductMm', 'wastePercent'] as const)
    if (has(input, key) && !(document && sizeFieldOf(document, key))) quantities[key] = input[key]
  if (has(input, 'slopeDeg'))
    quantities.slopeRad = input.slopeDeg === null ? null : (input.slopeDeg! * Math.PI) / 180
  if (Object.keys(quantities).length) patch.quantities = quantities
  return Object.keys(patch).length ? patch : null
}

/** U1: the refusal of a field whose Used by leaves out family `folderId`; null when it reaches it. */
function fieldNotUsedRefusal(
  field: PdfField,
  folderId: string | null | undefined,
): { refusal: string } | null {
  if (!field.usedBy?.length || (folderId && field.usedBy.includes(folderId))) return null
  return {
    refusal: `${field.name} is not used by this condition’s family; add the family to its Used by first (manage_takeoff_fields edit_field usedBy).`,
  }
}

/**
 * The steps that write `input`'s field defaults and opt-outs on condition `typeId()` (read when the
 * step runs, so a condition made in the same step has its id): `fieldDefaults` and the sizes that
 * became fields (M5) through `setFieldDefaultMutation`, `fieldZoneOptOut` on the condition (F9).
 * `current` gives the defaults a whole-field null clears. The refusal of an unknown field or a
 * value of the wrong kind.
 */
function fieldStepsOf(
  document: PdfDocument,
  input: ConditionValues,
  typeId: () => string,
  current?: PdfMeasurementType,
  folderId?: string | null,
): HistoryMutation<PdfDocument>[] | { refusal: string } {
  const defaults = new Map<string, PdfFieldDefault | null>()
  if (input.fieldDefaults === null)
    for (const id of Object.keys(current?.fieldDefaults ?? {})) defaults.set(id, null)
  const steps: HistoryMutation<PdfDocument>[] = []
  for (const [ref, raw] of Object.entries(input.fieldDefaults ?? {})) {
    const field = pdfFieldOf(document, ref, { writable: true })
    if (isFieldRefRefusal(field)) return field
    if (raw === null) {
      defaults.set(field.id, null)
      continue
    }
    const refusal = fieldNotUsedRefusal(field, folderId)
    if (refusal) return refusal
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      defaults.set(field.id, { kind: 'formula', text: raw.formula })
      continue
    }
    const value = pdfFieldValueOf(field, raw as AgentFieldInput)
    if (isFieldRefRefusal(value)) return value
    // F16: a new choice is added to the field first.
    for (const name of newChoiceNames(field, value))
      steps.push(addFieldChoiceMutation(field.id, name))
    defaults.set(field.id, { kind: 'constant', value })
  }
  for (const key of ['depthMm', 'heightMm', 'deductMm', 'wastePercent'] as const) {
    const field = has(input, key) ? sizeFieldOf(document, key) : undefined
    if (!field || defaults.has(field.id)) continue
    const value = input[key]
    defaults.set(
      field.id,
      value === null || value === undefined ? null : { kind: 'constant', value },
    )
  }
  for (const [id, value] of defaults)
    steps.push((candidate, base) =>
      setFieldDefaultMutation({ typeId: typeId() }, id, value)(candidate, base),
    )
  if (has(input, 'fieldZoneOptOut')) {
    const ids: string[] = []
    for (const ref of input.fieldZoneOptOut ?? []) {
      const field = pdfFieldOf(document, ref, { writable: true })
      if (isFieldRefRefusal(field)) return field
      if (!ids.includes(field.id)) ids.push(field.id)
    }
    // F9: each change through H's command; the list ends as `ids`.
    steps.push((candidate, base) => {
      const type = candidate.records.measurementTypes.find((item) => item.id === typeId())
      if (!type) return
      const before = type.fieldZoneOptOut ?? []
      const target = { typeId: typeId() }
      for (const id of before)
        if (!ids.includes(id)) setFieldZoneOptOutMutation(target, id, false)(candidate, base)
      for (const id of ids)
        if (!before.includes(id)) setFieldZoneOptOutMutation(target, id, true)(candidate, base)
    })
  }
  return steps
}

/** The fields of a condition outside its style and quantities, as saved (absent ones left out). */
const CONDITION_SHAPE_FIELDS = [
  'labelText',
  'textSizePt',
  'textColor',
  'textFamily',
  'textBackground',
  'textFollowsLine',
  'drawAs',
  'thicknessMm',
  'justification',
  'countSymbol',
  'countSizeMm',
  'countShape',
  'countDiameterMm',
  'countWidthMm',
  'countLengthMm',
  'countQuantities',
  'attachedFaces',
  'sizeIsProjection',
] as const

function conditionShape(type: PdfMeasurementType): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of CONDITION_SHAPE_FIELDS) {
    const value = (type as unknown as Record<string, unknown>)[key]
    // The label as the `label` input writes it.
    if (value !== undefined) out[key === 'labelText' ? 'label' : key] = value
  }
  return out
}

/**
 * The query of an edit's document (a result, a dry run's preview): the file store's. PS-7: in
 * project mode the store's query after the edit is applied.
 */
const editedQuery = (after: PdfDocument): SheetQuery => fileSheetQuery(after)

function conditionSummary(query: SheetQuery, document: PdfDocument, id: string) {
  const type = document.records.measurementTypes.find((item) => item.id === id)
  if (!type || !isTakeoffKind(type.kind)) return { id }
  const folder = document.records.takeoffFolders.find((item) => item.id === type.folderId)
  return {
    id,
    name: type.name,
    kind: conditionKindOf(type.kind),
    folder: folder ? { id: folder.id, name: folder.name } : null,
    // The fields it takes from a family, and those it sets itself.
    ...familySummary(document, type),
    subject: type.subject,
    style: {
      strokeColor: type.style.strokeColor,
      fillColor: type.style.fillColor,
      ...(type.style.fillPattern ? { fillPattern: type.style.fillPattern } : {}),
      opacity: type.style.opacity,
      fillOpacity: type.style.fillOpacity,
      lineWidth: round(type.style.lineWidthMm / (25.4 / 72)),
      linePattern: type.style.linePattern,
    },
    // What the drawing reads; Thickness, Height, Deduct and Waste are field defaults (M5).
    quantities: type.quantities,
    ...(type.fieldDefaults && Object.keys(type.fieldDefaults).length
      ? { fieldDefaults: namedFieldDefaults(document, type.fieldDefaults) }
      : {}),
    ...(type.drawFrom ? { drawFrom: type.drawFrom } : {}),
    ...(type.perimeterReads ? { perimeterReads: type.perimeterReads } : {}),
    ...(type.hostConditionId ? { hostConditionId: type.hostConditionId } : {}),
    // The condition's own shape and size: dry runs echo the whole condition.
    ...conditionShape(type),
    ...(type.fieldZoneOptOut
      ? { fieldZoneOptOut: type.fieldZoneOptOut.map((id) => fieldNameOf(document, id)) }
      : {}),
    objectCount: query.recordRefs({ typeIds: [id] }).length,
  }
}

/**
 * What a committed condition edit answers: what names it, where it sits, what its family gives it
 * and how many objects follow it. A dry run answers the whole
 * condition (`conditionSummary`) to be checked; after the edit its appearance, quantities and
 * shape are what the agent just gave (`get_takeoff_setup` lists them).
 */
function conditionMade(document: PdfDocument, id: string, context?: { dryRun?: boolean }) {
  const summary = conditionSummary(editedQuery(document), document, id)
  if (context?.dryRun || !('name' in summary)) return summary
  return {
    id,
    name: summary.name,
    kind: summary.kind,
    folder: summary.folder,
    ...('inheritedFrom' in summary ? { inheritedFrom: summary.inheritedFrom } : {}),
    ...('familyOverrides' in summary ? { familyOverrides: summary.familyOverrides } : {}),
    objectCount: summary.objectCount,
    ...familyWord(document, id),
  }
}

/**
 * Where a condition stands (WE23): in its family (the nearest family folder), an Extra of it (a
 * family marked Extras, or another condition's), or on Unsorted: in no family.
 */
function familyWord(document: PdfDocument, id: string) {
  const folders = document.records.takeoffFolders
  const type = document.records.measurementTypes.find((entry) => entry.id === id)
  if (!type) return {}
  const family = conditionFamilyFolder(folders, type)
  const extra = isExtraCondition(folders, type) ? { extra: true as const } : {}
  if (family) return { family: folderPathName(folders, family.id), ...extra }
  if (!isUnsortedCondition(folders, type)) return extra
  return {
    unsorted: true,
    note: 'No family holds it: on Unsorted (move_out_of_unsorted).',
  }
}

/** A condition's family fields: which are inherited, from which folder, which overridden. */
function familySummary(document: PdfDocument, type: PdfMeasurementType) {
  const folders = document.records.takeoffFolders
  const inherited: Record<string, string> = {}
  for (const field of AGENT_FAMILY_FIELDS) {
    const source = familySource(folders, type, field)
    if (source && !type.familyOverrides?.includes(field)) inherited[field] = source.folder.name
  }
  return Object.keys(inherited).length || type.familyOverrides
    ? {
        inheritedFrom: inherited,
        ...(type.familyOverrides ? { familyOverrides: [...type.familyOverrides] } : {}),
      }
    : {}
}

/** The family fields the agent reads and resets. */
const familyFieldInput = z.enum(PDF_FAMILY_FIELDS)
const AGENT_FAMILY_FIELDS = familyFieldInput.options

const folderIdInput = z
  .string()
  .nullable()
  .optional()
  .describe('A family (takeoff folder) id or name; null: top level')

/** A family by id, name or path, instead of folderId. */
const familyInput = z
  .string()
  .min(1)
  .optional()
  .describe('A family: folder id, name or path (“Decks › PT”); instead of folderId')

/** The folder id `input` names by `folderId` or `family`; a refusal when both or none fit. */
function folderOfInput(
  document: PdfDocument,
  input: { folderId?: string | null; family?: string },
): { folderId?: string | null } | string {
  if (input.family === undefined) {
    const id = input.folderId
    if (id && !document.records.takeoffFolders.some((folder) => folder.id === id))
      return noFolderRefusal(id)
    return { folderId: id }
  }
  if (input.folderId !== undefined) return 'Give folderId or family, not both.'
  const folder = resolveFolderRef(document, input.family)
  return 'refusal' in folder ? folder.refusal : { folderId: folder.folderId }
}

/**
 * Where a new condition given no folder goes (RY3 follow-up): the folder of the group its name and
 * kind name (`newConditionGroupKind`), an existing one (`groupFolderOf`) or a new top-level folder
 * named as the starter template names it. Null when the condition is of no group.
 */
function groupFiling(
  document: PdfDocument,
  condition: { kind: string; name: string; depthMm?: number | null },
): { group: string; folderId: string; folderName: string; created: boolean } | null {
  const kind = newConditionGroupKind(condition)
  if (!kind) return null
  const group = GROUP_FOLDER_NAMES[kind]
  const found = groupFolderOf(document.records.takeoffFolders, kind)
  if (found) return { group, folderId: found.id, folderName: found.name, created: false }
  return { group, folderId: newPdfId(), folderName: GROUP_FOLDER_NAMES[kind], created: true }
}

const createCondition = definePdfEditTool({
  name: 'create_condition',
  title: 'Create condition',
  description: texts.CREATE_CONDITION_TEXT,
  input: z.strictObject({
    kind: z.enum(['linear', 'area', 'perimeter', 'count']),
    name: z.string().min(1).max(200),
    folderId: folderIdInput,
    family: familyInput,
    ...conditionValues,
  }),
  plan(host, input) {
    const { made, options } = newIds()
    // C8: a field that does not apply to the kind is refused, never dropped.
    const misfit = conditionFieldRefusal(CONDITION_KINDS[input.kind], input)
    if (misfit) return misfit
    const folder = folderOfInput(host.document(), input)
    if (typeof folder === 'string') return folder
    // RY3 (OP-Z): a slab, deck, footing, beam or column condition given no folder or family is
    // filed in its group's folder, so the checklist's group formulas read it.
    const filed =
      input.folderId === undefined && input.family === undefined
        ? groupFiling(host.document(), {
            kind: CONDITION_KINDS[input.kind],
            name: input.name,
            depthMm: input.depthMm,
          })
        : null
    // TK28: checked against where it lands, the group's folder included.
    const document = host.document()
    const landing = filed?.folderId ?? folder.folderId
    const values = valuesPatch(input, document)
    const fieldSteps = fieldStepsOf(document, input, () => made[0], undefined, landing)
    if ('refusal' in fieldSteps) return fieldSteps.refusal
    const add = addConditionMutation(
      {
        kind: CONDITION_KINDS[input.kind],
        name: input.name,
        folderId: filed?.folderId ?? folder.folderId ?? null,
        ...(values ? { values } : {}),
      },
      options,
    )
    const makeFolder = filed?.created
      ? addTakeoffFolderMutation(filed.folderName, null, { newId: () => filed.folderId })
      : null
    return {
      label: 'Create condition',
      mutate: (candidate, base) => {
        makeFolder?.(candidate, base)
        add(candidate, base)
        for (const step of fieldSteps) step(candidate, base)
      },
      result: (after, context) => ({
        condition: conditionMade(after, made[0], context),
        ...(filed
          ? {
              filed: {
                group: filed.group,
                folder: filed.folderName,
                ...(filed.created ? { createdFolder: true } : {}),
                note: `Filed in “${filed.folderName}”${filed.created ? ' (a new folder)' : ''}, the ${filed.group} group, so checklist formulas reading group("${filed.group}") count it. Give folderId (null: top level) or family to file it elsewhere.`,
              },
            }
          : {}),
      }),
    }
  },
})

const editCondition = definePdfEditTool({
  name: 'edit_condition',
  title: 'Edit condition',
  description:
    'Changes a takeoff condition (`conditionId`): name, folder (folderId, null for the top level, or family: a family folder by name or path, whose values it takes, CF-1) and any of the appearance and quantity fields of create_condition (null resets one); fieldDefaults merges per field (null for a field clears its default; null for the whole clears every default), fieldZoneOptOut replaces the opt-outs. Every object of the condition follows. One undo step.',
  aliases: { id: 'conditionId' },
  input: z.strictObject({
    conditionId: z.string(),
    name: z.string().min(1).max(200).optional(),
    folderId: folderIdInput,
    family: familyInput,
    ...conditionValues,
    resetToFamily: z
      .union([z.literal(true), z.array(familyFieldInput).min(1)])
      .optional()
      .describe(
        'CF-1: take the family’s value again for these fields (true: every family field); a field set here otherwise becomes an override of the family',
      ),
  }),
  plan(host, input) {
    const document = host.document()
    const current = document.records.measurementTypes.find((type) => type.id === input.conditionId)
    if (!current || !isTakeoffKind(current.kind)) return noConditionRefusal(input.conditionId)
    // C8: a field that does not apply to the condition's kind is refused, never dropped.
    const misfit = conditionFieldRefusal(current.kind, input, current.name)
    if (misfit) return misfit
    const folder = folderOfInput(document, input)
    if (typeof folder === 'string') return folder
    const landing = folder.folderId !== undefined ? folder.folderId : current.folderId
    const values = valuesPatch(input, document)
    const fieldSteps = fieldStepsOf(document, input, () => current.id, current, landing)
    if ('refusal' in fieldSteps) return fieldSteps.refusal
    if (
      input.name === undefined &&
      folder.folderId === undefined &&
      !values &&
      !fieldSteps.length &&
      !input.resetToFamily
    )
      return 'Name at least one field to change.'
    const edit = editConditionMutation(input.conditionId, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(folder.folderId !== undefined ? { folderId: folder.folderId } : {}),
      ...(values ? { values } : {}),
    })
    const reset = input.resetToFamily
    return {
      label: 'Edit condition',
      mutate: (candidate, base) => {
        edit(candidate, base)
        for (const step of fieldSteps) step(candidate, base)
        if (reset)
          resetConditionToFamilyMutation(input.conditionId, reset === true ? undefined : reset)(
            candidate,
            base,
          )
      },
      result: (after, context) => ({
        condition: conditionMade(after, input.conditionId, context),
      }),
    }
  },
})

const duplicateCondition = definePdfEditTool({
  name: 'duplicate_condition',
  title: 'Duplicate condition',
  description:
    'Copies a condition (`conditionId`; the copy is "<name> 2", right after it, in its family, so it takes the family’s values at once and nothing goes in the book); `name`, folderId or family (another home for the copy) and the fields of create_condition apply to the copy only. Returns the copy.',
  aliases: { id: 'conditionId' },
  input: z.strictObject({
    conditionId: z.string(),
    name: z.string().min(1).max(200).optional(),
    folderId: folderIdInput,
    family: familyInput,
    ...conditionValues,
  }),
  plan(host, input) {
    const { made, options } = newIds()
    const document = host.document()
    const current = document.records.measurementTypes.find((type) => type.id === input.conditionId)
    if (!current || !isTakeoffKind(current.kind)) return noConditionRefusal(input.conditionId)
    // C8: the copy is of the condition's kind.
    const misfit = conditionFieldRefusal(current.kind, input)
    if (misfit) return misfit
    const folder = folderOfInput(document, input)
    if (typeof folder === 'string') return folder
    const landing = folder.folderId !== undefined ? folder.folderId : current.folderId
    const values = valuesPatch(input, document)
    const fieldSteps = fieldStepsOf(document, input, () => made[0], current, landing)
    if ('refusal' in fieldSteps) return fieldSteps.refusal
    const edit =
      input.name !== undefined || values || folder.folderId !== undefined
        ? {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(folder.folderId !== undefined ? { folderId: folder.folderId } : {}),
            ...(values ? { values } : {}),
          }
        : undefined
    return {
      label: 'Duplicate condition',
      mutate: (candidate, base) => {
        duplicateConditionMutation(input.conditionId, options, edit)(candidate, base)
        for (const step of fieldSteps) step(candidate, base)
      },
      result: (after, context) => ({ condition: conditionMade(after, made[0], context) }),
    }
  },
})

const moveOutOfUnsorted = definePdfEditTool({
  name: 'move_out_of_unsorted',
  title: 'Move out of Unsorted',
  description: texts.MOVE_OUT_OF_UNSORTED_TEXT,
  input: z.strictObject({
    conditionIds: z.array(z.string()).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    all: z.boolean().optional(),
    family: z.string().min(1).describe('A family: folder id, name or path (“Decks › PT”)'),
  }),
  plan(host, input) {
    const document = host.document()
    const folder = resolveFolderRef(document, input.family)
    if ('refusal' in folder) return folder.refusal
    const records = document.records
    const ids = input.all
      ? conditionsOf(records)
          .filter(
            (type) =>
              !isDefaultMeasurementType(type) &&
              type.folderId !== folder.folderId &&
              isUnsortedCondition(records.takeoffFolders, type),
          )
          .map((type) => type.id)
      : (input.conditionIds ?? [])
    if (input.all && input.conditionIds) return 'Give conditionIds or all, not both.'
    if (!ids.length)
      return input.all ? 'No condition is on Unsorted.' : 'Give the conditionIds, or all: true.'
    const refusal = familyMoveRefusal(records, ids, folder.folderId)
    if (refusal) return refusal
    let moved: FamilyMoveReport[] = []
    return {
      label: 'Move out of Unsorted',
      mutate: moveConditionsToFamilyMutation(ids, folder.folderId, {
        onMoved: (list) => (moved = list),
      }),
      result: () => ({ family: folderPathName(records.takeoffFolders, folder.folderId), moved }),
    }
  },
})

const moveToFamily = definePdfEditTool({
  name: 'move_to_family',
  title: 'Move to family',
  description: texts.MOVE_TO_FAMILY_TEXT,
  input: z.strictObject({
    conditionIds: z.array(z.string()).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    rows: z
      .array(
        z.strictObject({
          markupId: z.string().min(1),
          zones: z
            .array(z.strictObject({ setId: z.string(), zoneId: z.string() }))
            .max(8)
            .optional(),
        }),
      )
      .min(1)
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional(),
    family: z.string().min(1).describe('A family: folder id, name or path (“Decks › PT”)'),
    conditionId: z.string().optional().describe('The condition chosen rows go to.'),
    conditionName: z.string().min(1).max(200).optional(),
    cut: z.boolean().default(false),
    effectShown: z.literal(true).describe(texts.EFFECT_SHOWN_TEXT),
  }),
  plan(host, input) {
    const document = host.document()
    const records = document.records
    const folder = resolveFolderRef(document, input.family)
    if ('refusal' in folder) return folder.refusal
    if (!input.conditionIds === !input.rows) return 'Give conditionIds or rows.'
    if (input.conditionIds) {
      const refusal = familyChangeRefusal(records, input.conditionIds, folder.folderId)
      if (refusal) return refusal
      let moved: FamilyMoveReport[] = []
      return {
        label: 'Move to family',
        mutate: moveConditionsAcrossFamiliesMutation(input.conditionIds, folder.folderId, {
          onMoved: (list) => (moved = list),
        }),
        result: () => ({ family: folderPathName(records.takeoffFolders, folder.folderId), moved }),
      }
    }
    const rows = input.rows ?? []
    const first = records.markups.find((markup) => markup.id === rows[0].markupId)
    if (!first || !('typeId' in first)) return `There is no takeoff markup "${rows[0].markupId}".`
    if (!input.conditionId && !input.conditionName)
      return 'Name the condition the rows go to: conditionName or conditionId.'
    let moved: { typeId: string; markupIds: string[] } | null = null
    return {
      label: 'Move to family',
      mutate: moveRowsMutation(
        rows.map(({ markupId, zones }) => ({
          markupId,
          ...(input.cut && zones ? { cutAt: zones } : {}),
        })),
        input.conditionId
          ? { conditionId: input.conditionId }
          : {
              folderId: folder.folderId,
              name: input.conditionName!,
              fromConditionId: first.typeId as string,
            },
        { onMovedRows: (done) => (moved = done) },
      ),
      result: () => ({ family: folderPathName(records.takeoffFolders, folder.folderId), moved }),
    }
  },
})

const deleteCondition = definePdfEditTool({
  name: 'delete_condition',
  title: 'Delete condition',
  description:
    'Deletes a takeoff condition (`conditionId`). One with objects is refused unless withObjects is true (its objects are deleted too). The last condition of a kind stays.',
  aliases: { id: 'conditionId' },
  input: z.strictObject({
    conditionId: z.string(),
    withObjects: z.boolean().default(false),
  }),
  plan: (host, input) => {
    const current = host
      .document()
      .records.measurementTypes.find((type) => type.id === input.conditionId)
    if (!current || !isTakeoffKind(current.kind)) return noConditionRefusal(input.conditionId)
    return {
      label: 'Delete condition',
      mutate: deleteConditionMutation(input.conditionId, input.withObjects),
      result: () => ({ deletedConditionId: input.conditionId }),
    }
  },
})

const addFamilySizes = definePdfEditTool({
  name: 'add_family_sizes',
  title: 'Add family sizes',
  description:
    'New sizes (CF-5): adds one condition per size to a family (familyId: a takeoff folder by id, prefix, name or path), each taking the family’s values and in a color of its own, one undo step. kind linear (sides: width, depth: a band of that width with the depth as Height), count (width, length; one side: round of that diameter), area (depth) or perimeter (height: its wall height); default the kind of the family’s first condition. Give sizes as [{ name, sidesMm }] or list as text ("B1 24x30, B2 18x36", one per line or comma; bare numbers in inches below 100 and millimeters from 100, units written win). A name the kind already has is refused.',
  input: z.strictObject({
    familyId: z.string(),
    kind: z.enum(['linear', 'area', 'perimeter', 'count']).optional(),
    sizes: z
      .array(
        z.strictObject({
          name: z.string().min(1).max(200),
          sidesMm: z.array(z.number().positive()).max(2).default([]),
        }),
      )
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional(),
    list: z.string().max(20000).optional(),
  }),
  plan(host, input) {
    const records = host.document().records
    if (!records.takeoffFolders.some((folder) => folder.id === input.familyId))
      return noFolderRefusal(input.familyId)
    const inside = takeoffFolderSubtree(records.takeoffFolders, input.familyId)
    const kind = input.kind
      ? CONDITION_KINDS[input.kind]
      : (records.measurementTypes.find(
          (type) => isTakeoffKind(type.kind) && type.folderId && inside.has(type.folderId),
        )?.kind as PdfTakeoffKind | undefined)
    if (!kind) return 'Give the kind: the family has no condition yet.'
    const sizes: FamilySize[] = (input.sizes ?? []).map((size) => ({
      name: size.name,
      sides: size.sidesMm,
    }))
    if (input.list) {
      const parsed = parseSizeList(input.list, null)
      if (parsed.errors.length) return `These sizes cannot be read: ${parsed.errors.join('; ')}.`
      sizes.push(...parsed.sizes)
    }
    if (!sizes.length) return 'Give sizes or a list.'
    const { made, options } = newIds()
    return {
      label: `New sizes (${sizes.length})`,
      mutate: addFamilySizesMutation(input.familyId, kind, sizes, options),
      result: (after, context) => ({
        conditions: made.map((id) => conditionMade(after, id, context)),
      }),
    }
  },
})

/** The parent folder `parentId` names (id, prefix, name or path); null: top level. */
function parentFolderOf(
  document: PdfDocument,
  parentId: string | null | undefined,
): { parentId: string | null } | string {
  if (parentId === undefined || parentId === null) return { parentId: null }
  const folder = matchFolder(document, parentId)
  if (!folder) return noFolderRefusal(parentId)
  return 'refusal' in folder ? folder.refusal : { parentId: folder.id }
}

/**
 * The conditions and folders `move` moves: `conditionIds` and `folderIds` (resolved before the plan
 * by `resolveTakeoffRefs`), and the old mixed `ids` (AT2: one release), each a folder or condition
 * by id, prefix or name; or the refusal of one that is neither.
 */
function takeoffItemsToMove(
  document: PdfDocument,
  input: { conditionIds?: string[]; folderIds?: string[]; ids?: string[] },
): { kind: 'folder' | 'condition'; id: string }[] | string {
  if (!input.conditionIds && !input.folderIds && !input.ids)
    return 'Give the conditionIds and folderIds to move.'
  const records = document.records
  const folders = new Set(records.takeoffFolders.map((folder) => folder.id))
  const conditions = new Set(
    records.measurementTypes.filter((type) => isTakeoffKind(type.kind)).map((type) => type.id),
  )
  const items: { kind: 'folder' | 'condition'; id: string }[] = []
  for (const id of input.folderIds ?? []) {
    if (!folders.has(id)) return noFolderRefusal(id)
    items.push({ kind: 'folder', id })
  }
  for (const id of input.conditionIds ?? []) {
    if (!conditions.has(id)) return noConditionRefusal(id)
    items.push({ kind: 'condition', id })
  }
  for (const ref of input.ids ?? []) {
    if (folders.has(ref)) items.push({ kind: 'folder', id: ref })
    else if (conditions.has(ref)) items.push({ kind: 'condition', id: ref })
    else {
      const folder = matchFolder(document, ref)
      const condition = folder ? null : matchCondition(document, ref)
      const match = folder ?? condition
      if (!match) return `There is no condition or takeoff folder "${ref}".`
      if ('refusal' in match) return match.refusal
      items.push({ kind: folder ? 'folder' : 'condition', id: match.id })
    }
  }
  return items
}

/** What `manage_takeoff_folders` was given as a family, as saved, or the refusal. */
function familyOfGiven(
  document: PdfDocument,
  given: ConditionValues & {
    hiddenQuantities?: PdfConditionFamily['hiddenQuantities']
    guideEntryIds?: string[]
    shadeBySize?: string | null
    scheduleKinds?: PdfScheduleTarget[]
    extra?: boolean
  },
  held?: PdfConditionFamily,
  folderId?: string | null,
): PdfConditionFamily | string {
  const defaults = familyFieldDefaultsOf(document, given, folderId)
  if (typeof defaults === 'string') return defaults
  return {
    // What a new condition starts as: the template's, which the agent's values don't name.
    ...(held?.drawnAs ? { drawnAs: held.drawnAs } : {}),
    // WE30: the class its work-item lines are classed as stays (the cost book's template gave it).
    ...(held?.classRecord ? { classRecord: held.classRecord } : {}),
    // WE23: Extras of the family above (true sets the mark; leaving it out clears it).
    ...(given.extra ? { extra: true as const } : {}),
    ...defaults,
    ...(given.hiddenQuantities?.length ? { hiddenQuantities: given.hiddenQuantities } : {}),
    ...(given.guideEntryIds?.length ? { guideEntryIds: given.guideEntryIds } : {}),
    ...(given.shadeBySize ? { shadeBySize: { color: given.shadeBySize.toLowerCase() } } : {}),
    ...(given.scheduleKinds?.length ? { scheduleKinds: [...new Set(given.scheduleKinds)] } : {}),
  }
}

/**
 * A family's field defaults and opt-outs as given (F4, F5 level 6, F9), as saved on the family, or
 * the refusal of an unknown field or a value of the wrong kind. A choice the field does not have is
 * kept by name (the Fields dialog adds it).
 */
function familyFieldDefaultsOf(
  document: PdfDocument,
  given: ConditionValues,
  folderId?: string | null,
): Pick<PdfConditionFamily, 'fieldDefaults' | 'fieldZoneOptOut'> | string {
  const out: Pick<PdfConditionFamily, 'fieldDefaults' | 'fieldZoneOptOut'> = {}
  const defaults: PdfFieldDefaults = {}
  for (const [ref, raw] of Object.entries(given.fieldDefaults ?? {})) {
    if (raw === null) continue
    const field = pdfFieldOf(document, ref, { writable: true })
    if (isFieldRefRefusal(field)) return field.refusal
    const refusal = folderId !== undefined ? fieldNotUsedRefusal(field, folderId) : null
    if (refusal) return refusal.refusal
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const units = fieldFormulaUnitCheck(document, raw.formula)
      if (units && !units.ok) return units.error
      defaults[field.id] = { kind: 'formula', text: raw.formula }
      continue
    }
    const value = pdfFieldValueOf(field, raw as AgentFieldInput)
    if (isFieldRefRefusal(value)) return value.refusal
    defaults[field.id] = { kind: 'constant', value }
  }
  if (Object.keys(defaults).length) out.fieldDefaults = defaults
  const optOut: string[] = []
  for (const ref of given.fieldZoneOptOut ?? []) {
    const field = pdfFieldOf(document, ref, { writable: true })
    if (isFieldRefRefusal(field)) return field.refusal
    if (!optOut.includes(field.id)) optOut.push(field.id)
  }
  if (optOut.length) out.fieldZoneOptOut = optOut
  return out
}

/**
 * Why new family `family` under `parentId` cannot name a field (U1): no Used by can hold a folder
 * not yet made, so a limited field reaches it only through a folder above it.
 */
function newFamilySetRefusal(
  document: PdfDocument,
  family: PdfConditionFamily,
  parentId: string | null,
): string | null {
  const above = folderChain(document.records.takeoffFolders, parentId)
  const named = Object.keys(family.fieldDefaults ?? {})
  for (const id of named) {
    const field = projectFieldsOf(document).find((entry) => entry.id === id)
    if (field?.usedBy?.length && !above.some((folder) => field.usedBy?.includes(folder.id)))
      return `${field.name} is not used by this family; add a family above it to its Used by first.`
  }
  return null
}

/** The fields each `manage_takeoff_folders` action takes (C8, `actionFieldRefusal`). */
const FOLDER_ACTION_FIELDS = {
  create: ['name', 'parentId', 'family'],
  rename: ['folderId', 'name'],
  delete: ['folderId'],
  move: ['conditionIds', 'folderIds', 'ids', 'parentId', 'beforeId'],
  family: ['folderId', 'family'],
} as const satisfies Record<string, readonly string[]>

const manageTakeoffFolders = definePdfEditTool({
  name: 'manage_takeoff_folders',
  title: 'Manage takeoff families',
  description: texts.MANAGE_FOLDERS_TEXT,
  aliases: { id: 'folderId', items: 'ids' },
  input: z.strictObject({
    action: z.enum(['create', 'rename', 'delete', 'move', 'family']),
    family: z
      .strictObject({
        extra: z
          .boolean()
          .optional()
          .describe('WE23: true marks it Extras of the family above; false or left out clears it'),
        fieldDefaults: conditionValues.fieldDefaults,
        fieldZoneOptOut: conditionValues.fieldZoneOptOut,
        hiddenQuantities: z.array(z.union([z.literal(1), z.literal(2), z.literal(3)])).optional(),
        guideEntryIds: z.array(z.string().min(1)).optional(),
        shadeBySize: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .nullable()
          .optional(),
        scheduleKinds: z
          .array(z.enum(PDF_SCHEDULE_TARGETS))
          .optional()
          .describe(
            'CF-5: the schedules whose new conditions land in this family (takeoff_beams, conditions_from_schedule, take_off_regions)',
          ),
      })
      .nullable()
      .optional()
      .describe('family: the family’s values (null removes them: the folder is plain again)'),
    folderId: z.string().optional().describe('rename, delete: the family'),
    name: z.string().max(200).optional(),
    parentId: z.string().nullable().optional().describe('null or absent: top level'),
    conditionIds: z.array(z.string()).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    folderIds: z.array(z.string()).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    // AT2: the old mixed list of condition and folder ids, for one release (`ids` names markups, C1).
    ids: z
      .array(z.string())
      .min(1)
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional()
      .describe('Deprecated: conditionIds and folderIds'),
    beforeId: z.string().nullable().optional(),
  }),
  plan(host, input) {
    // C8: a field the action does not take is refused, never ignored.
    const misfit = actionFieldRefusal(input, FOLDER_ACTION_FIELDS)
    if (misfit) return misfit
    const parent = parentFolderOf(host.document(), input.parentId)
    if (typeof parent === 'string') return parent
    const parentId = parent.parentId
    if (
      input.folderId !== undefined &&
      input.action !== 'create' &&
      !host.document().records.takeoffFolders.some((folder) => folder.id === input.folderId)
    )
      return noFolderRefusal(input.folderId)
    switch (input.action) {
      case 'create': {
        if (!input.name) return TAKEOFF_MESSAGES.blankFolder
        const { made, options } = newIds()
        if (input.family) {
          const family = familyOfGiven(host.document(), input.family)
          if (typeof family === 'string') return family
          const notUsed = newFamilySetRefusal(host.document(), family, parentId)
          if (notUsed) return notUsed
          return {
            label: 'New family',
            mutate: addProjectFamilyMutation(input.name, parentId, family, options),
            result: () => ({ folderId: made[0], projectOnly: true }),
          }
        }
        return {
          label: 'New family',
          mutate: addTakeoffFolderMutation(input.name, parentId, options),
          result: () => ({ folderId: made[0] }),
        }
      }
      case 'rename':
        if (!input.folderId || !input.name) return 'Give the family’s folderId and its new name.'
        return {
          label: 'Rename family',
          mutate: renameTakeoffFolderMutation(input.folderId, input.name),
          result: () => ({ folderId: input.folderId }),
        }
      case 'delete':
        if (!input.folderId) return 'Give the family’s folderId.'
        return {
          label: 'Delete family',
          mutate: deleteTakeoffFolderMutation(input.folderId),
          result: () => ({ deletedFolderId: input.folderId }),
        }
      case 'family': {
        if (!input.folderId) return 'Give the family’s folderId.'
        if (input.family === undefined) return 'Give the family’s values (null removes them).'
        const document = host.document()
        const folder = document.records.takeoffFolders.find((entry) => entry.id === input.folderId)
        const given = input.family
        let family: PdfConditionFamily | null = null
        if (given) {
          const made = familyOfGiven(document, given, folder?.family, folder?.id)
          if (typeof made === 'string') return made
          family = made
        }
        return {
          label: 'Edit condition family',
          mutate: setTakeoffFamilyMutation(input.folderId, family),
          result: (after) => ({
            folderId: input.folderId,
            family:
              after.records.takeoffFolders.find((entry) => entry.id === input.folderId)?.family ??
              null,
          }),
        }
      }
      case 'move': {
        const items = takeoffItemsToMove(host.document(), input)
        if (typeof items === 'string') return items
        return {
          label: 'Move takeoff items',
          mutate: moveTakeoffItemsMutation(items, {
            parentId,
            beforeId: input.beforeId ?? null,
          }),
          result: () => ({ moved: items.map((item) => item.id) }),
        }
      }
    }
  },
})

// ── Summary and views ──────────────────────────────────────────────────────────────────────────

const breakdownInput = z.union([
  z.enum(['page', 'layer', 'status']),
  // takeoff-fields.md: `categorySetId` (and its older `zoneSet`) are the old names of `fieldId`.
  withInputAliases(
    z.strictObject({
      fieldId: z.string().min(1).describe('A choice field: id, name or id prefix'),
    }),
    { categorySetId: 'fieldId', zoneSet: 'fieldId' },
  ),
  z.strictObject({ column: z.string().describe('A rule, choice or text column id or name') }),
])

/**
 * The Summary column `ref` names: a built-in one, else a Markups List custom column by id,
 * `custom:<id>` or name; or the refusal.
 */
function summaryColumnOf(
  document: PdfDocument,
  ref: string,
): { key: PdfTakeoffSummaryColumnKey } | string {
  if (isBuiltinSummaryColumn(ref)) return { key: ref }
  const columns = document.records.markupsList.customColumns
  const id = customColumnIdOf(ref) ?? ref
  const column =
    columns.find((item) => item.id === id) ??
    columns.find((item) => formulaNameKey(item.name) === formulaNameKey(ref))
  return column
    ? { key: customColumnKey(column.id) }
    : `There is no Summary column "${ref}": give one of ${PDF_TAKEOFF_SUMMARY_COLUMNS.join(', ')} or a custom column's id or name.`
}

/** A Summary breakdown level from the tool's input, resolved against `document`, or the refusal. */
function summaryLevelOf(
  document: PdfDocument,
  level: z.infer<typeof breakdownInput>,
): PdfTakeoffBreakdown | string {
  if (typeof level === 'string') return { kind: level }
  if ('fieldId' in level) {
    const field = pdfFieldOf(document, level.fieldId)
    if (isFieldRefRefusal(field)) return field.refusal
    if (field.kind !== 'choice')
      return `${field.name} is a ${field.kind} field; break down by a choice field.`
    return { kind: 'field', fieldId: field.id }
  }
  const found = summaryColumnOf(document, level.column)
  const id = typeof found === 'string' ? null : customColumnIdOf(found.key)
  const column = document.records.markupsList.customColumns.find((item) => item.id === id)
  if (!column) return `There is no custom column "${level.column}".`
  if (column.kind !== 'rule' && column.kind !== 'choice' && column.kind !== 'text')
    return `${column.name} is a ${column.kind} column; break down by a rule, choice or text column.`
  return { kind: 'column', columnId: column.id }
}

const setTakeoffSummary = definePdfEditTool({
  name: 'set_takeoff_summary',
  title: 'Set takeoff summary',
  description: `Sets the Summary tab of the takeoff: breakdown (up to 3 levels: page, layer, status, { fieldId: a choice field's id or name } or { column: a rule, choice or text column's id or name }), columns (in order: ${PDF_TAKEOFF_SUMMARY_COLUMNS.join(', ')}, or a Markups List custom column by id or name), sort ({ column, direction }) and filter (conditionIds, folderIds, pageIds, layerIds, statusIds; empty: all). Only the fields given change.`,
  input: z.strictObject({
    breakdown: z.array(breakdownInput).max(3).optional(),
    columns: z.array(z.string().min(1)).min(1).optional(),
    sort: z
      .strictObject({
        column: z.string().min(1),
        direction: z.enum(['ascending', 'descending']),
      })
      .nullable()
      .optional(),
    filter: z
      .strictObject({
        conditionIds: z.array(z.string()).optional(),
        folderIds: z.array(z.string()).optional(),
        pageIds: z.array(pageRef).optional(),
        layerIds: z.array(z.string()).optional(),
        statusIds: z.array(z.string()).optional(),
      })
      .optional(),
  }),
  plan(host, input) {
    const document = host.document()
    const current = document.records.takeoffSummary
    const patch: Partial<PdfTakeoffSummarySetup> = {}
    if (input.breakdown) {
      const levels: PdfTakeoffBreakdown[] = []
      for (const level of input.breakdown) {
        const resolved = summaryLevelOf(document, level)
        if (typeof resolved === 'string') return resolved
        levels.push(resolved)
      }
      patch.breakdown = levels
    }
    if (input.columns) {
      const columns: PdfTakeoffSummarySetup['columns'] = []
      for (const ref of input.columns) {
        const found = summaryColumnOf(document, ref)
        if (typeof found === 'string') return found
        if (columns.some((column) => column.id === found.key)) continue
        columns.push({
          id: found.key,
          widthPx: current.columns.find((column) => column.id === found.key)?.widthPx ?? null,
        })
      }
      patch.columns = columns
    }
    if (input.sort !== undefined) {
      if (input.sort) {
        const found = summaryColumnOf(document, input.sort.column)
        if (typeof found === 'string') return found
        patch.sort = { columnId: found.key, direction: input.sort.direction }
      } else patch.sort = null
    }
    if (input.filter) {
      const unknown =
        unknownConditionRefusal(document, input.filter.conditionIds) ??
        unknownFolderRefusal(document, input.filter.folderIds)
      if (unknown) return unknown
      // C1: the filter's pages by id, number or sheet number, each checked.
      const { pageIds: pageRefs, ...filter } = input.filter
      const pageIds = pageRefs?.length ? resolveQueryPages(host.query(), pageRefs) : pageRefs
      if (pageIds && !Array.isArray(pageIds)) return pageIds.refusal
      patch.filter = {
        ...current.filter,
        ...filter,
        ...(pageIds ? { pageIds: pageIds as string[] } : {}),
      }
    }
    if (!Object.keys(patch).length) return 'Name at least one of breakdown, columns, sort, filter.'
    return {
      label: 'Change takeoff summary',
      mutate: setTakeoffSummaryMutation(patch),
      result: (after) => ({ summary: after.records.takeoffSummary }),
    }
  },
})

const saveTakeoffView = definePdfEditTool({
  name: 'save_takeoff_view',
  title: 'Save takeoff view',
  description:
    'Saves the Summary’s current setup as a named view (Save view…), or with `viewId` saves it into that view.',
  aliases: { id: 'viewId' },
  input: z.strictObject({
    name: z.string().min(1).max(200).optional(),
    viewId: z.string().optional(),
  }),
  plan(_host, input) {
    if (!input.name === !input.viewId) return 'Give a name for a new view, or the id of a view.'
    if (input.viewId)
      return {
        label: 'Save takeoff view',
        mutate: updateTakeoffViewMutation(input.viewId),
        result: () => ({ viewId: input.viewId }),
      }
    const { made, options } = newIds()
    return {
      label: 'Save takeoff view',
      mutate: saveTakeoffViewMutation(input.name!, options),
      result: () => ({ viewId: made[0] }),
    }
  },
})

// ── Zones ──────────────────────────────────────────────────────────────────────────────────────

/** A region's loops in PDF points (A5: nested by depth, so a loop inside another is a hole). */
const loopsInput = z
  .array(z.array(ptPoint).min(3).max(AGENT_LIMITS.maxRecordsPerEdit))
  .min(1)
  .max(100)

/**
 * A zone's field values as the tool takes them: by field name or id, a choice by name (a new name
 * becomes a choice of the field), a number or a length in real mm, yes or no, or a formula (`{
 * formula: text }`, F24, per part of what lies in the zone); null clears (set_zone_fields).
 */
const zoneFieldsInput = z
  .record(
    z.string(),
    z.union([
      z.number(),
      z.string(),
      z.boolean(),
      z.array(z.string()),
      z.strictObject({ formula: z.string().min(1).max(2000) }),
      z.null(),
    ]),
  )
  .describe(
    'By field name or id: a choice by name (new names become choices), a number or a length in real mm, true/false, or { formula: text } such as { formula: "[Clear height] - 300 mm" }; null clears (set_zone_fields). Not a field the drawing reads, nor a read-only one. A formula never reads its own field; Repeat takes none.',
  )

/** `values` (by field name or id) as zone values by field id, or the refusal. */
function zoneFieldValuesOf(
  document: PdfDocument,
  values: Readonly<Record<string, AgentFieldInput | { formula: string } | null>>,
): Record<string, PdfFieldPlaceValue | null> | string {
  const out: Record<string, PdfFieldPlaceValue | null> = {}
  for (const [ref, input] of Object.entries(values)) {
    const field = pdfFieldOf(document, ref, { writable: true })
    if (isFieldRefRefusal(field)) return field.refusal
    if (input === null) {
      out[field.id] = null
      continue
    }
    // F23: a read-only field's value comes from its defaults; one left behind can still be cleared.
    if (field.readOnly) return fieldReadOnlyMessage(field.name)
    if (typeof input === 'object' && 'formula' in input) {
      const block = fieldFormulaBlock(field)
      if (block) return block
      out[field.id] = { kind: 'formula', text: input.formula }
      continue
    }
    const value = pdfFieldValueOf(field, input)
    if (isFieldRefRefusal(value)) return value.refusal
    out[field.id] = value
  }
  return out
}

/** A zone as the zone tool answers it: its label, page, own color and every value by field name. */
const zoneSummary = (document: PdfDocument, zone: PdfZoneMarkup) => ({
  id: zone.id,
  name: zoneFieldsLabel(document, zone),
  pageId: zone.pageId,
  ...(zone.style.strokeColor ? { color: zone.style.strokeColor } : {}),
  fields: namedPlaceValues(document, zone.zoneFields ?? {}),
})

/**
 * The refusal for zone rows the view does not hold, naming the first one's page; null when the view
 * holds every one. Since SG-16 the tool loads their sheets first (`loads`): what is left is a sheet
 * whose records could not be read.
 */
function zonesNotHeld(
  document: PdfDocument,
  query: SheetQuery,
  rows: readonly ZoneRow[],
): string | null {
  const held = new Set(document.records.markups.map((markup) => markup.id))
  const away = rows.find((zone) => !held.has(zone.id))
  if (!away) return null
  const page = query.pages({ ids: [away.pageId] })[0]?.label ?? away.pageId
  return `The zone ${away.name} is on ${page}, whose sheet could not be loaded.`
}

const nameKey = (name: string) => name.trim().toLowerCase()

type ZonesInput = { ids?: readonly string[]; names?: readonly string[] }

/**
 * The names `edit_zones` was given for zones it made or renamed, by zone id, per host (a session):
 * a zone of choices is labelled by them, so the name typed for it is kept nowhere else, and a later
 * call by that name still finds it.
 */
const typedZoneNames = new WeakMap<object, Map<string, Set<string>>>()

/** Remembers `name` as a handle of zones `ids` for `host` (`typedZoneNames`). */
function rememberZoneName(host: object, name: string | undefined, ids: readonly string[]): void {
  const key = name ? nameKey(name) : ''
  if (!key || !ids.length) return
  let names = typedZoneNames.get(host)
  if (!names) typedZoneNames.set(host, (names = new Map()))
  const held = names.get(key) ?? new Set<string>()
  for (const id of ids) held.add(id)
  names.set(key, held)
}

/**
 * The zone rows `ids` or `names` name, among the store's zone rows (every sheet's; a zone giving
 * several choices has a row per choice, each zone once here), or the refusal. A name is a stable
 * handle (F12: a zone's label becomes its choice values): a zone's id, its label ("Podium · Pour
 * 3"), one of its choice values, its typed name (`subject`), or a name this session typed for it
 * (`typedZoneNames`); one name on several pages names every one.
 */
function zoneRowsNamed(query: SheetQuery, input: ZonesInput, host?: object): ZoneRow[] | string {
  const rows = query.zones()
  const once = (found: readonly ZoneRow[]) =>
    found.filter((zone, index) => found.findIndex((other) => other.id === zone.id) === index)
  if (input.ids) {
    const out: ZoneRow[] = []
    for (const id of input.ids) {
      const zone = rows.find((item) => item.id === id)
      if (!zone) return `There is no zone "${id}".`
      out.push(zone)
    }
    return once(out)
  }
  if (!input.names) return 'Give ids or names.'
  const typed = host ? typedZoneNames.get(host) : undefined
  // Each zone's label: its choice values in field order, as its rows hold them.
  const labels = new Map<string, string>()
  for (const zone of rows) {
    if (labels.has(zone.id)) continue
    const choices = rows.filter((row) => row.id === zone.id && row.setId).map((row) => row.name)
    labels.set(zone.id, choices.join(ZONE_LABEL_SEPARATOR))
  }
  const out: ZoneRow[] = []
  for (const name of input.names) {
    const key = nameKey(name)
    const handles = typed?.get(key)
    const found = rows.filter(
      (zone) =>
        zone.id === name.trim() ||
        nameKey(zone.name) === key ||
        nameKey(zone.subject ?? '') === key ||
        nameKey(labels.get(zone.id) ?? '') === key ||
        !!handles?.has(zone.id),
    )
    if (!found.length) return `There is no zone named "${name}".`
    out.push(...found)
  }
  return once(out)
}

/**
 * The view that holds zone rows `rows`: the tab's while it holds every one, else the store's view
 * of their pages (their sheets loaded by the tool's `loads`), else the tab's.
 */
function viewHolding(host: PdfAgentHost, rows: readonly ZoneRow[]): PdfDocument {
  const document = host.document()
  const held = new Set(document.records.markups.map((markup) => markup.id))
  if (rows.every((zone) => held.has(zone.id))) return document
  return host.viewOf?.(rows.map((zone) => zone.ref)) ?? document
}

/**
 * The zones `ids` or `names` (`zoneRowsNamed`) in the view holding them (`viewHolding`), refused
 * when it does not hold one.
 */
function zonesNamed(
  host: PdfAgentHost,
  query: SheetQuery,
  input: ZonesInput,
): PdfZoneMarkup[] | string {
  const rows = zoneRowsNamed(query, input, host)
  if (typeof rows === 'string') return rows
  const view = viewHolding(host, rows)
  const refusal = zonesNotHeld(view, query, rows)
  if (refusal) return refusal
  const ids = new Set(rows.map((zone) => zone.id))
  return view.records.markups.filter(isZoneMarkup).filter((zone) => ids.has(zone.id))
}

/**
 * `edit_zones`' `loads`: the pages of the zones an action names that the tab does not hold (a
 * project's sheets not loaded), so the edit loads them and applies.
 */
function zoneLoads(host: PdfAgentHost, input: { action: string } & ZonesInput): PageRef[] {
  if (input.action === 'create_zone') return []
  const document = host.document()
  const rows = zoneRowsNamed(host.query(), input, host)
  if (typeof rows === 'string') return []
  const held = new Set(document.records.markups.map((markup) => markup.id))
  return rows.filter((zone) => !held.has(zone.id)).map((zone) => zone.ref)
}

const loopsOf = (input: {
  outline?: readonly { x: number; y: number }[]
  loops?: readonly (readonly { x: number; y: number }[])[]
}) =>
  input.loops
    ? input.loops.map((loop) => loop.map(pointToMm))
    : input.outline
      ? [input.outline.map(pointToMm)]
      : null

/** The fields each `edit_zones` action takes (C8, `actionFieldRefusal`). */
const ZONE_ACTION_FIELDS = {
  create_zone: ['pageId', 'fields', 'name', 'outline', 'loops', 'color', 'fillOpacity'],
  set_zone_fields: ['ids', 'names', 'fields'],
  reshape_zone: ['ids', 'names', 'outline', 'loops'],
  rename_zone: ['ids', 'names', 'name', 'fieldId'],
  set_color: ['ids', 'names', 'color'],
  set_tint: ['ids', 'names', 'fillOpacity'],
} as const satisfies Record<string, readonly string[]>

const editZonesInput = z.strictObject({
  action: z.enum([
    'create_zone',
    'set_zone_fields',
    'reshape_zone',
    'rename_zone',
    'set_color',
    'set_tint',
  ]),
  fields: zoneFieldsInput.optional(),
  name: z
    .string()
    .max(200)
    .optional()
    .describe(
      'create_zone: its typed name, its label when it gives no choice; rename_zone: the new name (of its choice in fieldId, else its first choice, else its typed name)',
    ),
  fieldId: z
    .string()
    .min(1)
    .optional()
    .describe('rename_zone: the choice field whose value it renames (name or id)'),
  pageId: pageRef.optional(),
  outline: z.array(ptPoint).min(3).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
  loops: loopsInput.optional(),
  color: colorInput.optional(),
  fillOpacity: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('create_zone, set_tint: the zone’s tint, 0 to 1'),
  ids: z.array(z.string()).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
  names: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
})

/**
 * `edit_zones`: zones are areas that set fields. Draws, reshapes, renames, colors and tints zones
 * and sets the values they give, through stream C's zone commands. The field list itself is
 * `manage_takeoff_fields`'.
 */
const editZones = definePdfEditTool({
  name: 'edit_zones',
  title: 'Edit zones',
  description:
    'Zones: outlines that set takeoff fields on what lies in them (takeoff-fields.md F12): a zone gives values of any fields, choice or number, at least one, or a formula ({ formula: "[Clear height] - 300 mm" }, worked out per part, never reading its own field), never a field the drawing reads and never a read-only one (refused with the reason). Its label is its choice values ("Podium · Pour 3") or, with none, its typed name. action "create_zone" (pageId, outline of 3+ points or loops, fields { field: value }, name, color #rrggbb, fillOpacity), "set_zone_fields" (ids or names, fields: null clears a field; a zone keeps at least one), "reshape_zone" (one zone, outline or loops), "rename_zone" (ids or names, name; fieldId: the choice field whose value it renames), "set_color" (ids or names, color), "set_tint" (ids or names, fillOpacity 0 to 1). Points in PDF points; `loops` are a region’s loops, a loop inside another is a hole. Zones giving the same field must not overlap. A zone is named by its id, its label, a choice value of it or the name typed for it. Answers the ids of the zones made or changed and each with its values by field name (a formula as { formula }); get_takeoff_setup lists every zone; fields: manage_takeoff_fields.',
  input: editZonesInput,
  // The sheets of the zones an action names load first.
  loads: (host, input) => zoneLoads(host, input),
  plan(host, input) {
    // C8: a field the action does not take is refused, never ignored.
    const misfit = actionFieldRefusal(input, ZONE_ACTION_FIELDS)
    if (misfit) return misfit
    const document = host.document()
    const query = host.query()
    if (input.outline && input.loops) return 'Give outline or loops, not both.'
    const { made, options } = newIds()
    const answer = (label: string, mutate: HistoryMutation<PdfDocument>, ids: () => string[]) => ({
      label,
      mutate,
      result: (after: PdfDocument) => {
        const shown = new Set(ids())
        // F12: the name typed for a zone of choices is not its label; it stays a handle (and the
        // ids are the stable one).
        if (input.action === 'create_zone' || input.action === 'rename_zone')
          rememberZoneName(host, input.name, [...shown])
        return {
          ...(made.length ? { id: made[0] } : {}),
          ids: [...shown],
          zones: after.records.markups
            .filter(isZoneMarkup)
            .filter((zone) => shown.has(zone.id))
            .map((zone) => zoneSummary(after, zone)),
        }
      },
    })
    if (input.action === 'create_zone') {
      const loops = loopsOf(input)
      if (input.pageId === undefined || !loops) return 'Give pageId and outline (or loops).'
      const values = zoneFieldValuesOf(document, input.fields ?? {})
      if (typeof values === 'string') return values
      const zoneFields: PdfFieldPlaceValues = {}
      for (const [fieldId, value] of Object.entries(values))
        if (value !== null) zoneFields[fieldId] = value
      if (!Object.keys(zoneFields).length && !input.name?.trim())
        return 'Give fields (at least one value) or a name.'
      const pageId = resolvePage(document, input.pageId)
      if (typeof pageId !== 'string') return pageId.refusal
      return answer(
        'New zone',
        addZoneMutation(
          {
            zoneFields,
            ...(input.name?.trim() ? { name: input.name.trim() } : {}),
            pageId,
            loops,
            ...(input.color ? { color: input.color } : {}),
            ...(input.fillOpacity !== undefined ? { fillOpacity: input.fillOpacity } : {}),
          },
          { ...options, author: host.author() },
        ),
        () => made.slice(0, 1),
      )
    }
    const zones = zonesNamed(host, query, input)
    if (typeof zones === 'string') return zones
    const ids = zones.map((zone) => zone.id)
    switch (input.action) {
      case 'set_zone_fields': {
        if (!input.fields || !Object.keys(input.fields).length) return 'Give fields.'
        const values = zoneFieldValuesOf(document, input.fields)
        if (typeof values === 'string') return values
        return answer(
          ids.length === 1 ? 'Set zone fields' : `Set fields of ${ids.length} zones`,
          setZoneFieldsMutation(ids, values),
          () => ids,
        )
      }
      case 'reshape_zone': {
        const loops = loopsOf(input)
        if (ids.length !== 1 || !loops) return 'Give one zone and its new outline or loops.'
        return answer(
          'Reshape zone',
          setMarkupGeometriesMutation([{ id: ids[0], geometry: { loops } }]),
          () => ids,
        )
      }
      case 'rename_zone': {
        if (!input.name) return 'Give name.'
        let fieldId: string | undefined
        if (input.fieldId !== undefined) {
          const field = pdfFieldOf(document, input.fieldId, { writable: true })
          if (isFieldRefRefusal(field)) return field.refusal
          fieldId = field.id
        }
        return answer(
          'Rename zone',
          renameZoneMutation(ids, input.name, undefined, fieldId),
          () => ids,
        )
      }
      case 'set_color':
        if (!input.color) return 'Give color.'
        return answer('Change zone color', setZoneColorMutation(ids, input.color), () => ids)
      case 'set_tint':
        if (input.fillOpacity === undefined) return 'Give fillOpacity.'
        return answer('Change zone tint', setZoneTintMutation(ids, input.fillOpacity), () => ids)
    }
  },
})

// ── Scales ─────────────────────────────────────────────────────────────────────────────────────

const unitsInput = z
  .enum(['imperial', 'metric'])
  .optional()
  .describe('imperial: feet and inches; metric: mm, m²; default imperial')

const saveScale = definePdfEditTool({
  name: 'save_scale',
  title: 'Save scale',
  description:
    'Saves a scale to the PDF’s Saved scales (Calibrate › Save this scale): `ratio` real length per paper length (48 for 1/4″ = 1′-0″, 100 for 1:100), its units and an optional name. No page changes.',
  input: z.strictObject({
    ratio: z.number().positive(),
    units: unitsInput,
    name: z.string().max(200).optional(),
  }),
  plan(_host, input) {
    const family: UnitFamily = input.units ?? 'imperial'
    const scale = ratioScaleInput(input.ratio, family, defaultMeasureFormat(family))
    let saved = ''
    return {
      label: 'Save scale',
      mutate: saveScaleMutation(
        {
          ratio: scale.ratio,
          format: scale.format,
          ...(input.name ? { name: input.name } : {}),
        },
        { onSaved: (id) => void (saved = id) },
      ),
      result: (after) => ({
        savedScale: after.records.savedScales.find((s) => s.id === saved),
      }),
    }
  },
})

const copyScale = definePdfEditTool({
  name: 'copy_scale',
  title: 'Copy scale',
  description:
    'Copies the page scale and/or scale regions of page `fromPageId` to `toPageIds` (Copy scale from…; pages by id, number or sheet number). `regions`: true for every region, or region calibration ids; `replaceSameName` replaces a target’s region of the same name. Pages that cannot take the regions are listed as refused.',
  // C1: pages are `fromPageId` and `toPageIds`; `from` and `toPages` stay for one release (AT2).
  aliases: { from: 'fromPageId', toPages: 'toPageIds' },
  input: z.strictObject({
    fromPageId: pageRef,
    toPageIds: pageRefs,
    pageScale: z.boolean().default(true),
    regions: z.union([z.boolean(), z.array(z.string()).min(1)]).default(false),
    replaceSameName: z.boolean().default(false),
  }),
  plan(host, input) {
    const document = host.document()
    const from = resolvePage(document, input.fromPageId)
    if (typeof from !== 'string') return from.refusal
    const to = resolvePages(document, input.toPageIds)
    if (!Array.isArray(to)) return to.refusal
    let report: PdfCopyScaleReport | null = null
    return {
      label: 'Copy scale',
      mutate: copyScaleMutation(
        from,
        to,
        {
          pageScale: input.pageScale,
          regions: input.regions !== false,
          ...(Array.isArray(input.regions) ? { regionIds: input.regions } : {}),
          replaceSameName: input.replaceSameName,
        },
        { onReport: (next) => void (report = next) },
      ),
      result: () => report ?? {},
    }
  },
})

/** `set_page_scales`' one-scale fields (`calibrationFields`) but `pageIds`. */
const CALIBRATION_FIELDS = ['ratio', 'a', 'b', 'realLength', 'unit', 'units'] as const

const setPageScales = definePdfEditTool({
  name: 'set_page_scales',
  title: 'Set page scales',
  // Calibrate_page folded in (`pageIds` with one scale); its old name runs this tool.
  description:
    'Sets page scales in one step. `pages`: each page its own scale, as the Pages section’s Set scale…: a `ratio` (48 for 1/4″ = 1′-0″, 100 for 1:100) with its units, or a `savedScaleId`. Or `pageIds` (ids, numbers or sheet numbers) one scale, as Calibrate: `ratio`, or two points `a` and `b` in PDF points with the real distance between them as `realLength` in `unit` (mm, cm, m, in, ft); `units` imperial (feet and inches) or metric (mm, m²), default from `unit`, else imperial. Measurements on those pages are valued at it.',
  input: z.strictObject({
    pages: z
      .array(
        z.strictObject({
          page: pageRef,
          ratio: z.number().positive().optional(),
          units: unitsInput,
          savedScaleId: z.string().optional(),
        }),
      )
      .min(1)
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional(),
    ...calibrationFields,
  }),
  plan(host, input) {
    if (input.pageIds !== undefined) {
      if (input.pages) return 'Give pages (a scale each) or pageIds (one scale), not both.'
      return calibration.plan(host, { ...input, pageIds: input.pageIds })
    }
    if (!input.pages) return 'Give pages (a scale each) or pageIds with one scale.'
    const loose = CALIBRATION_FIELDS.filter((field) => input[field] !== undefined)
    if (loose.length)
      return `${loose.join(', ')} ${loose.length === 1 ? 'goes' : 'go'} with pageIds; give each page its own in pages.`
    const document = host.document()
    const entries: PdfPageScaleEntry[] = []
    for (const entry of input.pages) {
      const pageId = resolvePage(document, entry.page)
      if (typeof pageId !== 'string') return pageId.refusal
      if ((entry.ratio === undefined) === (entry.savedScaleId === undefined))
        return 'Give each page a ratio or a savedScaleId.'
      if (entry.savedScaleId !== undefined) {
        const saved = document.records.savedScales.find((s) => s.id === entry.savedScaleId)
        if (!saved) return `There is no saved scale "${entry.savedScaleId}".`
        const scale = ratioScaleInput(saved.ratio, 'imperial', saved.format)
        entries.push({
          pageId,
          scale: { ...scale, format: structuredClone(saved.format) },
        })
      } else {
        const family: UnitFamily = entry.units ?? 'imperial'
        entries.push({
          pageId,
          scale: ratioScaleInput(entry.ratio!, family, defaultMeasureFormat(family)),
        })
      }
    }
    return {
      label: entries.length === 1 ? 'Set page scale' : `Set ${entries.length} page scales`,
      mutate: setPageScalesMutation(entries),
      result: (after) => ({
        pages: entries.map(({ pageId }) => {
          const calibration = pageScaleOf(after, pageId)
          return {
            pageId,
            scale: calibration ? scaleSummary(calibration) : null,
          }
        }),
      }),
    }
  },
})

// ── get_takeoff_setup ──────────────────────────────────────────────────────────────────────────

/** The fields of a condition `get_takeoff_setup { fields }` may name. */
const CONDITION_FIELDS = [
  'id',
  'name',
  'kind',
  'folder',
  'subject',
  'style',
  'quantities',
  ...CONDITION_SHAPE_FIELDS,
  'objectCount',
] as const

/** What the short form (`summary: true`, the default) keeps of each condition. */
const CONDITION_SUMMARY_FIELDS = ['id', 'name', 'kind', 'folder', 'objectCount'] as const

/**
 * The project's zones as the setup lists them: each zone once, with its label and page, from the
 * store's zone rows (every sheet loaded or not); with `document` (the full form) its values by
 * field name too.
 */
const setupZonesOf = (query: SheetQuery, document?: PdfDocument) => {
  const seen = new Set<string>()
  return query.zones().flatMap((zone) => {
    if (seen.has(zone.id)) return []
    seen.add(zone.id)
    return [
      {
        id: zone.id,
        name: zone.name,
        pageId: zone.pageId,
        ...(document && zone.zoneFields
          ? { fields: namedPlaceValues(document, zone.zoneFields) }
          : {}),
      },
    ]
  })
}

/** The document's families as a read gives them (WE23: `family.extra` marks Extras). */
const foldersOf = (document: PdfDocument) => document.records.takeoffFolders

const getTakeoffSetup = definePdfTool({
  name: 'get_takeoff_setup',
  title: 'Get takeoff setup',
  description: texts.TAKEOFF_SETUP_TEXT,
  effect: 'read',
  input: z.strictObject({
    detail: detailInput,
    summary: z.boolean().optional().describe('IL-78: true is detail "short", false "full"'),
    fields: fieldsInput(CONDITION_FIELDS),
    compact: compactInput,
  }),
  run(host: PdfAgentHost, input) {
    const short = input.summary ?? input.detail !== 'full'
    const d = host.document()
    const query = host.query()
    const conditions = d.records.measurementTypes
      .filter((type) => isTakeoffKind(type.kind))
      .map((type) => conditionSummary(query, d, type.id))
    const fields = input.fields ?? (short ? CONDITION_SUMMARY_FIELDS : undefined)
    const shaped =
      fields || input.compact
        ? shapeItems('conditions', conditions, { fields, compact: input.compact })
        : { conditions }
    const views = d.records.takeoffViews.map((view) => ({ id: view.id, name: view.name }))
    const value: Record<string, unknown> = short
      ? {
          folders: foldersOf(d),
          conditionCount: conditions.length,
          conditions: 'conditions' in shaped ? shaped.conditions : shaped,
          // takeoff-fields.md: the field list (list_takeoff_fields has every setting) and zones.
          fields: projectFieldsOf(d).map((field) => ({
            id: field.id,
            name: field.name,
            kind: field.kind,
            ...(field.choices ? { choices: field.choices.map((choice) => choice.name) } : {}),
          })),
          zoneCount: setupZonesOf(query).length,
          views,
          savedScales: d.records.savedScales.map((scale) => ({
            id: scale.id,
            ...(scale.name ? { name: scale.name } : {}),
            ratio: round(scale.ratio, 6),
          })),
        }
      : {
          folders: foldersOf(d),
          conditions: 'conditions' in shaped ? shaped.conditions : shaped,
          fields: projectFieldsOf(d).map((field) => fieldSummary(d, field)),
          zones: setupZonesOf(query, d),
          summary: d.records.takeoffSummary,
          views,
          savedScales: d.records.savedScales,
        }
    // Object and zone counts of a project while some sheets are not loaded.
    return agentOk({ ...value, ...partialField(query, 'objectCount and zoneCount') })
  },
})

/** Read tools of P4. */
export const PDF_TAKEOFF_READ_TOOLS = [getTakeoffSetup]

/** Edit tools of P4 that `apply_batch` runs. */
export const PDF_TAKEOFF_EDIT_TOOLS: readonly PdfEditTool[] = [
  createCondition,
  editCondition,
  duplicateCondition,
  deleteCondition,
  moveOutOfUnsorted,
  moveToFamily,
  manageTakeoffFolders,
  addFamilySizes,
  setTakeoffSummary,
  saveTakeoffView,
  // Zones set fields; the field list is manage_takeoff_fields'.
  editZones,
  // Custom columns, rule columns included.
  ...PDF_COLUMN_EDIT_TOOLS,
  saveScale,
  copyScale,
  setPageScales,
] as unknown as PdfEditTool[]
