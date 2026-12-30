/**
 * What the app draws on a Dim or Dark page, as a display color. Pure, display only: nothing here
 * reaches a record, a quantity, a hit test or an export. Colors are sRGB hex; Original returns the
 * color it was given.
 *
 * - **Ink** (lines, text, end marks, symbols, glyph fills): the saved hue with the smallest lightness
 *   change that reads on the paper, 3:1 at least. A saturated color moves only when it needs to: toward
 *   white on Dark, toward black on Dim, both of which keep its hue exactly. Its darkest (Dark) or
 *   lightest (Dim) range is compressed rather than clamped, so navy and blue stay two colors.
 * - **Black and white ink.** A neutral has no hue to keep, and on Dim there is no light side to move to:
 *   white reads 1.8:1 on Dim's paper at best. So neutrals have their own ramps, which never meet.
 *   On Dark, white stays white, light grays stay nearly as they are, and dark grays turn soft gray,
 *   black the lightest of them and below white (black is what must change; a person who picks white on
 *   a dark page gets white), all with the slight cool tint of the paper's ink. On Dim, black stays black and every lighter gray falls into a range that
 *   ends at a dark gray for white. A color between neutral and saturated is weighed by its chroma, as
 *   the page's tone does.
 * - **Surfaces** (a fill with no line of its color: filled regions, text backgrounds, popups): the page's
 *   own tone, as if the same fill were printed in the PDF. White turns to the paper, so a white-out
 *   stays one, and a box's light fill goes dark under its light ink.
 * - **Text on a surface** (`markupTextColorOn`): the ink rule, then held against what is behind it, not
 *   the paper. White on a blue label stays white, black on a yellow one stays black; white on a black
 *   box, whose surface turned light, turns dark.
 * - **Highlighters.** Multiply cannot show on charcoal, so on Dark the batch blends as a screen
 *   (`markupDisplayBlend`), which only lightens and so never hides ink; the color is darkened by the
 *   same rule as a surface and then held to `highlighterStrength` so ink stays readable through it. Its
 *   opacity stays what is saved. On Dim, multiply works as saved.
 *
 * Non-hex colors (an unexpected CSS name) are returned as they are.
 */
import { clamp01 } from '../../units/numbers'
import { type PageToneMode, paperTone, type Rgb, toneDark, toneDim } from './tone'

export const MARKUP_CONTRAST = Object.freeze({
  /** Ink against the paper. */
  inkRatio: 3,
  /** Text against the surface it sits on, or as much as the saved pair had. */
  textRatio: 4.5,
  /**
   * The saved ink stays on its surface from this ratio up: a mid-tone fill has no color at 4.5:1 but a
   * flipped one, and white on a blue label should not turn black for a little more contrast.
   */
  savedInkRatio: 3,
  /** A fill at this opacity or above counts as what its text sits on. */
  surfaceOpacity: 0.5,
  /** Chroma where a color starts leaving its neutral ramp, and where it has left it for good. */
  chromaFrom: 0.12,
  chromaTo: 0.45,
  dark: Object.freeze({
    /** Dark grays, up to `darkGrayEnd`, run from `black` (black) down to `darkGrayFloor`. */
    black: 0.72,
    darkGrayEnd: 0.44,
    darkGrayFloor: 0.45,
    /** Lighter grays run from here to white, above every dark gray. */
    lightGrayFrom: 0.8,
    /** A saturated color below this luminance is lifted into `luminanceFloor` to here. */
    luminanceKnee: 0.21,
    luminanceFloor: 0.18,
    /** Added to green and blue, in proportion to how far a neutral is from white. */
    coolGreen: 0.03,
    coolBlue: 0.07,
  }),
  dim: Object.freeze({
    /** Grays up to `grayKnee` stay; lighter ones run from there to `white` (white). */
    grayKnee: 0.2,
    white: 0.4,
    /**
     * A saturated color above this luminance is lowered between here and `luminanceCeiling`, on a square
     * root: most colors land in the low end of the range, and it spreads them most.
     */
    luminanceKnee: 0.07,
    luminanceCeiling: 0.133,
  }),
  /** Most a highlighter adds on Dark: its color × opacity, 0 to 1, encoded. */
  highlighterStrength: 0.33,
})

const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

function parseHex(color: string): Rgb | null {
  if (!HEX.test(color)) return null
  const hex = color.slice(1)
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  const value = Number.parseInt(full, 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

function toHex(rgb: Rgb): string {
  const byte = (value: number) =>
    Math.round(clamp01(value) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`
}

const decode = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4

/** WCAG relative luminance of an sRGB-encoded color. */
export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * decode(rgb[0]) + 0.7152 * decode(rgb[1]) + 0.0722 * decode(rgb[2])
}

/** WCAG contrast ratio of two sRGB-encoded colors, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

const gray = (value: number): Rgb => [value, value, value]
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
const WHITE = gray(1)
const BLACK = gray(0)

const luma = (rgb: Rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]

/** The least `t` in 0 to 1 for which `holds(mix(rgb, toward, t))`, or null when none does. */
function leastMix(rgb: Rgb, toward: Rgb, holds: (candidate: Rgb) => boolean): number | null {
  if (holds(rgb)) return 0
  if (!holds(mix(rgb, toward, 1))) return null
  let low = 0
  let high = 1
  for (let i = 0; i < 18; i++) {
    const middle = (low + high) / 2
    if (holds(mix(rgb, toward, middle))) high = middle
    else low = middle
  }
  return high
}

/** Mixed toward white (keeps the hue) until its luminance reaches `target`. */
const liftedTo = (rgb: Rgb, target: number): Rgb =>
  mix(rgb, WHITE, leastMix(rgb, WHITE, (c) => relativeLuminance(c) >= target) ?? 1)

/** Mixed toward black (keeps the hue) until its luminance falls to `target`. */
const loweredTo = (rgb: Rgb, target: number): Rgb =>
  mix(rgb, BLACK, leastMix(rgb, BLACK, (c) => relativeLuminance(c) <= target) ?? 1)

function darkNeutral(value: number): number {
  const { black, darkGrayEnd, darkGrayFloor, lightGrayFrom } = MARKUP_CONTRAST.dark
  if (value < darkGrayEnd) return black + (darkGrayFloor - black) * (value / darkGrayEnd)
  return lightGrayFrom + (1 - lightGrayFrom) * ((value - darkGrayEnd) / (1 - darkGrayEnd))
}

/** `value` with the tint of the Dark paper's ink, so a neutral does not read warm on the paper. */
function coolGray(value: number): Rgb {
  const { coolBlue, coolGreen } = MARKUP_CONTRAST.dark
  return [value, value + coolGreen * (1 - value), value + coolBlue * (1 - value)]
}

function dimNeutral(value: number): number {
  const { grayKnee, white } = MARKUP_CONTRAST.dim
  return value <= grayKnee
    ? value
    : grayKnee + (white - grayKnee) * ((value - grayKnee) / (1 - grayKnee))
}

function darkInk(rgb: Rgb): Rgb {
  const { luminanceFloor, luminanceKnee } = MARKUP_CONTRAST.dark
  const weight = chromaWeight(rgb)
  const neutral = coolGray(darkNeutral(luma(rgb)))
  if (weight === 0) return neutral
  const luminance = relativeLuminance(rgb)
  const color =
    luminance < luminanceKnee
      ? liftedTo(
          rgb,
          luminanceFloor + (luminanceKnee - luminanceFloor) * (luminance / luminanceKnee),
        )
      : rgb
  return liftedTo(mix(neutral, color, weight), luminanceFloor)
}

function dimInk(rgb: Rgb): Rgb {
  const { luminanceCeiling, luminanceKnee } = MARKUP_CONTRAST.dim
  const weight = chromaWeight(rgb)
  const neutral = gray(dimNeutral(luma(rgb)))
  if (weight === 0) return neutral
  const luminance = relativeLuminance(rgb)
  const color =
    luminance > luminanceKnee
      ? loweredTo(
          rgb,
          luminanceKnee +
            (luminanceCeiling - luminanceKnee) *
              Math.sqrt((luminance - luminanceKnee) / (1 - luminanceKnee)),
        )
      : rgb
  return loweredTo(mix(neutral, color, weight), luminanceCeiling)
}

function chromaWeight(rgb: Rgb): number {
  const chroma = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])
  return smoothstep(MARKUP_CONTRAST.chromaFrom, MARKUP_CONTRAST.chromaTo, chroma)
}

/** One memo per rule and appearance: a page repeats few colors, and a rebuild reads them all. */
function memoized(rule: (rgb: Rgb) => Rgb): (color: string) => string {
  const memo = new Map<string, string>()
  return (color) => {
    let shown = memo.get(color)
    if (shown === undefined) {
      const rgb = parseHex(color)
      shown = rgb ? toHex(rule(rgb)) : color
      memo.set(color, shown)
    }
    return shown
  }
}

const INK = { dim: memoized(dimInk), dark: memoized(darkInk) }
const SURFACE = { dim: memoized((rgb) => toneDim(rgb)), dark: memoized((rgb) => toneDark(rgb)) }

/** How a color is used, which decides its rule (see the module comment). */
export type MarkupColorRole = 'ink' | 'surface'

/** `color` as shown on a page in `mode`. Original: `color` itself. */
export function markupDisplayColor(
  color: string,
  mode: PageToneMode,
  role: MarkupColorRole = 'ink',
): string {
  if (mode === 'original') return color
  return (role === 'ink' ? INK : SURFACE)[mode](color)
}

const composite = (color: Rgb, opacity: number, under: Rgb) => mix(under, color, clamp01(opacity))

export interface MarkupTextSurface {
  /** The surface's saved color. */
  color: string
  opacity: number
  /** How the surface is drawn, for its displayed color; default `surface`. */
  role?: MarkupColorRole
}

/**
 * Text in saved `ink` as shown over `surface` (saved colors both), or over the paper without one. Keeps
 * the ink rule's color when it reads on what is behind it, else the saved color when that does, else
 * the least lightness change that does.
 */
export function markupTextColorOn(
  ink: string,
  surface: MarkupTextSurface | null,
  mode: PageToneMode,
): string {
  if (mode === 'original') return ink
  const shown = markupDisplayColor(ink, mode)
  if (!surface) return shown
  const savedInk = parseHex(ink)
  const savedSurface = parseHex(surface.color)
  const shownInk = parseHex(shown)
  const shownSurface = parseHex(markupDisplayColor(surface.color, mode, surface.role ?? 'surface'))
  if (!savedInk || !savedSurface || !shownInk || !shownSurface) return shown
  const behind = composite(shownSurface, surface.opacity, paperTone(mode))
  // A pair saved at low contrast is not owed more than it had.
  const wanted = Math.min(
    MARKUP_CONTRAST.textRatio,
    contrastRatio(savedInk, composite(savedSurface, surface.opacity, WHITE)),
  )
  const ratio = (candidate: Rgb) => contrastRatio(candidate, behind)
  if (ratio(shownInk) >= wanted) return shown
  if (ratio(savedInk) >= Math.min(wanted, MARKUP_CONTRAST.savedInkRatio)) return ink
  // A hair over: the result rounds to whole bytes.
  const holds = (candidate: Rgb) => ratio(candidate) >= wanted + 0.03
  const up = leastMix(shownInk, WHITE, holds)
  const down = leastMix(shownInk, BLACK, holds)
  if (up === null && down === null) {
    const white = contrastRatio(WHITE, behind)
    return toHex(white >= contrastRatio(BLACK, behind) ? WHITE : BLACK)
  }
  if (down === null || (up !== null && up <= down)) return toHex(mix(shownInk, WHITE, up as number))
  return toHex(mix(shownInk, BLACK, down))
}

/** `multiply` blending on charcoal shows nothing; see the module comment. */
export function markupDisplayBlend<Blend extends string>(
  blend: Blend,
  mode: PageToneMode,
): Blend | 'screen' {
  return blend === 'multiply' && mode === 'dark' ? 'screen' : blend
}

/** A highlighter's color at `opacity` on a page in `mode`; the opacity itself never changes. */
export function markupHighlighterColor(color: string, opacity: number, mode: PageToneMode): string {
  if (mode !== 'dark') return color
  const rgb = parseHex(SURFACE.dark(color))
  if (!rgb) return color
  const strongest = Math.max(rgb[0], rgb[1], rgb[2])
  const cap = MARKUP_CONTRAST.highlighterStrength / Math.max(opacity, 0.01)
  return strongest > cap ? toHex(mix(BLACK, rgb, cap / strongest)) : toHex(rgb)
}
