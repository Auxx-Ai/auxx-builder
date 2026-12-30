/**
 * Saved color palettes (decisions C3): one shape for the palettes a design or PDF document carries
 * (`colorPalettes`, present only with at least one) and the user's personal palettes in the color
 * popover's store. Nothing refers to a palette entry: picking one copies its hex, so editing or
 * deleting a palette never changes an item.
 *
 * `paletteListErrors` validates a saved list atomically; `applyPaletteCommand` is the one pure edit
 * both apps' commands and the personal store use. It returns a new list and throws an `Error` with
 * the refusal's message, so a refused command leaves everything as it was.
 *
 * No duplicates: a palette holds a color once (`samePaletteColor`) and the palettes of one place (a
 * document, or the user's Global list) have different names (`samePaletteName`). Every command
 * refuses a new duplicate; `paletteDuplicates` reports them. Lists saved before the rule may hold
 * duplicates, so `paletteListErrors` tolerates them on read (no schema step, nothing rewritten):
 * they show as saved and the next edit cannot add another.
 *
 * It lives in `src/config`, beside its limits (`color-picker-policy.ts`), and not in `src/model`,
 * so the house color popover (`src/ui/color-popover/`) stays design-free and the Estimator chunk
 * can load it; the model cannot import `src/ui` (`domain-not-scene-or-ui`). It reads only the
 * shared predicates of `src/model/validation.ts`. `src/model/color-palette.ts` re-exports it for
 * the builder and the PDF app.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'
import { COLOR_PICKER } from './color-picker-policy'

export interface PaletteColor {
  /** Lowercase `#rrggbb`. */
  color: string
  /** Shown as the swatch's tooltip and in the field's trigger (C8). */
  name?: string
}

export interface ColorPalette {
  id: string
  name: string
  colors: PaletteColor[]
}

const PALETTE_KEYS = keysOf<ColorPalette>()(['id', 'name', 'colors'])
const COLOR_KEYS = keysOf<PaletteColor>()(['color', 'name'])

/** Whether `value` is a saved lowercase `#rrggbb`. */
export const isPaletteHex = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)

/** The errors that make `value` an invalid saved palette list; empty when valid. */
export function paletteListErrors(value: unknown, where = 'Color palettes'): string[] {
  if (!Array.isArray(value)) return [`${where} must be a list.`]
  const errors: string[] = []
  if (!value.length) errors.push(`${where} are saved only when there is at least one.`)
  if (value.length > COLOR_PICKER.maxPalettes)
    errors.push(`${where} hold at most ${COLOR_PICKER.maxPalettes} palettes.`)
  const ids = new Set<string>()
  value.forEach((palette: unknown, index) => {
    const at = `${where}: palette ${index + 1}`
    if (!isPlainObject(palette)) {
      errors.push(`${at} must be an object.`)
      return
    }
    for (const key of unsupportedKeys(palette, PALETTE_KEYS))
      errors.push(`${at} has an unsupported field "${key}".`)
    if (!isSafeId(palette.id)) errors.push(`${at} needs a valid id.`)
    else if (ids.has(palette.id)) errors.push(`${at} repeats the id "${palette.id}".`)
    else ids.add(palette.id)
    if (!isSavedName(palette.name)) errors.push(`${at} needs a name.`)
    if (!Array.isArray(palette.colors)) {
      errors.push(`${at} needs a color list.`)
      return
    }
    if (palette.colors.length > COLOR_PICKER.maxColorsPerPalette)
      errors.push(`${at} holds at most ${COLOR_PICKER.maxColorsPerPalette} colors.`)
    palette.colors.forEach((entry: unknown, colorIndex) => {
      const colorAt = `${at}, color ${colorIndex + 1}`
      if (!isPlainObject(entry)) {
        errors.push(`${colorAt} must be an object.`)
        return
      }
      for (const key of unsupportedKeys(entry, COLOR_KEYS))
        errors.push(`${colorAt} has an unsupported field "${key}".`)
      if (!isPaletteHex(entry.color)) errors.push(`${colorAt} must be a lowercase #rrggbb.`)
      if (entry.name !== undefined && !isSavedName(entry.name))
        errors.push(`${colorAt} has a blank or untrimmed name.`)
    })
  })
  return errors
}

/** Whether two palette colors are the same color (lowercase `#rrggbb` compare). */
export const samePaletteColor = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase()

/** Whether two palette names are the same name (trimmed, case-insensitive). */
export const samePaletteName = (a: string, b: string): boolean =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()

/**
 * The duplicates of a palette list: repeated names and, per palette, repeated colors. Saved lists
 * from before the rule may hold some (tolerated on read); commands never add one.
 */
export function paletteDuplicates(palettes: readonly ColorPalette[]): string[] {
  const found: string[] = []
  palettes.forEach((palette, index) => {
    if (palettes.slice(0, index).some((other) => samePaletteName(other.name, palette.name)))
      found.push(`The name "${palette.name}" is used by more than one palette.`)
    palette.colors.forEach((entry, at) => {
      if (palette.colors.slice(0, at).some((other) => samePaletteColor(other.color, entry.color)))
        found.push(`"${palette.name}" holds ${entry.color.toLowerCase()} more than once.`)
    })
  })
  return found
}

/** A saved name: trimmed, not blank, within the length limit. */
const isSavedName = (value: unknown): value is string =>
  isNonBlankText(value) && value === value.trim() && value.length <= COLOR_PICKER.maxNameLength

/**
 * One edit of a palette list. Colors are addressed by their index (a list saved before the
 * no-duplicates rule may still hold one color twice).
 */
export type PaletteCommand =
  | { kind: 'create'; id: string; name: string; colors: readonly PaletteColor[] }
  | { kind: 'rename'; paletteId: string; name: string }
  | { kind: 'delete'; paletteId: string }
  | { kind: 'add-color'; paletteId: string; color: string; name?: string }
  | { kind: 'remove-color'; paletteId: string; index: number }
  | { kind: 'rename-color'; paletteId: string; index: number; name: string }
  | { kind: 'move-color'; paletteId: string; index: number; by: -1 | 1 }

export const PALETTE_MESSAGES = Object.freeze({
  missing: 'This palette no longer exists.',
  missingColor: 'This color is no longer in the palette.',
  blankName: 'A palette needs a name.',
  badColor: 'A palette color must be a #rrggbb color.',
  tooManyPalettes: `There can be at most ${COLOR_PICKER.maxPalettes} palettes here.`,
  tooManyColors: `A palette holds at most ${COLOR_PICKER.maxColorsPerPalette} colors.`,
  duplicateId: 'A palette with this id already exists.',
  duplicateColor: 'This color is already in the palette.',
  duplicateName: 'A palette with this name already exists here.',
})

const fail = (message: string): never => {
  throw new Error(message)
}

/** A trimmed name cut at the length limit; refuses a blank one. */
export function paletteName(name: string): string {
  const trimmed = name.trim().slice(0, COLOR_PICKER.maxNameLength).trim()
  return trimmed || fail(PALETTE_MESSAGES.blankName)
}

/** A color's saved form: lowercase hex, the name trimmed and left out when blank. */
function paletteColor(color: string, name?: string): PaletteColor {
  const hex = color.toLowerCase()
  if (!isPaletteHex(hex)) fail(PALETTE_MESSAGES.badColor)
  const trimmed = name?.trim().slice(0, COLOR_PICKER.maxNameLength).trim()
  return trimmed ? { color: hex, name: trimmed } : { color: hex }
}

/**
 * `palettes` with `command` applied, as a new list (the input and its palettes are not changed);
 * throws an `Error` with the refusal. A command that changes nothing returns an equal copy.
 */
export function applyPaletteCommand(
  palettes: readonly ColorPalette[],
  command: PaletteCommand,
): ColorPalette[] {
  const list = palettes.map((palette) => ({
    ...palette,
    colors: palette.colors.map((entry) => ({ ...entry })),
  }))
  if (command.kind === 'create') {
    if (list.length >= COLOR_PICKER.maxPalettes) fail(PALETTE_MESSAGES.tooManyPalettes)
    if (!isSafeId(command.id) || list.some((palette) => palette.id === command.id))
      fail(PALETTE_MESSAGES.duplicateId)
    const name = paletteName(command.name)
    if (list.some((palette) => samePaletteName(palette.name, name)))
      fail(PALETTE_MESSAGES.duplicateName)
    // A copy of a palette saved before the rule drops its repeated colors (the first one stays).
    const colors: PaletteColor[] = []
    for (const entry of command.colors) {
      const color = paletteColor(entry.color, entry.name)
      if (!colors.some((other) => samePaletteColor(other.color, color.color))) colors.push(color)
    }
    if (colors.length > COLOR_PICKER.maxColorsPerPalette) fail(PALETTE_MESSAGES.tooManyColors)
    list.push({ id: command.id, name, colors })
    return list
  }
  const index = list.findIndex((palette) => palette.id === command.paletteId)
  if (index < 0) fail(PALETTE_MESSAGES.missing)
  const palette = list[index]
  const colorAt = (at: number) =>
    Number.isInteger(at) && at >= 0 && at < palette.colors.length
      ? at
      : fail(PALETTE_MESSAGES.missingColor)
  switch (command.kind) {
    case 'rename': {
      const name = paletteName(command.name)
      if (list.some((other, at) => at !== index && samePaletteName(other.name, name)))
        fail(PALETTE_MESSAGES.duplicateName)
      palette.name = name
      break
    }
    case 'delete':
      list.splice(index, 1)
      break
    case 'add-color': {
      const entry = paletteColor(command.color, command.name)
      if (palette.colors.some((other) => samePaletteColor(other.color, entry.color)))
        fail(PALETTE_MESSAGES.duplicateColor)
      if (palette.colors.length >= COLOR_PICKER.maxColorsPerPalette)
        fail(PALETTE_MESSAGES.tooManyColors)
      palette.colors.push(entry)
      break
    }
    case 'remove-color':
      palette.colors.splice(colorAt(command.index), 1)
      break
    case 'rename-color': {
      const at = colorAt(command.index)
      palette.colors[at] = paletteColor(palette.colors[at].color, command.name)
      break
    }
    case 'move-color': {
      const at = colorAt(command.index)
      const to = at + command.by
      if (to < 0 || to >= palette.colors.length) break
      const [entry] = palette.colors.splice(at, 1)
      palette.colors.splice(to, 0, entry)
      break
    }
  }
  return list
}

/**
 * Applies `command` to a document's `colorPalettes` in place (the candidate of one undoable
 * command): the field is left out when no palette remains. Throws the refusal, changing nothing.
 */
export function applyDocumentPaletteCommand(
  document: { colorPalettes?: ColorPalette[] },
  command: PaletteCommand,
): void {
  const next = applyPaletteCommand(document.colorPalettes ?? [], command)
  if (next.length) document.colorPalettes = next
  else delete document.colorPalettes
}
