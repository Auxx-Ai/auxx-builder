/**
 * The colors of the dark stages (the welcome screens, Home's building, Save for older Revit): a run
 * of zones from the newer (amber) to the older (blue). The stage is dark in both themes.
 */
export const STAGE_COLORS = {
  ground: '#242e3a',
  deep: '#19212b',
  newer: '#f2c14e',
  middle: '#6fc3b2',
  older: '#5b9cf5',
  refused: '#e58a8a',
} as const

type Rgb = [number, number, number]

/** `#rrggbb` as shares from 0 to 1. */
export const rgbOf = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16) / 255,
  Number.parseInt(hex.slice(3, 5), 16) / 255,
  Number.parseInt(hex.slice(5, 7), 16) / 255,
]

/** The color of year zone `k` of `steps`: 0 is the file's year, `steps` the target's. */
export function zoneRgb(k: number, steps: number): Rgb {
  const t = steps ? k / steps : 0
  const [from, to, share] =
    t < 0.5
      ? [STAGE_COLORS.newer, STAGE_COLORS.middle, t * 2]
      : [STAGE_COLORS.middle, STAGE_COLORS.older, t * 2 - 1]
  const a = rgbOf(from)
  const b = rgbOf(to)
  return [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * share) as Rgb
}

/** `zoneRgb` for CSS. */
export const zoneColor = (k: number, steps: number): string =>
  `rgb(${zoneRgb(k, steps)
    .map((c) => Math.round(c * 255))
    .join(' ')})`
