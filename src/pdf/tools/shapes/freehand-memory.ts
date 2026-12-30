/**
 * The pen's and highlighter's Smoothing per browser: `auxx-pdf-freehand` version 1 in
 * `localStorage`, one slider value (0 to 100) per tool. Not saved in the document, not part of the
 * markup style or markup types. A stored value of another version, or a value that is not a number
 * from 0 to 100, falls back to its default (PS2).
 */
import { PDF_FREEHAND } from '../../../config/pdf-policy'
import { browserStorage, readJson, writeJson } from '../../../shell/preference-values'

export const PDF_FREEHAND_PREFERENCE_KEY = 'auxx-pdf-freehand'
export const PDF_FREEHAND_PREFERENCE_VERSION = 1

/** The tools with a Smoothing slider. */
export type FreehandSmoothingKind = 'pen' | 'highlighter'

/** The slider value per tool, 0 to 100. */
export type FreehandSmoothing = Record<FreehandSmoothingKind, number>

export interface PdfFreehandPreference {
  version: typeof PDF_FREEHAND_PREFERENCE_VERSION
  smoothing: FreehandSmoothing
}

export const defaultFreehandSmoothing = (): FreehandSmoothing => ({
  ...PDF_FREEHAND.defaultSmoothing,
})

/** A slider value as kept: a whole number from 0 to 100, or null when `value` is none. */
export function freehandSmoothingValue(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 100)
    return null
  return Math.round(number)
}

/** The valid part of a stored value over the defaults. */
export function restoreFreehandPreference(value: unknown): FreehandSmoothing {
  const out = defaultFreehandSmoothing()
  if (!value || typeof value !== 'object') return out
  const stored = value as { version?: unknown; smoothing?: unknown }
  if (stored.version !== PDF_FREEHAND_PREFERENCE_VERSION) return out
  if (!stored.smoothing || typeof stored.smoothing !== 'object') return out
  const smoothing = stored.smoothing as Partial<Record<FreehandSmoothingKind, unknown>>
  for (const kind of ['pen', 'highlighter'] as const) {
    const kept = freehandSmoothingValue(smoothing[kind])
    if (kept !== null) out[kind] = kept
  }
  return out
}

/** Where the pen and highlighter read and write their Smoothing (tests pass `memoryFreehandMemory`). */
export interface PdfFreehandMemory {
  read(kind: FreehandSmoothingKind): number
  write(kind: FreehandSmoothingKind, smoothing: number): void
}

const readStoredSmoothing = () =>
  readJson(
    browserStorage(),
    PDF_FREEHAND_PREFERENCE_KEY,
    restoreFreehandPreference,
    defaultFreehandSmoothing,
  )

export const appFreehandMemory: PdfFreehandMemory = {
  read: (kind) => readStoredSmoothing()[kind],
  write: (kind, smoothing) =>
    writeJson(browserStorage(), PDF_FREEHAND_PREFERENCE_KEY, {
      version: PDF_FREEHAND_PREFERENCE_VERSION,
      smoothing: { ...readStoredSmoothing(), [kind]: smoothing },
    } satisfies PdfFreehandPreference),
}

/** A memory of its own (tests). */
export function memoryFreehandMemory(initial: Partial<FreehandSmoothing> = {}): PdfFreehandMemory {
  const saved: FreehandSmoothing = { ...defaultFreehandSmoothing(), ...initial }
  return {
    read: (kind) => saved[kind],
    write: (kind, smoothing) => {
      saved[kind] = smoothing
    },
  }
}
