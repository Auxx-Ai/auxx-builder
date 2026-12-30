/**
 * What the left panel reads from a document's reader, cached per reader: bookmarks, layers and
 * page thumbnails (the search reads the text through the sheet store, `store-search.ts`). A reader
 * is shared by every tab of its document, so the cache lives as long as the reader does.
 */
import { useEffect, useState } from 'react'
import {
  normalizeRotation,
  type PdfBookmark,
  type PdfLayer,
  type PdfReader,
  type PdfRotation,
} from '../../integrations/pdf'
import { usePdfFormRevisions } from '../forms/form-drawing'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'
import { type PdfRegionImage, regionDrawerOf, releaseRegionImage } from '../view/region-drawer'
import { storedThumbnail } from '../view/sheet-previews'
import {
  retryDroppedThumbnail,
  sharedThumbnailQueue,
  storedThumbnailQueue,
  THUMBNAIL_DROPPED,
} from './shared-thumbnail-queue'
import { cacheOf, readerPageTexts } from './reader-cache'

export { readerPageTexts }

/** The reader's bookmarks and layers; empty while they load, or when the reader fails. */
export function useReaderOutline(reader: PdfReader | null): {
  bookmarks: readonly PdfBookmark[]
  layers: readonly PdfLayer[]
} {
  const [state, setState] = useState<{
    reader: PdfReader | null
    bookmarks: readonly PdfBookmark[]
    layers: readonly PdfLayer[]
  }>({ reader: null, bookmarks: [], layers: [] })
  useEffect(() => {
    if (!reader) return
    let live = true
    const cache = cacheOf(reader)
    cache.bookmarks ??= reader.bookmarks().catch(() => [])
    cache.layers ??= reader.layers().catch(() => [])
    void Promise.all([cache.bookmarks, cache.layers]).then(([bookmarks, layers]) => {
      if (live) setState({ reader, bookmarks, layers })
    })
    return () => {
      live = false
    }
  }, [reader])
  return state.reader === reader ? state : { bookmarks: [], layers: [] }
}

/** The longer side of a thumbnail as drawn, px (shown at half size for sharp screens). */
export const THUMBNAIL_EDGE_PX = 160

/**
 * The longer side of a large tile's picture on a sharp screen, px (item views plan, "Picture
 * resolution"): a second size, drawn only when such a tile asks for it.
 */
export const THUMBNAIL_LARGE_EDGE_PX = 320

/** The picture size for a box `boxPx` CSS px wide at `pixelRatio`: 160 px unless it needs 320. */
export function thumbnailEdgeFor(boxPx: number, pixelRatio: number): number {
  return boxPx * Math.max(1, pixelRatio) > THUMBNAIL_EDGE_PX * 1.1
    ? THUMBNAIL_LARGE_EDGE_PX
    : THUMBNAIL_EDGE_PX
}

const visibilityKey = (visibility: Readonly<Record<string, boolean>>) =>
  Object.keys(visibility)
    .sort()
    .map((id) => `${id}:${visibility[id] ? 1 : 0}`)
    .join(',')

/** A page's thumbnail: its image URL once drawn, or that it could not be drawn. */
export interface PdfThumbnail {
  url: string | null
  failed: boolean
}

const NO_THUMBNAIL: PdfThumbnail = { url: null, failed: false }

/**
 * A page's thumbnail (the file's page only: the panel paints the markups over it) once `shown` is
 * true (the row scrolled into the panel), turned by `rotation` (the page's total turn, as the
 * page view draws it) with the tab's layer visibility; neither a URL nor failed while it draws or
 * before it is shown. A failure is not cached: the row asks again when it mounts again. `edgePx`
 * is the drawn size's longer side (`THUMBNAIL_EDGE_PX`, or `THUMBNAIL_LARGE_EDGE_PX` for large
 * tiles on sharp screens); each size is cached on its own, as is each form revision of the page.
 */
/**
 * A drawn region image as a PNG data URL, released. Encoded here, as this size takes milliseconds:
 * `convertToBlob` waits for an idle moment, a full second while a scroll keeps this thread busy.
 */
async function regionImageUrl(image: PdfRegionImage): Promise<string> {
  try {
    if ('getContext' in image) return image.toDataURL('image/png')
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('The thumbnail could not be made.')
    context.drawImage(image, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    releaseRegionImage(image)
  }
}

/**
 * Thumbnails of project sheet files (`fileKey`, its SHA-256) by file and thumbnail key, as data
 * URLs: kept beyond any reader, as a sheet's file is open only near the page in view (a reader
 * closed takes its own cache with it), least recently used dropped past `SHEET_THUMBNAILS_KEPT`.
 */
const sheetThumbnails = new Map<string, string>()
const SHEET_THUMBNAILS_KEPT = 400

function sheetThumbnailOf(key: string): string | null {
  const url = sheetThumbnails.get(key)
  if (url === undefined) return null
  sheetThumbnails.delete(key)
  sheetThumbnails.set(key, url)
  return url
}

function keepSheetThumbnail(key: string, url: string) {
  sheetThumbnails.set(key, url)
  while (sheetThumbnails.size > SHEET_THUMBNAILS_KEPT)
    sheetThumbnails.delete(sheetThumbnails.keys().next().value as string)
}

/** Decoded page images, last used last: a row a list mounts again draws at once. */
const decodedImages = new Map<string, HTMLImageElement>()
const DECODED_IMAGES_KEPT = 400

function keepDecodedImage(url: string, image: HTMLImageElement) {
  decodedImages.delete(url)
  decodedImages.set(url, image)
  while (decodedImages.size > DECODED_IMAGES_KEPT)
    decodedImages.delete(decodedImages.keys().next().value as string)
}

/** The page image of `url` if it is decoded, now the last used. */
export function decodedImageOf(url: string): HTMLImageElement | null {
  const image = decodedImages.get(url)
  if (image) keepDecodedImage(url, image)
  return image ?? null
}

const decodingImages = new Map<string, Promise<HTMLImageElement>>()

/** Decodes the page image once across concurrent consumers, then keeps it. */
export function decodeImage(url: string): Promise<HTMLImageElement> {
  const cached = decodedImageOf(url)
  if (cached) return Promise.resolve(cached)
  const pending = decodingImages.get(url)
  if (pending) return pending
  const image = new Image()
  image.src = url
  const done = image.decode().then(() => {
    keepDecodedImage(url, image)
    return image
  })
  decodingImages.set(url, done)
  // A failed decode must be retryable. Both success and failure release the pending entry.
  void done.then(
    () => decodingImages.delete(url),
    () => decodingImages.delete(url),
  )
  return done
}

/**
 * Stored pictures being made into thumbnails. A row lives for less than a picture takes while a list
 * scrolls fast, so the work is not the row's: cancelled with it, no thumbnail would ever finish.
 */
const SHEET_THUMBNAILS_AT_ONCE = 3
const askSheetThumbnail = storedThumbnailQueue<string>(
  SHEET_THUMBNAILS_AT_ONCE,
  SHEET_THUMBNAILS_KEPT,
)

/**
 * `sheetKey`'s thumbnail from the file's stored picture, kept and decoded before it is known, so a
 * row mounted after it needs no frame to show it; null when none is stored that shows it.
 */
function storedSheetThumbnail(
  sheetKey: string,
  fileKey: string,
  sourceIndex: number,
  rotation: PdfRotation,
  edgePx: number,
  layerVisibility: Readonly<Record<string, boolean>>,
): Promise<string | null | typeof THUMBNAIL_DROPPED> {
  return askSheetThumbnail(sheetKey, async () => {
    const stored = await storedThumbnail(fileKey, sourceIndex, rotation, edgePx, layerVisibility)
    if (!stored) return null
    const url = await regionImageUrl(stored)
    await decodeImage(url).catch(() => {})
    keepSheetThumbnail(sheetKey, url)
    return url
  })
}

/**
 * Reader thumbnails share a bounded queue across every list and tile, too. A job belongs to the
 * reader/key, not the first row that asked: that row can unmount while another list still needs
 * its image. At most three replays run; old waiting requests are dropped before opening a page.
 */
const askReaderThumbnail = sharedThumbnailQueue<string>(3, SHEET_THUMBNAILS_KEPT)
const readerThumbnailIds = new WeakMap<PdfReader, number>()
let nextReaderThumbnailId = 0

registerPerfProbe('pdfThumbnailCache', () => ({
  stored: sheetThumbnails.size,
  decoded: decodedImages.size,
  decoding: decodingImages.size,
  readerJobs: askReaderThumbnail.size(),
}))

function readerThumbnailKey(reader: PdfReader, key: string): string {
  let id = readerThumbnailIds.get(reader)
  if (id === undefined) {
    id = ++nextReaderThumbnailId
    readerThumbnailIds.set(reader, id)
  }
  return `${id}|${key}`
}

/**
 * `fileKey`: the page is of a project's sheet file (`sf-<sha256>` page ids): its stored picture
 * makes the thumbnail with no reader, so a row far from the page in view shows its sheet too
 * (perf/sheet-parse-once); the reader draws it where no picture is stored.
 */
export function useThumbnail(
  reader: PdfReader | null,
  sourceIndex: number,
  rotation: PdfRotation,
  layerVisibility: Readonly<Record<string, boolean>>,
  shown: boolean,
  edgePx: number = THUMBNAIL_EDGE_PX,
  fileKey: string | null = null,
): PdfThumbnail {
  // The page's form revision: a changed value on the page draws it anew.
  const formRevision = usePdfFormRevisions(reader)(sourceIndex)
  const base = `${sourceIndex}|${rotation}|${visibilityKey(layerVisibility)}|${edgePx}|`
  const key = `${base}${formRevision}`
  // A stored picture shows no form values.
  const sheetKey = fileKey && !formRevision ? `${fileKey}|${key}` : null
  const cached =
    (sheetKey ? sheetThumbnailOf(sheetKey) : null) ??
    (reader ? (cacheOf(reader).thumbnails.get(key) ?? null) : null)
  // A sheet file's thumbnail is the file's, whichever reader (or none) draws it.
  const owner = sheetKey ? null : reader
  const stateKey = sheetKey ?? key
  const [state, setState] = useState<{ reader: PdfReader | null; key: string } & PdfThumbnail>({
    reader: null,
    key: '',
    ...NO_THUMBNAIL,
  })
  useEffect(() => {
    if (!shown || (!reader && !sheetKey)) return
    if (sheetKey ? sheetThumbnails.has(sheetKey) : cacheOf(reader!).thumbnails.has(key)) return
    const controller = new AbortController()
    let releaseDrawing: (() => void) | undefined
    const drawnUrl = (): Promise<string | null> => {
      if (!reader || controller.signal.aborted) return Promise.resolve(null)
      const request = askReaderThumbnail(readerThumbnailKey(reader, key), async () => {
        const thumbnails = cacheOf(reader).thumbnails
        const cached = thumbnails.get(key)
        if (cached) return cached
        const pages = await reader.pages()
        const image = await regionDrawerOf(reader)({
          pageIndex: sourceIndex,
          pxPerMm: 1,
          longEdgePx: edgePx,
          // The reader adds the file's own /Rotate, as it does for the page view.
          viewRotation: normalizeRotation(rotation - (pages[sourceIndex]?.rotation ?? 0)),
          layerVisibility,
          transient: true,
          priority: 'near',
        })
        const url = await regionImageUrl(image)
        // Decode once before publishing; a sidebar and several bars share this decoded image.
        await decodeImage(url).catch(() => {})
        thumbnails.set(key, url)
        while (thumbnails.size > SHEET_THUMBNAILS_KEPT)
          thumbnails.delete(thumbnails.keys().next().value as string)
        return url
      })
      releaseDrawing = request.release
      return request.done
    }
    const load = () => {
      const image =
        sheetKey && fileKey
          ? storedSheetThumbnail(
              sheetKey,
              fileKey,
              sourceIndex,
              rotation,
              edgePx,
              layerVisibility,
            ).then((url) =>
              url === THUMBNAIL_DROPPED
                ? THUMBNAIL_DROPPED
                : (url ?? (controller.signal.aborted ? null : drawnUrl())),
            )
          : drawnUrl()
      void image
        .then((url) => {
          if (controller.signal.aborted) return
          if (url === THUMBNAIL_DROPPED) {
            retryDroppedThumbnail(controller.signal, load)
            return
          }
          if (!url) {
            // The bounded queue may drop an older waiting request. A still-visible row must
            // retry instead of remaining a placeholder forever. Back off to avoid retry storms.
            if (reader && releaseDrawing) {
              releaseDrawing()
              releaseDrawing = undefined
              retryDroppedThumbnail(controller.signal, load)
            }
            return
          }
          if (sheetKey) keepSheetThumbnail(sheetKey, url)
          setState({ reader: owner, key: stateKey, url, failed: false })
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setState({ reader: owner, key: stateKey, url: null, failed: true })
        })
    }
    load()
    return () => {
      controller.abort()
      releaseDrawing?.()
    }
    // `layerVisibility` is part of `key`; `owner` and `stateKey` follow `reader` and the keys.
  }, [reader, sourceIndex, rotation, key, base, shown, edgePx, sheetKey, fileKey])
  if (cached) return { url: cached, failed: false }
  return state.reader === owner && state.key === stateKey
    ? { url: state.url, failed: state.failed }
    : NO_THUMBNAIL
}
