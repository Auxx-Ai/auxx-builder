/**
 * Font embedding for every PDF writer of rich text: each face is embedded once per document as a
 * subset, only when something drawn asks for it. Shared by the PDF app's export and board export
 * and the builder's sheet PDF, which each kept a copy before.
 *
 * Keys are any string: the bundled families' face keys (`TextFaceKey`, `family:face`) and any face
 * added later (a symbol fallback, say) go through the same cache. Only pdf-lib's types are imported,
 * so a writer that loads pdf-lib lazily (`src/exports/sheet-pdf.ts`) keeps it out of its chunk.
 */
import type { PDFDocument, PDFFont } from 'pdf-lib'
import { parseTextFaceKey, type TextFaceKey, textFaceKey } from '../../geometry/text-fonts'
import type { TextFace } from '../../geometry/text-layout'
import type { PdfFontSource } from './fonts'

/** The embedded subset of a face, embedded on the first call for its key. */
export type EmbeddedFontOf<K extends string = TextFaceKey> = (key: K) => Promise<PDFFont>

type Fontkit = Parameters<PDFDocument['registerFontkit']>[0]

/**
 * Registers `@pdf-lib/fontkit` (needed to embed WOFF faces) on `doc`. The module's UMD build
 * arrives as `default` under Vite and Vitest; pass the imported module as is.
 */
export function registerPdfFontkit(doc: PDFDocument, fontkitModule: unknown): void {
  const module = fontkitModule as { default?: Fontkit }
  doc.registerFontkit(module.default ?? (fontkitModule as Fontkit))
}

/**
 * A per-document font cache over `bytesOf`: each key's bytes are loaded and embedded with
 * `subset: true` once, on first use (a document the writer never asks a face of embeds nothing
 * of it). Fontkit must be registered on `doc` (`registerPdfFontkit`).
 */
export function embeddedFonts<K extends string>(
  doc: PDFDocument,
  bytesOf: (key: K) => Promise<Uint8Array>,
): EmbeddedFontOf<K> {
  const embedded = new Map<K, Promise<PDFFont>>()
  return (key) => {
    let font = embedded.get(key)
    if (!font) {
      font = bytesOf(key).then((bytes) => doc.embedFont(bytes, { subset: true }))
      embedded.set(key, font)
    }
    return font
  }
}

/**
 * `text` as a PDF writer encodes it: a no-break space (U+00A0) as a space. Both draw the same blank
 * advance, but Arimo's and Arimo Narrow's no-break space is the last, empty glyph of their files,
 * and fontkit reads its box past the end of the glyph table ("Trying to access beyond buffer
 * length"), so a sheet with one (Revit text notes carry them) failed to write.
 */
export const pdfEncodableText = (text: string): string => text.replace(/\u00a0/g, ' ')

/** The bundled families' faces from a `PdfFontSource`, by face key. */
export function familyFaceFonts(doc: PDFDocument, source: PdfFontSource): EmbeddedFontOf {
  return embeddedFonts<TextFaceKey>(doc, (key) => {
    const { family, face } = parseTextFaceKey(key)
    return source(face, family)
  })
}

/** Every family a face key names: the bundled families and any added face (`textFaceKey`). */
export type FaceKeyFamily = Parameters<typeof textFaceKey>[0]

/** A face-key font cache asked by face and family (Inter when absent), as the PDF writers ask. */
export const fontByFace =
  (fontOf: EmbeddedFontOf) =>
  (face: TextFace, family: FaceKeyFamily = 'inter'): Promise<PDFFont> =>
    fontOf(textFaceKey(family, face))
