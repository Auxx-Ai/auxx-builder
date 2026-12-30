/**
 * PDF templates in the PDF app: the template document with typed sections, its full validation, the
 * sections taken from a PDF and the bridges to the condition templates of `TO-4`. The library
 * stores a template whole and checks only its envelope (`src/persistence/template-document.ts`);
 * every section is checked here with the validator the PDF's own records have, before every save
 * and when a template is read. One invalid section refuses the template, atomically.
 *
 * A template is a one-time copy (T3): applying it copies its sections into a PDF; the PDF keeps no
 * link to it.
 */
import { markupTypeListErrors } from '../model/markup-type-validation'
import type { PdfMarkupType } from '../model/markup-type'
import { isPlainObject, unsupportedKeys } from '../../model/validation'
import {
  createTemplateDocument,
  readTemplateHeader,
  reviseTemplateDocument,
  type StoredTemplateDocument,
  TEMPLATE_SECTION_LABELS,
  TEMPLATE_SECTIONS,
  type TemplateSectionName,
  templateHeaderErrors,
  templateSectionNames,
} from '../../persistence/template-document'
import { parsePageTargetRange } from '../commands/page-target'
import type { PdfDocument, PdfMarkupLayer, PdfMarkupStatus, PdfPage } from '../model/document'
import {
  headerFooterListErrors,
  maxHeaderFooterMarginMm,
  type PdfHeaderFooter,
} from '../model/header-footer'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID } from '../model/markup'
import type { PdfMarkupsListSetup } from '../model/markups-list'
import {
  customColumnsById,
  markupsListSetupErrors,
  measurementTypeListErrors,
} from '../model/measure-validation'
import { defaultMeasurementTypes, isDefaultMeasurementType } from '../model/measurement-type'
import { type PdfSavedScale, savedScaleListErrors } from '../model/saved-scale'
import {
  savesConditionPlace,
  type PdfTakeoffSummarySetup,
  type PdfTakeoffView,
} from '../model/takeoff'
import {
  conditionSetOf,
  type PdfConditionSet,
  type PdfConditionTemplate,
} from '../model/takeoff-set'
import { takeoffTreeRows, type PdfCondition } from '../model/takeoff-tree'
import {
  takeoffFolderIds,
  takeoffFolderListErrors,
  takeoffSummarySetupErrors,
  takeoffViewListErrors,
} from '../model/takeoff-validation'
import { markupLayerListErrors, markupStatusListErrors } from '../model/validation'
import { fieldListErrors } from '../model/field-validation'
import type { PdfField } from '../model/field'
import { toolAssetIds } from '../tool-chest/from-pdf'
import { type PdfToolSet, toolSetErrors } from '../tool-chest/model'

export {
  TEMPLATE_SECTION_LABELS,
  TEMPLATE_SECTIONS,
  type TemplateSectionName,
  templateSectionNames,
}
export type { PdfSavedScale }

/** The Conditions section: the whole condition list, Defaults included (T4), and its folders. */
export type PdfTemplateConditions = PdfConditionSet

/** The Takeoff Summary section: the current setup and the named views. */
export interface PdfTemplateTakeoffSummary {
  setup: PdfTakeoffSummarySetup
  views: PdfTakeoffView[]
}

export interface PdfTemplateSections {
  conditions?: PdfTemplateConditions
  /**
   * The project fields (template version 15): the list as a PDF holds it, no values and no zones
   * (zones are drawn per project). A template read before version 15 holds `zoneSets` in place of
   * it, which the template step converts (`upgrade-template-v14.ts`).
   */
  fields?: PdfField[]
  /** Read before template version 15 only: the template step converts it to `fields`. */
  zoneSets?: never
  takeoffSummary?: PdfTemplateTakeoffSummary
  layers?: PdfMarkupLayer[]
  statuses?: PdfMarkupStatus[]
  /** Markup types (template version 7): the PDF's, as it holds them. */
  markupTypes?: PdfMarkupType[]
  markupsList?: PdfMarkupsListSetup
  headerFooters?: PdfHeaderFooter[]
  scales?: PdfSavedScale[]
  toolSets?: PdfToolSet[]
}

/** A template as the PDF app reads it: the stored envelope with typed sections. */
export interface PdfTemplateDocument extends StoredTemplateDocument {
  sections: PdfTemplateSections
}

const prefixed = (where: string, errors: string[]) => errors.map((e) => `${where}: ${e}`)

// ── Section validation ─────────────────────────────────────────────────────────────────────

/**
 * The errors of the Conditions section: folders as a document's, conditions of takeoff kinds
 * only, checked as a document's list. Defaults may be held, restyled or left out (T4): the kinds
 * the template has no type of are checked as if their Default were there.
 */
export function templateConditionsErrors(value: unknown): string[] {
  const where = 'Conditions'
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const extra = unsupportedKeys(value, ['folders', 'conditions'])
  if (extra.length) return [`${where} has unsupported fields: ${extra.join(', ')}.`]
  if (!Array.isArray(value.folders) || !Array.isArray(value.conditions))
    return [`${where} needs folders and conditions.`]
  const errors = prefixed(where, takeoffFolderListErrors(value.folders))
  const conditions = value.conditions as unknown[]
  for (const type of conditions)
    if (!isPlainObject(type) || typeof type.kind !== 'string' || !savesConditionPlace(type.kind))
      return [...errors, `${where} holds a type that is not a condition.`]
  const kinds = new Set(conditions.map((type) => (type as { kind: string }).kind))
  const ids = new Set(conditions.map((type) => (type as { id: unknown }).id))
  const padding = defaultMeasurementTypes().filter(
    (type) => !kinds.has(type.kind) && !ids.has(type.id),
  )
  errors.push(
    ...prefixed(
      where,
      measurementTypeListErrors([...padding, ...conditions], takeoffFolderIds(value.folders)),
    ),
  )
  return errors
}

/** The errors of the Tool Chest sets section: each set as the chest's, ids unique. */
function toolSetListErrors(list: unknown): string[] {
  if (!Array.isArray(list)) return ['Tool Chest sets must be a list.']
  const errors: string[] = []
  const ids = new Set<string>()
  list.forEach((set: unknown, index) => {
    errors.push(...toolSetErrors(set, `Tool set ${index + 1}`))
    if (isPlainObject(set) && typeof set.id === 'string') {
      if (ids.has(set.id)) errors.push(`Tool set ${index + 1} repeats the id "${set.id}".`)
      ids.add(set.id)
    }
  })
  return errors
}

/** Headers and footers have no pages in a template: margins are bounded when applied. */
const UNBOUNDED_PAGE = [{ widthMm: Number.MAX_SAFE_INTEGER, heightMm: Number.MAX_SAFE_INTEGER }]

/** The errors of every section of `sections`; empty when all are valid. */
export function templateSectionsErrors(sections: Record<string, unknown>): string[] {
  const errors: string[] = []
  const customIds = new Set(
    sections.markupsList === undefined ? [] : customColumnsById(sections.markupsList).keys(),
  )
  for (const name of TEMPLATE_SECTIONS) {
    const value = sections[name]
    if (value === undefined) continue
    switch (name) {
      case 'conditions':
        errors.push(...templateConditionsErrors(value))
        break
      case 'takeoffSummary': {
        const where = 'Takeoff Summary'
        if (!isPlainObject(value) || unsupportedKeys(value, ['setup', 'views']).length) {
          errors.push(`${where} needs its setup and views only.`)
          break
        }
        errors.push(
          ...takeoffSummarySetupErrors(value.setup, 'The Summary setup', customIds),
          ...takeoffViewListErrors(value.views, customIds),
        )
        break
      }
      case 'zoneSets':
        // Converted by the template step (version 15): a template read holds none.
        errors.push('Zone sets are held as fields since template version 15.')
        break
      case 'fields':
        // A PDF's own check of its field list (ids and names unique, choices), with no values.
        errors.push(...fieldListErrors(value))
        break
      case 'layers':
        errors.push(...markupLayerListErrors(value))
        break
      case 'statuses':
        errors.push(...markupStatusListErrors(value))
        break
      case 'markupTypes':
        errors.push(...markupTypeListErrors(value, 'Markup types'))
        break
      case 'markupsList':
        errors.push(...markupsListSetupErrors(value))
        break
      case 'headerFooters':
        errors.push(...headerFooterListErrors(value, UNBOUNDED_PAGE))
        if (
          Array.isArray(value) &&
          value.some((setup) => isPlainObject(setup) && setup.pageIds !== undefined)
        )
          errors.push('A template’s headers and footers cannot name pages.')
        break
      case 'scales':
        errors.push(...savedScaleListErrors(value))
        break
      case 'toolSets':
        errors.push(...toolSetListErrors(value))
        break
    }
  }
  return errors
}

/** The errors of a template: its envelope, then every section; empty when valid. */
export function templateDocumentErrors(value: unknown): string[] {
  const errors = templateHeaderErrors(value)
  if (!isPlainObject(value) || !isPlainObject(value.sections)) return errors
  return [...errors, ...templateSectionsErrors(value.sections)]
}

export const isPdfTemplateDocument = (value: unknown): value is PdfTemplateDocument =>
  templateDocumentErrors(value).length === 0

/** What `readTemplateDocument` gives: the template, or why it is refused. */
export type PdfTemplateRead =
  | { status: 'read'; document: PdfTemplateDocument }
  | { status: 'refused'; code: 'invalid' | 'unsupported'; errors: string[] }

/**
 * A stored or imported template at the current `templateSchemaVersion`, validated in full; its
 * embedded PDF data (Tool Chest tools, conditions, markup types) is read as current data only. A
 * new object; the input is not changed.
 */
export function readTemplateDocument(value: unknown): PdfTemplateRead {
  const read = readTemplateHeader(value)
  if (read.status === 'refused') return read
  const errors = templateSectionsErrors(read.document.sections as Record<string, unknown>)
  return errors.length
    ? { status: 'refused', code: 'invalid', errors }
    : { status: 'read', document: read.document as PdfTemplateDocument }
}

// ── Building and revising ──────────────────────────────────────────────────────────────────

/** The asset store files a template's sections name (its Tool Chest sets' stamps and images). */
export function templateAssetIds(sections: PdfTemplateSections): string[] {
  const ids = (sections.toolSets ?? []).flatMap((set) => set.tools.flatMap(toolAssetIds))
  return [...new Set(ids)]
}

/** Empty sections dropped (`undefined`); the rest cloned. */
const presentSections = (sections: PdfTemplateSections): PdfTemplateSections =>
  Object.fromEntries(
    Object.entries(structuredClone(sections)).filter(([, value]) => value !== undefined),
  )

/** A new template (not saved), its `assetIds` taken from its sections. */
export function createPdfTemplate(options: {
  name: string
  description?: string
  sections: PdfTemplateSections
  documentId?: string
  now?: Date
}): PdfTemplateDocument {
  const sections = presentSections(options.sections)
  return createTemplateDocument({ ...options, sections, assetIds: templateAssetIds(sections) })
}

/**
 * Update template…: `template` with the sections of `sections` replacing its own (those not named
 * stay), as one new revision. A description given replaces the template's.
 */
export function updateTemplateSections(
  template: PdfTemplateDocument,
  sections: PdfTemplateSections,
  options: { description?: string; now?: Date } = {},
): PdfTemplateDocument {
  return reviseTemplateDocument(
    template,
    (draft) => {
      draft.sections = { ...draft.sections, ...presentSections(sections) }
      if (options.description !== undefined) draft.description = options.description.trim()
      const assetIds = templateAssetIds(draft.sections)
      if (assetIds.length) draft.assetIds = assetIds
      else delete draft.assetIds
    },
    options.now,
  )
}

// ── Sections from a PDF ────────────────────────────────────────────────────────────────────

/** What `templateSectionsFromPdf` took and how many references it dropped. */
export interface TemplateSectionsTaken {
  sections: PdfTemplateSections
  /** References to things the template does not hold (pages, layers, conditions…), dropped. */
  dropped: number
}

/**
 * The sections `names` of `document` as a template saves them: references to what the template will
 * not hold are dropped and counted. Pages are never held: page filters go, and a header or footer
 * on selected pages applies to All pages. `toolSets`: the browser's sets chosen in the dialog (a
 * PDF holds none). Scales are the PDF's saved scales (`records.savedScales`, `TPL-S`). With
 * `options.folderId` the Conditions section is that folder only (Defaults in it included).
 */
export function templateSectionsFromPdf(
  document: Pick<PdfDocument, 'records' | 'layers' | 'markupStatuses'>,
  names: readonly TemplateSectionName[],
  toolSets: readonly PdfToolSet[] = [],
  options: { folderId?: string | null } = {},
): TemplateSectionsTaken {
  const want = new Set(names)
  const records = document.records
  const sections: PdfTemplateSections = {}
  let dropped = 0

  // Conditions in panel order (folders and conditions as the tree lists them).
  // With `folderId` (Save folder as template…): that folder with what it holds, at the top level.
  const conditions: PdfCondition[] = []
  if (want.has('conditions')) {
    if (options.folderId) {
      const set = conditionSetOf(records, options.folderId, { defaults: true })
      conditions.push(...set.conditions)
      sections.conditions = { folders: set.folders, conditions }
    } else {
      for (const row of takeoffTreeRows(records))
        if (row.kind === 'condition') conditions.push(structuredClone(row.type))
      sections.conditions = { folders: structuredClone(records.takeoffFolders), conditions }
    }
  }
  if (want.has('fields') && records.fields?.length)
    sections.fields = structuredClone(records.fields).sort((a, b) => a.order - b.order)
  // A template names no project's cost book, so a copy's links back to the book stay behind.
  for (const folder of sections.conditions?.folders ?? []) delete folder.templateLink
  for (const field of sections.fields ?? []) {
    delete field.templateLink
    for (const choice of field.choices ?? []) delete choice.templateId
  }
  if (want.has('layers')) sections.layers = structuredClone(document.layers)
  if (want.has('statuses')) sections.statuses = structuredClone(document.markupStatuses)
  if (want.has('markupTypes') && records.markupTypes?.length)
    sections.markupTypes = structuredClone(records.markupTypes)

  const conditionIds = new Set(conditions.map((c) => c.id))
  const folderIds = new Set(sections.conditions?.folders.map((f) => f.id) ?? [])
  const layerIds = new Set([
    DEFAULT_MARKUP_LAYER_ID,
    ...(sections.layers ?? []).map((layer) => layer.id),
  ])
  const statusIds = new Set([
    DEFAULT_MARKUP_STATUS_ID,
    ...(sections.statuses ?? []).map((status) => status.id),
  ])
  const keep = <T>(list: readonly T[], held: (item: T) => boolean): T[] => {
    const kept = list.filter(held)
    dropped += list.length - kept.length
    return kept
  }

  if (want.has('markupsList')) {
    const list = structuredClone(records.markupsList)
    list.filter.pageIds = keep(list.filter.pageIds, () => false)
    list.filter.typeIds = keep(list.filter.typeIds, (id) => conditionIds.has(id))
    list.filter.layerIds = keep(list.filter.layerIds, (id) => layerIds.has(id))
    list.filter.statusIds = keep(list.filter.statusIds, (id) => statusIds.has(id))
    sections.markupsList = list
  }
  const customIds = new Set(
    sections.markupsList ? customColumnsById(sections.markupsList).keys() : [],
  )
  const heldColumn = (id: string) => !id.startsWith('custom:') || customIds.has(id.slice(7))

  if (want.has('takeoffSummary')) {
    const tidy = (setup: PdfTakeoffSummarySetup): PdfTakeoffSummarySetup => {
      const next = structuredClone(setup)
      const filter = next.filter
      filter.conditionIds = keep(filter.conditionIds, (id) => conditionIds.has(id))
      filter.folderIds = keep(filter.folderIds, (id) => folderIds.has(id))
      filter.pageIds = keep(filter.pageIds, () => false)
      filter.layerIds = keep(filter.layerIds, (id) => layerIds.has(id))
      filter.statusIds = keep(filter.statusIds, (id) => statusIds.has(id))
      const columns = keep(next.columns, (column) => heldColumn(column.id))
      // A setup keeps at least one column: the condition's.
      next.columns = columns.length ? columns : [{ id: 'condition', widthPx: null }]
      if (next.sort && !heldColumn(next.sort.columnId)) {
        next.sort = null
        dropped++
      }
      return next
    }
    sections.takeoffSummary = {
      setup: tidy(records.takeoffSummary),
      views: records.takeoffViews.map((view) => ({ ...view, setup: tidy(view.setup) })),
    }
  }

  if (want.has('headerFooters'))
    sections.headerFooters = records.headerFooters.map((setup) => {
      const next = templateHeaderFooter(setup)
      if (next.pagesDropped) dropped++
      return next.setup
    })

  if (want.has('scales')) sections.scales = structuredClone(records.savedScales)
  if (want.has('toolSets')) sections.toolSets = structuredClone([...toolSets])
  return { sections, dropped }
}

// ── Headers and footers ─────────────────────────────────────────────────────────────────────

/** A range of page numbers only ("1-3, 5"): it reads on any PDF; a label range names pages. */
const PAGE_NUMBER_RANGE = /^[\d\s,;\-–]+$/

/**
 * A header or footer setup as a template holds it: page selections that name pages (the Selected
 * pages' ids, a range of page labels) become All pages (`pagesDropped`); a range of page numbers is
 * kept.
 */
export function templateHeaderFooter(setup: PdfHeaderFooter): {
  setup: PdfHeaderFooter
  pagesDropped: boolean
} {
  const next = structuredClone(setup)
  const names =
    next.pages.kind === 'selected' ||
    (next.pages.kind === 'range' && !PAGE_NUMBER_RANGE.test(next.pages.text))
  if (names) next.pages = { kind: 'all' }
  delete next.pageIds
  return { setup: next, pagesDropped: names }
}

/**
 * A template's header or footer setup fitted to the PDF it is applied to: pages as a template holds
 * them (`templateHeaderFooter`), a range that does not read on this PDF's pages becomes All pages
 * (`pagesDropped`), and margins larger than half the PDF's smallest page side are brought down to
 * it (`marginsFitted`).
 */
export function fitTemplateHeaderFooter(
  setup: PdfHeaderFooter,
  pages: readonly Pick<PdfPage, 'widthMm' | 'heightMm' | 'label'>[],
): { setup: PdfHeaderFooter; pagesDropped: boolean; marginsFitted: boolean } {
  const held = templateHeaderFooter(setup)
  const next = held.setup
  let pagesDropped = held.pagesDropped
  if (next.pages.kind === 'range' && !parsePageTargetRange(next.pages.text, pages).ok) {
    next.pages = { kind: 'all' }
    pagesDropped = true
  }
  const max = maxHeaderFooterMarginMm(pages)
  let marginsFitted = false
  for (const side of ['top', 'bottom', 'left', 'right'] as const)
    if (next.marginsMm[side] > max) {
      next.marginsMm[side] = max
      marginsFitted = true
    }
  return { setup: next, pagesDropped, marginsFitted }
}

// ── Condition templates of TO-4 ────────────────────────────────────────────────────────────

/**
 * A template of the Conditions section only, from a condition template of the Tool Chest (the
 * move, an `.auxxtools` file of version 2): same name, a new id. It holds no Default conditions.
 */
export function templateFromConditionSet(
  name: string,
  set: PdfConditionSet,
  options: { documentId?: string; now?: Date } = {},
): PdfTemplateDocument {
  return createPdfTemplate({
    name: name.trim() || 'Conditions',
    sections: { conditions: { folders: set.folders, conditions: set.conditions } },
    ...options,
  })
}

/**
 * The Conditions section as the condition set Import conditions… and New from template ▸ merge
 * (`importConditionsMutation`), or null when the template has none. Until `TPL-3` applies templates
 * whole, the Default conditions a template holds are left out here (the import keeps every
 * document's own Defaults, as before).
 */
export function conditionSetOfTemplate(template: PdfTemplateDocument): PdfConditionSet | null {
  const section = template.sections.conditions
  if (!section) return null
  return {
    folders: structuredClone(section.folders),
    conditions: structuredClone(section.conditions.filter((c) => !isDefaultMeasurementType(c))),
  }
}

/** A condition template (`TO-4` shape) of a template's Conditions section, for the old pickers. */
export function asConditionTemplate(template: PdfTemplateDocument): PdfConditionTemplate | null {
  const set = conditionSetOfTemplate(template)
  return set && { id: template.documentId, name: template.name, ...set }
}
