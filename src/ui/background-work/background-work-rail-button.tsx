/**
 * The card docked in the project rail (FLT17): an icon pinned to the rail's bottom, drawn while the
 * card is docked or flying in or out (hidden then: the flight measures it and lands on it). Its
 * tooltip says what runs and the time left, its dot that something asks to be looked at; a click
 * flies the card back to its saved place. Drawn by every rail: the jobs are page-wide.
 */
import { useLayoutEffect } from 'react'
import { IconButton } from '../components/icon-button'
import { cn } from '../lib/utils'
import { BackgroundWorkDot, BackgroundWorkGlyph } from './background-work-glyph'
import { backgroundWork } from './store'
import { useBackgroundWork } from './use-background-work'

export function BackgroundWorkRailButton() {
  const work = useBackgroundWork()
  useLayoutEffect(() => backgroundWork.registerRail(), [])
  if (!work.rows.length || work.phase === 'floating') return null
  const resting = work.phase === 'docked'
  return (
    <div className={cn('mt-auto flex', !resting && 'pointer-events-none opacity-0')}>
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={work.tooltip}
        side="right"
        data-background-work-rail=""
        data-dot={work.attention || undefined}
        className="relative"
        onClick={() => backgroundWork.undock()}
      >
        <BackgroundWorkGlyph work={work} />
        {work.attention && <BackgroundWorkDot />}
      </IconButton>
    </div>
  )
}
