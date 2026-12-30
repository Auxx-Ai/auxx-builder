/**
 * The command line at the cursor: a small box opened by `/` over the builder's canvas or the PDF
 * page, 12 px below and to the right of the pointer (CL5). It lists, for the typed text, a value
 * for the running tool's badge (CL9), the action bar's entries (CL3, `useBarEntries`), then actions
 * (the open contextual tab's first, R9) and items to insert, at most five rows, "n more" listing
 * the rest in the box with a scroll (CL4); before typing the bar's entries, else Repeat and the
 * recent commands (CL7). Shared by the builder and the PDF app; each app gives its commands and
 * opens it.
 */
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown,
  CornerDownLeft,
  History,
  SlidersHorizontal,
  SquareTerminal,
} from 'lucide-react'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { markGlyph, markWords } from '../../ui/field-source-mark'
import { actionIcon } from '../../ui/colour-icons/action-icon'
import { cn } from '../../ui/lib/utils'
import { coarsePointer } from '../../ui/lib/coarse-pointer'
import { useOutsidePointerDown } from '../../ui/lib/outside-pointer-down'
import { AnchoredCard, AnchoredCardHeader } from '../../ui/components/anchored-card'
import { usePortalContainer } from '../../ui/components/portal-container'
import { useBarEntries } from '../command-line/use-bar-entries'
import { recentCommands, subscribeRecentCommands } from '../command-line/recents'
import { type CommandLineEntry, type CommandLineRow, commandLineRows } from '../command-line/rows'
import { useDeviceLayout } from '../../ui/lib/device-layout'
import type { LentRibbon } from './ribbon/contracts'
import { ribbonSearch } from './ribbon/ribbon-reveal'

/** The box's width (the owner's size on the mockup). */
export const CURSOR_COMMAND_WIDTH = 210
/** The gap between the pointer and the box (CL5). */
const POINTER_GAP = 12
/** The most rows shown at once once "n more" lists them all; the rest scroll (CL4). */
const EXPANDED_ROWS = 10
/** The least room kept to the surface's edge before the box flips. */
const EDGE_MARGIN = 8

/**
 * A point in client pixels and the document of the window it was taken in (a popped-out tile's
 * window's); absent: the app's own.
 */
export interface CursorPoint {
  x: number
  y: number
  document?: Document
}

/** Where the box opens: the point (client pixels) and the surface it opened over. */
export interface CursorCommandAt {
  x: number
  y: number
  bounds: { left: number; top: number; right: number; bottom: number }
  /** The surface's document (a popped-out tile's window's); absent: where the box renders. */
  document?: Document
}

/** A running tool's badge, offered a typed value (CL9: `typeIntoBadge` on the canvas). */
export interface CursorCommandValue {
  /** Sends the text to the badge; false when no badge took it. */
  send: (text: string) => boolean
  /**
   * Whether the running tool waits for a value now; absent: offered while the bar on screen has a
   * length or angle entry (the app cannot tell whether a badge is open).
   */
  offered?: boolean
}

export interface CursorCommandProps {
  /** Open at this place; null: closed. */
  at: CursorCommandAt | null
  onClose: () => void
  /** The app's recent commands key (`recordRecentCommand`): `design`, `pdf`. */
  app: string
  /** Actions and items to insert (views and disabled entries are left out by the box). */
  commands: readonly CommandLineEntry[]
  /** The app's lent ribbon: the contextual tab's actions first (R9) and the buttons' icons. */
  ribbon?: LentRibbon
  /** The running tool's badge, offered a typed value (CL9); absent: no value row. */
  value?: CursorCommandValue
  /** Opens the command search with the typed text (⌘/Ctrl K in the box, CL4). */
  onSearch: (text: string) => void
}

/** Where the box sits for `at` and its height: below right of the point, flipped near an edge. */
export function cursorCommandPlace(
  at: CursorCommandAt,
  height: number,
  width = CURSOR_COMMAND_WIDTH,
): { left: number; top: number } {
  const right = at.x + POINTER_GAP + width > at.bounds.right - EDGE_MARGIN
  const below = at.y + POINTER_GAP + height <= at.bounds.bottom - EDGE_MARGIN
  return {
    left: right ? at.x - POINTER_GAP - width : at.x + POINTER_GAP,
    top: below ? at.y + POINTER_GAP : at.y - POINTER_GAP - height,
  }
}

/**
 * Opens the box over `surface()` (the canvas or PDF page under the pointer): at the last pointer
 * position over it, else at its center (CL5). Not on touch (CL13): `open` returns false there, as
 * when there is no surface. `openAt` opens it at a given point: the scene toolbar's Command button
 * (its own place, the window's edges for the flip) or the right-click menu's Command row
 * (`openFromContextMenu`, at the right-click).
 */
export function useCursorCommandLine(surface: (point: CursorPoint | null) => Element | null) {
  const [at, setAt] = useState<CursorCommandAt | null>(null)
  const pointer = useRef<CursorPoint | null>(null)
  const contextMenuPoint = useRef<CursorPoint | null>(null)
  useEffect(() => {
    const track = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      pointer.current = { x: event.clientX, y: event.clientY, document: ownerDocument(event) }
    }
    const trackMenu = (event: MouseEvent) => {
      contextMenuPoint.current = {
        x: event.clientX,
        y: event.clientY,
        document: ownerDocument(event),
      }
    }
    // Every app window: the surface may be in a popped-out tile's window.
    const stops = [
      listenAppWindows('window', 'pointermove', track, { capture: true, passive: true }),
      listenAppWindows('window', 'contextmenu', trackMenu, { capture: true, passive: true }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [])
  const latestSurface = useRef(surface)
  latestSurface.current = surface
  // Stable, so memoized toolbars keep their props.
  const openAt = useCallback((given: CursorPoint | null): boolean => {
    if (coarsePointer()) return false
    const point = given ?? pointer.current
    const element = latestSurface.current(point)
    if (!element) return false
    const rect = element.getBoundingClientRect()
    const bounds = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    const win = ownerWindow(element)
    const document = element.ownerDocument
    const inside =
      !!point &&
      point.x >= rect.left &&
      point.x <= rect.right &&
      point.y >= rect.top &&
      point.y <= rect.bottom
    setAt(
      inside
        ? { x: point.x, y: point.y, bounds, document }
        : given
          ? {
              x: given.x,
              y: given.y,
              bounds: { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight },
              document,
            }
          : { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2, bounds, document },
    )
    return true
  }, [])
  const open = useCallback((): boolean => openAt(null), [openAt])
  const openFromContextMenu = useCallback((): boolean => openAt(contextMenuPoint.current), [openAt])
  const close = useCallback(() => setAt(null), [])
  return { at, open, openAt, openFromContextMenu, close }
}

/**
 * The scene toolbar's Command button (`/`): opens the command line at the button, in the light
 * green of the command line's entry points (the right-click menu's `command` row likewise).
 */
export function CommandLineToolbarGroup({ onOpen }: { onOpen: (point: CursorPoint) => void }) {
  if (coarsePointer()) return null
  return (
    <div className="toolbar-group command-line-group" role="group" aria-label="Command line">
      <button
        type="button"
        className="command-line-button"
        title="Type a command at the cursor (/)"
        aria-label="Command line"
        data-testid="command-line-button"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          onOpen({ x: rect.left, y: rect.top, document: event.currentTarget.ownerDocument })
        }}
      >
        <SquareTerminal aria-hidden />
        <kbd>/</kbd>
      </button>
    </div>
  )
}

/** The command line's rows draw a command's icon at this size, in px (the menus' column, CI6). */
export const COMMAND_LINE_ICON_SIZE = 16

export function CursorCommand(props: CursorCommandProps) {
  if (!props.at) return null
  return <CursorCommandBox {...props} at={props.at} />
}

function CursorCommandBox({
  at,
  onClose,
  app,
  commands,
  ribbon,
  value,
  onSearch,
}: CursorCommandProps & { at: CursorCommandAt }) {
  const slot = usePortalContainer()
  const tile = useTileWindow()
  // In the surface's window: the app's overlays element when it is there, else that body.
  const doc = at.document ?? slot?.ownerDocument ?? tile.document
  const container = slot?.ownerDocument === doc ? slot : doc.body
  const bar = useBarEntries()
  // The box may stay open while the page changes. Subscribe only while it is mounted,
  // and project live reasons before ranking so newly enabled commands can appear.
  const subscribeCommands = useCallback(
    (notify: () => void) => {
      const stops = commands.flatMap((entry) =>
        entry.liveDisabled ? [entry.liveDisabled.subscribe(notify)] : [],
      )
      return () => stops.forEach((stop) => stop())
    },
    [commands],
  )
  const readCommands = () =>
    JSON.stringify(commands.map((entry) => entry.liveDisabled?.read() ?? null))
  useSyncExternalStore(subscribeCommands, readCommands, readCommands)
  const liveCommands = commands.map((entry) => {
    if (!entry.liveDisabled) return entry
    const reason = entry.liveDisabled.read()
    return { ...entry, disabled: reason !== null, disabledReason: reason ?? undefined }
  })
  const recents = useSyncExternalStore(
    subscribeRecentCommands,
    () => recentCommands(app),
    () => recentCommands(app),
  )
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  // "n more" chosen: every match listed, the list scrolling (CL4); typing collapses it again.
  const [all, setAll] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // The focus before opening, given back on close (the canvas keeps the keys).
  const returnFocus = useRef<Element | null>(doc.activeElement)
  const device = useDeviceLayout()
  const search = useMemo(() => ribbonSearch(ribbon, device), [ribbon, device])
  const icons = useMemo(
    () =>
      new Map(
        (ribbon?.actions.toolbar ?? []).flatMap((item) =>
          item.icon != null && item.icon !== '' ? [[item.id, item.icon as unknown] as const] : [],
        ),
      ),
    [ribbon],
  )
  const acceptsValue =
    !!value &&
    (value.offered ?? bar.some((entry) => entry.kind === 'length' || entry.kind === 'angle'))
  const { rows, more } = commandLineRows({
    text,
    bar,
    commands: liveCommands,
    recents,
    acceptsValue,
    all,
    contextual: (id) => {
      const target = search?.placeOf(id)?.target
      return target?.kind === 'ribbon' && target.contextual
    },
  })
  const count = rows.length + (more > 0 ? 1 : 0)
  const current = Math.min(active, Math.max(count - 1, 0))

  const [place, setPlace] = useState(() => cursorCommandPlace(at, 24))
  useLayoutEffect(() => {
    setPlace(cursorCommandPlace(at, box.current?.offsetHeight ?? 24))
  }, [at, count])
  // The active row stays in view as the arrows move through a scrolling list.
  useLayoutEffect(() => {
    list.current
      ?.querySelector(`#cursor-command-row-${current}`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [current])
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])

  const close = () => {
    onClose()
    const back = returnFocus.current
    if (isHTMLElement(back) && back.isConnected) back.focus({ preventScroll: true })
  }
  /** Closes, then runs `then` on the next task, as the menus do (CL10). */
  const closeThen = (then: () => void) => {
    close()
    window.setTimeout(then, 0)
  }
  const openSearch = () => {
    const typed = text.trim()
    closeThen(() => onSearch(typed))
  }
  /** Lists every match in the box; the active row stays on the first one revealed. */
  const showAll = () => {
    setAll(true)
    input.current?.focus({ preventScroll: true })
  }
  const run = (row: CommandLineRow | undefined) => {
    if (!row) {
      if (more > 0 && current === rows.length) showAll()
      return
    }
    if (row.kind === 'value') {
      closeThen(() => value?.send(row.text))
    } else if (row.kind === 'bar') {
      if (row.result) {
        if (row.result.invalid) return
        const { apply } = row.result
        closeThen(apply)
      } else {
        // An entry named without a value: complete its name for the value.
        setText(`${row.entry.label} `)
        setActive(0)
        setAll(false)
      }
    } else closeThen(row.entry.run)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const next = (step: number) => {
      event.preventDefault()
      setActive(count ? (current + step + count) % count : 0)
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey)) next(1)
    else if (event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey)) next(-1)
    else if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      if (current === rows.length && more > 0) showAll()
      else run(rows[current])
    } else if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      event.stopPropagation()
      openSearch()
    }
    // The canvas keys never see what is typed here.
    event.stopPropagation()
  }
  // A press outside closes it (CL1); the press goes on to what it hit.
  useOutsidePointerDown(box, () => onClose(), { target: ownerWindow(doc) })

  const empty = !text.trim()
  const node = (
    <AnchoredCard
      ref={box}
      role="dialog"
      aria-label="Command line"
      data-cursor-command=""
      className="fixed z-50 block text-sm"
      style={{ left: place.left, top: place.top, width: CURSOR_COMMAND_WIDTH }}
    >
      <AnchoredCardHeader className="h-6 border-b">
        <span className="font-mono text-xs text-muted-foreground" aria-hidden="true">
          /
        </span>
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="cursor-command-rows"
          aria-activedescendant={count ? `cursor-command-row-${current}` : undefined}
          aria-label="Command"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setActive(0)
            setAll(false)
          }}
          onKeyDown={onKeyDown}
          onBlur={(event) => {
            if (!box.current?.contains(event.relatedTarget as Node | null)) onClose()
          }}
          placeholder={bar.length ? 'An option or a command' : 'Type a command'}
          className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          spellCheck={false}
          autoComplete="off"
        />
      </AnchoredCardHeader>
      <div
        ref={list}
        id="cursor-command-rows"
        role="listbox"
        aria-label="Commands"
        className="overflow-y-auto p-0.5"
        // Rows are 22 px high, 2 px padding above and below.
        style={{ maxHeight: EXPANDED_ROWS * 22 + 4 }}
      >
        {count === 0 && (
          <div className="px-2 py-1 text-xs text-muted-foreground">
            {empty ? 'No recent command' : 'No command or option matches'}
          </div>
        )}
        {rows.map((row, index) => (
          <CursorCommandRow
            key={row.id}
            index={index}
            row={row}
            active={index === current}
            icon={
              row.kind === 'command'
                ? (row.entry.icon ?? icons.get(row.entry.actionId ?? ''))
                : undefined
            }
            onHover={() => setActive(index)}
            onRun={() => run(row)}
          />
        ))}
        {more > 0 && (
          <button
            type="button"
            id={`cursor-command-row-${rows.length}`}
            role="option"
            aria-selected={current === rows.length}
            tabIndex={-1}
            className={cn(
              'flex h-[22px] w-full items-center gap-1.5 rounded-sm px-1.5 text-[11px] text-muted-foreground',
              current === rows.length && 'bg-accent text-accent-foreground',
            )}
            onMouseEnter={() => setActive(rows.length)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={showAll}
          >
            <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">{more} more</span>
          </button>
        )}
      </div>
    </AnchoredCard>
  )
  return createPortal(node, container)
}

/** A row's chord tag: its first chord, else its shortcut. */
const chordTag = (entry: CommandLineEntry) => entry.chords?.[0]?.toUpperCase() ?? entry.shortcut

function CursorCommandRow({
  index,
  row,
  active,
  icon,
  onHover,
  onRun,
}: {
  index: number
  row: CommandLineRow
  active: boolean
  /** The command's colour icon id, or a component (`actionIcon`); absent: the terminal mark. */
  icon?: unknown
  onHover: () => void
  onRun: () => void
}) {
  const invalid = row.kind === 'bar' ? row.result?.invalid : undefined
  const base = cn(
    'flex h-[22px] w-full items-center gap-1.5 rounded-sm px-1.5 text-left text-xs',
    active && 'bg-accent text-accent-foreground',
    invalid && 'text-muted-foreground',
  )
  const enter = active && !invalid && (
    <CornerDownLeft className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
  )
  const tag = (text: string, className: string) => (
    <span className={cn('shrink-0 text-[9px]', className)}>{text}</span>
  )
  let content: ReactNode
  if (row.kind === 'command') {
    // Repeat and a command without an icon draw a generic mark (CI7), muted; a command its own.
    const own = !row.repeat && icon != null && icon !== ''
    const chord = chordTag(row.entry)
    content = (
      <>
        <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
          {own
            ? actionIcon(icon, COMMAND_LINE_ICON_SIZE)
            : actionIcon(
                row.repeat ? History : SquareTerminal,
                COMMAND_LINE_ICON_SIZE,
                'size-3 text-muted-foreground',
              )}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {row.repeat ? `Repeat ${row.entry.label}` : row.entry.label}
        </span>
        {row.entry.kind === 'insert' && !chord && tag('Insert', 'text-muted-foreground')}
        {chord && (
          <span className="shrink-0 rounded border px-1 font-mono text-[9px] text-muted-foreground uppercase">
            {chord}
          </span>
        )}
      </>
    )
  } else if (row.kind === 'value') {
    content = (
      <>
        <span className="flex size-3 shrink-0 items-center justify-center rounded-sm bg-info text-[9px] font-bold text-white">
          #
        </span>
        <span className="min-w-0 flex-1 truncate">
          Value · <span className="tabular-nums">{row.text}</span>
        </span>
        {tag('Badge', 'text-muted-foreground')}
      </>
    )
  } else {
    content = (
      <>
        <SlidersHorizontal className="size-3 shrink-0 text-info" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          {row.entry.label}
          {row.detail && (
            <>
              {' · '}
              {(row.entry.sourceMark?.mark || row.entry.sourceMark?.count !== undefined) && (
                <span
                  role="img"
                  aria-label={markWords(row.entry.sourceMark.label, row.entry.sourceMark.count)}
                  title={markWords(row.entry.sourceMark.label, row.entry.sourceMark.count)}
                  className="me-1 inline-flex items-center align-middle"
                  data-command-source-mark={row.entry.sourceMark.mark ?? 'count'}
                >
                  {markGlyph(row.entry.sourceMark.mark, row.entry.sourceMark.count)}
                </span>
              )}
              <span className={cn('tabular-nums', invalid && 'text-destructive')}>
                {row.detail}
              </span>
            </>
          )}
        </span>
        {invalid
          ? tag(invalid, 'max-w-20 truncate text-destructive')
          : tag('Bar', 'rounded bg-info/15 px-1 text-info')}
      </>
    )
  }
  return (
    <button
      type="button"
      id={`cursor-command-row-${index}`}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      title={invalid}
      className={base}
      onMouseEnter={onHover}
      // The input keeps the focus (and the box stays open) while a row is clicked.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onRun}
    >
      {content}
      {enter}
    </button>
  )
}
