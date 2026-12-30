/**
 * The explain card's host.
 *
 * Use: put `<ExplainHost>` around the content of an open list (a `DropdownMenuContent`, a popover,
 * a listbox), and spread `explain(id, { title, on, disabledReason }, fallbackTitle)` on each row:
 *
 * ```tsx
 * <DropdownMenuContent>
 *   <ExplainHost>
 *     <Rows />
 *   </ExplainHost>
 * </DropdownMenuContent>
 * // in Rows:
 * const explain = useExplain()
 * <DropdownMenuCheckboxItem {...explain('selection.selectThrough', { title: label, on }, oldTitle)} />
 * ```
 *
 * One card per host. It is placed beside the row's list (the nearest `[role="menu"]`,
 * `[role="listbox"]` or `[data-explain-list]` ancestor), never over it (`explainCardPlacement`),
 * drawn `position: fixed` in a portal (menus are portalled and may clip), and takes no pointer
 * events. The timing is `createExplainMachine`'s. Outside a host, with no entry for the id, or with
 * Preferences › Explanations on hover off, `useExplain` gives the fallback tooltip only.
 */
import { AlertTriangle, Check } from 'lucide-react'
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { usePreference } from '../../shell/preferences/hooks'
import { usePortalContainer } from '../components/portal-container'
import { GalleryDetails } from '../gallery-picker'
import { cn } from '../lib/utils'
import { explainEntry } from './entries'
import './explain-host.css'
import {
  browserScheduler,
  createExplainMachine,
  type ExplainMachine,
  type ExplainScheduler,
} from './explain-machine'
import { explainCardPlacement, explainSideAwayFromSubmenu } from './explain-placement'
import { explainPicture } from './pictures'
import type {
  ExplainEntry,
  ExplainId,
  ExplainPicture,
  ExplainRowOptions,
  ExplainRowProps,
} from './types'

/** Show and hide delays (EC5); tests pass zeros. */
export interface ExplainTiming {
  /** Before the first card of an open list: 500 ms. */
  readonly showDelay: number
  /** After the pointer leaves the list: 150 ms. */
  readonly hideDelay: number
  /** A touch held this long shows the card without choosing (EC15): 450 ms. */
  readonly longPress: number
}

export const EXPLAIN_TIMING: ExplainTiming = { showDelay: 500, hideDelay: 150, longPress: 450 }

export interface ExplainHostProps {
  readonly children: ReactNode
  readonly timing?: ExplainTiming
  /** The side tried first (EC4); flipped when there is no room. Default `right`. */
  readonly side?: 'left' | 'right'
  /** The timers (tests); `setTimeout` by default. */
  readonly scheduler?: ExplainScheduler
}

/** The selector of a row's list: the card goes beside it (EC4). */
export const EXPLAIN_LIST_SELECTOR = '[role="menu"], [role="listbox"], [data-explain-list]'

/** A row's event handlers, the same functions for an id while its host lives. */
type ExplainHandlers = Required<
  Pick<
    ExplainRowProps,
    'onPointerEnter' | 'onPointerLeave' | 'onPointerDown' | 'onPointerUp' | 'onFocus' | 'onBlur'
  >
>

/** What `useExplain` needs of its host. */
export interface ExplainRowHost {
  /** Keeps the row's latest options (title, on, disabled reason) for its card. */
  record(id: ExplainId, options: ExplainRowOptions): void
  handlers(id: ExplainId): ExplainHandlers
}

const ExplainHostContext = createContext<ExplainRowHost | null>(null)

interface HostTarget {
  readonly id: ExplainId
  readonly row: HTMLElement
}

const sameOptions = (a: ExplainRowOptions | undefined, b: ExplainRowOptions) =>
  !!a && a.title === b.title && a.on === b.on && a.disabledReason === b.disabledReason

/**
 * Focus that came from the keyboard (EC5: shows at once). A menu focuses the row under the pointer
 * as it moves, so focus on the row the pointer is in, or focus the browser does not mark
 * `:focus-visible`, is the pointer's and waits for the hover delay.
 */
function isKeyboardFocus(row: HTMLElement, pointerRow: HTMLElement | null): boolean {
  if (row === pointerRow) return false
  try {
    return row.matches(':focus-visible')
  } catch {
    return true
  }
}

export function ExplainHost({
  children,
  timing = EXPLAIN_TIMING,
  side = 'right',
  scheduler = browserScheduler,
}: ExplainHostProps): ReactElement {
  const [shown, setShown] = useState<HostTarget | null>(null)
  const [version, setVersion] = useState(0)
  const options = useRef(new Map<ExplainId, ExplainRowOptions>())
  const timingRef = useRef(timing)
  timingRef.current = timing
  const schedulerRef = useRef(scheduler)
  schedulerRef.current = scheduler
  const shownId = useRef<ExplainId | null>(null)
  const mounted = useRef(false)
  const pointerRow = useRef<HTMLElement | null>(null)
  const machineRef = useRef<ExplainMachine<HostTarget> | null>(null)
  const targets = useRef(new Map<ExplainId, HostTarget>())
  const pressCleanup = useRef<(() => void) | null>(null)
  const clickGuardCleanup = useRef<(() => void) | null>(null)

  const machine = useCallback((): ExplainMachine<HostTarget> => {
    if (!machineRef.current) {
      const live = timingRef
      machineRef.current = createExplainMachine<HostTarget>({
        timing: {
          get showDelay() {
            return live.current.showDelay
          },
          get hideDelay() {
            return live.current.hideDelay
          },
          get longPress() {
            return live.current.longPress
          },
        },
        scheduler: {
          set: (run, ms) => schedulerRef.current.set(run, ms),
          clear: (handle) => schedulerRef.current.clear(handle),
        },
        onChange: (next) => {
          shownId.current = next?.id ?? null
          if (mounted.current) setShown(next)
        },
      })
    }
    return machineRef.current
  }, [])

  /** One target object per id and row, so the machine sees the same row as the same target. */
  const target = useCallback((id: ExplainId, row: HTMLElement): HostTarget => {
    const known = targets.current.get(id)
    if (known?.row === row) return known
    const next = { id, row }
    targets.current.set(id, next)
    return next
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      // The list closed (EC5): the card goes with the host, no timer left behind.
      mounted.current = false
      machineRef.current?.dispose()
      machineRef.current = null
      pressCleanup.current?.()
      clickGuardCleanup.current?.()
      shownId.current = null
    }
  }, [])

  const host = useMemo((): ExplainRowHost => {
    const cache = new Map<ExplainId, ExplainHandlers>()

    /** After a long press, the click the lift makes does not choose the row (EC15). */
    const guardNextClick = (win: Window) => {
      clickGuardCleanup.current?.()
      const swallow = (event: Event) => {
        event.preventDefault()
        event.stopPropagation()
        done()
      }
      const done = () => {
        win.removeEventListener('click', swallow, true)
        win.removeEventListener('pointerdown', done, true)
        clickGuardCleanup.current = null
      }
      win.addEventListener('click', swallow, true)
      // A press with no click after it (a context menu took it): the next press is a fresh tap.
      win.addEventListener('pointerdown', done, true)
      clickGuardCleanup.current = done
    }

    const endPress = (win: Window) => {
      pressCleanup.current?.()
      if (machine().pressEnd()) guardNextClick(win)
    }

    const startPress = (id: ExplainId, row: HTMLElement) => {
      const win = row.ownerDocument.defaultView
      if (!win) return
      pressCleanup.current?.()
      const end = () => endPress(win)
      const noMenu = (event: Event) => event.preventDefault()
      win.addEventListener('pointerup', end, true)
      win.addEventListener('pointercancel', end, true)
      win.addEventListener('contextmenu', noMenu, true)
      pressCleanup.current = () => {
        win.removeEventListener('pointerup', end, true)
        win.removeEventListener('pointercancel', end, true)
        win.removeEventListener('contextmenu', noMenu, true)
        pressCleanup.current = null
      }
      machine().pressStart(target(id, row))
    }

    return {
      record(id, next) {
        const previous = options.current.get(id)
        options.current.set(id, next)
        // The shown row changed (a switch toggled): redraw its card after this render.
        if (shownId.current === id && !sameOptions(previous, next))
          queueMicrotask(() => {
            if (mounted.current) setVersion((value) => value + 1)
          })
      },
      handlers(id) {
        const known = cache.get(id)
        if (known) return known
        const made: ExplainHandlers = {
          onPointerEnter: (event) => {
            if (event.pointerType === 'touch') return
            pointerRow.current = event.currentTarget
            machine().enter(target(id, event.currentTarget))
          },
          onPointerLeave: (event) => {
            if (event.pointerType === 'touch') return
            if (pointerRow.current === event.currentTarget) pointerRow.current = null
            machine().leave(id)
          },
          onPointerDown: (event) => {
            if (event.pointerType === 'touch') startPress(id, event.currentTarget)
          },
          onPointerUp: (event) => {
            const win = event.currentTarget.ownerDocument.defaultView
            if (event.pointerType === 'touch' && win) endPress(win)
          },
          onFocus: (event) => {
            if (isKeyboardFocus(event.currentTarget, pointerRow.current))
              machine().focus(target(id, event.currentTarget))
          },
          onBlur: () => machine().blur(id),
        }
        cache.set(id, made)
        return made
      },
    }
  }, [machine, target])

  return (
    <ExplainHostContext.Provider value={host}>
      {children}
      {shown && (
        <PlacedCard
          target={shown}
          options={options.current.get(shown.id)}
          side={side}
          version={version}
        />
      )}
    </ExplainHostContext.Provider>
  )
}

/** The host's card, placed beside the row's list after each change (before paint). */
function PlacedCard({
  target,
  options,
  side,
  version,
}: {
  target: HostTarget
  options: ExplainRowOptions | undefined
  side: 'left' | 'right'
  version: number
}): ReactElement | null {
  const card = useRef<HTMLDivElement | null>(null)
  const container = usePortalContainer()
  const animate = useExplainAnimate()
  const entry = explainEntry(target.id)

  // `version`: the row's options changed, so the card's height may have.
  useLayoutEffect(() => {
    const node = card.current
    const row = target.row
    const win = row.ownerDocument.defaultView
    if (!node || !win) return
    const place = () => {
      if (!row.isConnected) return
      const list = row.closest<HTMLElement>(EXPLAIN_LIST_SELECTOR) ?? row
      const listRect = list.getBoundingClientRect()
      // A submenu trigger's card goes away from its submenu, so it never covers it.
      const submenuId = row.getAttribute('aria-controls')
      const submenu = submenuId ? row.ownerDocument.getElementById(submenuId) : null
      const placement = explainCardPlacement({
        row: row.getBoundingClientRect(),
        list: listRect,
        card: { width: node.offsetWidth, height: node.offsetHeight },
        viewport: { width: win.innerWidth, height: win.innerHeight },
        side:
          row.getAttribute('aria-haspopup') === 'menu'
            ? explainSideAwayFromSubmenu(listRect, submenu?.getBoundingClientRect() ?? null, side)
            : side,
      })
      node.style.left = `${placement.left}px`
      node.style.top = `${placement.top}px`
      node.style.visibility = 'visible'
      node.dataset.side = placement.side
    }
    place()
    // A submenu opening or closing beside the row moves the card away from it.
    const observer = new win.MutationObserver(() => win.requestAnimationFrame(place))
    observer.observe(row, { attributes: true, attributeFilter: ['aria-expanded', 'data-state'] })
    // A list that scrolls or a window that resizes moves the row.
    win.addEventListener('scroll', place, true)
    win.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      win.removeEventListener('scroll', place, true)
      win.removeEventListener('resize', place)
    }
  }, [target, side, version])

  if (!entry) return null
  return createPortal(
    <div
      ref={card}
      className="pointer-events-none fixed z-[210] select-none"
      style={{ left: 0, top: 0, visibility: 'hidden' }}
      // The row carries the sentence as its `aria-description` (EC6).
      aria-hidden
      data-explain-layer=""
    >
      <ExplainCard
        key={target.id}
        id={target.id}
        title={options?.title ?? ''}
        entry={entry}
        on={options?.on}
        disabledReason={options?.disabledReason}
        animate={animate}
      />
    </div>,
    container ?? target.row.ownerDocument.body,
  )
}

export type ExplainRow = (
  id: ExplainId | undefined,
  options: ExplainRowOptions,
  fallbackTitle?: string,
) => ExplainRowProps

/**
 * A row's props (EC6, EC12, EC14): with a host, an entry and cards on, the host's handlers, the
 * sentence as `aria-description` and the id, and no `title`; otherwise only the fallback tooltip.
 */
export function explainRowProps({
  host,
  enabled,
  id,
  entry,
  options,
  fallbackTitle,
}: {
  host: ExplainRowHost | null
  /** Preferences › Explanations on hover (`general.explainOnHover`). */
  enabled: boolean
  id: ExplainId | undefined
  entry: ExplainEntry | undefined
  options: ExplainRowOptions
  fallbackTitle?: string
}): ExplainRowProps {
  if (!host || !enabled || id === undefined || !entry)
    return fallbackTitle ? { title: fallbackTitle } : {}
  host.record(id, options)
  return {
    ...host.handlers(id),
    'aria-description': entry.sentence,
    'data-explain-id': id,
  }
}

/** The row props maker of the nearest host (a function, so rows drawn in a map can use it). */
export function useExplain(): ExplainRow {
  const host = useContext(ExplainHostContext)
  const enabled = usePreference('general.explainOnHover')
  return useCallback<ExplainRow>(
    (id, options, fallbackTitle) =>
      explainRowProps({ host, enabled, id, entry: explainEntry(id), options, fallbackTitle }),
    [host, enabled],
  )
}

export interface ExplainCardProps {
  readonly title: string
  readonly entry: ExplainEntry
  readonly on?: boolean
  readonly disabledReason?: string
  /** False under `prefers-reduced-motion` (EC9). */
  readonly animate: boolean
  /** The entry's id, for `data-explain-card-id` (specs). */
  readonly id?: ExplainId
  readonly className?: string
}

/** The card's surface: the app's popover look (`popoverContentClassName`), a little more opaque. */
const EXPLAIN_CARD_CLASS =
  'flex w-64 flex-col gap-2 rounded-xl border border-foreground/15 bg-popover/90 p-3 text-popover-foreground shadow-md shadow-black/10 backdrop-blur-lg dark:shadow-black/50'

/** The card itself (EC7), on `GalleryDetails`' look; also drawn by the ribbon's tooltip (EC13). */
export function ExplainCard({
  title,
  entry,
  on,
  disabledReason,
  animate,
  id,
  className,
}: ExplainCardProps): ReactElement | null {
  return (
    <div
      className={cn(EXPLAIN_CARD_CLASS, className)}
      data-explain-card=""
      data-explain-card-id={id}
    >
      {entry.picture && <ExplainPictureBox picture={entry.picture} on={on} animate={animate} />}
      <GalleryDetails title={title} facts={entry.facts}>
        {entry.sentence}
      </GalleryDetails>
      {disabledReason && (
        <p
          className="m-0 flex items-start gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-[11px] leading-snug text-muted-foreground"
          data-explain-disabled-reason=""
        >
          <AlertTriangle
            className="mt-px size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden
          />
          {disabledReason}
        </p>
      )}
    </div>
  )
}

/** The picture area's look, as `GalleryDetails`' picture box. */
const PICTURE_BOX_CLASS =
  'flex items-center justify-center rounded-md border bg-muted/30 p-2 [&>svg]:size-full'

/**
 * An entry's picture in the card's picture box (EC8, EC9): a still, the Off/On pair with the
 * current one marked when `on` is given, or the animation. Shared by `ExplainCard` and the
 * ribbon's tooltip card (EC13). The drawings carry their own `GalleryPictureFrame`, as the
 * gallery's do.
 */
export function ExplainPictureBox({
  picture,
  on,
  animate,
}: {
  readonly picture: ExplainPicture
  readonly on?: boolean
  readonly animate: boolean
}): ReactElement | null {
  if (picture.kind !== 'pair')
    return (
      <div
        className={cn(PICTURE_BOX_CLASS, 'h-24')}
        aria-hidden
        data-explain-picture={picture.kind}
      >
        {explainPicture(picture.key, { animate: picture.kind === 'animated' && animate })}
      </div>
    )
  const half = (key: string, state: boolean, caption: string) => {
    const current = on === state
    return (
      <div
        className={cn(
          'relative flex min-w-0 flex-1 flex-col gap-1 rounded-md border p-1',
          current ? 'border-primary' : 'border-border',
        )}
        data-explain-pair={state ? 'on' : 'off'}
        data-current={current ? '' : undefined}
      >
        <div
          className="flex h-14 items-center justify-center overflow-hidden rounded bg-muted/30 p-1 [&>svg]:size-full"
          aria-hidden
        >
          {explainPicture(key, { animate: false })}
        </div>
        <span className="text-center text-[11px] text-muted-foreground">{caption}</span>
        {current && <Check className="absolute top-1 right-1 size-3 text-primary" aria-hidden />}
      </div>
    )
  }
  return (
    <div className="flex gap-1.5" data-explain-picture="pair">
      {half(picture.off, false, 'Off')}
      {half(picture.on, true, 'On')}
    </div>
  )
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

const reducedMotionQuery = (): MediaQueryList | undefined =>
  typeof window === 'undefined' ? undefined : window.matchMedia?.(REDUCED_MOTION)

function subscribeReducedMotion(change: () => void): () => void {
  const query = reducedMotionQuery()
  query?.addEventListener?.('change', change)
  return () => query?.removeEventListener?.('change', change)
}

/** False under `prefers-reduced-motion` (EC9), true otherwise; follows changes. */
export function useExplainAnimate(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => !reducedMotionQuery()?.matches,
    () => true,
  )
}

export { explainEntry }
