/**
 * Atomic validation of a PDF document of the current schema (PDF-1 brief, P1-f; markups in
 * `markup-validation.ts`). Every error is listed; a document with any error is refused as a whole,
 * never repaired.
 */
import { paletteListErrors } from '../../config/color-palette'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import { pdfEntryHeaderErrors } from '../../persistence/library-entry'
import { isDrawingPhase } from '../../guides/phase'
import { takeoffGuideStateErrors } from '../../guides/project-state'
import {
  PDF_PAGE_ROTATIONS,
  PDF_SCHEMA_VERSION,
  type PdfDocument,
  type PdfMarkupLayer,
  type PdfMarkupStatus,
  type PdfPage,
  type PdfPageIssue,
  type PdfSource,
} from './document'
import { autoSetupMarkErrors } from './auto-setup-mark'
import { outlineErrors } from './outline'
import { visualSearchListErrors } from '../visual-search/saved'
import { isProjectViewAsset } from '../store/project-view-source'
import { markupTypeKinds, markupTypeListErrors } from './markup-type-validation'
import { formValuesErrors } from './form'
import { guideLineListErrors, rulerOriginErrors, rulerUnitsErrors } from './guide-line'
import { ownedFormErrors } from './owned-form'
import { markupGroupListErrors, markupGroupPages } from './group-validation'
import { headerFooterListErrors } from './header-footer'
import { isAssetId, isIsoDateTime, pdfMarkupListErrors } from './markup-validation'
import { pageAlignmentListErrors } from './page-alignment'
import { savedScaleListErrors } from './saved-scale'
import {
  calibrationListErrors,
  customColumnsById,
  markupsListSetupErrors,
  measurementTypeKinds,
  measurementTypeListErrors,
} from './measure-validation'
import {
  takeoffFolderIds,
  takeoffFolderListErrors,
  takeoffSummarySetupErrors,
  takeoffViewListErrors,
} from './takeoff-validation'
import { zoneRecordErrors } from './zone-validation'
import {
  fieldListErrors,
  fieldReferenceErrors,
  OLD_MODEL_KEYS,
  oldModelErrors,
} from './field-validation'

const DOCUMENT_KEYS = keysOf<PdfDocument>()([
  'documentId',
  'name',
  'kind',
  'pdfSchemaVersion',
  'revisionId',
  'parentRevisionId',
  'modifiedAt',
  'phase',
  'source',
  'importedAt',
  'linksImportedAt',
  'pages',
  'pageVersions',
  'records',
  'markupStatuses',
  'layers',
  'colorPalettes',
  'fieldsUpgradeNote',
])
const SOURCE_KEYS = keysOf<PdfSource>()([
  'assetId',
  'fileName',
  'byteLength',
  'pageCount',
  'drawingAssetId',
])
const PAGE_KEYS = keysOf<PdfPage>()([
  'id',
  'sourceIndex',
  'label',
  'widthMm',
  'heightMm',
  'rotation',
  'scaleRegions',
  'previousVersionId',
  'supersededBy',
  'autoSetup',
  'issue',
  'rulerOrigin',
  'rulerUnits',
])
const PAGE_ISSUE_KEYS = keysOf<PdfPageIssue>()(['name', 'date', 'documentId'])
/** The longest issue name a page saves (schema 41). */
const PAGE_ISSUE_NAME_MAX = 500

/** The errors of a page's `issue` (schema 41, VS18). */
function pageIssueErrors(value: unknown, where: string): string[] {
  if (
    !isPlainObject(value) ||
    unsupportedKeys(value, PAGE_ISSUE_KEYS).length ||
    !isNonBlankText(value.name) ||
    value.name.length > PAGE_ISSUE_NAME_MAX ||
    typeof value.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    (value.documentId !== undefined && !isSafeId(value.documentId))
  )
    return [`${where} needs an issue with a name, an ISO date and a valid document id, or none.`]
  return []
}
const STATUS_KEYS = keysOf<PdfMarkupStatus>()(['id', 'name'])
const LAYER_KEYS = keysOf<PdfMarkupLayer>()(['id', 'name', 'visible'])

const isPdfPageSize = (page: unknown): page is { widthMm: number; heightMm: number } =>
  isPlainObject(page) && isFiniteNumber(page.widthMm) && isFiniteNumber(page.heightMm)
const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)

/** The errors that make `value` an invalid PDF document of the current schema; empty when valid. */
export function pdfDocumentErrors(value: unknown): string[] {
  // The header the library checks comes first, so the two can never disagree.
  const errors = pdfEntryHeaderErrors(value)
  if (!isPlainObject(value)) return errors
  errors.push(...unsupported('The PDF document', value, DOCUMENT_KEYS))
  const version = value.pdfSchemaVersion
  if (typeof version === 'number' && Number.isInteger(version) && version !== PDF_SCHEMA_VERSION)
    errors.push(`PDF schema ${version} is not the current schema ${PDF_SCHEMA_VERSION}.`)
  if (typeof value.revisionId === 'string' && value.revisionId && !isSafeId(value.revisionId))
    errors.push('A PDF document needs a valid revision id.')
  if (value.parentRevisionId !== null && !isSafeId(value.parentRevisionId))
    errors.push('A PDF document’s parent revision must be an id or null.')
  if (typeof value.name === 'string' && !value.name.trim())
    errors.push('A PDF document’s name cannot be blank.')

  let pageCount: number | undefined
  if (isPlainObject(value.source)) {
    errors.push(...unsupported('The PDF source', value.source, SOURCE_KEYS))
    if (positiveInteger(value.source.pageCount)) pageCount = value.source.pageCount
    else errors.push('A PDF document’s source needs its page count.')
    if (value.source.drawingAssetId !== undefined && !isAssetId(value.source.drawingAssetId))
      errors.push('A PDF document’s drawing copy needs an asset id (SHA-256 hex) or none.')
  }
  if (value.phase !== undefined && !isDrawingPhase(value.phase))
    errors.push('A PDF document names a drawing phase the app does not know.')
  if (value.importedAt !== undefined && !isIsoDateTime(value.importedAt))
    errors.push('A PDF document’s import time must be an ISO 8601 date or none.')
  if (value.linksImportedAt !== undefined && !isIsoDateTime(value.linksImportedAt))
    errors.push('A PDF document’s link import time must be an ISO 8601 date or none.')
  errors.push(...pageErrors(value.pages, value.pageVersions, pageCount))
  // Markups, calibrations, groups and alignments may lie on earlier versions too (schema 10).
  const pageIds = new Set([...idsOf(value.pages), ...idsOf(value.pageVersions)])

  if (!isPlainObject(value.records)) errors.push('A PDF document needs its records.')
  else {
    errors.push(
      ...unsupported('The PDF records', value.records, [
        'markups',
        'groups',
        'calibrations',
        'measurementTypes',
        'markupsList',
        'takeoffFolders',
        'takeoffSummary',
        'takeoffViews',
        'headerFooters',
        'pageAlignments',
        // The old model's, refused below with its own message.
        'zoneSets',
        'fields',
        'savedScales',
        'formValues',
        'form',
        'guides',
        'outline',
        'visualSearches',
        'markupTypes',
        'guideLines',
      ]),
    )
    const customIds = new Set(customColumnsById(value.records.markupsList).keys())
    errors.push(
      ...pdfMarkupListErrors(value.records.markups, {
        pageIds,
        statusIds: idsOf(value.markupStatuses),
        layerIds: idsOf(value.layers),
        measurementTypeKinds: measurementTypeKinds(value.records.measurementTypes),
        markupTypeKinds: markupTypeKinds(value.records.markupTypes),
        groupPages: markupGroupPages(value.records.groups),
        customColumns: customColumnsById(value.records.markupsList),
      }),
      ...markupGroupListErrors(value.records.groups, pageIds),
      ...calibrationListErrors(value.records.calibrations, pageIds),
      ...measurementTypeListErrors(
        value.records.measurementTypes,
        takeoffFolderIds(value.records.takeoffFolders),
      ),
      ...markupsListSetupErrors(value.records.markupsList),
      ...pageAlignmentListErrors(value.records.pageAlignments, pageIds),
      ...takeoffFolderListErrors(value.records.takeoffFolders),
      ...takeoffSummarySetupErrors(value.records.takeoffSummary, 'The Summary setup', customIds),
      ...takeoffViewListErrors(value.records.takeoffViews, customIds),
      ...headerFooterListErrors(
        value.records.headerFooters,
        Array.isArray(value.pages) ? value.pages.filter(isPdfPageSize) : [],
      ),
      // Takeoff fields (schema 75): `zoneSets` is the old model's (refused here), so
      // the zone rules run over an empty set list and a Zone column names a field
      // (`fieldReferenceErrors`). The field list checks a zone's values; the overlap and taken
      // rules are per field.
      ...oldModelErrors(value.records, OLD_MODEL_KEYS.records, 'The PDF records'),
      ...zoneRecordErrors([], value.records.markups, undefined, value.records.fields),
      ...fieldListErrors(value.records.fields),
      ...fieldReferenceErrors(value.records),
      ...savedScaleListErrors(value.records.savedScales),
      ...formValuesErrors(value.records.formValues),
      ...ownedFormErrors(value.records.form, pageIds),
      // A project's view (its stand-in source) carries the project's guide state, list included.
      ...takeoffGuideStateErrors(value.records.guides, 'The PDF’s guide state', {
        project: isPlainObject(value.source) && isProjectViewAsset(value.source.assetId as string),
      }),
      ...outlineErrors(value.records.outline),
      ...visualSearchListErrors(value.records.visualSearches),
      ...markupTypeListErrors(value.records.markupTypes),
      ...guideLineListErrors(value.records.guideLines, pageIds),
    )
  }
  if (value.colorPalettes !== undefined)
    errors.push(...paletteListErrors(value.colorPalettes, 'The document’s color palettes'))
  // takeoff-fields.md M1 (schema 75): the "What changed on upgrade" note, never empty.
  const note = value.fieldsUpgradeNote
  if (
    note !== undefined &&
    (!Array.isArray(note) || !note.length || !note.every((line) => isNonBlankText(line)))
  )
    errors.push('A PDF document’s fields upgrade note needs at least one line, or none.')
  errors.push(
    ...markupStatusListErrors(value.markupStatuses),
    ...markupLayerListErrors(value.layers),
  )
  return errors
}

/** The string ids of a list's objects (whatever else is wrong with them). */
function idsOf(list: unknown): Set<string> {
  const ids = new Set<string>()
  if (Array.isArray(list))
    for (const item of list as unknown[])
      if (isPlainObject(item) && isSafeId(item.id)) ids.add(item.id)
  return ids
}

/**
 * The page order and the earlier versions (schema 10, `page-versions.ts`): ids and source pages
 * unique across both; a current page is never superseded and every version is; a version's
 * successor names it back as its `previousVersionId`, and a `previousVersionId` names a version
 * superseded by that page; following successors from any version reaches a current page.
 */
function pageErrors(pages: unknown, versions: unknown, pageCount: number | undefined): string[] {
  if (!Array.isArray(pages) || !pages.length) return ['A PDF document needs at least one page.']
  const errors: string[] = []
  const ids = new Set<string>()
  const sources = new Set<number>()
  const check = (page: unknown, where: string): page is Record<string, unknown> => {
    if (!isPlainObject(page)) {
      errors.push(`${where} must be an object.`)
      return false
    }
    errors.push(...unsupported(where, page, PAGE_KEYS))
    if (!isSafeId(page.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(page.id)) errors.push(`${where} repeats the page id "${page.id}".`)
    else ids.add(page.id)
    const sourceIndex = page.sourceIndex
    if (
      typeof sourceIndex !== 'number' ||
      !Number.isSafeInteger(sourceIndex) ||
      sourceIndex < 0 ||
      (pageCount !== undefined && sourceIndex >= pageCount)
    )
      errors.push(`${where} needs a page of the source file.`)
    else if (sources.has(sourceIndex))
      errors.push(`${where} repeats source page ${sourceIndex + 1}.`)
    else sources.add(sourceIndex)
    if (typeof page.label !== 'string') errors.push(`${where} needs a label.`)
    if (!isFiniteNumber(page.widthMm) || page.widthMm <= 0)
      errors.push(`${where} needs a positive width.`)
    if (!isFiniteNumber(page.heightMm) || page.heightMm <= 0)
      errors.push(`${where} needs a positive height.`)
    if (!isOneOf(PDF_PAGE_ROTATIONS, page.rotation))
      errors.push(`${where} needs a rotation of 0, 90, 180 or 270 degrees.`)
    if (!Array.isArray(page.scaleRegions)) errors.push(`${where} needs a scale region list.`)
    else if (page.scaleRegions.length)
      errors.push(`${where} saves no scale regions here; they are calibrations.`)
    if (page.previousVersionId !== undefined && !isSafeId(page.previousVersionId))
      errors.push(`${where} needs a valid earlier version id or none.`)
    if (page.autoSetup !== undefined) errors.push(...autoSetupMarkErrors(page.autoSetup, where))
    if (page.issue !== undefined) errors.push(...pageIssueErrors(page.issue, where))
    errors.push(...rulerOriginErrors(page.rulerOrigin, where))
    errors.push(...rulerUnitsErrors(page.rulerUnits, where))
    return true
  }
  pages.forEach((page: unknown, index) => {
    const where = `Page ${index + 1}`
    if (check(page, where) && page.supersededBy !== undefined)
      errors.push(`${where} is in the page order, so it cannot be superseded.`)
  })
  let list: unknown[] = []
  if (versions !== undefined) {
    if (!Array.isArray(versions) || !versions.length)
      errors.push('Earlier page versions must be a non-empty list or none.')
    else list = versions
  }
  list.forEach((page: unknown, index) => {
    const where = `Earlier page version ${index + 1}`
    if (check(page, where) && !isSafeId(page.supersededBy))
      errors.push(`${where} needs the page that superseded it.`)
  })
  errors.push(...versionLinkErrors(pages, list))
  return errors
}

/** The `previousVersionId` and `supersededBy` links (`pageErrors`). */
function versionLinkErrors(pages: unknown[], versions: unknown[]): string[] {
  const all = new Map<string, Record<string, unknown>>()
  for (const page of [...pages, ...versions])
    if (isPlainObject(page) && isSafeId(page.id) && !all.has(page.id)) all.set(page.id, page)
  const current = new Set<string>()
  for (const page of pages) if (isPlainObject(page) && isSafeId(page.id)) current.add(page.id)
  const errors: string[] = []
  for (const page of all.values()) {
    const previous = page.previousVersionId
    if (typeof previous === 'string') {
      const version = all.get(previous)
      if (!version || current.has(previous))
        errors.push(`Page "${page.id}" names an earlier version that is not one.`)
      else if (version.supersededBy !== page.id)
        errors.push(`Page "${page.id}" names an earlier version superseded by another page.`)
    }
    const next = page.supersededBy
    if (typeof next === 'string' && !current.has(page.id as string)) {
      const successor = all.get(next)
      if (!successor) errors.push(`Earlier page version "${page.id}" is superseded by no page.`)
      else if (successor.previousVersionId !== page.id)
        errors.push(`Earlier page version "${page.id}" is not named back by the page after it.`)
    }
  }
  // Following successors from every version reaches a current page: no cycle, no dead end.
  for (const version of versions) {
    if (!isPlainObject(version) || !isSafeId(version.id)) continue
    const seen = new Set<string>()
    let id: unknown = version.id
    while (typeof id === 'string' && !current.has(id) && !seen.has(id)) {
      seen.add(id)
      id = all.get(id)?.supersededBy
    }
    if (typeof id === 'string' && current.has(id)) continue
    errors.push(
      typeof id === 'string' && seen.has(id)
        ? `Earlier page version "${version.id}" is in a cycle of versions.`
        : `Earlier page version "${version.id}" leads to no current page.`,
    )
  }
  return errors
}

/** A non-empty list of `{ id, name, … }` with unique ids and names. */
function namedListErrors(
  noun: string,
  list: unknown,
  keys: readonly string[],
  more: (item: Record<string, unknown>) => string[],
): string[] {
  if (!Array.isArray(list) || !list.length) return [`A PDF document needs at least one ${noun}.`]
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const item of list as unknown[]) {
    if (!isPlainObject(item)) {
      errors.push(`A ${noun} must be an object.`)
      continue
    }
    errors.push(...unsupported(`A ${noun}`, item, keys))
    if (!isSafeId(item.id)) errors.push(`A ${noun} needs a valid id.`)
    else if (ids.has(item.id)) errors.push(`The ${noun} id "${item.id}" is repeated.`)
    else ids.add(item.id)
    if (!isNonBlankText(item.name)) errors.push(`A ${noun} needs a name.`)
    else if (names.has(item.name.trim().toLowerCase()))
      errors.push(`The ${noun} name "${item.name}" is repeated.`)
    else names.add(item.name.trim().toLowerCase())
    errors.push(...more(item))
  }
  return errors
}

/** The errors of a list of markup statuses as a document keeps them (also a template's). */
export const markupStatusListErrors = (list: unknown): string[] =>
  namedListErrors('markup status', list, STATUS_KEYS, () => [])

/** The errors of a list of markup layers as a document keeps them (also a template's). */
export const markupLayerListErrors = (list: unknown): string[] =>
  namedListErrors('markup layer', list, LAYER_KEYS, (layer) =>
    typeof layer.visible === 'boolean' ? [] : ['A markup layer needs its visibility.'],
  )

export function isPdfDocument(value: unknown): value is PdfDocument {
  return pdfDocumentErrors(value).length === 0
}

export function validatePdfDocument(document: PdfDocument): string[] {
  return pdfDocumentErrors(document)
}
