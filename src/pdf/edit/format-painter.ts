/**
 * The state of Match properties (`MP`, with `FP` and the format painter as its aliases, extending
 * pdf-rich-text.md's format painter), one for the PDF app: off, waiting for a markup to pick up
 * from (`sample` null), or holding what was picked up, which each click or marquee paints on the
 * markups it hits (`matchPropertiesMutation`, one undo step each). Escape with a sample drops it,
 * Escape while waiting ends; End in the bar, or starting a tool ends it. While a text is being
 * edited, the format bar's painter button picks up the format at the cursor or paints the held text
 * format onto the selected characters.
 */
import { useSyncExternalStore } from 'react'
import type { PdfMatchSample } from '../commands/match-properties'

export interface PdfFormatPainterState {
  active: boolean
  /** What was picked up; null while waiting for a pick. */
  sample: PdfMatchSample | null
}

export const PDF_FORMAT_PAINTER_OFF: PdfFormatPainterState = Object.freeze({
  active: false,
  sample: null,
})

export interface PdfFormatPainterStore {
  get(): PdfFormatPainterState
  subscribe(listener: () => void): () => void
  /** Starts the painter, with a sample already picked up or waiting for a pick. */
  start(sample: PdfMatchSample | null): void
  /** Holds `sample` (starts the painter if it was off). */
  pick(sample: PdfMatchSample): void
  /** Drops the sample and waits for a new pick (Escape with a sample). */
  drop(): void
  end(): void
}

export function createPdfFormatPainterStore(): PdfFormatPainterStore {
  let state = PDF_FORMAT_PAINTER_OFF
  const listeners = new Set<() => void>()
  const set = (next: PdfFormatPainterState) => {
    if (next.active === state.active && next.sample === state.sample) return
    state = next
    for (const listener of listeners) listener()
  }
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start: (sample) => set({ active: true, sample }),
    pick: (sample) => set({ active: true, sample }),
    drop: () => {
      if (state.active) set({ active: true, sample: null })
    },
    end: () => set(PDF_FORMAT_PAINTER_OFF),
  }
}

let shared: PdfFormatPainterStore | null = null

/** The PDF app's format painter. */
export const pdfFormatPainter = (): PdfFormatPainterStore =>
  (shared ??= createPdfFormatPainterStore())

export function usePdfFormatPainter(
  store: PdfFormatPainterStore = pdfFormatPainter(),
): PdfFormatPainterState {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** The bar's prompt for the step of Match properties. */
export const formatPainterPrompt = (state: PdfFormatPainterState): string =>
  state.sample
    ? 'Click or drag a box over markups to match them. Escape picks another markup.'
    : 'Click the markup to match properties from. Escape ends.'
