/**
 * The bundled text font families: Inter (the default), Source Serif 4, JetBrains Mono, osifont and
 * the Office-compatible ones, each with the four faces of `TextFace`. One WOFF file per family face
 * feeds the metrics table (`scripts/prepare-font-metrics.mjs`), the screen (troika) and the PDF
 * export, so line breaks and widths match everywhere. Most come from `@fontsource` packages;
 * osifont's subsets and the narrow face made from Arimo are generated into `text-metrics/` (FNT2).
 *
 * Inter's table is imported statically by `text-layout.ts` (the editor's first chunk); every other
 * family's table loads on first use through `loadFontMetrics`, as its own chunk.
 *
 * Beside the families there is one **symbol face**: ⌀ ≤ ≥ ∠ ℄ ✓ ◦ ▪, which no family draws, subset
 * from STIX Two Math into `text-metrics/stix-two-math-symbols.woff`. The layout draws a character
 * the run's face lacks in it (`SYMBOL_FAMILY`, always its regular face). It is never a user-chosen
 * family: `TEXT_FAMILIES` and `isTextFamily` leave it out. Its table is under 1 kB, so it is
 * imported statically; the WOFF loads only when a symbol draws.
 */
import interMetrics from './text-metrics/inter.json' with { type: 'json' }
import symbolMetrics from './text-metrics/stix-two-math-symbols.json' with { type: 'json' }
import type { TextFace } from './text-layout'

/**
 * A bundled font family. Saved in rich text runs (`family`), so the keys never change. Keys name
 * the bundled font, never a proprietary face it stands in for: `arimo` has Arial's widths,
 * `arimo-narrow` Arial Narrow's (Arimo drawn at 0.82 width, a file made at build time), `tinos`
 * Times New Roman's, `cousine` Courier New's, `carlito` Calibri's, `caladea` Cambria's, `gelasio`
 * Georgia's; `osifont` is ISO 3098 lettering (no bold: bold draws regular).
 */
export type TextFamily =
  | 'inter'
  | 'serif'
  | 'mono'
  | 'osifont'
  | 'arimo'
  | 'arimo-narrow'
  | 'tinos'
  | 'cousine'
  | 'carlito'
  | 'caladea'
  | 'gelasio'

/** Every user family, in picker order: the fonts, then the Office-compatible ones (FNT5). */
export const TEXT_FAMILIES: readonly TextFamily[] = Object.freeze([
  'inter',
  'serif',
  'mono',
  'osifont',
  'arimo',
  'arimo-narrow',
  'tinos',
  'cousine',
  'carlito',
  'caladea',
  'gelasio',
])

/**
 * The proprietary face whose character widths a family matches (FNT5's "Arial widths", FNT4's
 * notice). Absent: the family matches none. Shown as a description, never as the font's name.
 */
export const TEXT_FAMILY_METRIC_MATCH: Readonly<Partial<Record<TextFamily, string>>> =
  Object.freeze({
    arimo: 'Arial',
    'arimo-narrow': 'Arial Narrow',
    tinos: 'Times New Roman',
    cousine: 'Courier New',
    carlito: 'Calibri',
    caladea: 'Cambria',
    gelasio: 'Georgia',
  })

/** The families' names in pickers, the Inspector and the type editor. */
export const TEXT_FAMILY_LABELS: Readonly<Record<TextFamily, string>> = Object.freeze({
  inter: 'Inter',
  serif: 'Serif',
  mono: 'Mono',
  osifont: 'osifont',
  arimo: 'Arimo',
  'arimo-narrow': 'Arimo Narrow',
  tinos: 'Tinos',
  cousine: 'Cousine',
  carlito: 'Carlito',
  caladea: 'Caladea',
  gelasio: 'Gelasio',
})

/** Families without a bold face (FNTQ5): bold draws in the regular or italic face. */
export const TEXT_FAMILIES_WITHOUT_BOLD: ReadonlySet<TextFamily> = new Set<TextFamily>(['osifont'])

export const DEFAULT_TEXT_FAMILY: TextFamily = 'inter'

export const TEXT_FACES: readonly TextFace[] = Object.freeze([
  'regular',
  'italic',
  'bold',
  'boldItalic',
])

/** The symbol fallback face's family key (never saved, never offered as a family). */
export type SymbolFamily = 'symbol'

export const SYMBOL_FAMILY: SymbolFamily = 'symbol'

/** What a glyph run draws in: a bundled family, or the symbol fallback face. */
export type GlyphFamily = TextFamily | SymbolFamily

/** The one face of the symbol family (bold or italic runs draw their symbols in it too). */
export const SYMBOL_FACE: TextFace = 'regular'

/** One face of one family, e.g. `'serif:boldItalic'` (a map key for batches and font resources). */
export type TextFaceKey = `${GlyphFamily}:${TextFace}`

/** The symbol face's key, `'symbol:regular'`. */
export const SYMBOL_FACE_KEY: TextFaceKey = `${SYMBOL_FAMILY}:${SYMBOL_FACE}`

export const textFaceKey = (family: GlyphFamily, face: TextFace): TextFaceKey => `${family}:${face}`

export function parseTextFaceKey(key: TextFaceKey): { family: GlyphFamily; face: TextFace } {
  const [family, face] = key.split(':') as [GlyphFamily, TextFace]
  return { family, face }
}

export const isTextFamily = (value: unknown): value is TextFamily =>
  typeof value === 'string' && (TEXT_FAMILIES as readonly string[]).includes(value)

/** Per family: display name, CSS fallback, `@fontsource` package and WOFF files by face. */
export interface TextFontFamilyFiles {
  /** The font's own family name (`/RC`, `/DS`, CSS `font-family`). */
  name: string
  /** CSS generic family a viewer falls back to without the font. */
  generic: 'sans-serif' | 'serif' | 'monospace'
  /** The `@fontsource` package (for the symbol face: the package its subset is made from). */
  package: string
  /** File names in `<package>/files/`, the Latin subsets; `local`: in `text-metrics/`. */
  files: Readonly<Record<TextFace, string>>
  /**
   * The files are this repository's, in `src/geometry/text-metrics/` (the symbol subset, osifont's
   * subsets, the narrow face made from Arimo), generated by `prepare-font-metrics.mjs`.
   */
  local?: true
}

const latinFiles = (prefix: string): Readonly<Record<TextFace, string>> =>
  Object.freeze({
    regular: `${prefix}-latin-400-normal.woff`,
    italic: `${prefix}-latin-400-italic.woff`,
    bold: `${prefix}-latin-700-normal.woff`,
    boldItalic: `${prefix}-latin-700-italic.woff`,
  })

/** The symbol subset's file, in `src/geometry/text-metrics/`. */
export const SYMBOL_FONT_FILE = 'stix-two-math-symbols.woff'

/**
 * Keep in step with `FAMILIES` and `SYMBOL_FACE` in scripts/prepare-font-metrics.mjs. Keyed by
 * glyph family, so a glyph run's face finds its files; the symbol entry names its one file under
 * every face. Enumerate user families with `TEXT_FAMILIES`, not these keys.
 */
export const TEXT_FONT_FILES: Readonly<Record<GlyphFamily, TextFontFamilyFiles>> = Object.freeze({
  inter: {
    name: 'Inter',
    generic: 'sans-serif',
    package: '@fontsource/inter',
    files: latinFiles('inter'),
  },
  serif: {
    name: 'Source Serif 4',
    generic: 'serif',
    package: '@fontsource/source-serif-4',
    files: latinFiles('source-serif-4'),
  },
  mono: {
    name: 'JetBrains Mono',
    generic: 'monospace',
    package: '@fontsource/jetbrains-mono',
    files: latinFiles('jetbrains-mono'),
  },
  osifont: {
    name: 'osifont',
    generic: 'sans-serif',
    package: 'asset-sources/fonts/osifont',
    files: Object.freeze({
      regular: 'osifont-regular.woff',
      italic: 'osifont-italic.woff',
      bold: 'osifont-regular.woff',
      boldItalic: 'osifont-italic.woff',
    }),
    local: true,
  },
  arimo: {
    name: 'Arimo',
    generic: 'sans-serif',
    package: '@fontsource/arimo',
    files: latinFiles('arimo'),
  },
  'arimo-narrow': {
    name: 'Arimo Narrow',
    generic: 'sans-serif',
    package: '@fontsource/arimo',
    files: Object.freeze({
      regular: 'arimo-narrow-regular.woff',
      italic: 'arimo-narrow-italic.woff',
      bold: 'arimo-narrow-bold.woff',
      boldItalic: 'arimo-narrow-bold-italic.woff',
    }),
    local: true,
  },
  tinos: {
    name: 'Tinos',
    generic: 'serif',
    package: '@fontsource/tinos',
    files: latinFiles('tinos'),
  },
  cousine: {
    name: 'Cousine',
    generic: 'monospace',
    package: '@fontsource/cousine',
    files: latinFiles('cousine'),
  },
  carlito: {
    name: 'Carlito',
    generic: 'sans-serif',
    package: '@fontsource/carlito',
    files: latinFiles('carlito'),
  },
  caladea: {
    name: 'Caladea',
    generic: 'serif',
    package: '@fontsource/caladea',
    files: latinFiles('caladea'),
  },
  gelasio: {
    name: 'Gelasio',
    generic: 'serif',
    package: '@fontsource/gelasio',
    files: latinFiles('gelasio'),
  },
  symbol: {
    name: 'STIX Two Math',
    generic: 'serif',
    package: '@fontsource/stix-two-math',
    files: Object.freeze({
      regular: SYMBOL_FONT_FILE,
      italic: SYMBOL_FONT_FILE,
      bold: SYMBOL_FONT_FILE,
      boldItalic: SYMBOL_FONT_FILE,
    }),
    local: true,
  },
})

/** One face of a metrics table, in font units. */
export interface FontFaceMetricsTable {
  notdefAdvance: number
  /** Top of the underline relative to the baseline (negative: below it), from `post`. */
  underlinePosition: number
  underlineThickness: number
  /** Top of the strikeout relative to the baseline, from `OS/2`. */
  strikeoutPosition: number
  strikeoutThickness: number
  /** Height of the capitals above the baseline, from `OS/2` (digits align to it). */
  capHeight: number
  advances: Record<string, number>
  /** Left characters sharing one row → `<right character><signed adjustment>,` repeated. */
  kerning: Record<string, string>
}

/** A family's generated metrics table (`src/geometry/text-metrics/*.json`), in font units. */
export interface FontMetricsTable {
  version: number
  family: string
  unitsPerEm: number
  /** Same for every face of the family (the script refuses otherwise). */
  ascent: number
  descent: number
  lineGap: number
  faces: Record<TextFace, FontFaceMetricsTable>
}

const LOADERS: Record<Exclude<TextFamily, 'inter'>, () => Promise<{ default: unknown }>> = {
  serif: () => import('./text-metrics/source-serif-4.json'),
  mono: () => import('./text-metrics/jetbrains-mono.json'),
  osifont: () => import('./text-metrics/osifont.json'),
  arimo: () => import('./text-metrics/arimo.json'),
  'arimo-narrow': () => import('./text-metrics/arimo-narrow.json'),
  tinos: () => import('./text-metrics/tinos.json'),
  cousine: () => import('./text-metrics/cousine.json'),
  carlito: () => import('./text-metrics/carlito.json'),
  caladea: () => import('./text-metrics/caladea.json'),
  gelasio: () => import('./text-metrics/gelasio.json'),
}

/** The symbol face's table (every face key holds its one regular face). */
export const SYMBOL_METRICS = symbolMetrics as unknown as FontMetricsTable

const loaded = new Map<GlyphFamily, FontMetricsTable>([
  ['inter', interMetrics as unknown as FontMetricsTable],
  [SYMBOL_FAMILY, SYMBOL_METRICS],
])
const loading = new Map<TextFamily, Promise<FontMetricsTable>>()
const loadListeners = new Set<(family: TextFamily) => void>()

/**
 * Calls `listener` each time a family's table finishes loading (a layout made before with the
 * synchronous fallback is then stale); returns the unsubscribe.
 */
export function onFontMetricsLoaded(listener: (family: TextFamily) => void): () => void {
  loadListeners.add(listener)
  return () => loadListeners.delete(listener)
}

/** The table of `family` if it has loaded (Inter and the symbol face always have), else `undefined`. */
export function fontMetricsIfLoaded(family: GlyphFamily): FontMetricsTable | undefined {
  return loaded.get(family)
}

/** Loads the table of `family` once (Inter resolves at once); a failed load may be retried. */
export function loadFontMetrics(family: TextFamily): Promise<FontMetricsTable> {
  const ready = loaded.get(family)
  if (ready) return Promise.resolve(ready)
  let pending = loading.get(family)
  if (!pending) {
    pending = LOADERS[family as Exclude<TextFamily, 'inter'>]().then(({ default: table }) => {
      loaded.set(family, table as FontMetricsTable)
      loading.delete(family)
      for (const listener of loadListeners) listener(family)
      return table as FontMetricsTable
    })
    loading.set(family, pending)
    pending.catch(() => loading.delete(family))
  }
  return pending
}

/** Loads every family's table (the layout of rich text needs each family it draws). */
export const loadFontMetricsFor = (families: Iterable<TextFamily>): Promise<FontMetricsTable[]> =>
  Promise.all([...new Set(families)].map(loadFontMetrics))

/** Vertical and decoration metrics of one face as fractions of the font size (1 em). */
export interface FaceLineMetrics {
  /** Above the baseline (positive). */
  ascent: number
  /** Below the baseline (negative). */
  descent: number
  lineGap: number
  underlinePosition: number
  underlineThickness: number
  strikeoutPosition: number
  strikeoutThickness: number
  /** Height of the capitals (and, in these fonts, the lining digits) above the baseline. */
  capHeight: number
}

export function faceLineMetrics(table: FontMetricsTable, face: TextFace): FaceLineMetrics {
  const em = table.unitsPerEm
  const f = table.faces[face]
  return {
    ascent: table.ascent / em,
    descent: table.descent / em,
    lineGap: table.lineGap / em,
    underlinePosition: f.underlinePosition / em,
    underlineThickness: f.underlineThickness / em,
    strikeoutPosition: f.strikeoutPosition / em,
    strikeoutThickness: f.strikeoutThickness / em,
    capHeight: f.capHeight / em,
  }
}

/**
 * Symbols offered by the rich text symbol picker, in the plan's order: those every face of every
 * bundled family maps, or Inter does (the layout draws a character a family lacks in Inter; ′ is
 * missing from Carlito, ′ ″ from osifont), or the symbol face does (Risks → glyph coverage; checked
 * against the tables in `text-fonts.test.ts`). ⌀ ≤ ≥ ∠ ℄ ✓ are missing from every family's Latin
 * subset and draw in the symbol face.
 */
export const RICH_TEXT_SYMBOLS: readonly string[] = Object.freeze([
  '°',
  '±',
  '⌀',
  '²',
  '³',
  '′',
  '″',
  '×',
  '≤',
  '≥',
  '∠',
  '¼',
  '½',
  '¾',
  '℄',
  '✓',
  '•',
])

/** Whether the symbol face draws `char` (one code point). */
export const symbolHasGlyph = (char: string): boolean =>
  Object.hasOwn(SYMBOL_METRICS.faces[SYMBOL_FACE].advances, char)

/** Whether `family`'s `face` maps `char` (one code point); needs the family's table loaded. */
export function familyHasGlyph(family: TextFamily, face: TextFace, char: string): boolean {
  const table = loaded.get(family)
  if (!table) throw new Error(`Font metrics for ${family} have not loaded.`)
  return Object.hasOwn(table.faces[face].advances, char)
}
