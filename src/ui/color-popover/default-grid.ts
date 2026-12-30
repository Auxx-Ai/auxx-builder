/**
 * The Default palette of the color popover: 70 swatches built from a list of base hues rather than
 * written out.
 *
 * - The Standard row: the ten Bluebeam markup colors with their exact hexes and names, so every
 *   color saved before the shared popover is still found, checked and named.
 * - The hue grid: ten base hues, each a column of three lighter versions (80, 60 and 40 % toward
 *   white) over two darker ones (25 and 50 % toward black), named "Blue, lighter 60%".
 * - The gray row: ten even steps between black and white (the ends are in the Standard row).
 */
import { channelsHex, hexChannels } from './color'

export interface NamedColor {
  /** Lowercase `#rrggbb`. */
  color: string
  name: string
}

/** The Standard row: Bluebeam's common markup colors (the PDF app's `MARKUP_SWATCHES`). */
export const STANDARD_COLORS: readonly NamedColor[] = [
  { color: '#ff0000', name: 'Red' },
  { color: '#ff8000', name: 'Orange' },
  { color: '#ffff00', name: 'Yellow' },
  { color: '#00ff00', name: 'Green' },
  { color: '#00ffff', name: 'Cyan' },
  { color: '#0000ff', name: 'Blue' },
  { color: '#ff00ff', name: 'Magenta' },
  { color: '#000000', name: 'Black' },
  { color: '#808080', name: 'Gray' },
  { color: '#ffffff', name: 'White' },
]

/** The base hues of the grid's columns. */
export const BASE_HUES: readonly NamedColor[] = [
  { color: '#e02424', name: 'Red' },
  { color: '#f07c1a', name: 'Orange' },
  { color: '#f5c400', name: 'Yellow' },
  { color: '#2e9e44', name: 'Green' },
  { color: '#14958c', name: 'Teal' },
  { color: '#1fa8d8', name: 'Cyan' },
  { color: '#2563eb', name: 'Blue' },
  { color: '#7c3aed', name: 'Purple' },
  { color: '#d02090', name: 'Magenta' },
  { color: '#8b5a2b', name: 'Brown' },
]

/** The rows of the hue grid, top to bottom: toward white (`lighter`) or black (`darker`). */
export const HUE_STEPS: readonly { kind: 'lighter' | 'darker'; percent: number }[] = [
  { kind: 'lighter', percent: 80 },
  { kind: 'lighter', percent: 60 },
  { kind: 'lighter', percent: 40 },
  { kind: 'darker', percent: 25 },
  { kind: 'darker', percent: 50 },
]

/** `hex` moved `percent` toward white or black. */
export function shade(hex: string, kind: 'lighter' | 'darker', percent: number): string {
  const t = percent / 100
  return channelsHex(
    hexChannels(hex).map((c) => (kind === 'lighter' ? c + (255 - c) * t : c * (1 - t))),
  )
}

/** Swatches per row of the Default grid. */
export const DEFAULT_GRID_COLUMNS = 10

const GRAY_STEPS = 10

/** The Default grid as rows of `DEFAULT_GRID_COLUMNS`. */
export function defaultGridRows(): NamedColor[][] {
  const hueRows = HUE_STEPS.map((step) =>
    BASE_HUES.map((hue) => ({
      color: shade(hue.color, step.kind, step.percent),
      name: `${hue.name}, ${step.kind} ${step.percent}%`,
    })),
  )
  const grays = Array.from({ length: GRAY_STEPS }, (_, i) => {
    const fraction = (i + 1) / (GRAY_STEPS + 1)
    return {
      color: channelsHex([fraction * 255, fraction * 255, fraction * 255]),
      name: `Gray ${Math.round(fraction * 100)}%`,
    }
  })
  return [[...STANDARD_COLORS], ...hueRows, grays]
}

/** The Default grid, row by row (70 swatches). */
export const DEFAULT_GRID: readonly NamedColor[] = defaultGridRows().flat()
