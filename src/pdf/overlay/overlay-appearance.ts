/**
 * What a comparison shows on Dim and Dark, pure: the colors on the page, for the overlay's shader
 * and its legend alike, and the draws an overlay's tile takes. Display only: the saved colors and
 * settings (`OverlayColorsInForce`) never change. See `overlay-blend.ts`.
 */
import { type PageToneMode, pagePaperColor, type Rgb, tonePixel } from '../appearance/tone'
import type { OverlayLegendContent } from './live-overlay'
import { OVERLAY_LEGEND_OVER_NOTE } from './live-overlay'

const parseHex = (color: string): Rgb | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(color)
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

const toHex = (rgb: Rgb) =>
  `#${rgb
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`

/** The page's ink where nothing is colored: Dark's light ink, black otherwise. */
const lightInk = (): Rgb => tonePixel('dark', [0, 0, 0])

/**
 * A saved comparison color as it shows on a page in `mode`: its tone, as a line in that color on the
 * page takes. On Dark never past the light ink in any channel, which a line on both is lifted to.
 */
function displayRgb(color: Rgb, mode: PageToneMode): Rgb {
  const toned = tonePixel(mode, color)
  if (mode !== 'dark') return toned
  const ink = lightInk()
  return [Math.min(toned[0], ink[0]), Math.min(toned[1], ink[1]), Math.min(toned[2], ink[2])]
}

/** `color` as a comparison shows it in `mode`; black is the page's ink. Original: `color` itself. */
export function overlayDisplayColor(color: string, mode: PageToneMode): string {
  if (mode === 'original') return color
  const rgb = parseHex(color)
  return rgb ? toHex(displayRgb(rgb, mode)) : color
}

/**
 * Dark's lift of a line on both: the light ink less the overlay's shown color, encoded, per channel
 * (`OVERLAY_DARK_SHARED_BLEND`).
 */
export function overlayDarkSharedLift(color: string): Rgb {
  const ink = lightInk()
  const shown = displayRgb(parseHex(color) ?? [0, 0, 0], 'dark')
  return [ink[0] - shown[0], ink[1] - shown[1], ink[2] - shown[2]]
}

/** The light ink's level, linear: what Own colors lifts a pixel to on Dark. */
export function overlayDarkOwnLift(): number {
  return Math.max(...lightInk()) ** 2.2
}

/**
 * The sheet shown's paper and ink on Dark, encoded (`withPageCompare`): the same colors as the legend
 * and the overlay's.
 */
export function pageCompareColors(tint: string): { paper: Rgb; ink: Rgb } {
  return {
    paper: parseHex(pagePaperColor('dark')) ?? [0, 0, 0],
    ink: displayRgb(parseHex(tint) ?? [0, 0, 0], 'dark'),
  }
}

/** One draw of an overlay's tile (the `stage` uniform of its shader is the index in this list). */
export const OVERLAY_STAGES = ['plain', 'multiply', 'photo', 'dark-ink', 'dark-shared'] as const
export type OverlayStage = (typeof OVERLAY_STAGES)[number]

/**
 * The draws of an overlay's tile. Original and an alpha-blended look take one, as ever. A multiply
 * can only darken, so on Dim a photo, left out of it, takes a draw of its own, only where there are
 * photos. Dark's Two colors takes two (`OVERLAY_DARK_INK_BLEND`, `OVERLAY_DARK_SHARED_BLEND`).
 */
export function overlayTileStages(
  mode: PageToneMode,
  multiply: boolean,
  photoCount: number,
): readonly OverlayStage[] {
  if (!multiply) return ['plain']
  if (mode === 'dark') return ['dark-ink', 'dark-shared']
  if (mode === 'dim' && photoCount > 0) return ['multiply', 'photo']
  return ['multiply']
}

/** Dark's note for `OVERLAY_LEGEND_OVER_NOTE`: there the overlay's ink covers the markups. */
export const OVERLAY_LEGEND_OVER_NOTE_DARK = 'The overlay draws over the markups'

/**
 * The legend as the page shows it in `mode` (PA9): each swatch the color drawn, and the note true of
 * it. The words do not change. Original: `legend` itself.
 */
export function overlayLegendAsShown(
  legend: OverlayLegendContent,
  mode: PageToneMode,
): OverlayLegendContent {
  if (mode === 'original') return legend
  return {
    ...legend,
    rows: legend.rows.map((row) => ({
      ...row,
      color: row.color === null ? null : overlayDisplayColor(row.color, mode),
    })),
    ...(mode === 'dark' && legend.note === OVERLAY_LEGEND_OVER_NOTE
      ? { note: OVERLAY_LEGEND_OVER_NOTE_DARK }
      : {}),
  }
}
