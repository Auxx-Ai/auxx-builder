import type { CSSProperties, ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './components/dropdown-menu'
import { cn } from './lib/utils'

/**
 * The coloured frame that marks a special view mode (temporary Hide/Isolate, Reveal Hidden) over a
 * canvas or a page view, shared by Auxx Builder and Auxx PDF. A DOM overlay, never part of a scene,
 * so no capture or export shows it. It takes no pointer, but for its label, which opens the mode's
 * menu when one is given. It starts below the tile's action bar (`--editor-action-bar-height`),
 * which overlays the top of the canvas in both apps (VMF11).
 */

/** A mode's colour, named by meaning (VMF7): a new mode picks a meaning, not a colour. */
export type ViewModeVariant = 'temporary' | 'reveal' | 'warning' | 'success' | 'info' | 'neutral'

/** Each variant's border and label classes (VMF4: the 500 shade, the label 600 on hover). */
export const VIEW_MODE_VARIANTS: Readonly<
  Record<ViewModeVariant, { border: string; label: string; hover: string }>
> = Object.freeze({
  temporary: { border: 'border-accent-500', label: 'bg-accent-500', hover: 'hover:bg-accent-600' },
  reveal: {
    border: 'border-comparison-500',
    label: 'bg-comparison-500',
    hover: 'hover:bg-comparison-600',
  },
  warning: { border: 'border-bad-500', label: 'bg-bad-500', hover: 'hover:bg-bad-600' },
  success: { border: 'border-good-500', label: 'bg-good-500', hover: 'hover:bg-good-600' },
  info: { border: 'border-blue-500', label: 'bg-blue-500', hover: 'hover:bg-blue-600' },
  neutral: { border: 'border-zinc-500', label: 'bg-zinc-500', hover: 'hover:bg-zinc-600' },
})

const LABEL =
  'absolute top-0 right-0 rounded-bl-sm px-1.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap text-white'

export interface ViewModeFrameProps {
  variant: ViewModeVariant
  /** The label in the top-right corner ("Hide/Isolate", "Reveal Hidden"). */
  label: string
  /**
   * The mode's menu items. With them the label is a button that opens them; without (a pane or
   * tile that is not the active one, whose menu the bottom bar does not show) a plain label.
   */
  menu?: ReactNode
  onMenuOpenChange?: (open: boolean) => void
  /** Stacking and inset: the frame covers its positioned parent below the action bar. */
  className?: string
  style?: CSSProperties
}

export function ViewModeFrame({
  variant,
  label,
  menu,
  onMenuOpenChange,
  className,
  style,
}: ViewModeFrameProps) {
  const colors = VIEW_MODE_VARIANTS[variant]
  return (
    <div
      data-view-mode-frame={variant}
      className={cn(
        'pointer-events-none absolute inset-x-0 top-(--editor-action-bar-height,0px) bottom-0 z-10 border-2',
        colors.border,
        className,
      )}
      style={style}
    >
      {menu ? (
        <DropdownMenu {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Open ${label} menu`}
              data-view-mode-label=""
              className={cn(
                LABEL,
                'pointer-events-auto cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-white/70 focus-visible:ring-inset',
                colors.label,
                colors.hover,
              )}
            >
              {label}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="end" className="min-w-64">
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span data-view-mode-label="" className={cn(LABEL, colors.label)}>
          {label}
        </span>
      )}
    </div>
  )
}
