/**
 * The handwriting fonts of typed marks (Type, Fonts): `@fontsource` WOFF files under the SIL Open
 * Font License or Apache 2.0, listed in `THIRD-PARTY-NOTICES.md`. A font is read with
 * `@pdf-lib/fontkit` (the reader PDF export embeds with) only to turn text into outlines
 * (`./type`); it is never embedded in a PDF.
 *
 * Nothing loads until a font is asked for: the font URLs are Vite `?url` dynamic imports, as in
 * `src/integrations/pdf/fonts.ts`, and fontkit is a dynamic import too, so the Type tab pays for
 * them when it opens. The Latin subset is bundled (Western European names).
 */
import type { SignatureFont } from './type'

type UrlLoader = () => Promise<{ default: string }>

/** A font a mark can be typed in. */
export interface SignatureFontEntry {
  /** Saved in `PdfSignatureMark.fontId`; never changes. */
  id: string
  /** The font's name in the dialog. */
  label: string
  /** The bundled file, from `node_modules/` (tests read it; the browser fetches `url`). */
  file: string
  /** The file's asset URL (Vite `?url`), imported when the font is first needed. */
  url: UrlLoader
}

export const SIGNATURE_FONTS = [
  {
    id: 'dancing-script',
    label: 'Dancing Script',
    file: '@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff',
    url: () => import('@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff?url'),
  },
  {
    id: 'sacramento',
    label: 'Sacramento',
    file: '@fontsource/sacramento/files/sacramento-latin-400-normal.woff',
    url: () => import('@fontsource/sacramento/files/sacramento-latin-400-normal.woff?url'),
  },
  {
    id: 'caveat',
    label: 'Caveat',
    file: '@fontsource/caveat/files/caveat-latin-400-normal.woff',
    url: () => import('@fontsource/caveat/files/caveat-latin-400-normal.woff?url'),
  },
  {
    id: 'homemade-apple',
    label: 'Homemade Apple',
    file: '@fontsource/homemade-apple/files/homemade-apple-latin-400-normal.woff',
    url: () => import('@fontsource/homemade-apple/files/homemade-apple-latin-400-normal.woff?url'),
  },
] as const satisfies readonly SignatureFontEntry[]

export type SignatureFontId = (typeof SIGNATURE_FONTS)[number]['id']

/** The font a new typed mark starts in. */
export const DEFAULT_SIGNATURE_FONT_ID: SignatureFontId = 'dancing-script'

/** The entry of a saved `fontId`, or null for one this build does not bundle. */
export const signatureFontEntry = (id: string): SignatureFontEntry | null =>
  SIGNATURE_FONTS.find((font) => font.id === id) ?? null

/** A font file opened for layout and outlines. Loads fontkit on first use. */
export async function openSignatureFont(bytes: Uint8Array): Promise<SignatureFont> {
  const module = await import('@pdf-lib/fontkit')
  // The UMD build (Node) has `create` on its default export, the ES build on the module.
  const fontkit = module.default ?? module
  return fontkit.create(bytes) as unknown as SignatureFont
}

/**
 * A font loader over a byte loader per font id, each font opened once. A failed load is forgotten,
 * so asking again retries it.
 */
export function cachedSignatureFonts(
  loadBytes: (font: SignatureFontEntry) => Promise<Uint8Array>,
): (id: string) => Promise<SignatureFont> {
  const cache = new Map<string, Promise<SignatureFont>>()
  return (id) => {
    let font = cache.get(id)
    if (!font) {
      const entry = signatureFontEntry(id)
      font = entry
        ? loadBytes(entry).then(openSignatureFont)
        : Promise.reject(new Error('This signature font is not available.'))
      cache.set(id, font)
      font.catch(() => cache.delete(id))
    }
    return font
  }
}

/** The browser's fonts: fetches a font's bundled WOFF once and opens it. */
export const loadSignatureFont = cachedSignatureFonts(async (font) => {
  const { default: url } = await font.url()
  const response = await fetch(url)
  if (!response.ok) throw new Error('The signature font could not be loaded.')
  return new Uint8Array(await response.arrayBuffer())
})
