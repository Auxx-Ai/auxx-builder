/**
 * Asset URLs of every bundled text face for troika (`AnnotationText`, the PDF markup text
 * batches): the same `@fontsource` WOFF files the metrics tables were generated from
 * (`scripts/prepare-font-metrics.mjs`, `TEXT_FONT_FILES`). A `?url` import only names the file;
 * a face is fetched when text first draws with it, so unused families cost nothing.
 *
 * The symbol fallback face (`'symbol'`) is the repository's own subset
 * (`src/geometry/text-metrics/stix-two-math-symbols.woff`), one file under every face key; so are
 * osifont's subsets and the Arimo Narrow faces.
 */
import interBoldItalicUrl from '@fontsource/inter/files/inter-latin-700-italic.woff?url'
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url'
import interItalicUrl from '@fontsource/inter/files/inter-latin-400-italic.woff?url'
import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url'
import monoBoldItalicUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-italic.woff?url'
import monoBoldUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff?url'
import monoItalicUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-italic.woff?url'
import monoRegularUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff?url'
import serifBoldItalicUrl from '@fontsource/source-serif-4/files/source-serif-4-latin-700-italic.woff?url'
import serifBoldUrl from '@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff?url'
import serifItalicUrl from '@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff?url'
import serifRegularUrl from '@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff?url'
import arimoRegularUrl from '@fontsource/arimo/files/arimo-latin-400-normal.woff?url'
import arimoItalicUrl from '@fontsource/arimo/files/arimo-latin-400-italic.woff?url'
import arimoBoldUrl from '@fontsource/arimo/files/arimo-latin-700-normal.woff?url'
import arimoBoldItalicUrl from '@fontsource/arimo/files/arimo-latin-700-italic.woff?url'
import tinosRegularUrl from '@fontsource/tinos/files/tinos-latin-400-normal.woff?url'
import tinosItalicUrl from '@fontsource/tinos/files/tinos-latin-400-italic.woff?url'
import tinosBoldUrl from '@fontsource/tinos/files/tinos-latin-700-normal.woff?url'
import tinosBoldItalicUrl from '@fontsource/tinos/files/tinos-latin-700-italic.woff?url'
import cousineRegularUrl from '@fontsource/cousine/files/cousine-latin-400-normal.woff?url'
import cousineItalicUrl from '@fontsource/cousine/files/cousine-latin-400-italic.woff?url'
import cousineBoldUrl from '@fontsource/cousine/files/cousine-latin-700-normal.woff?url'
import cousineBoldItalicUrl from '@fontsource/cousine/files/cousine-latin-700-italic.woff?url'
import carlitoRegularUrl from '@fontsource/carlito/files/carlito-latin-400-normal.woff?url'
import carlitoItalicUrl from '@fontsource/carlito/files/carlito-latin-400-italic.woff?url'
import carlitoBoldUrl from '@fontsource/carlito/files/carlito-latin-700-normal.woff?url'
import carlitoBoldItalicUrl from '@fontsource/carlito/files/carlito-latin-700-italic.woff?url'
import caladeaRegularUrl from '@fontsource/caladea/files/caladea-latin-400-normal.woff?url'
import caladeaItalicUrl from '@fontsource/caladea/files/caladea-latin-400-italic.woff?url'
import caladeaBoldUrl from '@fontsource/caladea/files/caladea-latin-700-normal.woff?url'
import caladeaBoldItalicUrl from '@fontsource/caladea/files/caladea-latin-700-italic.woff?url'
import gelasioRegularUrl from '@fontsource/gelasio/files/gelasio-latin-400-normal.woff?url'
import gelasioItalicUrl from '@fontsource/gelasio/files/gelasio-latin-400-italic.woff?url'
import gelasioBoldUrl from '@fontsource/gelasio/files/gelasio-latin-700-normal.woff?url'
import gelasioBoldItalicUrl from '@fontsource/gelasio/files/gelasio-latin-700-italic.woff?url'
import narrowRegularUrl from '../../geometry/text-metrics/arimo-narrow-regular.woff?url'
import narrowItalicUrl from '../../geometry/text-metrics/arimo-narrow-italic.woff?url'
import narrowBoldUrl from '../../geometry/text-metrics/arimo-narrow-bold.woff?url'
import narrowBoldItalicUrl from '../../geometry/text-metrics/arimo-narrow-bold-italic.woff?url'
import osifontItalicUrl from '../../geometry/text-metrics/osifont-italic.woff?url'
import osifontRegularUrl from '../../geometry/text-metrics/osifont-regular.woff?url'
import symbolUrl from '../../geometry/text-metrics/stix-two-math-symbols.woff?url'
import type { TextFace } from '../../geometry/text-layout'
import type { GlyphFamily } from '../../geometry/text-fonts'

export const TEXT_FONT_URLS: Readonly<Record<GlyphFamily, Readonly<Record<TextFace, string>>>> =
  Object.freeze({
    inter: Object.freeze({
      regular: interRegularUrl,
      italic: interItalicUrl,
      bold: interBoldUrl,
      boldItalic: interBoldItalicUrl,
    }),
    serif: Object.freeze({
      regular: serifRegularUrl,
      italic: serifItalicUrl,
      bold: serifBoldUrl,
      boldItalic: serifBoldItalicUrl,
    }),
    mono: Object.freeze({
      regular: monoRegularUrl,
      italic: monoItalicUrl,
      bold: monoBoldUrl,
      boldItalic: monoBoldItalicUrl,
    }),
    arimo: Object.freeze({
      regular: arimoRegularUrl,
      italic: arimoItalicUrl,
      bold: arimoBoldUrl,
      boldItalic: arimoBoldItalicUrl,
    }),
    tinos: Object.freeze({
      regular: tinosRegularUrl,
      italic: tinosItalicUrl,
      bold: tinosBoldUrl,
      boldItalic: tinosBoldItalicUrl,
    }),
    cousine: Object.freeze({
      regular: cousineRegularUrl,
      italic: cousineItalicUrl,
      bold: cousineBoldUrl,
      boldItalic: cousineBoldItalicUrl,
    }),
    carlito: Object.freeze({
      regular: carlitoRegularUrl,
      italic: carlitoItalicUrl,
      bold: carlitoBoldUrl,
      boldItalic: carlitoBoldItalicUrl,
    }),
    caladea: Object.freeze({
      regular: caladeaRegularUrl,
      italic: caladeaItalicUrl,
      bold: caladeaBoldUrl,
      boldItalic: caladeaBoldItalicUrl,
    }),
    gelasio: Object.freeze({
      regular: gelasioRegularUrl,
      italic: gelasioItalicUrl,
      bold: gelasioBoldUrl,
      boldItalic: gelasioBoldItalicUrl,
    }),
    'arimo-narrow': Object.freeze({
      regular: narrowRegularUrl,
      italic: narrowItalicUrl,
      bold: narrowBoldUrl,
      boldItalic: narrowBoldItalicUrl,
    }),
    // No bold: bold draws in the regular and italic files.
    osifont: Object.freeze({
      regular: osifontRegularUrl,
      italic: osifontItalicUrl,
      bold: osifontRegularUrl,
      boldItalic: osifontItalicUrl,
    }),
    symbol: Object.freeze({
      regular: symbolUrl,
      italic: symbolUrl,
      bold: symbolUrl,
      boldItalic: symbolUrl,
    }),
  })

/** The troika `font` URL of one family face (the symbol face's one file for any face). */
export const textFontUrl = (family: GlyphFamily, face: TextFace): string =>
  TEXT_FONT_URLS[family][face]
