/**
 * Hex color helpers shared by the color popover of the PDF app and the builder: one parser and one
 * readable tick, replacing the two copies (`parseMarkupColor`/`parseHexColor`, `tickOn`/`checkOn`).
 */

/** Typed hex ("#abc", "abc", "#aabbcc") → saved lowercase `#rrggbb`, or undefined when invalid. */
export function parseHexColor(input: string): string | undefined {
  const hex = input.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join('')}`
  return undefined
}

/**
 * Typed `#rrggbbaa` (the `#` optional) → its saved `#rrggbb` and alpha as a whole percentage, or
 * undefined when it is not eight hex digits. Only a popover with an opacity takes it (`ColorPopover`).
 */
export function parseHexAlpha(input: string): { color: string; percent: number } | undefined {
  const hex = input.trim().replace(/^#/, '').toLowerCase()
  if (!/^[0-9a-f]{8}$/.test(hex)) return undefined
  return {
    color: `#${hex.slice(0, 6)}`,
    percent: Math.round((Number.parseInt(hex.slice(6), 16) / 255) * 100),
  }
}

/** `#rrggbb` with a whole percentage as `#rrggbbaa`; a percentage reads back as itself. */
export const hexWithAlpha = (hex: string, percent: number): string =>
  `${hex}${Math.round((Math.min(100, Math.max(0, percent)) / 100) * 255)
    .toString(16)
    .padStart(2, '0')}`

/** Whether `value` is a saved lowercase `#rrggbb`. */
export const isHexColor = (value: string): boolean => /^#[0-9a-f]{6}$/.test(value)

/** The 0–255 channels of a `#rrggbb`. */
export const hexChannels = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

/** `#rrggbb` of three 0–255 channels (rounded and clamped). */
export const channelsHex = (channels: readonly number[]): string =>
  `#${channels
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`

/** A color as hue (degrees, [0, 360)), saturation and value (0 to 1): the color wheel's model. */
export interface Hsv {
  h: number
  s: number
  v: number
}

/** `#rrggbb` → HSV. Grays have hue 0 and black saturation 0 (the wheel keeps its own hue then). */
export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = hexChannels(hex).map((c) => c / 255)
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  let h = 0
  if (delta > 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6)
    else if (max === g) h = 60 * ((b - r) / delta + 2)
    else h = 60 * ((r - g) / delta + 4)
  }
  return { h: (h + 360) % 360, s: max === 0 ? 0 : delta / max, v: max }
}

/** HSV → `#rrggbb` (hue taken modulo 360, saturation and value clamped to 0–1). */
export function hsvToHex({ h, s, v }: Hsv): string {
  const hue = ((h % 360) + 360) % 360
  const sat = Math.min(1, Math.max(0, s))
  const val = Math.min(1, Math.max(0, v))
  const channel = (n: number) => {
    const k = (n + hue / 60) % 6
    return 255 * (val - val * sat * Math.max(0, Math.min(k, 4 - k, 1)))
  }
  return channelsHex([channel(5), channel(3), channel(1)])
}

/**
 * The wheel's hue and saturation at a point (`dx`, `dy` from its center, screen y down, `radius`
 * its radius): hue 0 (red) at the top, increasing clockwise as the CSS conic gradient draws it;
 * saturation the distance from the center, clamped to the rim.
 */
export function wheelHueSaturation(
  dx: number,
  dy: number,
  radius: number,
): { h: number; s: number } {
  const distance = Math.hypot(dx, dy)
  const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI
  return {
    h: distance === 0 ? 0 : (degrees + 360) % 360,
    s: radius > 0 ? Math.min(1, distance / radius) : 0,
  }
}

/** Where hue `h` and saturation `s` lie on a wheel of `radius`, from its center (screen y down). */
export function wheelPoint(h: number, s: number, radius: number): { x: number; y: number } {
  const angle = (h * Math.PI) / 180
  return { x: Math.sin(angle) * s * radius, y: -Math.cos(angle) * s * radius }
}

/** A check mark color readable on the `#rrggbb` swatch `hex`. */
export function readableTick(hex: string): string {
  const [r, g, b] = hexChannels(hex)
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111827' : '#ffffff'
}

/** The Mixed swatch: a rainbow, in both apps. */
export const MIXED_SWATCH =
  'conic-gradient(#d1453b, #e07b2a, #e0c82a, #2f9e5b, #3b78d8, #8a56c9, #d1453b)'
