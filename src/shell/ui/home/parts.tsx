import type { ComponentProps } from 'react'
import { cn } from '../../../ui/lib/utils'

/** The keyboard's focus over the stage. */
export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'

/**
 * A headline of names people gave: a long one takes two lines, and the padding keeps the letters'
 * tails.
 */
export const CLAMPED =
  '[overflow-wrap:anywhere] [&>span>span]:-mb-[0.18em] [&>span>span]:line-clamp-2 [&>span>span]:pb-[0.18em]'

/** A quiet button in a line over the stage. */
export function StageLink({ className, ...button }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...button}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-[13px] whitespace-nowrap text-white/80 hover:bg-white/10 hover:text-white [&_svg]:size-4 [&_svg]:shrink-0',
        FOCUS,
        className,
      )}
    />
  )
}

/** A main button over the stage: white, or outlined. */
export function StageAction({
  quiet = false,
  className,
  ...button
}: ComponentProps<'button'> & { quiet?: boolean }) {
  return (
    <button
      type="button"
      {...button}
      className={cn(
        'flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-colors [&_svg]:size-4 [&_svg]:shrink-0',
        quiet
          ? 'border border-white/30 hover:bg-white/10 data-[state=open]:bg-white/15'
          : 'bg-white text-[#16202b] shadow-lg hover:bg-white/90',
        FOCUS,
        className,
      )}
    />
  )
}

/** A door's glass, brighter while the stage shows its work. */
export const doorClass = (active: boolean) =>
  cn(
    'relative min-w-0 flex-1 overflow-hidden rounded-2xl border text-left backdrop-blur-md transition-colors',
    active ? 'border-white/45 bg-white/18' : 'border-white/15 bg-white/8',
  )

/** A row inside a door. */
export function DoorRow({ className, ...button }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...button}
      className={cn(
        'flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-white/12',
        FOCUS,
        'focus-visible:-outline-offset-2',
        className,
      )}
    />
  )
}
