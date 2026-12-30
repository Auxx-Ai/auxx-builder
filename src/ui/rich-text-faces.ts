/**
 * The bundled text faces for HTML that shows rich text (the editing surface, `rich-text-editor.ts`,
 * and the read-only preview, `RichTextView`): every glyph family's four faces registered once per
 * document as `"Auxx <family name>"`, from the same WOFF files the canvas draws with. Kept apart
 * from the editor so the preview registers them without loading ProseMirror.
 */
import {
  type GlyphFamily,
  SYMBOL_FAMILY,
  TEXT_FACES,
  TEXT_FONT_FILES,
  type TextFamily,
} from '../geometry/text-fonts'
import { TEXT_FONT_URLS } from '../scene/primitives/text-font-urls'

const FACE_CSS = {
  regular: { weight: 400, style: 'normal' },
  italic: { weight: 400, style: 'italic' },
  bold: { weight: 700, style: 'normal' },
  boldItalic: { weight: 700, style: 'italic' },
} as const

/**
 * The CSS family list for a bundled family: its faces as registered here, then the symbol face,
 * then the generic family.
 */
export const richTextSurfaceFontFamily = (family: TextFamily): string =>
  `"Auxx ${TEXT_FONT_FILES[family].name}", "Auxx ${TEXT_FONT_FILES[SYMBOL_FAMILY].name}", ${TEXT_FONT_FILES[family].generic}`

/**
 * The `@font-face` rules of every bundled face (glyph families, four faces each). A family without
 * bold (osifont) registers its regular files at weight 700, so the browser draws bold text in them
 * rather than synthesizing a bold. Browsers fetch a face only when text uses it.
 */
function richTextFaceRules(): string[] {
  return (Object.keys(TEXT_FONT_FILES) as GlyphFamily[]).flatMap((family) =>
    TEXT_FACES.map(
      (face) =>
        `@font-face { font-family: "Auxx ${TEXT_FONT_FILES[family].name}"; font-weight: ${FACE_CSS[face].weight}; font-style: ${FACE_CSS[face].style}; font-display: block; src: url("${TEXT_FONT_URLS[family][face]}") format("woff"); }`,
    ),
  )
}

/** Registers the bundled faces once per document. */
export function ensureRichTextFaces(doc: Document): void {
  if (doc.querySelector('style[data-auxx-rich-text-faces]')) return
  const style = doc.createElement('style')
  style.setAttribute('data-auxx-rich-text-faces', '')
  style.textContent = richTextFaceRules().join('\n')
  doc.head.appendChild(style)
}
