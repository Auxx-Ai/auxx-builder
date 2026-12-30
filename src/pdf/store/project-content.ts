/**
 * A project sheet's records between the storage and a view:
 *
 * - **Stored without subject and style** (SH10): a measurement names its condition, so
 *   `stripSheetMarkup` drops its `subject` and the chain's style fields before the records are kept
 *   or saved, and `settleSheetRecords` resolves them from the condition when the sheet enters a view
 *   (`materializeMeasurement`, as every type command does in a single PDF). Other kinds keep theirs.
 * - **Read and upgraded** (`readSheetRecords`, the persistence's `SheetRecordsContentReader`): a sheet
 *   written in a supported earlier PDF schema is upgraded on the PDF chain (`PDF_CHAIN`) when it is
 *   read, not by rewriting every sheet; an older or newer one is refused.
 * - **Lazy cascades applied before a view** (`settleSheetRecords`): `markup-validation.ts` refuses an
 *   unknown status, layer, condition, zone set or custom column, so a sheet read under a newer setup
 *   gets the fallbacks a reader would apply: a dangling layer or status becomes the default, a
 *   measurement of a deleted condition falls back to its kind's, a zone of a deleted set and values
 *   of deleted columns and properties go, a zone loses the values of fields that are gone (and goes
 *   with none left), and the category and field references are kept as `reconcile` keeps them
 *   (`keepFieldReferences`). The result is memoized per setup and content object.
 *
 * Pure.
 */
import { markupTypeById, materializeMarkupType } from '../model/markup-type'
import type { SheetRecords } from '../../persistence/project-sheet-storage'
import { isMeasurementMarkup, materializeMeasurement } from '../commands/measurement-types'
import { keepFieldReferences } from '../commands/reconcile'
import { isBuiltInFieldId } from '../model/field'
import { MEASUREMENT_STYLE_FIELDS } from '../measure/chain'
import type { PdfCalibration } from '../model/calibration'
import { PDF_SCHEMA_VERSION, type PdfDocument } from '../model/document'
import type { PdfMarkupGroup } from '../model/group'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  type PdfMarkup,
  type PdfMarkupStyle,
} from '../model/markup'
import { fallbackMeasurementTypeId } from '../model/measurement-type'
import { upgradePdfDocument } from '../model/serialization'
import type { ProjectSheetContent, ProjectSheetSetup } from './project-types'

/** A sheet's records as a view holds them: measurements with their resolved subject and style. */
export interface SettledSheetRecords {
  markups: PdfMarkup[]
  groups: PdfMarkupGroup[]
  calibrations: PdfCalibration[]
}

const STYLE_FIELDS = new Set<string>(MEASUREMENT_STYLE_FIELDS)

/**
 * `markup` as stored (SH10): a measurement without `subject` and without the style fields its
 * condition gives (a font or other field it carries stays); any other kind as it is.
 */
export function stripSheetMarkup(markup: PdfMarkup): PdfMarkup {
  if (!isMeasurementMarkup(markup)) return markup
  const { subject: _subject, style, ...rest } = markup as PdfMarkup & { style?: PdfMarkupStyle }
  const own = style
    ? Object.fromEntries(Object.entries(style).filter(([key]) => !STYLE_FIELDS.has(key)))
    : {}
  return (Object.keys(own).length ? { ...rest, style: own } : rest) as unknown as PdfMarkup
}

/** Records as stored: measurements stripped (`stripSheetMarkup`), unchanged ones the same objects. */
export function stripSheetRecords(
  records: SettledSheetRecords,
  setupRevision: number,
): ProjectSheetContent {
  return {
    setupRevision,
    markups: records.markups.map(stripSheetMarkup),
    groups: records.groups,
    calibrations: records.calibrations,
  }
}

/** An empty sheet (no stored records yet). */
export const emptySheetContent = (setupRevision = 0): ProjectSheetContent => ({
  setupRevision,
  markups: [],
  groups: [],
  calibrations: [],
})

// ── Reading stored records ─────────────────────────────────────────────────────────────────────

/** The setup lists an upgrade step may read, empty: a sheet's records travel without the setup. */
const UPGRADE_ENVELOPE = {
  kind: 'pdf',
  pages: [],
  markupStatuses: [],
  layers: [],
}

/**
 * Stored records as the store's content, upgraded from their PDF schema on the PDF chain (run on an
 * envelope holding only these records), or refused: an unsupported schema, a step that refuses.
 * Content checks against the setup come when the sheet enters a view.
 */
export function readSheetRecords(
  stored: Pick<SheetRecords, 'pdfSchemaVersion' | 'setupRevision' | 'markups' | 'groups'> &
    Pick<SheetRecords, 'calibrations'>,
): { ok: true; content: ProjectSheetContent } | { ok: false; errors: string[] } {
  const upgraded = upgradePdfDocument({
    ...UPGRADE_ENVELOPE,
    pdfSchemaVersion: stored.pdfSchemaVersion,
    records: { markups: stored.markups, groups: stored.groups, calibrations: stored.calibrations },
  })
  if (upgraded.status === 'refused') return { ok: false, errors: upgraded.errors }
  const records = upgraded.document.records as Record<string, unknown>
  const list = (key: string) => (Array.isArray(records[key]) ? (records[key] as never[]) : [])
  return {
    ok: true,
    content: {
      setupRevision: stored.setupRevision,
      markups: list('markups'),
      groups: list('groups'),
      calibrations: list('calibrations'),
    },
  }
}

/**
 * The persistence's `SheetRecordsContentReader` (`project-sheet-storage.ts`): stored records upgraded
 * to the current PDF schema, subject and style still unresolved (they are resolved per view).
 */
export function sheetRecordsContentReader(
  records: SheetRecords,
):
  | { ok: true; records: SheetRecords<PdfMarkup, PdfMarkupGroup, PdfCalibration> }
  | { ok: false; errors: string[] } {
  const read = readSheetRecords(records)
  if (!read.ok) return read
  return {
    ok: true,
    records: {
      ...records,
      pdfSchemaVersion: PDF_SCHEMA_VERSION,
      markups: read.content.markups,
      groups: read.content.groups,
      calibrations: read.content.calibrations,
    },
  }
}

// ── Settling: lazy cascades and resolved subject and style ─────────────────────────────────────

const settled = new WeakMap<ProjectSheetSetup, WeakMap<ProjectSheetContent, SettledSheetRecords>>()

/** What a markup may name, read once per setup. */
interface SetupNames {
  layers: ReadonlySet<string>
  statuses: ReadonlySet<string>
  defaultLayer: string
  defaultStatus: string
  types: ReadonlyMap<string, string>
  /** The project's field ids, built-ins aside. */
  fields: ReadonlySet<string>
  columns: ReadonlySet<string>
}
const namesCache = new WeakMap<ProjectSheetSetup, SetupNames>()
function namesOf(setup: ProjectSheetSetup): SetupNames {
  let names = namesCache.get(setup)
  if (names) return names
  const layers = new Set(setup.layers.map((layer) => layer.id))
  const statuses = new Set(setup.markupStatuses.map((status) => status.id))
  names = {
    layers,
    statuses,
    defaultLayer: layers.has(DEFAULT_MARKUP_LAYER_ID)
      ? DEFAULT_MARKUP_LAYER_ID
      : (setup.layers[0]?.id ?? DEFAULT_MARKUP_LAYER_ID),
    defaultStatus: statuses.has(DEFAULT_MARKUP_STATUS_ID)
      ? DEFAULT_MARKUP_STATUS_ID
      : (setup.markupStatuses[0]?.id ?? DEFAULT_MARKUP_STATUS_ID),
    types: new Map(setup.records.measurementTypes.map((type) => [type.id, type.kind])),
    fields: new Set((setup.records.fields ?? []).map((field) => field.id)),
    columns: new Set(setup.records.markupsList.customColumns.map((column) => column.id)),
  }
  namesCache.set(setup, names)
  return names
}

/** `markup` with the lazy cascades' fallbacks (a copy when anything changes), or null: it goes. */
function settledMarkup(
  markup: PdfMarkup,
  names: SetupNames,
  setup: ProjectSheetSetup,
  groups: ReadonlySet<string>,
): PdfMarkup | null {
  let next: Record<string, unknown> | null = null
  const edit = () => (next ??= { ...markup })
  if (markup.kind === 'zone') {
    // takeoff-fields.md F12: a zone loses its values of fields that are gone; with none left it
    // goes, as a zone gives at least one.
    const held = Object.entries(markup.zoneFields ?? {})
    const kept = held.filter(([fieldId]) => names.fields.has(fieldId) || isBuiltInFieldId(fieldId))
    if (!kept.length) return null
    if (kept.length !== held.length) edit().zoneFields = Object.fromEntries(kept)
  }
  if (!names.layers.has(markup.layerId)) edit().layerId = names.defaultLayer
  if (!names.statuses.has(markup.statusId)) edit().statusId = names.defaultStatus
  if (markup.groupId !== undefined && !groups.has(markup.groupId)) delete edit().groupId
  if (
    markup.customValues &&
    Object.keys(markup.customValues).some((id) => !names.columns.has(id))
  ) {
    const values = Object.fromEntries(
      Object.entries(markup.customValues).filter(([id]) => names.columns.has(id)),
    )
    if (Object.keys(values).length) edit().customValues = values
    else delete edit().customValues
  }
  if (isMeasurementMarkup(markup) && names.types.get(markup.typeId) !== markup.kind)
    edit().typeId = fallbackMeasurementTypeId(setup.records.measurementTypes, markup.kind)
  // A markup type the setup no longer has leaves the markup untyped with its look (schema 43).
  if (
    markup.markupTypeId !== undefined &&
    !markupTypeById(setup.records, markup.markupTypeId, markup.kind)
  ) {
    delete edit().markupTypeId
    delete edit().ownStyle
  }
  return (next ?? markup) as PdfMarkup
}

/** By setup and record, the measurement `settleSheetRecords` made of it. */
const settledCopies = new WeakMap<ProjectSheetSetup, WeakMap<PdfMarkup, PdfMarkup>>()

/**
 * `content` as a view holds it under `setup` (memoized per setup and content object; never change
 * what it gives): the lazy cascades' fallbacks applied, measurements with the subject and style of
 * their condition, every record a new or the stored object.
 */
export function settleSheetRecords(
  setup: ProjectSheetSetup,
  content: ProjectSheetContent,
): SettledSheetRecords {
  let bySetup = settled.get(setup)
  const cached = bySetup?.get(content)
  if (cached) return cached
  const names = namesOf(setup)
  const groups = new Set(content.groups.map((group) => group.id))
  const markups = content.markups.flatMap((markup) => {
    const next = settledMarkup(markup, names, setup, groups)
    return next ? [next] : []
  })
  // The field references `reconcile` keeps (on copies: `keepFieldReferences` replaces a markup it
  // changes in the list, and a valid setup's types need no change).
  const document = { records: { ...setup.records, markups } } as unknown as PdfDocument
  keepFieldReferences(document)
  let copies = settledCopies.get(setup)
  const resolved = document.records.markups.map((markup) => {
    if (markup.markupTypeId !== undefined) {
      const type = markupTypeById(setup.records, markup.markupTypeId, markup.kind)
      if (!type) return markup
      const copy = structuredClone(markup)
      return materializeMarkupType(copy, type) ? copy : markup
    }
    if (!isMeasurementMarkup(markup)) return markup
    // A measurement's copy reads its record and the setup: an edit to a sheet keeps the copies of
    // its other records, so what is kept per record stays (`category-panel-scan.ts`).
    const known = copies?.get(markup)
    if (known) return known
    const copy = { ...markup }
    materializeMeasurement(document, copy)
    if (!copies) settledCopies.set(setup, (copies = new WeakMap()))
    copies.set(markup, copy as PdfMarkup)
    return copy as PdfMarkup
  })
  const result: SettledSheetRecords = {
    markups: resolved,
    groups: content.groups,
    calibrations: content.calibrations,
  }
  if (!bySetup) settled.set(setup, (bySetup = new WeakMap()))
  bySetup.set(content, result)
  return result
}
