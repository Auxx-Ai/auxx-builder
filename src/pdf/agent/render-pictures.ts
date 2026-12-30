/**
 * Real images in agent renders: before `render_page` paints a page's markups, each image markup's
 * file is loaded from the asset store and reduced to the next power-of-two width at or above what
 * the picture needs (at most `RENDER_PICTURES.maxWidthPx`, never wider than the file), and that
 * copy is kept in a cache by asset id and width, so a page of dozens of photos decodes each once at
 * a small size. The copies are cache, never document data; crop and flip are applied when they are
 * drawn (`paintMarkups`). An image whose file is not available (a headless run with no files) keeps
 * the placeholder with its file name, and the count says so.
 */
import type { Affine2 } from '../../geometry/affine2'
import type { CanvasPicture, CanvasPictureSource } from '../markups/render/canvas-markups'
import type { PdfMarkup } from '../model/markup'

export const RENDER_PICTURES = Object.freeze({
  /** The widest reduced copy, px. */
  maxWidthPx: 2048,
  /** How many reduced copies the cache keeps (the least recently used goes first). */
  maxCached: 64,
})

/** A decoded, reduced picture. */
export interface DecodedPicture {
  image: CanvasImageSource
  width: number
  height: number
  /** Frees it (an `ImageBitmap`'s `close`); called when the cache drops it. */
  close?(): void
}

/** Decodes `bytes` (PNG or JPEG) at `width` px wide, its aspect kept; null when it cannot. */
export type PictureDecoder = (
  bytes: Uint8Array,
  mediaType: string,
  width: number,
) => Promise<DecodedPicture | null>

/** The browser's decoder: `createImageBitmap` resized as it decodes. */
export const browserPictureDecoder: PictureDecoder = async (bytes, mediaType, width) => {
  if (typeof createImageBitmap !== 'function') return null
  try {
    const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mediaType }), {
      resizeWidth: width,
      resizeQuality: 'high',
    })
    return {
      image: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    }
  } catch {
    return null
  }
}

const cache = new Map<string, Promise<DecodedPicture | null>>()

/** Empties the cache (tests; a memory warning). */
export function clearRenderPictureCache(): void {
  for (const entry of cache.values()) void entry.then((picture) => picture?.close?.())
  cache.clear()
}

/** The width a picture is reduced to for `neededPx` of its whole width: a power of two, capped. */
export function reducedPictureWidth(neededPx: number, pixelWidth: number): number {
  const need = Math.max(1, Math.ceil(neededPx))
  const pow2 = 2 ** Math.ceil(Math.log2(need))
  return Math.max(1, Math.min(pow2, RENDER_PICTURES.maxWidthPx, pixelWidth))
}

function cached(
  key: string,
  load: () => Promise<DecodedPicture | null>,
): Promise<DecodedPicture | null> {
  const held = cache.get(key)
  if (held) {
    // Most recently used last.
    cache.delete(key)
    cache.set(key, held)
    return held
  }
  const loading = load().catch(() => null)
  cache.set(key, loading)
  while (cache.size > RENDER_PICTURES.maxCached) {
    const [oldest, entry] = cache.entries().next().value as [string, Promise<DecodedPicture | null>]
    cache.delete(oldest)
    void entry.then((picture) => picture?.close?.())
  }
  // A failed load is not kept: the file may come later.
  void loading.then((picture) => {
    if (!picture && cache.get(key) === loading) cache.delete(key)
  })
  return loading
}

/** What loading a page's pictures came to. */
export interface LoadedRenderPictures {
  source: CanvasPictureSource
  /** Image markups drawn with their file. */
  drawn: number
  /** Image markups whose file was not available (drawn as a placeholder with the file name). */
  notLoaded: number
}

/**
 * The pictures of the image markups among `markups` at the size `toPx` draws them, read through
 * `bytes` (null: no files here) and decoded by `decode`.
 */
export async function loadRenderPictures(input: {
  markups: readonly PdfMarkup[]
  toPx: Affine2
  bytes: ((assetId: string) => Promise<Uint8Array | null>) | null
  decode?: PictureDecoder
}): Promise<LoadedRenderPictures> {
  const decode = input.decode ?? browserPictureDecoder
  const pictures = new Map<string, CanvasPicture>()
  let drawn = 0
  let notLoaded = 0
  const pxPerMm = Math.hypot(input.toPx[0], input.toPx[1])
  await Promise.all(
    input.markups.map(async (markup) => {
      if (markup.kind !== 'image') return
      const g = markup.geometry
      // The whole picture's width at the size its shown part is drawn.
      const shownPx = g.box.widthMm * pxPerMm
      const neededPx = shownPx / (g.crop?.width ?? 1)
      const width = reducedPictureWidth(neededPx, g.pixelWidth)
      const picture = input.bytes
        ? await cached(`${g.assetId}:${width}`, async () => {
            const bytes = await input.bytes!(g.assetId)
            return bytes ? decode(bytes, g.mediaType, width) : null
          })
        : null
      if (picture) {
        pictures.set(markup.id, picture)
        drawn++
      } else notLoaded++
    }),
  )
  return { source: (id) => pictures.get(id) ?? null, drawn, notLoaded }
}
