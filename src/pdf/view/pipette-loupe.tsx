/**
 * The pipette's parts in the page view (the mode is `src/pdf/interaction/pipette.ts`):
 *
 * - `PipetteSampler`, inside the canvas while the mode runs: a frame hook (`useFrame` with a
 *   positive priority, so it draws the frame itself) that draws the scene and reads the pixels
 *   around the pointer with `readPixels` straight after, in the same task, so the drawing buffer is
 *   still there without `preserveDrawingBuffer`. The colors are those shown, after the sRGB output
 *   conversion. `sampleAt` draws and reads at once (a click or a lifted finger between frames).
 * - `PipetteLoupe`, over the canvas: the magnified pixels with the center pixel outlined and its hex
 *   below, beside the pointer or above a finger.
 */
import { useFrame, useThree } from '@react-three/fiber'
import { type Ref, useEffect, useImperativeHandle, useSyncExternalStore } from 'react'
import { PDF_PIPETTE } from '../../config/pdf-policy'
import {
  bufferPixelAt,
  loupeCells,
  loupeCenter,
  loupePlacement,
  pipetteRegion,
} from '../interaction/pipette'

/** The pointer over the canvas, CSS px from its top-left corner. */
export interface PipettePointer {
  x: number
  y: number
  touch: boolean
}

/** One reading: the loupe's colors (rows from the top), the center's hex and where it was read. */
export interface PipetteSample {
  cells: (string | null)[][]
  hex: string | null
  pointer: PipettePointer
  /** The canvas's CSS size (the pane the loupe stays inside). */
  pane: { width: number; height: number }
}

/** The latest sample, for the loupe (outside the canvas's React tree, so frames re-render it only). */
export interface PipetteSampleStore {
  get(): PipetteSample | null
  set(sample: PipetteSample | null): void
  subscribe(listener: () => void): () => void
}

export function createPipetteSampleStore(): PipetteSampleStore {
  let sample: PipetteSample | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => sample,
    set(next) {
      if (next === sample) return
      sample = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** What the page view's pointer handling asks of the sampler. */
export interface PipetteSamplerHandle {
  /** Draws a frame and reads at `pointer` at once. */
  sampleAt(pointer: PipettePointer): PipetteSample | null
  /** Asks for a frame (the pointer moved). */
  invalidate(): void
}

export function PipetteSampler({
  pointer,
  samples,
  handle,
}: {
  /** The pointer, read every frame; null: off the canvas. */
  pointer: { readonly current: PipettePointer | null }
  samples: PipetteSampleStore
  handle: Ref<PipetteSamplerHandle | null>
}) {
  const { gl, scene, camera, invalidate } = useThree()
  const draw = () => {
    gl.setRenderTarget(null)
    gl.render(scene, camera)
  }
  const read = (at: PipettePointer): PipetteSample | null => {
    const context = gl.getContext()
    const canvas = gl.domElement
    const pane = { width: canvas.clientWidth, height: canvas.clientHeight }
    const buffer = { width: context.drawingBufferWidth, height: context.drawingBufferHeight }
    const n = PDF_PIPETTE.pixels
    const region = pipetteRegion(bufferPixelAt(at, pane, buffer), n, buffer)
    if (!region) return null
    const data = new Uint8Array(region.width * region.height * 4)
    context.readPixels(
      region.x,
      region.y,
      region.width,
      region.height,
      context.RGBA,
      context.UNSIGNED_BYTE,
      data,
    )
    const cells = loupeCells(data, region, n)
    return { cells, hex: loupeCenter(cells), pointer: at, pane }
  }
  // Priority 1: R3F leaves the drawing to this hook while it is mounted.
  useFrame(() => {
    draw()
    const at = pointer.current
    samples.set(at ? read(at) : null)
  }, 1)
  useImperativeHandle(
    handle,
    () => ({
      sampleAt(at) {
        draw()
        const sample = read(at)
        samples.set(sample)
        return sample
      },
      invalidate,
    }),
    [gl, scene, camera, invalidate, samples],
  )
  // The crosshair over the canvas (a drawing tool sets its own cursor on the canvas too).
  useEffect(() => {
    const canvas = gl.domElement
    const before = canvas.style.cursor
    canvas.style.cursor = 'crosshair'
    invalidate()
    return () => {
      canvas.style.cursor = before
      samples.set(null)
      invalidate()
    }
  }, [gl, invalidate, samples])
  return null
}

const LOUPE_SIZE = PDF_PIPETTE.pixels * PDF_PIPETTE.cellPx

export function PipetteLoupe({ label, samples }: { label: string; samples: PipetteSampleStore }) {
  const sample = useSyncExternalStore(samples.subscribe, samples.get, samples.get)
  if (!sample) return null
  const n = PDF_PIPETTE.pixels
  const middle = Math.floor(n / 2)
  const size = { width: LOUPE_SIZE + 2, height: LOUPE_SIZE + 2 + PDF_PIPETTE.labelPx }
  const at = loupePlacement(sample.pointer, sample.pane, size, sample.pointer.touch, PDF_PIPETTE)
  const cell = PDF_PIPETTE.cellPx
  return (
    <div
      role="status"
      aria-label={`${label}: ${sample.hex ?? 'no color'}`}
      data-pdf-pipette-loupe=""
      data-hex={sample.hex ?? ''}
      className="pointer-events-none absolute z-20 overflow-hidden rounded-md border border-primary-400 bg-white shadow-md dark:bg-primary-900"
      style={{ left: at.left, top: at.top, width: size.width }}
    >
      <div
        className="relative"
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${n}, ${cell}px)`,
          gridAutoRows: `${cell}px`,
          width: LOUPE_SIZE,
          height: LOUPE_SIZE,
        }}
      >
        {sample.cells.flatMap((row, r) =>
          row.map((color, c) => (
            <span
              // Fixed grid positions.
              key={`${r}:${c}`}
              style={{ background: color ?? 'transparent' }}
            />
          )),
        )}
        <span
          aria-hidden="true"
          className="absolute"
          style={{
            left: middle * cell - 1,
            top: middle * cell - 1,
            width: cell + 2,
            height: cell + 2,
            boxShadow: '0 0 0 1px #000, inset 0 0 0 1px #fff',
          }}
        />
      </div>
      <div
        className="flex items-center justify-center gap-1.5 font-mono text-xs"
        style={{ height: PDF_PIPETTE.labelPx }}
      >
        <span
          aria-hidden="true"
          className="size-2.5 rounded-sm border border-primary-300"
          style={{ background: sample.hex ?? 'transparent' }}
        />
        {sample.hex ?? '—'}
      </div>
    </div>
  )
}
