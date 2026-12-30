/**
 * The last measurement type used per kind and document (PDF-3 brief, decision 12): a measure tool
 * starts with the type its kind last used in this document, kept per browser in `localStorage`
 * (`auxx-pdf-measure-types`, version 1). It replaces PDF-2's remembered style for the measurement
 * kinds. A remembered type that is gone, or of another kind, falls back to the kind's Default type.
 * Also the Kind the Measure tool (`DI`) last measured, per browser.
 *
 * Shared by every measure tool: the dimension kinds here (P3-i) and the chain and count tools
 * (P3-j) read and write it through `PdfMeasureTypeMemory`.
 */
import { browserStorage, readJson, writeJson } from '../../../../shell/preference-values'
import type { PdfDocument } from '../../../model/document'
import {
  PDF_DIMENSION_MEASUREMENT_KINDS,
  PDF_MEASUREMENT_KINDS,
  type PdfMeasurementKind,
} from '../../../model/measurement'
import { fallbackMeasurementTypeId } from '../../../model/measurement-type'

export const PDF_MEASURE_TYPES_KEY = 'auxx-pdf-measure-types'
export const PDF_MEASURE_TYPES_VERSION = 1

/** The dimension kinds of the Measure tool (`DI`). */
export type PdfDimensionMeasureKind = (typeof PDF_DIMENSION_MEASUREMENT_KINDS)[number]

export interface StoredMeasureTypes {
  version: typeof PDF_MEASURE_TYPES_VERSION
  /** Document id → kind → type id. */
  documents: Record<string, Partial<Record<PdfMeasurementKind, string>>>
  /** The Kind `DI` last measured. */
  lastDimensionKind?: PdfDimensionMeasureKind
}

const empty = (): StoredMeasureTypes => ({ version: PDF_MEASURE_TYPES_VERSION, documents: {} })

const isKind = (value: unknown): value is PdfMeasurementKind =>
  (PDF_MEASUREMENT_KINDS as readonly unknown[]).includes(value)

export const isDimensionMeasureKind = (value: unknown): value is PdfDimensionMeasureKind =>
  (PDF_DIMENSION_MEASUREMENT_KINDS as readonly unknown[]).includes(value)

/** The valid part of a stored value; anything else is dropped. */
export function restoreMeasureTypes(value: unknown): StoredMeasureTypes {
  const out = empty()
  if (!value || typeof value !== 'object') return out
  const stored = value as Partial<StoredMeasureTypes>
  if (stored.version !== PDF_MEASURE_TYPES_VERSION) return out
  if (stored.documents && typeof stored.documents === 'object')
    for (const [documentId, kinds] of Object.entries(stored.documents)) {
      if (!kinds || typeof kinds !== 'object') continue
      const kept: Partial<Record<PdfMeasurementKind, string>> = {}
      for (const [kind, typeId] of Object.entries(kinds))
        if (isKind(kind) && typeof typeId === 'string' && typeId) kept[kind] = typeId
      if (Object.keys(kept).length) out.documents[documentId] = kept
    }
  if (isDimensionMeasureKind(stored.lastDimensionKind))
    out.lastDimensionKind = stored.lastDimensionKind
  return out
}

/** Where the measure tools keep the last type per kind and document, and `DI`'s last Kind. */
export interface PdfMeasureTypeMemory {
  /** The remembered type id, or null. */
  read(documentId: string, kind: PdfMeasurementKind): string | null
  write(documentId: string, kind: PdfMeasurementKind, typeId: string): void
  lastDimensionKind(): PdfDimensionMeasureKind | null
  rememberDimensionKind(kind: PdfDimensionMeasureKind): void
}

/** The memory in `storage` (default the browser's `localStorage`). */
export function storageMeasureTypeMemory(
  storage: () => Pick<Storage, 'getItem' | 'setItem'> = browserStorage,
): PdfMeasureTypeMemory {
  const load = () => readJson(storage(), PDF_MEASURE_TYPES_KEY, restoreMeasureTypes, empty)
  return {
    read: (documentId, kind) => load().documents[documentId]?.[kind] ?? null,
    write: (documentId, kind, typeId) => {
      const stored = load()
      stored.documents[documentId] = { ...stored.documents[documentId], [kind]: typeId }
      writeJson(storage(), PDF_MEASURE_TYPES_KEY, stored)
    },
    lastDimensionKind: () => load().lastDimensionKind ?? null,
    rememberDimensionKind: (kind) => {
      const stored = load()
      stored.lastDimensionKind = kind
      writeJson(storage(), PDF_MEASURE_TYPES_KEY, stored)
    },
  }
}

/** The app's memory (`localStorage`). */
export const appMeasureTypeMemory: PdfMeasureTypeMemory = storageMeasureTypeMemory()

/** A memory in a plain object (tests). */
export function memoryMeasureTypeMemory(seed?: Partial<StoredMeasureTypes>): PdfMeasureTypeMemory {
  const stored: StoredMeasureTypes = { ...empty(), ...structuredClone(seed ?? {}) }
  return {
    read: (documentId, kind) => stored.documents[documentId]?.[kind] ?? null,
    write: (documentId, kind, typeId) => {
      stored.documents[documentId] = { ...stored.documents[documentId], [kind]: typeId }
    },
    lastDimensionKind: () => stored.lastDimensionKind ?? null,
    rememberDimensionKind: (kind) => {
      stored.lastDimensionKind = kind
    },
  }
}

/** Whether `typeId` names a type of `kind` in the document. */
export const isTypeOfKind = (
  document: Pick<PdfDocument, 'records'>,
  kind: PdfMeasurementKind,
  typeId: string | null | undefined,
): typeId is string =>
  !!typeId &&
  document.records.measurementTypes.some((type) => type.id === typeId && type.kind === kind)

/** The type a new measurement of `kind` takes: the remembered one if it still exists, else the fallback. */
export function measureToolTypeId(
  document: Pick<PdfDocument, 'documentId' | 'records'>,
  kind: PdfMeasurementKind,
  memory: PdfMeasureTypeMemory,
): string {
  const remembered = memory.read(document.documentId, kind)
  return isTypeOfKind(document, kind, remembered)
    ? remembered
    : fallbackMeasurementTypeId(document.records.measurementTypes, kind)
}
