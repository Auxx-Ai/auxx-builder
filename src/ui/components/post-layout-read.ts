import { flushSync } from 'react-dom'
import { ownerWindow } from '../../app-windows/owner'

/**
 * Reads layout after the browser's own layout instead of forcing it in a layout effect (main-thread
 * responsiveness: a freshly mounted editor paid a whole-page layout inside React's commit).
 *
 * `request(anchor)` re-observes `anchor` with a ResizeObserver, whose callback runs after layout
 * and before paint, so reading sizes there is free and a synchronous render it causes (`write`,
 * with `flushSync`) shows in the same frame. The anchor must be an ancestor whose size the write
 * does not change (a list's scroller): what the write resizes is deeper than it, so it raises no
 * ResizeObserver loop error. Without an observer or an anchor the read runs at once.
 *
 * A request made while another post-layout callback renders (`duringPostLayout`) does not observe:
 * observing an element shallower than the one being delivered would raise that loop error. It
 * reads in a microtask once the callback returns, still before paint.
 */

let postLayoutDepth = 0

/** Runs `fn` as a post-layout callback: requests made meanwhile read after it, not by observing. */
export function duringPostLayout(fn: () => void): void {
  postLayoutDepth++
  try {
    fn()
  } finally {
    postLayoutDepth--
  }
}

/** Whether a post-layout callback (`duringPostLayout`) is running. */
export function inPostLayout(): boolean {
  return postLayoutDepth > 0
}

export interface PostLayoutObserver {
  observe(element: Element): void
  unobserve(element: Element): void
  disconnect(): void
}

export type CreatePostLayoutObserver = (callback: () => void) => PostLayoutObserver

export class PostLayoutRead {
  private observer: PostLayoutObserver | null = null
  private anchor: Element | null = null
  private writing = false
  private queued = false
  private key: string | undefined
  private keyAnchor: Element | null = null

  /**
   * `read(afterLayout)`: true in the observer callback (a write may render synchronously there),
   * false when run at once from a layout effect.
   */
  constructor(
    private readonly read: (afterLayout: boolean) => void,
    private readonly createObserver: CreatePostLayoutObserver | null,
  ) {}

  /**
   * Reads after the next layout; nothing while a write renders. With a `key` (what the read depends
   * on), a request with the key and anchor of the last one asks for nothing: a re-render with
   * unchanged inputs reads nothing again.
   */
  request(anchor: Element | null, key?: string): void {
    if (this.writing) return
    if (key !== undefined) {
      if (key === this.key && anchor === this.keyAnchor) return
      this.key = key
      this.keyAnchor = anchor
    }
    if (!anchor || !this.createObserver) {
      this.read(false)
      return
    }
    if (inPostLayout()) {
      if (this.queued) return
      this.queued = true
      queueMicrotask(() => {
        if (!this.queued) return
        this.queued = false
        duringPostLayout(() => this.read(true))
      })
      return
    }
    if (anchor !== this.anchor || !this.observer) {
      this.observer?.disconnect()
      this.observer = this.createObserver(() => duringPostLayout(() => this.read(true)))
      this.anchor = anchor
    } else this.observer.unobserve(anchor)
    this.observer.observe(anchor)
  }

  /** Runs `render` (a synchronous render) without asking for another read meanwhile. */
  write(render: () => void): void {
    this.writing = true
    try {
      render()
    } finally {
      this.writing = false
    }
  }

  dispose(): void {
    this.queued = false
    this.key = undefined
    this.keyAnchor = null
    this.observer?.disconnect()
    this.observer = null
    this.anchor = null
  }
}

/**
 * Runs a callback once after the next layout of an element's document; returns its cancel.
 * `callback(true)` runs after layout, before paint, inside one synchronous render shared by every
 * callback due then: a callback only sets state (plain `setState`, no `flushSync` of its own), and
 * the state set shows in that frame. `callback(false)` runs at once where there is no observer.
 */
export type AfterLayout = (element: Element, callback: (afterLayout: boolean) => void) => () => void

/** Renders the state set in `run` synchronously, all of it at once (`flushSync`). */
export type RenderBatch = (run: () => void) => void

/**
 * One observer per document batches the callbacks of a frame. It observes the document's root, the
 * shallowest element there is, so the batch's render may resize anything without a ResizeObserver
 * loop error: every other observation is deeper and is delivered in the same frame. The observer is
 * disconnected before the callbacks run. Asked inside a post-layout callback, a callback joins one
 * microtask batch run once that callback returns (layout is done; observing then could raise the
 * error). Each batch renders once (`render`), whatever number of callbacks it holds.
 */
export function createAfterLayout(
  createObserver: ((callback: () => void, element: Element) => PostLayoutObserver) | null,
  render: RenderBatch = flushSync,
): AfterLayout {
  const batches = new Map<Element, Set<(afterLayout: boolean) => void>>()
  let microtask: Set<(afterLayout: boolean) => void> | null = null
  const run = (callbacks: Set<(afterLayout: boolean) => void>) => {
    if (callbacks.size === 0) return
    duringPostLayout(() =>
      render(() => {
        for (const callback of callbacks) callback(true)
      }),
    )
  }
  return (element, callback) => {
    if (!createObserver) {
      callback(false)
      return () => {}
    }
    if (inPostLayout()) {
      if (!microtask) {
        const callbacks = new Set<(afterLayout: boolean) => void>()
        microtask = callbacks
        queueMicrotask(() => {
          if (microtask === callbacks) microtask = null
          run(callbacks)
        })
      }
      const callbacks = microtask
      callbacks.add(callback)
      return () => {
        callbacks.delete(callback)
      }
    }
    const root = element.ownerDocument.documentElement
    let batch = batches.get(root)
    if (!batch) {
      const callbacks = new Set<(afterLayout: boolean) => void>()
      const observer = createObserver(() => {
        observer.disconnect()
        if (batches.get(root) === callbacks) batches.delete(root)
        run(callbacks)
      }, root)
      observer.observe(root)
      batches.set(root, callbacks)
      batch = callbacks
    }
    const callbacks = batch
    callbacks.add(callback)
    return () => {
      callbacks.delete(callback)
    }
  }
}

/** `createAfterLayout` with the element's own window's ResizeObserver. */
export const afterNextLayout: AfterLayout = createAfterLayout(
  typeof ResizeObserver === 'undefined'
    ? null
    : (callback, element) => new (ownerWindow(element).ResizeObserver)(callback),
)

/**
 * Holds a component's layout reads off until its first layout: closed (`open` false) through the
 * mount commit, where a read would force the style and layout of everything just mounted; `start`
 * measures once after that layout, and from then on the component reads as it likes.
 */
export class FirstLayoutGate {
  private laidOut = false
  private cancel: (() => void) | null = null

  constructor(private readonly afterLayout: AfterLayout) {}

  /** Whether reads are free of the mount's forced layout: the first layout has happened. */
  get open(): boolean {
    return this.laidOut
  }

  /** Calls `measure` after `element`'s first layout (`afterLayout` as in `AfterLayout`); once. */
  start(element: Element, measure: (afterLayout: boolean) => void): void {
    if (this.laidOut || this.cancel) return
    this.cancel = this.afterLayout(element, (afterLayout) => {
      this.cancel = null
      this.laidOut = true
      measure(afterLayout)
    })
  }

  /** Forgets a pending `start` (an unmount before the first layout). */
  stop(): void {
    this.cancel?.()
    this.cancel = null
  }
}

/**
 * One layout read per frame however often it is asked for: `request` from a layout effect (where a
 * read would force the layout of what the commit just changed) asks `afterLayout` once, and further
 * requests before it runs join that read. Callers already after layout (a ResizeObserver callback)
 * read directly instead: requesting from there would observe the document's root mid-delivery.
 */
export class CoalescedLayoutRead {
  private pending = false
  private cancel: (() => void) | null = null

  constructor(
    private readonly afterLayout: AfterLayout,
    private readonly read: (afterLayout: boolean) => void,
  ) {}

  /** Whether a read is due (asked for and not yet run). */
  get due(): boolean {
    return this.pending
  }

  request(element: Element): void {
    if (this.pending) return
    this.pending = true
    const cancel = this.afterLayout(element, (afterLayout) => {
      this.pending = false
      this.cancel = null
      this.read(afterLayout)
    })
    // Without an observer the read ran at once, inside `afterLayout`.
    if (this.pending) this.cancel = cancel
  }

  /** Forgets a due read (an unmount). */
  dispose(): void {
    this.cancel?.()
    this.cancel = null
    this.pending = false
  }
}
