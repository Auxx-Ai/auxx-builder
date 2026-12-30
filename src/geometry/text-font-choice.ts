/**
 * The font a text style draws in: a style may name a font face (`TextStyle.fontName`, kept from
 * Revit as typed: "Arial Narrow"), drawn where the system has it; otherwise its bundled `family`,
 * or, when it names none, the bundled family the name draws as (`familyForFontName`: Arial draws as
 * Arimo).
 *
 * Where the named face can be drawn: only where the browser lays text out itself (the type
 * editor's preview, the Inspector's samples). The canvas, picking, print and the PDF lay text out
 * from the bundled families' metrics tables and draw and embed their font files
 * (`text-fonts.ts`), and a system face offers neither (a browser cannot read a system font's
 * bytes without the user's permission), so they always draw the fallback; the PDF embeds the
 * fallback it drew. DXF names the drawn face's bundled style too.
 *
 * Pure; the browser's probe of installed faces is `browserFontAvailability` (`src/ui/browser-font-availability.ts`),
 * kept apart so the server's headless graph never reaches the DOM.
 */
import { DEFAULT_TEXT_FAMILY, TEXT_FAMILY_METRIC_MATCH, type TextFamily } from './text-fonts'

/** Whether a font face named `fontName` is installed where the text is drawn. */
export type FontAvailability = (fontName: string) => boolean

export interface TextFontChoice {
  /** The bundled family drawn when the named face is not (the metrics every layout reads). */
  family: TextFamily
  /** The named face, drawn where the browser lays the text out; absent: not named or missing. */
  fontName?: string
  /** The named face that is not installed here (drawn as `family`). */
  missing?: string
}

/**
 * Face names (compared as `fontNameKey` reads them) and the bundled family each draws as: the
 * metric-compatible family for the Office faces and their open twins, osifont for ISO 3098
 * lettering, and the bundled families by their own names.
 */
const FAMILY_OF_NAME: ReadonlyMap<string, TextFamily> = new Map(
  (
    [
      ['arimo', ['arial', 'helvetica', 'liberationsans', 'arimo', 'nimbussans', 'nimbussansl']],
      [
        'arimo-narrow',
        [
          'arialnarrow',
          'helveticanarrow',
          'liberationsansnarrow',
          'arimonarrow',
          'nimbussansnarrow',
        ],
      ],
      ['tinos', ['timesnewroman', 'times', 'timesroman', 'liberationserif', 'tinos']],
      ['cousine', ['couriernew', 'courier', 'liberationmono', 'cousine']],
      ['carlito', ['calibri', 'carlito']],
      ['caladea', ['cambria', 'caladea']],
      ['gelasio', ['georgia', 'gelasio']],
      ['osifont', ['isocpeur', 'isocp', 'isocteur', 'isoct', 'osifont']],
      ['inter', ['inter']],
      ['serif', ['sourceserif4', 'sourceserif']],
      ['mono', ['jetbrainsmono']],
    ] as const
  ).flatMap(([family, names]) => names.map((name) => [name, family as TextFamily] as const)),
)

/** Style and format endings of face names ("Arial-BoldMT", "TimesNewRomanPS-ItalicMT"). */
const NAME_SUFFIXES = [
  'bolditalic',
  'boldoblique',
  'semibold',
  'oblique',
  'regular',
  'variable',
  'italic',
  'medium',
  'normal',
  'light',
  'bold',
  'book',
  'psmt',
  'ps',
  'mt',
]

/**
 * A face name as the exact-name table compares it, with each step of suffix removal: lowercase,
 * without quotes, a PDF subset prefix ("ABCDEF+"), the style after a comma ("Arial,Bold"), spaces,
 * hyphens and underscores; then the endings of `NAME_SUFFIXES` removed one at a time.
 */
function fontNameKeys(fontName: string): string[] {
  const first = fontName
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^[A-Z]{6}\+/, '')
    .split(',')[0]
  let key = first.toLowerCase().replace(/[\s_-]+/g, '')
  const keys = [key]
  for (;;) {
    const suffix = NAME_SUFFIXES.find((end) => key.length > end.length && key.endsWith(end))
    if (!suffix) return keys
    key = key.slice(0, -suffix.length)
    keys.push(key)
  }
}

/** The bundled family a face name names exactly (after `fontNameKeys`), else undefined. */
function exactFamilyForFontName(fontName: string): TextFamily | undefined {
  for (const key of fontNameKeys(fontName)) {
    const family = FAMILY_OF_NAME.get(key)
    if (family) return family
  }
  return undefined
}

/** Lowercase name fragments of monospaced and serif faces, read after the exact names. */
const MONO_NAMES = [
  'mono',
  'courier',
  'consolas',
  'menlo',
  'monaco',
  'lucida console',
  'source code',
  'fira code',
  'typewriter',
]
const SERIF_NAMES = [
  'serif',
  'times',
  'georgia',
  'garamond',
  'cambria',
  'book antiqua',
  'palatino',
  'baskerville',
  'bodoni',
  'century schoolbook',
  'didot',
  'constantia',
  'minion',
  'charter',
  'roman',
]

/** How a name reads by its fragments: mono, serif (not "sans serif"), else undefined. */
function fragmentFamilyForFontName(fontName: string): TextFamily | undefined {
  const name = fontName.toLowerCase()
  if (MONO_NAMES.some((part) => name.includes(part))) return 'mono'
  if (name.includes('sans')) return undefined
  if (SERIF_NAMES.some((part) => name.includes(part))) return 'serif'
  return undefined
}

/**
 * Whether `fontName` names a face exactly or by a mono or serif fragment (CSS lists read the first
 * such name, `familyOfCss`); an unknown sans name does not.
 */
export const fontNameIsRecognized = (fontName: string): boolean =>
  exactFamilyForFontName(fontName) !== undefined ||
  fragmentFamilyForFontName(fontName) !== undefined

/**
 * The bundled family a face name draws as (the one mapping for text styles, the Revit and PDF
 * imports and pasted HTML): its exact name first (case-insensitive, style suffixes and PDF subset
 * prefixes removed: "ArialMT", "Arial,Bold", "ABCDEF+Arial-BoldMT" are Arial), then mono and serif
 * fragments, then Arimo for any other name (FNTQ4). No name: Inter (FNTQ6), the default; a style
 * without a name draws its own family (`textFontChoice`).
 */
export function familyForFontName(fontName: string): TextFamily {
  if (!fontName.trim()) return DEFAULT_TEXT_FAMILY
  return exactFamilyForFontName(fontName) ?? fragmentFamilyForFontName(fontName) ?? 'arimo'
}

/** The bundled family a face name reads as (`familyForFontName`). */
export const fallbackFamilyForFontName = familyForFontName

/**
 * Whether `family` has the character widths of the face `fontName` names (FNT4's notice): the face
 * `TEXT_FAMILY_METRIC_MATCH` names for it, compared as the exact names are ("Arial MT" is Arial).
 */
export function familyMatchesFontWidths(fontName: string, family: TextFamily): boolean {
  const match = TEXT_FAMILY_METRIC_MATCH[family]
  if (!match) return false
  const wanted = fontNameKeys(match)[0]
  return fontNameKeys(fontName).includes(wanted)
}

/**
 * The bundled family a style's text is laid out and drawn in everywhere the builder lays text out
 * itself (canvas, picking, print, sheet PDF, DXF): its explicit `family`, else the family its
 * `fontName` draws as (`familyForFontName`), else the default (Inter, FNTQ6). The family of
 * `textFontChoice` with no face installed.
 */
export function drawnTextFamily(style: { family?: TextFamily; fontName?: string }): TextFamily {
  if (style.family !== undefined) return style.family
  return style.fontName?.trim() ? familyForFontName(style.fontName) : DEFAULT_TEXT_FAMILY
}

/**
 * Whether a style level settles the drawn family: it sets a `family` or a non-blank `fontName`.
 * Font and family are one property per level (as Revit's one Text Font): the most specific level
 * that sets either decides the family (`drawnTextFamily` of that level), so an own font name
 * beats a type's family and an own family beats a type's font name.
 */
export const settlesTextFamily = (style: { family?: TextFamily; fontName?: string } | undefined) =>
  style !== undefined && (style.family !== undefined || !!style.fontName?.trim())

/**
 * What `style` draws in, given which faces are installed: the named face where `isAvailable` says
 * so, else (and always for `family`) the style's own family, or the family the name reads as.
 */
export function textFontChoice(
  style: { family?: TextFamily; fontName?: string },
  isAvailable: FontAvailability,
): TextFontChoice {
  const name = style.fontName?.trim()
  const family = drawnTextFamily(style)
  if (!name) return { family }
  return isAvailable(name) ? { family, fontName: name } : { family, missing: name }
}

/** Common faces offered by the type editor's Font row (free entry takes any other name). */
export const COMMON_FONT_NAMES: readonly string[] = Object.freeze([
  'Arial',
  'Arial Narrow',
  'Calibri',
  'Courier New',
  'Georgia',
  'Helvetica',
  'ISOCPEUR',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Verdana',
])
