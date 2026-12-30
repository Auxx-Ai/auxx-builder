import { AlertTriangle } from 'lucide-react'
import { cn } from './lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from './components/tooltip'

export function ValidationErrorBadge({
  error,
  type = 'error',
  className,
}: {
  error?: string
  type?: 'error' | 'warning'
  className?: string
}) {
  if (!error) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-label={error}
          className={cn(
            'absolute right-2.5 -top-3 size-5 rounded-full flex items-center justify-center border',
            type === 'error'
              ? 'bg-red-50 text-red-400 border-red-300'
              : 'bg-yellow-50 text-yellow-400 border-yellow-300',
            className,
          )}
        >
          <AlertTriangle className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{error}</TooltipContent>
    </Tooltip>
  )
}
