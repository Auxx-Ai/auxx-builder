/**
 * The bundled text faces registered for Canvas 2D (`canvas-markups.ts`: page thumbnails, the
 * board's clip tiles, an agent's page render). The canvas names a face by its family's own name
 * (`TEXT_FONT_FILES`), which only the page's CSS registers for Inter's upright faces; without this
 * the symbol face (STIX Two Math) and the other families fell back to a system font, which may lack
 * ⌀ ≤ ≥ ∠ ℄ ✓. A face is registered and fetched the first time a run paints in it (or when
 * `loadCanvasFonts` asks for it); listeners hear when one has loaded, so a painter that drew with
 * the fallback paints again. Without `FontFace` (tests, a worker without fonts) nothing is
 * registered.
 */
import {
  parseTextFaceKey,
  TEXT_FACES,
  TEXT_FONT_FILES,
  type GlyphFamily,
  type TextFaceKey,
  textFaceKey,
} from '../../../geometry/text-fonts'
import { textFontUrl } from '../../../scene/primitives/text-font-urls'

const FACE_DESCRIPTORS = {
  regular: { weight: '400', style: 'normal' },
  italic: { weight: '400', style: 'italic' },
  bold: { weight: '700', style: 'normal' },
  boldItalic: { weight: '700', style: 'italic' },
} as const

const faces = new Map<TextFaceKey, Promise<void>>()
const loaded = new Set<TextFaceKey>()
const listeners = new Set<() => void>()

function fontSet(): FontFaceSet | null {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts)
    return null
  return document.fonts
}

/**
 * Registers `faceKey`'s face for the canvas and starts loading it (once); returns whether it has
 * loaded. The symbol face is one file under every face key: its four keys share it.
 */
export function ensureCanvasFont(faceKey: TextFaceKey): boolean {
  if (loaded.has(faceKey)) return true
  if (!faces.has(faceKey)) {
    const fonts = fontSet()
    if (!fonts) return false
    const { family, face } = parseTextFaceKey(faceKey)
    const descriptors = FACE_DESCRIPTORS[face]
    const fontFace = new FontFace(
      TEXT_FONT_FILES[family].name,
      `url("${textFontUrl(family, face)}") format("woff")`,
      { weight: descriptors.weight, style: descriptors.style, display: 'block' },
    )
    fonts.add(fontFace)
    const loading = fontFace.load().then(
      () => {
        loaded.add(faceKey)
        for (const listener of listeners) listener()
      },
      // A face that cannot load leaves the system fallback; a later paint does not retry.
      () => undefined,
    )
    faces.set(faceKey, loading)
  }
  return false
}

/** Registers and loads every face of `families` (an agent's render paints once, so it waits). */
export function loadCanvasFonts(families: Iterable<GlyphFamily>): Promise<void> {
  const keys = [...new Set(families)].flatMap((family) =>
    TEXT_FACES.map((face) => textFaceKey(family, face)),
  )
  for (const key of keys) ensureCanvasFont(key)
  return Promise.all(keys.map((key) => faces.get(key))).then(() => undefined)
}

/** Calls `listener` each time a canvas face finishes loading; returns the unsubscribe. */
export function onCanvasFontLoaded(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
