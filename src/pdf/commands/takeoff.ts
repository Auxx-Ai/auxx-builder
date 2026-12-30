/**
 * Takeoff commands: conditions (measurement types of the takeoff kinds) added, edited, duplicated
 * and deleted from the Conditions panel and its dialog; folders; the tree's drag (reorder, into
 * folders); reassigning objects to a condition; and the Summary's setup and named views. Each is
 * one atomic `PdfHistory` step, as every PDF command. A condition edit goes through
 * `editMeasurementTypeMutation`, so every object of the condition follows.
 */
import { ITEM_ZONE_SET_ID, itemGroupOfZones, itemZoneId } from '../../project-records/takeoff-rows'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfCountFootprint } from '../measure/count-footprint'
import { ensureViewingFields, keepDrawnSizes, type PdfSizeRecords } from '../model/condition-inputs'
import type { PdfDocument, PdfDocumentRecords } from '../model/document'
import type { PdfMeasurementMarkup } from '../model/markup'
import {
  defaultMeasurementType,
  isDefaultMeasurementType,
  MEASURE_TO_KINDS,
  type PdfDrawFrom,
  type PdfMeasurementType,
} from '../model/measurement-type'
import {
  CHAIN_READ_FAMILY_FIELDS,
  familySource,
  folderChain,
  familyGivesValues,
  isChainReadFamilyField,
  sameSaved,
} from '../model/condition-family'
import type { ConditionSwatch } from '../../config/swatches'
import { applyConditionSwatch, applySwatchColors, nextConditionSwatch } from '../takeoff/swatches'
import {
  isTakeoffKind,
  type PdfConditionFamily,
  type PdfFamilyField,
  type PdfTakeoffKind,
  type PdfTakeoffQuantityNumber,
  type PdfTakeoffSummarySetup,
  PDF_FAMILY_FIELDS,
  TAKEOFF_FOLDER_MAX_DEPTH,
} from '../model/takeoff'
import {
  conditionParent,
  type TakeoffDropTarget,
  takeoffChildren,
  takeoffFolderDepth,
  takeoffFolderHeight,
  takeoffFolderSubtree,
  takeoffMoveItems,
} from '../model/takeoff-tree'
import {
  editMeasurementTypeMutation,
  isLastTypeOfKind,
  measurementTypeCopyName,
  measurementTypeFollowers,
  type PdfMeasurementValuesPatch,
  renameMeasurementTypeMutation,
  setMeasurementsTypeMutation,
} from './measurement-types'
import { hasCountItemPieces } from '../model/count-geometry'
import { cutMarkupAtZonesMutation } from './cut-markup'
import {
  findOrRefuse,
  type MarkupCommandOptions,
  markupCommandId,
  markupsById,
  refuse,
} from './markups'
import type { AddedOptions } from './type-commands'
import { uniqueListName, uniqueName } from './unique-name'

export const TAKEOFF_MESSAGES = Object.freeze({
  noCondition: 'The condition no longer exists.',
  noZoneSet: 'The choice field no longer exists.',
  zoneSetLevel: 'The Summary breaks down by a choice field. Choose the field.',
  noColumn: 'The custom column no longer exists.',
  noFolder: 'The family no longer exists.',
  blankFolder: 'A family needs a name.',
  tooDeep: `Families nest at most ${TAKEOFF_FOLDER_MAX_DEPTH} deep.`,
  intoItself: 'A family cannot go inside itself.',
  inUse: 'This condition has objects. Delete it with its objects, or reassign them first.',
  notTakeoff: 'Only Linear, area, perimeter and count measurements take a condition.',
  noView: 'The view no longer exists.',
  blankView: 'A view needs a name.',
  inFamily: 'Only a condition on Unsorted moves this way: use Move to family.',
  defaultStays: 'A Default stays out of families: give its objects a condition, then move that.',
  sameFamily: 'That condition is already in this family.',
})

/** An item of the tree: a folder or a condition. */
export interface TakeoffItemRef {
  kind: 'folder' | 'condition'
  id: string
}

function conditionById(candidate: PdfDocument, id: string) {
  const type = findOrRefuse(candidate.records.measurementTypes, id, TAKEOFF_MESSAGES.noCondition)
  if (!isTakeoffKind(type.kind)) refuse(TAKEOFF_MESSAGES.noCondition)
  return type
}

const folderById = (candidate: PdfDocument, id: string) =>
  findOrRefuse(candidate.records.takeoffFolders, id, TAKEOFF_MESSAGES.noFolder)

/** Refuses a parent folder that is not in the document. */
function checkParent(candidate: PdfDocument, parentId: string | null): void {
  if (parentId !== null) folderById(candidate, parentId)
}

/** Writes `order` 0, 1, … on the children of `parentId` in the order of `ids` (others after). */
function renumber(records: PdfDocumentRecords, parentId: string | null, ids: readonly string[]) {
  const children = takeoffChildren(records, parentId)
  const rank = new Map(ids.map((id, index) => [id, index]))
  const sorted = [...children].sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  )
  sorted.forEach((child, index) => {
    if (child.kind === 'folder') child.folder.order = index
    else child.type.order = index
  })
}

/** Inserts `id` among the children of `parentId` before `beforeId` (null: last) and renumbers. */
function placeAt(
  records: PdfDocumentRecords,
  parentId: string | null,
  ids: readonly string[],
  beforeId: string | null,
): void {
  const moving = new Set(ids)
  const others = takeoffChildren(records, parentId)
    .map((child) => child.id)
    .filter((id) => !moving.has(id))
  const at = beforeId === null ? -1 : others.indexOf(beforeId)
  const order = at < 0 ? [...others, ...ids] : [...others.slice(0, at), ...ids, ...others.slice(at)]
  renumber(records, parentId, order)
}

/** A trimmed condition name no other type of `kind` (but `exceptId`) has. */
const uniqueConditionName = (
  candidate: PdfDocument,
  kind: PdfTakeoffKind,
  name: string,
  exceptId?: string,
): string =>
  uniqueListName(
    candidate.records.measurementTypes.filter((type) => type.kind === kind),
    name,
    'condition',
    exceptId,
  )

/** What New condition saves (K6). */
export interface NewConditionInput {
  kind: PdfTakeoffKind
  name: string
  /** `null`: top level. */
  folderId: string | null
  /** Appearance and quantities (applied as a type edit). */
  values?: PdfMeasurementValuesPatch
  /** The colors chosen for it; absent: a family's next free swatch, else the kind's default. */
  swatch?: ConditionSwatch
}

/**
 * The values patch that makes a condition take `type`'s appearance and quantities (the condition
 * dialog's OK).
 */
export function conditionValuesPatch(type: PdfMeasurementType): PdfMeasurementValuesPatch {
  const q = type.quantities
  return {
    style: {
      strokeColor: type.style.strokeColor,
      fillColor: type.style.fillColor,
      opacity: type.style.opacity,
      fillOpacity: type.style.fillOpacity,
      lineWidthMm: type.style.lineWidthMm,
      linePattern: type.style.linePattern,
    },
    subject: type.subject,
    textSizePt: type.textSizePt,
    textColor: type.textColor,
    textBold: type.textBold ?? null,
    textItalic: type.textItalic ?? null,
    textFamily: type.textFamily ?? null,
    textBackground: type.textBackground ?? null,
    textFollowsLine: type.textFollowsLine ?? null,
    label: type.labelText ?? null,
    labelLeader: type.labelLeader ?? null,
    ...(type.kind === 'measure-count'
      ? {
          countSymbol: type.countSymbol ?? null,
          countSizeMm: type.countSizeMm ?? null,
          countShape: type.countShape ?? null,
          countDiameterMm: type.countDiameterMm ?? null,
          countWidthMm: type.countWidthMm ?? null,
          countLengthMm: type.countLengthMm ?? null,
          countQuantities: type.countQuantities ?? null,
          attachedFaces: type.attachedFaces ?? null,
          sizeIsProjection: type.sizeIsProjection ?? null,
        }
      : {}),
    ...(type.kind === 'measure-polylength'
      ? {
          drawAs: type.drawAs ?? null,
          thicknessMm: type.thicknessMm ?? null,
          justification: type.justification ?? null,
        }
      : {}),
    // takeoff-fields.md F4, F9: the condition's own field defaults and opt-outs (its family's are
    // read up the folders, not copied, `CHAIN_READ_FAMILY_FIELDS`).
    fieldDefaults: type.fieldDefaults ?? null,
    fieldZoneOptOut: type.fieldZoneOptOut ?? null,
    ...(type.kind === 'measure-area'
      ? { fieldVaryingDefaults: type.fieldVaryingDefaults ?? null }
      : {}),
    barFields: type.barFields ?? null,
    guideEntryIds: type.guideEntryIds ?? null,
    familyOverrides: type.familyOverrides ?? null,
    ...(MEASURE_TO_KINDS.includes(type.kind) ? { measureTo: type.measureTo ?? null } : {}),
    drawFrom: type.drawFrom ?? null,
    perimeterReads: type.perimeterReads ?? null,
    hostConditionId: type.hostConditionId ?? null,
    // takeoff-fields.md M5: the sizes travel in `fieldDefaults`; one still saved here moves to its
    // field as it is written (`writeConditionSize`), and none is ever cleared from here.
    quantities: {
      ...(q.depthMm !== undefined ? { depthMm: q.depthMm } : {}),
      ...(q.heightMm !== undefined ? { heightMm: q.heightMm } : {}),
      ...(q.deductMm !== undefined ? { deductMm: q.deductMm } : {}),
      ...(q.wastePercent !== undefined ? { wastePercent: q.wastePercent } : {}),
      ...(q.perimeterFrom !== undefined ? { perimeterFrom: q.perimeterFrom } : {}),
      slopeRad: q.slopeRad ?? null,
    },
  }
}

/** `type` as the last child of `folderId`. */
function moveConditionInto(candidate: PdfDocument, type: PdfMeasurementType, folderId: string) {
  type.folderId = folderId
  placeAt(candidate.records, folderId, [type.id], null)
}

/** Adds a condition (a measurement type of a takeoff kind) as the last child of its folder. */
export function addConditionMutation(
  input: NewConditionInput,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!isTakeoffKind(input.kind)) refuse(TAKEOFF_MESSAGES.notTakeoff)
    checkParent(candidate, input.folderId)
    const name = uniqueConditionName(candidate, input.kind, input.name)
    const id = markupCommandId(options)
    const records = candidate.records
    const type: PdfMeasurementType = {
      ...defaultMeasurementType(input.kind),
      id,
      name,
      ...(input.folderId ? { folderId: input.folderId } : {}),
    }
    // CF6: a new condition of a family not given colors takes the next free swatch.
    if (input.swatch) applyConditionSwatch(type, input.swatch)
    else if (
      !input.values?.style &&
      folderChain(records.takeoffFolders, input.folderId).some(familyGivesValues)
    )
      applyConditionSwatch(type, nextConditionSwatch(candidate))
    records.measurementTypes.push(type)
    placeAt(records, input.folderId, [id], null)
    if (input.values) editMeasurementTypeMutation(id, input.values, options)(candidate, base)
    options?.onAdded?.(id)
  }
}

/** What Edit condition changes (K6): the name, the folder, appearance and quantities. */
export interface ConditionEdit {
  name?: string
  /** `null`: top level; absent: unchanged. */
  folderId?: string | null
  values?: PdfMeasurementValuesPatch
}

/** Edits a condition; every object of it follows (one undo step). */
export function editConditionMutation(
  id: string,
  edit: ConditionEdit,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const type = conditionById(candidate, id)
    if (edit.name !== undefined && edit.name.trim() !== type.name)
      renameMeasurementTypeMutation(id, edit.name)(candidate, base)
    if (edit.folderId !== undefined && edit.folderId !== conditionParent(candidate.records, type))
      moveTakeoffItemsMutation([{ kind: 'condition', id }], {
        parentId: edit.folderId,
        beforeId: null,
      })(candidate, base)
    if (edit.values) editMeasurementTypeMutation(id, edit.values, options)(candidate, base)
  }
}

/**
 * Duplicate (row menu, Edit condition): a copy named "<name> 2" right after the condition; `edit`
 * then applies to the copy only (the dialog's draft), the original staying as it is.
 */
export function duplicateConditionMutation(
  id: string,
  options?: AddedOptions,
  edit?: ConditionEdit,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const type = conditionById(candidate, id)
    const copyId = markupCommandId(options)
    const records = candidate.records
    const parentId = conditionParent(records, type)
    const name = uniqueConditionName(
      candidate,
      type.kind as PdfTakeoffKind,
      measurementTypeCopyName(candidate, type.kind, type.name),
    )
    const copy: PdfMeasurementType = { ...structuredClone(type), id: copyId, name }
    // CF4, CF6: a copy in a family stays in it, in a color of its own (a ramp shades it anyway).
    if (folderChain(records.takeoffFolders, parentId).some(familyGivesValues))
      applySwatchColors(copy, nextConditionSwatch(candidate))
    records.measurementTypes.push(copy)
    const siblings = takeoffChildren(records, parentId).map((child) => child.id)
    const after = siblings.indexOf(id)
    placeAt(records, parentId, [copyId], siblings.filter((s) => s !== copyId)[after + 1] ?? null)
    if (edit) editConditionMutation(copyId, edit, options)(candidate, base)
    options?.onAdded?.(copyId)
  }
}

/**
 * Create condition from a detected outline: a copy of the Count condition `sourceId` (right after
 * it, as Duplicate) with the found shape and size and `name` (made unique). One undo step;
 * `onAdded` gets the new condition's id.
 */
export function addSizedCountConditionMutation(
  sourceId: string,
  footprint: PdfCountFootprint,
  name: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const source = conditionById(candidate, sourceId)
    if (source.kind !== 'measure-count') refuse(TAKEOFF_MESSAGES.notTakeoff)
    let copyId = ''
    const { onAdded, ...rest } = options ?? {}
    duplicateConditionMutation(sourceId, {
      ...rest,
      onAdded: (id) => {
        copyId = id
      },
    })(candidate, base)
    editConditionMutation(copyId, {
      name,
      values:
        footprint.shape === 'round'
          ? { countShape: 'round', countDiameterMm: footprint.diameterMm }
          : {
              countShape: 'rectangular',
              countWidthMm: footprint.widthMm,
              countLengthMm: footprint.lengthMm,
            },
    })(candidate, base)
    onAdded?.(copyId)
  }
}

/**
 * A copy of Linear band condition `sourceId` of `thicknessMm` named `name` (a beam Detect found).
 */
export function addBandConditionMutation(
  sourceId: string,
  thicknessMm: number,
  name: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const source = conditionById(candidate, sourceId)
    if (source.kind !== 'measure-polylength') refuse(TAKEOFF_MESSAGES.notTakeoff)
    let copyId = ''
    const { onAdded, ...rest } = options ?? {}
    duplicateConditionMutation(sourceId, {
      ...rest,
      onAdded: (id) => {
        copyId = id
      },
    })(candidate, base)
    editConditionMutation(copyId, { name, values: { thicknessMm } })(candidate, base)
    onAdded?.(copyId)
  }
}

/** The refusal for deleting the last condition of `kind`. */
export const lastConditionMessage = (kind: PdfTakeoffKind): string =>
  `The last ${CONDITION_NAMES[kind]} condition cannot be deleted. Create another one first.`

/**
 * How a condition is deleted: with its objects ("Delete with N objects…"), or alone, refused while
 * `objects` measurements use it (`measurementTypeFollowers` inside a command, the store's
 * `usage({ kind: 'condition' })` in a panel, which counts every page).
 */
export type ConditionDeleteUse = { withObjects: true } | { objects: number }

/** Why condition `id` cannot be deleted as asked, or null; `setup` holds the conditions. */
export function conditionDeleteRefusal(
  setup: Pick<PdfDocument, 'records'>,
  id: string,
  use: ConditionDeleteUse,
): string | null {
  const type = setup.records.measurementTypes.find((item) => item.id === id)
  if (!type || !isTakeoffKind(type.kind)) return TAKEOFF_MESSAGES.noCondition
  if (isLastTypeOfKind(setup, type)) return lastConditionMessage(type.kind)
  if ('objects' in use && use.objects > 0) return TAKEOFF_MESSAGES.inUse
  return null
}

/**
 * Delete (row menu, after a confirmation): an unused condition, or with `withObjects` ("Delete
 * with N objects…") the condition and its objects, locked ones included. A Default condition goes
 * like any other; only the last condition of a kind stays (measurements fall back to it).
 */
export function deleteConditionMutation(
  id: string,
  withObjects = false,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const refusal = conditionDeleteRefusal(
      candidate,
      id,
      withObjects
        ? { withObjects: true }
        : { objects: measurementTypeFollowers(candidate, id).length },
    )
    if (refusal) refuse(refusal)
    const records = candidate.records
    if (withObjects)
      records.markups = records.markups.filter((m) => !('typeId' in m && m.typeId === id))
    records.measurementTypes = records.measurementTypes.filter((type) => type.id !== id)
  }
}

/** Hides (or shows) a condition's quantity columns in the panel. */
export function setConditionHiddenQuantitiesMutation(
  id: string,
  hidden: readonly PdfTakeoffQuantityNumber[],
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = conditionById(candidate, id)
    const sorted = [...new Set(hidden)].sort()
    if (sorted.length) type.hiddenQuantities = sorted
    else delete type.hiddenQuantities
  }
}

// ── Families ──────────────────────────────────────────────────────────────────────────

/**
 * Sets (null: removes) folder `id`'s family values: every condition in it that does not override a
 * field takes the family's value in the same step (the reconcile step, `applyConditionFamilies`),
 * so a family edit reaches them all in one undo step. Removing a value leaves each condition the
 * value it had (CF3).
 */
export function setTakeoffFamilyMutation(
  id: string,
  family: PdfConditionFamily | null,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const folder = folderById(candidate, id)
    const next: PdfConditionFamily = {}
    for (const [key, value] of Object.entries(family ?? {}))
      if (value !== undefined && value !== null)
        (next as Record<string, unknown>)[key] = structuredClone(value)
    if (next.fieldDefaults && !Object.keys(next.fieldDefaults).length) delete next.fieldDefaults
    if (next.fieldZoneOptOut && !next.fieldZoneOptOut.length) delete next.fieldZoneOptOut
    if (next.fieldVaryingDefaults && !next.fieldVaryingDefaults.length)
      delete next.fieldVaryingDefaults
    if (next.guideEntryIds && !next.guideEntryIds.length) delete next.guideEntryIds
    if (next.hiddenQuantities && !next.hiddenQuantities.length) delete next.hiddenQuantities
    if (next.scheduleKinds && !next.scheduleKinds.length) delete next.scheduleKinds
    // TP1: they are offered before anything set them, and join the list here.
    ensureViewingFields(candidate.records as PdfSizeRecords, [
      ...Object.keys(next.fieldDefaults ?? {}),
      ...(next.fieldZoneOptOut ?? []),
      ...(next.barFields ?? []),
    ])
    // WE23: values given (even none) keep it a family, which places its conditions on a tab; an
    // empty family is saved as `{ fieldDefaults: {} }` (the `WE-5` contract). Null makes it plain.
    if (Object.keys(next).length) folder.family = next
    else if (family) folder.family = { fieldDefaults: {} }
    else delete folder.family
  }
}

/** What a condition gives the family made from it (WB49): its setup, nothing of its look. */
const SETUP_FIELDS = [
  'hiddenQuantities',
  'guideEntryIds',
  'drawFrom',
  'measureTo',
  'perimeterReads',
] as const

/**
 * Make family from this (WB49): a project-only family beside condition `id` with its setup, the
 * condition moved inside to inherit it. Its numbers stay: it holds what the family now gives. One
 * undo step; a project-only family has no link, so nothing reaches the book.
 */
export function makeFamilyFromConditionMutation(
  id: string,
  name: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const type = conditionById(candidate, id)
    let folderId = ''
    addTakeoffFolderMutation(name, type.folderId ?? null, {
      ...options,
      onAdded: (added) => {
        folderId = added
        options?.onAdded?.(added)
      },
    })(candidate, base)
    const family: Record<string, unknown> = {}
    for (const field of SETUP_FIELDS)
      if (type[field] !== undefined) family[field] = structuredClone(type[field])
    // takeoff-fields.md F5: its field defaults and opt-outs become the family's, which it then reads
    // up the folders (level 6), so no value moves and the family's own are not doubled on it.
    for (const field of CHAIN_READ_FAMILY_FIELDS)
      if (type[field] !== undefined) {
        family[field] = structuredClone(type[field])
        delete type[field]
      }
    setTakeoffFamilyMutation(folderId, family as PdfConditionFamily)(candidate, base)
    moveConditionInto(candidate, type, folderId)
    delete type.familyOverrides
  }
}

/** What became of one condition moved into a family. */
export interface FamilyMoveReport {
  conditionId: string
  name: string
  /** What it now takes from the family. */
  takes: PdfFamilyField[]
  /** What it holds against the family, each with the override dot and Reset to family. */
  keeps: PdfFamilyField[]
}

/** Family rules that change what a drawn object measures, so a move leaves them where they were. */
const MEASURING_FIELDS: readonly PdfFamilyField[] = ['drawFrom', 'measureTo', 'perimeterReads']

/**
 * Sets `type` up to inherit from a family in `folderId` with no number moving (WB22, WB38). What it
 * sets itself that differs from the family becomes its override; what it leaves unset it takes from
 * the family (WE8: a family places a condition and holds field defaults), and a rule that changes
 * what is measured stays as it was. Its field defaults stay its own over the family's (F5). The
 * reconcile step then writes what is left.
 */
function adoptFamily(
  folders: Parameters<typeof familySource>[0],
  type: PdfMeasurementType,
  folderId: string,
): Pick<FamilyMoveReport, 'takes' | 'keeps'> {
  const held = type as unknown as Record<string, unknown>
  const takes: PdfFamilyField[] = []
  const keeps: PdfFamilyField[] = []
  for (const field of PDF_FAMILY_FIELDS) {
    if (isChainReadFamilyField(field)) continue
    const source = familySource(folders, { folderId, kind: type.kind }, field)
    if (!source) continue
    if (sameSaved(held[field], source.value)) {
      takes.push(field)
      continue
    }
    const keep = held[field] !== undefined || MEASURING_FIELDS.includes(field)
    ;(keep ? keeps : takes).push(field)
  }
  const place = { folderId, kind: type.kind }
  keepDrawnSizes(
    { takeoffFolders: folders },
    type,
    familySource(folders, place, 'drawFrom')?.value as PdfDrawFrom | undefined,
    folderId,
  )
  const overrides = [...new Set([...(type.familyOverrides ?? []), ...keeps])]
  if (overrides.length) type.familyOverrides = overrides
  else delete type.familyOverrides
  return { takes, keeps }
}

/**
 * Why conditions `ids` cannot move into family `folderId`, or null. Any family takes them, one that
 * gives nothing yet too (WB75). Only off Unsorted: a family that gives a condition values is left
 * through Move to family, which shows its $ effect first. A family that gives nothing, a tab among
 * them, reaches no number, so a condition sitting in one can move.
 */
export function familyMoveRefusal(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
  ids: readonly string[],
  folderId: string,
): string | null {
  const folders = records.takeoffFolders
  if (!folders.some((folder) => folder.id === folderId)) return TAKEOFF_MESSAGES.noFolder
  for (const id of ids) {
    const type = records.measurementTypes.find((item) => item.id === id)
    if (!type || !isTakeoffKind(type.kind)) return TAKEOFF_MESSAGES.noCondition
    if (isDefaultMeasurementType(type)) return TAKEOFF_MESSAGES.defaultStays
    if (type.folderId === folderId) return TAKEOFF_MESSAGES.sameFamily
    if (folderChain(folders, type.folderId).some(familyGivesValues))
      return TAKEOFF_MESSAGES.inFamily
  }
  return null
}

/**
 * Bulk move out of Unsorted (WB22): conditions `ids` into family `folderId`, one undo step, every
 * measurement and number kept (`adoptFamily`). `onMoved` gets what each took and kept.
 */
export function moveConditionsToFamilyMutation(
  ids: readonly string[],
  folderId: string,
  options?: { onMoved?: (moved: FamilyMoveReport[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const records = candidate.records
    const refusal = ids.length
      ? familyMoveRefusal(records, ids, folderId)
      : 'Choose the conditions to move.'
    if (refusal) refuse(refusal)
    const moved = [...new Set(ids)].map((id) => {
      const type = conditionById(candidate, id)
      const report = adoptFamily(records.takeoffFolders, type, folderId)
      moveConditionInto(candidate, type, folderId)
      return { conditionId: id, name: type.name, ...report }
    })
    options?.onMoved?.(moved)
  }
}

/**
 * New family from Unsorted: family `name` made at the top with `family` set, and conditions `ids`
 * moved into it, all one undo step. Only OK of the family's dialog runs it, so Cancel makes nothing
 * and moves nothing. `onAdded` gets the family's id.
 */
export function newFamilyWithConditionsMutation(
  name: string,
  family: PdfConditionFamily | null,
  ids: readonly string[],
  options?: AddedOptions & { onMoved?: (moved: FamilyMoveReport[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    let folderId = ''
    addTakeoffFolderMutation(name, null, {
      ...options,
      onAdded: (id) => {
        folderId = id
        options?.onAdded?.(id)
      },
    })(candidate, base)
    setTakeoffFamilyMutation(folderId, family)(candidate, base)
    if (ids.length)
      moveConditionsToFamilyMutation(ids, folderId, { onMoved: options?.onMoved })(candidate, base)
    else options?.onMoved?.([])
  }
}

// ── Moving between families ───────────────────────────────────────────────

/**
 * Sets `type`, in a family, up to take the family in `folderId` (WB32): what it inherited comes from
 * the new family, so its rows read the new family's defaults; that is what a move is for. What it set against
 * its family stays so, and a rule that changes what is measured stays as it was, so every measurement
 * reads the same. An override that now equals its family goes, so a move back ends where it began.
 */
function takeFamily(
  folders: Parameters<typeof familySource>[0],
  type: PdfMeasurementType,
  folderId: string,
): Pick<FamilyMoveReport, 'takes' | 'keeps'> {
  const held = type as unknown as Record<string, unknown>
  const overrides = new Set(type.familyOverrides ?? [])
  const takes: PdfFamilyField[] = []
  const keeps: PdfFamilyField[] = []
  for (const field of PDF_FAMILY_FIELDS) {
    if (isChainReadFamilyField(field)) continue
    const source = familySource(folders, { folderId, kind: type.kind }, field)
    if (!source) {
      overrides.delete(field)
      continue
    }
    let keep = overrides.has(field) || MEASURING_FIELDS.includes(field)
    if (sameSaved(held[field], source.value)) keep = false
    if (keep) overrides.add(field)
    else overrides.delete(field)
    ;(keep ? keeps : takes).push(field)
  }
  if (overrides.size) type.familyOverrides = PDF_FAMILY_FIELDS.filter((f) => overrides.has(f))
  else delete type.familyOverrides
  return { takes, keeps }
}

/**
 * Why conditions `ids` cannot move into family `folderId`, or null. Any condition but a Default,
 * from any family or none (WB32), into any family: one that gives nothing leaves a condition what
 * it has as its own (CF3, WB75). The bids' $ effect is shown first by whoever asks.
 */
export function familyChangeRefusal(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
  ids: readonly string[],
  folderId: string,
): string | null {
  const folders = records.takeoffFolders
  if (!folders.some((folder) => folder.id === folderId)) return TAKEOFF_MESSAGES.noFolder
  for (const id of ids) {
    const type = records.measurementTypes.find((item) => item.id === id)
    if (!type || !isTakeoffKind(type.kind)) return TAKEOFF_MESSAGES.noCondition
    if (isDefaultMeasurementType(type)) return TAKEOFF_MESSAGES.defaultStays
    if (type.folderId === folderId) return TAKEOFF_MESSAGES.sameFamily
  }
  return null
}

/**
 * Moves whole conditions into family `folderId` (WB32), one undo step. One already in a family takes
 * the new one (`takeFamily`), one with none is adopted as out of Unsorted (`adoptFamily`). No object
 * is written: every measurement, correction and object's value stays as it is.
 */
export function moveConditionsAcrossFamiliesMutation(
  ids: readonly string[],
  folderId: string,
  options?: { onMoved?: (moved: FamilyMoveReport[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const records = candidate.records
    const refusal = ids.length
      ? familyChangeRefusal(records, ids, folderId)
      : 'Choose the conditions to move.'
    if (refusal) refuse(refusal)
    const moved = [...new Set(ids)].map((id) => {
      const type = conditionById(candidate, id)
      const inFamily = folderChain(records.takeoffFolders, type.folderId).some(familyGivesValues)
      const report = (inFamily ? takeFamily : adoptFamily)(records.takeoffFolders, type, folderId)
      moveConditionInto(candidate, type, folderId)
      return { conditionId: id, name: type.name, ...report }
    })
    options?.onMoved?.(moved)
  }
}

/** One markup, or the piece of it in `zones` (a row that is part of a markup, WB42). */
export interface MovedRow {
  markupId: string
  /**
   * The zones of the row, to cut it there; absent: the whole markup moves, and so does empty, but
   * for a count with item groups: a row that names no group is the count's own items (`rowCutAt`).
   */
  cutAt?: readonly { setId: string; zoneId: string }[]
}

/** Where chosen rows go: a condition there, or a new one of that name in `folderId`. */
export type RowsTarget =
  | { conditionId: string }
  | { folderId: string; name: string; fromConditionId: string }

/**
 * The condition of `target`, found or made: one of that name and kind in the family, else a Duplicate
 * of the rows' condition set up for it, its old fields kept as `takeFamily` keeps them.
 */
function rowsCondition(
  candidate: PdfDocument,
  target: RowsTarget,
  base: PdfDocument,
  options?: AddedOptions,
): PdfMeasurementType {
  if ('conditionId' in target) return conditionById(candidate, target.conditionId)
  const records = candidate.records
  const from = conditionById(candidate, target.fromConditionId)
  const refusal = familyChangeRefusal(records, [], target.folderId)
  if (refusal) refuse(refusal)
  const lower = target.name.trim().toLowerCase()
  const there = records.measurementTypes.find(
    (type) =>
      type.kind === from.kind &&
      type.folderId === target.folderId &&
      type.name.trim().toLowerCase() === lower,
  )
  if (there) return there
  let id = ''
  duplicateConditionMutation(from.id, { ...options, onAdded: (added) => (id = added) })(
    candidate,
    base,
  )
  const copy = conditionById(candidate, id)
  copy.name = uniqueConditionName(candidate, from.kind as PdfTakeoffKind, target.name, id)
  const inFamily = folderChain(records.takeoffFolders, copy.folderId).some(familyGivesValues)
  ;(inFamily ? takeFamily : adoptFamily)(records.takeoffFolders, copy, target.folderId)
  moveConditionInto(candidate, copy, target.folderId)
  return copy
}

/** Makes sure the target of chosen rows stands: hand rows name it with no markup to write. */
export function ensureRowsConditionMutation(
  target: RowsTarget,
  options?: AddedOptions & { onCondition?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    options?.onCondition?.(rowsCondition(candidate, target, base, options).id)
  }
}

/**
 * Where `row` is cut: a count's or a Linear's own row leaves its item groups' or value sets' rows
 * behind.
 */
function rowCutAt(candidate: PdfDocument, row: MovedRow): MovedRow['cutAt'] {
  const markup = candidate.records.markups.find((entry) => entry.id === row.markupId)
  if (!row.cutAt || !markup) return row.cutAt
  const inRows =
    markup.kind === 'measure-count'
      ? !!markup.geometry.itemGroups?.length
      : markup.kind === 'measure-polylength' && hasCountItemPieces(markup)
  if (!inRows) return row.cutAt
  if (itemGroupOfZones(row.cutAt) !== null) return row.cutAt
  return [...row.cutAt, { setId: ITEM_ZONE_SET_ID, zoneId: itemZoneId('') }]
}

/**
 * Chosen rows into another family (WB32, WB42): each row's markup, or the piece of it cut at its
 * zones, goes to the target condition, the cut and the move one undo step. Every measurement stays,
 * and the values the markups hold stay on them, by field id.
 */
export function moveRowsMutation(
  rows: readonly MovedRow[],
  target: RowsTarget,
  options?: AddedOptions & { onMovedRows?: (ids: { typeId: string; markupIds: string[] }) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!rows.length) refuse('Choose the rows to move.')
    const to = rowsCondition(candidate, target, base, options)
    const markupIds: string[] = []
    for (const row of rows) {
      const cutAt = rowCutAt(candidate, row)
      if (!cutAt?.length) {
        markupIds.push(row.markupId)
        continue
      }
      cutMarkupAtZonesMutation(row.markupId, cutAt, {
        ...options,
        onCut: (ids) => markupIds.push(...ids),
      })(candidate, base)
    }
    const ids = [...new Set(markupIds)]
    reassignConditionMutation(ids, to.id, options)(candidate, base)
    options?.onMovedRows?.({ typeId: to.id, markupIds: ids })
  }
}

/**
 * New family (WB23): a project-only family under `parentId`, a template's group or the top level,
 * one undo step. It holds no link, so nothing reaches the book until Add to the book. With nothing
 * given its conditions stay as they were (WB75).
 */
export function addProjectFamilyMutation(
  name: string,
  parentId: string | null,
  family: PdfConditionFamily,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    let folderId = ''
    addTakeoffFolderMutation(name, parentId, {
      ...options,
      onAdded: (id) => (folderId = id),
    })(candidate, base)
    setTakeoffFamilyMutation(folderId, family)(candidate, base)
    options?.onAdded?.(folderId)
  }
}

/** Reset to family: condition `id` takes its family's value of `fields` (all when absent) again. */
export function resetConditionToFamilyMutation(
  id: string,
  fields?: readonly PdfFamilyField[],
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = conditionById(candidate, id)
    const kept = (type.familyOverrides ?? []).filter((field) => fields && !fields.includes(field))
    if (kept.length) type.familyOverrides = kept
    else delete type.familyOverrides
  }
}

// ── The tree: folders, each a family (WB75) ──────────────────────────────────────────────────

/** A name no sibling has ("Family", "Family 2", …). */
export function nextTakeoffFolderName(
  document: Pick<PdfDocument, 'records'>,
  parentId: string | null,
  base = 'Family',
): string {
  const taken = new Set(
    document.records.takeoffFolders
      .filter((folder) => folder.parentId === parentId)
      .map((folder) => folder.name.trim().toLowerCase()),
  )
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

const uniqueFolderName = (
  candidate: PdfDocument,
  parentId: string | null,
  name: string,
  exceptId?: string,
): string =>
  uniqueName(
    candidate.records.takeoffFolders.filter((folder) => folder.parentId === parentId),
    name,
    {
      blank: TAKEOFF_MESSAGES.blankFolder,
      taken: (trimmed) => `There is already a family named "${trimmed}" here.`,
    },
    exceptId,
  )

/** New family (header, or New family here): the last child of `parentId`. */
export function addTakeoffFolderMutation(
  name: string,
  parentId: string | null,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    checkParent(candidate, parentId)
    const records = candidate.records
    if (takeoffFolderDepth(records.takeoffFolders, parentId) + 1 > TAKEOFF_FOLDER_MAX_DEPTH)
      refuse(TAKEOFF_MESSAGES.tooDeep)
    const id = markupCommandId(options)
    records.takeoffFolders.push({
      id,
      name: uniqueFolderName(candidate, parentId, name),
      parentId,
      order: 0,
    })
    placeAt(records, parentId, [id], null)
    options?.onAdded?.(id)
  }
}

export function renameTakeoffFolderMutation(
  id: string,
  name: string,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const folder = folderById(candidate, id)
    folder.name = uniqueFolderName(candidate, folder.parentId, name, id)
  }
}

/** Delete family: its contents move up a level, where it was, in their order. */
export function deleteTakeoffFolderMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const folder = folderById(candidate, id)
    const records = candidate.records
    const parentId = folder.parentId
    const siblings = takeoffChildren(records, parentId).map((child) => child.id)
    const contents = takeoffChildren(records, id)
    for (const child of contents) {
      if (child.kind === 'folder') child.folder.parentId = parentId
      else if (parentId) child.type.folderId = parentId
      else delete child.type.folderId
    }
    // A name clash with a sibling folder takes the next free name.
    for (const child of contents)
      if (child.kind === 'folder') {
        const taken = records.takeoffFolders.some(
          (other) =>
            other.id !== child.id &&
            other.id !== id &&
            other.parentId === parentId &&
            other.name.trim().toLowerCase() === child.folder.name.trim().toLowerCase(),
        )
        if (taken) child.folder.name = nextTakeoffFolderName(candidate, parentId, child.folder.name)
      }
    records.takeoffFolders = records.takeoffFolders.filter((other) => other.id !== id)
    const at = siblings.indexOf(id)
    renumber(records, parentId, [
      ...siblings.slice(0, at),
      ...contents.map((child) => child.id),
      ...siblings.slice(at + 1),
    ])
  }
}

export type { TakeoffDropTarget } from '../model/takeoff-tree'

/**
 * Why `items` cannot move into `parentId`, or null: a folder into itself or one of its folders, or
 * nested deeper than `TAKEOFF_FOLDER_MAX_DEPTH`. Rows a moved folder holds are checked with it.
 */
export function moveTakeoffItemsRefusal(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
  items: readonly TakeoffItemRef[],
  parentId: string | null,
): string | null {
  const targetDepth = takeoffFolderDepth(records.takeoffFolders, parentId)
  for (const item of takeoffMoveItems(
    records,
    items.map((entry) => entry.id),
  )) {
    if (item.kind !== 'folder') continue
    if (parentId && takeoffFolderSubtree(records.takeoffFolders, item.id).has(parentId))
      return TAKEOFF_MESSAGES.intoItself
    if (
      targetDepth + takeoffFolderHeight(records.takeoffFolders, item.id) >
      TAKEOFF_FOLDER_MAX_DEPTH
    )
      return TAKEOFF_MESSAGES.tooDeep
  }
  return null
}

/**
 * The tree's drag (one undo step per drop): moves folders and conditions together into `target`,
 * in their panel order whatever the order of `items`; rows a moved folder holds stay in it.
 * Before a moved row means before the next row that stays. Refuses a folder dropped into itself
 * or nested too deep.
 */
export function moveTakeoffItemsMutation(
  items: readonly TakeoffItemRef[],
  target: TakeoffDropTarget,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const records = candidate.records
    checkParent(candidate, target.parentId)
    for (const item of items)
      if (item.kind === 'condition') conditionById(candidate, item.id)
      else folderById(candidate, item.id)
    const refusal = moveTakeoffItemsRefusal(records, items, target.parentId)
    if (refusal) refuse(refusal)
    const moving = takeoffMoveItems(
      records,
      items.map((item) => item.id),
    )
    const movingIds = new Set(moving.map((item) => item.id))
    let beforeId = target.beforeId
    if (beforeId && movingIds.has(beforeId)) {
      const siblings = takeoffChildren(records, target.parentId).map((child) => child.id)
      const at = siblings.indexOf(beforeId)
      beforeId = at < 0 ? null : (siblings.slice(at).find((id) => !movingIds.has(id)) ?? null)
    }
    for (const item of moving) {
      if (item.kind === 'condition') {
        const type = conditionById(candidate, item.id)
        if (target.parentId) type.folderId = target.parentId
        else delete type.folderId
        continue
      }
      const folder = folderById(candidate, item.id)
      if (folder.parentId !== target.parentId) {
        folder.parentId = target.parentId
        uniqueFolderName(candidate, target.parentId, folder.name, folder.id)
      }
    }
    placeAt(
      records,
      target.parentId,
      moving.map((item) => item.id),
      beforeId,
    )
  }
}

// ── Reassigning objects ──────────────────────────────────────────────────────────────────────

/** How the refusal names an object of each kind. */
const OBJECT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'measure-length': 'linear dimension',
  'measure-polylength': 'Linear measurement',
  'measure-area': 'area',
  'measure-perimeter': 'perimeter',
  'measure-count': 'count',
  'measure-angle': 'angle',
  'measure-radius': 'radius',
  'measure-diameter': 'diameter',
  'measure-arc-length': 'arc length',
})
/** How the refusal names a condition of each kind. */
const CONDITION_NAMES: Readonly<Record<PdfTakeoffKind, string>> = Object.freeze({
  'measure-polylength': 'linear',
  'measure-area': 'area',
  'measure-perimeter': 'perimeter',
  'measure-count': 'count',
})

/**
 * Why the takeoff objects `markupIds` cannot take condition `typeId`, or null: the kinds must
 * match (a Linear only onto a Linear condition; a length dimension takes none, A14).
 */
export function reassignRefusal(
  document: Pick<PdfDocument, 'records'>,
  markupIds: readonly string[],
  typeId: string,
): string | null {
  const type = document.records.measurementTypes.find((item) => item.id === typeId)
  if (!type || !isTakeoffKind(type.kind)) return TAKEOFF_MESSAGES.noCondition
  const markups = document.records.markups.filter((markup) => markupIds.includes(markup.id))
  if (!markups.length) return 'Select takeoff objects first.'
  for (const markup of markups) {
    if (markup.kind === type.kind) continue
    const what = OBJECT_NAMES[markup.kind] ?? 'markup'
    const target = CONDITION_NAMES[type.kind as PdfTakeoffKind]
    const a = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a')
    const sentence = `${a(what)} ${what} can't take ${a(target)} ${target} condition. Use Convert to.`
    return sentence.charAt(0).toUpperCase() + sentence.slice(1)
  }
  return null
}

/** Reassigns takeoff objects to condition `typeId` (drag onto a row, the Inspector's Condition). */
export function reassignConditionMutation(
  markupIds: readonly string[],
  typeId: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const refusal = reassignRefusal(candidate, markupIds, typeId)
    if (refusal) refuse(refusal)
    markupsById(candidate, markupIds) as PdfMeasurementMarkup[]
    setMeasurementsTypeMutation(markupIds, typeId, options)(candidate, base)
  }
}

// ── The Summary's setup and views ─────────────────────────────────────────────────────

/** Changes the Summary's current setup (one undo step). */
export function setTakeoffSummaryMutation(
  patch: Partial<PdfTakeoffSummarySetup>,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const setup = candidate.records.takeoffSummary
    // A level new to the setup names a set or column that exists; one already there may be stale.
    const had = new Set(setup.breakdown.map((level) => JSON.stringify(level)))
    for (const level of patch.breakdown ?? []) {
      if (had.has(JSON.stringify(level))) continue
      // takeoff-fields.md F21: a set's values are its choice field's; the Summary breaks down by
      // the field, never by a set.
      if (level.kind === 'zone-set') refuse(TAKEOFF_MESSAGES.zoneSetLevel)
      // A level by a field names a choice field of the list.
      if (
        level.kind === 'field' &&
        !(candidate.records.fields ?? []).some(
          (field) => field.id === level.fieldId && field.kind === 'choice',
        )
      )
        refuse(TAKEOFF_MESSAGES.noZoneSet)
      if (
        level.kind === 'column' &&
        !candidate.records.markupsList.customColumns.some((column) => column.id === level.columnId)
      )
        refuse(TAKEOFF_MESSAGES.noColumn)
    }
    candidate.records.takeoffSummary = structuredClone({ ...setup, ...patch })
  }
}

const uniqueViewName = (candidate: PdfDocument, name: string, exceptId?: string): string =>
  uniqueListName(candidate.records.takeoffViews, name, 'view', exceptId)

const viewById = (candidate: PdfDocument, id: string) =>
  findOrRefuse(candidate.records.takeoffViews, id, TAKEOFF_MESSAGES.noView)

/** Save view…: the current setup as a new named view. */
export function saveTakeoffViewMutation(
  name: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const id = markupCommandId(options)
    candidate.records.takeoffViews.push({
      id,
      name: uniqueViewName(candidate, name),
      setup: structuredClone(candidate.records.takeoffSummary),
    })
    options?.onAdded?.(id)
  }
}

/** Save changes to "<view>": the current setup replaces the view's. */
export function updateTakeoffViewMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    viewById(candidate, id).setup = structuredClone(candidate.records.takeoffSummary)
  }
}

export function renameTakeoffViewMutation(id: string, name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    viewById(candidate, id).name = uniqueViewName(candidate, name, id)
  }
}

export function deleteTakeoffViewMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    viewById(candidate, id)
    candidate.records.takeoffViews = candidate.records.takeoffViews.filter((view) => view.id !== id)
  }
}

/** Choosing a view: its setup copied into the current setup (one undo step). */
export function applyTakeoffViewMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    candidate.records.takeoffSummary = structuredClone(viewById(candidate, id).setup)
  }
}

/** The view whose setup equals the current one, or null (a changed setup shows a dot). */
export function matchingTakeoffView(
  records: Pick<PdfDocumentRecords, 'takeoffSummary' | 'takeoffViews'>,
): string | null {
  const current = JSON.stringify(records.takeoffSummary)
  return records.takeoffViews.find((view) => JSON.stringify(view.setup) === current)?.id ?? null
}
