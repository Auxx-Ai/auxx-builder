/**
 * Fill area's remembered values per browser: `auxx-pdf-fill-area` version 1 in `localStorage`, the
 * gap size, the door width split at necks (a value saved before it had none and takes the default,
 * so the version stays), the switches, the hole size and the Output. Measure to is the condition's
 * (saved on it), not remembered here. A stored value of another version, or a field that is not
 * valid, falls back to its default.
 */
import { PDF_FILL_ROOMS } from '../../../config/pdf-fill-rooms-policy'
import { PDF_FILL_AREA } from '../../../config/pdf-policy'
import { PDF_ROOM_SPLIT } from '../../../config/pdf-rooms-policy'
import { browserStorage, readJson, writeJson } from '../../../shell/preference-values'

export const PDF_FILL_AREA_PREFERENCE_KEY = 'auxx-pdf-fill-area'
export const PDF_FILL_AREA_PREFERENCE_VERSION = 1

/** What Finish creates (F10). */
export type FillAreaOutput = 'area' | 'perimeter' | 'zone'
export const FILL_AREA_OUTPUTS: readonly FillAreaOutput[] = ['area', 'perimeter', 'zone']

/** The session's options the bar sets. */
export interface FillAreaOptions {
  /** Close gaps up to this, real mm; 0 closes none. */
  gapRealMm: number
  /** Split rooms at openings up to this wide, real mm; 0 splits none. */
  maxDoorRealMm: number
  columnsAsHoles: boolean
  /** Columns as holes up to this, real mm². */
  maxHoleRealMm2: number
  roomNames: boolean
  merge: boolean
  /** Null: the active condition's kind when it is an area condition, else Area (F10). */
  output: FillAreaOutput | null
}

export interface PdfFillAreaPreference extends FillAreaOptions {
  version: typeof PDF_FILL_AREA_PREFERENCE_VERSION
}

export const defaultFillAreaOptions = (): FillAreaOptions => ({
  gapRealMm: PDF_FILL_AREA.defaultGapRealMm,
  maxDoorRealMm: PDF_ROOM_SPLIT.maxDoorRealMm,
  columnsAsHoles: true,
  maxHoleRealMm2: PDF_FILL_ROOMS.maxColumnHoleRealMm2,
  roomNames: true,
  merge: false,
  output: null,
})

/** The valid part of a stored value over the defaults. */
export function restoreFillAreaPreference(value: unknown): FillAreaOptions {
  const out = defaultFillAreaOptions()
  if (!value || typeof value !== 'object') return out
  const stored = value as Partial<PdfFillAreaPreference>
  if (stored.version !== PDF_FILL_AREA_PREFERENCE_VERSION) return out
  const length = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  if (length(stored.gapRealMm)) out.gapRealMm = stored.gapRealMm!
  if (length(stored.maxDoorRealMm)) out.maxDoorRealMm = stored.maxDoorRealMm!
  if (typeof stored.columnsAsHoles === 'boolean') out.columnsAsHoles = stored.columnsAsHoles
  if (length(stored.maxHoleRealMm2) && stored.maxHoleRealMm2! > 0)
    out.maxHoleRealMm2 = stored.maxHoleRealMm2!
  if (typeof stored.roomNames === 'boolean') out.roomNames = stored.roomNames
  if (typeof stored.merge === 'boolean') out.merge = stored.merge
  if (stored.output === null || FILL_AREA_OUTPUTS.includes(stored.output as FillAreaOutput))
    out.output = stored.output ?? null
  return out
}

/** Where the session reads and writes its options (tests pass `memoryFillAreaMemory`). */
export interface PdfFillAreaMemory {
  read(): FillAreaOptions
  write(options: FillAreaOptions): void
}

export const appFillAreaMemory: PdfFillAreaMemory = {
  read: () =>
    readJson(
      browserStorage(),
      PDF_FILL_AREA_PREFERENCE_KEY,
      restoreFillAreaPreference,
      defaultFillAreaOptions,
    ),
  write: (options) =>
    writeJson(browserStorage(), PDF_FILL_AREA_PREFERENCE_KEY, {
      version: PDF_FILL_AREA_PREFERENCE_VERSION,
      ...options,
    } satisfies PdfFillAreaPreference),
}

/** A memory of its own (tests). */
export function memoryFillAreaMemory(initial: Partial<FillAreaOptions> = {}): PdfFillAreaMemory {
  let saved: FillAreaOptions = { ...defaultFillAreaOptions(), ...initial }
  return {
    read: () => ({ ...saved }),
    write: (options) => {
      saved = { ...options }
    },
  }
}
