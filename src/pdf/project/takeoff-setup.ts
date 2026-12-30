/**
 * The project's takeoff setup in a member PDF. A project may hold conditions, condition families
 * (folders with a family) and its field list (`ProjectDocument.takeoff`, project schema 10, in the
 * shape of a template's `conditions` and `fields` sections; `fields`, since project schema 43: the
 * project's fields, a cost book's linked copies among them). A PDF whose home is the project sees
 * the project's setup plus its own.
 *
 * How it is kept, with the least code: a member PDF holds a **copy** of every project item it
 * shows, under the project's id, so it stays a valid document that opens and exports alone and its
 * markups keep naming their conditions by id. The project is the source:
 *
 * - `resolveTakeoffSetup(pdf, project)` puts the project's current items into the PDF's records
 *   (replacing the copies, adding the missing ones; a PDF's style override kept); an item whose
 *   name a PDF-only item of the same place already has is left out (`skipped`) until Bring into
 *   project settles it. Items of the PDF that are not the project's are **This PDF only**.
 * - `splitTakeoffSetup(pdf, project, included)` reads the project's items back from an edited PDF:
 *   an edit of a project item writes the project; one deleted in the PDF (it was `included`) is
 *   deleted from the project. A folder or field a project item now needs is promoted to the
 *   project; one that cannot be (its name taken in the project) is dropped from the reference.
 * - Style overrides: a member PDF may give a project condition its own look
 *   (`setStyleOverride`); kept on the project by PDF id (`takeoff.styleOverrides`), since no PDF
 *   schema step was planned. With an override, a style edit in that PDF writes the override.
 * - Bring into project (`bringIntoProjectClashes`, `bringIntoProject`): the PDF's own items copied
 *   into the project once, matching by name: a folder of the same name and place is the same
 *   family; a condition of the same kind and name is a clash (Keep existing, Replace, Rename, as a
 *   template's).
 * - A folder or field applied from a cost book's template (`templateLink`) is matched by its link,
 *   never by name (WB44): Bring into project merges nothing into one, so a PDF's own item of that
 *   name is renamed or stays the PDF's, and its conditions cannot take the template's family. Nor
 *   is one left out of a PDF that has its own item of its name: it is shown there as "Walls
 *   (project)", a name that stays in that PDF, so what names it keeps naming it by id.
 * - What a PDF does not show, it cannot speak for: read back, a project item keeps its references
 *   to the project's sets and fields left out of that PDF (`withHeldRefs`), which its copy goes
 *   without.
 * - Fields: a project field is put into each member's `records.fields` under the project's id, a
 *   linked copy shown as "Height (project)" where the PDF's own field holds its name, a PDF's own
 *   field of that name keeping its place otherwise. Read back, a field a project item now names is
 *   promoted. Bring into project brings the PDF's own fields: one of the same name is kept,
 *   renamed, or (the same kind, not a book's) merged into the project's, choices by name.
 *
 * Default conditions and other measurement types stay each PDF's own. Pure.
 */
import { type ProjectTakeoffTotal, takeoffTotalsErrors } from '../../project-records/takeoff-totals'
import type { TemplateClashChoice } from '../template/apply'
import { isMeasurementMarkup, materializeMeasurement } from '../commands/measurement-types'
import { mapHeldValues } from '../commands/field-list'
import { reconcileConditionFamilies } from '../commands/reconcile'
import { levelOfName } from '../../persistence/project-levels'
import { rehomeTakeoffRows } from '../../project-records/takeoff-rows'
import type { PdfDocument, PdfDocumentRecords, PdfMarkupStatus } from '../model/document'
import type { PdfMarkupsListSetup } from '../model/markups-list'
import { freeName } from '../model/names'
import { templateSectionsErrors } from '../template/model'
import { conditionSetErrors, type PdfConditionSet } from '../model/takeoff-set'
import { type PdfMeasurementType, isDefaultMeasurementType } from '../model/measurement-type'
import {
  emptyTakeoffSummaryFilter,
  savesConditionPlace,
  type PdfTakeoffFolder,
  type PdfTakeoffSummarySetup,
  type PdfTakeoffView,
} from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import { isBuiltInFieldId, isFieldNames, type PdfField } from '../model/field'
import { isLevelsField, LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import { fieldListErrors } from '../model/field-validation'
import {
  reviseProjectDocument,
  type ProjectDocument,
  type StoredProjectTakeoff,
} from '../../persistence/project-document'

/** The style fields a member PDF may override on a project condition. */
export const CONDITION_STYLE_FIELDS = [
  'style',
  'textSizePt',
  'textColor',
  'textBold',
  'textItalic',
] as const
export type PdfConditionStyleField = (typeof CONDITION_STYLE_FIELDS)[number]
export type PdfConditionStyle = Partial<Pick<PdfMeasurementType, PdfConditionStyleField>>

/** A project's takeoff setup, typed (the PDF app's reading of `StoredProjectTakeoff`). */
export interface ProjectTakeoffSetup {
  conditions?: PdfConditionSet
  /**
   * takeoff-fields.md F2, F14 (project schema 43): the project's field list, in the shape of
   * `PdfDocumentRecords.fields` (a book's linked copies keep `templateLink`). Every member PDF
   * mirrors it.
   */
  fields?: PdfField[]
  /**
   * pricing-out-of-takeoff.md, PO17, PO19 (project schema 49): the project's takeoff totals, a book's
   * linked copies among them. No field, and mirrored to no member PDF: the Summary reads them here.
   */
  totals?: ProjectTakeoffTotal[]
  /** The Summary setup and views every member mirrors (filters stay each PDF's). */
  takeoffSummary?: { setup: PdfTakeoffSummarySetup; views: PdfTakeoffView[] }
  /** The Markups List setup every member mirrors (its filter stays each PDF's). */
  markupsList?: PdfMarkupsListSetup
  /** The statuses every member mirrors. */
  statuses?: PdfMarkupStatus[]
  /** Style overrides by PDF document id, then condition id. */
  styleOverrides?: Record<string, Record<string, PdfConditionStyle>>
}

/** The sections every member PDF mirrors whole (not item by item). */
export const SHARED_SECTIONS = ['takeoffSummary', 'markupsList', 'statuses'] as const
export type SharedSectionName = (typeof SHARED_SECTIONS)[number]
export const SHARED_SECTION_LABELS: Readonly<Record<SharedSectionName, string>> = {
  takeoffSummary: 'Takeoff Summary setup and views',
  markupsList: 'Markups List columns',
  statuses: 'Statuses',
}

/** The project's setup as typed sections (absent sections empty). */
export function projectTakeoffOf(project: ProjectDocument | null | undefined): ProjectTakeoffSetup {
  return (project?.takeoff ?? {}) as ProjectTakeoffSetup
}

/** Whether `type` may be a project condition: a takeoff kind, not a Default. */
const isProjectable = (type: PdfMeasurementType): boolean =>
  savesConditionPlace(type.kind) && !isDefaultMeasurementType(type)

/**
 * The errors of a project's setup, checked as a template's sections are (`conditionSetErrors`
 * without Defaults, a PDF's own field list check, `fieldListErrors`); empty when valid.
 */
export function projectTakeoffErrors(setup: ProjectTakeoffSetup): string[] {
  const errors: string[] = []
  if (setup.conditions) errors.push(...conditionSetErrors(setup.conditions, 'Project conditions'))
  if (setup.fields) errors.push(...fieldListErrors(setup.fields).map((e) => `Project: ${e}`))
  errors.push(...takeoffTotalsErrors(setup.totals))
  const shared: Record<string, unknown> = {}
  for (const name of SHARED_SECTIONS) if (setup[name] !== undefined) shared[name] = setup[name]
  if (Object.keys(shared).length)
    errors.push(...templateSectionsErrors(shared).map((e) => `Project: ${e}`))
  return errors
}

const lower = (name: string) => name.trim().toLowerCase()
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const IN_PDF_MARK = ' (project)'

/**
 * `item` as a PDF shows it: a template's copy whose name the PDF's own item holds (`taken`) goes by
 * "Walls (project)", since names stay unique in a PDF and a copy is matched by its id.
 */
function shownCopy<T extends { name: string; templateLink?: unknown }>(
  item: T,
  taken: ReadonlySet<string>,
): T {
  const copy = structuredClone(item)
  if (!item.templateLink || !taken.has(lower(item.name))) return copy
  const marked = `${item.name.trim()}${IN_PDF_MARK}`
  copy.name = taken.has(lower(marked)) ? freeName(marked, taken) : marked
  return copy
}

/** `now` read back from a PDF, with the project's own name when it shows the mark of `shownCopy`. */
function withProjectName<T extends { name: string; templateLink?: unknown }>(
  now: T,
  saved: { name: string },
): T {
  return now.templateLink && lower(now.name).startsWith(lower(`${saved.name.trim()}${IN_PDF_MARK}`))
    ? { ...now, name: saved.name }
    : now
}

/** What `resolveTakeoffSetup` gives. */
export interface ResolvedTakeoffSetup {
  /** The PDF's records with the project's items in; the same object when nothing changes. */
  records: PdfDocumentRecords
  /** The ids of the project items shown in this PDF (conditions, folders, fields). */
  included: ReadonlySet<string>
  /** Project conditions this PDF overrides the style of. */
  overridden: ReadonlySet<string>
  /** Names of project items left out: the PDF has its own item of that name there. */
  skipped: string[]
}

/** Folders parents first (so a parent's fate is known before its children's). */
function parentsFirst(folders: readonly PdfTakeoffFolder[]): PdfTakeoffFolder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const depth = (folder: PdfTakeoffFolder, seen = 0): number =>
    folder.parentId && byId.has(folder.parentId) && seen < folders.length
      ? 1 + depth(byId.get(folder.parentId)!, seen + 1)
      : 0
  return [...folders].sort((a, b) => depth(a) - depth(b))
}

/** `type` with the PDF's style override applied. */
function withStyle(type: PdfMeasurementType, style: PdfConditionStyle | undefined) {
  if (!style) return type
  const next = { ...type } as Record<string, unknown>
  for (const field of CONDITION_STYLE_FIELDS)
    if (style[field] !== undefined) next[field] = structuredClone(style[field])
  return next as unknown as PdfMeasurementType
}

/**
 * The PDF's records with the project's setup in: every project folder, condition and field
 * replaces the PDF's copy of the same id or is added (a style override of this PDF applied), except
 * one whose name a PDF-only item already has at its place (and what is inside a left-out folder).
 * Without a project (or a setup) the records are returned as they are.
 */
export function resolveTakeoffSetup(
  pdf: Pick<PdfDocument, 'documentId' | 'records'>,
  project: ProjectDocument | null | undefined,
): ResolvedTakeoffSetup {
  const setup = projectTakeoffOf(project)
  const included = new Set<string>()
  const overrides = setup.styleOverrides?.[pdf.documentId] ?? {}
  const overridden = new Set(Object.keys(overrides))
  const skipped: string[] = []
  const records = pdf.records
  if (!setup.conditions && !setup.fields)
    return { records, included, overridden: new Set(), skipped }

  const projectIds = new Set([
    ...(setup.conditions?.folders ?? []).map((folder) => folder.id),
    ...(setup.conditions?.conditions ?? []).map((type) => type.id),
    ...(setup.fields ?? []).map((field) => field.id),
  ])
  const folders = [...records.takeoffFolders]
  const types = [...records.measurementTypes]
  const fields = [...(records.fields ?? [])]

  const left = new Set<string>()
  for (const folder of parentsFirst(setup.conditions?.folders ?? [])) {
    if (folder.parentId && left.has(folder.parentId)) {
      left.add(folder.id)
      continue
    }
    const at = folders.findIndex((entry) => entry.id === folder.id)
    const taken = new Set(
      folders
        .filter((entry) => !projectIds.has(entry.id) && entry.parentId === folder.parentId)
        .map((entry) => lower(entry.name)),
    )
    const shown = shownCopy(folder, taken)
    if (at >= 0) folders[at] = shown
    else if (taken.has(lower(shown.name))) {
      left.add(folder.id)
      skipped.push(folder.name)
      continue
    } else folders.push(shown)
    included.add(folder.id)
  }

  for (const type of setup.conditions?.conditions ?? []) {
    if (type.folderId && left.has(type.folderId)) continue
    const resolved = structuredClone(withStyle(type, overrides[type.id]))
    const at = types.findIndex((entry) => entry.id === type.id)
    if (at >= 0) {
      if (types[at].kind !== type.kind) {
        skipped.push(type.name)
        continue
      }
      types[at] = resolved
    } else if (
      types.some(
        (entry) =>
          !projectIds.has(entry.id) &&
          entry.kind === type.kind &&
          lower(entry.name) === lower(type.name),
      )
    ) {
      skipped.push(type.name)
      continue
    } else types.push(resolved)
    included.add(type.id)
  }

  // F2: the project's fields (a linked copy marked where the name is taken).
  const renamedLevels = new Map<string, string>()
  const goneLevels = new Set<string>()
  for (const field of setup.fields ?? []) {
    const at = fields.findIndex((entry) => entry.id === field.id)
    const taken = new Set(
      fields.filter((entry) => !projectIds.has(entry.id)).map((entry) => lower(entry.name)),
    )
    const shown = isLevelsField(field)
      ? levelsFieldShown(field, at >= 0 ? fields[at] : undefined, project, {
          renamed: renamedLevels,
          gone: goneLevels,
        })
      : shownCopy(field, taken)
    if (at >= 0) fields[at] = shown
    else if (taken.has(lower(shown.name)) && !isLevelsField(field)) {
      skipped.push(field.name)
      continue
    } else fields.push(shown)
    included.add(field.id)
  }

  // A field left out here cannot be named here: the PDF's copy goes without the reference, which
  // stays on the project (`withHeldRefs`). A PDF names only what it has, or it is refused.
  const shownSets = new Set(fields.map((field) => field.id))
  for (const [at, folder] of folders.entries())
    if (folder.family && included.has(folder.id))
      folders[at] = { ...folder, family: dropZoneRefs(folder.family, shownSets) }
  for (const [at, type] of types.entries())
    if (included.has(type.id)) types[at] = dropZoneRefs(type, shownSets)

  const next = {
    ...records,
    takeoffFolders: folders,
    measurementTypes: types,
    fields,
    markups:
      renamedLevels.size || goneLevels.size
        ? withHeldLevelsFollowing(records, renamedLevels, goneLevels)
        : records.markups,
  }
  const changed =
    next.markups !== records.markups ||
    !same(next.takeoffFolders, records.takeoffFolders) ||
    !same(next.measurementTypes, records.measurementTypes) ||
    !same(next.fields, records.fields ?? [])
  for (const id of overridden) if (!included.has(id)) overridden.delete(id)
  return { records: changed ? next : records, included, overridden, skipped }
}

/**
 * The project's Levels field as a PDF shows it (PLV18): the project's choices, and the PDF's own views
 * of pages the project speaks for nowhere and levels it knows, and levels typed there not yet read
 * back. What the PDF holds by hand follows the project (PLV8, PLV18): a level renamed since this copy
 * goes in `changes.renamed`, and one rejected or deleted in `changes.gone`.
 */
function levelsFieldShown(
  field: PdfField,
  own: PdfField | undefined,
  project: ProjectDocument | null | undefined,
  changes: { renamed: Map<string, string>; gone: Set<string> },
): PdfField {
  const copy = structuredClone(field)
  if (!own) return copy
  const known = new Set((copy.choices ?? []).map((choice) => lower(choice.name)))
  for (const choice of own.choices ?? []) {
    const now = copy.choices?.find((each) => each.id === choice.id)
    if (now) {
      if (lower(now.name) !== lower(choice.name)) changes.renamed.set(lower(choice.name), now.name)
      continue
    }
    if (known.has(lower(choice.name))) continue
    // A proposal the project's copy lacks may only be waiting to be read back, so it needs a Reject.
    if (choice.level?.levelId || levelOfName(project?.rejectedLevels ?? [], choice.name))
      changes.gone.add(lower(choice.name))
    else if (!choice.level) copy.choices = [...(copy.choices ?? []), structuredClone(choice)]
  }
  const pages = new Set(copy.byView?.views.map((view) => view.pageId))
  const views = (own.byView?.views ?? []).filter(
    (view) =>
      !pages.has(view.pageId) &&
      (view.names ?? [view.name]).every((name) => known.has(lower(name))),
  )
  if (views.length)
    copy.byView = {
      tag: copy.byView?.tag ?? 'level',
      views: [...(copy.byView?.views ?? []), ...structuredClone(views)],
    }
  return copy
}

/**
 * `records.markups` with what they hold of the Levels field by hand under the levels' new names and
 * without the levels that left (PLV8, PLV18), so a value never names a choice the field lost, which
 * would refuse the whole setup. A hand list left with nothing goes, and the markup follows its sheet
 * again. Markups that hold none of them stay the same objects.
 */
function withHeldLevelsFollowing(
  records: PdfDocumentRecords,
  renamed: ReadonlyMap<string, string>,
  gone: ReadonlySet<string>,
): PdfDocumentRecords['markups'] {
  const kept = (names: readonly string[]) =>
    names.filter((name) => !gone.has(lower(name))).map((name) => renamed.get(lower(name)) ?? name)
  const candidate = { records: structuredClone(records) } as PdfDocument
  mapHeldValues(candidate, LEVELS_FIELD_ID, (value) => {
    if (isFieldNames(value)) {
      const names = kept(value)
      return names.length ? names : undefined
    }
    return typeof value === 'string' ? kept([value])[0] : value
  })
  const before = new Map(records.markups.map((markup) => [markup.id, markup]))
  return candidate.records.markups.map((markup) => {
    const held = before.get(markup.id)
    return held && same(held, markup) ? held : markup
  })
}

/**
 * `document` with its project's setup in (PLV23), for a read of a PDF no window holds: its stored copy
 * may be older than the project. The same document when nothing differs.
 */
export function withProjectSetup<T extends PdfDocument>(
  document: T,
  project: ProjectDocument | null | undefined,
): T {
  const { records } = resolveTakeoffSetup(document, project)
  return records === document.records ? document : { ...document, records }
}

/**
 * `resolved`'s lists in `candidate`, as its own: they hold objects of the open document `from`,
 * which are frozen, and `settleTakeoffSetup` writes on what it is given. Markups the setup left as
 * they were stay the candidate's own copy, so that only a real change copies them again.
 */
export function adoptResolvedSetup(
  candidate: PdfDocument,
  resolved: ResolvedTakeoffSetup['records'],
  from: Pick<PdfDocument, 'records'>,
): void {
  candidate.records = {
    ...candidate.records,
    takeoffFolders: structuredClone(resolved.takeoffFolders),
    measurementTypes: structuredClone(resolved.measurementTypes),
    // takeoff-fields.md F2, F14: the project's field list.
    fields: structuredClone(resolved.fields),
    // PLV18: hand values of a level renamed in the project.
    markups:
      resolved.markups === from.records.markups
        ? candidate.records.markups
        : structuredClone(resolved.markups),
  }
}

/**
 * The follow-up of putting a project's setup into a PDF without a command (`PdfSession.
 * applyExternal`): conditions take their families' values, and the measurements of every condition
 * whose values changed write the chain's subject and style again, as the type commands do.
 */
export function settleTakeoffSetup(base: PdfDocument, candidate: PdfDocument): void {
  const before = new Map(base.records.measurementTypes.map((type) => [type.id, type]))
  reconcileConditionFamilies(base, candidate)
  const changed = new Set(
    candidate.records.measurementTypes
      .filter((type) => !same(type, before.get(type.id)))
      .map((type) => type.id),
  )
  if (!changed.size) return
  for (const markup of candidate.records.markups)
    if (isMeasurementMarkup(markup) && changed.has(markup.typeId))
      materializeMeasurement(candidate, markup)
}

/** Where each condition, folder and field of the PDF comes from (the Conditions panel's badge). */
export function takeoffOrigin(
  resolved: Pick<ResolvedTakeoffSetup, 'included'> | null | undefined,
  id: string,
): 'project' | 'pdf' {
  return resolved?.included.has(id) ? 'project' : 'pdf'
}

/** What a condition or a folder's family names of the setup's sets and fields. */
interface SetupRefs {
  /** takeoff-fields.md F4, F5: defaults by field id. */
  fieldDefaults?: Record<string, unknown>
  /** F9: field ids whose zones and views are ignored. */
  fieldZoneOptOut?: string[]
}

/**
 * The field ids a condition or a folder's family refers to (field defaults and opt-outs, F4, F9; a
 * family gives no Lines by, WE22). A built-in field
 * (Repeat, a measure) is in no list, so it is never one.
 */
function zoneSetRefs(item: SetupRefs): string[] {
  return [
    ...Object.keys(item.fieldDefaults ?? {}).filter((id) => !isBuiltInFieldId(id)),
    ...(item.fieldZoneOptOut ?? []).filter((id) => !isBuiltInFieldId(id)),
  ]
}
/** `item` without its references to the zone sets and fields not in `keep`. */
function dropZoneRefs<T extends SetupRefs>(item: T, keep: ReadonlySet<string>): T {
  if (zoneSetRefs(item).every((id) => keep.has(id))) return item
  const kept = (id: string) => keep.has(id) || isBuiltInFieldId(id)
  const next = structuredClone(item)
  if (next.fieldDefaults) {
    for (const id of Object.keys(next.fieldDefaults)) if (!kept(id)) delete next.fieldDefaults[id]
    if (!Object.keys(next.fieldDefaults).length) delete next.fieldDefaults
  }
  if (next.fieldZoneOptOut) {
    next.fieldZoneOptOut = next.fieldZoneOptOut.filter(kept)
    if (!next.fieldZoneOptOut.length) delete next.fieldZoneOptOut
  }
  return next
}

/** The ids of `now` in `saved`'s order, with `held` ids kept from `saved`. */
function keptIds(
  now: readonly string[] | undefined,
  saved: readonly string[] | undefined,
  held: (id: string) => boolean,
): string[] {
  const list = now ?? []
  return [
    ...(saved ?? []).filter((id) => held(id) || list.includes(id)),
    ...list.filter((id) => !saved?.includes(id)),
  ]
}

/**
 * `now`, read back from a PDF, with `saved`'s references to the sets `held` (the project's, left out
 * of that PDF) put back: the PDF's copy goes without them because it has no such set, and that is no
 * edit of the project's.
 */
function withHeldRefs<T extends SetupRefs>(
  now: T,
  saved: SetupRefs | undefined,
  held: (id: string) => boolean,
): T {
  if (!saved || !zoneSetRefs(saved).some(held)) return now
  const next = structuredClone(now)
  const fieldDefaults = Object.entries(saved.fieldDefaults ?? {}).filter(([id]) => held(id))
  if (fieldDefaults.length)
    next.fieldDefaults = { ...next.fieldDefaults, ...Object.fromEntries(fieldDefaults) }
  if (saved.fieldZoneOptOut?.some(held))
    next.fieldZoneOptOut = keptIds(next.fieldZoneOptOut, saved.fieldZoneOptOut, held)
  return next
}

/** `type`'s style fields. */
function styleOf(type: PdfMeasurementType): PdfConditionStyle {
  const style: Record<string, unknown> = {}
  for (const field of CONDITION_STYLE_FIELDS)
    if (type[field] !== undefined) style[field] = structuredClone(type[field])
  return style as PdfConditionStyle
}
function withoutStyle(type: PdfMeasurementType, base: PdfMeasurementType): PdfMeasurementType {
  const next = structuredClone(type) as unknown as Record<string, unknown>
  for (const field of CONDITION_STYLE_FIELDS) {
    if (base[field] === undefined) delete next[field]
    else next[field] = structuredClone(base[field])
  }
  return next as unknown as PdfMeasurementType
}

/**
 * The project's setup read back from an edited member PDF, or null when it is unchanged. Only the
 * project items `included` (shown in this PDF at its last resolve) are read: present, the PDF's
 * values (a style override of this PDF takes the style fields instead); absent, deleted. Items the
 * PDF did not show are kept as they are. A folder or field a project item names that is only the
 * PDF's is promoted to the project (a folder's name taken there: the item goes to its parent; a
 * field's name taken: the reference is dropped).
 */
export function splitTakeoffSetup(
  pdf: Pick<PdfDocument, 'documentId' | 'records' | 'markupStatuses'>,
  project: ProjectDocument,
  included: ReadonlySet<string>,
): StoredProjectTakeoff | null {
  const setup = projectTakeoffOf(project)
  const records = pdf.records
  // PLV3: a Levels field made in a member PDF, typed levels and views, is the project's.
  const ownLevels = (records.fields ?? []).find(isLevelsField)
  if (
    !setup.conditions &&
    !setup.fields &&
    !SHARED_SECTIONS.some((name) => setup[name]) &&
    !ownLevels
  )
    return null
  const docFolders = new Map(records.takeoffFolders.map((folder) => [folder.id, folder]))
  const docTypes = new Map(records.measurementTypes.map((type) => [type.id, type]))
  const docFields = new Map((records.fields ?? []).map((field) => [field.id, field]))
  const ownOverrides = { ...(setup.styleOverrides?.[pdf.documentId] ?? {}) }

  const pick = <T extends { id: string; name: string }>(
    list: readonly T[],
    doc: ReadonlyMap<string, T>,
  ) =>
    list.flatMap((item) => {
      if (!included.has(item.id)) return [item]
      const now = doc.get(item.id)
      return now ? [withProjectName(structuredClone(now), item)] : []
    })
  const projectSetIds = new Set((setup.fields ?? []).map((field) => field.id))
  const leftOut = (id: string) => projectSetIds.has(id) && !included.has(id)
  const savedFolders = new Map((setup.conditions?.folders ?? []).map((f) => [f.id, f]))
  let folders = pick(setup.conditions?.folders ?? [], docFolders).map((folder) =>
    folder.family
      ? {
          ...folder,
          family: withHeldRefs(folder.family, savedFolders.get(folder.id)?.family, leftOut),
        }
      : folder,
  )
  let types = (setup.conditions?.conditions ?? []).flatMap((type) => {
    if (!included.has(type.id)) return [type]
    const read = docTypes.get(type.id)
    if (!read || read.kind !== type.kind || !isProjectable(read)) return []
    const now = withHeldRefs(read, type, leftOut)
    if (!ownOverrides[type.id]) return [structuredClone(now)]
    ownOverrides[type.id] = styleOf(now)
    return [withoutStyle(now, type)]
  })
  let fields = pick(setup.fields ?? [], docFields)
  if (ownLevels && !fields.some(isLevelsField)) fields = [...fields, structuredClone(ownLevels)]

  // Promote the folders the project's folders and conditions now sit in.
  const folderIds = new Set(folders.map((folder) => folder.id))
  const folderNames = (parentId: string | null) =>
    new Set(folders.filter((folder) => folder.parentId === parentId).map((f) => lower(f.name)))
  const promoteFolder = (id: string | null | undefined): string | null => {
    if (!id) return null
    if (folderIds.has(id)) return id
    const folder = docFolders.get(id)
    if (!folder) return null
    const parentId = promoteFolder(folder.parentId)
    if (folderNames(parentId).has(lower(folder.name))) return parentId
    folders = [...folders, { ...structuredClone(folder), parentId }]
    folderIds.add(id)
    return id
  }
  folders = folders.map((folder) => {
    const parentId = promoteFolder(folder.parentId)
    return parentId === folder.parentId ? folder : { ...folder, parentId }
  })
  types = types.map((type) => {
    const folderId = promoteFolder(type.folderId)
    if ((folderId ?? undefined) === type.folderId) return type
    const next = { ...type }
    if (folderId) next.folderId = folderId
    else delete next.folderId
    return next
  })

  // Promote the fields they refer to; drop references that cannot be promoted.
  const setIds = new Set(fields.map((field) => field.id))
  const fieldNames = () => new Set(fields.map((field) => lower(field.name)))
  for (const id of [
    ...types.flatMap(zoneSetRefs),
    ...folders.flatMap((folder) => (folder.family ? zoneSetRefs(folder.family) : [])),
  ]) {
    if (setIds.has(id)) continue
    const field = docFields.get(id)
    if (field && !fieldNames().has(lower(field.name))) {
      fields = [...fields, structuredClone(field)]
      setIds.add(id)
    }
  }
  types = types.map((type) => dropZoneRefs(type, setIds))
  folders = folders.map((folder) =>
    folder.family ? { ...folder, family: dropZoneRefs(folder.family, setIds) } : folder,
  )

  // Overrides of deleted conditions go, in every PDF.
  const typeIds = new Set(types.map((type) => type.id))
  const styleOverrides: Record<string, Record<string, PdfConditionStyle>> = {}
  for (const [pdfId, byCondition] of Object.entries({
    ...setup.styleOverrides,
    ...(Object.keys(ownOverrides).length ? { [pdf.documentId]: ownOverrides } : {}),
  })) {
    const kept = Object.fromEntries(Object.entries(byCondition).filter(([id]) => typeIds.has(id)))
    if (Object.keys(kept).length) styleOverrides[pdfId] = kept
  }

  const next: StoredProjectTakeoff = {}
  if (folders.length || types.length) next.conditions = { folders, conditions: types }
  if (fields.length) next.fields = fields
  // A member PDF holds no totals (PO17), so what it writes back leaves them as they are.
  if (setup.totals?.length) next.totals = setup.totals
  Object.assign(
    next,
    sharedSectionsOf(
      pdf,
      setup,
      SHARED_SECTIONS.filter((name) => setup[name]),
    ),
  )
  if (Object.keys(styleOverrides).length) next.styleOverrides = styleOverrides
  return same(next, project.takeoff ?? {}) ? null : next
}

// ── Shared sections: Summary setup, Markups List columns, statuses ──────────────────────────

/**
 * The shared sections `names` as the project saves them, read from a PDF: its statuses, its
 * Markups List setup with the project's filter, its Summary setup and views with the project's
 * filters (filters name pages and layers, which are each PDF's).
 */
export function sharedSectionsOf(
  pdf: Pick<PdfDocument, 'records' | 'markupStatuses'>,
  setup: ProjectTakeoffSetup,
  names: readonly SharedSectionName[],
): Pick<ProjectTakeoffSetup, SharedSectionName> {
  const out: Pick<ProjectTakeoffSetup, SharedSectionName> = {}
  const records = pdf.records
  if (names.includes('statuses')) out.statuses = structuredClone(pdf.markupStatuses)
  if (names.includes('markupsList'))
    out.markupsList = {
      ...structuredClone(records.markupsList),
      filter: structuredClone(setup.markupsList?.filter ?? records.markupsList.filter),
    }
  if (names.includes('takeoffSummary')) {
    const projectViews = new Map((setup.takeoffSummary?.views ?? []).map((v) => [v.id, v]))
    out.takeoffSummary = {
      setup: {
        ...structuredClone(records.takeoffSummary),
        filter: structuredClone(
          setup.takeoffSummary?.setup.filter ?? records.takeoffSummary.filter,
        ),
      },
      views: records.takeoffViews.map((view) => ({
        ...structuredClone(view),
        setup: {
          ...structuredClone(view.setup),
          filter: structuredClone(
            projectViews.get(view.id)?.setup.filter ?? emptyTakeoffSummaryFilter(),
          ),
        },
      })),
    }
  }
  return out
}

/** What `sharedSectionsPatch` gives: the PDF's mirrored sections and the ids it unifies. */
export interface SharedSectionsPatch {
  /** PDF status ids that become the project's status of the same name. */
  statusIds: Map<string, string>
  /** PDF custom column ids that become the project's column of the same name. */
  columnIds: Map<string, string>
  markupStatuses?: PdfMarkupStatus[]
  markupsList?: PdfMarkupsListSetup
  takeoffSummary?: PdfTakeoffSummarySetup
  takeoffViews?: PdfTakeoffView[]
}

/**
 * The PDF's shared sections made the project's, or null when they already are: the project's
 * statuses (a PDF status of the same name becomes the project's; one only the PDF's that markups
 * use is kept after them), Markups List (custom columns likewise; the PDF's filter kept) and
 * Summary setup and views (the PDF's filters kept, by view id).
 */
export function sharedSectionsPatch(
  pdf: Pick<PdfDocument, 'records' | 'markupStatuses'>,
  project: ProjectDocument | null | undefined,
): SharedSectionsPatch | null {
  const setup = projectTakeoffOf(project)
  const records = pdf.records
  const patch: SharedSectionsPatch = { statusIds: new Map(), columnIds: new Map() }
  let changed = false
  if (setup.statuses) {
    const ids = new Set(setup.statuses.map((status) => status.id))
    for (const own of pdf.markupStatuses) {
      if (ids.has(own.id)) continue
      const hit = setup.statuses.find((status) => lower(status.name) === lower(own.name))
      if (hit) patch.statusIds.set(own.id, hit.id)
    }
    const used = new Set(records.markups.map((markup) => markup.statusId))
    const next = [
      ...structuredClone(setup.statuses),
      ...pdf.markupStatuses.filter(
        (status) => !ids.has(status.id) && !patch.statusIds.has(status.id) && used.has(status.id),
      ),
    ]
    if (!same(next, pdf.markupStatuses)) patch.markupStatuses = next
  }
  if (setup.markupsList) {
    const columns = setup.markupsList.customColumns
    const ids = new Set(columns.map((column) => column.id))
    for (const own of records.markupsList.customColumns) {
      if (ids.has(own.id)) continue
      const hit = columns.find((column) => lower(column.name) === lower(own.name))
      if (hit) patch.columnIds.set(own.id, hit.id)
    }
    const used = new Set(
      records.markups.flatMap((markup) => Object.keys(markup.customValues ?? {})),
    )
    const next: PdfMarkupsListSetup = {
      ...structuredClone(setup.markupsList),
      filter: structuredClone(records.markupsList.filter),
      customColumns: [
        ...structuredClone(columns),
        ...records.markupsList.customColumns.filter(
          (column) => !ids.has(column.id) && !patch.columnIds.has(column.id) && used.has(column.id),
        ),
      ],
    }
    if (!same(next, records.markupsList)) patch.markupsList = next
  }
  if (setup.takeoffSummary) {
    const nextSetup = {
      ...structuredClone(setup.takeoffSummary.setup),
      filter: structuredClone(records.takeoffSummary.filter),
    }
    const ownViews = new Map(records.takeoffViews.map((view) => [view.id, view]))
    const nextViews = setup.takeoffSummary.views.map((view) => ({
      ...structuredClone(view),
      setup: {
        ...structuredClone(view.setup),
        filter: structuredClone(ownViews.get(view.id)?.setup.filter ?? emptyTakeoffSummaryFilter()),
      },
    }))
    if (!same(nextSetup, records.takeoffSummary)) patch.takeoffSummary = nextSetup
    if (!same(nextViews, records.takeoffViews)) patch.takeoffViews = nextViews
  }
  changed =
    patch.statusIds.size > 0 ||
    patch.columnIds.size > 0 ||
    !!patch.markupStatuses ||
    !!patch.markupsList ||
    !!patch.takeoffSummary ||
    !!patch.takeoffViews
  return changed ? patch : null
}

/** A column key with a custom column id moved (`custom:<id>`). */
const movedColumnKey = <K extends string>(key: K, ids: ReadonlyMap<string, string>): K =>
  key.startsWith('custom:') && ids.has(key.slice(7))
    ? (`custom:${ids.get(key.slice(7))}` as K)
    : key

/** Puts `patch` into a candidate PDF (in place): the sections, then the unified ids. */
export function applySharedSectionsPatch(candidate: PdfDocument, patch: SharedSectionsPatch): void {
  const records = candidate.records
  if (patch.markupStatuses) candidate.markupStatuses = patch.markupStatuses
  if (patch.markupsList) records.markupsList = patch.markupsList
  if (patch.takeoffSummary) records.takeoffSummary = patch.takeoffSummary
  if (patch.takeoffViews) records.takeoffViews = patch.takeoffViews
  if (patch.statusIds.size) {
    candidate.markupStatuses = candidate.markupStatuses.filter((s) => !patch.statusIds.has(s.id))
    records.markups = records.markups.map((markup) =>
      patch.statusIds.has(markup.statusId)
        ? { ...markup, statusId: patch.statusIds.get(markup.statusId)! }
        : markup,
    )
    const move = (setup: PdfTakeoffSummarySetup) => {
      setup.filter.statusIds = setup.filter.statusIds.map((id) => patch.statusIds.get(id) ?? id)
    }
    move(records.takeoffSummary)
    for (const view of records.takeoffViews) move(view.setup)
  }
  if (patch.columnIds.size) {
    const ids = patch.columnIds
    records.markupsList = {
      ...records.markupsList,
      customColumns: records.markupsList.customColumns.filter((column) => !ids.has(column.id)),
      columns: records.markupsList.columns.map((column) => ({
        ...column,
        id: movedColumnKey(column.id, ids),
      })),
    }
    records.markups = records.markups.map((markup) => {
      if (!markup.customValues || !Object.keys(markup.customValues).some((key) => ids.has(key)))
        return markup
      const customValues = Object.fromEntries(
        Object.entries(markup.customValues).map(([key, value]) => [ids.get(key) ?? key, value]),
      )
      return { ...markup, customValues }
    })
    const move = (setup: PdfTakeoffSummarySetup) => {
      setup.columns = setup.columns.map((column) => ({
        ...column,
        id: movedColumnKey(column.id, ids),
      }))
    }
    move(records.takeoffSummary)
    for (const view of records.takeoffViews) move(view.setup)
  }
}

/** The project with `takeoff` as its setup (none when empty), one new revision. */
export function withProjectTakeoff(
  project: ProjectDocument,
  takeoff: StoredProjectTakeoff | null,
): ProjectDocument {
  return reviseProjectDocument(project, (draft) => {
    if (takeoff && Object.keys(takeoff).length) draft.takeoff = takeoff
    else delete draft.takeoff
  })
}

/**
 * `project` with its takeoff rows following PDF `documentId`'s ids (`idMap`, Bring into project):
 * in the step that moves its setup, so a bid reads them under the new ids at once. `to`: the
 * project's id, when the PDF's takeoff became its sheets (Add to project).
 */
export function withTakeoffRowsRehomed(
  project: ProjectDocument,
  documentId: string,
  idMap: ReadonlyMap<string, string>,
  to: string = documentId,
): ProjectDocument {
  const rows = rehomeTakeoffRows(project.takeoffRows, documentId, idMap, to)
  if (rows === project.takeoffRows) return project
  return reviseProjectDocument(project, (draft) => {
    if (rows) draft.takeoffRows = rows
  })
}

/**
 * The project with this PDF's style override of condition `conditionId` on (the PDF's current
 * style of it, `type`) or off (the project's style back in the PDF at the next resolve).
 */
export function setStyleOverride(
  project: ProjectDocument,
  pdfId: string,
  type: PdfMeasurementType,
  on: boolean,
): ProjectDocument {
  const setup = projectTakeoffOf(project)
  const has = !!setup.styleOverrides?.[pdfId]?.[type.id]
  if (has === on) return project
  return reviseProjectDocument(project, (draft) => {
    const takeoff = draft.takeoff as ProjectTakeoffSetup
    const all = { ...takeoff.styleOverrides }
    const mine = { ...all[pdfId] }
    if (on) mine[type.id] = styleOf(type)
    else delete mine[type.id]
    if (Object.keys(mine).length) all[pdfId] = mine
    else delete all[pdfId]
    if (Object.keys(all).length) takeoff.styleOverrides = all
    else delete takeoff.styleOverrides
  })
}

// ── Bring into project ─────────────────────────────────────────────────────────────────────

/** A clash of Bring into project: a PDF-only item whose name the project already has. */
export interface BringClash {
  /** `condition:<pdf id>`, `field:<pdf id>` or `section:<name>`. */
  key: string
  kind: 'condition' | 'field' | 'section'
  name: string
  /**
   * Sections only: the project already has the section (Keep existing or Replace with this PDF's);
   * false: Replace shares this PDF's with the project.
   */
  shared?: boolean
  /** The choices the row offers, Keep existing first. */
  choices: TemplateClashChoice[]
}

/** The PDF's own (not the project's) conditions, folders and fields. */
function pdfOwn(pdf: Pick<PdfDocument, 'records'>, project: ProjectDocument) {
  const setup = projectTakeoffOf(project)
  const ids = new Set([
    ...(setup.conditions?.folders ?? []).map((folder) => folder.id),
    ...(setup.conditions?.conditions ?? []).map((type) => type.id),
    ...(setup.fields ?? []).map((field) => field.id),
  ])
  return {
    setup,
    folders: pdf.records.takeoffFolders.filter((folder) => !ids.has(folder.id)),
    types: pdf.records.measurementTypes.filter(
      (type) => isProjectable(type) && !ids.has(type.id),
    ) as PdfCondition[],
    fields: (pdf.records.fields ?? []).filter((field) => !ids.has(field.id)),
  }
}

/** Whether the PDF has conditions, folders or fields of its own (the offer's question). */
export const hasPdfOnlySetup = (pdf: Pick<PdfDocument, 'records'>, project: ProjectDocument) => {
  const own = pdfOwn(pdf, project)
  return own.folders.length + own.types.length + own.fields.length > 0
}

/**
 * The choices a field clash offers (F2, WB44): Keep existing or Rename; Replace (merge into the
 * project's, choices by name) too where the project's is the same kind and not a book's copy.
 */
const fieldClashChoices = (target: PdfField, own: PdfField): TemplateClashChoice[] =>
  target.templateLink || target.kind !== own.kind
    ? ['skip', 'rename']
    : ['skip', 'replace', 'rename']

/** The clashes Bring into project asks about (conditions by kind and name, fields by name). */
export function bringIntoProjectClashes(
  pdf: Pick<PdfDocument, 'records' | 'markupStatuses'>,
  project: ProjectDocument,
): BringClash[] {
  const own = pdfOwn(pdf, project)
  const clashes: BringClash[] = []
  for (const type of own.types)
    if (
      (own.setup.conditions?.conditions ?? []).some(
        (entry) => entry.kind === type.kind && lower(entry.name) === lower(type.name),
      )
    )
      clashes.push({
        key: `condition:${type.id}`,
        kind: 'condition',
        name: type.name,
        choices: ['skip', 'replace', 'rename'],
      })
  for (const field of own.fields) {
    const hit = (own.setup.fields ?? []).find((entry) => lower(entry.name) === lower(field.name))
    if (hit)
      clashes.push({
        key: `field:${field.id}`,
        kind: 'field',
        name: field.name,
        choices: fieldClashChoices(hit, field),
      })
  }
  // The shared sections: a row each, unless the project's is already this PDF's.
  const mine = sharedSectionsOf(pdf, own.setup, SHARED_SECTIONS)
  for (const name of SHARED_SECTIONS) {
    const shared = own.setup[name] !== undefined
    if (shared && same(mine[name], own.setup[name])) continue
    clashes.push({
      key: `section:${name}`,
      kind: 'section',
      name: SHARED_SECTION_LABELS[name],
      choices: ['skip', 'replace'],
      shared,
    })
  }
  return clashes
}

/**
 * The project's field `target` with the PDF's field `own` (the same kind) merged in by name (F2):
 * a choice of the same name is the project's (its id mapped, what it brings added where the
 * project's brings none of that field), others added. `idMap` takes the field's and the choices' ids.
 */
function mergeField(target: PdfField, own: PdfField, idMap: Map<string, string>): PdfField {
  const next = structuredClone(target)
  idMap.set(own.id, target.id)
  if (target.kind !== 'choice') return next
  const choices = next.choices ?? []
  for (const choice of own.choices ?? []) {
    const hit = choices.find((entry) => lower(entry.name) === lower(choice.name))
    if (hit) {
      idMap.set(choice.id, hit.id)
      if (choice.brings) hit.brings = { ...structuredClone(choice.brings), ...hit.brings }
      continue
    }
    const { templateId: _book, ...added } = structuredClone(choice)
    choices.push(added)
  }
  if (choices.length) next.choices = choices
  return next
}

/** What `bringIntoProject` gives: the project's new setup and what the PDF changes with it. */
export interface BringIntoProjectResult {
  takeoff: StoredProjectTakeoff
  /** PDF ids that become a project item's id (a merged folder, a replaced condition). */
  idMap: Map<string, string>
  /** PDF items brought under another name (Rename), by id. */
  renames: Map<string, string>
  /** How many conditions, folders and fields were brought. */
  brought: number
}

/**
 * Bring into project: the PDF's own folders, conditions and fields copied into the project's
 * setup. A folder of the same name and parent as a project folder is that family (its id mapped
 * to the project's, the project's values kept); a condition clash (same kind and name) is Keep
 * existing (the PDF's stays its own), Replace (the PDF's values on the project's condition, the
 * PDF's id mapped to the project's) or Rename; a field clash Keep existing, Replace
 * (merged, not into a book's copy) or Rename. Choices
 * absent: Keep existing. The PDF then applies `idMap` and `renames` (`applyBringToPdf`).
 */
export function bringIntoProject(
  pdf: Pick<PdfDocument, 'records' | 'markupStatuses'>,
  project: ProjectDocument,
  choices: ReadonlyMap<string, TemplateClashChoice> = new Map(),
): BringIntoProjectResult {
  const own = pdfOwn(pdf, project)
  const idMap = new Map<string, string>()
  const renames = new Map<string, string>()
  let brought = 0
  const folders = structuredClone(own.setup.conditions?.folders ?? [])
  let types = structuredClone(own.setup.conditions?.conditions ?? [])
  const fields = structuredClone(own.setup.fields ?? [])
  const choose = (key: string, offered: readonly TemplateClashChoice[]): TemplateClashChoice => {
    const chosen = choices.get(key) ?? 'skip'
    return offered.includes(chosen) ? chosen : 'skip'
  }

  // Folders, parents first: the same name at the same place merges.
  for (const folder of parentsFirst(own.folders)) {
    const parentId = folder.parentId ? (idMap.get(folder.parentId) ?? folder.parentId) : null
    const match = folders.find(
      (entry) => entry.parentId === parentId && lower(entry.name) === lower(folder.name),
    )
    if (match && !match.templateLink) {
      idMap.set(folder.id, match.id)
      continue
    }
    // A template's folder of that name is another family: this one comes in beside it (WB44).
    const siblings = folders.filter((entry) => entry.parentId === parentId)
    const name = match
      ? freeName(folder.name, new Set(siblings.map((entry) => lower(entry.name))))
      : folder.name
    if (match) renames.set(folder.id, name)
    folders.push({ ...structuredClone(folder), parentId, name })
    brought++
  }

  // Fields (F2): added, or (a name clash) kept the PDF's, merged into the project's, or renamed.
  for (const field of own.fields) {
    const at = fields.findIndex((entry) => lower(entry.name) === lower(field.name))
    if (at >= 0) {
      const choice = choose(`field:${field.id}`, fieldClashChoices(fields[at]!, field))
      if (choice === 'skip') continue
      if (choice === 'replace') {
        fields[at] = mergeField(fields[at]!, field, idMap)
        brought++
        continue
      }
      const name = freeName(field.name, new Set(fields.map((entry) => lower(entry.name))))
      renames.set(field.id, name)
      fields.push({ ...structuredClone(field), name, order: fields.length })
    } else fields.push(structuredClone(field))
    brought++
  }
  // TK28, U1, U2: Used by follows the folders that merged into the project's; what a choice brings
  // follows the fields that merged.
  const moved = (ids: string[] | undefined) =>
    ids && [...new Set(ids.map((id) => idMap.get(id) ?? id))]
  for (const field of fields) {
    if (field.usedBy) field.usedBy = moved(field.usedBy)
    for (const choice of field.choices ?? []) {
      if (choice.usedBy) choice.usedBy = moved(choice.usedBy)
      if (choice.brings)
        choice.brings = Object.fromEntries(
          Object.entries(choice.brings).map(([id, value]) => [idMap.get(id) ?? id, value]),
        )
    }
  }
  const zoneIds = new Set(fields.map((field) => field.id))

  // Conditions.
  for (const type of own.types) {
    const mapped = (value: PdfCondition): PdfCondition => {
      const next = dropZoneRefs(structuredClone(value), zoneIds)
      if (next.folderId) next.folderId = idMap.get(next.folderId) ?? next.folderId
      return next
    }
    const at = types.findIndex(
      (entry) => entry.kind === type.kind && lower(entry.name) === lower(type.name),
    )
    if (at < 0) {
      types.push(mapped(type))
      brought++
      continue
    }
    const choice = choose(`condition:${type.id}`, ['skip', 'replace', 'rename'])
    if (choice === 'skip') continue
    if (choice === 'replace') {
      const target = types[at]
      types = types.map((entry, index) =>
        index === at ? { ...mapped(type), id: target.id, name: target.name } : entry,
      )
      idMap.set(type.id, target.id)
    } else {
      const name = freeName(
        type.name,
        new Set(
          types.filter((entry) => entry.kind === type.kind).map((entry) => lower(entry.name)),
        ),
      )
      renames.set(type.id, name)
      types.push({ ...mapped(type), name })
    }
    brought++
  }
  // A condition that belongs to one the project already holds follows it there.
  types = types.map((type) => {
    const host = type.hostConditionId && idMap.get(type.hostConditionId)
    return host ? { ...type, hostConditionId: host } : type
  })

  const takeoff: StoredProjectTakeoff = { ...(project.takeoff ?? {}) }
  if (folders.length || types.length) takeoff.conditions = { folders, conditions: types }
  if (fields.length) takeoff.fields = fields
  // The shared sections chosen: this PDF's (with the project's filters where it had them).
  const sections = SHARED_SECTIONS.filter(
    (name) => choose(`section:${name}`, ['skip', 'replace']) === 'replace',
  )
  if (sections.length) {
    Object.assign(takeoff, sharedSectionsOf(pdf, own.setup, sections))
    brought += sections.length
  }
  return { takeoff, idMap, renames, brought }
}

/**
 * The PDF after Bring into project (in place on a command's candidate): every id of `idMap`
 * rewritten to the project's wherever the records name it (conditions, folders, markups' types,
 * summary and form links), the duplicate folders and conditions it leaves dropped, and the
 * renamed items renamed. Ids are unique random ids, so a rewrite of the records' JSON is exact.
 */
export function applyBringToPdf(
  candidate: Pick<PdfDocument, 'records'>,
  result: Pick<BringIntoProjectResult, 'idMap' | 'renames'>,
): void {
  if (result.idMap.size) {
    let json = JSON.stringify(candidate.records)
    for (const [from, to] of result.idMap) json = json.split(`"${from}"`).join(`"${to}"`)
    const records = JSON.parse(json) as PdfDocumentRecords
    const seen = new Set<string>()
    records.takeoffFolders = records.takeoffFolders.filter((folder) =>
      seen.has(folder.id) ? false : (seen.add(folder.id), true),
    )
    const seenTypes = new Set<string>()
    records.measurementTypes = records.measurementTypes.filter((type) =>
      seenTypes.has(type.id) ? false : (seenTypes.add(type.id), true),
    )
    const seenFields = new Set<string>()
    if (records.fields)
      records.fields = records.fields.filter((field) =>
        seenFields.has(field.id) ? false : (seenFields.add(field.id), true),
      )
    // A merged folder that was its own parent's twin: the parent is the project folder now.
    for (const folder of records.takeoffFolders)
      if (folder.parentId === folder.id) folder.parentId = null
    candidate.records = records
  }
  for (const [id, name] of result.renames) {
    const type = candidate.records.measurementTypes.find((entry) => entry.id === id)
    if (type) type.name = name
    const field = candidate.records.fields?.find((entry) => entry.id === id)
    if (field) field.name = name
    const folder = candidate.records.takeoffFolders.find((entry) => entry.id === id)
    if (folder) folder.name = name
  }
}
