/**
 * A scene's content changes at page/tile boundaries; its orthographic camera can move between
 * those boundaries without reconciling the scene. The exact camera remains available to picking
 * and the small overlay subtree, independently of the content snapshot React reads.
 */
import { PDF_PAGE_VIEW, PDF_VIEW } from '../../config/pdf-policy'
import { pagePixelSize } from '../../integrations/pdf'
import type { PdfCamera } from '../workspace/contracts'
import { pagesInRect, type PageStack, type ViewportSize, visibleRect } from './page-layout'
import { tileLevel } from './tile-schedule'

/** Geometry only: no readers, allocations of tile jobs, cache reads or drawing work. */
export function sceneCameraContentKey(
  stack: PageStack,
  camera: PdfCamera,
  size: ViewportSize,
  pixelRatio: number,
): string {
  const rect = visibleRect(camera, size)
  const visible = pagesInRect(stack, rect)
  const around = pagesInRect(stack, rect, PDF_VIEW.pagesAroundVisible)
  const levels = [...new Set([tileLevel(camera.zoom, 1), tileLevel(camera.zoom, pixelRatio)])]
  const parts = [String(camera.zoom), `p:${around.join(',')}`, `v:${visible.join(',')}`]
  for (const index of visible) {
    const slot = stack.slots[index]
    // Where the page lies: a sheet's real size read above it moves it and the camera together, and
    // the scene must take both at once or it draws the pages of the old camera on the new stack.
    parts.push(`${index}@${slot.top}`)
    for (const level of levels) {
      if (level === null) continue
      const pixels = pagePixelSize(slot.pageSize, slot.rotation, level)
      const tile = (mm: number) => Math.floor((mm * level) / PDF_VIEW.tileSizePx)
      parts.push(
        `${index}:${level}:${Math.max(0, tile(rect.minX - slot.left))},${Math.min(Math.ceil(pixels.width / PDF_VIEW.tileSizePx) - 1, tile(rect.maxX - slot.left))},${Math.max(0, tile(slot.top - rect.maxY))},${Math.min(Math.ceil(pixels.height / PDF_VIEW.tileSizePx) - 1, tile(slot.top - rect.minY))}`,
      )
    }
  }
  return parts.join('|')
}

export interface SceneCameraSnapshot {
  camera: PdfCamera
  moving: boolean
}

const sameCamera = (a: PdfCamera, b: PdfCamera) =>
  a.zoom === b.zoom && a.pan.x === b.pan.x && a.pan.y === b.pan.y

/** Timers are supplied by the canvas's owner window, including popped-out tiles. */
export function createSceneCameraMotion(
  initial: PdfCamera,
  options: {
    key(camera: PdfCamera): string
    scheduleRest(callback: () => void, ms: number): unknown
    cancelRest(handle: unknown): void
  },
) {
  let camera = initial
  let key = options.key(initial)
  let snapshot: SceneCameraSnapshot = { camera, moving: false }
  let timer: unknown = null
  const listeners = new Set<() => void>()
  const exactListeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const cancelRest = () => {
    if (timer !== null) options.cancelRest(timer)
    timer = null
  }
  return {
    read: () => snapshot,
    readCamera: () => camera,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeCamera(listener: () => void) {
      exactListeners.add(listener)
      return () => {
        exactListeners.delete(listener)
      }
    },
    update(next: PdfCamera) {
      const moved = !sameCamera(camera, next)
      if (moved) camera = next
      const nextKey = options.key(next)
      if (nextKey !== key) {
        key = nextKey
        snapshot = { camera, moving: moved || snapshot.moving }
        notify()
      }
      if (moved) {
        for (const listener of [...exactListeners]) listener()
        cancelRest()
        // An already-loaded range needs no React update merely to enter or leave motion.
        if (snapshot.moving) {
          timer = options.scheduleRest(() => {
            timer = null
            snapshot = { camera, moving: false }
            notify()
          }, PDF_PAGE_VIEW.tileLevelSettleMs)
        }
      }
    },
    dispose() {
      cancelRest()
    },
  }
}

export type SceneCameraMotion = ReturnType<typeof createSceneCameraMotion>

/** Coalesce input bursts while retaining an explicit synchronous flush for picking. */
export function createSceneCameraFrame(
  request: (callback: () => void) => number,
  cancel: (id: number) => void,
  apply: (camera: PdfCamera) => void,
) {
  let frame: number | null = null
  let pending: PdfCamera | null = null
  const flush = () => {
    if (frame !== null) cancel(frame)
    frame = null
    const camera = pending
    pending = null
    if (camera) apply(camera)
  }
  return {
    update(camera: PdfCamera) {
      pending = camera
      if (frame === null) frame = request(flush)
    },
    flush,
    dispose() {
      if (frame !== null) cancel(frame)
      frame = null
      pending = null
    },
  }
}
