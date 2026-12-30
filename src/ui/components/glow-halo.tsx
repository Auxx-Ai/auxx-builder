import { cn } from '../lib/utils'

/**
 * A soft glow behind a button: a blurred gradient strip whose hue moves (auxxai's Add Trigger
 * button, getting-started-overlay.tsx). The agent chip's glow under it (`below`, pink to purple)
 * and Auto-setup's over its upper edge toward its right end (`above-end`). Put it first inside a
 * `relative isolate inline-flex` wrapper around the button; it takes no pointer and is hidden from
 * assistive technology. `animate` false, or `prefers-reduced-motion`, keeps the hue still.
 */
export interface GlowHaloColors {
  /** Tailwind classes of the gradient's stops: `from-pink-400`, `to-purple-400`. */
  from: string
  to: string
  /** Tailwind opacity classes in the light and dark themes (default `opacity-50 dark:opacity-35`). */
  opacity?: string
}

export type GlowHaloPlacement = 'below' | 'above-end'

export const AGENT_GLOW_COLORS: GlowHaloColors = Object.freeze({
  from: 'from-pink-400',
  to: 'to-purple-400',
  opacity: 'opacity-50 dark:opacity-35',
})

const PLACEMENT: Record<GlowHaloPlacement, { box: string; strip: string }> = {
  below: { box: 'inset-x-0 bottom-0', strip: 'inset-x-2 -bottom-1' },
  // Inside the box: the status bar's scroll row clips anything above its top edge.
  'above-end': { box: 'inset-x-0 top-0', strip: 'left-1/3 right-0 top-0.5' },
}

export function GlowHalo({
  colors,
  placement = 'below',
  animate = true,
  className,
}: {
  colors: GlowHaloColors
  placement?: GlowHaloPlacement
  animate?: boolean
  className?: string
}) {
  const { box, strip } = PLACEMENT[placement]
  return (
    <span
      aria-hidden
      data-glow-halo={placement}
      data-animate={animate ? 'true' : undefined}
      className={cn(
        'pointer-events-none absolute -z-10 blur-md',
        box,
        colors.opacity ?? 'opacity-50 dark:opacity-35',
        className,
      )}
    >
      <span
        className={cn(
          'bg-linear-to-r/increasing absolute h-3 rounded-xl',
          animate && 'animate-hue-rotate motion-reduce:animate-none',
          strip,
          colors.from,
          colors.to,
        )}
      />
    </span>
  )
}
