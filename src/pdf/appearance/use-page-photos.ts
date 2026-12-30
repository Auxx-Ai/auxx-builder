/**
 * A page's photos for its tone (`PA-0`'s report): the placements read once per file and page,
 * classified once per layer visibility from the page's low-resolution image. Session memory only,
 * freed with the reader: no document record is written and no tile is drawn.
 *
 * The page view asks only for pages not in Original (`usePagePhotos`), so a page in Original never
 * has its operator list read. A read waits its turn, newest first, and a page that leaves the view
 * while waiting is not read; what is already reading finishes, since pdf.js cannot cancel it.
 *
 * Until a page has its answer it holds at the paper's color, for at most `PAGE_HOLD_CAP_MS`
 * (`pageHeldAtPaper`), so no photo flashes inverted. A page with no images only waits for the read.
 * A change of layers keeps the last answer while the new one is drawn: the page does not blink.
 */
import { useEffect, useRef, useState } from 'react'
import type { PdfReader, PdfRotation } from '../../integrations/pdf'
import {
  NO_PAGE_PHOTOS,
  PAGE_HOLD_CAP_MS,
  type PagePhotos,
  type PagePixels,
  type PhotoCluster,
  classifyPage,
  clusterPlacements,
  pageHeldAtPaper,
} from './page-photos'
import type { PageToneMode } from './tone'

/** Operator lists read at once, over every file. */
const CONCURRENT_READS = 2
/** The longest side, px, of the picture read: the classification rule was set at about 1,000. */
const MAX_READ_EDGE = 2048

/** The image a preview is drawn from: an `ImageBitmap` in the app. */
export type PreviewImage = CanvasImageSource & { width: number; height: number }

/** The pixels of `image` as a texture holds it (`PagePixels`), or null when it cannot be read. */
export function readPreviewPixels(image: PreviewImage): PagePixels | null {
  const longest = Math.max(image.width, image.height)
  if (!(longest > 0)) return null
  const scale = Math.min(1, MAX_READ_EDGE / longest)
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height)
  canvas.width = 0
  canvas.height = 0
  return { data, width, height }
}

/** What the store knows of a page. */
export interface PagePhotoSnapshot {
  /** The placements have been read (or could not be). */
  imagesRead: boolean
  /** The answer for these layers: none on a page with no images, as soon as that is known. */
  answer: PagePhotos | null
  /** The last answer for any layers. */
  latest: PagePhotos | null
}

const NOTHING_KNOWN: PagePhotoSnapshot = { imagesRead: false, answer: null, latest: null }

interface PageEntry {
  reader: PdfReader
  sourceIndex: number
  clusters: readonly PhotoCluster[] | null
  /** Waiting for its turn, reading, or done. */
  state: 'waiting' | 'reading' | 'read'
  answers: Map<string, PagePhotos>
  latest: PagePhotos | null
  classifying: Set<string>
  listeners: Set<() => void>
}

export interface PagePhotoStore {
  /** Asks for the page's placements; `listener` hears every change until the returned call. */
  watch(reader: PdfReader, sourceIndex: number, listener: () => void): () => void
  snapshot(reader: PdfReader, sourceIndex: number, layerKey: string): PagePhotoSnapshot
  /** Classifies the page for `layerKey` from `image`, in a task of its own, once. */
  classify(
    reader: PdfReader,
    sourceIndex: number,
    layerKey: string,
    image: PreviewImage,
    rotation: PdfRotation,
  ): void
}

export function createPagePhotoStore(
  options: { readPixels?: (image: PreviewImage) => PagePixels | null; concurrency?: number } = {},
): PagePhotoStore {
  const readPixels = options.readPixels ?? readPreviewPixels
  const concurrency = options.concurrency ?? CONCURRENT_READS
  const pages = new WeakMap<PdfReader, Map<number, PageEntry>>()
  const queue: PageEntry[] = []
  let reading = 0

  const entryOf = (reader: PdfReader, sourceIndex: number) => pages.get(reader)?.get(sourceIndex)
  const notify = (entry: PageEntry) => {
    for (const listener of [...entry.listeners]) listener()
  }

  const pump = () => {
    while (reading < concurrency && queue.length > 0) {
      const entry = queue.pop() as PageEntry
      entry.state = 'reading'
      reading++
      const read = entry.reader.pageImages?.(entry.sourceIndex) ?? Promise.resolve([])
      void read
        .then(
          (placements) => clusterPlacements(placements),
          // A page that cannot be read has no photos to leave out.
          () => [],
        )
        .then((clusters) => {
          entry.clusters = clusters
          entry.state = 'read'
          reading--
          notify(entry)
          pump()
        })
    }
  }

  return {
    watch(reader, sourceIndex, listener) {
      let byPage = pages.get(reader)
      if (!byPage) {
        byPage = new Map()
        pages.set(reader, byPage)
      }
      let entry = byPage.get(sourceIndex)
      if (!entry) {
        entry = {
          reader,
          sourceIndex,
          clusters: null,
          state: 'waiting',
          answers: new Map(),
          latest: null,
          classifying: new Set(),
          listeners: new Set(),
        }
        byPage.set(sourceIndex, entry)
        queue.push(entry)
        pump()
      }
      const watched = entry
      watched.listeners.add(listener)
      return () => {
        watched.listeners.delete(listener)
        if (watched.listeners.size > 0 || watched.state !== 'waiting') return
        queue.splice(queue.indexOf(watched), 1)
        pages.get(reader)?.delete(sourceIndex)
      }
    },
    snapshot(reader, sourceIndex, layerKey) {
      const entry = entryOf(reader, sourceIndex)
      if (!entry?.clusters) return NOTHING_KNOWN
      if (entry.clusters.length === 0)
        return { imagesRead: true, answer: NO_PAGE_PHOTOS, latest: NO_PAGE_PHOTOS }
      return {
        imagesRead: true,
        answer: entry.answers.get(layerKey) ?? null,
        latest: entry.latest,
      }
    },
    classify(reader, sourceIndex, layerKey, image, rotation) {
      const entry = entryOf(reader, sourceIndex)
      const clusters = entry?.clusters
      if (!entry || !clusters?.length) return
      if (entry.answers.has(layerKey) || entry.classifying.has(layerKey)) return
      entry.classifying.add(layerKey)
      // One page in a task: several previews arriving together make no long task.
      setTimeout(() => {
        entry.classifying.delete(layerKey)
        let answer = NO_PAGE_PHOTOS
        try {
          const pixels = readPixels(image)
          if (pixels) answer = classifyPage(clusters, pixels, rotation)
        } catch {
          // A closed image, a lost canvas: toned whole, not left unanswered.
        }
        entry.answers.set(layerKey, answer)
        entry.latest = answer
        notify(entry)
      }, 0)
    },
  }
}

const sharedStore = createPagePhotoStore()

/**
 * A page's answer if the page view has it; reads nothing and draws nothing. A sheet preview asks
 * (`use-preview-tone.tsx`): with no answer it decides from its own pixels.
 */
export function knownPagePhotos(
  reader: PdfReader,
  sourceIndex: number,
  layerKey: string,
): PagePhotos | null {
  return sharedStore.snapshot(reader, sourceIndex, layerKey).answer
}

/** A page that is not in Original, as the page view asks for it. */
export interface PagePhotoRequest {
  pageId: string
  mode: PageToneMode
  reader: PdfReader
  sourceIndex: number
  layerKey: string
  /** The page's low-resolution image, drawn with these layers and this rotation; null until ready. */
  preview: { image: PreviewImage; rotation: PdfRotation } | null
}

/** What a page shows: `held` draws the paper's color instead of its images. */
export interface PageTone extends PagePhotos {
  held: boolean
}

const NOT_HELD: PageTone = { ...NO_PAGE_PHOTOS, held: false }

const readerIds = new WeakMap<PdfReader, number>()
let nextReaderId = 1
const readerId = (reader: PdfReader) => {
  let id = readerIds.get(reader)
  if (id === undefined) {
    id = nextReaderId++
    readerIds.set(reader, id)
  }
  return id
}

const requestKey = (request: PagePhotoRequest) =>
  `${readerId(request.reader)}:${request.sourceIndex}`

interface Watcher {
  unwatch(): void
  timer: ReturnType<typeof setTimeout> | null
  capped: boolean
}

/** One view's watch over its pages: their reads, their classifications and their holds. */
export function createPagePhotoWatch(store: PagePhotoStore, onChange: () => void) {
  const watchers = new Map<string, Watcher>()
  let wanted: readonly PagePhotoRequest[] = []

  const stop = (watcher: Watcher) => {
    if (watcher.timer !== null) clearTimeout(watcher.timer)
    watcher.unwatch()
  }

  const sync = (requests: readonly PagePhotoRequest[] = wanted) => {
    wanted = requests
    const keys = new Set<string>()
    for (const request of requests) {
      const key = requestKey(request)
      keys.add(key)
      const { reader, sourceIndex, layerKey, preview } = request
      let watcher = watchers.get(key)
      if (!watcher) {
        const made: Watcher = {
          capped: false,
          timer: setTimeout(() => {
            made.capped = true
            made.timer = null
            onChange()
          }, PAGE_HOLD_CAP_MS),
          unwatch: () => {},
        }
        watchers.set(key, made)
        watcher = made
        made.unwatch = store.watch(reader, sourceIndex, () => {
          sync()
          onChange()
        })
      }
      const known = store.snapshot(reader, sourceIndex, layerKey)
      if ((known.answer || known.latest) && watcher.timer !== null) {
        clearTimeout(watcher.timer)
        watcher.timer = null
      }
      if (known.imagesRead && !known.answer && preview)
        store.classify(reader, sourceIndex, layerKey, preview.image, preview.rotation)
    }
    for (const [key, watcher] of watchers) {
      if (keys.has(key)) continue
      stop(watcher)
      watchers.delete(key)
    }
  }

  return {
    sync,
    /** What each requested page shows now. */
    tones(requests: readonly PagePhotoRequest[]): Map<string, PageTone> {
      const tones = new Map<string, PageTone>()
      for (const request of requests) {
        const known = store.snapshot(request.reader, request.sourceIndex, request.layerKey)
        const shown = known.answer ?? known.latest
        const held = pageHeldAtPaper({
          mode: request.mode,
          classified: !!shown,
          capped: watchers.get(requestKey(request))?.capped ?? false,
          imagesRead: known.imagesRead,
          previewReady: !!request.preview,
        })
        tones.set(request.pageId, { ...(shown ?? NO_PAGE_PHOTOS), held })
      }
      return tones
    },
    dispose() {
      for (const watcher of watchers.values()) stop(watcher)
      watchers.clear()
      wanted = []
    },
  }
}

/**
 * The tone of each requested page. `onChange` draws the view again: it fires only for these pages,
 * when an answer comes or a hold ends, never for a camera move.
 */
export function usePagePhotos(
  requests: readonly PagePhotoRequest[],
  onChange: () => void,
): (pageId: string) => PageTone {
  const latestChange = useRef(onChange)
  latestChange.current = onChange
  const [watch] = useState(() => createPagePhotoWatch(sharedStore, () => latestChange.current()))
  useEffect(() => {
    watch.sync(requests)
  })
  useEffect(() => () => watch.dispose(), [watch])
  const tones = watch.tones(requests)
  return (pageId) => tones.get(pageId) ?? NOT_HELD
}
