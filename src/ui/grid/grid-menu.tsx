/**
 * The grid's cell context menu (Behaviour): the grid's own commands, then the host's. A plain
 * `role="menu"` list in the grid's tokens, since the engine loads no design components: arrow keys,
 * Home and End move, Enter or Space runs, Escape or a press outside closes. Items are 32 px tall
 * (44 px on coarse pointers).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { useOutsidePointerDown } from '../lib/outside-pointer-down'
import { cn } from '../lib/utils'
import type { GridMenuItem } from './types'

export interface GridMenuState {
  x: number
  y: number
  items: GridMenuItem[]
  /** The menu's accessible name; "Cell actions" when absent. */
  label?: string
}

export function GridMenu(props: { menu: GridMenuState; onClose(): void }) {
  const { menu, onClose } = props
  const ref = useRef<HTMLDivElement | null>(null)
  const enabled = menu.items.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i >= 0)
  const [active, setActive] = useState(enabled[0] ?? -1)
  const [position, setPosition] = useState({ left: menu.x, top: menu.y })
  // The grid's window (a popped-out tile's, tile windows brief): the menu fits and closes there.
  const tile = useTileWindow()

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setPosition({
      left: Math.max(4, Math.min(menu.x, tile.window.innerWidth - rect.width - 4)),
      top: Math.max(4, Math.min(menu.y, tile.window.innerHeight - rect.height - 4)),
    })
    el.focus({ preventScroll: true })
  }, [menu.x, menu.y, tile])

  useOutsidePointerDown(ref, () => onClose(), { target: tile.document })
  useEffect(() => {
    const win = tile.window
    win.addEventListener('blur', onClose)
    return () => win.removeEventListener('blur', onClose)
  }, [onClose, tile])

  const run = (item: GridMenuItem | undefined) => {
    if (!item || item.disabled) return
    if (!item.keepOpen) onClose()
    item.onSelect()
  }
  const step = (by: number) => {
    if (enabled.length === 0) return
    const at = enabled.indexOf(active)
    setActive(enabled[(at + by + enabled.length) % enabled.length])
  }

  // In the body: the grid is its own stacking context (`isolate`), which would put the menu under
  // the toolbars and tiles around it.
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={menu.label ?? 'Cell actions'}
      tabIndex={-1}
      data-grid-menu=""
      className="fixed z-50 min-w-48 rounded-md border border-border bg-popover py-1 text-sm text-popover-foreground shadow-md outline-none"
      style={position}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'ArrowDown') step(1)
        else if (e.key === 'ArrowUp') step(-1)
        else if (e.key === 'Home') setActive(enabled[0] ?? -1)
        else if (e.key === 'End') setActive(enabled[enabled.length - 1] ?? -1)
        else if (e.key === 'Enter' || e.key === ' ') run(menu.items[active])
        else if (e.key === 'Escape' || e.key === 'Tab') onClose()
        else return
        e.preventDefault()
      }}
    >
      {menu.items.map((item, i) => (
        <div key={item.id}>
          {item.separator && i > 0 ? (
            <div role="separator" className="my-1 h-px bg-border" />
          ) : null}
          <div
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            aria-disabled={item.disabled || undefined}
            title={item.title}
            data-grid-menu-item={item.id}
            tabIndex={-1}
            className={cn(
              'flex h-8 cursor-default items-center gap-6 px-3 select-none pointer-coarse:h-11',
              i === active && 'bg-accent text-accent-foreground',
              item.disabled && 'opacity-50',
            )}
            onPointerEnter={() => !item.disabled && setActive(i)}
            onClick={() => run(item)}
          >
            {item.checked !== undefined && (
              <span aria-hidden className="-mr-4 w-3 text-xs">
                {item.checked ? '✓' : ''}
              </span>
            )}
            <span className="flex-1">{item.label}</span>
            {item.shortcut ? (
              <span className="text-xs text-muted-foreground">{item.shortcut}</span>
            ) : null}
          </div>
        </div>
      ))}
    </div>,
    tile.document.body,
  )
}
