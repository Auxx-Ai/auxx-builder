import { Columns2, X } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useEffect, useRef } from 'react'
import type { KeptAppKind } from '../shell/app-visibility'
import { tabIndicatorTransition } from '../shell/motion'
import { usePhone } from './lib/device-layout'
import { cn } from './lib/utils'

export function ProjectTab({
  app,
  indicator,
  selected,
  icon,
  label,
  closeLabel,
  title,
  onSelect,
  onClose,
  beside,
  onShowBeside,
}: {
  /** The app whose tab this is; absent: the overview. */
  app?: KeptAppKind
  /** The tab bar's active indicator (`layoutId`), drawn in the selected tab. */
  indicator: string
  selected: boolean
  icon: ReactNode
  label: string
  /** The name in the close button's label (the app's); default `label`. */
  closeLabel?: string
  title?: string
  onSelect: () => void
  onClose?: () => void
  /** Shown in the split's other tile. */
  beside?: boolean
  onShowBeside?: () => void
}) {
  // A phone's bar holds one or two tabs: the chosen one comes into view.
  const root = useRef<HTMLDivElement | null>(null)
  const phone = usePhone()
  useEffect(() => {
    if (phone && selected) root.current?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [phone, selected])
  return (
    <div
      ref={root}
      className={cn(
        'group relative isolate flex h-7 max-w-56 shrink-0 items-center gap-1 rounded-md border px-2 text-xs [&_svg]:size-3.5 [&_svg]:shrink-0',
        selected
          ? 'border-transparent text-foreground'
          : beside
            ? 'border-border/60 bg-background/70 text-foreground'
            : 'border-transparent text-muted-foreground hover:bg-background/60',
      )}
      data-project-app-tab={app}
      data-beside={beside || undefined}
    >
      {selected && (
        // The selected tab's raised background, one element that slides between tabs.
        <motion.span
          layoutId={indicator}
          aria-hidden
          className="-z-10 absolute -inset-px rounded-md border border-border bg-background shadow-xs"
          transition={tabIndicatorTransition}
        />
      )}
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        title={title ?? label}
        className="flex min-w-0 items-center gap-1.5 outline-none"
        onClick={onSelect}
      >
        {icon}
        <span className="truncate">{label}</span>
      </button>
      {onShowBeside && (
        <button
          type="button"
          aria-label={`Show ${label} beside`}
          title="Show beside"
          className="rounded-sm p-0.5 opacity-0 group-hover:opacity-60 hover:bg-accent hover:opacity-100 focus-visible:opacity-100"
          onClick={onShowBeside}
        >
          <Columns2 />
        </button>
      )}
      {onClose && (
        <button
          type="button"
          aria-label={`Close ${closeLabel ?? label}`}
          className="rounded-sm p-0.5 opacity-60 hover:bg-accent hover:opacity-100"
          onClick={onClose}
        >
          <X />
        </button>
      )}
    </div>
  )
}
