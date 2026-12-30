import { cn } from '../lib/utils'
import { Loader2Icon } from 'lucide-react'

/**
 * The one spinning loader: a status with its own name, or, `decorative`, a hidden glyph beside text
 * that already says what runs (`Button loading`).
 */
function Spinner({
  className,
  decorative = false,
  ...props
}: React.ComponentProps<'svg'> & { decorative?: boolean }) {
  return (
    <Loader2Icon
      {...(decorative ? { 'aria-hidden': true } : { role: 'status', 'aria-label': 'Loading' })}
      data-slot="spinner"
      className={cn('size-4 animate-spin', className)}
      {...props}
    />
  )
}

export { Spinner }
