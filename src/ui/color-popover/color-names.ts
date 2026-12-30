/**
 * The name shown for a color: the first name found in the Default grid, then the document's
 * palettes, then the user's palettes, then a theme token's name (builder), and otherwise the hex.
 * Replaces `swatchName` (PDF) and `colorName` (builder).
 */
import { DEFAULT_GRID } from './default-grid'
import { EMPTY_PALETTE_SOURCE, type ColorPaletteSource } from './palette-source'

/** A builder theme color: saved as its token, drawn as `preview` in the current theme. */
export interface ThemeSwatch {
  token: string
  name: string
  preview: string
}

const DEFAULT_NAMES = new Map<string, string>()
for (const swatch of DEFAULT_GRID)
  if (!DEFAULT_NAMES.has(swatch.color)) DEFAULT_NAMES.set(swatch.color, swatch.name)

export function colorDisplayName(
  value: string,
  source: ColorPaletteSource = EMPTY_PALETTE_SOURCE,
  theme: readonly ThemeSwatch[] = [],
): string {
  const hex = value.toLowerCase()
  const fromDefault = DEFAULT_NAMES.get(hex)
  if (fromDefault) return fromDefault
  for (const palette of [...source.documentPalettes, ...source.personalPalettes])
    for (const entry of palette.colors) if (entry.name && entry.color === hex) return entry.name
  const token = theme.find((swatch) => swatch.token === value)
  if (token) return token.name
  return hex
}
