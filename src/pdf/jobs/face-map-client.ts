/**
 * The Fill area session's way to its face maps: the `pdf.face-map` job (`./face-map.ts`) in a
 * worker of the app's job runner, in process where no worker runs (unit tests, Node).
 *
 * - **Cache:** maps by `faceMapKey` (page, view, gap size, boundaries' hash, cell size, necks), the
 *   `PDF_FILL_AREA.cachedMaps` most recently used.
 * - **Latest request wins:** one job at a time; a request made while one runs replaces the one
 *   waiting, which resolves `null`, and so does the running one's caller when a newer request came
 *   meanwhile (its map is still cached). Jobs are not cancelled: a worker stopped mid-job would
 *   lose the page it keeps.
 * - **The page** goes with the first request of a page, and again when the worker answers
 *   `missing` (a new worker, another page in between).
 */
import { PDF_FILL_AREA } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import { type FaceMap, type FaceSegment, faceMapKey, faceMapView } from '../drawing/face-map'
import {
  FACE_MAP_JOB,
  type FaceMapJobInput,
  type FaceMapJobOutput,
  type FaceMapPageData,
  faceMapJob,
} from './face-map'

let registered = false

/** Registers `pdf.face-map` with its worker; again is a no-op. */
export function registerFaceMapJob(): void {
  if (registered) return
  registered = true
  registerJobKind(FACE_MAP_JOB, {
    worker: () =>
      new Worker(new URL('./face-map.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-face-map',
      }),
    handler: () => faceMapJob,
  })
}

/** What a face map is asked for. */
export interface FaceMapRequest {
  /** The page's key (document and page id); the page's data must not change under one key. */
  pageKey: string
  page: FaceMapPageData
  /** The view holding this point; null: the page. */
  at: Point2 | null
  /** Close gaps up to this, real mm; null: none. */
  gapRealMm: number | null
  boundaries?: readonly FaceSegment[]
  cellMm?: number
  /** Split faces at necks up to this, real mm; absent or null: none. */
  maxDoorRealMm?: number | null
  /** False: only the boundaries are edges (the Paint bucket's Markups only); absent: true. */
  drawing?: boolean
  /** The page's box the window may reach (the Paint bucket's); absent: the drawing's extent. */
  extent?: PdfBox | null
}

/** A map, why the page cannot be filled from, or `null` when a newer request superseded it. */
export type FaceMapResult = { map: FaceMap } | { unreadable: string } | null

/** The key a request's map is cached under. */
export const faceMapRequestKey = (request: FaceMapRequest): string =>
  faceMapKey({
    pageKey: request.pageKey,
    view: faceMapView(request.page.views, request.at),
    gapRealMm: request.gapRealMm,
    ...(request.boundaries ? { boundaries: request.boundaries } : {}),
    ...(request.cellMm !== undefined ? { cellMm: request.cellMm } : {}),
    maxDoorRealMm: request.maxDoorRealMm ?? null,
    ...(request.drawing === false ? { drawing: false } : {}),
    ...(request.extent ? { extent: request.extent } : {}),
  })

interface Waiting {
  request: FaceMapRequest
  key: string
  resolve: (result: FaceMapResult) => void
  reject: (error: unknown) => void
}

/** See the file comment. */
export class FaceMapClient {
  private readonly cache = new Map<string, FaceMap>()
  private readonly runner: JobRunner | undefined
  private readonly maxCached: number
  private pending: Waiting | null = null
  private running = false
  /** The page the worker was last sent. */
  private sent: string | null = null
  private disposed = false

  constructor(options: { runner?: JobRunner; maxCached?: number } = {}) {
    this.runner = options.runner
    this.maxCached = Math.max(1, options.maxCached ?? PDF_FILL_AREA.cachedMaps)
  }

  /** The cached map of `request`, or null. */
  cached(request: FaceMapRequest): FaceMap | null {
    return this.hit(faceMapRequestKey(request))
  }

  /** The map of `request` (see the file comment). */
  request(request: FaceMapRequest): Promise<FaceMapResult> {
    const key = faceMapRequestKey(request)
    const known = this.hit(key)
    if (known) return Promise.resolve({ map: known })
    if (this.disposed) return Promise.resolve(null)
    return new Promise((resolve, reject) => {
      this.pending?.resolve(null)
      this.pending = { request, key, resolve, reject }
      if (!this.running) void this.pump()
    })
  }

  /** Forgets the maps of a page (its drawing changed) and that the worker holds it. */
  forget(pageKey: string): void {
    for (const key of [...this.cache.keys()])
      if (key.startsWith(`${pageKey}|`)) this.cache.delete(key)
    if (this.sent === pageKey) this.sent = null
  }

  /** Drops the cache; a waiting request resolves `null`. */
  dispose(): void {
    this.disposed = true
    this.pending?.resolve(null)
    this.pending = null
    this.cache.clear()
  }

  private hit(key: string): FaceMap | null {
    const map = this.cache.get(key)
    if (!map) return null
    this.cache.delete(key)
    this.cache.set(key, map)
    return map
  }

  private store(map: FaceMap): void {
    this.cache.delete(map.key)
    this.cache.set(map.key, map)
    while (this.cache.size > this.maxCached) this.cache.delete(this.cache.keys().next().value!)
  }

  private async pump(): Promise<void> {
    this.running = true
    try {
      while (this.pending && !this.disposed) {
        const job = this.pending
        this.pending = null
        const known = this.hit(job.key)
        if (known) {
          job.resolve({ map: known })
          continue
        }
        try {
          const output = await this.run(job.request)
          if ('map' in output) this.store(output.map)
          // A newer request came meanwhile: it wins.
          if (this.pending || this.disposed) job.resolve(null)
          else job.resolve('map' in output ? { map: output.map } : output)
        } catch (error) {
          this.sent = null
          job.reject(error)
        }
      }
    } finally {
      this.running = false
    }
  }

  private async run(
    request: FaceMapRequest,
  ): Promise<Exclude<FaceMapJobOutput, { missing: true }>> {
    registerFaceMapJob()
    const runner = this.runner ?? jobRunner()
    const input: FaceMapJobInput = {
      pageKey: request.pageKey,
      at: request.at,
      gapRealMm: request.gapRealMm,
      boundaries: (request.boundaries ?? []).map((edge) => ({ a: edge.a, b: edge.b })),
      ...(request.cellMm !== undefined ? { cellMm: request.cellMm } : {}),
      ...(request.maxDoorRealMm ? { maxDoorRealMm: request.maxDoorRealMm } : {}),
      ...(request.drawing === false ? { drawing: false } : {}),
      ...(request.extent ? { extent: request.extent } : {}),
    }
    let output =
      this.sent === request.pageKey
        ? await runner.run(FACE_MAP_JOB, input)
        : await runner.run(FACE_MAP_JOB, { ...input, page: request.page })
    if ('missing' in output)
      output = await runner.run(FACE_MAP_JOB, { ...input, page: request.page })
    if ('missing' in output) throw new Error('The face map worker did not keep the page.')
    this.sent = request.pageKey
    return output
  }
}
