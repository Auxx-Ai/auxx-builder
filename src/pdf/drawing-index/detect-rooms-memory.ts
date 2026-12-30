/**
 * The Detect rooms and walls dialog's remembered choices per browser, as Fill area remembers its
 * bar (`auxx-pdf-fill-area`): `auxx-pdf-detect-rooms` version 2 in `localStorage`, the outputs
 * checked (Net area and Doors count by default), Close gaps up to, Split at openings up to, and per
 * output the condition chosen **by name** (conditions are per PDF: a name finds the condition of
 * that kind in the next PDF, else a new one of that name is proposed). A stored value of another
 * version, or a field that is not valid, falls back to its default.
 */
import { PDF_DETECT_ROOMS, PDF_FILL_AREA } from '../../config/pdf-policy'
import { PDF_ROOM_SPLIT } from '../../config/pdf-rooms-policy'
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import type { PdfDocument } from '../model/document'
import {
  conditionsFor,
  defaultRoomTarget,
  ROOM_OUTPUT_IDS,
  type RoomOutput,
  type RoomTarget,
  roomOutputInfo,
} from './room-review'

export const PDF_DETECT_ROOMS_PREFERENCE_KEY = 'auxx-pdf-detect-rooms'
/**
 * 2: the default outputs are Net area and Doors count (the others opt-in, after 100 Main's A2.04
 * drawn with every output was unreadable); a version 1 value keeps all but its outputs.
 */
export const PDF_DETECT_ROOMS_PREFERENCE_VERSION = 2

/** The outputs checked until the user chooses others. */
export const DEFAULT_DETECT_ROOMS_OUTPUTS: readonly RoomOutput[] = ['net', 'doors-count']

export interface DetectRoomsChoices {
  outputs: RoomOutput[]
  /** Close gaps up to this, real mm; 0 closes none. */
  gapRealMm: number
  /** Split rooms at openings up to this wide, real mm (RM3); 0 splits none. */
  maxDoorRealMm: number
  /** Per output, the name of the condition chosen and whether it was a new one. */
  conditions: Partial<Record<RoomOutput, { name: string; existing: boolean }>>
}

export const defaultDetectRoomsChoices = (): DetectRoomsChoices => ({
  outputs: [...DEFAULT_DETECT_ROOMS_OUTPUTS],
  gapRealMm: PDF_FILL_AREA.defaultGapRealMm,
  maxDoorRealMm: PDF_ROOM_SPLIT.maxDoorRealMm,
  conditions: {},
})

/**
 * A remembered length in the document's units: a default of either system (1200 mm or 4'-0" to
 * close gaps, 1800 mm or 6'-0" to split) reads as the default of the document's, so an imperial
 * document shows 4'-0", not 3'-11 1/4".
 */
export function lengthInUnits(mm: number, kind: 'gap' | 'split', imperial: boolean): number {
  const metric = kind === 'gap' ? PDF_FILL_AREA.defaultGapRealMm : PDF_ROOM_SPLIT.maxDoorRealMm
  const feet =
    kind === 'gap' ? PDF_DETECT_ROOMS.imperialGapRealMm : PDF_DETECT_ROOMS.imperialMaxDoorRealMm
  if (Math.abs(mm - metric) < 0.01 || Math.abs(mm - feet) < 0.01) return imperial ? feet : metric
  return mm
}

/** The valid part of a stored value over the defaults. */
export function restoreDetectRoomsChoices(value: unknown): DetectRoomsChoices {
  const out = defaultDetectRoomsChoices()
  if (!value || typeof value !== 'object') return out
  const stored = value as Partial<DetectRoomsChoices> & { version?: unknown }
  if (stored.version !== PDF_DETECT_ROOMS_PREFERENCE_VERSION && stored.version !== 1) return out
  const length = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  if (stored.version === PDF_DETECT_ROOMS_PREFERENCE_VERSION && Array.isArray(stored.outputs))
    out.outputs = ROOM_OUTPUT_IDS.filter((id) => (stored.outputs as unknown[]).includes(id))
  if (length(stored.gapRealMm)) out.gapRealMm = stored.gapRealMm!
  if (length(stored.maxDoorRealMm)) out.maxDoorRealMm = stored.maxDoorRealMm!
  if (stored.conditions && typeof stored.conditions === 'object')
    for (const id of ROOM_OUTPUT_IDS) {
      const item = (stored.conditions as Record<string, unknown>)[id] as
        | { name?: unknown; existing?: unknown }
        | undefined
      if (item && typeof item.name === 'string' && item.name.trim())
        out.conditions[id] = { name: item.name, existing: item.existing === true }
    }
  return out
}

export interface DetectRoomsMemory {
  read(): DetectRoomsChoices
  write(choices: DetectRoomsChoices): void
}

export const appDetectRoomsMemory: DetectRoomsMemory = {
  read: () =>
    readJson(
      browserStorage(),
      PDF_DETECT_ROOMS_PREFERENCE_KEY,
      restoreDetectRoomsChoices,
      defaultDetectRoomsChoices,
    ),
  write: (choices) =>
    writeJson(browserStorage(), PDF_DETECT_ROOMS_PREFERENCE_KEY, {
      version: PDF_DETECT_ROOMS_PREFERENCE_VERSION,
      ...choices,
    }),
}

/** A memory of its own (tests). */
export function memoryDetectRoomsMemory(
  initial: Partial<DetectRoomsChoices> = {},
): DetectRoomsMemory {
  let saved: DetectRoomsChoices = { ...defaultDetectRoomsChoices(), ...initial }
  return {
    read: () => structuredClone(saved),
    write: (choices) => {
      saved = structuredClone(choices)
    },
  }
}

/**
 * The targets of `choices` in `document`: a remembered existing condition found by name and kind,
 * a remembered new name, else the default (`defaultRoomTarget`).
 */
export function targetsOfChoices(
  document: Pick<PdfDocument, 'records'> | null,
  choices: DetectRoomsChoices,
): Record<RoomOutput, RoomTarget> {
  const out = {} as Record<RoomOutput, RoomTarget>
  for (const id of ROOM_OUTPUT_IDS) {
    const remembered = choices.conditions[id]
    const kind = roomOutputInfo(id).kind
    const found = remembered
      ? conditionsFor(document, kind).find(
          (type) => type.name.trim().toLowerCase() === remembered.name.trim().toLowerCase(),
        )
      : null
    out[id] = found
      ? { conditionId: found.id }
      : remembered && !remembered.existing
        ? { newName: remembered.name }
        : defaultRoomTarget(document, id)
  }
  return out
}

/** The choices' condition names of `targets` in `document` (what is remembered). */
export function choicesOfTargets(
  document: Pick<PdfDocument, 'records'> | null,
  targets: Readonly<Partial<Record<RoomOutput, RoomTarget>>>,
): DetectRoomsChoices['conditions'] {
  const out: DetectRoomsChoices['conditions'] = {}
  for (const id of ROOM_OUTPUT_IDS) {
    const target = targets[id]
    if (!target) continue
    if ('newName' in target) out[id] = { name: target.newName, existing: false }
    else {
      const type = document?.records.measurementTypes.find((t) => t.id === target.conditionId)
      if (type) out[id] = { name: type.name, existing: true }
    }
  }
  return out
}
