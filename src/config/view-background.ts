/**
 * The view background (preference `general.viewBackground`, November 13, 2026): what plans, 3D
 * views and PDF pages stand on, on screen. One background per app theme, each a preset (saved by
 * id, so a changed preset reaches everyone using it) or the person's own gradient or solid colour.
 * Walk, sheets and every off-screen picture (prints, PDF export, agent pictures) keep their own.
 *
 * Only the Classic presets draw the reference grid and the shaded Isometric's studio ground (the
 * look before the gradient); every other background drops them. The drawing colours (lines, text,
 * halos) follow the background's brightness, not the app theme, so a dark background in the light
 * theme still draws light linework.
 */

export type ViewBackgroundPresetId =
  | 'soft'
  | 'paper'
  | 'grey'
  | 'classic'
  | 'slate'
  | 'night'
  | 'black'
  | 'classic-dark'

export type ViewBackgroundFill =
  | { kind: 'preset'; id: ViewBackgroundPresetId }
  | { kind: 'gradient'; top: string; bottom: string }
  | { kind: 'solid'; color: string }

export interface ViewBackgroundPreference {
  /** Used while the app is in the light theme. */
  light: ViewBackgroundFill
  /** Used while the app is in the dark theme. */
  dark: ViewBackgroundFill
}

export interface ViewBackgroundPreset {
  id: ViewBackgroundPresetId
  label: string
  /** Lowercase `#rrggbb`; a solid preset has `top` equal to `bottom`. */
  top: string
  bottom: string
  /** The grid and studio ground of the look before the gradient. */
  classic?: boolean
  /** The app theme whose row lists it first (every preset may be chosen for either theme). */
  theme: 'light' | 'dark'
}

const preset = (p: ViewBackgroundPreset): ViewBackgroundPreset => Object.freeze(p)

/** In the order the setting shows them: the light theme's, then the dark theme's. */
export const VIEW_BACKGROUND_PRESETS: readonly ViewBackgroundPreset[] = Object.freeze([
  preset({ id: 'soft', label: 'Soft', top: '#fbfcfc', bottom: '#d9e0e5', theme: 'light' }),
  preset({ id: 'paper', label: 'Paper', top: '#ffffff', bottom: '#ffffff', theme: 'light' }),
  preset({ id: 'grey', label: 'Gray', top: '#e9ecef', bottom: '#e9ecef', theme: 'light' }),
  preset({
    id: 'classic',
    label: 'Classic',
    top: '#f0f3ef',
    bottom: '#f0f3ef',
    classic: true,
    theme: 'light',
  }),
  preset({ id: 'slate', label: 'Slate', top: '#2a333e', bottom: '#12161c', theme: 'dark' }),
  preset({ id: 'night', label: 'Night', top: '#181d24', bottom: '#181d24', theme: 'dark' }),
  preset({ id: 'black', label: 'Black', top: '#000000', bottom: '#000000', theme: 'dark' }),
  preset({
    id: 'classic-dark',
    label: 'Classic dark',
    top: '#181d24',
    bottom: '#181d24',
    classic: true,
    theme: 'dark',
  }),
])

const PRESET_BY_ID = new Map(VIEW_BACKGROUND_PRESETS.map((p) => [p.id, p]))

export const viewBackgroundPreset = (id: ViewBackgroundPresetId): ViewBackgroundPreset =>
  PRESET_BY_ID.get(id) ?? (PRESET_BY_ID.get('soft') as ViewBackgroundPreset)

/** The default: the gradient, Soft in light and Slate in dark. */
export const DEFAULT_VIEW_BACKGROUND: ViewBackgroundPreference = Object.freeze({
  light: Object.freeze({ kind: 'preset', id: 'soft' }) as ViewBackgroundFill,
  dark: Object.freeze({ kind: 'preset', id: 'slate' }) as ViewBackgroundFill,
})

const HEX = /^#[0-9a-f]{6}$/i
const hex = (value: unknown): string | undefined =>
  typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : undefined

/** A stored fill, or undefined when it is none (a bad colour or an unknown preset). */
export function viewBackgroundFill(value: unknown): ViewBackgroundFill | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  if (v.kind === 'preset')
    return typeof v.id === 'string' && PRESET_BY_ID.has(v.id as ViewBackgroundPresetId)
      ? { kind: 'preset', id: v.id as ViewBackgroundPresetId }
      : undefined
  if (v.kind === 'gradient') {
    const top = hex(v.top)
    const bottom = hex(v.bottom)
    return top && bottom ? { kind: 'gradient', top, bottom } : undefined
  }
  if (v.kind === 'solid') {
    const color = hex(v.color)
    return color ? { kind: 'solid', color } : undefined
  }
  return undefined
}

/**
 * The preference's validator: an object with a fill per theme; a theme whose fill is unreadable
 * takes its default, so one bad colour never resets the other theme's choice.
 */
export function viewBackgroundPreference(value: unknown): ViewBackgroundPreference | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  return {
    light: viewBackgroundFill(v.light) ?? DEFAULT_VIEW_BACKGROUND.light,
    dark: viewBackgroundFill(v.dark) ?? DEFAULT_VIEW_BACKGROUND.dark,
  }
}

/** What a view draws: its gradient, the flat colour fills that mask lines take, and its inks. */
export interface ResolvedViewBackground {
  top: string
  bottom: string
  /** Between `top` and `bottom`: fills that hide what is behind them (halos, Hidden line faces). */
  middle: string
  /** Classic: the reference grid, the studio ground and the flat theme colour of before. */
  classic: boolean
  /** Draw with the dark scene palette (light linework). */
  dark: boolean
}

const channels = (color: string) =>
  [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)) as [number, number, number]

const toHex = (rgb: readonly number[]) =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`

/** The sRGB midpoint of two colours. */
export function mixColors(a: string, b: string): string {
  const [x, y] = [channels(a), channels(b)]
  return toHex(x.map((c, i) => (c + y[i]) / 2))
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function relativeLuminance(color: string): number {
  const [r, g, b] = channels(color).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * Below this luminance a background takes the dark palette: about where black and white text
 * have equal contrast on it.
 */
export const DARK_BACKGROUND_LUMINANCE = 0.18

/** The fill of the app theme `appDark` as colours, with the palette that reads on it. */
export function resolveViewBackground(
  preference: ViewBackgroundPreference,
  appDark: boolean,
): ResolvedViewBackground {
  const fill = appDark ? preference.dark : preference.light
  const { top, bottom, classic } =
    fill.kind === 'preset'
      ? viewBackgroundPreset(fill.id)
      : fill.kind === 'gradient'
        ? { top: fill.top, bottom: fill.bottom, classic: false }
        : { top: fill.color, bottom: fill.color, classic: false }
  const middle = mixColors(top, bottom)
  return {
    top,
    bottom,
    middle,
    classic: !!classic,
    // The Classic presets resolve to their theme's palette this way too (light and dark).
    dark: relativeLuminance(middle) < DARK_BACKGROUND_LUMINANCE,
  }
}
