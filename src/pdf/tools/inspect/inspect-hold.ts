/**
 * Holding Alt for Inspect, as Space holds Pan: bare Alt over a page in Select or Pan runs Inspect
 * until it is released, then the tool before it comes back. Unlike Space it is a real tool run, not
 * a flag on the canvas: Inspect has state of its own.
 *
 * The press waits `INSPECT_HOLD_DELAY_MS`, so that the Alt of a shortcut (`Alt ←`, `⌥⌘V`) starts
 * nothing. A window being dragged when Alt comes up finishes first. Cards outlive the run until
 * dismissed: `stays` tells the app to leave them when the tool's windows go.
 */
import { useEffect, useRef, useState } from 'react'
import { isElement } from '../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../app-windows/listen'
import { useAppShown } from '../../../shell/app-visibility'
import { pdfKeyIgnored } from '../../app/keys'

export const INSPECT_HOLD_DELAY_MS = 100
/** How far a press may move and still dismiss the cards as a click, screen px. */
const DISMISS_CLICK_PX = 5
/** The pages' canvas (`page-view.tsx`); grips, cards and panels sit above it or beside it. */
const PAGE_CANVAS = '[data-pdf-page-canvas]'
/** The cards' layer: Escape in a card is the card's. */
const INSPECT_CARDS = '[data-pdf-inspect-overlay]'

export type InspectHoldPhase = 'idle' | 'armed' | 'held' | 'releasing' | 'spent'

export interface InspectHoldControllerOptions {
  /** Whether a press may start now: read at the press and again when the wait ends. */
  canArm(): boolean
  /** The run holds a window being dragged. */
  busy(): boolean
  start(): void
  end(): void
  /** Runs `run` after `ms`; returns the cancel. */
  schedule(run: () => void, ms: number): () => void
}

/**
 * The hold's steps, free of `window` so they are unit-tested. `spent`: Alt is still down but this
 * press is over (it was a shortcut, or Escape ended the run), so only its release leads anywhere.
 */
export function createInspectHold(options: InspectHoldControllerOptions) {
  let phase: InspectHoldPhase = 'idle'
  let cancel: (() => void) | null = null
  const stopWaiting = () => {
    cancel?.()
    cancel = null
  }
  const finish = (next: InspectHoldPhase) => {
    phase = next
    options.end()
  }
  return {
    phase: () => phase,
    running: () => phase === 'held' || phase === 'releasing',
    altDown() {
      if (phase !== 'idle' || !options.canArm()) return
      phase = 'armed'
      cancel = options.schedule(() => {
        cancel = null
        if (phase !== 'armed') return
        if (options.canArm()) {
          phase = 'held'
          options.start()
        } else phase = 'spent'
      }, INSPECT_HOLD_DELAY_MS)
    },
    /** Any key but Alt, Shift (Alt Shift adds a comparison) and Escape. */
    otherKey() {
      if (phase === 'armed') {
        stopWaiting()
        phase = 'spent'
      } else if (phase === 'held' && !options.busy()) finish('spent')
    },
    altUp() {
      if (phase === 'armed') {
        stopWaiting()
        phase = 'idle'
      } else if (phase === 'spent') phase = 'idle'
      else if (phase === 'held') {
        if (options.busy()) phase = 'releasing'
        else finish('idle')
      }
    },
    /** The window dragged past the release is done. */
    settled() {
      if (phase === 'releasing') finish('idle')
    },
    /** Escape: true when it ended the run; a window being dragged keeps it for the tool. */
    escape() {
      if (phase !== 'held' || options.busy()) return false
      finish('spent')
      return true
    },
    blur() {
      stopWaiting()
      if (phase === 'held' || phase === 'releasing') finish('idle')
      else phase = 'idle'
    },
    /** The run ended by other means (End Inspect, another tab, Outline): nothing to restore. */
    left() {
      if (phase === 'held') phase = 'spent'
      else if (phase === 'releasing') phase = 'idle'
    },
  }
}

export interface InspectHoldOptions {
  /** The app's half of `canArm`: Select or Pan on a page, nothing else under way. */
  canHold(): boolean
  /** Inspect is the app's tool and its host runs it. */
  running: boolean
  /** Whether Select or Pan is the tool now (the cards stay over those only). */
  plainTool: boolean
  /** Inspect is the app's tool, its host perhaps still starting it. */
  inspectTool: boolean
  busy(): boolean
  start(): void
  end(): void
  /** Whether any card shows. */
  hasCards(): boolean
  /** Hides the cards not pinned; false when there were none to hide. */
  dismiss(): boolean
}

/** Binds the hold to the window; `held` while the run lasts, `stays` while its cards outlive it. */
export function useInspectHold(options: InspectHoldOptions) {
  const latest = useRef(options)
  latest.current = options
  const [held, setHeld] = useState(false)
  const [stays, setStays] = useState(false)
  const shown = useAppShown()
  const pointer = useRef({ overPage: false, pressed: false })
  const controller = useRef<ReturnType<typeof createInspectHold> | null>(null)
  controller.current ??= createInspectHold({
    canArm: () => pointer.current.overPage && !pointer.current.pressed && latest.current.canHold(),
    // A press may be a click about to land: it finishes, as a window being dragged does.
    busy: () => pointer.current.pressed || latest.current.busy(),
    start: () => {
      setHeld(true)
      latest.current.start()
    },
    end: () => {
      setHeld(false)
      if (latest.current.hasCards()) setStays(true)
      latest.current.end()
    },
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    },
  })
  const hold = controller.current
  const staysNow = useRef(stays)
  staysNow.current = stays

  // The host's run ending: by Alt (nothing left to do) or by itself (`left`).
  const seenRunning = useRef(false)
  useEffect(() => {
    if (!held) seenRunning.current = false
    else if (options.running) seenRunning.current = true
    else if (seenRunning.current) {
      seenRunning.current = false
      hold.left()
      setHeld(false)
    }
  }, [held, hold, options.running])
  const busyNow = options.busy()
  useEffect(() => {
    if (!busyNow) hold.settled()
  }, [busyNow, hold])
  // Another tool took over: its cards go, or (Inspect itself) its windows carry on from here.
  useEffect(() => {
    if (!stays || held || options.plainTool) return
    if (options.inspectTool && !options.running) return
    if (!options.inspectTool) latest.current.dismiss()
    setStays(false)
  }, [stays, held, options.plainTool, options.inspectTool, options.running])

  useEffect(() => {
    if (!shown) return
    const pressed = pointer.current
    let press: { x: number; y: number } | null = null
    /** Only the cards of a hold: Inspect's own click and Escape keep theirs. */
    const dismiss = () => (staysNow.current || hold.running()) && latest.current.dismiss()
    const move = (event: PointerEvent) => {
      pressed.overPage = isElement(event.target) && !!event.target.closest(PAGE_CANVAS)
      // The keyup can go missing: the pointer says Alt is up.
      if (hold.running() && !event.altKey) hold.altUp()
    }
    const down = (event: PointerEvent) => {
      pressed.pressed = true
      const onPage = isElement(event.target) && !!event.target.closest(PAGE_CANVAS)
      press =
        onPage && event.button === 0 && !hold.running()
          ? { x: event.clientX, y: event.clientY }
          : null
    }
    const up = (event: PointerEvent) => {
      pressed.pressed = false
      // After the tool has had this release (its listener runs after this one).
      setTimeout(() => {
        if (!latest.current.busy()) hold.settled()
      })
      const from = press
      press = null
      if (!from || event.type !== 'pointerup' || hold.running()) return
      const panning =
        isElement(event.target) && event.target.closest<HTMLElement>(PAGE_CANVAS)?.dataset.spacePan
      if (panning === 'true' || event.altKey) return
      const moved = Math.hypot(event.clientX - from.x, event.clientY - from.y)
      if (moved <= DISMISS_CLICK_PX) dismiss()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pdfKeyIgnored(event)) return
        if (isElement(event.target) && event.target.closest(INSPECT_CARDS)) return
        const running = hold.running()
        if (running && latest.current.busy()) return
        if (!dismiss() && !running) return
        hold.escape()
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (event.key === 'Alt') {
        if (event.repeat) return
        if (event.ctrlKey || event.metaKey) return hold.otherKey()
        if (pdfKeyIgnored(event)) return
        hold.altDown()
        // Also keeps Windows from moving the focus to the browser's menu.
        if (hold.phase() !== 'idle') event.preventDefault()
        return
      }
      if (event.key !== 'Shift') hold.otherKey()
    }
    const keyUp = (event: KeyboardEvent) => {
      if (event.key !== 'Alt') return
      if (hold.phase() !== 'idle') event.preventDefault()
      hold.altUp()
    }
    const blur = () => {
      pressed.pressed = false
      press = null
      hold.blur()
    }
    const stops = [
      listenAppWindows('window', 'pointermove', move, true),
      listenAppWindows('window', 'pointerdown', down, true),
      listenAppWindows('window', 'pointerup', up, true),
      listenAppWindows('window', 'pointercancel', up, true),
      listenAppWindows('window', 'keydown', keyDown, true),
      listenAppWindows('window', 'keyup', keyUp, true),
      listenAppWindows('window', 'blur', blur),
    ]
    return () => {
      for (const stop of stops) stop()
      hold.blur()
    }
  }, [hold, shown])

  return {
    held,
    stays,
    /** Outline on a card: Inspect goes on as the ordinary tool. */
    release: () => {
      hold.left()
      setHeld(false)
      if (latest.current.hasCards()) setStays(true)
    },
    /** No card left to keep (a card's ×, another tab). */
    forget: () => setStays(false),
  }
}
