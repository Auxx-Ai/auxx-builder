import type { ReactNode } from 'react'
import { Button } from './button'
import { cn } from '../lib/utils'
import { X } from 'lucide-react'

/** The panel header's title type (`PanelHeader`, and the headers that compose their own row). */
export const PANEL_HEADER_TITLE_CLASS = 'min-w-0 truncate text-xs font-semibold tracking-wide'

/**
 * A 44px panel header that composes its own row of `icon-xs` actions (a leading icon or Back, the
 * title, then the actions with a small gap): the Agent panel and the project rail's Items panel.
 * Give the element `data-slot="panel-header"` so the global `h2` margin is cleared.
 */
export const ICON_PANEL_HEADER_CLASS =
  'flex h-11 shrink-0 items-center gap-1 border-b border-border px-2'

/**
 * A panel's or a tab's header: the title (or `headerContent`) on the left, `actions` on the right,
 * an optional close button. `size="sm"` is the 32px toolbar of a workspace tab (the Estimator's
 * tabs under their 28px tile header); the default is the 44px panel header.
 */
export function PanelHeader({
  title,
  actions,
  headerContent,
  onClose,
  closeLabel,
  compactActions = false,
  size = 'default',
  className,
  'data-testid': testId,
}: {
  title: ReactNode
  actions?: ReactNode
  headerContent?: ReactNode
  onClose?: () => void
  closeLabel?: string
  compactActions?: boolean
  size?: 'default' | 'sm'
  /** Classes added to the header (the PDF sidebar's focus ring over the whole header). */
  className?: string
  'data-testid'?: string
}) {
  return (
    <header
      className={cn(
        'flex shrink-0 items-center border-b',
        size === 'sm' ? 'h-8 px-2 text-xs' : 'h-11 px-3',
        compactActions ? 'gap-0' : 'gap-2',
        className,
      )}
      data-slot="panel-header"
      data-testid={testId}
    >
      {headerContent ? (
        <div className="min-w-0 flex-1">{headerContent}</div>
      ) : (
        <h2 className={cn(PANEL_HEADER_TITLE_CLASS, 'flex-1')}>{title}</h2>
      )}
      {actions && (
        <div className={cn('flex shrink-0 items-center', compactActions ? 'gap-0' : 'gap-2')}>
          {actions}
        </div>
      )}
      {onClose &&
        (compactActions ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={closeLabel ?? `Close ${typeof title === 'string' ? title : 'panel'}`}
            onClick={onClose}
          >
            <X />
          </Button>
        ) : (
          <button
            type="button"
            aria-label={closeLabel ?? `Close ${typeof title === 'string' ? title : 'panel'}`}
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        ))}
    </header>
  )
}
