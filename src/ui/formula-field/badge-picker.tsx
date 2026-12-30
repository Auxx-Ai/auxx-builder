/**
 * The badge editors' picker (shared in `UC-8d`): a `Popover` + `Command` list anchored at the
 * picker chip in the text, grouped, with the active row driven by the editor's keys (the focus
 * stays in the editor). Used by `FormulaField` and the Builder's `ParameterTextEditor`. No
 * ProseMirror here.
 */
import { type ReactNode, type RefObject, useCallback, useRef, useState } from 'react'
import { Command, CommandGroup, CommandItem, CommandList } from '../components/command'
import { Popover, PopoverAnchor, PopoverContent } from '../components/popover'

export interface BadgePickerRow {
  value: string
  content: ReactNode
}

export interface BadgePickerGroup {
  heading: string
  rows: readonly BadgePickerRow[]
}

export type BadgePickerKey = 'up' | 'down' | 'enter' | 'tab'

/**
 * The active row of a picker of `count` rows (reset to the first when the picker moves) and the
 * editor's keys: ↑/↓ move it, Enter and Tab choose it.
 */
export function useBadgePickerKeys(count: number, choose: (index: number) => void) {
  const [active, setActive] = useState(0)
  const activeIndex = count ? Math.min(active, count - 1) : -1
  const latest = useRef({ count, activeIndex, choose })
  latest.current = { count, activeIndex, choose }
  const onKey = useCallback((key: BadgePickerKey): boolean => {
    const now = latest.current
    if (key === 'down' || key === 'up') {
      if (!now.count) return true
      const step = key === 'down' ? 1 : -1
      setActive((index) => (Math.min(index, now.count - 1) + step + now.count) % now.count)
      return true
    }
    if (now.activeIndex < 0) return key === 'enter'
    now.choose(now.activeIndex)
    return true
  }, [])
  return { activeIndex, setActive, onKey }
}

export interface BadgePickerProps {
  open: boolean
  rect: { left: number; top: number; bottom: number } | null
  groups: readonly BadgePickerGroup[]
  activeIndex: number
  onActiveChange(index: number): void
  onChoose(index: number): void
  onClose(): void
  /** The list's accessible name. */
  label: string
  /** Shown when there are no rows. */
  empty: string
  /** The editor's mount: a click there does not close the picker. */
  mountRef: RefObject<HTMLElement | null>
  className?: string
}

export function BadgePicker(props: BadgePickerProps) {
  const rows = props.groups.flatMap((group) => group.rows)
  const anchorRef = useRef({ getBoundingClientRect: () => new DOMRect() })
  if (props.rect) {
    const { left, top, bottom } = props.rect
    anchorRef.current = { getBoundingClientRect: () => new DOMRect(left, top, 0, bottom - top) }
  }
  let index = 0
  return (
    <Popover
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverContent
        align="start"
        side="bottom"
        className={props.className ?? 'w-80 p-1'}
        data-formula-picker=""
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // Escape closes the picker and leaves the text (hosts may catch Escape before the field).
          event.preventDefault()
          event.stopPropagation()
          props.onClose()
        }}
        onMouseDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (props.mountRef.current?.contains(event.target as Node)) event.preventDefault()
        }}
      >
        <Command
          shouldFilter={false}
          loop
          value={props.activeIndex >= 0 ? (rows[props.activeIndex]?.value ?? '') : ''}
          onValueChange={(next) => {
            const at = rows.findIndex((row) => row.value === next)
            if (at >= 0) props.onActiveChange(at)
          }}
          aria-label={props.label}
        >
          <CommandList>
            {rows.length === 0 && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">{props.empty}</p>
            )}
            {props.groups.map((group) => (
              <CommandGroup key={group.heading} heading={group.heading}>
                {group.rows.map((row) => {
                  const at = index++
                  return (
                    <CommandItem
                      key={row.value}
                      value={row.value}
                      onSelect={() => props.onChoose(at)}
                      className="text-xs"
                    >
                      {row.content}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
