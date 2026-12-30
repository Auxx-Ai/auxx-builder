/**
 * The toned copies of sheet previews: one copy per preview and look, made once, one per task,
 * newest first, then found at once. So a toggle never draws from the PDF, a row scrolled back into
 * view costs a lookup, and a scroll tick does no tone work. The preview itself is only read;
 * nothing here writes to its store or its caches.
 *
 * Copies are freed with their original (`forget`, where an owner revokes its object URL) or, for a
 * data URL no one frees, past the limits here: the owners' own caches hold as many.
 */
import type { PdfRotation } from '../../integrations/pdf'
import type { PagePhotos, PagePixels } from './page-photos'
import {
  findPreviewPhotos,
  maskOfFoundPhotos,
  maskOfPagePhotos,
  tonePreviewRows,
} from './preview-tone'

/** The looks with a copy. */
export type TonedLook = 'dim' | 'dark'

/** A page's own answer (`PagePhotos`), where the page view has read it, and the turn drawn with. */
export interface PreviewPageAnswer {
  answer: PagePhotos
  rotation: PdfRotation
}

/** A copy made: `objectUrl`s are revoked when dropped. */
export interface TonedCopy {
  url: string
  objectUrl: boolean
  /** About what it holds, bytes. */
  bytes: number
}

export type PreviewToneWork = (
  url: string,
  look: TonedLook,
  page: PreviewPageAnswer | null,
) => Promise<TonedCopy>

/** As many as the owners keep (`SHEET_THUMBNAILS_KEPT`). */
const ORIGINALS_KEPT = 400
const BYTES_KEPT = 128 * 1024 * 1024

interface Kept extends TonedCopy {
  /** From the page's own answer, so no later answer can improve it. */
  exact: boolean
}

type Listener = (url: string) => void

interface Job {
  url: string
  look: TonedLook
  page: PreviewPageAnswer | null
  listeners: Set<Listener>
}

export interface PreviewToneCache {
  /** The copy of `url` in `look`, now; null when there is none yet. */
  tonedOf(url: string, look: TonedLook): string | null
  /** Whether a copy should be asked for: none yet, or a page's answer can improve the one there is. */
  wanted(url: string, look: TonedLook, hasAnswer: boolean): boolean
  /**
   * Asks for a copy; `listener` hears what to show, the copy or the original where none could be
   * made. The call returned lets go: a copy nobody waits for and not begun is not made.
   */
  request(
    url: string,
    look: TonedLook,
    page: PreviewPageAnswer | null,
    listener: Listener,
  ): () => void
  /** Frees the copies of `url`: its owner has let it go. */
  forget(url: string): void
  stats(): { originals: number; bytes: number; waiting: number }
}

export function createPreviewToneCache(options: {
  work: PreviewToneWork
  revoke?: (url: string) => void
  /** Runs `task` later, in a task of its own. */
  schedule?: (task: () => void) => void
  originalsKept?: number
  bytesKept?: number
}): PreviewToneCache {
  const { work } = options
  const revoke = options.revoke ?? ((url) => URL.revokeObjectURL(url))
  const schedule = options.schedule ?? ((task) => void setTimeout(task, 0))
  const originalsKept = options.originalsKept ?? ORIGINALS_KEPT
  const bytesKept = options.bytesKept ?? BYTES_KEPT
  /** By original, least recently used first. Nested: an original's data URL is a long string. */
  const copies = new Map<string, Partial<Record<TonedLook, Kept>>>()
  let bytes = 0
  /** Waiting, newest last; and the one at work, whose answer goes to its own listeners. */
  const waiting: Job[] = []
  let running = false
  let scheduled = false

  const drop = (kept: Kept) => {
    bytes -= kept.bytes
    if (kept.objectUrl) revoke(kept.url)
  }
  const forget = (url: string) => {
    const entry = copies.get(url)
    if (!entry) return
    copies.delete(url)
    if (entry.dim) drop(entry.dim)
    if (entry.dark) drop(entry.dark)
  }
  const keep = (url: string, look: TonedLook, kept: Kept) => {
    const entry = copies.get(url) ?? {}
    const before = entry[look]
    if (before) drop(before)
    entry[look] = kept
    bytes += kept.bytes
    copies.delete(url)
    copies.set(url, entry)
    while (copies.size > 1 && (copies.size > originalsKept || bytes > bytesKept)) {
      const oldest = copies.keys().next().value as string
      if (oldest === url) break
      forget(oldest)
    }
  }
  const pump = () => {
    if (running || scheduled || waiting.length === 0) return
    scheduled = true
    schedule(() => {
      scheduled = false
      const job = waiting.pop()
      if (!job) return
      running = true
      void work(job.url, job.look, job.page)
        .then(
          (copy) => {
            keep(job.url, job.look, { ...copy, exact: !!job.page })
            return copy.url
          },
          // A preview that cannot be read shows as it is: never left blank.
          () => job.url,
        )
        .then((shown) => {
          running = false
          for (const listener of [...job.listeners]) listener(shown)
          pump()
        })
    })
  }
  return {
    tonedOf(url, look) {
      const entry = copies.get(url)
      const kept = entry?.[look]
      if (!entry || !kept) return null
      copies.delete(url)
      copies.set(url, entry)
      return kept.url
    },
    wanted(url, look, hasAnswer) {
      const kept = copies.get(url)?.[look]
      return !kept || (hasAnswer && !kept.exact)
    },
    request(url, look, page, listener) {
      let job = waiting.find((each) => each.look === look && each.url === url)
      if (job) {
        job.page ??= page
        // Asked again: it is wanted now, so it goes first.
        waiting.splice(waiting.indexOf(job), 1)
      } else job = { url, look, page, listeners: new Set() }
      const asked = job
      asked.listeners.add(listener)
      waiting.push(asked)
      pump()
      return () => {
        asked.listeners.delete(listener)
        if (asked.listeners.size > 0) return
        const at = waiting.indexOf(asked)
        if (at >= 0) waiting.splice(at, 1)
      }
    },
    forget,
    stats: () => ({ originals: copies.size, bytes, waiting: waiting.length }),
  }
}

/** A preview from this many pixels is toned in parts, with its copy encoded off this thread. */
const LARGE_PREVIEW_PX = 1_000_000
/** The longest task of a large preview's tone, about. */
const PART_MS = 8
/** The longest side, px, photos are looked for at. */
const FIND_LONG_EDGE_PX = 512

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function readableCanvas(width: number, height: number) {
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('The preview could not be read.')
  return { canvas, context }
}

/** The preview at `FIND_LONG_EDGE_PX` at most: what `findPreviewPhotos` reads of a large picture. */
function pixelsForFinding(image: HTMLImageElement, own: ImageData): PagePixels {
  const longest = Math.max(own.width, own.height)
  if (longest <= FIND_LONG_EDGE_PX) return own
  const scale = FIND_LONG_EDGE_PX / longest
  const { canvas, context } = readableCanvas(
    Math.max(1, Math.round(own.width * scale)),
    Math.max(1, Math.round(own.height * scale)),
  )
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const small = context.getImageData(0, 0, canvas.width, canvas.height)
  canvas.width = 0
  return small
}

/** A preview's copy, drawn from its own pixels on a canvas that is then let go. */
const browserTone: PreviewToneWork = async (url, look, page) => {
  const image = new Image()
  image.src = url
  await image.decode()
  const width = image.naturalWidth
  const height = image.naturalHeight
  const { canvas, context } = readableCanvas(width, height)
  // On white, as a page's paper is: a stored picture may be transparent.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height)
  const answer = page?.answer ?? findPreviewPhotos(pixelsForFinding(image, pixels))
  const mask = page
    ? maskOfPagePhotos(page.answer, width, height, page.rotation)
    : maskOfFoundPhotos(answer, width, height)
  const large = width * height >= LARGE_PREVIEW_PX
  if (!large) tonePreviewRows(pixels.data, width, 0, height, look, { white: answer.white, mask })
  else {
    let row = 0
    while (row < height) {
      const began = performance.now()
      while (row < height && performance.now() - began < PART_MS) {
        const to = Math.min(height, row + 16)
        tonePreviewRows(pixels.data, width, row, to, look, { white: answer.white, mask })
        row = to
      }
      if (row < height) await nextTask()
    }
  }
  context.putImageData(pixels, 0, 0)
  try {
    if (!large) {
      // At once: `toBlob` waits for an idle moment, a full second while a scroll keeps this thread busy.
      const dataUrl = canvas.toDataURL('image/png')
      return { url: dataUrl, objectUrl: false, bytes: dataUrl.length }
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('The preview could not be kept.')
    return { url: URL.createObjectURL(blob), objectUrl: true, bytes: blob.size }
  } finally {
    canvas.width = 0
  }
}

/** The copies of every preview on screen. */
export const previewToneCache = createPreviewToneCache({ work: browserTone })
