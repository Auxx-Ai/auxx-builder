/**
 * Where a PDF page paints its images (chosen in `PA-0`, whose report holds the comparison with
 * pdf.js's own image tracker): the rectangles the page's tone leaves out of a photograph. Read from
 * the operator list `readLinework` reads, so the two share one list on the page (the annotations
 * the page view draws included), and walked on the main thread in chunks.
 *
 * - **Followed:** the transformation matrix through `save`, `restore`, `transform`, form XObjects
 *   (matrix and `/BBox` clip) and annotations; `clip`/`eoClip` with the next `constructPath`, as an
 *   axis-aligned box. A clip that is no rectangle is its bounding box: the caller reads the pixels.
 * - **Recorded:** `paintImageXObject` and `paintInlineImageXObject`, as the image's unit square under
 *   the matrix: an origin and two edges, so a rotated or mirrored image is exact.
 * - **Not recorded:** a stencil (`paintImageMaskXObject`) is ink, and an image in a tiling pattern
 *   lies outside this list. The list read here is not optimized, so no folded image ops occur.
 * - **Optional content** is not followed: an image on a hidden layer is listed, reads as paper in
 *   the page's pixels, and follows the tone.
 *
 * Coordinates are fractions of the unrotated page's box, origin at its lower-left corner, Y up.
 */
import { PDF_CONTENT_SNAP } from '../../config/pdf-policy'
import {
  type Box,
  IDENTITY,
  LINEWORK_OPS,
  type LineworkPageSource,
  type Matrix,
  clipShape,
  compose,
  isMatrix,
} from './linework'
import { type PdfPageFrame, mmPerUserUnit } from './page-geometry'

/** One image painted on a page, in fractions of the unrotated page (see the module comment). */
export interface PageImagePlacement {
  /** The corner of the image's unit square at (0, 0). */
  origin: { x: number; y: number }
  /** The image's unit square's edges, from `origin`. */
  edgeS: { x: number; y: number }
  edgeT: { x: number; y: number }
  /** The clip in force as a box, or null when nothing clips. */
  clip: { minX: number; minY: number; maxX: number; maxY: number } | null
}

export interface ReadPageImagesOptions {
  signal?: AbortSignal
  /** Overrides `PDF_CONTENT_SNAP.operatorsPerChunk` (tests). */
  operatorsPerChunk?: number
}

interface WalkState {
  ctm: Matrix
  /** The clip's box in page mm, or null when nothing clips. */
  clip: Box | null
}

/** A rectangle as a path buffer (pdf.js `DrawOPS`), for `clipShape`. */
const rectPath = (r: ArrayLike<number>) => [
  0,
  r[0],
  r[1],
  1,
  r[2],
  r[1],
  1,
  r[2],
  r[3],
  1,
  r[0],
  r[3],
  4,
]

const abortError = () => new DOMException('Reading the page was canceled.', 'AbortError')
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function intersect(a: Box | null, b: Box): Box {
  if (!a) return b
  return {
    minX: Math.max(a.minX, b.minX),
    minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX),
    maxY: Math.min(a.maxY, b.maxY),
  }
}

/** The page's images (see the module comment). Rejects with an `AbortError` when `signal` aborts. */
export async function readPageImages(
  page: LineworkPageSource,
  options: ReadPageImagesOptions = {},
): Promise<readonly PageImagePlacement[]> {
  const { signal } = options
  const chunk = Math.max(1, options.operatorsPerChunk ?? PDF_CONTENT_SNAP.operatorsPerChunk)
  if (signal?.aborted) throw abortError()
  const { fnArray, argsArray } = await page.getOperatorList()
  if (signal?.aborted) throw abortError()

  const frame: PdfPageFrame = { view: page.view, userUnit: page.userUnit || 1 }
  const mm = mmPerUserUnit(frame)
  const x0 = Math.min(frame.view[0], frame.view[2])
  const y0 = Math.min(frame.view[1], frame.view[3])
  const widthMm = Math.abs(frame.view[2] - frame.view[0]) * mm
  const heightMm = Math.abs(frame.view[3] - frame.view[1]) * mm
  /** User space to page mm. */
  const toPage: Matrix = [mm, 0, 0, mm, -x0 * mm, -y0 * mm]

  const placements: PageImagePlacement[] = []
  let state: WalkState = { ctm: IDENTITY, clip: null }
  const saved: WalkState[] = []
  /** Form XObjects and annotations: the state and save depth to return to. */
  const frames: { state: WalkState; saved: number }[] = []
  let pendingClip = false

  const applyClip = (path: ArrayLike<number>, m: Matrix) => {
    const shape = clipShape(path, m)
    if (shape) state = { ...state, clip: intersect(state.clip, shape.box) }
  }
  const endFrame = () => {
    const back = frames.pop()
    if (back) {
      state = back.state
      saved.length = Math.min(saved.length, back.saved)
    }
  }
  const record = () => {
    const m = compose(toPage, state.ctm)
    if (Math.abs(m[0] * m[3] - m[1] * m[2]) === 0) return
    const { clip } = state
    if (clip && !(clip.maxX > clip.minX && clip.maxY > clip.minY)) return
    placements.push({
      origin: { x: m[4] / widthMm, y: m[5] / heightMm },
      edgeS: { x: m[0] / widthMm, y: m[1] / heightMm },
      edgeT: { x: m[2] / widthMm, y: m[3] / heightMm },
      clip: clip && {
        minX: clip.minX / widthMm,
        minY: clip.minY / heightMm,
        maxX: clip.maxX / widthMm,
        maxY: clip.maxY / heightMm,
      },
    })
  }

  for (let i = 0; i < fnArray.length; i++) {
    if (i > 0 && i % chunk === 0) {
      await nextTask()
      if (signal?.aborted) throw abortError()
    }
    const args = argsArray[i] as readonly unknown[] | null
    switch (fnArray[i]) {
      case LINEWORK_OPS.save:
        saved.push(state)
        break
      case LINEWORK_OPS.restore:
        state = saved.pop() ?? state
        break
      case LINEWORK_OPS.transform:
        if (args && args.length >= 6)
          state = { ...state, ctm: compose(state.ctm, args as unknown as ArrayLike<number>) }
        break
      case LINEWORK_OPS.clip:
      case LINEWORK_OPS.eoClip:
        pendingClip = true
        break
      case LINEWORK_OPS.constructPath: {
        if (!pendingClip) break
        pendingClip = false
        const raw = (args?.[1] as readonly unknown[] | undefined)?.[0]
        if (raw && typeof (raw as ArrayLike<number>).length === 'number')
          applyClip(raw as ArrayLike<number>, compose(toPage, state.ctm))
        break
      }
      case LINEWORK_OPS.paintFormXObjectBegin: {
        frames.push({ state, saved: saved.length })
        const matrix = args?.[0]
        if (isMatrix(matrix)) state = { ...state, ctm: compose(state.ctm, matrix) }
        const bbox = args?.[1] as ArrayLike<number> | null | undefined
        if (bbox && bbox.length >= 4) applyClip(rectPath(bbox), compose(toPage, state.ctm))
        break
      }
      case LINEWORK_OPS.paintFormXObjectEnd:
      case LINEWORK_OPS.endAnnotation:
        endFrame()
        break
      case LINEWORK_OPS.beginAnnotation: {
        frames.push({ state, saved: saved.length })
        // As pdf.js draws it: the page's frame clipped to its rectangle, then its transforms.
        const rect = args?.[1] as ArrayLike<number> | null | undefined
        const transform = args?.[2]
        const matrix = args?.[3]
        let ctm = IDENTITY
        if (isMatrix(transform)) ctm = compose(ctm, transform)
        if (isMatrix(matrix)) ctm = compose(ctm, matrix)
        state = { ctm: IDENTITY, clip: null }
        if (rect && rect.length >= 4) applyClip(rectPath(rect), toPage)
        state = { ...state, ctm }
        break
      }
      case LINEWORK_OPS.paintImageXObject:
      case LINEWORK_OPS.paintInlineImageXObject:
        record()
        break
    }
  }
  return placements
}
