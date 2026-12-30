/**
 * The Combine tool's remembered values per browser: `auxx-pdf-combine` version 1 in `localStorage`,
 * the operation (Merge, Subtract or Intersect) and Close gaps up to (paper mm, Merge only, A6). A
 * stored value of another version, or a field that is not valid, falls back to its default.
 */
import { browserStorage, readJson, writeJson } from '../../../shell/preference-values'
import { PDF_COMBINE_OPERATIONS, type PdfCombineOperation } from '../../edit/combine'

export const PDF_COMBINE_PREFERENCE_KEY = 'auxx-pdf-combine'
export const PDF_COMBINE_PREFERENCE_VERSION = 1

export interface CombineToolOptions {
  operation: PdfCombineOperation
  /** Merge only (A6): gaps up to this closed, paper mm; 0 is exact (CB9). */
  gapPaperMm: number
}

export interface PdfCombinePreference extends CombineToolOptions {
  version: typeof PDF_COMBINE_PREFERENCE_VERSION
}

export const defaultCombineToolOptions = (): CombineToolOptions => ({
  operation: 'merge',
  gapPaperMm: 0,
})

/** The valid part of a stored value over the defaults. */
export function restoreCombinePreference(value: unknown): CombineToolOptions {
  const out = defaultCombineToolOptions()
  if (!value || typeof value !== 'object') return out
  const stored = value as { version?: unknown; operation?: unknown; gapPaperMm?: unknown }
  if (stored.version !== PDF_COMBINE_PREFERENCE_VERSION) return out
  if (PDF_COMBINE_OPERATIONS.includes(stored.operation as PdfCombineOperation))
    out.operation = stored.operation as PdfCombineOperation
  if (
    typeof stored.gapPaperMm === 'number' &&
    Number.isFinite(stored.gapPaperMm) &&
    stored.gapPaperMm >= 0
  )
    out.gapPaperMm = stored.gapPaperMm
  return out
}

/** Where the tool reads and writes its options (tests pass `memoryCombineMemory`). */
export interface PdfCombineMemory {
  read(): CombineToolOptions
  write(options: CombineToolOptions): void
}

export const appCombineMemory: PdfCombineMemory = {
  read: () =>
    readJson(
      browserStorage(),
      PDF_COMBINE_PREFERENCE_KEY,
      restoreCombinePreference,
      defaultCombineToolOptions,
    ),
  write: (options) =>
    writeJson(browserStorage(), PDF_COMBINE_PREFERENCE_KEY, {
      version: PDF_COMBINE_PREFERENCE_VERSION,
      ...options,
    } satisfies PdfCombinePreference),
}

/** A memory of its own (tests). */
export function memoryCombineMemory(initial: Partial<CombineToolOptions> = {}): PdfCombineMemory {
  let saved: CombineToolOptions = { ...defaultCombineToolOptions(), ...initial }
  return {
    read: () => ({ ...saved }),
    write: (options) => {
      saved = { ...options }
    },
  }
}
