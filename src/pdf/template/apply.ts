/**
 * Applying a template: a one-time copy of the ticked sections into a PDF (T3), written per section.
 *
 * - **A new PDF** (`mode: 'new'`, the default template when a PDF is created in the library):
 *   Conditions, Takeoff Summary, Layers, Statuses and Markups List replace the PDF's own (the
 *   default layer and status kept; a takeoff kind the template has no condition of gets its Default
 *   seeded); headers and footers and scales are added.
 * - **An existing PDF** (`mode: 'merge'`, Apply template…): nothing is deleted. An item the PDF
 *   already has (by id, then by name) is a **clash**: Keep existing (`skip`, the default), Replace
 *   its settings, or
 *   Rename (where a name clash allows it). A clash whose settings are the same as the PDF's is no
 *   clash (applying twice adds nothing and asks nothing). Replace of a condition restyles its
 *   objects; the clash says how many.
 *
 * A condition the PDF keeps as the placeholder of a missing one (`../import/missing-conditions.ts`)
 * and the template has by id is restored, without a clash: the template's settings and folder; the
 * Missing conditions folder goes when emptied.
 *
 * References the PDF cannot hold are dropped and counted: conditions, folders, layers, statuses,
 * custom columns and fields the PDF does not have after the apply, and pages. Zones are markups
 * since schema 16 and never come with a template; the Fields section brings the field list only,
 * matched by id or book link, never by name. A reference to a zone of a field the PDF has is kept
 * by name (the Summary groups zones by name), so zones drawn later count.
 *
 * Tool Chest sets go to the browser's chest (`applyTemplateToolSets`), matched by id; they are not
 * the PDF's and not part of its undo step.
 */
import type { PdfField, PdfFieldDefaults } from '../model/field'
import { canonicalJsonText } from '../model/canonical-json'
import type { HistoryMutation } from '../../shell/history/document-history'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { type MarkupCommandOptions, markupCommandId, markupCommandTime } from '../commands/markups'
import {
  isMeasurementMarkup,
  materializeMeasurement,
  measurementTypeFollowers,
} from '../commands/measurement-types'
import {
  clonePdfDocument,
  type PdfDocument,
  type PdfMarkupLayer,
  type PdfMarkupStatus,
} from '../model/document'
import type { PdfHeaderFooter } from '../model/header-footer'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID } from '../model/markup'
import {
  customColumnIdOf,
  type PdfMarkupsListColumn,
  type PdfMarkupsListSetup,
} from '../model/markups-list'
import {
  defaultMeasurementType,
  fallbackMeasurementTypeId,
  type PdfMeasurementType,
} from '../model/measurement-type'
import {
  isMissingConditionPlaceholder,
  MISSING_CONDITIONS_FOLDER_ID,
} from '../import/missing-conditions'
import { freeName } from '../model/names'
import { isSameSavedScale } from '../model/saved-scale'
import {
  isTakeoffKind,
  PDF_TAKEOFF_KINDS,
  type PdfTakeoffBreakdown,
  type PdfTakeoffSummaryColumn,
  type PdfTakeoffSummarySetup,
  type PdfTakeoffView,
} from '../model/takeoff'
import { conditionSetRecords } from '../model/takeoff-set'
import { nextTakeoffOrder, takeoffTreeRows } from '../model/takeoff-tree'
import {
  capabilityRefusal,
  type SheetQuery,
  type SheetStoreCapabilities,
  type SheetStoreCapability,
} from '../store/types'
import { nextToolSetName } from '../tool-chest/chest'
import type { PdfToolChest, PdfToolSet } from '../tool-chest/model'
import {
  fitTemplateHeaderFooter,
  type PdfTemplateDocument,
  type PdfTemplateSections,
  TEMPLATE_SECTION_LABELS,
  TEMPLATE_SECTIONS,
  type TemplateSectionName,
} from './model'

// ── Clashes and results ────────────────────────────────────────────────────────────────────

/** What happens to an item the PDF (or the Tool Chest) already has. */
export type TemplateClashChoice = 'skip' | 'replace' | 'rename'

export const TEMPLATE_CLASH_CHOICE_LABELS: Readonly<Record<TemplateClashChoice, string>> =
  Object.freeze({ skip: 'Keep existing', replace: 'Replace', rename: 'Rename' })

/** The same choice for every clash (the list's "for all"). */
export const TEMPLATE_CLASH_ALL_LABELS: Readonly<Record<TemplateClashChoice, string>> =
  Object.freeze({ skip: 'Keep all existing', replace: 'Replace all', rename: 'Rename all' })

/** One row of the Apply dialog's clash list. */
export interface TemplateClash {
  /** Unique in the list: `<section>:<what>:<template item id>`. */
  key: string
  section: TemplateSectionName
  /** What the row is ("Condition", "Layer", "Summary setup"…). */
  what: string
  /** The template item's name (or what a setup row stands for). */
  name: string
  /** `id`: the PDF has this item; `name`: another item of the name; `setup`: a setup differs. */
  by: 'id' | 'name' | 'setup'
  /** The choices the row offers; Skip first. */
  choices: readonly TemplateClashChoice[]
  /** Conditions: the objects Replace restyles. */
  objects?: number
}

export type TemplateClashChoices = ReadonlyMap<string, TemplateClashChoice>

/**
 * The clash of a merge whose template Summary setup differs from the PDF's: Skip (the default)
 * keeps the PDF's breakdown, columns, sort and filter.
 */
export const TEMPLATE_SUMMARY_SETUP_CLASH = 'takeoffSummary:setup'

/** What an apply did (the PDF's sections; Tool Chest sets in `TemplateToolSetsResult`). */
export interface TemplateApplyResult {
  added: number
  replaced: number
  renamed: number
  /** Clashes skipped and items the PDF already had with the same settings. */
  skipped: number
  /** Objects whose condition was replaced. */
  restyled: number
  /** References dropped (to things the PDF does not have). */
  dropped: number
}

const emptyResult = (): TemplateApplyResult => ({
  added: 0,
  replaced: 0,
  renamed: 0,
  skipped: 0,
  restyled: 0,
  dropped: 0,
})

/** The sections of `template` an apply takes: `names` (absent: all) the template holds. */
export function templateSectionsPresent(
  sections: PdfTemplateSections,
  names: readonly TemplateSectionName[] = TEMPLATE_SECTIONS,
): TemplateSectionName[] {
  return TEMPLATE_SECTIONS.filter((name) => names.includes(name) && sections[name] !== undefined)
}

/**
 * The store capability each section writes through: headers and footers are the file's own. A
 * section absent here is the setup's, which every store takes.
 */
const SECTION_CAPABILITY: Partial<Record<TemplateSectionName, SheetStoreCapability>> = {
  headerFooters: 'headerFooters',
}

/**
 * The sections `names` a store with `capabilities` takes, and the ones it leaves out with the
 * store's reason, so an Apply never fails as a whole on one section (absent: every section).
 */
export function templateSectionsFor(
  names: readonly TemplateSectionName[],
  capabilities: SheetStoreCapabilities | null | undefined,
): {
  taken: TemplateSectionName[]
  left: { section: TemplateSectionName; reason: string }[]
} {
  const taken: TemplateSectionName[] = []
  const left: { section: TemplateSectionName; reason: string }[] = []
  for (const section of names) {
    const capability = SECTION_CAPABILITY[section]
    const reason = capability
      ? capabilityRefusal(capabilities, capability, TEMPLATE_SECTION_LABELS[section])
      : null
    if (reason) left.push({ section, reason })
    else taken.push(section)
  }
  return { taken, left }
}

// ── Helpers ────────────────────────────────────────────────────────────────────────────────

const lower = (name: string) => name.trim().toLowerCase()

/** The same saved values, the fields `except` left out of both. */
function sameSettings(a: object, b: object, except: readonly string[] = ['id']): boolean {
  const strip = (value: object) =>
    Object.fromEntries(Object.entries(value).filter(([key]) => !except.includes(key)))
  return canonicalJsonText(strip(a)) === canonicalJsonText(strip(b))
}

/** One apply over a candidate document. */
interface ApplyRun {
  document: PdfDocument
  mode: 'new' | 'merge'
  choices: TemplateClashChoices
  clashes: TemplateClash[]
  result: TemplateApplyResult
  options: MarkupCommandOptions | undefined
  now: string
  /**
   * How many objects use condition `typeId` (the clash's restyle count): the store's usage, on
   * every page, for the clash list; the edited document's own in the apply.
   */
  objectsOf: (typeId: string) => number
  /** Template id → the PDF's id, per kind of item. */
  maps: {
    conditions: Map<string, string>
    folders: Map<string, string>
    layers: Map<string, string>
    statuses: Map<string, string>
    columns: Map<string, string>
    /** Takeoff fields. */
    fields: Map<string, string>
  }
}

/** Records the clash and answers the choice made for it (Skip unless chosen and offered). */
function choose(run: ApplyRun, clash: TemplateClash): TemplateClashChoice {
  run.clashes.push(clash)
  const chosen = run.choices.get(clash.key) ?? 'skip'
  return clash.choices.includes(chosen) ? chosen : 'skip'
}

/** The id an item added from the template takes: its own when free, else a new one. */
function freeId(run: ApplyRun, id: string, taken: (id: string) => boolean): string {
  return taken(id) ? markupCommandId(run.options) : id
}

/** A reference resolver: the mapped id, the same id when the PDF has it, else null (dropped). */
function resolver(map: ReadonlyMap<string, string>, has: (id: string) => boolean) {
  return (id: string): string | null => map.get(id) ?? (has(id) ? id : null)
}

/** `list` with each id resolved; unresolved ones dropped and counted; duplicates removed. */
function resolveIds(
  run: ApplyRun,
  list: readonly string[],
  resolve: (id: string) => string | null,
) {
  const out: string[] = []
  for (const id of list) {
    const to = resolve(id)
    if (to === null) run.result.dropped++
    else if (!out.includes(to)) out.push(to)
  }
  return out
}

/** The references of the run's document, after the sections before have been applied. */
function references(run: ApplyRun) {
  const records = run.document.records
  const fields = new Set((records.fields ?? []).map((field) => field.id))
  const pages = new Set(run.document.pages.map((page) => page.id))
  return {
    condition: resolver(run.maps.conditions, (id) =>
      records.measurementTypes.some((type) => type.id === id),
    ),
    type: resolver(run.maps.conditions, (id) =>
      records.measurementTypes.some((type) => type.id === id),
    ),
    folder: resolver(run.maps.folders, (id) =>
      records.takeoffFolders.some((folder) => folder.id === id),
    ),
    layer: resolver(run.maps.layers, (id) => run.document.layers.some((layer) => layer.id === id)),
    status: resolver(run.maps.statuses, (id) =>
      run.document.markupStatuses.some((status) => status.id === id),
    ),
    column: resolver(run.maps.columns, (id) =>
      records.markupsList.customColumns.some((column) => column.id === id),
    ),
    page: (id: string) => (pages.has(id) ? id : null),
    field: resolver(run.maps.fields, (id) => fields.has(id)),
  }
}

/** A column key with its custom column resolved, a field's column kept if the PDF has the field. */
function resolveColumnKey<K extends string>(key: K, refs: ReturnType<typeof references>): K | null {
  const custom = customColumnIdOf(key)
  if (custom !== null) {
    const to = refs.column(custom)
    return to === null ? null : (`custom:${to}` as K)
  }
  if (key.startsWith('zone:')) {
    const to = refs.field(key.slice('zone:'.length))
    return to === null ? null : (`zone:${to}` as K)
  }
  return key
}

/** Columns with keys resolved (dropped ones counted); at least `fallback` when none is left. */
function resolveColumns<C extends { id: string }>(
  run: ApplyRun,
  columns: readonly C[],
  refs: ReturnType<typeof references>,
  fallback: C,
): C[] {
  const out: C[] = []
  for (const column of columns) {
    const id = resolveColumnKey(column.id, refs)
    if (id === null) run.result.dropped++
    else if (!out.some((kept) => kept.id === id)) out.push({ ...column, id })
  }
  return out.length ? out : [fallback]
}

/** Zone references (field and name) resolved; those of a field the PDF lacks dropped. */
function resolveZoneRefs<Z extends { fieldId: string }>(
  run: ApplyRun,
  zones: readonly Z[],
  refs: ReturnType<typeof references>,
): Z[] {
  const out: Z[] = []
  for (const zone of zones) {
    const fieldId = refs.field(zone.fieldId)
    if (fieldId === null) run.result.dropped++
    else out.push({ ...zone, fieldId })
  }
  return out
}

// ── Fields ─────────────────────────────────────────────────────────────────────────────────

/**
 * Takeoff fields: definitions only. A field the PDF has by id, or a linked copy of the same book
 * field (`templateLink`), is the template's; never one of the same name (WB27). When its settings
 * differ it is a clash: Keep existing or Replace (the template's kind, choices, default, switches
 * and Used by on the PDF's field; its values stay and the command funnel drops those the new kind
 * cannot hold). A new PDF takes Replace. Other fields are added at the end of the order, a taken
 * name made free with " (2)". Used by keeps only this PDF's families; what a choice brings is
 * remapped to the PDF's field ids.
 */
function applyFields(run: ApplyRun, fields: readonly PdfField[]): void {
  const own = (run.document.records.fields ??= [])
  const usedByHere = (usedBy: readonly string[] | undefined): string[] =>
    (usedBy ?? []).flatMap((id) => {
      const folderId = run.maps.folders.get(id) ?? id
      const known = run.document.records.takeoffFolders.some((folder) => folder.id === folderId)
      return known ? [folderId] : []
    })
  const here = (field: PdfField): PdfField => {
    const { usedBy: _usedBy, ...copy } = structuredClone(field)
    const usedBy = usedByHere(field.usedBy)
    if (copy.choices)
      copy.choices = copy.choices.map((choice) => {
        const { usedBy: _choiceUsedBy, ...rest } = choice
        const narrowed = usedByHere(choice.usedBy)
        return narrowed.length ? { ...rest, usedBy: narrowed } : rest
      })
    return usedBy.length ? { ...copy, usedBy } : copy
  }
  const nextOrder = () => own.reduce((most, field) => Math.max(most, field.order + 1), 0)
  const touched: PdfField[] = []
  for (const field of fields) {
    const link = field.templateLink
    const hit =
      own.find((item) => item.id === field.id) ??
      (link &&
        own.find(
          (item) =>
            item.templateLink?.bookId === link.bookId &&
            item.templateLink.templateId === link.templateId,
        ))
    if (!hit) {
      const id = freeId(run, field.id, (taken) => own.some((item) => item.id === taken))
      const names = new Set(own.map((item) => lower(item.name)))
      const name = names.has(lower(field.name)) ? freeName(field.name, names) : field.name.trim()
      const added = { ...here(field), id, name, order: nextOrder() }
      own.push(added)
      touched.push(added)
      run.maps.fields.set(field.id, id)
      run.result.added++
      continue
    }
    run.maps.fields.set(field.id, hit.id)
    if (sameSettings(hit, here(field), ['id', 'order', 'templateLink'])) {
      run.result.skipped++
      continue
    }
    const choice =
      run.mode === 'new'
        ? 'replace'
        : choose(run, {
            key: `fields:Field:${field.id}`,
            section: 'fields',
            what: 'Field',
            name: field.name,
            by: 'id',
            choices: ['skip', 'replace'],
          })
    if (choice === 'skip') {
      run.result.skipped++
      continue
    }
    const nameTaken = own.some((item) => item !== hit && lower(item.name) === lower(field.name))
    const { id, order, templateLink, name } = hit
    for (const key of Object.keys(hit)) delete (hit as unknown as Record<string, unknown>)[key]
    Object.assign(hit, here(field), {
      id,
      order,
      name: nameTaken ? name : field.name.trim(),
      ...(templateLink ? { templateLink } : {}),
    })
    if (!templateLink) delete hit.templateLink
    touched.push(hit)
    run.result.replaced++
  }
  // F7: what a choice brings names fields by id; the template's ids take the PDF's.
  const to = (fieldId: string) => run.maps.fields.get(fieldId) ?? fieldId
  for (const field of touched)
    for (const choice of field.choices ?? [])
      if (choice.brings)
        choice.brings = Object.fromEntries(
          Object.entries(choice.brings).map(([fieldId, value]) => [to(fieldId), value]),
        )
}

/**
 * Field references of the conditions and families (their defaults and opt-outs name fields by id,
 * F4, F9): a field id the PDF does not have, but that the template's field of that id was matched
 * or added under, takes the PDF's id. Others the PDF lacks are dropped by the command funnel
 * (`keepFieldReferences`).
 */
function resolveConditionFields(run: ApplyRun): void {
  const own = new Set((run.document.records.fields ?? []).map((field) => field.id))
  const to = (fieldId: string) =>
    own.has(fieldId) ? fieldId : (run.maps.fields.get(fieldId) ?? fieldId)
  const remap = (holder: {
    fieldDefaults?: PdfFieldDefaults
    fieldZoneOptOut?: string[]
    barFields?: string[]
  }) => {
    if (holder.fieldDefaults)
      holder.fieldDefaults = Object.fromEntries(
        Object.entries(holder.fieldDefaults).map(([fieldId, value]) => [to(fieldId), value]),
      )
    if (holder.fieldZoneOptOut)
      holder.fieldZoneOptOut = [...new Set(holder.fieldZoneOptOut.map(to))]
    if (holder.barFields) holder.barFields = [...new Set(holder.barFields.map(to))]
  }
  for (const type of run.document.records.measurementTypes) remap(type)
  for (const folder of run.document.records.takeoffFolders) if (folder.family) remap(folder.family)
}

// ── Layers and statuses ────────────────────────────────────────────────────────────────────

/** Layers or statuses: replaced (new PDF, the default kept) or merged by id, then by name. */
function applyNamedList<T extends { id: string; name: string }>(
  run: ApplyRun,
  section: 'layers' | 'statuses',
  what: string,
  current: T[],
  items: readonly T[],
  defaultId: string,
  map: Map<string, string>,
): T[] {
  if (run.mode === 'new') {
    const next = structuredClone([...items])
    const own = current.find((item) => item.id === defaultId)
    if (own && !next.some((item) => item.id === defaultId)) next.unshift(own)
    for (const item of next) map.set(item.id, item.id)
    run.result.added += items.length
    return next
  }
  const next = [...current]
  for (const item of items) {
    const byId = next.find((own) => own.id === item.id)
    const hit = byId ?? next.find((own) => lower(own.name) === lower(item.name))
    if (!hit) {
      const id = freeId(run, item.id, (taken) => next.some((own) => own.id === taken))
      next.push({ ...structuredClone(item), id })
      map.set(item.id, id)
      run.result.added++
      continue
    }
    map.set(item.id, hit.id)
    if (sameSettings(hit, item)) {
      run.result.skipped++
      continue
    }
    const choice = choose(run, {
      key: `${section}:${what}:${item.id}`,
      section,
      what,
      name: item.name,
      by: byId ? 'id' : 'name',
      choices: ['skip', 'replace'],
    })
    if (choice !== 'replace') {
      run.result.skipped++
      continue
    }
    const nameTaken = next.some((own) => own !== hit && lower(own.name) === lower(item.name))
    const replaced = {
      ...structuredClone(item),
      id: hit.id,
      name: nameTaken ? hit.name : item.name,
    }
    next[next.indexOf(hit)] = replaced
    run.result.replaced++
  }
  return next
}

/** Markups on a layer or with a status the PDF no longer has: the default one (new PDF only). */
function keepMarkupReferences(run: ApplyRun): void {
  const layers = new Set(run.document.layers.map((layer) => layer.id))
  const statuses = new Set(run.document.markupStatuses.map((status) => status.id))
  for (const markup of run.document.records.markups) {
    if (!layers.has(markup.layerId)) markup.layerId = DEFAULT_MARKUP_LAYER_ID
    if (!statuses.has(markup.statusId)) markup.statusId = DEFAULT_MARKUP_STATUS_ID
  }
}

// ── Conditions ─────────────────────────────────────────────────────────────────────────────

/** The fields of a condition that are its place, not its settings. */
const CONDITION_PLACE = ['id', 'folderId', 'order']

function applyConditions(
  run: ApplyRun,
  section: NonNullable<PdfTemplateSections['conditions']>,
): void {
  const records = run.document.records
  if (run.mode === 'new') {
    // The whole list, Defaults as the template has them (T4); a takeoff kind without a condition
    // gets its Default (at least one type per kind).
    const conditions = structuredClone(section.conditions)
    const kinds = new Set(conditions.map((type) => type.kind))
    const seeded = PDF_TAKEOFF_KINDS.filter((kind) => !kinds.has(kind)).map((kind) => {
      const type = defaultMeasurementType(kind)
      // Placed by the command funnel after the template's conditions (`reconcile.ts`).
      delete type.order
      return type
    })
    records.measurementTypes = [
      ...records.measurementTypes.filter((type) => !isTakeoffKind(type.kind)),
      ...conditions,
      ...seeded,
    ]
    records.takeoffFolders = structuredClone(section.folders)
    for (const type of conditions) run.maps.conditions.set(type.id, type.id)
    for (const folder of section.folders) run.maps.folders.set(folder.id, folder.id)
    run.result.added += conditions.length
    // A measurement whose type is gone takes its kind's fallback (none in a new PDF, kept safe).
    const ids = new Set(records.measurementTypes.map((type) => type.id))
    for (const markup of records.markups)
      if (isMeasurementMarkup(markup) && !ids.has(markup.typeId)) {
        markup.typeId = fallbackMeasurementTypeId(records.measurementTypes, markup.kind)
        materializeMeasurement(run.document, markup)
      }
    return
  }
  const folders = records.takeoffFolders
  const types = records.measurementTypes
  for (const row of takeoffTreeRows(conditionSetRecords(section))) {
    if (row.kind === 'folder') {
      // A folder with the same id at the same place, else of the same name there; else added.
      const parentId = row.folder.parentId
        ? (run.maps.folders.get(row.folder.parentId) ?? null)
        : null
      const hit =
        folders.find((folder) => folder.id === row.id && folder.parentId === parentId) ??
        folders.find(
          (folder) => folder.parentId === parentId && lower(folder.name) === lower(row.name),
        )
      if (hit) {
        run.maps.folders.set(row.id, hit.id)
        // A plain folder of the PDF becomes the template's family; a family keeps its own.
        if (row.folder.family && !hit.family) hit.family = structuredClone(row.folder.family)
        continue
      }
      const id = freeId(run, row.id, (taken) => folders.some((folder) => folder.id === taken))
      folders.push({
        id,
        name: row.name.trim(),
        parentId,
        order: nextTakeoffOrder(records, parentId),
        ...(row.folder.family ? { family: structuredClone(row.folder.family) } : {}),
      })
      run.maps.folders.set(row.id, id)
      continue
    }
    const type = row.type
    const folderId = type.folderId ? run.maps.folders.get(type.folderId) : undefined
    const byId = types.find((own) => own.id === type.id && own.kind === type.kind)
    const hit =
      byId ?? types.find((own) => own.kind === type.kind && lower(own.name) === lower(type.name))
    const add = (name: string) => {
      const id = freeId(run, type.id, (taken) => types.some((own) => own.id === taken))
      const copy = structuredClone(type)
      copy.id = id
      copy.name = name
      if (folderId) copy.folderId = folderId
      else delete copy.folderId
      copy.order = nextTakeoffOrder(records, folderId ?? null)
      types.push(copy)
      run.maps.conditions.set(type.id, id)
    }
    if (!hit) {
      add(type.name.trim())
      run.result.added++
      continue
    }
    run.maps.conditions.set(type.id, hit.id)
    if (byId && isMissingConditionPlaceholder(hit)) {
      restoreMissingCondition(run, hit, type, folderId)
      continue
    }
    if (sameSettings(hit, type, CONDITION_PLACE)) {
      run.result.skipped++
      continue
    }
    const objects = run.objectsOf(hit.id)
    const choice = choose(run, {
      key: `conditions:Condition:${type.id}`,
      section: 'conditions',
      what: 'Condition',
      name: type.name,
      by: byId ? 'id' : 'name',
      choices: byId ? ['skip', 'replace'] : ['skip', 'replace', 'rename'],
      objects,
    })
    if (choice === 'skip') {
      run.result.skipped++
    } else if (choice === 'rename') {
      const taken = new Set(
        types.filter((own) => own.kind === type.kind).map((own) => lower(own.name)),
      )
      add(freeName(type.name, taken))
      run.result.renamed++
    } else {
      // Replace: the template's settings on the PDF's condition (its id and place kept); its
      // objects take the new chain (their own values stay).
      const nameTaken = types.some(
        (own) => own !== hit && own.kind === type.kind && lower(own.name) === lower(type.name),
      )
      const next = structuredClone(type)
      next.id = hit.id
      next.name = nameTaken ? hit.name : type.name.trim()
      if (hit.folderId) next.folderId = hit.folderId
      else delete next.folderId
      if (hit.order !== undefined) next.order = hit.order
      else delete next.order
      types[types.indexOf(hit)] = next
      for (const markup of measurementTypeFollowers(run.document, hit.id))
        if (materializeMeasurement(run.document, markup)) markup.modifiedAt = run.now
      run.result.replaced++
      run.result.restyled += objects
    }
  }
}

/**
 * A placeholder of a missing condition (`missing-conditions.ts`) that the template has by id:
 * restored without a clash, with the template's settings and folder (its name when no other
 * condition of the kind has it), its objects taking the new chain. Counted as added.
 */
function restoreMissingCondition(
  run: ApplyRun,
  hit: PdfMeasurementType,
  type: PdfMeasurementType,
  folderId: string | undefined,
): void {
  const records = run.document.records
  const types = records.measurementTypes
  const nameTaken = types.some(
    (own) => own !== hit && own.kind === type.kind && lower(own.name) === lower(type.name),
  )
  const next = structuredClone(type)
  next.id = hit.id
  next.name = nameTaken ? hit.name : type.name.trim()
  delete next.order
  if (folderId) next.folderId = folderId
  else delete next.folderId
  next.order = nextTakeoffOrder(records, folderId ?? null)
  types[types.indexOf(hit)] = next
  for (const markup of measurementTypeFollowers(run.document, hit.id))
    if (materializeMeasurement(run.document, markup)) markup.modifiedAt = run.now
  run.result.added++
}

/** The Missing conditions folder goes once nothing is left in it. */
function dropEmptyMissingConditionsFolder(run: ApplyRun): void {
  const records = run.document.records
  const id = MISSING_CONDITIONS_FOLDER_ID
  if (
    records.takeoffFolders.some((folder) => folder.id === id) &&
    !records.measurementTypes.some((type) => type.folderId === id) &&
    !records.takeoffFolders.some((folder) => folder.parentId === id)
  )
    records.takeoffFolders = records.takeoffFolders.filter((folder) => folder.id !== id)
}

// ── Markups List ───────────────────────────────────────────────────────────────────────────

/** The layout of a list setup (columns, filter, sort, grouping) with references resolved. */
function resolveListLayout(
  run: ApplyRun,
  setup: PdfMarkupsListSetup,
): Omit<PdfMarkupsListSetup, 'customColumns'> {
  const refs = references(run)
  const filter = structuredClone(setup.filter)
  filter.typeIds = resolveIds(run, filter.typeIds, refs.type)
  filter.pageIds = resolveIds(run, filter.pageIds, refs.page)
  filter.layerIds = resolveIds(run, filter.layerIds, refs.layer)
  filter.statusIds = resolveIds(run, filter.statusIds, refs.status)
  if (filter.zones) {
    const zones = resolveZoneRefs(run, filter.zones, refs)
    if (zones.length) filter.zones = zones
    else delete filter.zones
  }
  const columns = resolveColumns<PdfMarkupsListColumn>(run, setup.columns, refs, {
    id: 'subject',
    widthPx: null,
  })
  let sort = setup.sort && structuredClone(setup.sort)
  if (sort) {
    const id = resolveColumnKey(sort.columnId, refs)
    if (id === null) {
      run.result.dropped++
      sort = null
    } else sort.columnId = id
  }
  // Grouping by a custom column follows the column; by one the PDF lacks: by subject.
  let groupBy = setup.groupBy
  const groupColumn = customColumnIdOf(groupBy)
  if (groupColumn !== null) {
    const to = refs.column(groupColumn)
    if (to === null) {
      run.result.dropped++
      groupBy = 'subject'
    } else groupBy = `custom:${to}`
  }
  return { columns, filter, sort, groupBy }
}

function applyMarkupsList(run: ApplyRun, setup: PdfMarkupsListSetup): void {
  const list = run.document.records.markupsList
  const columns = list.customColumns
  // Custom columns: added; a name the PDF has (names are unique): Skip or Rename.
  for (const column of setup.customColumns) {
    const hit = columns.find((own) => lower(own.name) === lower(column.name))
    const add = (name: string) => {
      const id = freeId(run, column.id, (taken) => columns.some((own) => own.id === taken))
      columns.push({ ...structuredClone(column), id, name })
      run.maps.columns.set(column.id, id)
    }
    if (!hit) {
      add(column.name.trim())
      run.result.added++
      continue
    }
    run.maps.columns.set(column.id, hit.id)
    if (sameSettings(hit, column)) {
      run.result.skipped++
      continue
    }
    const choice = choose(run, {
      key: `markupsList:Custom column:${column.id}`,
      section: 'markupsList',
      what: 'Custom column',
      name: column.name,
      by: hit.id === column.id ? 'id' : 'name',
      choices: ['skip', 'rename'],
    })
    if (choice === 'rename') {
      add(freeName(column.name, new Set(columns.map((own) => lower(own.name)))))
      run.result.renamed++
    } else run.result.skipped++
  }
  // The layout: replaced in a new PDF; in an existing one only with Replace.
  const layout = resolveListLayout(run, setup)
  const current: Omit<PdfMarkupsListSetup, 'customColumns'> = {
    columns: list.columns,
    filter: list.filter,
    sort: list.sort,
    groupBy: list.groupBy,
  }
  if (run.mode === 'merge') {
    if (sameSettings(current, layout, [])) return
    const choice = choose(run, {
      key: 'markupsList:setup',
      section: 'markupsList',
      what: 'Markups List',
      name: 'Columns, sort, grouping and filters',
      by: 'setup',
      choices: ['skip', 'replace'],
    })
    if (choice !== 'replace') {
      run.result.skipped++
      return
    }
    run.result.replaced++
  }
  Object.assign(list, layout)
}

// ── Takeoff Summary ────────────────────────────────────────────────────────────────────────

/** A Summary setup with its references resolved (dropped ones counted). */
function resolveSummarySetup(run: ApplyRun, setup: PdfTakeoffSummarySetup): PdfTakeoffSummarySetup {
  const refs = references(run)
  const next = structuredClone(setup)
  const filter = next.filter
  filter.conditionIds = resolveIds(run, filter.conditionIds, refs.condition)
  filter.folderIds = resolveIds(run, filter.folderIds, refs.folder)
  filter.pageIds = resolveIds(run, filter.pageIds, refs.page)
  filter.layerIds = resolveIds(run, filter.layerIds, refs.layer)
  filter.statusIds = resolveIds(run, filter.statusIds, refs.status)
  filter.zoneIds = resolveZoneRefs(run, filter.zoneIds, refs)
  // A level by a field or a custom column the PDF lacks is dropped. A set's level (before
  // takeoff-fields.md) names the set's choice field, which kept its id: it is a field's level.
  const breakdown: PdfTakeoffBreakdown[] = []
  for (const level of next.breakdown) {
    const to =
      level.kind === 'zone-set'
        ? refs.field(level.setId)
        : level.kind === 'field'
          ? refs.field(level.fieldId)
          : level.kind === 'column'
            ? refs.column(level.columnId)
            : ''
    if (to === null) run.result.dropped++
    else if (level.kind === 'zone-set' || level.kind === 'field')
      breakdown.push({ kind: 'field', fieldId: to })
    else if (level.kind === 'column') breakdown.push({ kind: 'column', columnId: to })
    else breakdown.push(level)
  }
  next.breakdown = breakdown
  next.columns = resolveColumns<PdfTakeoffSummaryColumn>(run, next.columns, refs, {
    id: 'condition',
    widthPx: null,
  })
  if (next.sort) {
    const id = resolveColumnKey(next.sort.columnId, refs)
    if (id === null) {
      run.result.dropped++
      next.sort = null
    } else next.sort.columnId = id
  }
  return next
}

function applyTakeoffSummary(
  run: ApplyRun,
  section: NonNullable<PdfTemplateSections['takeoffSummary']>,
): void {
  const records = run.document.records
  const setup = resolveSummarySetup(run, section.setup)
  const views: PdfTakeoffView[] = section.views.map((view) => ({
    ...structuredClone(view),
    setup: resolveSummarySetup(run, view.setup),
  }))
  if (run.mode === 'new') {
    records.takeoffSummary = setup
    records.takeoffViews = views
    run.result.added += views.length
    return
  }
  // Views: added; a name the PDF has: Skip or Rename (the same view asks nothing).
  const own = records.takeoffViews
  for (const view of views) {
    const hit = own.find((item) => lower(item.name) === lower(view.name))
    const add = (name: string) => {
      const id = freeId(run, view.id, (taken) => own.some((item) => item.id === taken))
      own.push({ ...view, id, name })
    }
    if (!hit) {
      add(view.name.trim())
      run.result.added++
      continue
    }
    if (sameSettings(hit.setup, view.setup, [])) {
      run.result.skipped++
      continue
    }
    const choice = choose(run, {
      key: `takeoffSummary:Summary view:${view.id}`,
      section: 'takeoffSummary',
      what: 'Summary view',
      name: view.name,
      by: hit.id === view.id ? 'id' : 'name',
      choices: ['skip', 'rename'],
    })
    if (choice === 'rename') {
      add(freeName(view.name, new Set(own.map((item) => lower(item.name)))))
      run.result.renamed++
    } else run.result.skipped++
  }
  // The current setup only with Replace.
  if (sameSettings(records.takeoffSummary, setup, [])) return
  const choice = choose(run, {
    key: TEMPLATE_SUMMARY_SETUP_CLASH,
    section: 'takeoffSummary',
    what: 'Summary setup',
    name: 'Breakdown, columns, sort and filter',
    by: 'setup',
    choices: ['skip', 'replace'],
  })
  if (choice === 'replace') {
    records.takeoffSummary = setup
    run.result.replaced++
  } else run.result.skipped++
}

// ── Headers and footers, scales ────────────────────────────────────────────────────────────

function applyHeaderFooters(run: ApplyRun, setups: readonly PdfHeaderFooter[]): void {
  const own = run.document.records.headerFooters
  for (const setup of setups) {
    // Pages that name pages, or a range this PDF cannot read, become All pages; margins are brought
    // within this PDF's pages.
    const fitted = fitTemplateHeaderFooter(setup, run.document.pages)
    const copy = fitted.setup
    if (fitted.pagesDropped) run.result.dropped++
    const hit = own.find((item) => lower(item.name) === lower(copy.name))
    if (!hit) {
      copy.id = freeId(run, copy.id, (taken) => own.some((item) => item.id === taken))
      own.push(copy)
      run.result.added++
      continue
    }
    if (sameSettings(hit, copy)) {
      run.result.skipped++
      continue
    }
    const choice = choose(run, {
      key: `headerFooters:Header or footer:${setup.id}`,
      section: 'headerFooters',
      what: 'Header or footer',
      name: setup.name,
      by: hit.id === setup.id ? 'id' : 'name',
      choices: ['skip', 'replace'],
    })
    if (choice === 'replace') {
      own[own.indexOf(hit)] = { ...copy, id: hit.id, name: hit.name }
      run.result.replaced++
    } else run.result.skipped++
  }
}

function applyScales(run: ApplyRun, scales: NonNullable<PdfTemplateSections['scales']>): void {
  const own = run.document.records.savedScales
  for (const scale of scales) {
    // The same ratio and units is the same scale: skipped, never asked.
    if (own.some((item) => isSameSavedScale(item, scale))) {
      run.result.skipped++
      continue
    }
    const id = freeId(run, scale.id, (taken) => own.some((item) => item.id === taken))
    own.push({ ...structuredClone(scale), id })
    run.result.added++
  }
}

/**
 * Markup types: matched by kind and name; a type the PDF has with other values asks Keep existing,
 * Replace (the PDF's type takes the template's values, its markups follow) or Rename (added as
 * "name (2)").
 */
function applyMarkupTypes(
  run: ApplyRun,
  types: NonNullable<PdfTemplateSections['markupTypes']>,
): void {
  const records = run.document.records
  const own = (records.markupTypes ??= [])
  for (const type of types) {
    const ofKind = own.filter((item) => item.kind === type.kind)
    const hit = ofKind.find((item) => lower(item.name) === lower(type.name))
    const add = (name: string) => {
      const id = freeId(run, type.id, (taken) => own.some((item) => item.id === taken))
      own.push({ ...structuredClone(type), id, name })
    }
    if (!hit) {
      add(type.name.trim())
      run.result.added++
      continue
    }
    if (sameSettings(hit, type, ['id', 'name'])) {
      run.result.skipped++
      continue
    }
    const choice = choose(run, {
      key: `markupTypes:Markup type:${type.id}`,
      section: 'markupTypes',
      what: 'Markup type',
      name: type.name,
      by: hit.id === type.id ? 'id' : 'name',
      choices: ['skip', 'replace', 'rename'],
    })
    if (choice === 'replace') {
      own[own.indexOf(hit)] = { ...structuredClone(type), id: hit.id, name: hit.name }
      run.result.replaced++
    } else if (choice === 'rename') {
      add(freeName(type.name, new Set(ofKind.map((item) => lower(item.name)))))
      run.result.renamed++
    } else run.result.skipped++
  }
  if (!own.length) delete records.markupTypes
}

// ── The PDF's sections ─────────────────────────────────────────────────────────────────────

/** Applies the PDF's sections of `sections` (`names`) to `document` in place. */
function applySections(
  document: PdfDocument,
  sections: PdfTemplateSections,
  names: readonly TemplateSectionName[],
  mode: 'new' | 'merge',
  choices: TemplateClashChoices,
  options: MarkupCommandOptions | undefined,
  objectsOf: (typeId: string) => number = (typeId) =>
    measurementTypeFollowers(document, typeId).length,
): { result: TemplateApplyResult; clashes: TemplateClash[] } {
  const run: ApplyRun = {
    document,
    mode,
    choices,
    clashes: [],
    result: emptyResult(),
    options,
    now: markupCommandTime(options),
    objectsOf,
    maps: {
      conditions: new Map(),
      folders: new Map(),
      layers: new Map(),
      statuses: new Map(),
      columns: new Map(),
      fields: new Map(),
    },
  }
  const take = new Set(templateSectionsPresent(sections, names))
  // Referenced sections first: layers, statuses, conditions and custom columns, then the
  // setups that name them.
  if (take.has('layers'))
    document.layers = applyNamedList<PdfMarkupLayer>(
      run,
      'layers',
      'Layer',
      document.layers,
      sections.layers!,
      DEFAULT_MARKUP_LAYER_ID,
      run.maps.layers,
    )
  if (take.has('statuses'))
    document.markupStatuses = applyNamedList<PdfMarkupStatus>(
      run,
      'statuses',
      'Status',
      document.markupStatuses,
      sections.statuses!,
      DEFAULT_MARKUP_STATUS_ID,
      run.maps.statuses,
    )
  if (mode === 'new') keepMarkupReferences(run)
  if (take.has('conditions')) {
    applyConditions(run, sections.conditions!)
    if (mode === 'merge') dropEmptyMissingConditionsFolder(run)
  }
  if (take.has('fields')) applyFields(run, sections.fields!)
  if (take.has('conditions') || take.has('fields')) resolveConditionFields(run)
  if (take.has('markupsList')) applyMarkupsList(run, sections.markupsList!)
  if (take.has('takeoffSummary')) applyTakeoffSummary(run, sections.takeoffSummary!)
  if (take.has('headerFooters')) applyHeaderFooters(run, sections.headerFooters!)
  if (take.has('scales')) applyScales(run, sections.scales!)
  if (take.has('markupTypes')) applyMarkupTypes(run, sections.markupTypes!)
  return { result: run.result, clashes: run.clashes }
}

export interface TemplateApplyOptions extends MarkupCommandOptions {
  /** The ticked sections; absent: every section the template holds. */
  sections?: readonly TemplateSectionName[]
  /** The clash list's choices by `TemplateClash.key`; absent rows Skip. */
  choices?: TemplateClashChoices
  onResult?: (result: TemplateApplyResult) => void
}

/**
 * Apply template… on an existing PDF: the ticked sections merged in (nothing deleted), clashes as
 * chosen. One undo step; Tool Chest sets are not part of it (`applyTemplateToolSets`).
 */
export function applyTemplateMutation(
  sections: PdfTemplateSections,
  options: TemplateApplyOptions = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { result } = applySections(
      candidate,
      sections,
      options.sections ?? TEMPLATE_SECTIONS,
      'merge',
      options.choices ?? new Map(),
      options,
    )
    options.onResult?.(result)
  }
}

/**
 * How many objects use a condition, on every page: the store's
 * `query.usage({ kind: 'condition', id }).markupIds.length` (`conditionObjectsOf`).
 */
export type ConditionObjectCount = (typeId: string) => number

/** The restyle counts of `query`. */
export const conditionObjectsOf =
  (query: Pick<SheetQuery, 'usage'>): ConditionObjectCount =>
  (typeId) =>
    query.usage({ kind: 'condition', id: typeId }).markupIds.length

/**
 * The clash list of applying `sections` (`names`) to `document` (the PDF, or a view of it: the
 * setup), the PDF's sections first, then the Tool Chest sets against `chest`. A condition's
 * restyle count is `objectsOf`'s (the store's usage, on every page). Read on a copy; `document` is
 * not changed.
 */
export function templateClashes(
  document: PdfDocument,
  objectsOf: ConditionObjectCount,
  sections: PdfTemplateSections,
  names: readonly TemplateSectionName[] = TEMPLATE_SECTIONS,
  chest: PdfToolChest | null = null,
): TemplateClash[] {
  const { clashes } = applySections(
    clonePdfDocument(document),
    sections,
    names,
    'merge',
    new Map(),
    { newId: () => 'clash-probe', now: '1970-01-01T00:00:00.000Z' },
    objectsOf,
  )
  if (chest && names.includes('toolSets') && sections.toolSets)
    clashes.push(...applyTemplateToolSets(chest, sections.toolSets).clashes)
  return clashes
}

/**
 * The default template applied to a PDF just created in the library: its sections replace the
 * new PDF's (no undo step: the PDF starts from them). Null when the template cannot be applied
 * (a section the PDF refuses; the PDF then starts without it).
 */
export function applyTemplateToNewPdf(
  document: PdfDocument,
  template: Pick<PdfTemplateDocument, 'sections'>,
  options: MarkupCommandOptions = {},
): { document: PdfDocument; result: TemplateApplyResult } | null {
  const history = new PdfHistory(document)
  let result = emptyResult()
  const outcome = runPdfCommand(history, (candidate) => {
    result = applySections(
      candidate,
      template.sections,
      TEMPLATE_SECTIONS,
      'new',
      new Map(),
      options,
    ).result
  })
  return outcome.status === 'committed' ? { document: history.document, result } : null
}

// ── Tool Chest sets ────────────────────────────────────────────────────────────────────────

export interface TemplateToolSetsResult {
  chest: PdfToolChest
  added: number
  replaced: number
  skipped: number
  clashes: TemplateClash[]
}

/**
 * A template's Tool Chest sets added to the browser's chest (T5), matched by id: a set the chest
 * has is a clash (Skip, the default, or Replace its tools and name; the same set asks nothing);
 * another set is added with its id, a taken name getting "Name 2"; Replace takes the template's
 * name, "Name 2" when another set has it. Pure: `chest` is not changed.
 */
export function applyTemplateToolSets(
  chest: PdfToolChest,
  sets: readonly PdfToolSet[],
  choices: TemplateClashChoices = new Map(),
): TemplateToolSetsResult {
  const out: TemplateToolSetsResult = { chest, added: 0, replaced: 0, skipped: 0, clashes: [] }
  let next = chest
  for (const set of sets) {
    const hit = next.sets.find((own) => own.id === set.id)
    if (!hit) {
      const name = nextToolSetName(next, set.name.trim() || 'Tools')
      next = { ...next, sets: [...next.sets, { ...structuredClone(set), name }] }
      out.added++
      continue
    }
    // The same tools are the same set, whatever its name in this chest ("Garage 2" after a
    // name clash, or renamed by hand): skipped, never asked.
    if (sameSettings({ ...hit, name: '' }, { ...set, name: '' })) {
      out.skipped++
      continue
    }
    const clash: TemplateClash = {
      key: `toolSets:Tool set:${set.id}`,
      section: 'toolSets',
      what: 'Tool set',
      name: set.name,
      by: 'id',
      choices: ['skip', 'replace'],
    }
    out.clashes.push(clash)
    if (choices.get(clash.key) !== 'replace') {
      out.skipped++
      continue
    }
    const others = { ...next, sets: next.sets.filter((own) => own !== hit) }
    const taken = others.sets.some((own) => lower(own.name) === lower(set.name))
    const replaced = {
      ...structuredClone(set),
      name: taken ? nextToolSetName(others, set.name.trim()) : set.name,
    }
    next = { ...next, sets: next.sets.map((own) => (own === hit ? replaced : own)) }
    out.replaced++
  }
  out.chest = next
  return out
}

// ── Messages ───────────────────────────────────────────────────────────────────────────────

/** The status line after an apply ("Applied Garage takeoff: 14 added, 1 replaced…"). */
export function templateApplySummary(
  name: string,
  result: TemplateApplyResult,
  toolSets: Pick<TemplateToolSetsResult, 'added' | 'replaced'> | null = null,
): string {
  const parts: string[] = []
  const added = result.added + (toolSets?.added ?? 0)
  const replaced = result.replaced + (toolSets?.replaced ?? 0)
  if (!added && !replaced && !result.renamed) return `${name} added nothing new.`
  if (added) parts.push(`${added} added`)
  if (replaced)
    parts.push(
      `${replaced} replaced${result.restyled ? ` (${result.restyled} ${result.restyled === 1 ? 'object' : 'objects'} restyled)` : ''}`,
    )
  if (result.renamed) parts.push(`${result.renamed} renamed`)
  if (result.skipped) parts.push(`${result.skipped} kept`)
  const head = `Applied ${name}: ${parts.join(', ')}.`
  return result.dropped
    ? `${head} ${result.dropped} ${result.dropped === 1 ? 'reference' : 'references'} to things this PDF does not have dropped.`
    : head
}

/** The message of a clash row's Replace: how many objects it restyles. */
export function clashReplaceNote(clash: TemplateClash): string | null {
  if (!clash.objects) return null
  return `Replace restyles ${clash.objects} ${clash.objects === 1 ? 'object' : 'objects'}.`
}
