/**
 * The `pdf.ocr` worker job: runs `PaddleOnnxEngine` off the main thread over rendered RGBA tile
 * buffers transferred to the worker, reporting per-tile progress and honoring `AbortSignal`.
 */
import {
  type JobHandler,
  type JobProgress,
  type JobRunner,
  jobRunner,
  registerJobKind,
} from '../../jobs'
import { PaddleOnnxEngine, type PaddleModelManifest } from './paddle-onnx'
import type { OcrTileImage, OcrTileRun } from './types'

export const OCR_JOB = 'pdf.ocr' as const

export interface OcrJobInput {
  tiles: OcrTileImage[]
  manifest?: Partial<PaddleModelManifest>
  preferWebGpu?: boolean
}

export interface OcrJobOutput {
  /** The runs of every tile as read, for `mergeTiledRuns` once the page's tiles are all in. */
  runs: OcrTileRun[]
  modelVersion: string
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.ocr': { input: OcrJobInput; output: OcrJobOutput }
  }
}

let cachedEngine: { key: string; engine: PaddleOnnxEngine } | null = null

function engineFor(input: OcrJobInput): PaddleOnnxEngine {
  const key = JSON.stringify([input.manifest ?? null, input.preferWebGpu ?? true])
  if (cachedEngine && cachedEngine.key === key) return cachedEngine.engine
  cachedEngine?.engine.dispose()
  const engine = new PaddleOnnxEngine({
    manifest: input.manifest,
    preferWebGpu: input.preferWebGpu,
  })
  cachedEngine = { key, engine }
  return engine
}

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('OCR job aborted', 'AbortError')
    : Object.assign(new Error('OCR job aborted'), { name: 'AbortError' })
}

/** Worker handler for `pdf.ocr`: recognizes every tile; the caller merges and cleans the runs. */
export const ocrJob: JobHandler<'pdf.ocr'> = async (input, context) => {
  const engine = engineFor(input)
  const runs: OcrTileRun[] = []
  const total = input.tiles.length
  context.progress(0, total)
  for (let i = 0; i < total; i++) {
    if (context.signal.aborted) throw abortError()
    const tileRuns = await engine.recognizeTile(input.tiles[i]!, context.signal)
    for (const run of tileRuns) runs.push(run)
    context.progress(i + 1, total)
  }
  return { runs, modelVersion: engine.modelVersion }
}

let registered = false

/** Registers `pdf.ocr` with its dedicated module worker; calling again is a no-op. */
export function registerOcrJob(): void {
  if (registered) return
  registered = true
  registerJobKind(OCR_JOB, {
    worker: () =>
      new Worker(new URL('./ocr.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-ocr',
      }),
    handler: () => ocrJob,
  })
}

export interface RunOcrJobOptions {
  manifest?: Partial<PaddleModelManifest>
  preferWebGpu?: boolean
  signal?: AbortSignal
  onProgress?: JobProgress
  runner?: JobRunner
  activity?: boolean
}

/**
 * Runs `pdf.ocr` over `tiles`, transferring each tile's underlying `ArrayBuffer` to the worker.
 */
export function runOcrJob(
  tiles: OcrTileImage[],
  options: RunOcrJobOptions = {},
): Promise<OcrJobOutput> {
  registerOcrJob()
  const runner = options.runner ?? jobRunner()
  const buffers = new Set<ArrayBuffer>()
  for (const tile of tiles) {
    const buf = tile.data.buffer
    if (buf instanceof ArrayBuffer) buffers.add(buf)
  }
  const input: OcrJobInput = {
    tiles,
    ...(options.manifest ? { manifest: options.manifest } : {}),
    ...(options.preferWebGpu !== undefined ? { preferWebGpu: options.preferWebGpu } : {}),
  }
  return runner.run(OCR_JOB, input, {
    transfer: [...buffers],
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    ...(options.activity !== undefined ? { activity: options.activity } : {}),
  })
}
