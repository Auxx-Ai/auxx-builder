/**
 * The drill-in of a sidebar + content dialog, lifted from the settings dialog so every
 * `DialogSidebarPane` has it: a page's subpage (Settings' Models, a type's Edit type page)
 * crossfades into the pane and joins the pane's header as one more crumb, with a back button. A
 * subpage may drill again (Edit type › Parameters): the header shows the chain and Back pops one
 * level. Escape goes back one level before it closes the dialog.
 *
 * - `createDialogSidebarDrillStack` / `useDialogSidebarDrill`: the open drills of one pane, an
 *   external store. The dialog holds it, passes it to `DialogSidebarPane` (`drill`) and hands its
 *   `onEscapeKeyDown` to the dialog (Radix calls that only for the topmost layer, so a dialog
 *   opened over the pane keeps its own Escape). A pane given none keeps its own (drills work, but
 *   Escape closes the dialog).
 * - `DialogSidebarSubpages` / `DialogSidebarSubpage`: a page with pages to drill into.
 * - `DialogSidebarDrillCrumbs`: the pane header's crumb chain (drawn by the pane).
 * - Full width (the View templates dialog's Visibility/Graphics): a subpage with `fullWidth` slides
 *   the pane's sidebar out to the left while it is open, and one with `size` springs the dialog to
 *   that width (a pane given its own `size`); Back slides the sidebar back and the dialog to the
 *   pane's size. `dialogSidebarDrillLayout` reads both off the stack.
 *
 * Design-free: the Estimator chunk uses it through `dialog-sidebar.tsx`.
 */
import { ChevronLeft } from 'lucide-react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import {
  Children,
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Button } from './components/button'
import type { DialogSize } from './components/dialog'
import { refreshScrollArea } from './components/scroll-area'
import './dialog-sidebar-touch.css'

/** An open drill: its crumb in the pane's header and the way back out of it. */
export interface DialogSidebarDrillEntry {
  label: string
  onBack: () => void
  /** The subpage takes the pane's whole width: the sidebar slides out while it is open. */
  fullWidth?: boolean
  /** The dialog's width while the subpage is open (a pane given a `size`). */
  size?: DialogSize
}

/**
 * The pane's layout under the open drills: `fullWidth` while any of them takes the whole width,
 * `size` the innermost one's that names a size (undefined: the pane's own).
 */
export function dialogSidebarDrillLayout(drills: readonly DialogSidebarDrillEntry[]): {
  fullWidth: boolean
  size: DialogSize | undefined
} {
  return {
    fullWidth: drills.some((entry) => entry.fullWidth),
    size: [...drills].reverse().find((entry) => entry.size !== undefined)?.size,
  }
}

const sameEntryLayout = (a: DialogSidebarDrillEntry, b: DialogSidebarDrillEntry) =>
  a.label === b.label && !!a.fullWidth === !!b.fullWidth && a.size === b.size

/**
 * The open drills of one pane, outermost first. Each `DialogSidebarSubpages` registers its open
 * subpage under its own id at its depth; `get` lists them by depth.
 */
export interface DialogSidebarDrillStack {
  /** The open drills, outermost first (a stable array between changes). */
  get(): readonly DialogSidebarDrillEntry[]
  subscribe(listener: () => void): () => void
  /** Registers (or with null, removes) the open drill of the `DialogSidebarSubpages` `id`. */
  set(id: string, depth: number, entry: DialogSidebarDrillEntry | null): void
  /** Back one level (the innermost drill's `onBack`); false when none is open. */
  back(): boolean
  /** Back until `depth` drills stay open (0: to the checked sidebar item's page). */
  backTo(depth: number): void
  /** The dialog's `onEscapeKeyDown`: with a drill open, Escape goes back one level instead. */
  onEscapeKeyDown(event: { preventDefault(): void }): void
}

export function createDialogSidebarDrillStack(): DialogSidebarDrillStack {
  const open = new Map<string, { depth: number; entry: DialogSidebarDrillEntry }>()
  const listeners = new Set<() => void>()
  let list: readonly DialogSidebarDrillEntry[] = []
  const changed = () => {
    list = [...open.values()].sort((a, b) => a.depth - b.depth).map(({ entry }) => entry)
    for (const listener of listeners) listener()
  }
  const stack: DialogSidebarDrillStack = {
    get: () => list,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(id, depth, entry) {
      if (!entry) {
        if (open.delete(id)) changed()
        return
      }
      const was = open.get(id)
      if (was?.depth === depth && sameEntryLayout(was.entry, entry)) {
        // Same crumb: the new way back, without redrawing the header.
        was.entry = entry
        list = [...open.values()].sort((a, b) => a.depth - b.depth).map((item) => item.entry)
        return
      }
      open.set(id, { depth, entry })
      changed()
    },
    back() {
      const last = list.at(-1)
      if (!last) return false
      stack.backTo(list.length - 1)
      return true
    },
    backTo(depth) {
      // Closing drill `depth` takes every deeper one with it (they unmount). They leave the stack at
      // once, not at the next render, so a second Escape pressed before it closes the dialog.
      const target = list[Math.max(0, depth)]
      if (!target) return
      const closing = new Set(list.slice(Math.max(0, depth)))
      for (const [id, item] of open) if (closing.has(item.entry)) open.delete(id)
      changed()
      target.onBack()
    },
    onEscapeKeyDown(event) {
      if (!list.length) return
      event.preventDefault()
      stack.back()
    },
  }
  return stack
}

/** A dialog's drill stack for its `DialogSidebarPane` (`drill`) and `onEscapeKeyDown`. */
export function useDialogSidebarDrill(): DialogSidebarDrillStack {
  return useState(createDialogSidebarDrillStack)[0]
}

/** The pane's drill stack and the depth a `DialogSidebarSubpages` inside it registers at. */
const DrillContext = createContext<{ stack: DialogSidebarDrillStack; depth: number } | null>(null)

/** Lends `stack` to the `DialogSidebarSubpages` in `children` (the pane does this). */
export function DialogSidebarDrillProvider({
  stack,
  children,
}: {
  stack: DialogSidebarDrillStack
  children: ReactNode
}) {
  const value = useMemo(() => ({ stack, depth: 0 }), [stack])
  return <DrillContext.Provider value={value}>{children}</DrillContext.Provider>
}

export interface DialogSidebarSubpageProps {
  /** The subpage's id; absent: the page itself, shown while no subpage is open. */
  value?: string
  /** Its crumb in the pane's header ("Models", "Brick cavity"). */
  label?: string
  /**
   * While open, the subpage takes the pane's whole width: the sidebar slides out to the left with
   * the dialog spring (a wide table, the View templates dialog's Visibility/Graphics). Back, the
   * base crumb and Escape slide it in again.
   */
  fullWidth?: boolean
  /**
   * The dialog's width while the subpage is open, sprung from the pane's `size` (a pane without a
   * `size` keeps its width).
   */
  size?: DialogSize
  children: ReactNode
}

/** One page of `DialogSidebarSubpages`, drawn only while it is open. */
export function DialogSidebarSubpage({ children }: DialogSidebarSubpageProps) {
  return <>{children}</>
}

/**
 * A page with pages to drill into (TD8): `value` the open subpage (null: the page itself, the
 * `DialogSidebarSubpage` without a value). The open subpage's label joins the pane header's crumbs
 * with a back button; the crumbs before it, the back button and Escape (through the dialog's
 * `onEscapeKeyDown`) set `value` to null. A `DialogSidebarSubpages` inside an open subpage drills
 * one level deeper. Leaving the page in the sidebar drops the subpage with the page's state.
 * Outside a pane (a section portalled into the shell's settings dialog) a Back button above the
 * subpage stands in for the header.
 */
export function DialogSidebarSubpages({
  value,
  onValueChange,
  children,
}: {
  value: string | null
  onValueChange: (value: string | null) => void
  children: ReactNode
}) {
  const drill = useContext(DrillContext)
  const id = useId()
  // A page sliding out (its outer subpage closed) no longer counts as open.
  const present = useIsPresent()
  const pages = Children.toArray(children).filter(
    isValidElement,
  ) as ReactElement<DialogSidebarSubpageProps>[]
  const root = pages.find((page) => page.props.value === undefined)
  const open = value === null ? undefined : pages.find((page) => page.props.value === value)
  const label = present ? (open?.props.label ?? null) : null
  const fullWidth = !!open?.props.fullWidth
  const size = open?.props.size
  const back = useRef(() => onValueChange(null))
  back.current = () => onValueChange(null)
  useLayoutEffect(() => {
    drill?.stack.set(
      id,
      drill.depth,
      label === null
        ? null
        : {
            label,
            onBack: () => back.current(),
            ...(fullWidth && { fullWidth }),
            ...(size && { size }),
          },
    )
  }, [drill, id, label, fullWidth, size])
  useLayoutEffect(() => () => drill?.stack.set(id, 0, null), [drill, id])
  const inner = useMemo(() => drill && { stack: drill.stack, depth: drill.depth + 1 }, [drill])
  // Each page starts at its top.
  const place = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    place.current?.closest('[data-slot="scroll-area-viewport"]')?.scrollTo({ top: 0 })
  }, [value])
  return (
    <div ref={place} className="relative flex flex-col gap-3">
      {!drill && open && (
        <Button variant="ghost" size="xs" className="self-start" onClick={() => back.current()}>
          <ChevronLeft />
          Back
        </Button>
      )}
      <AnimatePresence mode="popLayout" initial={false}>
        <SubpageMotion key={open ? value : ''} inward={!!open} place={place}>
          {open ? <DrillContext.Provider value={inner}>{open}</DrillContext.Provider> : root}
        </SubpageMotion>
      </AnimatePresence>
    </div>
  )
}

/** A subpage's slide in (from the right going in, the left coming back); the leaving one is inert. */
function SubpageMotion({
  inward,
  place,
  children,
}: {
  inward: boolean
  /** The pages' common parent, which outlives a leaving page. */
  place: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  const present = useIsPresent()
  // The leaving page fades out of flow at its full height. Once it is removed the pane's scroll
  // area has to measure again, or a long page's scrollbar stays over a short one (an effect's
  // cleanup, as `onExitComplete` runs before the page leaves the document).
  useEffect(() => () => refreshScrollArea(place.current), [place])
  return (
    <motion.div
      className="flex flex-col gap-3"
      inert={!present}
      aria-hidden={!present || undefined}
      initial={{ opacity: 0, x: inward ? 12 : -12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, position: 'absolute', inset: 0 }}
      transition={{ duration: 0.15 }}
    >
      {children}
    </motion.div>
  )
}

/**
 * The crumbs of the pane's header with `stack`'s drills: a back button while one is open (named
 * "Back to" the crumb it returns to), `prefix` (muted, Settings' section heading), the base crumb
 * (`crumb`, the checked sidebar item: a button popping every drill while one is open), then one
 * crumb per drill, the last in bold and the others buttons back to them. Without `crumb` the base
 * is `header` as given. With no drill open and no `crumb`: `header` alone. `root` (the dialog's
 * name, "Types") comes first and is always a button while anything follows it: it pops every drill
 * and clears the sidebar's selection, the pane then showing its empty template; with nothing
 * selected (no `crumb` and no `header`) it is the header alone, in bold. Without `crumb`, a `header`
 * follows the root as the base (`Signatures › <the name, or its rename field>`).
 */
export function DialogSidebarDrillCrumbs({
  stack,
  crumb,
  prefix,
  header,
  root,
}: {
  stack: DialogSidebarDrillStack
  crumb?: string
  prefix?: ReactNode
  header?: ReactNode
  root?: DialogSidebarRootCrumb
}) {
  const drills = useSyncExternalStore(stack.subscribe, stack.get, stack.get)
  // A root before a `header` (a rename field, the Signatures dialog's heading): `Signatures › Ann`.
  if (!drills.length && crumb === undefined && !(root && header))
    return root ? (
      <span className="flex min-w-0 items-center gap-1" data-slot="dialog-sidebar-crumbs">
        <span className="truncate font-medium">{root.label}</span>
      </span>
    ) : (
      <>{header}</>
    )
  const backTo = drills.length > 1 ? drills[drills.length - 2].label : crumb
  return (
    <span className="flex min-w-0 items-center gap-1" data-slot="dialog-sidebar-crumbs">
      {drills.length > 0 && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={backTo === undefined ? 'Back' : `Back to ${backTo}`}
          onClick={() => stack.back()}
        >
          <ChevronLeft />
        </Button>
      )}
      {root && (
        <>
          <button
            type="button"
            className="truncate text-muted-foreground hover:text-foreground"
            data-crumb-root
            onClick={() => {
              stack.backTo(0)
              root.onClick()
            }}
          >
            {root.label}
          </button>
          <span className="text-muted-foreground">›</span>
        </>
      )}
      {prefix}
      {crumb === undefined ? (
        header
      ) : drills.length ? (
        <button
          type="button"
          className="truncate text-muted-foreground hover:text-foreground"
          onClick={() => stack.backTo(0)}
        >
          {crumb}
        </button>
      ) : (
        <span className="truncate font-medium">{crumb}</span>
      )}
      {drills.map((entry, index) => (
        <DrillCrumb
          // Crumbs are positional: a level's label changes as its subpage does.
          key={index}
          label={entry.label}
          onClick={index < drills.length - 1 ? () => stack.backTo(index + 1) : undefined}
        />
      ))}
    </span>
  )
}

/** The pane header's first crumb: the dialog's name, clearing the sidebar's selection. */
export interface DialogSidebarRootCrumb {
  label: string
  /** Clears the sidebar's selection (the pane shows its empty template). */
  onClick: () => void
}

function DrillCrumb({ label, onClick }: { label: string; onClick?: () => void }) {
  return (
    <>
      <span className="text-muted-foreground">›</span>
      {onClick ? (
        <button
          type="button"
          className="truncate text-muted-foreground hover:text-foreground"
          onClick={onClick}
        >
          {label}
        </button>
      ) : (
        <span className="truncate font-medium">{label}</span>
      )}
    </>
  )
}
