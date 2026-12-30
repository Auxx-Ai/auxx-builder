/**
 * The DOM feedback of the page interactions (PDF-2 brief, P2-g), drawn over the canvas in the page
 * view's container: the marquee rectangle (the design editor's `.marquee-overlay`, "Window" or
 * "Crossing") and the Tab hint chip ("Tab · 1/3"; after a touch tap a button that steps). The
 * interactions inside the canvas write it through a small store; this component reads it.
 */
import { useSyncExternalStore } from 'react'
import type { PdfPoint } from '../../integrations/pdf'
import { TabHintChip, tabHintEligible, tabHintIndex } from '../../ui/tab-hint-chip'
import { marqueeLabel, type PaneRect } from './picking'

export interface PageOverlayState {
  marquee: PaneRect | null
  /** The candidates under the pointer Tab cycles (keys), and the cycled one. */
  candidates: readonly { key: string; cycleOnly?: true }[]
  activeKey: string | null
  /** The pointer in pane pixels; null outside the pane. */
  pointer: PdfPoint | null
  /** A touch tap over several candidates: the chip is a button there. */
  tap: PdfPoint | null
}

const EMPTY: PageOverlayState = {
  marquee: null,
  candidates: [],
  activeKey: null,
  pointer: null,
  tap: null,
}

export interface PageOverlayStore {
  get(): PageOverlayState
  set(patch: Partial<PageOverlayState>): void
  subscribe(listener: () => void): () => void
  /** What the tap chip's button does (the interactions' cycle step). */
  next: (() => void) | null
}

export function createPageOverlayStore(): PageOverlayStore {
  let state = EMPTY
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(patch) {
      const keys = Object.keys(patch) as (keyof PageOverlayState)[]
      if (keys.every((key) => patch[key] === state[key])) return
      state = { ...state, ...patch }
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    next: null,
  }
}

export function PageInteractionOverlay({ store }: { store: PageOverlayStore }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const { marquee } = state
  return (
    <>
      {marquee && (
        <div
          className={`marquee-overlay ${marquee.crossing ? 'crossing' : ''}`}
          data-pdf-marquee={marquee.crossing ? 'crossing' : 'window'}
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.right - marquee.left,
            height: marquee.bottom - marquee.top,
          }}
        >
          <span>{marqueeLabel(marquee.crossing)}</span>
        </div>
      )}
      <TabHintChip
        position={state.tap ?? state.pointer}
        index={tabHintIndex(state.candidates, state.activeKey)}
        count={state.candidates.length}
        visible={!marquee && tabHintEligible(state.candidates)}
        cycling={!!state.activeKey}
        restKey={state.candidates.map((c) => c.key).join('|')}
        onNext={state.tap ? () => store.next?.() : undefined}
      />
    </>
  )
}
