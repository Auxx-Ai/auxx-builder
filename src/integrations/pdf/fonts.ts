/**
 * The bundled text faces for PDF export: the same WOFF files (`@fontsource`, or generated into
 * `src/geometry/text-metrics/`) the text layout metrics come from
 * (`scripts/prepare-font-metrics.mjs`, `TEXT_FONT_FILES`) and the on-screen text draws with, so
 * PDF line breaks and widths match the screen. `@pdf-lib/fontkit` reads WOFF 1.0; the
 * writer embeds each face with `subset: true`, only when a page uses it.
 *
 * Loaded only by the PDF export (dynamic `import()`), so the font URLs never reach the editor's
 * initial chunk.
 *
 * The symbol fallback face (`family` `'symbol'`) comes through the same source: its one subset file
 * for any face, so a glyph run's `fonts(run.face, run.family)` works for it too (cached once per
 * face key; the writer may key it by `SYMBOL_FACE_KEY`).
 */
import type { TextFace } from '../../geometry/text-layout'
import { type GlyphFamily, TEXT_FONT_FILES } from '../../geometry/text-fonts'
import { fetchBytes } from './fetch-bytes'

/** File names in `@fontsource/inter/files/`, by layout face. */
export const INTER_WOFF_FILES: Readonly<Record<TextFace, string>> = TEXT_FONT_FILES.inter.files

/**
 * Returns the font file bytes of one face (the writer asks only for faces it draws). `family`
 * defaults to Inter, so callers that know only Inter pass the face alone.
 */
export type PdfFontSource = (face: TextFace, family?: GlyphFamily) => Promise<Uint8Array>

type UrlLoader = () => Promise<{ default: string }>

/** Asset URLs of every family face (Vite `?url`), imported only when a face is first needed. */
const symbolUrl: UrlLoader = () =>
  import('../../geometry/text-metrics/stix-two-math-symbols.woff?url')

const osifontRegularUrl: UrlLoader = () =>
  import('../../geometry/text-metrics/osifont-regular.woff?url')
const osifontItalicUrl: UrlLoader = () =>
  import('../../geometry/text-metrics/osifont-italic.woff?url')

const FACE_URLS: Record<GlyphFamily, Record<TextFace, UrlLoader>> = {
  inter: {
    regular: () => import('@fontsource/inter/files/inter-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/inter/files/inter-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/inter/files/inter-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/inter/files/inter-latin-700-italic.woff?url'),
  },
  serif: {
    regular: () =>
      import('@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff?url'),
    italic: () =>
      import('@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff?url'),
    boldItalic: () =>
      import('@fontsource/source-serif-4/files/source-serif-4-latin-700-italic.woff?url'),
  },
  mono: {
    regular: () =>
      import('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff?url'),
    italic: () =>
      import('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff?url'),
    boldItalic: () =>
      import('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-italic.woff?url'),
  },
  arimo: {
    regular: () => import('@fontsource/arimo/files/arimo-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/arimo/files/arimo-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/arimo/files/arimo-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/arimo/files/arimo-latin-700-italic.woff?url'),
  },
  tinos: {
    regular: () => import('@fontsource/tinos/files/tinos-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/tinos/files/tinos-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/tinos/files/tinos-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/tinos/files/tinos-latin-700-italic.woff?url'),
  },
  cousine: {
    regular: () => import('@fontsource/cousine/files/cousine-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/cousine/files/cousine-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/cousine/files/cousine-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/cousine/files/cousine-latin-700-italic.woff?url'),
  },
  carlito: {
    regular: () => import('@fontsource/carlito/files/carlito-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/carlito/files/carlito-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/carlito/files/carlito-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/carlito/files/carlito-latin-700-italic.woff?url'),
  },
  caladea: {
    regular: () => import('@fontsource/caladea/files/caladea-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/caladea/files/caladea-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/caladea/files/caladea-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/caladea/files/caladea-latin-700-italic.woff?url'),
  },
  gelasio: {
    regular: () => import('@fontsource/gelasio/files/gelasio-latin-400-normal.woff?url'),
    italic: () => import('@fontsource/gelasio/files/gelasio-latin-400-italic.woff?url'),
    bold: () => import('@fontsource/gelasio/files/gelasio-latin-700-normal.woff?url'),
    boldItalic: () => import('@fontsource/gelasio/files/gelasio-latin-700-italic.woff?url'),
  },
  'arimo-narrow': {
    regular: () => import('../../geometry/text-metrics/arimo-narrow-regular.woff?url'),
    italic: () => import('../../geometry/text-metrics/arimo-narrow-italic.woff?url'),
    bold: () => import('../../geometry/text-metrics/arimo-narrow-bold.woff?url'),
    boldItalic: () => import('../../geometry/text-metrics/arimo-narrow-bold-italic.woff?url'),
  },
  // No bold: bold loads the regular and italic files.
  osifont: {
    regular: osifontRegularUrl,
    italic: osifontItalicUrl,
    bold: osifontRegularUrl,
    boldItalic: osifontItalicUrl,
  },
  symbol: { regular: symbolUrl, italic: symbolUrl, bold: symbolUrl, boldItalic: symbolUrl },
}

/**
 * A font source over a byte loader per family face, each face loaded once. A failed load is
 * forgotten, so the next export may retry it.
 */
export function cachedFontSource(
  load: (family: GlyphFamily, face: TextFace) => Promise<Uint8Array>,
): PdfFontSource {
  const cache = new Map<string, Promise<Uint8Array>>()
  return (face, family = 'inter') => {
    const key = `${family}:${face}`
    let bytes = cache.get(key)
    if (!bytes) {
      bytes = load(family, face)
      cache.set(key, bytes)
      bytes.catch(() => cache.delete(key))
    }
    return bytes
  }
}

/** The browser's font source: fetches each face's bundled WOFF once. */
export function browserFontSource(): PdfFontSource {
  return cachedFontSource(async (family, face) => {
    const { default: url } = await FACE_URLS[family][face]()
    return new Uint8Array(await fetchBytes(url, 'The PDF font could not be loaded.'))
  })
}
