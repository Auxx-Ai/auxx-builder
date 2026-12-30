/**
 * Follows the scroll of an element's nearest scrolling ancestor (a virtualized list's or grid's)
 * without forcing style or layout while it mounts (main-thread responsiveness: finding the
 * scroller with `getComputedStyle` in a layout effect paid the first style recalculation of a
 * freshly mounted editor inside React's commit).
 *
 * `attach(element)` finds the scroller and reads the first scroll after the next layout
 * (`afterLayout`, a ResizeObserver callback before paint, inside one render shared by every read
 * due then), so the state `onRead(read, true)` sets shows in that frame. The scroller is then
 * followed: its scroll, its size and, optionally, its children's sizes, read at most once a frame;
 * a read equal to the last calls nothing. Without an observer everything runs at once. The scroller found is kept per element (`knownScroller`).
 */
import type { AfterLayout, CreatePostLayoutObserver, PostLayoutObserver } from './post-layout-read'

/** A scroll as a list reads it: where its scroller is, how tall its view, where the list starts in it. */
export interface ScrollerRead {
  scrollTop: number
  viewportPx: number
  /** The element's top in the scroller's content, CSS px. */
  bodyTopPx: number
}

export interface ScrollerFollowOptions {
  /** Runs a callback after the next layout (`afterNextLayout`). */
  afterLayout: AfterLayout
  /** A ResizeObserver following the scroller's size; null where there is none. */
  createObserver: CreatePostLayoutObserver | null
  /** The element's scrolling ancestor (a style read, taken after layout). */
  findScroller: (element: HTMLElement) => HTMLElement | null
  /**
   * A changed read (never the same one twice in a row); `afterLayout` true for the first, made
   * inside the `afterLayout` batch's render: set state plainly, it shows in that frame.
   */
  onRead: (read: ScrollerRead, afterLayout: boolean) => void
  /**
   * The scroller was looked for (`located`, null when there is none), after the first read; with
   * `afterLayout` as in `onRead`.
   */
  onLocated?: (afterLayout: boolean) => void
  /** Also follow the sizes of the scroller's children (a folder opening above moves the list). */
  observeChildren?: boolean
  requestFrame: (callback: () => void) => number
  cancelFrame: (frame: number) => void
}

const scrollers = new WeakMap<Element, HTMLElement | null>()

/** The scroller a `ScrollerFollow` found for `element`; undefined while none has looked. */
export function knownScroller(element: Element): HTMLElement | null | undefined {
  return scrollers.get(element)
}

export class ScrollerFollow {
  private element: HTMLElement | null = null
  private scroller: HTMLElement | null = null
  private cancelLocate: (() => void) | null = null
  private resizes: PostLayoutObserver | null = null
  private frame = 0
  private looked = false
  private last: ScrollerRead | null = null

  constructor(private readonly options: ScrollerFollowOptions) {}

  /** Follows `element`'s scroller from the next layout; nothing is read before. */
  attach(element: HTMLElement): void {
    if (element === this.element) return
    this.detach()
    this.element = element
    this.cancelLocate = this.options.afterLayout(element, (afterLayout) =>
      this.locate(element, afterLayout),
    )
  }

  /** The scroller once found; null before, or when there is none. */
  get located(): HTMLElement | null {
    return this.scroller
  }

  /** Whether the scroller was looked for since `attach` (`located` is then final). */
  get settled(): boolean {
    return this.looked
  }

  /** Reads again on the next frame (a change above the element moves it with no scroll). */
  readSoon(): void {
    if (!this.frame && this.scroller)
      this.frame = this.options.requestFrame(() => {
        this.frame = 0
        this.read(false)
      })
  }

  detach(): void {
    this.cancelLocate?.()
    this.cancelLocate = null
    this.resizes?.disconnect()
    this.resizes = null
    this.scroller?.removeEventListener('scroll', this.onScroll)
    if (this.frame) this.options.cancelFrame(this.frame)
    this.frame = 0
    this.scroller = null
    this.element = null
    this.looked = false
    this.last = null
  }

  private readonly onScroll = () => this.readSoon()

  private locate(element: HTMLElement, afterLayout: boolean): void {
    if (this.element !== element || this.looked) return
    this.cancelLocate = null
    this.looked = true
    const scroller = this.options.findScroller(element)
    scrollers.set(element, scroller)
    if (scroller) {
      this.scroller = scroller
      scroller.addEventListener('scroll', this.onScroll, { passive: true })
      const observer = this.options.createObserver?.(this.onScroll) ?? null
      this.resizes = observer
      observer?.observe(scroller)
      if (observer && this.options.observeChildren)
        for (const child of scroller.children) observer.observe(child)
      this.read(afterLayout)
    }
    this.options.onLocated?.(afterLayout)
  }

  private read(afterLayout: boolean): void {
    const { element, scroller } = this
    if (!element || !scroller) return
    const bodyTopPx =
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop
    const next = { scrollTop: scroller.scrollTop, viewportPx: scroller.clientHeight, bodyTopPx }
    // An unchanged read renders nothing.
    const last = this.last
    if (
      last &&
      last.scrollTop === next.scrollTop &&
      last.viewportPx === next.viewportPx &&
      last.bodyTopPx === next.bodyTopPx
    )
      return
    this.last = next
    this.options.onRead(next, afterLayout)
  }
}
