import * as React from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { cn } from '../lib/utils'
import { useDockPanelBodyScrolls } from './dock-panel'
import { afterNextLayout, CoalescedLayoutRead, FirstLayoutGate } from './post-layout-read'
import { ScrollArea } from './scroll-area'
import {
  resizeSplitSection,
  SIDEBAR_SECTION_DEFAULT_ROWS,
  SIDEBAR_SECTION_DIVIDER,
  SIDEBAR_SECTION_KEY_ROWS,
  SIDEBAR_SECTION_MIN_ROWS,
  SIDEBAR_SECTION_ROW_PX,
  sameSplitLayout,
  type SplitSectionInput,
  type SplitSectionLayout,
  splitSectionDividers,
  splitSectionHeights,
  splitSectionRanks,
  splitSectionScreenOrder,
} from './split-sections-model'

/**
 * Sections of a sidebar that each scroll on their own and share its height, as VS Code's Explorer
 * (sidebar split sections plan). The headers keep their look; at rest the only new chrome is a soft
 * shadow on each edge of a list with more rows past it. On the bottom edge of each open section a
 * divider (a 4 px hit zone, its line shown on hover, focus and drag) sets that section's height,
 * kept while it is collapsed; the space no section takes stays empty below. A section's `toolbar`
 * and `footer` (`section-toolbar.tsx`) are pinned over and under its rows, outside their scroll and
 * shadow; their heights count as part of its body.
 *
 * Inside a `DockPanel` whose body scrolls as one (an overlay in a narrow window, a phone sheet),
 * the sections do not split: `useSplitSections()` is null and a section draws as it did before.
 * Heights are controlled (`heights`, `onHeightChange`); open state belongs to each section. An
 * `order` of section ids draws the sections in that order, split or not (sidebar customize plan);
 * without one they keep the order of the DOM.
 */

/**
 * How long an open section's frame takes to open or close, and its curve: close to the spring of a
 * nested row's collapsible (`AnimatedCollapsibleContent`: stiffness 300, damping 30). Every frame
 * of the column moves on this curve while a section opens or closes (the toggle window).
 */
export const SPLIT_SECTION_TOGGLE_MS = 300
export const SPLIT_SECTION_TOGGLE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

/**
 * An open section's frame: shut (`closed`), mounted at 0 and measured (`start`), sliding open
 * (`opening`), at its share (`open`), sliding shut with its rows kept (`closing`).
 */
export type SplitSectionPhase = 'closed' | 'start' | 'opening' | 'open' | 'closing'

interface SectionEntry {
  open: boolean
  minRows: number
  defaultRows: number
  /** A fixed body (`fixedHeight`): no saved height, never given one. */
  fixed: boolean
  section: HTMLElement | null
  header: HTMLElement | null
  content: HTMLElement | null
  /** The pinned strips over and under the rows while open (`toolbar`, `footer`). */
  toolbar: HTMLElement | null
  footer: HTMLElement | null
}

interface SplitSectionsContextValue {
  register: (id: string, entry: SectionEntry) => () => void
  /** Measures now: for callers already after layout (a ResizeObserver callback). */
  update: () => void
  /**
   * Measures after the next layout, once for every request of the frame: for layout effects, where
   * a read would force the layout of everything the commit changed (a section per read on reopen).
   */
  schedule: () => void
  layout: SplitLayoutState
  beginResize: (id: string) => void
  resize: (deltaPx: number) => void
  endResize: () => void
  /** One step from the current layout (the keyboard); committed at once. */
  step: (id: string, deltaPx: number) => void
  /** The section back to its default height. */
  reset: (id: string) => void
  /**
   * A section opened or closed: the column's toggle window starts (or starts again). Called before
   * the section's `update`, so the frames take the transition in the render that moves them.
   */
  toggled: () => void
  /** Inside the toggle window: every frame moves its height on the toggle's curve. */
  toggling: boolean
}

interface SplitLayoutState extends SplitSectionLayout {
  dividers: Readonly<Record<string, boolean>>
  measured: boolean
}

const EMPTY_LAYOUT: SplitLayoutState = {
  bodyPx: {},
  fits: {},
  overflow: false,
  freePx: 0,
  dividers: {},
  measured: false,
}

/** Exported for tests, which render a section against a context of their own. */
export const SplitSectionsContext = React.createContext<SplitSectionsContextValue | null>(null)

/** The split around a section; null when the sections do not split (one scroll, as before). */
export function useSplitSections(): SplitSectionsContextValue | null {
  return React.useContext(SplitSectionsContext)
}

/** The CSS `order` of each listed section in an ordered column (`splitSectionRanks`). */
const SplitOrderContext = React.createContext<ReadonlyMap<string, number> | null>(null)

/**
 * Section `id`'s CSS `order` in an ordered column (0 when not listed); undefined in a column with
 * no `order`, where nothing is reordered.
 */
export function useSplitSectionOrder(id: string | undefined): number | undefined {
  const ranks = React.useContext(SplitOrderContext)
  if (!ranks || id === undefined) return undefined
  return ranks.get(id) ?? 0
}

/** The attributes of a section's outer element in an ordered column; none in another. */
export function splitOrderItemProps(order: number | undefined) {
  return order === undefined
    ? {}
    : { 'data-split-order-item': '', style: { order } satisfies React.CSSProperties }
}

/**
 * An ordered column: the elements between it and its sections (the wrappers of the components that
 * render them) take no box, so the sections are the column's flex items and CSS `order` moves them.
 * Their tab and reading order stays the DOM's.
 */
const ORDERED_COLUMN = '[&_:has([data-split-order-item]):not([data-split-order-item])]:contents'

export interface SplitSectionsProps {
  /** The body height the user gave each section, CSS px, by id; missing: the default. */
  heights: Readonly<Record<string, number>>
  /** A divider drag (on release) or key sets a section's height; a reset clears it (null). */
  onHeightChange: (id: string, heightPx: number | null) => void
  /** False: never split (the sections draw as before). */
  enabled?: boolean
  /**
   * The sections' ids in the order to draw them; absent: their order in the DOM. Ids not listed
   * come first.
   */
  order?: readonly string[]
  className?: string
  children: React.ReactNode
}

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

export function SplitSections({
  heights,
  onHeightChange,
  enabled = true,
  order,
  className,
  children,
}: SplitSectionsProps) {
  const bodyScrolls = useDockPanelBodyScrolls()
  const split = enabled && bodyScrolls !== true
  const ranks = React.useMemo(() => (order ? splitSectionRanks(order) : null), [order])
  if (!split)
    return ranks ? (
      <SplitOrderContext.Provider value={ranks}>
        <div data-split-ordered className={cn('flex flex-col', ORDERED_COLUMN)}>
          {children}
        </div>
      </SplitOrderContext.Provider>
    ) : (
      <>{children}</>
    )
  return (
    <SplitColumn
      heights={heights}
      onHeightChange={onHeightChange}
      ranks={ranks}
      className={className}
    >
      {children}
    </SplitColumn>
  )
}

function SplitColumn({
  heights,
  onHeightChange,
  ranks,
  className,
  children,
}: Omit<SplitSectionsProps, 'enabled' | 'order'> & {
  ranks: ReadonlyMap<string, number> | null
}) {
  const column = React.useRef<HTMLDivElement>(null)
  const entries = React.useRef(new Map<string, SectionEntry>())
  const [layout, setLayout] = React.useState<SplitLayoutState>(EMPTY_LAYOUT)
  // While a divider is dragged: the heights shown (the section and the neighbours it trades
  // with), committed on release.
  const [draft, setDraftState] = React.useState<Record<string, number> | null>(null)
  const draftRef = React.useRef<Record<string, number> | null>(null)
  const setDraft = (next: Record<string, number> | null) => {
    draftRef.current = next
    setDraftState(next)
  }
  const shownHeights = React.useMemo(
    () => (draft ? { ...heights, ...draft } : heights),
    [heights, draft],
  )
  const live = React.useRef({ heights: shownHeights, onHeightChange, layout, ranks })
  live.current = { heights: shownHeights, onHeightChange, layout, ranks }
  // The toggle window: set in the same batch as the layout a toggle produces (both from the
  // section's layout effect), cleared `SPLIT_SECTION_TOGGLE_MS` after the last toggle.
  const [toggleWindow, setToggleWindow] = React.useState(false)
  const toggleTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  // Whether the column scrolled when the window began: it keeps scrolling until the frames settle,
  // so a column leaving overflow does not jump to clip mid-animation.
  const toggleOverflow = React.useRef(false)
  const toggled = React.useCallback(() => {
    if (toggleTimer.current === null)
      toggleOverflow.current = live.current.layout.overflow || contentOverflowRef.current
    else clearTimeout(toggleTimer.current)
    setToggleWindow(true)
    toggleTimer.current = setTimeout(() => {
      toggleTimer.current = null
      setToggleWindow(false)
    }, SPLIT_SECTION_TOGGLE_MS)
  }, [])
  React.useEffect(
    () => () => {
      if (toggleTimer.current !== null) clearTimeout(toggleTimer.current)
    },
    [],
  )
  // A divider drag is never animated, even inside the window.
  const toggling = toggleWindow && draft === null
  const drag = React.useRef<{
    id: string
    inputs: SplitSectionInput[]
    content: Record<string, number>
    availablePx: number
    layout: SplitSectionLayout
  } | null>(null)

  /** The sections in their order on screen, measured. */
  const measure = React.useCallback(() => {
    const element = column.current
    if (!element) return null
    const ids = splitSectionScreenOrder(
      [...element.querySelectorAll<HTMLElement>('[data-split-section]')]
        .filter((node) => node.closest('[data-split-sections]') === element)
        .map((node) => node.dataset.splitSection ?? ''),
      live.current.ranks,
    )
    const inputs: SplitSectionInput[] = []
    const content: Record<string, number> = {}
    for (const id of ids) {
      const entry = entries.current.get(id)
      // A section hidden by CSS (inside a project, the apps' own Project section) takes no room:
      // open, its saved height would hold space the sections shown could use.
      if (!entry || entry.section?.checkVisibility?.() === false) continue
      // A fixed body never has a saved height, even one saved before it was fixed.
      const heightPx = entry.fixed ? undefined : live.current.heights[id]
      // The pinned strips are part of the body: its default rows come on top; its minimum holds
      // them, as it held a search line among the rows before.
      const stripsPx =
        (entry.toolbar?.getBoundingClientRect().height ?? 0) +
        (entry.footer?.getBoundingClientRect().height ?? 0)
      inputs.push({
        id,
        open: entry.open,
        headerPx: entry.header?.getBoundingClientRect().height ?? 0,
        minBodyPx: entry.minRows * SIDEBAR_SECTION_ROW_PX,
        defaultBodyPx: entry.defaultRows * SIDEBAR_SECTION_ROW_PX + stripsPx,
        ...(heightPx !== undefined && { heightPx }),
        ...(entry.fixed && { fixed: true }),
      })
      if (entry.open && entry.content)
        content[id] = entry.content.getBoundingClientRect().height + stripsPx
    }
    return { inputs, content, availablePx: element.clientHeight }
  }, [])

  // Content that is no split section (the Objects tree above the builder's sections) can be taller
  // than the column on its own: the column then scrolls as a whole rather than clipping it. Read
  // outside the toggle window only, when no section's height is mid-animation.
  const [contentOverflow, setContentOverflow] = React.useState(false)
  const contentOverflowRef = React.useRef(false)
  contentOverflowRef.current = contentOverflow
  // The column is first measured after the browser's layout, in a ResizeObserver callback (and
  // rendered in that frame): measuring in the mount commit forced the style and layout of the
  // whole new page (`checkVisibility`, the sizes read). Without an observer, at once.
  const [firstLayout] = React.useState(() => new FirstLayoutGate(afterNextLayout))
  const requested = React.useRef({ layout: EMPTY_LAYOUT, overflow: false })
  // The inputs of the last measurement, and whether it set state: the render that state causes
  // asks for no new measurement unless the heights or the order changed with it.
  const lastMeasured = React.useRef<{
    heights: Readonly<Record<string, number>>
    ranks: ReadonlyMap<string, number> | null
    wrote: boolean
  } | null>(null)
  const update = React.useCallback(() => {
    if (!firstLayout.open) return
    const measured = measure()
    if (!measured) return
    const inputs = { heights: live.current.heights, ranks: live.current.ranks, wrote: false }
    lastMeasured.current = inputs
    const element = column.current
    // An unchanged measurement renders nothing: compared with the last state set (the state shown
    // may not have caught up within one commit).
    if (element && toggleTimer.current === null) {
      const overflow = element.scrollHeight - element.clientHeight > 1
      if (overflow !== requested.current.overflow) {
        requested.current.overflow = overflow
        inputs.wrote = true
        setContentOverflow(overflow)
      }
    }
    const next = splitSectionHeights(measured.inputs, measured.availablePx, measured.content)
    const dividers = splitSectionDividers(measured.inputs)
    const last = requested.current.layout
    if (
      last.measured &&
      sameSplitLayout(last, next) &&
      JSON.stringify(last.dividers) === JSON.stringify(dividers)
    )
      return
    const layout = { ...next, dividers, measured: true }
    requested.current.layout = layout
    inputs.wrote = true
    setLayout(layout)
  }, [measure, firstLayout])

  // Layout effects measure after the next layout, all of a frame's requests in one read: measuring
  // in the commit forced the style and layout of the page once per section (design reopen).
  const [reads] = React.useState(() => new CoalescedLayoutRead(afterNextLayout, () => update()))
  const schedule = React.useCallback(() => {
    if (!firstLayout.open || !column.current) return
    reads.request(column.current)
  }, [reads, firstLayout])
  React.useEffect(() => () => reads.dispose(), [reads])

  // Recompute after every render of the column (heights, order, sections moved) and on size; not
  // for the render of a measurement's own state with the same heights and order.
  useIsomorphicLayoutEffect(() => {
    const last = lastMeasured.current
    if (last?.wrote && last.heights === live.current.heights && last.ranks === live.current.ranks) {
      last.wrote = false
      return
    }
    schedule()
  })
  useIsomorphicLayoutEffect(() => {
    const element = column.current
    if (!element) return
    // Its state renders in the frame, with the other reads due then (`afterNextLayout`).
    firstLayout.start(element, () => update())
    if (typeof ResizeObserver === 'undefined') return () => firstLayout.stop()
    const observer = new (ownerWindow(element).ResizeObserver)(() => update())
    observer.observe(element)
    return () => {
      firstLayout.stop()
      observer.disconnect()
    }
  }, [update, firstLayout])

  // Stable: a section registers once per change of its own (a new function would re-register it
  // on every layout and loop).
  const register = React.useCallback((id: string, entry: SectionEntry) => {
    entries.current.set(id, entry)
    return () => {
      if (entries.current.get(id) === entry) entries.current.delete(id)
    }
  }, [])
  const commit = React.useCallback((next: Record<string, number>) => {
    for (const [id, heightPx] of Object.entries(next))
      if (!entries.current.get(id)?.fixed) live.current.onHeightChange(id, Math.round(heightPx))
  }, [])
  const context = React.useMemo<SplitSectionsContextValue>(
    () => ({
      register,
      update,
      schedule,
      layout,
      beginResize: (id) => {
        const measured = measure()
        if (!measured) return
        drag.current = { id, ...measured, layout: live.current.layout }
      },
      resize: (deltaPx) => {
        const start = drag.current
        if (!start) return
        const next = resizeSplitSection(
          start.inputs,
          start.content,
          start.layout,
          start.availablePx,
          start.id,
          deltaPx,
        )
        if (next) setDraft(next)
      },
      endResize: () => {
        const committed = drag.current && draftRef.current
        drag.current = null
        setDraft(null)
        if (committed) commit(committed)
      },
      step: (id, deltaPx) => {
        const measured = measure()
        if (!measured) return
        const next = resizeSplitSection(
          measured.inputs,
          measured.content,
          live.current.layout,
          measured.availablePx,
          id,
          deltaPx,
        )
        if (next) commit(next)
      },
      reset: (id) => live.current.onHeightChange(id, null),
      toggled,
      toggling,
    }),
    [layout, measure, update, schedule, register, commit, toggled, toggling],
  )
  const scrolls = layout.overflow || (toggleWindow ? toggleOverflow.current : contentOverflow)

  return (
    <SplitSectionsContext.Provider value={context}>
      <SplitOrderContext.Provider value={ranks}>
        <div
          ref={column}
          data-split-sections
          data-split-ordered={ranks ? true : undefined}
          data-split-overflow={layout.overflow || undefined}
          // The body's padding is the dock panel's: sections reach its edges, their rows keep it.
          className={cn('-mx-3 flex min-h-0 flex-1 flex-col', ranks && ORDERED_COLUMN, className)}
          style={{ overflowY: scrolls ? 'auto' : 'clip' }}
        >
          {children}
        </div>
      </SplitOrderContext.Provider>
    </SplitSectionsContext.Provider>
  )
}

export interface SplitSectionProps {
  id: string
  /** The header row, always shown. */
  header: React.ReactNode
  open: boolean
  /** The body, scrolled on its own while open. */
  children: React.ReactNode
  /** A strip pinned over the body while open, outside its scroll (`SectionToolbar`). */
  toolbar?: React.ReactNode
  /** A strip pinned under the body while open, outside its scroll (`SectionFooter`). */
  footer?: React.ReactNode
  /** Attributes of the section's outer element, which holds its header, strips and body. */
  attributes?: SplitSectionAttributes
  /** The section's outer element (a drop target over the whole section). */
  sectionRef?: React.RefObject<HTMLDivElement | null>
  /** Rows kept at least while open (or the content if less); default `SIDEBAR_SECTION_MIN_ROWS`. */
  minRows?: number
  /**
   * Rows shown at most until the user sizes the section (or the content if less); default
   * `SIDEBAR_SECTION_DEFAULT_ROWS`.
   */
  defaultRows?: number
  /** Classes of the body's content (inside the scroll area). */
  contentClassName?: string
  /**
   * A body of this fixed height, CSS px (the estimate's Next step section): it neither grows nor
   * gives way, and has no divider, so it stays outside the split's resizable heights.
   */
  fixedHeight?: number
}

/** `data-` attributes for a section's outer element (test hooks, a feature's marks). */
export type SplitSectionAttributes = Readonly<
  Record<`data-${string}`, string | number | boolean | undefined>
>

/** One section of `SplitSections`; outside a split, its header and then its body, unscrolled. */
export function SplitSection({
  id,
  header,
  open,
  children,
  toolbar,
  footer,
  attributes,
  sectionRef: outerRef,
  minRows: givenMinRows = SIDEBAR_SECTION_MIN_ROWS,
  defaultRows: givenDefaultRows = SIDEBAR_SECTION_DEFAULT_ROWS,
  contentClassName,
  fixedHeight,
}: SplitSectionProps) {
  const split = useSplitSections()
  // A fixed body: its height as rows, for both its least and its default height.
  const fixedRows = fixedHeight === undefined ? undefined : fixedHeight / SIDEBAR_SECTION_ROW_PX
  const minRows = fixedRows ?? givenMinRows
  const defaultRows = fixedRows ?? givenDefaultRows
  const ordered = splitOrderItemProps(useSplitSectionOrder(id))
  const ownRef = React.useRef<HTMLDivElement>(null)
  const sectionRef = outerRef ?? ownRef
  const headerRef = React.useRef<HTMLDivElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const toolbarRef = React.useRef<HTMLDivElement>(null)
  const footerRef = React.useRef<HTMLDivElement>(null)
  const hasToolbar = toolbar != null && toolbar !== false
  const hasFooter = footer != null && footer !== false

  const register = split?.register
  const update = split?.update
  const schedule = split?.schedule
  const toggled = split?.toggled
  // The `open` last registered: a change (not the first registration) starts the toggle window.
  const registeredOpen = React.useRef<boolean | null>(null)
  useIsomorphicLayoutEffect(() => {
    if (!register || !schedule) return
    if (registeredOpen.current !== null && registeredOpen.current !== open) toggled?.()
    registeredOpen.current = open
    const unregister = register(id, {
      open,
      minRows,
      defaultRows,
      fixed: fixedHeight !== undefined,
      section: sectionRef.current,
      header: headerRef.current,
      content: open ? contentRef.current : null,
      toolbar: open ? toolbarRef.current : null,
      footer: open ? footerRef.current : null,
    })
    schedule()
    return () => {
      unregister()
      schedule()
    }
  }, [
    register,
    schedule,
    toggled,
    id,
    open,
    minRows,
    defaultRows,
    fixedHeight,
    hasToolbar,
    hasFooter,
  ])

  // Header and content sizes change the layout (rows added, thumbnails resized, text wrapping).
  useIsomorphicLayoutEffect(() => {
    if (!update || typeof ResizeObserver === 'undefined') return
    const observer = new (ownerWindow(headerRef.current).ResizeObserver)(() => update())
    if (headerRef.current) observer.observe(headerRef.current)
    if (open && contentRef.current) observer.observe(contentRef.current)
    if (open && toolbarRef.current) observer.observe(toolbarRef.current)
    if (open && footerRef.current) observer.observe(footerRef.current)
    return () => observer.disconnect()
  }, [update, open, hasToolbar, hasFooter])

  // Opening and closing slide the frame's height between 0 and its share and fade and blur its
  // rows in or out, as a nested row's collapsible does. The column's toggle window moves every
  // other frame to its new height on the same curve, so the sections slide together and their sum
  // never exceeds the column. The layout measures the content, which keeps its size, so nothing is
  // laid out again while the frames move. Divider drags, keys and resizes are not animated.
  const [phase, setPhase] = React.useState<SplitSectionPhase>(open ? 'open' : 'closed')
  // A closed frame mounts at 0 first (`start`); one still closing turns back from where it is.
  if (open && phase === 'closed') setPhase('start')
  else if (open && phase === 'closing') setPhase('opening')
  else if (!open && phase !== 'closed' && phase !== 'closing') setPhase('closing')
  const frameRef = React.useRef<HTMLDivElement>(null)
  useIsomorphicLayoutEffect(() => {
    if (phase !== 'start') return
    // Read at 0 before the paint, so the change to its share is a transition.
    frameRef.current?.getBoundingClientRect()
    setPhase('opening')
  }, [phase])
  React.useEffect(() => {
    if (phase !== 'opening' && phase !== 'closing') return
    const timer = setTimeout(
      () => setPhase(phase === 'opening' ? 'open' : 'closed'),
      SPLIT_SECTION_TOGGLE_MS,
    )
    return () => clearTimeout(timer)
  }, [phase])

  if (!split)
    return (
      <div ref={outerRef} data-split-section={id} {...attributes} {...ordered}>
        {header}
        {open && (
          <>
            {toolbar}
            {children}
            {footer}
          </>
        )}
      </div>
    )

  const divider = fixedHeight === undefined && split.layout.dividers[id] === true
  const bodyPx = phase === 'opening' || phase === 'open' ? (split.layout.bodyPx[id] ?? 0) : 0
  const transition = splitFrameTransition(phase, split.toggling)
  const shown = phase === 'opening' || phase === 'open'
  return (
    <div
      ref={sectionRef}
      data-split-section={id}
      data-split-section-fits={split.layout.fits[id] || undefined}
      className="relative flex shrink-0 flex-col"
      {...attributes}
      {...ordered}
    >
      <div ref={headerRef} className="shrink-0 ps-1 pe-3" data-split-section-header>
        {header}
      </div>
      {phase !== 'closed' && (
        <div
          ref={frameRef}
          data-split-section-frame={id}
          // Closing: its rows stay until the frame is shut, out of reach.
          inert={!open || undefined}
          className={cn(
            'relative flex shrink-0 flex-col overflow-hidden',
            transition === 'toggle' &&
              'transition-[height,opacity,filter] motion-reduce:transition-none',
            transition === 'height' && 'transition-[height] motion-reduce:transition-none',
          )}
          style={{
            height: bodyPx,
            opacity: shown ? 1 : 0,
            // A filter only while it moves: at rest the frame is not a containing block.
            ...(phase !== 'open' && { filter: shown ? 'blur(0px)' : 'blur(3px)' }),
            ...(transition !== null && {
              transitionDuration: `${SPLIT_SECTION_TOGGLE_MS}ms`,
              transitionTimingFunction: SPLIT_SECTION_TOGGLE_EASING,
            }),
          }}
        >
          {hasToolbar && (
            <div ref={toolbarRef} className="shrink-0" data-split-section-toolbar={id}>
              {toolbar}
            </div>
          )}
          {/* At a list's ends the wheel goes on to the column (it scrolls when the minimums overflow). */}
          <ScrollArea
            className="min-h-0 flex-1"
            viewportClassName="ps-1 pe-3"
            fadeClassName={SCROLL_SHADOW}
            allowScrollChaining
          >
            {/*
             * `isolate`: a sticky row's z-index stays in the rows, under the scroll shadows and the
             *                 scrollbar (the Views tree's type rows).
             */}
            <div
              ref={contentRef}
              data-split-section-body={id}
              className={cn('isolate', contentClassName)}
            >
              {children}
            </div>
          </ScrollArea>
          {hasFooter && (
            <div ref={footerRef} className="shrink-0" data-split-section-footer={id}>
              {footer}
            </div>
          )}
          {/*
           * The open section's bottom edge, drawn while it has a body (none under an empty one);
           *               the shadow above it only while scrolling.
           */}
          {bodyPx > 0 && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-px bg-border"
            />
          )}
        </div>
      )}
      {divider && <SplitDivider sectionId={id} />}
    </div>
  )
}

/**
 * The transition of a section's frame: its own toggle fades, blurs and moves it (`toggle`); inside
 * the column's toggle window an open frame only moves (`height`); else none. A frame mounting at 0
 * (`start`) never transitions.
 */
export function splitFrameTransition(
  phase: SplitSectionPhase,
  toggling: boolean,
): 'toggle' | 'height' | null {
  if (phase === 'opening' || phase === 'closing') return 'toggle'
  if (phase === 'open' && toggling) return 'height'
  return null
}

/**
 * The shadow on an edge of a section's list with more rows past it, as the auxxai sidebar. The
 * bottom edge has no line of its own: the open section's frame always draws it.
 */
const SCROLL_SHADOW =
  'before:bg-gradient-to-b before:from-black/10 before:shadow-[inset_0_1px_0_rgba(0,0,0,0.1)] after:bg-gradient-to-t after:from-black/10'

/**
 * The divider on the bottom edge of an open section: a 4 px hit zone centred on the edge, its line
 * shown on hover, focus and drag. Dragging it sets the section's height; a double-click or Home
 * brings back the default.
 */
function SplitDivider({ sectionId }: { sectionId: string }) {
  const split = useSplitSections()
  const [dragging, setDragging] = React.useState(false)
  const dragStart = React.useRef<number | null>(null)
  if (!split) return null
  const rowPx = SIDEBAR_SECTION_ROW_PX
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize section"
      aria-valuenow={Math.round(split.layout.bodyPx[sectionId] ?? 0)}
      tabIndex={0}
      data-split-divider={sectionId}
      data-dragging={dragging || undefined}
      className="group/split-divider absolute inset-x-0 z-20 flex touch-none cursor-row-resize items-center outline-none"
      style={{
        bottom: -SIDEBAR_SECTION_DIVIDER.hitPx / 2,
        height: SIDEBAR_SECTION_DIVIDER.hitPx,
      }}
      onDoubleClick={() => split.reset(sectionId)}
      onKeyDown={(event) => {
        if (event.key === 'Home') {
          event.preventDefault()
          split.reset(sectionId)
          return
        }
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const rows = event.shiftKey
          ? SIDEBAR_SECTION_KEY_ROWS.shiftStep
          : SIDEBAR_SECTION_KEY_ROWS.step
        split.step(sectionId, (event.key === 'ArrowUp' ? -1 : 1) * rows * rowPx)
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        dragStart.current = event.clientY
        setDragging(true)
        split.beginResize(sectionId)
      }}
      onPointerMove={(event) => {
        if (dragStart.current === null) return
        split.resize(event.clientY - dragStart.current)
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onLostPointerCapture={() => {
        if (dragStart.current === null) return
        dragStart.current = null
        setDragging(false)
        split.endResize()
      }}
    >
      <div
        aria-hidden
        className="w-full bg-info opacity-0 transition-opacity group-hover/split-divider:opacity-100 group-focus-visible/split-divider:opacity-100 group-data-[dragging]/split-divider:opacity-100"
        style={{ height: SIDEBAR_SECTION_DIVIDER.linePx }}
      />
    </div>
  )
}
