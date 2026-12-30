/**
 * The canvas's display controls as labeled rows: the visual styles, the detail level and Color by.
 * A phone shows them in its View sheet, a tablet behind the scene toolbar's one Display button; the
 * desktop keeps its row of small buttons.
 */
import { Paintbrush } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { ToolbarItem } from '../shell/actions/registry'
import { canvasToolbarIcon } from './canvas-toolbar-icons'
import { IconButton } from './components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import './touch-toolbar.css'

/** The style buttons with their names, and the menus passed as `children` under them. */
export function DisplayControls({
  styles,
  children,
}: {
  styles: readonly ToolbarItem<unknown>[]
  children?: ReactNode
}) {
  return (
    <div className="display-controls">
      {styles.length > 0 && (
        <div className="display-controls-styles" role="group" aria-label="Visual style">
          {styles.map((item) => {
            const Icon = canvasToolbarIcon(item.id, item.icon)
            return (
              <button
                key={item.id}
                type="button"
                data-toolbar-item={item.id}
                aria-pressed={item.pressed}
                disabled={item.disabled}
                onClick={() => item.run()}
              >
                {Icon && <Icon />}
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
      )}
      {children}
    </div>
  )
}

/** One menu of the display controls after its name. */
export function DisplayRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="display-controls-row">
      <span>{label}</span>
      {children}
    </div>
  )
}

/** The tablet's Display button; its popover stays open while a look is tried. */
export function DisplayPopover({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="toolbar-group">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <IconButton label="Display" size="icon-xs">
            <Paintbrush />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-72 p-3" aria-label="Display">
          {children}
        </PopoverContent>
      </Popover>
    </div>
  )
}
