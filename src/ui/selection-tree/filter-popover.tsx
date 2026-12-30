import { listenAppWindows } from '../../app-windows/listen'
import { focusedAppWindow } from '../../app-windows/registry'
import { Filter } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ActionCapability } from '../../editor/actions/action-capability'
import { ActionBarButton } from '../../shell/ui/editor-action-status'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../components/popover'
import { SelectionMenuFooter, SelectionTree } from './selection-tree'
import type { SelectionTreeKind } from './types'

export type SelectionFilterScope = 'builder' | 'pdf'

export interface SelectionFilterPopoverOptions {
  anchor?: { x: number; y: number }
  side?: 'top' | 'bottom'
  align?: 'start' | 'end'
  closeOnChoose?: boolean
}

export interface SelectionFilterPopoverState {
  scope: SelectionFilterScope
  open: boolean
  x: number
  y: number
  side: 'top' | 'bottom'
  align: 'start' | 'end'
  closeOnChoose: boolean
}

let popoverState: SelectionFilterPopoverState | null = null
const listeners = new Set<() => void>()
let lastPointer: { x: number; y: number } | null = null
let mountedPopoverCount = 0
let stopPointer: (() => void) | null = null

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getSelectionFilterPopoverState(): SelectionFilterPopoverState | null {
  return popoverState
}

function currentAnchorPoint(): { x: number; y: number } {
  if (lastPointer) return lastPointer
  const win = focusedAppWindow()
  return win ? { x: win.innerWidth / 2, y: win.innerHeight / 2 } : { x: 0, y: 0 }
}

function onWindowPointerMove(event: PointerEvent) {
  lastPointer = { x: event.clientX, y: event.clientY }
}

/**
 * Opens the selection filter popover for `scope` at `options.anchor` (or the latest pointer
 * position when triggered by the `fs` chord). If already open for `scope`, toggles it closed.
 */
export function openSelectionFilterPopover(
  scope: SelectionFilterScope,
  options?: SelectionFilterPopoverOptions,
): void {
  if (popoverState?.open && popoverState.scope === scope) {
    popoverState = null
    emit()
    return
  }
  const { x, y } = options?.anchor ?? currentAnchorPoint()
  popoverState = {
    scope,
    open: true,
    x,
    y,
    side: options?.side ?? 'bottom',
    align: options?.align ?? 'start',
    closeOnChoose: options?.closeOnChoose ?? false,
  }
  emit()
}

/** Closes the selection filter popover (for `scope`, or any scope when omitted). */
export function closeSelectionFilterPopover(scope?: SelectionFilterScope): void {
  if (!popoverState) return
  if (scope !== undefined && popoverState.scope !== scope) return
  popoverState = null
  emit()
}

export interface SelectionFilterPopoverProps<V extends string = string> {
  scope: SelectionFilterScope
  ids: readonly string[]
  /** Unified category entries (e.g. Common + kinds); when passed with `value` and `onChoose`, uses unified mode. */
  kinds: readonly SelectionTreeKind<V>[]
  value?: V
  onChoose?: (value: V) => void
  onToggle: (ids: readonly string[], selected: boolean) => void
  onOnly?: (ids: readonly string[]) => void
  onHover?: (id: string | null) => void
  deletion?: ActionCapability
  onDelete?: () => void
  onClear?: () => void
}

function FilterTreeContent<V extends string>({
  ids,
  snapshot,
  value,
  onChoose,
  onToggle,
  onOnly,
  onHover,
  deletion,
  onDelete,
  onClear,
  onClose,
}: {
  ids: readonly string[]
  snapshot: readonly SelectionTreeKind<V>[]
  value?: V
  onChoose?: (value: V) => void
  onToggle: (ids: readonly string[], selected: boolean) => void
  onOnly?: (ids: readonly string[]) => void
  onHover?: (id: string | null) => void
  deletion?: ActionCapability
  onDelete?: () => void
  onClear?: () => void
  onClose: () => void
}) {
  const selected = useMemo(() => new Set(ids), [ids])
  const footer = onClear ? (
    <SelectionMenuFooter
      count={ids.length}
      deletion={deletion}
      onDelete={onDelete}
      onClear={onClear}
      onAction={onClose}
    />
  ) : undefined
  if (value !== undefined && onChoose && snapshot.length > 1) {
    return (
      <SelectionTree
        mode="unified"
        kinds={snapshot}
        value={value}
        selected={selected}
        onChoose={onChoose}
        onToggle={onToggle}
        onOnly={onOnly}
        onHover={onHover}
        footer={footer}
      />
    )
  }
  return (
    <SelectionTree
      mode="membership"
      kinds={snapshot}
      selected={selected}
      onToggle={onToggle}
      onOnly={onOnly}
      onHover={onHover}
      footer={footer}
    />
  )
}

export function SelectionFilterPopover<V extends string = string>({
  scope,
  ids,
  kinds,
  value,
  onChoose,
  onToggle,
  onOnly,
  onHover,
  deletion,
  onDelete,
  onClear,
}: SelectionFilterPopoverProps<V>): ReactNode {
  const state = useSyncExternalStore(subscribe, getSelectionFilterPopoverState, () => null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    mountedPopoverCount += 1
    if (mountedPopoverCount === 1) {
      stopPointer = listenAppWindows('window', 'pointermove', onWindowPointerMove, {
        passive: true,
      })
    }
    return () => {
      mountedPopoverCount -= 1
      if (mountedPopoverCount === 0) {
        stopPointer?.()
        stopPointer = null
      }
    }
  }, [])

  const storeOpen = !!(state?.open && state.scope === scope)
  const snapshotRef = useRef<readonly SelectionTreeKind<V>[] | null>(null)
  if (!storeOpen) {
    snapshotRef.current = null
  } else if (snapshotRef.current === null) {
    snapshotRef.current = ids.length > 0 ? kinds : []
  }

  const snapshot = snapshotRef.current
  const effectiveOpen = !!(storeOpen && snapshot && snapshot.length > 0)

  useEffect(() => {
    if (storeOpen && !effectiveOpen) {
      closeSelectionFilterPopover(scope)
    }
  }, [storeOpen, effectiveOpen, scope])

  const close = () => closeSelectionFilterPopover(scope)
  const x = state?.scope === scope ? state.x : 0
  const y = state?.scope === scope ? state.y : 0
  const side = state?.scope === scope ? state.side : 'bottom'
  const align = state?.scope === scope ? state.align : 'start'
  const closeOnChoose = state?.scope === scope ? state.closeOnChoose : false
  const handleChoose = onChoose
    ? (next: V) => {
        if (closeOnChoose) close()
        if (next !== value) onChoose(next)
      }
    : undefined

  return (
    <Popover
      open={effectiveOpen}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed z-50 size-0"
          style={{ left: x, top: y }}
        />
      </PopoverAnchor>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        collisionPadding={12}
        className="w-72 gap-0 p-1"
        aria-label="Filter selection"
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        {effectiveOpen && snapshot && (
          <FilterTreeContent
            ids={ids}
            snapshot={snapshot}
            value={value}
            onChoose={handleChoose}
            onToggle={onToggle}
            onOnly={onOnly}
            onHover={onHover}
            deletion={deletion}
            onDelete={onDelete}
            onClear={onClear}
            onClose={close}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

export interface SelectionFilterButtonProps<V extends string = string> {
  /** When set, delegates to the unconditionally-mounted `SelectionFilterPopover` so unchecking all items never closes it. */
  scope?: SelectionFilterScope
  ids: readonly string[]
  kinds: readonly SelectionTreeKind<V>[]
  value?: V
  onChoose?: (value: V) => void
  onToggle: (ids: readonly string[], selected: boolean) => void
  onOnly?: (ids: readonly string[]) => void
  onHover?: (id: string | null) => void
  deletion?: ActionCapability
  onDelete?: () => void
  onClear?: () => void
  barKey?: string
  disabled?: boolean
}

export function SelectionFilterButton<V extends string = string>({
  scope,
  ids,
  kinds,
  value,
  onChoose,
  onToggle,
  onOnly,
  onHover,
  deletion,
  onDelete,
  onClear,
  barKey,
  disabled,
}: SelectionFilterButtonProps<V>): ReactNode {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<readonly SelectionTreeKind<V>[]>([])
  const close = () => setOpen(false)
  if (scope) {
    return (
      <ActionBarButton
        label="Filter selection"
        text="Filter"
        barKey={barKey ?? 'FS'}
        icon={<Filter size={16} strokeWidth={1.6} />}
        disabled={disabled}
        data-selection-command="filter-selection"
        onClick={(event) => {
          if (ids.length === 0 || kinds.length === 0) return
          const rect = event.currentTarget.getBoundingClientRect()
          openSelectionFilterPopover(scope, {
            anchor: { x: rect.left, y: rect.bottom },
            side: 'bottom',
            align: 'start',
          })
        }}
      />
    )
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          if (ids.length === 0 || kinds.length === 0) return
          setSnapshot(kinds)
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <ActionBarButton
          label="Filter selection"
          text="Filter"
          barKey={barKey ?? 'FS'}
          icon={<Filter size={16} strokeWidth={1.6} />}
          disabled={disabled}
          data-selection-command="filter-selection"
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 gap-0 p-1"
        aria-label="Filter selection"
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        {open && (
          <FilterTreeContent
            ids={ids}
            snapshot={snapshot}
            value={value}
            onChoose={onChoose}
            onToggle={onToggle}
            onOnly={onOnly}
            onHover={onHover}
            deletion={deletion}
            onDelete={onDelete}
            onClear={onClear}
            onClose={close}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}
