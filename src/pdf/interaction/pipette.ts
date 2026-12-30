/**
 * The pipette of the PDF app (decisions C4): a temporary mode in the active page view, started from
 * a color popover's "pick from page" button, that copies the color under the pointer as the view
 * shows it.
 *
 * - One mode for the app (`pdfPipetteStore`): the request of the field that started it, and whether
 *   ⌥/Alt is held (`bare`: the markups are hidden so the bare page can be sampled).
 * - Click (or lifting the finger) commits the color to the field and ends the mode; Shift-click
 *   collects it into the palette the popover showed and stays in the mode; Esc or a right-click
 *   cancels. The keys are read by one window listener installed when this module loads, ahead of
 *   the tools' and grips' own Escape handlers, so Esc only ends the pipette.
 * - Pure math for the page view's sampler and loupe (`src/pdf/view/pipette-loupe.tsx`): the pointer
 *   to a drawing-buffer pixel, the clipped region `readPixels` reads, the region's pixels as the
 *   loupe's rows of hex colors, and where the loupe sits by the pointer or above a finger.
 */
import { useSyncExternalStore } from 'react'

/** What started the pipette: the field's label and what a sample does. */
export interface PdfPipetteRequest {
  /** The field's name (the loupe's accessible name). */
  label: string
  /** Click: applies the color to the field (one undoable edit; the popover records it in Recent). */
  commit(color: string): void
  /** Shift-click: adds the color to the palette the popover showed, without applying it. */
  collect(color: string): void
  /** After the mode ended: the color was committed, or the mode was cancelled or replaced. */
  onEnd?(outcome: 'commit' | 'cancel'): void
}

export interface PdfPipetteState {
  readonly request: PdfPipetteRequest | null
  /** ⌥/Alt held: the page view hides its markups. */
  readonly bare: boolean
}

export interface PdfPipetteStore {
  get(): PdfPipetteState
  subscribe(listener: () => void): () => void
  /** Starts the mode (a running one is cancelled first). */
  start(request: PdfPipetteRequest): void
  /** Esc or a right-click: ends the mode without a color. */
  cancel(): void
  /** A sampled color: `collect` (Shift) keeps the mode, otherwise it commits and ends it. */
  pick(color: string, options?: { collect?: boolean }): void
  setBare(bare: boolean): void
}

const IDLE: PdfPipetteState = Object.freeze({ request: null, bare: false })

export function createPdfPipetteStore(): PdfPipetteStore {
  let state: PdfPipetteState = IDLE
  const listeners = new Set<() => void>()
  const set = (next: PdfPipetteState) => {
    if (next === state) return
    state = next
    for (const listener of [...listeners]) listener()
  }
  const end = (outcome: 'commit' | 'cancel') => {
    const request = state.request
    if (!request) return
    set(IDLE)
    request.onEnd?.(outcome)
  }
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start(request) {
      end('cancel')
      set({ request, bare: false })
    },
    cancel: () => end('cancel'),
    pick(color, options) {
      const request = state.request
      if (!request) return
      if (options?.collect) {
        request.collect(color)
        return
      }
      request.commit(color)
      end('commit')
    },
    setBare(bare) {
      if (!state.request || state.bare === bare) return
      set({ ...state, bare })
    },
  }
}

/** The app's one pipette. */
export const pdfPipetteStore: PdfPipetteStore = createPdfPipetteStore()

export const usePdfPipette = (store: PdfPipetteStore = pdfPipetteStore): PdfPipetteState =>
  useSyncExternalStore(store.subscribe, store.get, store.get)

/**
 * Esc cancels and ⌥/Alt hides the markups while the mode runs. Installed on `window` in the capture
 * phase when this module loads, so it runs before the tools' and grips' Escape listeners (added
 * later, when they start) and stops the event there. Returns the removal (tests).
 */
export function installPdfPipetteKeys(store: PdfPipetteStore, target: Window): () => void {
  const keyDown = (event: KeyboardEvent) => {
    if (!store.get().request) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      store.cancel()
    } else if (event.key === 'Alt') {
      // Also keeps Windows from moving the focus to the browser's menu.
      event.preventDefault()
      store.setBare(true)
    }
  }
  const keyUp = (event: KeyboardEvent) => {
    if (!store.get().request || event.key !== 'Alt') return
    event.preventDefault()
    store.setBare(false)
  }
  const blur = () => store.setBare(false)
  target.addEventListener('keydown', keyDown, { capture: true })
  target.addEventListener('keyup', keyUp, { capture: true })
  target.addEventListener('blur', blur)
  return () => {
    target.removeEventListener('keydown', keyDown, { capture: true })
    target.removeEventListener('keyup', keyUp, { capture: true })
    target.removeEventListener('blur', blur)
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
  installPdfPipetteKeys(pdfPipetteStore, window)

// ── Pixels ────────────────────────────────────────────────────────────────────────────────────

const hexByte = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0')

/** `#rrggbb` of 0–255 channels (alpha ignored: the page view's background is opaque). */
export const rgbToHex = (r: number, g: number, b: number): string =>
  `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`

/** A pixel of the drawing buffer: x from the left, y from the bottom (WebGL's `readPixels`). */
export interface BufferPixel {
  x: number
  y: number
}

/**
 * The drawing-buffer pixel under a point in canvas CSS px (origin top-left): the buffer's size over
 * the canvas's CSS size gives the device pixel ratio, rows count from the bottom.
 */
export function bufferPixelAt(
  point: { x: number; y: number },
  css: { width: number; height: number },
  buffer: { width: number; height: number },
): BufferPixel {
  const sx = css.width > 0 ? buffer.width / css.width : 1
  const sy = css.height > 0 ? buffer.height / css.height : 1
  return { x: Math.floor(point.x * sx), y: buffer.height - 1 - Math.floor(point.y * sy) }
}

/**
 * The block `readPixels` reads for an `n × n` loupe around `center`, clipped to the buffer:
 * `x`, `y`, `width`, `height` in buffer pixels, and where the block sits in the loupe's grid
 * (`column` from the left, `rowFromBottom`). Null when nothing of it lies on the buffer.
 */
export interface PipetteRegion {
  x: number
  y: number
  width: number
  height: number
  column: number
  rowFromBottom: number
}

export function pipetteRegion(
  center: BufferPixel,
  n: number,
  buffer: { width: number; height: number },
): PipetteRegion | null {
  const half = Math.floor(n / 2)
  const left = center.x - half
  const bottom = center.y - half
  const x = Math.max(0, left)
  const y = Math.max(0, bottom)
  const width = Math.min(buffer.width, left + n) - x
  const height = Math.min(buffer.height, bottom + n) - y
  if (width <= 0 || height <= 0) return null
  return { x, y, width, height, column: x - left, rowFromBottom: y - bottom }
}

/**
 * The loupe's `n × n` colors, rows from the top, from the RGBA bytes `readPixels` returned for
 * `region` (rows from the bottom); cells off the buffer are null.
 */
export function loupeCells(
  data: ArrayLike<number>,
  region: PipetteRegion,
  n: number,
): (string | null)[][] {
  const rows: (string | null)[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => null),
  )
  for (let ry = 0; ry < region.height; ry++)
    for (let rx = 0; rx < region.width; rx++) {
      const i = (ry * region.width + rx) * 4
      const rowFromTop = n - 1 - (region.rowFromBottom + ry)
      rows[rowFromTop][region.column + rx] = rgbToHex(data[i], data[i + 1], data[i + 2])
    }
  return rows
}

/** The center cell of the loupe's rows: the color a click takes. */
export const loupeCenter = (cells: readonly (readonly (string | null)[])[]): string | null => {
  const middle = Math.floor(cells.length / 2)
  return cells[middle]?.[middle] ?? null
}

/**
 * Where the loupe's top-left corner sits in the pane (CSS px). A mouse: below right of the pointer,
 * flipped to the other side at the pane's right or bottom edge. A finger: centered above it, so the
 * finger does not cover it, and below it only when there is no room above. Kept inside the pane
 * where it fits.
 */
export function loupePlacement(
  pointer: { x: number; y: number },
  pane: { width: number; height: number },
  loupe: { width: number; height: number },
  touch: boolean,
  gaps: { pointerGapPx: number; touchGapPx: number },
): { left: number; top: number } {
  const clamp = (value: number, size: number, room: number) =>
    Math.max(0, Math.min(value, room - size))
  if (touch) {
    const above = pointer.y - gaps.touchGapPx - loupe.height
    const top = above >= 0 ? above : pointer.y + gaps.touchGapPx
    return {
      left: clamp(pointer.x - loupe.width / 2, loupe.width, pane.width),
      top: clamp(top, loupe.height, pane.height),
    }
  }
  const right = pointer.x + gaps.pointerGapPx
  const below = pointer.y + gaps.pointerGapPx
  const left =
    right + loupe.width <= pane.width ? right : pointer.x - gaps.pointerGapPx - loupe.width
  const top =
    below + loupe.height <= pane.height ? below : pointer.y - gaps.pointerGapPx - loupe.height
  return {
    left: clamp(left, loupe.width, pane.width),
    top: clamp(top, loupe.height, pane.height),
  }
}
