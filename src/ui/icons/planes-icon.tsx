import type { CSSProperties } from 'react'
import { cn } from '../lib/utils'
import { zoneColor } from '../stage-colors'
import './planes-icon.css'

/** The icon of Save for older Revit (RD19): the animation's year planes, apart on hover. */
export function PlanesIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn('planes-icon size-12 shrink-0', className)}>
      {[0, 1, 2, 3].map((k) => {
        const y = 34.5 - k * 7
        return (
          <path
            key={k}
            d={`M24 ${y - 9} L42 ${y} L24 ${y + 9} L6 ${y} Z`}
            fill={zoneColor(3 - k, 3)}
            fillOpacity={0.35}
            stroke={zoneColor(3 - k, 3)}
            strokeWidth={1.75}
            strokeLinejoin="round"
            style={{ '--plane': k } as CSSProperties}
          />
        )
      })}
    </svg>
  )
}
