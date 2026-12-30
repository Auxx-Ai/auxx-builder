/**
 * The `pdf.snap-classes` job: a page's snap classes (`snapClassesOf`, `../drawing/snap-classes.ts`)
 * in a worker of the app's job runner, in process where no worker runs (unit tests, Node). The page
 * is copied to the worker, not transferred (the linework cache keeps it for snapping); the classes
 * come back transferred.
 *
 * `readerSnapClasses` is what a linework cache over a reader classifies with
 * (`LineworkCacheOptions.classify`): the page's text and layer names read from the reader, the
 * project's edge rules from the request.
 *
 * **SHX text**: the job finds the page's SHX strokes itself (`shxText`, in the worker): AutoCAD's
 * `AutoCAD SHX Text` annotation boxes first (`shxBoxes`, from pdf.js `page.getAnnotations()`
 * through `PdfReader.pageAnnotations` and `shxTextBoxesFromPdfJs`), the geometric detector on the
 * rest, with the `noText` mask from the painted paths (`shxNoTextMask`). The strokes become `shx`
 * (`snapClassesOf`'s `input.shx`, over every class but `ignored`, and the detector's not inside a
 * pattern fill, R16: `input.shxBoxed` tells the boxes' strokes apart); the rows come back beside
 * the classes and `readerSnapClasses` keeps them per page (`shx(pageIndex)`), so a change of the
 * rules classifies again without finding them again.
 */
import { PDF_WALL_PAIRS, snapClassesTimeoutMs } from '../../config/pdf-policy'
import type { PdfReader, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { type JobHandler, type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import { type ShxAnnotationBox, type ShxText, shxNoTextMask, shxText } from '../drawing/shx-text'
import { snapClassesOf } from '../drawing/snap-classes'
import { furnitureMask, type SheetFurniture } from '../drawing/sheet-furniture'
import { hasWallPairs, keepWallPairs } from '../drawing/wall-pairs'
import { shxTextBoxesFromPdfJs } from '../import/shx-text'
import type { SnapClassesRequest } from '../view/linework-cache'

export const SNAP_CLASSES_JOB = 'pdf.snap-classes' as const

export interface SnapClassesJobInput {
  linework: PageLinework
  runs: readonly PdfTextRun[]
  /** Ignores and annotation layers (`RegionEdgeInput` without the layer names). */
  ignore?: { segments: number[]; signatures: string[] }
  annotationLayers?: string[]
  /** Optional content group ids to their names. */
  layerNames?: Record<string, string>
  /**
   * SHX segment indices, sorted (`shxText(...).segments`), when found before; absent, the job finds
   * them when `findShx` is set (else none).
   */
  shx?: Uint32Array | number[]
  /**
   * Of `shx`, the strokes of AutoCAD's SHX annotation boxes (`ShxText.boxed`), which win over
   * pattern fills; the rest are the detector's, which do not (R16). Absent: none.
   */
  shxBoxed?: Uint32Array | number[]
  /** Find the SHX strokes (`shxText`) when `shx` is absent; the rows come back as `shx`. */
  findShx?: boolean
  /** AutoCAD's SHX text annotation boxes of the page, page mm (`shxTextBoxesFromPdfJs`). */
  shxBoxes?: ShxAnnotationBox[]
  /** Real mm per paper mm over the whole page (`snapClassesOf`'s `ratioAt`). Absent: no scale. */
  ratio?: number
  /** The set's sheet furniture (`SheetFurniture.keys`). Absent: none. */
  furniture?: Uint32Array
}

export interface SnapClassesJobOutput {
  /** One `SNAP_CLASS` per segment. */
  classes: Uint8Array
  /** Time spent classifying, ms (finding the SHX strokes included). */
  ms: number
  /** The SHX strokes and rows the job found (`findShx` without `shx`). */
  shx?: ShxText
  /** Of `ms`, the time finding the SHX strokes. */
  shxMs?: number
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.snap-classes': { input: SnapClassesJobInput; output: SnapClassesJobOutput }
  }
}

/** The handler (worker and in process). */
export const snapClassesJob: JobHandler<'pdf.snap-classes'> = (input, context) => {
  // Started: the caller's time limit counts from here, not from the queue.
  context.progress(0, 1)
  const start = performance.now()
  let found: ShxText | undefined
  let shxMs: number | undefined
  if (!input.shx && input.findShx) {
    found = shxText(input.linework, input.shxBoxes ?? [], {
      noText: shxNoTextMask(input.linework),
    })
    shxMs = performance.now() - start
  }
  if (context.signal.aborted) throw new DOMException('Aborted', 'AbortError')
  const shx = input.shx ?? found?.segments
  const shxBoxed = input.shx ? input.shxBoxed : found?.boxed
  const classes = snapClassesOf(input.linework, {
    runs: input.runs,
    ...(input.ignore ? { ignore: input.ignore } : {}),
    ...(input.annotationLayers ? { annotationLayers: input.annotationLayers } : {}),
    ...(input.layerNames ? { layerNames: input.layerNames } : {}),
    ...(shx ? { shx } : {}),
    ...(shxBoxed ? { shxBoxed } : {}),
    ...(input.ratio !== undefined ? { ratioAt: () => input.ratio! } : {}),
    ...(input.furniture ? { furniture: furnitureMask(input.linework, input.furniture) } : {}),
  })
  return {
    classes,
    ms: performance.now() - start,
    ...(found ? { shx: found } : {}),
    ...(shxMs !== undefined ? { shxMs } : {}),
  }
}

let registered = false

/** Registers `pdf.snap-classes` with its worker; again is a no-op. */
export function registerSnapClassesJob(): void {
  if (registered) return
  registered = true
  registerJobKind(SNAP_CLASSES_JOB, {
    worker: () =>
      new Worker(new URL('./snap-classes.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-snap-classes',
      }),
    handler: () => snapClassesJob,
  })
}

/**
 * Runs one page's classes; cancel with `signal` (rejects with an `AbortError`). A job running
 * longer than `timeoutMs` (default `snapClassesTimeoutMs` of its segments, counted from its start,
 * not its wait in the queue) is cancelled too and rejects with a `TimeoutError`: the browser
 * runner ends a worker that does not stop, so a page that classifies slowly never holds one.
 */
export function runSnapClasses(
  input: SnapClassesJobInput,
  options: { runner?: JobRunner; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<SnapClassesJobOutput> {
  registerSnapClassesJob()
  const {
    runner = jobRunner(),
    signal,
    timeoutMs = snapClassesTimeoutMs(input.linework.segmentCount),
  } = options
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal?.reason)
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const started = () => {
    if (timer !== undefined || !Number.isFinite(timeoutMs)) return
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
  }
  const done = () => {
    if (timer !== undefined) clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
  return runner
    .run(SNAP_CLASSES_JOB, input, { signal: controller.signal, onProgress: started })
    .then(
      (output) => {
        done()
        return output
      },
      (error) => {
        done()
        throw timedOut
          ? new DOMException(`Snap classes took over ${timeoutMs} ms`, 'TimeoutError')
          : error
      },
    )
}

const preparing = new WeakMap<PageLinework, Map<string, Promise<void>>>()

/**
 * Classifies a page in a worker and keeps its two-line walls for `readWallPairs`, once per page,
 * scale and text. Never rejects: a page it could not prepare reads as `readWallPairs` decides,
 * which pairs a small page in place and reports a large one as skipped.
 */
export function prepareWallPairs(
  linework: PageLinework,
  ratio: number,
  runs: readonly PdfTextRun[] = [],
  options: { runner?: JobRunner; furniture?: SheetFurniture | null } = {},
): Promise<void> {
  const text = runs.length > 0
  const { furniture, ...job } = options
  const basis = furniture?.basis ?? ''
  if (
    linework.tooDense ||
    linework.segmentCount > PDF_WALL_PAIRS.preparedSegments ||
    !Number.isFinite(ratio) ||
    ratio <= 0 ||
    hasWallPairs(linework, ratio, text, basis)
  )
    return Promise.resolve()
  const running = preparing.get(linework) ?? new Map<string, Promise<void>>()
  preparing.set(linework, running)
  const key = `${ratio}|${text}|${basis}`
  const known = running.get(key)
  if (known) return known
  const reading = runSnapClasses(
    { linework, runs, ratio, ...(furniture ? { furniture: furniture.keys } : {}) },
    job,
  )
    .then(
      ({ classes }) => keepWallPairs(linework, ratio, classes, text, basis),
      () => {},
    )
    .finally(() => running.delete(key))
  running.set(key, reading)
  return reading
}

/** The SHX annotation boxes of a page of `reader` (none when it cannot list annotations). */
async function readerShxBoxes(
  reader: Pick<PdfReader, 'pageAnnotations'>,
  pageIndex: number,
): Promise<ShxAnnotationBox[]> {
  if (!reader.pageAnnotations) return []
  try {
    const { annotations, frame } = await reader.pageAnnotations(pageIndex)
    return shxTextBoxesFromPdfJs(annotations, frame)
  } catch {
    // A page whose annotations cannot be read: the detector alone.
    return []
  }
}

/**
 * The classifier of a linework cache over `reader` (`LineworkCacheOptions.classify`): the page's
 * text runs, the file's layer names and the page's SHX annotation boxes from the reader, the rules
 * from the request. The SHX text found per page is kept (`shx(pageIndex)`, for later readers of
 * the text such as OCR) and handed to the next classifying of that page.
 */
export function readerSnapClasses(
  reader: Pick<PdfReader, 'pageText' | 'layers'> & Partial<Pick<PdfReader, 'pageAnnotations'>>,
  options: { runner?: JobRunner } = {},
) {
  const shxByPage = new Map<number, ShxText>()
  const classify = async (
    pageIndex: number,
    linework: PageLinework,
    request: SnapClassesRequest,
    signal: AbortSignal,
  ): Promise<Uint8Array> => {
    const known = shxByPage.get(pageIndex)
    const [text, layers, shxBoxes] = await Promise.all([
      reader.pageText(pageIndex),
      reader.layers().catch(() => []),
      known ? [] : readerShxBoxes(reader, pageIndex),
    ])
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const layerNames = Object.fromEntries(layers.map((layer) => [layer.id, layer.name]))
    const out = await runSnapClasses(
      {
        linework,
        runs: text.runs,
        ...(request.ignore ? { ignore: request.ignore } : {}),
        ...(request.annotationLayers ? { annotationLayers: request.annotationLayers } : {}),
        ...(request.furniture ? { furniture: request.furniture } : {}),
        ...(Object.keys(layerNames).length ? { layerNames } : {}),
        ...(known
          ? { shx: known.segments, ...(known.boxed ? { shxBoxed: known.boxed } : {}) }
          : { findShx: true, shxBoxes }),
      },
      { ...(options.runner ? { runner: options.runner } : {}), signal },
    )
    if (out.shx) shxByPage.set(pageIndex, out.shx)
    return out.classes
  }
  return Object.assign(classify, {
    /** The SHX text found on page `pageIndex` (null until its first classifying). */
    shx: (pageIndex: number): ShxText | null => shxByPage.get(pageIndex) ?? null,
  })
}
