/**
 * New PDF documents and their pages from what the reader tells about the file (PDF-1 brief, P1-f).
 * Page ids are new random ids, so they do not depend on the order of the pages. Also new
 * calibrations and measurement markups.
 */
import {
  convertObject,
  FIXED_INPUT_IDS,
  FIXED_INPUT_KEYS,
} from '../../project-records/fixed-fields'
import type { UnitFamily } from '../../units/length'
import type {
  PdfCalibration,
  PdfCalibrationSource,
  PdfMeasureFormat,
  PdfScaleRegionShape,
} from './calibration'
import {
  DEFAULT_MARKUP_LAYERS,
  DEFAULT_MARKUP_STATUSES,
  newPdfId,
  PDF_PAGE_ROTATIONS,
  PDF_SCHEMA_VERSION,
  type PdfDocument,
  type PdfPage,
  type PdfPageRotation,
} from './document'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  type PdfMarkupOfKind,
  type PdfMarkupStyle,
} from './markup'
import { defaultMarkupsListSetup } from './markups-list'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from './measurement'
import {
  fallbackMeasurementTypeId,
  defaultMeasurementTypes,
  measurementStyleInForce,
  type PdfMeasurementOverrides,
  type PdfMeasurementType,
} from './measurement-type'
import { defaultTakeoffSummarySetup } from './takeoff'
import { builtInSizeFields } from './built-in-fields'
import { pdfDocumentErrors } from './validation'

/** What the reader tells about one page of the source file. */
export interface PdfPageSource {
  /** The page of the source file, from 0. */
  sourceIndex: number
  /** Size of the unrotated page, mm (with the page's `UserUnit`). */
  widthMm: number
  heightMm: number
  /** The page's `/Rotate` in degrees; any multiple of 90, normalized here. */
  rotation: number
  /** The PDF's page label, when it has one. */
  label?: string | null
}

export interface NewPdfDocumentInput {
  assetId: string
  fileName: string
  byteLength: number
  pageCount: number
  pages: readonly PdfPageSource[]
  /** Default: the file name without its `.pdf` extension. */
  name?: string
  documentId?: string
}

/** A rotation as one of 0, 90, 180, 270; throws for one that is not a multiple of 90. */
export function normalizePageRotation(degrees: number): PdfPageRotation {
  const turned = (((Math.round(degrees) % 360) + 360) % 360) as PdfPageRotation
  if (!Number.isFinite(degrees) || degrees % 90 !== 0 || !PDF_PAGE_ROTATIONS.includes(turned))
    throw new Error(`A page rotation of ${degrees} degrees is not a multiple of 90.`)
  return turned
}

export function createPdfPages(
  sources: readonly PdfPageSource[],
  newId: () => string = newPdfId,
): PdfPage[] {
  return sources.map((source) => ({
    id: newId(),
    sourceIndex: source.sourceIndex,
    label: source.label?.trim() ? source.label : String(source.sourceIndex + 1),
    widthMm: source.widthMm,
    heightMm: source.heightMm,
    rotation: normalizePageRotation(source.rotation),
    scaleRegions: [],
  }))
}

/** The document's name from a file name: without the `.pdf` extension, never blank. */
export function pdfNameFromFileName(fileName: string): string {
  const name = fileName.replace(/\.pdf$/i, '').trim()
  return name || 'Untitled PDF'
}

/** A new, valid PDF document; throws when the input does not make one. */
export function createPdfDocument(
  input: NewPdfDocumentInput,
  newId: () => string = newPdfId,
): PdfDocument {
  const document: PdfDocument = {
    documentId: input.documentId ?? newId(),
    name: input.name?.trim() || pdfNameFromFileName(input.fileName),
    kind: 'pdf',
    pdfSchemaVersion: PDF_SCHEMA_VERSION,
    revisionId: newId(),
    parentRevisionId: null,
    source: {
      assetId: input.assetId,
      fileName: input.fileName,
      byteLength: input.byteLength,
      pageCount: input.pageCount,
    },
    pages: createPdfPages(input.pages, newId),
    records: {
      markups: [],
      groups: [],
      calibrations: [],
      measurementTypes: defaultMeasurementTypes(),
      markupsList: defaultMarkupsListSetup(),
      pageAlignments: [],
      takeoffFolders: [],
      takeoffSummary: defaultTakeoffSummarySetup(),
      takeoffViews: [],
      headerFooters: [],
      // takeoff-fields.md M5: the built-in fields.
      fields: builtInSizeFields(),
      savedScales: [],
    },
    markupStatuses: DEFAULT_MARKUP_STATUSES.map((status) => ({ ...status })),
    layers: DEFAULT_MARKUP_LAYERS.map((layer) => ({ ...layer })),
  }
  const errors = pdfDocumentErrors(document)
  if (errors.length) throw new Error(errors.join(' '))
  return document
}

/**
 * The system default format of a new scale (plan "Saved shape"): feet and inches to 1/16″ with ft²,
 * ft³ and rise in 12 for the imperial family; millimeters with m², m³ and degrees for the metric.
 */
export function defaultMeasureFormat(family: UnitFamily): PdfMeasureFormat {
  return family === 'imperial'
    ? {
        length: { units: 'imperial', imperialDenominator: 16 },
        areaUnit: 'ft2',
        areaDecimals: 2,
        volumeUnit: 'ft3',
        volumeDecimals: 2,
        angleDecimals: 1,
        slopeFormat: 'rise-12',
      }
    : {
        length: { units: 'metric' },
        areaUnit: 'm2',
        areaDecimals: 2,
        volumeUnit: 'm3',
        volumeDecimals: 2,
        angleDecimals: 1,
        slopeFormat: 'degrees',
      }
}

export interface NewCalibrationInput {
  pageId: string
  /** Absent or null: the page scale. */
  region?: PdfScaleRegionShape | null
  ratio: number
  source: PdfCalibrationSource
  format: PdfMeasureFormat
}

/** A new calibration (not yet validated against its page's other calibrations). */
export function createCalibration(
  input: NewCalibrationInput,
  newId: () => string = newPdfId,
): PdfCalibration {
  return structuredClone({
    id: newId(),
    pageId: input.pageId,
    region: input.region ?? null,
    ratio: input.ratio,
    source: input.source,
    format: input.format,
  })
}

/**
 * The subject and style in force for a measurement (system defaults → type → overrides; plan M9),
 * which a measurement markup saves in its `subject` and `style`.
 */
export function measurementSubjectAndStyle(
  type: PdfMeasurementType,
  overrides: PdfMeasurementOverrides,
): { subject: string; style: PdfMarkupStyle } {
  return {
    subject: overrides.subject ?? type.subject,
    style: measurementStyleInForce(structuredClone(type.style), structuredClone(overrides.style)),
  }
}

export interface NewMeasurementInput<K extends PdfMeasurementKind> {
  kind: K
  pageId: string
  geometry: PdfMeasurementGeometryMap[K]
  author: string
  /** Absent: the kind's Default type. */
  typeId?: string
  overrides?: PdfMeasurementOverrides
  /** Its own label text; absent: the type's. */
  label?: string
  /** ISO 8601; default now. */
  at?: string
}

/**
 * A new measurement markup of the document's type (status `none`, layer `markups`, unlocked, no
 * comments), its subject and style resolved from the type chain. Throws for an unknown type or one
 * of another kind.
 */
export function createMeasurementMarkup<K extends PdfMeasurementKind>(
  document: {
    records: Pick<PdfDocument['records'], 'measurementTypes'> &
      Partial<Pick<PdfDocument['records'], 'fields'>>
  },
  input: NewMeasurementInput<K>,
  newId: () => string = newPdfId,
): PdfMarkupOfKind<K> {
  const typeId =
    input.typeId ?? fallbackMeasurementTypeId(document.records.measurementTypes, input.kind)
  const type = document.records.measurementTypes.find((t) => t.id === typeId)
  if (!type) throw new Error(`The measurement type "${typeId}" is not in the document.`)
  if (type.kind !== input.kind)
    throw new Error(`The measurement type "${type.name}" is not a ${input.kind} type.`)
  const given = structuredClone(input.overrides ?? {})
  // Takeoff fields (schema 75): an object's own Depth, Height, Deduct or Waste is its value by hand
  // of the field of that fixed id (`FIXED_INPUT_IDS`), as an upgraded one's is, where the document
  // has that field; otherwise it stays in its overrides.
  const fieldIds = new Set((document.records.fields ?? []).map((field) => field.id))
  const moved = convertObject({ kind: input.kind, overrides: given })
  const movedValues = (moved.inputValues ?? {}) as Record<string, number>
  const fields: Record<string, number> = {}
  const kept: Record<string, unknown> = { ...(given.quantities ?? {}) }
  for (const key of FIXED_INPUT_KEYS) {
    const id = FIXED_INPUT_IDS[key]
    if (movedValues[id] === undefined || !fieldIds.has(id)) continue
    fields[id] = movedValues[id]
    delete kept[key]
  }
  const { quantities: _given, ...rest } = given
  const overrides = (
    Object.keys(kept).length ? { ...rest, quantities: kept } : rest
  ) as typeof given
  const inputValues = Object.keys(fields).length ? fields : undefined
  const at = input.at ?? new Date().toISOString()
  const markup = {
    id: newId(),
    pageId: input.pageId,
    kind: input.kind,
    geometry: structuredClone(input.geometry),
    ...measurementSubjectAndStyle(type, overrides),
    author: input.author,
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: DEFAULT_MARKUP_LAYER_ID,
    comments: [],
    createdAt: at,
    modifiedAt: at,
    locked: false,
    typeId,
    overrides,
    ...(inputValues ? { fields: inputValues } : {}),
    ...(input.label !== undefined ? { labelText: input.label } : {}),
  }
  return markup as unknown as PdfMarkupOfKind<K>
}
